/**
 * Builds the public, crawlable pages: one per real fighter, one per division, and an index.
 *
 * The game itself is an app behind JavaScript, and a search engine landing on it saw one page with
 * one title. In a month of traffic, search sent well under one percent of visits. These pages are
 * plain HTML written at build time from the same snapshot the game plays from, so each fighter and
 * division has an address, a title and real content, and each one leads into the game.
 *
 * Input:  public/data/snapshots.json and the snapshot it marks as latest, dist/ from the app build.
 * Output: dist/fighters.html, dist/fighters/<slug>.html, dist/divisions/<id>.html, dist/cards.html,
 *         dist/cards/<slug>.html, dist/sitemap.xml, dist/robots.txt.
 *
 * The card pages come from public/data/cards.json, which tools/build-cards.ts writes: each real
 * upcoming card with the prediction for every bout. They are the search engine's copy of the
 * predictions screen in the game, and link into it.
 *
 * Run with:  npx vite-node tools/build-pages.ts   (npm run build does it after the app build)
 *
 * What a page may say is the same rule as the game: sourced facts are shown as sourced with their
 * date, ratings are labelled as this game's model values, and nothing is presented as official.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIVISIONS, DIVISION_BY_ID } from '../src/core/config/divisions';
import { GAME_NAME, PROMOTION_ABBREVIATION } from '../src/core/config/branding';
import { likeliest, type CardBout, type CardsFile, type SimulatedCard } from '../src/core/data/cards';
import type { SnapshotFile } from '../src/core/data/snapshot';
import { ovrDisplayed, RATING_KEYS, RATING_LONG_LABEL, type Fighter } from '../src/core/types/fighter';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DATA = join(ROOT, 'public', 'data');
const DIST = join(ROOT, 'dist');
/** The address the site is served from. Sitemap and canonical links must be absolute. */
const SITE = (process.env.SITE_URL ?? 'https://mma-gm.vercel.app').replace(/\/$/, '');

if (!existsSync(DIST)) {
  console.error('dist/ does not exist. Run the app build first.');
  process.exit(1);
}

const index = JSON.parse(readFileSync(join(DATA, 'snapshots.json'), 'utf8')) as { snapshots: { file: string; isLatest?: boolean }[] };
const latest = index.snapshots.find((s) => s.isLatest) ?? index.snapshots[index.snapshots.length - 1];
const snapshot = JSON.parse(readFileSync(join(DATA, latest.file), 'utf8')) as SnapshotFile;
const asOf = snapshot.meta.snapshotDate;
const asOfText = new Date(`${asOf}T00:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

const fighters = (snapshot.fighters as Fighter[]).filter((f) => f.isRealPerson && !f.retired);
const fighterById = new Map(fighters.map((f) => [f.id, f]));
const cardsPath = join(DATA, 'cards.json');
const cardsFile = existsSync(cardsPath) ? (JSON.parse(readFileSync(cardsPath, 'utf8')) as CardsFile) : null;
/** Build day, United States Eastern, the same clock the card dates are on. */
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
// A card stays up for a week after it happens, so a link posted before it still lands somewhere.
const weekAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 7 * 86400000).toISOString().slice(0, 10);
const cards = (cardsFile?.cards ?? []).filter((c) => c.date >= weekAgo).sort((a, b) => (a.date < b.date ? -1 : 1));
const cardUrl = (c: SimulatedCard) => `/cards/${c.slug}`;
const gymName = new Map((snapshot.gyms as { id: string; name: string }[]).map((g) => [g.id, g.name]));

const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const slugOf = (f: Fighter) => f.id.replace(/^ufc-/, '');
const fighterUrl = (f: Fighter) => `/fighters/${slugOf(f)}`;
const divisionUrl = (id: string) => `/divisions/${id}`;
const playUrl = (source: string) => `/?utm_source=${source}`;

function recordText(f: Fighter): string {
  const r = f.record;
  return `${r.wins}-${r.losses}${r.draws ? `-${r.draws}` : ''}`;
}

function heightText(inches: number | null): string | null {
  if (!inches) return null;
  return `${Math.floor(inches / 12)}'${Math.round(inches % 12)}"`;
}

