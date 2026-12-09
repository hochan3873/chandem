'use strict';
// 아이폰 홈 화면 아이콘이 사파리의 로그인 · 칩 · 진행을 이어받기
//  서버 보관함(server/handoff.js createPair) + 설치 정보 주소(server/index.js) + 화면 쪽(public/js/handoff.js pairSetup · pairArm · pairClaim)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { createPair } = require('../server/handoff');
const { createServer } = require('../server/index');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let HO;
let srv;
let base;
const realFetch = globalThis.fetch;
const realNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
test.before(async () => {
  HO = await import(pathToFileURL(path.join(ROOT, 'public', 'js', 'handoff.js')).href);
  srv = createServer({ port: 0, pace: 0.05, limits: { createGapMs: 0, roomsPerIp: 1000 }, pair: { putPerIp: 5, claimPerIp: 40 } });
  base = `http://127.0.0.1:${await srv.listen()}`;
});
test.after(async () => {
  await srv.close();
  globalThis.fetch = realFetch;
  if (realNav) Object.defineProperty(globalThis, 'navigator', realNav);
  for (const k of ['location', 'history', 'localStorage', 'sessionStorage', 'document', 'window', 'matchMedia']) delete globalThis[k];
});

// (화면 쪽 시험이 fetch 를 바꿔 끼우므로 진짜 fetch 로)
const post = (url, body, ip = '10.0.0.1', raw) => realFetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: raw != null ? raw : JSON.stringify(body) });
const ID = (c) => c.repeat(24);

// ── 서버 보관함 ──
test('보관함: 아이콘 종류(허브 · 홀덤 · 랑방)마다 한 번 · 다시 올리면 다시 · 이상한 번호 · 종류 · 우리 게임 것만', () => {
  const p = createPair();
  const id = ID('A');
  assert.equal(p.put('짧음', { 'chandem:a': '1' }).status, 400);
  assert.equal(p.put('../../etc/passwd/aaaaaaaaaaaaaaa', { 'chandem:a': '1' }).status, 400);
  assert.equal(p.put(id, { other: 'x', 'chandem:n': 5 }).status, 400, '맡길 게 없으면 400');
  assert.equal(p.put(id, null).status, 400);
  assert.deepEqual(p.put(id, { 'chandem:auth': 'tok', other: 'x', 'langbang:snap': 's', 'lb:v': '1', 'gw:d': 'd' }), { ok: true });
  const all = { 'chandem:auth': 'tok', 'langbang:snap': 's', 'lb:v': '1', 'gw:d': 'd' };
  assert.deepEqual(p.claim(id, 'hub'), all);
  assert.equal(p.claim(id, 'hub'), null, '같은 종류는 한 번만');
  assert.deepEqual(p.claim(id, 'langbang'), all, '랑방 아이콘은 따로 한 번');
  assert.deepEqual(p.claim(id, 'holdem'), all, '홀덤 아이콘도 따로 한 번');
  assert.equal(p.claim(id, 'evil'), null, '모르는 종류');
  assert.equal(p.claim(ID('B'), 'hub'), null, '없는 번호');
  assert.equal(p.claim('짧음', 'hub'), null);
  assert.deepEqual(p.put(id, { 'chandem:auth': 'tok2' }), { ok: true });
  assert.deepEqual(p.claim(id, 'hub'), { 'chandem:auth': 'tok2' }, '다시 올리면 다시 받을 수 있다 · 사파리에서 지운 것은 없어진다');
  assert.equal(p.size(), 1);
});

test('보관함 keep: 크기 때문에 못 올린 이름만 지난번 것을 둔다', () => {
  const p = createPair();
  const id = ID('K');
  p.put(id, { 'chandem:auth': 'a1', 'langbang:big': 'B'.repeat(100), 'chandem:old': 'o' });
  assert.deepEqual(p.put(id, { 'chandem:auth': 'a2' }, ['langbang:big', 'chandem:auth', 'chandem:nope', 5, null]), { ok: true });
  assert.deepEqual(p.claim(id, 'hub'), { 'langbang:big': 'B'.repeat(100), 'chandem:auth': 'a2' }, 'keep 은 지난번 것 · 새로 온 것은 새것 · 목록에 없는 것은 지움');
  const before = p.bytes();
  p.put(id, { 'chandem:auth': 'a3' });
  assert.ok(p.bytes() < before, '다시 올리면 크기도 새로 계산');
});

