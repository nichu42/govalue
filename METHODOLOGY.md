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

* **Quality** — deggo Quality v7, 0–100, taken verbatim.
* **Go Value** — `Quality × affordability` over a cache-aware blend of the four published token prices.
* **Est. requests / 5h** — OpenCode's own estimate for typical Go usage (Go and Go Plus; Go Teams derived).
* **Monthly limit** — the USD of included usage in `go.monthly_usage`, not a request quota.
* **$ / request** — `monthly limit × 20% ÷ est. requests per 5h`.
* **Trains** — whether requests are used for training, from the model API's `go.training`.
* **Retention** — ZDR status from `go.zdr` plus the documented period where one is published.

## Value

```
blended       = 0.7·cacheRead + 0.2·input + 0.1·output + (0.7/8)·cacheWrite   # USD / 1M tokens
affordability = 1 / (1 + log10(1 + blended·8) · 0.45)
Go Value      = Quality × affordability                                      # 0–100
```

The 7:2:1 weights (cache hit : fresh input : output) are deggo's published blend basis. Cache writes are amortized
over 8 reuses, matching the agentic default in our sibling project EuroInference. `8` and `0.45` are EuroInference's
published heuristic constants, used unchanged: they log-dampen price so a model that is twice as expensive is not
punished twice as hard. They are heuristic scaling, not fitted to demand data.

Worked example, **Claude Haiku 5.5** — input `$0.10`, output `$0.50`, cache read `$0.01`, cache write `$0.125` per
1M tokens, Quality `46.3`:

```
blended       = 0.7×0.01 + 0.2×0.10 + 0.1×0.50 + 0.0875×0.125 = 0.0879
affordability = 1 / (1 + log10(1 + 0.0879×8) × 0.45)           = 0.906
Go Value      = 46.3 × 0.906                                   = 42.0
```

Rules that keep the number honest:

* **Missing write price falls back to the input price.** Missing read price falls back to input. Unknown never
  means free.
* **Tiered write prices use the cheapest tier.** Models such as GPT-6 Luna publish `30m` / `12h` tiers; the short
  session tier is the typical agentic case. All tiers are shown in the model's Pricing tab.
* **Prices exclude VAT and any time multipliers.** Some models charge more at named hours; the multipliers are
  listed in the Pricing tab but do not enter the score.
* **The plan selector never changes Value.** Only the allowance columns move. If a future plan changed the token
  prices, that would be a different offer and would need its own row.

`deggo Value` is shown for reference. It uses deggo's own 7:2:1 blend, which omits cache-write cost; that is why the
two values differ by a few tenths on models with a published write price.

## Quality

Quality is deggo's published `qualityValue` (Quality v7), used verbatim. We do not rebuild it from raw benchmark
sub-scores: that would redistribute a third-party blend we do not own.

Matching is deliberate, not fuzzy:

1. `config/deggo_anchors.json` maps a Go model id to a deggo slug and, where deggo stores reasoning effort as separate
   rows, to the variant used. Example: `glm-5.3 → glm-5-3`, variant `Max`.
2. Fallback: exact clean-id match, then a unique `endsWith` match. Ambiguous matches are rejected.
3. Every row records how it matched (`anchor`, `slug`, `suffix`), and the modal shows the slug and variant.
4. **Unrated is not zero.** A model with no deggo score stays visible with an em dash, sorts last, and can be hidden
   with one checkbox. Nothing is imputed.

Current coverage: 21 of 31 chat models. The unrated ten are Beam Contributor, Hy3, Hy4 preview, Iceman Contributor
Free, LongCat 2.5, MiniMax M4, both Muse Spark Contributor rows, Qwen3.7 Plus and Qwen3.8 Flash. deggo may rate them
later; the next refresh will pick it up.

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

`estRequests5h` is the only value on this site that is scraped rather than fetched from an API. It lives in the
server-rendered table at <https://opencode.ai/console/go#limits>. The scraper reads each row's `data-model` attribute
and its screen-reader cell, then validates the result against the API: row count, id set, monthly limits, and the
Go Plus ÷ Go ratio must all agree. A drift guard compares per-request cost with the previous snapshot; if more than
half the rows move outside 0.5×–2×, the scrape is discarded and the last good snapshot is used.

Go Teams counts are derived: OpenCode publishes request estimates for Go and Go Plus, so Teams requests are scaled
from its monthly allowance. The per-request cost stays consistent across plans, which is the check that the
derivation is sane.

## Privacy

Training and retention come from two vendor sources that we cross-check:

* the model API's `go` block (`training`, `zdr`, `limited_regions`), and
* the console's Privacy tab plus the documented retention table in the Go docs.

Display rules:

* `zdr: true` → **0 days**.
* `zdr: false` with a documented period → **30 days**, **55 days**, and so on.
* `zdr: false` with no published period → **Not ZDR**.
* `training: true` → **Yes**, with an opt-in note. Go blocks training endpoints by default; a workspace owner must
  enable *Allow paid endpoints that train on request data* before those models work.

Model-specific caveats live in `config/privacy_notes.json` with the source sentence and URL. "Not ZDR" is not the
same as training, and a retention period is not a promise about backups, subprocessors or legal compulsion.

## What is not scored

Decision models (Jev 1.14, Gemini Decision 1, GPT-6 Luna Decision) and embedding models (text-embedding-3-small,
Qwen3 Embedding 8B, Gemini Embedding 2) are listed separately. They bill at list price against the same monthly
limit and have no comparable quality score. Forcing them into a chat-value ranking would be meaningless.

## Freshness and failure

The build fetches four sources and records a status per source:

| Source | Used for |
| --- | --- |
| `opencode.ai/inference/go/v1/models` | catalog, prices, context, capabilities, privacy flags, monthly limits |
| `opencode.ai/console/go` | estimated requests per 5 hours |
| `models.deggo.fyi/api/models` | Quality and deggo Value |
| `opencode.ai/docs/console/go/` | documented retention days |

If the console scrape fails, the site keeps the last good snapshot and shows a banner. If deggo fails, every model
renders unrated and the banner says so. If the docs table fails, only the ZDR flag is current. A failed refresh never
looks like a fresh one.

The scoring versions are read from deggo's `scoring` metadata at build time and displayed (`Quality v7`,
`Value v3`). They are not hardcoded.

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
* Value curve: `0.45` damping, `8` price scale, 7:2:1 blend, 8 cache reuses — unchanged from EuroInference.
* Snapshot timestamp is shown in the header meta and the footer.

## Unrated

Some models have no deggo quality score. They are not zero, and they are not hidden by default: they appear with an
em dash after the rated rows. Use **Hide unrated** to remove them, or sort by allowance to compare them on the
subscription axis alone.
