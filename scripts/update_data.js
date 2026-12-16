#!/usr/bin/env node
// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
'use strict';

// GoValue data builder.
// Sources:
//   1. https://opencode.ai/inference/go/v1/models  (public catalog, documented)
//   2. https://opencode.ai/console/go              (est. requests / 5h — the only scrape)
//   3. https://models.deggo.fyi/api/models         (Quality + Value, used with permission)
//   4. https://opencode.ai/docs/console/go/        (documented retention days)
// Everything is merged here so the browser only filters, sorts and renders.

const fs = require('fs');
const path = require('path');
const { CATALOG_URL, fetchWithRetry, fetchCatalog } = require('./catalog');
const { updateChangelog } = require('./changelog');

const ROOT = path.join(__dirname, '..');
const DATA_JS = path.join(ROOT, 'data.js');
const DATA_JSON = path.join(ROOT, 'data.json');
const SITEMAP_XML = path.join(ROOT, 'sitemap.xml');

// Sitemap freshness: every successful refresh re-stamps <lastmod> from the
// snapshot date so crawlers see board freshness. Changefreq/priority stay
// hand-maintained in sitemap.xml; only the dates move.
function refreshSitemapDates(iso) {
  if (!fs.existsSync(SITEMAP_XML)) return;
  const day = String(iso).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  const xml = fs.readFileSync(SITEMAP_XML, 'utf8');
  const next = xml.replace(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g, `<lastmod>${day}</lastmod>`);
  if (next !== xml) fs.writeFileSync(SITEMAP_XML, next, 'utf8');
}

const CONSOLE_URL = 'https://opencode.ai/console/go';
const DEGGO_URL = 'https://models.deggo.fyi/api/models';
const DOCS_URL = 'https://opencode.ai/docs/console/go/';

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function normalizeName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

// Text content of a <td> cell. The docs table is trusted build-time input and
// the extracted text is escaped with escapeHtml() at render, but strip tags
// with a character scanner (not a /<[^>]+>/g replace) so a nested or
// unterminated "<script" cannot survive the strip.
function stripTags(html) {
  const s = String(html || '');
  let out = '';
  let inTag = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '<') {
      inTag = true;
      continue;
    }
    if (c === '>') {
      inTag = false;
      continue;
    }
    if (!inTag) out += c;
  }
  return out;
}

function parseNumberCell(text) {
  const raw = String(text || '').trim();
  if (!raw) return { value: null, unlimited: false };
  if (raw.includes('∞')) return { value: null, unlimited: true };
  const num = Number(raw.replace(/,/g, ''));
  return Number.isFinite(num) ? { value: num, unlimited: false } : { value: null, unlimited: false };
}

// 1. Catalog: fetched and fingerprinted in scripts/catalog.js.

// ---------------------------------------------------------------------------
// 2. Console table (est. requests / 5h). SSR duplicates text, so read .sr-only.
// Robustness: rows are matched by data-model|data-id on <tr> first, with a
// generic fallback for future markup; per-plan values are parsed as generic
// "Plan: value" pairs so a new plan (e.g. Go Teams estimates) is picked up
// instead of breaking the Go Plus capture.
// ---------------------------------------------------------------------------

// "Go: 98; Go Plus: 392" (or with a future "Go Teams: …") -> { go, go-plus, … }.
function parseLabeledValues(text) {
  const out = {};
  for (const part of String(text || '').split(';')) {
    const m = part.match(/^\s*([^:]+?)\s*:\s*(.+?)\s*$/);
    if (!m) continue;
    out[normalizePlanKey(m[1])] = m[2].trim();
  }
  return out;
}

function normalizePlanKey(name) {
  const key = String(name || '').toLowerCase().trim().replace(/[_\s]+/g, '-');
  if (key === 'goplus' || key === 'go-plus') return 'go-plus';
  if (key === 'goteams' || key === 'go-teams' || key === 'teams') return 'go-teams';
  if (key === 'go') return 'go';
  return key;
}

function srOnlyTexts(html) {
  return [...html.matchAll(/<span[^>]*\bsr-only\b[^>]*>([^<]*)<\/span>/gi)].map(m => m[1]);
}

function allowanceCells(rowHtml) {
  // Prefer the typed cells so request vs usage text can't be swapped by order.
  const cells = [...rowHtml.matchAll(/<t[dh][^>]*\bdata-allowance-type="([^"]+)"[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
    .map(m => ({ type: m[1], html: m[2] }));
  if (!cells.length) return null;
  const byType = new Map(cells.map(c => [c.type, c.html]));
  return byType;
}

