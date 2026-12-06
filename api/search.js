import { SOURCES } from './_lib/sources.js';

export default async function handler(req, res) {
  const q = String(req.query.q || '').trim().slice(0, 300);
  const source = String(req.query.source || 'openalex');
  const page = Math.max(1, Math.min(50, parseInt(req.query.page, 10) || 1));
  const s = SOURCES[source];
  if (!s) return res.status(400).json({ error: '알 수 없는 소스: ' + source });
  if (!q) return res.status(400).json({ error: '검색어가 비어 있습니다' });
  try {
    const out = await s.run(q, page);
    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    res.status(200).json({ source, page, ...out, items: out.items.filter((x) => x.title) });
  } catch (e) {
    res.status(502).json({ source, error: e.message || String(e) });
  }
}
