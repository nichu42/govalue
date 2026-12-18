#!/usr/bin/env node
// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
// Hermetic unit tests for the changelog diff and renderers. No network:
// `node --test scripts/changelog.test.js` (Node 18+ built-in runner).
'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  diffRows,
  retentionConflicted,
  trainingConflicted,
  pruneEntries,
  renderChangelogHtml,
  renderAtomFeed
} = require('./changelog');

function row(overrides) {
  return {
    id: 'm1',
    name: 'Model One',
    creator: 'Acme',
    canonicalId: 'acme/m1',
    free: false,
    context: 200000,
    maxOutput: 32000,
    pricing: { input: 1, output: 4, cacheRead: 0.1, cacheWrite: null, cacheWriteTiers: null },
    allowance: {
      go: { monthly: 10, estTokens5h: 10000000, unlimited: false },
      'go-plus': { monthly: 40, estTokens5h: 40000000, unlimited: false },
      'go-teams': { monthly: 20, estTokens5h: 20000000, unlimited: false }
    },
    privacy: { training: false, zdr: false, retentionDays: 30, retentionLabel: '30 days', limitedRegions: false, notes: null },
    region: { code: 'US/EU', label: 'Europe & United States', globalRequired: false },
    ...overrides
  };
}

describe('diffRows membership', () => {
  it('detects added and removed models', () => {
    const events = diffRows([row()], [row({ id: 'm2', name: 'Model Two', canonicalId: 'acme/m2' })]);
    assert.equal(events.filter(e => e.type === 'added').length, 1);
    assert.equal(events.filter(e => e.type === 'removed').length, 1);
  });
  it('collapses a shared canonical id into one rename', () => {
    const events = diffRows(
      [row({ id: 'old', name: 'Old Name' })],
      [row({ id: 'new', name: 'New Name' })]
    );
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'renamed');
    assert.match(events[0].text, /Old Name/);
    assert.match(events[0].text, /New Name/);
  });
  it('is silent on identical snapshots', () => {
    assert.deepEqual(diffRows([row()], [row()]), []);
  });
});

describe('diffRows field changes', () => {
  it('reports price changes, ignores estTokens5h jitter', () => {
    const before = row();
    const after = row();
    after.pricing = { ...after.pricing, input: 2 };
    after.allowance.go.estTokens5h = 99999999; // derived estimate: must not emit
    const events = diffRows([before], [after]);
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'price');
    assert.match(events[0].text, /input/);
  });
  it('groups privacy sub-changes into one event', () => {
    const before = row();
    const after = row();
    after.privacy = { ...after.privacy, training: true, zdr: true, retentionDays: 0, retentionLabel: '0 days' };
    const events = diffRows([before], [after]);
    const privacy = events.filter(e => e.type === 'privacy');
    assert.equal(privacy.length, 1);
    assert.match(privacy[0].text, /trains/);
    assert.match(privacy[0].text, /retention/);
  });
  it('reports monthly, free, unlimited, region and context changes', () => {
    const before = row();
    const after = row({
      free: true,
      context: 1000000,
      region: { code: 'CN', label: 'China', globalRequired: true }
    });
    after.allowance['go-plus'] = { monthly: 80, estTokens5h: 40000000, unlimited: false };
    after.allowance.go = { monthly: 10, estTokens5h: 10000000, unlimited: true };
    const types = new Set(diffRows([before], [after]).map(e => e.type));
    for (const t of ['monthly', 'free', 'unlimited', 'region', 'context']) {
      assert.ok(types.has(t), `missing ${t}`);
    }
  });
  it('ignores deggo-only differences (scores are not row fields)', () => {
    const before = row();
    const after = row();
    after.deggo = { quality: 9.9 };
    before.deggo = { quality: 1.1 };
    assert.deepEqual(diffRows([before], [after]), []);
  });
});

