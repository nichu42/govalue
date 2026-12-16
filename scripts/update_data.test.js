#!/usr/bin/env node
// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
// Hermetic unit tests for the data builder's pure functions. No network:
// `node --test scripts/update_data.test.js` (Node 18+ built-in runner).
'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  parseNumberCell,
  normalizePlanKey,
  parseLabeledValues,
  parseConsole,
  parseConsoleMixes,
  consoleBundleUrls,
  formulaEstimates,
  compareFormulaToScrape,
  isFreeModel,
  validateLimits,
  guardAgainstDrift,
  deggoLookup,
  parseRetention,
  retentionFor,
  findStalePrivacyNotes,
  normalizeName,
  round1,
  stripTags
} = require('./update_data');
const { fingerprintCatalog } = require('./catalog');

describe('parseNumberCell', () => {
  it('maps empty to null (never zero)', () => {
    assert.deepEqual(parseNumberCell(''), { value: null, unlimited: false });
    assert.deepEqual(parseNumberCell('   '), { value: null, unlimited: false });
  });
  it('maps ∞ to unlimited', () => {
    assert.deepEqual(parseNumberCell('∞').unlimited, true);
  });
  it('parses thousands separators', () => {
    assert.equal(parseNumberCell('1,234').value, 1234);
  });
  it('maps garbage to null', () => {
    assert.equal(parseNumberCell('—').value, null);
  });
});

describe('plan labels', () => {
  it('normalizes plan names', () => {
    assert.equal(normalizePlanKey('Go'), 'go');
    assert.equal(normalizePlanKey('Go Plus'), 'go-plus');
    assert.equal(normalizePlanKey('Go Teams'), 'go-teams');
    assert.equal(normalizePlanKey('teams'), 'go-teams');
  });
  it('parses two- and three-plan cells, ignores malformed parts', () => {
    assert.deepEqual(parseLabeledValues('Go: 98; Go Plus: 392'), { go: '98', 'go-plus': '392' });
    assert.deepEqual(
      parseLabeledValues('Go: 98; Go Plus: 392; Go Teams: 105; nope'),
      { go: '98', 'go-plus': '392', 'go-teams': '105' }
    );
    assert.deepEqual(parseLabeledValues(''), {});
  });
});

describe('parseConsole', () => {
  const legacy = '<tr data-model="m1">'
    + '<span class="sr-only">Go: 98; Go Plus: 392</span>'
    + '<span class="sr-only">Go: $15; Go Plus: $60</span></tr>';
  it('reads the legacy tr + sr-only layout', () => {
    const row = parseConsole(legacy).get('m1');
    assert.equal(row.go, 98);
    assert.equal(row.plus, 392);
    assert.equal(row.goMonthly, 15);
    assert.equal(row.plusMonthly, 60);
    assert.equal(row.teams, null);
  });
  it('reads typed cells and a future Teams column', () => {
    const html = '<tr data-model="m2">'
      + '<td data-allowance-type="requests"><span class="sr-only extra">Go: 10; Go Plus: 40; Go Teams: 21</span></td>'
      + '<td data-allowance-type="usage"><span class="sr-only">Go: $5; Go Plus: $20; Go Teams: $10</span></td></tr>';
    const row = parseConsole(html).get('m2');
    assert.equal(row.teams, 21);
    assert.equal(row.teamsMonthly, 10);
  });
  it('falls back to data-id containers when <tr> disappears', () => {
    const html = '<div data-id="m3"><td data-allowance-type="requests">'
      + '<span class="sr-only">Go: 7; Go Plus: 28</span></td>'
      + '<td data-allowance-type="usage"><span class="sr-only">Go: $3; Go Plus: $12</span></td></div>';
    assert.equal(parseConsole(html).get('m3').go, 7);
  });
  it('maps ∞ to unlimited instead of a number', () => {
    const html = '<tr data-model="m4"><span class="sr-only">Go: ∞; Go Plus: ∞</span>'
      + '<span class="sr-only">Go: $0; Go Plus: $0</span></tr>';
    const row = parseConsole(html).get('m4');
    assert.equal(row.go, null);
    assert.equal(row.unlimited, true);
  });
});

