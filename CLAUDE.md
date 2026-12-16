# kone-toolkit (kone.gg 용 Tampermonkey 유틸리티)

사용자는 개발 지식이 적다. 설명은 항상 한국어로, 클릭 순서 중심으로 쉽게 한다.
브라우저 확인·디버깅은 Claude 가 직접 한다 (Claude in Chrome). 사용자에게 F12 작업을 떠넘기지 않는다.
코드 주석과 화면 문구는 모두 한국어로 쓴다.

## 파일 구조

| 파일 | 역할 |
|---|---|
| `kone-toolkit.user.js` | 배포용 본 스크립트. 1부 `Core`(순수 로직, Node 테스트 대상) + 2부 브라우저 코드 |
| `loader.user.js` | 개발용 로더 (**내 PC 전용, `.gitignore` 로 업로드 제외**). `@require file:///C:/Users/{사용자}/Documents/claude/kone/kone-toolkit.user.js` 로 본 스크립트를 불러온다 → 파일 수정 후 kone.gg 에서 F5 만 누르면 반영 |
| `loader.example.user.js` | GitHub 에 올리는 로더 예시 (경로 자리만 `내사용자이름`). 헤더는 본 스크립트와 같아야 함 |
| `README.md` | GitHub 첫 화면 안내 (설치 링크·기능·업데이트 올리는 법) |
| `.gitignore` | `loader.user.js`·로그·OS 임시 파일 제외 |
| `tests/verify.mjs` | 자동 검증 (Base64 도구·자동 해독·오탐 방지, 코드 감지·바로가기 URL, 번역표, 파서, 캐시 TTL, 즐겨찾기, 헤더 교차 대조) |

## GitHub 배포 (2026-12-16)
- 공개 저장소: https://github.com/discord186363i-hash/kone-toolkit (`main` 브랜치). git 작성자 이메일은 GitHub 숨김 주소(`...@users.noreply.github.com`, 저장소 로컬 설정)를 써서 개인 메일이 공개 기록에 남지 않게 한다.
- 설치/자동 업데이트 주소 = `@updateURL`·`@downloadURL` = `https://raw.githubusercontent.com/discord186363i-hash/kone-toolkit/main/kone-toolkit.user.js`.
  **기능을 고쳐 올릴 때는 `@version` 을 반드시 올린다** (안 올리면 Tampermonkey 가 업데이트를 감지하지 못함). verify.mjs 가 헤더 형식을 검사한다.
- 올리는 순서: 검증 2개 통과 → `git add -A` → `git commit -m "..."` → `git push`. git·gh 는 winget 으로 설치됨, `gh auth` 로그인 완료 (PATH 가 갱신되지 않은 셸에서는 Machine/User Path 를 다시 읽어 실행).
- 업로드 금지: `loader.user.js`(개인 경로, `.gitignore`). verify.mjs 가 업로드 대상 파일에 `C:\Users\{사용자}` 형태의 실제 경로·Gmail 주소가 없는지 검사. 이 문서에서도 사용자 폴더는 `{사용자}` 로 쓴다.
- Tampermonkey 저장소(설정·즐겨찾기·캐시)는 **스크립트별로 따로**다 → 로더판과 배포판은 즐겨찾기를 공유하지 않는다 (즐겨찾기 탭 JSON 내보내기/가져오기로 옮김). 두 개를 동시에 켜면 UI 가 두 번 붙으므로 하나만 켠다.

