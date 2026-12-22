#!/usr/bin/env node
// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
'use strict';

// Cheap hourly check: one catalog request plus one deggo metadata read,
// compared with the fingerprints in the committed data.json. Writes
// changed=true|false (either source moved) plus per-source flags to
// GITHUB_OUTPUT so the workflow can dispatch the full four-source build only
// when data moved. The docs retention table has no version endpoint and stays
// on the twice-daily full refresh.
//
// Deggo side compares the substantive fingerprint (scoring.deggoHash), not
// the `updatedAt` timestamp: deggo republishes hourly and bumps `updatedAt`
// even when every score is identical, which used to dispatch a full build
// that produced a timestamp-only snapshot. Snapshots predating deggoHash
// fall back to the timestamp comparison once, until the next full refresh
// writes the hash.

const fs = require('fs');
const path = require('path');
const { fetchCatalog, fetchWithRetry } = require('./catalog');
const { fingerprintDeggo } = require('./deggo_fingerprint');

const DATA_JSON = path.join(__dirname, '..', 'data.json');
const DEGGO_URL = 'https://models.deggo.fyi/api/models';

function committed() {
  try {
    return JSON.parse(fs.readFileSync(DATA_JSON, 'utf8'));
  } catch {
    return null;
  }
}

function writeOutput(values) {
  if (!process.env.GITHUB_OUTPUT) return;
  const lines = Object.entries(values).map(([k, v]) => `${k}=${v}\n`).join('');
  fs.appendFileSync(process.env.GITHUB_OUTPUT, lines);
}

async function main() {
  const snapshot = committed();
  const previousHash = snapshot ? snapshot.catalogHash || null : null;
  const previousDeggo = snapshot && snapshot.scoring ? snapshot.scoring.deggoUpdatedAt || null : null;
  const previousDeggoHash = snapshot && snapshot.scoring ? snapshot.scoring.deggoHash || null : null;

  const catalog = await fetchCatalog();
  const catalogChanged = previousHash !== catalog.hash;

  let deggoUpdatedAt = null;
  let deggoHash = null;
  let deggoChanged = false;
  try {
    const json = await fetchWithRetry(DEGGO_URL, { as: 'json' });
    deggoUpdatedAt = json.updatedAt || (json.scoring && json.scoring.updatedAt) || null;
    deggoHash = fingerprintDeggo(json);
    if (previousDeggoHash && deggoHash) {
      deggoChanged = deggoHash !== previousDeggoHash;
    } else if (!previousDeggoHash) {
      // Legacy snapshot without a stored fingerprint: timestamp comparison
      // once; the dispatched refresh writes deggoHash for future checks.
      deggoChanged = Boolean(previousDeggo) && Boolean(deggoUpdatedAt) && previousDeggo !== deggoUpdatedAt;
    }
    // Fingerprint momentarily unavailable with no legacy timestamp to compare:
    // deggoChanged stays false and the twice-daily refresh decides.
  } catch (err) {
    console.warn(`deggo check skipped: ${err.message}`);
  }

  const changed = catalogChanged || deggoChanged;

  console.log(`Catalog fingerprint: ${catalog.hash}`);
  console.log(`Committed fingerprint: ${previousHash || 'none (full refresh needed)'}`);
  console.log(`deggo fingerprint: ${deggoHash || 'unknown'} (committed: ${previousDeggoHash || 'none'})`);
  console.log(`deggo updatedAt: ${deggoUpdatedAt || 'unknown'} (committed: ${previousDeggo || 'none'})`);
  console.log(changed ? 'RESULT: changed' : 'RESULT: unchanged');

  writeOutput({ changed, catalog_changed: catalogChanged, deggo_changed: deggoChanged });
}

if (require.main === module) {
  main().catch(err => {
    console.error(`Catalog check failed: ${err.message}`);
    process.exit(1);
  });
} else {
  module.exports = { committed, writeOutput };
}
