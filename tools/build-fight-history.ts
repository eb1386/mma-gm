/**
 * Builds the record of real fight results the prediction model learns from and is scored against.
 *
 * Reads every fight card page the crawlers have cached (tools/ingest/roster.mjs for recent cards,
 * tools/ingest/history.mjs for older ones) and writes one row per bout: who fought, who won, how,
 * and the rank each held on the card at the time.
 *
 * Input:  data/raw-ingest/roster-discovery.json, data/raw-ingest/event-history.json and the cached
 *         pages under data/raw/ufc-com.
 * Output: data/raw-ingest/fights.json
 *
 * Run with:  npx vite-node tools/build-fight-history.ts
 * Nothing is fetched here.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { methodOf, type RealFight } from '../src/core/predict/history';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const INGEST = join(ROOT, 'data', 'raw-ingest');
const CACHE = join(ROOT, 'data', 'raw', 'ufc-com');

const decode = (s: string) =>
  s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const slugs = new Set<string>();
for (const file of ['roster-discovery.json', 'event-history.json']) {
  const path = join(INGEST, file);
  if (!existsSync(path)) continue;
  for (const slug of Object.keys((JSON.parse(readFileSync(path, 'utf8')) as { events: Record<string, unknown> }).events)) slugs.add(slug);
}

function rank(text: string | undefined): number | null {
  if (!text) return null;
  if (text === 'C') return 0;
  const n = Number(text);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const fights: RealFight[] = [];
let cards = 0;
for (const slug of slugs) {
  const hash = createHash('sha1').update(`https://www.ufc.com/event/${slug}`).digest('hex');
  const path = join(CACHE, hash.slice(0, 2), `${hash}.html`);
  if (!existsSync(path)) continue;
  const html = readFileSync(path, 'utf8');
  const timestamp = html.match(/data-timestamp="(\d+)"/);
  if (!timestamp) continue;
  const date = new Date(Number(timestamp[1]) * 1000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  cards++;
  html
    .split('class="c-listing-fight"')
    .slice(1)
    .forEach((block, order) => {
      const corner = (colour: 'red' | 'blue') => {
        const m = block.match(new RegExp(`corner-name--${colour}">\\s*<a href="[^"]*/athlete/([a-z0-9-]+)"[^>]*>([\\s\\S]*?)</a>`));
        return m ? { slug: m[1], name: decode(m[2]) } : null;
      };
      const red = corner('red');
      const blue = corner('blue');
      if (!red || !blue) return;
      const outcome = (colour: 'red' | 'blue') => block.match(new RegExp(`c-listing-fight__corner-body--${colour}">[\\s\\S]*?c-listing-fight__outcome(?:--(\\w+))?">`))?.[1] ?? null;
      const ro = outcome('red');
      const bo = outcome('blue');
      // A result counts only when the two corners agree on it. A page that marks both as winners,
      // or one and not the other, is a no contest, an overturned result or a bout that fell out.
      const winner = ro === 'win' && bo === 'loss' ? 'red' : ro === 'loss' && bo === 'win' ? 'blue' : ro === 'draw' && bo === 'draw' ? 'draw' : null;
      const label = decode(block.match(/c-listing-fight__class-text">([\s\S]*?)</)?.[1] ?? '');
      const header = block.match(/c-listing-fight__class--desktop">([\s\S]*?)c-listing-fight__ranks-row/)?.[1] ?? '';
      const [before, after] = header.split('c-listing-fight__class-text');
      const rankIn = (part: string | undefined) => rank(part?.match(/<span>\s*#?(\w+)\s*<\/span>/)?.[1]);
      const round = Number(block.match(/result-text round">([^<]*)</)?.[1]);
      fights.push({
        event: slug,
        date,
        order,
        label,
        red: red.slug,
        blue: blue.slug,
        redName: red.name,
        blueName: blue.name,
        winner,
        method: winner ? methodOf(block.match(/result-text method">([^<]*)</)?.[1]) : null,
        round: winner && Number.isFinite(round) && round > 0 ? round : null,
        redRank: rankIn(before),
        blueRank: rankIn(after),
      });
    });
}
fights.sort((a, b) => (a.date === b.date ? (a.event === b.event ? a.order - b.order : a.event < b.event ? -1 : 1) : a.date < b.date ? -1 : 1));
writeFileSync(join(INGEST, 'fights.json'), JSON.stringify({ builtAt: new Date().toISOString(), fights }));
const decided = fights.filter((f) => f.winner === 'red' || f.winner === 'blue');
console.log(`fights: ${fights.length} bouts on ${cards} cards, ${decided.length} with a winner, ${decided[0]?.date} to ${decided[decided.length - 1]?.date}`);
console.log(`red corner won ${((100 * decided.filter((f) => f.winner === 'red').length) / decided.length).toFixed(1)}%`);