test('보관함: 마지막으로 올린 뒤 30분 · 크기 · 개수 한도', () => {
  let t = 0;
  const p = createPair({ now: () => t, maxBytes: 300, maxTotal: 700, maxEntries: 2 });
  const [a, b, c] = [ID('a'), ID('b'), ID('c')];
  p.put(a, { 'chandem:x': '1' });
  t += 29 * 60 * 1000;
  p.put(a, { 'chandem:x': '2' });
  t += 29 * 60 * 1000;
  assert.deepEqual(p.claim(a, 'hub'), { 'chandem:x': '2' }, '다시 올리면 30분이 새로 시작');
  t += 60 * 1000;
  assert.equal(p.claim(a, 'langbang'), null, '마지막으로 올린 뒤 30분 지나면 사라짐');
  assert.equal(p.size(), 0);
  assert.equal(p.bytes(), 0);
  assert.equal(p.put(a, { 'chandem:big': 'x'.repeat(400) }).status, 413, '한 번에 너무 크면 413');
  p.put(a, { 'chandem:s': 'x'.repeat(250) });
  p.put(b, { 'chandem:s': 'x'.repeat(250) });
  assert.equal(p.put(c, { 'chandem:s': '1' }).status, 503, '개수가 넘치면 503');
  assert.deepEqual(p.put(a, { 'chandem:s': 'y'.repeat(250) }), { ok: true }, '있던 번호는 다시 올릴 수 있다 (크기는 바꿔치기로 계산)');
  const q = createPair({ maxBytes: 300, maxTotal: 600 });
  q.put(a, { 'chandem:s': 'x'.repeat(250) });
  q.put(b, { 'chandem:s': 'x'.repeat(250) });
  assert.equal(q.put(c, { 'chandem:s': 'x'.repeat(250) }).status, 503, '전부 합친 크기가 넘치면 503');
});

// ── 설치 정보(manifest): ?pair= 가 있으면 아이콘이 처음 열 주소에 번호를 넣는다 ──
test('설치 정보: ?pair=번호 → start_url 에 번호 · 앱 이름표(id)는 그대로 · 번호가 없거나 이상하면 원래 파일', async () => {
  const id = ID('M');
  const cases = [
    ['/manifest.webmanifest', '/?source=app', '/'],
    ['/manifest-holdem.webmanifest', '/holdem?source=app', '/holdem'],
    ['/langbang/manifest.webmanifest', '/langbang/?source=app', null],
  ];
  for (const [url, start, mid] of cases) {
    const file = JSON.parse(read(path.join('public', url)));
    assert.equal(file.start_url, start, `${url} 원래 start_url`);
    const r = await realFetch(`${base}${url}?pair=${id}`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type') || '', /application\/manifest\+json/);
    assert.match(r.headers.get('cache-control') || '', /no-store/);
    const j = await r.json();
    assert.equal(j.start_url, `${start}&pair=${id}`, url);
    if (mid) assert.equal(j.id, mid, '앱 이름표는 그대로 (예전에 설치한 아이콘과 같은 앱)');
    assert.equal(j.name, file.name);
    assert.deepEqual(j.icons, file.icons);
    for (const q of ['', '?pair=짧음', '?pair=a%2Fb' + 'c'.repeat(30), '?v=3']) {
      const o = await (await realFetch(`${base}${url}${q}`)).json();
      assert.equal(o.start_url, start, `${url}${q} → 원래 파일`);
    }
    const v = await (await realFetch(`${base}${url}?v=3&pair=${id}`)).json();
    assert.equal(v.start_url, `${start}&pair=${id}`, '다른 꼬리표가 붙어 있어도');
  }
  const html = await (await realFetch(`${base}/holdem`)).text();
  assert.match(html, /<link rel="manifest" href="\/manifest-holdem\.webmanifest">/, '홀덤 화면은 홀덤 설치 정보');
});

test('주소로: 올리기 · 종류마다 한 번 찾아가기 · 저장 안 함(no-store) · 망가진 요청 · 너무 자주', async () => {
  const id = ID('H');
  const r = await post('/api/pair', { id, data: { 'chandem:auth': 'tok', 'langbang:guest': 'g', evil: 'x' } }, '10.2.0.1');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('cache-control') || '', /no-store/);
  assert.deepEqual(await r.json(), { ok: true });
  const c = await post('/api/pair/claim', { id, kind: 'hub' }, '10.2.0.1');
  assert.equal(c.status, 200);
  assert.match(c.headers.get('cache-control') || '', /no-store/);
  assert.deepEqual((await c.json()).data, { 'chandem:auth': 'tok', 'langbang:guest': 'g' });
  assert.equal((await post('/api/pair/claim', { id, kind: 'hub' }, '10.2.0.1')).status, 404, '같은 종류 두 번째');
  assert.equal((await post('/api/pair/claim', { id, kind: 'langbang' }, '10.2.0.1')).status, 200, '랑방 아이콘은 따로');
  assert.equal((await post('/api/pair/claim', { id, kind: 'nope' }, '10.2.0.1')).status, 404);
  assert.equal((await post('/api/pair', { id: '짧음', data: { 'chandem:a': '1' } }, '10.2.0.2')).status, 400);
  const bad = await post('/api/pair', null, '10.2.0.2', '{깨짐');
  assert.equal(bad.status, 400, '깨진 JSON 도 JSON 으로 400');
  assert.equal((await bad.json()).ok, false);
  for (let i = 0; i < 5; i++) await post('/api/pair', { id: ID('R'), data: { 'chandem:a': String(i) } }, '10.2.0.9');
  assert.equal((await post('/api/pair', { id: ID('R'), data: { 'chandem:a': 'x' } }, '10.2.0.9')).status, 429, '한 IP 가 너무 자주 올리면 429');
});

