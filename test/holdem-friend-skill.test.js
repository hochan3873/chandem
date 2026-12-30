'use strict';
// 친구 방('방 만들기') 판은 '친구 방 실력'(p.fst)에만 쌓인다 — 티어 · 시즌 순위와 따로 (로그인한 사람만 · 사람이 둘 이상인 판만)
// · 12/09 밤 사장님 "왜 친구들하고 게임방 만들어서 하는 게 이번 시즌 순위로 나와" (오후 223f548 에선 같은 지표에 쌓았음)
// · 칩 장부: 게임 중에 나갔다 다시 들어와도 친 판 수가 이어진다 — 사장님 12/09 ("친구들끼리 계속 게임하는데 왜 순위나 그런 거에 집계가 안 돼")
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server/index');
const { Room, sanitizeSettings } = require('../server/room');

async function boot() {
  const srv = createServer({ port: 0, pace: 0.05, limits: { guestRooms: true, approval: false, createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  const { io: connect } = require('socket.io-client');
  const socks = [];
  const mk = () => { const s = connect(base, { transports: ['websocket'], forceNew: true }); s.call = (e, d) => new Promise((r) => s.emit(e, d, r)); socks.push(s); return s; };
  const signup = async (u) => (await (await fetch(base + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ realName: '시험이름', username: u, password: 'secret12', nickname: u.slice(-6) }) })).json());
  const me = async (token) => (await (await fetch(base + '/api/holdem/me', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: '{}' })).json());
  const close = async () => { for (const r of srv.rooms.values()) { try { r.clearAllTimers(); } catch {} } socks.forEach((s) => s.close()); await srv.close(); };
  return { srv, mk, signup, me, close };
}
const waitFor = async (fn, ms = 4000) => { const t0 = Date.now(); while (!fn() && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 20)); return fn(); };
function foldOut(room) {
  const h = room.hand;
  let g = 0;
  while (h && !h.finished && g++ < 30) room.act(h.currentId, { type: 'fold' });
}
const handsOf = (srv, userId) => { const p = srv.pro.profileOf('u:' + userId); return p && p.fst ? p.fst.hands : 0; }; // 친구 방 실력
const rankHandsOf = (srv, userId) => { const p = srv.pro.profileOf('u:' + userId); return p ? p.st.hands + (p.season && p.season.st ? p.season.st.hands : 0) : 0; }; // 티어 · 시즌

test('친구 방(실제 돈) 한 판: 로그인한 두 사람 모두 친구 방 실력에 쌓이고 · 티어 · 시즌 순위엔 안 들어간다', async () => {
  const t = await boot();
  try {
    const a = await t.signup('fskill01'); const b = await t.signup('fskill02');
    assert.equal(a.ok, true, a.message); assert.equal(b.ok, true, b.message);
    const cr = await t.mk().call('room:create', { auth: a.token, settings: { startChips: 20000, sb: 100, bb: 200 } });
    assert.equal(cr.ok, true, cr.message);
    const j = await t.mk().call('room:join', { auth: b.token, code: cr.code });
    assert.equal(j.ok, true, j.message);
    const room = t.srv.rooms.get(cr.code);
    room.players.forEach((p) => { p.ready = true; });
    room.start(room.hostId);
    assert.equal(room.phase, 'playing');
    const [A, B] = [room.get(cr.playerId), room.get(j.playerId)];
    assert.ok(A.userId && B.userId);
    assert.equal(handsOf(t.srv, A.userId), 0);
    foldOut(room);
    assert.ok(await waitFor(() => handsOf(t.srv, A.userId) >= 1 && handsOf(t.srv, B.userId) >= 1), '두 사람 모두 기록돼야 함');
    // 티어 · 시즌 순위 쪽은 그대로 0판
    assert.equal(rankHandsOf(t.srv, A.userId), 0, '티어 · 시즌엔 안 쌓임');
    assert.equal(rankHandsOf(t.srv, B.userId), 0);
    // 내 정보: 친구 방 실력은 friend 로 따로 보인다
    const m = await t.me(a.token);
    assert.equal(m.ok, true, m.message);
    assert.equal(m.me.stats.hands, 0, '연습 테이블 분석은 0판');
    assert.ok(m.me.friend && m.me.friend.stats.hands >= 1, `친구 방 분석 판 수 ${m.me.friend && m.me.friend.stats.hands}`);
    assert.equal(m.me.season.hands, 0, '시즌 판 수 0');
  } finally { await t.close(); }
});

