#!/usr/bin/env node
// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
'use strict';

// GoValue data builder.
// Sources (3 clean sources, zero console DOM/JS scraping):
//   1. https://opencode.ai/inference/go/v1/models  (public catalog, token prices, monthly limits, privacy flags)
//   2. https://models.deggo.fyi/api/models         (Quality v7, AA Cost per Task, independent cross-checks)
//   3. https://opencode.ai/docs/console/go/        (documented retention days)
// Everything is merged here so the browser only filters, sorts and renders.

const fs = require('fs');
const path = require('path');
const { CATALOG_URL, fetchWithRetry, fetchCatalog } = require('./catalog');
const { fingerprintDeggo } = require('./deggo_fingerprint');
const { updateChangelog } = require('./changelog');

const ROOT = path.join(__dirname, '..');
const DATA_JS = path.join(ROOT, 'data.js');
const DATA_JSON = path.join(ROOT, 'data.json');
const SITEMAP_XML = path.join(ROOT, 'sitemap.xml');

// Empirical 2026 coding-agent token mix (Wokey, UW TraceLab, arXiv:2611.20873,
// arXiv:2612.25352). Used to turn Go's USD monthly limits into Est. tokens / 5h
// for every paid model — including unrated models and models with cache-write fees.
const CODING_MIX = Object.freeze({
  cacheRead: 0.93,
  cacheWrite: 0.05,
  input: 0.01,
  output: 0.01
});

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

// Free promo models carry an explicit $0 list price for input and output.
// Unknown (null) never means free.
function isFreeModel(model) {
  const input = model.cost && model.cost.text && model.cost.text.input
    ? model.cost.text.input.price
    : null;
  const output = model.cost && model.cost.text && model.cost.text.output
    ? model.cost.text.output.price
    : null;
  return input === 0 && output === 0;
}

// ---------------------------------------------------------------------------
// Pricing, Cost per Task & Plan Allowance Math
// ---------------------------------------------------------------------------

// Empirical coding-agent blended price (USD / 1M tokens).
// Unknown cacheRead or cacheWrite falls back to input price — never zero.
function codingBlendedPrice(pricing) {
  if (!pricing) return null;
  const input = Number.isFinite(pricing.input) ? pricing.input : null;
  const output = Number.isFinite(pricing.output) ? pricing.output : null;
  if (input === null || output === null) return null;
  const cacheRead = Number.isFinite(pricing.cacheRead) ? pricing.cacheRead : input;
  const cacheWrite = Number.isFinite(pricing.cacheWrite) ? pricing.cacheWrite : input;
  return (
    CODING_MIX.cacheRead * cacheRead
    + CODING_MIX.cacheWrite * cacheWrite
    + CODING_MIX.input * input
    + CODING_MIX.output * output
  );
}

// Apples-to-apples 7:2:1 list-price blend (matching AA/deggo's blendedBasis)
// used solely to detect when OpenCode Go's list price differs from AA's rate
// (e.g. China-hosted DeepSeek at 0.5x or Contributor pricing at ~0.053x).
function blended721(input, output, cacheRead) {
  if (!Number.isFinite(input) || !Number.isFinite(output)) return null;
  const cr = Number.isFinite(cacheRead) ? cacheRead : input;
  return 0.7 * cr + 0.2 * input + 0.1 * output;
}

// Scale AA's empirical Cost per Task (measured on the exact same AA v5.0.2
// evaluation that produces deggo Quality) to OpenCode Go's list prices.
function computeGoCostPerTask(deggoEntry, pricing, free) {
  if (free) return { costPerTask: 0, priceScale: 0 };
  if (!deggoEntry || !Number.isFinite(deggoEntry.costPerTask) || deggoEntry.costPerTask <= 0) {
    return { costPerTask: null, priceScale: null };
  }
  const go721 = blended721(pricing.input, pricing.output, pricing.cacheRead);
  const dg721 = blended721(deggoEntry.inputPrice, deggoEntry.outputPrice, deggoEntry.cacheHitPrice);
  const priceScale = (go721 !== null && dg721 !== null && dg721 > 0)
    ? go721 / dg721
    : 1;
  return {
    costPerTask: deggoEntry.costPerTask * priceScale,
    priceScale
  };
}

