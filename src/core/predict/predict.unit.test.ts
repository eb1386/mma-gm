import { describe, expect, it } from 'vitest';
import { ELO_START, finishedLastTime, layoffDays, methodOf, recentForm, walkHistory, type RealFight } from './history';
import { CALIBRATION, combine, factorGaps, winProbability, type Calibration, type CornerFacts } from './model';

const corner = (over: Partial<CornerFacts> = {}): CornerFacts => ({ ovr: 75, age: 29, heightIn: 70, reachIn: 72, elo: ELO_START, form: 0, layoffDays: 150, finishedLast: false, ...over });
const fight = (over: Partial<RealFight>): RealFight => ({ event: 'e', date: '2026-01-01', order: 0, label: 'Lightweight Bout', red: 'a', blue: 'b', redName: 'A', blueName: 'B', winner: 'red', method: 'dec', round: 3, redRank: null, blueRank: null, ...over });

describe('the prediction model', () => {
  it('calls an even matchup even, and mirrors when the corners swap', () => {
    expect(winProbability(corner(), corner())).toBeCloseTo(0.5, 6);
    const a = corner({ ovr: 82, age: 27 });
    const b = corner({ ovr: 76, age: 35, layoffDays: 600 });
    expect(winProbability(a, b) + winProbability(b, a)).toBeCloseTo(1, 6);
    expect(winProbability(a, b)).toBeGreaterThan(0.5);
  });

  it('gives more to the better rated fighter the wider the gap, without ever reaching certainty', () => {
    const p = [1, 4, 8, 16].map((gap) => winProbability(corner({ ovr: 75 + gap }), corner()));
    for (let i = 1; i < p.length; i++) expect(p[i]).toBeGreaterThan(p[i - 1]);
    expect(p[p.length - 1]).toBeLessThan(0.95);
  });

  it('treats an unknown age or frame as favouring neither fighter', () => {
    const gaps = factorGaps(corner({ age: null, reachIn: null, heightIn: null }), corner({ age: 40, reachIn: 80, heightIn: 76 }));
    expect(gaps.age).toBe(0);
    expect(gaps.reach).toBe(0);
    expect(gaps.height).toBe(0);
  });

  it('applies exactly the factors the calibration admits and no others', () => {
    const only: Calibration = { ...CALIBRATION, slope: 0.1, factors: { age: -0.3 } };
    const older = corner({ age: 39 });
    expect(winProbability(older, corner(), only)).toBeLessThan(0.5);
    // Reach is not admitted in this calibration, so a longer reach moves nothing.
    expect(winProbability(corner({ reachIn: 80 }), corner(), only)).toBeCloseTo(0.5, 6);
  });

  it('ships a calibration that was measured, and that beats the ratings blind', () => {
    expect(CALIBRATION.fights).toBeGreaterThanOrEqual(100);
    expect(CALIBRATION.slope).toBeGreaterThan(0.05);
    expect(CALIBRATION.slope).toBeLessThan(0.3);
    expect(CALIBRATION.accuracy).toBeGreaterThan(0.6);
    // Better than a coin by a margin, on fights it was not fitted to.
    expect(CALIBRATION.logLoss).toBeLessThan(0.67);
  });
});

describe('putting the winner and the method together', () => {
  it('splits each fighter\'s chance across the three ways to win, exactly', () => {
    const p = combine(0.7, { ko: 300, sub: 50, dec: 250 }, { ko: 60, sub: 20, dec: 120 });
    expect(p.a.win).toBeCloseTo(0.7, 9);
    expect(p.a.ko + p.a.sub + p.a.dec).toBeCloseTo(0.7, 9);
    expect(p.b.ko + p.b.sub + p.b.dec).toBeCloseTo(0.3, 9);
    expect(p.distance).toBeCloseTo(p.a.dec + p.b.dec, 9);
    expect(p.a.ko).toBeGreaterThan(p.a.sub);
  });

  it('does not read much into an underdog who won a handful of simulated fights', () => {
    // Three wins, all by submission, is not evidence that this fighter only ever wins by submission.
    const p = combine(0.2, { ko: 600, sub: 20, dec: 377 }, { ko: 0, sub: 3, dec: 0 });
    expect(p.b.sub / p.b.win).toBeLessThan(0.2);
    expect(p.b.ko / p.b.win).toBeGreaterThan(0.4);
  });
});

describe('standing from real results', () => {
  const fights = [
    fight({ date: '2025-01-01', red: 'a', blue: 'b', winner: 'red', method: 'ko' }),
    fight({ date: '2025-06-01', red: 'c', blue: 'a', winner: 'blue', method: 'dec' }),
    fight({ date: '2025-09-01', red: 'a', blue: 'd', winner: 'blue', method: 'sub' }),
    fight({ date: '2026-03-01', red: 'a', blue: 'e', winner: null, method: null }),
  ];

  it('shows each fight only what was true before it', () => {
    const seen: { date: string; fights: number; elo: number }[] = [];
    walkHistory(fights, (f, red, blue) => {
      const a = f.red === 'a' ? red : blue;
      seen.push({ date: f.date, fights: a.results.length, elo: a.elo });
    });
    expect(seen.map((s) => s.fights)).toEqual([0, 1, 2, 3]);
    expect(seen[0].elo).toBe(ELO_START);
    // Two wins lift the rating, the loss that follows lowers it.
    expect(seen[2].elo).toBeGreaterThan(seen[1].elo);
    expect(seen[3].elo).toBeLessThan(seen[2].elo);
  });

  it('reads form, layoff and the last result off the record, and ignores a bout with no result', () => {
    const a = walkHistory(fights, () => undefined).get('a')!;
    expect(a.results).toHaveLength(3);
    expect(recentForm(a)).toBe(1);
    expect(finishedLastTime(a)).toBe(true);
    expect(layoffDays(a, '2025-10-01')).toBe(30);
  });

  it('reads the method the way the cards print it', () => {
    expect(methodOf('KO/TKO')).toBe('ko');
    expect(methodOf("TKO - Doctor's Stoppage")).toBe('ko');
    expect(methodOf('Submission')).toBe('sub');
    expect(methodOf('Decision - Split')).toBe('dec');
    expect(methodOf('DQ')).toBe('other');
    expect(methodOf('')).toBeNull();
  });
});
