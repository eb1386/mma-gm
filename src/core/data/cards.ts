import type { DivisionId } from '../config/divisions';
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
}

export interface CardsFile {
  generatedAt: string;
  snapshotDate: string;
  /** Simulated fights per bout behind the split between knockout, submission and decision. */
  fightsPerBout: number;
  trackRecord: TrackRecord | null;
  cards: SimulatedCard[];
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