// Log-damped affordability curve (shared with deggo v3 / EuroInference):
// dampens extreme price spreads while remaining strictly monotonic in cost.
function affordabilityScore(cost) {
  if (!Number.isFinite(cost) || cost < 0) return null;
  return 1 / (1 + Math.log10(1 + cost * 8) * 0.45);
}

// Per-plan allowance & plan-specific Go Value.
// Go's subscription discounts live in go.monthly_usage (e.g. $15 to $200/mo on
// the $10 Go plan), not in the API token list prices. Each $1 of list usage
// costs (plan.price / monthly) of your subscription.
function computePlanAllowance(plan, rules, planMonthly, codingBlended, goCPT, qualityRaw, free) {
  const rollingShare = rules && Number.isFinite(rules.rollingShare) ? rules.rollingShare : 0.2;
  const unlimited = planMonthly === null;

  if (free || unlimited) {
    const aff = free && qualityRaw !== null ? 1 : null;
    const val = free && qualityRaw !== null ? round1(qualityRaw) : null;
    return {
      monthly: planMonthly,
      discount: null,
      estTokens5h: null,
      estTokensMonth: null,
      effectiveCostPerTask: free && qualityRaw !== null ? 0 : null,
      affordability: aff,
      value: val,
      unlimited: true
    };
  }

  const discount = Number.isFinite(plan.price) && plan.price > 0 && planMonthly > 0
    ? Number((planMonthly / plan.price).toFixed(3))
    : null;

  const estTokens5h = codingBlended !== null && codingBlended > 0 && planMonthly > 0
    ? Math.round(((planMonthly * rollingShare) / codingBlended) * 1e6)
    : null;
  const estTokensMonth = estTokens5h !== null ? estTokens5h * 5 : null;

  const effectiveCostPerTask = goCPT !== null && Number.isFinite(plan.price) && plan.price > 0 && planMonthly > 0
    ? Number((goCPT * (plan.price / planMonthly)).toFixed(6))
    : null;
  const affRaw = effectiveCostPerTask !== null ? affordabilityScore(effectiveCostPerTask) : null;
  const value = qualityRaw !== null && affRaw !== null ? round1(qualityRaw * affRaw) : null;

  return {
    monthly: planMonthly,
    discount,
    estTokens5h,
    estTokensMonth,
    effectiveCostPerTask,
    affordability: affRaw === null ? null : Number(affRaw.toFixed(4)),
    value,
    unlimited: false
  };
}

// Card-only independent benchmark cross-checks exposed by deggo.
// Never blended into Quality or Value; shown in the model Score modal when present.
function extractCrossChecks(entry) {
  if (!entry) return null;
  const out = {};
  if (entry.cursorBench && Number.isFinite(entry.cursorBench.score)) {
    out.cursorBench = {
      score: Number(entry.cursorBench.score.toFixed(1)),
      version: entry.cursorBench.version || null,
      sourceUrl: entry.cursorBench.sourceUrl || null
    };
  }
  if (entry.deepSwe && Number.isFinite(entry.deepSwe.passAt1)) {
    out.deepSwe = {
      passAt1: Number((entry.deepSwe.passAt1 * 100).toFixed(1)),
      meanCostUsd: Number.isFinite(entry.deepSwe.meanCostUsd) ? Number(entry.deepSwe.meanCostUsd.toFixed(3)) : null,
      meanAgentSteps: Number.isFinite(entry.deepSwe.meanAgentSteps) ? Math.round(entry.deepSwe.meanAgentSteps) : null,
      version: entry.deepSwe.version || null,
      harness: entry.deepSwe.harness || null,
      sourceUrl: entry.deepSwe.sourceUrl || null
    };
  }
  if (entry.epochIntelligence && Number.isFinite(entry.epochIntelligence.value)) {
    out.epochEci = {
      score: Number(entry.epochIntelligence.value.toFixed(1)),
      percentile: Number.isFinite(entry.epochIntelligence.percentile)
        ? Math.round(entry.epochIntelligence.percentile * 100)
        : null,
      sourceUrl: entry.epochIntelligence.sourceUrl || null
    };
  }
  return Object.keys(out).length ? out : null;
}

