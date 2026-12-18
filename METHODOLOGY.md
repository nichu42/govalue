# Methodology

**Last reviewed:** 2026-12-18

GoValue is an independent, customer-to-customer guide to the models included in an OpenCode Go subscription. Its goal is
simple: **help you find the models that give you the best real quality for what you actually pay on your plan** —
without vendor hype or black-box request estimates.

## Quick overview: what each column means

* **Go Value** — overall bang-for-your-buck score (`0–100`) for your selected plan (**Go**, **Go Plus**, or **Go
  Teams**). Higher means more quality per real subscription dollar spent. Switching plans updates Go Value and the
  rankings live.
* **Quality** — the [deggo quality score](https://models.deggo.fyi/) (currently v7, `0–100`), used verbatim.
* **Est. tokens / 5h** — roughly how many coding-agent tokens fit into one 5-hour window on your plan, calculated
  directly from OpenCode’s published API prices and monthly limits.
* **Monthly $** — how much list-price API usage your plan covers per month if you use only that model. **This is where
  OpenCode hides its subscription discounts** (from 1.5× up to 20× on Go).
* **Trains** — whether OpenCode says requests may be used for training (`go.training` in the API).
* **Retention** — whether the model offers **ZDR** (Zero Data Retention), a documented retention window (such as
  `30 days`), or **No ZDR**.
* **Region** — which OpenCode Regions setting the model requires: 🇺🇸🇪🇺 works with the default Europe & United States
  setting; 🌐🇨🇳 requires enabling Global. This is a settings gate, not a data-residency guarantee.
* **Pareto frontier** (chart below the table) — plots every rated model’s quality against its real task cost, with no
  ranking formula in between, so you can see which models are unbeatable at your budget.
* **Free (limited time)** — explicit `$0` promo models sit in their own section with quality shown but no rank.

## How OpenCode Go’s allowance actually works

A common surprise for Go subscribers is that **OpenCode’s subscription discounts are not in the API token prices.**
OpenCode charges the same list token prices across Go ($10), Go Plus ($40), Go Teams ($20/seat), and pay-as-you-go.
Instead, it passes bulk discounts on to you as a **higher monthly USD limit** for discounted models.

Every paid model draws from **one shared 0%–100% usage meter**:

* Your **5-hour window** is **20%** of your monthly allowance (starts on your first request).
* Your **weekly cap** is **50%** (resets Monday 00:00 UTC).
* Spending **$1.50** on a model with a **$15** monthly limit uses **10%** of your month. Spending **$6.00** on a model
  with a **$60** limit also uses **10%** of your month.

That means on the **$10 Go plan**:

* A **$15** limit model costs you **$0.67** of your subscription per $1 of list usage (**1.5×** cheaper than list).
* A **$60** limit model costs you **$0.17** per $1 of list usage (**6×** cheaper).
* A **$200** limit model costs you **$0.05** per $1 of list usage (**20×** cheaper).

Because those limits scale differently across plans (for example, Go Plus costs 4× Go, yet some models only get 2× or
3× higher limits; Go Teams adds a flat $5 over Go), **the best-value model can change depending on which plan you have.**

## How Go Value is calculated

Two things break simple "quality ÷ token price" rankings on OpenCode Go:

1. **Token prices ignore how much a model "thinks".** Two models with the exact same per-token price can cost **5×–10×
   different amounts to finish the same task** if one burns far more hidden reasoning tokens or extra tool calls to get
   its score ([Multigrid](https://multigrid.ai/learn/three-axis-evaluation)). Using deggo’s published **cost per task**
   pairs quality and cost from the **exact same benchmark run and reasoning effort**.
2. **List prices ignore your Go discount.** A model with a `$60` or `$200` monthly cap stretches your subscription 4× to
   13× further than an identically priced `$15` model.

Putting both together gives one transparent formula:

```
goTaskCost    = deggoTaskCost × (goListPrice / deggoListPrice)        # usually 1×; 0.5× when Go lists a model at half price
realTaskCost  = goTaskCost × (planPrice / monthlyLimit)               # what one benchmark task actually costs out of your plan
affordability = 1 / (1 + log10(1 + realTaskCost × 8) × 0.45)          # gentle curve so ultra-cheap weak models don't dominate
Go Value      = Quality × affordability                               # 0–100, updated for Go / Go Plus / Go Teams
```

* **Price ratio check:** `goListPrice / deggoListPrice` compares both list prices using the same 7:2:1 mix
  (`0.7·cacheRead + 0.2·input + 0.1·output`). For almost every model this is `1.00`; it only adjusts when OpenCode’s
  list price itself is lower than standard market pricing.
* **Why the gentle cost curve (`8` and `0.45`):** Simply dividing `Quality ÷ cost` makes the cheapest weak model win
  every time. These are the same log-damping constants used by deggo and EuroInference: they reward lower cost smoothly
  without letting a weak model beat a genuinely strong one just by being cheap.

{{worked-example}}

### Honest rules & caveats

* **Free promos are not ranked.** Models with an explicit `$0` list price sit in **Free (limited time)**. Free promos
  can disappear without notice and often require training opt-in, so comparing `$0` against paid models would distort
  the ranking.
* **VAT and peak-hour multipliers are excluded.** If a model has time-of-day surcharges, they are flagged in its
  **Pricing** card tab, not folded into Go Value.
* **What "cost per task" measures:** deggo’s task cost is the average spend across its full benchmark suite (coding,
  terminal work, reasoning, knowledge work and science) — not exclusively long OpenCode editing sessions — and it
  measures cost per *attempted* task rather than per *solved* task. That is why the Pareto chart below puts Quality and
  Cost right next to each other.
* **deggo Value** (deggo’s own token-price score, without plan discounts) is shown inside each model’s **Score** card
  for reference only.

## How to read the Pareto frontier chart

No single ranking formula knows *your* exact needs — whether you want maximum intelligence or maximum mileage. The
**Pareto frontier** chart directly below the table removes the Go Value formula completely and shows the raw trade-off
between **deggo quality** (vertical) and **task cost** (horizontal, log scale):

* **What "Pareto frontier" means:** Named after economist Vilfredo Pareto, it highlights the **unbeatable choices**.
  Each blue dot on the solid line has **no other visible model that is both smarter and cheaper**. Any gray dot below
  or to the right of the line is beaten on both quality and price by at least one model on the line.
* **Shaded top-left box (`↖ Smarter & cheaper`):** Marks the sweet spot — models that are both **smarter than the
  median** and **cheaper than the median** among your currently visible models.
* **Plan toggle (`On this plan` vs. `API list price`):**
  * **On this plan** (default) shows your real subscription cost per task (including Go’s monthly discounts).
  * **API list price** shows unadjusted list cost per task — useful if you use pay-as-you-go overflow balance, or if
    you want to see how much OpenCode’s plan discounts shift models to the left.
* **Filters stay in sync:** The chart has its own synced filter bar right above it. Filter to **No training only** or
  **Zero retention only** and the frontier recalculates immediately for the models you are actually allowed to use.
* **Why the chart and table can highlight different models:** The Pareto line always includes the very cheapest model
  (even if its quality is modest) and the very smartest model (even if it is expensive). The **Go Value** table ranks
  for balanced all-around value in between. Using both together gives you the full picture.

## Quality & independent cross-checks

**Quality** is the published [deggo quality score](https://models.deggo.fyi/) (currently v7), used verbatim. See
[models.deggo.fyi/methodology](https://models.deggo.fyi/methodology) for how deggo computes it; GoValue never invents
or alters scores.

To help you check for single-benchmark bias, when deggo also reports independent external benchmarks —
**CursorBench** (Cursor), **DeepSWE** (Datacurve), or **Epoch ECI** (Epoch AI, CC BY 4.0) — GoValue shows those
verbatim figures inside the model’s **Score** card with direct source links. They are for reference only and do not
enter Go Value because most Go models do not yet have scores on all of those leaderboards.

### How models are matched to deggo

We never fuzzy-guess which benchmark score belongs to which model:

1. Most models are matched explicitly in `config/deggo_anchors.json`, pinned to the exact release (`canonicalId`) and
   reasoning effort variant. If OpenCode silently swaps a model ID to a newer release, the pin fails closed instead of
   showing the old version’s score.
2. When no manual anchor exists yet, automatic matching only accepts exact IDs, exact canonical IDs, or a unique live
   exact-name match with matching context window (and never resurrects archived models).
3. Every model’s **Score** card shows the exact deggo slug, effort variant, and match method.
4. **Unrated is not zero.** Models without a deggo score show `—`, sort below rated models, and still display their
   full token allowance, monthly limit, and privacy info.

{{coverage}}

## Allowance (Est. tokens / 5h)

**Why we don’t copy OpenCode’s "Est. requests / 5h":** OpenCode’s console page estimates requests using a hardcoded
browser table that ignores cache-write costs completely, reuses identical token mixes across unrelated models, and
assumes arbitrary request sizes.

Instead, GoValue calculates **Est. tokens / 5h** directly from OpenCode’s public model API using a realistic 2026
coding-agent token mix backed by published production traces
([Wokey 2026](https://wokey.ai/state-of-ai/2026): 94.8% OpenCode cache hit, ~100:1–200:1 input:output;
[Vartziotis et al., arXiv:2611.20873](https://arxiv.org/abs/2611.20873): 94.8% cache read / 4.9% cache write / 0.36% output;
[Frames, arXiv:2612.25352](https://arxiv.org/abs/2612.25352): 89.9% cache read / 9.3% cache write, where cache writes
made up 54–68% of input spend;
[UW TraceLab](https://tracelab.cs.washington.edu/paper.pdf): 95.7% prefix cache hit):

```
codingTokenPrice = 0.93·cacheRead + 0.05·cacheWrite + 0.01·input + 0.01·output   # USD per 1M coding tokens
Est. tokens / 5h = (monthlyLimit × 20%) ÷ codingTokenPrice × 1,000,000
Est. tokens / mo = Est. tokens / 5h × 5
```

* **Unknown cache prices never mean free:** If a model does not publish a cache-read or cache-write price, we fall back
  to its standard input price.
* **Tiered cache writes** (such as `5m` / `1h` or `30m` / `12h`) use the cheapest short-session tier in the estimate;
  all tiers are listed in the model’s **Pricing** tab.
* Works for **every paid chat model** — including unrated models — with zero page scraping.

## Privacy

Training and data-retention labels cross-check two OpenCode sources:

* the live model API flags (`training`, `zdr`, `limited_regions`), and
* the retention table in the [OpenCode Go docs](https://opencode.ai/docs/console/go/#privacy).

How the badges work:

* **ZDR** (`zdr: true`) — Zero Data Retention (OpenCode’s "0 days": requests are not stored or used for training).
* **30 days / 55 days / etc.** — `zdr: false` with a documented retention period.
* **No ZDR** — `zdr: false` with no published retention period.
* **Warning badges (`Yes ⚠` / `No ZDR ⚠`)** — shown whenever the live API flag and the written docs disagree. GoValue
  always **fails safe** (treating disputed models as training / non-ZDR) and explains both claims in the model’s
  **Privacy** tab until OpenCode’s sources agree.
* **Trains: Yes** — blocked by default on Go; a workspace owner must explicitly enable *Allow paid endpoints that train
  on request data* in Settings › Privacy.

Model-specific caveats are quoted verbatim in each model’s **Privacy** tab with a link to OpenCode’s source page.
"No ZDR" does not automatically mean training, and a retention period is not a guarantee about backups or legal
requests.

## Allowed regions

OpenCode’s Regions setting always enables **Europe & United States**, while **Global** opts into models hosted in
other regions. The [Go docs](https://opencode.ai/docs/console/go/#enable-restricted-models) name the exceptions
(DeepSeek V4.1 Flash, DeepSeek V4 Pro, and LongCat 2.5):

| Flag | Meaning |
| --- | --- |
| 🇺🇸🇪🇺 | Works with the default **Europe & United States** setting. Flag order is display only, not a guarantee of which country handles a request. |
| 🌐🇨🇳 | Requires enabling **Global** under Settings › Privacy. This is a **settings gate, not an independent hosting audit**. LongCat 2.5 is described as "Hosted in China" in OpenCode’s docs; for the two DeepSeek models, the China wording comes from OpenCode’s own `RegionError` message quoted in a [public issue](https://github.com/anomalyco/opencode/issues/39872). |

OpenCode’s Regions setting does not change your API endpoint or guarantee data residency, so do not read these flags as
a legal data-residency promise.

The separate **Region** tag next to a model’s name (`go.limited_regions`) means OpenCode restricts *caller countries*
for that model — it is unrelated to the Global / China opt-in setting.

## What is not scored

{{unscored}}

Free promo models appear in **Free (limited time)** with quality shown and no rank, so temporary `$0` promos never
distort paid value comparisons.

## Data freshness & transparency

GoValue pulls from **three clean public sources** (no console page or JS-bundle scraping):

| Source | Used for |
| --- | --- |
| `opencode.ai/inference/go/v1/models` | model list, token prices, context limits, capabilities, release dates, privacy flags, and monthly USD limits per plan |
| `models.deggo.fyi/api/models` | deggo quality score (v7), task cost, and card-only independent cross-checks (CursorBench, DeepSWE, Epoch ECI) |
| `opencode.ai/docs/console/go/` | documented data-retention days |

We check for OpenCode catalog and deggo updates **every hour**, plus run a full refresh twice a day as a safety net for
retention-doc edits. If a source is unreachable at build time, the board shows a warning banner instead of silently
presenting missing data as current.

## Changelog

Every refresh compares the new catalog against the previous snapshot and logs added/removed models, renames, price
changes, monthly-limit changes, free flips, and privacy/region/context changes on the [Changelog](./changelog.html) and
in the [Atom feed](./feed.xml) (90 days kept). Batch score updates and derived token estimates are excluded so the feed
stays readable.

## Limits & disclaimers

* Prices are USD list prices per 1M tokens, excluding VAT and peak-hour multipliers.
* **Est. tokens / 5h** assumes a fixed 93/5/1/1 coding-agent cache mix. Real usage varies with prompt length, cache
  expiry between pauses, and reasoning effort.
* **Monthly $** is a dollar-denominated usage cap, not a guaranteed request count.
* Quality scores and task costs are third-party measurements from deggo, used with permission.
* Go Value is a sorting aid, not financial advice — check the **Pareto frontier** chart below the table for the raw
  quality-vs-cost trade-off.
* OpenCode can change plans, limits, prices, and included models at any time. Always double-check at
  <https://opencode.ai/console/go> before subscribing.

GoValue is a private, best-effort community project — unofficial and not affiliated with OpenCode, deggo, or any model
provider. All data, scores, and estimates are provided “as is” without warranty for accuracy, completeness, or
timeliness beyond mandatory statutory limits. See [Privacy, disclaimer & imprint](./privacy.html#disclaimer) for the
full disclaimer.

## Versioning

* **Quality:** deggo `qualityVersion` read automatically at build time (currently v7).
* **Go Value curve:** deggo `costPerTask` (scaled to Go list prices) × `planPrice / monthlyLimit`, log-damped with
  `0.45` damping and `8` scale.
* **Coding-agent token mix:** `93%` cache read / `5%` cache write / `1%` fresh input / `1%` output.
* Exact pull timestamps for OpenCode and deggo are shown at the top of the board.

## Unrated

Models without a deggo quality score are not scored zero — they show `—` and sit below rated models. Sort by
**Est. tokens / 5h** or **Monthly $** to compare them on allowance alone.