## 포맷 백업 / 자동 복구 (2026-12-16, `tools/`)
- 사용자가 "포맷 백업 만들어 줘" 하면: `powershell -ExecutionPolicy Bypass -File tools\make-format-backup.ps1` → `문서\kone-포맷백업-yyyyMMdd.zip`.
  담는 것: `복구하기.bat`·`restore.ps1`·`포맷-복구-안내.txt` + `백업\` { `kone-toolkit.bundle`(git 전체 사본), `loader.user.js`, `claude-projects\<프로젝트명>\`(대화 기록·memory, **`.credentials.json` 등 로그인 정보 제외**), `fonts\Hakgyoansim*`, `즐겨찾기\`(다운로드 폴더의 최신 `kone-toolkit-*.json`), `백업정보.txt`, 커밋 안 한 파일은 `작업중\` }.
  만들기 전에 즐겨찾기 JSON 내보내기를 먼저 하라고 안내. ZIP 은 대화 기록이 있어 공개 GitHub 에 올리지 않는다.
- `복구하기.bat`(ASCII·CRLF) → `restore.ps1`: winget 으로 Git.Git / GitHub.cli / OpenJS.NodeJS.LTS 확인·설치 → `git clone`(실패 시 bundle) → git 작성자 숨김 메일 설정 → `loader.user.js` 의 `@require` 를 새 경로로 → 대화 기록을 `~\.claude\projects\<새 경로의 영숫자 외 글자를 '-' 로>` 에 덮어쓰지 않고 복사(robocopy /XC /XN /XO) → 글꼴 HKCU 설치 → 즐겨찾기 JSON 을 다운로드 폴더로 → verify → (선택) gh 로그인·Tampermonkey/설치 링크 열기. 다시 실행해도 안전(이미 있으면 pull/건너뜀).
- 시험 실행: `-Target -ClaudeDir -Downloads -NoInstall -NoFont -NoLogin -NoBrowser` 로 임시 폴더에 리허설 (2026-12-16 통과: GitHub 복제·bundle 복구·재실행·검증 89개).
- 주의 (PS 5.1): ps1 은 **UTF-8 BOM** 필수(한글 깨짐), 외부 프로그램에 `2>&1` 금지(git 진행 메시지가 오류로 바뀌어 중단됨), ZIP 은 `ZipArchive` 로 '/' 경로·UTF-8 이름. verify.mjs 가 검사.

## 화면에 붙는 요소 (모두 Shadow DOM 으로 kone 스타일과 격리)

| 요소 | 내용 |
|---|---|
| `<kt-btn>` 코드 배지 | `[DLsite ↗ / Steam ↗][▸ 미리보기]`. 한 문장에 코드가 여럿이면 `[RJ01204507 ↗]`. 이미 DLsite/Steam 링크 옆이면 바로가기 없이 `[▸ 미리보기]`만. 게시판 목록(본문·댓글 밖)에서는 작은 배지 `[RJ ↗][▸ 미리보기]` (`data-compact`) |
| `<kt-card>` 미리보기 카드 | 본문: 해당 줄(블록) 바로 아래. 목록: **목록 행 아래 전체 너비** (`data-ctx="list"`) |
| `<kt-b64>` Base64 배지 | `[B64][해독 결과][복사]`. 결과가 http/https 링크면 새 탭 링크 + `⧉ 복사`, 글이면 `복사` → "복사됨!". 중첩 해독 시 `B64×2` |
| `<kt-ui>` 런처/팝업 | 오른쪽 아래 버튼 + 팝업(Base64 / 즐겨찾기 라이브러리 / 진단·설정) |

바로가기 주소: RJ → `https://www.dlsite.com/maniax/work/=/product_id/{코드}.html`, VJ → `.../pro/work/...`, ST → `https://store.steampowered.com/app/{AppID}/` (`Core.itemUrl`).
배지는 Shadow DOM 안의 `<a>` 이므로 kone 의 목록 링크(`<a>`) 안에 있어도 링크 중첩으로 HTML 이 깨지지 않는다. 배지 클릭은 `stopPropagation` 으로 kone 링크/댓글 클릭과 분리하고, [미리보기]·[복사] 버튼은 `preventDefault` 로 목록 이동을 막는다.

