/**
 * Builds the predicted upcoming cards.
 *
 * Reads the real fight cards the roster crawl already cached and keeps the announced ones that have
 * not happened yet. Who wins each bout comes from the prediction model (src/core/predict/model.ts).
 * How it ends comes from the two fighters' real records (src/core/predict/method.ts). Both are
 * fitted to and scored on real results by tools/backtest-predictor.ts; neither uses the fight engine.
 *
 * It also keeps what was published for each card before it was fought, and marks those picks
 * against the results once they are in.
 *
 * Input:  data/raw-ingest/roster-discovery.json, the cached event pages under data/raw/ufc-com,
 *         data/raw-ingest/fights.json, and the latest snapshot in public/data.
 * Output: public/data/cards.json and data/raw-ingest/published-predictions.json
 *
 * Run with:  npx vite-node tools/build-cards.ts [--cards=3]
 *
 * Nothing is fetched here. Run tools/ingest/roster.mjs first to pick up newly announced cards.
 * A bout is only predicted when both fighters are in the snapshot; one that is not is listed as
 * announced with no numbers, never filled in with a guess.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { divisionFromLabel } from '../src/core/config/divisions';
import type { SnapshotFile } from '../src/core/data/snapshot';
import { settleCard, type CardBout, type CardsFile, type PublishedCard, type SettledCard, type SimulatedCard } from '../src/core/data/cards';
import { ELO_START, finishedLastTime, layoffDays, recentForm, walkHistory, type RealFight } from '../src/core/predict/history';
import { predictBout, tallyOf, winsElsewhere } from '../src/core/predict/method';
import { CALIBRATION, winProbability, type CornerFacts } from '../src/core/predict/model';
import { ovrRaw, type Fighter } from '../src/core/types/fighter';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DATA = join(ROOT, 'public', 'data');
const CACHE = join(ROOT, 'data', 'raw', 'ufc-com');
const arg = (name: string, fallback: number) => {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? Number(a.split('=')[1]) : fallback;
};
const MAX_CARDS = arg('cards', 3);

const index = JSON.parse(readFileSync(join(DATA, 'snapshots.json'), 'utf8')) as { snapshots: { file: string; isLatest?: boolean }[] };
const latest = index.snapshots.find((s) => s.isLatest) ?? index.snapshots[index.snapshots.length - 1];
const snapshot = JSON.parse(readFileSync(join(DATA, latest.file), 'utf8')) as SnapshotFile;
const fighters = new Map((snapshot.fighters as Fighter[]).map((f) => [f.id, f]));
const discovery = JSON.parse(readFileSync(join(ROOT, 'data', 'raw-ingest', 'roster-discovery.json'), 'utf8')) as {
  events: Record<string, { date: string | null; fighters: string[]; done: boolean }>;
};

// Where every fighter stands on results, layoff and form, from the real fights on record.
const historyPath = join(ROOT, 'data', 'raw-ingest', 'fights.json');
const realFights = existsSync(historyPath) ? (JSON.parse(readFileSync(historyPath, 'utf8')) as { fights: RealFight[] }).fights : [];
const standings = walkHistory(realFights, () => undefined);
function factsFor(f: Fighter, date: string): CornerFacts {
  const s = standings.get(f.id.replace(/^ufc-/, '')) ?? { elo: ELO_START, results: [] };
  return {
    ovr: ovrRaw(f.ratings),
    age: f.ageAtSnapshot ?? null,
    heightIn: f.heightIn ?? null,
    reachIn: f.reachIn ?? null,
    elo: s.elo,
    form: recentForm(s),
    layoffDays: layoffDays(s, date),
    finishedLast: finishedLastTime(s),
  };
}

// The fight record, and the rest of the career's wins from the profile's totals.
const tallyFor = (f: Fighter) => {
  const standing = standings.get(f.id.replace(/^ufc-/, ''));
  const career = f.record.wins > 0 ? { ko: f.methods.koWins, sub: f.methods.subWins, dec: f.methods.decWins } : null;
  return tallyOf(standing, career ? winsElsewhere(career, tallyOf(standing, null, snapshot.meta.snapshotDate).wins) : null);
};

const decode = (s: string) =>
  s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function cached(slug: string): string | null {
  const h = createHash('sha1').update(`https://www.ufc.com/event/${slug}`).digest('hex');
  const path = join(CACHE, h.slice(0, 2), `${h}.html`);
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

const today = new Date().toISOString().slice(0, 10);
const upcoming = Object.entries(discovery.events)
  .filter(([, e]) => e.date && e.date >= today && !e.done)
  .sort((x, y) => (x[1].date! < y[1].date! ? -1 : 1));

const cards: SimulatedCard[] = [];
for (const [slug] of upcoming) {
  if (cards.length >= MAX_CARDS) break;
  const html = cached(slug);
  if (!html) continue;
  const timestamp = html.match(/data-timestamp="(\d+)"/);
  if (!timestamp) continue;
  // The date in the city the card is held in is not published, so the United States Eastern date
  // is used, which is the date the card is advertised under.
  const date = new Date(Number(timestamp[1]) * 1000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const title = decode(html.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? slug).split('|')[0].trim();
  const venue = html.match(/field--name-venue[^>]*>([\s\S]*?)<\/div>/);
  // Only the city and country. The building's name is a trademark the game does not use.
  // The page gives "Building, City" and the country on its own line.
  const place = venue
    ? venue[1]
        .replace(/<[^>]+>/g, ' ')
        .split(',')
        .slice(1)
        .join(',')
        .split(/\n/)
        .map((part) => decode(part))
        .filter(Boolean)
    : [];
  const city = place.length ? place.join(', ') : null;

  const bouts: CardBout[] = [];
  const blocks = html.split('class="c-listing-fight"').slice(1);
  blocks.forEach((block, i) => {
    const label = decode(block.match(/c-listing-fight__class-text">([\s\S]*?)</)?.[1] ?? '');
    const corner = (colour: 'red' | 'blue') => {
      const m = block.match(new RegExp(`corner-name--${colour}">\\s*<a href="[^"]*/athlete/([a-z0-9-]+)"[^>]*>([\\s\\S]*?)</a>`));
      return m ? { slug: m[1], name: decode(m[2]) } : null;
    };
    const red = corner('red');
    const blue = corner('blue');
    if (!red || !blue) return;
    const a = fighters.get(`ufc-${red.slug}`) ?? null;
    const b = fighters.get(`ufc-${blue.slug}`) ?? null;
    const isTitleFight = /title/i.test(label);
    // The first bout listed is the main event, which is five rounds, as every title fight is.
    const rounds: 3 | 5 = i === 0 || isTitleFight ? 5 : 3;
    const divisionId = divisionFromLabel(label.replace(/\s*(Title\s+)?Bout\s*$/i, '')) ?? a?.divisionId ?? b?.divisionId ?? null;
    let prediction = null;
    if (a && b && divisionId) {
      // Who wins from the win model; how from the two fighters' records. Neither uses the fight engine.
      prediction = predictBout(CALIBRATION.method, winProbability(factsFor(a, date), factsFor(b, date)), tallyFor(a), tallyFor(b), divisionId, rounds);
    }
    bouts.push({ label, divisionId, rounds, isTitleFight, aId: a?.id ?? null, bId: b?.id ?? null, aName: a?.name ?? red.name, bName: b?.name ?? blue.name, prediction });
  });
  // A card announced with only a headliner is not worth a page yet.
  if (bouts.filter((b) => b.prediction).length < 3) continue;
  cards.push({ slug, name: title, date, city, bouts });
  console.log(`${date} ${title}: ${bouts.length} bouts, ${bouts.filter((b) => b.prediction).length} predicted`);
}

