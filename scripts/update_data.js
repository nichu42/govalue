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

const ROOT = path.join(__dirname, '..');
const DATA_JS = path.join(ROOT, 'data.js');
const DATA_JSON = path.join(ROOT, 'data.json');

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

function parseNumberCell(text) {
  const raw = String(text || '').trim();
  if (raw.includes('∞')) return { value: null, unlimited: true };
  const num = Number(raw.replace(/,/g, ''));
  return Number.isFinite(num) ? { value: num, unlimited: false } : { value: null, unlimited: false };
}

// 1. Catalog: fetched and fingerprinted in scripts/catalog.js.

// ---------------------------------------------------------------------------
// 2. Console table (est. requests / 5h). SSR duplicates text, so read .sr-only.
// ---------------------------------------------------------------------------

function parseConsole(html) {
  const rows = [...html.matchAll(/<tr[^>]*data-model="([^"]+)"[^>]*>([\s\S]*?)<\/tr>/g)];
  const out = new Map();
  for (const row of rows) {
    const id = row[1];
    const sr = [...row[2].matchAll(/<span class="sr-only">([^<]*)<\/span>/g)].map(m => m[1]);
    const requests = sr[0] || '';
    const usage = sr[1] || '';
    const reqMatch = requests.match(/Go:\s*([^;]+);\s*Go Plus:\s*(.+)$/);
    const useMatch = usage.match(/Go:\s*([^;]+);\s*Go Plus:\s*(.+)$/);
    const go = parseNumberCell(reqMatch ? reqMatch[1] : '');
    const plus = parseNumberCell(reqMatch ? reqMatch[2] : '');
    const goUsd = parseNumberCell(useMatch ? useMatch[1].replace('$', '') : '');
    const plusUsd = parseNumberCell(useMatch ? useMatch[2].replace('$', '') : '');
    out.set(id, {
      go: go.value,
      plus: plus.value,
      goUnlimited: go.unlimited,
      plusUnlimited: plus.unlimited,
      unlimited: go.unlimited || plus.unlimited,
      goMonthly: goUsd.value,
      plusMonthly: plusUsd.value
    });
  }
  return out;
}

function validateLimits(chatModels, scraped) {
  const issues = [];
  const expected = new Set(chatModels.map(m => m.id));
  if (scraped.size !== expected.size) {
    issues.push(`row count ${scraped.size} != catalog chat count ${expected.size}`);
  }
  for (const id of expected) {
    if (!scraped.has(id)) issues.push(`missing row ${id}`);
  }
  for (const id of scraped.keys()) {
    if (!expected.has(id)) issues.push(`unknown row ${id}`);
  }
  for (const model of chatModels) {
    const s = scraped.get(model.id);
    if (!s) continue;
    const apiGo = model.go && model.go.monthly_usage && model.go.monthly_usage.go;
    const apiPlus = model.go && model.go.monthly_usage && model.go.monthly_usage['go-plus'];
    if (typeof apiGo === 'number' && typeof s.goMonthly === 'number' && Math.abs(apiGo - s.goMonthly) > 0.01) {
      issues.push(`${model.id}: monthly Go ${s.goMonthly} != API ${apiGo}`);
    }
    if (typeof apiPlus === 'number' && typeof s.plusMonthly === 'number' && Math.abs(apiPlus - s.plusMonthly) > 0.01) {
      issues.push(`${model.id}: monthly Plus ${s.plusMonthly} != API ${apiPlus}`);
    }
    if (s.go && s.plus && s.goMonthly && s.plusMonthly) {
      const requestRatio = s.plus / s.go;
      const priceRatio = s.plusMonthly / s.goMonthly;
      if (Math.abs(requestRatio / priceRatio - 1) > 0.15) {
        issues.push(`${model.id}: request ratio ${requestRatio.toFixed(2)} != price ratio ${priceRatio.toFixed(2)}`);
      }
    }
  }
  return issues;
}

