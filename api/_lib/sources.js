// 논문 검색 소스 어댑터. 모든 결과를 같은 모양으로 정규화한다.
// { id, title, authors[], year, venue, doi, url, pdfUrl, pages, source }

const MAILTO = process.env.CONTACT_EMAIL || 'paper-stack@example.com';
const UA = `PaperStack/1.0 (mailto:${MAILTO})`;
const PER = 20;

const clean = (s = '') =>
  String(s)
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/<\/?(b|i|em|strong|sub|sup|mml:[a-z]+)[^>]*>/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

const https = (u) => (u ? String(u).replace(/^http:\/\//, 'https://') : null);

function pageCount(first, last) {
  const a = parseInt(first, 10), b = parseInt(last, 10);
  return Number.isFinite(a) && Number.isFinite(b) && b >= a && b - a < 2000 ? b - a + 1 : null;
}

async function getJSON(url, headers = {}) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers } });
  if (!r.ok) throw new Error(`${new URL(url).host} 응답 ${r.status}`);
  return r.json();
}

async function getText(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`${new URL(url).host} 응답 ${r.status}`);
  return r.text();
}

// ---------- OpenAlex (2026-02-13부터 API 키 필수, 무료 발급) ----------
async function openalex(q, page) {
  const p = new URLSearchParams({
    search: q, per_page: PER, page,
    select: 'id,doi,display_name,publication_year,authorships,primary_location,best_oa_location,biblio',
  });
  if (process.env.OPENALEX_API_KEY) p.set('api_key', process.env.OPENALEX_API_KEY);
  const d = await getJSON(`https://api.openalex.org/works?${p}`);
  return {
    total: d.meta?.count ?? null,
    items: (d.results || []).map((w) => ({
      id: 'oa:' + String(w.id).split('/').pop(),
      title: clean(w.display_name),
      authors: (w.authorships || []).map((a) => a.author?.display_name).filter(Boolean),
      year: w.publication_year || null,
      venue: w.primary_location?.source?.display_name || '',
      doi: w.doi ? w.doi.replace('https://doi.org/', '') : null,
      url: w.doi || w.primary_location?.landing_page_url || w.id,
      pdfUrl: https(w.best_oa_location?.pdf_url || w.primary_location?.pdf_url),
      pages: pageCount(w.biblio?.first_page, w.biblio?.last_page),
      source: 'openalex',
    })),
  };
}

// ---------- Crossref (키 불필요) ----------
async function crossref(q, page) {
  const p = new URLSearchParams({
    'query.bibliographic': q, rows: PER, offset: (page - 1) * PER, mailto: MAILTO,
    select: 'DOI,title,author,issued,container-title,page,link,URL',
  });
  const d = await getJSON(`https://api.crossref.org/works?${p}`);
  return {
    total: d.message?.['total-results'] ?? null,
    items: (d.message?.items || []).map((w) => {
      const [f, l] = String(w.page || '').split('-');
      const pdf = (w.link || []).find((x) => /pdf/i.test(x['content-type'] || ''));
      return {
        id: 'doi:' + w.DOI,
        title: clean((w.title || [])[0] || '(제목 없음)'),
        authors: (w.author || []).map((a) => [a.given, a.family].filter(Boolean).join(' ') || a.name).filter(Boolean),
        year: w.issued?.['date-parts']?.[0]?.[0] || null,
        venue: clean((w['container-title'] || [])[0] || ''),
        doi: w.DOI,
        url: w.URL || `https://doi.org/${w.DOI}`,
        pdfUrl: https(pdf?.URL),
        pages: pageCount(f, l),
        source: 'crossref',
      };
    }),
  };
}

// ---------- arXiv (키 불필요, Atom XML) ----------
async function arxiv(q, page) {
  const p = new URLSearchParams({ search_query: `all:${q}`, start: (page - 1) * PER, max_results: PER });
  const xml = await getText(`https://export.arxiv.org/api/query?${p}`);
  const total = parseInt((xml.match(/<opensearch:totalResults[^>]*>(\d+)/) || [])[1], 10);
  const entries = xml.split('<entry>').slice(1);
  return {
    total: Number.isFinite(total) ? total : null,
    items: entries.map((e) => {
      const tag = (t) => clean((e.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1] || '');
      const abs = tag('id');
      const aid = abs.split('/abs/').pop();
      return {
        id: 'arxiv:' + aid.replace(/v\d+$/, ''),
        title: tag('title'),
        authors: [...e.matchAll(/<name>([\s\S]*?)<\/name>/g)].map((m) => clean(m[1])),
        year: parseInt(tag('published').slice(0, 4), 10) || null,
        venue: 'arXiv',
        doi: tag('arxiv:doi') || null,
        url: https(abs),
        pdfUrl: `https://arxiv.org/pdf/${aid}`,
        pages: null,
        source: 'arxiv',
      };
    }),
  };
}

