// 로컬 개발 서버: Vercel 없이 `node dev.js`로 public/ 와 api/ 를 같이 띄운다.
// MOCK=1 이면 외부 API 없이 가짜 검색 결과와 샘플 PDF로 화면만 확인할 수 있다.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const MOCK = !!process.env.MOCK;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.pdf': 'application/pdf', '.png': 'image/png' };

function wrap(res) {
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (o) => { res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(o)); return res; };
  res.send = (b) => { res.end(b); return res; };
  return res;
}

const MOCK_ITEMS = [
  ['Attention Is All You Need', ['Ashish Vaswani', 'Noam Shazeer', 'Niki Parmar', 'Jakob Uszkoreit'], 2017, 'NeurIPS', 15],
  ['Deep Residual Learning for Image Recognition', ['Kaiming He', 'Xiangyu Zhang', 'Shaoqing Ren', 'Jian Sun'], 2016, 'CVPR', 9],
  ['페로브스카이트 태양전지의 안정성 향상 연구', ['김민수', '이지은'], 2023, '한국태양에너지학회 논문집', 11],
  ['BERT: Pre-training of Deep Bidirectional Transformers', ['Jacob Devlin', 'Ming-Wei Chang'], 2019, 'NAACL', 16],
  ['Metasurface optics for imaging', ['Federico Capasso'], 2021, 'Nature Photonics', 38],
  ['RISC-V 기반 저전력 마이크로프로세서 설계', ['박준호'], 2022, '전자공학회논문지', 8],
];

async function api(name, req, res, query) {
  if (MOCK && name === 'search') {
    const p = +query.page || 1;
    return res.json({ source: query.source, page: p, total: 6, items: p > 1 ? [] : MOCK_ITEMS.map(([title, authors, year, venue, pages], i) => ({
      id: `mock:${query.source}:${i}`, title, authors, year, venue, pages, doi: null, url: 'https://example.org/' + i,
      pdfUrl: i % 3 === 2 ? null : 'https://example.org/sample.pdf', source: query.source,
    })) });
  }
  if (MOCK && name === 'pdf') {
    res.setHeader('Content-Type', 'application/pdf');
    return res.end(await fs.readFile(path.join(root, 'test', 'sample.pdf')));
  }
  const mod = await import(path.join(root, 'api', name + '.js'));
  req.query = query;
  return mod.default(req, res);
}

http.createServer(async (req, res) => {
  wrap(res);
  const u = new URL(req.url, 'http://x');
  const query = Object.fromEntries(u.searchParams);
  try {
    if (u.pathname.startsWith('/api/')) return await api(u.pathname.slice(5).replace(/\/$/, ''), req, res, query);
    let f = path.normalize(path.join(root, 'public', u.pathname === '/' ? 'index.html' : u.pathname));
    if (!f.startsWith(path.join(root, 'public'))) return res.status(403).send('no');
    const body = await fs.readFile(f);
    res.setHeader('Content-Type', TYPES[path.extname(f)] || 'application/octet-stream');
    res.end(body);
  } catch (e) {
    if (e.code === 'ENOENT') return res.status(404).send('not found');
    console.error(e); res.status(500).json({ error: e.message });
  }
}).listen(PORT, () => console.log(`논문 스택: http://localhost:${PORT}${MOCK ? '  (MOCK 모드)' : ''}`));
