'use strict';
// 온라인 테이블 (12/29) — 초대받은 사람끼리 앉고 AI 는 빈자리만 · 칩은 지갑에서 나가 일어나면 돌아옴
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server/index');
const { io: connect } = require('socket.io-client');

let n = 0;
async function setup(fn) {
  const srv = createServer({ port: 0, pace: 1, limits: { guestRooms: true, approval: false, createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  const socks = [];
  const mk = (dev) => { const s = connect(base, { transports: ['websocket'], forceNew: true, auth: { dev } }); s.call = (e, d) => new Promise((r) => s.emit(e, d, r)); s.on('state', (v) => { s.view = v; }); socks.push(s); return s; };
  const post = async (path, token, body) => (await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body || {}) })).json();
  // 가입 + 지갑 · invited 면 친구 방에서 한 판 친 사람으로
  const person = async (invited = true) => {
    const u = 'onl' + String(++n).padStart(4, '0');
    const r = await post('/api/auth/signup', null, { realName: '시험이름', username: u, password: 'secret12', nickname: '온' + u.slice(3) });
    assert.ok(r.token, JSON.stringify(r));
    await post('/api/holdem/me', r.token);
    const key = 'u:' + r.user.id;
    const prof = srv.pro.profile({ user: r.user }).p;
    prof.wallet = 100000;
    if (invited) prof.fst.hands = 1;
    const s = mk('devdevdevdev' + u);
    return { u, key, prof, token: r.token, s, sit: (o) => s.call('room:online', { auth: r.token, table: 'town', buyIn: 5000, ...o }) };
  };
  try { await fn({ srv, person, mk, base, post }); } finally { socks.forEach((s) => s.close()); await srv.close(); }
}
const bots = (r) => r.seated.filter((p) => p.isBot && !p.leaving).length;

test('온라인: 앉으면 지갑에서 나가고 · 둘째 사람은 같은 테이블 · AI 는 비켜 줌 · 일어나면 돌아옴', () => setup(async ({ srv, person, base }) => {
  const a = await person(); const b = await person();
  const ja = await a.sit();
  assert.equal(ja.ok, true, ja.message);
  const room = srv.rooms.get(ja.code);
  assert.equal(a.prof.wallet, 95000);
  assert.equal(room.settings.startChips, 10000);
  assert.equal(bots(room), 3, '두 자리는 비워 둠');
  const hs = room.hand.seats.find((s) => s.id === ja.playerId);
  assert.equal(hs.stack + hs.contributed, 5000);
  const jb = await b.sit({ buyIn: 8000 });
  assert.equal(jb.code, ja.code, '사람 있는 테이블로');
  assert.equal(b.prof.wallet, 92000);
  assert.equal(room.get(jb.playerId).stack, 8000, '먼저 온 사람 금액과 상관없이 내가 낸 만큼');
  room.onlineChurn();
  assert.equal(bots(room), 2);
  // 방장은 없음 · 방장 기능은 막힘
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(a.s.view.room.online, 'town'); assert.equal(a.s.view.me.isHost, false); assert.equal(a.s.view.room.hostId, null);
  for (const ev of ['host:end', 'host:bot', 'lobby:settings', 'game:lens', 'game:addon', 'lobby:role']) assert.equal((await a.s.call(ev, { id: jb.playerId })).ok, false, ev);
  assert.equal((await a.s.call('host:kick')).ok, false, '내용 없이 불러도 막힘');
  // 친구 방 목록에 안 나오고 · 코드로는 못 들어옴
  assert.equal((await (await fetch(base + '/api/rooms')).json()).rooms.length, 0);
  const c = await person();
  assert.equal((await c.s.call('room:join', { auth: c.token, code: ja.code })).ok, false);
  // 다시 앉기(새 창)는 칩을 또 안 냄
  const again = await b.sit();
  assert.equal(again.playerId, jb.playerId); assert.equal(b.prof.wallet, 92000);
  assert.equal((await b.s.call('room:leave', {})).ok, true);
  assert.equal(b.prof.wallet, 100000);
  assert.equal((await b.s.call('room:leave', {})).ok, true);
  assert.equal(b.prof.wallet, 100000, '두 번 눌러도 한 번만');
  const left = room.get(ja.playerId).stack;
  await a.s.call('room:leave', {});
  assert.equal(a.prof.wallet, 95000 + left);
  assert.equal(srv.rooms.has(ja.code), false, '아무도 없으면 닫힘');
}));

