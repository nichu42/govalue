// GoValue – Copyright (C) 2026 Nicolai Roediger – AGPL-3.0-or-later (see LICENSE).
(function () {
  'use strict';
  function apply(theme) {
    document.documentElement.dataset.theme = theme;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = theme === 'light' ? '#f5f5f5' : '#0c0c0c';
    var button = document.getElementById('theme-toggle');
    if (button) {
      button.setAttribute('aria-label', theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme');
      button.title = theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme';
      var icon = button.querySelector('.theme-icon');
      if (icon) icon.textContent = theme === 'light' ? '☾' : '☀';
    }
  }
  var stored = null;
  try { stored = localStorage.getItem('govalue-theme'); } catch (e) { /* private mode */ }
  var systemLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
  apply(stored === 'light' || stored === 'dark' ? stored : (systemLight ? 'light' : 'dark'));
  var toggle = document.getElementById('theme-toggle');
  if (toggle) {
    toggle.addEventListener('click', function () {
      var next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      apply(next);
      try { localStorage.setItem('govalue-theme', next); } catch (e) { /* ignore */ }
    });
  }
})();
