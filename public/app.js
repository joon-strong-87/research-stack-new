{
'use strict';

/* ---------- 유틸 ---------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const hash = (s) => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const rnd = (id, k) => ((hash(id + ':' + k) % 1000) / 1000);
const safeUrl = (u) => (/^https:\/\//.test(u || '') ? u : null);
const authorLine = (a = [], n = 3) => (a.length > n ? a.slice(0, n).join(', ') + ` 외 ${a.length - n}명` : a.join(', '));
const DEFAULT_PAGES = 12;
const SOURCE_LABEL = { openalex: 'OpenAlex', crossref: 'Crossref', semantic: 'Semantic Scholar', arxiv: 'arXiv', dbpia: 'DBpia', scholar: 'Google Scholar', upload: 'PDF', manual: '직접 입력' };

let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 2600);
}

/* ---------- 저장소 (IndexedDB) ---------- */
const store = (() => {
  let dbp;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('paperstack', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('papers', { keyPath: 'id' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction('papers', mode); const s = t.objectStore('papers');
      const out = fn(s); t.oncomplete = () => res(out?.result); t.onerror = () => rej(t.error);
    });
  };
  let mem = null; // IndexedDB가 막힌 환경(시크릿 모드 등)용
  return {
    async all() { try { return (await tx('readonly', (s) => s.getAll())) || []; } catch { mem = mem || []; return mem; } },
    async put(p) { try { await tx('readwrite', (s) => s.put(p)); } catch { mem = mem || []; const i = mem.findIndex((x) => x.id === p.id); i < 0 ? mem.push(p) : (mem[i] = p); } },
    async del(id) { try { await tx('readwrite', (s) => s.delete(id)); } catch { mem = (mem || []).filter((x) => x.id !== id); } },
  };
})();

/* ---------- 상태 ---------- */
let papers = [];         // order 오름차순: 0번이 바닥
let justAdded = null;
let sources = [];
let source = 'openalex';
let lastQuery = '', page = 1, resultsCache = [];

const save = (p) => store.put(p);
const byOrder = () => papers.sort((a, b) => a.order - b.order);
const findDup = (m) => papers.find((p) => p.id === m.id || (m.doi && p.doi && p.doi.toLowerCase() === m.doi.toLowerCase()));

/* ---------- 쌓기 화면 ---------- */
function thickness(p) { const n = p.pages || DEFAULT_PAGES; return Math.round(Math.max(26, Math.min(74, 18 + n * 0.9))); }

function renderStack() {
  byOrder();
  const html = papers.slice().reverse().map((p) => {
    const w = 78 + rnd(p.id, 'w') * 16, x = (rnd(p.id, 'x') - 0.5) * 22, r = (rnd(p.id, 'r') - 0.5) * 1.6;
    const cls = ['slab', p.id === justAdded ? 'new drop' : ''].join(' ');
    return `<button class="${cls}" data-id="${esc(p.id)}" style="--w:${w.toFixed(1)}%;--h:${thickness(p)}px;--x:${x.toFixed(1)}px;--r:${r.toFixed(2)}deg"
      aria-label="${esc(p.title)}, ${p.order + 1}번째">
      <span class="tab">${esc(p.year || '—')}</span><span class="t">${esc(p.title)}</span>${p.pages ? `<span class="pg">${p.pages}쪽</span>` : ''}</button>`;
  }).join('');
  $('#stack').innerHTML = html;
  $('#stackEmpty').hidden = papers.length > 0;
  const sc = $('#stackScroll'); requestAnimationFrame(() => { sc.scrollTop = sc.scrollHeight; });

  const pages = papers.reduce((s, p) => s + (p.pages || DEFAULT_PAGES), 0);
  const mm = papers.reduce((s, p) => s + Math.ceil((p.pages || DEFAULT_PAGES) / 2) * 0.1, 0);
  $('#ruler').textContent = papers.length ? `양면 출력하면 높이 약 ${(mm / 10).toFixed(1)} cm` : '';
  $('#tally').textContent = papers.length ? `${papers.length}편 · ${pages.toLocaleString()}쪽 쌓음` : '아직 쌓은 논문이 없어요';
}

/* ---------- 리스트(갤러리) ---------- */
function coverHTML(p) {
  const state = p.thumbState === 'loading' ? '첫 페이지 가져오는 중…' : p.thumbState === 'fail' ? '원문 PDF를 못 받았어요 · 눌러서 올리기' : '눌러서 PDF 올리기';
  return `<div class="cover ${p.thumbState === 'loading' ? 'shimmer' : ''}"><div class="ct">${esc(p.title)}</div><div class="ca">${esc(authorLine(p.authors, 2))}</div>
    <div class="lines">${'<i></i>'.repeat(7)}</div><div class="state">${state}</div></div>`;
}

function renderGallery() {
  byOrder();
  const f = $('#filter').value.trim().toLowerCase();
  const sort = $('#sort').value;
  let list = papers.filter((p) => !f || [p.title, authorLine(p.authors, 99), p.venue, p.note, p.year].join(' ').toLowerCase().includes(f));
  if (sort === 'top') list = list.slice().reverse();
  if (sort === 'year') list = list.slice().sort((a, b) => (b.year || 0) - (a.year || 0));
  $('#gallery').innerHTML = list.map((p) => `
    <button class="card" data-id="${esc(p.id)}">
      <div class="pg1">${p.thumb ? `<img alt="" loading="lazy" src="${p.thumb}">` : coverHTML(p)}<span class="n">${p.order + 1}층</span></div>
      <span class="cap">${esc(p.title)}</span>
      <span class="sub">${esc([authorLine(p.authors, 1), p.year].filter(Boolean).join(' · '))}</span>
    </button>`).join('');
  $('#galleryEmpty').hidden = list.length > 0 || papers.length === 0;
  if (!papers.length) $('#gallery').innerHTML = '<p class="muted">쌓은 논문의 첫 페이지가 여기에 모입니다.</p>';
}

function render() { renderStack(); renderGallery(); }

/* ---------- PDF 첫 페이지 ---------- */
function pdfReady() {
  if (!window.pdfjsLib) throw new Error('PDF 렌더러(pdf.js)를 불러오지 못했어요');
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  return pdfjsLib;
}

async function firstPage(data) {
  const lib = pdfReady();
  const doc = await lib.getDocument({ data }).promise;
  const pg = await doc.getPage(1);
  const v0 = pg.getViewport({ scale: 1 });
  const vp = pg.getViewport({ scale: 520 / v0.width });
  const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  await pg.render({ canvasContext: ctx, viewport: vp }).promise;
  let meta = {};
  try { meta = (await doc.getMetadata()).info || {}; } catch {}
  const out = { thumb: c.toDataURL('image/jpeg', 0.82), numPages: doc.numPages, metaTitle: meta.Title, metaAuthor: meta.Author };
  doc.destroy();
  return out;
}

async function thumbFromUrl(p) {
  if (!p.pdfUrl) return;
  p.thumbState = 'loading'; p.thumbErr = ''; await save(p); renderGallery();
  try {
    const r = await fetch('/api/pdf?url=' + encodeURIComponent(p.pdfUrl));
    if (!r.ok) { let m = `응답 ${r.status}`; try { m = (await r.json()).error || m; } catch {} throw new Error(m); }
    const out = await firstPage(new Uint8Array(await r.arrayBuffer()));
    p.thumb = out.thumb; p.pages = p.pages || out.numPages; p.thumbState = 'ok';
  } catch (e) {
    p.thumbState = 'fail'; p.thumbErr = e.message;
  }
  await save(p); render();
  if (openId === p.id) fillDetail(p);
}

async function thumbFromFile(p, file) {
  const out = await firstPage(new Uint8Array(await file.arrayBuffer()));
  p.thumb = out.thumb; p.pages = p.pages || out.numPages; p.thumbState = 'ok'; p.thumbErr = '';
  return out;
}

/* ---------- 추가 ---------- */
async function addPaper(meta) {
  const dup = findDup(meta);
  if (dup) { toast(`이미 ${dup.order + 1}층에 있어요`); return null; }
  const top = papers.reduce((m, p) => Math.max(m, p.order), -1);
  const p = {
    id: meta.id || 'local:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    title: meta.title || '(제목 없음)', authors: meta.authors || [], year: meta.year || null, venue: meta.venue || '',
    doi: meta.doi || null, url: meta.url || null, pdfUrl: meta.pdfUrl || null, pages: meta.pages || null,
    source: meta.source || 'manual', order: top + 1, addedAt: Date.now(), readAt: today(), note: '',
    thumb: null, thumbState: meta.pdfUrl ? 'loading' : 'none', thumbErr: '',
  };
  papers.push(p); justAdded = p.id; await save(p);
  render(); showView('stack');
  toast(`${p.order + 1}층에 쌓았어요`);
  setTimeout(() => { if (justAdded === p.id) { justAdded = null; } }, 900);
  if (p.pdfUrl) thumbFromUrl(p);
  return p;
}

async function addFromFiles(files) {
  closeSheets();
  for (const f of files) {
    if (!/pdf$/i.test(f.type) && !/\.pdf$/i.test(f.name)) { toast(`${f.name}: PDF가 아니에요`); continue; }
    try {
      const out = await firstPage(new Uint8Array(await f.arrayBuffer()));
      const t = (out.metaTitle || '').trim();
      const title = t.length > 6 && !/^(microsoft word|untitled|document)/i.test(t) ? t : f.name.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ');
      const p = await addPaper({ title, authors: out.metaAuthor ? out.metaAuthor.split(/[,;]| and /).map((s) => s.trim()).filter(Boolean) : [], pages: out.numPages, source: 'upload' });
      if (p) { p.thumb = out.thumb; p.thumbState = 'ok'; await save(p); render(); }
    } catch (e) { toast(`${f.name}: ${e.message}`); }
  }
}

/* ---------- 검색 ---------- */
const FALLBACK_SOURCES = [
  { id: 'openalex', label: 'OpenAlex', ready: true }, { id: 'crossref', label: 'Crossref', ready: true },
  { id: 'semantic', label: 'Semantic Scholar', ready: true }, { id: 'arxiv', label: 'arXiv', ready: true },
  { id: 'dbpia', label: 'DBpia', ready: false, note: 'DBPIA_API_KEY 필요' }, { id: 'scholar', label: 'Google Scholar', ready: false, note: 'SERPAPI_KEY 필요' },
];

async function loadSources() {
  try { const r = await fetch('/api/sources'); sources = r.ok ? await r.json() : FALLBACK_SOURCES; } catch { sources = FALLBACK_SOURCES; }
  try { const s = localStorage.getItem('ps.source'); if (s && sources.some((x) => x.id === s)) source = s; } catch {}
  renderSources();
}

function renderSources() {
  $('#sources').innerHTML = sources.map((s) =>
    `<button type="button" role="radio" data-src="${esc(s.id)}" aria-checked="${s.id === source}" class="${s.ready ? '' : 'off'}">${esc(s.label)}</button>`).join('');
  const s = sources.find((x) => x.id === source);
  $('#sourceNote').textContent = s && s.note ? (s.ready ? s.note : `${s.label}: ${s.note} (README 참고)`) : '';
}

async function search(more = false) {
  const q = $('#q').value.trim();
  if (!q) return;
  if (!more) { lastQuery = q; page = 1; resultsCache = []; } else page++;
  const box = $('#results');
  const moreBtn = $('#moreBtn'); if (moreBtn) moreBtn.remove();
  if (!more) box.innerHTML = '<p class="muted">찾는 중…</p>';
  try {
    const r = await fetch(`/api/search?source=${encodeURIComponent(source)}&q=${encodeURIComponent(lastQuery)}&page=${page}`);
    const raw = await r.text();
    let d;
    try { d = JSON.parse(raw); } catch { throw new Error(`서버 함수 오류 (HTTP ${r.status}): ${raw.slice(0, 80)} — Vercel의 Functions 로그를 확인하세요`); }
    if (!r.ok || d.error) throw new Error(d.error || `응답 ${r.status}`);
    resultsCache = resultsCache.concat(d.items);
    renderResults(d.total);
  } catch (e) {
    box.innerHTML = `<p class="danger">검색하지 못했어요: ${esc(e.message)}</p>`;
  }
}

function renderResults(total) {
  const box = $('#results');
  if (!resultsCache.length) { box.innerHTML = '<p class="muted">결과가 없어요. 다른 데이터베이스나 영문 키워드로 찾아보세요.</p>'; return; }
  box.innerHTML = (total ? `<p class="muted small">${Number(total).toLocaleString()}건 중 ${resultsCache.length}건</p>` : '') +
    resultsCache.map((m, i) => {
      const dup = findDup(m);
      return `<div class="res"><h3>${esc(m.title)}</h3>
        <button class="primary add" data-i="${i}" ${dup ? 'disabled' : ''}>${dup ? '쌓음' : '쌓기'}</button>
        <div class="m">${esc(authorLine(m.authors))}${m.year ? ' · ' + esc(m.year) : ''}${m.venue ? ' · ' + esc(m.venue) : ''}${m.pdfUrl ? ' · <b>PDF</b>' : ''}</div></div>`;
    }).join('') + (total == null || resultsCache.length < total ? '<button id="moreBtn" class="ghost more">더 보기</button>' : '');
}

/* ---------- 상세 ---------- */
let openId = null;
function fillDetail(p) {
  $('#dPos').textContent = `바닥에서 ${p.order + 1}층 · ${SOURCE_LABEL[p.source] || p.source}`;
  $('#dCover').innerHTML = p.thumb ? `<img alt="첫 페이지" src="${p.thumb}">` : coverHTML(p);
  $('#dTitle').textContent = p.title;
  $('#dAuthors').textContent = authorLine(p.authors, 8);
  $('#dVenue').textContent = [p.venue, p.year].filter(Boolean).join(', ') + (p.thumbState === 'fail' && p.thumbErr ? ` — 첫 페이지 실패: ${p.thumbErr}` : '');
  const links = [];
  const u = safeUrl(p.url); if (u) links.push(`<a href="${esc(u)}" target="_blank" rel="noopener">논문 페이지</a>`);
  const pdf = safeUrl(p.pdfUrl); if (pdf) links.push(`<a href="${esc(pdf)}" target="_blank" rel="noopener">PDF</a>`);
  if (p.doi) links.push(`<a href="https://doi.org/${esc(encodeURI(p.doi))}" target="_blank" rel="noopener">DOI</a>`);
  $('#dLinks').innerHTML = links.join('');
  $('#dRead').value = p.readAt || '';
  $('#dPages').value = p.pages || '';
  $('#dNote').value = p.note || '';
  $('#dRetry').hidden = !p.pdfUrl;
  $('#dDown').disabled = p.order === 0;
  $('#dUp').disabled = p.order === papers.length - 1;
}
function openDetail(id) {
  const p = papers.find((x) => x.id === id); if (!p) return;
  openId = id; fillDetail(p); openSheet('#detail');
}
const cur = () => papers.find((x) => x.id === openId);

async function move(dir) {
  byOrder(); const p = cur(); const i = papers.indexOf(p); const j = i + dir;
  if (j < 0 || j >= papers.length) return;
  const q = papers[j]; [p.order, q.order] = [q.order, p.order];
  await save(p); await save(q); render(); fillDetail(p);
}

async function removeCurrent() {
  const p = cur(); if (!p) return;
  const ok = await ask(`“${p.title.slice(0, 60)}”을(를) 스택에서 뺄까요?`); if (!ok) return;
  papers = papers.filter((x) => x !== p); await store.del(p.id);
  byOrder(); for (const [i, x] of papers.entries()) if (x.order !== i) { x.order = i; await save(x); }
  closeSheets(); render(); toast('뺐어요');
}

/* ---------- 시트/확인창 ---------- */
let lastFocus;
function openSheet(sel) { lastFocus = document.activeElement; const s = $(sel); s.hidden = false; (s.querySelector('.icon') || s).focus({ preventScroll: true }); }
function closeSheets() { document.querySelectorAll('.sheet').forEach((s) => (s.hidden = true)); openId = null; lastFocus?.focus?.({ preventScroll: true }); }
function ask(text) {
  return new Promise((res) => {
    $('#cText').textContent = text; const c = $('#confirm'); c.hidden = false; $('#cNo').focus();
    const done = (v) => { c.hidden = true; $('#cYes').onclick = $('#cNo').onclick = null; res(v); };
    $('#cYes').onclick = () => done(true); $('#cNo').onclick = () => done(false);
  });
}

/* ---------- 화면 전환 ---------- */
function showView(v) {
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.view === v));
  $('#view-stack').hidden = v !== 'stack'; $('#view-list').hidden = v !== 'list';
  if (location.hash !== '#' + v) history.replaceState(null, '', '#' + v);
  if (v === 'stack') { const sc = $('#stackScroll'); sc.scrollTop = sc.scrollHeight; }
}

