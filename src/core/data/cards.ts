import type { DivisionId } from '../config/divisions';
import type { RealFight } from '../predict/history';
import type { BoutPrediction } from '../predict/model';
import { dataBase } from './snapshot';

/**
 * The predicted upcoming cards, as written to public/data/cards.json by tools/build-cards.ts and
 * read by the predictions screen, the public card pages and the landing page.
 */

export interface CardBout {
  /** The bout's label as announced, for example "Featherweight Bout". */
  label: string;
  divisionId: DivisionId | null;
  rounds: 3 | 5;
  isTitleFight: boolean;
  /** Fighter ids in the snapshot, or null when that fighter is not in it. */
  aId: string | null;
  bId: string | null;
  aName: string;
  bName: string;
  /** Null when either fighter is not in the snapshot: the bout is listed, not guessed at. */
  prediction: BoutPrediction | null;
}

export interface SimulatedCard {
  slug: string;
  /** The real card's name, as announced. */
  name: string;
  /** The date the card is advertised under, United States Eastern. */
  date: string;
  city: string | null;
  bouts: CardBout[];
}

/** How the model has done on real fights, copied in so the screen can say so beside its picks. */
export interface TrackRecord {
  fights: number;
  /** Share of those fights the model's pick won. */
  accuracy: number;
  from: string;
  to: string;
  /** The closing betting line and the model on the same fights, when the odds are on record. */
  market?: { fights: number; oddsAccuracy: number; modelAccuracy: number; verdict: 'ahead' | 'level' | 'behind' } | null;
}

/** A card's picks as they stood the last time they were published before the card was fought. */
export interface PublishedCard {
  slug: string;
  name: string;
  date: string;
  publishedAt: string;
  bouts: { aId: string; bId: string; aName: string; bName: string; winA: number }[];
}

export interface SettledBout {
  aName: string;
  bName: string;
  /** Who was picked, and the chance they were given. */
  pick: string;
  win: number;
  winner: string;
  right: boolean;
}

/** A published card after it was fought: every pick against what happened. */
export interface SettledCard {
  slug: string;
  name: string;
  date: string;
  right: number;
  total: number;
  bouts: SettledBout[];
}

/**
 * Marks a published card against the real results.
 *
 * Only bouts that were fought as announced and had a winner count: a bout that fell off the card,
 * a late replacement, a draw or a no contest is left out of both the picks right and the total,
 * because no pick was made on the fight that happened. Returns null until the card has a result.
 */
export function settleCard(card: PublishedCard, fights: RealFight[]): SettledCard | null {
  const slugOf = (id: string) => id.replace(/^ufc-/, '');
  const onCard = fights.filter((f) => f.event === card.slug);
  const bouts: SettledBout[] = [];
  for (const b of card.bouts) {
    const pair = [slugOf(b.aId), slugOf(b.bId)];
    const f = onCard.find((x) => pair.includes(x.red) && pair.includes(x.blue));
    if (!f || (f.winner !== 'red' && f.winner !== 'blue')) continue;
    const aWon = (f.winner === 'red' ? f.red : f.blue) === pair[0];
    const pickA = b.winA >= 0.5;
    bouts.push({ aName: b.aName, bName: b.bName, pick: pickA ? b.aName : b.bName, win: pickA ? b.winA : 1 - b.winA, winner: aWon ? b.aName : b.bName, right: pickA === aWon });
  }
  if (!bouts.length) return null;
  return { slug: card.slug, name: card.name, date: card.date, right: bouts.filter((b) => b.right).length, total: bouts.length, bouts };
}

export interface CardsFile {
  generatedAt: string;
  snapshotDate: string;
  trackRecord: TrackRecord | null;
  cards: SimulatedCard[];
  /** Cards these predictions were published for and that have since been fought, newest first. */
  settled?: SettledCard[];
}

/** The first card that has not happened yet, or null. Dates are compared as plain ISO days. */
export function nextCard(file: CardsFile | null | undefined, today: string): SimulatedCard | null {
  if (!file) return null;
  return [...file.cards].sort((a, b) => (a.date < b.date ? -1 : 1)).find((c) => c.date >= today) ?? null;
}

/** The most likely single result of a bout: who, how, and how often. */
export function likeliest(bout: CardBout): { name: string; method: 'ko' | 'sub' | 'dec'; win: number } | null {
  const p = bout.prediction;
  if (!p) return null;
  const aWins = p.a.win >= p.b.win;
  const side = aWins ? p.a : p.b;
  const method = (['ko', 'sub', 'dec'] as const).reduce((best, k) => (side[k] > side[best] ? k : best), 'ko' as 'ko' | 'sub' | 'dec');
  return { name: aWins ? bout.aName : bout.bName, method, win: side.win };
}

/**
 * Reads the predicted cards. A missing or unreadable file is not an error anywhere it is used:
 * the cards are an extra, so the caller simply shows nothing.
 */
export async function loadCards(): Promise<CardsFile | null> {
  try {
    const res = await fetch(`${dataBase()}cards.json`);
    if (!res.ok) return null;
    return (await res.json()) as CardsFile;
  } catch {
    return null;
  }
}
