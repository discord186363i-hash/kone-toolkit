# kone 툴킷 (kone-toolkit)

[kone.gg](https://kone.gg) 를 더 편하게 쓰기 위한 **Tampermonkey 유저스크립트**입니다.
게시글·댓글·게시판 목록에 나오는 DLsite / Steam 작품 코드를 바로 미리보고, Base64 로 감춘 링크를 자동으로 풀어 줍니다.

## ⚡ 원클릭 설치

1. 브라우저에 **Tampermonkey** 확장 프로그램을 설치합니다.
   - Chrome: <https://chromewebstore.google.com/detail/dhdgffkkebhmkfjojejmpbldmpobfkfo>
   - Edge: <https://microsoftedge.microsoft.com/addons/detail/iikmkjmpaadaobahmlepeloendndfphd>
   - Firefox: <https://addons.mozilla.org/firefox/addon/tampermonkey/>
2. (Chrome·Edge) 확장 프로그램 관리 → Tampermonkey **세부정보** → **'사용자 스크립트 허용'** 을 켭니다. (최신 Chrome 에서 필요)
3. 아래 링크를 누릅니다.

### 👉 [설치 링크 클릭](https://raw.githubusercontent.com/discord186363i-hash/kone-toolkit/main/kone-toolkit.user.js)

4. Tampermonkey 설치 화면이 뜨면 **[설치]** 버튼을 누릅니다.
5. kone.gg 를 새로고침하면 오른쪽 아래에 툴킷 버튼이 생깁니다. 끝!

> 새 버전이 올라오면 Tampermonkey 가 자동으로 업데이트합니다. (기본: 하루 한 번 확인)
> 바로 받고 싶으면 Tampermonkey 대시보드 → 스크립트 목록에서 **마지막 업데이트** 날짜를 누르면 됩니다.

## ✨ 주요 기능

| 기능 | 설명 |
|---|---|
| **작품 코드 미리보기** | 본문·댓글·게시판 목록의 `RJ01204507`, `VJ01000434`, `ST1748620` 같은 코드 옆에 `[DLsite ↗][▸ 미리보기]` 배지가 붙습니다. 누르면 그 자리에서 표지·샘플 이미지, 판매수, 평점(★), 작품 형식, 판매일, 대응 언어, 파일 용량, 태그를 보여 줍니다. |
| **한국어 번역** | 일본어 제목·태그를 한국어로 보여 주고, `원문 보기` 버튼으로 원문과 바로 바꿔 볼 수 있습니다. |
| **Base64 자동 해독** | 본문에 `aHR0cHM6...` 처럼 감춘 링크를 찾아 옆에 풀린 결과와 `복사` 버튼을 붙입니다. 2중 인코딩도 풀고, 일반 영단어는 건드리지 않습니다. |
| **Base64 도구** | 팝업에서 아무 글이나 Base64 로 바꾸거나(인코딩) 되돌릴(디코딩) 수 있습니다. |
| **즐겨찾기 라이브러리** | 미리보기 창의 `☆ 즐겨찾기` 로 작품을 모아 두고 검색·메모·JSON 백업/가져오기를 할 수 있습니다. |
| **다크 / 라이트 모드** | kone 화면 모드를 자동으로 따라가거나, 직접 라이트·다크를 고를 수 있습니다. |
| **표시 항목 설정** | 미리보기 창에 보일 항목(판매수·평가·파일 형식·판매일·대응 언어·파일 용량·태그)을 켜고 끌 수 있습니다. |
| **자가 진단** | DLsite·Steam·번역 연결, 저장소, 글꼴, 페이지 구조를 한 번에 점검합니다. |
| **글꼴** | 학교안심 그림일기 글꼴을 사용합니다. PC 에 설치돼 있으면 그것을, 없으면 웹폰트를 자동으로 씁니다. |

같은 코드가 한 글에 여러 번 나와도 미리보기 버튼은 하나만 생기고, 다른 페이지로 이동하면 열린 창은 자동으로 닫힙니다.

## 🛠 고친 뒤 GitHub 에 다시 올리는 법 (관리자용 요약)

1. `kone-toolkit.user.js` 를 고칩니다.
2. 파일 맨 위 `// @version` 숫자를 올립니다. (예: `1.0.0` → `1.0.1`) — **이걸 올려야 설치한 사람들에게 자동 업데이트가 갑니다.**
3. 검사를 돌립니다.
   ```powershell
   node --check kone-toolkit.user.js
   node tests/verify.mjs
   ```
4. 올립니다.
   ```powershell
   git add -A
   git commit -m "고친 내용 한 줄 요약"
   git push
   ```

## 💾 포맷 / 새 PC 로 옮길 때 (관리자용)

1. 포맷 전: 툴킷 **[즐겨찾기 라이브러리] → [JSON 내보내기]** 후, 프로젝트 폴더에서
   ```powershell
   powershell -ExecutionPolicy Bypass -File tools\make-format-backup.ps1
   ```
   → `문서\kone-포맷백업-날짜.zip` 이 생깁니다. USB·구글 드라이브로 옮겨 두세요. (Claude 대화 기록이 들어 있으니 공개 장소에 올리지 마세요)
2. 포맷 후: ZIP 압축을 풀고 **`복구하기.bat`** 더블클릭.
   Git·GitHub CLI·Node.js 설치 확인/자동 설치 → 이 저장소 내려받기(실패 시 ZIP 안의 사본) → 개발 로더 경로 맞추기 → Claude 대화 기록·글꼴·즐겨찾기 복원 → 자동 검증까지 알아서 합니다. 자세한 순서는 ZIP 안의 `포맷-복구-안내.txt`.

## 📁 파일 구성

| 파일 | 내용 |
|---|---|
| `kone-toolkit.user.js` | 본 스크립트 (이것만 설치하면 됩니다) |
| `loader.example.user.js` | 개발용 로더 예시 — 내 PC 의 파일을 바로 불러와 고치면서 확인할 때만 사용 |
| `tools/make-format-backup.ps1` | 포맷 전 백업 ZIP 만들기 |
| `tools/restore.ps1`, `tools/복구하기.bat` | 포맷 후 자동 복구 (ZIP 안에 함께 들어감) |
| `tests/verify.mjs` | 자동 검증 (Node.js 로 실행) |
| `tests/fixtures/` | 검증용 DLsite·Steam·번역 응답 샘플 |

## 안내

- 작품 정보는 DLsite·Steam 공개 페이지와 API 에서 가져오며, 7일 동안 브라우저에 저장해 두고 다시 씁니다.
- 설정·즐겨찾기는 내 브라우저(Tampermonkey 저장소)에만 저장되고 어디로도 전송되지 않습니다.