function parseConsole(html) {
  let rowMatches = [...html.matchAll(/<tr[^>]*\bdata-(?:model|id)="([^"]+)"[^>]*>([\s\S]*?)<\/tr>/gi)];
  if (!rowMatches.length) {
    // Future markup fallback: any element carrying the model id.
    rowMatches = [...html.matchAll(/<[a-z][a-z0-9]*[^>]*\bdata-(?:model|id)="([^"]+)"[^>]*>([\s\S]*?)<\/(?:div|li|article|section|tbody)>/gi)];
    if (rowMatches.length) console.warn(`Console table: <tr[data-model]> not found, using generic fallback (${rowMatches.length} rows)`);
  }
  const out = new Map();
  for (const row of rowMatches) {
    const id = row[1];
    const inner = row[2];
    const cells = allowanceCells(inner);
    let requestsText = '';
    let usageText = '';
    if (cells) {
      const reqHtml = cells.get('requests') || '';
      const useHtml = cells.get('usage') || '';
      requestsText = srOnlyTexts(reqHtml)[0] || '';
      usageText = srOnlyTexts(useHtml)[0] || '';
      // Fallback: some redesigns keep the typed cells but drop .sr-only.
      if (!requestsText || !usageText) {
        console.warn(`Console table: row ${id} has typed cells but no .sr-only text; estimates will backfill`);
      }
    } else {
      const sr = srOnlyTexts(inner);
      requestsText = sr[0] || '';
      usageText = sr[1] || '';
    }
    const req = parseLabeledValues(requestsText);
    const use = parseLabeledValues(usageText);
    const go = parseNumberCell(req.go ?? '');
    const plus = parseNumberCell(req['go-plus'] ?? '');
    const teams = parseNumberCell(req['go-teams'] ?? '');
    const goUsd = parseNumberCell((use.go ?? '').replace('$', ''));
    const plusUsd = parseNumberCell((use['go-plus'] ?? '').replace('$', ''));
    const teamsUsd = parseNumberCell((use['go-teams'] ?? '').replace('$', ''));
    out.set(id, {
      go: go.value,
      plus: plus.value,
      teams: teams.value,
      goUnlimited: go.unlimited,
      plusUnlimited: plus.unlimited,
      teamsUnlimited: teams.unlimited,
      unlimited: go.unlimited || plus.unlimited || teams.unlimited,
      goMonthly: goUsd.value,
      plusMonthly: plusUsd.value,
      teamsMonthly: teamsUsd.value
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Console estimates, replicated from the page's own client-side formula.
//
// opencode.ai/console/go publishes no request estimates through its API; the
// browser computes them from the same catalog this build fetches. Each model
// has an assumed token mix per request (input/cached/output tokens, hardcoded
// in the page's JS bundle with a generic fallback mix for models without an
// entry), priced at catalog prices — cache reads only, cache writes and price
// multipliers do not enter — and requests/5h = monthly × 5h share ÷ blended
// cost, rounded to 3 significant figures. The SSR table parseConsole() reads
// is rendered from an older embedded snapshot and lags the catalog (it has
// no deepseek-v4.1-flash-fast row while the hydrated page shows 4300/17200),
// so the formula is primary and the scrape is fallback + cross-check.
// Verified against the live console Dec 2026: reproduces every figure the
// hydrated page publishes.
// ---------------------------------------------------------------------------

const MIX_NUM = String.raw`\d+(?:\.\d+)?(?:e[+-]?\d+)?`;

function parseConsoleMixes(js) {
  if (!js) return null;
  const genericMatch = String(js).match(new RegExp(
    `=\\{input:(${MIX_NUM}),cached:(${MIX_NUM}),output:(${MIX_NUM})\\},[A-Za-z_$][\\w$]*=\\{`
  ));
  if (!genericMatch) return null;
  const generic = {
    input: Number(genericMatch[1]),
    cached: Number(genericMatch[2]),
    output: Number(genericMatch[3])
  };
  const perModel = new Map();
  const entryRe = new RegExp(
    `(?:\"([a-z0-9.\\-]+)\"|([A-Za-z_$][\\w$]*)):\\{input:(${MIX_NUM}),cached:(${MIX_NUM}),output:(${MIX_NUM})\\}`,
    'g'
  );
  for (const m of String(js).matchAll(entryRe)) {
    perModel.set(m[1] || m[2], {
      input: Number(m[3]),
      cached: Number(m[4]),
      output: Number(m[5])
    });
  }
  // A restructured bundle that yields almost nothing must not silently
  // produce generic-mix estimates for every mapped model.
  if (perModel.size < 10) return null;
  return { generic, perModel };
}

function consoleBundleUrls(html) {
  const urls = [];
  for (const m of String(html).matchAll(/(?:href|src)="(\/console\/_build\/assets\/go-[A-Za-z0-9_-]+\.js)"/g)) {
    const url = new URL(m[1], CONSOLE_URL).href;
    if (!urls.includes(url)) urls.push(url);
  }
  return urls.slice(0, 3);
}

function round3Sig(x) {
  const step = 10 ** Math.max(0, Math.floor(Math.log10(x)) - 2);
  return Math.round(x / step) * step;
}

// Blended dollars per request under the console's mix: cache reads only,
// falling back to the input price when a model publishes no read price
// (their `cacheRead ?? input` rule).
function consolePerRequest(model, mix) {
  const text = model.cost && model.cost.text;
  const input = text && text.input ? text.input.price : null;
  const output = text && text.output ? text.output.price : null;
  if (!Number.isFinite(input) || !Number.isFinite(output)) return null;
  const cacheRead = text.input.cache && Number.isFinite(text.input.cache.read)
    ? text.input.cache.read
    : input;
  return (mix.input * input + mix.cached * cacheRead + mix.output * output) / 1e6;
}

// Estimates in the parseConsole() entry shape, so downstream allowance
// building, drift guard and backfill treat both sources identically.
// Go Plus is keyed twice ('plus' for the scrape's shape, 'go-plus' for the
// plan's requestsKey) so the formula's exact Plus figures are used instead
// of re-deriving them from Go.
function formulaEstimates(chatModels, mixes, share) {
  const out = new Map();
  const issues = [];
  for (const model of chatModels) {
    const monthly = model.go && model.go.monthly_usage ? model.go.monthly_usage : null;
    const entry = {
      go: null, plus: null, 'go-plus': null, teams: null,
      goUnlimited: false, plusUnlimited: false, teamsUnlimited: false, unlimited: false,
      goMonthly: monthly && Number.isFinite(monthly.go) ? monthly.go : null,
      plusMonthly: monthly && Number.isFinite(monthly['go-plus']) ? monthly['go-plus'] : null,
      teamsMonthly: monthly && Number.isFinite(monthly['go-teams']) ? monthly['go-teams'] : null
    };
    if (!monthly) {
      // No monthly allowance: the console treats the model as unlimited.
      entry.goUnlimited = true;
      entry.plusUnlimited = true;
      entry.teamsUnlimited = true;
      entry.unlimited = true;
      out.set(model.id, entry);
      continue;
    }
    const published = model.go && Number.isFinite(model.go.requests) ? model.go.requests : null;
    if (published !== null && Number.isFinite(monthly.go) && monthly.go > 0) {
      // Catalog-published branch (their "fi"): Go verbatim, Plus scaled by
      // the monthly ratio; plan 5h shares are equal.
      entry.go = published;
      entry.plus = entry['go-plus'] = Number.isFinite(monthly['go-plus'])
        ? round3Sig(published * (monthly['go-plus'] / monthly.go))
        : null;
    } else {
      const mix = mixes.perModel.get(model.id) || mixes.generic;
      const perRequest = consolePerRequest(model, mix);
      if (!(perRequest > 0)) {
        issues.push(`${model.id}: cannot price token mix`);
      } else if (!Number.isFinite(monthly.go)) {
        issues.push(`${model.id}: paid model without Go monthly`);
      } else {
        entry.go = round3Sig((share * monthly.go) / perRequest);
        entry.plus = entry['go-plus'] = Number.isFinite(monthly['go-plus'])
          ? round3Sig((share * monthly['go-plus']) / perRequest)
          : null;
      }
    }
    out.set(model.id, entry);
  }
  return { map: out, issues };
}

// Formula vs SSR scrape agreement. Genuine SSR lag observed Dec 2026 was
// ≤0.5% on every comparable cell; structural divergence (the console
// changing its math) shows up as many cells off by far more.
function compareFormulaToScrape(formula, scraped) {
  let compared = 0;
  let divergent = 0;
  for (const [id, f] of formula) {
    const s = scraped.get(id);
    if (!s) continue;
    for (const key of ['go', 'plus']) {
      const a = f[key];
      const b = s[key];
      if (Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0) {
        compared += 1;
        if (Math.abs(a - b) / b > 0.02) divergent += 1;
      }
    }
  }
  const ok = compared < 10 || divergent <= compared * 0.1;
  return { compared, divergent, ok };
}

function monthlyFor(model, key) {
  return model.go && model.go.monthly_usage && model.go.monthly_usage[key];
}

function checkRatio(id, label, reqA, reqB, priceA, priceB) {
  if (reqA && reqB && priceA && priceB) {
    const requestRatio = reqB / reqA;
    const priceRatio = priceB / priceA;
    if (Math.abs(requestRatio / priceRatio - 1) > 0.15) {
      return `${id}: ${label} request ratio ${requestRatio.toFixed(2)} != price ratio ${priceRatio.toFixed(2)}`;
    }
  }
  return null;
}

// Free promo models ($0 list price for input and output) never carry request
// estimates, so the console limits table may lag behind the catalog for them
// — or omit them — without invalidating the scrape. Only paid rows are
// required; unknown ids are still always rejected.
function isFreeModel(model) {
  const input = model.cost && model.cost.text && model.cost.text.input
    ? model.cost.text.input.price
    : null;
  const output = model.cost && model.cost.text && model.cost.text.output
    ? model.cost.text.output.price
    : null;
  return input === 0 && output === 0;
}

function validateLimits(chatModels, scraped) {
  const issues = [];
  const expected = new Set(chatModels.filter(m => !isFreeModel(m)).map(m => m.id));
  const known = new Set(chatModels.map(m => m.id));
  for (const id of expected) {
    if (!scraped.has(id)) issues.push(`missing row ${id}`);
  }
  for (const id of scraped.keys()) {
    if (!known.has(id)) issues.push(`unknown row ${id}`);
  }
  for (const model of chatModels) {
    const s = scraped.get(model.id);
    if (!s) continue;
    const apiGo = monthlyFor(model, 'go');
    const apiPlus = monthlyFor(model, 'go-plus');
    const apiTeams = monthlyFor(model, 'go-teams');
    if (typeof apiGo === 'number' && typeof s.goMonthly === 'number' && Math.abs(apiGo - s.goMonthly) > 0.01) {
      issues.push(`${model.id}: monthly Go ${s.goMonthly} != API ${apiGo}`);
    }
    if (typeof apiPlus === 'number' && typeof s.plusMonthly === 'number' && Math.abs(apiPlus - s.plusMonthly) > 0.01) {
      issues.push(`${model.id}: monthly Plus ${s.plusMonthly} != API ${apiPlus}`);
    }
    if (typeof apiTeams === 'number' && typeof s.teamsMonthly === 'number' && Math.abs(apiTeams - s.teamsMonthly) > 0.01) {
      issues.push(`${model.id}: monthly Teams ${s.teamsMonthly} != API ${apiTeams}`);
    }
    const ratioIssue = checkRatio(model.id, 'Go Plus ÷ Go', s.go, s.plus, s.goMonthly, s.plusMonthly)
      || (s.teams && s.go && s.teamsMonthly && s.goMonthly
        ? checkRatio(model.id, 'Go Teams ÷ Go', s.go, s.teams, s.goMonthly, s.teamsMonthly)
        : null);
    if (ratioIssue) issues.push(ratioIssue);
  }
  return issues;
}

function previousSnapshot() {
  if (!fs.existsSync(DATA_JSON)) return null;
  try {
    return readJson(DATA_JSON);
  } catch {
    return null;
  }
}

// Last good request estimates, used to backfill rows the console scrape
// missed so one new/renamed row never blanks the whole allowance column.
function previousLimits() {
  const prev = previousSnapshot();
  if (!prev || !Array.isArray(prev.rows)) return null;
  const map = new Map();
  for (const row of prev.rows) {
    const allowance = row.allowance || {};
    const go = allowance.go || {};
    const plus = allowance['go-plus'] || {};
    const teams = allowance['go-teams'] || {};
    if (go.est5h != null || plus.est5h != null || teams.est5h != null) {
      map.set(row.id, {
        go: go.est5h ?? null,
        plus: plus.est5h ?? null,
        teams: teams.est5h ?? null,
        goUnlimited: Boolean(go.unlimited),
        plusUnlimited: Boolean(plus.unlimited),
        teamsUnlimited: Boolean(teams.unlimited),
        unlimited: Boolean(go.unlimited || plus.unlimited || teams.unlimited)
      });
    }
  }
  return map.size ? map : null;
}

function previousPerRequest() {
  const prev = previousSnapshot();
  if (!prev || !Array.isArray(prev.rows)) return null;
  try {
    const map = new Map();
    for (const row of prev.rows || []) {
      const go = row.allowance && row.allowance.go;
      if (go && go.perRequest) map.set(row.id, go.perRequest);
    }
    return map.size ? map : null;
  } catch {
    return null;
  }
}

function guardAgainstDrift(chatModels, scraped, previous) {
  if (!previous) return [];
  const outliers = [];
  for (const model of chatModels) {
    const s = scraped.get(model.id);
    const before = previous.get(model.id);
    if (!s || !s.go || !s.goMonthly || !before) continue;
    const now = (s.goMonthly * 0.2) / s.go;
    if (now < before * 0.5 || now > before * 2) outliers.push(model.id);
  }
  return outliers;
}

// ---------------------------------------------------------------------------
// 3. deggo quality
// ---------------------------------------------------------------------------

function deggoLookup(models, anchors, catalogModels) {
  const bySlug = new Map();
  const activeBySlug = new Map();
  for (const entry of models) {
    if (!entry || !entry.slug) continue;
    const slug = String(entry.slug);
    bySlug.set(slug, entry);
    // Explicit anchors may point at an archived row (the verified release is
    // still the right one), but automatic fallback must not resurrect an
    // archived release by identifier match alone.
    if (entry.archived !== true) activeBySlug.set(slug, entry);
  }
  // Separator-insensitive identifier index: `qwen3.7-plus` and `qwen3-7-plus`
  // are the same identifier with different punctuation. Distinct slugs that
  // collapse to one key stay ambiguous and never match.
  const byNormalized = new Map();
  for (const slug of activeBySlug.keys()) {
    const key = normalizeName(slug);
    if (byNormalized.has(key)) byNormalized.set(key, null);
    else byNormalized.set(key, slug);
  }
  // deggo rows for AA-benchmarked releases often carry a UUID slug with no
  // model identity in it, so identifier tiers miss them. Two structured
  // tiers cover those cases without fuzzy name guessing: deggo's own
  // models.dev link (canonical id equality), and an exact name match
  // (variant parenthetical stripped) that is unique among live scored
  // rows, restricted to Max/plain variants with equal context windows.
  // Anything ambiguous falls through to the suggester, never to a guess.
  const nameVariant = name => {
    const m = String(name || '').match(/\(([^)]+)\)\s*$/);
    return m ? m[1].trim() : null;
  };
  const baseName = name => normalizeName(String(name || '').replace(/\s*\([^)]*\)\s*$/, ''));
  const byCanonical = new Map();
  const byExactName = new Map();
  for (const entry of activeBySlug.values()) {
    const canonicalId = entry.modelsDev && entry.modelsDev.id;
    if (canonicalId) {
      if (!byCanonical.has(canonicalId)) byCanonical.set(canonicalId, []);
      byCanonical.get(canonicalId).push(entry);
    }
    if (Number.isFinite(entry.qualityValue)) {
      const key = baseName(entry.name);
      if (key) {
        if (!byExactName.has(key)) byExactName.set(key, []);
        byExactName.get(key).push(entry);
      }
    }
  }
  const catalogContext = model => {
    if (Number.isFinite(model.context)) return model.context;
    if (model.limit && Number.isFinite(model.limit.context)) return model.limit.context;
    return null;
  };
  function findOne(model) {
    const anchor = anchors[model.id];
    const canonical = model.canonicalId || model.canonical_id || null;
    if (anchor && anchor.slug) {
      if (anchor.canonicalId && canonical !== anchor.canonicalId) {
        // Fail closed: the configured anchor was verified against another
        // release, and fallback matching must not guess a replacement.
        return null;
      }
      const hit = bySlug.get(anchor.slug);
      if (hit) return { entry: hit, variant: anchor.variant || null, matchedBy: 'anchor' };
    }
    const clean = model.id.toLowerCase();
    if (activeBySlug.has(clean)) return { entry: activeBySlug.get(clean), variant: null, matchedBy: 'slug' };
    const normHit = byNormalized.get(normalizeName(clean));
    if (normHit) return { entry: activeBySlug.get(normHit), variant: null, matchedBy: 'normalized' };
    if (canonical) {
      const candidates = byCanonical.get(canonical) || [];
      if (candidates.length === 1) {
        return { entry: candidates[0], variant: nameVariant(candidates[0].name), matchedBy: 'canonical' };
      }
    }
    const wanted = baseName(model.name);
    if (wanted) {
      const context = catalogContext(model);
      const candidates = (byExactName.get(wanted) || []).filter(entry => {
        const variant = nameVariant(entry.name);
        // Effort choice is editorial: only Max rows (or variant-less rows)
        // may link automatically; anything else needs a human anchor.
        if (variant !== null && !/^max$/i.test(variant)) return false;
        if (!Number.isFinite(entry.contextWindowTokens)) return false;
        return context === null || entry.contextWindowTokens === context;
      });
      if (candidates.length === 1) {
        return { entry: candidates[0], variant: nameVariant(candidates[0].name), matchedBy: 'name' };
      }
    }
    let fallback = null;
    for (const [slug, entry] of activeBySlug) {
      if (slug.endsWith(clean) || clean.endsWith(slug)) {
        if (fallback) return null; // ambiguous
        fallback = entry;
      }
    }
    return fallback ? { entry: fallback, variant: null, matchedBy: 'suffix' } : null;
  }
  // Same-canonical siblings (e.g. a paid id and its free/fast tier) are the
  // same release: if one id matched by a strong tier, siblings inherit that
  // row. Suffix matches are too weak to propagate, and a canonical group
  // whose members matched different rows is left alone.
  const siblingByCanonical = new Map();
  if (Array.isArray(catalogModels) && catalogModels.length) {
    const strong = new Map();
    for (const model of catalogModels) {
      const hit = findOne(model);
      if (!hit || hit.matchedBy === 'suffix') continue;
      const canonical = model.canonicalId || model.canonical_id || null;
      if (!canonical) continue;
      if (!strong.has(canonical)) {
        strong.set(canonical, { entry: hit.entry, variant: hit.variant, sourceId: model.id });
      } else {
        const prev = strong.get(canonical);
        if (prev && prev.entry.slug !== hit.entry.slug) strong.set(canonical, null);
      }
    }
    for (const [canonical, hit] of strong) {
      if (hit) siblingByCanonical.set(canonical, hit);
    }
  }
  return function find(model) {
    const anchor = anchors[model.id];
    const canonical = model.canonicalId || model.canonical_id || null;
    if (anchor && anchor.canonicalId && canonical !== anchor.canonicalId) return null;
    const hit = findOne(model);
    if (hit) return hit;
    const inherited = canonical ? siblingByCanonical.get(canonical) : null;
    if (inherited && inherited.sourceId !== model.id) {
      return { entry: inherited.entry, variant: inherited.variant, matchedBy: 'canonical-sibling' };
    }
    return hit;
  };
}

// ---------------------------------------------------------------------------
// 4. Documented retention days
// ---------------------------------------------------------------------------

function parseRetention(html) {
  const start = html.indexOf('Data retention');
  if (start < 0) return new Map();
  const end = html.indexOf('</table>', start);
  const slice = html.slice(start, end > 0 ? end : undefined);
  const out = new Map();
  for (const row of slice.matchAll(/<tr[^>]*>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/gi)) {
    const name = stripTags(row[1]).trim();
    const value = stripTags(row[2]).trim();
    if (!name) continue;
    const days = value.match(/(\d+)\s*days?/i);
    out.set(normalizeName(name), {
      days: days ? Number(days[1]) : null,
      notZdr: /not\s*zdr/i.test(value),
      raw: value
    });
  }
  return out;
}

function retentionFor(model, docMap) {
  const exact = docMap.get(normalizeName(model.name));
  if (exact) return exact;
  for (const [key, value] of docMap) {
    if (normalizeName(model.name).startsWith(key) || key.startsWith(normalizeName(model.name))) return value;
  }
  return null;
}

// Static docs quotes in privacy_notes.json go stale when the API flags flip
// (e.g. a training caveat while go.training is false). The row modal labels
// such notes (see app.js); the build only warns so the config gets fixed.
// The ZDR check is deliberately narrow (/zdr agreement/): generic explainer
// text that merely mentions ZDR (e.g. Grok's feature-gating note) is not a
// status claim and must not warn.
function findStalePrivacyNotes(models, privacyNotes) {
  const byId = new Map((models || []).map(m => [m.id, m]));
  const stale = [];
  for (const [id, note] of Object.entries(privacyNotes || {})) {
    if (id.startsWith('_') || !note || typeof note !== 'object') continue;
    const go = ((byId.get(id) || {}).go) || {};
    if (note.training && go.training !== true) stale.push(`${id}: training caveat but API training=false`);
    if (note.retention && /zdr agreement/i.test(note.retention) && go.zdr !== true) {
      stale.push(`${id}: ZDR-agreement note but API zdr=false`);
    }
  }
  return stale;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const plansConfig = readJson(path.join(ROOT, 'config', 'plans.json'));
  const anchors = readJson(path.join(ROOT, 'config', 'deggo_anchors.json'));
  const creators = readJson(path.join(ROOT, 'config', 'creators.json'));
  const privacyNotes = readJson(path.join(ROOT, 'config', 'privacy_notes.json'));
  const regionNotes = readJson(path.join(ROOT, 'config', 'region_notes.json'));
  const status = { catalog: false, limits: false, deggo: false, docs: false };

  const catalog = await fetchCatalog();
  status.catalog = true;
  const models = catalog.models.map(m => ({ ...m })).sort((a, b) => a.name.localeCompare(b.name));
  const chatModels = models.filter(m => m.type === 'chat');

  // Console estimates: replicated client-side formula (primary), SSR table
  // scrape (fallback + cross-check). Partial results are kept either way:
  // rows a source missed are backfilled from the previous snapshot below,
  // so a redesign or a single new model degrades to a banner + last-good
  // numbers, never to blank all allowances.
  let scraped = new Map();
  let limitIssues = [];
  let limitsFresh = false;
  let consoleHtml = null;
  try {
    consoleHtml = await fetchWithRetry(CONSOLE_URL, { as: 'text' });
  } catch (err) {
    console.warn(`Console limits unavailable, backfilling from previous snapshot: ${err.message}`);
  }
  if (consoleHtml) {
    scraped = parseConsole(consoleHtml);
    limitIssues = validateLimits(chatModels, scraped);
    let formula = null;
    for (const bundleUrl of consoleBundleUrls(consoleHtml)) {
      try {
        const mixes = parseConsoleMixes(await fetchWithRetry(bundleUrl, { as: 'text' }));
        if (mixes) {
          formula = formulaEstimates(chatModels, mixes, plansConfig.rules.rollingShare);
          break;
        }
      } catch (err) {
        console.warn(`Console bundle unavailable (${bundleUrl}): ${err.message}`);
      }
    }
    if (formula && !formula.issues.length) {
      const check = compareFormulaToScrape(formula.map, scraped);
      if (check.ok) {
        console.log(`Console formula: estimates for ${formula.map.size} models (cross-check vs SSR scrape: ${check.divergent}/${check.compared} cells >2% apart)`);
        scraped = formula.map;
        limitIssues = [];
        limitsFresh = true;
      } else {
        console.warn(`Console formula diverges from SSR scrape (${check.divergent}/${check.compared} cells >2% apart): using scrape`);
      }
    } else if (formula) {
      console.warn(`Console formula incomplete (${formula.issues.slice(0, 3).join('; ')}): using scrape`);
    }
    if (!limitsFresh) {
      if (limitIssues.length) {
        console.warn(`Console table validation: ${limitIssues.length} issue(s)`);
        limitIssues.slice(0, 10).forEach(issue => console.warn(`  - ${issue}`));
        console.warn('Continuing with partial estimates; missing rows backfill from the previous snapshot.');
      } else {
        limitsFresh = true;
      }
    }
    status.limits = limitsFresh;
  }

  // Drift guard: a bad scrape backfills instead of publishing.
  const previous = previousPerRequest();
  if (limitsFresh && previous) {
    const outliers = guardAgainstDrift(chatModels, scraped, previous);
    if (outliers.length > chatModels.length * 0.5) {
      console.warn(`Est. request drift: ${outliers.length}/${chatModels.length} rows outside 0.5x-2x, backfilling all estimates`);
      status.limits = false;
      limitsFresh = false;
      scraped = new Map();
    } else if (outliers.length) {
      console.warn(`Est. request drift in ${outliers.length} row(s): ${outliers.join(', ')}`);
      for (const id of outliers) scraped.delete(id);
      if (outliers.length) status.limits = false;
    }
  }
  const prevLimits = previousLimits();
  if (!status.limits && prevLimits) {
    console.warn(`  previous request estimates available for ${prevLimits.size} models (used as backfill)`);
  }

  // deggo
  let deggoModels = [];
  let scoring = null;
  let deggoUpdatedAt = null;
  try {
    const json = await fetchWithRetry(DEGGO_URL, { as: 'json' });
    deggoModels = Array.isArray(json.models) ? json.models : [];
    scoring = json.scoring || null;
    deggoUpdatedAt = json.updatedAt || null;
    status.deggo = true;
  } catch (err) {
    console.warn(`deggo unavailable: ${err.message}`);
  }
  const findDeggo = deggoLookup(deggoModels, anchors, chatModels);

  // Retention docs
  let docMap = new Map();
  try {
    const html = await fetchWithRetry(DOCS_URL, { as: 'text' });
    docMap = parseRetention(html);
    status.docs = docMap.size > 0;
  } catch (err) {
    console.warn(`docs retention unavailable: ${err.message}`);
  }

  const rows = models.map(model => {
    const go = model.go || {};
    const monthly = go.monthly_usage || null;
    const scrapedRow = scraped.get(model.id) || null;

    const pricing = {
      input: model.cost && model.cost.text && model.cost.text.input ? model.cost.text.input.price : null,
      output: model.cost && model.cost.text && model.cost.text.output ? model.cost.text.output.price : null,
      cacheRead: model.cost && model.cost.text && model.cost.text.input && model.cost.text.input.cache
        ? model.cost.text.input.cache.read ?? null
        : null,
      cacheWrite: null,
      cacheWriteTiers: null
    };
    const cwRaw = model.cost && model.cost.text && model.cost.text.input && model.cost.text.input.cache
      ? model.cost.text.input.cache.write
      : null;
    if (typeof cwRaw === 'number') {
      pricing.cacheWrite = cwRaw;
    } else if (cwRaw && typeof cwRaw === 'object') {
      pricing.cacheWriteTiers = cwRaw;
      const tiers = Object.values(cwRaw).filter(Number.isFinite);
      pricing.cacheWrite = tiers.length ? Math.min(...tiers) : null;
    }

    // Value: token prices only. 90% input / 10% output, 80% of input cache hits, write amortized over 8 reuses.
    const input = Number.isFinite(pricing.input) ? pricing.input : null;
    const output = Number.isFinite(pricing.output) ? pricing.output : null;
    const cacheRead = Number.isFinite(pricing.cacheRead) ? pricing.cacheRead : input;
    const cacheWrite = Number.isFinite(pricing.cacheWrite) ? pricing.cacheWrite : input;
    let blended = null;
    let affordability = null;
    let value = null;
    if (input !== null && output !== null) {
      blended = 0.72 * cacheRead + 0.18 * input + 0.1 * output + (0.72 / 8) * cacheWrite;
      affordability = 1 / (1 + Math.log10(1 + blended * 8) * 0.45);
    }

    const match = findDeggo(model);
    const qualityRaw = match && Number.isFinite(match.entry.qualityValue) ? match.entry.qualityValue : null;
    const quality = qualityRaw === null ? null : round1(qualityRaw);
    if (qualityRaw !== null && affordability !== null) value = round1(qualityRaw * affordability);

    // Free promo: explicit $0 list price for input and output. Unknown (null)
    // never means free; only an explicit zero puts a row in the separate
    // Free section. Allowance (unlimited) never decides this, by design.
    const free = pricing.input === 0 && pricing.output === 0;

    const allowance = {};
    let rowStale = false;
    for (const plan of plansConfig.plans) {
      const planMonthly = monthly && Number.isFinite(monthly[plan.monthlyKey]) ? monthly[plan.monthlyKey] : null;
      let est5h = null;
      let planUnlimited = false;
      let stale = false;
      const directKey = plan.requestsKey && plan.requestsKey !== 'derived' ? plan.requestsKey : null;
      const directValue = directKey && scrapedRow ? scrapedRow[directKey] : undefined;
      if (scrapedRow && Number.isFinite(directValue)) {
        est5h = directValue;
        if (directKey === 'go') planUnlimited = Boolean(scrapedRow.goUnlimited ?? scrapedRow.unlimited);
        else if (directKey === 'go-plus') planUnlimited = Boolean(scrapedRow.plusUnlimited ?? scrapedRow.unlimited);
        else if (directKey === 'go-teams') planUnlimited = Boolean(scrapedRow.teamsUnlimited ?? scrapedRow.unlimited);
        else planUnlimited = Boolean(scrapedRow.unlimited);
      } else if (scrapedRow && scrapedRow.go && monthly && monthly.go && planMonthly) {
        // Derived plan (Go Teams until OpenCode publishes its own estimates).
        est5h = Math.round((planMonthly / monthly.go) * scrapedRow.go);
        planUnlimited = Boolean(scrapedRow.unlimited);
      } else if (scrapedRow && scrapedRow.unlimited && planMonthly === null) {
        planUnlimited = true;
      }
      if (est5h === null && prevLimits && prevLimits.has(model.id)) {
        const prev = prevLimits.get(model.id);
        const backfill = prev[plan.id] ?? prev[directKey] ?? null;
        if (Number.isFinite(backfill)) {
          est5h = backfill;
          stale = true;
          rowStale = true;
          if (plan.id === 'go') planUnlimited = prev.goUnlimited ?? prev.unlimited ?? false;
          else if (plan.id === 'go-plus') planUnlimited = prev.plusUnlimited ?? prev.unlimited ?? false;
          else planUnlimited = prev.teamsUnlimited ?? prev.unlimited ?? false;
        }
      }
      const perRequest = planMonthly && est5h ? (planMonthly * plansConfig.rules.rollingShare) / est5h : null;
      allowance[plan.id] = {
        monthly: planMonthly,
        est5h,
        estMonth: est5h ? est5h * 5 : null,
        perRequest: perRequest === null ? null : Number(perRequest.toFixed(6)),
        unlimited: planUnlimited,
        stale
      };
    }

    const doc = retentionFor(model, docMap);
    const note = privacyNotes[model.id] || null;
    const zdr = go.zdr === true;
    let retentionDays = null;
    if (zdr) retentionDays = 0;
    else if (doc && doc.days !== null) retentionDays = doc.days;
    // OpenCode defines "0 days" as ZDR (not stored, not used for training);
    // label it directly so the day granularity can't imply sub-day retention.
    const retentionLabel = retentionDays === null
      ? 'No ZDR'
      : retentionDays === 0
        ? 'ZDR'
        : `${retentionDays} days`;

    const creator = creators.byId[model.id]
      || (model.canonical_id ? creators.canonicalPrefix[String(model.canonical_id).split('/')[0]] : null)
      || (model.family ? model.family.replace(/(^|-)([a-z])/g, (_, __, c) => ' ' + c.toUpperCase()).trim() : 'Other');

    const apiEntry = model.api && typeof model.api === 'object' ? Object.keys(model.api)[0] : null;

    // Region gate: the default comes from the console's Regions setting (Europe
    // & United States). config/region_notes.json holds the documented opt-in
    // exceptions. Flags are a display order, not a data-residency claim.
    const region = { ...regionNotes._default, ...(regionNotes[model.id] || {}) };

    const release = model.release_date ? new Date(model.release_date) : null;
    const isNew = release && !Number.isNaN(release.valueOf())
      ? (Date.now() - release.valueOf()) < 30 * 24 * 60 * 60 * 1000
      : false;

    return {
      id: model.id,
      name: model.name || model.id,
      creator,
      description: model.description || null,
      family: model.family || null,
      canonicalId: model.canonical_id || null,
      type: model.type || 'chat',
      openWeights: model.open_weights === true,
      new: isNew,
      free,
      limitsStale: rowStale,
      releaseDate: model.release_date || null,
      lastUpdated: model.last_updated || null,
      knowledge: model.knowledge || null,
      context: model.limit && Number.isFinite(model.limit.context) ? model.limit.context : null,
      maxOutput: model.limit && Number.isFinite(model.limit.output) ? model.limit.output : null,
      modalities: {
        input: model.modalities && Array.isArray(model.modalities.input) ? model.modalities.input : [],
        output: model.modalities && Array.isArray(model.modalities.output) ? model.modalities.output : []
      },
      capabilities: {
        tools: Boolean(model.capabilities && model.capabilities.tools && model.capabilities.tools.supported),
        reasoning: Boolean(model.capabilities && model.capabilities.reasoning && model.capabilities.reasoning.supported),
        effort: model.capabilities && model.capabilities.reasoning && Array.isArray(model.capabilities.reasoning.effort)
          ? model.capabilities.reasoning.effort
          : [],
        structuredOutput: Boolean(model.capabilities && model.capabilities.structured_output),
        temperature: Boolean(model.capabilities && model.capabilities.temperature)
      },
      pricing,
      multipliers: Array.isArray(model.cost && model.cost.multipliers) ? model.cost.multipliers : null,
      allowance,
      privacy: {
        training: go.training === true,
        zdr,
        retentionDays,
        retentionLabel,
        retentionRaw: doc ? doc.raw : null,
        limitedRegions: go.limited_regions === true,
        notes: note
      },
      region,
      deggo: match
        ? {
            slug: match.entry.slug,
            variant: match.variant,
            quality,
            value: Number.isFinite(match.entry.priceValue) ? round1(match.entry.priceValue) : null,
            blended: Number.isFinite(match.entry.blendedPrice) ? match.entry.blendedPrice : null,
            matchedBy: match.matchedBy
          }
        : null,
      value,
      blended: blended === null ? null : Number(blended.toFixed(4)),
      affordability: affordability === null ? null : Number(affordability.toFixed(4)),
      api: apiEntry
        ? { protocol: apiEntry, baseUrl: model.api[apiEntry].base_url || null }
        : null
    };
  });

  const catalogIds = new Set(models.map(model => model.id));
  for (const id of Object.keys(regionNotes)) {
    if (!id.startsWith('_') && !catalogIds.has(id)) console.warn(`region_notes.json: no catalog model for ${id}`);
  }
  for (const id of Object.keys(privacyNotes)) {
    if (id.startsWith('_')) continue;
    if (!catalogIds.has(id)) console.warn(`privacy_notes.json: no catalog model for ${id}`);
  }
  for (const line of findStalePrivacyNotes(models, privacyNotes)) {
    console.warn(`privacy_notes.json: possibly stale — ${line}`);
  }
  const creatorPrefixes = new Set(Object.keys(creators.canonicalPrefix || {}));
  for (const id of Object.keys(creators.byId || {})) {
    if (!catalogIds.has(id)) console.warn(`creators.json byId: no catalog model for ${id}`);
  }
  const deggoSlugs = new Set(deggoModels.map(e => e && e.slug).filter(Boolean));
  const catalogById = new Map(models.map(m => [m.id, m]));
  for (const [id, anchor] of Object.entries(anchors)) {
    if (id.startsWith('_')) continue;
    const catalogModel = catalogById.get(id);
    if (!catalogModel) console.warn(`deggo_anchors.json: no catalog model for ${id}`);
    else if (anchor && anchor.canonicalId && anchor.canonicalId !== (catalogModel.canonical_id || null)) {
      console.warn(`deggo_anchors.json: anchor for ${id} pinned to ${anchor.canonicalId} but catalog now has ${catalogModel.canonical_id || 'none'}; anchor ignored (release changed?)`);
    } else if (anchor && anchor.slug && deggoSlugs.size && !deggoSlugs.has(anchor.slug)) {
      console.warn(`deggo_anchors.json: anchor slug ${anchor.slug} for ${id} not in deggo response (stale anchor?)`);
    }
  }
  // New/renamed models with no quality match stay visible but unrated.
  // Matched-but-scoreless rows (deggo knows the model, no qualityValue yet)
  // are reported separately: they need no anchor, just deggo's next update.
  const unmatched = [];
  const unscored = [];
  for (const model of chatModels) {
    const match = findDeggo(model);
    if (!match) unmatched.push(model.id);
    else if (!Number.isFinite(match.entry.qualityValue)) {
      unscored.push(`${model.id} (matched ${match.entry.slug}, awaiting deggo score)`);
    }
  }
  if (unmatched.length) {
    console.warn(`deggo: ${unmatched.length} chat model(s) with no anchor or fallback match (unrated until mapped): ${unmatched.join(', ')}`);
  }
  if (unscored.length) {
    console.warn(`deggo: ${unscored.length} chat model(s) matched but scoreless (unrated until deggo publishes a score): ${unscored.join(', ')}`);
  }
  // New canonical prefixes fall back to family/Other; surface them for mapping.
  const unknownPrefix = [];
  for (const model of models) {
    if (creators.byId[model.id]) continue;
    const prefix = model.canonical_id ? String(model.canonical_id).split('/')[0] : null;
    if (!prefix || !creatorPrefixes.has(prefix)) unknownPrefix.push(`${model.id}${prefix ? ` (prefix ${prefix})` : ' (no canonical_id)'}`);
  }
  if (unknownPrefix.length) {
    console.warn(`creators.json: ${unknownPrefix.length} model(s) using family/Other fallback: ${unknownPrefix.join(', ')}`);
  }

  const rated = rows.filter(row => row.value !== null).length;
  const paidChat = rows.filter(row => row.type === 'chat' && !row.free);
  const ratedPaidChat = paidChat.filter(row => row.value !== null).length;
  const limitsStaleIds = rows.filter(row => row.limitsStale).map(row => row.id);
  const goAllowance = row => (row.allowance && row.allowance.go) || {};
  const data = {
    updatedAt: new Date().toISOString(),
    catalogHash: catalog.hash,
    sources: status,
    sourcesDetail: {
      catalog: CATALOG_URL,
      limits: CONSOLE_URL + '#limits',
      deggo: DEGGO_URL,
      retention: DOCS_URL + '#privacy',
      region: CONSOLE_URL
    },
    scoring: scoring
      ? {
          qualityVersion: scoring.qualityVersion || null,
          valueVersion: scoring.valueVersion || null,
          deggoUpdatedAt
        }
      : { qualityVersion: null, valueVersion: null, deggoUpdatedAt },
    plans: plansConfig.plans,
    rules: plansConfig.rules,
    limitsStaleIds,
    counts: {
      models: rows.length,
      chat: chatModels.length,
      rated,
      ratedChat: ratedPaidChat,
      free: rows.filter(row => row.free).length,
      freeChat: rows.filter(row => row.free && row.type === 'chat').length,
      unlimited: rows.filter(row => goAllowance(row).unlimited).length,
      globalRequired: rows.filter(row => row.region && row.region.globalRequired).length
    },
    rows
  };

  // Changelog diff: compare against the last committed snapshot (still on
  // disk at this point — this must run before the writes below) so
  // added/removed/changed models become one digest entry plus fresh
  // changelog.html + feed.xml. First ever build bootstraps silently instead
  // of announcing every model as "added".
  let changelogInfo = null;
  try {
    changelogInfo = updateChangelog(previousSnapshot(), data, data.updatedAt);
  } catch (err) {
    console.warn(`Changelog update skipped: ${err.message}`);
  }

  const body = `// Generated by scripts/update_data.js on ${data.updatedAt}. Do not edit manually.\nconst GV_DATA = ${JSON.stringify(data, null, 2)};\n`;
  fs.writeFileSync(DATA_JS, body, 'utf8');
  fs.writeFileSync(DATA_JSON, JSON.stringify(data, null, 2) + '\n', 'utf8');
  try {
    refreshSitemapDates(data.updatedAt);
  } catch (err) {
    console.warn(`Sitemap refresh skipped: ${err.message}`);
  }
  try {
    const { rebuild } = require('./prerender');
    const counts = rebuild();
    console.log(`Board prerender: paid ${counts.paid}, free ${counts.free}, other ${counts.other}.`);
  } catch (err) {
    console.warn(`Board prerender skipped: ${err.message}`);
  }

  if (changelogInfo) console.log(`Changelog: ${changelogInfo.events} change(s) in this build, ${changelogInfo.entries} entr(ies) kept.`);

  console.log(`Wrote ${rows.length} models (${rated} rated, ${ratedPaidChat}/${paidChat.length} paid chat rated, ${data.counts.freeChat} free).`);
  console.log(`Sources: ${Object.entries(status).map(([k, v]) => `${k}=${v ? 'ok' : 'FAILED'}`).join(' ')}`);
  if (limitsStaleIds.length) console.log(`Limits backfilled for ${limitsStaleIds.length} model(s): ${limitsStaleIds.join(', ')}`);
  if (!status.limits) console.log('Limits show the last good snapshot where available — the UI shows a warning.');
  if (!status.deggo) console.log('deggo unavailable — every row renders unrated.');
  // Machine-readable failure line for the workflow's auto-issue reporter.
  if (!status.catalog || !status.limits || !status.deggo || !status.docs) {
    console.log(`::notice::govalue-sources catalog=${status.catalog} limits=${status.limits} deggo=${status.deggo} docs=${status.docs}`);
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = {
  parseNumberCell,
  normalizePlanKey,
  parseLabeledValues,
  parseConsole,
  parseConsoleMixes,
  consoleBundleUrls,
  formulaEstimates,
  compareFormulaToScrape,
  isFreeModel,
  validateLimits,
  guardAgainstDrift,
  deggoLookup,
  parseRetention,
  retentionFor,
  findStalePrivacyNotes,
  normalizeName,
  round1,
  stripTags
};
