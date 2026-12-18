#!/usr/bin/env node
// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
'use strict';

// Prerenders the default board view (plan Go, no filters, value-desc sort)
// into index.html as static markup between PRERENDER markers, so crawlers
// and no-JS readers see real model rows instead of empty <tbody> elements.
//
// The markup mirrors app.js rowHtml/freeRowHtml/renderOther/renderMeta for
// the default state only. app.js overwrites every prerendered block on init
// (innerHTML), so interactive users always get the live board; the static
// copy is progressive enhancement, never a second source of truth.
//
// Hermetic: reads data.json + index.html, no network.
//   node scripts/prerender.js          rebuild index.html from data.json
//   node scripts/prerender.js --check  exit 1 when index.html is stale
// update_data.js calls prerender() after writing the snapshot, and the
// Validate workflow fails when the committed index.html is out of sync.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA_JSON = path.join(ROOT, 'data.json');
const INDEX_HTML = path.join(ROOT, 'index.html');

const PLAN = 'go'; // default plan (app.js DEFAULTS.plan)
const FREE_OPEN = '<section class="free-models" id="free-models" aria-labelledby="free-title">';

// ---------------------------------------------------------------------------
// Formatting: ports of the app.js helpers, kept behavior-identical.
// ---------------------------------------------------------------------------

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

function formatMoney(value) {
  if (value === null || value === undefined) return '∞';
  return '$' + formatInt(value);
}

function formatCostPerTask(value) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  if (value === 0) return '$0';
  if (value < 0.01) return '$' + value.toFixed(3);
  if (value < 0.1) return '$' + value.toFixed(3);
  if (value < 1) return '$' + value.toFixed(2);
  return '$' + value.toFixed(2);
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

function formatTimestamp(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return value;
  return date.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
}

function unratedTitle(row, kind) {
  const dg = row.deggo;
  if (kind === 'value' && dg && dg.quality !== null && row.goCostPerTask === null) {
    return 'No task cost published — deggo rates Quality, but does not publish a benchmark task cost yet.';
  }
  if (!dg) return 'Not yet listed on deggo — no matching benchmark entry exists for this release yet.';
  const aaVer = dg.aaIndexVersion ? 'AA v' + dg.aaIndexVersion : 'the current AA index';
  const prev = dg.previousScore && typeof dg.previousScore.quality === 'number' ? dg.previousScore : null;
  const heading = prev
    ? `Temporarily unrated${dg.aaIndexVersion ? ' (AA v' + dg.aaIndexVersion + ')' : ''}`
    : 'Awaiting deggo benchmark score';
  const missing = Array.isArray(dg.missingBenchmarks) ? dg.missingBenchmarks : [];
  const rel = dg.missingReliability ? ' and factual reliability data' : '';
  const detail = missing.length
    ? `Matched to ${dg.slug}, awaiting ${missing.length <= 3 ? missing.join(', ') : missing.length + ' required benchmarks'}${rel} for ${aaVer}.`
    : dg.missingReliability
      ? `Matched to ${dg.slug}, awaiting factual reliability data on deggo.`
      : `Matched to ${dg.slug}, awaiting a published deggo quality score.`;
  const cached = prev
    ? `Previous score: ${prev.quality.toFixed(1)} (${prev.aaIndexVersion ? 'AA v' + prev.aaIndexVersion : 'prior index'}) — excluded from current ranking.`
    : null;
  return [heading, detail, cached].filter(Boolean).join(' · ');
}

function qualityTitle(row) {
  if (!row.deggo || row.deggo.quality === null) return unratedTitle(row, 'quality');
  const parts = ['deggo Quality', row.deggo.quality.toFixed(1)];
  if (row.deggo.variant) parts.push('variant: ' + row.deggo.variant);
  parts.push('anchor: ' + row.deggo.slug);
  return parts.join(' · ');
}

function planValue(row, planId) {
  const a = row.allowance && row.allowance[planId];
  if (a && typeof a.value === 'number') return a.value;
  return typeof row.value === 'number' ? row.value : null;
}