function standing(f: Fighter): string {
  const division = DIVISION_BY_ID[f.divisionId].name;
  if (f.isChampion) return `${division} champion`;
  if (f.isInterimChampion) return `Interim ${division} champion`;
  if (f.ranking) return `Number ${f.ranking} at ${division}`;
  return `${division}, unranked`;
}

function ratingClass(v: number): string {
  return v >= 90 ? 'r90' : v >= 80 ? 'r80' : v >= 70 ? 'r70' : v >= 50 ? 'r50' : 'r0';
}

const CSS = `
:root{--bg:#12151a;--raised:#171b22;--inset:#0e1116;--border:#262c36;--strong:#333b47;--text:#dfe4ec;--dim:#98a2b3;--faint:#6b7482;--accent:#d3202a;--link:#6ba4f8;--gold:#c9a227}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:13px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif}
a{color:var(--link);text-decoration:none}a:hover{text-decoration:underline}
header.site{display:flex;align-items:center;gap:12px;padding:10px 16px;border-bottom:1px solid var(--border);background:var(--raised)}
header.site .brand{font-weight:700;color:var(--text);letter-spacing:.04em}
header.site nav{display:flex;gap:14px;flex:1;min-width:0;overflow-x:auto;white-space:nowrap;scrollbar-width:none}
@media(max-width:700px){header.site{flex-wrap:wrap}header.site nav{order:3;flex:1 1 100%}header.site .brand{flex:1}}
.play{display:inline-block;background:var(--accent);color:#fff;font-weight:600;padding:6px 12px;border-radius:3px}
.play:hover{background:#e5262f;text-decoration:none}
main{max-width:1000px;margin:0 auto;padding:16px}
h1{font-size:22px;margin:0 0 2px}h2{font-size:11px;text-transform:uppercase;letter-spacing:.07em;color:var(--dim);margin:0;padding:5px 9px;border-bottom:1px solid var(--border)}
.sub{color:var(--dim);margin:0 0 14px}
.panel{background:var(--raised);border:1px solid var(--border);border-radius:3px;margin-bottom:10px}
.body{padding:9px}
.grid{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(280px,1fr))}
dl{display:grid;grid-template-columns:auto 1fr;gap:2px 12px;margin:0}dt{color:var(--dim)}dd{margin:0;text-align:right}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th{text-align:left;color:var(--dim);font-size:11px;padding:4px 7px;border-bottom:1px solid var(--strong)}
td{padding:4px 7px;border-bottom:1px solid var(--border)}
.num{text-align:right}
.r90{color:#7ee0a0;font-weight:600}.r80{color:#63c88a;font-weight:600}.r70{color:#b9cf7a;font-weight:600}.r50{color:#cf9a3c;font-weight:600}.r0{color:#d05c5c;font-weight:600}
.tag{display:inline-block;font-size:10px;padding:0 5px;border:1px solid var(--gold);color:var(--gold);border-radius:3px;vertical-align:middle}
.cta{display:flex;flex-wrap:wrap;gap:10px;align-items:center;border-left:3px solid var(--accent)}
.cta p{margin:0;flex:1 1 260px}
.cols{columns:3 200px;margin:0;padding:0;list-style:none}.cols li{padding:1px 0;break-inside:avoid}
footer{max-width:1000px;margin:0 auto;padding:16px;color:var(--faint);font-size:11px;border-top:1px solid var(--border)}
@media(prefers-color-scheme:light){:root{--bg:#f5f6f8;--raised:#fff;--inset:#eceef2;--border:#d8dce3;--strong:#c2c8d2;--text:#1b2028;--dim:#5a6472;--faint:#838c99;--link:#1b5fbe;--gold:#8a6d00}.r90{color:#1f8a4c}.r80{color:#2a7a46}.r70{color:#6b7d1f}.r50{color:#9a5b00}.r0{color:#b42318}}
`;

