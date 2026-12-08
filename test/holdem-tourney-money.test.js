'use strict';
// 실제 돈 토너먼트 (참가비 · 하루 한도 · 상금 나누기 · 기록) + 칩을 다 잃으면 자동 관전 → 관전석에서 바로 돌아오기 — 사장님 12/08
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server/index');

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
async function tourney(t, us, settings) {
  const cr = await t.mk().call('room:create', { auth: us[0].token, settings });
  assert.equal(cr.ok, true, cr.message);
  const ids = [cr.playerId];
  for (const u of us.slice(1)) { const j = await t.mk().call('room:join', { auth: u.token, code: cr.code }); assert.equal(j.ok, true, j.message); ids.push(j.playerId); }
  const room = t.srv.rooms.get(cr.code);
  room.players.forEach((p) => { p.ready = true; });
  return { room, P: (i) => room.get(ids[i]) };
}
/** 이 사람 칩을 0으로 → 지금 판은 끝난 것으로 하고 다음 판 */
function bust(room, p) { p.stack = 0; if (room.hand) room.hand.finished = true; room.startHand(); }
const WT = { mode: 'tournament', money: 'won', buyWon: 10000, levelMinutes: 5, reentryLevels: 3, rebuyMax: 2, payout: '70/30' };

test('실제 돈 토너먼트: 참가비 = 1인 금액이 하루 한도에서 빠지고, 탈락하면 자동 관전 → 관전석에서 바로 다시 참가 · 끝나면 상금을 나눠 한도·기록에 남는다', async () => {
  const t = await boot();
  try {
    const [a, b, c] = await users(t, ['tmoney01', 'tmoney02', 'tmoney03']);
    const { room, P } = await tourney(t, [a, b, c], WT);
    const used = (u) => t.srv.wonDaily.used(u.user.id);
    room.start(room.hostId);
    assert.equal(room.phase, 'playing');
    assert.deepEqual([used(a), used(b), used(c)], [10000, 10000, 10000], '참가비 1만 원씩 하루 한도에서 빠짐');
    assert.equal(room.feeWon(), 10000);
    assert.equal(room.potWon(), 30000);
    assert.equal(room.tourney.ledger[c.user.id].paid, 10000);

    // 탈락 → 자동 관전 (자리 비움) → 관전석에서 '다시 참가'
    const C = P(2);
    const seatC = C.seat;
    bust(room, C);
    assert.equal(C.role, 'spectator');
    assert.equal(C.seat, null);
    assert.equal(C.autoSpec, true);
    assert.equal(C.lastSeat, seatC);
    const cb = room.viewFor(C.id).me.comeBack;
    assert.equal(cb.kind, 'reenter');
    assert.deepEqual([cb.fee, cb.chips, cb.left, cb.why], [10000, 10000, 2, undefined]);
    room.comeBack(C.id);
    assert.equal(C.role, 'player');
    assert.equal(C.seat, seatC, '원래 자리로');
    assert.deepEqual([C.stack, C.rebuys], [10000, 1]);
    assert.equal(used(c), 20000, '다시 참가비도 하루 한도에서 빠짐');
    assert.equal(room.tourney.ledger[c.user.id].paid, 20000);
    assert.equal(room.potWon(), 40000);
    assert.equal(room.comeBackInfo(C), null);

    // C 또 탈락 → B 탈락 → A 우승: 상금 4만 원을 70/30
    bust(room, C);
    assert.equal(C.role, 'spectator');
    const B = P(1);
    bust(room, B);
    assert.equal(room.phase, 'lobby');
    const res = room.tourney.result;
    assert.deepEqual(res.ranking.map((r) => r.id), [P(0).id, B.id, C.id]);
    assert.deepEqual(res.ranking.map((r) => [r.paid, r.won]), [[10000, 28000], [10000, 12000], [20000, 0]]);
    assert.equal(res.ranking[2].rebuys, 1);
    assert.deepEqual([res.money.fee, res.money.pool, res.money.payout], [10000, 40000, '70/30']);
    assert.deepEqual([used(a), used(b), used(c)], [-18000, -2000, 20000], '하루 한도 = 순손실: 딴 사람은 그만큼 한도가 늘고, 잃은 사람은 낸 만큼 빠짐');
    assert.equal(B.role, 'player', '끝나면 자동 관전했던 사람은 다시 자리로');
    assert.equal(C.role, 'player');

    // 내 실제 돈 기록 · 토너먼트 기록
    const ha = await t.api('/api/holdem/won-history', a.token);
    assert.deepEqual([ha.recent[0].kind, ha.recent[0].place, ha.recent[0].in, ha.recent[0].out], ['tourney', 1, 10000, 28000]);
    const hc = await t.api('/api/holdem/won-history', c.token);
    assert.deepEqual([hc.recent[0].kind, hc.recent[0].place, hc.recent[0].in, hc.recent[0].out], ['tourney', 3, 20000, 0]);
    const th = await t.api('/api/holdem/tourney-history', a.token);
    assert.equal(th.recent[0].money.pool, 40000);
    const me = th.ranking.find((x) => x.me);
    assert.deepEqual([me.paid, me.won, me.net, me.wins], [10000, 28000, 18000, 1]);
  } finally { await t.close(); }
});

