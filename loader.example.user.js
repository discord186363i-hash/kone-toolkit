// ==UserScript==
// @name         kone 툴킷 (로더 - 개발용)
// @namespace    kone-toolkit-loader
// @version      1.0.0
// @description  내 컴퓨터의 kone-toolkit.user.js 를 불러와 실행합니다. 파일을 고친 뒤 kone.gg 에서 F5만 누르면 반영됩니다.
// @match        https://kone.gg/*
// @run-at       document-idle
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_listValues
// @grant        GM_addStyle
// @grant        GM_setClipboard
// @connect      www.dlsite.com
// @connect      store.steampowered.com
// @connect      translate.googleapis.com
// @require      file:///C:/Users/내사용자이름/Documents/kone-toolkit/kone-toolkit.user.js
// ==/UserScript==

// ※ 개발용 로더 예시 파일입니다. 평소에는 GitHub 배포판(kone-toolkit.user.js)을 설치해 쓰면 됩니다.
//
// 사용법 (파일을 고치면서 바로 확인하고 싶을 때만)
//  1. 위 @require 줄의 경로를 내 PC 의 kone-toolkit.user.js 실제 위치로 바꿉니다. (역슬래시 \ 대신 / 사용)
//  2. Tampermonkey 대시보드 → [+] 새 스크립트 → 이 파일 내용 전체를 붙여넣고 저장합니다.
//  3. Chrome 확장 프로그램 관리 → Tampermonkey 세부정보 → '파일 URL에 대한 액세스 허용'을 켭니다.
//  4. GitHub 배포판과 동시에 켜면 버튼이 두 개 생기므로, 둘 중 하나만 켜 둡니다.
//
// 이 로더에는 코드가 없습니다. 실제 기능은 위 @require 로 불러오는 kone-toolkit.user.js 에 있습니다.
// 주의: 위의 @match / @grant / @connect / @run-at / @noframes 줄은 본 스크립트와 반드시 같아야 합니다.
//       (tests/verify.mjs 가 자동으로 비교합니다)