## 1코드 1미리보기 (중복 방지, 2026-12-05)
- 원인(실제 `/s/somisoft/au2MeNpVXDIG53CMqVqQib`): RJ304877 이 제목 h1 · 본문 표 · DLsite 주소 링크 · kone 가 만든 링크 미리보기 상자(제목·설명도 같은 주소 링크) · 링크 글자 · 아래 목록의 같은 글 행에 반복 → 버튼이 6개 이상 생겼다.
- `Core.createDedupe` + `dedupeScope(el)`: 범위별 코드당 '미리보기 주인' 1개. 처음 나온 위치(링크·글자를 `compareDocumentPosition` 으로 화면 순서 정렬)만 [미리보기], 중복 글자는 바로가기 링크만(`preview:false`, `data-kt-dup`), 중복 DLsite/Steam 링크는 아무것도 안 붙임.
  - 게시글 상세: `#post-article`+`#post-comment` 가 한 범위(`post:경로`). 상세 화면 아래 목록에 같은 글이 나오면 본문이 가진 코드는 목록에서 생략(`claimPreview`).
  - 게시판 목록: 행(`a[class~="group/article"]`)마다 독립. 행 안 PC용(`md:block`)·모바일용(`md:hidden`) 제목은 따로 (숨은 쪽이 버튼을 가져가지 않게).
  - 주인 버튼이 재렌더링으로 사라지면 다음 위치가 이어받음. `Scanner.reset()` 때 `Dedupe.reset()`.
- 카드 방어: `togglePreview` 가 같은 코드의 열린 카드를 먼저 닫음 → 같은 코드 카드는 화면에 항상 1개.

## SPA 이동 시 자동 닫기 (2026-12-05)
- `Core.createRouteWatcher` + `Core.isRouteChange`(경로·쿼리·해시 비교, 끝 `/` 무시). 바뀌면 `closeAllOnRoute()` → 팝업 닫기·이미지 확대 닫기·미리보기 카드 모두 닫기. 런처 버튼은 유지.
- 감지 경로: Navigation API `currententrychange`/`navigatesuccess`(pushState·replaceState 포함) + `popstate` + `hashchange` + MutationObserver + 700ms 주기 확인.
  Tampermonkey 스크립트는 페이지와 분리된 공간에서 돌아 `history.pushState` 를 덮어써도 kone 의 호출은 잡히지 않으므로 덮어쓰지 않는다.
- 확인: `/s/somisoft` 에서 팝업+카드 연 채 왼쪽 메뉴 vndb 클릭(새로고침 없는 이동) → 모두 닫힘, 뒤로 가기도 닫힘, 같은 페이지에서 스크롤만 할 때는 주소가 안 바뀌어 유지됨.

## Base64 자동 해독 규칙 (오탐 방지)
1. 텍스트 속 URL·이메일 부분은 가린 뒤, `[A-Za-z0-9+/_-]{8,}={0,2}` 토큰을 찾는다 (쉼표·공백·괄호로 자연 분리).
2. 1차 거르기 `isBase64Candidate`: 길이 %4≠1, 글자 포함, 일반 영단어(`Download`)·합성어(`WakuWaku`)·하이픈/밑줄 단어(`Dead-End`)·식별코드·숫자/날짜/버전·`단어+숫자`(`Password1`) 제외.
3. 엄격 해독(`TextDecoder fatal`) 후 `isReadableText`: `�`·제어문자·낯선 문자 체계(키릴 등 무작위 바이트 결과) 거부, 영문/숫자 비율 ≥ 50%, 영문만 나온 결과는 기호 비율 ≤ 30%.
4. 결과가 다시 Base64 후보이고 해독 가능하면 최대 5단계까지 반복. 최종이 http/https 면 링크, 아니면 텍스트.
5. 검증 기록 (2026-12-05): 영단어/사이트 문자열 476개 오탐 0, 무작위 영숫자 2만 개 중 오탐 0.015%, **실제 kone 페이지 67개의 후보 296개 → 해독 12개 모두 진짜 Base64** (2중 인코딩 gofile 링크 포함).
6. [진단/설정]에서 끌 수 있다 (`settings.b64Auto`).
| `tests/fixtures/` | DLsite/Steam/Google 번역의 **실제 응답 축약본** (2026-12-05 수집) |

