#!/usr/bin/env node
// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
'use strict';

// Snapshot invariant gate: reads the freshly built (or committed) data.json
// and fails loudly when the numbers stop adding up. Codifies AGENTS.md "Data
// Invariants" so a bad scrape or derivation never gets committed silently.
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
for (const key of ['catalog', 'limits', 'deggo', 'docs']) {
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
    for (const field of ['monthly', 'est5h', 'perRequest', 'unlimited']) {
      if (!(field in allowance)) fail(`${row.id}: allowance.${plan.id}.${field} missing`);
    }
  }
  if (!row.region || !row.region.code) fail(`${row.id}: region.code missing`);
  if (!row.privacy || typeof row.privacy.training !== 'boolean') fail(`${row.id}: privacy.training missing`);
  if (typeof row.value !== 'number' && row.value !== null) fail(`${row.id}: value must be number or null`);
}

// 4. Allowance math: per-request cost consistent across plans (~1% tolerance).
// Go Teams is derived from Go, so a wider tolerance there flags real drift only.
for (const row of chat) {
  const costs = [];
  for (const plan of plans) {
    const allowance = row.allowance[plan.id];
    const monthly = allowance && allowance.monthly;
    const est5h = allowance && allowance.est5h;
    if (monthly && est5h) {
      const rules = data.rules || { rollingShare: 0.2 };
      costs.push({ plan: plan.id, cost: (monthly * rules.rollingShare) / est5h });
      if (allowance.estMonth !== est5h * 5) {
        fail(`${row.id}: ${plan.id} estMonth != est5h*5`);
      }
    }
  }
  for (let i = 1; i < costs.length; i += 1) {
    const [a, b] = [costs[0], costs[i]];
    const tolerance = (a.plan === 'go-teams' || b.plan === 'go-teams') ? 0.02 : 0.012;
    if (Math.abs(a.cost / b.cost - 1) > tolerance) {
      fail(`${row.id}: per-request ${a.plan} ${a.cost.toFixed(5)} vs ${b.plan} ${b.cost.toFixed(5)} (drift > ${(tolerance * 100).toFixed(1)}%)`);
    }
  }
}

// 5. No stale-snapshot markers left unexplained: limitsStaleIds must be real ids.
if (Array.isArray(data.limitsStaleIds)) {
  const ids = new Set(rows.map(r => r.id));
  for (const id of data.limitsStaleIds) {
    if (!ids.has(id)) fail(`limitsStaleIds contains unknown id ${id}`);
  }
}

if (errors.length) {
  console.error(`invariants: ${errors.length} problem(s) in data.json`);
  for (const message of errors.slice(0, 20)) console.error(`  - ${message}`);
  process.exit(1);
}
console.log(`invariants: ok (${rows.length} models, ${chat.length} paid chat)`);
