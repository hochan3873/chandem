'use strict';
// 하루 칩 한도 (12/28): 친구 방 일반 게임에서 하루에 잃을 수 있는 칩 · 칩으로만 세고 돈 이야기는 없음
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server/index');
const { createChipDaily, DEFAULT } = require('../server/chip-daily');

const memKv = () => { const m = new Map(); return { m, get: async (k) => (m.has(k) ? JSON.parse(JSON.stringify(m.get(k))) : null), set: async (k, v) => { m.set(k, JSON.parse(JSON.stringify(v))); } }; };
async function boot() {
  const srv = createServer({ port: 0, pace: 0.05, limits: { guestRooms: true, approval: false, createGapMs: 0, roomsPerIp: 1000 } });
  const base = `http://127.0.0.1:${await srv.listen()}`;
  const { io: connect } = require('socket.io-client');
  const socks = [];
  const mk = () => { const s = connect(base, { transports: ['websocket'], forceNew: true }); s.call = (e, d) => new Promise((r) => s.emit(e, d, r)); socks.push(s); return s; };
  const J = { 'content-type': 'application/json' };
  const signup = async (u) => (await fetch(base + '/api/auth/signup', { method: 'POST', headers: J, body: JSON.stringify({ realName: '시험이름', username: u, password: 'secret12', nickname: u.slice(1) }) })).json();
  const api = async (path, token, body) => (await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { ...J, ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined })).json();
  const close = async () => { for (const r of srv.rooms.values()) { try { r.clearAllTimers(); } catch {} } socks.forEach((s) => s.close()); await srv.close(); };
  const room = async (us, settings) => {
    const cr = await mk().call('room:create', { auth: us[0].token, settings });
    assert.equal(cr.ok, true, cr.message);
    const ids = [cr.playerId];
    for (const u of us.slice(1)) { const j = await mk().call('room:join', { auth: u.token, code: cr.code }); assert.equal(j.ok, true, j.message); ids.push(j.playerId); }
    const r = srv.rooms.get(cr.code);
    r.players.forEach((p) => { p.ready = true; });
    return { room: r, P: (i) => r.get(ids[i]), ids };
  };
  return { srv, mk, signup, api, room, close };
}
async function users(t, names) { const out = []; for (const n of names) { const u = await t.signup(n); assert.equal(u.ok, true, u.message); out.push(u); } return out; }
const CASH = { startChips: 10000, sb: 50, bb: 100, rebuyEnabled: true, rebuyAmount: 10000, rebuyMax: 9 };
const usedOf = (t, u) => t.srv.chipDaily.used({ uid: u.user.id });

test('장부: 잃은 만큼만 세고, 같은 게임을 여러 번 적어도 그대로 · 같은 기기는 한도를 같이 쓰고 · 밤 12시에 0', () => {
  let now = Date.UTC(2026, 11, 28, 14, 0); // 한국 23시
  const c = createChipDaily({ kv: memKv(), now: () => now });
  assert.equal(DEFAULT, 30000);
  for (let i = 0; i < 3; i++) c.setGame('g1', [{ uid: 'a', dev: 'dev-aaaa-aaaa-aaaa', id: 'p1', in: 10000, out: 4000 }]);
  assert.equal(c.used({ uid: 'a' }), 6000);
  assert.equal(c.used({ uid: 'b', dev: 'dev-aaaa-aaaa-aaaa' }), 6000, '같은 기기 다른 아이디');
  assert.equal(c.used({ uid: 'b', dev: 'dev-bbbb-bbbb-bbbb' }), 0);
  now += 2 * 3600e3; // 다음 날 1시
  assert.equal(c.used({ uid: 'a' }), 0);
});

test('장부: 서버를 다시 켜도 남고, 기기 번호 · 주소는 그대로 저장하지 않음', async () => {
  const kv = memKv();
  const now = () => Date.UTC(2026, 11, 28, 3, 0);
  const c = createChipDaily({ kv, now });
  await c.ready;
  c.setGame('g1', [{ uid: 'a', dev: 'dev-secret-1234567', id: 'p1', in: 10000, out: 0 }]);
  await c.setLimit({ all: 50000, mine: 90000 });
  await c.flush();
  assert.equal(JSON.stringify([...kv.m.values()]).includes('dev-secret-1234567'), false);
  const d = createChipDaily({ kv, now });
  await d.ready;
  assert.equal(d.used({ uid: 'a' }), 10000);
  assert.deepEqual([d.capFor(false), d.capFor(true)], [50000, 90000]);
});

