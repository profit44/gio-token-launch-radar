/* GIO TOKEN LAUNCH RADAR UI. Recomputes the board with model.js and compares to data.js. Offline. */
(function () {
'use strict';
var inp = window.RADAR_INPUT || {};
var R = (window.RadarModel && window.RadarModel.run(inp.snapshot || { protocols: [], watchlist: [] })) || { rows: [], universe: [], fit: {}, params: {}, version: '?', ctx: { gq: [0, 0], medAge: 0 } };
var expect = {};
(inp.expect || []).forEach(function (p) { expect[p[0]] = p[1]; });
var match = R.rows.every(function (r) { return expect[r.slug] === r.implied_value_usd; });
var state = { q: '', cat: '', chain: '', risk: '', wl: false, cheap: false, sort: 'rank', pick: null, filterMode: false };

function $(id) { return document.getElementById(id); }
function usd(n) {
  if (n == null || !isFinite(n)) return '--';
  var a = Math.abs(n);
  if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (a >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
  return '$' + Math.round(n);
}
function pct(n) { return n == null || !isFinite(n) ? '--' : (n >= 0 ? '+' : '') + n.toFixed(1) + '%'; }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }

function filtered() {
  var q = state.q.toLowerCase();
  var rows = R.rows.filter(function (r) {
    if (state.wl && !r.watchlist) return false;
    if (state.cheap && r.plan.gas_usd > 1) return false;
    if (state.risk && r.intel.riskLevel !== state.risk) return false;
    if (state.cat && (r.p.category || '') !== state.cat) return false;
    if (state.chain && r.p.chains.indexOf(state.chain) < 0) return false;
    if (q) {
      var hay = (r.slug + ' ' + r.name + ' ' + (r.p.category || '') + ' ' + r.p.chains.join(' ')).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });
  var key = state.sort;
  rows = rows.slice().sort(function (a, b) {
    if (key === 'tvl') return b.p.tvl_usd - a.p.tvl_usd;
    if (key === 'conf') return b.intel.confidence - a.intel.confidence;
    if (key === 'ready') return b.intel.readiness - a.intel.readiness;
    if (key === 'risk') return b.intel.risk - a.intel.risk;
    if (key === 'stab') return b.sens.stability - a.sens.stability;
    return a.rank - b.rank;
  });
  return rows;
}

function tab(name) {
  document.querySelectorAll('.tabs button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === name); });
  document.querySelectorAll('.panel').forEach(function (p) { p.classList.toggle('on', p.id === name); });
  if (name === 'filter') { state.filterMode = true; if (!state.wl && !state.risk) { state.wl = true; $('wl').checked = true; } paintFilter(); }
  if (name === 'detail') paintDetail(state.pick || R.rows[0]);
  if (name === 'method') paintMethod();
  if (name === 'universe') paintUniverse();
}

function paintMeta() {
  var n = R.rows.length, u = R.universe || [];
  var toks = u.filter(function (x) { return x.cls === 'token'; }).length;
  var excl = u.filter(function (x) { return x.cls === 'excluded'; }).length;
  $('meta').innerHTML = esc(R.as_of || '?') + ' · ' + n + ' ranked · ' + toks + ' tokened · ' + excl + ' excluded · values ' +
    (match ? '<span class="match">match board.json (' + Object.keys(expect).length + '/' + n + ')</span>' : '<span class="mismatch">MISMATCH</span>');
  $('kpis').innerHTML = [
    ['Pre-token ranked', n],
    ['Watchlist covered', (R.rows.filter(function (r) { return r.watchlist; }).length) + '/' + ((inp.snapshot && inp.snapshot.watchlist) || []).length],
    ['Tokened peers (fit)', R.fit.n],
    ['Median multiple', (Math.exp(R.fit.b0) || 0).toFixed(3) + 'x'],
    ['TVL slope', (R.fit.beta || 0).toFixed(3)],
    ['Chain slope', (R.fit.gamma || 0).toFixed(3)]
  ].map(function (x) { return '<div class="kpi"><b>' + esc(x[1]) + '</b><span>' + esc(x[0]) + '</span></div>'; }).join('');
}

function fillSelects() {
  var cats = {}, chains = {};
  R.rows.forEach(function (r) { if (r.p.category) cats[r.p.category] = 1; r.p.chains.forEach(function (c) { chains[c] = 1; }); });
  $('cat').innerHTML = '<option value="">All categories</option>' + Object.keys(cats).sort().map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
  $('chain').innerHTML = '<option value="">All chains</option>' + Object.keys(chains).sort().map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
}

function rowHtml(r) {
  return '<tr>' +
    '<td class="num">' + r.rank + '</td>' +
    '<td><a class="slug" data-slug="' + esc(r.slug) + '">' + esc(r.name) + '</a> ' + (r.watchlist ? '<span class="tag wl">WL</span>' : '') + '<div style="color:var(--dim);font-size:10px">' + esc(r.slug) + '</div></td>' +
    '<td>' + esc(r.p.category || '--') + '</td>' +
    '<td class="num">' + usd(r.p.tvl_usd) + '</td>' +
    '<td class="num">' + pct(r.p.change_7d) + '</td>' +
    '<td class="num">' + usd(r.implied_value_usd) + '</td>' +
    '<td class="num">' + usd(r.band[0]) + '-' + usd(r.band[1]) + '</td>' +
    '<td><span class="tag ' + esc(r.intel.riskLevel) + '">' + esc(r.intel.riskLevel) + '</span></td>' +
    '<td class="num">' + r.intel.confidence + '</td>' +
    '<td class="num">' + r.intel.readiness + '</td>' +
    '<td class="num">' + r.sens.lo + '-' + r.sens.hi + '</td>' +
    '<td>' + esc(r.plan.difficulty) + ' · ' + usd(r.plan.gas_usd) + ' gas</td>' +
  '</tr>';
}

function paintBoard() {
  var rows = filtered();
  $('tbl').tBodies[0].innerHTML = rows.map(rowHtml).join('') || '<tr><td colspan="12">No rows match.</td></tr>';
}

function paintFilter() {
  var rows;
  if (state.filterMode && state.wl) {
    rows = R.rows.filter(function (r) { return r.watchlist && (r.intel.riskLevel === 'Low' || r.intel.riskLevel === 'Moderate'); })
      .sort(function (a, b) { return b.intel.confidence - a.intel.confidence; });
  } else {
    rows = filtered();
  }
  $('ftbl').tBodies[0].innerHTML = rows.map(function (r) {
    return '<tr><td class="num">' + r.rank + '</td><td><a class="slug" data-slug="' + esc(r.slug) + '">' + esc(r.name) + '</a></td><td>' + esc(r.p.category || '--') + '</td><td class="num">' + usd(r.p.tvl_usd) + '</td><td class="num">' + usd(r.implied_value_usd) + '</td><td><span class="tag ' + esc(r.intel.riskLevel) + '">' + esc(r.intel.riskLevel) + '</span></td><td class="num">' + r.intel.confidence + '</td><td class="num">' + usd(r.plan.gas_usd) + '</td><td>' + esc(r.plan.difficulty) + '</td></tr>';
  }).join('') || '<tr><td colspan="9">No rows match.</td></tr>';
}

function kv(k, v) { return '<div class="kv"><span>' + esc(k) + '</span><b>' + esc(v) + '</b></div>'; }

function paintDetail(r) {
  if (!r) { $('detail').innerHTML = '<p class="hint">Pick a protocol from the board.</p>'; return; }
  state.pick = r;
  var bars = [['Multiple', r.f.M, 1], ['Growth', r.f.G, 1.5], ['Age', r.f.A, 1.2], ['Completeness', r.f.D, 1], ['Confidence', r.intel.confidence / 100, 1], ['Readiness', r.intel.readiness / 100, 1]];
  var peers = (R.fit.cats[r.p.category || 'Uncategorised'] || {}).peers || [];
  $('detail').innerHTML =
    '<div class="detail"><div class="card"><h2>' + esc(r.name) + ' <span class="tag">#' + r.rank + '</span> ' + (r.watchlist ? '<span class="tag wl">watchlist</span>' : '') + '</h2>' +
    '<div class="grid2">' +
    kv('Implied value', usd(r.implied_value_usd)) + kv('Value band', usd(r.band[0]) + ' - ' + usd(r.band[1])) +
    kv('TVL', usd(r.p.tvl_usd)) + kv('7d change', pct(r.p.change_7d)) +
    kv('Category', r.p.category || '--') + kv('Chains', r.p.chains.join(', ') || '--') +
    kv('Listed', r.p.listed_at || 'not recorded') + kv('Age (yrs)', r.f.ageKnown ? r.f.yrs.toFixed(2) : 'median ' + r.f.yrs.toFixed(2) + ' (assumed)') +
    kv('Risk', r.intel.riskLevel + ' (' + r.intel.risk + ')') + kv('Confidence', r.intel.confidence + '/100') +
    kv('Launch readiness', r.intel.readiness + '/100 (assumption)') + kv('Rank range', r.sens.lo + '-' + r.sens.hi + ' (stability ' + r.sens.stability + ')') +
    '</div><h3>Factor bars</h3><div class="bars">' + bars.map(function (b) {
      var w = Math.max(2, Math.min(100, (b[1] / b[2]) * 100));
      return '<div class="bar"><span>' + esc(b[0]) + '</span><i style="width:' + w + '%"></i><b>' + (typeof b[1] === 'number' && b[1] <= 2 ? b[1].toFixed(3) : Math.round(b[1] * 100)) + '</b></div>';
    }).join('') + '</div>' +
    '<h3>Comparable peers (tokened, same category)</h3>' + (peers.length ? '<table><thead><tr><th>Slug</th><th>Name</th><th class="num">TVL</th><th class="num">Mcap</th></tr></thead><tbody>' +
      peers.map(function (p) { return '<tr><td>' + esc(p[0]) + '</td><td>' + esc(p[1]) + '</td><td class="num">' + usd(p[2]) + '</td><td class="num">' + usd(p[3]) + '</td></tr>'; }).join('') +
      '</tbody></table>' : '<p class="hint">Fewer than one tokened peer in this category; the multiple shrinks toward the global median.</p>') +
    '<h3>Sensitivity (rank under each scenario)</h3><table><thead><tr><th>Scenario</th><th class="num">Rank</th><th class="num">Implied</th></tr></thead><tbody>' +
    r.sens.by.map(function (s) { return '<tr><td>' + esc(s[0]) + '</td><td class="num">' + s[1] + '</td><td class="num">' + usd(s[2]) + '</td></tr>'; }).join('') +
    '</tbody></table></div>' +
    '<div><div class="card"><h3>Launch intelligence</h3><div class="intel">' +
    r.intel.items.map(function (it) { return '<div class="row"><b class="' + it[0] + '">' + it[0] + '</b><span>' + esc(it[1]) + '</span><div>' + esc(it[2]) + '</div></div>'; }).join('') +
    '</div><p class="hint" style="margin-top:8px">E = evidence from the snapshot. A = model assumption. Contract, team and custody risk are not assessed.</p></div>' +
    '<div class="card" style="margin-top:12px"><h3>Farm plan · ' + esc(r.plan.difficulty) + ' · ' + esc(r.plan.chain) + '</h3>' +
    '<div class="grid2">' + kv('Est. gas', usd(r.plan.gas_usd) + ' (' + r.plan.txs + ' txs)') + kv('Time', r.plan.minutes + ' min') +
    kv('Capital', r.plan.capital) + kv('Eligibility', r.plan.eligibility) + '</div>' +
    '<p class="hint">Risks: ' + esc(r.plan.risks) + '</p><ol class="steps">' +
    r.plan.steps.map(function (st, i) { return '<li data-n="' + (i + 1) + '"><div>' + esc(st.text) + '<div class="meta">' + esc(st.cost) + ' · ' + esc(st.time) + '</div></div></li>'; }).join('') +
    '</ol></div></div></div>';
}

function paintMethod() {
  var F = R.fit, P = R.params;
  var nl = String.fromCharCode(10);
  var lines = [
    'implied = TVL x multiple x growth x age x completeness',
    'multiple     = exp(b0 + u_cat + beta*(ln TVL - m) + gamma*ln chains)',
    '              fitted by least squares on the ' + F.n + ' protocols that record a trading token',
    'u_cat        = [n/(n+k)] x median residual of the category (k=' + F.k + '); missing categories get 0',
    'growth       = (1 + w/100)^e , w = change_7d winsorised to [' + (R.ctx.gq[0] || 0).toFixed(1) + '%, ' + (R.ctx.gq[1] || 0).toFixed(1) + '%], e=' + P.growth_elasticity,
    'age          = ' + P.age_floor + ' + ' + P.age_span + ' x min(years tracked, ' + P.age_full_years + ')/' + P.age_full_years + '  (unknown listing -> median age ' + (R.ctx.medAge || 0).toFixed(2) + ' y)',
    'completeness = ' + P.completeness_floor + ' + ' + (1 - P.completeness_floor).toFixed(2) + ' x share of {change_7d, listed_at, category, chains, >=3 category peers}',
    'Fitted: b0-multiple=' + Math.exp(F.b0).toFixed(4) + 'x  beta=' + F.beta.toFixed(4) + '  gamma=' + F.gamma.toFixed(4) + '  m=ln($' + Math.exp(F.m).toFixed(0) + ')',
    'Value band: residual quartiles -> x' + Math.exp(F.band[0]).toFixed(2) + ' ... x' + Math.exp(F.band[1]).toFixed(2)
  ];
  $('method').innerHTML =
    '<div class="card"><h2>Methodology / ' + esc(R.version) + '</h2>' +
    '<p>Implied value is what a token could be worth if the protocol launched one on its current record. It is a model claim, never a market capitalisation and never a launch prediction. Every constant below is the one the code uses.</p>' +
    '<h3>Formula</h3><pre>' + lines.map(esc).join(nl) + '</pre>' +
    '<h3>Discovery</h3><p>Token recorded when mcap_usd, gecko_id or symbol is set. Pre-token rows exclude Bridge / Canonical Bridge / Liquid Staking / Liquid Restaking / Restaked BTC / CEX, names ending in a version marker or containing wrapped/staked/staking, and names that begin with a major exchange. The house watchlist is always kept. DefiLlama parentProtocol is not in the snapshot, so that part of the house rule cannot be applied here.</p>' +
    '<h3>Sensitivity</h3><p>Each row is re-ranked under ' + (window.RadarModel.SCENARIOS || []).length + ' scenarios (growth elasticity 0/1, age off/doubled, TVL slope +/-0.15, chain slope 0/x2, shrink k=2/15, no category effect). Stability = 1 - (rank range)/(N-1).</p>' +
    '<h3>What is not assessed</h3><p>Smart-contract security, honeypot or rug risk, liquidity locks, team or treasury behaviour, custody, KYC outcomes, news, regulation. Farm-plan gas figures are typical per-transaction estimates by chain family - check the live fee. Rewards are always labelled UNCONFIRMED.</p>' +
    '<h3>Category multiples (shrunk)</h3><table><thead><tr><th>Category</th><th class="num">n</th><th class="num">Raw median mcap/TVL</th><th class="num">Shrunk u</th></tr></thead><tbody>' +
    Object.keys(F.cats || {}).sort().map(function (c) {
      var x = F.cats[c]; return '<tr><td>' + esc(c) + '</td><td class="num">' + x.n + '</td><td class="num">' + x.raw_median_multiple.toFixed(3) + 'x</td><td class="num">' + x.u.toFixed(3) + '</td></tr>';
    }).join('') + '</tbody></table></div>';
}

function paintUniverse() {
  var u = R.universe || [];
  var counts = { pretoken: 0, token: 0, excluded: 0 };
  u.forEach(function (x) { counts[x.cls] = (counts[x.cls] || 0) + 1; });
  $('universe').innerHTML = '<div class="card"><h2>Full snapshot classification</h2><p>' +
    counts.pretoken + ' pre-token (ranked) · ' + counts.token + ' token recorded · ' + counts.excluded + ' excluded derivatives</p>' +
    '<div class="tablewrap"><table><thead><tr><th>Slug</th><th>Name</th><th>Class</th><th>Reason</th><th class="num">TVL</th></tr></thead><tbody>' +
    u.map(function (x) { return '<tr><td>' + esc(x.slug) + '</td><td>' + esc(x.name) + '</td><td><span class="tag">' + esc(x.cls) + '</span>' + (x.watch ? ' <span class="tag wl">WL</span>' : '') + '</td><td>' + esc(x.why) + '</td><td class="num">' + usd(x.tvl_usd) + '</td></tr>'; }).join('') +
    '</tbody></table></div></div>';
}

document.querySelectorAll('.tabs button').forEach(function (b) { b.addEventListener('click', function () { tab(b.getAttribute('data-tab')); }); });
['q', 'cat', 'chain', 'risk', 'sort'].forEach(function (id) {
  $(id).addEventListener('input', function () { state[id === 'sort' ? 'sort' : id] = $(id).value; paintBoard(); if (state.filterMode) paintFilter(); });
  $(id).addEventListener('change', function () { state[id === 'sort' ? 'sort' : id] = $(id).value; paintBoard(); if (state.filterMode) paintFilter(); });
});
$('wl').addEventListener('change', function () { state.wl = $('wl').checked; paintBoard(); if (state.filterMode) paintFilter(); });
$('cheap').addEventListener('change', function () { state.cheap = $('cheap').checked; paintBoard(); if (state.filterMode) paintFilter(); });
document.body.addEventListener('click', function (e) {
  var a = e.target.closest && e.target.closest('a.slug');
  if (!a) return;
  e.preventDefault();
  var r = R.rows.filter(function (x) { return x.slug === a.getAttribute('data-slug'); })[0];
  if (r) { state.pick = r; tab('detail'); }
});

fillSelects();
paintMeta();
paintBoard();
state.pick = R.rows[0] || null;
})();
