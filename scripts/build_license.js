#!/usr/bin/env node
// GoValue – Copyright (C) 2026 nichu42 and contributors – AGPL-3.0-or-later (see LICENSE).
'use strict';

// Renders license.html (site page) + license.md (GitHub-rendered mirror):
// a GitHub-style Permissions/Limitations/Conditions overview plus the
// verbatim text of the LICENSE file. HTML gets the site chrome, Markdown
// links to the canonical LICENSE file so GitHub renders it nicely instead
// of raw HTML. Run: node scripts/build_license.js

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SOURCE = path.join(ROOT, 'LICENSE');
const OUTPUT_HTML = path.join(ROOT, 'license.html');
const OUTPUT_MD = path.join(ROOT, 'license.md');

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const licenseText = fs.readFileSync(SOURCE, 'utf8');

const overview = [
  ['Permissions', 'permit', '✓', [
    'Commercial use',
    'Modification',
    'Distribution',
    'Patent use',
    'Private use'
  ]],
  ['Limitations', 'deny', '✕', [
    'Liability',
    'Warranty'
  ]],
  ['Conditions', 'cond', 'ⓘ', [
    'License and copyright notice',
    'State changes',
    'Disclose source',
    'Network use is distribution',
    'Same license'
  ]]
];

const grid = `<div class="license-grid">${overview.map(([heading, cls, mark, items]) => `
    <div class="license-col">
      <h3>${heading}</h3>
      <ul>${items.map(item => `<li><span class="license-mark ${cls}" aria-hidden="true">${mark}</span>${escapeHtml(item)}</li>`).join('')}</ul>
    </div>`).join('')}
  </div>`;

const html = `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>License — GoValue</title>
  <meta name="description" content="GoValue is free software licensed under the GNU Affero General Public License v3.0 or later. Permissions, conditions, limitations and the full license text.">
  <meta name="color-scheme" content="dark light">
  <meta name="theme-color" content="#0c0c0c">
  <link rel="icon" href="favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="styles.css">
</head>
<body>
  <a class="skip-link" href="#content">Skip to content</a>
  <header class="site-header">
    <div class="header-bar">
    <a class="brand" href="./" aria-label="GoValue home">
      <span class="brand-mark" aria-hidden="true">&gt;_</span>
      <span class="brand-name">GoValue</span>
    </a>
    <p class="site-title">What your Go allowance actually buys.</p>
    <nav class="site-nav" aria-label="Site">
      <a href="methodology.html">Methodology</a>
      <a href="credits.html">Credits</a>
      <a href="https://opencode.ai/console/go" target="_blank" rel="noopener noreferrer">OpenCode Go&nbsp;↗</a>
    </nav>
    <a class="icon-button" href="https://github.com/nichu42/govalue" target="_blank" rel="noopener noreferrer" aria-label="GoValue source on GitHub" title="Source on GitHub">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>
    </a>
    <button class="icon-button" id="theme-toggle" type="button" aria-label="Switch theme" title="Switch theme">
      <span class="theme-icon" aria-hidden="true">☀</span>
    </button>
    </div>
  </header>

  <main class="page" id="content">
    <p class="kicker">GoValue · reference</p>
    <h1>License</h1>
    <div class="prose">
      <p>GoValue — Copyright (C) 2026 <a href="https://nichu42.de" target="_blank" rel="noopener noreferrer">nichu42</a> and contributors — is free software licensed under the <strong>GNU Affero General Public License v3.0 or later</strong>. The overview below is a summary only; the license text underneath is authoritative.</p>
      <h2 id="at-a-glance">At a glance</h2>
${grid}
      <h2 id="full-text">Full text</h2>
      <pre class="license-text"><code>${escapeHtml(licenseText)}</code></pre>
    </div>
  </main>

  <footer class="site-footer">
    <div class="footer-main">
      <p class="footer-brand"><span aria-hidden="true">&gt;_</span> GoValue</p>
      <p>Unofficial. Not affiliated with OpenCode, deggo or any model provider; names and marks belong to their owners. Prices and limits are estimates, not quotations — verify at the source before buying or deploying.</p>
      <p>Go Value is our heuristic over the published token prices; the allowance columns do not affect it. Flags show the documented region gate, not a data-residency guarantee.</p>
      <p>Provided “as is” without warranties beyond mandatory statutory limits. See <a href="methodology.html">Methodology</a> and <a href="privacy.html">Privacy, disclaimer &amp; imprint</a> for sources and assumptions.</p>
      <p>Copyright (C) 2026 <a href="https://nichu42.de" target="_blank" rel="noopener noreferrer">nichu42</a> and contributors. The site and its code are licensed under the <a href="license.html">GNU Affero General Public License v3.0 or later</a>.</p>
    </div>
    <nav class="footer-links" aria-label="Footer">
      <a href="./">Model board</a>
      <a href="methodology.html">Methodology</a>
      <a href="credits.html">Credits</a>
      <a href="privacy.html">Privacy</a>
      <a href="privacy.html">Imprint</a>
      <a href="https://github.com/nichu42/govalue" target="_blank" rel="noopener noreferrer">Source</a>
      <a href="license.html" aria-current="page">AGPL-3.0</a>
    </nav>
  </footer>

  <script src="theme.js"></script>
</body>
</html>
`;

const md = `# License

GoValue — Copyright (C) 2026 nichu42 and contributors — is free software licensed under the
**GNU Affero General Public License v3.0 or later**. The overview below is a summary only;
the license text in [LICENSE](LICENSE) is authoritative.

## At a glance

| Permissions | Limitations | Conditions |
| --- | --- | --- |
| ${overview[0][3].map(item => `✓ ${item}`).join('<br>')} | ${overview[1][3].map(item => `✕ ${item}`).join('<br>')} | ${overview[2][3].map(item => `ⓘ ${item}`).join('<br>')} |

The site's code and presentation are AGPL-3.0-or-later. Underlying facts and third-party
scores (OpenCode catalog prices and limits, deggo scores, documented retention periods)
are reproduced from public sources or used with permission and remain subject to
their owners' rights.

## Full text

See [LICENSE](LICENSE) for the authoritative full text. The site renders the same text
with the overview at [license.html](license.html).
`;

fs.writeFileSync(OUTPUT_HTML, html, 'utf8');
fs.writeFileSync(OUTPUT_MD, md, 'utf8');
console.log(`Wrote ${path.basename(OUTPUT_HTML)} (${html.length} bytes).`);
console.log(`Wrote ${path.basename(OUTPUT_MD)} (${md.length} bytes).`);
