#!/usr/bin/env node
// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
'use strict';

// Fuzzy deggo mapping suggester. Output only: prints markdown for the
// `deggo-mapping` GitHub issue — unrated models plus candidate deggo rows a
// human must verify. Candidates NEVER enter the snapshot on their own; a
// hand-added config/deggo_anchors.json entry is the only way a score goes
// live. Usage: node scripts/suggest_anchors.js > mapping.md

const fs = require('fs');
const path = require('path');
const { fetchWithRetry } = require('./catalog');

const ROOT = path.join(__dirname, '..');
const DATA_JSON = path.join(ROOT, 'data.json');
const DEGGO_URL = 'https://models.deggo.fyi/api/models';

// Tokens too generic to identify a model. Version fragments ('1.1' splits to
// '1', 'm4', '3.7' stay whole) are deliberately kept: they discriminate
// releases, which is exactly what the human must verify.
const STOP = new Set(['free', 'contributor', 'and', 'the', 'for', 'with']);

function tokenize(value) {
  return String(value || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(t => (t.length > 1 || /^\d+$/.test(t)) && !STOP.has(t));
}

function parseDate(value) {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

// DeepSeek ships several releases under the same model name, separated only
// by a trailing MMDD stamp (e.g. V4.1 Flash 1017 vs 1214). Never suggest a
// different stamped release as an anchor for a stamped DeepSeek model.
function isDeepSeek(model) {
  const canonical = String(model.canonicalId || '').toLowerCase();
  const identity = `${model.id || ''} ${model.name || ''}`.toLowerCase();
  return canonical.startsWith('deepseek/') || /\bdeepseek\b/.test(identity);
}

function releaseStamps(...values) {
  const stamps = new Set();
  for (const value of values) {
    for (const token of String(value || '').toLowerCase().split(/[^a-z0-9]+/)) {
      if (!/^\d{4}$/.test(token)) continue;
      const month = Number(token.slice(0, 2));
      const day = Number(token.slice(2));
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) stamps.add(token);
    }
  }
  return stamps;
}

function providerOf(model) {
  if (model.canonicalId && String(model.canonicalId).includes('/')) {
    return String(model.canonicalId).split('/')[0].toLowerCase();
  }
  return null;
}

function variantLabel(name) {
  const m = String(name || '').match(/\(([^)]+)\)\s*$/);
  return m ? m[1] : null;
}

// Score-free ranking inputs: live + scored rows first, then live unscored,
// then archived. Inside each band: more shared tokens first, then closer
// release dates. Never consulted by the builder — display order only.
function rank(a, b) {
  const band = e => (e.live && e.scored ? 0 : e.live ? 1 : 2);
  return band(a) - band(b) || b.shared.length - a.shared.length || a.dateDelta - b.dateDelta;
}

// Fuzzy candidates for ONE unrated model. Heuristic, transparent, and wrong
// on purpose sometimes (near-miss releases are shown with their dates so the
// human can reject them). Returns at most `limit` entries.
function suggestFor(model, deggoModels, limit = 4) {
  const mTokens = new Set(tokenize(`${model.id} ${model.name} ${model.canonicalId || ''}`));
  const mDate = parseDate(model.releaseDate);
  const mProvider = providerOf(model);
  const mDeepSeekStamps = isDeepSeek(model)
    ? releaseStamps(model.id, model.name, model.canonicalId)
    : new Set();
  const out = [];
  for (const entry of deggoModels || []) {
    if (!entry || !entry.slug) continue;
    if (mDeepSeekStamps.size > 0) {
      const eStamps = releaseStamps(entry.slug, entry.name, entry.modelsDev && entry.modelsDev.id);
      if (![...mDeepSeekStamps].every(stamp => eStamps.has(stamp))) continue;
    }
    const eTokens = new Set(tokenize(`${entry.slug} ${entry.name || ''}`));
    const shared = [...mTokens].filter(t => eTokens.has(t));
    if (shared.length < 2) continue;
    // Bare version digits ('2 Axon', '1, 5 Moran') match everything; require at
    // least one longer token so the pair actually identifies a model family.
    if (!shared.some(t => t.length > 2)) continue;
    const live = entry.archived !== true;
    const scored = Number.isFinite(entry.qualityValue);
    const eDate = parseDate(entry.releaseDate);
    const reasons = [`shares tokens: ${shared.join(', ')}`];
    let dateDelta = Number.MAX_SAFE_INTEGER;
    if (mDate !== null && eDate !== null) {
      dateDelta = Math.abs(eDate - mDate);
      const day = eDate === mDate
        ? `same release date (${entry.releaseDate})`
        : `deggo released ${entry.releaseDate} vs catalog ${model.releaseDate}`;
      reasons.push(day);
    } else if (entry.releaseDate) {
      reasons.push(`deggo released ${entry.releaseDate}`);
    }
    const eProvider = entry.provider ? String(entry.provider).toLowerCase() : null;
    if (mProvider && eProvider && mProvider === eProvider) reasons.push(`same provider (${mProvider})`);
    const variant = variantLabel(entry.name);
    if (variant) reasons.push(`deggo variant label: ${variant}`);
    if (!live) reasons.push('archived — verify the release, do not borrow blindly');
    if (!scored) reasons.push('deggo publishes no score for this row yet');
    out.push({
      slug: String(entry.slug),
      name: entry.name || String(entry.slug),
      live,
      scored,
      quality: scored ? Math.round(entry.qualityValue * 10) / 10 : null,
      release: entry.releaseDate || null,
      shared,
      dateDelta,
      reasons
    });
  }
  return out.sort(rank).slice(0, limit);
}