test('방: 시작 칩이 한도보다 크면 못 만들고 설정도 못 바꿈 · 토너먼트는 상관없음', async () => {
  const t = await boot();
  try {
    const [a, b] = await users(t, ['ccap01', 'ccap02']);
    const big = await t.mk().call('room:create', { auth: a.token, settings: { ...CASH, startChips: 40000 } });
    assert.equal(big.ok, false); assert.match(big.message, /한도/); assert.doesNotMatch(big.message, /\d원|현금/);
    const tour = await t.mk().call('room:create', { auth: a.token, settings: { mode: 'tournament', startChips: 40000 } });
    assert.equal(tour.ok, true, tour.message);
    const { room } = await t.room([a, b], CASH);
    assert.throws(() => room.updateSettings(room.hostId, { ...room.settings, startChips: 40000 }), /한도/);
  } finally { await t.close(); }
});

test('게임: 시작 · 리바인 · 칩 추가가 한도 안에서만 되고, 끝나면 가지고 나온 칩은 돌려 셈', async () => {
  const t = await boot();
  try {
    const [a, b] = await users(t, ['dcap01', 'dcap02']);
    const { room, P } = await t.room([a, b], CASH);
    room.start(room.hostId);
    assert.equal(usedOf(t, a), 10000);
    assert.equal(room.viewFor(P(0).id).me.chipCap.left, 20000);
    P(1).stack = 0;
    room.rebuy(P(1).id, 20000);
    room.touch();
    assert.equal(usedOf(t, b), 30000);
    assert.equal(room.viewFor(P(1).id).me.chipCap.left, 0);
    room.hand.finished = true;
    P(1).totalBuyIn += P(1).pendingRebuy; P(1).pendingRebuy = 0; P(1).stack = 0; // 넣은 칩도 다 잃음
    assert.equal(room.canRebuy(P(1)), false);
    assert.throws(() => room.rebuy(P(1).id), /오늘 칩 한도\(30,000칩\)를 다 썼어요/);
    P(0).stack = 5000;
    assert.throws(() => room.addon(P(0).id, 20001), /./);
    P(0).stack = 40000;
    room.endGame(room.hostId);
    assert.equal(usedOf(t, a) <= 0, true, '딴 사람');
    assert.equal(usedOf(t, b), 30000);
    assert.doesNotMatch(JSON.stringify(room.settlement), /"(dev|chipDay|chipBase|chipIn)":/);
    // 한도를 다 쓴 사람만 남으면 시작 안 됨 · 이유에 이름
    room.players.forEach((p) => { p.ready = true; });
    assert.throws(() => room.start(room.hostId), /한도 때문에 시작할 수 없어요: cap02/);
    assert.equal(room.phase, 'lobby');
  } finally { await t.close(); }
});

test('셋이면 한도를 다 쓴 사람만 관전 · 지난 게임 칩이 다시 세어지지 않고 새 결과표에도 없음', async () => {
  const t = await boot();
  try {
    const [a, b, c] = await users(t, ['ecap01', 'ecap02', 'ecap03']);
    const { room, P } = await t.room([a, b, c], CASH);
    const at = Date.now(); room.now = () => at; // 두 게임이 같은 순간에 시작해도 게임 번호가 겹치지 않아야 함
    t.srv.chipDaily.setGame('old', [{ uid: c.user.id, id: 'x', in: 15000, out: 0 }]);
    room.start(room.hostId);
    assert.equal(usedOf(t, c), 25000);
    room.hand.finished = true;
    P(2).stack = 0;
    room.endGame(room.hostId);
    room.players.forEach((p) => { p.ready = true; });
    if (P(2).role !== 'player') { P(2).role = 'player'; P(2).seat = room.freeSeat(null); }
    room.start(room.hostId);
    assert.equal(P(2).role, 'spectator');
    assert.equal(P(0).role, 'player');
    assert.equal(P(2).totalBuyIn, 0);
    assert.equal(usedOf(t, c), 25000, '두 번 세지 않음');
    assert.match(String(room.seatBlock(P(2))), /한도/);
    room.hand.finished = true;
    room.endGame(room.hostId);
    assert.equal(room.settlement.rows.some((r) => r.id === P(2).id), false);
  } finally { await t.close(); }
});