describe('diffRows contradictions', () => {
  it('logs retention contradiction onset alongside the privacy flip', () => {
    const before = row({ privacy: { training: false, zdr: true, retentionDays: 0, retentionLabel: 'ZDR', retentionRaw: '0 days', limitedRegions: false, notes: null } });
    const after = row({ privacy: { training: false, zdr: false, retentionDays: 0, retentionLabel: 'ZDR', retentionRaw: '0 days', limitedRegions: false, notes: null } });
    const types = diffRows([before], [after]).map(e => e.type);
    assert.ok(types.includes('privacy'), 'flag flip still reported');
    assert.ok(types.includes('conflict'), 'contradiction onset reported');
    const conflict = diffRows([before], [after]).find(e => e.type === 'conflict');
    assert.match(conflict.text, /No ZDR/);
  });
  it('logs training contradiction onset when the flag drops but the caveat stays', () => {
    const notes = { training: 'in exchange for permission to train' };
    const before = row({ privacy: { training: true, zdr: false, retentionDays: null, retentionLabel: 'No ZDR', retentionRaw: 'Not ZDR', limitedRegions: false, notes } });
    const after = row({ privacy: { training: false, zdr: false, retentionDays: null, retentionLabel: 'No ZDR', retentionRaw: 'Not ZDR', limitedRegions: false, notes } });
    const conflict = diffRows([before], [after]).find(e => e.type === 'conflict');
    assert.ok(conflict, 'contradiction onset reported');
    assert.match(conflict.text, /Yes ⚠/);
  });
  it('logs resolution and stays silent when nothing changes', () => {
    const conflicted = row({ privacy: { training: false, zdr: false, retentionDays: 0, retentionLabel: 'ZDR', retentionRaw: '0 days', limitedRegions: false, notes: null } });
    const clean = row();
    const resolved = diffRows([conflicted], [clean]).find(e => e.type === 'conflict');
    assert.ok(resolved, 'resolution reported');
    assert.match(resolved.text, /resolved/);
    assert.deepEqual(diffRows([conflicted], [conflicted]).filter(e => e.type === 'conflict'), []);
    assert.deepEqual(diffRows([clean], [clean]).filter(e => e.type === 'conflict'), []);
  });
  it('predicates mirror the board badges', () => {
    assert.equal(retentionConflicted(row()), false);
    assert.equal(retentionConflicted(row({ privacy: { ...row().privacy, retentionDays: 0 } })), true);
    assert.equal(trainingConflicted(row()), false);
  });
});

describe('pruneEntries', () => {
  it('keeps 90 days of history', () => {
    const now = new Date('2026-12-04T12:00:00Z').valueOf();
    const entries = [
      { id: 'a', date: '2026-12-01T00:00:00Z' },
      { id: 'b', date: '2026-08-01T00:00:00Z' }
    ];
    const kept = pruneEntries(entries, now);
    assert.deepEqual(kept.map(e => e.id), ['a']);
  });
});

describe('renderers', () => {
  const store = {
    updatedAt: '2026-12-04T12:00:00Z',
    entries: [{
      id: 'c20261204',
      date: '2026-12-04T12:00:00Z',
      events: [{ type: 'added', id: 'm2', name: 'Model <Two>', text: 'Model <Two> & friends joined Go' }]
    }]
  };
  it('escapes event text in HTML and Atom', () => {
    const html = renderChangelogHtml(store, { updatedAt: '2026-12-04T12:00:00Z' });
    assert.ok(html.includes('Model &lt;Two&gt; &amp; friends joined Go'));
    assert.ok(!html.includes('<Two>'));
    const feed = renderAtomFeed(store);
    assert.ok(feed.includes('<feed xmlns="http://www.w3.org/2005/Atom">'));
    assert.ok(feed.includes('<link rel="self" href="https://govalue.on.deploybase.dev/feed.xml" />'));
    assert.ok(feed.includes('<updated>2026-12-04T12:00:00.000Z</updated>'));
    assert.ok(feed.includes('Model &lt;Two&gt; &amp; friends joined Go'));
    assert.ok(feed.includes('<link rel="alternate" href="https://govalue.on.deploybase.dev/changelog.html#c20261204" />'));
    assert.ok(!feed.includes('<Two>'));
  });
  it('uses an optional custom entry title in HTML and Atom', () => {
    const manual = {
      updatedAt: '2026-12-18T15:15:00Z',
      entries: [{
        id: 'c20261218151500',
        date: '2026-12-18T15:15:00Z',
        title: 'Site update: new scoring & chart',
        events: [
          { type: 'site', id: 's1', name: 'A', text: 'First item' },
          { type: 'site', id: 's2', name: 'B', text: 'Second item' }
        ]
      }]
    };
    const html = renderChangelogHtml(manual, { updatedAt: '2026-12-18T15:15:00Z' });
    assert.ok(html.includes('Site update: new scoring &amp; chart'));
    const feed = renderAtomFeed(manual);
    assert.ok(feed.includes('<title>Site update: new scoring &amp; chart</title>'));
    assert.ok(!feed.includes('2 Go model changes'));
  });
  it('renders an empty state without entries', () => {
    const html = renderChangelogHtml({ updatedAt: '2026-12-04T12:00:00Z', entries: [] }, null);
    assert.match(html, /No tracked changes/);
    const feed = renderAtomFeed({ updatedAt: '2026-12-04T12:00:00Z', entries: [] });
    assert.ok(!feed.includes('<entry>'));
  });
});
