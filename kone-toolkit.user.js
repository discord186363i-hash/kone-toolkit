// ==UserScript==
// @name         kone 툴킷 (kone-toolkit)
// @namespace    kone-toolkit
// @version      1.0.0
// @description  kone.gg 종합 유틸리티: Base64 도구, RJ/VJ/ST 코드 인라인 미리보기, 즐겨찾기 라이브러리, 자가 진단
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
// @homepageURL  https://github.com/discord186363i-hash/kone-toolkit
// @supportURL   https://github.com/discord186363i-hash/kone-toolkit/issues
// @updateURL    https://raw.githubusercontent.com/discord186363i-hash/kone-toolkit/main/kone-toolkit.user.js
// @downloadURL  https://raw.githubusercontent.com/discord186363i-hash/kone-toolkit/main/kone-toolkit.user.js
// ==/UserScript==

/*
 * 구조 안내
 *  1부. Core  : 브라우저 없이도 동작하는 순수 로직 (Node 테스트 대상)
 *               - Base64, 코드/URL 감지, 번역표, 파서, 캐시 TTL, 즐겨찾기 검색/필터/백업
 *  2부. 브라우저 : Tampermonkey 환경에서만 실행되는 부분
 *               - 저장소/통신, 코드 스캐너, 미리보기 카드, 플로팅 런처와 팝업(도구 목록)
 *
 * 새 도구를 팝업에 추가하려면 2부의 registerTool({ id, label, render }) 호출을 한 번 더 추가하면 된다.
 */