test('실제 돈 토너먼트도 하루 한도(일반 게임과 합쳐 5만 원) 안에서만: 남은 한도가 참가비보다 적으면 시작할 때 관전 · 다시 참가도 막힘 · 한도가 생기면 늦은 참가', async () => {
  const t = await boot();
  try {
    const [a, b, c, d] = await users(t, ['tlimit01', 'tlimit02', 'tlimit03', 'tlimit04']);
    const { room, P } = await tourney(t, [a, b, c, d], WT);
    const used = (u) => t.srv.wonDaily.used(u.user.id);
    t.srv.wonDaily.set(c.user.id, 45000); // 일반 게임에서 이미 4만 5천 원 잃음 → 남은 한도 5천 원
    room.start(room.hostId);
    const C = P(2);
    assert.equal(room.phase, 'playing');
    assert.equal(C.role, 'spectator', '참가비(1만 원)보다 한도가 적으면 관전');
    assert.equal(room.tourney.ledger[c.user.id], undefined);
    assert.equal(used(c), 45000);
    assert.equal(room.tourney.entrants, 3);
    assert.equal(room.comeBackInfo(C), null);
    assert.throws(() => room.setRole(C.id, false), /오늘 남은 한도/);

    // 탈락한 B: 그사이 다른 방에서 잃어 한도가 모자라면 다시 참가도 막힘
    const B = P(1);
    bust(room, B);
    assert.equal(B.role, 'spectator');
    t.srv.wonDaily.set(b.user.id, 45000);
    assert.match(room.comeBackInfo(B).why, /오늘 남은 한도/);
    assert.throws(() => room.comeBack(B.id), /오늘 남은 한도/);
    assert.equal(B.role, 'spectator');

    // 한도가 다시 생기면(내일 등) 늦은 참가
    t.srv.wonDaily.set(c.user.id, 0);
    room.setRole(C.id, false);
    assert.equal(C.role, 'player');
    assert.equal(C.stack, 10000);
    assert.equal(used(c), 10000);
    assert.equal(room.tourney.ledger[c.user.id].paid, 10000);
    assert.equal(room.tourney.entrants, 4);
  } finally { await t.close(); }
});

test('토너먼트를 도중에 끝내면 낸 참가비를 하루 한도에 돌려주고 기록은 안 남김 · 늦은 참가 시간이 지나면 탈락해도 관전만 · 게임머니 토너먼트는 돈과 무관', async () => {
  const t = await boot();
  try {
    const [a, b, c, d, e] = await users(t, ['tearly01', 'tearly02', 'tearly03', 'tearly04', 'tearly05']);
    const used = (u) => t.srv.wonDaily.used(u.user.id);
    const { room, P } = await tourney(t, [a, b, c], WT);
    room.start(room.hostId);
    room.tourney.level = 3; // 늦은 참가(다시 참가) 시간 끝
    const C = P(2);
    bust(room, C);
    assert.equal(C.role, 'spectator');
    assert.equal(room.comeBackInfo(C), null, '다시 참가 시간이 지나면 버튼 없음');
    assert.throws(() => room.setRole(C.id, false), /늦은 참가 시간이 지나서/);
    room.hand.finished = true;
    room.endGame(room.hostId);
    assert.equal(room.phase, 'lobby');
    assert.deepEqual([used(a), used(b), used(c)], [0, 0, 0], '도중에 끝내면 참가비를 돌려줌');
    assert.equal((await t.api('/api/holdem/won-history', a.token)).total.n, 0);
    assert.equal(C.role, 'player');

    // 게임머니 토너먼트: 한도·기록과 무관
    const g = await tourney(t, [d, e], { mode: 'tournament', levelMinutes: 5 });
    g.room.start(g.room.hostId);
    assert.equal(g.room.wonPerChip(), 0);
    assert.equal(g.room.potWon(), 0);
    assert.deepEqual(g.room.tourney.ledger, {});
    assert.deepEqual([used(d), used(e)], [0, 0]);
    bust(g.room, g.P(1));
    assert.equal(g.room.phase, 'lobby');
    assert.equal(g.room.tourney.result.money, undefined);
    assert.equal((await t.api('/api/holdem/won-history', d.token)).total.n, 0);
  } finally { await t.close(); }
});
