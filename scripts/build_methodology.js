#!/usr/bin/env node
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

const markdown = fs.readFileSync(SOURCE, 'utf8');
let stamp = '';
try {
  const snapshot = JSON.parse(fs.readFileSync(path.join(ROOT, 'data.json'), 'utf8'));
  const date = new Date(snapshot.updatedAt);
  stamp = 'Data pulled ' + date.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC.';
} catch { /* no snapshot yet */ }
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
  <meta name="color-scheme" content="dark light">
  <meta name="theme-color" content="#0c0c0c">
  <link rel="icon" href="favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="styles.css">
</head>
<body>
  <a class="skip-link" href="#content">Skip to content</a>
  <header class="site-header">
    <a class="brand" href="./" aria-label="GoValue home">
      <span class="brand-mark" aria-hidden="true">&gt;_</span>
      <span class="brand-name">GoValue</span>
    </a>
    <nav class="site-nav" aria-label="Site">
      <a href="methodology.html" aria-current="page">Methodology</a>
      <a href="credits.html">Credits</a>
      <a href="https://opencode.ai/console/go" target="_blank" rel="noopener noreferrer">OpenCode Go&nbsp;↗</a>
    </nav>
    <button class="icon-button" id="theme-toggle" type="button" aria-label="Switch theme" title="Switch theme">
      <span class="theme-icon" aria-hidden="true">◐</span>
    </button>
  </header>

  <main class="page" id="content">
    <p class="kicker">GoValue · reference</p>
    <h1>${escapeHtml(title)}</h1>
    <div class="prose">
${body}
    </div>
  </main>

  <footer class="site-footer">
    <div class="footer-main">
      <p class="footer-brand"><span aria-hidden="true">&gt;_</span> GoValue</p>
      <p>Unofficial. Not affiliated with OpenCode, deggo or any model provider. Prices and limits are estimates, not quotations.</p>
      <p id="footer-updated">${escapeHtml(stamp)}</p>
    </div>
    <nav class="footer-links" aria-label="Footer">
      <a href="./">Model board</a>
      <a href="credits.html">Credits</a>
      <a href="privacy.html">Privacy</a>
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