test('게임 중에 나가면 가지고 나간 칩은 돌려 셈', async () => {
  const t = await boot();
  try {
    const [a, b, c] = await users(t, ['fcap01', 'fcap02', 'fcap03']);
    const { room, P, ids } = await t.room([a, b, c], CASH);
    room.start(room.hostId);
    room.hand.finished = true;
    P(2).stack = 7000;
    room.leave(ids[2]);
    room.touch();
    assert.equal(usedOf(t, c), 3000);
    assert.equal(usedOf(t, a), 10000);
  } finally { await t.close(); }
});

test('밤 12시를 넘긴 게임: 어제 넣은 칩은 오늘 셈에서 빠지고 오늘 리바인만 셈', async () => {
  const t = await boot();
  try {
    const [a, b] = await users(t, ['gcap01', 'gcap02']);
    const { room, P } = await t.room([a, b], CASH);
    let now = Date.UTC(2026, 11, 28, 14, 0);
    const led = createChipDaily({ kv: memKv(), now: () => now });
    room.chipDaily = led;
    room.start(room.hostId);
    assert.equal(led.used({ uid: b.user.id }), 10000);
    now += 2 * 3600e3;
    room.touch();
    assert.equal(led.used({ uid: b.user.id }), 0);
    P(1).totalBuyIn += 10000;
    room.touch();
    assert.equal(led.used({ uid: b.user.id }), 10000);
  } finally { await t.close(); }
});

test('한도 정하기: 사장님 아이디만 · 남은 칩은 누구나 자기 것만', async () => {
  const t = await boot();
  try {
    const [o, a] = await users(t, ['gun8401', 'hcap01']);
    const no = await t.api('/api/holdem/chip-limit', a.token, { all: 99999 });
    assert.equal(no.ok, false);
    const mine = await t.api('/api/holdem/chip-today', a.token);
    assert.deepEqual([mine.cap, mine.left, mine.owner, mine.all], [30000, 30000, false, undefined]);
    const set = await t.api('/api/holdem/chip-limit', o.token, { all: 50000, mine: 80000 });
    assert.equal(set.ok, true, set.message);
    assert.deepEqual([set.cap, set.all, set.mine], [80000, 50000, 80000]);
    assert.equal((await t.api('/api/holdem/chip-today', a.token)).cap, 50000);
    assert.equal((await t.api('/api/holdem/chip-limit', o.token, { all: 5 })).ok, false);
    assert.equal((await t.api('/api/holdem/chip-today')).cap, 50000, '로그인 안 해도');
  } finally { await t.close(); }
});

test('없는 판으로: 사장님만 · 기록과 순위에서 빠지고 쓴 칩을 돌려줌 · 되돌리면 그대로', async () => {
  const t = await boot();
  try {
    const [o, a, b] = await users(t, ['gun8401', 'icap01', 'icap02']);
    const { room, P } = await t.room([a, b], CASH);
    room.start(room.hostId);
    room.hand.finished = true;
    P(0).stack = 17000; P(1).stack = 3000;
    room.endGame(room.hostId);
    assert.equal(usedOf(t, b), 7000);
    const g = (await t.api('/api/holdem/friends', o.token)).recent[0];
    assert.equal(g.void, false);
    const body = { kind: 'cash', id: g.id, on: true };
    assert.equal((await t.api('/api/holdem/void-game', a.token, body)).ok, false, '사장님만');
    const r = await t.api('/api/holdem/void-game', o.token, body);
    assert.deepEqual([r.ok, r.chips], [true, true], r.message);
    assert.equal(usedOf(t, b), 0);
    assert.equal(usedOf(t, a), 0);
    const f = await t.api('/api/holdem/friends', b.token);
    assert.deepEqual([f.count, f.recent.length, f.ranking.length], [0, 0, 0]);
    assert.equal((await t.api('/api/holdem/friends', o.token)).recent[0].void, true, '사장님에게는 보임');
    await t.api('/api/holdem/void-game', o.token, { ...body, on: false });
    assert.equal(usedOf(t, b), 7000);
    assert.equal((await t.api('/api/holdem/friends', b.token)).recent[0].id, undefined);
  } finally { await t.close(); }
});

