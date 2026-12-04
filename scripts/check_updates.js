#!/usr/bin/env node
// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
'use strict';

// Cheap hourly check: one catalog request, compared with the fingerprint in
// the committed data.json. Prints changed=true|false to GITHUB_OUTPUT so the
// workflow can dispatch the full four-source build only when data moved.
// Limits, deggo and retention docs stay on the twice-daily full refresh.

const fs = require('fs');
const path = require('path');
const { fetchCatalog } = require('./catalog');

const DATA_JSON = path.join(__dirname, '..', 'data.json');

function committedHash() {
  try {
    const snapshot = JSON.parse(fs.readFileSync(DATA_JSON, 'utf8'));
    return snapshot.catalogHash || null;
  } catch {
    return null;
  }
}

async function main() {
  const catalog = await fetchCatalog();
  const previous = committedHash();
  const changed = previous !== catalog.hash;

  console.log(`Catalog fingerprint: ${catalog.hash}`);
  console.log(`Committed fingerprint: ${previous || 'none (full refresh needed)'}`);
  console.log(changed ? 'RESULT: changed' : 'RESULT: unchanged');

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
  }
}

main().catch(err => {
  console.error(`Catalog check failed: ${err.message}`);
  process.exit(1);
});
