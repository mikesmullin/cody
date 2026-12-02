/** Thin fetch wrappers around cody's local API. */

async function getJson(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body?.error) detail = body.error;
    } catch { /* keep the status line */ }
    throw new Error(detail);
  }
  return res.json();
}

export const api = {
  graph: (rescan = false) => getJson(`/api/graph${rescan ? '?rescan=1' : ''}`),
  meta: () => getJson('/api/meta'),
  source: (file, from, to) => {
    const q = new URLSearchParams({ file });
    if (from) q.set('from', String(from));
    if (to) q.set('to', String(to));
    return getJson(`/api/source?${q}`);
  },
};
