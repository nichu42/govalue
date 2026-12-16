# Methodology

**Last reviewed:** 2026-12-04

GoValue is a static dashboard of the models included in an OpenCode Go subscription. It answers two separate
questions and refuses to mix them:

1. **Value** — how much deggo quality do you get per dollar at the published token prices?
2. **Allowance** — how far does the subscription stretch on that model before the 5-hour, weekly or monthly limit
   stops you?

Value is a property of the model and its list price. Allowance is a property of the plan. They sit in separate column
groups for exactly that reason.

## What you see

* **Quality** — [deggo Quality](https://models.deggo.fyi/) (currently v7), 0–100, taken verbatim.
* **Go Value** — `Quality × affordability` over a cache-aware blend of the four published token prices.
* **Est. requests / 5h** — OpenCode's own estimate for typical Go usage (Go and Go Plus; Go Teams derived).
* **Monthly limit** — the USD of included usage in `go.monthly_usage`, not a request quota.
* **$ / request** — `monthly limit × 20% ÷ est. requests per 5h`. Shown in the Limits tab of the detail view and the plan note, not as a table column: it is the inverse of the estimated-request figure and adds no second signal.
* **Trains** — whether requests are used for training, from the model API's `go.training`.
* **Retention** — ZDR status from `go.zdr` plus the documented period where one is published.
* **Region** — a flag for the documented region gate: 🇺🇸🇪🇺 for the default Europe & United States setting, 🌐🇨🇳 for a model that needs Global. Not a data-residency claim.
* **Free (limited time)** — models with an explicit $0 list price sit in their own section, with quality shown but no rank. They are excluded from the paid ranking.

## Value

```
blended       = 0.72·cacheRead + 0.18·input + 0.1·output + (0.72/8)·cacheWrite  # USD / 1M tokens
affordability = 1 / (1 + log10(1 + blended·8) · 0.45)
Go Value      = Quality × affordability                                       # 0–100
```

The weights assume a coding-style workload: 90% of tokens are input and 10% output; 80% of the input tokens are cache
hits (fresh input is the remaining 20%), and cache writes are amortized over 8 reuses. That is the Agentic default from
our sibling project EuroInference, chosen because it matches published agentic cache-hit rates better than deggo's
published 7:2:1 blend basis (~78% of input cached). `8` and `0.45` are EuroInference's heuristic constants, used
unchanged: they log-dampen price so a model that is twice as expensive is not punished twice as hard. They are
heuristic scaling, not fitted to demand data.

{{worked-example}}

Rules that keep the number honest:

* **Missing write price falls back to the input price.** Missing read price falls back to input. Unknown never
  means free.
* **Explicit $0 list price is free promo, not best value.** A model with `$0` input and `$0` output goes to the
  Free (limited time) section with quality shown but no rank. Its Go Value is still computed (`affordability = 1`,
  so `value = quality`) and shown for reference in the detail view, but it never enters the paid ranking: a $0
  price makes per-dollar comparison meaningless against paid models. Only an explicit zero counts; `null` stays
  unrated.
* **Tiered write prices use the cheapest tier.** Models such as GPT-6 Luna publish `30m` / `12h` tiers; the short
  session tier is the typical agentic case. All tiers are shown in the model's Pricing tab.
* **Prices exclude VAT and any time multipliers.** Some models charge more at named hours; the multipliers are
  listed in the Pricing tab but do not enter the score.
* **The plan selector never changes Value.** Only the allowance columns move. If a future plan changed the token
  prices, that would be a different offer and would need its own row.

`deggo Value` and deggo's blended price are shown for reference only, in the model detail view; they do not enter
Go Value or any ranking. deggo Value uses deggo's own 7:2:1 blend, which omits cache-write cost; that is why the two
values differ by a few tenths on models with a published write price.

## Quality

Quality is deggo's published `qualityValue` (Quality v7), used verbatim. We do not rebuild it from raw benchmark
sub-scores: that would redistribute a third-party blend we do not own.

Matching is deliberate, not fuzzy:

1. `config/deggo_anchors.json` maps a Go model id to a deggo slug and, where deggo stores reasoning effort as separate
   rows, to the variant used, pinned to the OpenCode canonical id of the release it was verified against. Example:
   `glm-5.3 → glm-5-3`, variant `Max`. If OpenCode reuses a model id for a different release, the canonical id no
   longer matches and the anchor is ignored rather than borrowing the old release's score.
2. Automatic fallback tiers, every one fail-closed (archived deggo rows ignored, ambiguous matches rejected):
   exact clean-id match; separator-insensitive identifier match (`qwen3.7-plus` is the same identifier as
   `qwen3-7-plus`); a unique live row whose models.dev link equals the model's canonical id; a unique live
   scored row whose name matches the catalog name exactly (effort-variant label stripped) at the same context
   window, restricted to Max or variant-less rows — effort choice stays editorial otherwise; then a unique
   `endsWith` match. Models sharing a canonical id (a paid id and its free/fast tier are the same release)
   inherit a sibling's match from any tier except `endsWith`.
3. Every row records how it matched (`anchor`, `slug`, `normalized`, `canonical`, `name`, `canonical-sibling`,
   `suffix`), and the modal shows the slug and variant.
4. **Unrated is not zero.** A model with no deggo score stays visible with an em dash, sorts last, and can be hidden
   with one checkbox. Nothing is imputed.
5. **Fuzzy candidates never go live on their own.** A suggester lists similar deggo rows in the `deggo-mapping`
   tracking issue; a human verifies the release is the same one and picks the variant before adding an anchor.

{{coverage}}

## Allowance

OpenCode publishes the rules:

* The **5-hour limit** is 20% of the monthly allowance. The window starts with your first request.
* The **weekly limit** is 50%, resetting Monday 00:00 UTC.
* The **monthly allowance** resets when a new paid period starts.
* All paid models share one allowance. Switching models does not reset it.

GoValue turns those rules into:

```
costPerRequest = (monthlyLimit × 0.20) / estRequests5h
requestsMonth  = estRequests5h × 5
```

**How OpenCode estimates requests — their math, replicated.** OpenCode publishes no estimate through an API. The
console page computes one in the browser from the same catalog above, using an assumed token mix per request — how
many input, cached and output tokens a *typical* request to that model uses. The mixes are hardcoded in the page's
JS bundle: a per-model table (currently 29 entries; e.g. DeepSeek V4.1 Flash at 410 input / 71,300 cached / 310
output) plus a generic fallback (800 / 65,000 / 250) for models without an entry. Each mix is priced at catalog
list prices — cache reads only; cache writes and time-of-day price multipliers do not enter — and divided into the
allowance:

```
perRequest    = (mix.input·input + mix.cached·cacheRead + mix.output·output) / 1,000,000   # USD per request
estRequests5h = monthlyLimit × 5hShare ÷ perRequest                                       # 3 significant figures
```

`5hShare` is the 5-hour fraction of the monthly allowance from the console's plan limits (0.20 for Go and Go Plus,
the published rule above). Worked examples against the live console (Dec 2026):

