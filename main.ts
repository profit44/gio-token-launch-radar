// GIO TOKEN LAUNCH RADAR - entry for make.fun token-radar-01 (Node 22, standard library only, no network).
//
// Reads the sealed snapshot (/input/snapshot.json or --input), runs the five engines in dashboard/model.js
// (discovery, value model, launch intelligence, farm plans; the dashboard is the fifth), checks the board
// against the gate's rules, and writes to /output (or MAKEFUN_OUTPUT_DIR / --output):
//   board.json   ranked pre-token rows + the model's fit + the classification of every snapshot protocol
//   data.js      the snapshot and the board's values, which the page re-computes and compares
//   dashboard/   the static page (copied), screenshots/ (copied), dossier.json (vendored buildDossier)
// Run locally:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { arg, copyFiles, gateIssue, NAME_RE, readSnapshot } from './lib/io.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const Model = createRequire(import.meta.url)('./dashboard/model.js');

const inputArg = arg(process.argv, 'input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write('gio radar: no snapshot at ' + inputFile + '\n');
  process.exit(2);
}
const out = arg(process.argv, 'output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const { snap, error } = readSnapshot(readFileSync(inputFile, 'utf8'));
if (error) process.stderr.write('gio radar: ' + error + '\n');
const radar = Model.run(snap);
for (const line of radar.log) process.stderr.write('gio radar: input repair: ' + line + '\n');

const rows = radar.rows.map((r: any) => ({
  rank: r.rank, slug: r.slug, name: r.name, implied_value_usd: r.implied_value_usd,
  value_band_usd: r.band, token_status: 'none recorded', watchlist: r.watchlist,
  category: r.p.category, chains: r.p.chains, tvl_usd: r.p.tvl_usd, change_7d: r.p.change_7d, listed_at: r.p.listed_at,
  factors: { multiple: +r.f.M.toFixed(6), growth: +r.f.G.toFixed(6), age: +r.f.A.toFixed(6), completeness: +r.f.D.toFixed(6), category_peers: r.f.catN },
  confidence: r.intel.confidence, risk: r.intel.risk, risk_level: r.intel.riskLevel, launch_readiness: r.intel.readiness,
  rank_range: [r.sens.lo, r.sens.hi],
  farm: { chain: r.plan.chain, difficulty: r.plan.difficulty, gas_usd: r.plan.gas_usd, minutes: r.plan.minutes, capital: r.plan.capital, eligibility: r.plan.eligibility, risks: r.plan.risks },
  farm_steps: r.farm_steps,
}));

const slugs = new Set<string>(radar.universe.map((u: any) => u.slug));
const watchlist: string[] = Array.isArray((snap as any).watchlist) ? (snap as any).watchlist : [];
const issue = gateIssue(rows, slugs, watchlist);
if (issue !== null) {
  process.stderr.write('gio radar: the board would fail the gate: ' + issue + '\n');
  process.exit(1);
}

const F = radar.fit;
const board = {
  model: radar.version,
  as_of: radar.as_of, source: radar.source,
  implied_value: 'What a token could be worth if the protocol launched one on its current record: TVL x category comparable multiple x growth x age x completeness. A model claim, never a market cap or a launch prediction.',
  fit: { tokened_peers: F.n, b0_multiple: +Math.exp(F.b0).toFixed(6), tvl_slope: +F.beta.toFixed(6), chain_slope: +F.gamma.toFixed(6), shrink_k: F.k, band_multipliers: F.band.map((x: number) => +Math.exp(x).toFixed(6)) },
  counts: { protocols: radar.universe.length, pretoken_ranked: rows.length, excluded_derivatives: radar.universe.filter((u: any) => u.cls === 'excluded').length, token_recorded: radar.universe.filter((u: any) => u.cls === 'token').length, watchlist: watchlist.length },
  rows,
  universe: radar.universe.map((u: any) => ({ slug: u.slug, class: u.cls, reason: u.why })),
};

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), JSON.stringify(board) + '\n');
writeFileSync(join(out, 'data.js'), 'window.RADAR_INPUT=' + JSON.stringify({ snapshot: snap, expect: rows.map((r: any) => [r.slug, r.implied_value_usd]) }) + ';\n');

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3 || shots.some((n) => !NAME_RE.test(n))) {
  process.stderr.write('gio radar: screenshots/ needs 3-4 plainly named images (board, detail, filtered)\n');
  process.exit(1);
}

// Written last: the scorer rebuilds the dossier from this /output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));
process.stdout.write('gio radar: ' + radar.universe.length + ' protocols classified, ' + rows.length + ' pre-token rows ranked, watchlist ' + watchlist.length + ' covered; wrote ' + out + '\n');
