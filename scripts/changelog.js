#!/usr/bin/env node
// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
'use strict';

// Change detection and changelog artifacts for the Go model board.
//
// Scope (major changes only, by design): model added / removed / renamed,
// token price changes, monthly allowance changes, free flips, unlimited flips,
// privacy changes (training, ZDR, retention, limited regions, caveats),
// API-vs-docs contradictions (onset and resolution, for retention and training),
// region-gate changes and context / max-output changes. Deliberately ignored:
// scraped est-requests (jittery), deggo scores (separate source, batched
// rescores would flood the feed), descriptions and other display metadata.
//
// Artifacts (all committed, all generated — never edit by hand):
//   changelog.json   append-only digest entries, one per build that changed
//                    data, pruned to CHANGELOG_DAYS of history
//   changelog.html   human-readable page in the site chrome
//   feed.xml         RSS 2.0, one item per digest entry
//
// update_data.js calls updateChangelog() after building the new snapshot.
// `node scripts/changelog.js --rebuild` regenerates the HTML + RSS purely
// from the committed JSON (used locally); `--check` verifies they are in
// sync (used by the Validate workflow, no network).

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CHANGELOG_JSON = path.join(ROOT, 'changelog.json');
const CHANGELOG_HTML = path.join(ROOT, 'changelog.html');
const FEED_XML = path.join(ROOT, 'feed.xml');
const DATA_JSON = path.join(ROOT, 'data.json');

const SITE_URL = 'https://govalue.on.deploybase.dev/';
const CHANGELOG_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// Prices as in build_methodology.js: up to 3 decimals, at least 2.
function fmtPrice(value) {
  if (!Number.isFinite(value)) return '—';
  const trimmed = value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  const [whole, fraction = ''] = trimmed.split('.');
  return `$${whole}.${fraction.padEnd(2, '0')}`;
}

function trimNum(value) {
  return String(value).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
}

function fmtCtx(value) {
  if (!Number.isFinite(value)) return '—';
  if (value >= 1048576) return `${trimNum(Math.round((value / 1048576) * 100) / 100)}M`;
  if (value >= 1024) return `${trimNum(Math.round((value / 1024) * 100) / 100)}k`;
  return String(value);
}

