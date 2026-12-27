'use strict';
// 하루 칩 한도 (12/28): 친구 방 일반 게임에서 하루에 잃을 수 있는 칩 · 칩으로만 세고 돈 이야기는 없음
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server/index');
const { createChipDaily, DEFAULT } = require('../server/chip-daily');

const memKv = () => { const m = new Map(); return { m, get: async (k) => (m.has(k) ? JSON.parse(JSON.stringify(m.get(k))) : null), set: async (k, v) => { m.set(k, JSON.parse(JSON.stringify(v))); } }; };
async function boot() {
  const srv = createServer({ port: 0, pace: 0.05, limits: { createGapMs: 0, roomsPerIp: 1000 } });
  const base = `http://127.0.0.1:${await srv.listen()}`;
  const { io: connect } = require('socket.io-client');
  const socks = [];
  const mk = () => { const s = connect(base, { transports: ['websocket'], forceNew: true }); s.call = (e, d) => new Promise((r) => s.emit(e, d, r)); socks.push(s); return s; };
  const J = { 'content-type': 'application/json' };
  const signup = async (u) => (await fetch(base + '/api/auth/signup', { method: 'POST', headers: J, body: JSON.stringify({ username: u, password: 'secret12', nickname: u.slice(1) }) })).json();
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