// ---------- Semantic Scholar (키 선택) ----------
async function semantic(q, page) {
  const p = new URLSearchParams({
    query: q, limit: PER, offset: (page - 1) * PER,
    fields: 'title,authors,year,venue,externalIds,openAccessPdf,url',
  });
  const h = process.env.S2_API_KEY ? { 'x-api-key': process.env.S2_API_KEY } : {};
  const d = await getJSON(`https://api.semanticscholar.org/graph/v1/paper/search?${p}`, h);
  return {
    total: d.total ?? null,
    items: (d.data || []).map((w) => ({
      id: w.externalIds?.DOI ? 'doi:' + w.externalIds.DOI : 's2:' + w.paperId,
      title: clean(w.title),
      authors: (w.authors || []).map((a) => a.name),
      year: w.year || null,
      venue: w.venue || '',
      doi: w.externalIds?.DOI || null,
      url: w.url,
      pdfUrl: https(w.openAccessPdf?.url) || null,
      pages: null,
      source: 'semantic',
    })),
  };
}

// ---------- DBpia Open API (키 필요: DBPIA_API_KEY) ----------
// 응답 필드 이름은 DBpia Open API v2 명세 기준. 키 발급 후 실제 응답으로 한 번 확인할 것.
async function dbpia(q, page) {
  const key = process.env.DBPIA_API_KEY;
  if (!key) throw new Error('DBpia는 DBPIA_API_KEY 환경변수가 있어야 검색됩니다');
  const p = new URLSearchParams({ key, target: 'se', searchall: q, pagecount: PER, pagenumber: page });
  const xml = await getText(`https://api.dbpia.co.kr/v2/search/search.xml?${p}`);
  const err = (xml.match(/<error[^>]*>[\s\S]*?<message>([\s\S]*?)<\/message>/) || [])[1];
  if (err) throw new Error('DBpia: ' + clean(err));
  const total = parseInt((xml.match(/<totalcount>(\d+)/i) || [])[1], 10);
  const items = xml.split(/<item>/).slice(1).map((e) => {
    const tag = (t) => clean((e.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, 'i')) || [])[1] || '');
    const block = (t) => (e.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, 'i')) || [])[1] || '';
    const yymm = tag('yymm') || clean(block('issue'));
    const link = tag('link_url');
    const nodeId = (link.match(/nodeId=(NODE\d+)/i) || [])[1];
    const [f, l] = tag('pages').split('-');
    return {
      id: nodeId ? 'dbpia:' + nodeId : 'dbpia:' + tag('title').slice(0, 60),
      title: tag('title'),
      authors: [...block('authors').matchAll(/<name>([\s\S]*?)<\/name>/gi)].map((m) => clean(m[1])),
      year: parseInt((yymm.match(/(19|20)\d{2}/) || [])[0], 10) || null,
      venue: clean((block('publication').match(/<name>([\s\S]*?)<\/name>/i) || [])[1] || ''),
      doi: null,
      url: https(link),
      pdfUrl: null, // DBpia 원문은 기관 인증이 필요해서 첫 페이지는 직접 올린 PDF로 만든다
      pages: pageCount(f, l),
      source: 'dbpia',
    };
  });
  return { total: Number.isFinite(total) ? total : null, items };
}

// ---------- Google Scholar (공식 API 없음 → SerpAPI 키가 있을 때만) ----------
async function scholar(q, page) {
  const key = process.env.SERPAPI_KEY;
  if (!key) throw new Error('Google Scholar는 공식 API가 없어 SERPAPI_KEY가 있을 때만 검색됩니다');
  const p = new URLSearchParams({ engine: 'google_scholar', q, start: (page - 1) * 10, num: 10, api_key: key, hl: 'ko' });
  const d = await getJSON(`https://serpapi.com/search.json?${p}`);
  if (d.error) throw new Error('Scholar: ' + d.error);
  return {
    total: d.search_information?.total_results ?? null,
    items: (d.organic_results || []).map((r) => {
      const summary = r.publication_info?.summary || '';
      const [who = '', mid = ''] = summary.split(' - ');
      const pdf = (r.resources || []).find((x) => /pdf/i.test(x.file_format || ''));
      return {
        id: 'gs:' + (r.result_id || r.link),
        title: clean(r.title),
        authors: (r.publication_info?.authors || []).map((a) => a.name).concat(
          r.publication_info?.authors ? [] : who.split(',').map((s) => s.trim()).filter(Boolean)),
        year: parseInt((summary.match(/\b(19|20)\d{2}\b/) || [])[0], 10) || null,
        venue: clean(mid.replace(/,?\s*(19|20)\d{2}\s*$/, '')),
        doi: null,
        url: r.link || null,
        pdfUrl: https(pdf?.link),
        pages: null,
        source: 'scholar',
      };
    }),
  };
}

export const SOURCES = {
  openalex: { label: 'OpenAlex', run: openalex, ready: () => true, note: () => (process.env.OPENALEX_API_KEY ? '' : '키 없음: 하루 검색 몇 번으로 제한') },
  crossref: { label: 'Crossref', run: crossref, ready: () => true, note: () => '' },
  semantic: { label: 'Semantic Scholar', run: semantic, ready: () => true, note: () => '' },
  arxiv: { label: 'arXiv', run: arxiv, ready: () => true, note: () => '' },
  dbpia: { label: 'DBpia', run: dbpia, ready: () => !!process.env.DBPIA_API_KEY, note: () => 'DBPIA_API_KEY 필요' },
  scholar: { label: 'Google Scholar', run: scholar, ready: () => !!process.env.SERPAPI_KEY, note: () => 'SERPAPI_KEY 필요' },
};
