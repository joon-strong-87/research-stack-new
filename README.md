# 논문 스택

읽은 논문을 바닥부터 한 편씩 쌓는 앱.

- **쌓기**: 검색해서 고른 논문이 파란 책상 위에 종이 묶음으로 떨어져 쌓인다. 묶음 두께는 쪽수에 비례하고, 맨 아래가 처음 쌓은 논문이다. 바닥의 자에는 양면 출력했을 때의 실제 높이가 나온다.
- **리스트**: 각 논문 PDF의 첫 페이지를 뽑아 갤러리로 보여준다. 원문 PDF를 못 받으면 PDF를 직접 올려서 첫 페이지를 만들 수 있다.
- 묶음을 누르면 읽은 날, 쪽수, 메모를 적고 층 순서를 바꾸거나 뺄 수 있다.
- PDF 파일을 바로 올리거나(데스크톱은 끌어다 놓기), 서지 정보를 직접 입력해도 쌓인다.

## 검색 데이터베이스

| 소스 | 키 | 비고 |
|---|---|---|
| OpenAlex | `OPENALEX_API_KEY` (무료, openalex.org/settings/api) | 2026-02-13부터 키 필수. 키 없으면 하루 몇 번만 됨 |
| Crossref | 불필요 | `CONTACT_EMAIL`을 넣으면 polite pool로 더 안정적 |
| Semantic Scholar | 선택 `S2_API_KEY` | 키 없으면 요청 제한이 빡빡함 |
| arXiv | 불필요 | 모든 논문에 PDF가 있어 첫 페이지가 거의 항상 나옴 |
| DBpia | `DBPIA_API_KEY` | DBpia Open API 키 신청 필요. 원문은 기관 인증이 필요해서 첫 페이지는 PDF 직접 업로드로 만든다 |
| Google Scholar | `SERPAPI_KEY` | Google Scholar는 공식 API가 없다. SerpAPI(유료, 무료 체험 있음)를 거쳐서만 검색 |

> DBpia 응답 필드(`item/title`, `authors/author/name`, `issue/yymm`, `pages`, `link_url`)는 Open API v2 명세 기준으로 작성했다. 키를 받으면 실제 응답으로 한 번 확인할 것 → `api/_lib/sources.js`의 `dbpia()`.

## 구조

```
public/            정적 프론트엔드 (빌드 없음)
  index.html  style.css  app.js
api/
  search.js        GET /api/search?source=openalex&q=...&page=1
  sources.js       GET /api/sources  (어떤 소스가 켜져 있는지)
  pdf.js           GET /api/pdf?url=...  오픈액세스 PDF 프록시 (출판사 CORS 우회, 30MB 제한)
  _lib/sources.js  소스별 어댑터 → 공통 형태로 정규화
dev.js             로컬 개발 서버
```

저장은 브라우저 IndexedDB(첫 페이지 이미지 포함). 다른 기기로 옮길 땐 리스트 탭 아래 **백업 → JSON 내보내기/가져오기**.
나중에 여러 기기 동기화가 필요하면 `store` 객체(app.js 상단)만 Supabase/Firestore로 바꾸면 된다.

## 실행

```bash
npm run mock    # 외부 API 없이 가짜 결과로 화면 확인 → http://localhost:3000
npm run dev     # 실제 API로 실행 (필요하면 위 환경변수 export)
```

## Vercel 배포

```bash
vercel          # 프레임워크: Other, 빌드 명령 없음
vercel env add OPENALEX_API_KEY
vercel env add CONTACT_EMAIL
# 선택: DBPIA_API_KEY, SERPAPI_KEY, S2_API_KEY
vercel --prod
```