function candidateLine(c) {
  const status = c.live ? 'live' : 'archived';
  const score = c.scored ? `quality ${c.quality}` : 'no score yet';
  const rel = c.release ? `released ${c.release}` : 'release unknown';
  return `- **${c.name}** — slug \`${c.slug}\`, ${status}, ${score}, ${rel}. Why: ${c.reasons.join('; ')}.`;
}

function renderMarkdown({ generatedAt, needs, awaiting }) {
  const lines = [];
  const actionNeeded = needs.length > 0;
  lines.push('# deggo mapping suggestions');
  lines.push(actionNeeded ? '<!-- suggest-anchors:action-needed -->' : '<!-- suggest-anchors:all-rated -->');
  lines.push('');
  lines.push(`_Generated by \`scripts/suggest_anchors.js\` on ${generatedAt} from the committed snapshot. Candidates are fuzzy guesses: verify the release is the same one, pick the variant deliberately, then add to \`config/deggo_anchors.json\` (sorted A–Z). Nothing here enters the data without a hand-added anchor._`);
  lines.push('');
  if (!actionNeeded && awaiting.length === 0) {
    lines.push('All chat models are rated. Nothing to do.');
    return lines.join('\n') + '\n';
  }
  lines.push(`## Needs an anchor (${needs.length})`);
  lines.push('');
  for (const { model, candidates } of needs) {
    const rel = model.releaseDate ? `, catalog release ${model.releaseDate}` : '';
    lines.push(`### \`${model.id}\` — ${model.name} (${model.creator}${rel})`);
    if (!candidates.length) {
      lines.push('_No similar deggo rows found; stays unrated until deggo lists it._');
    } else {
      for (const c of candidates) lines.push(candidateLine(c));
      lines.push('> Verify same release, pick the variant, add to `config/deggo_anchors.json`.');
    }
    lines.push('');
  }
  if (awaiting.length) {
    lines.push('<!-- suggest-anchors:awaiting-start -->');
    lines.push(`## Matched, awaiting deggo score (${awaiting.length})`);
    lines.push('');
    for (const a of awaiting) {
      const rel = a.release ? ` (released ${a.release})` : '';
      const why = a.reason ? a.reason : 'deggo publishes no score yet';
      lines.push(`- \`${a.id}\` → slug \`${a.slug}\`${rel} — ${why}; no anchor needed.`);
    }
    lines.push('');
  }
  return lines.join('\n') + '\n';
}

async function main() {
  const data = JSON.parse(fs.readFileSync(DATA_JSON, 'utf8'));
  const rows = (data.rows || []).filter(r => r.type === 'chat');
  const json = await fetchWithRetry(DEGGO_URL, { as: 'json' });
  const deggoModels = Array.isArray(json.models) ? json.models : [];
  const needs = [];
  for (const row of rows) {
    if (row.deggo) continue;
    needs.push({
      model: {
        id: row.id,
        name: row.name,
        creator: row.creator,
        releaseDate: row.releaseDate,
        canonicalId: row.canonicalId
      },
      candidates: suggestFor(
        { id: row.id, name: row.name, canonicalId: row.canonicalId, releaseDate: row.releaseDate },
        deggoModels
      )
    });
  }
  const awaiting = rows
    .filter(r => r.deggo && r.deggo.quality === null)
    .map(r => {
      const missing = Array.isArray(r.deggo.missingBenchmarks) ? r.deggo.missingBenchmarks : [];
      const ver = r.deggo.aaIndexVersion ? `AA v${r.deggo.aaIndexVersion}` : 'deggo';
      let reason = null;
      if (missing.length) {
        const list = missing.length <= 3 ? missing.join(', ') : `${missing.length} required benchmarks`;
        reason = `awaiting ${list} for ${ver}`;
      } else if (r.deggo.missingReliability) {
        reason = 'awaiting factual reliability data on deggo';
      }
      return { id: r.id, slug: r.deggo.slug, release: null, reason };
    });
  // deggo release dates for the awaiting rows (informational only).
  const bySlug = new Map(deggoModels.filter(e => e && e.slug).map(e => [String(e.slug), e]));
  for (const a of awaiting) {
    const hit = bySlug.get(a.slug);
    if (hit && hit.releaseDate) a.release = hit.releaseDate;
  }
  process.stdout.write(renderMarkdown({ generatedAt: new Date().toISOString(), needs, awaiting }));
}

if (require.main === module) {
  main().catch(err => {
    console.error(err.message || err);
    process.exit(1);
  });
}

module.exports = { tokenize, releaseStamps, suggestFor, renderMarkdown };
