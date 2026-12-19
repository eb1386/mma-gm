#!/usr/bin/env node
// Closing betting odds for finished cards, to measure the prediction model against.
//
// The model's own score says how often its pick won. That number means little alone: the question
// a reader asks is whether it is any better than the betting line, which is the best public
// forecast of a fight there is. This reads the closing lines for the cards the model is scored on
// from a public odds archive, so tools/backtest-predictor.ts can score both on the same fights.
//
// The odds are used only for that comparison. They are not an input to any prediction.
//
// Compliance: the archive's robots.txt allows everything but its admin path and publishes no crawl
// delay; this uses one connection, five seconds between requests, and caches every page. A card
// that finished more than a week ago is never fetched twice.
//
// Usage: node tools/ingest/odds.mjs [--since=2026-07-29]

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PoliteFetcher } from './http.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OUT_DIR = join(ROOT, 'data', 'raw-ingest');
const SITE = 'https://www.bestfightodds.com';
const arg = (name, fallback) => {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.split('=')[1] : fallback;
};
const ledgerPath = join(OUT_DIR, 'rating-ledger.json');
const firstRoster = existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath, 'utf8')).entries[0]?.date : null;
const SINCE = arg('since', firstRoster ?? '2026-07-29');
const log = (msg) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
const DAY = 86400000;

const fetcher = new PoliteFetcher({ cacheDir: join(ROOT, 'data', 'raw', 'odds'), delayMs: 5000, log });
const get = (url, maxAgeHours) => {
  if (new URL(url).pathname.startsWith('/cnadm/')) return { ok: false, reason: 'disallowed-by-robots' };
  fetcher.maxAgeMs = maxAgeHours * 3600 * 1000;
  return fetcher.get(url);
};