(function () {
  'use strict';

  const VERSION = '1.0.0';

  /* =====================================================================
   * 1부. Core (순수 로직)
   * ===================================================================== */
  const Core = (() => {
    const DAY = 24 * 60 * 60 * 1000;

    /* ---------- Base64 ---------- */

    /** UTF-8 평문 → Base64 (한글/이모지 안전) */
    function base64Encode(text) {
      const bytes = new TextEncoder().encode(String(text == null ? '' : text));
      let bin = '';
      const CHUNK = 0x8000;
      for (let i = 0; i < bytes.length; i += CHUNK) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
      }
      return btoa(bin);
    }

    /**
     * Base64 → UTF-8 평문. 예외를 던지지 않고 결과 객체를 돌려준다.
     * @returns {{ok:true,text:string}|{ok:false,error:string}}
     */
    function base64Decode(input) {
      let s = String(input == null ? '' : input).trim();
      if (!s) return { ok: false, error: '디코딩할 Base64 문자열을 입력해 주세요.' };
      s = s.replace(/^data:[^,]*;base64,/i, ''); // data URL 머리말 제거
      s = s.replace(/\s+/g, ''); // 줄바꿈/공백 정리
      s = s.replace(/-/g, '+').replace(/_/g, '/'); // URL-safe 변형 허용
      const bad = s.match(/[^A-Za-z0-9+/=]/);
      if (bad) {
        return { ok: false, error: `Base64에 쓸 수 없는 문자 “${bad[0]}”가 들어 있어요. 복사할 때 다른 글자가 섞이지 않았는지 확인해 주세요.` };
      }
      const noPad = s.replace(/=+$/, '');
      if (noPad.includes('=')) return { ok: false, error: '“=” 기호는 문자열 맨 끝에만 올 수 있어요. 여러 문자열이 붙어 있지 않은지 확인해 주세요.' };
      if (noPad.length % 4 === 1) return { ok: false, error: '문자열 길이가 올바르지 않아요. 앞뒤 일부가 잘리지 않았는지 확인해 주세요.' };
      const padded = noPad + '='.repeat((4 - (noPad.length % 4)) % 4);
      let bin;
      try {
        bin = atob(padded);
      } catch (e) {
        return { ok: false, error: '올바른 Base64 형식이 아니에요.' };
      }
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      try {
        return { ok: true, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
      } catch (e) {
        return { ok: false, error: 'Base64 형식은 맞지만 풀어낸 내용이 글자(UTF-8)가 아니에요. 이미지·파일 같은 데이터일 수 있어요.' };
      }
    }

    /* ---------- Base64 자동 감지·해독 (본문/댓글/목록) ---------- */

    /** 새 탭으로 열어도 되는 일반 웹 주소인지 (http/https 만 허용) */
    function isWebUrl(s) {
      const t = String(s == null ? '' : s).trim();
      if (!/^https?:\/\/[^\s<>"']+$/i.test(t)) return false;
      try {
        const u = new URL(t);
        return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.includes('.');
      } catch (e) {
        return false;
      }
    }

    // 사람이 읽는 글자로 인정할 문자: 영문/숫자/기본 기호, 한글, 한자, 가나, 전각, 일반 구두점, 이모지
    const RE_READABLE_CHAR = /[\x20-\x7E\t\n\r ·‐-‧‰-⁞←-⇿①-⓿─-➿　-〿぀-ヿㇰ-ㇿ㄰-㆏ᄀ-ᇿ가-힣㐀-䶿一-鿿豈-﫿！-ﾟ️‍]|\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}/u;

    /** 해독 결과가 "깨진 글자"가 아닌 정상적인 글인지 엄격하게 검사 */
    function isReadableText(s) {
      if (typeof s !== 'string') return false;
      const t = s.trim();
      if (t.length < 2 || t.includes('�')) return false;
      const chars = [...t];
      for (const c of chars) if (!RE_READABLE_CHAR.test(c)) return false; // 제어문자·낯선 문자 체계 = 깨진 결과
      const alnum = chars.filter((c) => /[\p{L}\p{N}]/u.test(c)).length;
      if (alnum / chars.length < 0.5) return false;
      if (/^[\x20-\x7E\s]+$/.test(t)) {
        // 영문만 나온 결과는 더 엄격히: 우연히 나온 기호 범벅 배제
        if (!/[A-Za-z0-9]{2,}/.test(t)) return false;
        if (/[`^|{}\\<>$]/.test(t) && !isWebUrl(t)) return false;
        const sym = chars.filter((c) => /[^A-Za-z0-9\s]/.test(c)).length;
        if (!isWebUrl(t) && sym / chars.length > 0.3) return false;
      }
      return true;
    }

    /**
     * Base64 후보 토큰인지 (해독 전 1차 거르기). 일반 영단어·숫자·날짜·식별코드·경로는 제외한다.
     */
    function isBase64Candidate(token) {
      const t = String(token == null ? '' : token);
      const core = t.replace(/=+$/, '');
      if (core.length < 8 || core.length > 4096) return false;
      if (t.length - core.length > 2) return false;
      if (!/^[A-Za-z0-9+/_-]+$/.test(core)) return false;
      if (core.length % 4 === 1) return false; // Base64 로 나올 수 없는 길이
      if (/[+/]/.test(core) && /[-_]/.test(core)) return false; // 두 방식 혼용 불가
      if (!/[A-Za-z]/.test(core)) return false; // 숫자/날짜만
      if (/^[A-Z]?[a-z]+$/.test(core)) return false; // Download, password 같은 일반 단어
      if (/^(?:[A-Z][a-z]+){2,}$/.test(core)) return false; // WakuWaku, PlayStation 같은 합성어
      if (/^[A-Za-z]+(?:[-_/][A-Za-z]+)+$/.test(core)) return false; // Dead-End, Seed_of_Chaos, and/or/path
      if (/^(?:RJ|VJ|BJ|RE|ST)[ _-]?\d+$/i.test(core)) return false; // 식별코드
      if (/^v?\d+(?:[._-]\d+)+[a-z]?$/i.test(core)) return false; // 버전/날짜 (v1_2_3, 2024-08-20)
      if (/^[A-Za-z]+\d{1,4}$/.test(core) && !/[A-Z].*[a-z].*[A-Z]|[a-z].*[A-Z]/.test(core)) return false; // test1234, Password1
      return true;
    }

    /**
     * 토큰을 의미 있는 URL/글이 나올 때까지 최대 maxDepth 번 반복 해독.
     * @returns {{kind:'url'|'text', value:string, depth:number}|null}
     */
    function decodeBase64Auto(token, maxDepth) {
      const limit = maxDepth || 5;
      if (!isBase64Candidate(token)) return null;
      let cur = String(token);
      let result = null;
      let depth = 0;
      while (depth < limit) {
        const r = base64Decode(cur);
        if (!r.ok) break;
        const text = r.text.trim();
        if (!isWebUrl(text) && !isReadableText(text)) break;
        depth++;
        result = text;
        if (isWebUrl(text)) break;
        if (!isBase64Candidate(text)) break; // 더 풀 게 없는 평문
        cur = text; // 또 Base64 형태 → 한 단계 더
      }
      if (!result) return null;
      return { kind: isWebUrl(result) ? 'url' : 'text', value: result, depth };
    }

    const RE_B64_TOKEN = /(?<![A-Za-z0-9+/=_-])[A-Za-z0-9+/_-]{8,}={0,2}(?![A-Za-z0-9+/=_-])/g;
    const RE_URLISH = /(?:https?|ftp):\/\/[^\s<>"']+|www\.[^\s<>"']+|[\w.+-]+@[\w-]+\.[\w.-]+/gi;

    /** 텍스트 속 Base64 토큰을 모두 찾아 해독 (쉼표 등으로 붙어 있어도 각각 분리). URL·이메일 부분은 건드리지 않음 */
    function findBase64InText(text) {
      const s = String(text == null ? '' : text);
      if (s.length < 8) return [];
      const masked = s.replace(RE_URLISH, (m) => ' '.repeat(m.length));
      const out = [];
      const seen = new Set();
      for (const m of masked.matchAll(RE_B64_TOKEN)) {
        const token = m[0];
        if (seen.has(token)) continue;
        seen.add(token);
        const r = decodeBase64Auto(token);
        if (r) out.push(Object.assign({ token, index: m.index }, r));
      }
      return out;
    }

    /* ---------- 코드 / URL 감지 ---------- */
    // kone.gg 실제 표기 예: RJ01204507, [RJ245015], 청아)RJ01692358공원, VJ011410, [VJ01000434],
    //                      ST2756380, (ST1748620), [st4011180], RJ01348926/ST3561400,
    //                      본문 양식 "식별번호 : RJ01204507, ST 3850800" (ST 뒤 띄어쓰기)
    // 앞에 영문/숫자가 붙어 있으면(예: ABCRJ123456, Base64 문자열 속) 코드로 보지 않는다.
    // 코드와 숫자 사이 구분자(공백 1칸/_/-)는 허용하되, ST 는 이때 숫자 5자리 이상만 인정(오탐 방지).
    const RE_DL = /(?<![A-Za-z0-9])([RrVv][Jj])[ _-]?(\d{8}|\d{6})(?![\d])/g;
    const RE_ST = /(?<![A-Za-z0-9])[Ss][Tt](?:(\d{4,8})|[ _-](\d{5,8}))(?![\d])/g;
    const RE_STEAM_URL = /(?:store\.steampowered\.com|steamcommunity\.com)\/app\/(\d{1,8})(?!\d)/gi;
    const RE_QUICK = /(?:rj|vj|st)[ _-]?\d|steam/i;

    function dlItem(code) {
      const id = String(code).toUpperCase();
      return { kind: 'dlsite', id, key: id };
    }
    function steamItem(appid) {
      const id = String(parseInt(appid, 10));
      return { kind: 'steam', id, key: 'ST' + id };
    }
    function isValidKey(key) {
      return typeof key === 'string' && /^(?:(?:RJ|VJ)(?:\d{6}|\d{8})|ST\d{1,8})$/.test(key);
    }

    /** 텍스트에서 감지된 항목 목록(중복 제거, 등장 순서) */
    function detectInText(text) {
      const s = String(text == null ? '' : text);
      if (!RE_QUICK.test(s)) return [];
      const found = new Map();
      const add = (item, index) => {
        if (item.kind === 'steam' && item.id === '0') return;
        if (!found.has(item.key)) found.set(item.key, Object.assign(item, { index }));
      };
      for (const m of s.matchAll(RE_DL)) add(dlItem(m[1] + m[2]), m.index);
      for (const m of s.matchAll(RE_ST)) add(steamItem(m[1] || m[2]), m.index);
      for (const m of s.matchAll(RE_STEAM_URL)) add(steamItem(m[1]), m.index);
      return [...found.values()].sort((a, b) => a.index - b.index);
    }

    /** 감지된 코드의 바로가기 주소: RJ → maniax, VJ → pro, ST → Steam 상점 */
    function itemUrl(item) {
      if (!item || !item.id) return '';
      if (item.kind === 'steam') return `https://store.steampowered.com/app/${item.id}/`;
      return `https://www.dlsite.com/${String(item.id).toUpperCase().startsWith('VJ') ? 'pro' : 'maniax'}/work/=/product_id/${String(item.id).toUpperCase()}.html`;
    }

    /** 링크 주소(href)에서 DLsite/Steam 작품 감지. 해당 없으면 null */
    function detectInHref(href) {
      if (!href) return null;
      let u;
      try {
        u = new URL(String(href), 'https://kone.gg/');
      } catch (e) {
        return null;
      }
      if (!/^https?:$/.test(u.protocol)) return null;
      const host = u.hostname.toLowerCase();
      if (/(^|\.)dlsite\.com$/.test(host)) {
        const m = (u.pathname + u.search).match(/(?<![A-Za-z0-9])([RrVv][Jj])(\d{8}|\d{6})(?!\d)/);
        return m ? dlItem(m[1] + m[2]) : null;
      }
      if (host === 'store.steampowered.com' || host === 'steamcommunity.com') {
        const m = u.pathname.match(/^\/app\/(\d{1,8})(?!\d)/);
        return m && m[1] !== '0' ? steamItem(m[1]) : null;
      }
      return null;
    }

    /* ---------- 로컬 번역표 (1차 즉시 변환용) ---------- */
    // 작품 종류 코드 → [일본어 원문, 한국어]
    const WORK_TYPES = {
      ACN: ['アクション', '액션'], QIZ: ['クイズ', '퀴즈'], ADV: ['アドベンチャー', '어드벤처'],
      RPG: ['ロールプレイング', '롤플레잉'], TBL: ['テーブル', '테이블'], DNV: ['デジタルノベル', '디지털 노벨'],
      SLN: ['シミュレーション', '시뮬레이션'], TYP: ['タイピング', '타이핑'], STG: ['シューティング', '슈팅'],
      PZL: ['パズル', '퍼즐'], ETC: ['その他ゲーム', '기타 게임'], MNG: ['マンガ', '만화'], SCM: ['劇画', '극화'],
      WBT: ['Webtoon', '웹툰'], ICG: ['CG・イラスト', 'CG・일러스트'], NRE: ['ノベル', '노벨'],
      VCM: ['ボイスコミック', '보이스 코믹'], SOU: ['ボイス・ASMR', '보이스・ASMR'], MUS: ['音楽', '음악'],
      TOL: ['ツール/アクセサリ', '툴/액세서리'], IMT: ['画像素材', '이미지 소재'], AMT: ['音素材', '음소재'],
      ET3: ['その他', '기타'], MOV: ['動画', '동영상'],
    };
    // 작품 형식 부가 옵션 코드 → [일본어, 한국어]
    const OPTION_FLAGS = {
      SND: ['音声あり', '음성 있음'], MS2: ['音楽あり', '음악 있음'], MV2: ['動画あり', '동영상 있음'],
    };
    // 대응 언어 옵션 코드 → 한국어
    const LANG_OPTIONS = {
      JPN: '일본어', ENG: '영어', CHI_HANS: '중국어(간체자)', CHI_HANT: '중국어(번체자)', KO_KR: '한국어',
    };
    // 같은 코드의 원문(일본어) 표기 — '원문 보기'용
    const LANG_OPTIONS_ORIG = {
      JPN: '日本語', ENG: '英語', CHI_HANS: '簡体中文', CHI_HANT: '繁體中文', KO_KR: '韓国語',
    };
    // 한국어 페이지 '대응 언어' 값(한국어) → 원문 표기 (모르는 값은 그대로)
    const LANG_KO_TO_ORIG = {
      '일본어': '日本語', '영어': '英語', '중국어(간체자)': '簡体中文', '중국어(번체자)': '繁體中文', '한국어': '韓国語',
      '중국어(간체)': '簡体中文', '중국어(번체)': '繁體中文',
    };
    function langToOrig(ko) {
      return LANG_KO_TO_ORIG[ko] || ko;
    }

    /** 바이트 → DLsite 와 같은 표기 (1024 단위, 소수 둘째 자리): 1216214251 → "1.13GB", 310333207 → "295.96MB" */
    function formatFileSize(bytes) {
      const n = toNum(bytes);
      if (n == null || n <= 0) return '';
      const units = ['B', 'KB', 'MB', 'GB', 'TB'];
      let v = n;
      let i = 0;
      while (v >= 1024 && i < units.length - 1) {
        v /= 1024;
        i++;
      }
      return i === 0 ? `${v}B` : `${(Math.round(v * 100) / 100).toFixed(2)}${units[i]}`;
    }
    // 파일 형식 (일본어 문자열) → 한국어
    const FILE_TYPES = {
      'アプリケーション': '어플리케이션', '画像ファイル': '이미지 파일', '画像': '이미지', '動画': '동영상',
      '動画ファイル': '동영상 파일', '音声': '음성', 'テキスト': '텍스트', 'その他': '기타', '専用ビューア': '전용 뷰어',
      '同梱': '동봉', 'WAV同梱': 'WAV 동봉', 'FLAC同梱': 'FLAC 동봉', 'MP3同梱': 'MP3 동봉', 'PDF同梱': 'PDF 동봉',
      'DLsite Play専用': 'DLsite Play 전용', 'ブラウザ視聴': '브라우저 시청',
    };
    // 장르 (일본어) → 한국어. 공식 한국어 데이터가 없을 때만 쓰는 예비 번역표
    const GENRE_KO = {
      '3D作品': '3D 작품', 'ギャル': '갸루', '少年': '소년', '寝取らせ': '네토라세', '寝取られ': '네토라레',
      '寝取り': '네토리', '青姦': '야외 플레이', '中出し': '질내 사정', '露出': '노출', '巨乳/爆乳': '거유/폭유',
      '巨乳': '거유', '爆乳': '폭유', '貧乳/微乳': '빈유/미유', 'ファンタジー': '판타지', '学園もの': '학원물',
      '学園': '학원', '制服': '교복', '百合': '백합', '純愛': '순애', 'ラブラブ/あまあま': '러브러브/달달',
      '処女': '처녀', '妹': '여동생', '姉': '누나', '人妻': '유부녀', '人妻/主婦': '유부녀/주부', '既婚者': '기혼자',
      '熟女': '숙녀', 'メイド': '메이드', '巫女': '무녀', 'エルフ/妖精': '엘프/요정', 'エルフ': '엘프',
      '獣耳': '동물 귀', 'ケモノ': '케모노', '触手': '촉수', '調教': '조교', '催眠': '최면', '凌辱': '능욕',
      '逆レイプ': '역강간', '痴漢': '치한', '女性視点': '여성 시점', 'ハーレム': '하렘',
      '複数プレイ/乱交': '복수 플레이/난교', '胸': '가슴', 'おっぱい': '가슴', 'フェチ': '페티시즘', '母乳': '모유',
      '褐色/日焼け': '갈색 피부/햇볕에 탄 피부', '眼鏡': '안경', 'メガネ': '안경', 'ツンデレ': '츤데레',
      'ヤンデレ': '얀데레', 'ふたなり': '후타나리', '女装': '여장', 'ASMR': 'ASMR', 'バイノーラル/ダミヘ': '바이노럴/더미헤드',
      '耳かき': '귀청소', '癒し': '힐링', '囁き': '속삭임', '萌え': '모에', 'ほのぼの': '훈훈함', 'コメディ': '코미디',
      'シリアス': '시리어스', 'ホラー': '호러', 'ミステリー': '미스터리', 'SF': 'SF', '戦闘エロ': '전투 에로',
      'ドット': '도트', 'RPG': 'RPG', '男性受け': '남성 수', '女性主導': '여성 주도', 'おねショタ': '오네쇼타',
      'ショタ': '쇼타', 'ロリ': '로리', '着衣': '착의', '水着': '수영복', 'パンツ': '팬티', '足コキ': '풋잡',
      'フェラチオ': '펠라치오', 'パイズリ': '파이즈리', '手コキ': '핸드잡', 'アナル': '애널', '放尿/おしっこ': '방뇨/오줌',
      '羞恥/恥辱': '수치/치욕', 'オナサポ': '자위 서포트', '言葉責め': '언어 공격', '淫語': '음어', '退廃/背徳/インモラル': '퇴폐/배덕/부도덕',
    };
    // Steam 장르 (영어) → 한국어
    const STEAM_GENRE_KO = {
      Action: '액션', Adventure: '어드벤처', Casual: '캐주얼', Indie: '인디', RPG: 'RPG', Simulation: '시뮬레이션',
      Strategy: '전략', Sports: '스포츠', Racing: '레이싱', 'Massively Multiplayer': '대규모 멀티플레이어',
      'Early Access': '앞서 해보기', 'Free to Play': '무료 플레이', 'Free To Play': '무료 플레이', Nudity: '노출',
      Violent: '폭력적', Gore: '고어', 'Sexual Content': '성적 콘텐츠', Utilities: '유틸리티',
    };
    const STEAM_TYPE_KO = {
      game: '게임', dlc: 'DLC', demo: '데모', music: '사운드트랙', video: '비디오', mod: '모드', application: '소프트웨어',
    };
    const AGE_KO = { 1: '전연령', 2: 'R15', 3: 'R18' };

    function translateGenre(ja) {
      return GENRE_KO[ja] || ja;
    }
    function translateFileType(ja) {
      return FILE_TYPES[ja] || ja;
    }
    function translateSteamGenre(en) {
      return STEAM_GENRE_KO[en] || en;
    }

    /* ---------- 문자열 도우미 ---------- */
    const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    function decodeEntities(s) {
      return String(s == null ? '' : s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
        if (e[0] === '#') {
          const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
          try {
            return String.fromCodePoint(cp);
          } catch (err) {
            return m;
          }
        }
        const k = e.toLowerCase();
        return Object.prototype.hasOwnProperty.call(ENT, k) ? ENT[k] : m;
      });
    }
    function htmlToText(raw) {
      return decodeEntities(
        String(raw == null ? '' : raw)
          .replace(/<!--[\s\S]*?-->/g, '')
          .replace(/<br\s*\/?>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
      ).replace(/\s+/g, ' ').trim();
    }
    function htmlToList(raw) {
      const parts = String(raw == null ? '' : raw)
        .replace(/<!--[\s\S]*?-->/g, '')
        .split(/<[^>]+>/)
        .map((x) => decodeEntities(x).replace(/\s+/g, ' ').trim())
        .filter((x) => x && x !== '/' && !x.startsWith('/') && x.length <= 60);
      return [...new Set(parts)];
    }
    function uniq(arr) {
      return [...new Set((arr || []).filter((x) => x != null && String(x).trim() !== '').map(String))];
    }
    function absImg(u) {
      if (!u) return '';
      u = String(u);
      if (u.startsWith('//')) return 'https:' + u;
      if (/^https?:\/\//i.test(u)) return u;
      return 'https://img.dlsite.jp/' + u.replace(/^\/+/, '');
    }
    function formatNumber(n) {
      return Math.round(Number(n)).toLocaleString('ko-KR');
    }
    function formatDate(s) {
      // "2026-11-27 00:00:00" / "2026년 11월 27일" / "2026年11月27日" / "2026/11/27" → "2026-11-27"
      const m = String(s || '').match(/(\d{4})\s*[-/.年년]\s*(\d{1,2})\s*[-/.月월]\s*(\d{1,2})/);
      return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : String(s || '').trim();
    }

    /* ---------- DLsite 파서 ---------- */

    function dlsiteUrl(id, site) {
      return `https://www.dlsite.com/${site || (String(id).startsWith('VJ') ? 'pro' : 'maniax')}/work/=/product_id/${id}.html`;
    }

    function emptyDlModel(id) {
      return {
        kind: 'dlsite', id, key: id, site: id.startsWith('VJ') ? 'pro' : 'maniax', url: dlsiteUrl(id),
        title: { orig: '', ko: '' }, maker: '', makerLabel: id.startsWith('VJ') ? '브랜드' : '서클',
        workType: { orig: [], ko: [] }, fileType: { orig: [], ko: [] }, tags: { orig: [], ko: [] },
        langs: [], langsOrig: [], price: '', date: '', age: '', voice: [], size: '', intro: '', images: [], sources: {}, stats: emptyStats(),
      };
    }

    function formatDlPrice(a) {
      if (a.is_free || a.free) return '무료';
      const price = Number(a.price);
      if (!isFinite(price) || a.price == null) return '';
      let s = `${formatNumber(price)}엔`;
      const krw = a.currency_price && Number(a.currency_price.KRW);
      if (krw && isFinite(krw)) s += ` (약 ${formatNumber(krw)}원)`;
      const rate = Number(a.discount_rate);
      const official = Number(a.official_price);
      if (rate > 0 && official > price) s += ` · ${rate}% 할인 (정가 ${formatNumber(official)}엔)`;
      return s;
    }

    /** DLsite 공식 API(product.json, locale=ko_KR) 응답 → 표시용 모델. 실패 시 null */
    function parseDlsiteApi(json, id) {
      let data = json;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch (e) {
          return null;
        }
      }
      const a = Array.isArray(data) ? data[0] : data && typeof data === 'object' ? data[id] || data : null;
      if (!a || typeof a !== 'object' || !a.work_name) return null;
      const wid = String(a.workno || a.product_id || id).toUpperCase();
      const m = emptyDlModel(wid);
      m.site = a.site_id || m.site;
      m.url = dlsiteUrl(wid, m.site);
      m.title.orig = String(a.work_name);
      m.maker = String(a.maker_name || '');
      if (m.site === 'pro') m.makerLabel = '브랜드';
      else if (/^(books|comic|girls-books|bl-books)/.test(m.site)) m.makerLabel = '저자/출판사';

      const genres = Array.isArray(a.genres) ? a.genres.filter((g) => g && (g.name || g.name_base)) : [];
      m.tags.orig = uniq(genres.map((g) => g.name_base || g.name));
      m.tags.ko = uniq(
        genres.map((g) => {
          const n = String(g.name || '');
          const b = String(g.name_base || '');
          return n && n !== b ? n : translateGenre(b || n);
        })
      );

      const wt = WORK_TYPES[a.work_type];
      const opts = String(a.options || '').split('#').filter(Boolean);
      const flags = opts.map((c) => OPTION_FLAGS[c]).filter(Boolean);
      const wtKo = a.work_type_string && !/[぀-ヿ]/.test(a.work_type_string) ? a.work_type_string : wt ? wt[1] : a.work_type_string;
      m.workType.ko = uniq([wtKo, ...flags.map((f) => f[1])]);
      m.workType.orig = uniq([wt ? wt[0] : a.work_type_string, ...flags.map((f) => f[0])]);

      m.fileType.orig = uniq([a.file_type_string, a.file_type_special]);
      m.fileType.ko = uniq([a.file_type_string, a.file_type_special].map((x) => (x ? translateFileType(String(x)) : x)));

      m.langs = uniq(opts.map((c) => LANG_OPTIONS[c]));
      m.langsOrig = uniq(opts.map((c) => LANG_OPTIONS_ORIG[c]));
      // 파일 용량: contents_file_size(바이트). 한국어 페이지의 '파일 용량' 값이 오면 그 값으로 덮어쓴다
      m.size = formatFileSize(a.contents_file_size) || formatFileSize(a.file_size);
      m.price = formatDlPrice(a);
      m.date = formatDate(a.regist_date);
      m.age = AGE_KO[a.age_category] || '';
      const voice = a.creaters && Array.isArray(a.creaters.voice_by) ? a.creaters.voice_by.map((v) => v && v.name) : [];
      m.voice = uniq(voice);
      m.intro = htmlToText(a.intro_s || '');

      const imgs = [];
      const pushImg = (x) => {
        if (!x) return;
        const src = typeof x === 'string' ? absImg(x) : absImg(x.relative_url || x.url || '');
        if (src && !imgs.some((i) => i.src === src)) imgs.push({ src, full: src });
      };
      pushImg(a.image_main);
      if (!imgs.length && a.work_image) pushImg(a.work_image);
      (Array.isArray(a.image_samples) ? a.image_samples : []).forEach(pushImg);
      m.images = imgs;
      m.stats = statsFromDlsiteApi(a);
      m.sources = { api: true };
      return m;
    }

    // 상품 정보 표의 항목명 → 필드 (한국어/일본어/영어 다중 대응)
    const DL_LABELS = {
      maker: ['서클명', '브랜드명', '저자', '출판사명', 'サークル名', 'ブランド名', '著者', '出版社名', 'Circle', 'Brand', 'Author', 'Publisher'],
      date: ['판매일', '販売日', 'Release date', '예고 개시일', '予告開始日'],
      workType: ['작품 형식', '作品形式', 'Product format'],
      fileType: ['파일 형식', 'ファイル形式', 'File format'],
      genres: ['장르', 'ジャンル', 'Genre'],
      langs: ['대응 언어', '対応言語', 'Supported languages'],
      size: ['파일 용량', 'ファイル容量', 'File size'],
      age: ['연령 지정', '年齢指定', 'Age'],
      voice: ['성우', '声優', 'Voice Actor'],
      series: ['시리즈명', 'シリーズ名', 'Series name'],
    };
    const LIST_FIELDS = ['workType', 'fileType', 'genres', 'langs', 'voice'];

    /** DLsite 작품 페이지 HTML(공식 한국어 페이지) → 정보 객체. 실패 시 null */
    function parseDlsiteHtml(html) {
      if (typeof html !== 'string' || html.length < 50) return null;
      const out = {
        title: '', maker: '', makerLabel: '', date: '', workType: [], fileType: [], genres: [],
        langs: [], size: '', age: '', voice: [], series: '', image: '',
      };
      const pairs = [];
      // 현재 레이아웃: <dt class="c-productInfo__key">…</dt><dd class="c-productInfo__value">…</dd>
      const re1 = /<dt\b[^>]*class="[^"]*c-productInfo__key[^"]*"[^>]*>([\s\S]*?)<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/g;
      for (const m of html.matchAll(re1)) pairs.push([m[1], m[2]]);
      // 구형 레이아웃: <table id="work_outline"> <th>…</th><td>…</td>
      if (!pairs.length) {
        const tables = html.match(/<table[^>]*id="work_(?:outline|maker)"[\s\S]*?<\/table>/g) || [];
        for (const t of tables) {
          for (const m of t.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>/g)) pairs.push([m[1], m[2]]);
        }
      }
      for (const [kRaw, vRaw] of pairs) {
        const key = htmlToText(kRaw);
        const field = Object.keys(DL_LABELS).find((f) => DL_LABELS[f].some((l) => key === l || key.startsWith(l)));
        if (!field) continue;
        if (LIST_FIELDS.includes(field)) {
          if (!out[field].length) out[field] = htmlToList(vRaw);
        } else if (!out[field]) {
          out[field] = htmlToList(vRaw).join(' ');
          if (field === 'maker') out.makerLabel = key.replace(/명$/, '');
        }
      }
      const h1 = html.match(/<h1\b[^>]*id="work_name"[^>]*>([\s\S]*?)<\/h1>/);
      if (h1) out.title = htmlToText(h1[1]);
      if (!out.title) {
        const og = html.match(/<meta\s+property="og:title"\s+content="([^"]*)"/);
        if (og) out.title = decodeEntities(og[1]).replace(/\s*\[[^\]]*\]\s*\|\s*DLsite.*$/, '').replace(/\s*\|\s*DLsite.*$/, '').trim();
      }
      const ogi = html.match(/<meta\s+property="og:image"\s+content="([^"]*)"/);
      if (ogi) out.image = absImg(decodeEntities(ogi[1]));
      out.stats = parseDlsiteStatsHtml(html);
      const hasData = out.title || out.genres.length || out.workType.length || out.maker;
      return hasData ? out : null;
    }

    /** API 모델에 한국어 HTML 정보를 합친다 (모델이 없으면 HTML 만으로 생성) */
    function mergeDlsite(model, info, id) {
      if (!info) return model;
      let m;
      if (!model) {
        m = emptyDlModel(String(id).toUpperCase());
        m.title.orig = info.title;
        m.maker = info.maker;
        if (info.makerLabel) m.makerLabel = info.makerLabel;
        m.tags = { orig: info.genres.slice(), ko: info.genres.slice() };
        m.workType = { orig: info.workType.slice(), ko: info.workType.slice() };
        m.fileType = { orig: info.fileType.slice(), ko: info.fileType.slice() };
        m.date = formatDate(info.date);
        m.age = info.age;
        m.voice = info.voice.slice();
        m.images = info.image ? [{ src: info.image, full: info.image }] : [];
      } else {
        m = Object.assign({}, model, {
          title: Object.assign({}, model.title),
          tags: Object.assign({}, model.tags),
          workType: Object.assign({}, model.workType),
          fileType: Object.assign({}, model.fileType),
        });
        if (info.workType.length) m.workType.ko = info.workType.slice();
        if (info.fileType.length) m.fileType.ko = info.fileType.slice();
        if (info.genres.length) {
          m.tags.ko = info.genres.slice();
          if (!m.tags.orig.length) m.tags.orig = info.genres.slice();
        }
        if (!m.maker && info.maker) m.maker = info.maker;
        if (!m.age && info.age) m.age = info.age;
        if (!m.voice.length && info.voice.length) m.voice = info.voice.slice();
        if (!m.images.length && info.image) m.images = [{ src: info.image, full: info.image }];
      }
      if (info.langs.length) {
        m.langs = info.langs.slice();
        m.langsOrig = info.langs.map(langToOrig);
      }
      if (!m.date && info.date) m.date = formatDate(info.date);
      if (info.size) m.size = info.size;
      m.stats = mergeStats(m.stats, info.stats);
      m.sources = Object.assign({}, m.sources, { html: true });
      return m;
    }

    /* ---------- Steam 파서 ---------- */

    /** Steam appdetails 응답 → 표시용 모델. 실패(success:false 포함) 시 null */
    function parseSteamApi(json, appid) {
      let data = json;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch (e) {
          return null;
        }
      }
      const id = String(parseInt(appid, 10));
      const e = data && typeof data === 'object' ? data[id] : null;
      if (!e || !e.success || !e.data || typeof e.data !== 'object' || !e.data.name) return null;
      const d = e.data;
      const genres = uniq((Array.isArray(d.genres) ? d.genres : []).map((g) => g && g.description));
      const imgs = [];
      const push = (src, full) => {
        if (src && /^https?:\/\//.test(src) && !imgs.some((i) => i.src === src)) imgs.push({ src, full: full || src });
      };
      push(d.header_image, d.header_image);
      (Array.isArray(d.screenshots) ? d.screenshots : []).forEach((s) => s && push(s.path_thumbnail, s.path_full));
      let price = '';
      if (d.is_free) price = '무료';
      else if (d.price_overview && d.price_overview.final_formatted) {
        price = d.price_overview.final_formatted;
        if (d.price_overview.discount_percent > 0) {
          price += ` · ${d.price_overview.discount_percent}% 할인` + (d.price_overview.initial_formatted ? ` (정가 ${d.price_overview.initial_formatted})` : '');
        }
      } else if (d.release_date && d.release_date.coming_soon) price = '출시 예정';
      const type = String(d.type || 'game');
      return {
        kind: 'steam', id, key: 'ST' + id, url: `https://store.steampowered.com/app/${id}/`,
        title: { orig: String(d.name), ko: '' },
        maker: uniq(d.developers).join(', '), makerLabel: '개발사', publisher: uniq(d.publishers).join(', '),
        workType: { orig: [type], ko: [STEAM_TYPE_KO[type] || type] },
        fileType: { orig: [], ko: [] },
        tags: { orig: genres, ko: genres.map(translateSteamGenre) },
        langs: [], langsText: htmlToText(d.supported_languages || '').replace(/\*/g, '').replace(/\s*,\s*/g, ', ').slice(0, 200),
        price, date: (d.release_date && d.release_date.date) || '', age: d.required_age ? `${d.required_age}세 이상` : '',
        voice: [], size: '', intro: htmlToText(d.short_description || ''), images: imgs, sources: { steam: true },
        // 리뷰 요약을 못 받을 때를 대비한 폴백: 추천(긍정 리뷰) 수
        stats: Object.assign(emptyStats(), { ratingCount: toNum(d.recommendations && d.recommendations.total) }),
      };
    }

    /* ---------- 판매량·평점 ---------- */
    // stats 모양: { sales: 숫자|null, rating: 숫자|null, ratingCount: 숫자|null, reviewDesc: 문자열, positivePct: 숫자|null }
    function emptyStats() {
      return { sales: null, rating: null, ratingCount: null, reviewDesc: '', positivePct: null };
    }
    /** "16,400" / 16400 / "4.67" → 숫자. 숫자가 아니면 null */
    function toNum(v) {
      if (v == null || v === '' || typeof v === 'boolean') return null;
      const n = typeof v === 'number' ? v : Number(String(v).replace(/[,\s]/g, ''));
      return isFinite(n) ? n : null;
    }
    function hasStats(s) {
      return !!s && (s.sales != null || s.rating != null || s.ratingCount != null || !!s.reviewDesc);
    }
    /** 두 stats 합치기: 앞쪽(a) 값을 우선하고 비어 있는 칸만 b 로 채운다 */
    function mergeStats(a, b) {
      const out = Object.assign(emptyStats(), a || {});
      for (const k of Object.keys(emptyStats())) {
        const empty = out[k] == null || out[k] === '';
        if (empty && b && b[k] != null && b[k] !== '') out[k] = b[k];
      }
      return out;
    }

    /** DLsite 작품 정보 ajax(/product/info/ajax?product_id=…) 응답 → stats. 실패 시 null */
    function parseDlsiteStats(json, id) {
      let data = json;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch (e) {
          return null;
        }
      }
      if (!data || typeof data !== 'object') return null;
      const a = data[id] || data[String(id).toUpperCase()] || (Array.isArray(data) ? data[0] : null) || Object.values(data)[0];
      if (!a || typeof a !== 'object') return null;
      const s = emptyStats();
      s.sales = toNum(a.dl_count);
      // 판매수 비공개 작품(VJ 등)은 dl_count:null, dl_count_total:0 → 0 을 판매량으로 보여 주지 않는다
      if (s.sales == null && toNum(a.dl_count_total) > 0) s.sales = toNum(a.dl_count_total);
      // 소수 둘째 자리 평균이 정확한 값. rate_average_star(50 = 5.0)는 반올림 값이라 마지막 대안으로만 쓴다
      s.rating = toNum(a.rate_average_2dp);
      if (s.rating == null && toNum(a.rate_average_star) != null) s.rating = toNum(a.rate_average_star) / 10;
      s.ratingCount = toNum(a.rate_count);
      if (s.rating === 0 && !s.ratingCount) s.rating = null; // 평가가 아직 없는 작품
      return hasStats(s) ? s : null;
    }

    /** DLsite 공식 API(product.json) 안에 들어 있는 평점(있으면) */
    function statsFromDlsiteApi(a) {
      const s = emptyStats();
      s.sales = toNum(a.dl_count);
      // rate_average_star 는 0.5 단위로 반올림된 값(4.67 → 50)이라 쓰지 않는다
      s.rating = toNum(a.rate_average_2dp);
      s.ratingCount = toNum(a.rate_count);
      return s;
    }

    /** DLsite 한국어/일본어/영어 페이지 HTML 의 판매수·평가 영역 → stats (없으면 null) */
    function parseDlsiteStatsHtml(html) {
      if (typeof html !== 'string') return null;
      const s = emptyStats();
      const SALES = ['판매수', '판매 수', '販売数', 'Sales', 'Downloads'];
      const RATE = ['평가', '評価', 'Rating'];
      // 신형: <dt class="c-productStatsItemPc__term">판매수:</dt><dd class="c-productStatsItemPc__value"><span class="c-productStatsPc__strong">263</span>…
      const re = /<dt\b[^>]*class="[^"]*c-productStats\w*__term[^"]*"[^>]*>([\s\S]*?)<\/dt>\s*<dd\b[^>]*>([\s\S]*?)(?=<\/dd>\s*<\/div>|<dt\b)/g;
      for (const m of html.matchAll(re)) {
        const key = htmlToText(m[1]).replace(/[:：]\s*$/, '').trim();
        const strong = m[2].match(/class="[^"]*__strong[^"]*"[^>]*>([\s\S]*?)<\/span>/);
        const val = strong ? toNum(htmlToText(strong[1])) : null;
        if (SALES.some((l) => key.startsWith(l)) && s.sales == null) s.sales = val;
        else if (RATE.some((l) => key.startsWith(l)) && s.rating == null) {
          s.rating = val;
          // 별 그림 다음의 <span>(24)</span> 가 평가 수 (별점별 내역 팝업 이전 부분만 본다)
          const head = m[2].split(/c-productStatsItemPc__popup|c-ratingDetail/)[0];
          const cnt = htmlToText(head).match(/\(\s*([\d,]+)\s*\)/);
          if (cnt) s.ratingCount = toNum(cnt[1]);
        }
      }
      // 구형: <dd class="point average_count">4.67</dd> / <dd class="count">(24)</dd> / <span class="_dl_count_…">263</span>
      if (s.sales == null) {
        const m = html.match(/class="[^"]*_dl_count_[^"]*"[^>]*>\s*([\d,]+)\s*</);
        if (m) s.sales = toNum(m[1]);
      }
      if (s.rating == null) {
        const m = html.match(/class="[^"]*average_count[^"]*"[^>]*>\s*([\d.]+)\s*</);
        if (m) s.rating = toNum(m[1]);
      }
      return hasStats(s) ? s : null;
    }

    /**
     * Steam 공개 기준에 따른 평가 등급 (리뷰 10개 미만이면 '')
     * 95%↑·500개↑ 압도적으로 긍정적 / 80%↑·50개↑ 매우 긍정적 / 80%↑ 긍정적 / 70%↑ 대체로 긍정적 /
     * 40%↑ 복합적 / 20%↑ 대체로 부정적 / 그 아래 부정적·매우 부정적(50개↑)·압도적으로 부정적(500개↑)
     */
    function steamReviewDesc(pct, total) {
      if (!(total >= 10) || pct == null) return '';
      if (pct >= 95 && total >= 500) return '압도적으로 긍정적';
      if (pct >= 80) return total >= 50 ? '매우 긍정적' : '긍정적';
      if (pct >= 70) return '대체로 긍정적';
      if (pct >= 40) return '복합적';
      if (pct >= 20) return '대체로 부정적';
      if (total >= 500) return '압도적으로 부정적';
      return total >= 50 ? '매우 부정적' : '부정적';
    }
    /**
     * Steam 리뷰 히스토그램(/appreviewhistogram/{id}) → stats. 리뷰가 없거나 실패 시 null
     * (appreviews?json=1 요약 주소는 2026-12-05 현재 브라우저·서버 모두 상점 첫 화면으로 넘어가 쓸 수 없음)
     */
    function parseSteamHistogram(json) {
      let data = json;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch (e) {
          return null;
        }
      }
      const r = data && data.success ? data.results : null;
      if (!r || !Array.isArray(r.rollups)) return null;
      let up = 0;
      let down = 0;
      for (const x of r.rollups) {
        up += toNum(x && x.recommendations_up) || 0;
        down += toNum(x && x.recommendations_down) || 0;
      }
      const total = up + down;
      if (!total) return null;
      const s = emptyStats();
      s.ratingCount = total;
      s.positivePct = Math.round((up / total) * 100);
      s.reviewDesc = steamReviewDesc((up / total) * 100, total);
      return s;
    }

    function formatCount(n) {
      return n == null ? '' : Math.round(n).toLocaleString('en-US');
    }
    /** 판매량 표시: 12345 → "12,345" */
    function formatSales(stats) {
      return stats && stats.sales != null && stats.sales >= 0 ? formatCount(stats.sales) : '';
    }
    /** 평점 표시. DLsite: "★ 4.85 (120)" / Steam: "매우 긍정적 · 긍정 92% (5,641개 리뷰)" */
    function formatRating(stats, kind) {
      const s = stats || {};
      if (kind === 'steam') {
        if (s.positivePct != null || s.reviewDesc) {
          const parts = [s.reviewDesc, s.positivePct != null ? `긍정 ${s.positivePct}%` : ''].filter(Boolean);
          return parts.join(' · ') + (s.ratingCount ? ` (${formatCount(s.ratingCount)}개 리뷰)` : '');
        }
        return s.ratingCount ? `추천 ${formatCount(s.ratingCount)}개` : '';
      }
      if (s.rating == null || !(s.rating > 0)) return '';
      return `★ ${s.rating.toFixed(2)}` + (s.ratingCount ? ` (${formatCount(s.ratingCount)})` : '');
    }

    /** 별점 채우기 비율(%): 4.88 → 97.6. 숫자가 아니거나 범위 밖이면 0~100 으로 자른다 */
    function starFillPercent(rating, max) {
      const top = Number(max) > 0 ? Number(max) : 5;
      const r = typeof rating === 'number' ? rating : rating == null || rating === '' ? NaN : Number(rating);
      if (!isFinite(r) || r <= 0) return 0;
      if (r >= top) return 100;
      return Math.round((r / top) * 1000) / 10;
    }
    /** Steam 긍정률(0~100%) → 5점 만점 환산 별점 (94% → 4.7) */
    function steamStars(positivePct) {
      const p = Number(positivePct);
      if (positivePct == null || !isFinite(p)) return null;
      return Math.round(Math.min(100, Math.max(0, p)) / 20 * 100) / 100;
    }

    // 작품 형식 배지 색 (DLsite 화면: 게임 장르는 보라 캡슐, 음성/음악/동영상 옵션은 파란 캡슐로 표시)
    const WORK_TYPE_TONE = {
      purple: ['롤플레잉', '시뮬레이션', 'ロールプレイング', 'シミュレーション', 'rpg', 'role-playing', 'roleplaying', 'simulation'],
      blue: ['음성 있음', '음악 있음', '동영상 있음', '音声あり', 'ボイスあり', '音楽あり', '動画あり', 'with voice', 'with music', 'with video', 'with movie'],
    };
    /** 작품 형식 항목 → 'purple' | 'blue' | 'neutral' */
    function workTypeTone(label) {
      const s = String(label == null ? '' : label).normalize('NFKC').toLowerCase().replace(/^#\s*/, '').replace(/\s+/g, ' ').trim();
      if (!s) return 'neutral';
      for (const tone of Object.keys(WORK_TYPE_TONE)) {
        if (WORK_TYPE_TONE[tone].some((x) => x.normalize('NFKC').toLowerCase() === s)) return tone;
      }
      return 'neutral';
    }

    /* ---------- Google 번역 응답 ---------- */
    function parseGoogleTranslate(json) {
      let data = json;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch (e) {
          return null;
        }
      }
      if (!Array.isArray(data) || !Array.isArray(data[0])) return null;
      const s = data[0].map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : '')).join('');
      return s.trim() || null;
    }

    /* ---------- 캐시 ---------- */
    /** 캐시 항목 {t: 저장시각(ms), data} 이 아직 유효한지 */
    function isFresh(entry, now, ttlMs) {
      if (!entry || typeof entry !== 'object' || entry.data == null || typeof entry.t !== 'number') return false;
      const age = now - entry.t;
      return age >= 0 && age < ttlMs;
    }

    // 캐시 구조 버전. 저장하는 정보가 바뀌면 올린다 → 옛 캐시는 자동으로 다시 받아온다.
    // 2: 판매량·평점(stats) 추가 / 3: 파일 용량(API 바이트값)·대응 언어 원문(langsOrig)·판매일 정규화
    const CACHE_VERSION = 3;
    // 캐시에 반드시 있어야 하는 칸 (없으면 옛 구조 → 다시 받아온다)
    const CACHE_REQUIRED = ['stats', 'date', 'langs', 'size'];
    /** 캐시를 그대로 써도 되는지: 기간 안 + 현재 캐시 버전 + 필수 칸 보유 */
    function isCacheUsable(entry, now, ttlMs) {
      if (!isFresh(entry, now, ttlMs)) return false;
      if (!(Number(entry.cv) >= CACHE_VERSION)) return false;
      const d = entry.data;
      if (!d || typeof d !== 'object' || !d.stats) return false;
      return CACHE_REQUIRED.every((k) => Object.prototype.hasOwnProperty.call(d, k));
    }

    /* ---------- 미리보기 표시 항목 (설정 체크박스) ---------- */
    const CARD_FIELDS = [
      ['sales', '판매수'], ['rating', '평가'], ['fileType', '파일 형식'], ['date', '판매일'],
      ['langs', '대응 언어'], ['size', '파일 용량'], ['tags', '태그'],
    ];
    /** 저장된 값 → 7개 항목 모두 들어 있는 {키: true/false} (없거나 이상한 값은 기본값 '켜짐') */
    function normalizeCardFields(v) {
      const src = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
      const out = {};
      for (const [k] of CARD_FIELDS) out[k] = typeof src[k] === 'boolean' ? src[k] : true;
      return out;
    }
    /** 표 칸 [키, 항목명, 값] 중 꺼진 항목을 뺀다. 설정 대상이 아닌 칸(작품 형식·성우 등)은 항상 표시 */
    function filterInfoRows(rows, fields) {
      const f = normalizeCardFields(fields);
      return (rows || []).filter((r) => !(r[0] in f) || f[r[0]]);
    }
    /** 판매수·평가 줄에 보일 부분: 값이 있고 켜진 것만. 빈 배열이면 줄 자체를 만들지 않는다 */
    function visibleStatsParts(stats, kind, fields) {
      const f = normalizeCardFields(fields);
      const s = stats || {};
      const parts = [];
      if (f.sales && formatSales(s)) parts.push('sales');
      const hasRating = kind === 'steam' ? s.positivePct != null || !!s.ratingCount : s.rating > 0;
      if (f.rating && hasRating) parts.push('rating');
      return parts;
    }

    /* ---------- 1코드 1미리보기 (중복 방지) ---------- */
    /**
     * 범위(scope)마다 코드별 '미리보기 주인'을 하나만 둔다.
     * claim(범위, 코드, 주인) → true 면 이 위치가 미리보기 버튼을 갖고, false 면 중복(바로가기만/없음).
     * 이전 주인이 화면에서 사라졌으면(isAlive=false) 새 위치가 주인이 된다.
     * 범위는 문자열(게시글 상세 'post:/s/…') 또는 객체(목록 행 요소) 모두 가능.
     */
    function createDedupe(isAlive) {
      const alive = typeof isAlive === 'function' ? isAlive : () => true;
      let strScopes = new Map();
      let objScopes = new WeakMap();
      const table = (scope) => {
        const isObj = scope && (typeof scope === 'object' || typeof scope === 'function');
        const store = isObj ? objScopes : strScopes;
        let m = store.get(scope);
        if (!m) {
          m = new Map();
          store.set(scope, m);
        }
        return m;
      };
      return {
        claim(scope, key, owner) {
          const k = String(key || '').toUpperCase();
          if (!k) return false;
          const m = table(scope);
          const cur = m.get(k);
          if (cur && cur !== owner && alive(cur)) return false;
          m.set(k, owner);
          return true;
        },
        owner(scope, key) {
          return table(scope).get(String(key || '').toUpperCase()) || null;
        },
        reset() {
          strScopes = new Map();
          objScopes = new WeakMap();
        },
      };
    }
    /** 한 텍스트/링크에서 감지된 코드들을 정규화하고 같은 코드는 하나로 (RJ012345 = rj012345 = DLsite URL) */
    function normalizeKeys(items) {
      const seen = new Set();
      return (items || []).filter((it) => {
        const k = it && it.key ? String(it.key).toUpperCase() : '';
        if (!k || seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    }

    /* ---------- SPA 주소 이동 감지 ---------- */
    /** 다른 페이지로 이동했는지: 경로·쿼리·해시 중 하나라도 바뀌면 이동 */
    function isRouteChange(prevHref, nextHref) {
      const parse = (u) => {
        try {
          const x = new URL(String(u), 'https://kone.gg/');
          return `${x.origin}${x.pathname.replace(/\/+$/, '') || '/'}?${x.search}#${x.hash.replace(/^#$/, '')}`;
        } catch (e) {
          return String(u || '');
        }
      };
      return parse(prevHref) !== parse(nextHref);
    }
    /** 주소 감시기: check() 를 부를 때마다 주소를 비교해 바뀌었으면 onChange(이전, 지금) 를 한 번 부른다 */
    function createRouteWatcher(getHref, onChange) {
      let last = getHref();
      return {
        check() {
          const now = getHref();
          if (!isRouteChange(last, now)) return false;
          const prev = last;
          last = now;
          onChange(prev, now);
          return true;
        },
        get last() {
          return last;
        },
      };
    }

    /* ---------- 글꼴: 학교안심 그림일기 ---------- */
    // 2026-12-06 확인: 사용자 PC 에 'Hakgyoansim Geurimilgi OTF R.otf' 설치됨.
    //   이름표 — 패밀리 'Hakgyoansim Geurimilgi OTF R' / 'Hakgyoansim Geurimilgi OTF', 한국어 '학교안심 그림일기 OTF R',
    //   전체 이름·PostScript 'HakgyoansimGeurimilgiOTF-R'.
    //   지원 글자: 한글·영문·숫자·★☆↗←→·히라가나·가타카나 O / 한자(日本語)·▸▾✕⧉☀🌙 X → 뒤에 일본어·기호 폴백 필요.
    const FONT_WEB_URL = 'https://cdn.jsdelivr.net/gh/projectnoonnu/2408-5@1.0/HakgyoansimGeurimilgiTTF-R.woff2';
    const FONT_WEB_FAMILY = 'SchoolSafetyPictureDiary';
    const FONT_LOCAL_NAMES = [
      'Hakgyoansim Geurimilgi OTF R', 'Hakgyoansim Geurimilgi OTF', 'Hakgyoansim Geurimilgi',
      '학교안심 그림일기 OTF R', '학교안심 그림일기',
    ];
    // local() 은 '전체 이름'·PostScript 이름으로 찾으므로 그 이름들도 함께
    const FONT_LOCAL_SRC = ['HakgyoansimGeurimilgiOTF-R', 'Hakgyoansim Geurimilgi OTF R', '학교안심 그림일기 OTF R', 'Hakgyoansim Geurimilgi OTF Regular', 'HakgyoansimGeurimilgiTTF-R'];
    const FONT_FALLBACK = [
      // 일본어(한자) — '원문 보기' 때 네모(□)로 깨지지 않게
      'Yu Gothic UI', 'Yu Gothic', 'Meiryo', 'Hiragino Sans', 'Noto Sans JP', 'Noto Sans CJK JP',
      // 한국어 기본
      'Pretendard', 'Apple SD Gothic Neo', 'Malgun Gothic', '맑은 고딕', 'Noto Sans KR',
      // 기호(▸ ▾ ✕ ⧉ ☀) · 이모지(🌙)
      'Segoe UI Symbol', 'Segoe UI Emoji', 'Apple Color Emoji', 'Noto Color Emoji', 'Segoe UI', 'system-ui', '-apple-system',
    ];
    // 일반 키워드(system-ui 등)는 따옴표 없이, 글꼴 이름은 따옴표로
    const q = (n) => (['system-ui', '-apple-system', 'sans-serif', 'monospace'].includes(n) ? n : `"${n}"`);
    /** 툴킷 전체에 쓰는 font-family (로컬 설치 글꼴 → 눈누 웹폰트 → 일본어·한국어·기호 폴백) */
    const FONT_STACK = [...FONT_LOCAL_NAMES, FONT_WEB_FAMILY, ...FONT_FALLBACK].map(q).join(',') + ',sans-serif';
    /** 문서 <head> 에 넣는 @font-face (Chromium 은 Shadow DOM 안의 @font-face 를 무시하므로 문서 쪽에 등록) */
    const FONT_FACE_CSS =
      `@font-face{font-family:"${FONT_WEB_FAMILY}";` +
      `src:${FONT_LOCAL_SRC.map((n) => `local("${n}")`).join(',')},url("${FONT_WEB_URL}") format("woff2");` +
      'font-weight:normal;font-style:normal;font-display:swap}';

    /* ---------- 테마 설정 ---------- */
    const THEMES = ['auto', 'light', 'dark'];
    function normalizeTheme(v) {
      return THEMES.includes(v) ? v : 'auto';
    }
    /** 설정값(auto/light/dark) + 사이트 테마 → 실제 적용할 테마 */
    function resolveTheme(pref, siteTheme) {
      const p = normalizeTheme(pref);
      if (p !== 'auto') return p;
      return siteTheme === 'dark' ? 'dark' : 'light';
    }

    function timeAgo(ts, now) {
      const s = Math.max(0, Math.floor((now - ts) / 1000));
      if (s < 60) return '방금';
      if (s < 3600) return `${Math.floor(s / 60)}분 전`;
      if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
      return `${Math.floor(s / 86400)}일 전`;
    }

    /* ---------- 테마(밝기) 판별 ---------- */
    /** CSS 색 문자열의 밝기(0~1). 판별 불가/투명이면 null */
    function colorLightness(str) {
      const s = String(str || '').trim().toLowerCase();
      let m = s.match(/^okl(?:ch|ab)\(\s*([\d.]+)(%?)/);
      if (m) return m[2] ? parseFloat(m[1]) / 100 : parseFloat(m[1]);
      m = s.match(/^lab\(\s*([\d.]+)(%?)/);
      if (m) return parseFloat(m[1]) / 100;
      m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)/);
      if (m) {
        if (m[4] != null) {
          const alpha = m[5] ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
          if (alpha === 0) return null;
        }
        return (0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3]) / 255;
      }
      return null;
    }

    /* ---------- 즐겨찾기 ---------- */
    function pick(model, field, lang) {
      const v = model && model[field];
      if (!v) return lang === 'list' ? [] : '';
      return v;
    }

    function makeFavorite(model, prev) {
      const arr = (x) => (Array.isArray(x) ? x.map(String) : []);
      const now = Date.now();
      return {
        key: model.key, kind: model.kind, id: model.id, url: model.url || '',
        title: { orig: (model.title && model.title.orig) || '', ko: (model.title && model.title.ko) || '' },
        maker: model.maker || '', makerLabel: model.makerLabel || '',
        tags: { orig: arr(pick(model, 'tags').orig), ko: arr(pick(model, 'tags').ko) },
        workType: { orig: arr(pick(model, 'workType').orig), ko: arr(pick(model, 'workType').ko) },
        fileType: { orig: arr(pick(model, 'fileType').orig), ko: arr(pick(model, 'fileType').ko) },
        date: model.date || '', price: model.price || '',
        langs: arr(model.langs), langsOrig: arr(model.langsOrig), langsText: model.langsText || '', size: model.size || '',
        stats: hasStats(model.stats) ? mergeStats(model.stats) : (prev && prev.stats) || null,
        images: (Array.isArray(model.images) ? model.images : []).slice(0, 12),
        memo: (prev && prev.memo) || '',
        addedAt: (prev && prev.addedAt) || now,
        updatedAt: now,
      };
    }

    function favTags(fav, lang) {
      const t = (fav && fav.tags) || {};
      const list = lang === 'orig' ? t.orig : t.ko;
      return (list && list.length ? list : t.ko || t.orig || []).map(String);
    }
    function normalize(s) {
      return String(s == null ? '' : s).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
    }

    /** 즐겨찾기 검색(제목·코드·메모·제작자·태그) + 태그 필터(선택한 태그 모두 포함) */
    function filterFavorites(list, opts) {
      const o = opts || {};
      const terms = normalize(o.query).split(' ').filter(Boolean);
      const tags = Array.isArray(o.tags) ? o.tags : [];
      const lang = o.lang === 'orig' ? 'orig' : 'ko';
      return (list || []).filter((f) => {
        if (!f) return false;
        const hay = normalize(
          [f.key, f.id, f.title && f.title.orig, f.title && f.title.ko, f.maker, f.memo, ...favTags(f, 'ko'), ...favTags(f, 'orig')].join(' \u0001 ')
        );
        if (!terms.every((t) => hay.includes(t))) return false;
        if (!tags.length) return true;
        const own = new Set(favTags(f, lang));
        return tags.every((t) => own.has(t));
      });
    }

    /** 즐겨찾기 전체의 태그 목록 (많이 쓰인 순) */
    function collectTags(list, lang) {
      const count = new Map();
      for (const f of list || []) for (const t of new Set(favTags(f, lang))) count.set(t, (count.get(t) || 0) + 1);
      return [...count.entries()].map(([tag, n]) => ({ tag, count: n })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'ko'));
    }

    function sanitizeStats(v) {
      if (!v || typeof v !== 'object') return null;
      const num = (n) => (typeof n === 'number' && isFinite(n) ? n : null);
      const s = { sales: num(v.sales), rating: num(v.rating), ratingCount: num(v.ratingCount), reviewDesc: typeof v.reviewDesc === 'string' ? v.reviewDesc.slice(0, 40) : '', positivePct: num(v.positivePct) };
      return hasStats(s) ? s : null;
    }

    function sanitizeFav(x) {
      const strArr = (v) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string').slice(0, 100) : []);
      const pair = (v) => ({ orig: strArr(v && v.orig), ko: strArr(v && v.ko) });
      const safeUrl = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : '');
      const str = (v) => (typeof v === 'string' ? v : '');
      return {
        key: x.key, kind: x.key.startsWith('ST') ? 'steam' : 'dlsite', id: x.key.startsWith('ST') ? x.key.slice(2) : x.key,
        url: safeUrl(x.url), title: { orig: str(x.title.orig), ko: str(x.title.ko) },
        maker: str(x.maker), makerLabel: str(x.makerLabel), tags: pair(x.tags), workType: pair(x.workType), fileType: pair(x.fileType),
        date: str(x.date), price: str(x.price),
        langs: strArr(x.langs), langsOrig: strArr(x.langsOrig), langsText: str(x.langsText).slice(0, 300), size: str(x.size).slice(0, 30),
        stats: sanitizeStats(x.stats),
        images: (Array.isArray(x.images) ? x.images : [])
          .filter((i) => i && safeUrl(i.src))
          .slice(0, 12)
          .map((i) => ({ src: safeUrl(i.src), full: safeUrl(i.full) || safeUrl(i.src) })),
        memo: str(x.memo).slice(0, 5000),
        addedAt: Number(x.addedAt) || Date.now(), updatedAt: Number(x.updatedAt) || Date.now(),
      };
    }

    function serializeFavorites(favMap) {
      return JSON.stringify({ app: 'kone-toolkit', type: 'favorites', version: VERSION, exportedAt: new Date().toISOString(), items: Object.values(favMap || {}) }, null, 2);
    }

    /** 백업 JSON 문자열 → 검증된 즐겨찾기 목록 */
    function parseFavoritesBackup(text) {
      let data;
      try {
        data = JSON.parse(String(text || ''));
      } catch (e) {
        return { ok: false, error: 'JSON 형식이 아니에요. [JSON 내보내기]로 만든 파일인지 확인해 주세요.' };
      }
      let items = [];
      if (Array.isArray(data)) items = data;
      else if (data && Array.isArray(data.items)) items = data.items;
      else if (data && typeof data === 'object') items = Object.values(data);
      const valid = items.filter((x) => x && typeof x === 'object' && isValidKey(x.key) && x.title && typeof x.title === 'object').map(sanitizeFav);
      if (!valid.length) return { ok: false, error: '가져올 수 있는 즐겨찾기 항목을 찾지 못했어요.' };
      return { ok: true, items: valid, skipped: items.length - valid.length };
    }

    /** 기존 즐겨찾기와 가져온 항목 합치기 (메모는 비어 있지 않은 쪽 유지) */
    function mergeFavorites(current, incoming) {
      const out = Object.assign({}, current);
      let added = 0;
      let updated = 0;
      for (const f of incoming || []) {
        const old = out[f.key];
        if (old) {
          out[f.key] = Object.assign({}, old, f, { memo: f.memo || old.memo || '', addedAt: Math.min(old.addedAt || f.addedAt, f.addedAt || old.addedAt) });
          updated++;
        } else {
          out[f.key] = f;
          added++;
        }
      }
      return { favs: out, added, updated };
    }

    return {
      DAY, VERSION,
      base64Encode, base64Decode,
      isWebUrl, isReadableText, isBase64Candidate, decodeBase64Auto, findBase64InText,
      detectInText, detectInHref, itemUrl, isValidKey, dlItem, steamItem, RE_QUICK,
      WORK_TYPES, OPTION_FLAGS, FILE_TYPES, GENRE_KO, STEAM_GENRE_KO, translateGenre, translateFileType, translateSteamGenre,
      decodeEntities, htmlToText, htmlToList, dlsiteUrl,
      parseDlsiteApi, parseDlsiteHtml, mergeDlsite, parseSteamApi, parseGoogleTranslate,
      parseDlsiteStats, parseDlsiteStatsHtml, parseSteamHistogram, steamReviewDesc, mergeStats, hasStats, formatSales, formatRating,
      starFillPercent, steamStars, workTypeTone,
      isFresh, isCacheUsable, CACHE_VERSION, timeAgo, colorLightness, formatDate, formatFileSize, langToOrig,
      createDedupe, normalizeKeys, isRouteChange, createRouteWatcher,
      FONT_STACK, FONT_FACE_CSS, FONT_WEB_URL, FONT_WEB_FAMILY, FONT_LOCAL_NAMES,
      CARD_FIELDS, normalizeCardFields, filterInfoRows, visibleStatsParts, THEMES, normalizeTheme, resolveTheme,
      makeFavorite, filterFavorites, collectTags, favTags, parseFavoritesBackup, serializeFavorites, mergeFavorites,
    };
  })();

  // Node(테스트)에서 불러온 경우: 순수 로직만 내보내고 끝낸다.
  if (typeof module === 'object' && module && module.exports) {
    module.exports = Core;
    return;
  }
  if (typeof document === 'undefined') return;

  /* =====================================================================
   * 2부. 브라우저 (Tampermonkey)
   * ===================================================================== */

  // 중복 실행 방지 (로더와 본 스크립트를 동시에 설치한 경우 등)
  if (document.documentElement.hasAttribute('data-kt-loaded')) return;
  document.documentElement.setAttribute('data-kt-loaded', VERSION);

  const KEY = { settings: 'kt:settings', favs: 'kt:favs', errors: 'kt:errors', cachePrefix: 'kt:c:' };
  // sv: 설정 형식 버전. 2 = 목록 감지 기본 켜짐 + Base64 자동 해독 추가
  // theme: 'auto'(kone 사이트 따라가기) | 'light' | 'dark', cardFields: 미리보기 표시 항목 7개 (기본 모두 켜짐)
  const DEFAULT_SETTINGS = { sv: 2, lang: 'ko', translate: true, scanLists: true, b64Auto: true, ttlDays: 7, theme: 'auto', cardFields: Core.normalizeCardFields(null) };

  /* ---------- 오류 기록 ---------- */
  const Log = {
    mem: [],
    error(where, err) {
      const msg = err && err.message ? err.message : String(err);
      const rec = { t: Date.now(), where: String(where), msg: msg.slice(0, 300) };
      this.mem.push(rec);
      if (this.mem.length > 50) this.mem.shift();
      try {
        const arr = GM_getValue(KEY.errors, []);
        const list = Array.isArray(arr) ? arr : [];
        list.push(rec);
        GM_setValue(KEY.errors, list.slice(-50));
      } catch (e) {
        /* 저장소 자체 오류는 메모리에만 남긴다 */
      }
      try {
        console.warn('[kone-toolkit]', where, err);
      } catch (e) {
        /* 무시 */
      }
    },
    all() {
      try {
        const arr = GM_getValue(KEY.errors, []);
        return Array.isArray(arr) ? arr : this.mem.slice();
      } catch (e) {
        return this.mem.slice();
      }
    },
    clear() {
      this.mem = [];
      try {
        GM_deleteValue(KEY.errors);
      } catch (e) {
        /* 무시 */
      }
    },
  };

  /* ---------- 저장소 ---------- */
  const Store = {
    get(k, d) {
      try {
        const v = GM_getValue(k);
        return v === undefined ? d : v;
      } catch (e) {
        Log.error('저장소 읽기', e);
        return d;
      }
    },
    set(k, v) {
      try {
        GM_setValue(k, v);
        return true;
      } catch (e) {
        Log.error('저장소 쓰기', e);
        return false;
      }
    },
    del(k) {
      try {
        GM_deleteValue(k);
      } catch (e) {
        Log.error('저장소 삭제', e);
      }
    },
    keys() {
      try {
        return GM_listValues() || [];
      } catch (e) {
        Log.error('저장소 목록', e);
        return [];
      }
    },
  };

  let settings = (() => {
    const saved = Object.assign({}, Store.get(KEY.settings, {}));
    if (!(saved.sv >= 2)) {
      // 이전 버전 설정 이전: 목록 감지는 이제 기본으로 켬
      saved.scanLists = true;
      saved.sv = 2;
    }
    const s = Object.assign({}, DEFAULT_SETTINGS, saved);
    s.theme = Core.normalizeTheme(s.theme);
    s.cardFields = Core.normalizeCardFields(s.cardFields);
    return s;
  })();
  const settingsListeners = new Set();
  /** 설정 저장 + 열려 있는 화면(카드·팝업·테마)에 즉시 반영 */
  function saveSettings(patch) {
    settings = Object.assign({}, settings, patch);
    settings.theme = Core.normalizeTheme(settings.theme);
    settings.cardFields = Core.normalizeCardFields(settings.cardFields);
    Store.set(KEY.settings, settings);
    for (const fn of [...settingsListeners]) {
      try {
        fn(settings, patch);
      } catch (e) {
        Log.error('설정 반영', e);
      }
    }
  }
  function onSettings(fn) {
    settingsListeners.add(fn);
    return () => settingsListeners.delete(fn);
  }

  /* ---------- 통신 ---------- */
  function hostOf(url) {
    try {
      return new URL(url).hostname;
    } catch (e) {
      return url;
    }
  }
  function httpGet(url, opts) {
    const o = opts || {};
    return new Promise((resolve, reject) => {
      try {
        GM_xmlhttpRequest({
          method: 'GET',
          url,
          headers: o.headers || {},
          timeout: o.timeout || 15000,
          onload: (r) => resolve({ status: r.status, text: r.responseText || '', url: r.finalUrl || url }),
          onerror: () => reject(new Error(`${hostOf(url)}에 연결하지 못했어요 (네트워크 오류 또는 차단)`)),
          ontimeout: () => reject(new Error(`${hostOf(url)} 응답 시간이 초과됐어요`)),
          onabort: () => reject(new Error(`${hostOf(url)} 요청이 취소됐어요`)),
        });
      } catch (e) {
        reject(e);
      }
    });
  }
  async function httpJson(url, opts) {
    const r = await httpGet(url, opts);
    if (r.status < 200 || r.status >= 300) throw new Error(`${hostOf(url)} 응답 오류 (HTTP ${r.status})`);
    try {
      return JSON.parse(r.text);
    } catch (e) {
      throw new Error(`${hostOf(url)} 응답을 해석하지 못했어요`);
    }
  }

  class NotFoundError extends Error {}

  const Api = {
    async dlsiteApi(id) {
      const j = await httpJson(`https://www.dlsite.com/maniax/api/=/product.json?workno=${encodeURIComponent(id)}&locale=ko_KR`);
      return Core.parseDlsiteApi(j, id);
    },
    /** 판매량·평점 (DLsite 작품 페이지가 쓰는 ajax). 실패해도 다른 정보 표시는 계속된다 */
    async dlsiteStats(id) {
      // maniax 주소로 RJ·VJ 모두 조회됨 (2026-12-05 확인)
      const j = await httpJson(`https://www.dlsite.com/maniax/product/info/ajax?product_id=${encodeURIComponent(id)}&cdn_cache_min=1`);
      return Core.parseDlsiteStats(j, id);
    },
    /** Steam 리뷰 평가 (월/주별 추천·비추천 합계). 실패하면 appdetails 의 추천 수로 대체 */
    async steamReviews(appid) {
      const j = await httpJson(`https://store.steampowered.com/appreviewhistogram/${encodeURIComponent(appid)}?l=koreana&review_score_preference=0`);
      return Core.parseSteamHistogram(j);
    },
    async dlsiteHtml(id, site) {
      const s = site || (id.startsWith('VJ') ? 'pro' : 'maniax');
      const urls = [
        `https://www.dlsite.com/${s}/work/=/product_id/${id}.html?locale=ko_KR`,
        `https://www.dlsite.com/${s}/announce/=/product_id/${id}.html?locale=ko_KR`,
      ];
      let lastErr = null;
      for (const u of urls) {
        try {
          const r = await httpGet(u, { timeout: 20000 });
          if (r.status === 200) {
            const info = Core.parseDlsiteHtml(r.text);
            if (info) return info;
          }
        } catch (e) {
          lastErr = e;
        }
      }
      if (lastErr) throw lastErr;
      return null;
    },
    async steam(appid) {
      // 한국어 우선 → (지역 제한 대비) 미국 지역 한국어 → 영어
      const tries = [['koreana', ''], ['koreana', 'us'], ['english', 'us']];
      let lastErr = null;
      for (const [l, cc] of tries) {
        try {
          const j = await httpJson(`https://store.steampowered.com/api/appdetails?appids=${encodeURIComponent(appid)}&l=${l}${cc ? '&cc=' + cc : ''}`);
          const m = Core.parseSteamApi(j, appid);
          if (m) {
            m.lang = l;
            return m;
          }
        } catch (e) {
          lastErr = e;
        }
      }
      if (lastErr) throw lastErr;
      return null;
    },
    async translate(text) {
      const j = await httpJson('https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=ko&dt=t&q=' + encodeURIComponent(text));
      return Core.parseGoogleTranslate(j);
    },
  };

  /* ---------- 데이터(캐시 + 백그라운드 보강) ---------- */
  const Data = {
    subs: new Map(),
    inflight: new Map(),
    enriching: new Set(),
    ttl() {
      return Math.max(1, Number(settings.ttlDays) || 7) * Core.DAY;
    },
    read(key) {
      const e = Store.get(KEY.cachePrefix + key, null);
      // 옛 버전 캐시(판매량·평점 없음)는 null → 자동으로 다시 받아온다
      return Core.isCacheUsable(e, Date.now(), this.ttl()) ? e.data : null;
    },
    write(model) {
      model.cachedAt = Date.now();
      Store.set(KEY.cachePrefix + model.key, { t: model.cachedAt, v: VERSION, cv: Core.CACHE_VERSION, data: model });
    },
    subscribe(key, fn) {
      if (!this.subs.has(key)) this.subs.set(key, new Set());
      this.subs.get(key).add(fn);
      return () => {
        const s = this.subs.get(key);
        if (s) s.delete(fn);
      };
    },
    emit(model) {
      if (Favs.has(model.key)) Favs.refreshFrom(model);
      const s = this.subs.get(model.key);
      if (s) {
        for (const fn of [...s]) {
          try {
            fn(model);
          } catch (e) {
            Log.error('화면 갱신', e);
          }
        }
      }
    },
    /** 기본 정보를 돌려주고, 번역/한국어 페이지 보강은 뒤에서 진행해 emit 한다 */
    async ensure(item, force) {
      if (!force) {
        const cached = this.read(item.key);
        if (cached) {
          this.enrich(cached);
          return cached;
        }
      }
      if (!this.inflight.has(item.key)) {
        const p = this.fetchBase(item).finally(() => this.inflight.delete(item.key));
        this.inflight.set(item.key, p);
      }
      const model = await this.inflight.get(item.key);
      this.enrich(model);
      return model;
    },
    async fetchBase(item) {
      let model = null;
      if (item.kind === 'steam') {
        const [base, rev] = await Promise.allSettled([Api.steam(item.id), Api.steamReviews(item.id)]);
        if (base.status === 'rejected') throw base.reason;
        model = base.value;
        if (rev.status === 'rejected') Log.error(`Steam 리뷰 요약 (${item.id})`, rev.reason);
        if (model) model.stats = Core.mergeStats(rev.status === 'fulfilled' ? rev.value : null, model.stats);
      } else {
        let apiErr = null;
        const statsP = Api.dlsiteStats(item.id).catch((e) => {
          Log.error(`DLsite 판매량·평점 (${item.id})`, e);
          return null;
        });
        try {
          model = await Api.dlsiteApi(item.id);
        } catch (e) {
          apiErr = e;
          Log.error(`DLsite API (${item.id})`, e);
        }
        const stats = await statsP;
        if (!model) {
          // API 가 비었거나 실패 → 한국어 HTML 페이지로 대체
          let info = null;
          try {
            info = await Api.dlsiteHtml(item.id);
          } catch (e) {
            if (apiErr) throw apiErr;
            throw e;
          }
          if (info) model = Core.mergeDlsite(null, info, item.id);
          else if (apiErr) throw apiErr;
        }
        // ajax 값 우선, 비어 있는 칸은 API/HTML 값으로 (HTML 보강 때 한 번 더 채워짐)
        if (model) model.stats = Core.mergeStats(stats, model.stats);
      }
      if (!model) throw new NotFoundError('작품 정보를 찾을 수 없어요.');
      model.fetchedAt = Date.now();
      this.write(model);
      return model;
    },
    enrich(model) {
      if (model.kind !== 'dlsite' || this.enriching.has(model.key)) return;
      const needHtml = !(model.sources && model.sources.html);
      const needTr = settings.translate && !model.title.ko && !!model.title.orig;
      if (!needHtml && !needTr) return;
      this.enriching.add(model.key);
      let current = model;
      const tasks = [];
      if (needHtml) {
        tasks.push(
          Api.dlsiteHtml(model.id, model.site)
            .then((info) => {
              if (!info) return;
              const merged = Core.mergeDlsite(current, info, model.id);
              merged.title = Object.assign({}, current.title);
              current = merged;
              this.write(current);
              this.emit(current);
            })
            .catch((e) => Log.error(`DLsite 한국어 페이지 (${model.id})`, e))
        );
      }
      if (needTr) {
        tasks.push(
          Api.translate(model.title.orig)
            .then((ko) => {
              if (!ko) return;
              current = Object.assign({}, current, { title: Object.assign({}, current.title, { ko }) });
              this.write(current);
              this.emit(current);
            })
            .catch((e) => {
              Log.error(`제목 번역 (${model.id})`, e);
              current = Object.assign({}, current, { trFailed: true });
              this.emit(current);
            })
        );
      }
      Promise.allSettled(tasks).then(() => this.enriching.delete(model.key));
    },
    clearCache() {
      let n = 0;
      for (const k of Store.keys()) {
        if (String(k).startsWith(KEY.cachePrefix)) {
          Store.del(k);
          n++;
        }
      }
      return n;
    },
    cacheCount() {
      return Store.keys().filter((k) => String(k).startsWith(KEY.cachePrefix)).length;
    },
  };

  /* ---------- 즐겨찾기 ---------- */
  const Favs = {
    listeners: new Set(),
    all() {
      const o = Store.get(KEY.favs, {});
      return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
    },
    list() {
      return Object.values(this.all()).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
    },
    has(key) {
      return !!this.all()[key];
    },
    get(key) {
      return this.all()[key] || null;
    },
    save(o) {
      Store.set(KEY.favs, o);
      for (const fn of [...this.listeners]) {
        try {
          fn();
        } catch (e) {
          Log.error('즐겨찾기 갱신', e);
        }
      }
    },
    add(model) {
      const o = this.all();
      o[model.key] = Core.makeFavorite(model, o[model.key]);
      this.save(o);
    },
    remove(key) {
      const o = this.all();
      delete o[key];
      this.save(o);
    },
    setMemo(key, memo) {
      const o = this.all();
      if (!o[key]) return;
      o[key] = Object.assign({}, o[key], { memo: String(memo).slice(0, 5000), updatedAt: Date.now() });
      this.save(o);
    },
    refreshFrom(model) {
      const o = this.all();
      if (!o[model.key]) return;
      o[model.key] = Core.makeFavorite(model, o[model.key]);
      Store.set(KEY.favs, o); // 화면 깜빡임 방지를 위해 리스너는 호출하지 않음
    },
    onChange(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    },
  };

  /* ---------- DOM 도우미 ---------- */
  function h(tag, props) {
    const el = document.createElement(tag);
    if (props) {
      for (const k of Object.keys(props)) {
        const v = props[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'value' || k === 'checked') el[k] = v;
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (let i = 2; i < arguments.length; i++) appendChildren(el, arguments[i]);
    return el;
  }
  function appendChildren(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach((x) => appendChildren(el, x));
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  function makeHost(tag, css) {
    const host = document.createElement(tag);
    host.setAttribute('data-kt', '');
    const root = host.attachShadow({ mode: 'open' });
    root.append(h('style', null, css + CSS_FONT_TUNE));
    Theme.track(host);
    return { host, root };
  }
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      try {
        GM_setClipboard(text, 'text');
        return true;
      } catch (e2) {
        Log.error('클립보드 복사', e2);
        return false;
      }
    }
  }
  function stopBubble(el, types) {
    (types || ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'dblclick', 'auxclick', 'keydown', 'keyup', 'keypress']).forEach((t) =>
      el.addEventListener(t, (e) => e.stopPropagation())
    );
  }

  /* ---------- 테마 (설정: 자동=kone.gg 추종 / 라이트 / 다크) ---------- */
  const Theme = {
    hosts: new Set(),
    current: 'light',
    detect() {
      return Core.resolveTheme(settings.theme, settings.theme === 'auto' ? this.site() : 'light');
    },
    /** kone.gg 사이트의 현재 테마 */
    site() {
      try {
        const de = document.documentElement;
        if (de.classList.contains('dark') || de.dataset.theme === 'dark' || de.dataset.mode === 'dark') return 'dark';
        if (de.classList.contains('light') || de.dataset.theme === 'light') return 'light';
        const L = Core.colorLightness(getComputedStyle(document.body).backgroundColor);
        if (L != null) return L < 0.5 ? 'dark' : 'light';
        const L2 = Core.colorLightness(getComputedStyle(de).backgroundColor);
        if (L2 != null) return L2 < 0.5 ? 'dark' : 'light';
        return window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      } catch (e) {
        return 'light';
      }
    },
    track(host) {
      this.hosts.add(host);
      host.setAttribute('data-kt-theme', this.current);
    },
    apply() {
      this.current = this.detect();
      for (const host of [...this.hosts]) {
        if (!host.isConnected && host !== UI.host) {
          this.hosts.delete(host);
          continue;
        }
        if (host.getAttribute('data-kt-theme') !== this.current) host.setAttribute('data-kt-theme', this.current);
      }
      if (UI.drawThemeBtn) UI.drawThemeBtn(); // 자동 모드에서 사이트 테마가 바뀐 경우 버튼 글자 갱신
    },
  };
  // 테마 설정을 바꾸면 새로고침 없이 모든 UI(런처·팝업·카드·배지)에 바로 적용
  onSettings((s, patch) => {
    if (patch && 'theme' in patch) Theme.apply();
  });

  /* ---------- 글꼴 상태 확인 ---------- */
  const Fonts = {
    /** 그 글꼴이 실제로 그려지는지: 폴백(monospace)과 글자 폭이 다르면 사용 중 */
    rendered(family) {
      try {
        const c = document.createElement('canvas').getContext('2d');
        const sample = '가나다라마바사 ABCdef 0123 ★';
        c.font = '32px monospace';
        const base = c.measureText(sample).width;
        c.font = `32px "${family}", monospace`;
        return Math.abs(c.measureText(sample).width - base) > 0.5;
      } catch (e) {
        return false;
      }
    },
    /** 어떤 경로로 그려지는지: 'local'(PC 설치) | 'web'(눈누 웹폰트) | 'none'(기본 글꼴로 대체) */
    status() {
      if (Core.FONT_LOCAL_NAMES.some((n) => this.rendered(n))) return 'local';
      if (this.rendered(Core.FONT_WEB_FAMILY)) return 'web';
      return 'none';
    },
    /** 로컬 글꼴이 없을 때만 웹폰트를 미리 받아 둔다. 실패하면 오류 기록(화면은 기본 글꼴로 계속) */
    watch() {
      if (!document.fonts || typeof document.fonts.load !== 'function') return;
      if (Core.FONT_LOCAL_NAMES.some((n) => this.rendered(n))) return;
      document.fonts.load(`16px "${Core.FONT_WEB_FAMILY}"`, '가A').then((list) => {
        if (!list || !list.length) Log.error('글꼴', new Error('학교안심 그림일기 웹폰트를 불러오지 못했어요 (기본 글꼴로 표시)'));
      }, (e) => Log.error('글꼴', e));
    },
  };

  /*
   * 손글씨 글꼴(학교안심 그림일기) 보정 — 모든 Shadow DOM 스타일 맨 뒤에 붙는다.
   * 같은 px 에서 기존 고딕보다 글자 폭이 약 12% 좁고(실측 367 vs 416) 획이 가늘어 작은 글자가 답답해 보이므로
   * 대부분 +1px, 줄간격은 조금 넉넉하게. 굵게(700)는 가짜 굵기로 뭉개지지 않도록 600 으로 낮춘다.
   */
  const CSS_FONT_TUNE = `
:host(:not(kt-btn):not(kt-b64)){font-size:15px;line-height:1.65}
:host{letter-spacing:.01em}
.btn{font-size:14px;font-weight:600}
.btn.sm{font-size:13.5px}
.chip{font-size:13.5px;line-height:1.55}
.msg{font-size:14px;line-height:1.6}
dl.info{font-size:15px;gap:5px 14px}
dl.info dt{font-weight:600}
.stats{font-size:14.5px}
.st-v{font-size:19px;font-weight:600}
.st-c,.st-d{font-size:14px}
.stars{font-size:18px}
.pill{font-size:13.5px;padding:3px 11px;font-weight:600}
.title{font-size:19px;font-weight:600;line-height:1.4}
.sub{font-size:14px}
.foot{font-size:13px}
.code{font-size:14.5px;font-weight:600}
.badge{font-size:13px;font-weight:600}
.grp > *{font-size:13px;font-weight:600;line-height:1.45}
:host([data-compact]) .grp > *{font-size:12px;line-height:1.4}
.b{font-size:13.5px}
.cp{font-size:12.5px;font-weight:600}
.tag{font-size:12px;font-weight:600}
:host([data-compact]) .b{font-size:12.5px}
.tab{font-size:14.5px;font-weight:600}
.phead strong{font-size:16.5px;font-weight:600}
.ta{font-size:15px;line-height:1.6}
.inp{font-size:15px}
.set{font-size:15px}
.fav .t{font-size:15px;font-weight:600}
.fav .s,.fav .memo{font-size:13.5px}
.empty{font-size:15px}
.log{font-size:13px;line-height:1.55}
h4{font-weight:600}
`;

  /* ---------- 공통 스타일 ---------- */
  const CSS_BASE = `
:host{all:initial;
  --font:${Core.FONT_STACK};
  --mono:${Core.FONT_STACK.replace(/,sans-serif$/, '')},ui-monospace,Consolas,monospace;
  --bg:#ffffff;--bg2:#f4f5f7;--bg3:#e8ebf0;--fg:#16181d;--fg2:#3f4753;--fg3:#5f6875;--line:#d3d8df;
  --accent:#1f56d6;--accent-weak:#e8efff;--accent-fg:#ffffff;--chip:#eef1f6;--chip-fg:#232c3b;
  --danger:#b42318;--danger-weak:#fdecea;--ok:#056b3c;--ok-weak:#e5f5ec;--warn:#8a3a06;--warn-weak:#fff3e0;
  --shadow:0 12px 32px rgba(15,20,30,.20);
  color:var(--fg);font-family:var(--font);font-size:14px;line-height:1.6;font-weight:400;letter-spacing:0;
}
:host([data-kt-theme=dark]){
  --bg:#1b1e24;--bg2:#23272f;--bg3:#2e343e;--fg:#eef0f3;--fg2:#cbd1da;--fg3:#a3acb9;--line:#3b424e;
  --accent:#86afff;--accent-weak:#1f2b45;--accent-fg:#0d1420;--chip:#2b313b;--chip-fg:#e3e8ef;
  --danger:#ff958b;--danger-weak:#3b2020;--ok:#74dca1;--ok-weak:#16301f;--warn:#ffc27a;--warn-weak:#3a2a14;
  --shadow:0 12px 32px rgba(0,0,0,.55);
}
*{box-sizing:border-box}
[hidden]{display:none !important}
button,input,textarea,select{font:inherit;color:inherit}
a{color:var(--accent)}
.btn{display:inline-flex;align-items:center;gap:4px;padding:5px 12px;border-radius:8px;border:1px solid var(--line);
  background:var(--bg);color:var(--fg);font-size:13px;font-weight:600;line-height:1.4;cursor:pointer;text-decoration:none;white-space:nowrap}
.btn:hover{background:var(--bg3)}
.btn:focus-visible,.chip:focus-visible,.tab:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.btn:disabled{opacity:.5;cursor:default}
.btn.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-fg)}
.btn.primary:hover{filter:brightness(1.08)}
.btn.danger{color:var(--danger);border-color:var(--danger)}
.btn.sm{padding:3px 9px;font-size:12.5px}
.btn.on{background:var(--accent-weak);border-color:var(--accent);color:var(--accent)}
.chip{display:inline-block;font-size:12.5px;padding:2px 10px;border-radius:999px;background:var(--chip);color:var(--chip-fg);
  border:1px solid transparent;line-height:1.6;cursor:default}
button.chip{cursor:pointer}
button.chip:hover{border-color:var(--accent)}
.chip.on{background:var(--accent);color:var(--accent-fg)}
.muted{color:var(--fg3)}
.msg{font-size:13px;padding:6px 10px;border-radius:8px;margin:6px 0}
.msg.ok{background:var(--ok-weak);color:var(--ok)}
.msg.error{background:var(--danger-weak);color:var(--danger)}
.msg.info{background:var(--bg2);color:var(--fg2)}
dl.info{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:4px 14px;margin:8px 0;font-size:14px}
dl.info dt{color:var(--fg3);font-weight:600}
dl.info dd{margin:0;color:var(--fg);overflow-wrap:anywhere}
/* 판매수·평가 (DLsite 화면처럼 숫자·별은 빨간색) */
.stats{display:flex;flex-wrap:wrap;align-items:center;gap:4px 18px;margin:8px 0 4px;font-size:13.5px}
.st{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.st-l{color:var(--fg)}
.st-v{color:var(--kt-red);font-size:17px;font-weight:700;line-height:1.2}
.st-c,.st-d{color:var(--fg2);font-size:13px}
.stars{position:relative;display:inline-block;font-size:17px;line-height:1;letter-spacing:1px;white-space:nowrap}
.stars-bg{color:var(--kt-star-empty)}
.stars-fill{position:absolute;left:0;top:0;overflow:hidden;color:var(--kt-red)}
/* 작품 형식 캡슐 배지 */
.pills{display:inline-flex;flex-wrap:wrap;gap:4px 6px;vertical-align:middle}
.pill{display:inline-block;padding:3px 10px;border-radius:9999px;font-size:12.5px;line-height:1.4;font-weight:600;
  background:var(--chip);color:var(--chip-fg);white-space:nowrap}
.pill.purple{background:var(--kt-purple-bg);color:var(--kt-purple-fg)}
.pill.blue{background:var(--kt-blue-bg);color:var(--kt-blue-fg)}
/* 체크박스·라디오·스크롤바 등 브라우저 기본 부품도 테마에 맞춘다 */
:host{color-scheme:light}
:host([data-kt-theme=dark]){color-scheme:dark}
input[type=radio],input[type=checkbox]{accent-color:var(--accent)}
:host{--kt-red:#cc0000;--kt-star-empty:#d6d9de;--kt-purple-bg:#f1eafd;--kt-purple-fg:#5f31b0;--kt-blue-bg:#e3eefc;--kt-blue-fg:#1c4f9c}
:host([data-kt-theme=dark]){--kt-red:#ff6b6b;--kt-star-empty:#4a515d;--kt-purple-bg:#33264d;--kt-purple-fg:#d4bfff;--kt-blue-bg:#1c2d4a;--kt-blue-fg:#a9c8ff}
.tags{display:flex;flex-wrap:wrap;gap:6px}
/* 이미지 슬라이드 */
.car{position:relative;background:var(--bg2);border:1px solid var(--line);border-radius:10px;overflow:hidden}
.car .view{display:flex;align-items:center;justify-content:center;aspect-ratio:4/3;background:#0d0f13;cursor:zoom-in}
.car img{max-width:100%;max-height:100%;object-fit:contain;display:block}
.car .broken{color:#c8ced8;font-size:13px;padding:20px;text-align:center}
.car .nav{position:absolute;top:50%;transform:translateY(-50%);width:34px;height:34px;border-radius:50%;border:none;
  background:rgba(0,0,0,.55);color:#fff;font-size:18px;line-height:34px;text-align:center;cursor:pointer;padding:0}
.car .nav:hover{background:rgba(0,0,0,.8)}
.car .prev{left:6px}.car .next{right:6px}
.car .bar{display:flex;align-items:center;justify-content:center;gap:6px;padding:6px 8px;flex-wrap:wrap}
.car .dot{width:8px;height:8px;border-radius:50%;border:none;padding:0;background:var(--line);cursor:pointer}
.car .dot.on{background:var(--accent)}
.car .count{font-size:12px;color:var(--fg3);font-variant-numeric:tabular-nums}
.noimg{display:flex;align-items:center;justify-content:center;aspect-ratio:4/3;background:var(--bg2);border:1px dashed var(--line);
  border-radius:10px;color:var(--fg3);font-size:13px}
`;

  /* ---------- 이미지 슬라이드(캐러셀) ---------- */
  function buildCarousel(images, state, onOpen) {
    const list = (images || []).filter((i) => i && i.src);
    if (!list.length) return h('div', { class: 'noimg' }, '이미지가 없어요');
    let idx = Math.min(state.imgIndex || 0, list.length - 1);
    const img = h('img', { referrerpolicy: 'no-referrer', alt: '작품 이미지', decoding: 'async' });
    const broken = h('div', { class: 'broken', hidden: true }, '이미지를 불러오지 못했어요');
    img.addEventListener('error', () => {
      img.hidden = true;
      broken.hidden = false;
    });
    img.addEventListener('load', () => {
      img.hidden = false;
      broken.hidden = true;
    });
    const view = h('div', { class: 'view', title: '클릭하면 크게 볼 수 있어요', role: 'button', tabindex: '0' }, img, broken);
    const open = () => onOpen && onOpen(list, idx);
    view.addEventListener('click', open);
    view.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      } else if (e.key === 'ArrowLeft') go(idx - 1);
      else if (e.key === 'ArrowRight') go(idx + 1);
    });
    const count = h('span', { class: 'count' });
    const dots = list.length > 1 && list.length <= 15
      ? list.map((_, i) => h('button', { class: 'dot', type: 'button', 'aria-label': `${i + 1}번째 이미지`, onclick: () => go(i) }))
      : [];
    function go(n) {
      idx = (n + list.length) % list.length;
      state.imgIndex = idx;
      img.hidden = false;
      broken.hidden = true;
      img.src = list[idx].src;
      count.textContent = `${idx + 1} / ${list.length}`;
      dots.forEach((d, i) => d.classList.toggle('on', i === idx));
    }
    const car = h(
      'div',
      { class: 'car' },
      view,
      list.length > 1 ? h('button', { class: 'nav prev', type: 'button', 'aria-label': '이전 이미지', onclick: () => go(idx - 1) }, '‹') : null,
      list.length > 1 ? h('button', { class: 'nav next', type: 'button', 'aria-label': '다음 이미지', onclick: () => go(idx + 1) }, '›') : null,
      h('div', { class: 'bar' }, dots, count)
    );
    go(idx);
    return car;
  }

  /* ---------- 표시용 값 선택 (한국어/원문) ---------- */
  function langPick(pair, lang) {
    if (!pair) return [];
    const v = lang === 'orig' ? pair.orig : pair.ko;
    return v && v.length ? v : (lang === 'orig' ? pair.ko : pair.orig) || [];
  }
  // 표 칸: [항목명, 글자 또는 화면 요소]. 판매수·평가는 표 위의 별도 줄(buildStatsLine)에 DLsite 처럼 표시한다.
  // 행: [설정 키, 항목명, 값]. 설정 키가 CARD_FIELDS 에 있으면 [진단/설정]의 체크박스로 켜고 끈다.
  function infoRows(m, lang) {
    const rows = [];
    const add = (key, label, value) => {
      if (value instanceof Node) rows.push([key, label, value]);
      else if (value && (!Array.isArray(value) || value.length)) rows.push([key, label, Array.isArray(value) ? value.join(', ') : value]);
    };
    // 제작사(서클/개발사)·가격·연령 지정은 표시하지 않는다 (제작사는 즐겨찾기 검색용으로 저장만 유지)
    if (m.kind === 'steam') {
      add('workType', '종류', langPick(m.workType, lang));
      add('date', '출시일', m.date);
      add('langs', '지원 언어', m.langsText);
      // Steam 은 파일 용량 정보를 제공하지 않으므로 칸을 만들지 않는다
    } else {
      const wt = langPick(m.workType, lang);
      if (wt.length) add('workType', '작품 형식', buildWorkTypePills(wt));
      add('fileType', '파일 형식', langPick(m.fileType, lang));
      add('date', '판매일', m.date);
      add('voice', '성우', m.voice);
      add('langs', '대응 언어', lang === 'orig' && m.langsOrig && m.langsOrig.length ? m.langsOrig : m.langs);
      add('size', '파일 용량', m.size);
    }
    return Core.filterInfoRows(rows, settings.cardFields);
  }
  /** 작품 형식 → 캡슐 배지 (롤플레잉·시뮬레이션 보라 / 음성·음악·동영상 있음 파랑 / 나머지 중립) */
  function buildWorkTypePills(list) {
    return h('span', { class: 'pills' }, list.map((t) => h('span', { class: 'pill ' + Core.workTypeTone(t) }, t)));
  }
  /** 별 5개: 회색 바탕 위에 빨간 별을 percent% 너비만큼 겹친다 */
  function buildStars(percent, label) {
    const fill = h('span', { class: 'stars-fill', 'aria-hidden': 'true' }, '★★★★★');
    fill.style.width = `${Math.max(0, Math.min(100, percent))}%`;
    return h('span', { class: 'stars', role: 'img', 'aria-label': label }, h('span', { class: 'stars-bg', 'aria-hidden': 'true' }, '★★★★★'), fill);
  }
  /** "판매수: 19,947   평가: ★★★★★ 4.88 (1,291)" 줄. 표시할 값이 없으면 null */
  function buildStatsLine(m) {
    const s = m.stats || {};
    const parts = Core.visibleStatsParts(s, m.kind, settings.cardFields);
    if (!parts.length) return null; // 둘 다 꺼졌거나 값이 없으면 줄 자체를 만들지 않음 (빈 여백 없음)
    const items = [];
    const sales = parts.includes('sales') ? Core.formatSales(s) : '';
    if (!parts.includes('rating')) {
      return h('div', { class: 'stats' }, h('span', { class: 'st' }, h('span', { class: 'st-l' }, '판매수:'), h('strong', { class: 'st-v' }, sales)));
    }
    if (sales) items.push(h('span', { class: 'st' }, h('span', { class: 'st-l' }, '판매수:'), h('strong', { class: 'st-v' }, sales)));
    if (m.kind === 'steam') {
      const stars = Core.steamStars(s.positivePct);
      if (stars != null) {
        items.push(h('span', { class: 'st' },
          h('span', { class: 'st-l' }, '평가:'),
          buildStars(Core.starFillPercent(stars), `긍정률 ${s.positivePct}% (5점 만점 환산 ${stars.toFixed(1)}점)`),
          h('strong', { class: 'st-v' }, `${s.positivePct}%`),
          s.reviewDesc ? h('span', { class: 'st-d' }, s.reviewDesc) : null,
          s.ratingCount ? h('span', { class: 'st-c' }, `(${Core.formatSales({ sales: s.ratingCount })})`) : null));
      } else if (s.ratingCount) {
        items.push(h('span', { class: 'st' }, h('span', { class: 'st-l' }, '평가:'), h('span', { class: 'st-d' }, Core.formatRating(s, 'steam'))));
      }
    } else if (s.rating > 0) {
      items.push(h('span', { class: 'st' },
        h('span', { class: 'st-l' }, '평가:'),
        buildStars(Core.starFillPercent(s.rating), `5점 만점에 ${s.rating.toFixed(2)}점`),
        h('strong', { class: 'st-v' }, s.rating.toFixed(2)),
        s.ratingCount ? h('span', { class: 'st-c' }, `(${Core.formatSales({ sales: s.ratingCount })})`) : null));
    }
    return items.length ? h('div', { class: 'stats' }, items) : null;
  }
  function buildInfoList(m, lang) {
    const rows = infoRows(m, lang);
    return h('div', { class: 'infobox' },
      buildStatsLine(m),
      rows.length ? h('dl', { class: 'info' }, rows.map(([, k, v]) => [h('dt', null, k), h('dd', null, v)])) : null);
  }

  /* ---------- 인라인 미리보기 카드 ---------- */
  const CSS_CARD = `
:host{display:block;margin:10px 0;max-width:860px;text-align:left;white-space:normal}
:host([data-ctx=list]){margin:8px 12px 12px;max-width:none}
.card{border:1px solid var(--line);border-radius:12px;background:var(--bg);overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,.08);container-type:inline-size}
.head{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;padding:8px 12px;background:var(--bg2);border-bottom:1px solid var(--line)}
.badge{font-size:12px;font-weight:700;padding:2px 8px;border-radius:6px;color:#fff;letter-spacing:.2px}
.badge.dlsite{background:#0a58a8}.badge.steam{background:#1b2838}
:host([data-kt-theme=dark]) .badge.steam{background:#3d6a8f}
.code{font-weight:700;font-family:var(--mono);font-size:13.5px}
.actions{margin-left:auto;display:flex;flex-wrap:wrap;gap:6px}
.body{padding:14px}
.grid{display:grid;grid-template-columns:minmax(0,320px) minmax(0,1fr);gap:16px;align-items:start}
@container (max-width:600px){.grid{grid-template-columns:minmax(0,1fr)}}
.title{font-size:17px;font-weight:700;line-height:1.45;margin:0 0 2px;overflow-wrap:anywhere;word-break:keep-all}
.sub{font-size:13px;color:var(--fg3);margin:0 0 6px;overflow-wrap:anywhere}
.tags{margin-top:8px}
.foot{font-size:12px;color:var(--fg3);margin-top:10px}
.loading{display:flex;align-items:center;gap:10px;color:var(--fg2);font-size:14px;padding:6px 2px}
.spin{width:16px;height:16px;border:2px solid var(--line);border-top-color:var(--accent);border-radius:50%;animation:kt-spin .8s linear infinite}
@keyframes kt-spin{to{transform:rotate(360deg)}}
.err{display:flex;flex-direction:column;gap:8px;align-items:flex-start}
`;

  const Cards = {
    byBtn: new WeakMap(),
    all: new Set(),
    prune() {
      for (const c of [...this.all]) if (!c.host.isConnected) c.destroy();
    },
  };

  function createCard(item, onClosed, ctx) {
    const { host, root } = makeHost('kt-card', CSS_BASE + CSS_CARD);
    if (ctx) host.setAttribute('data-ctx', ctx);
    stopBubble(host);
    const state = { lang: settings.lang === 'orig' ? 'orig' : 'ko', model: null, loading: true, error: null, imgIndex: 0 };
    const langBtn = h('button', { class: 'btn sm', type: 'button' });
    const favBtn = h('button', { class: 'btn sm', type: 'button', disabled: true });
    const refreshBtn = h('button', { class: 'btn sm', type: 'button', title: '캐시를 무시하고 최신 정보를 다시 불러와요' }, '↻ 새로고침');
    const siteLink = h('a', { class: 'btn sm', target: '_blank', rel: 'noopener noreferrer', href: item.kind === 'steam' ? `https://store.steampowered.com/app/${item.id}/` : Core.dlsiteUrl(item.id) }, '원본 사이트 ↗');
    const closeBtn = h('button', { class: 'btn sm', type: 'button', 'aria-label': '미리보기 닫기' }, '✕ 닫기');
    const body = h('div', { class: 'body' });
    root.append(
      h('div', { class: 'card', role: 'region', 'aria-label': `${item.key} 미리보기` },
        h('div', { class: 'head' },
          h('span', { class: 'badge ' + item.kind }, item.kind === 'steam' ? 'Steam' : 'DLsite'),
          h('span', { class: 'code' }, item.key),
          h('div', { class: 'actions' }, langBtn, favBtn, refreshBtn, siteLink, closeBtn)),
        body)
    );

    function updateHeader() {
      langBtn.textContent = state.lang === 'ko' ? '원문 보기' : '한국어 보기';
      langBtn.title = state.lang === 'ko' ? '원래 언어(일본어/영어)로 보기' : '한국어로 보기';
      const fav = Favs.has(item.key);
      favBtn.textContent = fav ? '★ 즐겨찾기됨' : '☆ 즐겨찾기';
      favBtn.classList.toggle('on', fav);
      favBtn.disabled = !state.model;
      if (state.model && state.model.url) siteLink.href = state.model.url;
    }

    function render() {
      updateHeader();
      body.textContent = '';
      if (state.error) {
        const notFound = state.error instanceof NotFoundError;
        body.append(
          h('div', { class: 'err' },
            h('div', { class: 'msg error' },
              notFound
                ? `작품 정보를 찾을 수 없어요. 판매가 중지되었거나 코드가 잘못되었을 수 있어요. (${item.key})`
                : `정보를 불러오지 못했어요: ${state.error.message || state.error}`),
            h('div', null,
              h('button', { class: 'btn sm primary', type: 'button', onclick: () => load(true) }, '다시 시도'),
              ' ',
              h('span', { class: 'muted' }, '계속 실패하면 팝업의 [진단/설정] 탭에서 자가 진단을 실행해 보세요.')))
        );
        return;
      }
      if (!state.model) {
        body.append(h('div', { class: 'loading' }, h('span', { class: 'spin' }), '작품 정보를 불러오는 중…'));
        return;
      }
      const m = state.model;
      const ko = state.lang === 'ko';
      const mainTitle = ko && m.title.ko ? m.title.ko : m.title.orig || m.title.ko || item.key;
      let subTitle = '';
      if (ko && m.title.ko && m.title.ko !== m.title.orig) subTitle = '원제: ' + m.title.orig;
      else if (!ko && m.title.ko && m.title.ko !== m.title.orig) subTitle = '번역: ' + m.title.ko;
      let trNote = '';
      if (m.kind === 'dlsite' && ko && !m.title.ko && settings.translate) trNote = m.trFailed ? '제목 번역에 실패했어요 (원문 표시 중)' : '제목 번역 중…';
      const tags = settings.cardFields.tags ? langPick(m.tags, state.lang) : [];
      const sources = [];
      if (m.sources && m.sources.api) sources.push('DLsite 공식 API');
      if (m.sources && m.sources.html) sources.push('공식 한국어 페이지');
      if (m.sources && m.sources.steam) sources.push(m.lang === 'english' ? 'Steam (영어)' : 'Steam (한국어)');
      if (m.title.ko && m.kind === 'dlsite') sources.push('제목: Google 번역');
      const pending = m.kind === 'dlsite' && !(m.sources && m.sources.html) ? ' · 한국어 정보 보강 중…' : '';
      body.append(
        h('div', { class: 'grid' },
          h('div', null, buildCarousel(m.images, state, (imgs, i) => UI.openLightbox(imgs, i))),
          h('div', null,
            h('h3', { class: 'title', lang: ko && m.title.ko ? 'ko' : 'ja' }, mainTitle),
            subTitle ? h('p', { class: 'sub' }, subTitle) : null,
            trNote ? h('p', { class: 'sub' }, trNote) : null,
            buildInfoList(m, state.lang),
            tags.length ? h('div', { class: 'tags', 'aria-label': '장르/태그' }, tags.map((t) => h('span', { class: 'chip' }, t))) : null,
            h('div', { class: 'foot' },
              `출처: ${sources.join(' · ') || '-'}${pending}`,
              m.cachedAt ? ` · 저장: ${Core.timeAgo(m.cachedAt, Date.now())}` : '')))
      );
    }

    let unsub = Data.subscribe(item.key, (model) => {
      state.model = model;
      state.error = null;
      render();
    });
    const unFav = Favs.onChange(updateHeader);
    // 표시 항목·언어 설정이 바뀌면 열려 있는 카드도 바로 다시 그린다
    const unSet = onSettings((s, patch) => {
      if (patch && ('cardFields' in patch) && host.isConnected) render();
    });

    async function load(force) {
      state.error = null;
      if (force) state.model = null;
      render();
      try {
        const model = await Data.ensure(item, force);
        if (!state.model || force || (model.cachedAt || 0) >= (state.model.cachedAt || 0)) state.model = model;
      } catch (e) {
        state.error = e;
        if (!(e instanceof NotFoundError)) Log.error(`미리보기 (${item.key})`, e);
      }
      if (host.isConnected) render();
    }

    langBtn.addEventListener('click', () => {
      state.lang = state.lang === 'ko' ? 'orig' : 'ko';
      render();
    });
    favBtn.addEventListener('click', () => {
      if (!state.model) return;
      if (Favs.has(item.key)) Favs.remove(item.key);
      else Favs.add(state.model);
    });
    refreshBtn.addEventListener('click', () => load(true));

    const card = {
      host,
      item,
      destroy() {
        if (unsub) unsub();
        unsub = null;
        unFav();
        unSet();
        Cards.all.delete(card);
      },
      close() {
        card.destroy();
        host.remove();
        onClosed && onClosed();
      },
    };
    closeBtn.addEventListener('click', () => card.close());
    Cards.all.add(card);
    load(false);
    return card;
  }

  /* ---------- 코드 배지: [바로가기 ↗][▸ 미리보기] ---------- */
  // 배지는 Shadow DOM 안에 있으므로 kone 의 기존 <a> 안에 들어가도 HTML 구조(링크 중첩)가 깨지지 않는다.
  const CSS_BADGE = `
:host{display:inline-flex;flex:0 0 auto;margin:0 3px 0 5px;vertical-align:middle;line-height:1;max-width:100%}
.grp{display:inline-flex;align-items:stretch;border:1px solid var(--accent);border-radius:999px;overflow:hidden;background:var(--bg);white-space:nowrap}
.grp > *{display:inline-flex;align-items:center;gap:3px;font:600 12px/1.5 var(--font);padding:1px 8px;border:0;margin:0;
  color:var(--accent);background:transparent;cursor:pointer;white-space:nowrap;text-decoration:none}
.grp > * + *{border-left:1px solid var(--accent)}
.grp > *:hover,.pv[aria-expanded=true]{background:var(--accent);color:var(--accent-fg)}
.grp > *:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
:host([data-compact]) .grp > *{font-size:11px;line-height:1.45;padding:0 6px}
:host([data-compact]){margin:0 2px 0 4px}
`;
  const KIND_NAME = { dlsite: 'DLsite', steam: 'Steam' };

  /**
   * @param {object} item 감지된 작품
   * @param {{multi?:boolean, link?:boolean, compact?:boolean}} opt
   *   link: 바로가기 링크 표시 (이미 DLsite/Steam 링크 옆이면 false), compact: 게시판 목록용 작은 배지
   */
  function makePreviewButton(item, opt) {
    const o = opt || {};
    const { host, root } = makeHost('kt-btn', CSS_BASE + CSS_BADGE);
    host.setAttribute('data-kt-key', item.key);
    if (o.compact) host.setAttribute('data-compact', '');
    const parts = [];
    if (o.link !== false) {
      const code = item.key.slice(0, 2);
      const label = o.compact ? `${code} ↗` : o.multi ? `${item.key} ↗` : `${KIND_NAME[item.kind]} ↗`;
      const a = h('a', { class: 'lk', href: Core.itemUrl(item), target: '_blank', rel: 'noopener noreferrer', title: `${KIND_NAME[item.kind]}에서 ${item.key} 열기 (새 탭)` }, label);
      // 링크는 그대로 이동하되, kone 의 목록 링크/댓글 클릭으로 이어지지 않게만 막는다
      a.addEventListener('click', (e) => e.stopPropagation());
      parts.push(a);
    }
    // preview:false → 같은 범위에 이미 미리보기 버튼이 있는 중복 코드: 바로가기 링크만 남긴다
    if (o.preview === false) {
      host.setAttribute('data-kt-dup', '');
      root.append(h('span', { class: 'grp' }, parts));
      stopBubble(host);
      return host;
    }
    const pvLabel = o.compact ? '미리보기' : o.multi && o.link === false ? `미리보기 ${item.key}` : '미리보기';
    const btn = h('button', { class: 'pv', type: 'button', 'aria-expanded': 'false', title: `${item.key} 작품 정보 미리보기` }, h('span', { 'aria-hidden': 'true' }, '▸'), pvLabel);
    parts.push(btn);
    root.append(h('span', { class: 'grp' }, parts));
    stopBubble(host);
    btn.addEventListener('click', (e) => {
      e.preventDefault(); // 버튼이 링크(<a>) 안에 있어도 페이지 이동을 막는다
      e.stopPropagation();
      try {
        togglePreview(host, item, btn, o.compact ? 'list' : '');
      } catch (err) {
        Log.error('미리보기 열기', err);
      }
    });
    return host;
  }

  /* ---------- Base64 해독 결과 배지 ---------- */
  const CSS_B64 = `
:host{display:inline-flex;flex:0 1 auto;min-width:0;margin:0 3px 0 5px;vertical-align:middle;line-height:1;max-width:min(520px,100%)}
:host([data-compact]){max-width:240px;margin:0 2px 0 4px}
.b{display:inline-flex;align-items:center;min-width:0;max-width:100%;border:1px solid var(--ok);border-radius:8px;background:var(--ok-weak);
  font:500 12.5px/1.5 var(--font);color:var(--fg);overflow:hidden;white-space:nowrap}
.tag{flex:0 0 auto;font-weight:700;font-size:11px;padding:1px 6px;background:var(--ok);color:var(--bg);align-self:stretch;display:inline-flex;align-items:center}
.val{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;padding:1px 6px;color:var(--fg);text-decoration:none}
a.val{color:var(--accent);text-decoration:underline;cursor:pointer}
.cp{flex:0 0 auto;border:0;border-left:1px solid var(--ok);background:transparent;color:var(--ok);font:700 11.5px/1.5 var(--font);padding:1px 7px;cursor:pointer;align-self:stretch}
.cp:hover{background:var(--ok);color:var(--bg)}
.cp:focus-visible,a.val:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
:host([data-compact]) .b{font-size:11.5px}
`;
  function makeBase64Badge(res, compact) {
    const { host, root } = makeHost('kt-b64', CSS_BASE + CSS_B64);
    host.setAttribute('data-kt-b64', res.token.slice(0, 40));
    if (compact) host.setAttribute('data-compact', '');
    const depthNote = res.depth > 1 ? ` (${res.depth}중)` : '';
    const tag = h('span', { class: 'tag', title: `Base64 자동 해독${depthNote}: ${res.token}` }, `B64${res.depth > 1 ? '×' + res.depth : ''}`);
    let val;
    if (res.kind === 'url') {
      val = h('a', { class: 'val', href: res.value, target: '_blank', rel: 'noopener noreferrer', title: `${res.value} (새 탭에서 열기)` }, res.value.replace(/^https?:\/\//, ''));
      val.addEventListener('click', (e) => e.stopPropagation());
    } else {
      val = h('span', { class: 'val', title: res.value }, res.value.replace(/\s+/g, ' '));
    }
    const cpLabel = res.kind === 'url' ? '⧉ 복사' : '복사';
    const cp = h('button', { class: 'cp', type: 'button', title: res.kind === 'url' ? '링크 복사' : '해독된 글 복사' }, cpLabel);
    let timer = null;
    cp.addEventListener('click', async (e) => {
      e.preventDefault(); // 목록 링크 안에 있어도 이동하지 않게
      e.stopPropagation();
      const ok = await copyText(res.value);
      cp.textContent = ok ? '복사됨!' : '실패';
      clearTimeout(timer);
      timer = setTimeout(() => (cp.textContent = cpLabel), 1500);
    });
    root.append(h('span', { class: 'b', role: 'group', 'aria-label': 'Base64 해독 결과' }, tag, val, cp));
    stopBubble(host);
    return host;
  }

  /** 카드를 넣을 위치: 버튼이 속한 '줄(블록)' 바로 뒤. 링크/가로 배치(flex) 안이면 바깥으로 올라간다 */
  function findCardAnchor(node) {
    let el = node.nodeType === 1 ? node : node.parentElement;
    const a = el.closest('a');
    if (a) el = a;
    for (let i = 0; i < 12 && el && el.parentElement && el.parentElement !== document.body; i++) {
      const cs = getComputedStyle(el);
      const ps = getComputedStyle(el.parentElement);
      const inline = cs.display.startsWith('inline') || cs.display === 'contents';
      const rowParent = (ps.display.includes('flex') && !ps.flexDirection.startsWith('column')) || ps.display.includes('grid');
      if (!inline && !rowParent) break;
      el = el.parentElement;
    }
    return el;
  }

  function togglePreview(btnHost, item, btn, ctx) {
    const existing = Cards.byBtn.get(btnHost);
    if (existing && existing.host.isConnected) {
      existing.close();
      return;
    }
    // 한 번 더 방어: 어떤 경로로 눌렀든 같은 코드의 카드는 화면에 하나만 (다른 곳에 열려 있으면 닫고 여기서 연다)
    for (const c of [...Cards.all]) {
      if (c.item.key === item.key && c.host.isConnected) c.close();
    }
    // 목록: 좁은 제목 칸이 아니라 "목록 행" 바로 아래에 전체 너비로 펼친다
    const anchor = findCardAnchor(btnHost);
    const card = createCard(item, () => {
      btn.setAttribute('aria-expanded', 'false');
      btn.firstChild.textContent = '▸';
      Cards.byBtn.delete(btnHost);
    }, ctx);
    anchor.after(card.host);
    btn.setAttribute('aria-expanded', 'true');
    btn.firstChild.textContent = '▾';
    Cards.byBtn.set(btnHost, card);
  }

  /* ---------- 코드 스캐너 ---------- */
  // 건드리지 않는 영역: 스크립트/스타일, 입력창, 편집 중인 영역, 이 스크립트가 만든 요소
  const SKIP_SELECTOR = 'script,style,noscript,template,textarea,input,select,option,button,[contenteditable="true"],[contenteditable=""],[role="textbox"],kt-btn,kt-card,kt-b64,kt-ui,[data-kt]';
  const RE_B64_QUICK = /[A-Za-z0-9+/_-]{8,}/;
  /** 게시판 목록(좁은 칸)인지: 본문/댓글 밖이면 작은 배지를 쓴다 */
  function isCompactContext(el) {
    return !el.closest('#post-article, #post-comment');
  }

  /**
   * 중복 판정 범위 (2026-12-05 au2MeNpVXDIG53CMqVqQib 실제 구조 기준)
   * - 게시글 상세: 제목(h1)·본문·링크 미리보기 상자(같은 DLsite 주소 3번)·댓글 전체가 한 범위 → 코드당 1개
   * - 게시판 목록: 행(a.group/article)마다 따로. 행 안의 PC용(hidden md:block)·모바일용(md:hidden) 제목은
   *   화면 크기에 따라 하나만 보이므로 각각 별도 범위 (안 그러면 숨은 쪽이 버튼을 가져가 버림)
   * - 그 밖의 화면: 페이지 전체가 한 범위
   */
  function dedupeScope(el) {
    if (el.closest('#post-article, #post-comment')) return 'post:' + location.pathname;
    const row = el.closest('a[class~="group/article"]');
    if (row) {
      const variant = el.closest('[class~="md:hidden"], [class~="md:block"]');
      return variant && row.contains(variant) ? variant : row;
    }
    return 'page:' + location.pathname;
  }
  const Dedupe = Core.createDedupe((host) => !!host && host.isConnected);
  /**
   * 이 위치가 코드의 미리보기 버튼을 가져도 되는지.
   * 게시글 상세 화면 아래 목록에 같은 글(같은 코드)이 또 나오면, 본문 쪽이 이미 가진 코드는 목록에서 생략한다.
   * (목록 행끼리는 서로 독립)
   */
  function claimPreview(el, key, host) {
    const scope = dedupeScope(el);
    const postScope = 'post:' + location.pathname;
    if (scope !== postScope && document.querySelector('#post-article')) {
      const postOwner = Dedupe.owner(postScope, key);
      if (postOwner && postOwner.isConnected) return false;
    }
    return Dedupe.claim(scope, key, host);
  }

  const Scanner = {
    textDone: new WeakMap(), // 텍스트 노드 → { data, hosts }
    linkDone: new WeakMap(), // 링크 → { href, host }
    roots() {
      const sels = ['#post-article', '#post-comment'];
      if (settings.scanLists) sels.push('#post-list', 'main');
      const els = [];
      for (const s of sels) {
        try {
          document.querySelectorAll(s).forEach((e) => els.push(e));
        } catch (e) {
          /* 잘못된 선택자는 건너뜀 */
        }
      }
      return els.filter((e, i) => els.indexOf(e) === i && !els.some((o) => o !== e && o.contains(e)));
    },
    scanAll() {
      for (const root of this.roots()) {
        try {
          this.scanRoot(root);
        } catch (e) {
          Log.error('코드 감지', e);
        }
      }
    },
    scanRoot(root) {
      // 링크와 글자를 화면 순서대로 처리해야 '가장 처음 나온 위치'가 미리보기 버튼을 갖는다
      const work = [...root.querySelectorAll('a[href]')];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => this.accept(n) });
      while (walker.nextNode()) work.push(walker.currentNode);
      work.sort((x, y) => (x === y ? 0 : x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
      for (const n of work) {
        if (n.nodeType === 1) this.handleLink(n);
        else this.handleText(n);
      }
    },
    accept(n) {
      const prev = this.textDone.get(n);
      if (prev && prev.data === n.data) return NodeFilter.FILTER_REJECT;
      if (!n.data || n.data.length < 6) return NodeFilter.FILTER_REJECT;
      if (!prev && !Core.RE_QUICK.test(n.data) && !(settings.b64Auto && RE_B64_QUICK.test(n.data))) return NodeFilter.FILTER_REJECT;
      const p = n.parentElement;
      if (!p || p.closest(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT;
      const a = p.closest('a[href]');
      if (a && Core.detectInHref(a.getAttribute('href'))) return NodeFilter.FILTER_REJECT; // 링크 자체에 버튼이 붙음
      return NodeFilter.FILTER_ACCEPT;
    },
    handleText(n) {
      const prev = this.textDone.get(n);
      if (prev) prev.hosts.forEach((x) => x.remove());
      const p = n.parentElement;
      const compact = isCompactContext(p);
      const items = Core.normalizeKeys(Core.detectInText(n.data));
      const hosts = items.map((it) => {
        const host = makePreviewButton(it, { multi: items.length > 1, compact });
        if (claimPreview(p, it.key, host)) return host;
        // 같은 범위에 이미 이 코드의 미리보기 버튼이 있다 → 바로가기 링크만
        return makePreviewButton(it, { multi: items.length > 1, compact, preview: false });
      });
      if (settings.b64Auto) {
        try {
          Core.findBase64InText(n.data).forEach((r) => hosts.push(makeBase64Badge(r, compact)));
        } catch (e) {
          Log.error('Base64 자동 해독', e);
        }
      }
      this.textDone.set(n, { data: n.data, hosts });
      if (!hosts.length) return;
      let ref = n;
      const cs = getComputedStyle(p);
      // 말줄임(…) 처리된 제목 안이면 잘려 보이지 않도록 바깥에 붙인다
      if (cs.textOverflow === 'ellipsis' || (cs.whiteSpace === 'nowrap' && cs.overflow === 'hidden')) ref = p;
      ref.after(...hosts);
    },
    handleLink(a) {
      const href = a.getAttribute('href');
      const prev = this.linkDone.get(a);
      if (prev && prev.href === href && (!prev.host || prev.host.isConnected)) return;
      if (prev && prev.host) prev.host.remove();
      const item = a.closest(SKIP_SELECTOR) ? null : Core.detectInHref(href);
      if (!item) {
        this.linkDone.set(a, { href, host: null });
        return;
      }
      // 이미 DLsite/Steam 링크이므로 바로가기는 생략하고 [미리보기]만 붙인다
      const host = makePreviewButton(item, { link: false, compact: isCompactContext(a) });
      if (!claimPreview(a, item.key, host)) {
        // 같은 코드의 미리보기 버튼이 이미 있음 (예: 링크 미리보기 상자의 제목·설명도 같은 주소) → 아무것도 붙이지 않음
        this.linkDone.set(a, { href, host: null, dup: true });
        return;
      }
      a.after(host);
      this.linkDone.set(a, { href, host });
    },
    /** 모든 버튼/카드를 지우고 처음부터 다시 감지 (설정 변경 시) */
    reset() {
      document.querySelectorAll('kt-btn,kt-card,kt-b64').forEach((e) => e.remove());
      Cards.prune();
      this.textDone = new WeakMap();
      this.linkDone = new WeakMap();
      Dedupe.reset();
      this.scanAll();
    },
  };

  /* ---------- 팝업 UI (런처 + 도구 목록) ---------- */
  const Tools = [];
  /** 새 도구 등록: render(container) 는 화면을 그리고, 정리 함수를 돌려줄 수 있다 */
  function registerTool(tool) {
    Tools.push(tool);
  }

  const CSS_UI = `
:host{position:fixed;right:0;bottom:0;width:0;height:0;z-index:2147483000}
.launcher{position:fixed;right:20px;bottom:20px;width:52px;height:52px;border-radius:50%;border:1px solid var(--line);
  background:var(--accent);color:var(--accent-fg);box-shadow:var(--shadow);cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}
.launcher:hover{filter:brightness(1.1)}
.launcher:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
.launcher svg{width:24px;height:24px}
.panel{position:fixed;right:20px;bottom:84px;width:min(460px,calc(100vw - 24px));height:min(660px,calc(100vh - 110px));
  background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:14px;box-shadow:var(--shadow);
  display:flex;flex-direction:column;overflow:hidden}
@media (max-width:520px){.panel{right:12px;left:12px;width:auto;bottom:80px}.launcher{right:12px;bottom:12px}}
.phead{display:flex;align-items:center;gap:8px;padding:10px 14px;border-bottom:1px solid var(--line);background:var(--bg2)}
.phead strong{font-size:15px}
.phead .ver{font-size:12px;color:var(--fg3)}
.phead .x{margin-left:4px}
.phead .thm{margin-left:auto}
.cfs{display:grid;grid-template-columns:repeat(auto-fill,minmax(118px,1fr));gap:6px 10px;margin:10px 0 4px}
.cf{display:flex;align-items:center;gap:6px;font-size:14px;padding:5px 8px;border:1px solid var(--line);border-radius:8px;cursor:pointer;background:var(--bg)}
.cf:hover{border-color:var(--accent)}
.cf input{margin:0;accent-color:var(--accent)}
.tabs{display:flex;gap:4px;padding:8px 10px 0;border-bottom:1px solid var(--line);background:var(--bg2);overflow-x:auto}
.tab{border:1px solid transparent;border-bottom:none;background:transparent;padding:7px 12px;border-radius:8px 8px 0 0;
  font-size:13.5px;font-weight:600;color:var(--fg2);cursor:pointer;white-space:nowrap}
.tab:hover{color:var(--fg)}
.tab[aria-selected=true]{background:var(--bg);border-color:var(--line);color:var(--accent);margin-bottom:-1px}
.pbody{flex:1;overflow:auto;padding:14px}
h4{margin:4px 0 8px;font-size:14.5px}
label.lab{display:block;font-weight:600;font-size:13px;color:var(--fg2);margin:10px 0 4px}
.ta{width:100%;min-height:110px;resize:vertical;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--bg);
  color:var(--fg);font-family:var(--mono);font-size:13px;line-height:1.55}
.ta:focus,.inp:focus{outline:2px solid var(--accent);outline-offset:0;border-color:var(--accent)}
.row{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
.inp{width:100%;padding:7px 10px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg);font-size:14px}
.sect{border:1px solid var(--line);border-radius:10px;padding:12px;margin-bottom:12px}
.sect > h4:first-child{margin-top:0}
/* 즐겨찾기 */
.favlist{display:flex;flex-direction:column;gap:8px;margin-top:10px}
.fav{display:grid;grid-template-columns:64px minmax(0,1fr);gap:10px;padding:8px;border:1px solid var(--line);border-radius:10px;
  background:var(--bg);cursor:pointer;text-align:left;width:100%}
.fav:hover{border-color:var(--accent)}
.fav .th{width:64px;height:64px;border-radius:6px;object-fit:cover;background:var(--bg3)}
.fav .t{font-weight:700;font-size:14px;line-height:1.4;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.fav .s{font-size:12.5px;color:var(--fg3)}
.fav .memo{font-size:12.5px;color:var(--fg2);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.tagbox{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.empty{color:var(--fg3);text-align:center;padding:24px 8px;font-size:14px;line-height:1.7}
/* 진단 */
.diag{display:flex;flex-direction:column;gap:6px;margin-top:8px}
.drow{display:grid;grid-template-columns:24px minmax(0,1fr);gap:6px;padding:6px 8px;border-radius:8px;background:var(--bg2)}
.drow .n{font-weight:600}
.drow .d{font-size:12.5px;color:var(--fg2);overflow-wrap:anywhere}
.set{display:flex;align-items:center;gap:8px;margin:8px 0;font-size:14px}
.set input[type=number]{width:70px}
.log{font-family:var(--mono);font-size:12px;background:var(--bg2);border-radius:8px;padding:8px;max-height:160px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}
/* 크게 보기 */
.lb{position:fixed;inset:0;background:rgba(0,0,0,.88);display:flex;align-items:center;justify-content:center;z-index:2}
.lb img{max-width:94vw;max-height:88vh;object-fit:contain;box-shadow:0 8px 40px rgba(0,0,0,.6)}
.lb .lnav{position:fixed;top:50%;transform:translateY(-50%);width:48px;height:48px;border-radius:50%;border:none;background:rgba(255,255,255,.18);
  color:#fff;font-size:26px;cursor:pointer}
.lb .lnav:hover{background:rgba(255,255,255,.32)}
.lb .lp{left:18px}.lb .ln{right:18px}
.lb .lx{position:fixed;top:14px;right:18px;border:none;background:rgba(255,255,255,.18);color:#fff;font-size:15px;font-weight:700;
  padding:8px 14px;border-radius:8px;cursor:pointer}
.lb .lc{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);color:#fff;font-size:14px;background:rgba(0,0,0,.5);padding:3px 12px;border-radius:999px}
`;
  const ICON_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/>' +
    '<rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M17.5 14v7M14 17.5h7"/></svg>';

  const UI = {
    host: null,
    root: null,
    panel: null,
    nav: null,
    content: null,
    isOpen: false,
    current: 'base64',
    cleanup: null,
    lightbox: null,
    init() {
      const { host, root } = makeHost('kt-ui', CSS_BASE + CSS_UI);
      this.host = host;
      this.root = root;
      host.addEventListener('keydown', (e) => {
        if (this.lightbox) {
          if (e.key === 'Escape') this.closeLightbox();
          else if (e.key === 'ArrowLeft') this.lightbox.go(-1);
          else if (e.key === 'ArrowRight') this.lightbox.go(1);
        } else if (e.key === 'Escape' && this.isOpen) this.toggle(false);
        e.stopPropagation(); // 사이트 단축키와 충돌 방지
      });
      ['keyup', 'keypress'].forEach((t) => host.addEventListener(t, (e) => e.stopPropagation()));
      const launcher = h('button', { class: 'launcher', type: 'button', title: 'kone 툴킷 열기/닫기', 'aria-label': 'kone 툴킷 열기/닫기', 'aria-expanded': 'false' });
      launcher.innerHTML = ICON_SVG; // 고정 아이콘(외부 데이터 아님)
      launcher.addEventListener('click', () => this.toggle());
      this.launcher = launcher;
      // 빠른 테마 전환: 지금 보이는 테마의 반대로 (라이트 ↔ 다크) 고정한다
      const themeBtn = h('button', { class: 'btn sm thm', type: 'button' });
      const drawThemeBtn = () => {
        const dark = Theme.current === 'dark';
        themeBtn.textContent = dark ? '☀ 라이트로' : '🌙 다크로';
        themeBtn.title = `지금: ${dark ? '다크' : '라이트'}${settings.theme === 'auto' ? ' (자동)' : ''} — 눌러서 ${dark ? '라이트' : '다크'} 모드로 바꾸기`;
      };
      themeBtn.addEventListener('click', () => saveSettings({ theme: Theme.current === 'dark' ? 'light' : 'dark' }));
      onSettings(drawThemeBtn);
      this.drawThemeBtn = drawThemeBtn;
      drawThemeBtn();
      this.nav = h('div', { class: 'tabs', role: 'tablist' });
      this.content = h('div', { class: 'pbody', role: 'tabpanel' });
      this.panel = h('div', { class: 'panel', role: 'dialog', 'aria-label': 'kone 툴킷', hidden: true },
        h('div', { class: 'phead' }, h('strong', null, 'kone 툴킷'), h('span', { class: 'ver' }, 'v' + VERSION),
          themeBtn,
          h('button', { class: 'btn sm x', type: 'button', 'aria-label': '팝업 닫기', onclick: () => this.toggle(false) }, '✕ 닫기')),
        this.nav, this.content);
      root.append(this.panel, launcher);
      document.body.append(host);
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this.isOpen && !e.composedPath().includes(host)) this.toggle(false);
      });
    },
    ensureAttached() {
      if (this.host && !this.host.isConnected && document.body) document.body.append(this.host);
    },
    toggle(force) {
      const open = typeof force === 'boolean' ? force : !this.isOpen;
      this.isOpen = open;
      this.panel.hidden = !open;
      this.launcher.setAttribute('aria-expanded', String(open));
      if (open) this.select(this.current);
      else this.runCleanup();
    },
    runCleanup() {
      if (typeof this.cleanup === 'function') {
        try {
          this.cleanup();
        } catch (e) {
          Log.error('도구 정리', e);
        }
      }
      this.cleanup = null;
    },
    select(id) {
      this.runCleanup();
      this.current = Tools.some((t) => t.id === id) ? id : Tools[0].id;
      this.nav.textContent = '';
      for (const t of Tools) {
        this.nav.append(h('button', { class: 'tab', type: 'button', role: 'tab', 'aria-selected': String(t.id === this.current), onclick: () => this.select(t.id) }, t.label));
      }
      this.content.textContent = '';
      const tool = Tools.find((t) => t.id === this.current);
      try {
        this.cleanup = tool.render(this.content) || null;
      } catch (e) {
        Log.error(`도구 화면 (${tool.label})`, e);
        this.content.append(h('div', { class: 'msg error' }, `화면을 그리는 중 오류가 났어요: ${e.message}`));
      }
    },
    openLightbox(images, index) {
      this.closeLightbox();
      let i = index || 0;
      const img = h('img', { referrerpolicy: 'no-referrer', alt: '크게 보기' });
      const count = h('div', { class: 'lc' });
      const show = () => {
        img.src = images[i].full || images[i].src;
        count.textContent = `${i + 1} / ${images.length}`;
      };
      const go = (d) => {
        i = (i + d + images.length) % images.length;
        show();
      };
      const multi = images.length > 1;
      const box = h('div', { class: 'lb', role: 'dialog', 'aria-label': '이미지 크게 보기', tabindex: '-1' },
        img,
        multi ? h('button', { class: 'lnav lp', type: 'button', 'aria-label': '이전 이미지', onclick: (e) => { e.stopPropagation(); go(-1); } }, '‹') : null,
        multi ? h('button', { class: 'lnav ln', type: 'button', 'aria-label': '다음 이미지', onclick: (e) => { e.stopPropagation(); go(1); } }, '›') : null,
        h('button', { class: 'lx', type: 'button', onclick: () => this.closeLightbox() }, '✕ 닫기 (Esc)'),
        count);
      box.addEventListener('click', (e) => {
        if (e.target === box) this.closeLightbox();
      });
      img.addEventListener('click', (e) => e.stopPropagation());
      this.root.append(box);
      this.lightbox = { el: box, go };
      show();
      box.focus();
    },
    closeLightbox() {
      if (this.lightbox) {
        this.lightbox.el.remove();
        this.lightbox = null;
      }
    },
  };

  /* ---------- 도구 1: Base64 ---------- */
  const b64State = { input: '', output: '' };
  registerTool({
    id: 'base64',
    label: 'Base64',
    render(c) {
      const inp = h('textarea', { class: 'ta', id: 'kt-b64-in', rows: '6', spellcheck: 'false', placeholder: '여기에 평문 또는 Base64 문자열을 붙여넣으세요', value: b64State.input });
      const out = h('textarea', { class: 'ta', id: 'kt-b64-out', rows: '6', spellcheck: 'false', readonly: true, placeholder: '결과가 여기에 표시돼요', value: b64State.output });
      const msg = h('div', { class: 'msg info', role: 'status', 'aria-live': 'polite' }, '평문을 Base64로 바꾸려면 [인코딩], Base64를 평문으로 풀려면 [디코딩]을 누르세요.');
      const linkRow = h('div', { class: 'row' });
      const setMsg = (type, text) => {
        msg.className = 'msg ' + type;
        msg.textContent = text;
      };
      const showResult = (text) => {
        out.value = text;
        b64State.output = text;
        linkRow.textContent = '';
        const t = text.trim();
        if (/^https?:\/\/\S+$/i.test(t)) {
          linkRow.append(h('a', { class: 'btn sm', href: t, target: '_blank', rel: 'noopener noreferrer' }, '결과 링크를 새 탭에서 열기 ↗'));
        }
      };
      inp.addEventListener('input', () => {
        b64State.input = inp.value;
      });
      const encode = () => {
        if (!inp.value) return setMsg('error', '인코딩할 내용을 입력해 주세요.');
        try {
          showResult(Core.base64Encode(inp.value));
          setMsg('ok', '인코딩했어요. (평문 → Base64)');
        } catch (e) {
          Log.error('Base64 인코딩', e);
          setMsg('error', '인코딩 중 오류가 났어요: ' + e.message);
        }
      };
      const decode = () => {
        const r = Core.base64Decode(inp.value);
        if (r.ok) {
          showResult(r.text);
          setMsg('ok', '디코딩했어요. (Base64 → 평문)');
        } else setMsg('error', r.error);
      };
      const swap = () => {
        const a = inp.value;
        inp.value = out.value;
        b64State.input = inp.value;
        showResult(a);
        setMsg('info', '입력과 결과를 맞바꿨어요.');
      };
      const clear = () => {
        inp.value = '';
        b64State.input = '';
        showResult('');
        setMsg('info', '모두 지웠어요.');
        inp.focus();
      };
      const copy = async () => {
        if (!out.value) return setMsg('error', '복사할 결과가 없어요.');
        const ok = await copyText(out.value);
        setMsg(ok ? 'ok' : 'error', ok ? '결과를 클립보드에 복사했어요.' : '복사하지 못했어요. 결과칸을 직접 선택해서 복사해 주세요.');
      };
      c.append(
        h('label', { class: 'lab', for: 'kt-b64-in' }, '입력'),
        inp,
        h('div', { class: 'row' },
          h('button', { class: 'btn primary', type: 'button', onclick: encode }, '인코딩 (평문 → Base64)'),
          h('button', { class: 'btn primary', type: 'button', onclick: decode }, '디코딩 (Base64 → 평문)')),
        h('div', { class: 'row' },
          h('button', { class: 'btn', type: 'button', onclick: swap, title: '입력칸과 결과칸의 내용을 서로 바꿔요' }, '⇅ 맞바꾸기'),
          h('button', { class: 'btn', type: 'button', onclick: clear }, '지우기')),
        msg,
        h('label', { class: 'lab', for: 'kt-b64-out' }, '결과'),
        out,
        h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: copy }, '결과 복사')),
        linkRow
      );
      if (b64State.output) showResult(b64State.output);
      setTimeout(() => inp.focus(), 0);
    },
  });

  /* ---------- 도구 2: 즐겨찾기 라이브러리 ---------- */
  const favState = { query: '', tags: [], detail: null, showAllTags: false };
  registerTool({
    id: 'favs',
    label: '즐겨찾기 라이브러리',
    render(c) {
      const draw = () => {
        c.textContent = '';
        if (favState.detail && Favs.has(favState.detail)) drawDetail(c, favState.detail, draw);
        else {
          favState.detail = null;
          drawList(c, draw);
        }
      };
      draw();
      return Favs.onChange(() => {
        // 상세 화면에서 메모 입력 중일 때는 다시 그리지 않음
        if (!favState.detail) draw();
      });
    },
  });

  function favTitle(f, lang) {
    return (lang === 'orig' ? f.title.orig || f.title.ko : f.title.ko || f.title.orig) || f.key;
  }

  function drawList(c, redraw) {
    const lang = settings.lang === 'orig' ? 'orig' : 'ko';
    const all = Favs.list();
    const search = h('input', { class: 'inp', type: 'search', placeholder: '제목·코드·메모로 검색', 'aria-label': '즐겨찾기 검색', value: favState.query });
    const tagBox = h('div', { class: 'tagbox', 'aria-label': '태그 필터' });
    const info = h('div', { class: 'muted', style: 'font-size:13px;margin-top:8px' });
    const listEl = h('div', { class: 'favlist' });
    const fileInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
    const ioMsg = h('div', { role: 'status', 'aria-live': 'polite' });

    const drawTags = () => {
      tagBox.textContent = '';
      const tags = Core.collectTags(all, lang);
      favState.tags = favState.tags.filter((t) => tags.some((x) => x.tag === t));
      const limit = favState.showAllTags ? tags.length : 20;
      tags.slice(0, limit).forEach(({ tag, count }) => {
        const on = favState.tags.includes(tag);
        tagBox.append(
          h('button', { class: 'chip' + (on ? ' on' : ''), type: 'button', 'aria-pressed': String(on), onclick: () => {
            favState.tags = on ? favState.tags.filter((t) => t !== tag) : favState.tags.concat(tag);
            drawTags();
            drawItems();
          } }, `${tag} ${count}`)
        );
      });
      if (tags.length > 20) {
        tagBox.append(h('button', { class: 'btn sm', type: 'button', onclick: () => {
          favState.showAllTags = !favState.showAllTags;
          drawTags();
        } }, favState.showAllTags ? '태그 접기' : `태그 더 보기 (+${tags.length - 20})`));
      }
      if (favState.tags.length) {
        tagBox.append(h('button', { class: 'btn sm', type: 'button', onclick: () => {
          favState.tags = [];
          drawTags();
          drawItems();
        } }, '태그 선택 해제'));
      }
    };

    const drawItems = () => {
      listEl.textContent = '';
      const items = Core.filterFavorites(all, { query: favState.query, tags: favState.tags, lang });
      info.textContent = all.length ? `전체 ${all.length}개 중 ${items.length}개 표시` : '';
      if (!all.length) {
        listEl.append(h('div', { class: 'empty' }, '아직 즐겨찾기한 작품이 없어요.', h('br'), '게시글의 [미리보기] 카드에서 ☆ 즐겨찾기를 누르면 여기에 모여요.'));
        return;
      }
      if (!items.length) {
        listEl.append(h('div', { class: 'empty' }, '조건에 맞는 작품이 없어요. 검색어나 태그 선택을 바꿔 보세요.'));
        return;
      }
      for (const f of items) {
        const thumb = f.images && f.images[0]
          ? h('img', { class: 'th', referrerpolicy: 'no-referrer', loading: 'lazy', alt: '', src: f.images[0].src })
          : h('div', { class: 'th' });
        listEl.append(
          h('button', { class: 'fav', type: 'button', onclick: () => {
            favState.detail = f.key;
            redraw();
          } },
            thumb,
            h('div', null,
              h('div', { class: 't' }, favTitle(f, lang)),
              h('div', { class: 's' }, f.key),
              f.memo ? h('div', { class: 'memo' }, '📝 ' + f.memo) : null))
        );
      }
    };

    search.addEventListener('input', () => {
      favState.query = search.value;
      drawItems();
    });

    const doExport = () => {
      try {
        const blob = new Blob([Core.serializeFavorites(Favs.all())], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const d = new Date();
        const name = `kone-toolkit-즐겨찾기-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
        const a = h('a', { href: url, download: name });
        c.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        ioMsg.className = 'msg ok';
        ioMsg.textContent = `${Object.keys(Favs.all()).length}개 항목을 “${name}” 파일로 내보냈어요.`;
      } catch (e) {
        Log.error('즐겨찾기 내보내기', e);
        ioMsg.className = 'msg error';
        ioMsg.textContent = '내보내기 실패: ' + e.message;
      }
    };
    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const r = Core.parseFavoritesBackup(String(reader.result || ''));
        if (!r.ok) {
          ioMsg.className = 'msg error';
          ioMsg.textContent = r.error;
          return;
        }
        const merged = Core.mergeFavorites(Favs.all(), r.items);
        Favs.save(merged.favs);
        ioMsg.className = 'msg ok';
        ioMsg.textContent = `가져오기 완료: 새 항목 ${merged.added}개, 갱신 ${merged.updated}개${r.skipped ? `, 형식이 맞지 않아 건너뜀 ${r.skipped}개` : ''}.`;
      };
      reader.onerror = () => {
        ioMsg.className = 'msg error';
        ioMsg.textContent = '파일을 읽지 못했어요.';
      };
      reader.readAsText(file);
      fileInput.value = '';
    });

    c.append(
      search, tagBox, info, listEl,
      h('div', { class: 'sect', style: 'margin-top:14px' },
        h('h4', null, '백업'),
        h('div', { class: 'muted', style: 'font-size:13px' }, '즐겨찾기와 메모를 JSON 파일로 저장하거나, 저장한 파일에서 다시 불러와요.'),
        h('div', { class: 'row' },
          h('button', { class: 'btn', type: 'button', onclick: doExport }, 'JSON 내보내기'),
          h('button', { class: 'btn', type: 'button', onclick: () => fileInput.click() }, 'JSON 가져오기')),
        fileInput, ioMsg)
    );
    drawTags();
    drawItems();
  }

  function drawDetail(c, key, redraw) {
    const lang = settings.lang === 'orig' ? 'orig' : 'ko';
    const f = Favs.get(key);
    const state = { imgIndex: 0 };
    const memo = h('textarea', { class: 'ta', id: 'kt-memo', rows: '4', style: 'font-family:var(--font);font-size:14px', placeholder: '이 작품에 대한 개인 메모를 적어 두세요', value: f.memo || '' });
    const memoMsg = h('div', { role: 'status', 'aria-live': 'polite', class: 'muted', style: 'font-size:12.5px;min-height:1.6em' });
    const saveMemo = () => {
      Favs.setMemo(key, memo.value);
      memoMsg.textContent = '메모를 저장했어요.';
    };
    let timer = null;
    memo.addEventListener('input', () => {
      memoMsg.textContent = '입력 중… (잠시 후 자동 저장)';
      clearTimeout(timer);
      timer = setTimeout(saveMemo, 800);
    });
    const back = () => {
      clearTimeout(timer);
      if (memo.value !== (Favs.get(key) || {}).memo) Favs.setMemo(key, memo.value);
      favState.detail = null;
      redraw();
    };
    const refresh = async (btn) => {
      btn.disabled = true;
      btn.textContent = '불러오는 중…';
      try {
        const item = f.kind === 'steam' ? Core.steamItem(f.id) : Core.dlItem(f.id);
        const model = await Data.ensure(item, true);
        Favs.add(model);
        redraw();
      } catch (e) {
        Log.error(`즐겨찾기 갱신 (${key})`, e);
        btn.disabled = false;
        btn.textContent = '갱신 실패 – 다시 시도';
      }
    };
    const tags = langPick(f.tags, lang);
    const otherTitle = lang === 'ko' ? f.title.orig : f.title.ko;
    c.append(
      h('div', { class: 'row', style: 'margin-top:0' }, h('button', { class: 'btn sm', type: 'button', onclick: back }, '← 목록으로')),
      h('div', { class: 'muted', style: 'font-size:13px' }, `${f.kind === 'steam' ? 'Steam' : 'DLsite'} · ${f.key}`),
      h('h4', { style: 'font-size:16px;line-height:1.45;margin:2px 0 4px' }, favTitle(f, lang)),
      otherTitle && otherTitle !== favTitle(f, lang) ? h('div', { class: 'muted', style: 'font-size:13px;margin-bottom:8px' }, otherTitle) : null,
      buildCarousel(f.images, state, (imgs, i) => UI.openLightbox(imgs, i)),
      buildInfoList(Object.assign({ kind: f.kind }, f), lang),
      tags.length
        ? h('div', { class: 'tags' }, tags.map((t) => h('button', { class: 'chip', type: 'button', title: '이 태그로 목록 모아보기', onclick: () => {
          clearTimeout(timer);
          if (memo.value !== (Favs.get(key) || {}).memo) Favs.setMemo(key, memo.value);
          favState.detail = null;
          favState.tags = [t];
          favState.query = '';
          redraw();
        } }, t)))
        : null,
      h('label', { class: 'lab', for: 'kt-memo' }, '개인 메모'),
      memo, memoMsg,
      h('div', { class: 'row' },
        f.url ? h('a', { class: 'btn primary', href: f.url, target: '_blank', rel: 'noopener noreferrer' }, '원본 사이트로 이동 ↗') : null,
        h('button', { class: 'btn', type: 'button', onclick: (e) => refresh(e.currentTarget) }, '최신 정보로 갱신'),
        h('button', { class: 'btn danger', type: 'button', onclick: () => {
          clearTimeout(timer);
          favState.detail = null;
          Favs.remove(key);
          redraw();
        } }, '즐겨찾기 해제')),
      h('div', { class: 'muted', style: 'font-size:12px' }, `추가한 날: ${new Date(f.addedAt).toLocaleString('ko-KR')}`)
    );
  }

  /* ---------- 도구 3: 진단/설정 ---------- */
  let lastReport = '';
  registerTool({
    id: 'diag',
    label: '진단/설정',
    render(c) {
      const results = h('div', { class: 'diag', 'aria-live': 'polite' });
      const diagMsg = h('div', { role: 'status' });
      const runBtn = h('button', { class: 'btn primary', type: 'button' }, '연결 및 기능 자가 진단 실행');
      const copyBtn = h('button', { class: 'btn', type: 'button' }, '진단 결과 복사');
      if (lastReport) results.append(h('div', { class: 'log' }, lastReport));

      runBtn.addEventListener('click', async () => {
        runBtn.disabled = true;
        runBtn.textContent = '진단 중…';
        results.textContent = '';
        diagMsg.textContent = '';
        lastReport = await runDiagnostics(results);
        runBtn.disabled = false;
        runBtn.textContent = '연결 및 기능 자가 진단 다시 실행';
      });
      copyBtn.addEventListener('click', async () => {
        if (!lastReport) {
          diagMsg.className = 'msg error';
          diagMsg.textContent = '먼저 [자가 진단 실행]을 눌러 주세요.';
          return;
        }
        const ok = await copyText(lastReport);
        diagMsg.className = ok ? 'msg ok' : 'msg error';
        diagMsg.textContent = ok ? '진단 결과를 복사했어요. 문의할 때 그대로 붙여넣으면 돼요.' : '복사에 실패했어요.';
      });

      // 설정
      const langKo = h('input', { type: 'radio', name: 'kt-lang', id: 'kt-lang-ko', checked: settings.lang !== 'orig' });
      const langOrig = h('input', { type: 'radio', name: 'kt-lang', id: 'kt-lang-orig', checked: settings.lang === 'orig' });
      const onLang = () => saveSettings({ lang: langOrig.checked ? 'orig' : 'ko' });
      langKo.addEventListener('change', onLang);
      langOrig.addEventListener('change', onLang);
      const tr = h('input', { type: 'checkbox', id: 'kt-tr', checked: !!settings.translate });
      tr.addEventListener('change', () => saveSettings({ translate: tr.checked }));
      const lists = h('input', { type: 'checkbox', id: 'kt-lists', checked: !!settings.scanLists });
      lists.addEventListener('change', () => {
        saveSettings({ scanLists: lists.checked });
        Scanner.reset();
      });
      const b64 = h('input', { type: 'checkbox', id: 'kt-b64auto', checked: !!settings.b64Auto });
      b64.addEventListener('change', () => {
        saveSettings({ b64Auto: b64.checked });
        Scanner.reset();
      });
      const ttl = h('input', { class: 'inp', type: 'number', id: 'kt-ttl', min: '1', max: '365', value: String(settings.ttlDays) });
      ttl.addEventListener('change', () => {
        const v = Math.min(365, Math.max(1, parseInt(ttl.value, 10) || 7));
        ttl.value = String(v);
        saveSettings({ ttlDays: v });
      });
      // 테마 (자동 / 라이트 / 다크)
      const themeNames = { auto: '자동 (kone 따라가기)', light: '라이트', dark: '다크' };
      const themeRadios = Core.THEMES.map((t) => {
        const r = h('input', { type: 'radio', name: 'kt-theme', id: 'kt-theme-' + t, value: t, checked: settings.theme === t });
        r.addEventListener('change', () => r.checked && saveSettings({ theme: t }));
        return [r, h('label', { for: 'kt-theme-' + t }, themeNames[t])];
      });
      const unTheme = onSettings((s, patch) => {
        if (patch && 'theme' in patch) for (const [r] of themeRadios) r.checked = r.value === s.theme;
      });
      // 미리보기 표시 항목 7개
      const fieldBoxes = Core.CARD_FIELDS.map(([k, label]) => {
        const cb = h('input', { type: 'checkbox', id: 'kt-cf-' + k, checked: settings.cardFields[k] !== false });
        cb.addEventListener('change', () => saveSettings({ cardFields: Object.assign({}, settings.cardFields, { [k]: cb.checked }) }));
        return h('label', { class: 'cf', for: 'kt-cf-' + k }, cb, label);
      });
      const cacheInfo = h('span', { class: 'muted' });
      const errInfo = h('span', { class: 'muted' });
      const setMsgEl = h('div', { role: 'status', 'aria-live': 'polite' });
      const refreshCounts = () => {
        cacheInfo.textContent = `저장된 작품 정보 ${Data.cacheCount()}개`;
        errInfo.textContent = `기록된 오류 ${Log.all().length}개`;
      };
      refreshCounts();

      c.append(
        h('div', { class: 'sect' },
          h('h4', null, '자가 진단'),
          h('div', { class: 'muted', style: 'font-size:13px' }, 'DLsite·Steam·Google 번역 연결, 저장소, 페이지 구조, 최근 오류를 한 번에 점검해요.'),
          h('div', { class: 'row' }, runBtn, copyBtn),
          diagMsg, results),
        h('div', { class: 'sect' },
          h('h4', null, '화면 테마'),
          h('div', { class: 'set', role: 'radiogroup', 'aria-label': '화면 테마' }, themeRadios),
          h('div', { class: 'muted', style: 'font-size:12.5px' }, '바꾸는 즉시 버튼·팝업·미리보기 카드에 적용돼요. 팝업 위쪽의 ☀/🌙 버튼으로도 바로 바꿀 수 있어요.')),
        h('div', { class: 'sect' },
          h('h4', null, '미리보기 창 표시 항목'),
          h('div', { class: 'muted', style: 'font-size:12.5px' }, '체크한 항목만 미리보기 카드에 보여요. 제목·이미지·작품 형식은 항상 표시돼요.'),
          h('div', { class: 'cfs', role: 'group', 'aria-label': '미리보기 창 표시 항목' }, fieldBoxes),
          h('div', { class: 'row' },
            h('button', { class: 'btn sm', type: 'button', onclick: () => {
              saveSettings({ cardFields: Core.normalizeCardFields(null) });
              fieldBoxes.forEach((l) => (l.querySelector('input').checked = true));
            } }, '모두 켜기'))),
        h('div', { class: 'sect' },
          h('h4', null, '설정'),
          h('div', { class: 'set', role: 'radiogroup', 'aria-label': '기본 표시 언어' },
            h('span', null, '기본 표시 언어:'),
            langKo, h('label', { for: 'kt-lang-ko' }, '한국어'),
            langOrig, h('label', { for: 'kt-lang-orig' }, '원문')),
          h('div', { class: 'set' }, tr, h('label', { for: 'kt-tr' }, 'DLsite 제목을 Google 번역으로 자동 번역')),
          h('div', { class: 'set' }, lists, h('label', { for: 'kt-lists' }, '게시판 목록 화면에서도 코드 감지 (작은 배지로 표시)')),
          h('div', { class: 'set' }, b64, h('label', { for: 'kt-b64auto' }, 'Base64 문자열 자동 해독 (링크 바로가기 / 글 복사 버튼 표시)')),
          h('div', { class: 'set' }, h('label', { for: 'kt-ttl' }, '작품 정보 보관 기간(일):'), ttl),
          h('div', { class: 'set' }, cacheInfo,
            h('button', { class: 'btn sm', type: 'button', onclick: () => {
              const n = Data.clearCache();
              setMsgEl.className = 'msg ok';
              setMsgEl.textContent = `캐시 ${n}개를 비웠어요. 다음 미리보기부터 새로 불러와요.`;
              refreshCounts();
            } }, '캐시 비우기')),
          h('div', { class: 'set' }, errInfo,
            h('button', { class: 'btn sm', type: 'button', onclick: () => {
              Log.clear();
              setMsgEl.className = 'msg ok';
              setMsgEl.textContent = '오류 기록을 비웠어요.';
              refreshCounts();
            } }, '오류 기록 비우기')),
          setMsgEl)
      );
      return () => unTheme();
    },
  });

  async function runDiagnostics(container) {
    const lines = [];
    const now = new Date();
    const tmVer = typeof GM_info !== 'undefined' && GM_info && GM_info.version ? GM_info.version : '알 수 없음';
    const tmName = typeof GM_info !== 'undefined' && GM_info && GM_info.scriptHandler ? GM_info.scriptHandler : 'Tampermonkey';
    lines.push('[kone 툴킷 자가 진단 결과]');
    lines.push(`시각: ${now.toLocaleString('ko-KR')}`);
    lines.push(`스크립트: v${VERSION} / ${tmName} ${tmVer}`);
    lines.push(`브라우저: ${navigator.userAgent}`);
    lines.push(`페이지 경로: ${location.pathname}`);
    lines.push(`설정: ${JSON.stringify(settings)}`);
    lines.push('----------------------------------------');

    const row = (name) => {
      const icon = h('span', null, '⏳');
      const detail = h('div', { class: 'd' }, '확인 중…');
      container.append(h('div', { class: 'drow' }, icon, h('div', null, h('div', { class: 'n' }, name), detail)));
      return { icon, detail };
    };
    const check = async (name, fn) => {
      const r = row(name);
      const t0 = performance.now();
      try {
        const text = await fn();
        const ms = Math.round(performance.now() - t0);
        r.icon.textContent = '✅';
        r.detail.textContent = `정상 (${ms}ms) ${text || ''}`;
        lines.push(`✅ ${name}: 정상 (${ms}ms) ${text || ''}`);
      } catch (e) {
        const ms = Math.round(performance.now() - t0);
        r.icon.textContent = '❌';
        r.detail.textContent = `오류 (${ms}ms): ${e.message || e}`;
        lines.push(`❌ ${name}: 오류 (${ms}ms) ${e.message || e}`);
      }
    };

    await check('저장소 (GM_setValue / GM_getValue)', async () => {
      const k = 'kt:diag-test';
      const v = { n: Math.random(), s: '한글✓' };
      GM_setValue(k, v);
      const got = GM_getValue(k);
      GM_deleteValue(k);
      if (!got || got.n !== v.n || got.s !== v.s) throw new Error('저장한 값과 읽은 값이 달라요');
      return `캐시 ${Data.cacheCount()}개 · 즐겨찾기 ${Favs.list().length}개`;
    });
    await check('DLsite 통신 (공식 API)', async () => {
      const m = await Api.dlsiteApi('RJ245015');
      if (!m) throw new Error('응답은 왔지만 작품 정보가 비어 있어요');
      return `“${m.title.orig.slice(0, 20)}…” 장르 ${m.tags.ko.length}개`;
    });
    await check('DLsite 통신 (공식 한국어 페이지)', async () => {
      const info = await Api.dlsiteHtml('RJ245015', 'maniax');
      if (!info) throw new Error('페이지 구조를 읽지 못했어요 (DLsite 화면 구조가 바뀌었을 수 있어요)');
      return `작품 형식: ${info.workType.join(', ') || '-'} / 장르 ${info.genres.length}개 / 판매수·평가 영역 ${info.stats ? '읽음' : '못 읽음'}`;
    });
    await check('DLsite 판매량·평점', async () => {
      const s = await Api.dlsiteStats('RJ245015');
      if (!s) throw new Error('판매량·평점 응답을 읽지 못했어요 (공식 한국어 페이지 값으로 대체됩니다)');
      return `판매량 ${Core.formatSales(s) || '-'} / 평점 ${Core.formatRating(s, 'dlsite') || '-'}`;
    });
    await check('Steam 통신 (Store API)', async () => {
      const m = await Api.steam('1748620');
      if (!m) throw new Error('작품 정보를 받지 못했어요');
      return `“${m.title.orig}” (${m.lang === 'koreana' ? '한국어' : '영어'} 데이터)`;
    });
    await check('Steam 리뷰 요약', async () => {
      const s = await Api.steamReviews('1748620');
      if (!s) throw new Error('리뷰 요약을 받지 못했어요 (추천 수로 대체됩니다)');
      return Core.formatRating(s, 'steam');
    });
    await check('글꼴 (학교안심 그림일기)', async () => {
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      const s = Fonts.status();
      if (s === 'local') return 'PC에 설치된 글꼴로 표시 중';
      if (s === 'web') return '눈누 웹폰트로 표시 중 (PC에 설치하면 더 빨라요)';
      throw new Error('글꼴을 찾지 못해 기본 글꼴로 표시 중이에요');
    });
    await check('Google 번역 통신', async () => {
      const t = await Api.translate('こんにちは');
      if (!t) throw new Error('번역 결과가 비어 있어요');
      return `こんにちは → ${t}`;
    });
    await check('kone.gg 페이지 구조', async () => {
      const article = document.querySelector('#post-article');
      const comment = document.querySelector('#post-comment');
      const btns = document.querySelectorAll('kt-btn').length;
      const b64n = document.querySelectorAll('kt-b64').length;
      if (/^\/s\/[^/]+\/[^/?#]+/.test(location.pathname) && !/\/(write|log)$/.test(location.pathname) && !article) {
        throw new Error('게시글 화면인데 본문 영역(#post-article)을 찾지 못했어요. kone.gg 구조가 바뀌었을 수 있어요');
      }
      return `본문 ${article ? '있음' : '없음(게시글 화면 아님)'} · 댓글 ${comment ? '있음' : '없음'} · 코드 배지 ${btns}개 · Base64 해독 ${b64n}개`;
    });

    const errs = Log.all().slice(-10);
    const r = row('최근 오류 기록');
    if (!errs.length) {
      r.icon.textContent = '✅';
      r.detail.textContent = '기록된 오류가 없어요';
      lines.push('✅ 최근 오류 기록: 없음');
    } else {
      r.icon.textContent = '⚠️';
      r.detail.textContent = `최근 ${errs.length}개 (아래 목록 참고)`;
      container.append(h('div', { class: 'log' }, errs.map((e) => `${new Date(e.t).toLocaleString('ko-KR')} [${e.where}] ${e.msg}`).join('\n')));
      lines.push(`⚠️ 최근 오류 기록 (${errs.length}개):`);
      errs.forEach((e) => lines.push(`  - ${new Date(e.t).toLocaleString('ko-KR')} [${e.where}] ${e.msg}`));
    }
    return lines.join('\n');
  }

  /** 다른 페이지로 이동했을 때: 팝업·확대 창·미리보기 카드를 모두 닫힌 상태로 (런처 버튼은 유지) */
  function closeAllOnRoute() {
    try {
      if (UI.lightbox) UI.closeLightbox();
      if (UI.isOpen) UI.toggle(false);
    } catch (e) {
      Log.error('팝업 닫기', e);
    }
    for (const c of [...Cards.all]) {
      try {
        c.close();
      } catch (e) {
        Log.error('미리보기 닫기', e);
      }
    }
  }

  /* ---------- 시작 & 페이지 변화 감지 ---------- */
  function start() {
    try {
      GM_addStyle('kt-btn{display:inline-flex;flex-shrink:0}kt-b64{display:inline-flex;flex-shrink:1;min-width:0}kt-card{display:block}kt-ui{display:block}');
    } catch (e) {
      Log.error('기본 스타일', e);
    }
    // 글꼴: @font-face 는 문서 <head> 에 등록해야 Shadow DOM 안에서도 쓰인다 (Chromium)
    try {
      GM_addStyle(Core.FONT_FACE_CSS);
      Fonts.watch();
    } catch (e) {
      Log.error('글꼴 등록', e);
    }
    Theme.current = Theme.detect();
    UI.init();

    let timer = null;
    let lastUrl = location.href;
    const tick = () => {
      timer = null;
      try {
        UI.ensureAttached();
        Theme.apply();
        Cards.prune();
        Scanner.scanAll();
      } catch (e) {
        Log.error('페이지 갱신 처리', e);
      }
    };
    const schedule = (delay) => {
      if (timer) return;
      timer = setTimeout(tick, delay == null ? 250 : delay);
    };
    const isOwnNode = (n) => n.nodeType === 1 && (n.hasAttribute('data-kt') || /^KT-/.test(n.nodeName));
    const mo = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === 'characterData') {
          if (m.target.parentElement && !m.target.parentElement.closest('[data-kt]')) return schedule();
          continue;
        }
        if (m.type === 'attributes') return schedule(50); // 다크/라이트 전환
        const nodes = [...m.addedNodes, ...m.removedNodes];
        if (nodes.some((n) => !isOwnNode(n))) return schedule();
      }
    });
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });

    // SPA 주소 변경 감지 → 열려 있던 툴킷 팝업·미리보기 카드·이미지 확대 창을 닫는다 (런처 버튼은 그대로)
    // 참고: Tampermonkey 스크립트는 페이지와 분리된 공간에서 돌아서 history.pushState 를 덮어써도
    //       kone 자신의 호출은 잡히지 않는다. 그래서 브라우저 공용 이벤트들과 감시를 겹쳐 쓴다.
    const route = Core.createRouteWatcher(() => location.href, (prev, now) => {
      lastUrl = now;
      closeAllOnRoute();
      schedule(300);
    });
    const checkRoute = () => {
      try {
        route.check();
      } catch (e) {
        Log.error('페이지 이동 감지', e);
      }
    };
    // ① Navigation API: pushState/replaceState/뒤로가기 모두 알려 줌 (Chrome 102+, 분리 공간에서도 동작)
    try {
      if (window.navigation && typeof window.navigation.addEventListener === 'function') {
        window.navigation.addEventListener('currententrychange', () => setTimeout(checkRoute, 0));
        window.navigation.addEventListener('navigatesuccess', () => setTimeout(checkRoute, 0));
      }
    } catch (e) {
      Log.error('Navigation API 연결', e);
    }
    // ② 뒤로/앞으로 가기, 해시 변경
    window.addEventListener('popstate', checkRoute);
    window.addEventListener('hashchange', checkRoute);
    // ③ 화면이 바뀔 때(MutationObserver)도 주소를 확인
    new MutationObserver(checkRoute).observe(document.body, { childList: true, subtree: true });
    // ④ 마지막 안전장치: 주기 확인
    setInterval(checkRoute, 700);
    // 첫 감지는 사이트 화면 준비(hydration)가 끝난 뒤에
    schedule(800);
  }

  try {
    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start, { once: true });
  } catch (e) {
    Log.error('시작', e);
  }
})();
