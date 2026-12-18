import { describe, expect, it } from 'vitest';
import { nextCard, type CardsFile, type SimulatedCard } from './cards';

const card = (slug: string, date: string): SimulatedCard => ({ slug, name: slug, date, city: null, bouts: [] });
const file = (...cards: SimulatedCard[]): CardsFile => ({ generatedAt: '2026-12-18T00:00:00Z', snapshotDate: '2026-12-17', fightsPerBout: 1000, trackRecord: null, cards });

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
