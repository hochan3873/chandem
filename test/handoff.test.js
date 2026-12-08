'use strict';
// 브라우저 옮겨 가기 (카톡 · 인스타 · 삼성 인터넷 → 크롬 · 사파리): 서버 보관함(server/handoff.js) + 화면 쪽 판단(public/js/handoff.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { createHandoff } = require('../server/handoff');
const { createServer } = require('../server/index');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let HO;
let srv;
let base;
test.before(async () => {
  HO = await import(pathToFileURL(path.join(ROOT, 'public', 'js', 'handoff.js')).href);
  srv = createServer({ port: 0, pace: 0.05, limits: { createGapMs: 0, roomsPerIp: 1000 }, handoff: { maxBytes: 2048, putPerIp: 4, claimPerIp: 6 } });
  base = `http://127.0.0.1:${await srv.listen()}`;
});
test.after(async () => { await srv.close(); });

const post = (url, body, ip = '10.0.0.1', raw) => fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: raw != null ? raw : JSON.stringify(body) });

// ── 서버 보관함 ──
test('맡기기 → 한 번만 찾아갈 수 있다 · 우리 게임 저장 이름(글자 값)만 받는다', () => {
  const h = createHandoff();
  const r = h.put({ 'chandem:auth': 'tok', 'langbang:snap': '{"a":1}', 'gw:device': 'd1', 'lb:x': 'y', other: 'no', 'chandem:n': 5 });
  assert.ok(r.code && /^[A-Za-z0-9_-]{20,64}$/.test(r.code), JSON.stringify(r));
  assert.equal(h.size(), 1);
  assert.deepEqual(h.claim(r.code), { 'chandem:auth': 'tok', 'langbang:snap': '{"a":1}', 'gw:device': 'd1', 'lb:x': 'y' });
  assert.equal(h.claim(r.code), null, '두 번째는 없음');
  assert.equal(h.size(), 0);
  assert.equal(h.bytes(), 0);
  assert.equal(h.put({ other: 'x', 'chandem:n': 1 }).status, 400, '맡길 게 없으면 400');
  assert.equal(h.put(null).status, 400);
  assert.equal(h.put(['chandem:a']).status, 400);
  assert.equal(h.claim('짧음'), null);
  assert.equal(h.claim('../../etc/passwd'), null);
});

test('10분 지나면 사라진다 · 크기 · 개수 한도', () => {
  let t = 1000;
  const h = createHandoff({ now: () => t, maxBytes: 300, maxTotal: 700, maxEntries: 3, maxKeys: 5 });
  const a = h.put({ 'chandem:a': 'x' });
  t += 10 * 60 * 1000 - 1;
  const b = h.put({ 'chandem:b': 'x' });
  t += 1; // a 는 딱 10분
  assert.equal(h.claim(a.code), null, '10분 지난 것은 없음');
  assert.deepEqual(h.claim(b.code), { 'chandem:b': 'x' });
  assert.equal(h.put({ 'chandem:big': 'x'.repeat(400) }).status, 413, '한 번에 너무 크면 413');
  const six = {}; for (let i = 0; i < 6; i++) six[`chandem:k${i}`] = '1';
  assert.equal(h.put(six).status, 400, '이름이 너무 많으면 400');
  const c1 = h.put({ 'chandem:c': 'x'.repeat(250) });
  const c2 = h.put({ 'chandem:c': 'x'.repeat(250) });
  assert.ok(c1.code && c2.code);
  assert.equal(h.put({ 'chandem:c': 'x'.repeat(250) }).status, 503, '전부 합친 크기가 넘치면 503');
  h.put({ 'chandem:s': '1' });
  assert.equal(h.put({ 'chandem:s': '2' }).status, 503, '개수가 넘치면 503');
  t += 10 * 60 * 1000;
  assert.ok(h.put({ 'chandem:s': '3' }).code, '지난 것을 치우면 다시 맡길 수 있다');
  assert.equal(h.size(), 1);
});