## 검증 방법 (수정할 때마다 보고 전에 반드시 실행)

Node 경로: `C:\Program Files\nodejs\node.exe` (PATH 가 갱신되지 않은 셸에서는 전체 경로 사용)

```powershell
node --check kone-toolkit.user.js
node tests/verify.mjs
```

두 명령 모두 통과(종료 코드 0)해야 한다. 그다음 Chrome 에서 kone.gg 를 새로고침해 콘솔 오류(`[kone-toolkit]` 경고 포함), 네트워크 요청, 화면 동작을 직접 확인한다.

## 교차 검증 규칙

1. **헤더 일치**: 본 스크립트와 로더의 `@match` / `@grant` / `@connect` / `@run-at` / `@noframes` 는 100% 같아야 한다. `@grant` 나 `@connect` 를 바꾸면 **두 파일 모두** 고치고, 사용자에게 로더를 Tampermonkey 에 다시 붙여넣으라고 안내한다 (로더 헤더는 Tampermonkey 안에 저장된 사본이 쓰이므로 파일만 고쳐서는 반영되지 않음). `verify.mjs` 가 자동 대조한다.
2. **사용하는 GM_ 함수 = @grant 목록**, **요청하는 호스트 ⊂ @connect 목록** (verify.mjs 가 검사).
3. **추측 금지**: kone.gg 선택자, DLsite/Steam 응답 구조는 실제 페이지/응답으로 확인한 뒤에만 바꾼다. 확인한 근거는 아래 "확인된 사이트 구조"에 갱신해 둔다.
4. 외부 데이터는 `textContent` 로만 화면에 넣는다 (`innerHTML` 금지 — 고정 아이콘 SVG 만 예외).
5. 외부 사이트 파싱은 다중 선택자 + try/catch + 폴백을 유지한다 (API 실패 → HTML, 신형 → 구형 레이아웃, 한국어 → 영어).

## 확인된 사이트 구조 (2026-12-05, 실제 페이지 확인)

### kone.gg (SvelteKit SPA)
- 글 주소: `/s/{서브}/{글ID}`. 목록 제목은 `a.group/article` 링크 안(PC용/모바일용 두 벌, `hidden md:block` / `md:hidden`).
- 게시판 목록 행 구조: `#post-list > div.md:-mx-6 > div.flex(행, nowrap) > a.group/article > div.md:grid`
  (`grid-cols-[4rem_minmax(0,1fr)_6rem_4.5rem_3.5rem_3.5rem]` = 탭/제목/작성자/날짜/조회/추천).
  제목 칸: `div.min-w-0 > div.flex.items-center.gap-1(nowrap) > span(아이콘) + span.overflow-hidden.text-ellipsis(제목) + [댓글수]`.
  → 배지는 말줄임 제목 span **바로 뒤**(flex 항목, shrink 0)에 붙여 제목만 줄어들게 한다. 행 높이 40px 유지·열 넘침 0 확인됨.
- 본문: `#post-article` (제목 `h1`, 내용 `.article-prose .tiptap` 안의 `p`). 링크는 일반 `<a target=_blank>`.
- 댓글: `#post-comment` 안 `[id^="comment-"]`, 댓글 박스는 `cursor-pointer`(클릭 반응) → 버튼/카드에서 클릭 전파를 막는다.
- 본문에 Base64 로 인코딩한 링크(`aHR0cHM6...`)를 쓰는 문화가 있음.
- 다크모드: 다크일 때 `<html class="dark">` + body 배경 `oklch(0.141 0.005 286)`, 라이트일 때 클래스 없음 + `oklch(1 0 0)`. 상단 해 아이콘으로 전환되며 스크립트가 즉시 따라감(확인됨).
- 코드 표기 예: `RJ01204507`, `[RJ245015]`, `청아)RJ01692358공원`, `VJ011410`, `[VJ01000434]`, `ST2756380`, `(ST1748620)`, `[st4011180]`, `RJ01348926/ST3561400`, 본문 양식 `식별번호 : RJ01204507, ST 3850800` (ST 뒤 띄어쓰기).

