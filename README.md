# GoValue

<p align="center"><strong>What your OpenCode Go allowance actually buys.</strong></p>

GoValue is a static, browser-only board of every model included in an <a href="https://opencode.ai/console/go">OpenCode Go</a> subscription. It ranks models by quality per dollar at the published token prices and keeps the subscription mechanics — estimated requests per 5 hours, monthly limits, training and data retention — visible as a separate axis.

Live: **https://nichu42.github.io/govalue/**

> [!WARNING]
> Unofficial. Not affiliated with OpenCode, deggo or any model provider. Prices and limits are estimates, not quotations. Verify on the provider's page before buying. See [METHODOLOGY.md](METHODOLOGY.md).

## What it shows

- All 31 Go chat models with creator, context window, capabilities, open-weights flag and release date.
- **Quality** — deggo Quality v7, used verbatim.
- **Go Value** — `Quality × affordability` over a cache-aware 7:2:1 blend of input, output, cache-read and cache-write prices.
- **Allowance** — estimated requests per 5 hours (Go and Go Plus), monthly USD limit, derived requests per month and cost per request.
- **Privacy** — trains on your data, ZDR, documented retention period, region restrictions and model-specific caveats.
- Decision and embedding models in a separate, unscored table.

## Run locally

Requirements: Node.js 18+ (24 in CI).

```bash
node scripts/update_data.js        # fetch and generate data.js + data.json
node scripts/build_methodology.js  # METHODOLOGY.md -> methodology.html
node scripts/serve.js              # http://localhost:4173
```

`data.js` and `data.json` are committed snapshots so the page loads without any network calls. The browser only filters, sorts and renders.

## Data sources

| Source | Used for | Auth |
| --- | --- | --- |
| [`/inference/go/v1/models`](https://opencode.ai/inference/go/v1/models) | catalog, prices, context, capabilities, `go` flags, monthly limits | none |
| [`/console/go`](https://opencode.ai/console/go#limits) | estimated requests per 5 hours (scraped, the only non-API field) | none |
| [`models.deggo.fyi/api/models`](https://models.deggo.fyi/api/models) | Quality and Value scores | none |
| [`/docs/console/go`](https://opencode.ai/docs/console/go/#privacy) | documented retention days | none |

The Go models endpoint is documented at <https://opencode.ai/docs/console/api/models/> and includes the `go` block (`monthly_usage`, `training`, `zdr`, `limited_regions`). Call it **without** a key: with one, it narrows to that workspace's models.

The console scrape is validated against the API on every build: row count, id set, monthly limits and the Go Plus ÷ Go ratio. A drift guard compares per-request cost with the previous snapshot; if it fails, the build keeps the last good snapshot and sets `UPDATE_STATUS.limits = false`. The UI shows a banner instead of stale numbers presented as fresh.

## Configuration

- `config/plans.json` — plan prices and the 5-hour (20%) / weekly (50%) rules.
- `config/deggo_anchors.json` — Go model id → deggo slug + reasoning variant. Contributor-maintained, sorted A–Z.
- `config/creators.json` — canonical-id prefix → display name, plus per-id overrides.
- `config/privacy_notes.json` — documented privacy caveats with source URLs.

Change a name, slug or label in `config/`. Change a rule in `scripts/update_data.js`. Never hardcode a scoring version: read `scoring.qualityVersion` / `valueVersion` from deggo at build time.

## Structure

```
index.html            dashboard
app.js                filters, sort, table, modal, theme
styles.css            theme tokens (sampled from opencode.ai)
data.js / data.json   generated snapshot
METHODOLOGY.md        formulas, sources, limits
methodology.html      generated from METHODOLOGY.md
credits.html          data-source credits
scripts/update_data.js
scripts/build_methodology.js
scripts/serve.js
config/
.github/workflows/update_data.yml
```

## Deploy

GitHub Pages serves `main` from the repository root. The `Update Go data` workflow runs twice daily and on changes to `config/`, `scripts/` or `METHODOLOGY.md`, regenerates the snapshot and commits it. Each commit to `main` is a Pages deploy; there is no build step at serve time.

## License

AGPL-3.0. Reuses the comparison approach and value heuristic of [EuroInference](https://github.com/nichu42/euroinference), also AGPL-3.0. deggo scores are used with permission and credited on the [credits page](credits.html).
