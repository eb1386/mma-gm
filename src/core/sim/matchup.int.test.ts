import { describe, expect, it } from 'vitest';
import { Rng } from '../rng';
import { generateFighter } from '../world/generator';
import { methodGroup, simulateMatchup } from './matchup';

const make = (seed: number, ovr: number, id: number) =>
  generateFighter(new Rng(seed), { divisionId: 'lightweight', targetOvr: ovr, today: '2026-01-01', idNumber: id });
const opts = { divisionId: 'lightweight' as const, scheduledRounds: 3 as const, isTitleFight: false, date: '2026-01-01', seed: 99, fights: 200 };

describe('a matchup fought many times', () => {
  it('accounts for every fight exactly once', () => {
    const odds = simulateMatchup(make(1, 80, 1), make(2, 80, 2), opts);
    expect(odds.a.wins + odds.b.wins + odds.draws).toBe(200);
    for (const s of [odds.a, odds.b]) expect(s.ko + s.sub + s.dec).toBe(s.wins);
    const finishes = odds.finishesByRound.reduce((x, y) => x + y, 0);
    expect(finishes + odds.wentTheDistance).toBe(200);
  });

  it('gives the same numbers for the same seed, and leaves the fighters untouched', () => {
    const a = make(3, 82, 1);
    const b = make(4, 78, 2);
    const before = JSON.stringify([a, b]);
    const first = simulateMatchup(a, b, opts);
    const second = simulateMatchup(a, b, opts);
    expect(second).toEqual(first);
    expect(JSON.stringify([a, b])).toBe(before);
  });

  it('favours the clearly better fighter', () => {
    const odds = simulateMatchup(make(5, 90, 1), make(6, 68, 2), opts);
    expect(odds.a.wins).toBeGreaterThan(odds.b.wins * 2);
  });

  it('groups finish methods', () => {
    expect(methodGroup('tko-ground-strikes')).toBe('ko');
    expect(methodGroup('doctor-stoppage')).toBe('ko');
    expect(methodGroup('technical-submission')).toBe('sub');
    expect(methodGroup('decision-split')).toBe('dec');
    expect(methodGroup('draw-majority')).toBe('draw');
  });
});
