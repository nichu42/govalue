#!/usr/bin/env node
// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
// Hermetic unit tests for the data builder's pure functions. No network:
// `node --test scripts/update_data.test.js` (Node 18+ built-in runner).
'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  CODING_MIX,
  codingBlendedPrice,
  blended721,
  computeGoCostPerTask,
  affordabilityScore,
  computePlanAllowance,
  extractCrossChecks,
  extractDeggoDiagnostics,
  carryPreviousScore,
  isFreeModel,
  deggoLookup,
  parseRetention,
  retentionFor,
  findStalePrivacyNotes,
  normalizeName,
  round1,
  stripTags
} = require('./update_data');
const { fingerprintCatalog } = require('./catalog');
const { fingerprintDeggo } = require('./deggo_fingerprint');

describe('codingBlendedPrice', () => {
  it('weights cacheRead/cacheWrite/input/output at 93/5/1/1', () => {
    assert.equal(CODING_MIX.cacheRead + CODING_MIX.cacheWrite + CODING_MIX.input + CODING_MIX.output, 1);
    const bl = codingBlendedPrice({ input: 1, output: 4, cacheRead: 0.1, cacheWrite: 1.25 });
    // 0.93*0.1 + 0.05*1.25 + 0.01*1 + 0.01*4 = 0.093 + 0.0625 + 0.01 + 0.04 = 0.2055
    assert.ok(Math.abs(bl - 0.2055) < 1e-9);
  });
  it('falls back missing cacheRead/cacheWrite to input price, never zero', () => {
    const bl = codingBlendedPrice({ input: 2, output: 10, cacheRead: null, cacheWrite: null });
    // 0.93*2 + 0.05*2 + 0.01*2 + 0.01*10 = 1.86 + 0.10 + 0.02 + 0.10 = 2.08
    assert.ok(Math.abs(bl - 2.08) < 1e-9);
  });
  it('returns null when input or output is missing', () => {
    assert.equal(codingBlendedPrice({ input: null, output: 1 }), null);
    assert.equal(codingBlendedPrice(null), null);
  });
});

describe('computeGoCostPerTask', () => {
  it('keeps AA costPerTask 1:1 when Go list prices match AA', () => {
    const entry = { costPerTask: 1.478, inputPrice: 1, outputPrice: 2.7, cacheHitPrice: 0.1 };
    const pricing = { input: 1, output: 2.7, cacheRead: 0.1, cacheWrite: null };
    const res = computeGoCostPerTask(entry, pricing, false);
    assert.equal(res.priceScale, 1);
    assert.ok(Math.abs(res.costPerTask - 1.478) < 1e-9);
  });
  it('scales AA costPerTask by apples-to-apples 7:2:1 ratio when Go discounts list price', () => {
    const entry = { costPerTask: 0.857, inputPrice: 0.3, outputPrice: 1.2, cacheHitPrice: 0.006 };
    const pricing = { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: null };
    const res = computeGoCostPerTask(entry, pricing, false);
    assert.ok(Math.abs(res.priceScale - 0.5) < 1e-9);
    assert.ok(Math.abs(res.costPerTask - 0.4285) < 1e-6);
  });
  it('returns 0 for explicit $0 free models and null when costPerTask is missing', () => {
    assert.deepEqual(computeGoCostPerTask({ costPerTask: 0.5 }, { input: 0, output: 0 }, true), { costPerTask: 0, priceScale: 0 });
    assert.deepEqual(computeGoCostPerTask({ costPerTask: null }, { input: 1, output: 2 }, false), { costPerTask: null, priceScale: null });
    assert.equal(blended721(null, 1, 0.1), null);
  });
});