function paretoFrontierIds(rows, planId) {
  const pts = rows.filter(r => {
    const a = r.allowance && r.allowance[planId];
    return r.deggo && r.deggo.quality !== null && a && a.effectiveCostPerTask !== null && a.effectiveCostPerTask > 0;
  });
  const ids = new Set();
  for (const a of pts) {
    const aq = a.deggo.quality;
    const ac = a.allowance[planId].effectiveCostPerTask;
    const dominated = pts.some(b => {
      if (b === a) return false;
      const bq = b.deggo.quality;
      const bc = b.allowance[planId].effectiveCostPerTask;
      return bq >= aq && bc <= ac && (bq > aq || bc < ac);
    });
    if (!dominated) ids.add(a.id);
  }
  return ids;
}

// ---------------------------------------------------------------------------
// Row markup: same structure as app.js for the default state.
// ---------------------------------------------------------------------------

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

function barClass(planId) {
  if (planId === 'go') return 'allow-go';
  if (planId === 'go-plus') return 'allow-plus';
  return 'allow-other';
}

function allowanceCell(row, maxTokens) {
  const plan = row.allowance[PLAN];
  const max = maxTokens || 1;
  if (!plan || plan.estTokens5h === null) {
    if (plan && plan.unlimited) {
      return '<div class="allow-cell"><span class="allow-num" title="No usage cap on this plan">∞</span></div>';
    }
    return '<div class="allow-cell"><span class="allow-num num-null" title="Token allowance unavailable">—</span></div>';
  }
  const width = Math.max(2, Math.round((plan.estTokens5h / max) * 100));
  const formatted = formatTokens(plan.estTokens5h);
  return `<div class="allow-cell">\n      <span class="allow-num" title="Go: ~${formatted} coding-agent tokens per 5 hours (93% cache read, 5% cache write, 1% input, 1% output)">${formatted}</span>\n      <span class="allow-bar ${barClass(PLAN)}" aria-hidden="true"><i style="width:${width}%"></i></span>\n    </div>`;
}

function monthlyCell(row) {
  const plan = row.allowance[PLAN];
  if (!plan || plan.monthly === null) {
    return '<div class="allow-cell"><span class="num" title="No monthly cap">∞</span></div>';
  }
  const disc = plan.discount ? ` (${Number(plan.discount.toFixed(1))}× Go discount vs list price)` : '';
  return `<div class="allow-cell">\n      <span class="num" title="USD of included list-price usage per month${disc}">${formatMoney(plan.monthly)}</span>\n    </div>`;
}

