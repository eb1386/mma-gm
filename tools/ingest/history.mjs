#!/usr/bin/env node
// Past fight cards, for the prediction model's fight history.
//
// The roster crawl reads recent cards to discover fighters. A prediction model needs more than who
// is on the roster: it needs who beat whom, going back years, so that a fighter's standing can be
// worked out from the opposition they actually faced. This walks the public events list further
// back and caches each finished card's page. It fetches no fighter profiles.
//
// Compliance is the same as every other crawl here: one connection, the published 15 second crawl
// delay, every response cached. A finished card does not change, so the cache never expires and a
// re-run costs nothing.
//
// Usage: node tools/ingest/history.mjs [--since=2019-01-01] [--from-page=0] [--pages=80]

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PoliteFetcher, DEFAULT_DELAY_MS } from './http.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OUT_DIR = join(ROOT, 'data', 'raw-ingest');
const CACHE_DIR = join(ROOT, 'data', 'raw', 'ufc-com');
const arg = (name, fallback) => {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.split('=')[1] : fallback;
};
const SINCE = arg('since', '2019-01-01');
const FROM_PAGE = Number(arg('from-page', 0));
const MAX_PAGES = Number(arg('pages', 80));

const log = (msg) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
const eventLinks = (html) => [...new Set([...html.matchAll(/href="(?:https:\/\/www\.ufc\.com)?\/event\/([a-z0-9-]+)"/g)].map((m) => m[1]))];
const eventDate = (html) => {
  const ts = html.match(/data-timestamp="(\d+)"/);
  return ts ? new Date(Number(ts[1]) * 1000).toISOString().slice(0, 10) : null;
};

mkdirSync(OUT_DIR, { recursive: true });
const outPath = join(OUT_DIR, 'event-history.json');
const store = existsSync(outPath) ? JSON.parse(readFileSync(outPath, 'utf8')) : { events: {} };
// The list pages are read fresh each run (they shift as cards are added); card pages are kept forever.
// One fetcher for both, so the crawl delay holds between a list page and the card after it.
const fetcher = new PoliteFetcher({ cacheDir: CACHE_DIR, delayMs: DEFAULT_DELAY_MS, log });
const HOUR = 3600 * 1000;
const get = (url, maxAgeHours) => {
  fetcher.maxAgeMs = maxAgeHours * HOUR;
  return fetcher.get(url);
};
const today = new Date().toISOString().slice(0, 10);

let reachedCutoff = false;
let empty = 0;
let stale = 0;
for (let page = FROM_PAGE; page < FROM_PAGE + MAX_PAGES && !reachedCutoff && empty < 2; page++) {
  const res = await get(page === 0 ? 'https://www.ufc.com/events' : `https://www.ufc.com/events?page=${page}`, 24);
  if (!res.ok) {
    log(`events page ${page} failed (${res.reason}); stopping`);
    break;
  }
  const slugs = eventLinks(res.body);
  log(`events page ${page}: ${slugs.length} cards`);
  empty = slugs.length === 0 ? empty + 1 : 0;
  let pageOldest = null;
  let fresh = 0;
  for (const slug of slugs) {
    let date = store.events[slug]?.date ?? null;
    if (!store.events[slug]) {
      const ev = await get(`https://www.ufc.com/event/${slug}`, 24 * 365 * 50);
      if (!ev.ok) {
        log(`  ${slug} failed (${ev.reason})`);
        continue;
      }
      date = eventDate(ev.body);
      // An upcoming card is not history yet, and its page will change: leave it for a later run.
      if (date && date < today) {
        store.events[slug] = { date };
        fresh++;
      }
      log(`  ${slug} ${date ?? '?'}`);
      writeFileSync(outPath, JSON.stringify(store, null, 2));
    }
    if (date && (!pageOldest || date < pageOldest)) pageOldest = date;
  }
  // The list mixes upcoming and past cards on its first pages, so the cutoff is judged on a whole page.
  if (pageOldest && pageOldest < SINCE) reachedCutoff = true;
  // Past its last page the list serves its first page again, and a refresh only needs the pages
  // that hold something new. Two pages in a row with nothing new means the rest is already here.
  stale = fresh === 0 ? stale + 1 : 0;
  if (stale >= 2 && page > 1) break;
}
log(`done: ${Object.keys(store.events).length} past cards on record`);