function page(opts: { path: string; title: string; description: string; body: string; jsonLd?: object }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(opts.title)}</title>
<meta name="description" content="${esc(opts.description)}">
<link rel="canonical" href="${SITE}${opts.path}">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<meta name="theme-color" content="#171b22">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${GAME_NAME}">
<meta property="og:title" content="${esc(opts.title)}">
<meta property="og:description" content="${esc(opts.description)}">
<meta property="og:url" content="${SITE}${opts.path}">
<meta property="og:image" content="${SITE}/og-image.png">
<meta name="twitter:card" content="summary_large_image">
${opts.jsonLd ? `<script type="application/ld+json">${JSON.stringify(opts.jsonLd).replace(/</g, '\\u003c')}</script>` : ''}
<style>${CSS}</style>
</head>
<body>
<header class="site">
<a class="brand" href="/">${GAME_NAME}</a>
<nav>${cards.length ? '<a href="/cards">Cards</a>' : ''}<a href="/fighters">Fighters</a>${DIVISIONS.filter((d) => d.activeUntil === null && d.gender === 'men')
    .map((d) => `<a href="${divisionUrl(d.id)}">${esc(d.shortName)}</a>`)
    .join('')}</nav>
<a class="play" href="${playUrl('site-header')}">Play free</a>
</header>
<main>
${opts.body}
</main>
<footer>
<p>${GAME_NAME} is an unofficial fan made MMA simulation. It is not affiliated with, sponsored by, approved by or endorsed by UFC, Zuffa or any fighter shown. ${PROMOTION_ABBREVIATION} is the fictional promotion the game simulates.</p>
<p>Records, measurements and rankings are facts published by the official source, as of ${esc(asOfText)}. Ratings are this game's own model values, not measurements of a real person. <a href="/privacy">Privacy</a></p>
</footer>
</body>
</html>
`;
}

function breadcrumb(items: [string, string][]): object {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: `${SITE}${path}` })),
  };
}

function write(relative: string, html: string): void {
  const file = join(DIST, relative);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, html);
}

/** Division order for a roster table: champion, interim, ranked one to fifteen, then by Ovr. */
function divisionOrder(a: Fighter, b: Fighter): number {
  const key = (f: Fighter) => (f.isChampion ? 0 : f.isInterimChampion ? 0.5 : (f.ranking ?? 99));
  return key(a) - key(b) || ovrDisplayed(b.ratings) - ovrDisplayed(a.ratings);
}

function rankCell(f: Fighter): string {
  return f.isChampion ? '<span class="tag">C</span>' : f.isInterimChampion ? '<span class="tag">IC</span>' : f.ranking ? String(f.ranking) : '';
}

const urls: string[] = ['/'];

// ---------------------------------------------------------------- fighter pages
for (const f of fighters) {
  const division = DIVISION_BY_ID[f.divisionId];
  const ovr = ovrDisplayed(f.ratings);
  const stats = f.officialStats;
  const gym = f.gymId ? gymName.get(f.gymId) : null;
  const facts: [string, string | null][] = [
    ['Standing', standing(f)],
    ['Record', recordText(f)],
    ['Age', f.ageAtSnapshot ? String(f.ageAtSnapshot) : null],
    ['Height', heightText(f.heightIn)],
    ['Reach', f.reachIn ? `${f.reachIn} in` : null],
    ['Stance', f.stance ? f.stance[0].toUpperCase() + f.stance.slice(1) : null],
    ['From', [f.hometown, f.country].filter((x) => x && x !== 'Unknown').join(', ') || null],
    ['Gym', gym ?? null],
    ['Style', f.styleLabels?.length ? f.styleLabels.map((l) => (typeof l === 'string' ? l : l.label)).join(', ') : null],
  ];
  const statRows: [string, string | null][] = stats
    ? [
        ['Significant strikes landed per minute', stats.sigStrLandedPerMin?.toFixed(2) ?? null],
        ['Significant strikes absorbed per minute', stats.sigStrAbsorbedPerMin?.toFixed(2) ?? null],
        ['Striking accuracy', stats.sigStrAccuracyPct != null ? `${stats.sigStrAccuracyPct}%` : null],
        ['Striking defense', stats.sigStrDefensePct != null ? `${stats.sigStrDefensePct}%` : null],
        ['Takedowns per 15 minutes', stats.takedownAvgPer15?.toFixed(2) ?? null],
        ['Takedown defense', stats.takedownDefensePct != null ? `${stats.takedownDefensePct}%` : null],
        ['Submission attempts per 15 minutes', stats.submissionAvgPer15?.toFixed(2) ?? null],
        ['Average fight time', stats.avgFightTime ?? null],
      ]
    : [];
  const shownStats = statRows.filter(([, v]) => v !== null);
  const method = stats?.winMethod;
  const peers = fighters
    .filter((o) => o.divisionId === f.divisionId && o.id !== f.id)
    .sort(divisionOrder)
    .slice(0, 12);
  const title = `${f.name}: ratings, record and stats in ${GAME_NAME}`;
  const description = `${f.name} in ${GAME_NAME}: ${standing(f)}, ${recordText(f)}, rated ${ovr} Ovr. See the six ratings, career stats and play a full career as ${f.name} free in your browser.`;
  const body = `