/* ---------- 이벤트 ---------- */
document.querySelector('.tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) showView(b.dataset.view); });
window.addEventListener('hashchange', () => showView(location.hash === '#list' ? 'list' : 'stack'));
$('#fab').addEventListener('click', () => { openSheet('#searchSheet'); $('#q').focus(); });
document.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeSheets(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#confirm').hidden) closeSheets(); });

$('#stack').addEventListener('click', (e) => { const b = e.target.closest('.slab'); if (b) openDetail(b.dataset.id); });
$('#gallery').addEventListener('click', (e) => { const b = e.target.closest('.card'); if (b) openDetail(b.dataset.id); });
$('#filter').addEventListener('input', renderGallery);
$('#sort').addEventListener('change', renderGallery);

$('#searchForm').addEventListener('submit', (e) => { e.preventDefault(); search(false); });
$('#sources').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  source = b.dataset.src; try { localStorage.setItem('ps.source', source); } catch {}
  renderSources(); if ($('#q').value.trim()) search(false);
});
$('#results').addEventListener('click', (e) => {
  const a = e.target.closest('.add'); if (a) { const m = resultsCache[+a.dataset.i]; addPaper(m).then((p) => { if (p) { a.disabled = true; a.textContent = '쌓음'; } }); return; }
  if (e.target.id === 'moreBtn') search(true);
});
$('#uploadNew').addEventListener('change', (e) => { addFromFiles([...e.target.files]); e.target.value = ''; });
$('#manualBtn').addEventListener('click', () => { closeSheets(); openSheet('#manual'); });
$('#manualForm').addEventListener('submit', async (e) => {
  e.preventDefault(); const f = new FormData(e.target); const url = String(f.get('url') || '').trim();
  const doi = (url.match(/10\.\d{4,9}\/\S+/) || [])[0] || null;
  await addPaper({
    title: String(f.get('title')).trim(), authors: String(f.get('authors') || '').split(',').map((s) => s.trim()).filter(Boolean),
    year: parseInt(f.get('year'), 10) || null, pages: parseInt(f.get('pages'), 10) || null, venue: String(f.get('venue') || '').trim(),
    url: /^https?:\/\//.test(url) ? url : doi ? `https://doi.org/${doi}` : null, doi, source: 'manual',
  });
  e.target.reset(); closeSheets();
});

