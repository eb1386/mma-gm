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
 * When data/raw-ingest/closing-odds.json is there (tools/ingest/odds.mjs), it also scores the
 * closing betting line on the same fights, which is the bar a forecast of a fight is held to.
 *
 * Run with:  npx vite-node tools/backtest-predictor.ts [--seed] [--engine]
 *   --seed    also reads the two rosters that predate the ledger out of git history
 *   --engine  also fights each scored bout in the game engine (slow the first time; results are kept)
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { divisionFromLabel } from '../src/core/config/divisions';
import type { SnapshotFile } from '../src/core/data/snapshot';
import { finishedLastTime, layoffDays, recentForm, walkHistory, type RealFight, type Standing } from '../src/core/predict/history';
import { methodGiven, methodInputs, predictBout, tallyOf, winsElsewhere, type Inputs, type MethodCalibration, type MethodTally, type Weights } from '../src/core/predict/method';
import { FACTOR_NAMES, combine, factorGaps, type Calibration, type CornerFacts, type FactorName } from '../src/core/predict/model';
import { Rng } from '../src/core/rng';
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
  /** Career wins by knockout, submission and decision, as the profile gave them on the roster's date. */
  career?: [number, number, number];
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
      .map((f) => [f.id.replace(/^ufc-/, ''), { ovr: Math.round(ovrRaw(f.ratings) * 100) / 100, age: f.ageAtSnapshot ?? null, heightIn: f.heightIn ?? null, reachIn: f.reachIn ?? null, ...(f.record.wins > 0 ? { career: [f.methods.koWins, f.methods.subWins, f.methods.decWins] as [number, number, number] } : {}) }])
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
const round4 = (v: number) => Math.round(v * 10000) / 10000;
type Offset = (r: Row) => number;
/** A score over the scored fights, with the chance given to the red corner in each. */
interface Score {
  accuracy: number;
  logLoss: number;
  each: number[];
}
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
function leaveOneOut(offset: Offset = none): Score {
  let right = 0;
  let loss = 0;
  const each: number[] = [];
  rows.forEach((r, i) => {
    const [slope] = fit(rows.filter((_, j) => j !== i), ['ratings'], offset);
    const p = Math.min(Math.max(sigmoid(offset(r) + slope * r.x.ratings), 1e-6), 1 - 1e-6);
    each.push(p);
    right += p > 0.5 === (r.y === 1) ? 1 : 0;
    loss -= r.y ? Math.log(p) : Math.log(1 - p);
  });
  return { accuracy: right / rows.length, logLoss: loss / rows.length, each };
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
function heldOutScore(): Score {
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
  const each: number[] = [];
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
    each.push(p);
    right += p > 0.5 === (held.y === 1) ? 1 : 0;
    loss -= held.y ? Math.log(p) : Math.log(1 - p);
  });
  return { accuracy: right / rows.length, logLoss: loss / rows.length, each };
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

// ---------------------------------------------------------------- the game engine on the same fights
interface Mix {
  ko: number;
  sub: number;
  dec: number;
}
/** How one fight went in the engine: each fighter's wins by method, and the draws. */
interface Sim {
  fights: number;
  a: Mix;
  b: Mix;
  draws: number;
}
const reportPath = join(INGEST, 'predictor-report.json');
const previous = existsSync(reportPath)
  ? (JSON.parse(readFileSync(reportPath, 'utf8')) as { predictions?: { date: string; red: string; blue: string; sim?: Sim }[] })
  : null;
