#!/usr/bin/env node
// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
'use strict';

// Weekly link probe: GETs the four data sources plus every source URL
// referenced in config/*.json. Zero dependencies, hermetic otherwise.
// Exits 1 listing the failures so CI can file a broken-link issue.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TIMEOUT_MS = 25000;

const SOURCES = [
  'https://opencode.ai/inference/go/v1/models',
  'https://opencode.ai/console/go',
  'https://models.deggo.fyi/api/models',
  'https://opencode.ai/docs/console/go/'
];

function configUrls() {
  const urls = new Set();
  for (const file of fs.readdirSync(path.join(ROOT, 'config'))) {
    if (!file.endsWith('.json')) continue;
    let json;
    try {
      json = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', file), 'utf8'));
    } catch {
      continue;
    }
    const walk = value => {
      if (typeof value === 'string' && /^https?:\/\//.test(value)) urls.add(value.split('#')[0]);
      else if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') Object.values(value).forEach(walk);
    };
    walk(json);
  }
  return [...urls];
}

async function probe(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': 'GoValue-linkcheck/1.0' },
      signal: ctrl.signal
    });
    // Some doc pages 403 bots while serving browsers; treat 403 as "alive".
    if (res.status === 403) return { url, ok: true, note: '403 (bot-blocked, treated as alive)' };
    if (!res.ok) return { url, ok: false, note: `HTTP ${res.status}` };
    return { url, ok: true };
  } catch (err) {
    return { url, ok: false, note: err.name === 'AbortError' ? 'timeout' : err.message };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const urls = [...new Set([...SOURCES, ...configUrls()])];
  console.log(`probing ${urls.length} URLs`);
  const results = [];
  for (const url of urls) {
    const result = await probe(url);
    console.log(`  ${result.ok ? 'ok  ' : 'FAIL'} ${url}${result.note ? ` (${result.note})` : ''}`);
    results.push(result);
    await new Promise(resolve => setTimeout(resolve, 300)); // be polite
  }
  const failed = results.filter(r => !r.ok);
  if (failed.length) {
    console.error(`link check: ${failed.length} failure(s)`);
    process.exit(1);
  }
  console.log('link check: ok');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