const decode = (s) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&#0?39;/g, "'")
    .replace(/&#189;/g, '½')
    .replace(/&quot;/g, '"')
    .replace(/<[^>]+>/g, '')
    .trim();
/** The chance a moneyline implies, bookmaker's margin still in it. */
const implied = (line) => {
  const n = Number(line);
  return n > 0 ? 100 / (n + 100) : -n / (-n + 100);
};
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** Every bout on an event page: the two names, each book's closing line, and the method lines. */
function parseEvent(html, columns) {
  const tables = [...html.matchAll(/<table class="odds-table/g)].map((m) => m.index);
  if (tables.length < 2) return [];
  let table = html.slice(tables[1]);
  table = table.slice(table.indexOf('<tbody>'), table.indexOf('</table>'));
  const bouts = [];
  let current = null;
  for (const [, attrs, inner] of table.matchAll(/<tr([^>]*)>([\s\S]*?)<\/tr>/g)) {
    const head = inner.match(/<th scope="row"[^>]*>([\s\S]*?)<\/th>/);
    const label = head ? decode(decode(head[1])) : '';
    const lines = {};
    for (const [, book, line] of inner.matchAll(/data-li="\[(\d+),\d,\d+(?:,\d+,\d+)?\]"><span[^>]*>([+-]\d+)<\/span>/g)) lines[book] = line;
    if (attrs.includes('class="pr"')) {
      if (current) current.props.push({ label, lines });
    } else if (/data-admin-matchup="\d+"/.test(inner)) {
      current = { a: label, aLines: lines, b: null, bLines: {}, props: [] };
      bouts.push(current);
    } else if (current && current.b === null) {
      current.b = label;
      current.bLines = lines;
    }
  }
  return bouts.filter((b) => b.b).map((b) => summarize(b, columns));
}

function summarize(bout, columns) {
  // Sportsbooks only. The exchange style markets on the page keep trading while the fight is on,
  // so the last price they show is the result, not a forecast.
  const book = (id) => columns[id] && !/polymarket|kalshi/i.test(columns[id]);
  const fair = [];
  for (const id of Object.keys(bout.aLines)) {
    if (!book(id) || !(id in bout.bLines)) continue;
    const a = implied(bout.aLines[id]);
    const b = implied(bout.bLines[id]);
    fair.push(a / (a + b));
  }
  const prop = (label) => {
    const p = bout.props.find((x) => x.label.toLowerCase() === label.toLowerCase());
    return p ? median(Object.entries(p.lines).filter(([id]) => book(id)).map(([, line]) => implied(line))) : null;
  };
  const surname = (name) => {
    // Method lines are labelled by surname, which may be more than one word.
    const hit = bout.props.map((p) => p.label.match(/^(.*) wins by decision$/i)?.[1]).filter(Boolean).find((s) => name.toLowerCase().endsWith(s.toLowerCase()));
    return hit ?? null;
  };
  const sa = surname(bout.a);
  const sb = surname(bout.b);
  let methods = null;
  if (sa && sb && sa !== sb) {
    const raw = [prop(`${sa} wins by TKO/KO`), prop(`${sa} wins by submission`), prop(`${sa} wins by decision`), prop(`${sb} wins by TKO/KO`), prop(`${sb} wins by submission`), prop(`${sb} wins by decision`)];
    if (raw.every((v) => v !== null)) {
      // Six outcomes that cannot happen together: scale them to add to one, which takes the margin out.
      const total = raw.reduce((s, v) => s + v, 0);
      const [ako, asub, adec, bko, bsub, bdec] = raw.map((v) => Math.round((v / total) * 10000) / 10000);
      methods = { a: { ko: ako, sub: asub, dec: adec }, b: { ko: bko, sub: bsub, dec: bdec } };
    }
  }
  const yes = prop('Fight goes to decision');
  const no = prop("Fight doesn't go to decision");
  return {
    a: bout.a,
    b: bout.b,
    books: fair.length,
    winA: fair.length ? Math.round(median(fair) * 10000) / 10000 : null,
    distance: yes !== null && no !== null ? Math.round((yes / (yes + no)) * 10000) / 10000 : null,
    methods,
  };
}

mkdirSync(OUT_DIR, { recursive: true });
const sitemap = await get(`${SITE}/sitemap-events.xml`, 24);
if (!sitemap.ok) {
  log(`the events list failed (${sitemap.reason}); nothing written`);
  process.exit(1);
}
const today = new Date().toISOString().slice(0, 10);
const events = [...sitemap.body.matchAll(/\/events\/([a-z0-9-]+?)-(\d+)<\/loc>(?:\s*<lastmod>([^<]*)<\/lastmod>)?/g)]
  .map(([, slug, id, lastmod]) => ({ slug, id, date: (lastmod ?? '').slice(0, 10) }))
  // Any card with the promotion in its name (some are titled the other way round), not its grappling cards.
  .filter((e) => /(^|-)ufc(-|$)/.test(e.slug) && !e.slug.includes('bjj'))
  // The list's date is when the page last changed, a day or two either side of the card.
  .filter((e) => e.date >= new Date(Date.parse(SINCE) - 3 * DAY).toISOString().slice(0, 10) && e.date <= today)
  .sort((a, b) => (a.date < b.date ? -1 : 1));
log(`${events.length} cards since ${SINCE}`);

const matchups = [];
for (const e of events) {
  const settled = Date.parse(today) - Date.parse(e.date) > 7 * DAY;
  const res = await get(`${SITE}/events/${e.slug}-${e.id}`, settled ? 24 * 365 * 20 : 24);
  if (!res.ok) {
    log(`  ${e.slug}-${e.id}: failed (${res.reason ?? res.status})`);
    continue;
  }
  const head = res.body.match(/<thead>([\s\S]*?)<\/thead>/g)?.[1] ?? '';
  const columns = Object.fromEntries([...head.matchAll(/<th scope="col" data-b="(\d+)"><a[^>]*>([^<]+)<\/a>/g)].map(([, id, name]) => [id, name]));
  const title = decode(res.body.match(/<h1>([\s\S]*?) Odds<\/h1>/)?.[1] ?? e.slug);
  const bouts = parseEvent(res.body, columns);
  for (const b of bouts) matchups.push({ event: title, around: e.date, ...b });
  log(`  ${e.date} ${title}: ${bouts.length} bouts, ${bouts.filter((b) => b.winA !== null).length} with a closing line`);
}

writeFileSync(join(OUT_DIR, 'closing-odds.json'), JSON.stringify({ builtAt: new Date().toISOString(), source: SITE, since: SINCE, matchups }, null, 1));
log(`closing-odds.json: ${matchups.length} bouts, ${matchups.filter((m) => m.winA !== null).length} with a closing line, ${matchups.filter((m) => m.methods).length} with method lines`);
