#!/usr/bin/env node
// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
// Hermetic unit tests for the mapping suggester (no network):
// `node --test scripts/suggest_anchors.test.js` (Node 18+ built-in runner).
'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { tokenize, releaseStamps, suggestFor, renderMarkdown } = require('./suggest_anchors');

const minimax = { id: 'minimax-m4', name: 'MiniMax M4', canonicalId: 'minimax/MiniMax-M4', releaseDate: '2026-12-03' };
const uuidRow = {
  slug: 'aa-016154a8-f4e4-4ba2-a4ac-58f4ec7bfb8a',
  name: 'MiniMax-M4 (Max)',
  provider: 'MiniMax',
  archived: false,
  qualityValue: 52.44,
  releaseDate: '2026-12-03'
};

describe('tokenize', () => {
  it('drops generic tokens but keeps version fragments', () => {
    assert.deepEqual(tokenize('Muse Ember 1.1 Free'), ['muse', 'ember', '1', '1']);
    assert.ok(tokenize('MiniMax-M4').includes('m4'));
  });
});

describe('releaseStamps', () => {
  it('extracts valid MMDD stamps and ignores other numbers', () => {
    assert.deepEqual([...releaseStamps('DeepSeek V4.1 Flash 1214', 'deepseek/deepseek-v4.1-flash-1214')], ['1214']);
    assert.deepEqual([...releaseStamps('DeepSeek V4.1 Flash 1017 (Max)')], ['1017']);
    assert.deepEqual([...releaseStamps('DeepSeek V4 Pro', 'deepseek/deepseek-v4-pro 236B 2026')], []);
  });
});

describe('suggestFor', () => {
  it('finds a UUID-slugged row by name tokens', () => {
    const [top] = suggestFor(minimax, [uuidRow, { slug: 'unrelated-thing', name: 'Unrelated Thing' }]);
    assert.equal(top.slug, uuidRow.slug);
    assert.ok(top.reasons.join(' ').includes('minimax'));
    assert.ok(top.reasons.join(' ').includes('same release date'));
    assert.ok(top.reasons.join(' ').includes('same provider'));
  });
  it('ranks a live scored row above an archived same-name row', () => {
    const archived = { ...uuidRow, slug: 'minimax-m4-old', name: 'MiniMax-M4', archived: true };
    const [first, second] = suggestFor(minimax, [archived, uuidRow]);
    assert.equal(first.slug, uuidRow.slug);
    assert.equal(second.slug, archived.slug);
    assert.ok(second.reasons.join(' ').includes('archived'));
  });
  it('ignores single generic shared tokens', () => {
    const cands = suggestFor(minimax, [{ slug: 'other-max', name: 'Other (Max)' }]);
    assert.deepEqual(cands, []);
  });
  it('ignores bare version-digit pairs', () => {
    const longcat = { id: 'longcat-2.5', name: 'LongCat-2.5', canonicalId: 'meituan/longcat-2.5' };
    const cands = suggestFor(longcat, [{ slug: 'claude-fable-5-2', name: 'Claude Fable 5.2' }]);
    assert.deepEqual(cands, []);
  });
  it('returns [] when nothing is similar', () => {
    assert.deepEqual(suggestFor(minimax, [{ slug: 'ernie-flash', name: 'ERNIE Flash' }]), []);
  });
  it('requires the same DeepSeek release stamp', () => {
    const deepseek = {
      id: 'deepseek-v4.1-flash',
      name: 'DeepSeek V4.1 Flash 1214',
      canonicalId: 'deepseek/deepseek-v4.1-flash-1214',
      releaseDate: '2026-12-14'
    };
    const older = {
      slug: 'deepseek-v4-1-flash-1017',
      name: 'DeepSeek V4.1 Flash 1017 (Max)',
      provider: 'DeepSeek',
      archived: false,
      qualityValue: 41.42,
      releaseDate: '2026-10-17'
    };
    const unstamped = {
      slug: 'deepseek-v4-1-flash',
      name: 'DeepSeek V4.1 Flash',
      provider: 'DeepSeek',
      archived: false,
      qualityValue: 42,
      releaseDate: '2026-12-14'
    };
    const current = {
      slug: 'deepseek-v4-1-flash-1214',
      name: 'DeepSeek V4.1 Flash 1214 (Max)',
      provider: 'DeepSeek',
      archived: false,
      qualityValue: 45,
      releaseDate: '2026-12-14'
    };
    assert.deepEqual(suggestFor(deepseek, [older, unstamped, current]).map(c => c.slug), [current.slug]);
  });
  it('does not apply the DeepSeek stamp rule to other providers', () => {
    const other = { id: 'other-1.0', name: 'Other 1.0 1214', canonicalId: 'other/other-1.0-1214' };
    const row = { slug: 'other-1-0-1017', name: 'Other 1.0 1017', archived: false, qualityValue: 40 };
    assert.equal(suggestFor(other, [row]).length, 1);
  });
  it('caps the list', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({
      slug: `minimax-m4-copy-${i}`, name: 'MiniMax M4', archived: false, qualityValue: 40 + i
    }));
    assert.equal(suggestFor(minimax, many, 4).length, 4);
  });
});

describe('renderMarkdown', () => {
  const needs = [{ model: { ...minimax, creator: 'MiniMax' }, candidates: [] }];
  it('marks action-needed and lists empty candidates plainly', () => {
    const md = renderMarkdown({ generatedAt: '2026-12-09T00:00:00.000Z', needs, awaiting: [] });
    assert.ok(md.includes('<!-- suggest-anchors:action-needed -->'));
    assert.ok(md.includes('No similar deggo rows found'));
  });
  it('marks all-rated when there is nothing to do', () => {
    const md = renderMarkdown({ generatedAt: '2026-12-09T00:00:00.000Z', needs: [], awaiting: [] });
    assert.ok(md.includes('<!-- suggest-anchors:all-rated -->'));
    assert.ok(md.includes('All chat models are rated'));
  });
  it('lists matched-but-scoreless rows separately', () => {
    const md = renderMarkdown({
      generatedAt: '2026-12-09T00:00:00.000Z',
      needs: [],
      awaiting: [{ id: 'qwen3.7-plus', slug: 'qwen3-7-plus', release: '2026-06-01', reason: 'awaiting GDP.pdf for AA v5.0.2' }]
    });
    assert.ok(md.includes('<!-- suggest-anchors:awaiting-start -->'));
    assert.ok(md.includes('awaiting deggo score'));
    assert.ok(md.includes('qwen3-7-plus'));
    assert.ok(md.includes('awaiting GDP.pdf for AA v5.0.2'));
  });
});