const keyOf = (r: { date: string; red: string; blue: string }) => `${r.date}|${r.red}|${r.blue}`;
// Simulating is slow and a finished fight's pre-fight roster never changes, so results are kept.
const kept = new Map((previous?.predictions ?? []).filter((x) => x.sim).map((x) => [keyOf(x), x.sim!]));
const sims: (Sim | null)[] = rows.map((r) => kept.get(keyOf({ date: r.fight.date, red: r.fight.red, blue: r.fight.blue })) ?? null);
if (ENGINE) {
  const rosters = new Map<LedgerEntry, Map<string, Fighter>>();
  rows.forEach((r, i) => {
    if (sims[i]) return;
    const entry = [...ledger.entries].reverse().find((e) => dayAfter(e.date) < r.fight.date)!;
    if (!entry.source) return;
    if (!rosters.has(entry)) rosters.set(entry, new Map((readGit(entry.source.ref, entry.source.file).fighters as Fighter[]).map((f) => [f.id, f])));
    const roster = rosters.get(entry)!;
    const a = roster.get(`ufc-${r.fight.red}`);
    const b = roster.get(`ufc-${r.fight.blue}`);
    if (!a || !b) return;
    const title = /title/i.test(r.fight.label);
    const divisionId = divisionFromLabel(r.fight.label.replace(/\s*(Interim\s+)?(Title\s+)?Bout\s*$/i, '')) ?? a.divisionId;
    const o = simulateMatchup(a, b, { divisionId, scheduledRounds: r.fight.order === 0 || title ? 5 : 3, isTitleFight: title, date: r.fight.date, seed: 12345, fights: 1000 });
    sims[i] = { fights: o.fights, a: { ko: o.a.ko, sub: o.a.sub, dec: o.a.dec }, b: { ko: o.b.ko, sub: o.b.sub, dec: o.b.dec }, draws: o.draws };
  });
}
let engine: Calibration['engine'] = null;
{
  let right = 0;
  let loss = 0;
  let n = 0;
  rows.forEach((r, i) => {
    const o = sims[i];
    if (!o) return;
    const wins = o.a.ko + o.a.sub + o.a.dec;
    const p = Math.min(Math.max((wins + o.draws / 2) / o.fights, 0.005), 0.995);
    right += p > 0.5 === (r.y === 1) ? 1 : 0;
    loss -= r.y ? Math.log(p) : Math.log(1 - p);
    n++;
  });
  if (n) engine = { accuracy: right / n, logLoss: loss / n, fights: n };
}
if (engine) console.log(`\n  the game engine's own odds    ${pctText(engine.accuracy)}   log loss ${engine.logLoss.toFixed(4)}   (${engine.fights} fights)`);

// ---------------------------------------------------------------- how a fight ends
/**
 * Fitted on real results, from each fighter's record going into the fight (src/core/predict/method.ts).
 * No ratings are involved, so every fight in the history can teach it, and the honest test is the
 * usual one: fit on the fights before the first roster in the ledger, score on the fights after.
 */
type Way = 'ko' | 'sub' | 'dec';
interface MethodRow {
  key: string;
  date: string;
  division: string | null;
  rounds: number;
  red: MethodTally;
  blue: MethodTally;
  redWon: boolean;
  way: Way;
}
/**
 * A fighter's career wins that are not on the fight record, as known before `date`: the totals on
 * the newest roster made before the fight, less the wins on record up to that roster. For a fight
 * older than every roster, the oldest roster that has the fighter is used the same way. Those wins
 * all came before the fight record began for that fighter, so the figure does not depend on which
 * roster it is read from, and nothing about the fight in hand is in it.
 */
const recordByFighter = walkHistory(fights, () => undefined);
function elsewhereBefore(slug: string, date: string): MethodTally['elsewhere'] {
  const having = ledger.entries.filter((e) => e.fighters[slug]?.career);
  const entry = [...having].reverse().find((e) => dayAfter(e.date) < date) ?? having[0];
  if (!entry) return null;
  const [ko, sub, dec] = entry.fighters[slug].career!;
  return winsElsewhere({ ko, sub, dec }, tallyOf(recordByFighter.get(slug), null, entry.date).wins);
}
const methodRows: MethodRow[] = [];
walkHistory(fights, (fight, red: Standing, blue: Standing) => {
  if ((fight.winner !== 'red' && fight.winner !== 'blue') || (fight.method !== 'ko' && fight.method !== 'sub' && fight.method !== 'dec')) return;
  const title = /title/i.test(fight.label);
  methodRows.push({
    key: keyOf(fight),
    date: fight.date,
    division: divisionFromLabel(fight.label.replace(/\s*(Interim\s+)?(Title\s+)?Bout\s*$/i, '')),
    rounds: fight.order === 0 || title ? 5 : 3,
    red: tallyOf(red, elsewhereBefore(fight.red, fight.date)),
    blue: tallyOf(blue, elsewhereBefore(fight.blue, fight.date)),
    redWon: fight.winner === 'red',
    way: fight.method,
  });
});
const winnerOf = (r: MethodRow) => (r.redWon ? r.red : r.blue);
const loserOf = (r: MethodRow) => (r.redWon ? r.blue : r.red);