## Tampermonkey 없이 브라우저에서 빠르게 확인하는 방법 (Claude 용)
로컬 서버(스크립트 제공 + DLsite/Steam/번역 프록시)를 127.0.0.1 에 띄운 뒤, kone.gg 탭에서 스크립트를 받아
`new Function(GM_* 대체 함수들..., 'module', src)` 로 실행하면 실제 화면 동작을 점검할 수 있다 (2026-12-05 이 방식으로 카드·팝업·진단·목록·SPA 이동·다크모드 확인 완료).
최종 확인은 반드시 실제 Tampermonkey(로더)로 한다.

### DLsite
- 공식 API: `https://www.dlsite.com/maniax/api/=/product.json?workno={ID}&locale=ko_KR` (RJ/VJ 모두 이 주소로 조회됨, 없는 작품은 `[]`). `genres[].name` 이 한국어, `name_base` 가 일본어 원문. `work_type_string` 한국어, `file_type_string` 은 일본어.
- 한국어 페이지: `https://www.dlsite.com/{site_id}/work/=/product_id/{ID}.html?locale=ko_KR` 의 `dt.c-productInfo__key` / `dd.c-productInfo__value` (서클명·판매일·작품 형식·파일 형식·장르·대응 언어·파일 용량 등).
- 이미지: `https://img.dlsite.jp/` + `image_main/image_samples[].relative_url`.

- **판매량·평점**: `https://www.dlsite.com/maniax/product/info/ajax?product_id={ID}&cdn_cache_min=1` → `{ID: {dl_count, rate_average_2dp, rate_count, ...}}` (RJ·VJ 모두 maniax 주소로 조회). 판매수 비공개 작품은 `dl_count:null, dl_count_total:0` → 판매량 생략. `rate_average_star`(50 = 5.0)는 반올림 값이라 마지막 대안.
  폴백: 한국어 페이지 `dt.c-productStatsItemPc__term`(판매수:/평가:) → `span.c-productStatsPc__strong`, 평가 수는 별 그림 뒤 `<span>(24)</span>` (뒤의 `c-productStatsItemPc__popup` 별점별 내역은 제외).

### Steam
- `https://store.steampowered.com/api/appdetails?appids={ID}&l=koreana` — 한국 지역에서 막힌 작품은 `success:false` → `&cc=us` 로 재시도 → `l=english&cc=us` 폴백. `recommendations.total` = 추천 수(평점 폴백).
- **평점**: `appreviews/{ID}?json=1` 은 2026-12-05 현재 브라우저·서버 모두 상점 첫 화면으로 리다이렉트되어 사용 불가.
  대신 `https://store.steampowered.com/appreviewhistogram/{ID}?l=koreana&review_score_preference=0` 의 `results.rollups[].recommendations_up/down` 합계로 긍정 %·리뷰 수를 계산하고, 등급(매우 긍정적 등)은 Steam 공개 기준(`Core.steamReviewDesc`)으로 정한다. Steam 판매량은 공개 데이터가 없어 표시하지 않는다.

### 판매일 · 대응 언어 · 파일 용량 (2026-12-05 RJ01704529·RJ01778015·VJ01000434·RJ01204507 확인)
- 판매일: API `regist_date`("2026-11-27 00:00:00"), 한국어 페이지 "2026년 11월 27일", 일본어 "2026年11月27日" → `Core.formatDate` 가 모두 `2026-11-27` 로 통일.
- 파일 용량: API `contents_file_size`(바이트, `file_size` 는 null) → `Core.formatFileSize` 1024 단위 소수 둘째 자리 (1216214251 → 1.13GB, 페이지 표기와 일치). 한국어 페이지 '파일 용량' 값이 오면 그 값 우선. Steam 은 용량 정보 없음 → 칸 생략.
- 대응 언어: API `options` 코드(JPN/ENG/CHI_HANS/CHI_HANT/KO_KR) → `langs`(한국어)·`langsOrig`(日本語 등). 한국어 페이지에만 '대응 언어' 행이 있고 일본어 페이지에는 없음 → HTML 값이 오면 `langToOrig` 로 원문도 맞춤.