function previousPerRequest() {
  if (!fs.existsSync(DATA_JSON)) return null;
  try {
    const prev = readJson(DATA_JSON);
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

function deggoLookup(models, anchors) {
  const bySlug = new Map();
  for (const entry of models) {
    if (entry && entry.slug) bySlug.set(String(entry.slug), entry);
  }
  return function find(model) {
    const anchor = anchors[model.id];
    if (anchor && anchor.slug) {
      const hit = bySlug.get(anchor.slug);
      if (hit) return { entry: hit, variant: anchor.variant || null, matchedBy: 'anchor' };
    }
    const clean = model.id.toLowerCase();
    if (bySlug.has(clean)) return { entry: bySlug.get(clean), variant: null, matchedBy: 'slug' };
    let fallback = null;
    for (const [slug, entry] of bySlug) {
      if (slug.endsWith(clean) || clean.endsWith(slug)) {
        if (fallback) return null; // ambiguous
        fallback = entry;
      }
    }
    return fallback ? { entry: fallback, variant: null, matchedBy: 'suffix' } : null;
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
  for (const row of slice.matchAll(/<tr><td>([\s\S]*?)<\/td><td>([\s\S]*?)<\/td><\/tr>/g)) {
    const name = row[1].replace(/<[^>]+>/g, '').trim();
    const value = row[2].replace(/<[^>]+>/g, '').trim();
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

  // Console scrape
  let scraped = new Map();
  let limitIssues = [];
  try {
    const html = await fetchWithRetry(CONSOLE_URL, { as: 'text' });
    scraped = parseConsole(html);
    limitIssues = validateLimits(chatModels, scraped);
    if (limitIssues.length) {
      console.warn(`Console table validation: ${limitIssues.length} issue(s)`);
      limitIssues.slice(0, 8).forEach(issue => console.warn(`  - ${issue}`));
      if (limitIssues.length > 3) throw new Error('Console table failed structural validation');
    }
    status.limits = true;
  } catch (err) {
    console.warn(`Console limits unavailable, keeping previous snapshot: ${err.message}`);
    status.limits = false;
    scraped = new Map();
    const prev = previousPerRequest();
    if (prev) console.warn(`  previous per-request costs available for ${prev.size} models`);
  }

  // Drift guard
  const previous = previousPerRequest();
  if (status.limits && previous) {
    const outliers = guardAgainstDrift(chatModels, scraped, previous);
    if (outliers.length > chatModels.length * 0.5) {
      console.warn(`Est. request drift: ${outliers.length}/${chatModels.length} rows outside 0.5x-2x, discarding scrape`);
      status.limits = false;
      scraped = new Map();
    } else if (outliers.length) {
      console.warn(`Est. request drift in ${outliers.length} row(s): ${outliers.join(', ')}`);
    }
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
  const findDeggo = deggoLookup(deggoModels, anchors);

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
    for (const plan of plansConfig.plans) {
      const planMonthly = monthly && Number.isFinite(monthly[plan.monthlyKey]) ? monthly[plan.monthlyKey] : null;
      let est5h = null;
      let planUnlimited = false;
      if (scrapedRow) {
        if (plan.requestsKey === 'go-plus') {
          est5h = scrapedRow.plus;
          planUnlimited = Boolean(scrapedRow.plusUnlimited ?? scrapedRow.unlimited);
        } else if (plan.requestsKey === 'go') {
          est5h = scrapedRow.go;
          planUnlimited = Boolean(scrapedRow.goUnlimited ?? scrapedRow.unlimited);
        } else if (scrapedRow.go && monthly && monthly.go && planMonthly) {
          est5h = Math.round((planMonthly / monthly.go) * scrapedRow.go);
          planUnlimited = Boolean(scrapedRow.unlimited);
        } else if (scrapedRow.unlimited) {
          planUnlimited = true;
        }
      }
      const perRequest = planMonthly && est5h ? (planMonthly * plansConfig.rules.rollingShare) / est5h : null;
      allowance[plan.id] = {
        monthly: planMonthly,
        est5h,
        estMonth: est5h ? est5h * 5 : null,
        perRequest: perRequest === null ? null : Number(perRequest.toFixed(6)),
        unlimited: planUnlimited
      };
    }

    const doc = retentionFor(model, docMap);
    const note = privacyNotes[model.id] || null;
    const zdr = go.zdr === true;
    let retentionDays = null;
    if (zdr) retentionDays = 0;
    else if (doc && doc.days !== null) retentionDays = doc.days;
    const retentionLabel = retentionDays === null
      ? 'Not ZDR'
      : retentionDays === 0
        ? '0 days'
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

  const rated = rows.filter(row => row.value !== null).length;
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
    counts: {
      models: rows.length,
      chat: chatModels.length,
      rated,
      ratedChat: chatModels.filter(m => rows.find(r => r.id === m.id).value !== null).length,
      free: rows.filter(row => row.free).length,
      freeChat: rows.filter(row => row.free && row.type === 'chat').length,
      unlimited: rows.filter(row => row.allowance.go.unlimited).length,
      globalRequired: rows.filter(row => row.region.globalRequired).length
    },
    rows
  };

  const body = `// Generated by scripts/update_data.js on ${data.updatedAt}. Do not edit manually.\nconst GV_DATA = ${JSON.stringify(data, null, 2)};\n`;
  fs.writeFileSync(DATA_JS, body, 'utf8');
  fs.writeFileSync(DATA_JSON, JSON.stringify(data, null, 2) + '\n', 'utf8');

  console.log(`Wrote ${rows.length} models (${rated} rated, ${data.counts.ratedChat}/${chatModels.length} chat rated, ${data.counts.freeChat} free).`);
  console.log(`Sources: ${Object.entries(status).map(([k, v]) => `${k}=${v ? 'ok' : 'FAILED'}`).join(' ')}`);
  if (!status.limits) console.log('Limits column is stale/empty — the UI will show a warning.');
  if (!status.deggo) console.log('deggo unavailable — every row renders unrated.');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