describe('computePlanAllowance', () => {
  const go = { id: 'go', price: 10 };
  const plus = { id: 'go-plus', price: 40 };
  const rules = { rollingShare: 0.2, weeklyShare: 0.5 };

  it('applies subscription discount to effectiveCostPerTask and computes plan-specific Go Value', () => {
    const bl = codingBlendedPrice({ input: 1, output: 2.7, cacheRead: 0.1, cacheWrite: null });
    const aGo = computePlanAllowance(go, rules, 60, bl, 1.478, 53.2, false);
    const aPlus = computePlanAllowance(plus, rules, 180, bl, 1.478, 53.2, false);
    // Go: $60/$10 = 6x discount -> effCPT = 1.478 / 6 = 0.246333
    assert.equal(aGo.discount, 6);
    assert.ok(Math.abs(aGo.effectiveCostPerTask - (1.478 / 6)) < 1e-5);
    assert.equal(aGo.estTokensMonth, aGo.estTokens5h * 5);
    // Go Plus: $180/$40 = 4.5x discount -> higher effective cost -> lower Value than Go
    assert.equal(aPlus.discount, 4.5);
    assert.ok(aPlus.effectiveCostPerTask > aGo.effectiveCostPerTask);
    assert.ok(aPlus.value < aGo.value);
    assert.ok(affordabilityScore(0) === 1);
  });

  it('handles free promo models as unlimited with reference value = quality', () => {
    const aFree = computePlanAllowance(go, rules, null, 0, 0, 34.4, true);
    assert.equal(aFree.unlimited, true);
    assert.equal(aFree.estTokens5h, null);
    assert.equal(aFree.value, 34.4);
  });

  it('keeps unrated paid models priced for Est. tokens / 5h with null Value', () => {
    const aUnrated = computePlanAllowance(go, rules, 60, 0.1, null, null, false);
    assert.equal(aUnrated.unlimited, false);
    assert.equal(aUnrated.estTokens5h, 120000000);
    assert.equal(aUnrated.estTokensMonth, 600000000);
    assert.equal(aUnrated.effectiveCostPerTask, null);
    assert.equal(aUnrated.value, null);
  });

  it('detects $0 list price as free', () => {
    assert.equal(isFreeModel({ cost: { text: { input: { price: 0 }, output: { price: 0 } } } }), true);
    assert.equal(isFreeModel({ cost: { text: { input: { price: 0.1 }, output: { price: 0.5 } } } }), false);
  });
});

describe('extractCrossChecks', () => {
  it('extracts CursorBench, DeepSWE, and Epoch ECI when present and returns null when empty', () => {
    assert.equal(extractCrossChecks({}), null);
    const checks = extractCrossChecks({
      cursorBench: { score: 48.44, version: '4.1', sourceUrl: 'https://cursor.com/cursorbench' },
      deepSwe: { passAt1: 0.6283, meanCostUsd: 0.2414, meanAgentSteps: 154.7, version: 'v1.1', harness: 'mini-swe-agent', sourceUrl: 'https://deepswe.datacurve.ai/' },
      epochIntelligence: { value: 151.56, percentile: 0.761, sourceUrl: 'https://epoch.ai/data/eci_scores.csv' }
    });
    assert.equal(checks.cursorBench.score, 48.4);
    assert.equal(checks.deepSwe.passAt1, 62.8);
    assert.equal(checks.deepSwe.meanAgentSteps, 155);
    assert.equal(checks.epochEci.score, 151.6);
    assert.equal(checks.epochEci.percentile, 76);
  });
});