$('#dTitle').addEventListener('blur', async () => { const p = cur(); const t = $('#dTitle').textContent.trim(); if (p && t && t !== p.title) { p.title = t; await save(p); render(); } });
$('#dTitle').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
$('#dRead').addEventListener('change', async (e) => { const p = cur(); if (p) { p.readAt = e.target.value; await save(p); } });
$('#dPages').addEventListener('change', async (e) => { const p = cur(); if (p) { p.pages = parseInt(e.target.value, 10) || null; await save(p); render(); fillDetail(p); } });
let noteTimer;
$('#dNote').addEventListener('input', (e) => { const p = cur(); if (!p) return; p.note = e.target.value; clearTimeout(noteTimer); noteTimer = setTimeout(() => save(p), 400); });
$('#dUpload').addEventListener('change', async (e) => {
  const p = cur(); const f = e.target.files[0]; e.target.value = ''; if (!p || !f) return;
  try { await thumbFromFile(p, f); await save(p); render(); fillDetail(p); toast('첫 페이지를 만들었어요'); } catch (err) { toast('PDF를 읽지 못했어요: ' + err.message); }
});
$('#dRetry').addEventListener('click', () => { const p = cur(); if (p) { thumbFromUrl(p); fillDetail(p); } });
$('#dDown').addEventListener('click', () => move(-1));
$('#dUp').addEventListener('click', () => move(1));
$('#dDelete').addEventListener('click', removeCurrent);