describe('validateLimits', () => {
  const model = (id, free = false) => ({
    id,
    go: { monthly_usage: { go: 100, 'go-plus': 200, 'go-teams': 105 } },
    ...(free ? { cost: { text: { input: { price: 0 }, output: { price: 0 } } } } : {})
  });
  it('flags monthly mismatch and unknown rows', () => {
    const scraped = new Map([['a', { go: 10, plus: 20, teams: null, goMonthly: 100, plusMonthly: 200, teamsMonthly: null }]]);
    const issues = validateLimits([model('a'), model('b')], scraped);
    assert.ok(issues.some(i => i.includes('missing row b')));
    assert.ok(!issues.some(i => i.includes('monthly')));
  });
  it('flags Teams monthly drift', () => {
    const scraped = new Map([['a', { go: 10, plus: 20, teams: 11, goMonthly: 100, plusMonthly: 200, teamsMonthly: 0 }]]);
    // teamsMonthly 0 vs API 105: with the empty-means-null fix this input
    // cannot occur from the parser, but a real zero must still be caught.
    assert.ok(validateLimits([model('a')], scraped).some(i => i.includes('Teams')));
  });
  it('tolerates a missing free row (no estimates by design)', () => {
    const scraped = new Map([['a', { go: 10, plus: 20, teams: null, goMonthly: 100, plusMonthly: 200, teamsMonthly: null }]]);
    assert.deepEqual(validateLimits([model('a'), model('f', true)], scraped), []);
  });
  it('accepts scraped free rows but still rejects unknown ids', () => {
    const scraped = new Map([
      ['a', { go: 10, plus: 20, teams: null, goMonthly: 100, plusMonthly: 200, teamsMonthly: null }],
      ['f', { go: null, plus: null, teams: null, goMonthly: null, plusMonthly: null, teamsMonthly: null, unlimited: true }]
    ]);
    assert.deepEqual(validateLimits([model('a'), model('f', true)], scraped), []);
    const withUnknown = new Map([...scraped,
      ['zzz', { go: 1, plus: 2, teams: null, goMonthly: 1, plusMonthly: 2, teamsMonthly: null }]]);
    assert.ok(validateLimits([model('a'), model('f', true)], withUnknown).some(i => i.includes('unknown row zzz')));
  });
  it('detects $0 list price as free', () => {
    assert.equal(isFreeModel(model('f', true)), true);
    assert.equal(isFreeModel(model('a')), false);
  });
});

describe('parseConsoleMixes', () => {
  const mixEntries = n => Array.from({ length: n }, (_, i) => `"m${i}":{input:1,cached:2,output:3}`).join(',');
  it('parses the generic mix and per-model mixes (quoted and bare keys, e-notation)', () => {
    const js = `oi={input:800,cached:65e3,output:250},si={"grok-4.7":{input:390,cached:32500,output:120},hy4:{input:830,cached:71500,output:295},${mixEntries(8)}}`;
    const mixes = parseConsoleMixes(js);
    assert.deepEqual(mixes.generic, { input: 800, cached: 65000, output: 250 });
    assert.deepEqual(mixes.perModel.get('grok-4.7'), { input: 390, cached: 32500, output: 120 });
    assert.deepEqual(mixes.perModel.get('hy4'), { input: 830, cached: 71500, output: 295 });
    assert.equal(mixes.perModel.size, 10);
  });
  it('returns null without a generic mix or with too few per-model entries', () => {
    assert.equal(parseConsoleMixes(`si={"a":{input:1,cached:2,output:3}}`), null);
    assert.equal(parseConsoleMixes(`oi={input:800,cached:65e3,output:250},si={"a":{input:1,cached:2,output:3}}`), null);
    assert.equal(parseConsoleMixes(''), null);
    assert.equal(parseConsoleMixes(null), null);
  });
});

describe('consoleBundleUrls', () => {
  it('finds go bundle assets (deduped, landing chunks excluded)', () => {
    const html = '<link href="/console/_build/assets/go-AbC123.js">'
      + '<script src="/console/_build/assets/go-AbC123.js"></script>'
      + '<link href="/console/_build/assets/landing-go-hero-XyZ.js">';
    assert.deepEqual(consoleBundleUrls(html), ['https://opencode.ai/console/_build/assets/go-AbC123.js']);
    assert.deepEqual(consoleBundleUrls('<p>nothing</p>'), []);
  });
});