test('없는 판 표시는 저장소와 합쳐도 · 서버를 다시 켜도 남음', async () => {
  const kv = memKv();
  const { createTourneyHistory } = require('../server/tourney-history');
  const h = createTourneyHistory({ kv });
  h.record({ code: 'AAAAAA', at: 100, rows: [{ place: 1, name: '가', uid: 'u1' }, { place: 2, name: '나', uid: 'u2' }] });
  await h.flush();
  const old = createTourneyHistory({ kv }); await old.ready;
  h.setVoid('AAAAAA-100', true); await h.flush();
  await old.flush();
  assert.equal(old.view('u1').count, 0, '다른 서버도 따라옴');
  const again = createTourneyHistory({ kv }); await again.ready;
  assert.equal(again.stats('u1').size, 0);
  assert.equal(again.view('u1').recent.length, 0);
  assert.equal(again.view('u1', 30, true).recent[0].void, true);
  const l = createChipDaily({ kv });
  l.setGame('AAAAAA-50', [{ uid: 'u1', id: 'x', in: 9000, out: 0 }]);
  assert.equal(l.setVoid('AAAAAA', 10, true), false, '시작 전에 끝난 게임은 아님');
  assert.equal(l.setVoid('AAAAAA', 100, true), true);
  await l.flush();
  const l2 = createChipDaily({ kv }); await l2.ready;
  assert.equal(l2.used({ uid: 'u1' }), 0);
});

test('토너먼트 없는 판: 계정의 참가 · 우승 횟수도 맞춤', async () => {
  const t = await boot();
  try {
    const [o, a] = await users(t, ['gun8401', 'jcap01']);
    const { room, ids } = await t.room([o, a], { ...CASH, mode: 'tournament' });
    room.start(room.hostId);
    room.hand.finished = true;
    room.tourney.busted.push(ids[1]);
    room.finishTournament(room.get(ids[0]));
    await new Promise((r) => setTimeout(r, 100));
    const st = async (u) => (await t.srv.accounts.store.byId(u.user.id)).stats.tourney;
    assert.deepEqual([(await st(o)).played, (await st(o)).wins, (await st(a)).played], [1, 1, 1]);
    const g = (await t.api('/api/holdem/tourney-history', o.token)).recent[0];
    const v = (on) => t.api('/api/holdem/void-game', o.token, { kind: 'tourney', id: g.id, on });
    assert.equal((await v(true)).ok, true);
    assert.equal((await v(true)).ok, true, '두 번 눌러도');
    assert.deepEqual([(await st(o)).played, (await st(o)).wins, (await st(a)).played], [0, 0, 0]);
    assert.equal((await t.api('/api/holdem/tourney-history', a.token)).count, 0);
    await v(false);
    assert.deepEqual([(await st(o)).played, (await st(o)).wins], [1, 1]);
  } finally { await t.close(); }
});

test('모두 끊긴 채 한 시간 지난 일반 게임은 끝난 걸로 하고 들고 있던 칩을 돌려줌', async () => {
  const t = await boot();
  try {
    const [a, b] = await users(t, ['kcap01', 'kcap02']);
    const { room, P } = await t.room([a, b], CASH);
    room.start(room.hostId);
    room.hand.finished = true;
    P(0).stack = 16000; P(1).stack = 4000; P(1).role = 'spectator'; P(1).seat = null;
    room.touch();
    assert.equal(usedOf(t, b), 10000);
    const h = 3600e3;
    room.players.forEach((p) => { p.connected = false; p.disconnectedAt = Date.now() - 2 * h; });
    P(0).connected = true;
    t.srv.sweep();
    assert.ok(t.srv.rooms.has(room.code), '한 명이라도 있으면 그대로');
    P(0).connected = false; P(0).disconnectedAt = Date.now() - h / 2;
    t.srv.sweep();
    assert.ok(t.srv.rooms.has(room.code), '아직 한 시간 안 됨');
    P(0).disconnectedAt = Date.now() - 2 * h;
    t.srv.sweep();
    assert.equal(t.srv.rooms.has(room.code), false);
    assert.equal(usedOf(t, b), 6000);
    assert.equal((await t.api('/api/holdem/friends', b.token)).recent.length, 1, '기록에도 남음');
  } finally { await t.close(); }
});