<h1>${esc(f.name)}${f.isChampion ? ' <span class="tag">Champion</span>' : ''}</h1>
<p class="sub">${f.nickname ? `"${esc(f.nickname)}" · ` : ''}<a href="${divisionUrl(division.id)}">${esc(division.name)}</a> · ${esc(recordText(f))}</p>
<div class="panel cta body">
<p><strong>Play as ${esc(f.name)}.</strong> Take over the career in ${GAME_NAME}, a free MMA career simulator: accept fights, plan camps, make weight and fight for the belt.</p>
<a class="play" href="/new?fighter=${encodeURIComponent(f.id)}&amp;utm_source=fighter-page">Play as ${esc(f.firstName || f.name)}</a>
</div>
<div class="grid">
<section class="panel"><h2>Profile</h2><div class="body"><dl>${facts
    .filter(([, v]) => v)
    .map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`)
    .join('')}</dl></div></section>
<section class="panel"><h2>${GAME_NAME} ratings</h2><div class="body"><dl>
<dt>Ovr</dt><dd class="${ratingClass(ovr)}">${ovr}</dd>
<dt>Pot</dt><dd class="${ratingClass(f.pot)}">${f.pot}</dd>
${RATING_KEYS.map((k) => `<dt>${esc(RATING_LONG_LABEL[k])}</dt><dd class="${ratingClass(f.ratings[k])}">${f.ratings[k]}</dd>`).join('')}
</dl></div></section>
</div>
${
  shownStats.length
    ? `<section class="panel"><h2>Career statistics</h2><div class="body"><dl>${shownStats.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}${
        method ? `<dt>Wins by knockout, submission, decision</dt><dd>${method.ko}, ${method.sub}, ${method.dec}</dd>` : ''
      }</dl></div></section>`
    : ''
}
<section class="panel"><h2>${esc(division.name)} division</h2>
<table><thead><tr><th>Rank</th><th>Fighter</th><th>Record</th><th class="num">Ovr</th></tr></thead><tbody>
${peers
  .map((o) => `<tr><td>${rankCell(o)}</td><td><a href="${fighterUrl(o)}">${esc(o.name)}</a></td><td>${esc(recordText(o))}</td><td class="num ${ratingClass(ovrDisplayed(o.ratings))}">${ovrDisplayed(o.ratings)}</td></tr>`)
  .join('\n')}
</tbody></table>
<div class="body"><a href="${divisionUrl(division.id)}">Full ${esc(division.name)} roster</a></div></section>`;
  write(`fighters/${slugOf(f)}.html`, page({
    path: fighterUrl(f),
    title,
    description,
    body,
    jsonLd: breadcrumb([[GAME_NAME, '/'], ['Fighters', '/fighters'], [division.name, divisionUrl(division.id)], [f.name, fighterUrl(f)]]),
  }));
  urls.push(fighterUrl(f));
}