/** Logistic regression with an intercept, by gradient descent. Inputs here are all near unit scale. */
function fitCurve(xs: Inputs[], ys: number[]): Weights {
  const w = [0, 0, 0, 0, 0];
  for (let it = 0; it < 4000; it++) {
    const g = [0, 0, 0, 0, 0];
    xs.forEach((x, i) => {
      const e = sigmoid(w[0] + w[1] * x[0] + w[2] * x[1] + w[3] * x[2] + w[4] * x[3]) - ys[i];
      g[0] += e;
      for (let j = 0; j < 4; j++) g[j + 1] += e * x[j];
    });
    for (let j = 0; j < 5; j++) w[j] -= (0.5 * g[j]) / xs.length;
  }
  return w as Weights;
}

function fitMethod(data: MethodRow[], ownWeight: number, elsewhereWeight: number, useElsewhere = true): MethodCalibration {
  const decision: MethodCalibration['decision'] = { all: data.filter((r) => r.way === 'dec').length / data.length, byClass: {} };
  const finishes = data.filter((r) => r.way !== 'dec');
  const knockout: MethodCalibration['knockout'] = { all: finishes.filter((r) => r.way === 'ko').length / finishes.length, byClass: {} };
  for (const r of data) {
    const cell = (decision.byClass[`${r.division ?? 'other'}|${r.rounds}`] ??= [0, 0]);
    cell[0] += r.way === 'dec' ? 1 : 0;
    cell[1]++;
  }
  for (const r of finishes) {
    const cell = (knockout.byClass[r.division ?? 'other'] ??= [0, 0]);
    cell[0] += r.way === 'ko' ? 1 : 0;
    cell[1]++;
  }
  const c: MethodCalibration = { fights: data.length, ownWeight, elsewhereWeight, classWeight: 30, decision, knockout, decisionWeights: [0, 1, 0, 0, 0], knockoutWeights: [0, 1, 0, 0, 0] };
  // Without the career input its column is all zeros, which leaves its weight at zero.
  const mask = (x: Inputs): Inputs => (useElsewhere ? x : [x[0], x[1], x[2], 0]);
  const inputs = (r: MethodRow) => methodInputs(c, winnerOf(r), loserOf(r), r.division, r.rounds);
  c.decisionWeights = fitCurve(data.map((r) => mask(inputs(r).decision)), data.map((r) => (r.way === 'dec' ? 1 : 0)));
  c.knockoutWeights = fitCurve(finishes.map((r) => mask(inputs(r).knockout)), finishes.map((r) => (r.way === 'ko' ? 1 : 0)));
  return c;
}
/** Mean log loss of the way the fight ended, given who won it. */
const methodLoss = (c: MethodCalibration, data: MethodRow[]) => -data.reduce((t, r) => t + Math.log(methodGiven(c, winnerOf(r), loserOf(r), r.division, r.rounds)[r.way]), 0) / data.length;

