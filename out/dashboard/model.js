/* GIO TOKEN LAUNCH RADAR - the model. One file, shared: main.ts imports it to write board.json, and the
 * page runs it again on the same snapshot and checks every value against the board. Snapshot fields only:
 * slug name category chains tvl_usd change_7d mcap_usd listed_at gecko_id symbol. No name is special-cased. */
(function (root) {
'use strict';
var VERSION = 'gio-radar-1.0';
var P = { // every constant the model uses; the methodology panel prints this object
  shrink_k: 5,            // pseudo-count pulling a category's median multiple toward the global one
  beta_bounds: [-0.9, 0], // fitted log-TVL slope is held to this range (mcap grows no faster than TVL)
  gamma_bounds: [0, 0.4], // fitted log-chains slope, held to this range
  growth_q: [0.025, 0.975], // change_7d is winsorised at these quantiles of the whole snapshot
  growth_elasticity: 0.5, // assumption: half of a week's TVL change persists
  age_floor: 0.85, age_span: 0.25, age_full_years: 3, // survival prior: 0.85 at listing -> 1.10 at 3 years
  completeness_floor: 0.9, // up to a 10% haircut for missing fields
  band_q: [0.25, 0.75]    // value band: residual quartiles of the comparables fit
};
var EXCL_CAT = ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'];
var EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
var DAY = 86400000;

function num(x) { return typeof x === 'number' && isFinite(x) ? x : null; }
function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
function q(sorted, p) { if (!sorted.length) return null; var i = (sorted.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo); }
function median(xs) { return q(xs.slice().sort(function (a, b) { return a - b; }), 0.5); }
function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }

/* Input hygiene: keep the ten fields, drop rows without a usable slug or TVL, keep the first copy of a slug
 * (snapshot order), and turn malformed values into null instead of guessing. Every repair is logged. */
function sanitize(snap) {
  var log = [], seen = {}, out = [];
  var asOf = Date.parse((snap && snap.as_of) || '');
  (Array.isArray(snap && snap.protocols) ? snap.protocols : []).forEach(function (p, i) {
    if (!p || typeof p.slug !== 'string' || !/^\S{1,128}$/.test(p.slug)) { log.push('row ' + i + ': no valid slug, dropped'); return; }
    if (seen[p.slug]) { log.push(p.slug + ': duplicate, later copy dropped'); return; }
    var tvl = num(p.tvl_usd);
    if (tvl === null || tvl <= 0) { log.push(p.slug + ': tvl_usd missing or not positive, dropped'); return; }
    seen[p.slug] = 1;
    var listed = typeof p.listed_at === 'string' && isFinite(Date.parse(p.listed_at)) ? p.listed_at.slice(0, 10) : null;
    var str = function (v) { return typeof v === 'string' && v.trim() && v !== '-' ? v : null; };
    out.push({ slug: p.slug, name: str(p.name) || p.slug, category: str(p.category),
      chains: Array.isArray(p.chains) ? p.chains.filter(function (c) { return typeof c === 'string' && c; }) : [],
      tvl_usd: Math.floor(tvl), change_7d: num(p.change_7d), mcap_usd: num(p.mcap_usd), listed_at: listed,
      gecko_id: str(p.gecko_id), symbol: str(p.symbol) });
  });
  var wl = (Array.isArray(snap && snap.watchlist) ? snap.watchlist : []).filter(function (s, i, a) { return typeof s === 'string' && a.indexOf(s) === i; });
  return { as_of: isFinite(asOf) ? snap.as_of : null, asOfMs: isFinite(asOf) ? asOf : null, source: (snap && snap.source) || null,
    floor_usd: num(snap && snap.floor_usd), protocols: out, watchlist: wl, log: log };
}

/* ENGINE 1 - discovery. Token status comes from the three token fields; exclusion follows the house's
 * published watchlist rule (minus DefiLlama's parentProtocol, which the snapshot does not carry). */
function tokenStatus(p) {
  if (p.mcap_usd !== null && p.mcap_usd > 0) return 'trading';
  if (p.gecko_id || p.symbol || p.mcap_usd !== null) return 'recorded';
  return 'none';
}
function exclusion(p) {
  if (p.category && EXCL_CAT.indexOf(p.category) >= 0) return 'category ' + p.category + ' (wrapped/staked/bridged product class)';
  if (/\s(v\d+(\.\d+)?|\d+\.\d+)$/i.test(p.name)) return 'name ends in a version marker';
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return 'name says wrapped/staked/staking';
  for (var i = 0; i < EXCHANGES.length; i++) if (p.name.indexOf(EXCHANGES[i]) === 0) return 'begins with exchange name ' + EXCHANGES[i];
  return null;
}
function classify(s) {
  var wl = {}; s.watchlist.forEach(function (x) { wl[x] = 1; });
  return s.protocols.map(function (p) {
    var st = tokenStatus(p), ex = st === 'none' ? exclusion(p) : null;
    var cls = st !== 'none' ? 'token' : ex && !wl[p.slug] ? 'excluded' : 'pretoken';
    var why = st === 'trading' ? 'records a trading token (mcap $' + Math.round(p.mcap_usd) + (p.symbol ? ', ' + p.symbol : '') + ')'
      : st === 'recorded' ? 'records a token' + (p.symbol ? ' (' + p.symbol + ')' : '') + ' with no market cap'
      : ex ? (wl[p.slug] ? 'on the house watchlist; kept despite: ' + ex : ex) : 'records no token (mcap, gecko_id, symbol all null)';
    return { p: p, status: st, cls: cls, why: why, watch: !!wl[p.slug] };
  });
}

/* ENGINE 2 - the comparables fit. On protocols with a trading token: y = ln(mcap/TVL) =
 * b0 + beta*(lnTVL - m) + gamma*ln(chains) by least squares; then each category's median residual, shrunk
 * by n/(n+k), is its comparables effect. Quartiles of the residuals give the value band. */
function fit(rows, opt) {
  var T = rows.filter(function (r) { return r.status === 'trading'; }).map(function (r) {
    return { y: Math.log(r.p.mcap_usd / r.p.tvl_usd), x: Math.log(r.p.tvl_usd), c: Math.log(Math.max(1, r.p.chains.length)), cat: r.p.category || 'Uncategorised', r: r };
  });
  var m = T.length ? T.reduce(function (s, t) { return s + t.x; }, 0) / T.length : 17;
  var b0 = Math.log(0.2), beta = 0, gamma = 0;
  if (T.length >= 10) {
    var S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], v = [0, 0, 0];
    T.forEach(function (t) { var z = [1, t.x - m, t.c]; for (var i = 0; i < 3; i++) { v[i] += z[i] * t.y; for (var j = 0; j < 3; j++) S[i][j] += z[i] * z[j]; } });
    var sol = solve3(S, v);
    if (sol) { beta = clamp(sol[1], P.beta_bounds[0], P.beta_bounds[1]); gamma = clamp(sol[2], P.gamma_bounds[0], P.gamma_bounds[1]); }
    b0 = median(T.map(function (t) { return t.y - beta * (t.x - m) - gamma * t.c; }));
  } else if (T.length) b0 = median(T.map(function (t) { return t.y; }));
  if (opt.beta !== undefined) beta = opt.beta; if (opt.gamma !== undefined) gamma = opt.gamma;
  var k = opt.k !== undefined ? opt.k : P.shrink_k, byCat = {};
  T.forEach(function (t) { t.e = t.y - b0 - beta * (t.x - m) - gamma * t.c; (byCat[t.cat] = byCat[t.cat] || []).push(t); });
  var cats = {};
  Object.keys(byCat).sort(cmp).forEach(function (c) {
    var L = byCat[c], md = median(L.map(function (t) { return t.e; }));
    cats[c] = { n: L.length, u: opt.nocat ? 0 : (L.length / (L.length + k)) * md, raw_median_multiple: Math.exp(median(L.map(function (t) { return t.y; }))),
      peers: L.slice().sort(function (a, b) { return b.r.p.mcap_usd - a.r.p.mcap_usd || cmp(a.r.p.slug, b.r.p.slug); }).slice(0, 5).map(function (t) { return [t.r.p.slug, t.r.p.name, t.r.p.tvl_usd, Math.round(t.r.p.mcap_usd)]; }) };
  });
  var res = T.map(function (t) { return t.e - (cats[t.cat] ? cats[t.cat].u : 0); }).sort(function (a, b) { return a - b; });
  return { n: T.length, m: m, b0: b0, beta: beta, gamma: gamma, k: k, cats: cats, band: [q(res, P.band_q[0]) || 0, q(res, P.band_q[1]) || 0] };
}
function solve3(A, b) {
  var M = A.map(function (r, i) { return r.concat([b[i]]); });
  for (var i = 0; i < 3; i++) {
    var piv = i; for (var r = i + 1; r < 3; r++) if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r;
    if (Math.abs(M[piv][i]) < 1e-12) return null; var tmp = M[i]; M[i] = M[piv]; M[piv] = tmp;
    for (var r2 = 0; r2 < 3; r2++) if (r2 !== i) { var f = M[r2][i] / M[i][i]; for (var c = i; c < 4; c++) M[r2][c] -= f * M[i][c]; }
  }
  return [M[0][3] / M[0][0], M[1][3] / M[1][1], M[2][3] / M[2][2]];
}

