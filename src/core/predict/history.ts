/**
 * Real fight results, and what can be known about a fighter from them before a given fight.
 *
 * The prediction model is scored against fights that have already happened. That is only honest if
 * every number it is given for a fight is one that existed before that fight, so the history is
 * always walked in date order and a fighter's standing is read before the result is applied.
 */

export type RealMethod = 'ko' | 'sub' | 'dec' | 'other';

export interface RealFight {
  event: string;
  /** The date the card is advertised under, United States Eastern. */
  date: string;
  /** Position on the card as listed, main event first. */
  order: number;
  /** The bout's label as announced, for example "Featherweight Title Bout". */
  label: string;
  /** Profile slugs. Red is the corner listed first. */
  red: string;
  blue: string;
  redName: string;
  blueName: string;
  /** Null for a bout with no result on record: not held yet, canceled, or a no contest. */
  winner: 'red' | 'blue' | 'draw' | null;
  method: RealMethod | null;
  round: number | null;
  /** Rank shown on the card at the time: 0 for a champion, 1 to 15, null for unranked. */
  redRank: number | null;
  blueRank: number | null;
}

export function methodOf(text: string | null | undefined): RealMethod | null {
  if (!text) return null;
  const t = text.toUpperCase();
  if (t.includes('KO') || t.includes('DOCTOR')) return 'ko';
  if (t.includes('SUB')) return 'sub';
  if (t.includes('DEC')) return 'dec';
  return 'other';
}

/** One past result from a fighter's own side. */
export interface PastResult {
  date: string;
  won: boolean | null;
  method: RealMethod | null;
  opponent: string;
}

/** What the results on record say about a fighter going into a fight. */
export interface Standing {
  /** Rating from results and the opposition they came against. 1500 is an average roster fighter. */
  elo: number;
  /** Fights on record in the history, oldest first. */
  results: PastResult[];
}

export const ELO_START = 1500;
/** How far one result moves a rating. Chosen on fights before the holdout year, see tools/fit-predictor.ts. */
export const ELO_K = 80;
/** A finish says more than a decision. */
export const ELO_FINISH_BONUS = 1.15;

export function expectedScore(eloA: number, eloB: number): number {
  return 1 / (1 + 10 ** ((eloB - eloA) / 400));
}

function daysApart(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

/** Wins minus losses over the last three fights on record. */
export function recentForm(s: Standing): number {
  return s.results.slice(-3).reduce((sum, r) => sum + (r.won === true ? 1 : r.won === false ? -1 : 0), 0);
}

export function layoffDays(s: Standing, date: string): number | null {
  const last = s.results[s.results.length - 1];
  return last ? daysApart(last.date, date) : null;
}

/** Whether the last fight on record was a loss by knockout or submission. */
export function finishedLastTime(s: Standing): boolean {
  const last = s.results[s.results.length - 1];
  return !!last && last.won === false && (last.method === 'ko' || last.method === 'sub');
}

/**
 * Walks the fights in date order. `visit` sees each fight with both fighters' standing as it was
 * before the bell, and then the result is applied. `startElo` gives a rating to a fighter the
 * history has not seen before.
 */
export function walkHistory(
  fights: RealFight[],
  visit: (fight: RealFight, red: Standing, blue: Standing) => void,
  startElo: (slug: string, fight: RealFight) => number = () => ELO_START
): Map<string, Standing> {
  const standings = new Map<string, Standing>();
  // Within a card the prelims are fought first, and they are listed last.
  const ordered = [...fights].sort((a, b) => (a.date === b.date ? b.order - a.order : a.date < b.date ? -1 : 1));
  const get = (slug: string, fight: RealFight): Standing => {
    let s = standings.get(slug);
    if (!s) {
      s = { elo: startElo(slug, fight), results: [] };
      standings.set(slug, s);
    }
    return s;
  };
  for (const fight of ordered) {
    const red = get(fight.red, fight);
    const blue = get(fight.blue, fight);
    visit(fight, red, blue);
    if (fight.winner === null) continue;
    const score = fight.winner === 'red' ? 1 : fight.winner === 'blue' ? 0 : 0.5;
    const k = ELO_K * (fight.method === 'ko' || fight.method === 'sub' ? ELO_FINISH_BONUS : 1);
    const move = k * (score - expectedScore(red.elo, blue.elo));
    red.elo += move;
    blue.elo -= move;
    red.results.push({ date: fight.date, won: fight.winner === 'draw' ? null : fight.winner === 'red', method: fight.method, opponent: fight.blue });
    blue.results.push({ date: fight.date, won: fight.winner === 'draw' ? null : fight.winner === 'blue', method: fight.method, opponent: fight.red });
  }
  return standings;
}
