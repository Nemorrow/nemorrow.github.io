const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../assets/js/home.js'), 'utf8');
const cacheKey = 'homepage-usage-v1:/assets/data/codex-usage.json';

function usage(syncedAt, tokens) {
  return { schemaVersion: 1, syncedAt, days: [{ date: '2026-10-10', tokens }] };
}

class Element {
  constructor() {
    this.children = [];
    this.dataset = {};
    this.style = { setProperty() {} };
    this.attributes = {};
    this.listeners = {};
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this.attributes[name] = value; }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  toggleAttribute(name, on) {
    if (on) this.setAttribute(name, '');
    else this.removeAttribute(name);
  }
  getBoundingClientRect() { return { left: 48, top: 80, width: 20, height: 20, bottom: 100 }; }
  addEventListener(type, callback) { (this.listeners[type] ??= []).push(callback); }
  fire(type, event) { for (const callback of this.listeners[type] || []) callback(event); }
}

function homepage({ embedded, cached, response, fail = false }) {
  const section = new Element();
  section.dataset.usageEndpoint = '';
  section.dataset.usageUrl = '/assets/data/codex-usage.json';
  const detail = new Element();
  detail.textContent = '';
  const stats = new Element();
  const calendar = new Element();
  const elements = {
    'usage-initial-data': { textContent: JSON.stringify(embedded) },
    'usage-detail': detail,
    'usage-stats': stats,
    'usage-calendar': calendar
  };
  const storage = new Map(cached ? [[cacheKey, JSON.stringify(cached)]] : []);
  const writes = [];
  const document = Object.assign(new Element(), {
    documentElement: new Element(),
    body: new Element(),
    hidden: false,
    getElementById: id => elements[id] || null,
    querySelector: () => section,
    querySelectorAll: () => [],
    createElement: tag => {
      const el = new Element();
      if (tag === 'button') {
        el.closest = selector => selector === '.usage-day' ? el : null;
        el.focus = () => {
          document.activeElement = el;
          section.fire('focusin', { type: 'focusin', target: el });
        };
      }
      return el;
    }
  });
  vm.runInNewContext(source, {
    document,
    window: { addEventListener() {} },
    innerWidth: 1024,
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => { storage.set(key, value); writes.push(key); }
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    fetch: async () => {
      if (fail) throw new Error('Network unavailable');
      return { ok: true, json: async () => response };
    },
    AbortController,
    setTimeout: () => 1,
    clearTimeout() {},
    setInterval() {}
  });
  return {
    document, section, detail, calendar, writes,
    total: () => stats.children[0].children[1].textContent,
    cache: () => JSON.parse(storage.get(cacheKey)),
    settle: () => new Promise(resolve => setImmediate(resolve))
  };
}

test('a stale fetch preserves newer cached data, its source and its storage', async () => {
  const cached = usage('2026-10-11T02:00:00Z', 50_000_000);
  const page = homepage({
    embedded: usage('2026-10-11T00:00:00Z', 10_000_000),
    cached,
    response: usage('2026-10-11T01:00:00Z', 20_000_000)
  });
  const initialCalendar = page.calendar.children[0];
  assert.equal(page.total(), '50.0M');
  await page.settle();
  assert.equal(page.total(), '50.0M');
  assert.equal(page.section.dataset.source, 'cache');
  assert.equal(page.calendar.children[0], initialCalendar);
  assert.deepEqual(page.cache(), cached);
  assert.equal(page.writes.length, 0);
});

test('a newer fetch updates the calendar and cache', async () => {
  const response = usage('2026-10-11T02:00:00Z', 30_000_000);
  const page = homepage({ embedded: usage('2026-10-11T00:00:00Z', 10_000_000), response });
  const initialCalendar = page.calendar.children[0];
  await page.settle();
  assert.equal(page.total(), '30.0M');
  assert.equal(page.section.dataset.source, 'snapshot');
  assert.notEqual(page.calendar.children[0], initialCalendar);
  assert.deepEqual(page.cache(), response);
});

test('an unchanged day series with a newer timestamp advances cache without redrawing', async () => {
  const response = usage('2026-10-11T02:00:00Z', 10_000_000);
  const page = homepage({ embedded: usage('2026-10-11T00:00:00Z', 10_000_000), response });
  const initialCalendar = page.calendar.children[0];
  await page.settle();
  assert.equal(page.total(), '10.0M');
  assert.equal(page.calendar.children[0], initialCalendar);
  assert.deepEqual(page.cache(), response);
});

test('a network failure preserves the first-visit embedded snapshot', async () => {
  const page = homepage({ embedded: usage('2026-10-11T00:00:00Z', 10_000_000), fail: true });
  const initialCalendar = page.calendar.children[0];
  await page.settle();
  assert.equal(page.total(), '10.0M');
  assert.equal(page.section.dataset.state, 'ready');
  assert.equal(page.section.dataset.source, 'embedded');
  assert.equal(page.detail.textContent, '');
  assert.equal(page.calendar.children[0], initialCalendar);
  assert.equal(page.writes.length, 0);
});

