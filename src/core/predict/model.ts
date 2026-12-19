import calibration from './calibration.json';
import type { MethodCalibration } from './method';

/**
 * Who wins a real fight.
 *
 * This is separate from the game's fight engine on purpose. The engine exists to play a fight out
 * blow by blow, and when its results are counted up as odds they are overconfident: scored on real
 * fights held after the ratings were made, the fighter it gave better than four in five won about
 * three in four. A prediction only has to say who wins and how often, so it is one calibrated
 * curve over the gap between the two fighters' ratings, fitted to and scored on real results.
 * How the fight ends is a second question with its own answer, in method.ts.
 *
 * Other factors are let in by test, not by taste. tools/backtest-predictor.ts tries each candidate
 * (age, reach, height, layoff, recent form, a results rating built from who beat whom, the corner a
 * fighter is announced in). A factor's weight is taken from the years of fight history before the
 * scored fights, never from the scored fights themselves, and it is admitted only if that signal is
 * clear and, held at that weight, it improves the predictions of the scored fights. A factor that
 * fails is left out rather than kept for show. Most fail, height and reach among them: the ratings
 * already carry ranking, streaks and wear, and two fighters in one weight class differ little in
 * frame.
 *
 * Every number here is refitted from the ledger of real results each time the roster is refreshed,
 * and the ledger only ever scores a fight with ratings made before it.
 */

/** What is known about one fighter going into a fight. Null where it is not known. */
export interface CornerFacts {
  /** Unrounded Ovr. */
  ovr: number;
  age: number | null;
  heightIn: number | null;
  reachIn: number | null;
  /** Rating from results and opposition; see history.ts. */
  elo: number;
  /** Wins minus losses over the last three fights on record. */
  form: number;
  /** Days since the last fight on record, or null with none on record. */
  layoffDays: number | null;
  /** Whether the last fight on record was lost by knockout or submission. */
  finishedLast: boolean;
}

export const FACTOR_NAMES = ['red corner', 'age', 'reach', 'height', 'results rating', 'recent form', 'long layoff', 'finished last time'] as const;
export type FactorName = (typeof FACTOR_NAMES)[number];

/** A layoff longer than this many days counts as long. */
export const LONG_LAYOFF_DAYS = 420;

const gap = (a: number | null, b: number | null, scale: number) => (a === null || b === null ? 0 : (a - b) / scale);

/**
 * Every candidate factor for a bout, as the first fighter's value minus the second's. An unknown
 * value on either side makes the factor zero, which is the same as saying it favours neither.
 */
export function factorGaps(a: CornerFacts, b: CornerFacts): Record<FactorName, number> {
  const long = (c: CornerFacts) => ((c.layoffDays ?? 0) > LONG_LAYOFF_DAYS ? 1 : 0);
  return {
    'red corner': 1,
    age: gap(a.age, b.age, 5),
    reach: gap(a.reachIn, b.reachIn, 3),
    height: gap(a.heightIn, b.heightIn, 3),
    'results rating': (a.elo - b.elo) / 100,
    'recent form': (a.form - b.form) / 2,
    'long layoff': long(a) - long(b),
    'finished last time': (a.finishedLast ? 1 : 0) - (b.finishedLast ? 1 : 0),
  };
}

export interface Calibration {
  /** Log odds of winning per point of Ovr advantage. */
  slope: number;
  /** The factors that passed, with their weights on the gaps factorGaps returns. */
  factors: Partial<Record<FactorName, number>>;
  /** Real fights the model was fitted on, each rated before it was fought. */
  fights: number;
  /** Share of those fights the model's pick won, each fight called by a model fitted without it. */
  accuracy: number;
  /** Mean log loss measured the same way. Lower is better; a coin is 0.693. */
  logLoss: number;
  /** The same two measures for the game engine's own odds on the same fights, when it was run. */
  engine: { accuracy: number; logLoss: number; fights: number } | null;
  /**
   * The closing betting line and the model, scored on the same fights: the scored fights that had
   * a line on record. `verdict` is 'ahead' or 'behind' only when nearly every resampling of those
   * fights agrees; otherwise 'level', which is the honest word for a difference chance could give.
   */
  market: {
    fights: number;
    odds: { accuracy: number; logLoss: number };
    model: { accuracy: number; logLoss: number };
    verdict: 'ahead' | 'level' | 'behind';
    methods?: { fights: number; odds: { logLoss: number; exact: number }; model: { logLoss: number; exact: number }; distance: { odds: number; model: number } };
  } | null;
  /** How a fight ends, read off the fighters' records. See method.ts. */
  method: MethodCalibration;
  from: string;
  to: string;
  builtAt: string;
}

// Read as unknown first: a JSON import types its pairs as arrays of any length.
export const CALIBRATION = calibration as unknown as Calibration;

/** Chance that the first fighter wins. */
export function winProbability(a: CornerFacts, b: CornerFacts, c: Calibration = CALIBRATION): number {
  const gaps = factorGaps(a, b);
  let z = c.slope * (a.ovr - b.ovr);
  for (const name of FACTOR_NAMES) z += (c.factors[name] ?? 0) * gaps[name];
  return 1 / (1 + Math.exp(-z));
}

export interface MethodMix {
  ko: number;
  sub: number;
  dec: number;
}

export interface CornerPrediction extends MethodMix {
  /** Chance of winning. The three method values add up to it. */
  win: number;
}

export interface BoutPrediction {
  a: CornerPrediction;
  b: CornerPrediction;
  /** Chance the fight reaches the judges. */
  distance: number;
}

/** How many simulated wins a fighter needs before their own method mix is fully trusted. */
const MIX_CONFIDENCE = 40;

/**
 * Who wins from the calibrated curve, how from the fight engine's simulated fights.
 *
 * This was the published form of a prediction until the engine's split was scored against real
 * fights and the betting line, and lost to both and to a fighter's own record (see method.ts,
 * which replaced it). It is kept so tools/backtest-predictor.ts can go on showing that comparison.
 *
 * `simA` and `simB` are how each fighter's simulated wins ended. A heavy underdog wins too few
 * simulated fights for their own split to mean much, so it is pulled toward the split of the whole
 * matchup in proportion to how few there are.
 */
export function combine(winA: number, simA: MethodMix, simB: MethodMix): BoutPrediction {
  const total = (m: MethodMix) => m.ko + m.sub + m.dec;
  const all: MethodMix = { ko: simA.ko + simB.ko, sub: simA.sub + simB.sub, dec: simA.dec + simB.dec };
  const allTotal = total(all) || 1;
  const share = (own: MethodMix): MethodMix => {
    const n = total(own);
    const mix = (k: keyof MethodMix) => (own[k] + (MIX_CONFIDENCE * all[k]) / allTotal) / (n + MIX_CONFIDENCE);
    return { ko: mix('ko'), sub: mix('sub'), dec: mix('dec') };
  };
  const corner = (win: number, own: MethodMix): CornerPrediction => {
    const s = share(own);
    return { win, ko: win * s.ko, sub: win * s.sub, dec: win * s.dec };
  };
  const a = corner(winA, simA);
  const b = corner(1 - winA, simB);
  return { a, b, distance: a.dec + b.dec };
}