// ---------------------------------------------------------------- division pages
const liveDivisions = DIVISIONS.filter((d) => fighters.some((f) => f.divisionId === d.id));
for (const d of liveDivisions) {
  const roster = fighters.filter((f) => f.divisionId === d.id).sort(divisionOrder);
  const champion = roster.find((f) => f.isChampion);
  const title = `${d.name} rankings, roster and ratings in ${GAME_NAME}`;
  const description = `The ${d.name} division in ${GAME_NAME}: ${champion ? `champion ${champion.name}, ` : ''}the ranked top fifteen and ${roster.length} fighters with ratings and records. Play a career in the division free.`;
  const body = `
<h1>${esc(d.name)}</h1>
<p class="sub">${roster.length} fighters · ${d.limitLb} lb limit · rankings as of ${esc(asOfText)}</p>
<div class="panel cta body">
<p><strong>Fight your way up ${esc(d.name)}.</strong> Pick any fighter here or create your own, and play the career in ${GAME_NAME}, free in your browser.</p>
<a class="play" href="${playUrl('division-page')}">Start a career</a>
</div>
<section class="panel"><h2>Roster</h2>
<table><thead><tr><th>Rank</th><th>Fighter</th><th>Record</th><th>Age</th><th>Country</th><th class="num">Ovr</th><th class="num">Pot</th></tr></thead><tbody>
${roster
  .map(
    (f) =>
      `<tr><td>${rankCell(f)}</td><td><a href="${fighterUrl(f)}">${esc(f.name)}</a></td><td>${esc(recordText(f))}</td><td>${f.ageAtSnapshot ?? ''}</td><td>${esc(f.country && f.country !== 'Unknown' ? f.country : '')}</td><td class="num ${ratingClass(ovrDisplayed(f.ratings))}">${ovrDisplayed(f.ratings)}</td><td class="num ${ratingClass(f.pot)}">${f.pot}</td></tr>`
  )
  .join('\n')}
</tbody></table></section>`;
  write(`divisions/${d.id}.html`, page({ path: divisionUrl(d.id), title, description, body, jsonLd: breadcrumb([[GAME_NAME, '/'], ['Fighters', '/fighters'], [d.name, divisionUrl(d.id)]]) }));
  urls.push(divisionUrl(d.id));
}

// ---------------------------------------------------------------- fighter index
{
  const body = `
<h1>Fighters in ${GAME_NAME}</h1>
<p class="sub">${fighters.length} real fighters across ${liveDivisions.length} divisions, as of ${esc(asOfText)}. Every one is playable.</p>
<div class="panel cta body">
<p><strong>${GAME_NAME} is a free MMA career and management simulator.</strong> Play as any fighter below, create your own and come up through the regional circuit, or run a gym.</p>
<a class="play" href="${playUrl('fighter-index')}">Play free</a>
</div>
${liveDivisions
  .map((d) => {
    const roster = fighters.filter((f) => f.divisionId === d.id).sort(divisionOrder);
    return `<section class="panel"><h2><a href="${divisionUrl(d.id)}">${esc(d.name)}</a> (${roster.length})</h2><div class="body"><ul class="cols">${roster
      .map((f) => `<li><a href="${fighterUrl(f)}">${esc(f.name)}</a>${f.isChampion ? ' <span class="tag">C</span>' : ''}</li>`)
      .join('')}</ul></div></section>`;
  })
  .join('\n')}`;
  write('fighters.html', page({
    path: '/fighters',
    title: `All fighters and ratings in ${GAME_NAME}`,
    description: `Every fighter in ${GAME_NAME}, the free MMA career simulator: ${fighters.length} real fighters by division with ratings, records and stats.`,
    body,
    jsonLd: breadcrumb([[GAME_NAME, '/'], ['Fighters', '/fighters']]),
  }));
  urls.push('/fighters');
}

// ---------------------------------------------------------------- predicted cards
const pct = (v: number) => Math.round(v * 100);
const dateText = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
const METHOD_TEXT = { ko: 'KO/TKO', sub: 'submission', dec: 'decision' } as const;
const appCard = (c: SimulatedCard) => `/predictions/${c.slug}?utm_source=card-page`;

function cornerLink(id: string | null, name: string): string {
  const f = id ? fighterById.get(id) : null;
  if (!f) return esc(name);
  const tag = f.isChampion ? ' <span class="tag">C</span>' : f.isInterimChampion ? ' <span class="tag">IC</span>' : '';
  return `<a href="${fighterUrl(f)}">${esc(name)}</a>${tag}`;
}

