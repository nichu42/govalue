// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
'use strict';

// Substantive fingerprint of the deggo payload, mirroring catalog.js's
// fingerprintCatalog. The updater stores it in data.json (scoring.deggoHash);
// the cheap hourly check compares it with a fresh deggo response and
// dispatches the full build only when scores/costs/versions actually moved.
//
// deggo republishes frequently and bumps its top-level `updatedAt` even when
// every score is identical (2026-12-22: hourly republication produced
// timestamp-only snapshots and commits). Observation timestamps are therefore
// dropped before hashing, at any depth: `updatedAt`, `epochObservedAt`,
// `lastSeenAt`, `observedAt`, `created`, `fetchedAt`, `generatedAt`.
// Real metadata (`releaseDate`, quality, cost, cross-checks, scoring
// versions) stays in the hash: any value change is a dispatch trigger.
// Fail-open by design: an unexpected volatile field only means an occasional
// extra dispatch (timestamp-only commit), never a missed update beyond the
// twice-daily scheduled refresh.

const crypto = require('crypto');

const VOLATILE_KEYS = new Set([
  'updatedat',
  'epochobservedat',
  'lastseenat',
  'observedat',
  'created',
  'fetchedat',
  'generatedat'
]);

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (VOLATILE_KEYS.has(key.toLowerCase())) continue;
      out[key] = canonicalize(value[key]);
    }
    return out;
  }
  return value;
}

function fingerprintDeggo(json) {
  if (!json || !Array.isArray(json.models)) return null;
  const models = [...json.models].sort((a, b) => {
    const ka = `${a && a.slug ? a.slug : ''}\n${a && a.name ? a.name : ''}`;
    const kb = `${b && b.slug ? b.slug : ''}\n${b && b.name ? b.name : ''}`;
    return ka.localeCompare(kb);
  });
  const payload = { scoring: json.scoring || null, models };
  return crypto.createHash('sha256').update(JSON.stringify(canonicalize(payload))).digest('hex');
}

module.exports = { fingerprintDeggo };