* **DeepSeek V4.1 Flash (Go)** — own mix: (410×$0.15 + 71,300×$0.003 + 310×$0.60) = $461.40 per 1M mix-tokens,
  i.e. $0.0004614 per request; $100 × 0.20 ÷ $0.0004614 ≈ **43,300**.
* **DeepSeek V4.1 Flash Fast (Go)** — no own entry, generic mix: (800×$0.30 + 65,000×$0.006 + 250×$1.20) = $930,
  i.e. $0.00093 per request; $20 × 0.20 ÷ $0.00093 ≈ **4,300** (Go Plus: $80 × 0.20 ÷ $0.00093 ≈ **17,200**).

This is OpenCode's estimate of typical usage reproduced, not a GoValue model: we choose none of the mixes, shares
or rounding. The build parses the mixes from the bundle it links from <https://opencode.ai/console/go> at build
time, so the numbers track the live page even when only the catalog changes. (Not to be confused with Go Value's
blend above: that is our fixed-weight heuristic *including* cache writes; this is per-model mixes with cache writes
ignored, and exists only to reproduce the published request counts.) If the catalog ever publishes its own
`requests` figure, the console uses it verbatim for Go and scales it by the monthly ratio for the other plans; the
build mirrors that branch too. Models with no monthly allowance are unlimited in their math and show as such here.

