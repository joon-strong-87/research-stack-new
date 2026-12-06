// 오픈액세스 PDF를 받아 브라우저(pdf.js)에 넘겨주는 프록시.
// 출판사 서버 대부분이 CORS를 막아서 브라우저가 직접 받을 수 없기 때문.

const MAX = 30 * 1024 * 1024;
const PRIVATE = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$|.*\.internal$)/i;

export default async function handler(req, res) {
  let u;
  try {
    u = new URL(String(req.query.url || ''));
  } catch {
    return res.status(400).json({ error: '잘못된 주소' });
  }
  if (u.protocol === 'http:') u.protocol = 'https:';
  if (u.protocol !== 'https:' || PRIVATE.test(u.hostname)) return res.status(400).json({ error: '허용되지 않는 주소' });

  try {
    const r = await fetch(u, {
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 (PaperStack PDF fetcher)', Accept: 'application/pdf,*/*' },
    });
    if (!r.ok) return res.status(502).json({ error: `원문 서버 응답 ${r.status}` });
    const len = parseInt(r.headers.get('content-length') || '0', 10);
    if (len > MAX) return res.status(413).json({ error: 'PDF가 30MB를 넘습니다' });

    const chunks = [];
    let size = 0;
    for await (const c of r.body) {
      size += c.length;
      if (size > MAX) return res.status(413).json({ error: 'PDF가 30MB를 넘습니다' });
      chunks.push(c);
    }
    const buf = Buffer.concat(chunks);
    if (buf.subarray(0, 1024).indexOf('%PDF') === -1) {
      return res.status(415).json({ error: 'PDF가 아니라 웹페이지가 왔습니다 (로그인/인증이 필요한 원문일 수 있음)' });
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 's-maxage=604800');
    res.status(200).send(buf);
  } catch (e) {
    res.status(502).json({ error: e.message || String(e) });
  }
}