/* implied = TVL x multiple x growth x age x completeness, with
 *   multiple     = exp(b0 + u_cat + beta*(lnTVL - m) + gamma*ln(chains))     (fitted on tokened peers)
 *   growth       = (1 + w/100)^e, w = change_7d winsorised to the snapshot's 2.5%/97.5% quantiles
 *   age          = 0.85 + 0.25*min(years tracked, 3)/3      (unknown listing date: the median age)
 *   completeness = 0.9 + 0.1*share of {change_7d, listed_at, category, chains, >=3 category peers} */
function value(r, F, ctx, opt) {
  var p = r.p, cat = F.cats[p.category || 'Uncategorised'], u = cat ? cat.u : 0;
  var lnM = F.b0 + u + F.beta * (Math.log(p.tvl_usd) - F.m) + F.gamma * Math.log(Math.max(1, p.chains.length));
  var e = opt.ge !== undefined ? opt.ge : P.growth_elasticity;
  var w = p.change_7d === null ? 0 : clamp(p.change_7d, ctx.gq[0], ctx.gq[1]);
  var G = Math.pow(1 + w / 100, e);
  var yrs = p.listed_at ? Math.max(0, (ctx.asOf - Date.parse(p.listed_at)) / DAY / 365.25) : ctx.medAge;
  var span = opt.age !== undefined ? opt.age : P.age_span;
  var A = 1 - span * 0.6 + span * Math.min(yrs, P.age_full_years) / P.age_full_years;
  var have = [p.change_7d !== null, !!p.listed_at, !!p.category, p.chains.length > 0, !!cat && cat.n >= 3];
  var comp = have.filter(Boolean).length / have.length;
  var D = P.completeness_floor + (1 - P.completeness_floor) * comp;
  var M = Math.exp(lnM);
  return { v: p.tvl_usd * M * G * A * D, M: M, G: G, A: A, D: D, w: w, yrs: yrs, ageKnown: !!p.listed_at, comp: comp, catN: cat ? cat.n : 0 };
}