// ── 화면 쪽 ──
// 가짜 저장 공간 (진짜처럼 length · key 도)
function store(o) {
  return {
    get length() { return Object.keys(o).length; },
    key: (i) => { const k = Object.keys(o)[i]; return k === undefined ? null : k; },
    getItem: (k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null),
    setItem: (k, v) => { o[k] = String(v); },
    removeItem: (k) => { delete o[k]; },
  };
}
// 가짜 브라우저: 주소 · 저장 공간 · 설치 정보 링크 · 화면 가려짐 · 설치한 앱(standalone)인가
function fakeBrowser(href, { local = {}, session = {}, standalone = false, ua = IPH, manifests = ['/manifest.webmanifest'] } = {}) {
  const loc = new URL(href);
  globalThis.location = loc;
  globalThis.history = { state: null, replaceState: (s, t, u) => { loc.href = new URL(u, loc.href).href; } };
  globalThis.localStorage = store(local);
  globalThis.sessionStorage = store(session);
  const links = manifests.map((h) => { const l = { h, getAttribute: (n) => (n === 'href' ? l.h : null), setAttribute: (n, v) => { if (n === 'href') l.h = v; } }; return l; });
  const on = {};
  const add = (t, f) => { (on[t] = on[t] || []).push(f); };
  const doc = { visibilityState: 'visible', querySelectorAll: (s) => (s === 'link[rel="manifest"]' ? links : []), addEventListener: add };
  globalThis.document = doc;
  const mm = () => ({ matches: standalone });
  globalThis.window = { matchMedia: mm, addEventListener: (t, f) => add(`win:${t}`, f) };
  globalThis.matchMedia = mm;
  const beacons = [];
  const landed = [];
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, writable: true,
    value: {
      userAgent: ua, platform: /iPhone/.test(ua) ? 'iPhone' : 'Win32', maxTouchPoints: /iPhone/.test(ua) ? 5 : 0, standalone,
      sendBeacon: (u, blob) => {
        beacons.push(u);
        landed.push(blob.text().then((body) => realFetch(base + u, { method: 'POST', headers: { 'content-type': blob.type, 'x-forwarded-for': IP }, body })));
        return true;
      },
    },
  });
  const fire = (t) => { if (t === 'visibilitychange') doc.visibilityState = 'hidden'; for (const f of on[t] || []) f(); };
  return { local, session, loc, links, on, beacons, landed, fire };
}
const IP = '10.3.0.1';
let fetches = 0;
globalThis.fetch = (u, o) => { fetches++; return realFetch(new URL(u, base).href, { ...o, headers: { ...(o && o.headers), 'x-forwarded-for': IP } }); };

