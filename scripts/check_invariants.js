#!/usr/bin/env node
// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
'use strict';

// Snapshot invariant gate: reads the freshly built (or committed) data.json
// and fails loudly when the numbers stop adding up. Codifies AGENTS.md "Data
// Invariants" so a bad fetch or derivation never gets committed silently.
// Hermetic: no network.

const fs = require('fs');
const path = require('path');

const DATA_JSON = path.join(__dirname, '..', 'data.json');
const errors = [];

function fail(message) {
  errors.push(message);
}

let data;
try {
  data = JSON.parse(fs.readFileSync(DATA_JSON, 'utf8'));
} catch (err) {
  console.error(`invariants: data.json unreadable (${err.message})`);
  process.exit(1);
}

const rows = Array.isArray(data.rows) ? data.rows : [];
const chat = rows.filter(r => r.type === 'chat' && !r.free);
const plans = Array.isArray(data.plans) ? data.plans : [];

// 1. Counts match the rows they describe.
if (data.counts) {
  const { models, chat: chatCount, ratedChat, free, freeChat } = data.counts;
  if (models !== rows.length) fail(`counts.models ${models} != rows.length ${rows.length}`);
  if (chatCount !== rows.filter(r => r.type === 'chat').length) fail('counts.chat disagrees with rows');
  const rated = rows.filter(r => r.value !== null);
  if (ratedChat !== chat.filter(r => r.value !== null).length) fail('counts.ratedChat disagrees with rows');
  if (rated.length !== (data.counts.rated ?? rated.length)) fail('counts.rated disagrees with rows');
  if (free !== rows.filter(r => r.free).length) fail('counts.free disagrees with rows');
  if (freeChat !== rows.filter(r => r.free && r.type === 'chat').length) fail('counts.freeChat disagrees with rows');
}

// 2. Sources + scoring metadata present (versions read at build time, never hardcoded).
for (const key of ['catalog', 'deggo', 'docs']) {
  if (typeof (data.sources || {})[key] !== 'boolean') fail(`sources.${key} must be boolean`);
}
if (!data.catalogHash) fail('catalogHash missing');
if (!data.updatedAt || Number.isNaN(Date.parse(data.updatedAt))) fail('updatedAt missing or unparsable');
if (!data.scoring || !data.scoring.qualityVersion) fail('scoring.qualityVersion missing (must be read from deggo)');
if (plans.length < 2) fail('plans must list at least two plans');

// 3. Every row carries the fields the UI reads.
for (const row of rows) {
  for (const plan of plans) {
    const allowance = row.allowance && row.allowance[plan.id];
    if (!allowance) { fail(`${row.id}: allowance.${plan.id} missing`); continue; }
    for (const field of ['monthly', 'discount', 'estTokens5h', 'estTokensMonth', 'effectiveCostPerTask', 'value', 'unlimited']) {
      if (!(field in allowance)) fail(`${row.id}: allowance.${plan.id}.${field} missing`);
    }
  }
  if (!row.region || !row.region.code) fail(`${row.id}: region.code missing`);
  if (!row.privacy || typeof row.privacy.training !== 'boolean') fail(`${row.id}: privacy.training missing`);
  if (typeof row.value !== 'number' && row.value !== null) fail(`${row.id}: value must be number or null`);
}

// 4. Allowance & subscription-effective cost math consistency across plans.
const rules = data.rules || { rollingShare: 0.2 };
for (const row of chat) {
  for (const plan of plans) {
    const allowance = row.allowance[plan.id];
    const monthly = allowance && allowance.monthly;
    const estTokens5h = allowance && allowance.estTokens5h;
    if (monthly && estTokens5h) {
      if (allowance.estTokensMonth !== estTokens5h * 5) {
        fail(`${row.id}: ${plan.id} estTokensMonth != estTokens5h*5`);
      }
      if (row.blended > 0) {
        const impliedBlended = (monthly * rules.rollingShare) / (estTokens5h / 1e6);
        if (Math.abs(impliedBlended / row.blended - 1) > 0.005) {
          fail(`${row.id}: ${plan.id} estTokens5h disagrees with coding blended price`);
        }
      }
    }
    if (monthly && row.goCostPerTask !== null && row.goCostPerTask > 0 && plan.price > 0) {
      const expected = row.goCostPerTask * (plan.price / monthly);
      if (allowance.effectiveCostPerTask === null || Math.abs(allowance.effectiveCostPerTask / expected - 1) > 0.005) {
        fail(`${row.id}: ${plan.id} effectiveCostPerTask ${allowance.effectiveCostPerTask} != expected ${expected.toFixed(6)}`);
      }
    }
  }
}

if (errors.length) {
  console.error(`invariants: ${errors.length} problem(s) in data.json`);
  for (const message of errors.slice(0, 20)) console.error(`  - ${message}`);
  process.exit(1);
}
console.log(`invariants: ok (${rows.length} models, ${chat.length} paid chat)`);