function extractDeggoDiagnostics(entry) {
  if (!entry) return { aaIndexVersion: null, missingBenchmarks: null, missingReliability: false };
  const aaIndexVersion = entry.aaV5 && entry.aaV5.intelligenceIndexVersion
    ? String(entry.aaV5.intelligenceIndexVersion)
    : null;
  if (Number.isFinite(entry.qualityValue)) {
    return { aaIndexVersion, missingBenchmarks: null, missingReliability: false };
  }
  const rows = entry.aaV5 && Array.isArray(entry.aaV5.rows) ? entry.aaV5.rows : [];
  const missing = rows
    .filter(r => r && r.group === 'current' && !Number.isFinite(r.value))
    .map(r => r.label || r.key)
    .filter(Boolean);
  const missingReliability = !(Number.isFinite(entry.correct) && Number.isFinite(entry.incorrect));
  return {
    aaIndexVersion,
    missingBenchmarks: missing.length ? missing : null,
    missingReliability
  };
}

// Carry forward the last published deggo Quality score as a reference-only
// cached value when a previously-rated model temporarily loses its score (e.g.
// an AA Intelligence Index bump adding a new required benchmark). Never used
// for ranking, Go Value, or Pareto — strictly for the Score modal & hover tip.
function carryPreviousScore(prevRow, prevSnapshot, model, match) {
  if (!match || Number.isFinite(match.entry.qualityValue)) return null;
  if (!prevRow || !prevRow.deggo || prevRow.deggo.slug !== match.entry.slug) return null;
  const prevCanonical = prevRow.canonicalId || null;
  const currCanonical = model.canonical_id || model.canonicalId || null;
  if (prevCanonical !== currCanonical) return null;
  if (Number.isFinite(prevRow.deggo.quality)) {
    return {
      quality: prevRow.deggo.quality,
      aaIndexVersion: prevRow.deggo.aaIndexVersion || null,
      qualityVersion: (prevSnapshot && prevSnapshot.scoring && prevSnapshot.scoring.qualityVersion) || null,
      observedAt: (prevSnapshot && prevSnapshot.scoring && prevSnapshot.scoring.deggoUpdatedAt)
        || (prevSnapshot && prevSnapshot.updatedAt)
        || null
    };
  }
  if (prevRow.deggo.previousScore && Number.isFinite(prevRow.deggo.previousScore.quality)) {
    return prevRow.deggo.previousScore;
  }
  return null;
}