const IPH = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const CRIOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/138.0.7204.156 Mobile/15E148 Safari/604.1';
const KAKAO_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 25.6.0';
const INSTA_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22F76 Instagram 380.0.0.40.94 (iPhone16,2; iOS 18_5; ko_KR; ko; scale=3.00; 1290x2796; 735612345)';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15';
const AND = 'Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36';
const PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';

test('iosWeb: 아이폰 · 아이패드의 사파리(와 크롬 등)만 · 앱 안 화면 · 안드로이드 · 컴퓨터 · 이미 아이콘이면 아님', () => {
  assert.equal(HO.iosWeb({ ua: IPH, standalone: false }), true);
  assert.equal(HO.iosWeb({ ua: CRIOS, standalone: false }), true, '아이폰 크롬도 홈 화면에 추가된다 (iOS 16.4+)');
  assert.equal(HO.iosWeb({ ua: KAKAO_IOS, standalone: false }), false);
  assert.equal(HO.iosWeb({ ua: INSTA_IOS, standalone: false }), false);
  assert.equal(HO.iosWeb({ ua: MAC, platform: 'MacIntel', maxTouchPoints: 5, standalone: false }), true, '아이패드 (컴퓨터용 화면)');
  assert.equal(HO.iosWeb({ ua: MAC, platform: 'MacIntel', maxTouchPoints: 0, standalone: false }), false, '진짜 맥');
  assert.equal(HO.iosWeb({ ua: AND, standalone: false }), false);
  assert.equal(HO.iosWeb({ ua: PC, standalone: false }), false);
  assert.equal(HO.iosWeb({ ua: IPH, standalone: true }), false, '이미 홈 화면 아이콘');
});

test('collectAll: 크기 때문에 뺀 이름도 알려 준다 · collect 는 그대로 · 기기 번호 같은 것은 안 옮긴다', () => {
  const st = store({ 'chandem:auth': 'T', 'langbang:big': 'x'.repeat(3000), 'gw:mid': 'y'.repeat(500), other: 'z', 'chandem:pairId': ID('Q'), 'chandem:pairArm': '1', 'chandem:pairDone': ID('Q') });
  const all = HO.collectAll(st, 1500);
  assert.deepEqual(Object.keys(all.data).sort(), ['chandem:auth', 'gw:mid']);
  assert.deepEqual(all.dropped, ['langbang:big']);
  assert.deepEqual(HO.collect(st, 1500), all.data);
  assert.deepEqual(Object.keys(HO.collect(st)).sort(), ['chandem:auth', 'gw:mid', 'langbang:big']);
  assert.deepEqual(HO.collectAll(store({ other: 'x' })), { data: null, dropped: [] });
  assert.deepEqual(HO.collectAll(null), { data: null, dropped: [] });
});

test('안드로이드 · 컴퓨터 · 앱 안 화면: 아무것도 안 한다 (설치 정보 주소 그대로 · 안 올림)', async () => {
  for (const ua of [AND, PC, KAKAO_IOS]) {
    const b = fakeBrowser('https://chandem.onrender.com/', { ua, local: { 'chandem:auth': 'T' } });
    const n = fetches;
    HO.pairSetup();
    assert.equal(await HO.pairArm(), false);
    assert.equal(b.links[0].h, '/manifest.webmanifest');
    assert.equal(b.local['chandem:pairId'], undefined);
    assert.equal(fetches, n);
    assert.equal(b.on.visibilitychange, undefined);
  }
});