test('온라인: 손님 · 초대 안 받은 사람 · 칩 모자란 사람은 못 앉고 칩도 안 나감 · 같은 기기는 다른 테이블', () => setup(async ({ srv, person, mk }) => {
  const g = mk('devdevdevdevguest');
  assert.match((await g.call('room:online', { table: 'town', name: '손님이' })).message, /로그인/);
  const x = await person(false);
  assert.match((await x.sit()).message, /초대/); assert.equal(x.prof.wallet, 100000);
  const a = await person(); a.prof.wallet = 300;
  assert.match((await a.sit()).message, /모자라/); assert.equal(a.prof.wallet, 300);
  assert.equal((await a.sit({ table: 'high' })).ok, false, '온라인이 아닌 테이블');
  assert.equal(srv.rooms.size, 0);
  a.prof.wallet = 50000;
  const ja = await a.sit();
  const b = await person(); b.s.close(); b.s = mk('devdevdevdev' + a.u);
  const jb = await b.s.call('room:online', { auth: b.token, table: 'town', buyIn: 5000 });
  assert.equal(jb.ok, true, jb.message); assert.notEqual(jb.code, ja.code);
}));

test('온라인: 리바인은 내 지갑에서 · 적용 전에 나가면 돌려받음', () => setup(async ({ srv, person }) => {
  const a = await person(); const j = await a.sit();
  const room = srv.rooms.get(j.code); const p = room.get(j.playerId);
  p.stack = 1000; const hs = room.hand.seatOf(p.id); hs.stack = 1000; hs.contributed = 0;
  const r = await a.s.call('game:rebuy', {});
  assert.equal(r.ok, true, r.message); assert.equal(a.prof.wallet, 90000);
  await a.s.call('room:leave', {});
  assert.equal(a.prof.wallet, 96000);
}));

test('온라인: 칩을 너무 많이 넘긴 두 사람은 오늘 같이 못 앉음 · 나중에 앉은 사람이 칩 갖고 일어남', () => setup(async ({ srv, person }) => {
  const a = await person(); const b = await person(); const c = await person();
  const ja = await a.sit(); const jb = await b.sit(); const room = srv.rooms.get(ja.code);
  assert.equal(jb.code, ja.code);
  srv.pro.noteFlow([{ key: a.key, delta: -30000 }, { key: b.key, delta: 20000 }, { key: null, delta: 10000 }]);
  assert.equal(srv.pro.pairBlocked(a.key, b.key), false);
  srv.pro.noteFlow([{ key: b.key, delta: -5000 }, { key: a.key, delta: 5000 }]);
  srv.pro.noteFlow([{ key: a.key, delta: -25000 }, { key: b.key, delta: 25000 }]);
  assert.equal(srv.pro.pairBlocked(b.key, a.key), true, '20000 - 5000 + 25000');
  let note = ''; b.s.on('kicked', (m) => { note = m.message; });
  room.kickAway(); room.onChange(room);
  assert.equal(b.prof.wallet, 100000);
  await new Promise((r) => setTimeout(r, 150));
  assert.match(note, /내일/);
  assert.notEqual((await b.sit()).code, ja.code);
  assert.equal((await c.sit()).ok, true);
}));

test('온라인: 오래 비우거나 칩 없이 2분이면 일어남 · 한 판이 기록되고 친구 순위엔 안 들어감 · 다시 켜도 이어짐', () => setup(async ({ srv, person }) => {
  const a = await person(); const b = await person();
  const ja = await a.sit(); const jb = await b.sit(); const room = srv.rooms.get(ja.code);
  const p = room.get(jb.playerId);
  p.sittingOut = true; p.awaySince = Date.now() - 6 * 60 * 1000;
  room.kickAway();
  assert.equal(room.get(jb.playerId), undefined); assert.equal(b.prof.wallet, 100000);
  const recs = []; const old = room.onRecord; room.onRecord = (r) => { recs.push(r); old(r); };
  const before = a.prof.st.hands;
  room.hand.forceFold(ja.playerId);
  for (const s of room.hand.seats.slice(1)) room.hand.forceFold(s.id);
  if (!room.hand.finished) room.hand.forceFold(room.hand.seats[0].id);
  room.syncStacks(); room.afterHandChange();
  assert.equal(a.prof.st.hands, before + 1); assert.equal(recs.length && recs[0].practice, true);
  const { Room } = require('../server/room');
  const back = Room.restore(JSON.parse(JSON.stringify(room.serialize())));
  assert.equal(back.online, 'town'); assert.equal(back.get(ja.playerId).wal.key, a.key); assert.equal(back.wallet.online, true);
  const q = room.get(ja.playerId); q.stack = 0; q.brokeSince = Date.now() - 3 * 60 * 1000;
  room.kickAway();
  assert.equal(room.get(ja.playerId), undefined);
}));