function boutRow(b: CardBout): string {
  const p = b.prediction;
  const what = `${esc(b.divisionId ? DIVISION_BY_ID[b.divisionId].name : b.label)}${b.isTitleFight ? ' <span class="tag">title</span>' : ''}`;
  if (!p) return `<tr><td>${what}</td><td>${cornerLink(b.aId, b.aName)}</td><td class="num"></td><td>${cornerLink(b.bId, b.bName)}</td><td class="num"></td><td colspan="2">Not predicted: one of the two is not in the roster yet</td></tr>`;
  const top = likeliest(b)!;
  const aFav = p.a.win >= p.b.win;
  const strong = (on: boolean, text: string) => (on ? `<strong>${text}</strong>` : text);
  return `<tr><td>${what}</td><td>${cornerLink(b.aId, b.aName)}</td><td class="num">${strong(aFav, `${pct(p.a.win)}%`)}</td><td>${cornerLink(b.bId, b.bName)}</td><td class="num">${strong(!aFav, `${pct(p.b.win)}%`)}</td><td>${esc(top.name)} by ${METHOD_TEXT[top.method]}</td><td class="num">${pct(p.distance)}%</td></tr>`;
}

const record = cardsFile?.trackRecord ?? null;
const marketText = record?.market
  ? record.market.verdict === 'level'
    ? ` On the ${record.market.fights} of those fights with closing betting odds on record, the favourite in the odds won ${pct(record.market.oddsAccuracy)}% and this model's pick won ${pct(record.market.modelAccuracy)}%; over this many fights that gap is within chance, so the two are level.`
    : ` On the ${record.market.fights} of those fights with closing betting odds on record, the favourite in the odds won ${pct(record.market.oddsAccuracy)}% and this model's pick won ${pct(record.market.modelAccuracy)}%.`
  : '';
const trackText = record
  ? `Checked against ${record.fights} real fights, each called with ratings made before it was fought, the pick won ${pct(record.accuracy)}% of the time.`
  : '';

for (const card of cards) {
  const main = card.bouts[0];
  const mainPick = likeliest(main);
  const predicted = card.bouts.filter((b) => b.prediction);
  const spread = (b: CardBout) => Math.abs(b.prediction!.a.win - b.prediction!.b.win);
  const closest = [...predicted].sort((x, y) => spread(x) - spread(y))[0];
  const lock = [...predicted].sort((x, y) => spread(y) - spread(x))[0];
  const finish = [...predicted].sort((x, y) => x.prediction!.distance - y.prediction!.distance)[0];
  const happened = card.date < today;
  const title = `${card.name} predictions: every fight called by ${GAME_NAME}`;
  const description = `${GAME_NAME}'s prediction for every bout on ${card.name}.${mainPick ? ` ${mainPick.name} wins the main event ${pct(mainPick.win)}% of the time, most often by ${METHOD_TEXT[mainPick.method]}.` : ''} ${trackText}`.trim();
  const mainIds = [main.aId, main.bId].map((id) => (id ? fighterById.get(id) : null)).filter((f): f is Fighter => !!f);
  const body = `
<h1>${esc(card.name)} predictions</h1>
<p class="sub">${esc(dateText(card.date))}${card.city ? ` · ${esc(card.city)}` : ''}${happened ? ' · this card has taken place' : ''}</p>
<section class="panel"><h2>The picks</h2><div class="body"><dl>
${mainPick ? `<dt>Main event</dt><dd>${esc(mainPick.name)}, ${pct(mainPick.win)}%, most often by ${METHOD_TEXT[mainPick.method]}</dd>` : ''}
${lock ? `<dt>Biggest favourite</dt><dd>${esc(likeliest(lock)!.name)}, ${pct(likeliest(lock)!.win)}%</dd>` : ''}
${closest ? `<dt>Closest fight</dt><dd>${esc(closest.aName)} against ${esc(closest.bName)}, ${pct(closest.prediction!.a.win)}% to ${pct(closest.prediction!.b.win)}%</dd>` : ''}
${finish ? `<dt>Least likely to reach the judges</dt><dd>${esc(finish.aName)} against ${esc(finish.bName)}, a finish ${100 - pct(finish.prediction!.distance)}% of the time</dd>` : ''}
</dl></div></section>
<section class="panel"><h2>The card</h2>
<div style="overflow-x:auto"><table><thead><tr><th>Division</th><th>Fighter</th><th class="num">Wins</th><th>Fighter</th><th class="num">Wins</th><th>Most likely result</th><th class="num">Goes to the judges</th></tr></thead><tbody>
${card.bouts.map(boutRow).join('\n')}
</tbody></table></div>
<div class="body"><a href="${appCard(card)}">Open this card in ${GAME_NAME}</a> for how each fighter wins.</div></section>
<div class="panel cta body">
<p><strong>Think it has this wrong?</strong> Take over either fighter's career in ${GAME_NAME}, a free MMA career simulator, and fight it yourself: plan the camp, make the weight and pick the game plan.</p>
${mainIds.map((f) => `<a class="play" href="/new?fighter=${encodeURIComponent(f.id)}&amp;utm_source=card-page">Play as ${esc(f.firstName || f.name)}</a>`).join('\n')}
</div>
<section class="panel"><h2>How these are made</h2><div class="body"><p style="margin:0">Who wins comes from the gap between the two fighters' ratings in ${GAME_NAME}, their ages and how long each has been out, turned into a chance by a curve fitted to real results. How it ends comes from the two fighters' real records: how each one's wins and the other's losses have ended, set against what is usual in the weight class. ${esc(trackText)}${esc(marketText)} Nobody calls this sport much better than two fights in three. Ratings are the game's own model of each fighter as of ${esc(asOfText)}; bouts are as announced then and can change. This is a game's opinion, not a betting line and not advice.</p></div></section>`;
  write(`cards/${card.slug}.html`, page({ path: cardUrl(card), title, description, body, jsonLd: breadcrumb([[GAME_NAME, '/'], ['Cards', '/cards'], [card.name, cardUrl(card)]]) }));
  urls.push(cardUrl(card));
}