test('아이폰 사파리: 기기 번호를 설치 정보 주소에 · 설치 안내를 열면 올리고 · 화면이 가려지면 새것을 작게 다시 (못 실은 건 keep)', async () => {
  const b = fakeBrowser('https://chandem.onrender.com/holdem?room=AB12', {
    manifests: ['/manifest-holdem.webmanifest'],
    local: { 'chandem:auth': 'TOK', 'langbang:snap': 'S', 'langbang:big': 'B'.repeat(50 * 1024), other: 'x' },
  });
  HO.pairSetup();
  const id = b.local['chandem:pairId'];
  assert.match(id, /^[A-Za-z0-9_-]{24}$/, '무작위 18바이트');
  assert.equal(b.links[0].h, `/manifest-holdem.webmanifest?pair=${id}`);
  HO.pairSetup();
  assert.equal(b.on.visibilitychange.length, 1, '두 번 불러도 한 번만');
  assert.equal(b.on['win:pagehide'].length, 1);
  assert.equal(b.loc.search, '?room=AB12', '보이는 주소는 그대로 (링크를 공유해도 번호가 안 따라감)');

  b.fire('visibilitychange');
  assert.equal(b.beacons.length, 0, '설치 안내를 열기 전에는 안 올린다');
  b.local['chandem:pairArm'] = String(Date.now() - 25 * 3600 * 1000);
  assert.equal(HO.pairSend(true), false, '설치 안내를 연 지 하루가 지나면 안 올린다');

  assert.equal(await HO.pairArm(), true, '설치 안내를 열면 지금 것을 올린다');
  assert.ok(Date.now() - Number(b.local['chandem:pairArm']) < 5000);
  const got = await (await post('/api/pair/claim', { id, kind: 'holdem' }, '10.3.0.2')).json();
  assert.deepEqual(Object.keys(got.data).sort(), ['chandem:auth', 'langbang:big', 'langbang:snap'], '우리 게임 것만 · 기기 번호는 빼고');

  b.local['chandem:auth'] = 'TOK2';
  b.fire('visibilitychange');
  assert.equal(b.beacons.length, 1, '화면이 가려지면 sendBeacon');
  await Promise.all(b.landed);
  const hub = (await (await post('/api/pair/claim', { id, kind: 'hub' }, '10.3.0.2')).json()).data;
  assert.equal(hub['chandem:auth'], 'TOK2', '가려질 때 올린 새것');
  assert.equal(hub['langbang:big'], 'B'.repeat(50 * 1024), '작게 보내느라 못 실은 건 지난번 것을 그대로 (keep)');
  assert.equal(hub['langbang:snap'], 'S');

  b.fire('visibilitychange');
  b.fire('win:pagehide');
  assert.equal(b.beacons.length, 1, '방금 같은 걸 보냈으면 또 안 보낸다');
  b.local['chandem:auth'] = 'TOK3';
  b.fire('win:pagehide');
  assert.equal(b.beacons.length, 2, '바뀌었으면 다시');
  await Promise.all(b.landed);
});

test('pairClaim: 새 아이콘(설치한 앱)을 처음 열면 한 번 받아 없는 것만 채운다 · 주소에서 번호를 지운다 · 아이콘 종류마다', async () => {
  const id = ID('P');
  await post('/api/pair', { id, data: { 'chandem:auth': 'SAF', 'chandem:guest': 'g', 'langbang:snap': 's', 'chandem:pairId': ID('Z'), 'chandem:installed:hub': '1' } }, '10.3.0.3');
  const b = fakeBrowser(`https://chandem.onrender.com/holdem?source=app&pair=${id}`, { standalone: true, local: { 'chandem:auth': 'MINE' } });
  assert.equal(await HO.pairClaim('holdem'), true);
  assert.equal(b.loc.search, '?source=app', '주소에서 번호를 지움');
  assert.equal(b.local['chandem:auth'], 'MINE', '원래 있던 로그인은 그대로');
  assert.equal(b.local['chandem:guest'], 'g');
  assert.equal(b.local['langbang:snap'], 's');
  assert.equal(b.local['chandem:pairId'], undefined, '사파리의 기기 번호는 안 가져옴');
  assert.equal(b.local['chandem:installed:hub'], undefined, '이 브라우저 전용 표시는 안 가져옴');
  assert.equal(b.local['chandem:pairDone'], id);
  const n = fetches;
  b.loc.href = `https://chandem.onrender.com/holdem?source=app&pair=${id}`;
  assert.equal(await HO.pairClaim('holdem'), false, '이미 받은 번호');
  assert.equal(fetches, n, '다시 묻지도 않는다');
  assert.equal(b.loc.search, '?source=app');

  const lb = fakeBrowser(`https://chandem.onrender.com/langbang/?source=app&pair=${id}`, { standalone: true });
  assert.equal(await HO.pairClaim('langbang'), true, '랑방 아이콘은 저장 공간이 따로라 한 번 더');
  assert.equal(lb.local['chandem:auth'], 'SAF');
  assert.equal(lb.loc.search, '?source=app');
});