function fmtMonthly(value) {
  if (value === null || value === undefined) return 'no limit published';
  return `$${trimNum(Math.round(value * 100) / 100)}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function fmtDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.valueOf())) return String(iso);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

function rfc3339(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.valueOf()) ? new Date().toISOString() : d.toISOString();
}

function samePrice(a, b) {
  if (a === b) return true;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.abs(a - b) < 1e-9;
}

function sameMonthly(a, b) {
  const norm = v => (v === null || v === undefined ? null : Math.round(v * 100));
  return norm(a) === norm(b);
}

// Contradiction predicates — the same rules as the board badges in app.js
// (retentionCell fails closed on !zdr + docs "0 days"; trainCell on a training
// caveat + training=false). Flag flips are reported as privacy events above;
// the onset/resolution of the disagreement itself gets its own event below.
function retentionConflicted(row) {
  const privacy = (row || {}).privacy || {};
  return !privacy.zdr && privacy.retentionDays === 0;
}

function trainingConflicted(row) {
  const privacy = (row || {}).privacy || {};
  return !privacy.training && Boolean(privacy.notes && privacy.notes.training);
}

// ---------------------------------------------------------------------------
// Diff: previous rows vs next rows -> flat event list.
// ---------------------------------------------------------------------------

function diffRows(prevRows, nextRows, plans) {
  const prev = new Map((prevRows || []).map(row => [row.id, row]));
  const next = new Map((nextRows || []).map(row => [row.id, row]));
  const events = [];

  const added = [];
  const removed = [];
  for (const row of next.values()) {
    if (!prev.has(row.id)) added.push(row);
  }
  for (const row of prev.values()) {
    if (!next.has(row.id)) removed.push(row);
  }

  // Rename detection: an added + removed pair sharing a canonical id is one
  // rename, not a sunset plus a launch.
  const removedByCanonical = new Map();
  for (const row of removed) {
    if (row.canonicalId) removedByCanonical.set(row.canonicalId, row);
  }
  const consumedRemoved = new Set();
  for (const row of added) {
    const match = row.canonicalId ? removedByCanonical.get(row.canonicalId) : null;
    if (match && !consumedRemoved.has(match.id)) {
      consumedRemoved.add(match.id);
      events.push({
        type: 'renamed',
        id: row.id,
        name: row.name || row.id,
        text: `“${match.name || match.id}” renamed to “${row.name || row.id}”`
      });
    } else {
      events.push({
        type: 'added',
        id: row.id,
        name: row.name || row.id,
        text: `${row.name || row.id}${row.creator ? ` by ${row.creator}` : ''} joined Go`
      });
    }
  }
  for (const row of removed) {
    if (consumedRemoved.has(row.id)) continue;
    events.push({
      type: 'removed',
      id: row.id,
      name: row.name || row.id,
      text: `${row.name || row.id} left Go`
    });
  }

  const planList = Array.isArray(plans) && plans.length
    ? plans.map(p => ({ id: p.id, name: p.name || p.id }))
    : [{ id: 'go', name: 'Go' }, { id: 'go-plus', name: 'Go Plus' }, { id: 'go-teams', name: 'Go Teams' }];

  for (const row of next.values()) {
    const before = prev.get(row.id);
    if (!before) continue;
    const name = row.name || row.id;

    if ((before.name || before.id) !== (row.name || row.id)) {
      events.push({
        type: 'renamed',
        id: row.id,
        name,
        text: `“${before.name || before.id}” renamed to “${row.name || row.id}”`
      });
    }

    const priceParts = [];
    const priceFields = [
      ['input', 'input'],
      ['output', 'output'],
      ['cacheRead', 'cache read'],
      ['cacheWrite', 'cache write']
    ];
    for (const [field, label] of priceFields) {
      const a = before.pricing ? before.pricing[field] : null;
      const b = row.pricing ? row.pricing[field] : null;
      if (!samePrice(a, b)) priceParts.push(`${label} ${fmtPrice(a)} → ${fmtPrice(b)} /1M`);
    }
    const tiersBefore = before.pricing ? JSON.stringify(before.pricing.cacheWriteTiers || null) : 'null';
    const tiersAfter = row.pricing ? JSON.stringify(row.pricing.cacheWriteTiers || null) : 'null';
    if (tiersBefore !== tiersAfter && priceParts.every(p => !p.startsWith('cache write'))) {
      priceParts.push('cache-write tiers changed');
    }
    if (priceParts.length) {
      events.push({ type: 'price', id: row.id, name, text: `Price (${name}): ${priceParts.join('; ')}` });
    }

    const monthlyParts = [];
    for (const plan of planList) {
      const a = before.allowance && before.allowance[plan.id] ? before.allowance[plan.id].monthly : null;
      const b = row.allowance && row.allowance[plan.id] ? row.allowance[plan.id].monthly : null;
      if (!sameMonthly(a, b)) monthlyParts.push(`${plan.name} ${fmtMonthly(a)} → ${fmtMonthly(b)}`);
    }
    if (monthlyParts.length) {
      events.push({ type: 'monthly', id: row.id, name, text: `Monthly allowance (${name}): ${monthlyParts.join('; ')}` });
    }

    if (Boolean(before.free) !== Boolean(row.free)) {
      events.push({
        type: 'free',
        id: row.id,
        name,
        text: row.free
          ? `${name} became free for a limited time (excluded from the paid ranking)`
          : `${name} is no longer free (back in the paid ranking)`
      });
    }

    const unlimitedBefore = Boolean(before.allowance && before.allowance.go && before.allowance.go.unlimited);
    const unlimitedAfter = Boolean(row.allowance && row.allowance.go && row.allowance.go.unlimited);
    if (unlimitedBefore !== unlimitedAfter) {
      events.push({
        type: 'unlimited',
        id: row.id,
        name,
        text: unlimitedAfter
          ? `${name}: Go requests now unlimited`
          : `${name}: Go requests now capped`
      });
    }

    const privacyParts = [];
    const privBefore = before.privacy || {};
    const privAfter = row.privacy || {};
    if (Boolean(privBefore.training) !== Boolean(privAfter.training)) {
      privacyParts.push(privAfter.training ? 'now trains on your data (opt-in)' : 'no longer trains on your data');
    }
    if (Boolean(privBefore.zdr) !== Boolean(privAfter.zdr)) {
      privacyParts.push(privAfter.zdr ? 'zero data retention (ZDR)' : 'no longer zero retention');
    }
    if ((privBefore.retentionDays ?? null) !== (privAfter.retentionDays ?? null)) {
      const label = privAfter.retentionLabel || (privAfter.retentionDays === null ? 'No ZDR' : privAfter.retentionDays === 0 ? 'ZDR' : `${privAfter.retentionDays} days`);
      privacyParts.push(`retention ${privBefore.retentionLabel || '—'} → ${label}`);
    }
    if (Boolean(privBefore.limitedRegions) !== Boolean(privAfter.limitedRegions)) {
      privacyParts.push(privAfter.limitedRegions ? 'limited regions apply' : 'limited regions lifted');
    }
    if (JSON.stringify(privBefore.notes || null) !== JSON.stringify(privAfter.notes || null)) {
      privacyParts.push('privacy caveat text updated');
    }
    if (privacyParts.length) {
      events.push({ type: 'privacy', id: row.id, name, text: `Privacy (${name}): ${privacyParts.join('; ')}` });
    }

    const conflictParts = [];
    const hadRetConflict = retentionConflicted(before);
    const hasRetConflict = retentionConflicted(row);
    if (!hadRetConflict && hasRetConflict) {
      const raw = (row.privacy || {}).retentionRaw || '0 days';
      conflictParts.push(`API reports no ZDR but docs still list “${raw}” — badge shows No ZDR ⚠`);
    } else if (hadRetConflict && !hasRetConflict) {
      conflictParts.push('retention contradiction resolved — API and docs agree again');
    }
    const hadTrainConflict = trainingConflicted(before);
    const hasTrainConflict = trainingConflicted(row);
    if (!hadTrainConflict && hasTrainConflict) {
      conflictParts.push('API reports no training but docs still describe an opt-in — badge shows Yes ⚠');
    } else if (hadTrainConflict && !hasTrainConflict) {
      conflictParts.push('training contradiction resolved — API and docs agree again');
    }
    if (conflictParts.length) {
      events.push({ type: 'conflict', id: row.id, name, text: `Contradiction (${name}): ${conflictParts.join('; ')}` });
    }

    const regionBefore = before.region || {};
    const regionAfter = row.region || {};
    if (Boolean(regionBefore.globalRequired) !== Boolean(regionAfter.globalRequired)
      || (regionBefore.code || null) !== (regionAfter.code || null)) {
      const label = regionAfter.label || regionAfter.code || 'unknown';
      events.push({
        type: 'region',
        id: row.id,
        name,
        text: regionAfter.globalRequired
          ? `Region (${name}): now needs Global (${label})`
          : `Region (${name}): Global no longer required (${label})`
      });
    }

    const ctxParts = [];
    if ((before.context ?? null) !== (row.context ?? null)) {
      ctxParts.push(`context ${fmtCtx(before.context)} → ${fmtCtx(row.context)}`);
    }
    if ((before.maxOutput ?? null) !== (row.maxOutput ?? null)) {
      ctxParts.push(`max output ${fmtCtx(before.maxOutput)} → ${fmtCtx(row.maxOutput)}`);
    }
    if (ctxParts.length) {
      events.push({ type: 'context', id: row.id, name, text: `${name}: ${ctxParts.join('; ')}` });
    }
  }

  const rank = { added: 0, removed: 1, renamed: 2, price: 3, monthly: 4, free: 5, unlimited: 6, privacy: 7, conflict: 8, region: 9, context: 10 };
  events.sort((a, b) => (rank[a.type] ?? 99) - (rank[b.type] ?? 99) || a.name.localeCompare(b.name));
  return events;
}

// ---------------------------------------------------------------------------
// Store: load, append one digest entry, prune, render artifacts.
// ---------------------------------------------------------------------------

function loadChangelog() {
  try {
    const data = JSON.parse(fs.readFileSync(CHANGELOG_JSON, 'utf8'));
    if (data && Array.isArray(data.entries)) return data;
  } catch {
    // Missing or invalid: bootstrap below.
  }
  return null;
}

function pruneEntries(entries, nowMs) {
  const cutoff = nowMs - CHANGELOG_DAYS * DAY_MS;
  return entries.filter(entry => {
    const time = new Date(entry.date).valueOf();
    return Number.isFinite(time) && time >= cutoff;
  });
}

function entryId(dateIso, taken) {
  const compact = String(dateIso).replace(/[^0-9]/g, '').slice(0, 14);
  let id = `c${compact || Date.now()}`;
  let n = 2;
  while (taken.has(id)) id = `c${compact}-${n++}`;
  return id;
}

function updateChangelog(prevData, nextData, nowIso) {
  const nowMs = new Date(nowIso).valueOf();
  let store = loadChangelog();
  if (!store) store = { entries: [] };

  let events = [];
  if (prevData && Array.isArray(prevData.rows) && nextData && Array.isArray(nextData.rows)) {
    events = diffRows(prevData.rows, nextData.rows, nextData.plans);
  } else {
    // First ever build (no previous snapshot): bootstrap silently instead of
    // announcing every model as "added".
    events = [];
  }

  if (events.length) {
    const taken = new Set(store.entries.map(e => e.id));
    store.entries.unshift({
      id: entryId(nowIso, taken),
      date: nowIso,
      events
    });
  }
  store.updatedAt = nowIso;
  store.entries = pruneEntries(store.entries, nowMs);

  const html = renderChangelogHtml(store, nextData);
  const feed = renderAtomFeed(store);
  fs.writeFileSync(CHANGELOG_JSON, JSON.stringify(store, null, 2) + '\n', 'utf8');
  fs.writeFileSync(CHANGELOG_HTML, html, 'utf8');
  fs.writeFileSync(FEED_XML, feed, 'utf8');
  return { events: events.length, entries: store.entries.length };
}

// ---------------------------------------------------------------------------
// Renderers (deterministic from the store + snapshot, so --check is hermetic).
// ---------------------------------------------------------------------------

const PAGE_HEAD = `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Changelog — GoValue</title>
  <meta name="description" content="New models, removals and condition changes on the OpenCode Go model board, as an Atom feed.">
  <link rel="canonical" href="https://govalue.on.deploybase.dev/changelog.html">
  <meta name="color-scheme" content="dark light">
  <meta name="theme-color" content="#0c0c0c" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f5f5f5" media="(prefers-color-scheme: light)">
  <meta property="og:title" content="Changelog — GoValue">
  <meta property="og:description" content="New models, removals and condition changes on the OpenCode Go model board, as an Atom feed.">
  <meta property="og:type" content="website">
  <meta property="og:url" content="https://govalue.on.deploybase.dev/changelog.html">
  <meta property="og:site_name" content="GoValue">
  <meta property="og:locale" content="en_US">
  <meta property="og:image" content="https://govalue.on.deploybase.dev/og-image.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="GoValue — what your OpenCode Go allowance actually buys">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="Changelog — GoValue">
  <meta name="twitter:description" content="New models, removals and condition changes on the OpenCode Go model board, as an Atom feed.">
  <meta name="twitter:image" content="https://govalue.on.deploybase.dev/og-image.png">
  <link rel="icon" href="favicon.svg" type="image/svg+xml">
  <link rel="icon" href="icon-512.png" type="image/png" sizes="512x512">
  <link rel="apple-touch-icon" href="apple-touch-icon.png">
  <link rel="stylesheet" href="styles.css">
  <link rel="alternate" type="application/atom+xml" title="GoValue changelog" href="feed.xml">
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"WebPage","name":"Changelog — GoValue","url":"https://govalue.on.deploybase.dev/changelog.html","description":"New models, removals and condition changes on the OpenCode Go model board, as an Atom feed.","isPartOf":{"@type":"WebSite","name":"GoValue","url":"https://govalue.on.deploybase.dev/"}}</script>
</head>
<body>
  <a class="skip-link" href="#content">Skip to content</a>
  <header class="site-header">
    <div class="header-bar">
      <a class="brand" href="./" aria-label="GoValue home">
        <span class="brand-mark" aria-hidden="true">&gt;_</span>
        <span class="brand-name">GoValue</span>
      </a>
      <p class="site-title">What your OpenCode Go allowance actually buys.</p>
      <nav class="site-nav" aria-label="Site">
        <a href="methodology.html">Methodology</a>
        <a href="changelog.html" aria-current="page">Changelog</a>
        <a class="feed-icon" href="feed.xml" aria-label="Changelog feed (Atom)" title="Changelog feed (Atom)"><svg viewBox="0 0 8 8" aria-hidden="true"><circle cx="2" cy="6" r="1.1" fill="currentColor"/><path d="M2 4A2 2 0 0 1 4 6" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/><path d="M2 1.6A4.4 4.4 0 0 1 6.4 6" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg></a>
        <a href="credits.html">Credits</a>
      </nav>
      <a class="icon-button" href="https://github.com/nichu42/govalue" target="_blank" rel="noopener noreferrer" aria-label="GoValue source on GitHub" title="Source on GitHub">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>
      </a>
      <button class="icon-button" id="theme-toggle" type="button" aria-label="Switch theme" title="Switch theme">
        <span class="theme-icon" aria-hidden="true">☀</span>
      </button>
    </div>
  </header>

  <main class="page" id="content">
    <h1>Changelog</h1>

    <div class="prose">
      <p>New models, removals and condition changes (prices, monthly limits, privacy, region gates) detected by the data refresh, newest first. Only the last ${CHANGELOG_DAYS} days are kept. Subscribe with any feed reader: <a href="feed.xml">feed.xml</a>.</p>
