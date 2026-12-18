/**
 * Scores the prediction model against real fights, and refits its one number.
 *
 * The rule that makes the score honest: a fight is only ever scored with ratings that were made
 * before it was fought. Each time the roster is refreshed, the ratings of that day are added to a
 * ledger (data/raw-ingest/rating-ledger.json). A fight belongs to the newest ledger entry dated
 * before it, so the model is always being asked about fights its inputs had not seen.
 *
 * It also prints the test every candidate factor has to pass to get into the model. A factor's
 * weight is taken from the years of fights before the first roster in the ledger, and never from
 * the scored fights. It is admitted only if that earlier signal is clear and, held at that weight,
 * it makes the predictions of the scored fights better. The scored fights therefore only ever test
 * a factor; nothing about a factor is fitted to them, so one cannot get in by fitting their noise.
 *
 * Input:  data/raw-ingest/fights.json (tools/build-fight-history.ts), the rating ledger, and the
 *         latest snapshot in public/data.
 * Output: src/core/predict/calibration.json, data/raw-ingest/predictor-report.json, and the ledger
 *         with today's ratings added.
 *
 * Run with:  npx vite-node tools/backtest-predictor.ts [--seed] [--engine]
 *   --seed    also reads the two rosters that predate the ledger out of git history
 *   --engine  also scores the game engine's own simulated odds on the same fights (slow)
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { divisionFromLabel } from '../src/core/config/divisions';
import type { SnapshotFile } from '../src/core/data/snapshot';
import { finishedLastTime, layoffDays, recentForm, walkHistory, type RealFight, type Standing } from '../src/core/predict/history';
import { FACTOR_NAMES, factorGaps, type Calibration, type CornerFacts, type FactorName } from '../src/core/predict/model';
import { simulateMatchup } from '../src/core/sim/matchup';
import { ovrRaw, type Fighter } from '../src/core/types/fighter';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const INGEST = join(ROOT, 'data', 'raw-ingest');
const LEDGER = join(INGEST, 'rating-ledger.json');
const SEED = process.argv.includes('--seed');
const ENGINE = process.argv.includes('--engine');

interface Rated {
  ovr: number;
  age: number | null;
  heightIn: number | null;
  reachIn: number | null;
}
interface LedgerEntry {
  /** The roster's date. Fights after the following day are scored with it. */
  date: string;
  /** Where the full roster can be read from, for the engine comparison. */
  source: { ref: string; file: string } | null;
  fighters: Record<string, Rated>;
}

/** The rosters built before the ledger existed. */
const HISTORIC: { ref: string; file: string }[] = [
  { ref: '7b4049e', file: 'public/data/snapshot-2026-07-29.json' },
  { ref: '6623a9c', file: 'public/data/snapshot-2026-10-01.json' },
];

const readGit = (ref: string, file: string) => JSON.parse(execFileSync('git', ['show', `${ref}:${file}`], { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 }).toString('utf8')) as SnapshotFile;
const entryFrom = (snapshot: SnapshotFile, source: LedgerEntry['source']): LedgerEntry => ({
  date: snapshot.meta.snapshotDate,
  source,
  fighters: Object.fromEntries(
    (snapshot.fighters as Fighter[])
      .filter((f) => f.isRealPerson)
      .map((f) => [f.id.replace(/^ufc-/, ''), { ovr: Math.round(ovrRaw(f.ratings) * 100) / 100, age: f.ageAtSnapshot ?? null, heightIn: f.heightIn ?? null, reachIn: f.reachIn ?? null }])
  ),
});

