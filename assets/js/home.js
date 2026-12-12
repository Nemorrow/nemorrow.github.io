(() => {
  'use strict';
  const root = document.documentElement;
  const toggle = document.getElementById('theme-toggle');
  const colorScheme = document.querySelector('meta[name="color-scheme"]');
  const themeColor = document.getElementById('home-theme-color');
  const preference = matchMedia('(prefers-color-scheme: dark)');
  let chosen = false;
  try { chosen = ['light', 'dark'].includes(localStorage.getItem('homepage-theme')); } catch (_) {}
  function applyTheme(theme) {
    root.dataset.theme = theme;
    toggle.setAttribute('aria-pressed', String(theme === 'dark'));
    if (colorScheme) colorScheme.content = theme;
    if (themeColor) themeColor.content = getComputedStyle(root).getPropertyValue('--paper').trim();
  }
  if (toggle) {
    let settleTimer;
    applyTheme(root.dataset.theme || (preference.matches ? 'dark' : 'light'));
    toggle.addEventListener('click', () => {
      const theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
      chosen = true;
      root.classList.add('theme-settling');
      applyTheme(theme);
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => root.classList.remove('theme-settling'), 320);
      try { localStorage.setItem('homepage-theme', theme); } catch (_) {}
    });
    preference.addEventListener('change', event => {
      if (!chosen) applyTheme(event.matches ? 'dark' : 'light');
    });
    window.addEventListener('storage', event => {
      if (event.key !== 'homepage-theme' && event.key !== null) return;
      if (event.storageArea !== localStorage) return;
      const stored = localStorage.getItem('homepage-theme');
      chosen = stored === 'light' || stored === 'dark';
      const systemTheme = preference.matches ? 'dark' : 'light';
      applyTheme(chosen ? stored : systemTheme);
    });
    toggle.hidden = false;
  }

  const education = document.getElementById('profile-education');
  if (education) {
    const compactLayout = matchMedia('(max-width: 47.5em)');
    education.open = !compactLayout.matches;
    const summary = education.querySelector('summary');
    // Only the initial layout chooses a default. Keep the reader's choice on rotation.
    let educationChosen = false;
    summary.addEventListener('click', () => {
      educationChosen = true;
      education.classList.add('education-interactive');
    });
    compactLayout.addEventListener('change', event => {
      if (educationChosen) return;
      if (event.matches && education.contains(document.activeElement)) summary.focus({ preventScroll: true });
      education.open = !event.matches;
    });
  }

  document.querySelectorAll('.bibtex-toggle').forEach(trigger => {
    const panel = document.getElementById(trigger.getAttribute('aria-controls'));
    const copy = panel.querySelector('.bibtex-copy');
    const citation = panel.querySelector('code');
    const status = panel.querySelector('.citation-status');
    let resetCopyLabel;
    let copyAttempt = 0;

    function setExpanded(expanded) {
      trigger.setAttribute('aria-expanded', String(expanded));
      if (!expanded && panel.contains(document.activeElement)) trigger.focus({ preventScroll: true });
      panel.inert = !expanded;
      panel.hidden = !expanded;
      ++copyAttempt;
      clearTimeout(resetCopyLabel);
      copy.textContent = 'Copy';
      status.textContent = '';
    }
    function closeOnEscape(event) {
      if (event.key !== 'Escape' || panel.hidden) return;
      event.preventDefault();
      event.stopPropagation();
      setExpanded(false);
    }
    trigger.addEventListener('click', () => setExpanded(panel.hidden));
    trigger.addEventListener('keydown', closeOnEscape);
    panel.addEventListener('keydown', closeOnEscape);

    copy.addEventListener('click', async () => {
      const attempt = ++copyAttempt;
      const previousFocus = document.activeElement;
      clearTimeout(resetCopyLabel);
      status.textContent = '';
      copy.textContent = 'Copy';
      try {
        await navigator.clipboard.writeText(citation.textContent);
        if (attempt !== copyAttempt) return;
        copy.textContent = 'Copied';
        resetCopyLabel = setTimeout(() => { copy.textContent = 'Copy'; }, 2000);
      } catch (_) {
        if (attempt !== copyAttempt || document.activeElement !== previousFocus) return;
        const selection = window.getSelection();
        if (selection) {
          citation.focus({ preventScroll: true });
          selection.selectAllChildren(citation);
        }
        status.textContent = selection?.toString() === citation.textContent
          ? 'Citation selected. Use your device’s Copy command.'
          : 'Select the citation below and use your device’s Copy command.';
      }
    });
    const download = trigger.parentElement.querySelector('.bibtex-download');
    trigger.hidden = false;
    if (document.activeElement === download) trigger.focus({ preventScroll: true });
    download.textContent = 'Download .bib';
    copy.after(download);
  });

  const section = document.querySelector('[data-usage-url]');
  if (!section) return;
  const detail = document.getElementById('usage-detail');
  const tip = document.createElement('div');
  tip.id = 'usage-tooltip'; tip.className = 'usage-tooltip'; tip.hidden = true;
  tip.setAttribute('role', 'tooltip'); document.body.append(tip);
  let tipAnchor = null;
  let leaveTimer;
  let tipX = 0, tipY = 0;
  function hideTip() {
    clearTimeout(leaveTimer);
    tipAnchor?.removeAttribute('data-inspected');
    tip.hidden = true;
    tipAnchor = null;
  }
  function positionTip(cell, follow = false) {
    const box = tip.getBoundingClientRect();
    const x = Math.round(Math.max(8, Math.min(innerWidth - box.width - 8, cell.left + (cell.width - box.width) / 2)));
    const y = Math.round(cell.top >= box.height + 12 ? cell.top - box.height - 8 : cell.bottom + 8);
    // Glide between nearby days. Keyboard focus and distant jumps land immediately.
    tip.toggleAttribute('data-follow', follow && Math.hypot(x - tipX, y - tipY) < 72);
    tip.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    tipX = x; tipY = y;
  }
  const tipSelector = '.usage-day';
  function showFor(event) {
    const anchor = event.target.closest(tipSelector);
    if (!anchor) return;
    clearTimeout(leaveTimer);
    if (anchor === tipAnchor) return;
    const follow = event.type === 'pointerover' && tipAnchor !== null;
    tipAnchor?.removeAttribute('data-inspected');
    tipAnchor = anchor;
    tip.textContent = anchor.getAttribute('aria-label');
    tip.hidden = false;
    anchor.setAttribute('data-inspected', '');
    positionTip(anchor.getBoundingClientRect(), follow);
  }
  section.addEventListener('pointerover', event => { if (event.pointerType !== 'touch') showFor(event); });
  section.addEventListener('pointerout', event => {
    if (event.pointerType === 'touch' || event.target !== tipAnchor) return;
    if (event.relatedTarget?.closest?.(tipSelector)) return;
    // A pointer briefly crosses the gutter on its way to the next square.
    if (event.relatedTarget?.closest?.('.usage-grid')) leaveTimer = setTimeout(hideTip, 75);
    else hideTip();
  });
  section.addEventListener('focusin', showFor);
  section.addEventListener('focusout', event => {
    if (event.target === tipAnchor && !event.relatedTarget?.closest?.(tipSelector)) hideTip();
  });
  section.addEventListener('click', showFor);
  window.addEventListener('scroll', () => {
    if (!tipAnchor) return;
    // Keyboard navigation can scroll a newly focused cell into the viewport.
    const rect = tipAnchor.getBoundingClientRect();
    const viewport = tipAnchor.closest('.usage-scroll')?.getBoundingClientRect();
    if (tipAnchor.matches(':focus-visible') && rect.bottom > 0 && rect.top < innerHeight
        && (!viewport || (rect.right > viewport.left && rect.left < viewport.right))) positionTip(rect);
    else hideTip();
  }, true);
  window.addEventListener('resize', hideTip);
  document.addEventListener('keydown', event => { if (event.key === 'Escape') hideTip(); });
  document.addEventListener('pointerdown', event => {
    if (!event.target.closest(tipSelector)) hideTip();
  });
  const dailyTokens = value => value >= 1000000000
    ? `${(value / 1000000000).toFixed(1)}B`
    : `${(value / 1000000).toFixed(1)}M`;
  function createActivityScale(values) {
    // Keep an exceptional peak from flattening the rest of the visible calendar.
    const positive = values.filter(value => value > 0).sort((a, b) => a - b);
    const uniform = !positive.length || positive[0] === positive[positive.length - 1];
    const thresholds = uniform ? [] : [0.2, 0.4, 0.6, 0.8].map(quantile =>
      positive[Math.ceil(positive.length * quantile) - 1]);
    return value => {
      if (value === undefined) return 'missing';
      if (value === 0) return 'zero';
      if (uniform) return '3';
      return String(1 + thresholds.filter(threshold => value > threshold).length);
    };
  }
  const compact = new Intl.NumberFormat('en-US', { notation: 'compact', minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const iso = value => value.toISOString().slice(0, 10);
  const dayFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });
  const weekInMilliseconds = 7 * 86400000;
  function monthAxis(start, end, weeks) {
    const axis = document.createElement('div');
    axis.className = 'usage-months';
    axis.setAttribute('aria-hidden', 'true');
    const month = new Date(start);
    while (month <= end) {
      const first = Math.floor((month - start) / weekInMilliseconds);
      const name = monthFormat.format(month);
      month.setUTCMonth(month.getUTCMonth() + 1, 1);
      const last = month > end ? weeks : Math.floor((month - start) / weekInMilliseconds);
      // A short fragment at the far left cannot fit its name without touching the next.
      if (last - first < 2 && last !== weeks) continue;
      const range = document.createElement('div');
      range.className = last - first === 1 ? 'usage-month is-last-week' : 'usage-month';
      range.style.gridColumn = `${first + 1} / ${last + 1}`;
      const label = document.createElement('span');
      label.textContent = name;
      range.append(label);
      axis.append(range);
    }
    return axis;
  }
  function render(data) {
    if (data.schemaVersion !== 1 || !Array.isArray(data.days) || !data.days.length) throw Error('No daily data');
    const days = new Map();
    data.days.forEach(day => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day.date) || !Number.isSafeInteger(day.tokens) || day.tokens < 0 || days.has(day.date)) throw Error('Invalid daily data');
      days.set(day.date, day.tokens);
    });
    const dates = [...days.keys()].sort();
    const end = new Date(dates[dates.length - 1] + 'T00:00:00Z');
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - 181);
    start.setUTCDate(start.getUTCDate() - start.getUTCDay());
    const values = [...days.values()];
    const total = values.reduce((sum, value) => sum + value, 0);
    const firstVisibleDay = iso(start);
    const activityLevel = createActivityScale(data.days
      .filter(day => day.date >= firstVisibleDay).map(day => day.tokens));
    const focusedDate = document.activeElement?.dataset.date;
    hideTip();
    const stats = document.getElementById('usage-stats');
    stats.replaceChildren();
    const totals = [[compact.format(total), 'Total tokens'], [compact.format(total / days.size), 'Avg tokens / day']];
    for (const [number, label] of totals) {
      const item = document.createElement('div');
      const value = document.createElement('strong');
      value.textContent = number;
      const caption = document.createElement('span');
      caption.textContent = label;
      item.append(caption, value);
      stats.append(item);
    }
    stats.hidden = false;

    const calendar = document.getElementById('usage-calendar');
    const weeks = Math.floor((end - start) / weekInMilliseconds) + 1;
    const grid = document.createElement('div');
    grid.className = 'usage-grid';
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', 'Daily token activity. Use arrow keys to explore days.');
    const buttons = [];
    let tabStop;
    for (let cursor = new Date(start); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
      const date = iso(cursor);
      const tokens = days.get(date);
      const button = document.createElement('button');
      button.type = 'button';
      button.tabIndex = -1;
      button.className = 'usage-day';
      button.dataset.date = date;
      button.dataset.level = activityLevel(tokens);
      const message = `${dayFormat.format(cursor)} — ${tokens === undefined ? '0' : dailyTokens(tokens)}`;
      button.setAttribute('aria-label', message);
      buttons.push(button);
      grid.append(button);
    }
    grid.addEventListener('focusin', event => {
      tabStop.tabIndex = -1;
      tabStop = event.target;
      tabStop.tabIndex = 0;
    });
    grid.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const index = buttons.indexOf(event.target);
      if (index === -1) return;
      let next;
      switch (event.key) {
        case 'ArrowRight': next = index + 7; break;
        case 'ArrowLeft': next = index - 7; break;
        case 'ArrowDown': next = index % 7 === 6 ? index : index + 1; break;
        case 'ArrowUp': next = index % 7 === 0 ? index : index - 1; break;
        case 'Home': next = 0; break;
        case 'End': next = buttons.length - 1; break;
        default: return;
      }
      event.preventDefault();
      if (next !== index && buttons[next]) buttons[next].focus();
    });
    tabStop = buttons.find(button => button.dataset.date === focusedDate) || buttons[buttons.length - 1];
    tabStop.tabIndex = 0;
    calendar.style.setProperty('--weeks', weeks);
    calendar.replaceChildren(monthAxis(start, end, weeks), grid);
    if (focusedDate) tabStop.focus({ preventScroll: true });
    detail.textContent = '';
    section.dataset.state = 'ready';
  }
  let signature = '';
  let displayedSyncedAt = 0;
  const cacheKey = `homepage-usage-v1:${section.dataset.usageEndpoint || section.dataset.usageUrl}`;
  const initialSnapshots = [];
  try {
    const embedded = JSON.parse(document.getElementById('usage-initial-data').textContent);
    if (embedded) initialSnapshots.push({ data: embedded, source: 'embedded' });
  } catch (_) {}
  try {
    const cached = JSON.parse(localStorage.getItem(cacheKey));
    if (cached) initialSnapshots.push({ data: cached, source: 'cache' });
  } catch (_) {}
  initialSnapshots.sort((a, b) => (Date.parse(b.data.syncedAt) || 0) - (Date.parse(a.data.syncedAt) || 0));
  for (const snapshot of initialSnapshots) {
    try {
      render(snapshot.data);
      signature = JSON.stringify(snapshot.data.days);
      displayedSyncedAt = Date.parse(snapshot.data.syncedAt) || 0;
      section.dataset.source = snapshot.source;
      break;
    } catch (_) { /* Try the other snapshot if this one is invalid. */ }
  }

  async function loadUsage() {
    const endpoint = section.dataset.usageEndpoint;
    const urls = [...new Set([endpoint, section.dataset.usageUrl].filter(Boolean))];
    for (const url of urls) {
      if (endpoint && url !== endpoint && section.dataset.state === 'ready') return;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        let data;
        try {
          const response = await fetch(url, {cache: 'no-store', credentials: 'omit', signal: controller.signal});
          if (!response.ok) throw Error('Usage unavailable');
          data = await response.json();
        } finally { clearTimeout(timer); }
        const nextSyncedAt = Date.parse(data.syncedAt) || 0;
        // A stale deployment or slower request must not replace newer data.
        if (nextSyncedAt < displayedSyncedAt) return;
        const nextSignature = JSON.stringify(data.days);
        if (nextSignature !== signature) { render(data); signature = nextSignature; }
        displayedSyncedAt = nextSyncedAt;
        try { localStorage.setItem(cacheKey, JSON.stringify(data)); } catch (_) {}
        section.dataset.source = endpoint && url === endpoint ? 'endpoint' : 'snapshot';
        return;
      } catch (_) { /* Try the saved snapshot; preserve a rendered calendar on failure. */ }
    }
    if (section.dataset.state !== 'ready') {
      detail.textContent = 'Token usage is currently unavailable. Please check back later.';
      section.dataset.state = 'unavailable';
    }
  }
  loadUsage();
  setInterval(() => { if (!document.hidden) loadUsage(); }, 300000);
})();
