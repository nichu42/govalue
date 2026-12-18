#!/usr/bin/env node
// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
'use strict';

// Renders METHODOLOGY.md into methodology.html with the site chrome.
// Deliberately small: headings, paragraphs, lists, tables, code, links, bold.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SOURCE = path.join(ROOT, 'METHODOLOGY.md');
const OUTPUT = path.join(ROOT, 'methodology.html');

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHref(value) {
  const href = String(value).trim();
  if (/^(https?:|mailto:|#|\/|\.)/i.test(href)) return href;
  return '#';
}

function inline(value) {
  let out = escapeHtml(value);
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
    const url = escapeHtml(safeHref(href));
    const external = /^https?:/i.test(url);
    return `<a href="${url}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${label}</a>`;
  });
  return out;
}

function convert(markdown) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const output = [];
  let i = 0;
  let paragraph = [];
  let list = null; // { type: 'ul'|'ol', items: [] }
  let code = null; // { lang, lines: [] }

  const flushParagraph = () => {
    if (!paragraph.length) return;
    output.push(`<p>${inline(paragraph.join(' '))}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    output.push(`<${list.type}>${list.items.map(item => `<li>${inline(item)}</li>`).join('')}</${list.type}>`);
    list = null;
  };
  const flushCode = () => {
    if (!code) return;
    const lang = code.lang ? ` class="language-${escapeHtml(code.lang)}"` : '';
    output.push(`<pre><code${lang}>${escapeHtml(code.lines.join('\n'))}</code></pre>`);
    code = null;
  };

  while (i < lines.length) {
    const line = lines[i];

    if (code) {
      if (line.startsWith('```')) flushCode();
      else code.lines.push(line);
      i += 1;
      continue;
    }

    if (line.startsWith('```')) {
      flushParagraph(); flushList();
      code = { lang: line.slice(3).trim(), lines: [] };
      i += 1;
      continue;
    }

    if (!line.trim()) {
      flushParagraph(); flushList();
      i += 1;
      continue;
    }

    if (line.startsWith('# ')) {
      flushParagraph(); flushList();
      i += 1;
      continue; // title is rendered by the page template
    }

    if (line.startsWith('## ')) {
      flushParagraph(); flushList();
      output.push(`<h2 id="${escapeHtml(slug(line.slice(3)))}">${inline(line.slice(3))}</h2>`);
      i += 1;
      continue;
    }

    if (line.startsWith('### ')) {
      flushParagraph(); flushList();
      output.push(`<h3>${inline(line.slice(4))}</h3>`);
      i += 1;
      continue;
    }

    if (line.trim() === '---') {
      flushParagraph(); flushList();
      output.push('<hr>');
      i += 1;
      continue;
    }

    if (line.startsWith('|')) {
      flushParagraph(); flushList();
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) { rows.push(lines[i]); i += 1; }
      if (rows.length >= 2) {
        const cells = row => row.replace(/^\||\|$/g, '').split('|').map(cell => cell.trim());
        const head = cells(rows[0]);
        const body = rows.slice(2).map(cells);
        output.push(`<table><thead><tr>${head.map(cell => `<th>${inline(cell)}</th>`).join('')}</tr></thead><tbody>${body.map(row => `<tr>${row.map(cell => `<td>${inline(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      }
      continue;
    }

    const ordered = line.match(/^\d+\.\s+(.*)$/);
    if (line.startsWith('- ') || line.startsWith('* ') || ordered) {
      flushParagraph();
      const type = ordered ? 'ol' : 'ul';
      if (!list || list.type !== type) { flushList(); list = { type, items: [] }; }
      list.items.push(ordered ? ordered[1] : line.slice(2));
      i += 1;
      continue;
    }

    if (line.startsWith('> ')) {
      flushParagraph(); flushList();
      output.push(`<blockquote>${inline(line.slice(2))}</blockquote>`);
      i += 1;
      continue;
    }

    // Continuation line of a list item (indented, not a new block).
    if (list && /^\s{2,}\S/.test(line)) {
      list.items[list.items.length - 1] += ' ' + line.trim();
      i += 1;
      continue;
    }

    paragraph.push(line.trim());
    i += 1;
  }

  flushParagraph(); flushList(); flushCode();
  return output.join('\n');
}

function slug(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

// Copy that tracks the catalog comes from data.json. New models or a changed
// score must never leave stale names, counts or example prices in the page.
function fillLiveCopy(source) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data.json'), 'utf8'));
  } catch (err) {
    throw new Error(`data.json is missing or invalid: ${err.message}`);
  }

  const rows = Array.isArray(data.rows) ? data.rows : [];
  const chat = rows.filter(row => row.type === 'chat' && !row.free);
  const freeChat = rows.filter(row => row.type === 'chat' && row.free);
  const rated = row => row.deggo && Number.isFinite(row.deggo.quality);
  const names = (list) => {
    const values = list.map(row => row.name).filter(Boolean);
    if (values.length === 1) return values[0];
    return `${values.slice(0, -1).join(', ')} and ${values[values.length - 1]}`;
  };
  const price = (value) => {
    if (!Number.isFinite(value)) return '—';
    const trimmed = value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
    const [whole, fraction = ''] = trimmed.split('.');
    return `$${whole}.${fraction.padEnd(2, '0')}`;
  };

  let coverage;
  if (!chat.length && !freeChat.length) {
    coverage = 'Coverage is reported on the model board and follows each refresh.';
  } else if (!chat.length) {
    coverage = 'No paid chat models are currently listed.';
  } else {
    const unrated = chat.filter(row => !rated(row));
    coverage = `Current coverage: ${chat.length - unrated.length} of ${chat.length} paid chat models.`;
    if (!unrated.length) coverage += ' All paid chat models are rated.';
    else if (unrated.length === 1) coverage += ` The only unrated paid model is ${names(unrated)}.`;
    else coverage += ` The unrated paid models are ${names(unrated)}.`;
    coverage += ' deggo may rate the rest later; the next refresh will pick it up.';
  }
  if (freeChat.length === 1) coverage += ` One free promo model (${names(freeChat)}) is listed separately with quality shown but no rank.`;
  else if (freeChat.length > 1) coverage += ` ${freeChat.length} free promo models (${names(freeChat)}) are listed separately with quality shown but no rank.`;

  const groups = [];
  const decision = rows.filter(row => row.type === 'decision');
  const embedding = rows.filter(row => row.type === 'embedding');
  if (decision.length) groups.push(`Decision models (${names(decision)})`);
  if (embedding.length) groups.push(`embedding models (${names(embedding)})`);
  const unscored = `${groups.length ? groups.join(' and ') : 'Non-chat models'} are listed separately. They bill at list price against the same monthly limit and have no comparable quality score. Forcing them into a chat-value ranking would be meaningless.`;

  const candidates = chat.filter(row => rated(row) && row.goCostPerTask > 0 && row.allowance && row.allowance.go && row.allowance.go.monthly);
  const example = candidates.find(row => row.id === 'step-5')
    || candidates.sort((a, b) => (b.allowance.go.value || 0) - (a.allowance.go.value || 0))[0];
  let worked = 'No chat model currently has a published deggo quality score and task cost, so there is no worked example yet.';
  if (example) {
    const goPlan = (data.plans || []).find(p => p.id === 'go') || { price: 10 };
    const a = example.allowance.go;
    const p = example.pricing || {};
    const read = Number.isFinite(p.cacheRead) ? p.cacheRead : p.input;
    const write = Number.isFinite(p.cacheWrite) ? p.cacheWrite : p.input;
    const goCPT = Number(example.goCostPerTask).toFixed(3);
    const effCPT = Number(a.effectiveCostPerTask).toFixed(3);
    const affordability = Number(a.affordability).toFixed(3);
    const quality = Number(example.deggo.quality).toFixed(1);
    const val = Number(a.value).toFixed(1);
    const disc = Number(a.discount).toFixed(1).replace(/\.0$/, '');
    const codingBl = Number(example.blended).toFixed(4);
    const mTok5h = (a.estTokens5h / 1e6).toFixed(1);
    worked = [
      `Worked example — **${example.name}** on **Go ($${goPlan.price}/mo)** (deggo quality \`${quality}\`, deggo task cost \`$${goCPT}\`, monthly limit \`$${a.monthly}\` = \`${disc}×\` Go discount):`,
      '',
      '```',
      `realTaskCost     = $${goCPT} × ($${goPlan.price} / $${a.monthly})               = $${effCPT} / task`,
      `affordability    = 1 / (1 + log10(1 + ${effCPT}×8) × 0.45) = ${affordability}`,
      `Go Value (Go)    = ${quality} × ${affordability}                        = ${val}`,
      '```',
      '',
      `And its 5-hour coding-agent token estimate (input \`${price(p.input)}\`, output \`${price(p.output)}\`, cache read \`${price(read)}\`, cache write \`${price(write)}\` per 1M tokens):`,
      '',
      '```',
      `codingTokenPrice = 0.93×R + 0.05×W + 0.01×I + 0.01×O = $${codingBl} / 1M tokens`,
      `Est. tokens / 5h = ($${a.monthly} × 20%) ÷ $${codingBl}       ≈ ${mTok5h}M tokens`,
      '```'
    ].join('\n');
  }

  const filled = source
    .replace(/\{\{coverage\}\}/g, () => coverage)
    .replace(/\{\{unscored\}\}/g, () => unscored)
    .replace(/\{\{worked-example\}\}/g, () => worked);
  if (/\{\{/.test(filled)) throw new Error('Unfilled placeholder in METHODOLOGY.md');
  return filled;
}

const markdown = fillLiveCopy(fs.readFileSync(SOURCE, 'utf8'));
const titleLine = markdown.split('\n').find(line => line.startsWith('# '));
const title = titleLine ? titleLine.slice(2).trim() : 'Methodology';
const body = convert(markdown);

const html = `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} — GoValue</title>
  <meta name="description" content="How GoValue computes quality per dollar, allowance estimates, training and retention for OpenCode Go models.">
  <link rel="canonical" href="https://govalue.on.deploybase.dev/methodology.html">
  <meta name="color-scheme" content="dark light">
  <meta name="theme-color" content="#0c0c0c" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f5f5f5" media="(prefers-color-scheme: light)">
  <meta property="og:title" content="Methodology — GoValue">
  <meta property="og:description" content="How GoValue computes quality per dollar, allowance estimates, training and retention for OpenCode Go models.">
  <meta property="og:type" content="website">
  <meta property="og:url" content="https://govalue.on.deploybase.dev/methodology.html">
  <meta property="og:site_name" content="GoValue">
  <meta property="og:locale" content="en_US">
  <meta property="og:image" content="https://govalue.on.deploybase.dev/og-image.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="GoValue — what your OpenCode Go allowance actually buys">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="Methodology — GoValue">
  <meta name="twitter:description" content="How GoValue computes quality per dollar, allowance estimates, training and retention for OpenCode Go models.">
  <meta name="twitter:image" content="https://govalue.on.deploybase.dev/og-image.png">
  <link rel="icon" href="favicon.svg" type="image/svg+xml">
  <link rel="icon" href="icon-512.png" type="image/png" sizes="512x512">
  <link rel="apple-touch-icon" href="apple-touch-icon.png">
  <link rel="stylesheet" href="styles.css">
  <link rel="alternate" type="application/atom+xml" title="GoValue changelog" href="feed.xml">
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"WebPage","name":"Methodology — GoValue","url":"https://govalue.on.deploybase.dev/methodology.html","description":"How GoValue computes quality per dollar, allowance estimates, training and retention for OpenCode Go models.","isPartOf":{"@type":"WebSite","name":"GoValue","url":"https://govalue.on.deploybase.dev/"}}</script>
</head>
<body>
  <a class="skip-link" href="#content">Skip to content</a>
  <header class="site-header">
    <div class="header-bar">
      <a class="brand" href="./" aria-label="GoValue home">
        <span class="brand-mark" aria-hidden="true">&gt;_</span>
        <span class="brand-name">GoValue</span>
      </a>
      <p class="site-title">What your OpenCode Go allowance actually buys.</p>
      <nav class="site-nav" aria-label="Site">
        <a href="methodology.html" aria-current="page">Methodology</a>
        <a href="changelog.html">Changelog</a>
        <a class="feed-icon" href="feed.xml" aria-label="Changelog feed (Atom)" title="Changelog feed (Atom)"><svg viewBox="0 0 8 8" aria-hidden="true"><circle cx="2" cy="6" r="1.1" fill="currentColor"/><path d="M2 4A2 2 0 0 1 4 6" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/><path d="M2 1.6A4.4 4.4 0 0 1 6.4 6" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg></a>
        <a href="credits.html">Credits</a>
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
    <h1>${escapeHtml(title)}</h1>
    <div class="prose">
${body}
    </div>
  </main>

  <footer class="site-footer">
    <div class="footer-main">
      <p class="footer-brand"><span aria-hidden="true">&gt;_</span> GoValue</p>
      <p>Unofficial. Not affiliated with OpenCode, deggo or any model provider; names and marks belong to their owners. Prices and limits are estimates, not quotations — verify at the source before buying or deploying.</p>
      <p>Go Value combines the deggo quality score with plan-adjusted task cost, and updates with your selected plan. Flags show the documented region gate, not a data-residency guarantee.</p>
      <p>Provided “as is” without warranties beyond mandatory statutory limits. See <a href="methodology.html">Methodology</a> and <a href="privacy.html">Privacy, disclaimer &amp; imprint</a> for sources and assumptions.</p>
      <p>Copyright (C) 2026 <a href="https://nichu42.de" target="_blank" rel="noopener noreferrer">nichu42</a> and contributors. The site and its code are licensed under the <a href="https://github.com/nichu42/govalue/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">GNU Affero General Public License v3.0 or later</a>.</p>
    </div>
    <nav class="footer-links" aria-label="Footer">
      <a href="./">Model board</a>
      <a href="changelog.html">Changelog</a>
      <a href="credits.html">Credits</a>
      <a href="privacy.html#privacy">Privacy</a>
      <a href="privacy.html#imprint">Imprint</a>
      <a href="https://github.com/nichu42/govalue" target="_blank" rel="noopener noreferrer">Source</a>
      <a href="https://github.com/nichu42/govalue/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">AGPL-3.0</a>
    </nav>
  </footer>

  <script src="theme.js"></script>
</body>
</html>
`;

fs.writeFileSync(OUTPUT, html, 'utf8');
console.log(`Wrote ${path.basename(OUTPUT)} (${html.length} bytes).`);