test('주소로: 맡기기 · 찾아가기 · 한 번만 · 저장 안 함(no-store) · 망가진 요청', async () => {
  const r = await post('/api/handoff', { data: { 'chandem:auth': 'tok', 'langbang:guest': 'g', evil: 'x' } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('cache-control') || '', /no-store/);
  const j = await r.json();
  assert.equal(j.ok, true);
  const c = await post('/api/handoff/claim', { code: j.code });
  assert.equal(c.status, 200);
  assert.match(c.headers.get('cache-control') || '', /no-store/);
  assert.deepEqual((await c.json()).data, { 'chandem:auth': 'tok', 'langbang:guest': 'g' });
  const again = await post('/api/handoff/claim', { code: j.code });
  assert.equal(again.status, 404);
  assert.equal((await again.json()).ok, false);
  assert.equal((await post('/api/handoff', { data: { evil: 'x' } }, '10.0.0.2')).status, 400);
  assert.equal((await post('/api/handoff', null, '10.0.0.2', '{깨짐')).status, 400, '깨진 JSON 도 JSON 으로 400');
  assert.equal((await post('/api/handoff', { data: { 'chandem:big': 'x'.repeat(3000) } }, '10.0.0.3')).status, 413, '맡길 것이 한도(2KB)보다 큼');
  const huge = await post('/api/handoff', { data: { 'chandem:big': 'x'.repeat(9000) } }, '10.0.0.3');
  assert.equal(huge.status, 413, '본문 자체가 너무 큼');
  assert.equal((await huge.json()).ok, false);
});

test('주소로: IP 하나가 10분 동안 맡기기 · 찾아가기를 너무 많이 하면 429', async () => {
  const ip = '10.9.9.9';
  for (let i = 0; i < 4; i++) assert.equal((await post('/api/handoff', { data: { 'chandem:a': String(i) } }, ip)).status, 200);
  assert.equal((await post('/api/handoff', { data: { 'chandem:a': 'x' } }, ip)).status, 429);
  assert.equal((await post('/api/handoff', { data: { 'chandem:a': 'x' } }, '10.9.9.8')).status, 200, '다른 IP 는 괜찮다');
  for (let i = 0; i < 6; i++) assert.equal((await post('/api/handoff/claim', { code: 'x'.repeat(30) }, ip)).status, 404);
  assert.equal((await post('/api/handoff/claim', { code: 'x'.repeat(30) }, ip)).status, 429);
});

// ── 화면 쪽: 어디서 열었나 → 어디로 옮기나 ──
const UA = {
  kakaoIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 25.8.0',
  kakaoAnd: 'Mozilla/5.0 (Linux; Android 14; SM-S918N Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36;KAKAOTALK 2410870',
  lineIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.10.0',
  lineAnd: 'Mozilla/5.0 (Linux; Android 13; Pixel 7 Build/TQ3A.230901.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.230 Mobile Safari/537.36 Line/13.21.0/IAB',
  instaIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101 (iPhone15,3; iOS 18_1; ko_KR; ko; scale=3.00; 1290x2796; 658220398)',
  instaAnd: 'Mozilla/5.0 (Linux; Android 14; SM-G991N Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.6723.107 Mobile Safari/537.36 Instagram 356.0.0.41.101 Android (34/14; 480dpi; 1080x2176; samsung; SM-G991N; o1s; exynos2100; ko_KR; 655838361)',
  fbIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/455.0.0.44.106;FBDV/iPhone14,5;FBMD/iPhone;FBSN/iOS;FBSV/17.4;FBSS/3;FBID/phone;FBLC/ko_KR;FBOP/5]',
  fbIos16: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/420.0.0.32.104;FBSN/iOS;FBSV/16.5]',
  naverAnd: 'Mozilla/5.0 (Linux; Android 14; SM-S911N Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/129.0.6668.100 Mobile Safari/537.36 NAVER(inapp; search; 2000; 12.10.4)',
  gsaIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/340.0.689352364 Mobile/15E148 Safari/604.1',
  gsaAnd: 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A.240805.005; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/127.0.6533.103 Mobile Safari/537.36 GSA/15.32.36.28.arm64',
  bandAnd: 'Mozilla/5.0 (Linux; Android 13; SM-A536N Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.193 Mobile Safari/537.36 BAND/14.2.1',
  webviewIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  webviewAnd: 'Mozilla/5.0 (Linux; Android 14; SM-S918N Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36',
  samsung: 'Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36',
  whale: 'Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Whale/3.27.2.4 Mobile Safari/537.36',
  firefoxAnd: 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0',
  edgeAnd: 'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.2903.87',
  chromeAnd: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  safariIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
  chromeIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  ipadSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15',
  pcChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15',
};
const HREF = 'https://chandem.onrender.com/holdem?room=AB12&ho=OLD&from=x&openExternalBrowser=1#frag';
const plan = (ua, o = {}) => HO.escapePlan({
  ua,
  platform: o.platform || '',
  maxTouchPoints: o.touch || 0,
  standalone: !!o.standalone,
  search: o.search != null ? o.search : '',
  href: o.href || HREF,
  stayHere: !!o.stayHere,
  stayBrowser: !!o.stayBrowser,
  noChrome: !!o.noChrome,
  escTried: !!o.escTried,
});
// intent 주소 풀기: 주소 · 크롬 콕 집기 · 크롬이 없을 때 갈 주소
function parseIntent(s) {
  const m = s.match(/^intent:\/\/([^#]+)#Intent;scheme=https;(package=com\.android\.chrome;)?S\.browser_fallback_url=([^;]+);end$/);
  assert.ok(m, `intent 모양: ${s}`);
  return { url: new URL(`https://${m[1]}`), chrome: !!m[2], fallback: new URL(decodeURIComponent(m[3])) };
}

test('카카오톡: 아이폰은 kakaotalk 외부 열기(사파리) · 안드로이드는 앱 우선 intent', () => {
  const i = plan(UA.kakaoIos);
  assert.equal(i.kind, 'kakao'); assert.equal(i.target, '사파리'); assert.equal(i.auto, true); assert.equal(i.appFirst, false); assert.equal(i.src, 'kakao');
  const go = i.build('CODE123');
  assert.ok(go.startsWith('kakaotalk://web/openExternal?url='), go);
  const u = new URL(decodeURIComponent(go.split('url=')[1]));
  assert.equal(u.origin + u.pathname, 'https://chandem.onrender.com/holdem');
  assert.equal(u.searchParams.get('room'), 'AB12', '원래 주소의 방 번호는 그대로');
  assert.equal(u.searchParams.get('ho'), 'CODE123');
  assert.equal(u.searchParams.get('from'), 'kakao');
  assert.equal(u.searchParams.get('openExternalBrowser'), null);
  assert.equal(u.hash, '');
  assert.equal(new URL(decodeURIComponent(i.build(null).split('url=')[1])).searchParams.get('ho'), null, '번호가 없으면 ho 없이');

  const a = plan(UA.kakaoAnd);
  assert.equal(a.kind, 'kakao'); assert.equal(a.target, '크롬'); assert.equal(a.auto, true); assert.equal(a.appFirst, true);
  const it = parseIntent(a.build('CODE123'));
  assert.equal(it.chrome, false, '카톡은 앱 우선 (찬덤 앱이 깔려 있으면 앱으로)');
  assert.equal(it.url.searchParams.get('ho'), 'CODE123');
  assert.equal(it.url.searchParams.get('from'), 'kakao');
  assert.equal(it.fallback.searchParams.get('from'), 'kakao');
  assert.equal(it.fallback.protocol, 'https:');
});

test('라인 · 인스타 · 페이스북 · 네이버 · 구글 앱 · 밴드 · 이름 모를 앱 안 화면', () => {
  const li = plan(UA.lineIos);
  assert.equal(li.kind, 'line'); assert.equal(li.auto, true); assert.equal(li.src, 'app');
  const lu = new URL(li.build('C1'));
  assert.equal(lu.searchParams.get('openExternalBrowser'), '1');
  assert.equal(lu.searchParams.get('ho'), 'C1');
  assert.equal(lu.searchParams.get('from'), 'app');
  assert.equal(plan(UA.lineAnd).kind, 'line');

  const ii = plan(UA.instaIos);
  assert.equal(ii.kind, 'insta'); assert.equal(ii.auto, false, '아이폰 앱 안 화면은 자동으로 못 나간다');
  assert.equal(ii.build('C1'), '', '인스타 아이폰은 사파리 열기 버튼도 막혀 있어 버튼 없음');
  assert.ok(ii.how.includes('Safari') || ii.how.includes('외부 브라우저'));
  const ia = plan(UA.instaAnd);
  assert.equal(ia.kind, 'insta'); assert.equal(ia.auto, true); assert.equal(ia.appFirst, true);
  assert.equal(parseIntent(ia.build('C1')).chrome, false);

  const fb = plan(UA.fbIos);
  assert.equal(fb.name, '페이스북'); assert.equal(fb.auto, false);
  assert.equal(fb.build('C1'), 'x-safari-https://chandem.onrender.com/holdem?room=AB12&ho=C1&from=app', 'iOS 17+ 는 누르면 사파리로');
  assert.equal(plan(UA.fbIos16).build('C1'), '', 'iOS 16 이하는 x-safari-https 가 없음');

  const nv = plan(UA.naverAnd);
  assert.equal(nv.name, '네이버 앱'); assert.equal(nv.auto, true);

  const gi = plan(UA.gsaIos);
  assert.equal(gi.name, '구글 앱'); assert.equal(gi.auto, false); assert.ok(gi.build('C1').startsWith('x-safari-https://'));
  const ga = plan(UA.gsaAnd);
  assert.equal(ga.name, '구글 앱'); assert.equal(ga.auto, false, '잘 열린다고 확인 안 된 앱은 자동 안 함 (버튼만)');
  assert.ok(ga.build('C1').startsWith('intent://'));
  const ba = plan(UA.bandAnd);
  assert.equal(ba.name, '밴드'); assert.equal(ba.auto, false);

  const wi = plan(UA.webviewIos);
  assert.equal(wi.kind, 'app'); assert.equal(wi.name, '앱'); assert.equal(wi.auto, false);
  const wa = plan(UA.webviewAnd);
  assert.equal(wa.kind, 'app'); assert.equal(wa.name, '앱'); assert.equal(wa.auto, false);
});

test('삼성 인터넷 · 웨일 · 파이어폭스 · 엣지 → 크롬을 콕 집고, 크롬이 없으면 from=nochrome 으로 돌아온다', () => {
  for (const [ua, name] of [[UA.samsung, '삼성 인터넷'], [UA.whale, '웨일'], [UA.firefoxAnd, '파이어폭스'], [UA.edgeAnd, '엣지']]) {
    const p = plan(ua);
    assert.ok(p, name);
    assert.equal(p.kind, 'browser', name); assert.equal(p.name, name); assert.equal(p.auto, true); assert.equal(p.src, 'br'); assert.equal(p.inApp, false);
    const it = parseIntent(p.build('C9'));
    assert.equal(it.chrome, true, name);
    assert.equal(it.url.searchParams.get('from'), 'br');
    assert.equal(it.fallback.searchParams.get('from'), 'nochrome');
    assert.equal(it.fallback.searchParams.get('ho'), 'C9', '크롬이 없어 돌아와도 번호는 남는다');
  }
});

test('그대로 두는 곳: 진짜 크롬 · 사파리 · 아이폰 크롬 · 아이패드 · 컴퓨터 · 설치한 앱', () => {
  assert.equal(plan(UA.chromeAnd), null);
  assert.equal(plan(UA.safariIos), null);
  assert.equal(plan(UA.chromeIos), null);
  assert.equal(plan(UA.ipadSafari, { platform: 'MacIntel', touch: 5 }), null);
  assert.equal(plan(UA.pcChrome), null);
  assert.equal(plan(UA.macSafari, { platform: 'MacIntel' }), null);
  assert.equal(plan(UA.kakaoAnd, { standalone: true }), null, '설치한 앱');
  assert.equal(plan(UA.samsung, { standalone: true }), null);
});

test('반복 막기: 그냥 여기서 · 크롬 없음 · 옮겨 온 화면이 또 앱 안 화면이면 크롬을 콕 집는다', () => {
  assert.equal(plan(UA.kakaoIos, { stayHere: true }), null);
  assert.equal(plan(UA.instaAnd, { stayHere: true }), null);
  assert.notEqual(plan(UA.samsung, { stayHere: true }), null, '앱 안 화면용 기억은 브라우저에 안 씀');
  assert.equal(plan(UA.samsung, { stayBrowser: true }), null);
  assert.equal(plan(UA.samsung, { noChrome: true }), null);
  assert.equal(plan(UA.samsung, { search: '?from=nochrome' }), null);
  assert.equal(plan(UA.whale, { search: '?ho=abc&from=nochrome' }), null);

  // 카톡 → (앱 우선 intent) → 또 앱 안 화면으로 열림: 이 탭은 옮겨 본 적 없음 → 크롬을 콕 집는다
  const b = plan(UA.kakaoAnd, { search: '?from=kakao' });
  assert.equal(b.bounced, true); assert.equal(b.appFirst, false);
  const it = parseIntent(b.build('C2'));
  assert.equal(it.chrome, true);
  assert.equal(it.fallback.searchParams.get('from'), 'nochrome');
  // 이 탭에서 이미 옮겨 봤다 (예: 돌아와서 다시 누름) → 다시 앱 우선
  const t = plan(UA.kakaoAnd, { search: '?from=kakao', escTried: true });
  assert.equal(t.bounced, false); assert.equal(t.appFirst, true);
  assert.equal(parseIntent(t.build('C2')).chrome, false);
  const ib = plan(UA.instaAnd, { search: '?from=app' });
  assert.equal(ib.bounced, true);
  assert.equal(parseIntent(ib.build('C2')).chrome, true);
});

test('받침에 맞춰 (으)로', () => {
  assert.equal(HO.ro('크롬'), '크롬으로');
  assert.equal(HO.ro('사파리'), '사파리로');
  assert.equal(HO.ro('서울'), '서울로');
  assert.equal(HO.ro('Chrome'), 'Chrome로');
});

test('맡길 것 고르기: 우리 게임 것만 · 이 브라우저 전용은 빼고 · 크면 덜 중요한 큰 것부터 뺀다', () => {
  const store = {
    'chandem:auth': 'tok',
    'langbang:snap': 's'.repeat(1000),
    'lb:big': 'y'.repeat(5000),
    'gw:mid': 'z'.repeat(3000),
    other: 'q',
    'chandem:installed:holdem': '1',
    'chandem:noChrome': '1',
    'langbang:push': 'p',
  };
  assert.deepEqual(Object.keys(HO.collect(store)).sort(), ['chandem:auth', 'gw:mid', 'langbang:snap', 'lb:big']);
  const small = HO.collect(store, 6000);
  assert.deepEqual(Object.keys(small).sort(), ['chandem:auth', 'gw:mid', 'langbang:snap'], '제일 큰 lb:big 부터 뺌');
  const tiny = HO.collect(store, 1200);
  assert.deepEqual(Object.keys(tiny).sort(), ['chandem:auth', 'langbang:snap'], '꼭 챙길 것(로그인 · 랑방 진행)은 마지막까지');
  assert.equal(HO.collect({ other: 'x' }), null);
  // localStorage 처럼 key()/getItem() 으로 읽는 것도
  const ls = { length: 2, key: (i) => ['chandem:auth', 'x'][i], getItem: (k) => ({ 'chandem:auth': 'T', x: 'X' })[k] };
  assert.deepEqual(HO.collect(ls), { 'chandem:auth': 'T' });
});

// ── 새 브라우저에서 찾아오기 (가짜 브라우저 환경) ──
function fakeBrowser(href, local = {}, session = {}) {
  const mk = (o) => ({ getItem: (k) => (k in o ? o[k] : null), setItem: (k, v) => { o[k] = String(v); }, removeItem: (k) => { delete o[k]; } });
  const loc = new URL(href);
  globalThis.location = loc;
  globalThis.history = { state: null, replaceState: (s, t, u) => { const n = new URL(u, loc.href); loc.href = n.href; } };
  globalThis.localStorage = mk(local);
  globalThis.sessionStorage = mk(session);
  return { local, session, loc };
}
test('claim: 번호로 한 번 찾아와 이 브라우저에 없는 것만 채운다 · 주소에서 번호를 지운다', async () => {
  const put = await (await post('/api/handoff', { data: { 'chandem:auth': 'NEW', 'chandem:guest': 'g1', 'langbang:snap': 'snap' } }, '10.1.1.1')).json();
  const realFetch = globalThis.fetch;
  globalThis.fetch = (u, o) => realFetch(new URL(u, base).href, { ...o, headers: { ...(o && o.headers), 'x-forwarded-for': '10.1.1.1' } });
  try {
    const b = fakeBrowser(`https://chandem.onrender.com/holdem?room=AB12&ho=${put.code}&openExternalBrowser=1&from=kakao`, { 'chandem:auth': 'MINE' });
    assert.equal(await HO.claim(), true);
    assert.equal(b.local['chandem:auth'], 'MINE', '원래 있던 로그인은 그대로');
    assert.equal(b.local['chandem:guest'], 'g1');
    assert.equal(b.local['langbang:snap'], 'snap');
    assert.equal(b.loc.searchParams.get('ho'), null, '새로 고침해도 다시 찾지 않게 지움');
    assert.equal(b.loc.searchParams.get('openExternalBrowser'), null);
    assert.equal(b.loc.searchParams.get('room'), 'AB12');
    assert.equal(b.loc.searchParams.get('from'), 'kakao', 'from 은 설치 안내용으로 남긴다');
    // 같은 번호는 두 번 못 쓴다
    fakeBrowser(`https://chandem.onrender.com/?ho=${put.code}`);
    assert.equal(await HO.claim(), false);
    fakeBrowser('https://chandem.onrender.com/?room=1');
    assert.equal(await HO.claim(), false, '번호가 없으면 아무것도 안 함');
    assert.equal(HO.pending('?a=1&ho=x'), true);
    assert.equal(HO.pending('?a=1'), false);
  } finally { globalThis.fetch = realFetch; }
});

test('arrivedFrom: ?from= 을 읽고 지운다 · 이 탭에서 크롬으로 보냈다 돌아왔을 때만 크롬 없음으로 기억', () => {
  let b = fakeBrowser('https://chandem.onrender.com/?from=kakao&openExternalBrowser=1&room=Z');
  assert.equal(HO.arrivedFrom(), 'kakao');
  assert.equal(b.loc.search, '?room=Z');
  b = fakeBrowser('https://chandem.onrender.com/?from=nochrome', {}, {});
  assert.equal(HO.arrivedFrom(), 'nochrome');
  assert.equal(b.local['chandem:noChrome'], undefined, '남이 보낸 링크만으로는 정하지 않는다');
  b = fakeBrowser('https://chandem.onrender.com/?from=nochrome', {}, { 'chandem:escTried': '1' });
  assert.equal(HO.arrivedFrom(), 'nochrome');
  assert.equal(b.local['chandem:noChrome'], '1');
  fakeBrowser('https://chandem.onrender.com/?from=evil');
  assert.equal(HO.arrivedFrom(), '');
  fakeBrowser('https://chandem.onrender.com/');
  assert.equal(HO.arrivedFrom(), '');
});

// ── 화면 파일이 서로 맞물리나 ──
test('랑방 첫 화면: 폰이면 옮기기 확인을 먼저 (옮겨야 하는 곳은 전부 폰으로 잡힌다) · game.js 버전이 importmap 과 같다', () => {
  const html = read('public/langbang/index.html');
  assert.ok(!html.includes('kakao-out'), '예전 카톡 전용 화면은 없앰');
  const m = html.match(/const mobile = (.+);\n/);
  assert.ok(m, 'mobile 판단 식');
  const isMobile = new Function('ua', 'navigator', `return (${m[1]});`);
  for (const [k, ua] of Object.entries(UA)) {
    for (const env of [{ platform: '', touch: 0 }, { platform: 'MacIntel', touch: 5 }]) {
      if (plan(ua, env)) assert.equal(isMobile(ua, { platform: env.platform, maxTouchPoints: env.touch }), true, `${k} 는 옮겨야 하니 폰으로 잡혀야 함`);
    }
  }
  assert.equal(isMobile(UA.pcChrome, { platform: 'Win32', maxTouchPoints: 0 }), false, '컴퓨터는 바로 게임');
  const vMap = html.match(/"\/langbang\/game\.js": "\/langbang\/game\.js\?v=([^"]+)"/);
  const vLoad = html.match(/import\('\/langbang\/game\.js\?v=([^']+)'\)/);
  assert.ok(vMap && vLoad);
  assert.equal(vLoad[1], vMap[1], 'game.js 가 두 번 돌지 않게 같은 주소로');
  assert.ok(html.indexOf('type="importmap"') < html.indexOf("import('/js/handoff.js"), 'importmap 이 먼저');
  assert.ok(html.includes('.catch(start)'), '무슨 일이 나도 게임은 열린다');
});

test('허브 첫 화면: 옮겨 왔으면 기록부터 받고 app.js · 미리 받는 주소와 같은 버전 · app.js 가 옮기기를 부른다', () => {
  const html = read('public/index.html');
  const vers = [...html.matchAll(/\/js\/app\.js\?v=([A-Za-z0-9]+)/g)].map((x) => x[1]);
  assert.ok(vers.length >= 2, '미리 받기 + 불러오기');
  assert.ok(vers.every((v) => v === vers[0]), `app.js 버전이 모두 같아야 함: ${vers}`);
  assert.ok(!/<script type="module" src="\/js\/app\.js/.test(html), '예전 직접 불러오기는 없앰');
  const app = read('public/js/app.js');
  assert.ok(app.includes("import * as HO from './handoff.js';"));
  assert.ok(app.includes('HO.escapePlan()') && app.includes('HO.runEscape(') && app.includes('HO.arrivedFrom()'));
  assert.ok(!/kakaoOut|kakaoArrival|fromKakao/.test(app), '예전 카톡 전용 코드는 없앰');
  const sw = read('public/sw.js');
  assert.ok(sw.includes("'/js/handoff.js'"), '오프라인 저장 목록에 handoff.js');
  const inst = read('public/langbang/install.js');
  assert.ok(inst.includes('function arrival()') && !inst.includes('kakaoArrival'));
});
