#!/usr/bin/env node
// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
'use strict';

// Snapshot freshness probe: exits 1 when data.json is older than the given
// max age (default 36h — twice the twice-daily cadence plus slack). Hermetic.

const fs = require('fs');
const path = require('path');

const DATA_JSON = path.join(__dirname, '..', 'data.json');

const arg = process.argv.find(a => a.startsWith('--max-age-hours='));
const maxAgeHours = arg ? Number(arg.split('=')[1]) : 36;
if (!Number.isFinite(maxAgeHours) || maxAgeHours <= 0) {
  console.error('check_freshness: --max-age-hours must be a positive number');
  process.exit(2);
}

let updatedAt;
try {
  updatedAt = JSON.parse(fs.readFileSync(DATA_JSON, 'utf8')).updatedAt;
} catch (err) {
  console.error(`check_freshness: data.json unreadable (${err.message})`);
  process.exit(1);
}
const ageMs = Date.now() - Date.parse(updatedAt);
if (Number.isNaN(ageMs)) {
  console.error('check_freshness: updatedAt unparsable');
  process.exit(1);
}
const ageHours = ageMs / 3600000;
console.log(`snapshot age: ${ageHours.toFixed(1)}h (max ${maxAgeHours}h, updatedAt ${updatedAt})`);
if (ageHours > maxAgeHours) {
  console.error('check_freshness: STALE');
  process.exit(1);
}
console.log('check_freshness: fresh');