function trainCell(row) {
  const privacy = row.privacy;
  if (privacy.training) {
    return '<span class="flag flag-bad" title="Trains on requests; blocked by default until a workspace owner enables training endpoints">Yes</span>';
  }
  if (privacy.notes && privacy.notes.training) {
    // Docs still describe a training opt-in (e.g. Contributor terms) while the
    // API flag says otherwise. Fail closed: warn instead of a green "No".
    return '<span class="flag flag-bad" title="Conflict: the OpenCode API reports no training, but the docs still describe a training opt-in. Treated as trains until the sources agree — verify before sending sensitive data.">Yes ⚠</span>';
  }
  return '<span class="flag flag-ok" title="OpenCode states this model does not train on requests">No</span>';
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

function valueTitle(row) {
  const a = row.allowance && row.allowance[PLAN];
  const val = planValue(row, PLAN);
  if (val === null || !a) return unratedTitle(row, 'value');
  const eff = a.effectiveCostPerTask !== null ? formatCostPerTask(a.effectiveCostPerTask) + '/task on Go' : '';
  const list = row.goCostPerTask !== null ? formatCostPerTask(row.goCostPerTask) + ' list' : '';
  const disc = a.discount ? `${Number(a.discount.toFixed(1))}× discount` : '';
  return ['Go Value ' + val.toFixed(1), eff, list && disc ? `(${list}, ${disc})` : list].filter(Boolean).join(' · ');
}

function rowHtml(row, valueRank, maxValue, maxQuality, maxTokens) {
  const rank = valueRank.get(row.id);
  const val = planValue(row, PLAN);
  const value = val === null ? `<span class="num num-null is-unrated-tip" title="${escapeHtml(unratedTitle(row, 'value'))}">—</span>` : `<span class="value-num" title="${escapeHtml(valueTitle(row))}">${val.toFixed(1)}</span>`;
  const valueBar = val === null ? '' : `<span class="value-bar" aria-hidden="true"><i style="width:${Math.min(100, Math.max(3, Math.round((val / maxValue) * 100)))}%"></i></span>`;
  const quality = row.deggo && row.deggo.quality !== null
    ? `<div class="quality-cell">\n          <span class="quality-num" title="${escapeHtml(qualityTitle(row))}">${row.deggo.quality.toFixed(1)}</span>\n          <span class="quality-bar" aria-hidden="true"><i style="width:${Math.min(100, Math.max(3, Math.round((row.deggo.quality / maxQuality) * 100)))}%"></i></span>\n        </div>`
    : `<span class="num num-null is-unrated-tip" title="${escapeHtml(unratedTitle(row, 'quality'))}">—</span>`;
  return `<tr class="row" data-id="${escapeHtml(row.id)}" tabindex="0">\n      <td class="col-rank">${rank || '—'}</td>\n      <td class="col-model">\n        <div class="model-cell">\n          <span class="model-name">${escapeHtml(row.name)}${chips(row)}</span>\n          <span class="model-sub">${escapeHtml(row.creator)} · ${formatContext(row.context)} context</span>\n        </div>\n      </td>\n      <td class="col-region">${regionChip(row)}</td>\n      <td class="col-value col-bar"><div class="value-cell">${value}${valueBar}</div></td>\n      <td class="col-num col-bar">${quality}</td>\n      <td class="col-allowance col-bar">${allowanceCell(row, maxTokens)}</td>\n      <td class="col-allowance col-monthly">${monthlyCell(row)}</td>\n      <td class="col-num col-context"><span class="num num-dim">${formatContext(row.context)}</span></td>\n      <td class="col-flag">${trainCell(row)}</td>\n      <td class="col-flag">${retentionCell(row)}</td>\n    </tr>`;
}

function freeUsageCell(row) {
  const plan = row.allowance[PLAN];
  const unlimited = Boolean(plan && plan.unlimited);
  const noCap = !plan || plan.monthly === null;
  if (noCap && (unlimited || row.free)) {
    return '<div class="allow-cell"><span class="num" title="Free — no token cap and no monthly cap on this plan">∞</span></div>';
  }
  const tok = plan && plan.estTokens5h !== null ? formatTokens(plan.estTokens5h) + ' / 5h' : (unlimited ? '∞' : '—');
  const mon = noCap ? '∞' : formatMoney(plan.monthly);
  return `<div class="allow-cell"><span class="num" title="Est. tokens per 5 hours · monthly cap">${escapeHtml(tok)} · ${escapeHtml(mon)}</span></div>`;
}

function freeRowHtml(row, maxQuality) {
  const quality = row.deggo && row.deggo.quality !== null
    ? `<div class="quality-cell">\n          <span class="quality-num" title="${escapeHtml(qualityTitle(row))}">${row.deggo.quality.toFixed(1)}</span>\n          <span class="quality-bar" aria-hidden="true"><i style="width:${Math.min(100, Math.max(3, Math.round((row.deggo.quality / maxQuality) * 100)))}%"></i></span>\n        </div>`
    : `<span class="num num-null is-unrated-tip" title="${escapeHtml(unratedTitle(row, 'quality'))}">—</span>`;
  return `<tr class="row" data-id="${escapeHtml(row.id)}" tabindex="0">\n      <td class="col-model">\n        <div class="model-cell">\n          <span class="model-name">${escapeHtml(row.name)}${chips(row)}</span>\n          <span class="model-sub">${escapeHtml(row.creator)} · ${formatContext(row.context)} context</span>\n        </div>\n      </td>\n      <td class="col-region">${regionChip(row)}</td>\n      <td class="col-num col-bar">${quality}</td>\n      <td class="col-allowance">${freeUsageCell(row)}</td>\n      <td class="col-num col-context"><span class="num num-dim">${formatContext(row.context)}</span></td>\n      <td class="col-flag">${trainCell(row)}</td>\n      <td class="col-flag">${retentionCell(row)}</td>\n    </tr>`;
}

function otherRowHtml(row) {
  const monthly = row.allowance[PLAN] ? row.allowance[PLAN].monthly : null;
  return `<tr>\n        <td>${escapeHtml(row.name)}</td>\n        <td class="col-region">${regionChip(row)}</td>\n        <td>${escapeHtml(row.type)}</td>\n        <td>$${formatPrice(row.pricing.input)}</td>\n        <td>${row.pricing.output ? '$' + formatPrice(row.pricing.output) : 'free'}</td>\n        <td>${formatContext(row.context)}</td>\n        <td>${monthly === null ? '—' : formatMoney(monthly)}</td>\n      </tr>`;
}

// ---------------------------------------------------------------------------
// Default-state selection: ports of visibleRows/visibleFree/visibleOther
// with app.js DEFAULTS (no filters, sort value/desc, other name/asc).
// ---------------------------------------------------------------------------

function compareNullable(valueOf, dir, nullAlwaysLast) {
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

function defaultBoard(data) {
  const rows = Array.isArray(data.rows) ? data.rows : [];
  const plans = Array.isArray(data.plans) ? data.plans : [];
  const chatAll = rows.filter(row => row.type === 'chat');
  const free = chatAll.filter(row => row.free === true);
  const chat = chatAll.filter(row => !row.free);
  const other = rows.filter(row => row.type !== 'chat');

  const maxValue = Math.max(...chat.map(row => planValue(row, PLAN) || 0), 0);
  const maxQuality = Math.max(...chat.map(row => row.deggo && row.deggo.quality ? row.deggo.quality : 0), 0);
  const maxTokens = Math.max(...chat.map(row => row.allowance[PLAN] && row.allowance[PLAN].estTokens5h || 0), 0);

  const valueRank = new Map();
  chat.filter(row => planValue(row, PLAN) !== null)
    .slice()
    .sort((a, b) => planValue(b, PLAN) - planValue(a, PLAN) || (b.deggo ? b.deggo.quality : 0) - (a.deggo ? a.deggo.quality : 0))
    .forEach((row, index) => valueRank.set(row.id, index + 1));

  const frontierIds = paretoFrontierIds(chat, PLAN);
  const paid = chat.slice().sort(compareNullable(row => planValue(row, PLAN), 'desc', true));
  const freeRows = free.slice().sort((a, b) => {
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
  const otherRows = other.slice().sort(compareNullable(row => row.name.toLowerCase(), 'asc', true));

  return { plans, chat, free, other, paid, freeRows, otherRows, valueRank, frontierIds, maxValue, maxQuality, maxTokens };
}

// ---------------------------------------------------------------------------
// Fragments.
// ---------------------------------------------------------------------------

const REGION_OPTION_LABELS = {
  CN: 'Global (incl. China)',
  'US/EU': 'United States & Europe'
};

function priceLabel(plan) {
  return plan.priceLabel || (plan.price != null ? '$' + plan.price : '');
}

function planNoteText(plan, rules) {
  if (!plan) return '';
  const price = priceLabel(plan);
  const shares = rules
    ? `the 5-hour window is ${Math.round(rules.rollingShare * 100)}% of it, the weekly cap ${Math.round(rules.weeklyShare * 100)}%`
    : 'the 5-hour window is 20% of it, the weekly cap 50%';
  if (plan.id === 'go-teams') {
    return `${plan.name}: ${price} per member/month, 2-seat minimum. Each member gets their own allowance; ${shares}.`;
  }
  return `${plan.name}: ${price}/month. ${shares.charAt(0).toUpperCase() + shares.slice(1)}. All paid models share one allowance.`;
}

function planSwitchHtml(board, data) {
  return board.plans.map(plan =>
    `<button type="button" data-plan="${escapeHtml(plan.id)}"${plan.id === PLAN ? ' class="is-active"' : ''} title="${escapeHtml(planNoteText(plan, data.rules))}">${escapeHtml(plan.name)} <span>${escapeHtml(priceLabel(plan))}</span></button>`
  ).join('');
}

function regionOptionsHtml(data) {
  const seen = new Map();
  for (const row of data.rows || []) {
    if (!row.region || !row.region.code) continue;
    if (!seen.has(row.region.code)) seen.set(row.region.code, row.region);
  }
  const label = region => REGION_OPTION_LABELS[region.code] || region.label;
  return [...seen.values()]
    .sort((a, b) => label(a).localeCompare(label(b)))
    .map(region => `<option value="${escapeHtml(region.code)}">${escapeHtml(regionFlags(region) + ' ' + label(region))}</option>`)
    .join('');
}

function boardMetaHtml(data) {
  const openCodeTime = escapeHtml(formatTimestamp(data.updatedAt));
  const deggoTime = escapeHtml(formatTimestamp(data.scoring && data.scoring.deggoUpdatedAt));
  return `<a href="https://opencode.ai/console/go" target="_blank" rel="noopener noreferrer" title="OpenCode catalog, prices, monthly limits and retention docs pulled at this time">OpenCode</a> info ${openCodeTime} · <span title="deggo's own last score update"><a href="https://models.deggo.fyi/" target="_blank" rel="noopener noreferrer">deggo quality</a> ${deggoTime}</span>`;
}

function modelRowsHtml(board) {
  if (!board.paid.length) {
    return '<tr><td colspan="10"><div class="empty">No models match these filters.</div></td></tr>';
  }
  return board.paid.map(row => rowHtml(row, board.valueRank, board.maxValue, board.maxQuality, board.maxTokens)).join('\n    ');
}

function freeRowsHtml(board) {
  return board.freeRows.map(row => freeRowHtml(row, board.maxQuality)).join('\n    ');
}

function otherRowsHtml(board) {
  return board.otherRows.map(otherRowHtml).join('\n      ');
}

// ---------------------------------------------------------------------------
// Injection.
// ---------------------------------------------------------------------------

function inject(html, name, content) {
  const pattern = new RegExp(
    `(<!-- PRERENDER-START:${name} -->)[\\s\\S]*?(<!-- PRERENDER-END:${name} -->)`
  );
  if (!pattern.test(html)) throw new Error(`prerender markers missing for ${name}`);
  return html.replace(pattern, () => `<!-- PRERENDER-START:${name} -->\n${content}\n<!-- PRERENDER-END:${name} -->`);
}

function prerender(data, html) {
  const board = defaultBoard(data);
  let next = html;
  const regionOpts = `      ${regionOptionsHtml(data)}`;
  next = inject(next, 'plan-switch', `    ${planSwitchHtml(board, data)}`);
  next = inject(next, 'filter-region', regionOpts);
  if (next.includes('<!-- PRERENDER-START:pareto-filter-region -->')) {
    next = inject(next, 'pareto-filter-region', regionOpts);
  }
  next = inject(next, 'board-meta', `    ${boardMetaHtml(data)}`);
  next = inject(next, 'model-rows', `    ${modelRowsHtml(board)}`);
  next = inject(next, 'free-rows', `    ${freeRowsHtml(board)}`);
  next = inject(next, 'other-rows', `      ${otherRowsHtml(board)}`);
  const wanted = board.free.length ? FREE_OPEN : `${FREE_OPEN.slice(0, -1)} hidden>`;
  next = next.replace(
    /<section class="free-models" id="free-models" aria-labelledby="free-title"( hidden)?>/,
    wanted
  );
  return { html: next, counts: { paid: board.paid.length, free: board.freeRows.length, other: board.otherRows.length } };
}

function loadData() {
  return JSON.parse(fs.readFileSync(DATA_JSON, 'utf8'));
}

function rebuild() {
  const data = loadData();
  const html = fs.readFileSync(INDEX_HTML, 'utf8');
  const { html: next, counts } = prerender(data, html);
  fs.writeFileSync(INDEX_HTML, next, 'utf8');
  return counts;
}

if (require.main === module) {
  const args = new Set(process.argv.slice(2));
  if (args.has('--check')) {
    const data = loadData();
    const html = fs.readFileSync(INDEX_HTML, 'utf8');
    const assert = require('node:assert/strict');
    try {
      assert.equal(prerender(data, html).html, html);
      console.log('index.html board prerender in sync with data.json');
    } catch (err) {
      console.error(`index.html prerender out of sync — run node scripts/prerender.js: ${err.message}`);
      process.exit(1);
    }
  } else {
    const counts = rebuild();
    console.log(`Prerendered index.html (paid ${counts.paid}, free ${counts.free}, other ${counts.other}).`);
  }
}

module.exports = {
  prerender,
  rebuild,
  defaultBoard,
  paretoFrontierIds,
  formatContext,
  formatTokens,
  formatCostPerTask,
  formatInt,
  formatMoney,
  formatPrice,
  formatTimestamp,
  escapeHtml
};
