'use strict';

/* GoValue UI. Data comes from the generated data.js snapshot; this file only
   filters, sorts and renders. No network calls at runtime. */

(function () {
  const DATA = GV_DATA;
  const PLANS = DATA.plans;
  const PLAN_BY_ID = new Map(PLANS.map(plan => [plan.id, plan]));
  const CHAT = DATA.rows.filter(row => row.type === 'chat');
  const OTHER = DATA.rows.filter(row => row.type !== 'chat');

  const MAX_VALUE = Math.max(...CHAT.map(row => row.value || 0), 0);
  const MAX_EST = Math.max(...CHAT.flatMap(row => PLANS.map(plan => row.allowance[plan.id] && row.allowance[plan.id].est5h || 0)), 0);
  const MAX_EST_BY_PLAN = new Map(PLANS.map(plan => [plan.id, Math.max(...CHAT.map(row => row.allowance[plan.id] && row.allowance[plan.id].est5h || 0), 0)]));

  const VALUE_RANK = new Map();
  CHAT.filter(row => row.value !== null)
    .slice()
    .sort((a, b) => b.value - a.value || (b.deggo ? b.deggo.quality : 0) - (a.deggo ? a.deggo.quality : 0))
    .forEach((row, index) => VALUE_RANK.set(row.id, index + 1));

  const DEFAULTS = {
    plan: 'go',
    q: '',
    creator: '',
    cap: '',
    train: '',
    ret: '',
    ctx: '',
    sort: 'value',
    dir: 'desc',
    unrated: false
  };
  const state = { ...DEFAULTS };

  const els = {
    search: document.getElementById('search'),
    creator: document.getElementById('filter-creator'),
    cap: document.getElementById('filter-cap'),
    train: document.getElementById('filter-train'),
    ret: document.getElementById('filter-ret'),
    ctx: document.getElementById('filter-ctx'),
    sort: document.getElementById('sort'),
    unrated: document.getElementById('hide-unrated'),
    reset: document.getElementById('reset'),
    rows: document.getElementById('model-rows'),
    otherRows: document.getElementById('other-rows'),
    result: document.getElementById('result-line'),
    boardMeta: document.getElementById('board-meta'),
    stats: document.getElementById('stats'),
    planNote: document.getElementById('plan-note'),
    banner: document.getElementById('status-banner'),
    footer: document.getElementById('footer-updated'),
    theme: document.getElementById('theme-toggle'),
    detail: document.getElementById('detail'),
    detailKicker: document.getElementById('detail-kicker'),
    detailTitle: document.getElementById('detail-title'),
    detailSub: document.getElementById('detail-sub'),
    detailBody: document.getElementById('detail-body'),
    detailClose: document.getElementById('detail-close')
  };

  let activeRow = null;

  // -------------------------------------------------------------------------
  // Formatting
  // -------------------------------------------------------------------------

  // All markup below is assembled from the generated data.js snapshot, and every
  // interpolated string goes through escapeHtml(). No user-supplied HTML is rendered.
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatInt(value) {
    if (value === null || value === undefined || Number.isNaN(value)) return '—';
    return Number(value).toLocaleString('en-US');
  }

  function formatPrice(value) {
    if (value === null || value === undefined || Number.isNaN(value)) return '—';
    const options = value >= 0.1
      ? { minimumFractionDigits: 2, maximumFractionDigits: 3 }
      : value >= 0.01
        ? { minimumFractionDigits: 3, maximumFractionDigits: 4 }
        : { minimumFractionDigits: 5, maximumFractionDigits: 6 };
    return Number(value).toLocaleString('en-US', options);
  }

  function formatPerRequest(value) {
    if (value === null || value === undefined || Number.isNaN(value)) return '—';
    if (value < 0.001) return '$' + value.toFixed(5);
    if (value < 0.01) return '$' + value.toFixed(4);
    return '$' + value.toFixed(3);
  }

  function formatMoney(value) {
    if (value === null || value === undefined) return '∞';
    return '$' + formatInt(value);
  }

  function formatContext(value) {
    if (!value) return '—';
    if (value >= 1000000) {
      const millions = value / 1000000;
      if (millions < 1.05) return '1M';
      const rounded = millions >= 10 ? Math.round(millions) : Math.round(millions * 10) / 10;
      return rounded + 'M';
    }
    if (value >= 1000) return Math.round(value / 1000) + 'k';
    return formatInt(value);
  }

  function formatDate(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.valueOf())) return value;
    return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function formatTimestamp(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.valueOf())) return value;
    return date.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
  }

  function planName(id) {
    const plan = PLAN_BY_ID.get(id);
    return plan ? plan.name : id;
  }

  function otherPlan(id) {
    return id === 'go' ? 'go-plus' : 'go';
  }

  function qualityTitle(row) {
    if (!row.deggo || row.deggo.quality === null) return 'No deggo quality score for this model';
    const parts = ['deggo Quality', row.deggo.quality.toFixed(1)];
    if (row.deggo.variant) parts.push('variant: ' + row.deggo.variant);
    parts.push('anchor: ' + row.deggo.slug);
    return parts.join(' · ');
  }

  // -------------------------------------------------------------------------
  // State, URL hash
  // -------------------------------------------------------------------------

  function readHash() {
    const params = new URLSearchParams(location.hash.replace(/^#/, ''));
    const next = { ...DEFAULTS };
    if (params.has('plan') && PLAN_BY_ID.has(params.get('plan'))) next.plan = params.get('plan');
    if (params.has('q')) next.q = params.get('q');
    if (params.has('creator')) next.creator = params.get('creator');
    if (params.has('cap')) next.cap = params.get('cap');
    if (params.has('train')) next.train = params.get('train');
    if (params.has('ret')) next.ret = params.get('ret');
    if (params.has('ctx')) next.ctx = params.get('ctx');
    if (params.has('sort')) next.sort = params.get('sort');
    if (params.has('dir')) next.dir = params.get('dir') === 'asc' ? 'asc' : 'desc';
    if (params.has('unrated')) next.unrated = params.get('unrated') === '1';
    Object.assign(state, next);
  }

  function writeHash() {
    const params = new URLSearchParams();
    if (state.plan !== DEFAULTS.plan) params.set('plan', state.plan);
    if (state.q) params.set('q', state.q);
    if (state.creator) params.set('creator', state.creator);
    if (state.cap) params.set('cap', state.cap);
    if (state.train) params.set('train', state.train);
    if (state.ret) params.set('ret', state.ret);
    if (state.ctx) params.set('ctx', state.ctx);
    if (state.sort !== DEFAULTS.sort) params.set('sort', state.sort);
    if (state.dir !== DEFAULTS.dir) params.set('dir', state.dir);
    if (state.unrated) params.set('unrated', '1');
    const hash = params.toString();
    history.replaceState(null, '', hash ? '#' + hash : location.pathname + location.search);
  }

  function syncControls() {
    els.search.value = state.q;
    els.creator.value = state.creator;
    els.cap.value = state.cap;
    els.train.value = state.train;
    els.ret.value = state.ret;
    els.ctx.value = state.ctx;
    els.sort.value = state.sort;
    els.unrated.checked = state.unrated;
    document.querySelectorAll('.plan-switch button').forEach(button => {
      button.classList.toggle('is-active', button.dataset.plan === state.plan);
    });
  }

  // -------------------------------------------------------------------------
  // Filtering and sorting
  // -------------------------------------------------------------------------

  function matches(row) {
    if (state.unrated && row.value === null) return false;
    if (state.creator && row.creator !== state.creator) return false;
    if (state.train === 'no' && row.privacy.training) return false;
    if (state.train === 'yes' && !row.privacy.training) return false;
    if (state.ret === 'zdr' && !row.privacy.zdr) return false;
    if (state.ret === 'notzdr' && row.privacy.zdr) return false;
    if (state.ctx && (row.context || 0) < Number(state.ctx) * 1000) return false;
    if (state.cap === 'tools' && !row.capabilities.tools) return false;
    if (state.cap === 'reasoning' && !row.capabilities.reasoning) return false;
    if (state.cap === 'open' && !row.openWeights) return false;
    if (state.cap === 'vision' && !row.modalities.input.some(value => /^image\//.test(value))) return false;
    if (state.q) {
      const haystack = [row.name, row.creator, row.id, row.canonicalId, row.family, row.description]
        .filter(Boolean).join(' ').toLowerCase();
      if (!haystack.includes(state.q.toLowerCase())) return false;
    }
    return true;
  }

  function sortValue(row) {
    switch (state.sort) {
      case 'value': return row.value;
      case 'quality': return row.deggo ? row.deggo.quality : null;
      case 'req': return row.allowance[state.plan] ? row.allowance[state.plan].est5h : null;
      case 'monthly': return row.allowance[state.plan] ? row.allowance[state.plan].monthly : null;
      case 'perreq': return row.allowance[state.plan] ? row.allowance[state.plan].perRequest : null;
      case 'context': return row.context;
      case 'release': return row.releaseDate ? Date.parse(row.releaseDate) : null;
      case 'name': return row.name.toLowerCase();
      default: return row.value;
    }
  }

  function visibleRows() {
    const rows = CHAT.filter(matches);
    const direction = state.dir === 'asc' ? 1 : -1;
    const nullAlwaysLast = state.sort === 'value' || state.sort === 'quality';
    rows.sort((a, b) => {
      const av = sortValue(a);
      const bv = sortValue(b);
      const aNull = av === null || av === undefined || Number.isNaN(av);
      const bNull = bv === null || bv === undefined || Number.isNaN(bv);
      if (aNull && bNull) return a.name.localeCompare(b.name);
      if (aNull) return nullAlwaysLast ? 1 : -direction;
      if (bNull) return nullAlwaysLast ? -1 : direction;
      if (av === bv) return a.name.localeCompare(b.name);
      return av < bv ? -direction : direction;
    });
    return rows;
  }

  // -------------------------------------------------------------------------
  // Table rendering
  // -------------------------------------------------------------------------

  function chips(row) {
    const out = [];
    if (row.new) out.push('<span class="tag tag-new" title="Released in the last 30 days">New</span>');
    if (row.openWeights) out.push('<span class="tag tag-open" title="Open weights (license not implied)">OW</span>');
    if (row.privacy.limitedRegions) out.push('<span class="tag tag-region" title="Availability is limited by region">Region</span>');
    return out.join('');
  }

  function allowanceCell(row) {
    const plan = row.allowance[state.plan];
    const altId = otherPlan(state.plan);
    const alt = row.allowance[altId];
    const max = MAX_EST_BY_PLAN.get(state.plan) || 1;

    if (!plan || plan.est5h === null) {
      if (plan && plan.unlimited) {
        return '<div class="allow-cell"><span class="allow-line">∞</span><span class="allow-alt">no request cap</span></div>';
      }
      return '<div class="allow-cell"><span class="num num-null">—</span><span class="allow-alt">limits unavailable</span></div>';
    }

    const width = Math.max(2, Math.round((plan.est5h / max) * 100));
    const altText = alt && alt.est5h !== null && alt.est5h !== plan.est5h
      ? `<span class="allow-alt"><span class="${altId === 'go' ? 'go' : 'plus'}">${planName(altId)}</span> ${formatInt(alt.est5h)}</span>`
      : '';

    return `<div class="allow-cell">
      <span class="allow-line" title="${escapeHtml(planName(state.plan))}: ${formatInt(plan.est5h)} estimated requests per 5 hours">
        <i class="allow-${state.plan === 'go' ? 'go' : 'plus'}" aria-hidden="true"><b style="width:${width}%"></b></i>
        ${formatInt(plan.est5h)}
      </span>
      ${altText}
    </div>`;
  }

  function monthlyCell(row) {
    const plan = row.allowance[state.plan];
    const altId = otherPlan(state.plan);
    const alt = row.allowance[altId];
    if (!plan || plan.monthly === null) {
      return '<div class="allow-cell"><span class="num">∞</span><span class="allow-alt">no monthly cap</span></div>';
    }
    const altText = alt && alt.monthly !== null && alt.monthly !== plan.monthly
      ? `<span class="allow-alt"><span class="${altId === 'go' ? 'go' : 'plus'}">${planName(altId)}</span> ${formatMoney(alt.monthly)}</span>`
      : '';
    return `<div class="allow-cell">
      <span class="num" title="USD of included usage per month">${formatMoney(plan.monthly)}</span>
      ${altText}
    </div>`;
  }

  function trainCell(row) {
    if (row.privacy.training) {
      return '<span class="flag flag-bad" title="Trains on requests; blocked by default until a workspace owner enables training endpoints">Yes</span>';
    }
    return '<span class="flag flag-ok" title="OpenCode states this model does not train on requests">No</span>';
  }

  function retentionCell(row) {
    const privacy = row.privacy;
    if (privacy.retentionDays === 0) {
      return '<span class="flag flag-ok" title="Zero data retention">0 days</span>';
    }
    if (privacy.retentionDays !== null) {
      return `<span class="flag flag-warn" title="${escapeHtml(privacy.retentionRaw || privacy.retentionDays + ' days')}">${privacy.retentionDays} days</span>`;
    }
    return '<span class="flag flag-bad" title="Not zero data retention; no period published">Not ZDR</span>';
  }

  function rowHtml(row) {
    const rank = VALUE_RANK.get(row.id);
    const value = row.value === null ? '<span class="num num-null">—</span>' : `<span class="value-num">${row.value.toFixed(1)}</span>`;
    const valueBar = row.value === null ? '' : `<span class="value-bar" aria-hidden="true"><i style="width:${Math.max(3, Math.round((row.value / MAX_VALUE) * 100))}%"></i></span>`;
    const quality = row.deggo && row.deggo.quality !== null
      ? `<span class="num" title="${escapeHtml(qualityTitle(row))}">${row.deggo.quality.toFixed(1)}</span>`
      : '<span class="num num-null" title="No deggo quality score">—</span>';
    const perRequest = row.allowance[state.plan] ? row.allowance[state.plan].perRequest : null;

    return `<tr class="row" data-id="${escapeHtml(row.id)}" tabindex="0">
      <td class="col-rank">${rank || '—'}</td>
      <td class="col-model">
        <div class="model-cell">
          <span class="model-name">${escapeHtml(row.name)}${chips(row)}</span>
          <span class="model-sub">${escapeHtml(row.creator)} · ${formatContext(row.context)} context</span>
        </div>
      </td>
      <td class="col-num">${quality}</td>
      <td class="col-value"><div class="value-cell">${value}${valueBar}</div></td>
      <td class="col-allowance">${allowanceCell(row)}</td>
      <td class="col-allowance">${monthlyCell(row)}</td>
      <td class="col-num"><span class="num num-dim">${formatPerRequest(perRequest)}</span></td>
      <td class="col-num"><span class="num num-dim">${formatContext(row.context)}</span></td>
      <td class="col-flag">${trainCell(row)}</td>
      <td class="col-flag">${retentionCell(row)}</td>
    </tr>`;
  }

  function renderTable(rows) {
    if (!rows.length) {
      els.rows.innerHTML = '<tr><td colspan="10"><div class="empty">No models match these filters. <button class="text-button" type="button" id="empty-reset">Reset filters</button></div></td></tr>';
      document.getElementById('empty-reset').addEventListener('click', reset);
      return;
    }
    els.rows.innerHTML = rows.map(rowHtml).join('');
    document.querySelectorAll('table.models thead th[data-sort]').forEach(th => {
      const active = th.dataset.sort === state.sort;
      th.setAttribute('aria-sort', active ? (state.dir === 'asc' ? 'ascending' : 'descending') : 'none');
    });
  }

  function renderOther() {
    els.otherRows.innerHTML = OTHER.map(row => {
      const monthly = row.allowance[state.plan] ? row.allowance[state.plan].monthly : null;
      return `<tr>
        <td>${escapeHtml(row.name)}</td>
        <td>${escapeHtml(row.type)}</td>
        <td>$${formatPrice(row.pricing.input)}</td>
        <td>${row.pricing.output ? '$' + formatPrice(row.pricing.output) : 'free'}</td>
        <td>${formatContext(row.context)}</td>
        <td>${monthly === null ? '—' : formatMoney(monthly)}</td>
      </tr>`;
    }).join('');
  }

  // -------------------------------------------------------------------------
  // Stats, banner, plan copy
  // -------------------------------------------------------------------------

  function renderStats() {
    const rated = CHAT.filter(row => row.value !== null);
    const best = rated.slice().sort((a, b) => b.value - a.value)[0];
    const top = rated.slice().sort((a, b) => (b.deggo ? b.deggo.quality : 0) - (a.deggo ? a.deggo.quality : 0))[0];
    const cheapest = CHAT
      .filter(row => row.allowance[state.plan] && row.allowance[state.plan].perRequest !== null)
      .sort((a, b) => a.allowance[state.plan].perRequest - b.allowance[state.plan].perRequest)[0];

    els.stats.innerHTML = `
      <div class="stat"><dt>Models</dt><dd>${CHAT.length}<small>${OTHER.length} decision / embedding</small></dd></div>
      <div class="stat"><dt>Quality rated</dt><dd>${rated.length}<small>deggo ${escapeHtml(DATA.scoring.qualityVersion || '')} · unrated kept visible</small></dd></div>
      <div class="stat"><dt>Best value</dt><dd>${best ? best.value.toFixed(1) : '—'}<small>${best ? escapeHtml(best.name) : 'no scores'}</small></dd></div>
      <div class="stat"><dt>Highest quality</dt><dd>${top && top.deggo ? top.deggo.quality.toFixed(1) : '—'}<small>${top ? escapeHtml(top.name) : 'no scores'}</small></dd></div>
    `;

    const plan = PLAN_BY_ID.get(state.plan);
    const cheapestNote = cheapest
      ? ` Cheapest typical request on ${planName(state.plan)}: ${formatPerRequest(cheapest.allowance[state.plan].perRequest)} (${cheapest.name}).`
      : '';
    els.planNote.textContent = `${planNoteText(plan)}${cheapestNote}`;
  }

  function planNoteText(plan) {
    if (!plan) return '';
    if (plan.id === 'go-teams') {
      return `${plan.name}: $${plan.price} per member/month, 2-seat minimum. Each member gets their own allowance; the 5-hour window is 20% of it, the weekly cap 50%.`;
    }
    return `${plan.name}: $${plan.price}/month. The 5-hour window is 20% of the monthly allowance; the weekly cap is 50%. All paid models share one allowance.`;
  }

  function renderBanner() {
    const missing = [];
    if (!DATA.sources.limits) missing.push('<strong>Estimated requests</strong> could not be refreshed — the allowance columns show the last good snapshot. The value score is unaffected.');
    if (!DATA.sources.deggo) missing.push('<strong>deggo</strong> was unreachable at build time — every model is unrated until the next refresh.');
    if (!DATA.sources.docs) missing.push('<strong>Retention days</strong> could not be refreshed — only the ZDR flag is current.');
    if (!missing.length) {
      els.banner.hidden = true;
      els.banner.innerHTML = '';
      return;
    }
    els.banner.hidden = false;
    els.banner.innerHTML = missing.join(' ');
  }

  function renderMeta(rows) {
    const rated = CHAT.filter(row => row.value !== null).length;
    const shownRated = rows.filter(row => row.value !== null).length;
    els.result.textContent = `${rows.length} of ${CHAT.length} models · ${shownRated} rated · sorted by ${sortLabel()} ${state.dir === 'asc' ? '↑' : '↓'}`;
    els.boardMeta.innerHTML = `${rated}/${CHAT.length} rated · deggo Quality ${escapeHtml(DATA.scoring.qualityVersion || '—')} · snapshot ${escapeHtml(formatTimestamp(DATA.updatedAt))}`;
  }

  function sortLabel() {
    const option = els.sort.querySelector(`option[value="${state.sort}"]`);
    return option ? option.textContent : state.sort;
  }

  function render() {
    const rows = visibleRows();
    renderTable(rows);
    renderMeta(rows);
    renderStats();
    renderOther();
    renderBanner();
    syncControls();
    writeHash();
  }

  // -------------------------------------------------------------------------
  // Detail modal
  // -------------------------------------------------------------------------

  function kv(rows) {
    return `<dl class="kv">${rows.map(([key, value, plain]) => `<dt>${escapeHtml(key)}</dt><dd class="${plain ? 'plain' : ''}">${value}</dd>`).join('')}</dl>`;
  }

  function scoreTab(row) {
    const q = row.deggo && row.deggo.quality !== null ? row.deggo.quality.toFixed(1) : null;
    const value = row.value === null ? '—' : row.value.toFixed(1);
    const deggoValue = row.deggo && row.deggo.value !== null ? row.deggo.value.toFixed(1) : '—';
    const pricing = row.pricing;
    const cacheRead = pricing.cacheRead === null ? pricing.input : pricing.cacheRead;
    const cacheWrite = pricing.cacheWrite === null ? pricing.input : pricing.cacheWrite;

    const formula = [
      `blended = 0.7×${formatPrice(cacheRead)} + 0.2×${formatPrice(pricing.input)} + 0.1×${formatPrice(pricing.output)} + 0.0875×${formatPrice(cacheWrite)}`,
      `        = ${row.blended === null ? '—' : row.blended.toFixed(4)} USD / 1M tokens`,
      '',
      `affordability = 1 / (1 + log10(1 + blended×8) × 0.45)`,
      `              = ${row.affordability === null ? '—' : row.affordability.toFixed(3)}`,
      '',
      `Go Value = ${q === null ? '—' : q} × ${row.affordability === null ? '—' : row.affordability.toFixed(3)} = ${value}`
    ].join('\n');

    const anchorRows = row.deggo
      ? [
          ['deggo slug', escapeHtml(row.deggo.slug)],
          ['Variant', row.deggo.variant ? escapeHtml(row.deggo.variant) : 'base row'],
          ['Matched by', escapeHtml(row.deggo.matchedBy)],
          ['deggo blended', row.deggo.blended === null ? '—' : '$' + formatPrice(row.deggo.blended) + ' / 1M'],
          ['Scores updated', escapeHtml(formatTimestamp(DATA.scoring.deggoUpdatedAt))]
        ]
      : [];

    return `
      <div class="score-grid">
        <div class="score-card"><dt>Quality</dt><dd>${q === null ? '—' : q}<small>deggo ${escapeHtml(DATA.scoring.qualityVersion || '')}</small></dd></div>
        <div class="score-card"><dt>Go Value</dt><dd>${value}<small>quality per list-price dollar</small></dd></div>
        <div class="score-card"><dt>deggo Value</dt><dd>${deggoValue}<small>their published score</small></dd></div>
      </div>
      ${row.deggo ? kv(anchorRows) : '<div class="note warn">No deggo quality score is available for this model. It stays visible and unrated; nothing is imputed. <a href="methodology.html#unrated">Why</a>.</div>'}
      <div class="formula">${escapeHtml(formula)}</div>
      <p class="note">Value uses the four published token prices only. The 5-hour allowance and monthly cap live on the <strong>Limits</strong> tab and never change this score. Quality is deggo's published score, used verbatim. The deggo blended row omits cache-write cost; this blend adds it at 0.7/8 of the write price, which is why the two blends differ slightly.</p>
    `;
  }

  function limitsTab(row) {
    const rows = PLANS.map(plan => {
      const allowance = row.allowance[plan.id];
      const active = plan.id === state.plan;
      return `<tr data-plan-active="${active}">
        <td>${escapeHtml(plan.name)}${active ? ' ·' : ''}</td>
        <td>${allowance.monthly === null ? '∞' : formatMoney(allowance.monthly)}</td>
        <td>${allowance.est5h === null ? '∞' : formatInt(allowance.est5h)}</td>
        <td>${allowance.estMonth === null ? '∞' : formatInt(allowance.estMonth)}</td>
        <td>${allowance.perRequest === null ? '—' : formatPerRequest(allowance.perRequest)}</td>
      </tr>`;
    }).join('');

    const totalRequests = row.allowance[state.plan];
    return `
      <table class="plan-table">
        <thead><tr><th>Plan</th><th>Monthly limit</th><th>Est. req / 5h</th><th>≈ req / month</th><th>$ / request</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      ${kv([
        ['5-hour window', '20% of the monthly allowance. Starts with your first request and lasts five hours.'],
        ['Weekly cap', '50% of the monthly allowance. Resets Monday 00:00 UTC.'],
        ['Shared allowance', 'Yes. Every paid model draws from the same pool; switching models does not reset it.'],
        ['Monthly reset', 'When a new paid period starts.'],
        ['Current selection', `${escapeHtml(planName(state.plan))} · ${totalRequests && totalRequests.estMonth !== null ? formatInt(totalRequests.estMonth) + ' estimated requests per month' : 'no request estimate'}`]
      ])}
      <p class="note">OpenCode estimates requests per 5 hours for typical Go usage. Actual usage varies with prompt size, cache hits and reasoning effort. A <strong>$</strong> monthly limit is a usage cap, not a request quota. Go Teams request counts are derived from its monthly allowance; OpenCode publishes estimates for Go and Go Plus only.</p>
    `;
  }

  function pricingTab(row) {
    const pricing = row.pricing;
    const tiers = pricing.cacheWriteTiers
      ? Object.entries(pricing.cacheWriteTiers).map(([ttl, price]) => `${ttl}: $${formatPrice(price)}`).join(' · ')
      : '—';
    const multiplierNote = row.multipliers && row.multipliers.length
      ? `<p class="note warn"><strong>Time multipliers apply.</strong> ${row.multipliers.length} rule${row.multipliers.length === 1 ? '' : 's'} raise the price at the times the model names (for example peak hours). Multipliers are not part of the value score.</p>`
      : '';

    return `
      ${kv([
        ['Input', '$' + formatPrice(pricing.input) + ' / 1M tokens'],
        ['Output', '$' + formatPrice(pricing.output) + ' / 1M tokens'],
        ['Cache read', pricing.cacheRead === null ? 'not published' : '$' + formatPrice(pricing.cacheRead) + ' / 1M tokens'],
        ['Cache write', pricing.cacheWrite === null ? 'not published (input price used in blend)' : '$' + formatPrice(pricing.cacheWrite) + ' / 1M tokens'],
        ['Cache write tiers', tiers],
        ['Currency', 'USD, list price. The subscription is billed monthly in USD.']
      ])}
      ${multiplierNote}
      <p class="note">These are the list token prices OpenCode publishes for Go. They set how fast a model consumes the allowance and they are the only price inputs to Go Value.</p>
    `;
  }

  function privacyTab(row) {
    const privacy = row.privacy;
    const note = privacy.notes;
    const parts = [];
    if (note && note.training) parts.push(`<p class="note warn"><strong>Training:</strong> ${escapeHtml(note.training)}</p>`);
    if (note && note.retention) parts.push(`<p class="note"><strong>Retention:</strong> ${escapeHtml(note.retention)}</p>`);
    if (note && note.regions) parts.push(`<p class="note"><strong>Regions:</strong> ${escapeHtml(note.regions)}</p>`);
    if (note && note.source) parts.push(`<p class="note">Source: <a href="${escapeHtml(note.source)}" target="_blank" rel="noopener noreferrer">${escapeHtml(note.source)}</a></p>`);
    if (!parts.length) parts.push('<p class="note">No model-specific caveats are documented beyond the flags above.</p>');

    const gate = privacy.training
      ? '<p class="note warn">Training endpoints are blocked by default. A workspace owner must enable <strong>Allow paid endpoints that train on request data</strong> in Settings › Privacy before this model can be used.</p>'
      : '';
    const regionGate = privacy.limitedRegions
      ? '<p class="note warn">Availability is limited by region. Check your workspace region settings before relying on it.</p>'
      : '';

    return `
      ${kv([
        ['Trains on your data', privacy.training ? 'Yes (opt-in required)' : 'No'],
        ['Zero data retention', privacy.zdr ? 'Yes' : 'No (Not ZDR)'],
        ['Retention period', escapeHtml(privacy.retentionLabel) + (privacy.retentionRaw && privacy.retentionRaw !== privacy.retentionLabel ? ' · docs: ' + escapeHtml(privacy.retentionRaw) : '')],
        ['Limited regions', privacy.limitedRegions ? 'Yes' : 'No']
      ])}
      ${gate}${regionGate}
      ${parts.join('')}
      <p class="note">These are OpenCode's published summary and API flags, not an audit. "Not ZDR" is not the same as training. Verify the provider's terms before sending sensitive data.</p>
    `;
  }

  function apiTab(row) {
    const caps = [];
    if (row.capabilities.tools) caps.push('tools');
    if (row.capabilities.reasoning) caps.push('reasoning' + (row.capabilities.effort.length ? ' (' + row.capabilities.effort.join(', ') + ')' : ''));
    if (row.capabilities.structuredOutput) caps.push('structured output');
    if (row.capabilities.temperature) caps.push('temperature');

    return `
      ${kv([
        ['Model id', escapeHtml(row.id)],
        ['Protocol', escapeHtml(row.api ? row.api.protocol : '—')],
        ['Base URL', row.api && row.api.baseUrl ? `<a href="${escapeHtml(row.api.baseUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(row.api.baseUrl)}</a>` : '—'],
        ['Context / output', formatContext(row.context) + ' / ' + formatContext(row.maxOutput)],
        ['Released', escapeHtml(formatDate(row.releaseDate))],
        ['Knowledge cutoff', escapeHtml(row.knowledge || '—')],
        ['Family', escapeHtml(row.family || '—')],
        ['Canonical id', escapeHtml(row.canonicalId || '—')],
        ['Open weights', row.openWeights ? 'Yes' : 'No'],
        ['Capabilities', escapeHtml(caps.join(' · ') || '—')],
        ['Input modalities', escapeHtml(row.modalities.input.join(', ') || '—')],
        ['Output modalities', escapeHtml(row.modalities.output.join(', ') || '—')]
      ])}
      <p class="note">Call Go at <code>https://opencode.ai/inference/go/...</code> with your Go key. The models endpoint used by this site is public and needs no key.</p>
    `;
  }

  const TABS = {
    score: scoreTab,
    limits: limitsTab,
    pricing: pricingTab,
    privacy: privacyTab,
    api: apiTab
  };
  let currentTab = 'score';

  function renderTab() {
    if (!activeRow) return;
    els.detailBody.innerHTML = TABS[currentTab](activeRow);
    els.detailBody.scrollTop = 0;
    document.querySelectorAll('.tabs button').forEach(button => {
      button.setAttribute('aria-selected', String(button.dataset.tab === currentTab));
    });
  }

  function openDetail(id) {
    const row = CHAT.find(item => item.id === id) || OTHER.find(item => item.id === id);
    if (!row) return;
    activeRow = row;
    currentTab = 'score';
    els.detailKicker.textContent = `${row.creator} · ${row.type}`;
    els.detailTitle.textContent = row.name;
    els.detailSub.innerHTML = [
      row.new ? '<span class="tag tag-new">New</span>' : '',
      row.openWeights ? '<span class="tag tag-open">Open weights</span>' : '',
      row.privacy.limitedRegions ? '<span class="tag tag-region">Limited regions</span>' : '',
      row.privacy.training ? '<span class="tag tag-train">Train opt-in</span>' : '',
      `<span class="tag">${formatContext(row.context)} context</span>`
    ].filter(Boolean).join('');
    renderTab();
    if (!els.detail.open) els.detail.showModal();
  }

  // -------------------------------------------------------------------------
  // Theme
  // -------------------------------------------------------------------------

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = theme === 'light' ? '#f5f5f5' : '#0c0c0c';
    els.theme.setAttribute('aria-label', theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme');
    els.theme.title = theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme';
  }

  function initTheme() {
    let stored = null;
    try { stored = localStorage.getItem('govalue-theme'); } catch { /* private mode */ }
    const systemLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
    applyTheme(stored === 'light' || stored === 'dark' ? stored : (systemLight ? 'light' : 'dark'));
  }

  function toggleTheme() {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    applyTheme(next);
    try { localStorage.setItem('govalue-theme', next); } catch { /* ignore */ }
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------

  function reset() {
    Object.assign(state, DEFAULTS);
    render();
  }

  function bind() {
    document.querySelectorAll('.plan-switch button').forEach(button => {
      button.addEventListener('click', () => {
        state.plan = button.dataset.plan;
        render();
      });
    });

    els.search.addEventListener('input', () => { state.q = els.search.value.trim(); render(); });
    els.creator.addEventListener('change', () => { state.creator = els.creator.value; render(); });
    els.cap.addEventListener('change', () => { state.cap = els.cap.value; render(); });
    els.train.addEventListener('change', () => { state.train = els.train.value; render(); });
    els.ret.addEventListener('change', () => { state.ret = els.ret.value; render(); });
    els.ctx.addEventListener('change', () => { state.ctx = els.ctx.value; render(); });
    els.unrated.addEventListener('change', () => { state.unrated = els.unrated.checked; render(); });
    els.sort.addEventListener('change', () => {
      state.sort = els.sort.value;
      state.dir = state.sort === 'name' ? 'asc' : 'desc';
      render();
    });
    els.reset.addEventListener('click', reset);
    els.theme.addEventListener('click', toggleTheme);

    document.querySelectorAll('table.models thead th[data-sort]').forEach(th => {
      th.addEventListener('click', () => {
        if (state.sort === th.dataset.sort) {
          state.dir = state.dir === 'asc' ? 'desc' : 'asc';
        } else {
          state.sort = th.dataset.sort;
          state.dir = state.sort === 'name' ? 'asc' : 'desc';
        }
        render();
      });
    });

    els.rows.addEventListener('click', event => {
      const row = event.target.closest('tr[data-id]');
      if (row) openDetail(row.dataset.id);
    });
    els.rows.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const row = event.target.closest('tr[data-id]');
      if (!row) return;
      event.preventDefault();
      openDetail(row.dataset.id);
    });

    els.detailClose.addEventListener('click', () => els.detail.close());
    els.detail.addEventListener('click', event => {
      if (event.target === els.detail) els.detail.close();
    });
    els.detail.addEventListener('close', () => { activeRow = null; });

    document.querySelectorAll('.tabs button').forEach(button => {
      button.addEventListener('click', () => {
        currentTab = button.dataset.tab;
        renderTab();
      });
    });

    window.addEventListener('hashchange', () => {
      readHash();
      render();
    });
  }

  function init() {
    readHash();
    initTheme();
    els.creator.innerHTML = '<option value="">All</option>' + [...new Set(CHAT.map(row => row.creator))]
      .sort((a, b) => a.localeCompare(b))
      .map(creator => `<option value="${escapeHtml(creator)}">${escapeHtml(creator)}</option>`)
      .join('');
    bind();
    render();
    els.footer.textContent = `Data pulled ${formatTimestamp(DATA.updatedAt)} · deggo Quality ${DATA.scoring.qualityVersion || '—'} / Value ${DATA.scoring.valueVersion || '—'} · ${DATA.counts.ratedChat}/${DATA.counts.chat} chat models rated.`;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
