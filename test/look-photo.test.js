'use strict';
// 12/10 i: 내 사진(5~10KB)이 계정에 저장돼야 PC · 카톡 · 설치한 앱에서 같은 그림이 보임
// (예전엔 auth 라우터가 4KB 까지만 받아 사진이 안 올라가고 PC 에선 기본 그림이 나왔음)
// 홀덤 방 예전 초대 링크(/r/코드)는 /holdem/r/코드로 옮겨 홀덤 앱 · 홀덤 로딩 화면으로 열리게
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server/index');

let srv; let base;
test.before(async () => {
  srv = createServer({ port: 0, pace: 0.05, limits: { guestRooms: true, approval: false, createGapMs: 0, roomsPerIp: 1000 } });
  base = `http://127.0.0.1:${await srv.listen()}`;
});
test.after(async () => { for (const r of srv.rooms.values()) { try { r.clearAllTimers(); } catch {} } await srv.close(); });
const post = (url, body, token) => fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());

test('10KB 쯤 되는 내 사진도 계정에 저장되고 다른 기기 로그인(/me)에서 그대로 받음', async () => {
  const a = await post('/api/auth/signup', { realName: '시험이름', username: 'lookpc01', password: 'secret12', nickname: '사진' });
  assert.equal(a.ok, true, a.message);
  const photo = 'data:image/jpeg;base64,' + 'A'.repeat(12000);
  const r = await post('/api/auth/look', { av: 'photo', photo }, a.token);
  assert.equal(r.ok, true, r.message);
  const l = await post('/api/auth/login', { username: 'lookpc01', password: 'secret12' });
  assert.equal(l.ok, true, l.message);
  const me = await (await fetch(base + '/api/auth/me', { headers: { authorization: 'Bearer ' + l.token } })).json();
  assert.equal(me.user.stats.look.av, 'photo');
  assert.equal(me.user.stats.look.photo, photo);
  // 다른 auth 요청은 여전히 작은 크기만
  const big = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'x'.repeat(9000), password: 'y' }) });
  assert.equal(big.ok, false);
});

test('홀덤 방 /r/코드 → /holdem/r/코드 (?watch=1 그대로) · 섯다 방은 그대로', async () => {
  const { io: connect } = require('socket.io-client');
  const s = connect(base, { transports: ['websocket'], forceNew: true });
  const call = (e, d) => new Promise((res) => s.emit(e, d, res));
  try {
    const h = await call('room:create', { name: '지훈이', settings: { game: 'holdem', sb: 50, bb: 100, startChips: 5000 } });
    assert.equal(h.ok, true, h.message);
    const r1 = await fetch(`${base}/r/${h.code}?watch=1`, { redirect: 'manual' });
    assert.equal(r1.status, 302);
    assert.equal(r1.headers.get('location'), `/holdem/r/${h.code}?watch=1`);
    const r2 = await fetch(`${base}/holdem/r/${h.code}`);
    const html = await r2.text();
    assert.match(html, /data-app="holdem"/);
    assert.match(html, new RegExp(`og:url" content="[^"]*/holdem/r/${h.code}"`));
    const sd = await call('room:create', { name: '민수', settings: { game: 'seotda', cards: 3 } });
    assert.equal(sd.ok, true, sd.message);
    const r3 = await fetch(`${base}/r/${sd.code}`, { redirect: 'manual' });
    assert.equal(r3.status, 200);
  } finally { s.close(); }
});
