'use strict';
// 친구 기록: '방 만들기' 일반 게임이 끝날 때마다 정산표를 남기고, 토너먼트 기록과 합쳐 친구 순위(실제 돈 합계 · 승률 · 우승)를 보여 준다 — 사장님 12/08
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server/index');
const { createCashHistory, friendBoard } = require('../server/cash-history');

async function boot() {
  const srv = createServer({ port: 0, pace: 0.05, limits: { createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  const { io: connect } = require('socket.io-client');
  const socks = [];
  const mk = () => { const s = connect(base, { transports: ['websocket'], forceNew: true }); s.call = (e, d) => new Promise((r) => s.emit(e, d, r)); socks.push(s); return s; };
  const signup = async (u) => (await (await fetch(base + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret12', nickname: u.slice(-6) }) })).json());
  const api = async (path, token) => (await fetch(base + path, { headers: token ? { authorization: 'Bearer ' + token } : {} })).json();
  const close = async () => { for (const r of srv.rooms.values()) { try { r.clearAllTimers(); } catch {} } socks.forEach((s) => s.close()); await srv.close(); };
  return { srv, mk, signup, api, close };
}
async function users(t, names) {
  const out = [];
  for (const n of names) { const u = await t.signup(n); assert.equal(u.ok, true, u.message); out.push(u); }
  return out;
}
async function makeRoom(t, us, settings) {
  const cr = await t.mk().call('room:create', { auth: us[0].token, settings });
  assert.equal(cr.ok, true, cr.message);
  const ids = [cr.playerId];
  for (const u of us.slice(1)) { const j = await t.mk().call('room:join', { auth: u.token, code: cr.code }); assert.equal(j.ok, true, j.message); ids.push(j.playerId); }
  const room = t.srv.rooms.get(cr.code);
  room.players.forEach((p) => { p.ready = true; });
  return { room, P: (i) => room.get(ids[i]) };
}
const CASH = { money: 'won', buyWon: 20000, sb: 100, bb: 200 };

test('친구 일반 게임: 게임 끝내기 → 친구 순위(실제 돈 합계 · 승률)와 지난 게임 정산표가 남고, 같이 한 사람만 본다', async () => {
  const t = await boot();
  try {
    const [a, b, c, d] = await users(t, ['fcash01', 'fcash02', 'fcash03', 'fcash04']);
    const { room, P } = await makeRoom(t, [a, b, c], CASH);
    room.start(room.hostId);
    assert.equal(room.phase, 'playing');
    const buy = P(0).totalBuyIn;
    assert.ok(buy > 0);
    P(0).stack = buy + 5000; P(1).stack = buy - 5000; P(2).stack = buy; // A +5천 · B −5천 · C 본전
    room.hand.finished = true;
    room.endGame(room.hostId);
    assert.equal(room.phase, 'lobby');

    const fa = await t.api('/api/holdem/friends', a.token);
    assert.equal(fa.login, true);
    assert.equal(fa.count, 1);
    assert.deepEqual(fa.ranking.map((r) => [r.name, r.net, r.cash.n, r.cash.wins, r.cash.rate]), [['cash01', 5000, 1, 1, 100], ['cash03', 0, 1, 0, 0], ['cash02', -5000, 1, 0, 0]]);
    assert.equal(fa.ranking[0].me, true);
    assert.equal(fa.ranking[1].me, false);
    const g = fa.recent[0];
    assert.deepEqual(g.rows.map((r) => [r.name, r.in, r.out, r.netWon, r.me]), [['cash01', buy, buy + 5000, 5000, true], ['cash03', buy, buy, 0, false], ['cash02', buy, buy - 5000, -5000, false]]);
    assert.deepEqual(g.transfers, [{ from: 'cash02', to: 'cash01', chips: 5000 }]);
    assert.equal(g.rate, 1);
    assert.ok(g.hands >= 1);
    assert.equal(g.mine, true, 'A가 만든 방');
    assert.equal(JSON.stringify(fa).includes(a.user.id), false, '아이디는 화면에 안 보냄');

    const fb = await t.api('/api/holdem/friends', b.token);
    assert.equal(fb.ranking.find((r) => r.me).net, -5000);
    assert.equal(fb.recent[0].mine, false);
    // 같이 안 한 사람은 못 봄 · 로그인 안 하면 없음
    const fd = await t.api('/api/holdem/friends', d.token);
    assert.deepEqual([fd.count, fd.ranking.length], [0, 0]);
    assert.equal((await t.api('/api/holdem/friends')).login, false);
  } finally { await t.close(); }
});

test('친구 기록: \'게임 끝내기\' 없이 모두 나가서 방이 닫혀도 남고, 친구 순위는 토너먼트(상금 − 참가비 · 우승)와 합쳐진다', async () => {
  const t = await boot();
  try {
    const [a, b] = await users(t, ['fmix01', 'fmix02']);
    const { room, P } = await makeRoom(t, [a, b], CASH);
    room.start(room.hostId);
    const buy = P(0).totalBuyIn;
    P(0).stack = buy + 3000; P(1).stack = buy - 3000;
    room.hand.finished = true;
    const [idA, idB] = [P(0).id, P(1).id];
    room.leave(idB);
    room.leave(idA);
    room.cashOutAll(); // 비어 있는 방을 정리할 때
    let f = await t.api('/api/holdem/friends', a.token);
    assert.equal(f.count, 1);
    assert.deepEqual(f.ranking.map((r) => [r.name, r.net]), [['fmix01', 3000], ['fmix02', -3000]]);
    assert.deepEqual(f.recent[0].rows.map((r) => r.left), [true, true]);

    // 실제 돈 토너먼트: A 우승
    const tr = await makeRoom(t, [a, b], { mode: 'tournament', money: 'won', buyWon: 10000, levelMinutes: 5, payout: '100' });
    tr.room.start(tr.room.hostId);
    tr.P(1).stack = 0; tr.room.hand.finished = true; tr.room.startHand();
    assert.equal(tr.room.phase, 'lobby');
    f = await t.api('/api/holdem/friends', a.token);
    const me = f.ranking.find((r) => r.me);
    assert.deepEqual([me.tourney.n, me.tourney.wins, me.tourney.paid, me.tourney.won], [1, 1, 10000, 20000]);
    assert.equal(me.net, 3000 + 10000, '일반 게임 +3천 + 토너먼트 +1만');
    assert.equal(me.cash.n, 1);
    const other = f.ranking.find((r) => !r.me);
    assert.equal(other.net, -3000 - 10000);
    assert.equal(f.count, 1, '지난 일반 게임 목록엔 토너먼트가 안 들어감');
  } finally { await t.close(); }
});

test('친구 기록 저장소: 사람이 둘 이상 · 판을 했을 때만 · 게임머니 게임은 승률만 (돈 합계엔 안 들어감)', () => {
  const h = createCashHistory({ now: () => 1000 });
  const row = (name, uid, inn, out) => ({ name, uid, in: inn, out });
  assert.equal(h.record({ code: 'A', at: 1, rate: 1, rows: [row('가', 'u1', 100, 200)] }), null, '혼자면 안 남김');
  assert.equal(h.record({ code: 'A', at: 2, rate: 1, rows: [row('가', 'u1', 100, 100), row('나', 'u2', 100, 100)] }), null, '아무도 안 따고 안 잃음');
  assert.ok(h.record({ code: 'A', at: 3, rate: 1, rows: [row('가', 'u1', 100, 150), row('나', 'u2', 100, 50)] }));
  assert.equal(h.record({ code: 'A', at: 3, rate: 1, rows: [row('가', 'u1', 100, 150), row('나', 'u2', 100, 50)] }), null, '같은 게임 두 번 안 남김');
  assert.ok(h.record({ code: 'B', at: 4, rate: 0, rows: [row('가', 'u1', 1000, 0), row('나', 'u2', 1000, 2000)] })); // 게임머니
  const s = h.stats('u1');
  assert.deepEqual([s.get('u:u1').n, s.get('u:u1').wins, s.get('u:u1').net, s.get('u:u1').money], [2, 1, 50, 1]);
  assert.deepEqual([s.get('u:u2').n, s.get('u:u2').wins, s.get('u:u2').net], [2, 1, -50]);
  const board = friendBoard(s, new Map());
  assert.deepEqual(board.map((r) => [r.name, r.net, r.cash.rate]), [['가', 50, 50], ['나', -50, 50]]);
  assert.equal(h.stats('u9').size, 0, '같이 안 한 사람');
});