`;

const PAGE_FOOT = `    </div>
  </main>

  <footer class="site-footer">
    <div class="footer-main">
      <p class="footer-brand"><span aria-hidden="true">&gt;_</span> GoValue</p>
      <p>Unofficial. Not affiliated with OpenCode, deggo or any model provider; names and marks belong to their owners. Prices and limits are estimates, not quotations — verify at the source before buying or deploying.</p>
      <p>Go Value combines the deggo quality score with plan-adjusted task cost, and updates with your selected plan. Flags show the documented region gate, not a data-residency guarantee.</p>
      <p>Provided “as is” without warranties beyond mandatory statutory limits. See <a href="methodology.html">Methodology</a> and <a href="privacy.html">Privacy, disclaimer &amp; imprint</a> for sources and assumptions.</p>
      <p>Copyright (C) 2026 <a href="https://nichu42.de" target="_blank" rel="noopener noreferrer">nichu42</a> and contributors. The site and its code are licensed under the <a href="https://github.com/nichu42/govalue/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">GNU Affero General Public License v3.0 or later</a>.</p>
    </div>
    <nav class="footer-links" aria-label="Footer">
      <a href="./">Model board</a>
      <a href="methodology.html">Methodology</a>
      <a href="changelog.html" aria-current="page">Changelog</a>
      <a href="credits.html">Credits</a>
      <a href="privacy.html#privacy">Privacy</a>
      <a href="privacy.html#imprint">Imprint</a>
      <a href="https://github.com/nichu42/govalue" target="_blank" rel="noopener noreferrer">Source</a>
      <a href="https://github.com/nichu42/govalue/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">AGPL-3.0</a>
    </nav>
  </footer>

  <script src="theme.js"></script>
