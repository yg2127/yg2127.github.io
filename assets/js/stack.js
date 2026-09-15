/* Stack keeps its server-rendered learning path and enhances it with category-wide sorting. */
(() => {
  const root = document.querySelector('[data-stack-browser]');
  if (!root) return;

  const toolbar = root.querySelector('[data-stack-toolbar]');
  const sort = root.querySelector('[data-stack-sort]');
  const status = root.querySelector('[data-stack-sort-status]');
  const grouped = root.querySelector('[data-stack-grouped]');
  const flat = root.querySelector('[data-stack-flat]');
  const flatList = root.querySelector('[data-stack-flat-list]');
  const records = [...root.querySelectorAll('[data-stack-record]')];
  if (!toolbar || !sort || !status || !grouped || !flat || !flatList || !records.length) return;

  const defaultSort = root.dataset.stackDefaultSort === 'chronological' ? 'chronological' : 'recommended';
  const allowedSorts = new Set([defaultSort, 'newest', 'oldest', 'views']);
  const formatter = new Intl.NumberFormat('ko-KR');
  const countByPath = new Map();
  const viewsOption = sort.querySelector('option[value="views"]');
  let viewsReady = false;
  let viewsPartial = false;
  let requestedSort = defaultSort;

  function setStatus(message, announceOnly = false) {
    status.textContent = message;
    status.classList.toggle('sr-only', announceOnly && Boolean(message));
  }

  const configuredCode = [
    root.dataset.pageviewsCode,
    document.documentElement.dataset.pageviewsCode,
    document.body && document.body.dataset.pageviewsCode
  ].find(value => value && /^[a-z0-9-]+$/i.test(value.trim()));
  const pageviewsCode = configuredCode ? configuredCode.trim() : '';

  const timestamp = record => {
    const value = Date.parse(record.dataset.publishedAt || '');
    return Number.isNaN(value) ? 0 : value;
  };

  function setCountText(scope, path, count) {
    scope.querySelectorAll('[data-pageview-count]').forEach(marker => {
      marker.textContent = Number.isFinite(count) ? `조회수 ${formatter.format(count)}회` : '조회수 —';
    });
    if (Number.isFinite(count)) scope.dataset.pageviewsCount = String(count);
    else delete scope.dataset.pageviewsCount;
    if (path) scope.dataset.pagePath = path;
  }

  function addContext(record) {
    const parts = [record.dataset.subcategory, record.dataset.seriesTitle].filter(Boolean);
    if (!parts.length || record.querySelector('.record__context')) return;
    const context = document.createElement('p');
    context.className = 'record__context';
    context.textContent = parts.join(' · ');
    const body = record.querySelector('.record__body');
    if (body) body.prepend(context);
    else record.prepend(context);
  }

  function compareNewest(a, b) {
    return timestamp(b.record) - timestamp(a.record) || a.index - b.index ||
      (a.record.dataset.pagePath || '').localeCompare(b.record.dataset.pagePath || '');
  }

  function compareOldest(a, b) {
    return timestamp(a.record) - timestamp(b.record) || a.index - b.index ||
      (a.record.dataset.pagePath || '').localeCompare(b.record.dataset.pagePath || '');
  }

  function compareViews(a, b) {
    const aCount = countByPath.get(a.record.dataset.pagePath);
    const bCount = countByPath.get(b.record.dataset.pagePath);
    const aAvailable = Number.isFinite(aCount);
    const bAvailable = Number.isFinite(bCount);
    if (aAvailable !== bAvailable) return aAvailable ? -1 : 1;
    if (aAvailable && aCount !== bCount) return bCount - aCount;
    return compareNewest(a, b);
  }

  function render(mode) {
    const effectiveMode = allowedSorts.has(mode) ? mode : defaultSort;
    if (effectiveMode === 'views' && !viewsReady) {
      grouped.hidden = false;
      flat.hidden = true;
      sort.value = defaultSort;
      setStatus(!pageviewsCode ? '조회수 연동 전' : viewsPartial
        ? '일부 조회수를 불러오지 못해 조회수 순으로 정렬할 수 없습니다.'
        : '조회수를 불러온 뒤 정렬할 수 있습니다.');
      return;
    }

    sort.value = effectiveMode;
    if (effectiveMode === defaultSort) {
      grouped.hidden = false;
      flat.hidden = true;
      setStatus(pageviewsCode && !viewsReady ? '조회수를 불러오는 중…' : '', true);
      return;
    }

    const entries = records.map((record, index) => ({ record, index }));
    if (effectiveMode === 'newest') entries.sort(compareNewest);
    else if (effectiveMode === 'oldest') entries.sort(compareOldest);
    else entries.sort(compareViews);

    const clones = entries.map(({ record }) => {
      const clone = record.cloneNode(true);
      addContext(clone);
      const path = record.dataset.pagePath || '';
      setCountText(clone, path, countByPath.get(path));
      return clone;
    });
    flatList.replaceChildren(...clones);
    grouped.hidden = true;
    flat.hidden = false;
    const labels = { newest: defaultSort === 'chronological' ? '최신 글 순' : '최신 순', oldest: defaultSort === 'chronological' ? '오래된 글 순' : '오래된 순', views: '조회수 높은 순' };
    const partialNotice = viewsPartial ? ' · 일부 조회수는 불러오지 못해 —로 표시됩니다.' : '';
    setStatus(`${labels[effectiveMode]} · 글 ${records.length}개${partialNotice}`, !viewsPartial);
  }

  function writeUrl(mode) {
    const url = new URL(location.href);
    if (mode === defaultSort) url.searchParams.delete('sort');
    else url.searchParams.set('sort', mode);
    history.pushState(null, '', url);
  }

  function readUrl() {
    const value = new URLSearchParams(location.search).get('sort') || defaultSort;
    requestedSort = allowedSorts.has(value) ? value : defaultSort;
    render(requestedSort);
  }

  async function fetchCount(path) {
    const endpoint = `https://${pageviewsCode}.goatcounter.com/counter/${encodeURIComponent(path)}.json`;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(endpoint, {
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });
      if (response.status === 404) return { path, count: 0 };
      if (!response.ok) throw new Error(`Pageview request failed: ${response.status}`);
      const payload = await response.json();
      const digits = String(payload.count == null ? '' : payload.count).replace(/[^0-9]/g, '');
      if (!digits) throw new Error('Pageview response has no numeric count');
      const count = Number(digits);
      if (!Number.isSafeInteger(count) || count < 0) throw new Error('Pageview count is invalid');
      return { path, count };
    } finally {
      window.clearTimeout(timeout);
    }
  }

  async function loadCounts() {
    if (!pageviewsCode) {
      if (viewsOption) viewsOption.disabled = true;
      setStatus(requestedSort === 'views' ? '조회수 연동 전' : '');
      return;
    }

    root.setAttribute('aria-busy', 'true');
    const paths = [...new Set(records.map(record => record.dataset.pagePath).filter(Boolean))];
    const results = await Promise.allSettled(paths.map(fetchCount));
    let failures = 0;
    results.forEach(result => {
      if (result.status === 'fulfilled') countByPath.set(result.value.path, result.value.count);
      else failures += 1;
    });

    records.forEach(record => {
      const path = record.dataset.pagePath || '';
      setCountText(record, path, countByPath.get(path));
    });
    // Partial results are displayed per post, but must never drive a ranking.
    viewsReady = paths.length > 0 && failures === 0 && countByPath.size === paths.length;
    viewsPartial = failures > 0;
    if (viewsOption) viewsOption.disabled = !viewsReady;
    root.removeAttribute('aria-busy');

    if (!viewsReady) {
      if (requestedSort === 'views') render('views');
      else if (sort.value !== defaultSort) render(sort.value);
      else setStatus(viewsPartial ? '일부 조회수를 불러오지 못했습니다.' : '조회수를 불러오지 못했습니다.');
    } else if (requestedSort === 'views') render('views');
    else if (sort.value !== defaultSort) render(sort.value);
    else if (viewsPartial) setStatus('일부 조회수를 불러오지 못했습니다.');
    else setStatus('');
  }

  toolbar.hidden = false;
  if (viewsOption) viewsOption.disabled = true;
  sort.addEventListener('change', () => {
    requestedSort = allowedSorts.has(sort.value) ? sort.value : defaultSort;
    writeUrl(requestedSort);
    render(requestedSort);
  });
  window.addEventListener('popstate', readUrl);
  readUrl();
  loadCounts().catch(() => {
    root.removeAttribute('aria-busy');
    if (viewsOption) viewsOption.disabled = true;
    setStatus(requestedSort === 'views' ? '조회수를 불러오지 못해 기본 순서로 표시합니다.' : '조회수를 불러오지 못했습니다.');
  });
})();
