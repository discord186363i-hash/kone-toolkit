// kone-toolkit 핵심 로직 자동 검증
// 실행: node tests/verify.mjs   (프로젝트 폴더에서)
// 배포용 스크립트(kone-toolkit.user.js)는 수정하지 않고, 그 안의 Core(순수 로직)만 불러와 시험한다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const MAIN = path.join(root, 'kone-toolkit.user.js');
const LOADER = path.join(root, 'loader.user.js'); // 내 PC 전용 (업로드 제외)
const LOADER_EXAMPLE = path.join(root, 'loader.example.user.js'); // 업로드용 예시
const fx = (name) => fs.readFileSync(path.join(here, 'fixtures', name), 'utf8').replace(/^﻿/, '');

const require = createRequire(import.meta.url);
const Core = require(MAIN);

let pass = 0;
let fail = 0;
const failures = [];
function test(name, fn) {
  try {
    fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    fail++;
    failures.push(name);
    console.log(`  ✗ ${name}\n      ${String(e.message).split('\n').join('\n      ')}`);
  }
}
function section(title) {
  console.log(`\n■ ${title}`);
}
const keys = (items) => items.map((x) => x.key);

/* ------------------------------------------------------------------ */
section('Base64 인코딩/디코딩');

test('한글/특수문자/이모지 왕복 변환', () => {
  const samples = ['안녕하세요 코네', '특수문자 !@#$%^&*()_+-=[]{};\':",./<>?`~', '이모지 😀👍🏻🇰🇷 👨‍👩‍👧', '日本語テキスト・ｶﾀｶﾅ', 'a', '', '줄바꿈\n탭\t공백  끝'];
  for (const s of samples) {
    const enc = Core.base64Encode(s);
    const dec = Core.base64Decode(enc);
    if (s === '') {
      assert.equal(enc, '');
      assert.equal(dec.ok, false); // 빈 입력은 안내 메시지
    } else {
      assert.equal(dec.ok, true, `실패: ${s}`);
      assert.equal(dec.text, s);
    }
  }
});

test('표준 값 일치 (Node Buffer 와 비교)', () => {
  const s = '코네 kone.gg ✓ 🎮';
  assert.equal(Core.base64Encode(s), Buffer.from(s, 'utf8').toString('base64'));
});

