/**
 * Builds the predicted upcoming cards.
 *
 * Reads the real fight cards the roster crawl already cached and keeps the announced ones that have
 * not happened yet. Who wins each bout comes from the prediction model (src/core/predict/model.ts),
 * which is fitted to and scored on real results. How it ends comes from fighting the bout a
 * thousand times in the game's own engine, whose split between knockout, submission and decision
 * holds up against real fights where its win odds do not.
 *
 * Input:  data/raw-ingest/roster-discovery.json, the cached event pages under data/raw/ufc-com,
 *         and the latest snapshot in public/data.
 * Output: public/data/cards.json
 *
 * Run with:  npx vite-node tools/build-cards.ts [--fights=1000] [--cards=3]
 *
 * Nothing is fetched here. Run tools/ingest/roster.mjs first to pick up newly announced cards.
 * A bout is only simulated when both fighters are in the snapshot; one that is not is listed as
 * announced with no numbers, never filled in with a guess.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { divisionFromLabel } from '../src/core/config/divisions';
import type { SnapshotFile } from '../src/core/data/snapshot';
import type { CardBout, CardsFile, SimulatedCard } from '../src/core/data/cards';
import { ELO_START, finishedLastTime, layoffDays, recentForm, walkHistory, type RealFight } from '../src/core/predict/history';
import { CALIBRATION, combine, winProbability, type CornerFacts } from '../src/core/predict/model';
import { simulateMatchup } from '../src/core/sim/matchup';
import { ovrRaw, type Fighter } from '../src/core/types/fighter';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DATA = join(ROOT, 'public', 'data');
const CACHE = join(ROOT, 'data', 'raw', 'ufc-com');
const arg = (name: string, fallback: number) => {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? Number(a.split('=')[1]) : fallback;
};
const FIGHTS = arg('fights', 1000);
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
const standings = existsSync(historyPath)
  ? walkHistory((JSON.parse(readFileSync(historyPath, 'utf8')) as { fights: RealFight[] }).fights, () => undefined)
  : new Map();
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

function seedFor(text: string): number {
  return createHash('sha1').update(text).digest().readUInt32BE(0);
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
      const sim = simulateMatchup(a, b, { divisionId, scheduledRounds: rounds, isTitleFight, date, seed: seedFor(`${slug}:${a.id}:${b.id}`), fights: FIGHTS });
      prediction = combine(winProbability(factsFor(a, date), factsFor(b, date)), sim.a, sim.b);
    }
    bouts.push({ label, divisionId, rounds, isTitleFight, aId: a?.id ?? null, bId: b?.id ?? null, aName: a?.name ?? red.name, bName: b?.name ?? blue.name, prediction });
  });
  // A card announced with only a headliner is not worth a page yet.
  if (bouts.filter((b) => b.prediction).length < 3) continue;
  cards.push({ slug, name: title, date, city, bouts });
  console.log(`${date} ${title}: ${bouts.length} bouts, ${bouts.filter((b) => b.prediction).length} predicted`);
}

const trackRecord = CALIBRATION.fights > 0 ? { fights: CALIBRATION.fights, accuracy: CALIBRATION.accuracy, from: CALIBRATION.from, to: CALIBRATION.to } : null;
const out: CardsFile = { generatedAt: new Date().toISOString(), snapshotDate: snapshot.meta.snapshotDate, fightsPerBout: FIGHTS, trackRecord, cards };
writeFileSync(join(DATA, 'cards.json'), JSON.stringify(out));
console.log(`cards: ${cards.length} written to public/data/cards.json`);
