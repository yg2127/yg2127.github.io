/* Display GoatCounter totals on individual posts; Stack pages handle their own batch request. */
(() => {
  if (document.querySelector('[data-stack-browser]')) return;
  const markers = [...document.querySelectorAll('[data-pageview-count][data-page-path]')];
  if (!markers.length) return;

  const configuredRoot = document.querySelector('[data-pageviews-code]');
  const configuredCode = [
    configuredRoot && configuredRoot.dataset.pageviewsCode,
    document.documentElement.dataset.pageviewsCode,
    document.body && document.body.dataset.pageviewsCode
  ].find(value => value && /^[a-z0-9-]+$/i.test(value.trim()));
  const code = configuredCode ? configuredCode.trim() : '';
  if (!code) return;

  const formatter = new Intl.NumberFormat('ko-KR');
  async function fetchCount(path) {
    const endpoint = `https://${code}.goatcounter.com/counter/${encodeURIComponent(path)}.json`;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(endpoint, {
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });
      if (response.status === 404) return 0;
      if (!response.ok) throw new Error(`Pageview request failed: ${response.status}`);
      const payload = await response.json();
      const digits = String(payload.count == null ? '' : payload.count).replace(/[^0-9]/g, '');
      if (!digits) throw new Error('Pageview response has no numeric count');
      const count = Number(digits);
      if (!Number.isSafeInteger(count) || count < 0) throw new Error('Pageview count is invalid');
      return count;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  const byPath = new Map();
  markers.forEach(marker => {
    const path = marker.dataset.pagePath;
    if (!path) return;
    if (!byPath.has(path)) byPath.set(path, []);
    byPath.get(path).push(marker);
  });

  byPath.forEach((pathMarkers, path) => {
    fetchCount(path).then(count => {
      pathMarkers.forEach(marker => { marker.textContent = `조회수 ${formatter.format(count)}회`; });
    }).catch(() => {
      pathMarkers.forEach(marker => { marker.textContent = '조회수 —'; });
    });
  });
})();