function previousSnapshot() {
  if (!fs.existsSync(DATA_JSON)) return null;
  try {
    return readJson(DATA_JSON);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 2. deggo quality + AA Cost per Task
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
// 3. Documented retention days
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
  const status = { catalog: false, deggo: false, docs: false };

  const catalog = await fetchCatalog();
  status.catalog = true;
  const models = catalog.models.map(m => ({ ...m })).sort((a, b) => a.name.localeCompare(b.name));
  const chatModels = models.filter(m => m.type === 'chat');

  // deggo (Quality v7 + AA Cost per Task + independent cross-checks)
  let deggoModels = [];
  let scoring = null;
  let deggoUpdatedAt = null;
  let deggoHash = null;
  try {
    const json = await fetchWithRetry(DEGGO_URL, { as: 'json' });
    deggoModels = Array.isArray(json.models) ? json.models : [];
    scoring = json.scoring || null;
    deggoUpdatedAt = json.updatedAt || null;
    deggoHash = fingerprintDeggo(json);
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

  const prev = previousSnapshot();
  const prevById = new Map((prev && Array.isArray(prev.rows) ? prev.rows : []).map(r => [r.id, r]));

  const rows = models.map(model => {
    const go = model.go || {};
    const monthly = go.monthly_usage || null;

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

    // Free promo: explicit $0 list price for input and output. Unknown (null)
    // never means free; only an explicit zero puts a row in the separate
    // Free section. Allowance (unlimited) never decides this, by design.
    const free = pricing.input === 0 && pricing.output === 0;
    const blended = codingBlendedPrice(pricing);

    const match = findDeggo(model);
    const qualityRaw = match && Number.isFinite(match.entry.qualityValue) ? match.entry.qualityValue : null;
    const quality = qualityRaw === null ? null : round1(qualityRaw);
    const taskCost = computeGoCostPerTask(match ? match.entry : null, pricing, free);
    const goCPT = taskCost.costPerTask;

    const allowance = {};
    for (const plan of plansConfig.plans) {
      const planMonthly = monthly && Number.isFinite(monthly[plan.monthlyKey]) ? monthly[plan.monthlyKey] : null;
      allowance[plan.id] = computePlanAllowance(
        plan,
        plansConfig.rules,
        planMonthly,
        blended,
        goCPT,
        qualityRaw,
        free
      );
    }

    const defaultPlan = allowance.go || allowance[plansConfig.plans[0].id] || {};
    const value = defaultPlan.value !== undefined ? defaultPlan.value : null;
    const affordability = defaultPlan.affordability !== undefined ? defaultPlan.affordability : null;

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

    const crossChecks = match ? extractCrossChecks(match.entry) : null;
    const diagnostics = match ? extractDeggoDiagnostics(match.entry) : null;
    const previousScore = match
      ? carryPreviousScore(prevById.get(model.id), prev, model, match)
      : null;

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
            costPerTask: Number.isFinite(match.entry.costPerTask) ? Number(match.entry.costPerTask.toFixed(6)) : null,
            priceScale: taskCost.priceScale === null ? null : Number(taskCost.priceScale.toFixed(4)),
            matchedBy: match.matchedBy,
            aaIndexVersion: diagnostics.aaIndexVersion,
            missingBenchmarks: diagnostics.missingBenchmarks,
            missingReliability: diagnostics.missingReliability,
            previousScore,
            crossChecks
          }
        : null,
      value,
      goCostPerTask: goCPT === null ? null : Number(goCPT.toFixed(6)),
      blended: blended === null ? null : Number(blended.toFixed(6)),
      affordability,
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
  const goAllowance = row => (row.allowance && row.allowance.go) || {};
  const data = {
    updatedAt: new Date().toISOString(),
    catalogHash: catalog.hash,
    sources: status,
    sourcesDetail: {
      catalog: CATALOG_URL,
      deggo: DEGGO_URL,
      retention: DOCS_URL + '#privacy',
      region: CONSOLE_URL
    },
    codingMix: CODING_MIX,
    scoring: scoring
      ? {
          qualityVersion: scoring.qualityVersion || null,
          valueVersion: scoring.valueVersion || null,
          deggoUpdatedAt,
          deggoHash
        }
      : { qualityVersion: null, valueVersion: null, deggoUpdatedAt, deggoHash },
    plans: plansConfig.plans,
    rules: plansConfig.rules,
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

  let changelogInfo = null;
  try {
    changelogInfo = updateChangelog(prev, data, data.updatedAt);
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
  if (!status.deggo) console.log('deggo unavailable — every row renders unrated.');
  if (!status.catalog || !status.deggo || !status.docs) {
    console.log(`::notice::govalue-sources catalog=${status.catalog} deggo=${status.deggo} docs=${status.docs}`);
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = {
  CODING_MIX,
  codingBlendedPrice,
  blended721,
  computeGoCostPerTask,
  affordabilityScore,
  computePlanAllowance,
  extractCrossChecks,
  extractDeggoDiagnostics,
  carryPreviousScore,
  isFreeModel,
  deggoLookup,
  parseRetention,
  retentionFor,
  findStalePrivacyNotes,
  normalizeName,
  round1,
  stripTags
};