function context(s, rows) {
  var ch = s.protocols.map(function (p) { return p.change_7d; }).filter(function (x) { return x !== null; }).sort(function (a, b) { return a - b; });
  var asOf = s.asOfMs !== null ? s.asOfMs : 0;
  var ages = s.protocols.filter(function (p) { return p.listed_at; }).map(function (p) { return Math.max(0, (asOf - Date.parse(p.listed_at)) / DAY / 365.25); });
  var vol = {}; s.protocols.forEach(function (p) { if (p.change_7d !== null) (vol[p.category || 'Uncategorised'] = vol[p.category || 'Uncategorised'] || []).push(Math.abs(p.change_7d)); });
  var catVol = {}; Object.keys(vol).forEach(function (c) { catVol[c] = vol[c].length >= 3 ? median(vol[c]) : null; });
  var share = {}; rows.forEach(function (r) { var c = r.p.category || 'Uncategorised'; share[c] = share[c] || [0, 0]; share[c][1]++; if (r.status !== 'none') share[c][0]++; });
  return { asOf: asOf, gq: ch.length ? [q(ch, P.growth_q[0]), q(ch, P.growth_q[1])] : [0, 0], medAge: ages.length ? median(ages) : 1,
    catVol: catVol, globalVol: ch.length ? median(ch.map(Math.abs)) : 0, tokenShare: share };
}

