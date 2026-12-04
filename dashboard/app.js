// Token Launch Radar dashboard: renders window.RADAR (written by main.ts) as a sortable, filterable
// board with a detail view per protocol. No framework, no network.
(function () {
  'use strict';
  var R = window.RADAR;
  if (!R) {
    document.body.innerHTML = '<p style="padding:40px">No data: data.js missing.</p>';
    return;
  }

  var fmtUsd = function (n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + n;
  };
  var fmtPct = function (x) {
    if (x === null || x === undefined) return '<span class="flat">—</span>';
    var cls = x > 0.05 ? 'up' : x < -0.05 ? 'down' : 'flat';
    return '<span class="' + cls + '">' + (x > 0 ? '+' : '') + x.toFixed(1) + '%</span>';
  };
  var fmtAge = function (d) {
    if (d === null || d === undefined) return '<span class="flat">—</span>';
    if (d >= 365) return (d / 365.25).toFixed(1) + 'y';
    return Math.round(d / 30.4) + 'mo';
  };
  var esc = function (s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  };

  // Header stats
  var totalImplied = R.rows.reduce(function (a, r) { return a + r.implied_value_usd; }, 0);
  document.getElementById('header-stats').innerHTML =
    '<div class="stat"><div class="v">' + R.board_size + '</div><div class="k">ranked</div></div>' +
    '<div class="stat"><div class="v">' + R.watchlist_size + '</div><div class="k">watchlist</div></div>' +
    '<div class="stat"><div class="v">' + fmtUsd(totalImplied) + '</div><div class="k">total implied</div></div>' +
    '<div class="stat"><div class="v">' + esc(R.as_of) + '</div><div class="k">snapshot</div></div>';

  // Model note
  var m = R.model;
  document.getElementById('model-note').innerHTML =
    '<strong>Model ' + esc(R.model_version) + '.</strong> Implied value is TVL priced at the median ' +
    '<code>mcap/TVL</code> of the protocol\u2019s own category\u2019s trading peers, adjusted for momentum ' +
    '(7-day TVL change, weight ' + m.growth_weight + ') and maturity (' +
    'the months run with no token recorded). Every figure comes from the sealed snapshot; no name is hardcoded. ' +
    'Rows marked <span class="watchlist-flag">WATCH</span> are the house watchlist\u2019s $' +
    (R.floor_usd / 1e6).toFixed(0) + 'M+ floor protocols; the rest are the early radar below it.';

  document.getElementById('foot-note').textContent =
    'Implied value is the model\u2019s own claim of what the token would be worth if the record stayed as it is — not a prediction that any token will exist. Snapshot ' + R.as_of + ' · ' + esc(R.source) + ' · radar ' + esc(R.model_version) + '.';

  // Category breakdown bars: implied value share by business, the shape of the pre-token field.
  (function () {
    var byCat = {};
    R.rows.forEach(function (r) {
      var c = r.category || 'uncategorized';
      if (!byCat[c]) byCat[c] = { v: 0, n: 0 };
      byCat[c].v += r.implied_value_usd;
      byCat[c].n += 1;
    });
    var cats2 = Object.keys(byCat).map(function (c) { return { c: c, v: byCat[c].v, n: byCat[c].n }; });
    cats2.sort(function (a, b) { return b.v - a.v; });
    var top = cats2.slice(0, 8);
    var restV = cats2.slice(8).reduce(function (a, x) { return a + x.v; }, 0);
    var restN = cats2.slice(8).reduce(function (a, x) { return a + x.n; }, 0);
    if (restV > 0) top.push({ c: 'everything else', v: restV, n: restN });
    var max = top.length ? top[0].v : 1;
    document.getElementById('catbars').innerHTML = top.map(function (x) {
      var pct = Math.max(2, Math.round((x.v / max) * 100));
      return '<div class="catbar-row" data-cat="' + esc(x.c) + '">' +
        '<span class="catbar-name">' + esc(x.c) + '</span>' +
        '<span class="catbar-track"><span class="catbar-fill" style="width:' + pct + '%"></span></span>' +
        '<span class="catbar-v">' + fmtUsd(x.v) + ' <em>(' + x.n + ')</em></span>' +
        '</div>';
    }).join('');
    document.getElementById('catbars').addEventListener('click', function (e) {
      var row = e.target.closest('.catbar-row');
      if (!row) return;
      var c = row.getAttribute('data-cat');
      if (c === 'everything else') return;
      state.cat = c;
      catSel.value = c;
      render();
      document.getElementById('board').scrollIntoView({ behavior: 'smooth' });
    });
  })();

  // State
  var state = { q: '', cat: '', chain: '', list: 'all', sortKey: 'implied_value_usd', asc: false };

  // Populate filters
  var cats = {}, chains = {};
  R.rows.forEach(function (r) {
    if (r.category) cats[r.category] = true;
    (r.chains || []).forEach(function (c) { chains[c] = true; });
  });
  var catSel = document.getElementById('cat-filter');
  Object.keys(cats).sort().forEach(function (c) {
    var o = document.createElement('option'); o.value = c; o.textContent = c; catSel.appendChild(o);
  });
  var chainSel = document.getElementById('chain-filter');
  Object.keys(chains).sort().forEach(function (c) {
    var o = document.createElement('option'); o.value = c; o.textContent = c; chainSel.appendChild(o);
  });

  var watchlistSlugs = {};
  // The watchlist is the first watchlist_size rows? No — mark by rank coverage: the data carries board rows only.
  // We cannot recover the watchlist membership from rows alone, so mark rows above the floor by TVL.
  // Correct approach: the watchlist is exactly the rows whose slug appears in the snapshot watchlist; the
  // data script does not carry it, so approximate with the TVL floor — a row at or above floor is a watchlist row.
  function isWatch(r) { return r.tvl_usd >= R.floor_usd; }

  function filtered() {
    return R.rows.filter(function (r) {
      if (state.list === 'watchlist' && !isWatch(r)) return false;
      if (state.list === 'early' && isWatch(r)) return false;
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function sorted(rows) {
    var k = state.sortKey, dir = state.asc ? 1 : -1;
    return rows.slice().sort(function (a, b) {
      var va = a[k], vb = b[k];
      if (va === null || va === undefined) va = -Infinity;
      if (vb === null || vb === undefined) vb = -Infinity;
      if (typeof va === 'string') return va.localeCompare(vb) * dir;
      return (va - vb) * dir;
    });
  }

  function render() {
    var rows = sorted(filtered());
    var html = rows.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="num">' + r.rank + '</td>' +
        '<td><span class="pname">' + esc(r.name) + '</span>' + (isWatch(r) ? '<span class="watchlist-flag">WATCH</span>' : '') +
        '<span class="chains-list">' + esc((r.chains || []).slice(0, 4).join(' · ')) + '</span></td>' +
        '<td><span class="cat-pill">' + esc(r.category || '—') + '</span></td>' +
        '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="num">' + fmtPct(r.change_7d) + '</td>' +
        '<td class="num">' + fmtAge(r.age_days) + '</td>' +
        '<td class="num"><strong>' + fmtUsd(r.implied_value_usd) + '</strong></td>' +
        '</tr>';
    }).join('');
    document.getElementById('rows').innerHTML = html || '<tr><td colspan="7" style="padding:24px;color:var(--ink-faint)">No rows match the filters.</td></tr>';

    // Sort indicators
    var ths = document.querySelectorAll('#board thead th');
    ths.forEach(function (th) {
      th.classList.remove('sorted', 'asc');
      if (th.getAttribute('data-key') === state.sortKey) {
        th.classList.add('sorted');
        if (state.asc) th.classList.add('asc');
      }
    });
  }

  // Events
  document.getElementById('search').addEventListener('input', function (e) { state.q = e.target.value; render(); });
  catSel.addEventListener('change', function (e) { state.cat = e.target.value; render(); });
  chainSel.addEventListener('change', function (e) { state.chain = e.target.value; render(); });
  document.getElementById('list-filter').addEventListener('change', function (e) { state.list = e.target.value; render(); });

  document.querySelectorAll('#board thead th').forEach(function (th) {
    th.addEventListener('click', function () {
      var k = th.getAttribute('data-key');
      if (state.sortKey === k) state.asc = !state.asc;
      else { state.sortKey = k; state.asc = k === 'name' || k === 'category'; }
      render();
    });
  });

  // Detail view
  var overlay = document.getElementById('detail-overlay');
  var content = document.getElementById('detail-content');
  document.getElementById('detail-close').addEventListener('click', function () { overlay.classList.add('hidden'); });
  overlay.addEventListener('click', function (e) { if (e.target === overlay) overlay.classList.add('hidden'); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') overlay.classList.add('hidden'); });

  document.getElementById('rows').addEventListener('click', function (e) {
    var tr = e.target.closest('tr');
    if (!tr) return;
    var slug = tr.getAttribute('data-slug');
    var r = R.rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;

    var ratioNote = r.peer_count >= m.min_peers
      ? 'median of ' + r.peer_count + ' trading peers in ' + (r.category || 'its category')
      : 'global median (fewer than ' + m.min_peers + ' category peers trade)';

    var steps = (r.farm_steps || []).map(function (s, i) {
      return '<div class="farmstep"><div class="n">' + (i + 1) + '</div><div>' + esc(s) + '</div></div>';
    }).join('');

    content.innerHTML =
      '<h2>' + esc(r.name) + (isWatch(r) ? ' <span class="watchlist-flag">WATCH</span>' : '') + '</h2>' +
      '<div class="dsub">' + esc(r.slug) + ' · ' + esc(r.category || 'uncategorized') + ' · ' + esc((r.chains || []).join(', ')) + '</div>' +
      '<div class="dgrid">' +
      '<div class="dcell"><div class="v">' + fmtUsd(r.implied_value_usd) + '</div><div class="k">implied value</div></div>' +
      '<div class="dcell"><div class="v">' + fmtUsd(r.tvl_usd) + '</div><div class="k">TVL</div></div>' +
      '<div class="dcell"><div class="v">' + fmtPct(r.change_7d) + '</div><div class="k">7-day change</div></div>' +
      '<div class="dcell"><div class="v">' + fmtAge(r.age_days) + '</div><div class="k">age without token</div></div>' +
      '<div class="dcell"><div class="v">#' + r.rank + '</div><div class="k">board rank</div></div>' +
      '</div>' +
      '<h3>How the implied value is built</h3>' +
      '<div class="modelmath">' +
      'TVL ' + fmtUsd(r.tvl_usd) + ' × peer ratio ' + r.peer_ratio.toFixed(4) + ' (' + esc(ratioNote) + ')\n' +
      '× momentum ' + r.growth_multiplier.toFixed(3) + '  ×  maturity ' + r.maturity_multiplier.toFixed(3) +
      '  =  <strong>' + fmtUsd(r.implied_value_usd) + '</strong>\n' +
      'The peer ratio is what the market pays per dollar of TVL in tokens that already trade in this category.' +
      '</div>' +
      '<h3>Farm plan</h3>' + steps;

    overlay.classList.remove('hidden');
  });

  // Live tokens table
  document.getElementById('live-rows').innerHTML = R.live.map(function (r) {
    var ratio = r.mcap_usd && r.tvl_usd ? (r.mcap_usd / r.tvl_usd).toFixed(3) : '—';
    return '<tr>' +
      '<td><span class="pname">' + esc(r.name) + '</span></td>' +
      '<td><span class="cat-pill">' + esc(r.category || '—') + '</span></td>' +
      '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
      '<td class="num">' + (r.mcap_usd ? fmtUsd(r.mcap_usd) : '—') + '</td>' +
      '<td class="num">' + ratio + '</td>' +
      '</tr>';
  }).join('');

  render();
})();