const ledger: { entries: LedgerEntry[] } = existsSync(LEDGER) ? JSON.parse(readFileSync(LEDGER, 'utf8')) : { entries: [] };
const has = (date: string) => ledger.entries.some((e) => e.date === date);
if (SEED) {
  for (const h of HISTORIC) {
    const snapshot = readGit(h.ref, h.file);
    if (!has(snapshot.meta.snapshotDate)) ledger.entries.push(entryFrom(snapshot, h));
  }
}
{
  const index = JSON.parse(readFileSync(join(ROOT, 'public', 'data', 'snapshots.json'), 'utf8')) as { snapshots: { file: string; isLatest?: boolean }[] };
  const latest = index.snapshots.find((s) => s.isLatest) ?? index.snapshots[index.snapshots.length - 1];
  const snapshot = JSON.parse(readFileSync(join(ROOT, 'public', 'data', latest.file), 'utf8')) as SnapshotFile;
  if (!has(snapshot.meta.snapshotDate)) ledger.entries.push(entryFrom(snapshot, null));
}
ledger.entries.sort((a, b) => (a.date < b.date ? -1 : 1));
writeFileSync(LEDGER, JSON.stringify(ledger));

const fights = (JSON.parse(readFileSync(join(INGEST, 'fights.json'), 'utf8')) as { fights: RealFight[] }).fights;
const dayAfter = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);

/** One fight with everything known before it, as red minus blue. */
interface Row {
  fight: RealFight;
  y: number;
  x: Record<string, number>;
}
/** Scored fights: both fighters carry ratings made before the fight. */
const rows: Row[] = [];
/** Earlier fights, with no ratings made before them. Used only to check which way a factor points. */
const earlier: Row[] = [];
const firstRoster = ledger.entries[0];
const lastRoster = ledger.entries[ledger.entries.length - 1];
/** Height and reach do not change, and an age is its roster's age less the years since. */
const anyRoster = (slug: string, date: string): Rated | null => {
  for (const e of [...ledger.entries].reverse()) {
    const r = e.fighters[slug];
    if (!r) continue;
    const years = (Date.parse(e.date) - Date.parse(date)) / (365.25 * 86400000);
    return { ...r, age: r.age === null ? null : r.age - years };
  }
  return null;
};
const facts = (rated: Rated | null, s: Standing, date: string): CornerFacts => ({
  ovr: rated?.ovr ?? 0,
  age: rated?.age ?? null,
  heightIn: rated?.heightIn ?? null,
  reachIn: rated?.reachIn ?? null,
  elo: s.elo,
  form: recentForm(s),
  layoffDays: layoffDays(s, date),
  finishedLast: finishedLastTime(s),
});
walkHistory(fights, (fight, red: Standing, blue: Standing) => {
  if (fight.winner !== 'red' && fight.winner !== 'blue') return;
  const y = fight.winner === 'red' ? 1 : 0;
  // The newest roster made before this fight.
  const entry = [...ledger.entries].reverse().find((e) => dayAfter(e.date) < fight.date);
  const a = entry?.fighters[fight.red];
  const b = entry?.fighters[fight.blue];
  if (entry && a && b) {
    rows.push({ fight, y, x: { ratings: a.ovr - b.ovr, ...factorGaps(facts(a, red, fight.date), facts(b, blue, fight.date)) } });
  } else if (fight.date <= firstRoster.date) {
    earlier.push({ fight, y, x: factorGaps(facts(anyRoster(fight.red, fight.date), red, fight.date), facts(anyRoster(fight.blue, fight.date), blue, fight.date)) });
  }
});
void lastRoster;

