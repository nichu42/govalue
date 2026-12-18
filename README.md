# GoValue

<p align="center"><strong>What your OpenCode Go allowance actually buys.</strong></p>

<p align="center">🌐 Live: <a href="https://govalue.on.deploybase.dev/"><strong>govalue.on.deploybase.dev</strong></a></p>

OpenCode Go puts dozens of AI models behind one monthly subscription — but your allowance stretches **up to 13× further** on some models than others. GoValue shows which models actually give you the best quality for what you pay on **Go**, **Go Plus**, or **Go Teams**, alongside a live Pareto frontier chart, realistic coding-agent token estimates, and clear privacy/region flags.

> [!WARNING]
> Unofficial, best-effort community project — not affiliated with OpenCode, deggo, or any model provider. Provided “as is” without warranty for the accuracy, completeness, or timeliness of the published data. Prices and limits are estimates, not quotations; always verify on [opencode.ai/console/go](https://opencode.ai/console/go) before buying. See [METHODOLOGY.md](METHODOLOGY.md).

## What it shows

- **Go Value** — quality for your real subscription dollar, combining the [deggo quality score](https://models.deggo.fyi/) with deggo's per-task cost and OpenCode's per-model monthly allowance discounts. Updates live when you switch **Go ($10)**, **Go Plus ($40)**, or **Go Teams ($20/seat)**.
- **Pareto frontier** — interactive quality-vs-cost scatter plot below the table (with synced filters and an **On this plan** / **API list price** toggle) showing which models are unbeatable at every budget.
- **Allowance (`Est. tokens / 5h` & `Monthly $`)** — how far each 5-hour window and monthly cap stretch under a realistic coding-agent cache mix (93% cache read, 5% cache write, 1% input, 1% output), computed purely from OpenCode's public API.
- **Model cards** — click any row or Pareto dot for the exact formula, side-by-side plan comparison, full token prices, privacy caveats, API details, and independent benchmark cross-checks (CursorBench, DeepSWE, Epoch ECI) when available.
- **Privacy & Regions** — trains on your data, ZDR / retention days, region restrictions (🇺🇸🇪🇺 default vs 🌐🇨🇳 Global opt-in), with fail-safe warnings if OpenCode's API and docs disagree.
- **Free (limited time) & unscored models** — explicit `$0` promo models and decision/embedding models kept in separate tables so they never skew paid rankings.
- **Changelog** — model additions, removals, price changes, and monthly-limit changes on the [changelog page](changelog.html) and [Atom feed](feed.xml).

## Data sources

| Source | Used for |
| --- | --- |
| [`/inference/go/v1/models`](https://opencode.ai/inference/go/v1/models) | model catalog, token prices, context limits, capabilities, release dates, privacy flags, and monthly USD limits per plan |
| [`models.deggo.fyi/api/models`](https://models.deggo.fyi/api/models) | deggo quality score, task cost, and card-only independent cross-checks (CursorBench, DeepSWE, Epoch ECI) |
| [`/docs/console/go`](https://opencode.ai/docs/console/go/#privacy) | documented data-retention days |

No console page scraping. If a source is unreachable at build time, the board shows a warning banner instead of presenting stale numbers as fresh.

## License

Copyright (C) 2026 Nicolai Roediger. The site's code and presentation are licensed under the GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later); see [LICENSE](LICENSE) for the full text. Reuses the comparison approach and value curve of [EuroInference](https://github.com/nichu42/euroinference), also AGPL-3.0. deggo scores are used with permission and credited on the [credits page](credits.html).

The committed snapshots (`data.js` / `data.json`) contain factual third-party data — OpenCode catalog prices and limits, deggo scores, documented retention periods — reproduced from public sources or used with permission. Those facts remain subject to their owners' rights and are not themselves re-licensed; see [credits](credits.html) and [LEGAL](LEGAL.md).

This is a private, non-commercial hobby project. No goods or services are offered.