if (cards.length) {
  const body = `
<h1>Predictions for the upcoming cards</h1>
<p class="sub">Every announced bout, called by ${GAME_NAME}'s ratings. ${esc(trackText)}</p>
${cards
  .map((c) => {
    const p = likeliest(c.bouts[0]);
    return `<section class="panel"><h2>${esc(dateText(c.date))}${c.city ? ` · ${esc(c.city)}` : ''}</h2><div class="body"><p style="margin:0 0 4px;font-size:15px;font-weight:600"><a href="${cardUrl(c)}">${esc(c.name)}</a></p><p style="margin:0;color:var(--dim)">${c.bouts.length} bouts.${p ? ` Main event: ${esc(p.name)}, ${pct(p.win)}%, most often by ${METHOD_TEXT[p.method]}.` : ''} <a href="${cardUrl(c)}">See every fight</a></p></div></section>`;
  })
  .join('\n')}
<div class="panel cta body">
<p><strong>${GAME_NAME} is a free MMA career and management simulator.</strong> The ratings behind these picks are the ones every career in the game is played with.</p>
<a class="play" href="${playUrl('card-index')}">Play free</a>
</div>`;
  write('cards.html', page({
    path: '/cards',
    title: `Predictions for the upcoming fight cards in ${GAME_NAME}`,
    description: `Predictions for every bout on the next announced cards, from ${GAME_NAME}'s fighter ratings. ${trackText}`.trim(),
    body,
    jsonLd: breadcrumb([[GAME_NAME, '/'], ['Cards', '/cards']]),
  }));
  urls.push('/cards');
}

// ---------------------------------------------------------------- sitemap and robots
urls.push('/privacy');
writeFileSync(
  join(DIST, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map((u) => `  <url><loc>${SITE}${u}</loc><lastmod>${asOf}</lastmod></url>`)
    .join('\n')}\n</urlset>\n`
);
writeFileSync(join(DIST, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);

console.log(`pages: ${fighters.length} fighters, ${liveDivisions.length} divisions, 1 index, ${cards.length} cards. sitemap: ${urls.length} urls. snapshot ${asOf}.`);