if (rows.length < 30) {
  console.error(`Only ${rows.length} fights can be scored. Run with --seed to bring in the rosters from git history.`);
  process.exit(1);
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
type Offset = (r: Row) => number;
const none: Offset = () => 0;
/** Logistic regression with no intercept, by gradient descent. `offset` is a part of the curve held fixed. */
function fit(data: Row[], names: string[], offset: Offset = none): number[] {
  const w = names.map(() => 0);
  // Step sizes per factor from its spread, so one loop serves factors on very different scales.
  const scale = names.map((n) => Math.sqrt(data.reduce((s, r) => s + r.x[n] ** 2, 0) / data.length) || 1);
  const fixed = data.map(offset);
  for (let it = 0; it < 600; it++) {
    const g = names.map(() => 0);
    data.forEach((r, i) => {
      const p = sigmoid(fixed[i] + names.reduce((z, n, j) => z + w[j] * r.x[n], 0));
      names.forEach((n, j) => (g[j] += (p - r.y) * r.x[n]));
    });
    names.forEach((_, j) => (w[j] -= (0.5 / scale[j] ** 2) * (g[j] / data.length)));
  }
  return w;
}
/** The ratings curve with `offset` held fixed, each fight predicted by a curve fitted on all the others. */
function leaveOneOut(offset: Offset = none): { accuracy: number; logLoss: number } {
  let right = 0;
  let loss = 0;
  rows.forEach((r, i) => {
    const [slope] = fit(rows.filter((_, j) => j !== i), ['ratings'], offset);
    const p = Math.min(Math.max(sigmoid(offset(r) + slope * r.x.ratings), 1e-6), 1 - 1e-6);
    right += p > 0.5 === (r.y === 1) ? 1 : 0;
    loss -= r.y ? Math.log(p) : Math.log(1 - p);
  });
  return { accuracy: right / rows.length, logLoss: loss / rows.length };
}

/**
 * A factor's weight, taken from the earlier history alone: its weight in a curve of the factor and
 * the corner, with how sure that is (the weight over its standard error; past two either way is a
 * clear signal). None of the scored fights are in this, so when the weight is then tried on them
 * it is being tested, not fitted.
 */
function fromEarlier(name: FactorName): { weight: number; signal: number } {
  const data = name === 'red corner' ? earlier : earlier.filter((r) => r.x[name] !== 0);
  if (data.length < 50) return { weight: 0, signal: 0 };
  const names = name === 'red corner' ? [name] : ['red corner', name];
  const w = fit(data, names);
  const h = names.map(() => names.map(() => 0));
  for (const r of data) {
    const p = sigmoid(names.reduce((z, n, j) => z + w[j] * r.x[n], 0));
    names.forEach((n, i) => names.forEach((m, j) => (h[i][j] += p * (1 - p) * r.x[n] * r.x[m])));
  }
  const last = names.length - 1;
  const variance = names.length === 1 ? 1 / h[0][0] : h[0][0] / (h[0][0] * h[1][1] - h[0][1] * h[1][0]);
  return { weight: w[last], signal: w[last] / Math.sqrt(variance) };
}

const pctText = (v: number) => `${(100 * v).toFixed(1)}%`;
const base = leaveOneOut();
const decided = rows.filter((r) => r.x.ratings !== 0);
const higherWon = decided.filter((r) => r.x.ratings > 0 === (r.y === 1)).length / decided.length;
const from = rows[0].fight.date;
const to = rows[rows.length - 1].fight.date;

console.log(`\n${rows.length} real fights, ${from} to ${to}, each rated before it was fought`);
for (const e of ledger.entries) {
  const next = ledger.entries[ledger.entries.indexOf(e) + 1];
  console.log(`  roster of ${e.date}: ${rows.filter((r) => r.fight.date > dayAfter(e.date) && (!next || r.fight.date <= dayAfter(next.date))).length} fights scored`);
}
console.log(`  and ${earlier.length} earlier fights, ${earlier[0]?.fight.date} to ${earlier[earlier.length - 1]?.fight.date}, which set the weight of every factor`);
console.log(`\n  coin                          50.0%   log loss 0.6931`);
console.log(`  red corner                    ${pctText(rows.filter((r) => r.y === 1).length / rows.length)}`);
console.log(`  higher rated fighter          ${pctText(higherWon)}`);
console.log(`  ratings curve alone           ${pctText(base.accuracy)}   log loss ${base.logLoss.toFixed(4)}`);

/** Better by at least this much on the scored fights, or it is not better. */
const MARGIN = 0.005;
console.log(`\n  added to the ratings          weight    how sure   picks    log loss   change    verdict`);
const factors: { name: FactorName; weight: number; signal: number; accuracy: number; logLoss: number; admitted: boolean }[] = [];
for (const name of FACTOR_NAMES) {
  const { weight, signal } = fromEarlier(name);
  const r = leaveOneOut((row) => weight * row.x[name]);
  const clear = Math.abs(signal) >= 2;
  const helps = r.logLoss < base.logLoss - MARGIN && r.accuracy >= base.accuracy;
  const admitted = clear && helps;
  factors.push({ name, weight, signal, accuracy: r.accuracy, logLoss: r.logLoss, admitted });
  const verdict = admitted ? 'in' : !clear ? 'out: no clear signal in the earlier history' : 'out: no better on the scored fights';
  console.log(`  ${name.padEnd(28)}  ${(weight >= 0 ? '+' : '') + weight.toFixed(3)}    ${((signal >= 0 ? '+' : '') + signal.toFixed(1)).padEnd(8)}  ${pctText(r.accuracy).padStart(5)}    ${r.logLoss.toFixed(4)}    ${(r.logLoss - base.logLoss >= 0 ? '+' : '') + (r.logLoss - base.logLoss).toFixed(4)}   ${verdict}`);
}

/**
 * The honest score for the whole procedure. Choosing which factors to admit by how they did on the
 * scored fights, and then scoring the result on those same fights, flatters it. So here each fight
 * is held out in turn, the factors are chosen again from the other fights alone, the curve is
 * fitted on those, and only then is the held out fight predicted. This is the number published.
 */
function heldOutScore(): { accuracy: number; logLoss: number } {
  const lossOn = (data: Row[], slope: number, offset: Offset) =>
    data.reduce((sum, r) => {
      const p = Math.min(Math.max(sigmoid(offset(r) + slope * r.x.ratings), 1e-6), 1 - 1e-6);
      return sum - (r.y ? Math.log(p) : Math.log(1 - p));
    }, 0) / data.length;
  const hitsOn = (data: Row[], slope: number, offset: Offset) => data.filter((r) => sigmoid(offset(r) + slope * r.x.ratings) > 0.5 === (r.y === 1)).length;
  const fitOn = (data: Row[], offset: Offset) => {
    // The same fit as above, on a subset.
    let w = 0;
    const scale = Math.sqrt(data.reduce((t, r) => t + r.x.ratings ** 2, 0) / data.length) || 1;
    const fixed = data.map(offset);
    for (let it = 0; it < 300; it++) {
      let g = 0;
      data.forEach((r, i) => (g += (sigmoid(fixed[i] + w * r.x.ratings) - r.y) * r.x.ratings));
      w -= (0.5 / scale ** 2) * (g / data.length);
    }
    return w;
  };
  const candidates = factors.filter((f) => Math.abs(f.signal) >= 2);
  let right = 0;
  let loss = 0;
  rows.forEach((held, i) => {
    const rest = rows.filter((_, j) => j !== i);
    const plain = fitOn(rest, none);
    const baseLoss = lossOn(rest, plain, none);
    const baseHits = hitsOn(rest, plain, none);
    const chosen = candidates.filter((f) => {
      const off: Offset = (r) => f.weight * r.x[f.name];
      const w = fitOn(rest, off);
      return lossOn(rest, w, off) < baseLoss - MARGIN && hitsOn(rest, w, off) >= baseHits;
    });
    const off: Offset = (r) => chosen.reduce((z, f) => z + f.weight * r.x[f.name], 0);
    const slopeHere = fitOn(rest, off);
    const p = Math.min(Math.max(sigmoid(off(held) + slopeHere * held.x.ratings), 1e-6), 1 - 1e-6);
    right += p > 0.5 === (held.y === 1) ? 1 : 0;
    loss -= held.y ? Math.log(p) : Math.log(1 - p);
  });
  return { accuracy: right / rows.length, logLoss: loss / rows.length };
}

const admitted = factors.filter((f) => f.admitted);
const offset: Offset = (row) => admitted.reduce((z, f) => z + f.weight * row.x[f.name], 0);
const together = leaveOneOut(offset);
// The factors together have to beat the ratings alone too, or they are dropped together.
const useFactors = admitted.length > 0 && together.logLoss < base.logLoss - MARGIN;
const final = useFactors ? together : base;
const [slope] = fit(rows, ['ratings'], useFactors ? offset : none);
const finalFactors = useFactors ? admitted : [];
console.log(`\n  the model: ratings${finalFactors.map((f) => ` + ${f.name}`).join('')}`);
const honest = useFactors ? heldOutScore() : base;
console.log(`  with the choice of factors remade for every held out fight: picks ${pctText(honest.accuracy)}   log loss ${honest.logLoss.toFixed(4)}   (this is the published figure)`);
console.log(`  picks ${pctText(final.accuracy)}   log loss ${final.logLoss.toFixed(4)}   ratings slope ${slope.toFixed(4)}${finalFactors.map((f) => `, ${f.name} ${f.weight.toFixed(4)}`).join('')}`);

let engine: Calibration['engine'] = null;
const reportPath = join(INGEST, 'predictor-report.json');
const previous = existsSync(reportPath) ? (JSON.parse(readFileSync(reportPath, 'utf8')) as { engine?: Calibration['engine'] }) : null;
if (ENGINE) {
  let right = 0;
  let loss = 0;
  let n = 0;
  const rosters = new Map<LedgerEntry, Map<string, Fighter>>();
  for (const r of rows) {
    const entry = [...ledger.entries].reverse().find((e) => dayAfter(e.date) < r.fight.date)!;
    if (!entry.source) continue;
    if (!rosters.has(entry)) rosters.set(entry, new Map((readGit(entry.source.ref, entry.source.file).fighters as Fighter[]).map((f) => [f.id, f])));
    const roster = rosters.get(entry)!;
    const a = roster.get(`ufc-${r.fight.red}`);
    const b = roster.get(`ufc-${r.fight.blue}`);
    if (!a || !b) continue;
    const title = /title/i.test(r.fight.label);
    const divisionId = divisionFromLabel(r.fight.label.replace(/\s*(Interim\s+)?(Title\s+)?Bout\s*$/i, '')) ?? a.divisionId;
    const o = simulateMatchup(a, b, { divisionId, scheduledRounds: r.fight.order === 0 || title ? 5 : 3, isTitleFight: title, date: r.fight.date, seed: 12345, fights: 300 });
    const p = Math.min(Math.max((o.a.wins + o.draws / 2) / o.fights, 0.005), 0.995);
    right += p > 0.5 === (r.y === 1) ? 1 : 0;
    loss -= r.y ? Math.log(p) : Math.log(1 - p);
    n++;
  }
  engine = { accuracy: right / n, logLoss: loss / n, fights: n };
} else if (previous?.engine) {
  engine = previous.engine;
}
if (engine) console.log(`\n  the game engine's own odds    ${pctText(engine.accuracy)}   log loss ${engine.logLoss.toFixed(4)}   (${engine.fights} fights)`);

const round4 = (v: number) => Math.round(v * 10000) / 10000;
const calibration: Calibration = {
  slope: round4(slope),
  factors: Object.fromEntries(finalFactors.map((f) => [f.name, round4(f.weight)])),
  fights: rows.length,
  accuracy: Math.round(honest.accuracy * 1000) / 1000,
  logLoss: round4(honest.logLoss),
  engine: engine ? { accuracy: Math.round(engine.accuracy * 1000) / 1000, logLoss: round4(engine.logLoss), fights: engine.fights } : null,
  from,
  to,
  builtAt: new Date().toISOString(),
};
writeFileSync(join(ROOT, 'src', 'core', 'predict', 'calibration.json'), `${JSON.stringify(calibration, null, 2)}\n`);
writeFileSync(reportPath, JSON.stringify({ ...calibration, higherRatedWon: higherWon, ratingsAlone: base, redCorner: rows.filter((r) => r.y === 1).length / rows.length, earlierFights: earlier.length, factors }, null, 2));
console.log(`\nwritten: src/core/predict/calibration.json, data/raw-ingest/predictor-report.json`);