As a safety net the build also scrapes the server-rendered table (each row's `data-model` attribute and
typed allowance cells, parsed as generic `Plan: value` pairs) and cross-checks: if formula and scrape disagree
by more than 2% on many rows — meaning the console's math changed structurally — the scrape wins instead. The
scrape path validates against the API as before (every paid chat model must have a row, ids must exist in the
catalog, monthly limits and the Go Plus ÷ Go ratio must agree); free ($0) models have no monthly allowance and
show as unlimited either way. A drift guard compares per-request cost with the previous snapshot; if more than
half the rows move outside 0.5×–2×, the source is treated as bad. In both cases the build keeps going: rows the
active source missed are backfilled per model from the previous snapshot's estimates (recombined with the fresh
monthly limits) and the banner names how many models show last-good numbers. Because the formula reads the live
catalog, a newly added model gets estimates immediately, even while the console's server-rendered table still
lags behind the catalog.

Go Teams counts are derived until OpenCode publishes its own estimates: Teams requests are scaled from its
monthly allowance. If the console ever publishes a `Go Teams` column, the scraper uses it directly. The
per-request cost stays consistent across plans, which is the check that the derivation is sane.

## Privacy

Training and retention come from two vendor sources that we cross-check:

* the model API's `go` block (`training`, `zdr`, `limited_regions`), and
* the console's Privacy tab plus the documented retention table in the Go docs.

Display rules:

* `zdr: true` → **ZDR** (OpenCode's "0 days": requests are not stored or used for training).
* `zdr: false` with a documented period → **30 days**, **55 days**, and so on.
* `zdr: false` with no published period → **No ZDR**.
* API and docs disagree (`zdr: false` but the docs still list `0 days`, a `training` caveat
  while `training` is false, or the reverse) → the board fails closed: the retention badge reads
  **No ZDR ⚠**, the training badge reads **Yes ⚠**, and the row modal names both claims. The API
  flag wins for the guarantee; the documented period and docs quotes are shown as-is until the
  sources agree.
* `training: true` → **Yes**, with an opt-in note. Go blocks training endpoints by default; a workspace owner must
  enable *Allow paid endpoints that train on request data* before those models work.

Model-specific caveats live in `config/privacy_notes.json` with the source sentence and URL. "No ZDR" is not the
same as training, and a retention period is not a promise about backups, subprocessors or legal compulsion.

## Allowed regions

OpenCode's Regions setting says Europe and United States are always enabled, and that Global also allows Go models
hosted in other regions. The docs [name the exceptions](https://opencode.ai/docs/console/go/#enable-restricted-models):
DeepSeek V4.1 Flash, DeepSeek V4 Pro and LongCat 2.5 need Global. Every other model is available with the default,
so the board shows:

| Flag | Meaning |
| --- | --- |
| 🇺🇸🇪🇺 | Default: Europe & United States. US is shown first because it is the more probable host for most models; the order is not a claim about where any individual request runs. |
| 🌐🇨🇳 | Requires Global under Settings › Privacy. This is a **region gate, not a hosting finding**. LongCat 2.5 is explicitly described as "Hosted in China" in the docs; for the two DeepSeek models the China wording is OpenCode's own `RegionError` vendor wording ("only available hosted in China and requires explicit opt in"), as quoted in a [public issue](https://github.com/anomalyco/opencode/issues/39872). |

This is a **region gate derived from vendor descriptions**, not a per-model hosting disclosure. The Regions setting
itself says it does not change your API endpoint or guarantee data residency, so the flags must not be read as a
promise about storage, processing or legal jurisdiction. Do not treat a flag as a statement about where any
individual request is processed or stored.

`go.limited_regions` is a different signal: it means some *caller* countries are refused (Beam Contributor, Muse
Spark 1.2/1.3, Jev 1.14). It stays as the separate **Limited regions** tag and is never used to place a model in
China — notably, all three Global-gated models have `limited_regions: false`.

The exceptions and their sources live in `config/region_notes.json`. A model not listed there inherits the documented
default. The Region filter uses the same field.

## What is not scored

{{unscored}}

Free promo models are scored for quality but not ranked: with a $0 list price they sit in Free (limited time)
with quality shown and value for reference only. Ranking them against paid models would pretend $0 is comparable
to a sustainable list price, which it is not — free is limited-time, usually training opt-in, and can disappear.

## Freshness and failure

The build fetches four sources and records a status per source:

| Source | Used for |
| --- | --- |
| `opencode.ai/inference/go/v1/models` | catalog, prices, context, capabilities, release dates, privacy flags, monthly limits |
| `opencode.ai/console/go` | estimated requests per 5 hours — replicated from the console page's own client-side formula (per-model token mixes parsed from its JS bundle, priced from the catalog); the server-rendered table is scraped only as fallback and cross-check |
| `models.deggo.fyi/api/models` | Quality (Value and blended price shown for reference only) |
| `opencode.ai/docs/console/go/` | documented retention days |

The catalog fingerprint and the deggo score timestamp are polled hourly; a change in either dispatches a full
refresh. The twice-daily full run stays as a safety net for changes to request estimates and retention docs (the
docs table has no version endpoint to poll).

If both the console formula and the scrape fail or are discarded, the site backfills per-model estimates from the
last good snapshot and shows a banner naming the count. If deggo fails, every model renders unrated and the banner says so. If the
docs table fails, only the ZDR flag is current. If the catalog itself fails, the build fails hard and a
`auto-update-failure` issue is opened automatically — a failed refresh never looks like a fresh one.

The scoring versions are read from deggo's `scoring` metadata at build time and displayed (`Quality v7`,
`Value v3`). They are not hardcoded.

## Changelog

Every refresh diffs the new snapshot against the previous one. Added and removed models, renames, token-price
changes, monthly-allowance changes, free flips, and changes to training, retention, region gates and context windows
become one digest entry on the [changelog page](./changelog.html), newest first, with 90 days of history kept.
When the API flags and the docs disagree, the onset and resolution of the contradiction get their own entries;
open contradictions are listed once as a correction entry — history is never rewritten, so feed entry ids stay
stable.
Request estimates and deggo scores are excluded by design: estimates move with prices and mixes in batches and
score rescales land the same way, so neither would make a trustworthy per-model feed.

The same digest is published as an [Atom feed](./feed.xml), auto-discoverable from every page header.

## Limits

* Prices are USD list prices per 1M tokens, excluding VAT and surcharges.
* Est. requests are OpenCode's estimates for typical usage. Actual usage varies with prompt size, cache hits,
  reasoning effort and routing.
* The monthly limit is a dollar-denominated usage cap, not a request quota.
* Quality is a third-party synthesized score, not an official rating. Used with permission.
* Go Value is our heuristic, not an econometric model and not financial advice.
* Free and limited-time models can disappear without notice.
* OpenCode can change plans, limits, prices and model availability at any time.

Always verify at <https://opencode.ai/console/go> before buying. GoValue is unofficial and not affiliated with
OpenCode, deggo or any model provider.

## Versioning

* Quality: deggo `qualityVersion` at the snapshot time (currently v7).
* Value curve: `0.45` damping, `8` price scale, 0.72/0.18/0.10 Agentic blend, 8 cache reuses — unchanged from EuroInference.
* The board meta shows when OpenCode info was pulled and when deggo last updated its scores.

## Unrated

Some models have no deggo quality score. They are not zero: they appear with an em dash after the rated rows. Sort by
allowance to compare them on the subscription axis alone.