describe('formulaEstimates', () => {
  const mixes = {
    generic: { input: 800, cached: 65000, output: 250 },
    perModel: new Map([['deepseek-v4.1-flash', { input: 410, cached: 71300, output: 310 }]])
  };
  const priced = (id, monthly, pin, pout, read) => ({
    id,
    go: { monthly_usage: monthly },
    cost: { text: { input: { price: pin, cache: { read } }, output: { price: pout } } }
  });
  it('reproduces the console figures for an own-mix model (flash 43300/86700)', () => {
    const { map, issues } = formulaEstimates(
      [priced('deepseek-v4.1-flash', { go: 100, 'go-plus': 200, 'go-teams': 105 }, 0.15, 0.6, 0.003)],
      mixes, 0.2
    );
    assert.deepEqual(issues, []);
    assert.equal(map.get('deepseek-v4.1-flash').go, 43300);
    assert.equal(map.get('deepseek-v4.1-flash').plus, 86700);
    assert.equal(map.get('deepseek-v4.1-flash')['go-plus'], 86700);
  });
  it('falls back to the generic mix for unmapped models (fast 4300/17200)', () => {
    const { map, issues } = formulaEstimates(
      [priced('deepseek-v4.1-flash-fast', { go: 20, 'go-plus': 80, 'go-teams': 25 }, 0.3, 1.2, 0.006)],
      mixes, 0.2
    );
    assert.deepEqual(issues, []);
    assert.equal(map.get('deepseek-v4.1-flash-fast').go, 4300);
    assert.equal(map.get('deepseek-v4.1-flash-fast').plus, 17200);
  });
  it('uses the input price when no cache-read price is published', () => {
    const model = priced('x', { go: 10, 'go-plus': 40 }, 0.1, 0.2, undefined);
    delete model.cost.text.input.cache;
    const { map, issues } = formulaEstimates([model], mixes, 0.2);
    assert.deepEqual(issues, []);
    // generic mix at input price: blended (80+6500+50)/1e6 = $0.00663 → 2/0.00663 ≈ 302
    assert.equal(map.get('x').go, 302);
  });
  it('treats a missing monthly allowance as unlimited, with no estimates', () => {
    const model = { id: 'freebie', go: {}, cost: { text: { input: { price: 0 }, output: { price: 0 } } } };
    const { map, issues } = formulaEstimates([model], mixes, 0.2);
    assert.deepEqual(issues, []);
    const entry = map.get('freebie');
    assert.equal(entry.go, null);
    assert.equal(entry.unlimited, true);
  });
  it('scales a catalog-published requests figure instead of pricing the mix', () => {
    const model = priced('pub', { go: 100, 'go-plus': 300 }, 5, 9, 9);
    model.go.requests = 1000;
    const { map, issues } = formulaEstimates([model], mixes, 0.2);
    assert.deepEqual(issues, []);
    assert.equal(map.get('pub').go, 1000);
    assert.equal(map.get('pub').plus, 3000);
  });
  it('reports an issue when a paid model cannot be priced', () => {
    const model = { id: 'broken', go: { monthly_usage: { go: 10 } } };
    const { issues } = formulaEstimates([model], mixes, 0.2);
    assert.equal(issues.length, 1);
    assert.ok(issues[0].includes('broken'));
  });
});

describe('compareFormulaToScrape', () => {
  const cells = (n, go, plus) => new Map(
    Array.from({ length: n }, (_, i) => [`m${i}`, { go, plus }])
  );
  it('accepts identical maps and maps with only tiny SSR-lag diffs', () => {
    const a = cells(8, 1000, 2000);
    const laggy = cells(8, 1005, 1990); // ≤0.5% apart, like the stale SSR snapshot
    assert.deepEqual(compareFormulaToScrape(a, laggy), { compared: 16, divergent: 0, ok: true });
  });
  it('rejects when many cells diverge by more than 2%', () => {
    const a = cells(8, 1000, 2000);
    const wrong = cells(8, 5000, 9000);
    const result = compareFormulaToScrape(a, wrong);
    assert.equal(result.ok, false);
    assert.ok(result.divergent > result.compared * 0.1);
  });
  it('cannot convict on fewer than 10 comparable cells', () => {
    const result = compareFormulaToScrape(cells(2, 1000, 2000), cells(2, 1, 1));
    assert.equal(result.compared, 4);
    assert.equal(result.ok, true);
  });
});

describe('guardAgainstDrift', () => {
  it('returns [] without a baseline and flags 2x movers', () => {
    assert.deepEqual(guardAgainstDrift([{ id: 'a' }], new Map(), null), []);
    const scraped = new Map([['a', { go: 10, goMonthly: 100 }]]);
    const prev = new Map([['a', 2]]); // now (100*0.2)/10 = 2 → inside band
    assert.deepEqual(guardAgainstDrift([{ id: 'a' }], scraped, prev), []);
    const prevHigh = new Map([['a', 0.5]]); // 2 > 0.5*2 → outlier
    assert.deepEqual(guardAgainstDrift([{ id: 'a' }], scraped, prevHigh), ['a']);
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