### 테마 · 표시 항목 설정 ([진단/설정] 탭)
- 화면 테마: 자동(kone `html.dark` 추종) / 라이트 / 다크 라디오 + 팝업 상단 `☀ 라이트로 / 🌙 다크로` 빠른 전환. `Core.resolveTheme(설정, 사이트)`. 모든 Shadow DOM 호스트의 `data-kt-theme` 를 바꿔 즉시 반영, `color-scheme` 도 맞춰 라디오·체크박스가 다크에서 하얗게 뜨지 않게 함.
- 강조색 변수 `--kt-red / --kt-star-empty / --kt-purple-bg·fg / --kt-blue-bg·fg` 는 라이트·다크 각각 정의. verify.mjs 가 WCAG 4.5:1 이상인지 검사.
- 미리보기 창 표시 항목 7개 체크박스 (`Core.CARD_FIELDS`): 판매수·평가·파일 형식·판매일·대응 언어·파일 용량·태그. `infoRows` 가 `[키, 항목명, 값]` 을 만들고 `Core.filterInfoRows` 로 거른다. 판매수·평가 줄은 `Core.visibleStatsParts` 가 빈 배열이면 줄 자체를 만들지 않고, 표 칸이 모두 꺼지면 `dl` 도 만들지 않아 빈 여백이 남지 않는다. 제목·이미지·작품 형식·성우는 항상 표시.

### 글꼴: 학교안심 그림일기 OTF R (2026-12-06)
- 모든 툴킷 UI(배지·카드·팝업·런처)는 `--font: Core.FONT_STACK` 하나를 쓴다. 순서: PC 설치 글꼴 이름 5개 → 웹폰트 `SchoolSafetyPictureDiary` → 일본어 한자(Yu Gothic·Meiryo…) → 한국어(Pretendard·Malgun Gothic…) → 기호(Segoe UI Symbol/Emoji) → `sans-serif`.
- 사용자 PC 설치 위치: `%LOCALAPPDATA%\Microsoft\Windows\Fonts\Hakgyoansim Geurimilgi OTF R.otf`. **Chrome 은 `Hakgyoansim Geurimilgi OTF`(이름표 id16) 로만 인식** (id1 `... OTF R` 은 인식 안 됨) → 스택 두 번째 이름으로 맞춰짐.
- 글꼴에 있는 글자: 한글·영숫자·히라가나·가타카나·★☆↗←→. **없는 글자: 한자, ▸ ▾ ✕ ⧉ ☀ 🌙** → 폴백 글꼴로 표시 (원문 보기 `日本語`·`快楽堕ち` 네모 없이 확인).
- `@font-face`(`Core.FONT_FACE_CSS`)는 Shadow DOM 안에서 무시되므로 `GM_addStyle` 로 문서 `<head>` 에 등록. `local()` 우선 → 없으면 눈누 jsdelivr woff2 (`font-display:swap`). 설치된 PC 에서는 jsdelivr 요청 0건 확인.
- kone.gg 는 CSP 헤더 없음 → 웹폰트 차단 없음. 웹폰트는 브라우저가 CSS 로 받으므로 `@connect` 불필요 (로더 변경 없음).
- `CSS_FONT_TUNE`(makeHost 가 모든 Shadow DOM 에 덧붙임): 손글씨체가 약 12% 좁아 글자 1px 정도 키우고 굵기 700→600 (가짜 굵게 방지). 목록 작은 배지는 12px·높이 19px, 목록 행 40px·넘침 0 유지 확인.
- 진단 탭 `글꼴 (학교안심 그림일기)` 항목: `Fonts.status()` 가 canvas 폭 비교로 local / web / none 판정.