</body>
</html>
`;

function renderChangelogHtml(store, snapshot) {
  const entries = Array.isArray(store.entries) ? store.entries : [];
  let snapshotNote = '';
  try {
    const data = snapshot || JSON.parse(fs.readFileSync(DATA_JSON, 'utf8'));
    if (data && data.updatedAt) snapshotNote = `<p class="section-note">Board data last refreshed ${escapeHtml(fmtDate(data.updatedAt))}.</p>`;
  } catch {
    // No snapshot on disk (fresh checkout): page still renders from the store.
  }

  let body;
  if (!entries.length) {
    body = `      <p>No tracked changes in the last ${CHANGELOG_DAYS} days. New models, removals and condition changes will appear here after the next data refresh that detects them.</p>\n${snapshotNote}`;
  } else {
    body = entries.map(entry => {
      const count = entry.events.length;
      const suffix = entry.title || `${count} change${count === 1 ? '' : 's'}`;
      const title = `${fmtDate(entry.date)} — ${suffix}`;
      const items = entry.events.map(ev => `        <li>${escapeHtml(ev.text)}</li>`).join('\n');
      return `      <section class="change-entry" id="${escapeHtml(entry.id)}">\n        <h2>${escapeHtml(title)}</h2>\n        <ul>\n${items}\n        </ul>\n      </section>`;
    }).join('\n');
    body += `\n${snapshotNote}`;
  }

  return `${PAGE_HEAD}${body}\n${PAGE_FOOT}`;
}

// Atom 1.0 (RFC 4287): the maintained feed standard. Every modern reader
// supports it; entry ids are stable (stored in changelog.json) so readers
// never re-notify for the same digest.
function renderAtomFeed(store) {
  const entries = Array.isArray(store.entries) ? store.entries : [];
  const lastBuild = store.updatedAt || (entries.length ? entries[0].date : new Date().toISOString());
  const items = entries.map(entry => {
    const count = entry.events.length;
    const title = entry.title || (count === 1 ? entry.events[0].text : `${count} Go model changes`);
    const list = entry.events.map(ev => `<li>${escapeHtml(ev.text)}</li>`).join('');
    const url = `${SITE_URL}changelog.html#${encodeURIComponent(entry.id)}`;
    const intro = entry.title
      ? `<p>${escapeHtml(entry.title)} (${escapeHtml(fmtDate(entry.date))}):</p>`
      : `<p>${count} change${count === 1 ? '' : 's'} detected ${escapeHtml(fmtDate(entry.date))}:</p>`;
    return `    <entry>\n      <title>${escapeXml(title)}</title>\n      <link rel="alternate" href="${escapeXml(url)}" />\n      <id>${escapeXml(url)}</id>\n      <updated>${escapeXml(rfc3339(entry.date))}</updated>\n      <content type="html">${escapeXml(`${intro}<ul>${list}</ul>`)}</content>\n    </entry>`;
  }).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom">\n  <title>GoValue changelog</title>\n  <subtitle>New models, removals and condition changes on the OpenCode Go model board.</subtitle>\n  <link rel="alternate" href="${escapeXml(`${SITE_URL}changelog.html`)}" />\n  <link rel="self" href="${escapeXml(`${SITE_URL}feed.xml`)}" />\n  <id>${escapeXml(`${SITE_URL}changelog.html`)}</id>\n  <updated>${escapeXml(rfc3339(lastBuild))}</updated>\n  <author><name>GoValue</name></author>\n${items ? `${items}\n` : ''}</feed>\n`;
}

