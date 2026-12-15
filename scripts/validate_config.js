#!/usr/bin/env node
// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
'use strict';

// Hermetic config validation: no network. Fails loudly on shape drift so a
// typo in config/ never ships to the board silently. Run in CI on every PR
// and locally before pushing.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CONFIG = path.join(ROOT, 'config');

const errors = [];

function fail(message) {
  errors.push(message);
}

function readJson(name) {
  try {
    return JSON.parse(fs.readFileSync(path.join(CONFIG, name), 'utf8'));
  } catch (err) {
    fail(`${name}: unreadable (${err.message})`);
    return null;
  }
}

function isSorted(keys) {
  // Contributor convention is human A–Z (separators and case don't order).
  const norm = key => String(key).toLowerCase().replace(/[^a-z0-9]/g, '');
  return keys.every((key, i) => i === 0 || norm(keys[i - 1]) <= norm(key));
}

// plans.json: ids unique, display labels present, rules sane, keys plausible.
{
  const plans = readJson('plans.json');
  if (plans) {
    if (!Array.isArray(plans.plans) || !plans.plans.length) {
      fail('plans.json: plans must be a non-empty array');
    } else {
      const ids = plans.plans.map(p => p.id);
      if (new Set(ids).size !== ids.length) fail('plans.json: duplicate plan id');
      for (const plan of plans.plans) {
        if (!plan.id || !plan.name) fail(`plans.json: plan missing id/name (${JSON.stringify(plan).slice(0, 80)})`);
        if (!plan.priceLabel) fail(`plans.json: plan ${plan.id} missing priceLabel (plan switch renders from data)`);
        if (!plan.monthlyKey) fail(`plans.json: plan ${plan.id} missing monthlyKey`);
        if (!plan.requestsKey) fail(`plans.json: plan ${plan.id} missing requestsKey`);
        if (plan.requestsKey !== 'derived' && plan.requestsKey !== plan.monthlyKey) {
          fail(`plans.json: plan ${plan.id} requestsKey=${plan.requestsKey} matches neither a console plan nor "derived"`);
        }
      }
    }
    const rules = plans.rules || {};
    for (const key of ['rollingShare', 'weeklyShare']) {
      const value = rules[key];
      if (typeof value !== 'number' || !(value > 0) || !(value < 1)) {
        fail(`plans.json: rules.${key} must be a fraction in (0, 1)`);
      }
    }
  }
}

// deggo_anchors.json: sorted A–Z, non-empty slugs, variant present-or-null,
// canonicalId pins the anchor to the release it was verified against.
{
  const anchors = readJson('deggo_anchors.json');
  if (anchors) {
    const keys = Object.keys(anchors).filter(k => !k.startsWith('_'));
    if (!isSorted(keys)) fail('deggo_anchors.json: entries must stay sorted A–Z');
    for (const key of keys) {
      const anchor = anchors[key];
      if (!anchor || typeof anchor.slug !== 'string' || !anchor.slug) {
        fail(`deggo_anchors.json: ${key} needs a non-empty slug`);
      }
      if ('variant' in anchor && !(typeof anchor.variant === 'string' || anchor.variant === null)) {
        fail(`deggo_anchors.json: ${key} variant must be a string or null`);
      }
      if (typeof anchor.canonicalId !== 'string' || !anchor.canonicalId) {
        fail(`deggo_anchors.json: ${key} needs a non-empty canonicalId pin`);
      }
    }
  }
}

// creators.json: prefix map non-empty, byId entries have names.
{
  const creators = readJson('creators.json');
  if (creators) {
    const prefixes = creators.canonicalPrefix || {};
    if (!Object.keys(prefixes).length) fail('creators.json: canonicalPrefix must not be empty');
    for (const [prefix, name] of Object.entries(prefixes)) {
      if (!name) fail(`creators.json: empty display name for prefix ${prefix}`);
    }
    for (const [id, name] of Object.entries(creators.byId || {})) {
      if (!name) fail(`creators.json: empty display name for byId ${id}`);
    }
  }
}

// privacy_notes.json / region_notes.json: documented shape, region default intact.
{
  const privacy = readJson('privacy_notes.json');
  if (privacy) {
    for (const [id, note] of Object.entries(privacy)) {
      if (id.startsWith('_')) continue;
      if (!note || typeof note !== 'object') { fail(`privacy_notes.json: ${id} must be an object`); continue; }
      if (!note.source || !/^https?:/.test(note.source)) {
        fail(`privacy_notes.json: ${id} needs a source URL`);
      }
      if (!note.training && !note.retention && !note.regions) {
        fail(`privacy_notes.json: ${id} has no training/retention/regions caveat`);
      }
    }
  }
  const regions = readJson('region_notes.json');
  if (regions) {
    const def = regions._default;
    if (!def || !def.code || !def.label || typeof def.globalRequired !== 'boolean') {
      fail('region_notes.json: _default must define code, label and globalRequired');
    }
    for (const [id, note] of Object.entries(regions)) {
      if (id.startsWith('_')) continue;
      if (!note || typeof note.code !== 'string' || typeof note.label !== 'string') {
        fail(`region_notes.json: ${id} needs code and label`);
      }
      if (typeof note.globalRequired !== 'boolean') {
        fail(`region_notes.json: ${id} needs boolean globalRequired`);
      }
      if (note.globalRequired && !note.reason && !note.source) {
        fail(`region_notes.json: ${id} is Global-gated but documents no reason or source`);
      }
    }
  }
}

if (errors.length) {
  console.error(`config validation: ${errors.length} problem(s)`);
  for (const message of errors) console.error(`  - ${message}`);
  process.exit(1);
}
console.log('config validation: ok');
