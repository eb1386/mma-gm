import { describe, expect, it } from 'vitest';
import type { RealFight } from '../predict/history';
import { nextCard, settleCard, type CardsFile, type PublishedCard, type SimulatedCard } from './cards';

const card = (slug: string, date: string): SimulatedCard => ({ slug, name: slug, date, city: null, bouts: [] });
const file = (...cards: SimulatedCard[]): CardsFile => ({ generatedAt: '2026-12-18T00:00:00Z', snapshotDate: '2026-12-17', trackRecord: null, cards });

describe('the next card', () => {
  it('is the earliest one that has not happened, whatever order the file is in', () => {
    const f = file(card('late', '2027-01-30'), card('past', '2026-12-13'), card('soon', '2027-01-16'));
    expect(nextCard(f, '2026-12-18')?.slug).toBe('soon');
  });

  it('still counts a card on the day it happens', () => {
    expect(nextCard(file(card('tonight', '2027-01-16')), '2027-01-16')?.slug).toBe('tonight');
  });

  it('is nothing when every card has happened or there is no file', () => {
    expect(nextCard(file(card('past', '2026-12-13')), '2026-12-18')).toBeNull();
    expect(nextCard(null, '2026-12-18')).toBeNull();
  });
});

describe('marking a published card against the results', () => {
  const card: PublishedCard = {
    slug: 'card-one',
    name: 'Card One',
    date: '2027-01-16',
    publishedAt: '2027-01-10T00:00:00Z',
    bouts: [
      { aId: 'ufc-ana', bId: 'ufc-bea', aName: 'Ana', bName: 'Bea', winA: 0.7 },
      { aId: 'ufc-cal', bId: 'ufc-dee', aName: 'Cal', bName: 'Dee', winA: 0.4 },
      { aId: 'ufc-eve', bId: 'ufc-fay', aName: 'Eve', bName: 'Fay', winA: 0.6 },
      { aId: 'ufc-gia', bId: 'ufc-hal', aName: 'Gia', bName: 'Hal', winA: 0.55 },
    ],
  };
  const fight = (red: string, blue: string, winner: RealFight['winner'], event = 'card-one'): RealFight => ({
    event,
    date: '2027-01-16',
    order: 0,
    label: 'Bout',
    red,
    blue,
    redName: red,
    blueName: blue,
    winner,
    method: winner === 'red' || winner === 'blue' ? 'dec' : null,
    round: 3,
    redRank: null,
    blueRank: null,
  });

  it('is not marked until the card has a result', () => {
    expect(settleCard(card, [])).toBeNull();
    expect(settleCard(card, [fight('ana', 'bea', 'red', 'another-card')])).toBeNull();
  });

  it('counts a pick right whichever corner the fighter was announced in', () => {
    const marked = settleCard(card, [
      fight('ana', 'bea', 'red'), // Ana picked, Ana won
      fight('dee', 'cal', 'red'), // Dee picked (Cal given 40%), Dee won from the other corner
      fight('fay', 'eve', 'red'), // Eve picked, Fay won
    ])!;
    expect(marked.total).toBe(3);
    expect(marked.right).toBe(2);
    expect(marked.bouts.map((b) => b.pick)).toEqual(['Ana', 'Dee', 'Eve']);
    expect(marked.bouts[1].win).toBeCloseTo(0.6, 9);
    expect(marked.bouts[2].right).toBe(false);
  });

  it('leaves out a draw, a no contest and a bout that was not fought as announced', () => {
    const marked = settleCard(card, [
      fight('ana', 'bea', 'draw'),
      fight('cal', 'dee', null),
      fight('eve', 'someone-else', 'red'), // a late replacement: no pick was made on this fight
      fight('gia', 'hal', 'blue'),
    ])!;
    expect(marked.total).toBe(1);
    expect(marked.right).toBe(0);
    expect(marked.bouts[0].winner).toBe('Hal');
  });
});
