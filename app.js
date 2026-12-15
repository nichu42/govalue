'use strict';

// GoValue – OpenCode Go model board
// Copyright (C) 2026 Nicolai Roediger
// Licensed under the GNU Affero General Public License v3.0 (AGPL-3.0-or-later)
// See LICENSE file in the project root for full license text.

/* GoValue UI. Data comes from the generated data.js snapshot; this file only
   filters, sorts and renders. No network calls at runtime. */

(function () {
  const DATA = GV_DATA;
  const PLANS = DATA.plans;
  const PLAN_BY_ID = new Map(PLANS.map(plan => [plan.id, plan]));
  const CHAT_ALL = DATA.rows.filter(row => row.type === 'chat');
  const FREE = CHAT_ALL.filter(row => row.free === true);
  const CHAT = CHAT_ALL.filter(row => !row.free);
  const OTHER = DATA.rows.filter(row => row.type !== 'chat');

  const MAX_VALUE = Math.max(...CHAT.map(row => row.value || 0), 0);
  const MAX_QUALITY = Math.max(...CHAT.map(row => row.deggo && row.deggo.quality ? row.deggo.quality : 0), 0);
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
    train: '',
    ret: '',
    region: '',
    ctx: '',
    input: '',
    sort: 'value',
    dir: 'desc',
    otherSort: 'name',
    otherDir: 'asc'
  };
  const state = { ...DEFAULTS };

  const els = {
    search: document.getElementById('search'),
    train: document.getElementById('filter-train'),
    ret: document.getElementById('filter-ret'),
    region: document.getElementById('filter-region'),
    ctx: document.getElementById('filter-ctx'),
    input: document.getElementById('filter-input'),
    reset: document.getElementById('reset'),
    rows: document.getElementById('model-rows'),
    freeSection: document.getElementById('free-models'),
    freeRows: document.getElementById('free-rows'),
    otherRows: document.getElementById('other-rows'),
    boardMeta: document.getElementById('board-meta'),
    banner: document.getElementById('status-banner'),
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
    return date.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
  }

  function formatUtcTimestamp(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.valueOf())) return value;
    return date.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
  }

  function planName(id) {
    const plan = PLAN_BY_ID.get(id);
    return plan ? plan.name : id;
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
    if (params.get('train') === 'no') next.train = 'no';
    if (['zdr', 'le30', 'le60', 'le90'].includes(params.get('ret'))) next.ret = params.get('ret');
    if (params.has('region')) next.region = params.get('region');
    if (params.has('ctx')) next.ctx = params.get('ctx');
    if (['image', 'pdf', 'video', 'audio'].includes(params.get('in'))) next.input = params.get('in');
    if (params.has('sort')) next.sort = params.get('sort');
    if (params.has('dir')) next.dir = params.get('dir') === 'asc' ? 'asc' : 'desc';
    if (params.has('osort')) next.otherSort = params.get('osort');
    if (params.has('odir')) next.otherDir = params.get('odir') === 'desc' ? 'desc' : 'asc';
    Object.assign(state, next);
    // Bookmarks can outlive plans/regions: fall back instead of rendering empty.
    if (!PLAN_BY_ID.has(state.plan)) state.plan = PLAN_BY_ID.has(DEFAULTS.plan) ? DEFAULTS.plan : PLANS[0].id;
  }

  function writeHash() {
    const params = new URLSearchParams();
    if (state.plan !== DEFAULTS.plan) params.set('plan', state.plan);
    if (state.q) params.set('q', state.q);
    if (state.train) params.set('train', state.train);
    if (state.ret) params.set('ret', state.ret);
    if (state.region) params.set('region', state.region);
    if (state.ctx) params.set('ctx', state.ctx);
    if (state.input) params.set('in', state.input);
    if (state.sort !== DEFAULTS.sort) params.set('sort', state.sort);
    if (state.dir !== DEFAULTS.dir) params.set('dir', state.dir);
    if (state.otherSort !== DEFAULTS.otherSort) params.set('osort', state.otherSort);
    if (state.otherDir !== DEFAULTS.otherDir) params.set('odir', state.otherDir);
    const hash = params.toString();
    history.replaceState(null, '', hash ? '#' + hash : location.pathname + location.search);
  }

  // Plans and regions render from DATA so config-only additions
  // (new plan, new region gate) appear without an HTML change.
  function priceLabel(plan) {
    return plan.priceLabel || (plan.price != null ? '$' + plan.price : '');
  }

  function renderPlanSwitch() {
    const host = document.getElementById('plan-switch');
    if (!host) return;
    host.innerHTML = PLANS.map(plan =>
      `<button type="button" data-plan="${escapeHtml(plan.id)}">${escapeHtml(plan.name)} <span>${escapeHtml(priceLabel(plan))}</span></button>`
    ).join('');
  }

  // Dropdown-only labels. The China gate is an opt-in to Global regions, so name
  // the option after that setting instead of the vendor's hosting wording.
  const REGION_OPTION_LABELS = {
    CN: 'Global (incl. China)',
    'US/EU': 'United States & Europe'
  };

  function renderRegionFilter() {
    if (!els.region) return;
    const seen = new Map();
    for (const row of DATA.rows) {
      if (!row.region || !row.region.code) continue;
      if (!seen.has(row.region.code)) seen.set(row.region.code, row.region);
    }
    const optionLabel = region => REGION_OPTION_LABELS[region.code] || region.label;
    const current = state.region;
    els.region.innerHTML = '<option value="">Any</option>' + [...seen.values()]
      .sort((a, b) => optionLabel(a).localeCompare(optionLabel(b)))
      .map(region => `<option value="${escapeHtml(region.code)}">${escapeHtml(regionFlags(region) + ' ' + optionLabel(region))}</option>`)
      .join('');
    // Drop bookmarked regions that no longer exist in data.
    els.region.value = seen.has(current) ? current : '';
    state.region = els.region.value;
  }

  function barClass(planId) {
    if (planId === 'go') return 'allow-go';
    if (planId === 'go-plus') return 'allow-plus';
    return 'allow-other';
  }

  function syncControls() {
    els.search.value = state.q;
    els.train.value = state.train;
    els.ret.value = state.ret;
    els.region.value = state.region;
    els.ctx.value = state.ctx;
    els.input.value = state.input;
    document.querySelectorAll('.plan-switch button').forEach(button => {
      button.classList.toggle('is-active', button.dataset.plan === state.plan);
    });
  }

  // -------------------------------------------------------------------------
  // Filtering and sorting
  // -------------------------------------------------------------------------

  function matches(row) {
    if (state.train === 'no' && (row.privacy.training || trainsDisputed(row.privacy))) return false;
    if (state.ret === 'zdr' && !row.privacy.zdr) return false;
    if (state.ret.startsWith('le')) {
      // Upper bound includes ZDR (0 days); unknown periods ("No ZDR") never match.
      const max = Number(state.ret.slice(2));
      if (row.privacy.retentionDays === null || row.privacy.retentionDays > max) return false;
    }
    if (state.region && row.region.code !== state.region) return false;
    if (state.ctx && (row.context || 0) < Number(state.ctx) * 1000) return false;
    if (state.input) {
      const inputs = (row.modalities && row.modalities.input) || [];
      if (state.input === 'image' && !inputs.some(m => m.startsWith('image/'))) return false;
      if (state.input === 'pdf' && !inputs.includes('application/pdf')) return false;
      if (state.input === 'video' && !inputs.some(m => m.startsWith('video/'))) return false;
      if (state.input === 'audio' && !inputs.some(m => m.startsWith('audio/'))) return false;
    }
    if (state.q) {
      const q = state.q.toLowerCase();
      // Exact keywords: as substrings "ow" would match "knowledge" and
      // "new" is too common a word to be useful.
      if (q === 'ow') {
        if (!row.openWeights) return false;
      } else if (q === 'new') {
        if (!row.new) return false;
      } else {
        const haystack = [row.name, row.creator, row.id, row.canonicalId, row.family, row.description,
          row.region && row.region.code, row.region && row.region.label,
          row.openWeights ? 'open weights' : '']
          .filter(Boolean).join(' ').toLowerCase();
        if (!haystack.includes(q)) return false;
      }
    }
    return true;
  }

  function defaultDir(sort) {
    return ['name', 'rank', 'train', 'retention', 'type'].includes(sort) ? 'asc' : 'desc';
  }

  function sortValue(row) {
    switch (state.sort) {
      case 'rank': return VALUE_RANK.has(row.id) ? VALUE_RANK.get(row.id) : null;
      case 'value': return row.value;
      case 'quality': return row.deggo ? row.deggo.quality : null;
      case 'req': return row.allowance[state.plan] ? row.allowance[state.plan].est5h : null;
      case 'monthly': return row.allowance[state.plan] ? row.allowance[state.plan].monthly : null;
      case 'context': return row.context;
      case 'release': return row.releaseDate ? Date.parse(row.releaseDate) : null;
      case 'train': return (row.privacy.training || trainsDisputed(row.privacy)) ? 1 : 0;
      case 'retention': return row.privacy.retentionDays;
      case 'name': return row.name.toLowerCase();
      default: return row.value;
    }
  }

  function compareBy(valueOf, dir, nullAlwaysLast) {
    const direction = dir === 'asc' ? 1 : -1;
    return (a, b) => {
      const av = valueOf(a);
      const bv = valueOf(b);
      const aNull = av === null || av === undefined || Number.isNaN(av);
      const bNull = bv === null || bv === undefined || Number.isNaN(bv);
      if (aNull && bNull) return a.name.localeCompare(b.name);
      if (aNull) return nullAlwaysLast ? 1 : -direction;
      if (bNull) return nullAlwaysLast ? -1 : direction;
      if (av === bv) return a.name.localeCompare(b.name);
      return av < bv ? -direction : direction;
    };
  }

  function visibleRows() {
    return CHAT.filter(matches).sort(compareBy(
      sortValue,
      state.dir,
      ['value', 'quality', 'rank', 'retention'].includes(state.sort)
    ));
  }

  function visibleFree() {
    // Free promo has no rank. Same filters apply, fixed order: quality desc,
    // unrated last, then name. Value is shown for reference only.
    return FREE.filter(matches).sort((a, b) => {
      const aq = a.deggo ? a.deggo.quality : null;
      const bq = b.deggo ? b.deggo.quality : null;
      const aNull = aq === null || aq === undefined;
      const bNull = bq === null || bq === undefined;
      if (aNull && bNull) return a.name.localeCompare(b.name);
      if (aNull) return 1;
      if (bNull) return -1;
      if (aq === bq) return a.name.localeCompare(b.name);
      return bq - aq;
    });
  }

  function otherSortValue(row) {
    switch (state.otherSort) {
      case 'type': return row.type;
      case 'input': return row.pricing.input;
      case 'output': return row.pricing.output;
      case 'context': return row.context;
      case 'monthly': return row.allowance[state.plan] ? row.allowance[state.plan].monthly : null;
      case 'name': return row.name.toLowerCase();
      default: return row.name.toLowerCase();
    }
  }

  function visibleOther() {
    return OTHER.slice().sort(compareBy(otherSortValue, state.otherDir, true));
  }

  // -------------------------------------------------------------------------
  // Table rendering
  // -------------------------------------------------------------------------

  // The globe marks region gates that require the Global setting (China).
  // No space: globe + flag have the same advance width as the two default flags.
  function regionFlags(region) {
    return region.code === 'CN' ? '🌐' + region.flags : region.flags;
  }

  function regionChip(row) {
    const region = row.region;
    if (!region) return '';
    const label = region.label + ' allowed regions' + (region.globalRequired ? '; requires Global opt-in' : '');
    const flags = region.code === 'CN'
      ? '<span class="region-globe" aria-hidden="true">🌐</span>' + escapeHtml(region.flags)
      : escapeHtml(region.flags);
    return `<span class="tag tag-regionflag" role="img" aria-label="${escapeHtml(label)}" title="${escapeHtml(region.title || region.label)}">${flags}</span>`;
  }

  function chips(row) {
    const out = [];
    if (row.new) out.push('<span class="tag tag-new" title="Released in the last 30 days">New</span>');
    if (row.openWeights) out.push('<span class="tag tag-open" title="Open weights (license not implied)">OW</span>');
    if (row.privacy.limitedRegions) out.push('<span class="tag tag-region" title="Availability is limited by region">Region</span>');
    return out.join('');
  }

  function allowanceCell(row) {
    const plan = row.allowance[state.plan];
    const max = MAX_EST_BY_PLAN.get(state.plan) || 1;

    if (!plan || plan.est5h === null) {
      if (plan && plan.unlimited) {
        return '<div class="allow-cell"><span class="allow-num" title="No request cap on this plan">∞</span></div>';
      }
      return '<div class="allow-cell"><span class="allow-num num-null" title="Limits unavailable">—</span></div>';
    }

    const width = Math.max(2, Math.round((plan.est5h / max) * 100));
    const staleNote = plan.stale ? ' (last good snapshot)' : '';

    return `<div class="allow-cell">
      <span class="allow-num" title="${escapeHtml(planName(state.plan))}: ${formatInt(plan.est5h)} estimated requests per 5 hours${staleNote}">${formatInt(plan.est5h)}</span>
      <span class="allow-bar ${barClass(state.plan)}" aria-hidden="true"><i style="width:${width}%"></i></span>
    </div>`;
  }

  function monthlyCell(row) {
    const plan = row.allowance[state.plan];
    if (!plan || plan.monthly === null) {
      return '<div class="allow-cell"><span class="num" title="No monthly cap">∞</span></div>';
    }
    return `<div class="allow-cell">
      <span class="num" title="USD of included usage per month">${formatMoney(plan.monthly)}</span>
    </div>`;
  }

  function trainCell(row) {
    const privacy = row.privacy;
    if (privacy.training) {
      return '<span class="flag flag-bad" title="Trains on requests; blocked by default until a workspace owner enables training endpoints">Yes</span>';
    }
    if (trainsDisputed(privacy)) {
      // Docs still describe a training opt-in (e.g. Contributor terms) while the
      // API flag says otherwise. Fail closed: warn instead of a green "No".
      return '<span class="flag flag-bad" title="Conflict: the OpenCode API reports no training, but the docs still describe a training opt-in. Treated as trains until the sources agree — verify before sending sensitive data.">Yes ⚠</span>';
    }
    return '<span class="flag flag-ok" title="OpenCode states this model does not train on requests">No</span>';
  }

  // Docs still describe a training opt-in while the API flag says otherwise.
  // Fail closed everywhere: badge, filter and sort treat these rows as trains.
  function trainsDisputed(privacy) {
    return Boolean(privacy) && !privacy.training && Boolean(privacy.notes && privacy.notes.training);
  }

  // Committed snapshots still carry the docs wording ("0 days", "Not ZDR");
  // present them as "ZDR" / "No ZDR". OpenCode defines "0 days" as ZDR:
  // requests are not stored or used for training.
  function displayRetentionLabel(privacy) {
    if (privacy.retentionLabel === 'Not ZDR') return 'No ZDR';
    if (privacy.retentionLabel === '0 days') return 'ZDR';
    return privacy.retentionLabel;
  }

  function retentionCell(row) {
    const privacy = row.privacy;
    if (!privacy.zdr && privacy.retentionDays === 0) {
      // API flag and docs table disagree (API: no ZDR, docs: still "0 days").
      // Fail closed: never a green ZDR badge in this state.
      const raw = privacy.retentionRaw || '0 days';
      return `<span class="flag flag-bad" title="Conflict: the OpenCode API reports no ZDR, but the docs still list &quot;${escapeHtml(raw)}&quot;. Treated as no ZDR until the sources agree — verify before sending sensitive data.">No ZDR ⚠</span>`;
    }
    if (privacy.retentionDays === 0) {
      return '<span class="flag flag-ok" title="Zero data retention: requests are not stored or used for training">ZDR</span>';
    }
    if (privacy.retentionDays !== null) {
      // Fade from orange at 30 days to red at 90 days; no published period is already red.
      const days = privacy.retentionDays;
      const warnShare = Math.round(Math.max(0, Math.min(100, 100 - ((days - 30) / 60) * 100)));
      return `<span class="flag flag-fade" style="--warn-share:${warnShare}%" title="${escapeHtml(privacy.retentionRaw || days + ' days')}">${days} days</span>`;
    }
    return '<span class="flag flag-bad" title="No zero-data-retention guarantee; no period published">No ZDR</span>';
  }

  function rowHtml(row) {
    const rank = VALUE_RANK.get(row.id);
    const value = row.value === null ? '<span class="num num-null">—</span>' : `<span class="value-num">${row.value.toFixed(1)}</span>`;
    const valueBar = row.value === null ? '' : `<span class="value-bar" aria-hidden="true"><i style="width:${Math.min(100, Math.max(3, Math.round((row.value / MAX_VALUE) * 100)))}%"></i></span>`;
    const quality = row.deggo && row.deggo.quality !== null
      ? `<div class="quality-cell">
          <span class="quality-num" title="${escapeHtml(qualityTitle(row))}">${row.deggo.quality.toFixed(1)}</span>
          <span class="quality-bar" aria-hidden="true"><i style="width:${Math.min(100, Math.max(3, Math.round((row.deggo.quality / MAX_QUALITY) * 100)))}%"></i></span>
        </div>`
      : '<span class="num num-null" title="No deggo quality score">—</span>';
    return `<tr class="row" data-id="${escapeHtml(row.id)}" tabindex="0">
      <td class="col-rank">${rank || '—'}</td>
      <td class="col-model">
        <div class="model-cell">
          <span class="model-name">${escapeHtml(row.name)}${chips(row)}</span>
          <span class="model-sub">${escapeHtml(row.creator)} · ${formatContext(row.context)} context</span>
        </div>
      </td>
      <td class="col-region">${regionChip(row)}</td>
      <td class="col-value col-bar"><div class="value-cell">${value}${valueBar}</div></td>
      <td class="col-num col-bar">${quality}</td>
      <td class="col-allowance col-bar">${allowanceCell(row)}</td>
      <td class="col-allowance col-monthly">${monthlyCell(row)}</td>
      <td class="col-num col-context"><span class="num num-dim">${formatContext(row.context)}</span></td>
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
    document.querySelectorAll('#models thead th[data-sort]').forEach(th => {
      const active = th.dataset.sort === state.sort;
      th.setAttribute('aria-sort', active ? (state.dir === 'asc' ? 'ascending' : 'descending') : 'none');
    });
  }

  function freeUsageCell(row) {
    const plan = row.allowance[state.plan];
    const unlimited = Boolean(plan && plan.unlimited);
    const noCap = !plan || plan.monthly === null;
    // Free promos never carry request estimates: with no monthly cap the usage
    // is uncapped, even before OpenCode's limits table lists the row. A
    // published finite estimate still wins when present.
    if (noCap && (unlimited || row.free)) {
      return '<div class="allow-cell"><span class="num" title="Free — no request cap and no monthly cap on this plan">∞</span></div>';
    }
    const req = plan && plan.est5h !== null ? formatInt(plan.est5h) + ' / 5h' : (unlimited ? '∞' : '—');
    const mon = noCap ? '∞' : formatMoney(plan.monthly);
    return `<div class="allow-cell"><span class="num" title="Est. requests per 5 hours · monthly cap">${escapeHtml(req)} · ${escapeHtml(mon)}</span></div>`;
  }

  function freeRowHtml(row) {
    const quality = row.deggo && row.deggo.quality !== null
      ? `<div class="quality-cell">
          <span class="quality-num" title="${escapeHtml(qualityTitle(row))}">${row.deggo.quality.toFixed(1)}</span>
          <span class="quality-bar" aria-hidden="true"><i style="width:${Math.min(100, Math.max(3, Math.round((row.deggo.quality / MAX_QUALITY) * 100)))}%"></i></span>
        </div>`
      : '<span class="num num-null" title="No deggo quality score">—</span>';
    return `<tr class="row" data-id="${escapeHtml(row.id)}" tabindex="0">
      <td class="col-model">
        <div class="model-cell">
          <span class="model-name">${escapeHtml(row.name)}${chips(row)}</span>
          <span class="model-sub">${escapeHtml(row.creator)} · ${formatContext(row.context)} context</span>
        </div>
      </td>
      <td class="col-region">${regionChip(row)}</td>
      <td class="col-num col-bar">${quality}</td>
      <td class="col-allowance">${freeUsageCell(row)}</td>
      <td class="col-num col-context"><span class="num num-dim">${formatContext(row.context)}</span></td>
      <td class="col-flag">${trainCell(row)}</td>
      <td class="col-flag">${retentionCell(row)}</td>
    </tr>`;
  }

  function renderFree() {
    if (!els.freeSection || !els.freeRows) return;
    if (!FREE.length) {
      els.freeSection.hidden = true;
      return;
    }
    const rows = visibleFree();
    els.freeSection.hidden = false;
    if (!rows.length) {
      els.freeRows.innerHTML = '<tr><td colspan="7"><div class="empty">No free models match these filters.</div></td></tr>';
    } else {
      els.freeRows.innerHTML = rows.map(freeRowHtml).join('');
    }
  }

  function renderOther() {
    els.otherRows.innerHTML = visibleOther().map(row => {
      const monthly = row.allowance[state.plan] ? row.allowance[state.plan].monthly : null;
      return `<tr>
        <td>${escapeHtml(row.name)}</td>
        <td class="col-region">${regionChip(row)}</td>
        <td>${escapeHtml(row.type)}</td>
        <td>$${formatPrice(row.pricing.input)}</td>
        <td>${row.pricing.output ? '$' + formatPrice(row.pricing.output) : 'free'}</td>
        <td>${formatContext(row.context)}</td>
        <td>${monthly === null ? '—' : formatMoney(monthly)}</td>
      </tr>`;
    }).join('');
    document.querySelectorAll('#other-table thead th[data-other-sort]').forEach(th => {
      const active = th.dataset.otherSort === state.otherSort;
      th.setAttribute('aria-sort', active ? (state.otherDir === 'asc' ? 'ascending' : 'descending') : 'none');
    });
  }

  // -------------------------------------------------------------------------
  // Banner, plan copy
  // -------------------------------------------------------------------------

  function setPlanTitles() {
    document.querySelectorAll('.plan-switch button').forEach(button => {
      button.title = planNoteText(PLAN_BY_ID.get(button.dataset.plan));
    });
  }

  function planNoteText(plan) {
    if (!plan) return '';
    const price = priceLabel(plan);
    const shares = DATA.rules
      ? `the 5-hour window is ${Math.round(DATA.rules.rollingShare * 100)}% of it, the weekly cap ${Math.round(DATA.rules.weeklyShare * 100)}%`
      : 'the 5-hour window is 20% of it, the weekly cap 50%';
    if (plan.id === 'go-teams') {
      return `${plan.name}: ${price} per member/month, 2-seat minimum. Each member gets their own allowance; ${shares}.`;
    }
    return `${plan.name}: ${price}/month. ${shares.charAt(0).toUpperCase() + shares.slice(1)}. All paid models share one allowance.`;
  }

  function renderBanner() {
    const missing = [];
    const staleCount = Array.isArray(DATA.limitsStaleIds) ? DATA.limitsStaleIds.length : 0;
    if (!DATA.sources.catalog) missing.push('<strong>OpenCode catalog</strong> could not be refreshed — everything below is the last good snapshot.');
    if (!DATA.sources.limits) {
      missing.push(staleCount
        ? `<strong>Estimated requests</strong> could not be refreshed — the allowance columns show the last good snapshot for ${staleCount} model(s). The value score is unaffected.`
        : '<strong>Estimated requests</strong> could not be refreshed — allowance estimates are unavailable for this build. The value score is unaffected.');
    }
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

  function renderMeta() {
    const openCodeTime = escapeHtml(formatTimestamp(DATA.updatedAt));
    const deggoTime = escapeHtml(formatTimestamp(DATA.scoring.deggoUpdatedAt));
    const openCodeUtc = escapeHtml(formatUtcTimestamp(DATA.updatedAt));
    const deggoUtc = escapeHtml(formatUtcTimestamp(DATA.scoring.deggoUpdatedAt));
    els.boardMeta.innerHTML = `<a href="https://opencode.ai/console/go" target="_blank" rel="noopener noreferrer" title="OpenCode catalog, prices, limits and retention docs pulled at this time (${openCodeUtc})">OpenCode</a> info ${openCodeTime} · <span title="deggo's own last score update (${deggoUtc})"><a href="https://models.deggo.fyi/" target="_blank" rel="noopener noreferrer">deggo quality</a> ${deggoTime}</span>`;
  }

  function render() {
    const rows = visibleRows();
    renderTable(rows);
    renderMeta();
    renderFree();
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
      `blended = 0.72×${formatPrice(cacheRead)} + 0.18×${formatPrice(pricing.input)} + 0.1×${formatPrice(pricing.output)} + 0.09×${formatPrice(cacheWrite)}`,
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
        <div class="score-card"><dt>Quality</dt><dd>${q === null ? '—' : q}<small><a href="https://models.deggo.fyi/" target="_blank" rel="noopener noreferrer">deggo ${escapeHtml(DATA.scoring.qualityVersion || '')}</a></small></dd></div>
        <div class="score-card"><dt>Go Value</dt><dd>${value}<small>${row.free ? 'reference only, not ranked' : 'quality per list-price dollar'}</small></dd></div>
        <div class="score-card"><dt>deggo Value</dt><dd>${deggoValue}<small>their published score</small></dd></div>
      </div>
      ${row.free ? '<div class="note warn">Free promo: $0 list price, excluded from the paid ranking. A $0 price makes per-dollar comparison meaningless against paid models, so it carries no rank.<br>Free models can disappear without notice and usually require training opt-in.</div>' : ''}
      ${row.deggo ? kv(anchorRows) : '<div class="note warn">No deggo quality score is available for this model. It stays visible and unrated; nothing is imputed. <a href="methodology.html#unrated">Why</a>.</div>'}
      <div class="formula">${escapeHtml(formula)}</div>
      <p class="note">Value uses the four published token prices only. The 5-hour allowance and monthly cap live on the <strong>Limits</strong> tab and never change this score. Quality is <a href="https://models.deggo.fyi/" target="_blank" rel="noopener noreferrer">deggo's published score</a>, used verbatim. The deggo blended row omits cache-write cost; this blend adds it at 0.72/8 of the write price, which is why the two blends differ slightly.</p>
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
      <div class="plan-table-scroll">
      <table class="plan-table">
        <thead><tr><th>Plan</th><th>Monthly limit</th><th>Est. req / 5h</th><th>≈ req / month</th><th>$ / request</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      </div>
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
    // Static docs quotes can contradict the live API flags (same rules as
    // findStalePrivacyNotes in scripts/update_data.js, which warns at build
    // time). Label them instead of letting either claim silently win.
    const trainingNoteStale = trainsDisputed(privacy);
    const retentionNoteStale = Boolean(note && note.retention) && /zdr agreement/i.test(note.retention) && !privacy.zdr;
    if (note && note.training) parts.push(`<p class="note warn"><strong>Training${trainingNoteStale ? ' (docs claim, contradicted by API)' : ''}:</strong> ${escapeHtml(note.training)}</p>`);
    if (note && note.retention) parts.push(`<p class="note"><strong>Retention${retentionNoteStale ? ' (docs claim, contradicted by API)' : ''}:</strong> ${escapeHtml(note.retention)}</p>`);
    if (note && note.regions) parts.push(`<p class="note"><strong>Regions:</strong> ${escapeHtml(note.regions)}</p>`);
    if (note && note.source) parts.push(`<p class="note">Source: <a href="${escapeHtml(note.source)}" target="_blank" rel="noopener noreferrer">${escapeHtml(note.source)}</a></p>`);
    if (!parts.length) parts.push('<p class="note">No model-specific caveats are documented beyond the flags above.</p>');

    const gate = privacy.training
      ? '<p class="note warn">Training endpoints are blocked by default. A workspace owner must enable <strong>Allow paid endpoints that train on request data</strong> in Settings › Privacy before this model can be used.</p>'
      : '';
    // API flag and docs table disagree (API: no ZDR, docs: still "0 days").
    // Name both claims instead of letting one silently win.
    const retentionConflict = !privacy.zdr && privacy.retentionDays === 0;
    const retentionPeriod = retentionConflict
      ? escapeHtml(privacy.retentionRaw || '0 days') + ' (docs; API reports no ZDR)'
      : escapeHtml(displayRetentionLabel(privacy)) + (privacy.retentionRaw && privacy.retentionRaw !== privacy.retentionLabel ? ' · docs: ' + escapeHtml(privacy.retentionRaw) : '');
    const docsPrivacyLink = '<a href="https://opencode.ai/docs/console/go/#privacy" target="_blank" rel="noopener noreferrer">the docs</a>';
    const conflictNote = retentionConflict
      ? `<p class="note warn"><strong>Retention conflict:</strong> the OpenCode API currently reports no ZDR for this model, but ${docsPrivacyLink} still list “0 days”. The board treats it as no ZDR until the sources agree.</p>`
      : '';
    const trainsConflictNote = trainingNoteStale
      ? `<p class="note warn"><strong>Training conflict:</strong> the OpenCode API currently reports no training for this model, but ${docsPrivacyLink} still describe a training opt-in. The board treats it as trains until the sources agree.</p>`
      : '';
    const trainsRow = privacy.training
      ? 'Yes (opt-in required)'
      : (trainingNoteStale ? 'Yes ⚠ (disputed — API reports no, docs describe an opt-in)' : 'No');
    const regionGate = privacy.limitedRegions
      ? '<p class="note warn">Availability is limited by region. Check your workspace region settings before relying on it.</p>'
      : '';

    const region = row.region;
    const regionRow = region
      ? ['Allowed regions', `${escapeHtml(region.flags)} ${escapeHtml(region.label)}${region.globalRequired ? ' · requires Global' : ''}${region.derived ? ' (derived from the default)' : ''}`]
      : ['Allowed regions', '—'];
    const sources = region && [region.source, region.supportingSource].filter(Boolean)
      .map(url => `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`)
      .join(' · ');
    const regionNote = region && region.globalRequired
      ? `<p class="note warn"><strong>Region gate:</strong> ${escapeHtml(region.reason || region.label)} Source: ${sources}</p>`
      : '';

    return `
      ${kv([
        ['Trains on your data', trainsRow],
        ['Zero data retention', privacy.zdr ? 'Yes' : 'No'],
        ['Retention period', retentionPeriod],
        ['Limited regions', privacy.limitedRegions ? 'Yes' : 'No'],
        regionRow
      ])}
      ${conflictNote}${trainsConflictNote}${gate}${regionGate}${regionNote}
      ${parts.join('')}
      <p class="note">These are OpenCode's published summary and API flags, not an audit. "No ZDR" is not the same as training. Verify the provider's terms before sending sensitive data.</p>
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
    const row = DATA.rows.find(item => item.id === id);
    if (!row) return;
    activeRow = row;
    currentTab = 'score';
    els.detailKicker.textContent = `${row.creator} · ${row.type}${row.free ? ' · free' : ''}`;
    els.detailTitle.textContent = row.name;
    els.detailSub.innerHTML = [
      regionChip(row),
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
    const icon = els.theme.querySelector('.theme-icon');
    if (icon) icon.textContent = theme === 'light' ? '☾' : '☀';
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
    const planHost = document.getElementById('plan-switch');
    if (planHost) {
      planHost.addEventListener('click', event => {
        const button = event.target.closest('button[data-plan]');
        if (!button || !PLAN_BY_ID.has(button.dataset.plan)) return;
        state.plan = button.dataset.plan;
        render();
      });
    }

    els.search.addEventListener('input', () => { state.q = els.search.value.trim(); render(); });
    els.train.addEventListener('change', () => { state.train = els.train.value; render(); });
    els.ret.addEventListener('change', () => { state.ret = els.ret.value; render(); });
    els.region.addEventListener('change', () => { state.region = els.region.value; render(); });
    els.ctx.addEventListener('change', () => { state.ctx = els.ctx.value; render(); });
    els.input.addEventListener('change', () => { state.input = els.input.value; render(); });
    els.reset.addEventListener('click', reset);
    els.theme.addEventListener('click', toggleTheme);

    document.querySelectorAll('#models thead th[data-sort]').forEach(th => {
      th.addEventListener('click', () => {
        if (state.sort === th.dataset.sort) state.dir = state.dir === 'asc' ? 'desc' : 'asc';
        else {
          state.sort = th.dataset.sort;
          state.dir = defaultDir(state.sort);
        }
        render();
      });
    });

    document.querySelectorAll('#other-table thead th[data-other-sort]').forEach(th => {
      th.addEventListener('click', () => {
        if (state.otherSort === th.dataset.otherSort) state.otherDir = state.otherDir === 'asc' ? 'desc' : 'asc';
        else {
          state.otherSort = th.dataset.otherSort;
          state.otherDir = defaultDir(state.otherSort);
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
    if (els.freeRows) {
      els.freeRows.addEventListener('click', event => {
        const row = event.target.closest('tr[data-id]');
        if (row) openDetail(row.dataset.id);
      });
      els.freeRows.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const row = event.target.closest('tr[data-id]');
        if (!row) return;
        event.preventDefault();
        openDetail(row.dataset.id);
      });
    }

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
    renderPlanSwitch();
    renderRegionFilter();
    setPlanTitles();
    bind();
    render();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