test('pairClaim: 사파리 화면(아이콘이 아님)이면 번호만 지우고 안 받는다', async () => {
  const id = ID('S');
  await post('/api/pair', { id, data: { 'chandem:auth': 'SAF' } }, '10.3.0.4');
  const b = fakeBrowser(`https://chandem.onrender.com/?pair=${id}&room=Q`, { standalone: false });
  const n = fetches;
  assert.equal(await HO.pairClaim('hub'), false);
  assert.equal(fetches, n);
  assert.equal(b.loc.search, '?room=Q');
  assert.equal(b.local['chandem:auth'], undefined);
  assert.equal((await post('/api/pair/claim', { id, kind: 'hub' }, '10.3.0.4')).status, 200, '서버 것은 그대로 남아 있다');
  fakeBrowser('https://chandem.onrender.com/?pair=../../x', { standalone: true });
  assert.equal(await HO.pairClaim('hub'), false, '이상한 번호');
  assert.equal(location.search, '');
  fakeBrowser('https://chandem.onrender.com/', { standalone: true });
  assert.equal(await HO.pairClaim('hub'), false, '번호 없음');
});

test('pairClaim: 아직 안 올라왔으면 처음 한 번만 1.2초 뒤 다시 · 다음에 열 때 다시 (세 번까지)', async () => {
  const id = ID('N');
  let b = fakeBrowser(`https://chandem.onrender.com/?source=app&pair=${id}`, { standalone: true });
  let n = fetches;
  const t0 = Date.now();
  assert.equal(await HO.pairClaim('hub'), false);
  assert.equal(fetches - n, 2, '없으면 한 번 더');
  assert.ok(Date.now() - t0 >= 1100);
  assert.equal(b.local['chandem:pairTry'], `${id}|1`);
  const local = b.local;
  b = fakeBrowser(`https://chandem.onrender.com/?source=app&pair=${id}`, { standalone: true, local });
  n = fetches;
  assert.equal(await HO.pairClaim('hub'), false);
  assert.equal(fetches - n, 1, '두 번째부터는 한 번만');
  assert.equal(local['chandem:pairTry'], `${id}|2`);
  await post('/api/pair', { id, data: { 'chandem:auth': 'LATE' } }, '10.3.0.5');
  b = fakeBrowser(`https://chandem.onrender.com/?source=app&pair=${id}`, { standalone: true, local });
  assert.equal(await HO.pairClaim('hub'), true, '그사이 올라왔으면 받는다');
  assert.equal(local['chandem:auth'], 'LATE');
  assert.equal(local['chandem:pairTry'], undefined);
  const id2 = ID('O');
  const l2 = { 'chandem:pairTry': `${id2}|3` };
  fakeBrowser(`https://chandem.onrender.com/?source=app&pair=${id2}`, { standalone: true, local: l2 });
  n = fetches;
  assert.equal(await HO.pairClaim('hub'), false);
  assert.equal(fetches, n, '세 번 못 받았으면 그만');
});

// ── 화면에 이어 붙였나 ──
test('연결: 허브 · 홀덤 · 랑방 시작 화면과 설치 안내가 이어받기를 부른다', () => {
  const hub = read('public/index.html');
  assert.match(hub, /\/\[\?&\]\(ho\|pair\)=\//);
  assert.match(hub, /HO\.pairClaim\(location\.pathname\.startsWith\('\/holdem'\) \? 'holdem' : 'hub'\)/);
  assert.match(hub, /import\('\/js\/handoff\.js'\)/, '허브는 app.js 와 같은 handoff.js (주소 꼬리표 없이)');
  const app = read('public/js/app.js');
  assert.equal((app.match(/HO\.pairArm\(\)/g) || []).length, 2, '아이폰 설치 안내 두 곳');
  assert.match(app, /HO\.pairSetup\(\); arrival\(\); boot\(\);/);
  const lb = read('public/langbang/index.html');
  assert.match(lb, /HO\.pairClaim\('langbang'\)/);
  assert.match(lb, /if \(!plan\) \{ HO\.pairSetup\(\); return start\(\); \}/);
  const inst = read('public/langbang/install.js');
  assert.equal((inst.match(/armPair\(\);/g) || []).length, 2, '랑방 아이폰 설치 안내 두 곳');
  const v1 = (lb.match(/import\('(\/js\/handoff\.js\?v=[^']+)'\)/) || [])[1];
  const v2 = (inst.match(/import\('(\/js\/handoff\.js\?v=[^']+)'\)/) || [])[1];
  assert.ok(v1 && v1 === v2, `랑방 화면과 설치 안내가 같은 handoff.js 를 써야 함 (${v1} · ${v2})`);
});