test('친구 방(게임머니): 손님은 계정이 없어 빼고 · 혼자 AI 상대로 친 판은 안 셈', async () => {
  const t = await boot();
  try {
    const a = await t.signup('fskill03'); const c = await t.signup('fskill04');
    // 로그인한 사람 + 손님
    const cr = await t.mk().call('room:create', { auth: a.token, settings: { sb: 10, bb: 20 } });
    assert.equal(cr.ok, true, cr.message);
    const g = await t.mk().call('room:join', { name: '지훈이', code: cr.code });
    assert.equal(g.ok, true, g.message);
    const room = t.srv.rooms.get(cr.code);
    room.players.forEach((p) => { p.ready = true; });
    room.start(room.hostId);
    const A = room.get(cr.playerId);
    foldOut(room);
    assert.ok(await waitFor(() => handsOf(t.srv, A.userId) >= 1), '로그인한 사람은 기록');
    assert.equal(room.get(g.playerId).userId || null, null);

    // 혼자 + AI: 사람이 하나뿐인 판은 실력 점수에 안 넣는다 (혼자 AI 상대로 점수 쌓기 막기)
    const cr2 = await t.mk().call('room:create', { auth: c.token, settings: { sb: 10, bb: 20 } });
    assert.equal(cr2.ok, true, cr2.message);
    const room2 = t.srv.rooms.get(cr2.code);
    room2.addBot(room2.hostId);
    room2.players.forEach((p) => { p.ready = true; });
    room2.start(room2.hostId);
    const C = room2.get(cr2.playerId);
    foldOut(room2);
    assert.ok(await waitFor(() => room2.lastResult && room2.lastResult.handNo >= 1), '판이 끝나야 함');
    assert.equal(handsOf(t.srv, C.userId), 0);
  } finally { await t.close(); }
});

test('칩 장부: 게임 중에 나갔다 다시 들어와도 친 판 수(참여율)가 이어진다 (0판으로 보이던 문제)', () => {
  let T = 1_000_000;
  const room = new Room({ code: 'RSKEEP', settings: sanitizeSettings({ sb: 10, bb: 20, startChips: 1000, maxPlayers: 9 }), now: () => T, pace: 0.001 });
  const ps = [];
  for (let i = 0; i < 3; i++) { const { player } = room.join({ name: 'P' + i, ip: '1.1.1.1' }); room.connect(player.id); player.ready = true; ps.push(player); }
  room.hostId = ps[0].id;
  room.start(ps[0].id);
  foldOut(room);
  room.finishReveal();
  const B = ps[1];
  const hands = B.rs && B.rs.hands;
  assert.ok(hands >= 1, '한 판 쳤으면 판 수가 있어야 함');
  room.leave(B.id);
  const gone = room.historyView().ledger.find((x) => x.name === 'P1' && x.left);
  assert.ok(gone, '나간 사람 줄');
  assert.equal(gone.rs && gone.rs.hands, hands, '나간 사람 줄에도 판 수');
  const { player } = room.join({ name: 'P1', ip: '1.1.1.1' });
  assert.equal(player.rs && player.rs.hands, hands, '다시 들어오면 판 수 이어받음');
  const back = room.historyView().ledger.find((x) => x.id === player.id);
  assert.equal(back.rs.hands, hands);
  room.clearAllTimers();
});
