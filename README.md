# GoValue

<p align="center"><strong>What your OpenCode Go allowance actually buys.</strong></p>

<p align="center">🌐 Live: <a href="https://govalue.on.deploybase.dev/"><strong>govalue.on.deploybase.dev</strong></a></p>

GoValue is a static, browser-only board of every model included in an <a href="https://opencode.ai/console/go">OpenCode Go</a> subscription. It ranks models by quality per dollar at the published token prices and keeps the subscription mechanics — estimated requests per 5 hours, monthly limits, training and data retention — visible as a separate axis.

> [!WARNING]
> Unofficial. Not affiliated with OpenCode, deggo or any model provider. Prices and limits are estimates, not quotations. Verify on the provider's page before buying. See [METHODOLOGY.md](METHODOLOGY.md).

## What it shows

- All Go chat models with creator, context window, capabilities, open-weights flag and release date (release date in the API tab).
- **Quality** — [deggo Quality](https://models.deggo.fyi/) (currently v7), used verbatim.
- **Go Value** — `Quality × affordability` over a cache-aware 0.72/0.18/0.10 blend of cache-read, fresh input, output and amortized cache-write prices (90% input / 10% output, 80% of input cached).
- **Allowance** — estimated requests per 5 hours (Go and Go Plus; Go Teams derived) and monthly USD limit; cost per request is derived in the model's Limits tab.
- **Privacy** — trains on your data, ZDR, documented retention period, region restrictions and model-specific caveats.
- **Region** — a separate flag column and filter for the documented region gate (default Europe & US, or China when Global is required); not a data-residency claim.
- **Free (limited time)** — explicit $0 models in their own section, with quality shown but no rank; excluded from the paid Go Value ranking.
- Decision and embedding models in a separate, unscored table.

## Run locally

Requirements: Node.js 18+ (24 in CI).

```bash
node scripts/update_data.js        # fetch and generate data.js + data.json
node scripts/build_methodology.js  # METHODOLOGY.md -> methodology.html
node scripts/serve.js              # http://localhost:4173
```

Checks (also run `node --test scripts/*.test.js` for the parser unit tests):

```bash
node scripts/validate_config.js    # config schema, no network
node scripts/check_invariants.js   # data.json math vs rows, no network
node scripts/check_freshness.js    # snapshot age vs 36h default
node scripts/check_links.js        # probe source + citation URLs
```

Or just run `./serve.sh` (optionally with a port, e.g. `./serve.sh 4200`). It stops with Ctrl+C and reuses a preview that is already listening.

`data.js` and `data.json` are committed snapshots so the page loads without any network calls. The browser only filters, sorts and renders.

## Data sources

| Source | Used for | Auth |
| --- | --- | --- |
| [`/inference/go/v1/models`](https://opencode.ai/inference/go/v1/models) | catalog, prices, context, capabilities, release dates, `go` flags, monthly limits | none |
| [`/console/go`](https://opencode.ai/console/go#limits) | estimated requests per 5 hours (scraped, the only non-API field) | none |
| [`models.deggo.fyi/api/models`](https://models.deggo.fyi/api/models) | Quality score (Value and blended price kept for reference only) | none |
| [`/docs/console/go`](https://opencode.ai/docs/console/go/#privacy) | documented retention days | none |

The Go models endpoint is documented at <https://opencode.ai/docs/console/api/models/> and includes the `go` block (`monthly_usage`, `training`, `zdr`, `limited_regions`). Call it **without** a key: with one, it narrows to that workspace's models.

The console scrape is validated against the API on every build: row count, id set, monthly limits and the Go Plus ÷ Go ratio. A drift guard compares per-request cost with the previous snapshot. If validation or drift fails, the build backfills the missed estimates per model from the previous snapshot (recombined with fresh monthly limits) and sets `sources.limits = false` plus `limitsStaleIds`. The UI shows a banner instead of stale numbers presented as fresh.

If the catalog fetch itself fails, the build fails hard and the workflow opens (or comments on) an `auto-update-failure` issue automatically.

## Configuration

- `config/plans.json` — plan prices, display labels and the 5-hour (20%) / weekly (50%) rules. The plan switch and region filter render from data, so adding a plan or region needs no HTML change.
- `config/deggo_anchors.json` — Go model id → deggo slug + reasoning variant. Contributor-maintained, sorted A–Z.
- `config/creators.json` — canonical-id prefix → display name, plus per-id overrides.
- `config/privacy_notes.json` — documented privacy caveats with source URLs.
- `config/region_notes.json` — documented Global-region exceptions; everyone else inherits the default.

Change a name, slug or label in `config/`. Change a rule in `scripts/update_data.js`. Never hardcode a scoring version: read `scoring.qualityVersion` / `valueVersion` from deggo at build time.

## Structure

```
index.html            dashboard
app.js                filters, sort, table, modal, theme
styles.css            theme tokens (sampled from opencode.ai)
data.js / data.json   generated snapshot
changelog.json        generated change log (one digest entry per build with changes, 90 days kept)
changelog.html        generated human-readable change log
feed.xml              generated Atom 1.0 feed of the change log
METHODOLOGY.md        formulas, sources, limits
methodology.html      generated from METHODOLOGY.md
LICENSE               canonical license text (single license file, also linked from the site footer)
credits.html          data-source credits
LEGAL.md              permission log, non-commercial status, takedown contacts
scripts/catalog.js        shared catalog fetch + fingerprint
scripts/update_data.js
scripts/changelog.js        snapshot diff + changelog.json/html + feed.xml
scripts/check_updates.js  hourly cheap-change check
scripts/check_invariants.js snapshot math vs rows, no network
scripts/build_methodology.js
scripts/serve.js
serve.sh                  local preview launcher
config/
.github/workflows/update_data.yml
.github/workflows/check_updates.yml
```

## Deploy

Deploybase serves `main` from the repository root (static-html, no build command). The `Check Go model data` workflow polls the catalog fingerprint and the deggo score timestamp hourly and compares them with `catalogHash` / `scoring.deggoUpdatedAt` in `data.json`; when either changes, it dispatches the full `Update Go data` workflow. That full workflow also runs twice daily as a safety net for changes to request estimates and retention docs, and on changes to `config/`, `scripts/`, `METHODOLOGY.md` or the workflow itself. It regenerates `data.js`, `data.json`, `methodology.html`, `changelog.json`, `changelog.html` and `feed.xml` and commits them. Each push to `main` auto-deploys to production; there is no build step at serve time. Each refresh also diffs the new snapshot against the previous one: added/removed/renamed models, token-price, monthly-allowance, free, privacy, region-gate and context changes become one digest entry in `changelog.json` (90 days of history kept), rendered to `changelog.html` and `feed.xml` (Atom 1.0, linked from every page header for auto-discovery, with a feed icon next to Changelog in the top menu). Scraped request estimates and deggo scores are excluded by design — too jittery and too batched for a per-model feed. A hard failure in either workflow opens (or updates) an `auto-update-failure` issue automatically.

## CI

| Workflow | Trigger | What it guards |
| --- | --- | --- |
| `Validate` | every PR | hermetic: syntax, config schema, 33 unit tests (`node --test`), snapshot invariants on the committed data, generated files in sync, `data.js` ≡ `data.json`, no secret values, serve smoke test |
| `Update Go data` | 2× daily, dispatch, config/script pushes | full refresh, then the invariant gate runs *before* commit so a bad snapshot never lands; opens `auto-update-failure` on hard failure, closes it on recovery |
| `Check Go model data` | hourly | catalog/deggo movement dispatch; plus a freshness probe (alerts `data-stale` past 36h, closes on recovery) |
| `Link maintenance` | weekly | probes source endpoints + config citations; opens `broken-link`, closes on recovery |
| Dependabot | weekly | keeps the pinned GitHub Actions current |

All jobs carry `timeout-minutes` so a hung fetch can't burn runner minutes silently.

## License

Copyright (C) 2026 Nicolai Roediger. The site's code and presentation are licensed under the GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later); see [LICENSE](LICENSE) for the full text. Reuses the comparison approach and value heuristic of [EuroInference](https://github.com/nichu42/euroinference), also AGPL-3.0. deggo scores are used with permission and credited on the [credits page](credits.html).

The committed snapshots (`data.js` / `data.json`) contain factual third-party data — OpenCode catalog prices and limits, deggo scores, documented retention periods — reproduced from public sources or used with permission. Those facts remain subject to their owners' rights and are not themselves re-licensed; see [credits](credits.html) and [LEGAL](LEGAL.md).

This is a private, non-commercial hobby project. No goods or services are offered.
