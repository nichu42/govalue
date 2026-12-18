#!/usr/bin/env node
// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
// Hermetic unit tests for the board prerenderer. No network:
// `node --test scripts/prerender.test.js` (Node 18+ built-in runner).
'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  prerender,
  defaultBoard,
  paretoFrontierIds,
  formatContext,
  formatTokens,
  formatInt,
  formatMoney,
  escapeHtml
} = require('./prerender');

function row(overrides) {
  const val = overrides && 'value' in overrides ? overrides.value : 30;
  const eff = overrides && 'effCost' in overrides ? overrides.effCost : 0.25;
  return {
    id: 'm1',
    name: 'Model One',
    creator: 'Acme',
    canonicalId: 'acme/m1',
    family: 'm',
    type: 'chat',
    openWeights: false,
    new: false,
    free: false,
    context: 200000,
    maxOutput: 32000,
    pricing: { input: 1, output: 4, cacheRead: 0.1, cacheWrite: null, cacheWriteTiers: null },
    multipliers: null,
    capabilities: { tools: true, reasoning: false, effort: [], structuredOutput: false, temperature: true },
    modalities: { input: ['text'], output: ['text'] },
    allowance: {
      go: { monthly: 60, discount: 6, estTokens5h: 66700000, estTokensMonth: 333500000, effectiveCostPerTask: eff, affordability: 0.75, value: val, unlimited: false },
      'go-plus': { monthly: 180, discount: 4.5, estTokens5h: 200000000, estTokensMonth: 1000000000, effectiveCostPerTask: eff === null ? null : eff * (6 / 4.5), affordability: 0.72, value: val === null ? null : val - 1, unlimited: false },
      'go-teams': { monthly: 65, discount: 3.25, estTokens5h: 72200000, estTokensMonth: 361000000, effectiveCostPerTask: eff === null ? null : eff * (6 / 3.25), affordability: 0.7, value: val === null ? null : val - 2, unlimited: false }
    },
    privacy: { training: false, zdr: false, retentionDays: 30, retentionLabel: '30 days', retentionRaw: '30 days', limitedRegions: false, notes: null },
    region: { code: 'US/EU', label: 'Europe & United States', flags: '🇺🇸🇪🇺', globalRequired: false, title: 't', source: 's' },
    deggo: { slug: 'm1', variant: null, quality: 40, value: null, blended: null, costPerTask: 1.5, priceScale: 1, matchedBy: 'slug', crossChecks: null },
    value: val,
    goCostPerTask: 1.5,
    blended: 0.18,
    affordability: 0.75,
    ...overrides
  };
}

function data(rows) {
  return {
    updatedAt: '2026-12-05T10:27:29.688Z',
    rules: { rollingShare: 0.2, weeklyShare: 0.5 },
    scoring: { qualityVersion: 'v7', valueVersion: 'v3', deggoUpdatedAt: '2026-12-05T10:26:01.961Z' },
    plans: [
      { id: 'go', name: 'Go', price: 10, priceLabel: '$10', monthlyKey: 'go', note: 'n' },
      { id: 'go-plus', name: 'Go Plus', price: 40, priceLabel: '$40', monthlyKey: 'go-plus', note: 'n' },
      { id: 'go-teams', name: 'Go Teams', price: 20, priceLabel: '$20/seat', monthlyKey: 'go-teams', note: 'n' }
    ],
    rows
  };
}

function shell() {
  return `<p class="page-meta" id="board-meta"><!-- PRERENDER-START:board-meta --><!-- PRERENDER-END:board-meta --></p>`
    + `<div class="plan-switch" id="plan-switch"><!-- PRERENDER-START:plan-switch --><!-- PRERENDER-END:plan-switch --></div>`
    + `<select id="filter-region"><option value="">Any</option><!-- PRERENDER-START:filter-region --><!-- PRERENDER-END:filter-region --></select>`
    + `<tbody id="model-rows"><!-- PRERENDER-START:model-rows --><!-- PRERENDER-END:model-rows --></tbody>`
    + `<tbody id="free-rows"><!-- PRERENDER-START:free-rows --><!-- PRERENDER-END:free-rows --></tbody>`
    + `<tbody id="other-rows"><!-- PRERENDER-START:other-rows --><!-- PRERENDER-END:other-rows --></tbody>`
    + `<section class="free-models" id="free-models" aria-labelledby="free-title">`;
}

describe('formatters mirror app.js', () => {
  it('rounds 1,048,576 context to 1M, not 1.05M', () => {
    assert.equal(formatContext(1048576), '1M');
  });
  it('formats sub-1.05M and kilo contexts', () => {
    assert.equal(formatContext(1000000), '1M');
    assert.equal(formatContext(200000), '200k');
    assert.equal(formatContext(null), '—');
  });
  it('formats token allowances in B / M / k', () => {
    assert.equal(formatTokens(1250000000), '1.3B');
    assert.equal(formatTokens(66700000), '67M');
    assert.equal(formatTokens(4800000), '4.8M');
    assert.equal(formatTokens(850000), '850k');
    assert.equal(formatTokens(null), '—');
  });
  it('groups thousands en-US and escapes HTML', () => {
    assert.equal(formatInt(3850), '3,850');
    assert.equal(formatMoney(15), '$15');
    assert.equal(escapeHtml('<a>&"'), '&lt;a&gt;&amp;&quot;');
  });
});