describe('deggoLookup', () => {
  const models = [
    { slug: 'glm-5-3', qualityValue: 42 },
    { slug: 'glm-5-3-low', qualityValue: 33 },
    { slug: 'exact-id', qualityValue: 50 }
  ];
  it('prefers the anchor slug', () => {
    const find = deggoLookup(models, { 'glm-5.3': { slug: 'glm-5-3', variant: 'Max' } });
    const hit = find({ id: 'glm-5.3' });
    assert.equal(hit.entry.slug, 'glm-5-3');
    assert.equal(hit.matchedBy, 'anchor');
  });
  it('falls through a stale anchor to the clean-id match', () => {
    const find = deggoLookup(models, { 'exact-id': { slug: 'gone', variant: null } });
    const hit = find({ id: 'exact-id' });
    assert.equal(hit.entry.slug, 'exact-id');
    assert.equal(hit.matchedBy, 'slug');
  });
  it('fails closed on a pinned anchor when OpenCode reuses the id for a new release', () => {
    const find = deggoLookup(
      [
        { slug: 'old-release', qualityValue: 50 },
        { slug: 'glm-5-3', qualityValue: 10 }
      ],
      { 'glm-5.3': { slug: 'old-release', variant: 'Max', canonicalId: 'zhipuai/glm-5.3-old' } }
    );
    // The fallback would match glm-5-3 by normalized id, but the stale pin
    // must stop it from borrowing the old release's score.
    assert.equal(find({ id: 'glm-5.3', canonical_id: 'zhipuai/glm-5.3-new' }), null);
    const hit = find({ id: 'glm-5.3', canonical_id: 'zhipuai/glm-5.3-old' });
    assert.equal(hit.entry.slug, 'old-release');
    assert.equal(hit.matchedBy, 'anchor');
  });
  it('ignores archived rows in fallback matching but allows explicit anchors', () => {
    const archived = [{ slug: 'deepseek-v4-1-flash', archived: true, qualityValue: 99 }];
    assert.equal(deggoLookup(archived, {})({ id: 'deepseek-v4.1-flash' }), null);
    const find = deggoLookup(archived, {
      'deepseek-v4.1-flash': { slug: 'deepseek-v4-1-flash', variant: null, canonicalId: 'acme/old' }
    });
    assert.equal(find({ id: 'deepseek-v4.1-flash', canonical_id: 'acme/old' }).entry.slug, 'deepseek-v4-1-flash');
  });
  it('rejects ambiguous suffix matches', () => {
    const ambiguous = [{ slug: 'a-pro' }, { slug: 'b-pro' }];
    const find = deggoLookup(ambiguous, {});
    assert.equal(find({ id: 'pro' }), null);
  });
  it('matches identifiers across separator styles', () => {
    const find = deggoLookup([{ slug: 'qwen3-7-plus' }], {});
    const hit = find({ id: 'qwen3.7-plus' });
    assert.equal(hit.entry.slug, 'qwen3-7-plus');
    assert.equal(hit.matchedBy, 'normalized');
  });
  it('keeps exact matches ahead of normalized ones', () => {
    const find = deggoLookup([{ slug: 'exact-id' }, { slug: 'exact.id' }], {});
    assert.equal(find({ id: 'exact-id' }).matchedBy, 'slug');
  });
  it('rejects normalized collisions instead of guessing', () => {
    const find = deggoLookup([{ slug: 'ab-x' }, { slug: 'ab.x' }], {});
    assert.equal(find({ id: 'ab_x' }), null);
  });
  it('returns null when nothing matches', () => {
    assert.equal(deggoLookup(models, {})({ id: 'nope' }), null);
  });
  it('matches by canonical id when deggo links modelsDev (UUID slugs)', () => {
    const deggo = [{
      slug: 'aa-uuid', name: 'DeepSeek V4.1 Flash 1214 (Max)', qualityValue: 45.2,
      modelsDev: { id: 'deepseek/deepseek-v4.1-flash-1214' }
    }];
    const find = deggoLookup(deggo, {});
    const hit = find({ id: 'deepseek-v4.1-flash', canonical_id: 'deepseek/deepseek-v4.1-flash-1214' });
    assert.equal(hit.entry.slug, 'aa-uuid');
    assert.equal(hit.matchedBy, 'canonical');
    assert.equal(hit.variant, 'Max');
  });
  it('skips the canonical tier when deggo links several live rows to one canonical id', () => {
    const deggo = [
      { slug: 'aa-1', name: 'One (Max)', qualityValue: 40, modelsDev: { id: 'acme/x' } },
      { slug: 'aa-2', name: 'Two (Max)', qualityValue: 41, modelsDev: { id: 'acme/x' } }
    ];
    assert.equal(deggoLookup(deggo, {})({ id: 'other', canonical_id: 'acme/x' }), null);
  });
  it('matches by exact name for a unique live Max row with equal context', () => {
    const deggo = [{
      slug: 'aa-80', name: 'DeepSeek V4.1 Flash 1214 (Max)', qualityValue: 45.2,
      contextWindowTokens: 1000000
    }];
    const find = deggoLookup(deggo, {});
    const hit = find({ id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash 1214', limit: { context: 1000000 } });
    assert.equal(hit.entry.slug, 'aa-80');
    assert.equal(hit.matchedBy, 'name');
    assert.equal(hit.variant, 'Max');
  });
  it('prefers the Max row when several effort variants are live', () => {
    const deggo = [
      { slug: 'm-high', name: 'Grok 4.7 (High)', qualityValue: 40, contextWindowTokens: 1000000 },
      { slug: 'm-max', name: 'Grok 4.7 (Max)', qualityValue: 44, contextWindowTokens: 1000000 },
      { slug: 'm-low', name: 'Grok 4.7 (Low)', qualityValue: 35, contextWindowTokens: 1000000 }
    ];
    const hit = deggoLookup(deggo, {})({ id: 'grok-4.7', name: 'Grok 4.7', limit: { context: 1000000 } });
    assert.equal(hit.entry.slug, 'm-max');
    assert.equal(hit.matchedBy, 'name');
  });
  it('does not name-match when only non-Max variants exist', () => {
    const deggo = [
      { slug: 'g-xhigh', name: 'Grok 4.7 (Xhigh)', qualityValue: 44, contextWindowTokens: 1000000 },
      { slug: 'g-high', name: 'Grok 4.7 (High)', qualityValue: 40, contextWindowTokens: 1000000 }
    ];
    assert.equal(deggoLookup(deggo, {})({ id: 'grok-4.7', name: 'Grok 4.7', limit: { context: 1000000 } }), null);
  });
  it('does not name-match across different context windows', () => {
    const deggo = [{
      slug: 'aa-80', name: 'DeepSeek V4.1 Flash 1214 (Max)', qualityValue: 45.2,
      contextWindowTokens: 524288
    }];
    const model = { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash 1214', limit: { context: 1000000 } };
    assert.equal(deggoLookup(deggo, {})(model), null);
  });
  it('propagates a strong match to same-canonical siblings (fast tier)', () => {
    const deggo = [{
      slug: 'aa-80', name: 'DeepSeek V4.1 Flash 1214 (Max)', qualityValue: 45.2,
      contextWindowTokens: 1000000
    }];
    const flash = { id: 'deepseek-v4.1-flash', canonical_id: 'deepseek/deepseek-v4.1-flash-1214', name: 'DeepSeek V4.1 Flash 1214', limit: { context: 1000000 } };
    const fast = { id: 'deepseek-v4.1-flash-fast', canonical_id: 'deepseek/deepseek-v4.1-flash-1214', name: 'DeepSeek V4.1 Flash 1214 Fast', limit: { context: 1000000 } };
    const find = deggoLookup(deggo, {}, [flash, fast]);
    assert.equal(find(flash).matchedBy, 'name');
    const inherited = find(fast);
    assert.equal(inherited.entry.slug, 'aa-80');
    assert.equal(inherited.matchedBy, 'canonical-sibling');
    assert.equal(inherited.variant, 'Max');
  });
  it('does not propagate suffix matches to siblings', () => {
    const deggo = [{ slug: 'z-deepseek-v4.1-flash', qualityValue: 40 }];
    const flash = { id: 'deepseek-v4.1-flash', canonical_id: 'deepseek/deepseek-v4.1-flash-1214' };
    const fast = { id: 'deepseek-v4.1-flash-fast', canonical_id: 'deepseek/deepseek-v4.1-flash-1214' };
    const find = deggoLookup(deggo, {}, [flash, fast]);
    assert.equal(find(flash).matchedBy, 'suffix');
    assert.equal(find(fast), null);
  });
  it('refuses sibling inheritance when siblings matched different rows', () => {
    const deggo = [
      { slug: 'aa-a', name: 'Other X (Max)', qualityValue: 40, contextWindowTokens: 100 },
      { slug: 'aa-b', name: 'Shared Name (Max)', qualityValue: 41, contextWindowTokens: 100 }
    ];
    const anchors = { 'm-one': { slug: 'aa-a', variant: 'Max', canonicalId: 'acme/shared' } };
    const catalog = [
      { id: 'm-one', canonical_id: 'acme/shared', name: 'Other X', limit: { context: 100 } },
      { id: 'm-two', canonical_id: 'acme/shared', name: 'Shared Name', limit: { context: 100 } },
      { id: 'm-three', canonical_id: 'acme/shared', name: 'No Match Name', limit: { context: 100 } }
    ];
    const find = deggoLookup(deggo, anchors, catalog);
    assert.equal(find(catalog[0]).matchedBy, 'anchor');
    assert.equal(find(catalog[1]).matchedBy, 'name');
    assert.equal(find(catalog[2]), null);
  });
});

describe('retention docs', () => {
  const html = '<h2>Data retention</h2><table><tbody>'
    + '<tr class="row"><td class="m">DeepSeek V4 Pro</td><td>0 days*</td></tr>'
    + '<tr><td>Grok 4.7</td><td>30 days</td></tr>'
    + '</tbody></table>';
  it('parses attributed cells and asterisk footnotes', () => {
    const map = parseRetention(html);
    assert.equal(map.get(normalizeName('DeepSeek V4 Pro')).days, 0);
    assert.equal(map.get(normalizeName('Grok 4.7')).days, 30);
  });
  it('returns an empty map when the section is gone', () => {
    assert.equal(parseRetention('<p>redesigned</p>').size, 0);
  });
  it('matches by prefix when names differ slightly', () => {
    const map = parseRetention(html);
    const hit = retentionFor({ name: 'DeepSeek V4 Pro 1017' }, map);
    assert.equal(hit.days, 0);
    assert.equal(retentionFor({ name: 'Unknown' }, map), null);
  });
  it('strips nested markup without leaving angle brackets', () => {
    assert.equal(stripTags('<b>30 <i>days</i></b>'), '30 days');
    assert.equal(stripTags('<<script>script>30 days').includes('<'), false);
    assert.equal(stripTags('<<script>script>30 days').includes('>'), false);
  });
  it('drops an unterminated tag instead of keeping "<script"', () => {
    assert.equal(stripTags('<script src=x').includes('<'), false);
    assert.equal(stripTags('<script src=x 30 days').trim(), '');
  });
});

describe('catalog fingerprint', () => {
  const a = { id: 'b', created: 1, cost: { input: 2 } };
  const b = { id: 'a', created: 999, cost: { input: 1 } };
  it('ignores created and ordering', () => {
    assert.equal(fingerprintCatalog([a, b]), fingerprintCatalog([b, { ...a, created: 2 }]));
  });
  it('moves on real value changes', () => {
    assert.notEqual(fingerprintCatalog([a]), fingerprintCatalog([{ ...a, cost: { input: 3 } }]));
  });
});

describe('deggo fingerprint', () => {
  const base = {
    updatedAt: '2026-12-22T00:42:30.465Z',
    scoring: { qualityVersion: 'v7', valueVersion: 'v3' },
    models: [
      { slug: 'b-model', qualityValue: 40, costPerTask: 0.5, lastSeenAt: '2026-12-22T00:41:00Z' },
      { slug: 'a-model', qualityValue: 50, costPerTask: 0.4, lastSeenAt: '2026-12-22T00:41:00Z' }
    ]
  };
  it('ignores updatedAt/lastSeenAt republish timestamps and ordering', () => {
    const republished = {
      ...base,
      updatedAt: '2026-12-22T01:26:00.466Z',
      epochObservedAt: '2026-12-22T01:25:00Z',
      models: [...base.models].reverse().map(m => ({ ...m, lastSeenAt: '2026-12-22T01:25:00Z' }))
    };
    assert.equal(fingerprintDeggo(republished), fingerprintDeggo(base));
  });
  it('moves on score, cost, and scoring-version changes', () => {
    const scored = { ...base, models: base.models.map(m => (m.slug === 'a-model' ? { ...m, qualityValue: 51 } : m)) };
    assert.notEqual(fingerprintDeggo(scored), fingerprintDeggo(base));
    const rescored = { ...base, scoring: { ...base.scoring, qualityVersion: 'v8' } };
    assert.notEqual(fingerprintDeggo(rescored), fingerprintDeggo(base));
  });
  it('returns null without a models array', () => {
    assert.equal(fingerprintDeggo(null), null);
    assert.equal(fingerprintDeggo({ scoring: {} }), null);
  });
});

describe('helpers', () => {
  it('round1 and normalizeName', () => {
    assert.equal(round1(42.26), 42.3);
    assert.equal(normalizeName('MiMo-V2.6 Pro'), 'mimov26pro');
  });
});

describe('stale privacy notes', () => {
  it('flags training and ZDR-agreement notes contradicted by API flags', () => {
    const models = [
      { id: 'a', go: { training: false, zdr: false } },
      { id: 'b', go: { training: true, zdr: true } },
      { id: 'c', go: { training: false, zdr: false } }
    ];
    const notes = {
      a: { training: 'permission to use prompts to train' },
      b: { training: 'permission to use prompts to train', retention: 'ZDR agreement is renewed monthly' },
      c: { retention: 'ZDR disables API features that depend on stored data' }
    };
    assert.deepEqual(findStalePrivacyNotes(models, notes), [
      'a: training caveat but API training=false'
    ]);
  });
  it('ignores helper keys and models without flags', () => {
    assert.deepEqual(findStalePrivacyNotes([{ id: 'a' }], { _help: 'x', a: { training: 't' } }), [
      'a: training caveat but API training=false'
    ]);
    assert.deepEqual(findStalePrivacyNotes([], {}), []);
  });
});

describe('deggo diagnostics & previousScore carry-forward', () => {
  it('extracts missing current benchmarks and reliability when unrated', () => {
    const diag = extractDeggoDiagnostics({
      qualityValue: null,
      correct: 0.48,
      incorrect: 0.02,
      aaV5: {
        intelligenceIndexVersion: '5.0.2',
        rows: [
          { key: 'gdp-pdf', label: 'GDP.pdf', group: 'current', value: null },
          { key: 'aa-briefcase', label: 'AA-Briefcase', group: 'current', value: 1200 },
          { key: 'tb-hard', label: 'Terminal-Bench Hard', group: 'historical', value: null }
        ]
      }
    });
    assert.deepEqual(diag, {
      aaIndexVersion: '5.0.2',
      missingBenchmarks: ['GDP.pdf'],
      missingReliability: false
    });
  });

  it('clears missing diagnostics when rated', () => {
    const diag = extractDeggoDiagnostics({
      qualityValue: 50.4,
      aaV5: { intelligenceIndexVersion: '5.0.2', rows: [{ key: 'gdp-pdf', label: 'GDP.pdf', group: 'current', value: null }] }
    });
    assert.deepEqual(diag, {
      aaIndexVersion: '5.0.2',
      missingBenchmarks: null,
      missingReliability: false
    });
  });

  it('carries forward previous quality only for same canonicalId and slug', () => {
    const prevSnapshot = { scoring: { qualityVersion: 'v7', deggoUpdatedAt: '2026-12-18T13:28:00Z' } };
    const prevRow = {
      id: 'gemini-4-argon',
      canonicalId: 'google/gemini-4-argon',
      deggo: { slug: 'gemini-4-argon', quality: 61.8, aaIndexVersion: '5.0' }
    };
    const model = { id: 'gemini-4-argon', canonical_id: 'google/gemini-4-argon' };
    const unratedMatch = { entry: { slug: 'gemini-4-argon', qualityValue: null } };

    const carried = carryPreviousScore(prevRow, prevSnapshot, model, unratedMatch);
    assert.deepEqual(carried, {
      quality: 61.8,
      aaIndexVersion: '5.0',
      qualityVersion: 'v7',
      observedAt: '2026-12-18T13:28:00Z'
    });

    // Preserves already-carried previousScore on subsequent runs
    const prevUnrated = {
      id: 'gemini-4-argon',
      canonicalId: 'google/gemini-4-argon',
      deggo: { slug: 'gemini-4-argon', quality: null, previousScore: carried }
    };
    assert.deepEqual(carryPreviousScore(prevUnrated, prevSnapshot, model, unratedMatch), carried);

    // Clears when newly rated
    assert.equal(carryPreviousScore(prevRow, prevSnapshot, model, { entry: { slug: 'gemini-4-argon', qualityValue: 60.1 } }), null);

    // Rejects when canonicalId changed (new release)
    assert.equal(carryPreviousScore(prevRow, prevSnapshot, { id: 'gemini-4-argon', canonical_id: 'google/gemini-4-argon-v2' }, unratedMatch), null);
  });
});