const beforeLedger = methodRows.filter((r) => r.date <= firstRoster.date);
// How much a fighter's own few fights should count against the weight class rate is chosen inside
// the earlier history, on a split of its own, so the scored fights have no say in it.
const splitAt = beforeLedger[Math.floor(beforeLedger.length * 0.75)].date;
const inner = { fit: beforeLedger.filter((r) => r.date < splitAt), check: beforeLedger.filter((r) => r.date >= splitAt) };
let ownWeight = 2;
let elsewhereWeight = 2;
let bestInner = Infinity;
console.log(`\n  how a fight ends, from the records: ${methodRows.length} fights with a result, ${beforeLedger.length} before the first roster`);
console.log(`    on the ${inner.check.length} earlier fights from ${splitAt}, fitted on the ones before them (log loss of the way it ended, given the winner):`);
console.log(`    the fight record alone                       ${methodLoss(fitMethod(inner.fit, 2, 2, false), inner.check).toFixed(4)}`);
for (const k of [2, 4, 8]) {
  for (const e of [2, 4, 8, 16]) {
    const loss = methodLoss(fitMethod(inner.fit, k, e), inner.check);
    if (k === 2) console.log(`    with career wins elsewhere, weighted as ${String(e).padStart(2)}    ${loss.toFixed(4)}`);
    if (loss < bestInner - 1e-4) {
      bestInner = loss;
      ownWeight = k;
      elsewhereWeight = e;
    }
  }
}
/** Fitted only on fights before the first roster: this is the one that is scored below. */
const methodEarly = fitMethod(beforeLedger, ownWeight, elsewhereWeight);
/** The same without the career input, to show what it adds on the scored fights. */
const methodEarlyRecordOnly = fitMethod(beforeLedger, ownWeight, elsewhereWeight, false);
/** Fitted on everything: this is the one that is published. */
const methodAll = fitMethod(methodRows, ownWeight, elsewhereWeight);
const methodByKey = new Map(methodRows.map((r) => [r.key, r]));
console.log(`    chosen ${ownWeight} and ${elsewhereWeight}. decision weights ${methodEarly.decisionWeights.map((v) => v.toFixed(3)).join(', ')}; knockout weights ${methodEarly.knockoutWeights.map((v) => v.toFixed(3)).join(', ')}`);

// ---------------------------------------------------------------- the betting line on the same fights
/**
 * The closing betting line is the best public forecast of a fight there is, so it is the bar. The
 * odds come from tools/ingest/odds.mjs and are used here only to be compared with: nothing in the
 * model is fitted to them.
 */
interface OddsRow {
  event: string;
  around: string;
  a: string;
  b: string;
  books: number;
  winA: number | null;
  distance: number | null;
  methods: { a: Mix; b: Mix } | null;
}
const plain = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/-/g, ' ')
    .replace(/[^a-z ]/g, '')
    .trim();