test('kone 게시글에 실제로 쓰인 Base64 링크 디코딩', () => {
  const r = Core.base64Decode('aHR0cHM6Ly9raW8uYWMvYy9hV3MtZ2VPOGlHUHZqNklNaGZxQWli');
  assert.equal(r.ok, true);
  assert.match(r.text, /^https:\/\/kio\.ac\/c\//);
});

test('앞뒤 공백/줄바꿈/중간 줄바꿈 자동 정리', () => {
  const enc = Core.base64Encode('공백 정리 테스트');
  const messy = `\n   ${enc.slice(0, 8)}\r\n  ${enc.slice(8)}   \n\t`;
  const r = Core.base64Decode(messy);
  assert.equal(r.ok, true);
  assert.equal(r.text, '공백 정리 테스트');
});

test('패딩(=) 없는 입력과 URL-safe(-, _) 입력 허용', () => {
  const s = '??>>~~ 한글';
  const std = Core.base64Encode(s);
  const urlSafe = std.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.equal(Core.base64Decode(urlSafe).text, s);
});

test('잘못된 입력은 예외 없이 한국어 오류 안내', () => {
  const bad = ['!!!!', '한글은Base64아님', 'abc=def', 'A', 'abcde', '   ', null, undefined];
  for (const b of bad) {
    let r;
    assert.doesNotThrow(() => {
      r = Core.base64Decode(b);
    });
    assert.equal(r.ok, false, `오류여야 함: ${b}`);
    assert.match(r.error, /[가-힣]/, '한국어 안내 문구');
  }
});

test('UTF-8 이 아닌 바이너리 데이터는 안내 메시지', () => {
  const r = Core.base64Decode(Buffer.from([0xff, 0xfe, 0xfd, 0x80]).toString('base64'));
  assert.equal(r.ok, false);
  assert.match(r.error, /UTF-8/);
});

test('큰 입력(100KB)도 처리', () => {
  const s = '가나다라마바사🙂'.repeat(5000);
  assert.equal(Core.base64Decode(Core.base64Encode(s)).text, s);
});

/* ------------------------------------------------------------------ */
section('Base64 자동 감지·해독 (본문/댓글/목록)');

const EX1 = 'aHR0cHM6Ly9raW8uYWMvYy9kWERieUpKSmNsUWR2WlU3amNuNmli';
const EX2 = 'aHR0cHM6Ly9raW8uYWMvYy9iWExNUUU2VzcxUEl6N2FrYWtuQWli';
const EX3 = 'VE9NQk9Z';
const EX4 = '65GY7J207IScIOuzuCDqv4jsnZgg64SI66i466Gc';

test('예시 1·2: 최종 결과가 링크', () => {
  assert.deepEqual(Core.decodeBase64Auto(EX1), { kind: 'url', value: 'https://kio.ac/c/dXDbyJJJclQdvZU7jcn6ib', depth: 1 });
  assert.deepEqual(Core.decodeBase64Auto(EX2), { kind: 'url', value: 'https://kio.ac/c/bXLMQE6W71PIz7akaknAib', depth: 1 });
});

test('예시 3: 패딩 없는 짧은 영문 8자 → TOMBOY', () => {
  assert.deepEqual(Core.decodeBase64Auto(EX3), { kind: 'text', value: 'TOMBOY', depth: 1 });
});

test('예시 4: 긴 UTF-8 한글', () => {
  assert.deepEqual(Core.decodeBase64Auto(EX4), { kind: 'text', value: '둘이서 본 꿈의 너머로', depth: 1 });
});

test('쉼표로 붙은 4개 예시를 각각 분리해 해독', () => {
  const r = Core.findBase64InText(`${EX1},${EX2},${EX3},${EX4}`);
  assert.deepEqual(r.map((x) => x.value), ['https://kio.ac/c/dXDbyJJJclQdvZU7jcn6ib', 'https://kio.ac/c/bXLMQE6W71PIz7akaknAib', 'TOMBOY', '둘이서 본 꿈의 너머로']);
  assert.deepEqual(r.map((x) => x.kind), ['url', 'url', 'text', 'text']);
});

test('문장 속·공백·줄바꿈·괄호와 섞여 있어도 분리', () => {
  const r = Core.findBase64InText(`링크: ${EX1}\n비번(${EX3}) / 제목 "${EX4}"`);
  assert.deepEqual(r.map((x) => x.value), ['https://kio.ac/c/dXDbyJJJclQdvZU7jcn6ib', 'TOMBOY', '둘이서 본 꿈의 너머로']);
});

test('다중(중첩) 인코딩: 2중·3중·5중 → 최종 결과', () => {
  const b = (s) => Buffer.from(s, 'utf8').toString('base64');
  const url = 'https://kio.ac/c/dXDbyJJJclQdvZU7jcn6ib';
  assert.deepEqual(Core.decodeBase64Auto(b(b(url))), { kind: 'url', value: url, depth: 2 });
  assert.deepEqual(Core.decodeBase64Auto(b(b(b('비밀번호는 코네123')))), { kind: 'text', value: '비밀번호는 코네123', depth: 3 });
  let five = url;
  for (let i = 0; i < 5; i++) five = b(five);
  assert.deepEqual(Core.decodeBase64Auto(five), { kind: 'url', value: url, depth: 5 });
  // 6중은 최대 5단계까지만 풀고, 그 시점의 결과(아직 Base64 형태 글자)를 돌려준다
  const six = b(five);
  const r6 = Core.decodeBase64Auto(six);
  assert.equal(r6.depth, 5);
  assert.equal(r6.value, b(url));
});

test('URL-safe 및 패딩 포함/누락 변형', () => {
  const b = (s) => Buffer.from(s, 'utf8').toString('base64');
  const url = 'https://example.com/a?b=c&d=e~f';
  const std = b(url);
  assert.equal(Core.decodeBase64Auto(std).value, url);
  assert.equal(Core.decodeBase64Auto(std.replace(/=+$/, '')).value, url);
  assert.equal(Core.decodeBase64Auto(std.replace(/\+/g, '-').replace(/\//g, '_')).value, url);
});

test('오탐 방지: 일반 영단어·식별코드·숫자·날짜·경로·버전', () => {
  const negatives = [
    'Download', 'Password', 'Bookmark', 'Username', 'Settings', 'Comments', 'Everyone', 'Language', 'Japanese', 'Complete',
    'Required', 'Original', 'Translation', 'Simulation', 'Adventure', 'Keyboard', 'Function', 'Document', 'Platform', 'Category',
    'password', 'download', 'DOWNLOAD', 'PASSWORD', 'FLIPWITCH', 'WakuWaku', 'PlayStation', 'PurelyLovelyNTRly', 'GenAIdom',
    'Dead-End', 'Seed_of_Chaos', 'city_of_desire_', 'wayward-wml', 'grok-imagine-native-only', 'hentai_animation',
    'RJ01204507', 'VJ01000434', 'ST2756380', 'RJ245015', 'st4011180',
    '12345678', '20261205', '2024-08-20', '1920x1080', 'v20230425', 'v1_0_5a', 'Password1', 'test1234', 'DirectX11', 'RTX3060Ti',
    'innerHTML', 'textContent', 'localStorage', 'getElementById', 'DOUJIN3ARIES', 'MomoGames', 'snappixgames', 'buchuwarehouse',
  ];
  for (const w of negatives) assert.deepEqual(Core.findBase64InText(w), [], w);
});

test('오탐 방지: 일반 URL·이메일 속 문자열은 해독하지 않음', () => {
  const t = [
    'https://kone.gg/s/somisoft/dvLz8Fd5q6I-TXHB_ApAib',
    'https://www.dlsite.com/maniax/work/=/product_id/RJ01204507.html',
    `https://example.com/redirect?u=${EX1}`, // 링크 주소 안의 Base64 는 건드리지 않음
    'www.example.com/aHR0cHM6Ly9leGFtcGxlLmNvbQ',
    'someone.name@example.com',
  ];
  for (const s of t) assert.deepEqual(Core.findBase64InText(s), [], s);
  // 링크와 Base64 가 같은 문장에 있으면 Base64 만 해독
  assert.deepEqual(Core.findBase64InText(`https://kone.gg/s/x/abcdefgh ${EX3}`).map((x) => x.value), ['TOMBOY']);
});

test('오탐 방지: 해독은 되지만 깨진 결과(제어문자·\\uFFFD·낯선 문자)는 버림', () => {
  const b64 = (bytes) => Buffer.from(bytes).toString('base64');
  assert.equal(Core.decodeBase64Auto(b64([0x00, 0x01, 0x41, 0x42, 0x43, 0x44])), null, '제어문자');
  assert.equal(Core.decodeBase64Auto(b64([0xff, 0xfe, 0x41, 0x42, 0x43, 0x44])), null, '잘못된 UTF-8');
  assert.equal(Core.decodeBase64Auto(Buffer.from('ab�cd�', 'utf8').toString('base64')), null, '\\uFFFD 포함');
  assert.equal(Core.decodeBase64Auto(Buffer.from('ДЖЗИЙКЛМ', 'utf8').toString('base64')), null, '낯선 문자 체계');
  assert.equal(Core.decodeBase64Auto(Buffer.from('}{|^`~@#', 'utf8').toString('base64')), null, '기호 범벅');
  assert.equal(Core.isReadableText('둘이서 본 꿈'), true);
  assert.equal(Core.isReadableText('Hello 世界 こんにちは 😀'), true);
  assert.equal(Core.isReadableText('a\u0007b'), false);
});

test('오탐 방지: 무작위 영문/숫자 문자열 대량 검사 (오탐률 0.1% 미만)', () => {
  let seed = 12345;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const A = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let hits = 0;
  const N = 20000;
  for (let i = 0; i < N; i++) {
    let s = '';
    const L = 8 + (i % 16);
    for (let j = 0; j < L; j++) s += A[Math.floor(rand() * A.length)];
    if (Core.findBase64InText(s).length) hits++;
  }
  assert.ok(hits / N < 0.001, `오탐 ${hits}/${N}`);
});

test('URL 판정은 http/https 만 (javascript: 등은 링크로 만들지 않음)', () => {
  assert.equal(Core.isWebUrl('https://kio.ac/c/x'), true);
  assert.equal(Core.isWebUrl('http://example.com'), true);
  for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://x.com', 'https://localhost', 'https://a b.com', '']) assert.equal(Core.isWebUrl(bad), false, bad);
  const js = Buffer.from('javascript:alert(document.cookie)').toString('base64');
  const r = Core.decodeBase64Auto(js);
  assert.ok(!r || r.kind === 'text', 'javascript: 는 링크가 아닌 텍스트로만 취급');
});

/* ------------------------------------------------------------------ */
section('RJ / VJ / ST 코드 및 URL 감지 (kone.gg 실제 표기 기반)');

test('kone 실제 제목 표기들', () => {
  const cases = [
    ['(RJ01740092) PurelyLovelyNTRly 올회상 save 파일', ['RJ01740092']],
    ['[RJ245015] 오나사포학교 음란한 신체의 외국인 영어강사와 JOI 수업', ['RJ245015']],
    ['[복구요청] 청아)RJ01692358공원에서 놀고 있던 아이들', ['RJ01692358']],
    ['[복구 요청] VJ011410 천칭의 라데아', ['VJ011410']],
    ['[복구요청] [VJ01000434] [ai번역] 좀더! 임신!', ['VJ01000434']],
    ['[복구요청] ST2756380 Dead-End City', ['ST2756380']],
    ['[복구요청] FLIPWITCH - FORBIDDEN SEX HEX (ST1748620)', ['ST1748620']],
    ['[복구요청][st4011180]NTR아이돌:데자뷰', ['ST4011180']],
    ['[요청복구]RJ01348926/ST3561400 Fallen  Brand New World v1.0.5a', ['RJ01348926', 'ST3561400']],
    ['[AI] ST1015720, RJ199575 이차원 저택의 괴이한 이야기', ['ST1015720', 'RJ199575']],
    ['[요청복구] RJ01072476 ST2756380 Dead-End City', ['RJ01072476', 'ST2756380']],
    ['식별번호 : RJ01204507, ST 3850800', ['RJ01204507', 'ST3850800']], // 본문 양식 (ST 뒤 띄어쓰기)
    ['ST_2756380 / RJ-01204507 / RJ 245015', ['ST2756380', 'RJ01204507', 'RJ245015']],
  ];
  for (const [text, expected] of cases) assert.deepEqual(keys(Core.detectInText(text)), expected, text);
});

test('소문자 코드는 대문자로 정규화', () => {
  assert.deepEqual(keys(Core.detectInText('rj01204507 와 vj011410')), ['RJ01204507', 'VJ011410']);
});

test('본문 속 DLsite / Steam URL 텍스트', () => {
  const t = '링크 https://www.dlsite.com/maniax/work/=/product_id/RJ01204507.html 그리고 https://store.steampowered.com/app/3850800/WakuWaku_Park/';
  assert.deepEqual(keys(Core.detectInText(t)), ['RJ01204507', 'ST3850800']);
  assert.deepEqual(keys(Core.detectInText('steamcommunity.com/app/1748620/reviews')), ['ST1748620']);
});

test('같은 코드 중복은 하나로', () => {
  assert.deepEqual(keys(Core.detectInText('RJ245015 다시 RJ245015, rj245015')), ['RJ245015']);
  assert.deepEqual(keys(Core.detectInText('ST1748620 / store.steampowered.com/app/1748620')), ['ST1748620']);
});

test('오탐 방지: 앞뒤에 영문/숫자가 붙은 경우, 자릿수 오류', () => {
  const negatives = [
    'ABCRJ123456', // 앞에 영문
    'xRJ01204507', // 앞에 영문
    '1RJ123456', // 앞에 숫자
    'RJ1234567', // 7자리 (RJ는 6 또는 8자리)
    'RJ123456789', // 9자리
    'RJ12345', // 5자리
    'BEST2024', // 단어 속 ST
    'FIRST12345', // 단어 속 ST
    'ST12', // 너무 짧음
    'aHR0cHM6Ly9raW8uYWMvYy9hV3MtZ2VPOGlHUHZqNklNaGZxQWli', // Base64 문자열
    'testRJ01204507test',
    'store.steampowered.com/app/0/',
    'ST 2024', // 띄어쓰기 + 4자리는 코드로 보지 않음
    'ST  3850800', // 공백 2칸
    'RJ 1234567', // 7자리
    'BEST 3850800', // 단어 속 ST
  ];
  for (const n of negatives) assert.deepEqual(keys(Core.detectInText(n)), [], n);
});

test('한글/기호 경계는 정상 감지', () => {
  assert.deepEqual(keys(Core.detectInText('작품RJ01204507입니다')), ['RJ01204507']);
  assert.deepEqual(keys(Core.detectInText('코드:ST2756380!')), ['ST2756380']);
  assert.deepEqual(keys(Core.detectInText('【RJ01204507】')), ['RJ01204507']);
});

test('링크 주소(href) 감지', () => {
  assert.equal(Core.detectInHref('https://www.dlsite.com/maniax/work/=/product_id/RJ01204507.html').key, 'RJ01204507');
  assert.equal(Core.detectInHref('https://www.dlsite.com/pro/work/=/product_id/VJ01000434.html?locale=ko_KR').key, 'VJ01000434');
  assert.equal(Core.detectInHref('https://www.dlsite.com/maniax/announce/=/product_id/rj01204507.html').key, 'RJ01204507');
  assert.equal(Core.detectInHref('https://store.steampowered.com/app/3850800/WakuWaku_Park/').key, 'ST3850800');
  assert.equal(Core.detectInHref('https://steamcommunity.com/app/1748620').key, 'ST1748620');
  assert.equal(Core.detectInHref('https://kone.gg/s/somisoft/bKScMgSixGTAr1AH2St5Sb'), null, 'kone 내부 링크');
  assert.equal(Core.detectInHref('https://evil.example/?u=dlsite.com/RJ01204507'), null, '다른 사이트');
  assert.equal(Core.detectInHref('https://dlsite.com.evil.example/RJ01204507'), null, '도메인 위장');
  assert.equal(Core.detectInHref('javascript:alert(1)//RJ01204507'), null, 'javascript: 주소');
  assert.equal(Core.detectInHref('https://store.steampowered.com/search/?term=RJ'), null);
  assert.equal(Core.detectInHref(''), null);
  assert.equal(Core.detectInHref(null), null);
});

test('바로가기 하이퍼링크 URL 생성 (RJ→maniax, VJ→pro, ST→Steam)', () => {
  const urlOf = (text) => Core.detectInText(text).map((it) => Core.itemUrl(it));
  assert.deepEqual(urlOf('RJ01204507'), ['https://www.dlsite.com/maniax/work/=/product_id/RJ01204507.html']);
  assert.deepEqual(urlOf('rj245015'), ['https://www.dlsite.com/maniax/work/=/product_id/RJ245015.html']);
  assert.deepEqual(urlOf('[VJ01000434]'), ['https://www.dlsite.com/pro/work/=/product_id/VJ01000434.html']);
  assert.deepEqual(urlOf('VJ011410'), ['https://www.dlsite.com/pro/work/=/product_id/VJ011410.html']);
  assert.deepEqual(urlOf('ST 3850800'), ['https://store.steampowered.com/app/3850800/']);
  assert.deepEqual(urlOf('[st4011180]'), ['https://store.steampowered.com/app/4011180/']);
  assert.deepEqual(urlOf('RJ01348926/ST3561400'), [
    'https://www.dlsite.com/maniax/work/=/product_id/RJ01348926.html',
    'https://store.steampowered.com/app/3561400/',
  ]);
  assert.equal(Core.itemUrl(null), '');
  assert.equal(Core.itemUrl({ kind: 'dlsite' }), '');
});

test('1코드 1미리보기: 표기가 달라도 같은 코드로 판별', () => {
  // 같은 텍스트 안: RJ012345 · rj012345 · rj-012345 → 하나
  const t = Core.normalizeKeys(Core.detectInText('RJ01204507 / rj01204507 / rj-01204507 그리고 ST1748620, st 1748620'));
  assert.deepEqual(t.map((x) => x.key), ['RJ01204507', 'ST1748620']);
  // 글자·주소에서 나온 코드가 모두 같은 키
  const keys = [
    Core.detectInText('RJ304877')[0].key,
    Core.detectInText('rj304877')[0].key,
    Core.detectInHref('https://www.dlsite.com/maniax/work/=/product_id/RJ304877.html').key,
    Core.detectInHref('https://www.dlsite.com/maniax/work/=/product_id/rj304877.html?locale=ko_KR').key,
    Core.detectInText('https://www.dlsite.com/maniax/work/=/product_id/RJ304877.html')[0].key,
  ];
  assert.ok(keys.every((k) => k === 'RJ304877'), keys.join(','));
  assert.equal(Core.detectInHref('https://store.steampowered.com/app/1748620/FlipWitch/').key, 'ST1748620');
  assert.equal(Core.detectInText('ST1748620')[0].key, 'ST1748620');
  assert.deepEqual(Core.normalizeKeys([null, {}, { key: 'rj1' }, { key: 'RJ1' }]).map((x) => x.key), ['rj1']);
});

test('1코드 1미리보기: 실제 게시글(au2MeNpVXDIG53CMqVqQib) 등장 순서 재현', () => {
  const alive = new Set();
  const d = Core.createDedupe((o) => alive.has(o));
  const post = 'post:/s/somisoft/au2MeNpVXDIG53CMqVqQib';
  // 제목 → 본문 "RJ304877 (RJ304947)" → DLsite 주소 링크 3개(주소·제목·설명) → 링크 글자
  const seq = [['제목', 'RJ304877'], ['본문', 'RJ304877'], ['본문', 'RJ304947'], ['링크-주소', 'rj304877'], ['링크-제목', 'RJ304877'], ['링크-설명', 'RJ304877'], ['링크글자', 'RJ304877']];
  const owners = [];
  for (const [where, key] of seq) {
    const o = { where };
    if (d.claim(post, key, o)) {
      alive.add(o);
      owners.push(`${where}:${key.toUpperCase()}`);
    }
  }
  assert.deepEqual(owners, ['제목:RJ304877', '본문:RJ304947'], '코드당 처음 나온 위치만 미리보기');
  // 목록 행은 행마다 독립, 같은 행 안에서는 1번
  const rowA = {};
  const rowB = {};
  const a1 = {};
  const b1 = {};
  assert.equal(d.claim(rowA, 'RJ304877', a1), true, '본문과 별개인 목록 행');
  alive.add(a1);
  assert.equal(d.claim(rowA, 'RJ304877', {}), false, '같은 행 두 번째');
  assert.equal(d.claim(rowB, 'RJ304877', b1), true, '다른 행은 독립');
  // 주인이 화면에서 사라지면(재렌더링) 다음 위치가 이어받음
  alive.clear();
  assert.equal(d.claim(post, 'RJ304877', { where: '다시 그려진 제목' }), true);
  // 같은 주인이 다시 요청해도 true (재처리)
  const same = {};
  alive.add(same);
  assert.equal(d.claim('page:/x', 'ST1', same), true);
  assert.equal(d.claim('page:/x', 'st1', same), true);
  assert.equal(d.claim('page:/x', 'ST1', {}), false);
  assert.equal(d.owner('page:/x', 'st1'), same);
  d.reset();
  assert.equal(d.claim('page:/x', 'ST1', {}), true, 'reset 후 처음부터');
  assert.equal(d.claim('page:/x', '', {}), false, '빈 코드 무시');
});

test('1코드 1미리보기: 스캐너·카드가 중복 방지를 실제로 사용 (소스 대조)', () => {
  const src = fs.readFileSync(MAIN, 'utf8');
  assert.match(src, /claimPreview\(p, it\.key, host\)/, '본문 글자');
  assert.match(src, /claimPreview\(a, item\.key, host\)/, '링크');
  assert.match(src, /Dedupe\.owner\(postScope, key\)/, '상세 화면 아래 목록은 본문이 가진 코드 생략');
  assert.match(src, /preview: false/, '중복 위치는 바로가기만');
  assert.match(src, /c\.item\.key === item\.key && c\.host\.isConnected\) c\.close\(\)/, '같은 코드 카드 동시 2개 금지');
  assert.match(src, /compareDocumentPosition/, '화면 순서대로 처리');
  assert.match(src, /\[class~="md:hidden"\], \[class~="md:block"\]/, '목록 PC/모바일 제목 분리');
});

test('일반 문장은 감지하지 않음', () => {
  for (const t of ['설명 문구만 있음', 'STEAM 할인 소식', 'Steam 게임 추천해 주세요', 'RJ 코드가 뭔가요?']) assert.deepEqual(Core.detectInText(t), [], t);
});

/* ------------------------------------------------------------------ */
section('로컬 번역표');

test('장르/파일형식/Steam 장르 번역', () => {
  assert.equal(Core.translateGenre('中出し'), '질내 사정');
  assert.equal(Core.translateGenre('寝取らせ'), '네토라세');
  assert.equal(Core.translateGenre('없는태그'), '없는태그', '모르는 태그는 원문 유지');
  assert.equal(Core.translateFileType('アプリケーション'), '어플리케이션');
  assert.equal(Core.translateSteamGenre('Adventure'), '어드벤처');
  assert.equal(Core.translateSteamGenre('Unknown'), 'Unknown');
  assert.deepEqual(Core.WORK_TYPES.SLN, ['シミュレーション', '시뮬레이션']);
});

test('번역표 값이 모두 비어 있지 않은 문자열', () => {
  for (const [k, v] of Object.entries(Core.GENRE_KO)) assert.ok(typeof v === 'string' && v.trim(), k);
  for (const [k, v] of Object.entries(Core.WORK_TYPES)) assert.ok(v.length === 2 && v[0] && v[1], k);
});

/* ------------------------------------------------------------------ */
section('DLsite / Steam / 번역 응답 파싱 (실제 응답 축약본)');

test('DLsite API 파싱 (RJ01204507)', () => {
  const m = Core.parseDlsiteApi(JSON.parse(fx('dlsite_api_RJ01204507.json')), 'RJ01204507');
  assert.equal(m.kind, 'dlsite');
  assert.equal(m.key, 'RJ01204507');
  assert.match(m.title.orig, /ギンギン公園/);
  assert.equal(m.maker, 'DOUJIN3ARIES');
  assert.equal(m.makerLabel, '서클');
  assert.ok(m.tags.ko.includes('질내 사정'), '공식 한국어 장르');
  assert.ok(m.tags.orig.includes('中出し'), '원문 장르');
  assert.deepEqual(m.workType.ko, ['시뮬레이션', '음성 있음', '음악 있음']);
  assert.deepEqual(m.workType.orig, ['シミュレーション', '音声あり', '音楽あり']);
  assert.deepEqual(m.fileType.ko, ['어플리케이션']);
  assert.deepEqual(m.fileType.orig, ['アプリケーション']);
  assert.equal(m.date, '2024-08-20');
  assert.equal(m.age, 'R18');
  assert.match(m.price, /^3,520엔/);
  assert.ok(m.images.length >= 2);
  assert.ok(m.images.every((i) => i.src.startsWith('https://img.dlsite.jp/')));
  assert.equal(m.url, 'https://www.dlsite.com/maniax/work/=/product_id/RJ01204507.html');
});

test('DLsite API 비정상 응답 방어', () => {
  for (const bad of [[], {}, null, undefined, '', 'not json', [{}], [{ work_name: '' }], 42, '[]']) {
    assert.equal(Core.parseDlsiteApi(bad, 'RJ000000'), null, JSON.stringify(bad));
  }
  // 문자열 JSON 도 허용
  assert.ok(Core.parseDlsiteApi(fx('dlsite_api_RJ01204507.json'), 'RJ01204507'));
  // 장르 항목 일부가 깨져 있어도 동작
  const j = JSON.parse(fx('dlsite_api_RJ01204507.json'));
  j[0].genres = [null, { id: 1 }, { name: '테스트', name_base: 'テスト' }, { name_base: '中出し', name: '中出し' }];
  j[0].image_samples = 'broken';
  const m = Core.parseDlsiteApi(j, 'RJ01204507');
  assert.deepEqual(m.tags.ko, ['테스트', '질내 사정'], '번역 안 된 장르는 로컬 번역표로 보완');
});

test('DLsite 한국어 페이지 HTML 파싱 (RJ)', () => {
  const info = Core.parseDlsiteHtml(fx('dlsite_page_RJ01204507.html'));
  assert.equal(info.maker, 'DOUJIN3ARIES');
  assert.equal(info.makerLabel, '서클');
  assert.deepEqual(info.workType, ['시뮬레이션', '음성 있음', '음악 있음']);
  assert.deepEqual(info.fileType, ['어플리케이션']);
  assert.ok(info.genres.includes('네토라세'));
  assert.deepEqual(info.langs, ['일본어']);
  assert.equal(info.size, '3.63GB');
  assert.match(info.title, /ギンギン公園/);
  assert.match(info.image, /^https:\/\/img\.dlsite\.jp\//);
});

test('DLsite 한국어 페이지 HTML 파싱 (VJ, 설명문 섞인 작품 형식)', () => {
  const info = Core.parseDlsiteHtml(fx('dlsite_page_VJ01000434.html'));
  assert.equal(info.makerLabel, '브랜드');
  assert.equal(info.maker, 'みるくふぁくとりー');
  assert.deepEqual(info.workType, ['어드벤쳐', '음성 있음', '음악 있음', '동영상 있음']);
  assert.ok(info.genres.includes('메이드'));
});

test('DLsite 구형 레이아웃(work_outline 표) 폴백', () => {
  const html = `<html><head><meta property="og:title" content="テスト作品 [テストサークル] | DLsite"></head><body>
    <table id="work_maker"><tr><th>サークル名</th><td><a href="#">テストサークル</a></td></tr></table>
    <table id="work_outline"><tr><th>作品形式</th><td><a>RPG</a><span>音声あり</span></td></tr>
    <tr><th>ジャンル</th><td><a>中出し</a><a>ファンタジー</a></td></tr></table></body></html>`;
  const info = Core.parseDlsiteHtml(html);
  assert.equal(info.title, 'テスト作品');
  assert.equal(info.maker, 'テストサークル');
  assert.deepEqual(info.workType, ['RPG', '音声あり']);
  assert.deepEqual(info.genres, ['中出し', 'ファンタジー']);
});

test('DLsite HTML 비정상 입력 방어', () => {
  for (const bad of [null, '', '<html></html>', 'x'.repeat(100), 42, {}]) assert.equal(Core.parseDlsiteHtml(bad), null);
});

test('API + 한국어 페이지 병합', () => {
  const api = Core.parseDlsiteApi(JSON.parse(fx('dlsite_api_RJ01204507.json')), 'RJ01204507');
  const info = Core.parseDlsiteHtml(fx('dlsite_page_RJ01204507.html'));
  const m = Core.mergeDlsite(api, info, 'RJ01204507');
  assert.deepEqual(m.fileType.ko, ['어플리케이션']);
  assert.deepEqual(m.fileType.orig, ['アプリケーション'], '원문은 유지');
  assert.equal(m.size, '3.63GB');
  assert.ok(m.sources.api && m.sources.html);
  assert.notEqual(m, api, '원본 객체는 바꾸지 않음');
  assert.ok(!api.sources.html);
  // HTML 만 있는 경우
  const only = Core.mergeDlsite(null, info, 'rj01204507');
  assert.equal(only.key, 'RJ01204507');
  assert.match(only.title.orig, /ギンギン公園/);
  assert.equal(only.images.length, 1);
  // 둘 다 없으면 null 유지
  assert.equal(Core.mergeDlsite(null, null, 'RJ01204507'), null);
});

test('Steam API 파싱 (한국어 데이터)', () => {
  const m = Core.parseSteamApi(JSON.parse(fx('steam_1748620_koreana.json')), '1748620');
  assert.equal(m.key, 'ST1748620');
  assert.equal(m.title.orig, 'FlipWitch - Forbidden Sex Hex');
  assert.match(m.maker, /MomoGames/);
  assert.ok(m.tags.ko.includes('액션'));
  assert.ok(m.images.length >= 2);
  assert.ok(m.images[1].full.includes('1920x1080'));
  assert.equal(m.url, 'https://store.steampowered.com/app/1748620/');
  assert.ok(m.price);
  assert.ok(!/<|>/.test(m.langsText), '언어 목록의 HTML 태그 제거');
});

test('Steam 지역 제한(success:false) 및 비정상 응답 방어', () => {
  assert.equal(Core.parseSteamApi(JSON.parse(fx('steam_fail.json')), '2756380'), null);
  for (const bad of [null, {}, [], 'oops', { 1: { success: true } }, { 1: { success: true, data: {} } }]) assert.equal(Core.parseSteamApi(bad, '1'), null);
});

test('Steam 영어 장르는 로컬 번역표로 한국어 변환', () => {
  const j = { 10: { success: true, data: { name: 'Test', type: 'game', genres: [{ description: 'Action' }, { description: 'Indie' }], is_free: true } } };
  const m = Core.parseSteamApi(j, '10');
  assert.deepEqual(m.tags.orig, ['Action', 'Indie']);
  assert.deepEqual(m.tags.ko, ['액션', '인디']);
  assert.equal(m.price, '무료');
  assert.deepEqual(m.workType.ko, ['게임']);
});

test('Google 번역 응답 파싱', () => {
  assert.equal(Core.parseGoogleTranslate(JSON.parse(fx('google_translate.json'))), '장난감 가게의 모험가 생활');
  assert.equal(Core.parseGoogleTranslate([[['첫 문장. ', 'a'], ['둘째 문장', 'b']]]), '첫 문장. 둘째 문장');
  for (const bad of [null, {}, [], 'x', [null], [[null, 1]]]) assert.equal(Core.parseGoogleTranslate(bad), null);
});

/* ------------------------------------------------------------------ */
section('판매량 · 평점');

test('DLsite ajax 파싱 (RJ01778015: 판매 263, ★4.67, 24명)', () => {
  const s = Core.parseDlsiteStats(JSON.parse(fx('dlsite_ajax_RJ01778015.json')), 'RJ01778015');
  assert.equal(s.sales, 263);
  assert.equal(s.rating, 4.67);
  assert.equal(s.ratingCount, 24);
  assert.equal(Core.formatSales(s), '263');
  assert.equal(Core.formatRating(s, 'dlsite'), '★ 4.67 (24)');
  // 문자열 그대로 받아도 동작
  assert.equal(Core.parseDlsiteStats(fx('dlsite_ajax_RJ01778015.json'), 'RJ01778015').sales, 263);
});

test('DLsite ajax: 판매수 비공개(VJ, dl_count null)면 판매량 생략', () => {
  const s = Core.parseDlsiteStats(JSON.parse(fx('dlsite_ajax_VJ01000434.json')), 'VJ01000434');
  assert.equal(s.sales, null);
  assert.equal(Core.formatSales(s), '');
  assert.ok(s.rating > 4 && s.ratingCount > 1000);
  assert.match(Core.formatRating(s, 'dlsite'), /^★ \d\.\d\d \([\d,]+\)$/);
});

test('DLsite ajax: 천 단위 쉼표·평가 없음·비정상 응답', () => {
  const s = Core.parseDlsiteStats({ RJ1: { dl_count: '16400', rate_average_2dp: 4.35, rate_count: 3032 } }, 'RJ1');
  assert.equal(Core.formatSales(s), '16,400');
  assert.equal(Core.formatRating(s, 'dlsite'), '★ 4.35 (3,032)');
  assert.equal(Core.formatSales({ sales: 1234567 }), '1,234,567');
  const none = Core.parseDlsiteStats({ RJ2: { dl_count: 5, rate_average_2dp: 0, rate_count: 0 } }, 'RJ2');
  assert.equal(none.sales, 5);
  assert.equal(Core.formatRating(none, 'dlsite'), '', '평가 0건이면 평점 생략');
  assert.equal(Core.formatRating({ rating: 4.5 }, 'dlsite'), '★ 4.50', '평가 수가 없으면 괄호 생략');
  for (const bad of [null, 'x', {}, [], { RJ1: null }, { RJ1: { foo: 1 } }]) assert.equal(Core.parseDlsiteStats(bad, 'RJ1'), null);
});

test('DLsite 한국어 페이지의 판매수·평가 영역 파싱 (HTML 폴백)', () => {
  const s = Core.parseDlsiteStatsHtml(fx('dlsite_stats_RJ01778015.html'));
  assert.deepEqual([s.sales, s.rating, s.ratingCount], [263, 4.67, 24], '별점별 내역 (20) 등을 평가 수로 착각하지 않음');
  // 일본어 표기 + 쉼표
  const ja = '<dl><div><dt class="c-productStatsItemPc__term">販売数:</dt><dd class="c-productStatsItemPc__value"><span class="c-productStatsPc__strong">12,345</span></dd></div></dl>';
  assert.equal(Core.parseDlsiteStatsHtml(ja).sales, 12345);
  // 구형 레이아웃
  const old = '<dd class="point average_count">4.85</dd> <span class="_dl_count_RJ1">1,200</span>';
  const o = Core.parseDlsiteStatsHtml(old);
  assert.deepEqual([o.sales, o.rating], [1200, 4.85]);
  assert.equal(Core.parseDlsiteStatsHtml('<html>통계 없음</html>'), null);
  assert.equal(Core.parseDlsiteStatsHtml(null), null);
});

test('API 에 판매량이 없어도 HTML 병합 시 판매량·평점이 채워짐 (ajax 값 우선)', () => {
  const api = Core.parseDlsiteApi(JSON.parse(fx('dlsite_api_RJ01204507.json')), 'RJ01204507');
  assert.ok(api.stats, 'API 모델에도 stats 칸이 있음');
  const info = { title: '', maker: '', makerLabel: '', date: '', workType: [], fileType: [], genres: [], langs: [], size: '', age: '', voice: [], series: '', image: '', stats: { sales: 100, rating: 4.1, ratingCount: 9 } };
  const m = Core.mergeDlsite(api, info, 'RJ01204507');
  assert.equal(m.stats.sales, 100);
  const withAjax = Object.assign({}, api, { stats: Core.mergeStats({ sales: 16400, rating: 4.35, ratingCount: 3032 }, api.stats) });
  const m2 = Core.mergeDlsite(withAjax, info, 'RJ01204507');
  assert.deepEqual([m2.stats.sales, m2.stats.rating, m2.stats.ratingCount], [16400, 4.35, 3032]);
  // HTML 만으로 만든 모델
  assert.equal(Core.mergeDlsite(null, info, 'RJ1').stats.rating, 4.1);
});

test('Steam 리뷰 히스토그램 → 평가 등급·긍정 %·리뷰 수', () => {
  const s = Core.parseSteamHistogram(JSON.parse(fx('steam_histogram_1748620.json').replace(/^﻿/, '')));
  assert.equal(s.ratingCount, 5678 + 375);
  assert.equal(s.positivePct, 94);
  assert.equal(s.reviewDesc, '매우 긍정적');
  assert.equal(Core.formatRating(s, 'steam'), '매우 긍정적 · 긍정 94% (6,053개 리뷰)');
  assert.equal(Core.formatSales(s), '', 'Steam 은 판매량 정보가 없어 생략');
  for (const bad of [null, 'x', {}, { success: 1 }, { success: 1, results: { rollups: [] } }, { success: 0, results: { rollups: [{ recommendations_up: 1 }] } }]) {
    assert.equal(Core.parseSteamHistogram(bad), null);
  }
});

test('Steam 평가 등급 기준', () => {
  assert.equal(Core.steamReviewDesc(97, 1000), '압도적으로 긍정적');
  assert.equal(Core.steamReviewDesc(97, 100), '매우 긍정적');
  assert.equal(Core.steamReviewDesc(85, 20), '긍정적');
  assert.equal(Core.steamReviewDesc(75, 300), '대체로 긍정적');
  assert.equal(Core.steamReviewDesc(50, 300), '복합적');
  assert.equal(Core.steamReviewDesc(30, 300), '대체로 부정적');
  assert.equal(Core.steamReviewDesc(10, 20), '부정적');
  assert.equal(Core.steamReviewDesc(10, 100), '매우 부정적');
  assert.equal(Core.steamReviewDesc(10, 900), '압도적으로 부정적');
  assert.equal(Core.steamReviewDesc(100, 5), '', '리뷰 10개 미만은 등급 없음');
});

test('Steam 리뷰 요약 실패 시 appdetails 추천 수로 대체', () => {
  // 실제 appdetails 의 recommendations: {"total": 5641} (2026-12-05 확인) — 축약 픽스처에 덧붙여 검사
  const j = JSON.parse(fx('steam_1748620_koreana.json'));
  j['1748620'].data.recommendations = { total: 5641 };
  const m = Core.parseSteamApi(j, '1748620');
  assert.equal(m.stats.ratingCount, 5641);
  assert.equal(Core.parseSteamApi(JSON.parse(fx('steam_1748620_koreana.json')), '1748620').stats.ratingCount, null, '추천 수가 없으면 비움');
  assert.match(Core.formatRating(m.stats, 'steam'), /^추천 [\d,]+개$/);
  const merged = Core.mergeStats({ ratingCount: 6053, positivePct: 94, reviewDesc: '매우 긍정적' }, m.stats);
  assert.equal(merged.ratingCount, 6053, '히스토그램 값 우선');
});

test('즐겨찾기에 판매량·평점 저장 / 백업 왕복 / 이상한 값 제거', () => {
  const model = { key: 'RJ01778015', kind: 'dlsite', id: 'RJ01778015', title: { orig: 'A', ko: '' }, maker: 'ぶらいずぽっと', stats: { sales: 263, rating: 4.67, ratingCount: 24, reviewDesc: '', positivePct: null } };
  const f = Core.makeFavorite(model, null);
  assert.deepEqual([f.stats.sales, f.stats.rating], [263, 4.67]);
  assert.equal(Core.filterFavorites([f], { query: 'ぶらいず' }).length, 1, '서클명은 화면에서 빠져도 검색은 됨');
  const noStats = Core.makeFavorite(Object.assign({}, model, { stats: null }), f);
  assert.equal(noStats.stats.sales, 263, '새 정보가 없으면 이전 값 유지');
  const back = Core.parseFavoritesBackup(Core.serializeFavorites({ [f.key]: f }));
  assert.equal(back.items[0].stats.ratingCount, 24);
  const evil = Core.parseFavoritesBackup(JSON.stringify([{ key: 'RJ01778015', title: { orig: 'x' }, stats: { sales: '<img>', rating: 'NaN', reviewDesc: 5 } }]));
  assert.equal(evil.items[0].stats, null);
});

test('별점 채우기 비율(%) 계산 (0~5, 소수점, 범위 밖·이상한 값)', () => {
  const eq = (r, p) => assert.equal(Core.starFillPercent(r), p, `${r} → ${p}%`);
  eq(5, 100); eq(0, 0); eq(2.5, 50); eq(4.88, 97.6); eq(4.87, 97.4); eq(4.67, 93.4); eq(1, 20); eq(0.01, 0.2); eq(3.333, 66.7);
  eq('4.5', 90);
  for (const bad of [-1, -0.5, null, undefined, '', 'abc', NaN, {}, []]) eq(bad, 0);
  for (const over of [5.01, 6, 100, Infinity]) assert.equal(Core.starFillPercent(over), over === Infinity ? 0 : 100, `${over}`);
  assert.equal(Core.starFillPercent(3, 10), 30, '만점 기준 변경');
  // Steam 긍정률 → 5점 환산
  assert.equal(Core.steamStars(94), 4.7);
  assert.equal(Core.steamStars(100), 5);
  assert.equal(Core.steamStars(0), 0);
  assert.equal(Core.steamStars(150), 5);
  assert.equal(Core.steamStars(null), null);
  assert.equal(Core.starFillPercent(Core.steamStars(94)), 94);
});

test('작품 형식 배지 색 분류 (한국어·원문 표기)', () => {
  for (const p of ['롤플레잉', '시뮬레이션', 'ロールプレイング', 'シミュレーション', 'RPG', 'rpg', 'Simulation', 'Role-playing', ' 롤플레잉 ', '# 시뮬레이션']) assert.equal(Core.workTypeTone(p), 'purple', p);
  for (const b of ['음성 있음', '음악 있음', '동영상 있음', '音声あり', 'ボイスあり', '音楽あり', '動画あり', 'With voice', 'With music']) assert.equal(Core.workTypeTone(b), 'blue', b);
  for (const n of ['어드벤처', 'アクション', '보이스・ASMR', '음성', '음악', '', null, undefined, '롤플레잉 게임']) assert.equal(Core.workTypeTone(n), 'neutral', String(n));
  // 실제 API 파싱 결과와 연결: RPG + 음악 있음
  const m = Core.parseDlsiteApi([{ workno: 'RJ1', work_name: 'x', work_type: 'RPG', options: 'MS2#SND#JPN', site_id: 'maniax' }], 'RJ1');
  assert.deepEqual(m.workType.ko.map(Core.workTypeTone), ['purple', 'blue', 'blue']);
  assert.deepEqual(m.workType.orig.map(Core.workTypeTone), ['purple', 'blue', 'blue'], '원문 보기에서도 같은 색');
});

test('HTML 엔티티 해석', () => {
  assert.equal(Core.decodeEntities('&quot;A&amp;B&quot; &#12354; &#x1F600; &lt;x&gt; &unknown;'), '"A&B" あ 😀 <x> &unknown;');
});

/* ------------------------------------------------------------------ */
section('캐시 TTL');

test('만료 전/후 판정', () => {
  const now = 1_000_000_000_000;
  const ttl = 7 * Core.DAY;
  assert.equal(Core.isFresh({ t: now - 1000, data: {} }, now, ttl), true);
  assert.equal(Core.isFresh({ t: now - ttl + 1, data: {} }, now, ttl), true);
  assert.equal(Core.isFresh({ t: now - ttl, data: {} }, now, ttl), false, '정확히 7일이면 만료');
  assert.equal(Core.isFresh({ t: now - 8 * Core.DAY, data: {} }, now, ttl), false);
  assert.equal(Core.isFresh({ t: now + 60_000, data: {} }, now, ttl), false, '미래 시각(시계 오류)은 무효');
  for (const bad of [null, undefined, {}, { t: 'x', data: {} }, { t: now }, { t: now, data: null }]) assert.equal(Core.isFresh(bad, now, ttl), false);
});

test('옛 버전 캐시(판매량·평점 없음)는 자동으로 다시 받아옴', () => {
  const now = 1_000_000_000_000;
  const ttl = 7 * Core.DAY;
  const fresh = now - 1000;
  assert.ok(Core.CACHE_VERSION >= 2);
  assert.equal(Core.isCacheUsable({ t: fresh, v: '1.0.0', data: { key: 'RJ1' } }, now, ttl), false, '캐시 버전 표시(cv)가 없는 옛 캐시');
  assert.equal(Core.isCacheUsable({ t: fresh, cv: 1, data: { key: 'RJ1', stats: {} } }, now, ttl), false, '낮은 버전');
  assert.equal(Core.isCacheUsable({ t: fresh, cv: Core.CACHE_VERSION, data: { key: 'RJ1' } }, now, ttl), false, 'stats 칸 없음');
  assert.equal(Core.isCacheUsable({ t: fresh, cv: Core.CACHE_VERSION, data: { key: 'RJ1', stats: { sales: 1 }, date: '', langs: [], size: '' } }, now, ttl), true);
  assert.equal(Core.isCacheUsable({ t: now - 8 * Core.DAY, cv: Core.CACHE_VERSION, data: { stats: {} } }, now, ttl), false, '버전이 맞아도 기간 만료면 다시 받음');
  for (const bad of [null, undefined, {}, { cv: 2 }]) assert.equal(Core.isCacheUsable(bad, now, ttl), false);
  // 스크립트가 저장할 때 cv 를 함께 기록하는지 (소스 대조)
  const src = fs.readFileSync(MAIN, 'utf8');
  assert.match(src, /cv:\s*Core\.CACHE_VERSION/);
  assert.match(src, /Core\.isCacheUsable\(/);
});

test('판매일·대응 언어·파일 용량이 없는 구버전(v2) 캐시도 자동 갱신', () => {
  const now = 1_000_000_000_000;
  const ttl = 7 * Core.DAY;
  assert.ok(Core.CACHE_VERSION >= 3);
  const v2 = { t: now - 1000, cv: 2, data: { key: 'RJ1', stats: { sales: 1 }, date: '2026-11-27', langs: ['일본어'], size: '1.13GB' } };
  assert.equal(Core.isCacheUsable(v2, now, ttl), false, '캐시 버전 2 → 다시 받음');
  for (const missing of ['date', 'langs', 'size']) {
    const d = { key: 'RJ1', stats: {}, date: '', langs: [], size: '' };
    delete d[missing];
    assert.equal(Core.isCacheUsable({ t: now - 1000, cv: Core.CACHE_VERSION, data: d }, now, ttl), false, `${missing} 칸 없음 → 다시 받음`);
  }
  // 새 파서로 만든 모델은 필수 칸을 모두 가짐 (Steam 포함)
  const dl = Core.parseDlsiteApi(JSON.parse(fx('dlsite_api_RJ01204507.json')), 'RJ01204507');
  const st = Core.parseSteamApi(JSON.parse(fx('steam_1748620_koreana.json')), '1748620');
  for (const m of [dl, st]) assert.equal(Core.isCacheUsable({ t: now - 1000, cv: Core.CACHE_VERSION, data: m }, now, ttl), true, m.key);
});

test('판매일·대응 언어(한국어/원문)·파일 용량 파싱', () => {
  // 실제 값 (2026-12-05 RJ01704529·RJ01778015·VJ01000434 의 API contents_file_size 와 한국어 페이지 표기 대조)
  assert.equal(Core.formatFileSize(1216214251), '1.13GB');
  assert.equal(Core.formatFileSize(310333207), '295.96MB');
  assert.equal(Core.formatFileSize(8094248232), '7.54GB');
  assert.equal(Core.formatFileSize(3893328787), '3.63GB');
  assert.equal(Core.formatFileSize(2048), '2.00KB');
  assert.equal(Core.formatFileSize(500), '500B');
  for (const bad of [null, 0, -5, 'abc', undefined]) assert.equal(Core.formatFileSize(bad), '');
  // 날짜 표기 통일
  assert.equal(Core.formatDate('2026-11-27 00:00:00'), '2026-11-27');
  assert.equal(Core.formatDate('2026년 11월 27일'), '2026-11-27');
  assert.equal(Core.formatDate('2023年5月1日'), '2023-05-01');
  assert.equal(Core.formatDate('2023/5/1'), '2023-05-01');
  assert.equal(Core.formatDate(''), '');
  // API: options 코드 → 한국어 + 원문, contents_file_size → 용량
  const m = Core.parseDlsiteApi([{ workno: 'RJ01704529', work_name: 'x', site_id: 'maniax', work_type: 'SLN', options: 'MS2#JPN#ENG#CHI_HANS#REV', regist_date: '2026-11-27 00:00:00', contents_file_size: 1216214251 }], 'RJ01704529');
  assert.equal(m.date, '2026-11-27');
  assert.deepEqual(m.langs, ['일본어', '영어', '중국어(간체자)']);
  assert.deepEqual(m.langsOrig, ['日本語', '英語', '簡体中文']);
  assert.equal(m.size, '1.13GB');
  // 한국어 페이지 값이 오면 그 값 우선 + 원문 표기 자동 대응
  const info = { title: '', maker: '', makerLabel: '', date: '2026년 11월 27일', workType: [], fileType: [], genres: [], langs: ['일본어', '한국어', '태국어'], size: '1.13GB', age: '', voice: [], series: '', image: '', stats: null };
  const merged = Core.mergeDlsite(Object.assign({}, m, { size: '' }), info, 'RJ01704529');
  assert.deepEqual(merged.langs, ['일본어', '한국어', '태국어']);
  assert.deepEqual(merged.langsOrig, ['日本語', '韓国語', '태국어'], '모르는 언어는 그대로');
  assert.equal(merged.size, '1.13GB');
  const only = Core.mergeDlsite(null, info, 'RJ01704529');
  assert.equal(only.date, '2026-11-27', 'HTML 날짜도 같은 형식으로');
  // 실제 한국어 페이지 HTML
  const page = Core.parseDlsiteHtml(fx('dlsite_page_RJ01204507.html'));
  assert.equal(page.size, '3.63GB');
  assert.deepEqual(page.langs, ['일본어']);
  assert.match(Core.formatDate(page.date), /^2024-08-20$/);
});

test('미리보기 표시 항목 7개 체크박스 필터링', () => {
  const keys = Core.CARD_FIELDS.map((f) => f[0]);
  assert.deepEqual(keys, ['sales', 'rating', 'fileType', 'date', 'langs', 'size', 'tags']);
  assert.deepEqual(Core.CARD_FIELDS.map((f) => f[1]), ['판매수', '평가', '파일 형식', '판매일', '대응 언어', '파일 용량', '태그']);
  // 기본값: 모두 켜짐 (저장값 없음·이상한 값)
  for (const v of [null, undefined, {}, [], 'x', { sales: 'yes' }]) assert.ok(Object.values(Core.normalizeCardFields(v)).every((x) => x === true), JSON.stringify(v));
  const rows = [['workType', '작품 형식', 'RPG'], ['fileType', '파일 형식', '앱'], ['date', '판매일', '2026-11-27'], ['voice', '성우', 'A'], ['langs', '대응 언어', '일본어'], ['size', '파일 용량', '1.13GB']];
  assert.equal(Core.filterInfoRows(rows, null).length, 6, '기본값이면 전부 표시');
  // 일부만 끔
  const some = Core.filterInfoRows(rows, { fileType: false, size: false });
  assert.deepEqual(some.map((r) => r[0]), ['workType', 'date', 'voice', 'langs']);
  // 전부 끔 → 설정 대상이 아닌 칸(작품 형식·성우)만 남음
  const allOff = Object.fromEntries(keys.map((k) => [k, false]));
  assert.deepEqual(Core.filterInfoRows(rows, allOff).map((r) => r[0]), ['workType', 'voice']);
  // 판매수·평가 줄
  const st = { sales: 263, rating: 4.67, ratingCount: 24 };
  assert.deepEqual(Core.visibleStatsParts(st, 'dlsite', null), ['sales', 'rating']);
  assert.deepEqual(Core.visibleStatsParts(st, 'dlsite', { sales: false }), ['rating'], '판매수만 끔');
  assert.deepEqual(Core.visibleStatsParts(st, 'dlsite', { rating: false }), ['sales'], '평가만 끔');
  assert.deepEqual(Core.visibleStatsParts(st, 'dlsite', { sales: false, rating: false }), [], '둘 다 끄면 줄 자체가 없음');
  assert.deepEqual(Core.visibleStatsParts({ sales: null, rating: null }, 'dlsite', null), [], '값이 없으면 줄 없음');
  assert.deepEqual(Core.visibleStatsParts({ positivePct: 94, ratingCount: 6053 }, 'steam', null), ['rating'], 'Steam 은 판매수 없음');
  // 소스 대조: 카드가 설정을 실제로 쓰는지
  const src = fs.readFileSync(MAIN, 'utf8');
  assert.match(src, /Core\.filterInfoRows\(rows, settings\.cardFields\)/);
  assert.match(src, /Core\.visibleStatsParts\(/);
  assert.match(src, /settings\.cardFields\.tags \?/);
});

test('다크/라이트 테마 설정 저장 및 적용', () => {
  assert.deepEqual(Core.THEMES, ['auto', 'light', 'dark']);
  for (const v of ['auto', 'light', 'dark']) assert.equal(Core.normalizeTheme(v), v);
  for (const v of [null, undefined, '', 'blue', 1]) assert.equal(Core.normalizeTheme(v), 'auto', '이상한 저장값은 자동');
  // 명시적 라이트/다크는 사이트 테마와 무관하게 고정
  assert.equal(Core.resolveTheme('dark', 'light'), 'dark');
  assert.equal(Core.resolveTheme('light', 'dark'), 'light');
  // 자동은 사이트 테마를 따름
  assert.equal(Core.resolveTheme('auto', 'dark'), 'dark');
  assert.equal(Core.resolveTheme('auto', 'light'), 'light');
  assert.equal(Core.resolveTheme('weird', 'dark'), 'dark');
  assert.equal(Core.resolveTheme('auto', undefined), 'light');
  // 소스 대조: 설정 저장(GM_setValue) → 즉시 적용 경로
  const src = fs.readFileSync(MAIN, 'utf8');
  assert.match(src, /Store\.set\(KEY\.settings, settings\)/, '설정은 GM_setValue 로 저장');
  assert.match(src, /'theme' in patch\) Theme\.apply\(\)/, '테마 변경 즉시 적용');
  assert.match(src, /Core\.resolveTheme\(settings\.theme/);
  // 두 테마 모두 강조색 변수 정의
  for (const v of ['--kt-red', '--kt-star-empty', '--kt-purple-bg', '--kt-purple-fg', '--kt-blue-bg', '--kt-blue-fg']) {
    assert.equal((src.match(new RegExp(v + ':', 'g')) || []).length, 2, `${v} 가 라이트·다크에 각각 하나씩`);
  }
});

test('강조색 명암 대비 (WCAG AA 4.5:1 이상, 라이트·다크 모두)', () => {
  const src = fs.readFileSync(MAIN, 'utf8');
  const lum = (hex) => {
    const c = hex.replace('#', '').match(/../g).map((x) => parseInt(x, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const vars = (sel) => {
    const block = src.match(new RegExp(sel.replace(/[[\]()]/g, '\\$&') + '\\{(--kt-red[^}]*)\\}'))[1];
    return Object.fromEntries([...block.matchAll(/(--[\w-]+):(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
  };
  const light = vars(':host');
  const dark = vars(':host([data-kt-theme=dark])');
  for (const [v, bg] of [[light, '#ffffff'], [dark, '#1b1e24']]) {
    assert.ok(ratio(v['--kt-red'], bg) >= 4.5, `빨강 ${v['--kt-red']} / ${bg}`);
    assert.ok(ratio(v['--kt-purple-fg'], v['--kt-purple-bg']) >= 4.5, '보라 배지');
    assert.ok(ratio(v['--kt-blue-fg'], v['--kt-blue-bg']) >= 4.5, '파랑 배지');
  }
});

test('미리보기 정보 칸: 서클·연령 지정·가격·소개 문구 제거', () => {
  const src = fs.readFileSync(MAIN, 'utf8');
  const rows = src.slice(src.indexOf('function infoRows'), src.indexOf('function buildInfoList'));
  for (const gone of ["'가격'", "'연령 지정'", "'서클'", "'개발사'", "'배급사'", 'm.maker', 'm.price', 'm.age']) assert.ok(!rows.includes(gone), `${gone} 가 남아 있음`);
  const statsLine = src.slice(src.indexOf('function buildStatsLine'), src.indexOf('function buildInfoList'));
  for (const need of ["'판매수:'", "'평가:'", 'buildStars(']) assert.ok(statsLine.includes(need), `${need} 없음`);
  assert.ok(rows.includes('buildWorkTypePills('), '작품 형식 캡슐 배지 없음');
  assert.ok(!/class:\s*'intro'/.test(src), '소개 문구 요소가 남아 있음');
});

test('SPA 이동 감지: 주소가 바뀔 때만 한 번', () => {
  assert.equal(Core.isRouteChange('https://kone.gg/s/somisoft', 'https://kone.gg/s/vndb'), true, '채널 이동');
  assert.equal(Core.isRouteChange('https://kone.gg/s/somisoft', 'https://kone.gg/s/somisoft/au2MeNpVXDIG53CMqVqQib'), true, '글 열기');
  assert.equal(Core.isRouteChange('https://kone.gg/s/somisoft?p=1', 'https://kone.gg/s/somisoft?p=2'), true, '쿼리');
  assert.equal(Core.isRouteChange('https://kone.gg/s/a', 'https://kone.gg/s/a#c1'), true, '해시');
  assert.equal(Core.isRouteChange('https://kone.gg/s/somisoft', 'https://kone.gg/s/somisoft'), false);
  assert.equal(Core.isRouteChange('https://kone.gg/s/somisoft/', 'https://kone.gg/s/somisoft'), false, '끝 / 차이는 같은 페이지');
  assert.equal(Core.isRouteChange('https://kone.gg/s/a#', 'https://kone.gg/s/a'), false, '빈 해시');

  // 감시기 + 닫기 상태: 팝업·카드·확대창이 열린 채 이동하면 모두 닫힘, 런처는 유지
  let href = 'https://kone.gg/s/somisoft';
  const ui = { launcher: true, popupOpen: true, lightbox: true, cards: 2 };
  const calls = [];
  const w = Core.createRouteWatcher(() => href, (prev, now) => {
    calls.push([prev, now]);
    Object.assign(ui, { popupOpen: false, lightbox: false, cards: 0 });
  });
  assert.equal(w.check(), false, '그대로면 아무 일 없음');
  assert.equal(ui.popupOpen, true);
  href = 'https://kone.gg/s/vndb'; // pushState 로 이동
  assert.equal(w.check(), true);
  assert.deepEqual(ui, { launcher: true, popupOpen: false, lightbox: false, cards: 0 });
  assert.deepEqual(calls, [['https://kone.gg/s/somisoft', 'https://kone.gg/s/vndb']]);
  assert.equal(w.check(), false, '같은 이동은 한 번만 처리');
  assert.equal(w.last, 'https://kone.gg/s/vndb');
  ui.popupOpen = true; // 이동한 페이지에서 다시 열 수 있음
  href = 'https://kone.gg/s/somisoft'; // 뒤로 가기
  assert.equal(w.check(), true);
  assert.equal(ui.popupOpen, false);
  assert.equal(calls.length, 2);
});

test('SPA 이동 시 닫기 처리가 모든 경로에 연결됨 (소스 대조)', () => {
  const src = fs.readFileSync(MAIN, 'utf8');
  const fn = src.slice(src.indexOf('function closeAllOnRoute'), src.indexOf('/* ---------- 시작 & 페이지 변화 감지'));
  assert.match(fn, /UI\.closeLightbox\(\)/, '이미지 확대 창');
  assert.match(fn, /UI\.toggle\(false\)/, '툴킷 팝업');
  assert.match(fn, /Cards\.all[\s\S]*c\.close\(\)/, '미리보기 카드');
  assert.ok(!/launcher\.remove|host\.remove/.test(fn), '런처 버튼은 지우지 않음');
  for (const ev of ["'currententrychange'", "'popstate'", "'hashchange'"]) assert.ok(src.includes(ev), `${ev} 감지`);
  assert.match(src, /new MutationObserver\(checkRoute\)/, 'MutationObserver 로 주소 확인');
  assert.match(src, /setInterval\(checkRoute/, '주기 확인');
});

test('글꼴: 학교안심 그림일기 (로컬 우선 → 웹폰트 → 일본어·기호 폴백)', () => {
  const stack = Core.FONT_STACK;
  const fams = stack.split(',').map((s) => s.replace(/"/g, ''));
  // 로컬 이름이 맨 앞, 그다음 웹폰트, 그다음 폴백
  assert.deepEqual(fams.slice(0, 5), ['Hakgyoansim Geurimilgi OTF R', 'Hakgyoansim Geurimilgi OTF', 'Hakgyoansim Geurimilgi', '학교안심 그림일기 OTF R', '학교안심 그림일기']);
  assert.equal(fams[5], 'SchoolSafetyPictureDiary');
  const idx = (n) => fams.indexOf(n);
  assert.ok(idx('Yu Gothic') > 5 && idx('Meiryo') > 5, '일본어 한자 폴백 (그림일기에 日本語 없음)');
  assert.ok(idx('Malgun Gothic') > 5, '한국어 기본 폴백');
  assert.ok(idx('Segoe UI Symbol') > 5 && idx('Segoe UI Emoji') > 5, '▸ ▾ ✕ ⧉ ☀ 🌙 폴백');
  assert.equal(fams[fams.length - 1], 'sans-serif');
  assert.ok(!/"system-ui"|"sans-serif"/.test(stack), '일반 키워드는 따옴표 없이');
  // @font-face: local() 먼저, 공식 눈누 woff2 백업
  const ff = Core.FONT_FACE_CSS;
  assert.match(ff, /^@font-face\{font-family:"SchoolSafetyPictureDiary";/);
  assert.ok(ff.indexOf('local("HakgyoansimGeurimilgiOTF-R")') < ff.indexOf('url('), 'PC 설치 글꼴 우선');
  assert.ok(ff.includes('url("https://cdn.jsdelivr.net/gh/projectnoonnu/2408-5@1.0/HakgyoansimGeurimilgiTTF-R.woff2") format("woff2")'));
  assert.match(ff, /font-display:swap/, '글꼴을 받는 동안에도 글자는 바로 보이게');
  // 소스 대조: 문서 <head> 에 등록(Shadow DOM 대응) + 모든 UI 가 같은 변수 사용 + 보정 CSS 가 모든 Shadow DOM 에 붙음
  const src = fs.readFileSync(MAIN, 'utf8');
  assert.match(src, /GM_addStyle\(Core\.FONT_FACE_CSS\)/);
  assert.match(src, /--font:\$\{Core\.FONT_STACK\}/);
  assert.match(src, /h\('style', null, css \+ CSS_FONT_TUNE\)/);
  assert.ok(!/font-family:\s*["']?(Pretendard|Malgun)/.test(src), '다른 글꼴을 직접 지정한 곳 없음');
  // 웹폰트는 CSS 로만 불러오므로(@connect 와 무관) 헤더 변경 불필요
  assert.ok(!/GM_xmlhttpRequest[^;]*jsdelivr/.test(src));
});

test('경과 시간 표시', () => {
  const now = 10 * Core.DAY;
  assert.equal(Core.timeAgo(now - 5000, now), '방금');
  assert.equal(Core.timeAgo(now - 5 * 60000, now), '5분 전');
  assert.equal(Core.timeAgo(now - 3 * 3600000, now), '3시간 전');
  assert.equal(Core.timeAgo(now - 2 * Core.DAY, now), '2일 전');
});

/* ------------------------------------------------------------------ */
section('즐겨찾기: 검색 / 태그 필터 / 백업');

const favs = [
  { key: 'RJ01204507', id: 'RJ01204507', kind: 'dlsite', title: { orig: 'ギンギン公園', ko: '긴긴 공원' }, maker: 'DOUJIN3ARIES', memo: '주말에 할 것', tags: { orig: ['中出し', '露出'], ko: ['질내 사정', '노출'] }, addedAt: 3 },
  { key: 'ST1748620', id: '1748620', kind: 'steam', title: { orig: 'FlipWitch', ko: '' }, maker: 'MomoGames', memo: '', tags: { orig: ['Action'], ko: ['액션'] }, addedAt: 2 },
  { key: 'VJ01000434', id: 'VJ01000434', kind: 'dlsite', title: { orig: 'おっぱいメイド学園', ko: '메이드 학원' }, maker: 'みるくふぁくとりー', memo: '번역판 있음', tags: { orig: ['メイド', '中出し'], ko: ['메이드', '질내 사정'] }, addedAt: 1 },
];
const fk = (r) => r.map((f) => f.key);

test('제목(원문/한국어)·코드·메모 검색', () => {
  assert.deepEqual(fk(Core.filterFavorites(favs, { query: '긴긴' })), ['RJ01204507']);
  assert.deepEqual(fk(Core.filterFavorites(favs, { query: 'ギンギン' })), ['RJ01204507']);
  assert.deepEqual(fk(Core.filterFavorites(favs, { query: 'st1748620' })), ['ST1748620'], '코드 대소문자 무시');
  assert.deepEqual(fk(Core.filterFavorites(favs, { query: '번역판' })), ['VJ01000434'], '메모 검색');
  assert.deepEqual(fk(Core.filterFavorites(favs, { query: '  ' })), fk(favs), '빈 검색어는 전체');
  assert.deepEqual(fk(Core.filterFavorites(favs, { query: '메이드 학원' })), ['VJ01000434'], '여러 단어는 모두 포함');
  assert.deepEqual(fk(Core.filterFavorites(favs, { query: '없는검색어' })), []);
});

test('태그 필터 (선택한 태그 모두 포함, 언어별)', () => {
  assert.deepEqual(fk(Core.filterFavorites(favs, { tags: ['질내 사정'] })), ['RJ01204507', 'VJ01000434']);
  assert.deepEqual(fk(Core.filterFavorites(favs, { tags: ['질내 사정', '메이드'] })), ['VJ01000434']);
  assert.deepEqual(fk(Core.filterFavorites(favs, { tags: ['中出し'], lang: 'orig' })), ['RJ01204507', 'VJ01000434']);
  assert.deepEqual(fk(Core.filterFavorites(favs, { query: '공원', tags: ['질내 사정'] })), ['RJ01204507'], '검색+태그 동시');
  assert.deepEqual(Core.filterFavorites(null, {}), []);
});

test('태그 모아보기 목록 (많이 쓰인 순)', () => {
  const tags = Core.collectTags(favs, 'ko');
  assert.deepEqual(tags[0], { tag: '질내 사정', count: 2 });
  assert.equal(tags.length, 4);
});

test('즐겨찾기 레코드 생성 (메모/추가일 유지)', () => {
  const model = Core.parseDlsiteApi(JSON.parse(fx('dlsite_api_RJ01204507.json')), 'RJ01204507');
  const f1 = Core.makeFavorite(model, null);
  assert.equal(f1.key, 'RJ01204507');
  assert.equal(f1.memo, '');
  const f2 = Core.makeFavorite(model, { memo: '메모 유지', addedAt: 123 });
  assert.equal(f2.memo, '메모 유지');
  assert.equal(f2.addedAt, 123);
  assert.ok(f2.images.length <= 12);
});

test('백업 내보내기 → 가져오기 왕복', () => {
  const map = Object.fromEntries(favs.map((f) => [f.key, f]));
  const json = Core.serializeFavorites(map);
  const r = Core.parseFavoritesBackup(json);
  assert.equal(r.ok, true);
  assert.equal(r.items.length, 3);
  assert.equal(r.items.find((x) => x.key === 'RJ01204507').memo, '주말에 할 것');
});

test('백업 가져오기 방어 (잘못된 파일/항목, 위험한 주소 제거)', () => {
  assert.equal(Core.parseFavoritesBackup('not json').ok, false);
  assert.equal(Core.parseFavoritesBackup('{"items":[]}').ok, false);
  assert.equal(Core.parseFavoritesBackup('[{"key":"XX1","title":{}}]').ok, false);
  const r = Core.parseFavoritesBackup(JSON.stringify({ items: [
    { key: 'RJ01204507', title: { orig: 'a' }, url: 'javascript:alert(1)', images: [{ src: 'javascript:x' }, { src: 'https://img.dlsite.jp/a.jpg' }], tags: { ko: ['ok', 5] } },
    { key: 'bad' },
  ] }));
  assert.equal(r.ok, true);
  assert.equal(r.skipped, 1);
  assert.equal(r.items[0].url, '', 'javascript: 주소 제거');
  assert.deepEqual(r.items[0].images.map((i) => i.src), ['https://img.dlsite.jp/a.jpg']);
  assert.deepEqual(r.items[0].tags.ko, ['ok']);
});

test('가져오기 병합 (메모 보존, 신규/갱신 개수)', () => {
  const cur = { RJ01204507: Object.assign({}, favs[0], { memo: '기존 메모' }) };
  const { favs: out, added, updated } = Core.mergeFavorites(cur, [Object.assign({}, favs[0], { memo: '' }), favs[1]]);
  assert.equal(added, 1);
  assert.equal(updated, 1);
  assert.equal(out.RJ01204507.memo, '기존 메모');
});

/* ------------------------------------------------------------------ */
section('테마 밝기 판별');

test('oklch / rgb / 투명 판별', () => {
  assert.equal(Core.colorLightness('oklch(1 0 0)'), 1); // kone.gg 라이트 배경 실제 값
  assert.ok(Core.colorLightness('oklch(0.145 0 0)') < 0.5);
  assert.ok(Core.colorLightness('oklch(14.5% 0 0)') < 0.5);
  assert.ok(Core.colorLightness('rgb(255, 255, 255)') > 0.9);
  assert.ok(Core.colorLightness('rgb(20 20 20)') < 0.2);
  assert.equal(Core.colorLightness('rgba(0, 0, 0, 0)'), null);
  assert.equal(Core.colorLightness('transparent'), null);
});

/* ------------------------------------------------------------------ */
section('메타데이터 & 로더 교차 대조');

function header(file) {
  const src = fs.readFileSync(file, 'utf8');
  const m = src.match(/\/\/ ==UserScript==([\s\S]*?)\/\/ ==\/UserScript==/);
  assert.ok(m, `${path.basename(file)} 에 메타데이터 블록이 없음`);
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const mm = line.match(/^\/\/\s*@(\S+)(?:\s+(.*))?$/);
    if (!mm) continue;
    (out[mm[1]] = out[mm[1]] || []).push((mm[2] || '').trim());
  }
  return out;
}
const mainH = header(MAIN);
// loader.user.js 는 내 PC 전용(.gitignore)이라 GitHub 에서 받은 폴더에는 없을 수 있다 → 있을 때만 대조
const hasLoader = fs.existsSync(LOADER);
const loaderH = hasLoader ? header(LOADER) : null;
const exampleH = header(LOADER_EXAMPLE);

for (const k of ['match', 'grant', 'connect', 'run-at', 'noframes']) {
  test(`@${k} 일치 (본 스크립트 ↔ 로더 예시${hasLoader ? ' ↔ 내 로더' : ''})`, () => {
    const want = [...(mainH[k] || [])].sort();
    assert.deepEqual([...(exampleH[k] || [])].sort(), want, 'loader.example.user.js');
    if (hasLoader) assert.deepEqual([...(loaderH[k] || [])].sort(), want, 'loader.user.js');
  });
}

test('GitHub 배포용 헤더: @version · @updateURL · @downloadURL', () => {
  assert.equal(mainH.version.length, 1);
  assert.match(mainH.version[0], /^\d+\.\d+\.\d+$/, '버전은 1.2.3 형식 (올려야 자동 업데이트됨)');
  const raw = /^https:\/\/raw\.githubusercontent\.com\/[A-Za-z0-9-]+\/kone-toolkit\/main\/kone-toolkit\.user\.js$/;
  assert.match((mainH.updateURL || [])[0] || '', raw);
  assert.deepEqual(mainH.downloadURL, mainH.updateURL);
  assert.ok(!mainH.require, '배포판은 file:/// @require 없이 단독 실행');
});

test('업로드 대상 파일에 개인 PC 경로·이메일 없음', () => {
  const tracked = [MAIN, LOADER_EXAMPLE, path.join(root, 'README.md'), path.join(root, 'CLAUDE.md'), fileURLToPath(import.meta.url),
    ...fs.readdirSync(path.join(root, 'tools')).map((f) => path.join(root, 'tools', f))];
  // 검사용 정규식 자체가 걸리지 않도록 조각으로 만든다
  const bad = new RegExp(['C:[\\\\/]Users[\\\\/](?!내사용자이름|\\{)', '@gmail\\.com'].join('|'), 'i');
  for (const f of tracked) {
    if (!fs.existsSync(f)) continue;
    const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => bad.test(l) && !l.includes('new RegExp'));
    assert.deepEqual(lines, [], path.basename(f));
  }
  assert.match(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), /^loader\.user\.js$/m);
});

test('본 스크립트에서 실제로 쓰는 GM_ 함수가 모두 @grant 에 있음', () => {
  const src = fs.readFileSync(MAIN, 'utf8');
  const used = [...new Set([...src.matchAll(/\b(GM_[A-Za-z]+)\s*\(/g)].map((m) => m[1]))];
  const granted = new Set(mainH.grant);
  for (const fn of used) assert.ok(granted.has(fn), `${fn} 가 @grant 에 없음`);
  for (const g of granted) assert.ok(used.includes(g), `${g} 는 @grant 에 있지만 사용되지 않음`);
});

test('본 스크립트가 요청하는 모든 호스트가 @connect 에 있음', () => {
  const src = fs.readFileSync(MAIN, 'utf8');
  // httpGet/httpJson 에 넘기는 주소의 호스트 수집
  const hosts = new Set([...src.matchAll(/http(?:Get|Json)\(\s*[`'"]https:\/\/([^/`'"]+)/g)].map((m) => m[1]));
  const urlHosts = [...src.matchAll(/`https:\/\/([a-z0-9.-]+)\/[^`]*`/g)].map((m) => m[1]).filter((hst) => /dlsite\.com$|steampowered\.com$|googleapis\.com$/.test(hst));
  urlHosts.forEach((x) => hosts.add(x));
  for (const hst of hosts) assert.ok(mainH.connect.includes(hst), `${hst} 가 @connect 에 없음`);
  assert.ok(hosts.size >= 3);
});

test('포맷 백업/복구 도구 (tools/)', () => {
  const T = (f) => path.join(root, 'tools', f);
  const restore = fs.readFileSync(T('restore.ps1'));
  const backup = fs.readFileSync(T('make-format-backup.ps1'));
  // Windows PowerShell 5.1 은 BOM 없는 UTF-8 의 한글을 깨뜨린다
  for (const [n, b] of [['restore.ps1', restore], ['make-format-backup.ps1', backup]]) {
    assert.deepEqual([...b.subarray(0, 3)], [0xef, 0xbb, 0xbf], `${n} 은 UTF-8 BOM 필요`);
  }
  const rs = restore.toString('utf8');
  // 복구 스크립트의 저장소 주소 = 스크립트 헤더의 저장소
  const home = mainH.homepageURL[0];
  assert.ok(rs.includes(`'${home}.git'`), 'restore.ps1 저장소 주소가 @homepageURL 과 다름');
  assert.ok(rs.includes(mainH.updateURL[0].replace(/discord186363i-hash/, '$RepoOwner').replace('kone-toolkit/main', '$RepoName/main')), '설치 링크');
  for (const id of ['Git.Git', 'GitHub.cli', 'OpenJS.NodeJS.LTS']) assert.ok(rs.includes(`'${id}'`), id);
  assert.ok(!/2>&1 \| Out-Host/.test(rs), 'git 진행 메시지를 오류로 바꾸는 2>&1 금지 (PS 5.1)');
  // Claude 기록 폴더 이름 규칙: 영문·숫자 외 글자 → '-'
  assert.ok(rs.includes("-replace '[^A-Za-z0-9]', '-'"));
  assert.equal('C:\\Users\\a\\Documents\\claude\\kone'.replace(/[^A-Za-z0-9]/g, '-'), 'C--Users-a-Documents-claude-kone');
  // 백업에는 로그인 정보가 들어가면 안 된다
  const bs = backup.toString('utf8');
  assert.ok(!/credentials/i.test(bs.replace(/\.credentials\.json 등 로그인 정보는 넣지 않는다/, '')), '백업에 로그인 정보 포함 금지');
  assert.match(bs, /claude-projects/);
  // bat: CRLF + restore.ps1 호출
  const bat = fs.readFileSync(T('복구하기.bat'), 'utf8');
  assert.ok(bat.includes('\r\n') && !/[^\r]\n/.test(bat), '복구하기.bat 은 CRLF');
  assert.match(bat, /-ExecutionPolicy Bypass -File "%~dp0restore\.ps1"/);
});

if (hasLoader) test('내 로더의 @require 가 본 스크립트 파일을 가리킴', () => {
  const req = (loaderH.require || [])[0] || '';
  assert.match(req, /^file:\/\/\//);
  const p = decodeURIComponent(req.replace(/^file:\/\/\//, '')).replace(/\//g, path.sep);
  assert.equal(path.resolve(p).toLowerCase(), path.resolve(MAIN).toLowerCase());
  assert.ok(fs.existsSync(p));
});

test('@match 는 kone.gg 전용', () => {
  assert.deepEqual(mainH.match, ['https://kone.gg/*']);
});

/* ------------------------------------------------------------------ */
console.log(`\n결과: 통과 ${pass}개 / 실패 ${fail}개`);
if (fail) {
  console.log('실패 항목:\n - ' + failures.join('\n - '));
  process.exit(1);
}