if (require.main === module) {
  const args = new Set(process.argv.slice(2));
  if (args.has('--rebuild')) {
    const store = loadChangelog() || { updatedAt: new Date().toISOString(), entries: [] };
    fs.writeFileSync(CHANGELOG_HTML, renderChangelogHtml(store, null), 'utf8');
    fs.writeFileSync(FEED_XML, renderAtomFeed(store), 'utf8');
    console.log(`Rebuilt changelog.html + feed.xml from ${store.entries.length} entr${store.entries.length === 1 ? 'y' : 'ies'}.`);
  } else if (args.has('--check')) {
    const store = loadChangelog();
    if (!store) {
      console.error('changelog.json is missing');
      process.exit(1);
    }
    const assert = require('node:assert/strict');
    try {
      assert.equal(fs.readFileSync(CHANGELOG_HTML, 'utf8'), renderChangelogHtml(store, null));
      assert.equal(fs.readFileSync(FEED_XML, 'utf8'), renderAtomFeed(store));
      console.log('changelog.html + feed.xml in sync with changelog.json');
    } catch (err) {
      console.error(`changelog artifacts out of sync — run node scripts/changelog.js --rebuild: ${err.message}`);
      process.exit(1);
    }
  } else {
    console.error('Usage: node scripts/changelog.js --rebuild|--check (updates run via update_data.js)');
    process.exit(1);
  }
}

module.exports = {
  diffRows,
  retentionConflicted,
  trainingConflicted,
  pruneEntries,
  updateChangelog,
  renderChangelogHtml,
  renderAtomFeed,
  fmtPrice,
  fmtCtx,
  fmtDate,
  CHANGELOG_DAYS,
  SITE_URL
};