$('#exportBtn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ app: 'paper-stack', v: 1, exportedAt: new Date().toISOString(), papers: byOrder() }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `paper-stack-${today()}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});
$('#importFile').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const d = JSON.parse(await f.text()); const list = Array.isArray(d) ? d : d.papers; let n = 0;
    for (const p of (list || []).sort((a, b) => a.order - b.order)) {
      if (!p || !p.id || !p.title || findDup(p)) continue;
      p.order = papers.length; p.thumb = /^data:image\/(jpeg|png|webp);base64,/.test(p.thumb || '') ? p.thumb : null;
      if (p.thumbState === 'loading') p.thumbState = 'fail';
      papers.push(p); await save(p); n++;
    }
    render(); toast(`${n}편을 가져왔어요`);
  } catch (err) { toast('가져오지 못했어요: ' + err.message); }
});

// 끌어다 놓기로 PDF 쌓기 (데스크톱)
document.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
document.addEventListener('drop', (e) => { const fs = [...(e.dataTransfer?.files || [])]; if (fs.length) { e.preventDefault(); addFromFiles(fs); } });

/* ---------- 시작 ---------- */
(async () => {
  papers = await store.all();
  byOrder().forEach((p, i) => (p.order = i));
  render();
  showView(location.hash === '#list' ? 'list' : 'stack');
  loadSources();
  for (const p of papers) if (p.thumbState === 'loading') thumbFromUrl(p); // 중간에 끊긴 작업 이어서
})();

}
