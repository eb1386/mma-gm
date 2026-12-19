import { describe, expect, it } from 'vitest';
import { ELO_START, finishedLastTime, layoffDays, methodOf, recentForm, walkHistory, type RealFight } from './history';
import { classDecisionRate, classKnockoutRate, methodGiven, predictBout, tallyOf, winsElsewhere, type MethodTally } from './method';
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

describe('how a fight ends, from the records', () => {
  const none: MethodTally = { wins: { ko: 0, sub: 0, dec: 0 }, losses: { ko: 0, sub: 0, dec: 0 }, elsewhere: null };
  const tally = (wins: Partial<MethodTally['wins']>, losses: Partial<MethodTally['losses']> = {}, elsewhere: MethodTally['elsewhere'] = null): MethodTally => ({
    wins: { ...none.wins, ...wins },
    losses: { ...none.losses, ...losses },
    elsewhere,
  });
  const c = CALIBRATION.method;

  it('counts a record by how the wins and the losses ended, leaving out draws and odd results', () => {
    const t = tallyOf({
      elo: ELO_START,
      results: [
        { date: '2025-01-01', won: true, method: 'ko', opponent: 'x' },
        { date: '2025-05-01', won: true, method: 'dec', opponent: 'y' },
        { date: '2025-09-01', won: false, method: 'sub', opponent: 'z' },
        { date: '2026-01-01', won: null, method: 'dec', opponent: 'w' },
        { date: '2026-05-01', won: true, method: 'other', opponent: 'v' },
      ],
    });
    expect(t).toEqual({ wins: { ko: 1, sub: 0, dec: 1 }, losses: { ko: 0, sub: 1, dec: 0 }, elsewhere: null });
    expect(tallyOf(null)).toEqual(none);
  });

  it('can stop the count at a date, and works out the career wins that are not on the record', () => {
    const standing = {
      elo: ELO_START,
      results: [
        { date: '2025-01-01', won: true, method: 'ko' as const, opponent: 'x' },
        { date: '2026-06-01', won: true, method: 'ko' as const, opponent: 'y' },
      ],
    };
    expect(tallyOf(standing, null, '2026-01-01').wins.ko).toBe(1);
    // Nineteen career knockouts, two of them on the record: seventeen came elsewhere.
    expect(winsElsewhere({ ko: 19, sub: 3, dec: 2 }, tallyOf(standing).wins)).toEqual({ ko: 17, sub: 3, dec: 2 });
    // The two sources can class a stoppage differently. A count never goes below zero.
    expect(winsElsewhere({ ko: 1, sub: 0, dec: 4 }, { ko: 2, sub: 0, dec: 1 })).toEqual({ ko: 0, sub: 0, dec: 3 });
  });

  it('reads a knockout artist\'s whole career, not only the fights on the record', () => {
    // Seven knockouts in seven on the record; then the same with twelve more knockouts before them.
    const onRecord = tally({ ko: 7 });
    const whole = tally({ ko: 7 }, {}, { ko: 12, sub: 0, dec: 0 });
    const decisionsBefore = tally({ ko: 7 }, {}, { ko: 0, sub: 0, dec: 12 });
    const a = methodGiven(c, onRecord, none, 'welterweight', 3);
    const b = methodGiven(c, whole, none, 'welterweight', 3);
    const d = methodGiven(c, decisionsBefore, none, 'welterweight', 3);
    expect(a.ko).toBeGreaterThan(0.5);
    expect(b.ko).toBeGreaterThan(a.ko);
    expect(d.ko).toBeLessThan(a.ko);
    // No amount of record makes a knockout certain: the other fighter has a say.
    expect(b.ko).toBeLessThan(0.9);
  });

  it('gives a fighter with no record the usual split for the weight class', () => {
    const m = methodGiven(c, none, none, 'heavyweight', 3);
    expect(m.ko + m.sub + m.dec).toBeCloseTo(1, 9);
    const usual = classDecisionRate(c, 'heavyweight', 3);
    // The curve's weight on the class rate is near one, so no record lands close to the usual rate.
    expect(Math.abs(m.dec - usual)).toBeLessThan(0.06);
  });

  it('knows the weight classes apart: heavyweights finish, strawweights go to the judges', () => {
    expect(classDecisionRate(c, 'womens-strawweight', 3)).toBeGreaterThan(classDecisionRate(c, 'heavyweight', 3) + 0.1);
    expect(classKnockoutRate(c, 'heavyweight')).toBeGreaterThan(classKnockoutRate(c, 'womens-strawweight') + 0.1);
    // A class it has never seen falls back to the rate across all of them.
    expect(classDecisionRate(c, 'no-such-class', 3)).toBeCloseTo(c.decision.all, 9);
  });

  it('moves with the records: a finisher against the often finished ends early, two decision fighters go long', () => {
    const finisher = tally({ ko: 9, dec: 1 });
    const chinny = tally({ dec: 3 }, { ko: 6 });
    const grinder = tally({ dec: 9, sub: 1 }, { dec: 4 });
    const early = methodGiven(c, finisher, chinny, 'lightweight', 3);
    const long = methodGiven(c, grinder, grinder, 'lightweight', 3);
    const plain = methodGiven(c, none, none, 'lightweight', 3);
    expect(early.dec).toBeLessThan(plain.dec - 0.1);
    expect(long.dec).toBeGreaterThan(plain.dec + 0.1);
    expect(early.ko).toBeGreaterThan(early.sub);
    // A submission artist's finishes are submissions.
    const grappler = tally({ sub: 8, dec: 2 });
    const sub = methodGiven(c, grappler, tally({}, { sub: 4 }), 'lightweight', 3);
    expect(sub.sub).toBeGreaterThan(sub.ko);
  });

  it('does not let two fights outweigh the weight class', () => {
    const two = methodGiven(c, tally({ ko: 2 }), none, 'lightweight', 3);
    const twenty = methodGiven(c, tally({ ko: 20 }), none, 'lightweight', 3);
    const plain = methodGiven(c, none, none, 'lightweight', 3);
    expect(two.dec).toBeLessThan(plain.dec);
    expect(twenty.dec).toBeLessThan(two.dec);
    expect(two.dec).toBeGreaterThan(0.15);
  });

  it('puts the two halves together so each fighter\'s three ways add up to their chance', () => {
    const p = predictBout(c, 0.64, tally({ ko: 5, dec: 2 }), tally({ dec: 6 }, { ko: 2 }), 'welterweight', 5);
    expect(p.a.win).toBeCloseTo(0.64, 9);
    expect(p.a.ko + p.a.sub + p.a.dec).toBeCloseTo(0.64, 9);
    expect(p.b.ko + p.b.sub + p.b.dec).toBeCloseTo(0.36, 9);
    expect(p.distance).toBeCloseTo(p.a.dec + p.b.dec, 9);
  });

  it('ships weights that were fitted on real fights, and a score against the betting line', () => {
    expect(c.fights).toBeGreaterThan(3000);
    // The class rate carries about its own weight, and a fighter's own record adds to it.
    expect(c.decisionWeights[1]).toBeGreaterThan(0.8);
    expect(c.decisionWeights[2]).toBeGreaterThan(0);
    expect(c.decisionWeights[3]).toBeGreaterThan(0);
    // Career wins elsewhere carry weight of their own on both curves.
    expect(c.decisionWeights[4]).toBeGreaterThan(0);
    expect(c.knockoutWeights[4]).toBeGreaterThan(0);
    expect(CALIBRATION.market?.fights ?? 0).toBeGreaterThanOrEqual(100);
    expect(['ahead', 'level', 'behind']).toContain(CALIBRATION.market?.verdict);
  });
});