function rankBy(list, vals) {
  var idx = list.map(function (_, i) { return i; }).sort(function (a, b) { return vals[b] - vals[a] || list[b].p.tvl_usd - list[a].p.tvl_usd || cmp(list[a].p.slug, list[b].p.slug); });
  var rank = []; idx.forEach(function (i, k) { rank[i] = k + 1; }); return { idx: idx, rank: rank };
}

var SCEN = [ // sensitivity: each factor pushed down and up; the whole board is re-ranked in every scenario
  ['growth elasticity 0', { ge: 0 }], ['growth elasticity 1', { ge: 1 }],
  ['age factor off', { age: 0 }], ['age range doubled', { age: 0.5 }],
  ['TVL slope -0.15', { dbeta: -0.15 }], ['TVL slope +0.15', { dbeta: 0.15 }],
  ['chain slope 0', { gamma: 0 }], ['chain slope x2', { gamma2: true }],
  ['shrinkage k=2', { k: 2 }], ['shrinkage k=15', { k: 15 }], ['no category effect', { nocat: true }]
];

function run(raw) {
  var s = sanitize(raw), rows = classify(s), ctx = context(s, rows), F = fit(rows, {});
  var board = rows.filter(function (r) { return r.cls === 'pretoken'; });
  var base = board.map(function (r) { return value(r, F, ctx, {}); });
  var R = rankBy(board, base.map(function (b) { return b.v; }));
  var sens = SCEN.map(function (sc) {
    var o = sc[1], f2 = fit(rows, { k: o.k, nocat: o.nocat, gamma: o.gamma2 ? F.gamma * 2 : o.gamma, beta: o.dbeta !== undefined ? F.beta + o.dbeta : undefined });
    var vals = board.map(function (r) { return value(r, f2, ctx, o).v; });
    return { name: sc[0], rank: rankBy(board, vals).rank, vals: vals };
  });
  var N = board.length, out = [], prev = Infinity;
  R.idx.forEach(function (i, k) {
    var r = board[i], b = base[i], iv = Math.max(1, Math.round(b.v));
    if (iv >= prev) iv = prev - 1; // strict order: a tie loses one dollar to the row ranked above it
    prev = iv;
    var ranks = sens.map(function (x) { return x.rank[i]; }), lo = Math.min.apply(null, ranks.concat(k + 1)), hi = Math.max.apply(null, ranks.concat(k + 1));
    var stab = N > 1 ? 1 - (hi - lo) / (N - 1) : 1;
    var intel = launchIntel(r, b, ctx, stab, k + 1, N);
    out.push({ rank: k + 1, slug: r.p.slug, name: r.p.name, implied_value_usd: iv, watchlist: r.watch, p: r.p, f: b,
      band: [Math.max(1, Math.round(iv * Math.exp(F.band[0]))), Math.round(iv * Math.exp(F.band[1]))],
      sens: { lo: lo, hi: hi, stability: Math.round(stab * 100), by: sens.map(function (x, j) { return [x.name, ranks[j], Math.round(x.vals[i])]; }) },
      intel: intel, plan: farmPlan(r.p, intel) });
  });
  out.forEach(function (o) { o.farm_steps = o.plan.steps.map(function (st) { return st.text + ' [Cost: ' + st.cost + '; Time: ' + st.time + ']'; }); });
  return { version: VERSION, params: P, fit: F, ctx: { gq: ctx.gq, medAge: ctx.medAge }, as_of: s.as_of, source: s.source, floor_usd: s.floor_usd,
    log: s.log, rows: out, universe: rows.map(function (r) { return { slug: r.p.slug, name: r.p.name, category: r.p.category, tvl_usd: r.p.tvl_usd, mcap_usd: r.p.mcap_usd, symbol: r.p.symbol, cls: r.cls, status: r.status, why: r.why, watch: r.watch }; }),
    watch_missing: s.watchlist.filter(function (w) { return !out.some(function (o) { return o.slug === w; }); }) };
}