test('the month axis includes the newest month when the range ends in its first partial week', () => {
  const embedded = {
    schemaVersion: 1,
    syncedAt: '2027-01-02T00:00:00Z',
    days: [{ date: '2027-01-01', tokens: 1_350_000_000 }]
  };
  const page = homepage({ embedded, fail: true });
  const [months, grid] = page.calendar.children;
  const lastMonth = months.children.at(-1);
  assert.equal(lastMonth.children[0].textContent, 'Jan');
  assert.equal(lastMonth.className, 'usage-month is-last-week');
  const weekCount = Math.ceil(grid.children.length / 7);
  assert.equal(lastMonth.style.gridColumn, `${weekCount} / ${weekCount + 1}`);
  const last = grid.children.at(-1);
  assert.equal(last.attributes['aria-label'], 'Jan 1 — 1.4B');
  assert.equal(last.dataset.date, '2027-01-01');
  assert.equal(last.tabIndex, 0);
  assert.equal(grid.children.filter(button => button.tabIndex === 0).length, 1);
  assert.equal(grid.children.at(-2).attributes['aria-label'], 'Dec 31 — 0');
});

test('the heatmap highlights only the day described by the tooltip', () => {
  const embedded = usage('2026-10-11T00:00:00Z', 50_000_000);
  const { section, calendar } = homepage({ embedded, fail: true });
  const grid = calendar.children[1];
  const cells = grid.children;
  const active = () => cells.filter(cell => cell.getAttribute('data-inspected') !== null);
  const first = cells[7], second = cells[8], last = cells.at(-1);
  section.fire('pointerover', { type: 'pointerover', target: first, pointerType: 'mouse' });
  assert.deepEqual(active(), [first]);
  section.fire('focusin', { type: 'focusin', target: second });
  assert.deepEqual(active(), [second]);
  section.fire('click', { type: 'click', target: last });
  assert.deepEqual(active(), [last]);
  assert.ok(cells.every(cell => cell.getAttribute('data-in-week') === null));
  section.fire('focusout', { target: last });
  assert.deepEqual(active(), []);
});

test('a refresh keeps the focused date and respects a dismissed tooltip', async () => {
  for (const dismissed of [false, true]) {
    const page = homepage({
      embedded: usage('2026-10-11T00:00:00Z', 10_000_000),
      response: usage('2026-10-11T01:00:00Z', 15_000_000)
    });
    const before = page.calendar.children[1].children.at(-1);
    before.focus();
    if (dismissed) page.document.fire('keydown', { key: 'Escape' });
    await page.settle();
    const after = page.calendar.children[1].children.at(-1);
    assert.notEqual(after, before);
    assert.equal(page.document.activeElement, after);
    assert.equal(after.dataset.date, before.dataset.date);
    assert.equal(after.getAttribute('data-inspected') === null, dismissed);
    const tip = page.document.body.children[0];
    assert.equal(tip.hidden, dismissed);
    if (!dismissed) assert.equal(tip.textContent, 'Oct 10 — 15.0M');
  }
});

test('heatmap arrows follow visible cells and leave browser shortcuts available', () => {
  const embedded = { schemaVersion: 1, days: [{ date: '2026-12-08', tokens: 1 }] };
  const [, grid] = homepage({ embedded, fail: true }).calendar.children;
  const cells = grid.children;
  const last = cells.length - 1; // The last column ends on Tuesday.
  for (const cell of cells) cell.focus = () => grid.fire('focusin', { target: cell });

  function press(from, key, modifiers = {}) {
    const target = cells[from];
    target.focus();
    let handled = false;
    grid.fire('keydown', { target, key, ...modifiers, preventDefault() { handled = true; } });
    return [cells.findIndex(cell => cell.tabIndex === 0), handled];
  }

  assert.deepEqual(press(3, 'ArrowLeft'), [3, true]); // First column
  assert.deepEqual(press(7, 'ArrowUp'), [7, true]); // Sunday
  assert.deepEqual(press(6, 'ArrowDown'), [6, true]); // Saturday
  assert.deepEqual(press(last - 6, 'ArrowRight'), [last - 6, true]); // No Wednesday in final column
  assert.deepEqual(press(last, 'ArrowDown'), [last, true]);
  assert.deepEqual(press(8, 'ArrowRight'), [15, true]);
  assert.deepEqual(press(8, 'ArrowLeft'), [1, true]);
  assert.deepEqual(press(8, 'ArrowDown'), [9, true]);
  assert.deepEqual(press(8, 'ArrowUp'), [7, true]);
  assert.deepEqual(press(8, 'Home'), [0, true]);
  assert.deepEqual(press(8, 'End'), [last, true]);
  for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey']) {
    assert.deepEqual(press(8, 'ArrowLeft', { [modifier]: true }), [8, false]);
  }
});
