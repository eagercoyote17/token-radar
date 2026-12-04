(function () {
  'use strict';
  var D = window.RADAR;
  var root = document.getElementById('board');
  if (!D || !root) return;
  var state = { q: '', category: 'all', chain: 'all', watchlist: false, sort: 'rank', direction: 'asc', view: 'all' };
  var usd = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(1) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + usd.format(n);
  }
  function pct(n) { return n === null || n === undefined ? 'n/a' : (n > 0 ? '+' : '') + n.toFixed(2) + '%'; }
  function age(n) { return n === null || n === undefined ? 'Unknown' : n >= 365 ? (n / 365).toFixed(1) + 'y' : n + 'd'; }
  function whyRanked(row) {
    var days = row.age_days === null ? 'unknown age' : age(row.age_days);
    return 'Rank #' + row.rank + ': ' + money(row.tvl_usd) + ' TVL, ' + pct(row.growth_signal_pct) +
      ' bounded 7-day change (support ' + row.growth_support_factor.toFixed(2) + ' × recency ' +
      row.growth_recency_factor.toFixed(2) + '), and ' + row.maturity_multiplier.toFixed(2) +
      '× maturity at ' + days + ' → ' + money(row.implied_value_usd) + ' implied.';
  }
  function categoryName(row) { return row.category || 'Other'; }
  function peerContext(row) {
    var peers = D.rows.filter(function (candidate) { return categoryName(candidate) === categoryName(row); });
    var values = peers.map(function (candidate) { return candidate.implied_value_usd; }).sort(function (a, b) { return a - b; });
    var middle = Math.floor(values.length / 2);
    var median = values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
    var categoryRank = peers.filter(function (candidate) { return candidate.rank < row.rank; }).length + 1;
    var tvlPercentile = D.rows.length
      ? D.rows.filter(function (candidate) { return candidate.tvl_usd <= row.tvl_usd; }).length / D.rows.length * 100
      : 0;
    return {
      rank: categoryRank,
      size: peers.length,
      median: median,
      tvl: peers.reduce(function (sum, peer) { return sum + peer.tvl_usd; }, 0),
      percentile: tvlPercentile
    };
  }
  function el(tag, attrs) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      var value = attrs[key];
      if (key === 'text') node.textContent = value;
      else if (key.slice(0, 2) === 'on') node.addEventListener(key.slice(2), value);
      else if (value !== null && value !== undefined) node.setAttribute(key, value);
    });
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (Array.isArray(child)) child.forEach(function (item) { if (item) node.appendChild(item); });
      else if (child) node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  }
  function factor(row) {
    var m = D.model;
    var days = row.age_days === null ? m.unknown_age_days : row.age_days;
    var rawGrowth = row.change_7d === null ? 0 : row.change_7d;
    var bounded = Math.min(m.growth_cap, Math.max(m.growth_floor, rawGrowth));
    var support = Math.sqrt(row.tvl_usd / (row.tvl_usd + m.growth_tvl_reference));
    var recency = 1 / (1 + days / m.growth_age_scale_days);
    var growth = 1 + bounded / 100 * m.growth_weight * support * recency;
    var maturity = m.maturity_floor + Math.min(Math.max(days, 0), m.maturity_days) / m.maturity_days * m.maturity_range;
    var base = m.base_per_log_unit_usd * Math.log1p(row.tvl_usd / m.tvl_log_reference_usd);
    return { base: base, bounded: bounded, support: support, recency: recency, growth: growth, maturity: maturity, value: Math.max(1, Math.round(base * growth * maturity)) };
  }
  function selectField(label, id, choices, value, changed) {
    var select = el('select', { id: id, 'aria-label': label });
    choices.forEach(function (choice) {
      select.appendChild(el('option', { value: choice.value, text: choice.label, selected: choice.value === value ? 'selected' : null }));
    });
    select.addEventListener('change', function () { changed(select.value); render(); });
    return el('label', { class: 'filter', text: label }, select);
  }
  function modelSection() {
    var m = D.model;
    var equation = 'Base = $' + (m.base_per_log_unit_usd / 1e6) + 'M × ln(1 + TVL / $' + (m.tvl_log_reference_usd / 1e6) + 'M); ' +
      'growth = clamp(7d change, ' + m.growth_floor + '% to +' + m.growth_cap + '%; missing = 0); ' +
      'support = √(TVL / (TVL + $' + (m.growth_tvl_reference / 1e6) + 'M)); ' +
      'recency = 1 / (1 + age_days / ' + m.growth_age_scale_days + '); ' +
      'growth factor = 1 + (growth / 100 × ' + m.growth_weight + ' × support × recency); ' +
      'age factor = ' + m.maturity_floor + ' + min(max(age_days, 0), ' + m.maturity_days + ') / ' + m.maturity_days + ' × ' + m.maturity_range + '; ' +
      'implied value = max($1, round(Base × growth factor × age factor)).';
    return el('section', { class: 'model', id: 'model' },
      el('div', null, el('p', { class: 'eyebrow', text: 'THE MODEL · ' + D.model_version.toUpperCase() }), el('h2', { text: 'How this radar values protocols' })),
      el('p', { class: 'equation', text: equation }),
      el('p', { class: 'model-note', text: 'The logarithmic TVL term sets scale; the square-root support factor shrinks growth for smaller samples; the recency factor reduces a seven-day move as tracking age grows. Maturity rises linearly from ' + m.maturity_floor + '× to ' + (m.maturity_floor + m.maturity_range) + '× over ' + m.maturity_days + ' days. Unknown tracking age uses ' + m.unknown_age_days + ' days. This is a hypothetical implied value from one frozen snapshot—not a price prediction or launch probability. No airdrop is guaranteed; live-token protocols are shown separately at recorded market cap.' })
    );
  }
  function detail(row) {
    var f = factor(row);
    var m = D.model;
    var dlg = el('dialog', { class: 'detail', 'aria-labelledby': 'detail-title' });
    var close = el('button', { class: 'close', text: 'Close', onclick: function () { dlg.close(); } });
    dlg.appendChild(el('div', { class: 'detail-head' },
      el('div', null, el('p', { class: 'eyebrow', text: 'RANK ' + row.rank + ' · ' + (row.watchlist ? 'WATCHLIST' : 'EARLY RADAR') }), el('h2', { id: 'detail-title', text: row.name }), el('p', { class: 'muted', text: row.slug }), el('p', { class: 'why-detail', text: whyRanked(row) })),
      close
    ));
    dlg.appendChild(el('div', { class: 'detail-grid' },
      el('section', { class: 'detail-section' }, el('h3', { text: 'Snapshot inputs' }),
        el('dl', { class: 'facts' },
          el('dt', { text: 'TVL (USD)' }), el('dd', { text: '$' + usd.format(row.tvl_usd) }),
          el('dt', { text: '7-day TVL change' }), el('dd', { class: row.change_7d >= 0 ? 'positive' : 'negative', text: pct(row.change_7d) }),
          el('dt', { text: 'Category' }), el('dd', { text: row.category || 'Not reported' }),
          el('dt', { text: 'Chains' }), el('dd', { text: row.chains.length ? row.chains.join(', ') : 'Not reported' }),
          el('dt', { text: 'Token market cap' }), el('dd', { text: row.mcap_usd === null ? 'Not recorded' : money(row.mcap_usd) }),
          el('dt', { text: 'CoinGecko ID' }), el('dd', { text: row.gecko_id || 'Not recorded' }),
          el('dt', { text: 'Symbol' }), el('dd', { text: row.symbol || 'Not recorded' }),
          el('dt', { text: 'Listed since' }), el('dd', { text: row.listed_at || 'Not recorded' }),
          el('dt', { text: 'Tracking age' }), el('dd', { text: age(row.age_days) }),
          el('dt', { text: 'Watchlist' }), el('dd', { text: row.watchlist ? 'Yes' : 'No' })
        )
      ),
      el('section', { class: 'detail-section' }, el('h3', { text: 'Value contribution' }),
        el('div', { class: 'contribution' },
          el('div', null, el('span', { text: 'TVL log term' }), el('b', { text: money(f.base) })),
          el('div', null, el('span', { text: 'Growth signal' }), el('b', { text: pct(f.bounded) + ' × ' + f.support.toFixed(3) + ' support × ' + f.recency.toFixed(3) + ' recency' })),
          el('div', null, el('span', { text: 'Growth factor' }), el('b', { text: f.growth.toFixed(4) + '×' })),
          el('div', null, el('span', { text: 'Age maturity factor' }), el('b', { text: f.maturity.toFixed(4) + '×' })),
          el('div', { class: 'total' }, el('span', { text: 'Implied value' }), el('b', { text: money(f.value) }))
        ),
        el('p', { class: 'muted tiny', text: 'Computed from snapshot TVL, 7-day change and listed_at. The formula is descriptive, not predictive.' })
      )
    ));
    var peers = peerContext(row);
    dlg.appendChild(el('section', { class: 'detail-section peer-context' },
      el('h3', { text: 'Peer context · ' + categoryName(row) }),
      el('div', { class: 'peer-grid' },
        el('div', null, el('span', { text: 'Category rank' }), el('strong', { text: '#' + peers.rank + ' of ' + peers.size })),
        el('div', null, el('span', { text: 'Category median implied value' }), el('strong', { text: money(peers.median) })),
        el('div', null, el('span', { text: 'Category total TVL' }), el('strong', { text: money(peers.tvl) })),
        el('div', null, el('span', { text: 'TVL percentile · ranked rows' }), el('strong', { text: peers.percentile.toFixed(0) + 'th (at or below)' }))
      )
    ));
    dlg.appendChild(el('section', { class: 'detail-section' }, el('h3', { text: 'Farm steps · costs & time' }),
      el('ol', { class: 'steps' }, row.farm_steps.map(function (step) { return el('li', { text: step }); }))
    ));
    document.body.appendChild(dlg);
    dlg.showModal();
    dlg.addEventListener('close', function () { dlg.remove(); });
  }
  function liveSection() {
    var body = el('tbody');
    D.live.forEach(function (row) {
      body.appendChild(el('tr', null,
        el('td', null, el('strong', { text: row.name }), el('span', { class: 'subline', text: (row.category || 'Other') + ' · ' + row.chains.join(', ') })),
        el('td', { class: 'num', text: money(row.tvl_usd) }),
        el('td', { class: 'num ' + (row.change_7d === null ? '' : row.change_7d >= 0 ? 'positive' : 'negative'), text: pct(row.change_7d) }),
        el('td', { class: 'num', text: money(row.mcap_usd) })
      ));
    });
    return el('details', { class: 'live-data' },
      el('summary', { text: 'Live-token protocols set aside · ' + D.live.length + ' records; market cap is observed, not modeled' }),
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('thead', null, el('tr', null, el('th', { text: 'PROTOCOL' }), el('th', { text: 'TVL' }), el('th', { text: '7D CHANGE' }), el('th', { text: 'MARKET CAP' }))),
          body
        )
      )
    );
  }
  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    return D.rows.filter(function (row) {
      if (state.category !== 'all' && (row.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && row.chains.indexOf(state.chain) < 0) return false;
      if (state.watchlist && !row.watchlist) return false;
      if (state.view === 'watchlist' && !row.watchlist) return false;
      if (state.view === 'movers' && (row.change_7d === null || row.change_7d <= 0)) return false;
      return !q || [row.name, row.slug, row.category, row.chains.join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) {
      if (state.view === 'watchlist') return a.rank - b.rank;
      if (state.view === 'movers') return b.change_7d - a.change_7d || a.rank - b.rank;
      var key = state.sort;
      var x = key === 'rank' ? a.rank : key === 'tvl' ? a.tvl_usd : key === 'growth' ? (a.change_7d === null ? -Infinity : a.change_7d) : a.implied_value_usd;
      var y = key === 'rank' ? b.rank : key === 'tvl' ? b.tvl_usd : key === 'growth' ? (b.change_7d === null ? -Infinity : b.change_7d) : b.implied_value_usd;
      var dir = key === 'rank' ? 1 : state.direction === 'asc' ? 1 : -1;
      return (x < y ? -1 : x > y ? 1 : a.slug.localeCompare(b.slug)) * dir;
    });
  }
  function render() {
    root.textContent = '';
    var categories = Array.from(new Set(D.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(D.rows.reduce(function (all, r) { return all.concat(r.chains); }, []))).sort();
    var search = el('input', { type: 'search', placeholder: 'Search protocol, slug or category', 'aria-label': 'Search protocols', value: state.q });
    search.addEventListener('input', function () { state.q = search.value; render(); });
    var watch = el('input', { type: 'checkbox', checked: state.watchlist ? 'checked' : null });
    watch.addEventListener('change', function () { state.watchlist = watch.checked; render(); });
    var rows = filteredRows();
    var max = rows.reduce(function (n, r) { return Math.max(n, r.implied_value_usd); }, 1);
    var body = el('tbody');
    rows.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : pct(r.change_7d);
      body.appendChild(el('tr', { tabindex: '0', onclick: function () { detail(r); }, onkeydown: function (event) { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); detail(r); } } },
        el('td', { class: 'rank', text: String(r.rank).padStart(2, '0') }),
        el('td', null, el('strong', { text: r.name }), el('span', { class: 'subline', text: (r.category || 'Other') + ' · ' + r.chains.slice(0, 2).join(', ') }), el('span', { class: 'why-line', text: whyRanked(r) })),
        el('td', { class: 'num', text: money(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'positive' : 'negative'), text: growth }),
        el('td', { class: 'num', text: money(r.implied_value_usd) }, el('span', { class: 'bar', style: 'width:' + Math.max(3, r.implied_value_usd / max * 100) + '%' })),
        el('td', null, el('span', { class: 'badge' + (r.watchlist ? ' watch' : ''), text: r.watchlist ? 'WATCH' : 'RADAR' }))
      ));
    });
    var sortChoices = [
      { value: 'rank', label: 'Board rank' },
      { value: 'value', label: 'Implied value' },
      { value: 'tvl', label: 'TVL' },
      { value: 'growth', label: '7-day growth' }
    ];
    var directionChoices = [{ value: 'desc', label: 'High → low' }, { value: 'asc', label: 'Low → high' }];
    function viewButton(key, label) {
      return el('button', {
        class: 'view-button' + (state.view === key ? ' active' : ''),
        type: 'button',
        'aria-pressed': state.view === key ? 'true' : 'false',
        text: label,
        onclick: function () { state.view = key; state.watchlist = false; render(); }
      });
    }
    var heading = state.view === 'movers'
      ? 'Top movers · positive 7-day growth'
      : state.view === 'watchlist' ? 'Watchlist · board rank order' : 'Implied value leaders';
    var shell = el('div', { class: 'shell' },
      el('header', { class: 'top' },
        el('div', null, el('p', { class: 'eyebrow', text: 'TOKEN RADAR / RESEARCH DESK' }), el('h1', { text: 'Pre-token protocol radar' })),
        el('div', { class: 'snapshot' }, el('span', { class: 'live-dot' }), el('span', { text: 'FROZEN SNAPSHOT · ' + D.as_of }))
      ),
      el('section', { class: 'summary' },
        el('div', null, el('strong', { text: String(D.board_size) }), el('span', { text: ' ranked protocols' })),
        el('div', null, el('strong', { text: D.watchlist_size + '/' + D.watchlist_size }), el('span', { text: ' watchlist covered' })),
        el('div', null, el('strong', { text: String(D.live_size) }), el('span', { text: ' live-token set aside' })),
        el('p', { text: 'A snapshot-based watchlist and discovery board. Recorded token data only; no launch is promised.' })
      ),
      modelSection(),
      el('section', { class: 'board-section' },
        el('div', { class: 'board-heading' }, el('div', null, el('p', { class: 'eyebrow', text: 'THE BOARD' }), el('h2', { text: heading })),
          el('span', { class: 'count', text: rows.length + ' matching rows' })
        ),
        el('nav', { class: 'views', 'aria-label': 'Board views' },
          viewButton('all', 'All ranked'),
          viewButton('movers', 'Top movers'),
          viewButton('watchlist', 'Watchlist · ' + D.watchlist_size)
        ),
        el('div', { class: 'filters' },
          el('label', { class: 'filter search', text: 'Search' }, search),
          selectField('Category', 'category', [{ value: 'all', label: 'All categories' }].concat(categories.map(function (v) { return { value: v, label: v }; })), state.category, function (v) { state.category = v; }),
          selectField('Chain', 'chain', [{ value: 'all', label: 'All chains' }].concat(chains.map(function (v) { return { value: v, label: v }; })), state.chain, function (v) { state.chain = v; }),
          selectField('Sort by', 'sort', sortChoices, state.sort, function (v) { state.sort = v; }),
          selectField('Order', 'direction', directionChoices, state.direction, function (v) { state.direction = v; }),
          el('label', { class: 'toggle' }, watch, el('span', { text: 'Watchlist only' }))
        ),
        el('div', { class: 'table-wrap' },
          el('table', null,
            el('thead', null, el('tr', null, el('th', { text: 'RANK' }), el('th', { text: 'PROTOCOL' }), el('th', { text: 'TVL' }), el('th', { text: '7D CHANGE' }), el('th', { text: 'IMPLIED VALUE' }), el('th', { text: 'UNIVERSE' }))),
            body
          )
        ),
        null
      ),
      liveSection(),
      el('footer', { text: 'Values are hypothetical estimates from the frozen snapshot, not forecasts. Check protocol documentation and risk before interacting.' })
    );
    root.appendChild(shell);
  }
  render();
})();