/* ENGINE 3 - launch intelligence. E = read straight from the snapshot; A = the model's assumption. */
function launchIntel(r, b, ctx, stab, rank, N) {
  var p = r.p, c = p.category || 'Uncategorised', ts = ctx.tokenShare[c] || [0, 1], share = ts[0] / ts[1];
  var cv = ctx.catVol[c] !== undefined && ctx.catVol[c] !== null ? ctx.catVol[c] : ctx.globalVol;
  var risk = { // 0-100 each, higher is riskier
    volatility: clamp(cv / 10 * 100, 0, 100),
    drawdown: p.change_7d !== null && p.change_7d < 0 ? clamp(-p.change_7d / 30 * 100, 0, 100) : 0,
    youth: b.ageKnown ? clamp((1 - b.yrs) * 100, 0, 100) : 50,
    concentration: p.chains.length <= 1 ? 100 : p.chains.length === 2 ? 50 : 0,
    size: clamp((Math.log(1e8) - Math.log(p.tvl_usd)) / Math.log(20) * 100, 0, 100),
    data: (1 - b.comp) * 100 };
  var W = { volatility: 0.25, drawdown: 0.2, youth: 0.15, concentration: 0.15, size: 0.15, data: 0.1 };
  var rs = Object.keys(W).reduce(function (s, k) { return s + W[k] * risk[k]; }, 0);
  var age = b.ageKnown ? b.yrs : null;
  var ready = 100 * (0.3 * clamp((Math.log(p.tvl_usd) - Math.log(5e6)) / Math.log(200), 0, 1) +
    0.25 * (age === null ? 0.5 : age < 0.5 ? age / 0.5 : age <= 3 ? 1 : Math.max(0.3, 1 - (age - 3) / 4)) +
    0.2 * clamp(0.5 + b.w / 20, 0, 1) + 0.15 * share + 0.1 * clamp((p.chains.length - 1) / 4, 0, 1));
  var conf = 100 * (0.4 * b.comp + 0.25 * Math.min(1, b.catN / 10) + 0.2 * stab + 0.15 * (age === null ? 0 : Math.min(1, age / 2)));
  return {
    risk: Math.round(rs), riskLevel: rs < 30 ? 'Low' : rs < 50 ? 'Moderate' : rs < 70 ? 'Elevated' : 'High', riskParts: risk,
    readiness: Math.round(ready), confidence: Math.round(conf),
    items: [
      ['E', 'Token status', 'No token recorded in the DefiLlama snapshot (not proof that none exists)'],
      ['E', 'Maturity', age === null ? 'Listing date not recorded' : (age * 12).toFixed(1) + ' months tracked with no token recorded'],
      ['E', 'Activity', '$' + (p.tvl_usd / 1e6).toFixed(1) + 'M TVL on ' + p.chains.length + ' chain' + (p.chains.length === 1 ? '' : 's') + (p.change_7d === null ? ', 7d change unreported' : ', ' + (p.change_7d >= 0 ? '+' : '') + p.change_7d.toFixed(2) + '% over 7 days')],
      ['E', 'Category norm', Math.round(share * 100) + '% of ' + c + ' protocols in the snapshot record a token'],
      ['A', 'Launch readiness', Math.round(ready) + '/100: scale, 6-36 month age window, growth, category norm and reach. A heuristic, not a launch prediction'],
      ['A', 'Research confidence', Math.round(conf) + '/100 from data completeness, ' + b.catN + ' category peers and rank stability'],
      ['A', 'Risk level', (rs < 30 ? 'Low' : rs < 50 ? 'Moderate' : rs < 70 ? 'Elevated' : 'High') + ' (' + Math.round(rs) + '/100). Contract, team and custody risk are not assessed']
    ] };
}

/* ENGINE 4 - farm plans. Cheapest chain the protocol is recorded on, then category actions. Gas figures are
 * typical per-transaction estimates for each chain family (an assumption; check the live fee). */