describe('defaultBoard selection and Pareto frontier', () => {
  it('ranks paid by plan value desc, unrated last, name tiebreak', () => {
    const board = defaultBoard(data([
      row({ id: 'low', name: 'Low', value: 10 }),
      row({ id: 'unrated', name: 'Unrated', value: null, effCost: null, deggo: null }),
      row({ id: 'high', name: 'High', value: 50 })
    ]));
    assert.deepEqual(board.paid.map(r => r.id), ['high', 'low', 'unrated']);
    assert.equal(board.valueRank.get('high'), 1);
    assert.equal(board.valueRank.has('unrated'), false);
  });
  it('marks undominated models on the Pareto frontier', () => {
    const cheap = row({ id: 'cheap', deggo: { slug: 'c', variant: null, quality: 35, value: null, blended: null, costPerTask: 0.1, priceScale: 1, matchedBy: 'slug', crossChecks: null }, effCost: 0.05 });
    const sweet = row({ id: 'sweet', deggo: { slug: 's', variant: null, quality: 53, value: null, blended: null, costPerTask: 1.5, priceScale: 1, matchedBy: 'slug', crossChecks: null }, effCost: 0.25 });
    const dom = row({ id: 'dom', deggo: { slug: 'd', variant: null, quality: 46, value: null, blended: null, costPerTask: 1.8, priceScale: 1, matchedBy: 'slug', crossChecks: null }, effCost: 1.2 });
    const top = row({ id: 'top', deggo: { slug: 't', variant: null, quality: 62, value: null, blended: null, costPerTask: 7, priceScale: 1, matchedBy: 'slug', crossChecks: null }, effCost: 4.7 });
    const ids = paretoFrontierIds([cheap, sweet, dom, top], 'go');
    assert.deepEqual([...ids].sort(), ['cheap', 'sweet', 'top']);
  });
  it('splits free and unscored types out of the paid ranking', () => {
    const board = defaultBoard(data([
      row({ id: 'paid', name: 'Paid' }),
      row({ id: 'free', name: 'Free', free: true }),
      row({ id: 'dec', name: 'Dec', type: 'decision', deggo: null, value: null, effCost: null })
    ]));
    assert.deepEqual(board.paid.map(r => r.id), ['paid']);
    assert.deepEqual(board.freeRows.map(r => r.id), ['free']);
    assert.deepEqual(board.otherRows.map(r => r.id), ['dec']);
  });
});

describe('prerender injection', () => {
  it('fills every marker and keeps them for the next rebuild', () => {
    const { html, counts } = prerender(data([row()]), shell());
    assert.equal(counts.paid, 1);
    for (const name of ['plan-switch', 'filter-region', 'board-meta', 'model-rows', 'free-rows', 'other-rows']) {
      assert.match(html, new RegExp(`<!-- PRERENDER-START:${name} -->[\\s\\S]+<!-- PRERENDER-END:${name} -->`), name);
    }
    assert.match(html, /Model One/);
    assert.match(html, /67M/);
    assert.doesNotMatch(html, /tag-frontier/);
    assert.match(html, /data-plan="go" class="is-active"/);
  });
  it('is idempotent: a second pass over its own output is a no-op', () => {
    const once = prerender(data([row()]), shell()).html;
    assert.equal(prerender(data([row()]), once).html, once);
  });
  it('fails loudly when markers are missing instead of clobbering', () => {
    assert.throws(() => prerender(data([row()]), '<p>no markers</p>'), /markers missing/);
  });
  it('fails closed when the API flag and docs disagree on ZDR', () => {
    const conflict = row({ id: 'c', privacy: { training: false, zdr: false, retentionDays: 0, retentionLabel: 'ZDR', retentionRaw: '0 days*', limitedRegions: false, notes: null } });
    const { html } = prerender(data([conflict]), shell());
    assert.match(html, /No ZDR ⚠/);
    assert.match(html, /API reports no ZDR/);
    assert.doesNotMatch(html, />ZDR</);
  });
  it('fails closed when the API flag and docs disagree on training', () => {
    const notes = { training: 'in exchange for permission to train' };
    const conflict = row({ id: 't', privacy: { training: false, zdr: false, retentionDays: 30, retentionLabel: '30 days', retentionRaw: '30 days', limitedRegions: false, notes } });
    const { html } = prerender(data([conflict]), shell());
    assert.match(html, /Yes ⚠/);
    assert.match(html, /API reports no training/);
    const plain = row({ id: 'p' });
    assert.match(prerender(data([plain]), shell()).html, />No</);
  });
  it('hides the free section only when no free model exists', () => {
    const withFree = prerender(data([row({ id: 'f', free: true })]), shell()).html;
    assert.doesNotMatch(withFree, /id="free-models" aria-labelledby="free-title" hidden/);
    const withoutFree = prerender(data([row()]), shell()).html;
    assert.match(withoutFree, /id="free-models" aria-labelledby="free-title" hidden/);
  });
  it('renders uncapped usage for a free model', () => {
    const allowance = { monthly: null, discount: null, estTokens5h: null, estTokensMonth: null, effectiveCostPerTask: 0, affordability: 1, value: 40, unlimited: true };
    const free = row({ id: 'f', free: true, allowance: { go: allowance, 'go-plus': allowance, 'go-teams': allowance } });
    const { html } = prerender(data([free]), shell());
    assert.match(html, /title="Free — no token cap and no monthly cap on this plan">∞</);
    assert.doesNotMatch(html, /— · ∞/);
  });
});