// ---------------------------------------------------------------- the running record
// What was published for each card before it was fought is kept, so that once the results are in
// the picks can be marked in public. A card's entry is rewritten on every run until its date, then
// never again: the record is of what was said beforehand, not of a model refitted afterwards.
const PUBLISHED = join(ROOT, 'data', 'raw-ingest', 'published-predictions.json');
const published: { cards: Record<string, PublishedCard> } = existsSync(PUBLISHED) ? JSON.parse(readFileSync(PUBLISHED, 'utf8')) : { cards: {} };
for (const card of cards) {
  if (card.date < today) continue;
  published.cards[card.slug] = {
    slug: card.slug,
    name: card.name,
    date: card.date,
    publishedAt: new Date().toISOString(),
    bouts: card.bouts.filter((b) => b.prediction && b.aId && b.bId).map((b) => ({ aId: b.aId!, bId: b.bId!, aName: b.aName, bName: b.bName, winA: Math.round(b.prediction!.a.win * 10000) / 10000 })),
  };
}
writeFileSync(PUBLISHED, JSON.stringify(published, null, 1));
const settled = Object.values(published.cards)
  .filter((c) => c.date < today)
  .map((c) => settleCard(c, realFights))
  .filter((c): c is SettledCard => c !== null)
  .sort((x, y) => (x.date < y.date ? 1 : -1));
if (settled.length) {
  const right = settled.reduce((t, c) => t + c.right, 0);
  const total = settled.reduce((t, c) => t + c.total, 0);
  console.log(`published cards since fought: ${settled.length}, picks right ${right} of ${total}`);
}

const market = CALIBRATION.market
  ? { fights: CALIBRATION.market.fights, oddsAccuracy: CALIBRATION.market.odds.accuracy, modelAccuracy: CALIBRATION.market.model.accuracy, verdict: CALIBRATION.market.verdict }
  : null;
const trackRecord = CALIBRATION.fights > 0 ? { fights: CALIBRATION.fights, accuracy: CALIBRATION.accuracy, from: CALIBRATION.from, to: CALIBRATION.to, market } : null;
const out: CardsFile = { generatedAt: new Date().toISOString(), snapshotDate: snapshot.meta.snapshotDate, trackRecord, cards, settled };
writeFileSync(join(DATA, 'cards.json'), JSON.stringify(out));
console.log(`cards: ${cards.length} written to public/data/cards.json`);