var FAM = [ // [family, test, $ per tx, wallet], cheapest first
  ['Solana', /^(Solana|Eclipse|Fogo)$/, 0.01, 'a Solana wallet (Phantom, Solflare)'],
  ['Move', /^(Sui|Aptos|Supra)$/, 0.02, 'a Sui or Aptos wallet'],
  ['Hyperliquid', /^Hyperliquid/, 0.05, 'an EVM wallet bridged to Hyperliquid'],
  ['TON', /^TON$/, 0.05, 'a TON wallet (Tonkeeper)'],
  ['Cosmos', /^(Cosmos|Osmosis|Injective|Neutron|Noble|Celestia|dYdX|Babylon Genesis|Mantra|Initia|Stride|Kujira|Sei)$/, 0.05, 'a Cosmos wallet (Keplr)'],
  ['L2', /^(Arbitrum|Base|Optimism|Linea|Scroll|zkSync Era|Mantle|Blast|Mode|Taiko|Unichain|Ink|Soneium|World Chain|Polygon zkEVM|Starknet|Morph|Abstract|Zora|Op_Bnb|MegaETH|Katana|Plasma|Sonic|Berachain|Monad|Polygon|xDai|Celo|Avalanche|Binance|Fraxtal|Metis|Manta|Plume Mainnet|X Layer|Sei|Flare|Kava|Cronos|Hemi|BOB|Robinhood Chain|Stable|Arc|Tempo|Swellchain|Lisk|Etherlink|Corn|TAC)$/, 0.15, 'an EVM wallet (MetaMask, Rabby)'],
  ['Tron', /^Tron$/, 1.5, 'a Tron wallet (TronLink)'],
  ['Bitcoin', /^(Bitcoin|Litecoin|Doge|Stacks)$/, 2, 'a Bitcoin wallet'],
  ['Ethereum', /^Ethereum$/, 4, 'an EVM wallet (MetaMask, Rabby)']
];
var KIND = [ // [kind, category test, steps: [action, txs, minutes]]
  ['vault', /Curator|Allocator|Yield|Basis|Liquidity Manager|Farm|Options Vault|Indexes|CeDeFi|Anchor BTC|Decentralized BTC|Stablecoin Wrapper|Dual-Token|Governance/,
    [['Pick one stablecoin vault of NAME with the longest record; read its strategy page, fees and withdrawal delay', 0, 15],
     ['Deposit a small test amount of USDC into that vault on CHAIN (token approval where needed, then deposit)', 2, 5],
     ['After 7 days check the position value and any points or rewards dashboard NAME shows', 0, 5]]],
  ['lend', /Lending|CDP|Collateral|Interest Rate/,
    [['Supply a stablecoin or the main collateral asset to NAME on CHAIN (token approval where needed, then supply)', 2, 5],
     ['Optionally borrow under 25% of the limit and repay within the week, to record borrow activity at low liquidation risk', 2, 10],
     ['Keep the supply position open and monitor the health factor weekly', 0, 5]]],
  ['dex', /Dex|Launchpad/,
    [['Make two or three small swaps on NAME on CHAIN between liquid pairs (stablecoin to major asset and back)', 3, 10],
     ['Add a small amount of liquidity to a deep stablecoin pool, where impermanent loss is lowest', 2, 10],
     ['Revisit weekly: one swap, check fees earned, keep the LP open while volume holds', 1, 5]]],
  ['perp', /Derivative|Options|Synthetic|Prediction/,
    [['Deposit a small margin balance in USDC to NAME on CHAIN', 2, 5],
     ['Open and close a minimal low-leverage position (1-2x) to log volume; never hold leveraged exposure overnight to farm', 2, 10],
     ['If NAME offers a liquidity or market-maker vault, compare its drawdown history before depositing', 1, 10]]],
  ['rwa', /RWA|Payments|Card|OTC|Insurance|Privacy/,
    [['Read NAME eligibility: real-world-asset and payment products often need KYC and exclude some countries', 0, 20],
     ['If eligible, complete onboarding and make the minimum subscription or a small payment on CHAIN', 2, 30],
     ['Hold the position and keep the confirmation; redemption can take days', 0, 5]]],
  ['chain', /^Chain$|Staking Pool|Restaking|Bridge/,
    [['Bridge a small amount to CHAIN through the official bridge listed by NAME', 2, 15],
     ['Use two or three native apps there (a swap, a lend, a stake) to show real activity', 4, 20],
     ['Stake or delegate a small amount where NAME offers it, then keep it there', 1, 5]]]
];
function farmPlan(p, intel) {
  var fam = null, chain = null;
  for (var f = 0; f < FAM.length && !fam; f++) for (var c = 0; c < p.chains.length; c++) if (FAM[f][1].test(p.chains[c])) { fam = FAM[f]; chain = p.chains[c]; break; }
  if (!fam) { chain = p.chains[0] || 'its main chain'; fam = ['Other', null, 0.5, 'the wallet the chain supports']; }
  var kind = KIND.filter(function (k) { return k[1].test(p.category || ''); })[0] || ['general', null,
    [['Use the core product of NAME once on CHAIN with a small amount, following its own docs', 2, 15],
     ['Repeat one small interaction a week to show sustained use', 1, 5],
     ['Keep a note of each transaction hash for any future eligibility check', 0, 5]]];
  var fill = function (t) { return t.replace(/NAME/g, p.name).replace(/CHAIN/g, chain); };
  var gas = function (n) { var v = n * fam[2]; return n === 0 ? '$0' : v < 0.1 ? 'under $0.10 gas' : '~$' + (v < 10 ? v.toFixed(2) : Math.round(v)) + ' gas'; };
  var bridge = fam[0] === 'Ethereum' || fam[0] === 'Other' ? 0 : 1;
  var steps = [
    { text: 'Verify first: open the DefiLlama record (defillama.com/protocol/' + p.slug + '), follow its link to the official site of ' + p.name + ', and bookmark that domain; ignore links from ads, DMs or replies', cost: '$0', time: '10 min' },
    { text: 'Set up ' + fam[3] + ' used only for farming, and fund it on ' + chain + (bridge ? ' (cheapest of the ' + p.chains.length + ' recorded chains)' : '') + ' with a test amount of $50-$200', cost: gas(1 + bridge), time: '15 min' }
  ];
  kind[2].forEach(function (s) { steps.push({ text: fill(s[0]), cost: gas(s[1]), time: s[2] + ' min' }); });
  steps.push({ text: 'Rewards UNCONFIRMED: the snapshot records no token, points or airdrop programme for ' + p.name + '; treat any reward as speculative and size the deposit as money you can lose', cost: '$0', time: '2 min' });
  if (intel.riskLevel === 'High' || intel.riskLevel === 'Elevated') steps.push({ text: 'Risk check (' + intel.riskLevel + ' ' + intel.risk + '/100): keep the deposit at the low end, prefer instant-withdrawal products and exit if TVL falls more than 30% in a week', cost: '$0', time: '5 min' });
  steps.push({ text: 'Exit plan: withdraw back to ' + chain + ' and then to your main wallet when done; revoke token approvals afterwards', cost: gas(2), time: '10 min' });
  var txs = 1 + bridge + kind[2].reduce(function (s, x) { return s + x[1]; }, 0) + 2;
  var mins = steps.reduce(function (s, x) { return s + parseInt(x.time, 10); }, 0);
  var usd = txs * fam[2];
  return { steps: steps, chain: chain, family: fam[0], kind: kind[0], txs: txs, gas_usd: Math.round(usd * 100) / 100, minutes: mins,
    capital: '$50-$200 test deposit (recoverable, at risk; not a fee)',
    difficulty: kind[0] === 'rwa' || kind[0] === 'perp' ? 'Advanced' : kind[0] === 'lend' || kind[0] === 'chain' ? 'Intermediate' : 'Beginner',
    eligibility: kind[0] === 'rwa' ? 'KYC and country restrictions likely; check the terms' : 'Usually permissionless; check the terms for restricted countries',
    risks: 'Smart-contract and custody risk; ' + (kind[0] === 'dex' ? 'impermanent loss; ' : kind[0] === 'perp' ? 'liquidation; ' : kind[0] === 'lend' ? 'liquidation if borrowing; ' : kind[0] === 'vault' ? 'curator strategy and withdrawal-queue risk; ' : '') + 'rewards may never exist' };
}

var api = { VERSION: VERSION, PARAMS: P, run: run, sanitize: sanitize, classify: classify, SCENARIOS: SCEN.map(function (x) { return x[0]; }) };
if (typeof module === 'object' && module.exports) module.exports = api; else root.RadarModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
