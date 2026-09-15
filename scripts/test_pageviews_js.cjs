const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const rootDir = path.resolve(__dirname, '..');
const script = name => fs.readFileSync(path.join(rootDir, 'assets/js', name), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));

function run(name, document, fetch, locationSearch = '') {
  const location = { href: `https://example.test/stack/${locationSearch}`, search: locationSearch };
  const listeners = {};
  const context = {
    document, fetch, location, history: { pushState() {} },
    window: { setTimeout, clearTimeout, addEventListener(type, fn) { listeners[type] = fn; } },
    AbortController, Intl, URL, URLSearchParams, Map, Set
  };
  vm.runInNewContext(script(name), context, { filename: name });
  return { listeners };
}

function marker(path) { return { dataset: { pagePath: path }, textContent: '조회수 —' }; }

function makePageDocument(markers) {
  return {
    documentElement: { dataset: {} }, body: { dataset: {} },
    querySelector(selector) {
      if (selector === '[data-stack-browser]') return null;
      if (selector === '[data-pageviews-code]') return { dataset: { pageviewsCode: 'example' } };
      return null;
    },
    querySelectorAll(selector) { return selector === '[data-pageview-count][data-page-path]' ? markers : []; }
  };
}

function makeRecord(path, date) {
  const countMarker = { textContent: '조회수 —' };
  const record = {
    dataset: { pagePath: path, publishedAt: date }, countMarker,
    querySelector() { return null; },
    querySelectorAll(selector) { return selector === '[data-pageview-count]' ? [countMarker] : []; },
    prepend() {},
    cloneNode() { return makeRecord(path, date); }
  };
  return record;
}

function makeStackDocument(records) {
  const viewsOption = { disabled: false };
  const sort = {
    value: 'recommended',
    querySelector(selector) { return selector === 'option[value="views"]' ? viewsOption : null; },
    addEventListener(type, fn) { this.listeners[type] = fn; }, listeners: {}
  };
  const toolbar = { hidden: true };
  const status = { textContent: '', classList: { toggle() {} } };
  const grouped = { hidden: false };
  const flat = { hidden: true };
  const flatList = { children: [], replaceChildren(...children) { this.children = children; } };
  const parts = new Map([
    ['[data-stack-toolbar]', toolbar], ['[data-stack-sort]', sort],
    ['[data-stack-sort-status]', status], ['[data-stack-grouped]', grouped],
    ['[data-stack-flat]', flat], ['[data-stack-flat-list]', flatList]
  ]);
  const root = {
    dataset: { pageviewsCode: 'example' }, attrs: {},
    querySelector(selector) { return parts.get(selector) || null; },
    querySelectorAll(selector) { return selector === '[data-stack-record]' ? records : []; },
    setAttribute(key, value) { this.attrs[key] = value; },
    removeAttribute(key) { delete this.attrs[key]; }
  };
  const document = {
    documentElement: { dataset: {} }, body: { dataset: {} },
    querySelector(selector) { return selector === '[data-stack-browser]' ? root : null; },
    createElement() { return { className: '', textContent: '' }; }
  };
  return { document, root, sort, viewsOption, status, grouped, flat, flatList };
}

const response = (status, count) => ({
  status, ok: status >= 200 && status < 300,
  async json() { return { count }; }
});

test('post pageviews format counts, share one request per path, and map 404 to zero', async () => {
  const markers = [marker('/one.html'), marker('/one.html'), marker('/missing.html')];
  const calls = [];
  run('pageviews.js', makePageDocument(markers), async url => {
    calls.push(url);
    return url.includes('missing') ? response(404) : response(200, '1,234');
  });
  await settle();
  assert.equal(calls.length, 2);
  assert.deepEqual(markers.map(item => item.textContent),
    ['조회수 1,234회', '조회수 1,234회', '조회수 0회']);
});

test('Stack refuses views ranking when even one count fails', async () => {
  const records = [makeRecord('/low.html', '2026-01-01'), makeRecord('/high.html', '2026-01-02')];
  const ui = makeStackDocument(records);
  run('stack.js', ui.document, async url =>
    url.includes('high') ? response(503) : response(200, '12'), '?sort=views');
  await settle();
  assert.equal(ui.viewsOption.disabled, true);
  assert.equal(ui.sort.value, 'recommended');
  assert.equal(ui.grouped.hidden, false);
  assert.equal(ui.flat.hidden, true);
  assert.equal(records[0].countMarker.textContent, '조회수 12회');
  assert.equal(records[1].countMarker.textContent, '조회수 —');
  assert.match(ui.status.textContent, /일부 조회수를 불러오지 못해/);
});

test('Stack enables views ranking after full success and sorts descending', async () => {
  const records = [
    makeRecord('/low.html', '2026-03-03'),
    makeRecord('/zero.html', '2026-03-02'),
    makeRecord('/high.html', '2026-03-01')
  ];
  const ui = makeStackDocument(records);
  run('stack.js', ui.document, async url => {
    if (url.includes('zero')) return response(404);
    return response(200, url.includes('high') ? '2,345' : '17');
  }, '?sort=views');
  await settle();
  assert.equal(ui.viewsOption.disabled, false);
  assert.equal(ui.sort.value, 'views');
  assert.equal(ui.grouped.hidden, true);
  assert.equal(ui.flat.hidden, false);
  assert.deepEqual(ui.flatList.children.map(item => item.dataset.pagePath),
    ['/high.html', '/low.html', '/zero.html']);
  assert.deepEqual(ui.flatList.children.map(item => item.countMarker.textContent),
    ['조회수 2,345회', '조회수 17회', '조회수 0회']);
});
