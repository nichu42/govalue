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

  const MAX_QUALITY = Math.max(...CHAT.map(row => row.deggo && row.deggo.quality ? row.deggo.quality : 0), 0);

  function planValue(row, planId) {
    const a = row.allowance && row.allowance[planId];
    if (a && typeof a.value === 'number') return a.value;
    return typeof row.value === 'number' ? row.value : null;
  }

  function maxValueForPlan(planId) {
    return Math.max(...CHAT.map(row => planValue(row, planId) || 0), 0) || 1;
  }

  function maxTokensForPlan(planId) {
    return Math.max(...CHAT.map(row => row.allowance[planId] && row.allowance[planId].estTokens5h || 0), 0) || 1;
  }

  function valueRankForPlan(planId) {
    const map = new Map();
    CHAT.filter(row => planValue(row, planId) !== null)
      .slice()
      .sort((a, b) => planValue(b, planId) - planValue(a, planId)
        || (b.deggo ? b.deggo.quality : 0) - (a.deggo ? a.deggo.quality : 0))
      .forEach((row, index) => map.set(row.id, index + 1));
    return map;
  }

  const DEFAULTS = {
    plan: 'go',
    paretoMode: 'plan',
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
    paretoSection: document.getElementById('pareto'),
    paretoMode: document.getElementById('pareto-mode'),
    paretoCard: document.getElementById('pareto-card'),
    paretoStage: document.getElementById('pareto-stage'),
    paretoTooltip: document.getElementById('pareto-tooltip'),
    paretoNote: document.getElementById('pareto-note'),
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

  function formatCostPerTask(value) {
    if (value === null || value === undefined || Number.isNaN(value)) return '—';
    if (value === 0) return '$0';
    if (value < 0.01) return '$' + value.toFixed(3);
    if (value < 0.1) return '$' + value.toFixed(3);
    return '$' + value.toFixed(2);
  }

  function formatTickCost(value) {
    if (value >= 1) return '$' + (Number.isInteger(value) ? value : value.toFixed(1));
    if (value >= 0.1) return '$' + value.toFixed(1);
    if (value >= 0.01) return '$' + value.toFixed(2);
    return '$' + value.toFixed(3);
  }

  function formatTokens(value) {
    if (value === null || value === undefined || Number.isNaN(value)) return '—';
    if (value >= 1e9) {
      const b = value / 1e9;
      return (b >= 10 ? Math.round(b) : Math.round(b * 10) / 10) + 'B';
    }
    if (value >= 1e6) {
      const m = value / 1e6;
      return (m >= 10 ? Math.round(m) : Math.round(m * 10) / 10) + 'M';
    }
    if (value >= 1e3) return Math.round(value / 1e3) + 'k';
    return formatInt(Math.round(value));
  }

  function formatDiscount(value) {
    if (value === null || value === undefined || Number.isNaN(value)) return '—';
    return Number(value.toFixed(1)) + '×';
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

  function valueTitle(row) {
    const a = row.allowance && row.allowance[state.plan];
    const val = planValue(row, state.plan);
    if (val === null || !a) return unratedContext(row, 'value').title;
    const eff = a.effectiveCostPerTask !== null ? formatCostPerTask(a.effectiveCostPerTask) + '/task on ' + planName(state.plan) : '';
    const list = row.goCostPerTask !== null ? formatCostPerTask(row.goCostPerTask) + ' list' : '';
    const disc = a.discount ? formatDiscount(a.discount) + ' discount' : '';
    return ['Go Value ' + val.toFixed(1), eff, list && disc ? `(${list}, ${disc})` : list].filter(Boolean).join(' · ');
  }

  function unratedContext(row, kind) {
    const dg = row.deggo;
    if (kind === 'value' && dg && dg.quality !== null && row.goCostPerTask === null) {
      const heading = 'No task cost published';
      const detail = 'deggo rates Quality for this model, but does not publish a benchmark task cost yet, so Go Value cannot be computed.';
      return { heading, detail, detailFull: detail, cached: null, title: `${heading} — ${detail}` };
    }
    if (!dg) {
      const heading = 'Not yet listed on deggo';
      const detail = 'No matching deggo entry exists for this release yet. Nothing is imputed.';
      return { heading, detail, detailFull: detail, cached: null, title: `${heading} — ${detail}` };
    }
    const aaVer = dg.aaIndexVersion ? 'AA v' + dg.aaIndexVersion : 'the current AA index';
    const prev = dg.previousScore && typeof dg.previousScore.quality === 'number' ? dg.previousScore : null;
    const heading = prev
      ? `Temporarily unrated${dg.aaIndexVersion ? ' (AA v' + dg.aaIndexVersion + ')' : ''}`
      : 'Awaiting deggo benchmark score';
    const missing = Array.isArray(dg.missingBenchmarks) ? dg.missingBenchmarks : [];
    const rel = dg.missingReliability ? ' and factual reliability data' : '';
    let detail;
    let detailFull;
    if (missing.length) {
      const shortList = missing.length <= 3
        ? missing.join(', ')
        : `${missing.length} required benchmarks`;
      const fullList = missing.join(', ');
      detail = `Matched to ${dg.slug}, awaiting ${shortList}${rel} for ${aaVer}.`;
      detailFull = `Matched to ${dg.slug}, awaiting ${fullList}${rel} for ${aaVer}.`;
    } else if (dg.missingReliability) {
      detail = `Matched to ${dg.slug}, awaiting factual reliability data on deggo.`;
      detailFull = detail;
    } else {
      detail = `Matched to ${dg.slug}, awaiting a published deggo quality score.`;
      detailFull = detail;
    }
    let cached = null;
    if (prev) {
      const prevVer = prev.aaIndexVersion ? 'AA v' + prev.aaIndexVersion : 'prior index';
      const when = prev.observedAt ? ', cached ' + formatDate(prev.observedAt) : '';
      cached = `Previous score: ${prev.quality.toFixed(1)} (${prevVer}${when}) — excluded from current ranking.`;
    }
    const title = [heading, detail, cached].filter(Boolean).join(' · ');
    return { heading, detail, detailFull, cached, title };
  }

  function unratedSpan(row, kind) {
    const ctx = unratedContext(row, kind);
    return `<span class="num num-null is-unrated-tip" data-unrated-id="${escapeHtml(row.id)}" data-unrated-kind="${kind}" aria-label="${escapeHtml(ctx.title)}">—</span>`;
  }

  let unratedTooltipEl = null;
  function ensureUnratedTooltip() {
    if (unratedTooltipEl) return unratedTooltipEl;
    const el = document.createElement('div');
    el.id = 'unrated-tooltip';
    el.className = 'unrated-tooltip';
    el.setAttribute('role', 'tooltip');
    el.hidden = true;
    document.body.appendChild(el);
    unratedTooltipEl = el;
    return el;
  }

  function showUnratedTooltip(target) {
    const id = target && target.dataset && target.dataset.unratedId;
    if (!id) return;
    const row = DATA.rows.find(r => r.id === id);
    if (!row) return;
    const kind = target.dataset.unratedKind || 'quality';
    const ctx = unratedContext(row, kind);
    const tip = ensureUnratedTooltip();
    tip.innerHTML = `
      <strong>${escapeHtml(ctx.heading)}</strong>
      <div class="ut-body">${escapeHtml(ctx.detail)}</div>
      ${ctx.cached ? `<div class="ut-cached">${escapeHtml(ctx.cached)}</div>` : ''}
      <div class="ut-cta">Click row for full Score details</div>
    `;
    tip.hidden = false;
    const rect = target.getBoundingClientRect();
    const tw = tip.offsetWidth || 260;
    const th = tip.offsetHeight || 90;
    let left = rect.left + rect.width / 2 - tw / 2;
    left = Math.max(12, Math.min(window.innerWidth - tw - 12, left));
    let top = rect.top - th - 10;
    if (top < 12) top = rect.bottom + 10;
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
  }

  function hideUnratedTooltip() {
    if (unratedTooltipEl) unratedTooltipEl.hidden = true;
  }

  // -------------------------------------------------------------------------
  // State, URL hash
  // -------------------------------------------------------------------------

  function readHash() {
    const params = new URLSearchParams(location.hash.replace(/^#/, ''));
    const next = { ...DEFAULTS };
    if (params.has('plan') && PLAN_BY_ID.has(params.get('plan'))) next.plan = params.get('plan');
    if (params.get('pareto') === 'list') next.paretoMode = 'list';
    if (params.has('q')) next.q = params.get('q');
    if (params.get('train') === 'no') next.train = 'no';
    if (['zdr', 'le30', 'le60', 'le90'].includes(params.get('ret'))) next.ret = params.get('ret');
    if (params.has('region')) next.region = params.get('region');
    if (params.has('ctx')) next.ctx = params.get('ctx');
    if (['image', 'pdf', 'video', 'audio'].includes(params.get('in'))) next.input = params.get('in');
    if (params.has('sort')) {
      const rawSort = params.get('sort');
      next.sort = rawSort === 'req' ? 'tokens' : rawSort;
    }
    if (params.has('dir')) next.dir = params.get('dir') === 'asc' ? 'asc' : 'desc';
    if (params.has('osort')) next.otherSort = params.get('osort');
    if (params.has('odir')) next.otherDir = params.get('odir') === 'desc' ? 'desc' : 'asc';
    Object.assign(state, next);
    if (!PLAN_BY_ID.has(state.plan)) state.plan = PLAN_BY_ID.has(DEFAULTS.plan) ? DEFAULTS.plan : PLANS[0].id;
  }

  function writeHash() {
    const params = new URLSearchParams();
    if (state.plan !== DEFAULTS.plan) params.set('plan', state.plan);
    if (state.paretoMode !== DEFAULTS.paretoMode) params.set('pareto', state.paretoMode);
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

  const REGION_OPTION_LABELS = {
    CN: 'Global (incl. China)',
    'US/EU': 'United States & Europe'
  };

  function filterControls(key) {
    return [...document.querySelectorAll(`[data-filter="${key}"]`)];
  }

  function renderRegionFilter() {
    const selects = filterControls('region');
    if (!selects.length) return;
    const seen = new Map();
    for (const row of DATA.rows) {
      if (!row.region || !row.region.code) continue;
      if (!seen.has(row.region.code)) seen.set(row.region.code, row.region);
    }
    const optionLabel = region => REGION_OPTION_LABELS[region.code] || region.label;
    const current = state.region;
    const optionsHtml = '<option value="">Any</option>' + [...seen.values()]
      .sort((a, b) => optionLabel(a).localeCompare(optionLabel(b)))
      .map(region => `<option value="${escapeHtml(region.code)}">${escapeHtml(regionFlags(region) + ' ' + optionLabel(region))}</option>`)
      .join('');
    state.region = seen.has(current) ? current : '';
    selects.forEach(select => {
      select.innerHTML = optionsHtml;
      select.value = state.region;
    });
  }

  function barClass(planId) {
    if (planId === 'go') return 'allow-go';
    if (planId === 'go-plus') return 'allow-plus';
    return 'allow-other';
  }

  function syncControls() {
    filterControls('q').forEach(el => {
      if (document.activeElement !== el || el.value.trim() !== state.q) el.value = state.q;
    });
    filterControls('train').forEach(el => { el.value = state.train; });
    filterControls('ret').forEach(el => { el.value = state.ret; });
    filterControls('region').forEach(el => { el.value = state.region; });
    filterControls('ctx').forEach(el => { el.value = state.ctx; });
    filterControls('input').forEach(el => { el.value = state.input; });
    document.querySelectorAll('.plan-switch button').forEach(button => {
      button.classList.toggle('is-active', button.dataset.plan === state.plan);
    });
    if (els.paretoMode) {
      els.paretoMode.querySelectorAll('button[data-pareto-mode]').forEach(button => {
        button.classList.toggle('is-active', button.dataset.paretoMode === state.paretoMode);
      });
    }
  }

  // -------------------------------------------------------------------------
  // Filtering, sorting & Pareto analysis
  // -------------------------------------------------------------------------

  function matches(row) {
    if (state.train === 'no' && (row.privacy.training || trainsDisputed(row.privacy))) return false;
    if (state.ret === 'zdr' && !row.privacy.zdr) return false;
    if (state.ret.startsWith('le')) {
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

  function sortValue(row, valueRank) {
    switch (state.sort) {
      case 'rank': return valueRank.has(row.id) ? valueRank.get(row.id) : null;
      case 'value': return planValue(row, state.plan);
      case 'quality': return row.deggo ? row.deggo.quality : null;
      case 'tokens':
      case 'req':
        return row.allowance[state.plan] ? row.allowance[state.plan].estTokens5h : null;
      case 'monthly': return row.allowance[state.plan] ? row.allowance[state.plan].monthly : null;
      case 'context': return row.context;
      case 'release': return row.releaseDate ? Date.parse(row.releaseDate) : null;
      case 'train': return (row.privacy.training || trainsDisputed(row.privacy)) ? 1 : 0;
      case 'retention': return row.privacy.retentionDays;
      case 'name': return row.name.toLowerCase();
      default: return planValue(row, state.plan);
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

  function visibleRows(valueRank) {
    return CHAT.filter(matches).sort(compareBy(
      row => sortValue(row, valueRank),
      state.dir,
      ['value', 'quality', 'rank', 'retention'].includes(state.sort)
    ));
  }

  function costForPareto(row, planId, mode) {
    if (mode === 'list') return row.goCostPerTask;
    const a = row.allowance && row.allowance[planId];
    return a ? a.effectiveCostPerTask : null;
  }

  function paretoAnalysis(rows, planId, mode) {
    const points = rows
      .map(row => {
        const quality = row.deggo ? row.deggo.quality : null;
        const cost = costForPareto(row, planId, mode);
        if (quality === null || cost === null || !(cost > 0)) return null;
        return { row, quality, cost, value: planValue(row, planId) };
      })
      .filter(Boolean);

    const frontierIds = new Set();
    const dominatedBy = new Map();

    for (const a of points) {
      const dominators = points.filter(b =>
        b !== a && b.quality >= a.quality && b.cost <= a.cost && (b.quality > a.quality || b.cost < a.cost)
      );
      if (!dominators.length) {
        frontierIds.add(a.row.id);
      } else {
        dominators.sort((x, y) => (y.quality - x.quality) || (x.cost - y.cost));
        dominatedBy.set(a.row.id, dominators.map(d => d.row.name));
      }
    }

    const frontier = points
      .filter(p => frontierIds.has(p.row.id))
      .sort((a, b) => a.cost - b.cost || a.quality - b.quality);

    return { points, frontier, frontierIds, dominatedBy };
  }

  function visibleFree() {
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

  function allowanceCell(row, maxTokens) {
    const plan = row.allowance[state.plan];
    if (!plan || plan.estTokens5h === null) {
      if (plan && plan.unlimited) {
        return '<div class="allow-cell"><span class="allow-num" title="No usage cap on this plan">∞</span></div>';
      }
      return '<div class="allow-cell"><span class="allow-num num-null" title="Token allowance unavailable">—</span></div>';
    }
    const width = Math.max(2, Math.round((plan.estTokens5h / maxTokens) * 100));
    const formatted = formatTokens(plan.estTokens5h);
    return `<div class="allow-cell">
      <span class="allow-num" title="${escapeHtml(planName(state.plan))}: ~${formatted} coding-agent tokens per 5 hours (93% cache read, 5% cache write, 1% input, 1% output)">${formatted}</span>
      <span class="allow-bar ${barClass(state.plan)}" aria-hidden="true"><i style="width:${width}%"></i></span>
    </div>`;
  }

  function monthlyCell(row) {
    const plan = row.allowance[state.plan];
    if (!plan || plan.monthly === null) {
      return '<div class="allow-cell"><span class="num" title="No monthly cap">∞</span></div>';
    }
    const disc = plan.discount ? ` (${formatDiscount(plan.discount)} ${planName(state.plan)} discount vs list price)` : '';
    return `<div class="allow-cell">
      <span class="num" title="USD of included list-price usage per month${escapeHtml(disc)}">${formatMoney(plan.monthly)}</span>
    </div>`;
  }

  function trainCell(row) {
    const privacy = row.privacy;
    if (privacy.training) {
      return '<span class="flag flag-bad" title="Trains on requests; blocked by default until a workspace owner enables training endpoints">Yes</span>';
    }
    if (trainsDisputed(privacy)) {
      return '<span class="flag flag-bad" title="Conflict: the OpenCode API reports no training, but the docs still describe a training opt-in. Treated as trains until the sources agree — verify before sending sensitive data.">Yes ⚠</span>';
    }
    return '<span class="flag flag-ok" title="OpenCode states this model does not train on requests">No</span>';
  }

  function trainsDisputed(privacy) {
    return Boolean(privacy) && !privacy.training && Boolean(privacy.notes && privacy.notes.training);
  }

  function displayRetentionLabel(privacy) {
    if (privacy.retentionLabel === 'Not ZDR') return 'No ZDR';
    if (privacy.retentionLabel === '0 days') return 'ZDR';
    return privacy.retentionLabel;
  }

  function retentionCell(row) {
    const privacy = row.privacy;
    if (!privacy.zdr && privacy.retentionDays === 0) {
      const raw = privacy.retentionRaw || '0 days';
      return `<span class="flag flag-bad" title="Conflict: the OpenCode API reports no ZDR, but the docs still list &quot;${escapeHtml(raw)}&quot;. Treated as no ZDR until the sources agree — verify before sending sensitive data.">No ZDR ⚠</span>`;
    }
    if (privacy.retentionDays === 0) {
      return '<span class="flag flag-ok" title="Zero data retention: requests are not stored or used for training">ZDR</span>';
    }
    if (privacy.retentionDays !== null) {
      const days = privacy.retentionDays;
      const warnShare = Math.round(Math.max(0, Math.min(100, 100 - ((days - 30) / 60) * 100)));
      return `<span class="flag flag-fade" style="--warn-share:${warnShare}%" title="${escapeHtml(privacy.retentionRaw || days + ' days')}">${days} days</span>`;
    }
    return '<span class="flag flag-bad" title="No zero-data-retention guarantee; no period published">No ZDR</span>';
  }

  function rowHtml(row, valueRank, maxValue, maxTokens) {
    const rank = valueRank.get(row.id);
    const val = planValue(row, state.plan);
    const value = val === null ? unratedSpan(row, 'value') : `<span class="value-num" title="${escapeHtml(valueTitle(row))}">${val.toFixed(1)}</span>`;
    const valueBar = val === null ? '' : `<span class="value-bar" aria-hidden="true"><i style="width:${Math.min(100, Math.max(3, Math.round((val / maxValue) * 100)))}%"></i></span>`;
    const quality = row.deggo && row.deggo.quality !== null
      ? `<div class="quality-cell">
          <span class="quality-num" title="${escapeHtml(qualityTitle(row))}">${row.deggo.quality.toFixed(1)}</span>
          <span class="quality-bar" aria-hidden="true"><i style="width:${Math.min(100, Math.max(3, Math.round((row.deggo.quality / MAX_QUALITY) * 100)))}%"></i></span>
        </div>`
      : unratedSpan(row, 'quality');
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
      <td class="col-allowance col-bar">${allowanceCell(row, maxTokens)}</td>
      <td class="col-allowance col-monthly">${monthlyCell(row)}</td>
      <td class="col-num col-context"><span class="num num-dim">${formatContext(row.context)}</span></td>
      <td class="col-flag">${trainCell(row)}</td>
      <td class="col-flag">${retentionCell(row)}</td>
    </tr>`;
  }

  function renderTable(rows, valueRank) {
    if (!rows.length) {
      els.rows.innerHTML = '<tr><td colspan="10"><div class="empty">No models match these filters. <button class="text-button" type="button" id="empty-reset">Reset filters</button></div></td></tr>';
      document.getElementById('empty-reset').addEventListener('click', reset);
      return;
    }
    const maxValue = maxValueForPlan(state.plan);
    const maxTokens = maxTokensForPlan(state.plan);
    els.rows.innerHTML = rows.map(row => rowHtml(row, valueRank, maxValue, maxTokens)).join('');
    document.querySelectorAll('#models thead th[data-sort]').forEach(th => {
      const active = th.dataset.sort === state.sort;
      th.setAttribute('aria-sort', active ? (state.dir === 'asc' ? 'ascending' : 'descending') : 'none');
    });
  }

  // -------------------------------------------------------------------------
  // Pareto frontier SVG chart
  // -------------------------------------------------------------------------

  function shortLabel(name) {
    return String(name || '')
      .replace(/\s+Contributor$/i, '')
      .replace(/\s+\d{4}$/, '');
  }

  function logTicks(minCost, maxCost) {
    const candidates = [0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50];
    return candidates.filter(v => v >= minCost && v <= maxCost);
  }

  function medianOf(nums) {
    const s = nums.slice().sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  function overlapArea(a, b) {
    const dx = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
    const dy = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
    return dx > 0 && dy > 0 ? dx * dy : 0;
  }

  function renderPareto(rows, analysis) {
    if (!els.paretoSection || !els.paretoStage) return;
    hideParetoTooltip();

    const { points, frontier, frontierIds, dominatedBy } = analysis;
    const isPlan = state.paretoMode === 'plan';
    const planLabel = planName(state.plan);
    const xLabel = isPlan
      ? `Estimated cost per task on ${planLabel} (USD, log scale)`
      : 'List cost per task before plan discount (USD, log scale)';

    if (!points.length) {
      els.paretoStage.innerHTML = '<div class="empty">No rated paid models to plot for these filters.</div>';
      return;
    }

    if (els.paretoNote) {
      els.paretoNote.textContent = isPlan
        ? `Further left means cheaper per task on your ${planLabel} plan (including Go’s monthly discount); higher means better deggo quality. Click any dot to open the model card.`
        : 'Further left means cheaper per task at API list price (before Go’s discounts, e.g. overflow); higher means better deggo quality. Click any dot to open the model card.';
    }

    const W = 920;
    const H = 470;
    const pad = { top: 28, right: 92, bottom: 52, left: 56 };
    const pw = W - pad.left - pad.right;
    const ph = H - pad.top - pad.bottom;

    const minRawC = Math.min(...points.map(p => p.cost));
    const maxRawC = Math.max(...points.map(p => p.cost));
    const logMin = Math.log10(minRawC * 0.6);
    const logMax = Math.log10(maxRawC * 1.65);
    const logSpan = Math.max(0.5, logMax - logMin);

    const minRawQ = Math.min(...points.map(p => p.quality));
    const maxRawQ = Math.max(...points.map(p => p.quality));
    const yMin = Math.max(0, Math.floor((minRawQ - 3) / 5) * 5);
    const yMax = Math.min(100, Math.ceil((maxRawQ + 3) / 5) * 5);
    const ySpan = Math.max(10, yMax - yMin);

    const xOf = cost => pad.left + ((Math.log10(cost) - logMin) / logSpan) * pw;
    const yOf = q => pad.top + ph - ((q - yMin) / ySpan) * ph;

    // Sweet-spot corner zone: better-than-median quality & cheaper-than-median cost,
    // clamped to a balanced top-left box so it stays clean even on narrow filter sets.
    const medX = xOf(medianOf(points.map(p => p.cost)));
    const medY = yOf(medianOf(points.map(p => p.quality)));
    const sweetW = Math.max(pw * 0.34, Math.min(pw * 0.52, medX - pad.left));
    const sweetH = Math.max(ph * 0.34, Math.min(ph * 0.52, medY - pad.top));
    const sweetSpotSvg = `<rect class="pareto-sweetspot" x="${pad.left}" y="${pad.top}" width="${sweetW.toFixed(1)}" height="${sweetH.toFixed(1)}" rx="6"/>`
      + `<text class="pareto-hint" x="${pad.left + 10}" y="${pad.top + 17}">↖ Smarter &amp; cheaper</text>`;

    // Grid & ticks
    const xTicks = logTicks(Math.pow(10, logMin), Math.pow(10, logMax));
    const yStep = ySpan > 35 ? 10 : 5;
    const yTicks = [];
    for (let y = Math.ceil(yMin / yStep) * yStep; y <= yMax; y += yStep) yTicks.push(y);

    const gridSvg = [
      ...xTicks.map(t => {
        const x = xOf(t).toFixed(1);
        return `<line class="pareto-grid" x1="${x}" y1="${pad.top}" x2="${x}" y2="${pad.top + ph}"/>`
          + `<text class="pareto-tick" x="${x}" y="${pad.top + ph + 18}" text-anchor="middle">${escapeHtml(formatTickCost(t))}</text>`;
      }),
      ...yTicks.map(t => {
        const y = yOf(t).toFixed(1);
        return `<line class="pareto-grid" x1="${pad.left}" y1="${y}" x2="${pad.left + pw}" y2="${y}"/>`
          + `<text class="pareto-tick" x="${pad.left - 10}" y="${(Number(y) + 4).toFixed(1)}" text-anchor="end">${t}</text>`;
      })
    ].join('');

    // Single clean solid polyline connecting frontier models
    let frontierSvg = '';
    if (frontier.length >= 2) {
      const poly = frontier.map(p => `${xOf(p.cost).toFixed(1)},${yOf(p.quality).toFixed(1)}`).join(' ');
      frontierSvg = `<polyline class="pareto-line" points="${poly}"/>`;
    }

    // Label EVERY plotted dot (frontier points placed first for cleanest spots).
    const toLabel = [
      ...frontier,
      ...points
        .filter(p => !frontierIds.has(p.row.id))
        .sort((a, b) => b.quality - a.quality || a.cost - b.cost)
    ];
    const placed = [];
    const labelSvg = [];
    const leaderSvg = [];

    // Reserve dot disks + corner hint box so labels steer around them.
    placed.push({ x1: pad.left + 4, y1: pad.top + 4, x2: pad.left + 150, y2: pad.top + 24 });
    for (const p of points) {
      const cx = xOf(p.cost);
      const cy = yOf(p.quality);
      placed.push({ x1: cx - 7, y1: cy - 7, x2: cx + 7, y2: cy + 7 });
    }

    const offsetsFor = (cx, cy, w, dist) => [
      { x: cx + dist, y: cy + 3.5, anchor: 'start', lx: cx + dist - 2, ly: cy, box: { x1: cx + dist - 1, y1: cy - 7.5, x2: cx + dist + w, y2: cy + 6.5 } },
      { x: cx + dist, y: cy - dist * 0.65, anchor: 'start', lx: cx + dist - 2, ly: cy - dist * 0.65 - 3, box: { x1: cx + dist - 1, y1: cy - dist * 0.65 - 11, x2: cx + dist + w, y2: cy - dist * 0.65 + 3 } },
      { x: cx + dist, y: cy + dist * 0.85 + 6, anchor: 'start', lx: cx + dist - 2, ly: cy + dist * 0.85 + 2, box: { x1: cx + dist - 1, y1: cy + dist * 0.85 - 5, x2: cx + dist + w, y2: cy + dist * 0.85 + 9 } },
      { x: cx - dist, y: cy + 3.5, anchor: 'end', lx: cx - dist + 2, ly: cy, box: { x1: cx - dist - w, y1: cy - 7.5, x2: cx - dist + 1, y2: cy + 6.5 } },
      { x: cx - dist, y: cy - dist * 0.65, anchor: 'end', lx: cx - dist + 2, ly: cy - dist * 0.65 - 3, box: { x1: cx - dist - w, y1: cy - dist * 0.65 - 11, x2: cx - dist + 1, y2: cy - dist * 0.65 + 3 } },
      { x: cx - dist, y: cy + dist * 0.85 + 6, anchor: 'end', lx: cx - dist + 2, ly: cy + dist * 0.85 + 2, box: { x1: cx - dist - w, y1: cy + dist * 0.85 - 5, x2: cx - dist + 1, y2: cy + dist * 0.85 + 9 } },
      { x: cx, y: cy - dist - 2, anchor: 'middle', lx: cx, ly: cy - dist, box: { x1: cx - w / 2, y1: cy - dist - 13, x2: cx + w / 2, y2: cy - dist + 1 } },
      { x: cx, y: cy + dist + 11, anchor: 'middle', lx: cx, ly: cy + dist + 1, box: { x1: cx - w / 2, y1: cy + dist, x2: cx + w / 2, y2: cy + dist + 14 } }
    ];

    for (const p of toLabel) {
      const cx = xOf(p.cost);
      const cy = yOf(p.quality);
      const text = shortLabel(p.row.name);
      const isF = frontierIds.has(p.row.id);
      const w = text.length * (isF ? 6.4 : 6.0) + 4;

      const rings = [10, 22, 36];
      let chosen = null;
      let bestFallback = null;
      let bestScore = Infinity;

      for (const dist of rings) {
        for (const c of offsetsFor(cx, cy, w, dist)) {
          const inBounds = c.box.x1 >= pad.left + 2 && c.box.x2 <= W - 6 && c.box.y1 >= 6 && c.box.y2 <= pad.top + ph - 2;
          let pen = inBounds ? 0 : 10000;
          for (const b of placed) pen += overlapArea(b, c.box);
          if (pen === 0) {
            chosen = { ...c, dist };
            break;
          }
          const score = pen + dist * 1.5;
          if (score < bestScore) {
            bestScore = score;
            bestFallback = { ...c, dist };
          }
        }
        if (chosen) break;
      }

      const final = chosen || bestFallback;
      if (final) {
        placed.push(final.box);
        if (final.dist > 14) {
          leaderSvg.push(`<line class="pareto-leader" x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${final.lx.toFixed(1)}" y2="${final.ly.toFixed(1)}"/>`);
        }
        labelSvg.push(`<text class="pareto-label${isF ? ' is-frontier' : ''}" x="${final.x.toFixed(1)}" y="${final.y.toFixed(1)}" text-anchor="${final.anchor}">${escapeHtml(text)}</text>`);
      }
    }

    const orderedPoints = [
      ...points.filter(p => !frontierIds.has(p.row.id)),
      ...points.filter(p => frontierIds.has(p.row.id))
    ];
    const dotsSvg = orderedPoints.map(p => {
      const cx = xOf(p.cost).toFixed(1);
      const cy = yOf(p.quality).toFixed(1);
      const isF = frontierIds.has(p.row.id);
      const r = isF ? 6.5 : 4.8;
      const aria = `${p.row.name}: deggo Quality ${p.quality.toFixed(1)}, ${formatCostPerTask(p.cost)} per task${isF ? ', Pareto frontier' : ''}`;
      return `<g class="pareto-dot${isF ? ' is-frontier' : ''}" data-id="${escapeHtml(p.row.id)}" tabindex="0" role="button" aria-label="${escapeHtml(aria)}">`
        + `<circle cx="${cx}" cy="${cy}" r="${r}"/>`
        + `</g>`;
    }).join('');

    const frontierNames = frontier.map(p => shortLabel(p.row.name)).join(', ');
    els.paretoStage.innerHTML = `<svg class="pareto-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(`Pareto chart of deggo Quality versus cost per task (${frontier.length} frontier models: ${frontierNames})`)}">`
      + gridSvg
      + sweetSpotSvg
      + `<line class="pareto-axis" x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${pad.top + ph}"/>`
      + `<line class="pareto-axis" x1="${pad.left}" y1="${pad.top + ph}" x2="${pad.left + pw}" y2="${pad.top + ph}"/>`
      + `<text class="pareto-axis-label" x="${(pad.left + pw / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle">${escapeHtml(xLabel)}</text>`
      + `<text class="pareto-axis-label" x="16" y="${(pad.top + ph / 2).toFixed(1)}" text-anchor="middle" transform="rotate(-90 16 ${(pad.top + ph / 2).toFixed(1)})">deggo Quality</text>`
      + frontierSvg
      + leaderSvg.join('')
      + dotsSvg
      + labelSvg.join('')
      + '</svg>';

    // Bind tooltip + click on SVG points.
    const byId = new Map(points.map(p => [p.row.id, p]));
    els.paretoStage.querySelectorAll('.pareto-dot').forEach(dot => {
      const point = byId.get(dot.dataset.id);
      if (!point) return;
      const show = () => showParetoTooltip(dot, point, frontierIds.has(point.row.id), dominatedBy.get(point.row.id));
      dot.addEventListener('mouseenter', show);
      dot.addEventListener('focus', show);
      dot.addEventListener('mouseleave', hideParetoTooltip);
      dot.addEventListener('blur', hideParetoTooltip);
      dot.addEventListener('click', () => openDetail(point.row.id));
      dot.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          openDetail(point.row.id);
        }
      });
    });
  }

  function showParetoTooltip(dot, point, isFrontier, dominators) {
    if (!els.paretoTooltip || !els.paretoCard) return;
    const row = point.row;
    const a = row.allowance[state.plan];
    const isPlan = state.paretoMode === 'plan';
    const costLine = isPlan
      ? `${formatCostPerTask(point.cost)}/task on ${planName(state.plan)}${a && a.discount ? ` (${formatDiscount(a.discount)} off ${formatCostPerTask(row.goCostPerTask)})` : ''}`
      : `${formatCostPerTask(point.cost)}/task list price${a && a.effectiveCostPerTask !== null ? ` (${formatCostPerTask(a.effectiveCostPerTask)} on ${planName(state.plan)})` : ''}`;
    const statusLine = isFrontier
      ? '<div class="pt-status">★ Pareto frontier — undominated</div>'
      : `<div class="pt-status is-dom">Dominated by ${escapeHtml((dominators || []).slice(0, 2).join(', '))}</div>`;

    els.paretoTooltip.innerHTML = `<strong>${escapeHtml(row.name)}</strong>`
      + `<div class="pt-meta">Quality ${point.quality.toFixed(1)} · Go Value ${point.value === null ? '—' : point.value.toFixed(1)}</div>`
      + `<div class="pt-meta">${escapeHtml(costLine)}</div>`
      + statusLine
      + '<div class="pt-cta">Click for full details</div>';

    els.paretoTooltip.hidden = false;
    const cardRect = els.paretoCard.getBoundingClientRect();
    const dotRect = dot.getBoundingClientRect();
    const tipRect = els.paretoTooltip.getBoundingClientRect();
    let left = dotRect.left - cardRect.left + dotRect.width / 2 + 12;
    let top = dotRect.top - cardRect.top - tipRect.height / 2;
    if (left + tipRect.width > cardRect.width - 8) {
      left = dotRect.left - cardRect.left - tipRect.width - 12;
    }
    left = Math.max(8, Math.min(left, cardRect.width - tipRect.width - 8));
    top = Math.max(8, Math.min(top, cardRect.height - tipRect.height - 8));
    els.paretoTooltip.style.left = left + 'px';
    els.paretoTooltip.style.top = top + 'px';
  }

  function hideParetoTooltip() {
    if (els.paretoTooltip) els.paretoTooltip.hidden = true;
  }

  // -------------------------------------------------------------------------
  // Free & Other tables
  // -------------------------------------------------------------------------

  function freeUsageCell(row) {
    const plan = row.allowance[state.plan];
    const unlimited = Boolean(plan && plan.unlimited);
    const noCap = !plan || plan.monthly === null;
    if (noCap && (unlimited || row.free)) {
      return '<div class="allow-cell"><span class="num" title="Free — no token cap and no monthly cap on this plan">∞</span></div>';
    }
    const tok = plan && plan.estTokens5h !== null ? formatTokens(plan.estTokens5h) + ' / 5h' : (unlimited ? '∞' : '—');
    const mon = noCap ? '∞' : formatMoney(plan.monthly);
    return `<div class="allow-cell"><span class="num" title="Est. tokens per 5 hours · monthly cap">${escapeHtml(tok)} · ${escapeHtml(mon)}</span></div>`;
  }

  function freeRowHtml(row) {
    const quality = row.deggo && row.deggo.quality !== null
      ? `<div class="quality-cell">
          <span class="quality-num" title="${escapeHtml(qualityTitle(row))}">${row.deggo.quality.toFixed(1)}</span>
          <span class="quality-bar" aria-hidden="true"><i style="width:${Math.min(100, Math.max(3, Math.round((row.deggo.quality / MAX_QUALITY) * 100)))}%"></i></span>
        </div>`
      : unratedSpan(row, 'quality');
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
    if (!DATA.sources.catalog) missing.push('<strong>OpenCode catalog</strong> could not be refreshed — everything below is the last good snapshot.');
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
    els.boardMeta.innerHTML = `<a href="https://opencode.ai/console/go" target="_blank" rel="noopener noreferrer" title="OpenCode catalog, prices, monthly limits and retention docs pulled at this time (${openCodeUtc})">OpenCode</a> info ${openCodeTime} · <span title="deggo's own last score update (${deggoUtc})"><a href="https://models.deggo.fyi/" target="_blank" rel="noopener noreferrer">deggo quality</a> ${deggoTime}</span>`;
  }

  function render() {
    const valueRank = valueRankForPlan(state.plan);
    const rows = visibleRows(valueRank);
    const chartPareto = paretoAnalysis(rows, state.plan, state.paretoMode);
    renderTable(rows, valueRank);
    renderPareto(rows, chartPareto);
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

  function crossChecksHtml(row) {
    const cc = row.deggo && row.deggo.crossChecks;
    if (!cc) return '';
    const items = [];
    if (cc.cursorBench) {
      const label = 'CursorBench' + (cc.cursorBench.version ? ' ' + cc.cursorBench.version : '');
      const val = cc.cursorBench.score.toFixed(1) + '%';
      const src = cc.cursorBench.sourceUrl
        ? ` · <a href="${escapeHtml(cc.cursorBench.sourceUrl)}" target="_blank" rel="noopener noreferrer">Cursor</a>`
        : ' · Cursor';
      items.push([label, `${val}${src}`]);
    }
    if (cc.deepSwe) {
      const label = 'DeepSWE' + (cc.deepSwe.version ? ' ' + cc.deepSwe.version : '');
      const bits = [cc.deepSwe.passAt1.toFixed(1) + '% pass@1'];
      if (cc.deepSwe.meanCostUsd !== null) bits.push('$' + cc.deepSwe.meanCostUsd.toFixed(2) + '/attempt');
      if (cc.deepSwe.meanAgentSteps !== null) bits.push(cc.deepSwe.meanAgentSteps + ' avg steps');
      const src = cc.deepSwe.sourceUrl
        ? ` · <a href="${escapeHtml(cc.deepSwe.sourceUrl)}" target="_blank" rel="noopener noreferrer">Datacurve</a>`
        : ' · Datacurve';
      items.push([label, `${escapeHtml(bits.join(' · '))}${src}`]);
    }
    if (cc.epochEci) {
      const bits = [cc.epochEci.score.toFixed(1)];
      if (cc.epochEci.percentile !== null) bits.push(`${cc.epochEci.percentile}th pct`);
      const src = cc.epochEci.sourceUrl
        ? ` · <a href="${escapeHtml(cc.epochEci.sourceUrl)}" target="_blank" rel="noopener noreferrer">Epoch AI (CC BY 4.0)</a>`
        : ' · Epoch AI (CC BY 4.0)';
      items.push(['Epoch ECI', `${escapeHtml(bits.join(' · '))}${src}`]);
    }
    if (!items.length) return '';
    return `<h3 class="crosscheck-head">Independent cross-checks (reference only, via deggo)</h3>${kv(items)}`;
  }

  function scoreTab(row) {
    const plan = PLAN_BY_ID.get(state.plan) || PLANS[0];
    const a = row.allowance[plan.id] || {};
    const q = row.deggo && row.deggo.quality !== null ? row.deggo.quality.toFixed(1) : null;
    const val = planValue(row, plan.id);
    const valueText = val === null ? '—' : val.toFixed(1);
    const deggoValue = row.deggo && row.deggo.value !== null ? row.deggo.value.toFixed(1) : '—';
    const effCostText = row.free
      ? '$0'
      : (a.effectiveCostPerTask !== null && a.effectiveCostPerTask !== undefined ? formatCostPerTask(a.effectiveCostPerTask) : '—');
    const effSub = row.free
      ? 'free promo'
      : (row.goCostPerTask !== null && a.discount
        ? `${formatCostPerTask(row.goCostPerTask)} list · ${formatDiscount(a.discount)} discount`
        : 'deggo task cost');

    let formula;
    if (row.free) {
      formula = [
        'list price      = $0 (free limited-time promo)',
        'affordability   = 1.000',
        `Go Value        = ${q === null ? '—' : q} × 1.000 = ${valueText}  (reference only, not ranked)`
      ].join('\n');
    } else if (row.deggo && row.goCostPerTask !== null && a.monthly) {
      const rawCpt = row.deggo.costPerTask !== null ? row.deggo.costPerTask.toFixed(3) : '—';
      const scale = row.deggo.priceScale !== null ? row.deggo.priceScale : 1;
      const scaleNote = Math.abs(scale - 1) > 0.005 ? ` × ${scale.toFixed(3)} Go price ratio = $${row.goCostPerTask.toFixed(3)}` : '';
      const eff = a.effectiveCostPerTask.toFixed(3);
      const aff = a.affordability !== null ? a.affordability.toFixed(3) : '—';
      formula = [
        `task cost       = $${rawCpt}${scaleNote}`,
        `effectiveCost   = $${row.goCostPerTask.toFixed(3)} × ($${plan.price} / $${a.monthly}) = $${eff} / task  (${formatDiscount(a.discount)} ${plan.name} discount)`,
        `affordability   = 1 / (1 + log10(1 + ${eff}×8) × 0.45) = ${aff}`,
        `Go Value (${plan.name}) = ${q === null ? '—' : q} × ${aff} = ${valueText}`
      ].join('\n');
    } else if (row.deggo && row.deggo.quality === null) {
      const ctx = unratedContext(row, 'quality');
      formula = `${ctx.heading}: ${ctx.detailFull}`;
    } else if (row.deggo && row.goCostPerTask === null) {
      formula = 'deggo rates Quality, but publishes no task cost for this model yet — Go Value is unavailable.';
    } else {
      formula = 'No deggo quality score or task cost available for this model.';
    }

    let unratedBanner = '';
    if (!row.deggo) {
      unratedBanner = '<div class="note warn">No deggo quality score is available for this model. It stays visible and unrated; nothing is imputed. <a href="methodology.html#unrated">Why</a>.</div>';
    } else if (row.deggo.quality === null) {
      const ctx = unratedContext(row, 'quality');
      const prev = row.deggo.previousScore && typeof row.deggo.previousScore.quality === 'number'
        ? row.deggo.previousScore
        : null;
      const prevLine = prev
        ? `<br><strong>Previous score (reference only):</strong> <code>${prev.quality.toFixed(1)}</code> (${escapeHtml(prev.aaIndexVersion ? 'AA v' + prev.aaIndexVersion : 'prior index')}${prev.observedAt ? ', cached ' + escapeHtml(formatDate(prev.observedAt)) : ''}) — excluded from the current Go Value ranking and Pareto frontier so all ranked models stay on the same benchmark suite.`
        : '';
      unratedBanner = `<div class="note warn"><strong>${escapeHtml(ctx.heading)}:</strong> ${escapeHtml(ctx.detailFull)}${prevLine} <a href="methodology.html#unrated">Why</a>.</div>`;
    }

    const anchorRows = row.deggo
      ? [
          ['deggo slug', escapeHtml(row.deggo.slug)],
          ['Variant', row.deggo.variant ? escapeHtml(row.deggo.variant) : 'base row'],
          ['Matched by', escapeHtml(row.deggo.matchedBy)],
          ['deggo task cost (Go list)', row.goCostPerTask === null ? '—' : formatCostPerTask(row.goCostPerTask) + ' / task'],
          ['deggo Value (token-price ref)', deggoValue],
          ['Scores updated', escapeHtml(formatTimestamp(DATA.scoring.deggoUpdatedAt))]
        ]
      : [];

    return `
      <div class="score-grid">
        <div class="score-card"><dt>Quality</dt><dd>${q === null ? '—' : q}<small><a href="https://models.deggo.fyi/" target="_blank" rel="noopener noreferrer">deggo ${escapeHtml(DATA.scoring.qualityVersion || '')}</a></small></dd></div>
        <div class="score-card"><dt>Go Value</dt><dd>${valueText}<small>${row.free ? 'reference only, not ranked' : `on ${escapeHtml(plan.name)} (${escapeHtml(priceLabel(plan))})`}</small></dd></div>
        <div class="score-card"><dt>Eff. cost / task</dt><dd>${effCostText}<small>${escapeHtml(effSub)}</small></dd></div>
      </div>
      ${row.free ? '<div class="note warn">Free promo: $0 list price, excluded from the paid ranking. A $0 price makes per-dollar comparison meaningless against paid models, so it carries no rank.<br>Free models can disappear without notice and usually require training opt-in.</div>' : ''}
      ${unratedBanner}
      ${row.deggo ? kv(anchorRows) : ''}
      <div class="formula">${escapeHtml(formula)}</div>
      ${crossChecksHtml(row)}
      <p class="note">Go Value pairs the <a href="https://models.deggo.fyi/" target="_blank" rel="noopener noreferrer">deggo quality score</a> with deggo’s published task cost, scaled by your selected plan’s real discount (<code>plan price ÷ monthly limit</code>). Switching between Go, Go Plus and Go Teams updates this score because OpenCode’s allowance multipliers vary by plan.</p>
    `;
  }

  function limitsTab(row) {
    const rows = PLANS.map(plan => {
      const allowance = row.allowance[plan.id];
      const active = plan.id === state.plan;
      return `<tr data-plan-active="${active}">
        <td>${escapeHtml(plan.name)}${active ? ' ·' : ''}</td>
        <td>${allowance.monthly === null ? '∞' : formatMoney(allowance.monthly)}</td>
        <td>${allowance.discount === null ? '—' : formatDiscount(allowance.discount)}</td>
        <td>${allowance.estTokens5h === null ? (allowance.unlimited ? '∞' : '—') : formatTokens(allowance.estTokens5h)}</td>
        <td>${allowance.estTokensMonth === null ? (allowance.unlimited ? '∞' : '—') : formatTokens(allowance.estTokensMonth)}</td>
        <td>${allowance.effectiveCostPerTask === null ? '—' : formatCostPerTask(allowance.effectiveCostPerTask)}</td>
        <td>${allowance.value === null ? '—' : allowance.value.toFixed(1)}</td>
      </tr>`;
    }).join('');

    const current = row.allowance[state.plan];
    return `
      <div class="plan-table-scroll">
      <table class="plan-table">
        <thead><tr><th>Plan</th><th>Monthly $</th><th>Discount</th><th>Est. tok / 5h</th><th>≈ tok / mo</th><th>Eff. $/task</th><th>Go Value</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      </div>
      ${kv([
        ['5-hour window', '20% of the monthly allowance. Starts with your first request and lasts five hours.'],
        ['Weekly cap', '50% of the monthly allowance. Resets Monday 00:00 UTC.'],
        ['Shared allowance', 'Yes. Every paid model draws from the same 0–100% meter; $1 of list usage consumes (1 ÷ monthly $) of your pool.'],
        ['Monthly reset', 'When a new paid period starts.'],
        ['Current selection', `${escapeHtml(planName(state.plan))} · ${current && current.estTokensMonth !== null ? '~' + formatTokens(current.estTokensMonth) + ' estimated coding tokens per month' : (current && current.unlimited ? 'uncapped' : 'no token estimate')}`]
      ])}
      <p class="note"><strong>Est. tokens / 5h</strong> is computed directly from OpenCode’s public API prices and monthly USD cap using an empirical 2026 coding-agent mix (<strong>93% cache read, 5% cache write, 1% fresh input, 1% output</strong>) — including cache-write fees, with no scraping of OpenCode’s console page.</p>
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
        ['Cache read', pricing.cacheRead === null ? 'not published (input price used in blend)' : '$' + formatPrice(pricing.cacheRead) + ' / 1M tokens'],
        ['Cache write', pricing.cacheWrite === null ? 'not published (input price used in blend)' : '$' + formatPrice(pricing.cacheWrite) + ' / 1M tokens'],
        ['Cache write tiers', tiers],
        ['Coding-agent blend', row.blended === null ? '—' : '$' + formatPrice(row.blended) + ' / 1M tokens (93% read · 5% write · 1% in · 1% out)'],
        ['Go list cost / task', row.goCostPerTask === null ? '—' : formatCostPerTask(row.goCostPerTask) + ' / task (via deggo)'],
        ['Currency', 'USD, list price. Subscription discounts are applied via each model’s monthly USD cap.']
      ])}
      ${multiplierNote}
      <p class="note">These are the list token prices OpenCode publishes in the Go API. Your actual subscription cost per token is lower by each plan’s <code>monthly $ ÷ plan price</code> multiplier (see the <strong>Limits</strong> tab).</p>
    `;
  }

  function privacyTab(row) {
    const privacy = row.privacy;
    const note = privacy.notes;
    const parts = [];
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

  function renderAnchored(anchorEl) {
    const anchor = anchorEl && anchorEl.closest ? (anchorEl.closest('#pareto') || anchorEl) : null;
    const beforeTop = anchor ? anchor.getBoundingClientRect().top : null;
    render();
    if (anchor && beforeTop !== null) {
      const delta = anchor.getBoundingClientRect().top - beforeTop;
      if (Math.abs(delta) > 0.5) window.scrollBy(0, delta);
    }
  }

  function reset(anchorEl) {
    Object.assign(state, DEFAULTS);
    renderAnchored(anchorEl);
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

    if (els.paretoMode) {
      els.paretoMode.addEventListener('click', event => {
        const button = event.target.closest('button[data-pareto-mode]');
        if (!button) return;
        const mode = button.dataset.paretoMode;
        if (mode !== 'plan' && mode !== 'list') return;
        state.paretoMode = mode;
        renderAnchored(button);
      });
    }

    filterControls('q').forEach(el => el.addEventListener('input', () => { state.q = el.value.trim(); renderAnchored(el); }));
    for (const key of ['train', 'ret', 'region', 'ctx', 'input']) {
      filterControls(key).forEach(el => el.addEventListener('change', () => { state[key] = el.value; renderAnchored(el); }));
    }
    document.querySelectorAll('[data-action="reset"]').forEach(el => el.addEventListener('click', () => reset(el)));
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
      hideUnratedTooltip();
      const row = event.target.closest('tr[data-id]');
      if (row) openDetail(row.dataset.id);
    });
    const bindUnratedTips = tbody => {
      if (!tbody) return;
      tbody.addEventListener('pointerover', event => {
        const tip = event.target.closest('.is-unrated-tip');
        if (tip) showUnratedTooltip(tip);
      });
      tbody.addEventListener('pointerout', event => {
        const tip = event.target.closest('.is-unrated-tip');
        if (tip) hideUnratedTooltip();
      });
    };
    bindUnratedTips(els.rows);
    bindUnratedTips(els.freeRows);
    window.addEventListener('scroll', hideUnratedTooltip, { passive: true });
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
