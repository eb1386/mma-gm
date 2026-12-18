import { clamp, Rng } from '../rng';
import type { DivisionId } from '../config/divisions';
import { DIVISION_BY_ID } from '../config/divisions';
import type { IsoDate } from '../types/common';
import type { Fighter } from '../types/fighter';
import type { FinishMethod } from '../types/fight';
import { DEFAULT_SETTINGS } from '../types/save';
import { gamePlanForAi } from '../world/tick';
import { simulateFight } from './engine';

/**
 * One matchup, fought many times.
 *
 * A single simulated fight says who won that night. Fought a thousand times with a fresh camp,
 * game plan draw and set of judges each time, the same matchup says how often each fighter wins and
 * how. This is the fight engine the careers use, with nothing tuned for the purpose: both fighters
 * get the ordinary full notice preparation the game gives any fighter with no camp on record.
 *
 * The result depends only on the two fighters and the seed, so the same card shows the same
 * numbers to everyone.
 */

export type MethodGroup = 'ko' | 'sub' | 'dec';

export interface MatchupSide {
  wins: number;
  ko: number;
  sub: number;
  dec: number;
}

export interface MatchupOdds {
  fights: number;
  a: MatchupSide;
  b: MatchupSide;
  draws: number;
  /** Fights that went to the judges, draws included. */
  wentTheDistance: number;
  /** Finishes by the round they ended in, first round at index 0. */
  finishesByRound: number[];
}

export function methodGroup(method: FinishMethod): MethodGroup | 'draw' {
  if (method.startsWith('draw')) return 'draw';
  if (method.startsWith('decision')) return 'dec';
  if (method === 'submission' || method === 'technical-submission') return 'sub';
  return 'ko';
}

export interface MatchupOptions {
  divisionId: DivisionId;
  scheduledRounds: 3 | 5;
  isTitleFight: boolean;
  date: IsoDate;
  seed: number;
  fights: number;
}

function side(): MatchupSide {
  return { wins: 0, ko: 0, sub: 0, dec: 0 };
}

export function simulateMatchup(a: Fighter, b: Fighter, opts: MatchupOptions): MatchupOdds {
  const rng = new Rng(opts.seed);
  const odds: MatchupOdds = { fights: opts.fights, a: side(), b: side(), draws: 0, wentTheDistance: 0, finishesByRound: Array(opts.scheduledRounds).fill(0) };
  const prepare = (fighter: Fighter) => ({
    fighter,
    // The same full notice preparation the world gives a fighter with no camp record.
    sharpness: clamp(rng.normal(0.62, 0.13), 0.2, 0.95),
    tacticalFamiliarity: clamp(rng.normal(0.5, 0.13), 0.1, 0.85),
    cutQuality: clamp(rng.normal(0.82, 0.08), 0.5, 1),
    campQuality: 7 / 8,
    shortNotice: false,
    gamePlan: gamePlanForAi(fighter, rng),
  });
  for (let i = 0; i < opts.fights; i++) {
    const result = simulateFight({
      boutId: `matchup-${i}`,
      eventId: 'matchup',
      date: opts.date,
      divisionId: opts.divisionId,
      scheduledRounds: opts.scheduledRounds,
      isTitleFight: opts.isTitleFight,
      isInterimTitleFight: false,
      titleIneligibleFighterIds: [],
      contractedWeightLb: DIVISION_BY_ID[opts.divisionId].limitLb,
      settings: DEFAULT_SETTINGS,
      seed: rng.nextUint32(),
      a: prepare(a),
      b: prepare(b),
    });
    const group = methodGroup(result.method);
    if (group === 'draw' || result.winnerId === null) {
      odds.draws++;
      odds.wentTheDistance++;
      continue;
    }
    const winner = result.winnerId === a.id ? odds.a : odds.b;
    winner.wins++;
    winner[group]++;
    if (group === 'dec') odds.wentTheDistance++;
    else odds.finishesByRound[Math.min(opts.scheduledRounds, Math.max(1, result.endRound)) - 1]++;
  }
  return odds;
}
