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
- **Changelog** — new models, removals and condition changes (prices, monthly limits, privacy, region gates) on the [changelog page](changelog.html) and as an [Atom feed](feed.xml), newest first.

## Data sources

| Source | Used for |
| --- | --- |
| [`/inference/go/v1/models`](https://opencode.ai/inference/go/v1/models) | catalog, prices, context, capabilities, release dates, privacy flags, monthly limits |
| [`/console/go`](https://opencode.ai/console/go#limits) | estimated requests per 5 hours (scraped, the only non-API field) |
| [`models.deggo.fyi/api/models`](https://models.deggo.fyi/api/models) | Quality score (Value and blended price kept for reference only) |
| [`/docs/console/go`](https://opencode.ai/docs/console/go/#privacy) | documented retention days |

If a source is stale or unreachable, the board says so instead of showing old numbers as fresh.

## License

Copyright (C) 2026 Nicolai Roediger. The site's code and presentation are licensed under the GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later); see [LICENSE](LICENSE) for the full text. Reuses the comparison approach and value heuristic of [EuroInference](https://github.com/nichu42/euroinference), also AGPL-3.0. deggo scores are used with permission and credited on the [credits page](credits.html).

The committed snapshots (`data.js` / `data.json`) contain factual third-party data — OpenCode catalog prices and limits, deggo scores, documented retention periods — reproduced from public sources or used with permission. Those facts remain subject to their owners' rights and are not themselves re-licensed; see [credits](credits.html) and [LEGAL](LEGAL.md).

This is a private, non-commercial hobby project. No goods or services are offered.