const surname = (name: string) => plain(name).split(' ').pop() ?? '';
const oddsPath = join(INGEST, 'closing-odds.json');
const oddsRows = existsSync(oddsPath) ? (JSON.parse(readFileSync(oddsPath, 'utf8')) as { matchups: OddsRow[] }).matchups.filter((m) => m.winA !== null) : [];
/** The closing line for a scored fight, turned to face the red corner, or null with none on record. */
function oddsFor(r: Row): { win: number; distance: number | null; methods: { red: Mix; blue: Mix } | null } | null {
  const near = oddsRows.filter((m) => Math.abs(Date.parse(m.around) - Date.parse(r.fight.date)) <= 12 * 86400000);
  const pair = (f: (n: string) => string) => near.filter((m) => [f(m.a), f(m.b)].sort().join('|') === [f(r.fight.redName), f(r.fight.blueName)].sort().join('|'));
  const found = pair(plain).length ? pair(plain) : pair(surname);
  if (!found.length) return null;
  const m = [...found].sort((x, y) => y.books - x.books)[0];
  const redIsA = plain(m.a) === plain(r.fight.redName) || (plain(m.b) !== plain(r.fight.redName) && surname(m.a) === surname(r.fight.redName));
  return {
    win: redIsA ? m.winA! : 1 - m.winA!,
    distance: m.distance,
    methods: m.methods ? { red: redIsA ? m.methods.a : m.methods.b, blue: redIsA ? m.methods.b : m.methods.a } : null,
  };
}
const lineFor = rows.map(oddsFor);
const logLossOf = (p: number, y: number) => {
  const q = Math.min(Math.max(p, 1e-6), 1 - 1e-6);
  return -(y ? Math.log(q) : Math.log(1 - q));
};
let market: Calibration['market'] = null;
const priced = rows.map((_, i) => i).filter((i) => lineFor[i]);
if (priced.length >= 30) {
  const score = (p: (i: number) => number) => ({
    accuracy: priced.filter((i) => p(i) > 0.5 === (rows[i].y === 1)).length / priced.length,
    logLoss: priced.reduce((t, i) => t + logLossOf(p(i), rows[i].y), 0) / priced.length,
  });
  const odds = score((i) => lineFor[i]!.win);
  const ours = score((i) => honest.each[i]);
  const ratingsOnly = score((i) => base.each[i]);
  // How sure the difference is: the fights are drawn again with replacement many times, and the
  // difference measured on each draw. A fixed seed, so the report does not change between runs.
  const rng = new Rng(20261218);
  const gaps = priced.map((i) => logLossOf(honest.each[i], rows[i].y) - logLossOf(lineFor[i]!.win, rows[i].y));
  const draws: number[] = [];
  for (let d = 0; d < 5000; d++) {
    let t = 0;
    for (let k = 0; k < gaps.length; k++) t += gaps[rng.int(0, gaps.length - 1)];
    draws.push(t / gaps.length);
  }
  draws.sort((x, y) => x - y);
  const better = draws.filter((x) => x < 0).length / draws.length;
  const differ = priced.filter((i) => honest.each[i] > 0.5 !== lineFor[i]!.win > 0.5);
  const oursRight = differ.filter((i) => honest.each[i] > 0.5 === (rows[i].y === 1)).length;
  console.log(`\n  against the closing betting line, on the ${priced.length} scored fights that had one`);
  console.log(`  closing odds                  ${pctText(odds.accuracy)}   log loss ${odds.logLoss.toFixed(4)}`);
  console.log(`  the model                     ${pctText(ours.accuracy)}   log loss ${ours.logLoss.toFixed(4)}`);
  console.log(`  ratings curve alone           ${pctText(ratingsOnly.accuracy)}   log loss ${ratingsOnly.logLoss.toFixed(4)}`);
  console.log(`  model minus odds, log loss    ${(ours.logLoss - odds.logLoss >= 0 ? '+' : '') + (ours.logLoss - odds.logLoss).toFixed(4)}   19 draws in 20 fall between ${draws[125].toFixed(4)} and ${draws[4874].toFixed(4)}; the model is ahead in ${pctText(better)} of draws`);
  console.log(`  the two picked differently in ${differ.length} fights: the model was right in ${oursRight}, the odds in ${differ.length - oursRight}`);
  // Ahead only if nearly every draw says so. Otherwise the honest word is level.
  const verdict = better >= 0.975 ? 'ahead' : better <= 0.025 ? 'behind' : 'level';
  console.log(`  verdict: ${verdict}${verdict === 'level' ? ' (the difference is within what chance gives on this many fights)' : ''}`);
  market = { fights: priced.length, odds, model: ours, verdict };

  // How the fight ends, where the line priced each way of winning: the six outcomes of who wins
  // and how. The model's winner is used throughout, so only the split differs between our two.
  const methodScored = priced.filter((i) => sims[i] && lineFor[i]!.methods && methodByKey.has(keyOf(rows[i].fight)));
  if (methodScored.length >= 30) {
    const tally: Record<Way, number> = { ko: 0, sub: 0, dec: 0 };
    for (const i of methodScored) tally[methodByKey.get(keyOf(rows[i].fight))!.way]++;
    const n = methodScored.length;
    const blank = () => ({ loss: 0, exact: 0, distance: 0 });
    const tot = { odds: blank(), engine: blank(), recordOnly: blank(), records: blank() };
    let plainLoss = 0;
    for (const i of methodScored) {
      const m = methodByKey.get(keyOf(rows[i].fight))!;
      const line = lineFor[i]!;
      const redWon = rows[i].y === 1;
      const add = (into: { loss: number; exact: number; distance: number }, red: Mix, blue: Mix, saidDistance?: number | null) => {
        const sum = red.ko + red.sub + red.dec + blue.ko + blue.sub + blue.dec;
        const all = [red.ko, red.sub, red.dec, blue.ko, blue.sub, blue.dec].map((v) => v / sum);
        const hit = (redWon ? red : blue)[m.way] / sum;
        const distance = saidDistance ?? (red.dec + blue.dec) / sum;
        into.loss -= Math.log(Math.max(hit, 1e-6));
        into.exact += hit >= Math.max(...all) - 1e-12 ? 1 : 0;
        into.distance += logLossOf(distance, m.way === 'dec' ? 1 : 0);
      };
      add(tot.odds, line.methods!.red, line.methods!.blue, line.distance);
      const old = combine(honest.each[i], sims[i]!.a, sims[i]!.b);
      add(tot.engine, old.a, old.b);
      const plainer = predictBout(methodEarlyRecordOnly, honest.each[i], m.red, m.blue, m.division, m.rounds);
      add(tot.recordOnly, plainer.a, plainer.b);
      const ours = predictBout(methodEarly, honest.each[i], m.red, m.blue, m.division, m.rounds);
      add(tot.records, ours.a, ours.b);
      // The bar with no knowledge of the fight: a coin for the winner, the usual split of methods.
      plainLoss -= Math.log((0.5 * tally[m.way]) / n);
    }
    const line = (name: string, t: { loss: number; exact: number; distance: number }) =>
      console.log(`  ${name.padEnd(30)}log loss ${(t.loss / n).toFixed(4)}   exact result called ${pctText(t.exact / n)}   goes to the judges ${(t.distance / n).toFixed(4)}`);
    console.log(`\n  who wins and how (six outcomes), on the ${n} fights where the line priced each one`);
    console.log(`  ${'no knowledge of the fight'.padEnd(30)}log loss ${(plainLoss / n).toFixed(4)}                                goes to the judges 0.6931`);
    line('closing odds', tot.odds);
    line('the engine split (old)', tot.engine);
    line('the fight record alone', tot.recordOnly);
    line('with career wins (published)', tot.records);
    market.methods = {
      fights: n,
      odds: { logLoss: round4(tot.odds.loss / n), exact: round4(tot.odds.exact / n) },
      model: { logLoss: round4(tot.records.loss / n), exact: round4(tot.records.exact / n) },
      distance: { odds: round4(tot.odds.distance / n), model: round4(tot.records.distance / n) },
    };
  }
} else if (oddsRows.length) {
  console.log(`\n  only ${priced.length} scored fights have a closing line on record; too few to compare`);
}