### 미리보기 카드 정보 칸 (2026-12-05 변경)
- 표시: 작품 형식·파일 형식·판매일·**판매량**(12,345)·**평점**(DLsite `★ 4.67 (24)` / Steam `매우 긍정적 · 긍정 94% (6,053개 리뷰)`)·성우·대응 언어·파일 용량, Steam 은 종류·출시일·판매량(있을 때만)·평점·지원 언어.
- 표시 안 함: 서클/브랜드·개발사/배급사, 가격, 연령 지정, 작품 소개 문구. (제작사 이름은 즐겨찾기 검색용으로 저장만 유지)
- 즐겨찾기 상세도 같은 `buildInfoList`(= 판매수·평가 줄 + `infoRows` 표)를 쓴다. 즐겨찾기 레코드에 `stats` 저장.
- **판매수·평가 줄** (`buildStatsLine`): 표 위에 `판매수: 263   평가: ★★★★★ 4.67 (24)`. 숫자·별은 빨강(`--kt-red`, DLsite 실측 `#cc0000`, 다크 `#ff6b6b`).
  별은 회색 `★★★★★` 위에 빨간 `★★★★★` 를 `Core.starFillPercent(평점)`% 너비로 잘라 겹친다. Steam 은 긍정률 → `Core.steamStars`(94% → 4.7점) 로 별을 채우고 `94% 매우 긍정적 (6,053)`.
- **작품 형식 캡슐 배지** (`Core.workTypeTone`): 롤플레잉·시뮬레이션(+원문 ロールプレイング/シミュレーション/RPG) → 보라(DLsite 실측 배경 `#f1eafd` / 글자 `#5f31b0`),
  음성·음악·동영상 있음(+원문 音声あり/ボイスあり/音楽あり/動画あり) → 파랑, 그 외 중립. 모두 `border-radius:9999px`.
  참고: 실제 DLsite 는 별이 노란색, `음악 있음` 은 회색 사각 라벨이지만 사용자 요청에 따라 빨간 별·파란 캡슐로 표시한다 (2026-12-05 RJ01704529 페이지 확인).

## 저장소 키 (GM_setValue)
- `kt:settings` 설정 `{sv, lang, translate, scanLists(기본 켜짐), b64Auto(기본 켜짐), ttlDays, theme('auto'|'light'|'dark', 기본 auto), cardFields({sales,rating,fileType,date,langs,size,tags}, 기본 모두 true)}`
  — 읽을 때 `Core.normalizeTheme` / `Core.normalizeCardFields` 로 정리. `saveSettings(patch)` 가 `onSettings` 리스너를 불러 테마(`Theme.apply`)·열린 카드(`render`)·팝업 버튼에 즉시 반영 — `sv` 가 2 미만인 옛 설정은 목록 감지를 켜는 방향으로 자동 이전, `kt:favs` 즐겨찾기(키 → 레코드), `kt:errors` 최근 오류 50개, `kt:c:{코드}` 작품 정보 캐시 `{t, v, cv, data}` (기본 7일). `cv` = `Core.CACHE_VERSION`(2: 판매량·평점 추가 / **현재 3**: 파일 용량·대응 언어 원문·판매일 정규화). `CACHE_REQUIRED`(stats·date·langs·size) 칸이 하나라도 없으면 옛 캐시로 보고 다시 받는다. 저장 정보 구조를 바꾸면 이 값을 올린다 → `Core.isCacheUsable` 이 옛 캐시를 버리고 자동으로 다시 받는다.

## 새 도구(메뉴) 추가 방법
`kone-toolkit.user.js` 2부에서 `registerTool({ id, label, render(container) { ...; return 정리함수(선택) } })` 를 한 번 더 호출한다.
