# Legal notes

**Status:** GoValue is a private, non-commercial hobby project. No goods or services are
offered on the site, and no advertising or affiliate links are published there.
Voluntary support buttons shown by GitHub itself (`.github/FUNDING.yml`: GitHub Sponsors,
Ko-fi, Liberapay — same as EuroInference) live outside the site, carry no perks and give
no tax receipt. This file records the legal basis the site relies on. It is not legal advice.

**Last reviewed:** 2026-12-04

## Imprint and contact

See `privacy.html` (Privacy, disclaimer & imprint): name, postal address, email and phone,
responsible person pursuant to § 18(2) MStV, and the note that no data protection
officer has been appointed. Privacy and takedown requests go to `nichu42@42bit.email`
or to `https://github.com/nichu42/govalue/issues`.

## Hosting and data processing

Static hosting by Deploybase. Deploybase receives the usual request metadata as
processor; a data-processing agreement (Art. 28 GDPR) is in place. GoValue itself
operates no backend, account, cookie, advertising, tracking pixel or analytics script.
The only client-side preference is the theme in `localStorage` (`govalue-theme`).
See `privacy.html` for what the host records.

## Data sources

| Source | What is reused | Basis |
| --- | --- | --- |
| `https://opencode.ai/inference/go/v1/models` | Catalog facts: prices, context, capabilities, release dates, `go` flags, monthly limits | Public, documented catalog endpoint, fetched without a key per the vendor's own docs at `https://opencode.ai/docs/console/api/models/` |
| `https://opencode.ai/console/go` | Estimated requests per 5 hours (the only scraped field) | Public page, polite fetch (identifying user agent, hourly fingerprint + twice-daily full refresh, validation + drift guard + stale banner). Reused as short factual values with attribution and a link back. If OpenCode objects or publishes an API for these estimates, this scrape stops. |
| `https://models.deggo.fyi/api/models` | `qualityValue` used verbatim, Value and blended price for reference only | Used with permission from deggo; credited in `credits.html`, `METHODOLOGY.md` and the model detail view. Scores are fetched once per build. If permission is withdrawn, rows render unrated. |
| `https://opencode.ai/docs/console/go/` | Documented retention days | Public docs table, short factual values with attribution. |
| `https://github.com/nichu42/euroinference` | Comparison approach and affordability curve | Same author, AGPL-3.0. |

Facts (prices, limits, dates) are not copyrightable, but the EU database right can
cover systematic extraction. The build therefore uses the documented API wherever one
exists, keeps quoting short, attributes every source, links back, and never presents
stale snapshots as fresh (`sources.*` + banner in `data.json` / `app.js`).

Short quoted passages in `config/privacy_notes.json` and `config/region_notes.json`
carry their source URL. Region flags are a **region gate derived from vendor
descriptions, not a hosting or data-residency finding**; see `METHODOLOGY.md`
(Allowed regions). The China wording for DeepSeek models is OpenCode's own
`RegionError` vendor wording as quoted in a public issue, not an independent finding
by this project.

## Trademark

OpenCode, deggo and model-provider names and marks belong to their owners. The site
is marked `Unofficial. Not affiliated...` in the footer of every page, in `README.md`
and in `METHODOLOGY.md`, and uses no third-party logos except the CC0 Simple Icons
GitHub mark as a link to the source repository. No endorsement is implied.

## License scope

The site's code and presentation are AGPL-3.0-or-later; see `LICENSE` (single
canonical license file, linked from the site footer). Underlying facts and third-party scores in `data.js` / `data.json`
remain subject to their owners' rights (see Credits). Model descriptions from the
public catalog are short functional texts reproduced with attribution; on a justified
objection they are corrected or removed via the takedown contact above.

## Takedowns

Source operators can request correction or removal via GitHub issues or email.
Privacy requests go to the imprint email. There is no obligation to participate in
consumer arbitration proceedings.