const calibration: Calibration = {
  slope: round4(slope),
  factors: Object.fromEntries(finalFactors.map((f) => [f.name, round4(f.weight)])),
  fights: rows.length,
  accuracy: Math.round(honest.accuracy * 1000) / 1000,
  logLoss: round4(honest.logLoss),
  engine: engine ? { accuracy: Math.round(engine.accuracy * 1000) / 1000, logLoss: round4(engine.logLoss), fights: engine.fights } : null,
  market: market ? { fights: market.fights, odds: { accuracy: Math.round(market.odds.accuracy * 1000) / 1000, logLoss: round4(market.odds.logLoss) }, model: { accuracy: Math.round(market.model.accuracy * 1000) / 1000, logLoss: round4(market.model.logLoss) }, verdict: market.verdict, ...(market.methods ? { methods: market.methods } : {}) } : null,
  method: {
    ...methodAll,
    decisionWeights: methodAll.decisionWeights.map(round4) as Weights,
    knockoutWeights: methodAll.knockoutWeights.map(round4) as Weights,
    decision: { ...methodAll.decision, all: round4(methodAll.decision.all) },
    knockout: { ...methodAll.knockout, all: round4(methodAll.knockout.all) },
  },
  from,
  to,
  builtAt: new Date().toISOString(),
};
writeFileSync(join(ROOT, 'src', 'core', 'predict', 'calibration.json'), `${JSON.stringify(calibration, null, 2)}\n`);
const predictions = rows.map((r, i) => ({
  date: r.fight.date,
  red: r.fight.red,
  blue: r.fight.blue,
  redName: r.fight.redName,
  blueName: r.fight.blueName,
  redWon: r.y === 1,
  method: r.fight.method,
  ratings: round4(base.each[i]),
  model: round4(honest.each[i]),
  odds: lineFor[i] ? lineFor[i]!.win : null,
  ...(sims[i] ? { sim: sims[i]! } : {}),
}));
const summary = (sc: Score) => ({ accuracy: sc.accuracy, logLoss: sc.logLoss });
writeFileSync(
  reportPath,
  JSON.stringify({ ...calibration, higherRatedWon: higherWon, ratingsAlone: summary(base), redCorner: rows.filter((r) => r.y === 1).length / rows.length, earlierFights: earlier.length, factors, market, predictions }, null, 2)
);
console.log(`\nwritten: src/core/predict/calibration.json, data/raw-ingest/predictor-report.json`);
