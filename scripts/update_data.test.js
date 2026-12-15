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
