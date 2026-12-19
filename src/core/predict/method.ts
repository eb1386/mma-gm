import type { Standing } from './history';
import type { BoutPrediction, CornerPrediction, MethodMix } from './model';

/**
 * How a real fight ends.
 *
 * This used to come from fighting the bout a thousand times in the game's engine. Scored against
 * real fights it had not seen, that split was worse than knowing nothing: asked only whether a
 * fight would reach the judges, it did worse than a coin. The engine is built to make a fight
 * worth watching, not to forecast one.
 *
 * What does forecast it is the record. How a fight ends is mostly a matter of who is in it: some
 * fighters' wins nearly always go to the judges, some are nearly always finished when they lose,
 * and a weight class has its own habits (heavyweights finish, strawweights go the distance). So
 * the split is read off four things, for each fighter imagined as the winner:
 *   the usual rate for the weight class and the scheduled rounds,
 *   how the winner's wins on the fight record have ended,
 *   how the loser's losses on the fight record have ended,
 *   how the rest of the winner's career wins ended, from the totals on their profile.
 * The fight record here is this promotion's cards back to 2019. The last of the four is everything
 * else a fighter has won: a knockout artist with seven fights on the record and fifteen knockouts
 * before them is a knockout artist on twenty two fights of evidence, not seven. It is its own input
 * because wins against lesser opposition say less, and the fitted weights bear that out. (Career
 * losses by method are not published, so the loser has no such input.)
 * A fighter with few fights is pulled toward the weight class rate, so two fights do not count
 * for much. The weights are fitted on real fights by tools/backtest-predictor.ts, which
 * scores them only on fights that came after the ones they were fitted to.
 */

/** How a fighter's wins and losses on record have ended. */
export interface MethodTally {
  wins: MethodMix;
  losses: MethodMix;
  /** Career wins that are not on the fight record, by how they ended. Null when not known. */
  elsewhere: MethodMix | null;
}

/**
 * The career wins that are not on the fight record: the profile's totals less the wins on record.
 * The two sources do not always class a stoppage the same way, so a count is never taken below zero.
 */
export function winsElsewhere(career: MethodMix, onRecord: MethodMix): MethodMix {
  return { ko: Math.max(0, career.ko - onRecord.ko), sub: Math.max(0, career.sub - onRecord.sub), dec: Math.max(0, career.dec - onRecord.dec) };
}

/** The record up to, and not including, `before` when it is given. */
export function tallyOf(standing: Standing | null | undefined, elsewhere: MethodMix | null = null, before?: string): MethodTally {
  const t: MethodTally = { wins: { ko: 0, sub: 0, dec: 0 }, losses: { ko: 0, sub: 0, dec: 0 }, elsewhere };
  for (const r of standing?.results ?? []) {
    if (before !== undefined && r.date >= before) continue;
    if (r.won === null || (r.method !== 'ko' && r.method !== 'sub' && r.method !== 'dec')) continue;
    (r.won ? t.wins : t.losses)[r.method]++;
  }
  return t;
}

export interface MethodCalibration {
  /** Fights the weights were fitted on. */
  fights: number;
  /** Fights of a fighter's own that count as much as the weight class rate does. */
  ownWeight: number;
  /** The same, for career wins that are not on the fight record. */
  elsewhereWeight: number;
  /** Fights in a weight class that count as much as the rate across all of them does. */
  classWeight: number;
  /** Share of fights that reach the judges: across all, and [decisions, fights] by "division|rounds". */
  decision: { all: number; byClass: Record<string, [number, number]> };
  /** Share of finishes that are knockouts: across all, and [knockouts, finishes] by division. */
  knockout: { all: number; byClass: Record<string, [number, number]> };
  /** Weights on [1, class rate, winner's record, loser's record, winner's wins elsewhere], all in log odds. */
  decisionWeights: Weights;
  knockoutWeights: Weights;
}

export type Weights = [number, number, number, number, number];
export type Inputs = [number, number, number, number];

const logit = (p: number) => Math.log(p / (1 - p));
const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
const total = (m: MethodMix) => m.ko + m.sub + m.dec;

/** The usual share of fights that reach the judges in this weight class at this length. */
export function classDecisionRate(c: MethodCalibration, divisionId: string | null, rounds: number): number {
  const [d, n] = c.decision.byClass[`${divisionId ?? 'other'}|${rounds}`] ?? [0, 0];
  return (d + c.classWeight * c.decision.all) / (n + c.classWeight);
}

/** The usual share of finishes that are knockouts in this weight class. */
export function classKnockoutRate(c: MethodCalibration, divisionId: string | null): number {
  const [k, n] = c.knockout.byClass[divisionId ?? 'other'] ?? [0, 0];
  return (k + c.classWeight * c.knockout.all) / (n + c.classWeight);
}

/** The inputs to the two curves, for one fighter imagined beating the other. */
export function methodInputs(c: MethodCalibration, winner: MethodTally, loser: MethodTally, divisionId: string | null, rounds: number): { decision: Inputs; knockout: Inputs } {
  const pd = classDecisionRate(c, divisionId, rounds);
  const pk = classKnockoutRate(c, divisionId);
  // A share pulled toward the class rate by `k` imaginary fights at that rate, as a step in log odds.
  const own = (hits: number, n: number, prior: number, k: number) => logit((hits + k * prior) / (n + k)) - logit(prior);
  const k = c.ownWeight;
  const e = winner.elsewhere ?? { ko: 0, sub: 0, dec: 0 };
  return {
    decision: [logit(pd), own(winner.wins.dec, total(winner.wins), pd, k), own(loser.losses.dec, total(loser.losses), pd, k), own(e.dec, total(e), pd, c.elsewhereWeight)],
    knockout: [logit(pk), own(winner.wins.ko, winner.wins.ko + winner.wins.sub, pk, k), own(loser.losses.ko, loser.losses.ko + loser.losses.sub, pk, k), own(e.ko, e.ko + e.sub, pk, c.elsewhereWeight)],
  };
}

/** How the fight ends if `winner` beats `loser`. The three values add up to one. */
export function methodGiven(c: MethodCalibration, winner: MethodTally, loser: MethodTally, divisionId: string | null, rounds: number): MethodMix {
  const x = methodInputs(c, winner, loser, divisionId, rounds);
  const curve = (w: Weights, v: Inputs) => sigmoid(w[0] + w[1] * v[0] + w[2] * v[1] + w[3] * v[2] + w[4] * v[3]);
  const dec = curve(c.decisionWeights, x.decision);
  const ko = curve(c.knockoutWeights, x.knockout);
  return { dec, ko: (1 - dec) * ko, sub: (1 - dec) * (1 - ko) };
}

/** The whole prediction for a bout: who wins, from the win model, and how, from the records. */
export function predictBout(c: MethodCalibration, winA: number, a: MethodTally, b: MethodTally, divisionId: string | null, rounds: number): BoutPrediction {
  const corner = (win: number, mix: MethodMix): CornerPrediction => ({ win, ko: win * mix.ko, sub: win * mix.sub, dec: win * mix.dec });
  const ca = corner(winA, methodGiven(c, a, b, divisionId, rounds));
  const cb = corner(1 - winA, methodGiven(c, b, a, divisionId, rounds));
  return { a: ca, b: cb, distance: ca.dec + cb.dec };
}
