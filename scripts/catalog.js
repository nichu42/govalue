// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
'use strict';

// Shared catalog fetch + fingerprint. The updater stores the fingerprint in
// data.json; the cheap hourly check compares it with a fresh catalog response
// and dispatches the full four-source build only when something changed.

const crypto = require('crypto');

const CATALOG_URL = 'https://opencode.ai/inference/go/v1/models';
const UA = 'GoValue/1.0 (+https://github.com/nichu42/govalue)';

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchWithRetry(url, { as = 'json', tries = 3 } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': UA, accept: as === 'json' ? 'application/json' : 'text/html' },
        signal: AbortSignal.timeout(25000)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return as === 'json' ? await res.json() : await res.text();
    } catch (err) {
      lastError = err;
      if (attempt < tries) await sleep(1000 * attempt);
    }
  }
  throw lastError;
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canonicalize(value[key]);
    return out;
  }
  return value;
}

// Key order and model order are irrelevant; any value change is not.
// `created` is a per-response timestamp (it moves on every request), not model
// metadata, so it is dropped before hashing.
function fingerprintCatalog(models) {
  const ordered = models
    .map(({ created, ...model }) => model)
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return crypto.createHash('sha256').update(JSON.stringify(canonicalize(ordered))).digest('hex');
}

async function fetchCatalog() {
  const json = await fetchWithRetry(CATALOG_URL, { as: 'json' });
  if (!json || json.object !== 'list' || !Array.isArray(json.data)) {
    throw new Error(`Unexpected catalog shape from ${CATALOG_URL}`);
  }
  return { models: json.data, hash: fingerprintCatalog(json.data) };
}

module.exports = { CATALOG_URL, fetchWithRetry, fetchCatalog, fingerprintCatalog };
