'use strict';
// 실제 돈 하루 한도를 사장님 아이디만 정한다 (12/14 사장님 「마스터 계정은 자기가 한도 정할 수 있게 · 유일하게」 → 「가, 나 둘 다」)
//  · 모든 사람 한도(기본 3만 원) · 사장님 자기 한도(비우면 모든 사람 한도와 같음)
//  · 사장님인지는 서버가 로그인 아이디로만 판단 — 다른 운영자 · 손님은 못 바꿈
const test = require('node:test');
const assert = require('node:assert/strict');
const wonLimit = require('../server/won-limit');
const { Room, sanitizeSettings } = require('../server/room');
const { createWonDaily } = require('../server/won-daily');
const { OWNER_ONLY, MASTER_DEFAULT } = require('../server/masters');

const member = (id) => ({ id, stats: { omok: { rating: 1000 } } });
function memKv() {
  const store = {};
  return { store, kv: { get: async (k) => store[k] || null, set: async (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); } } };
}
/** 실제 돈 방 · 하루 장부 붙음 · 첫 사람이 사장님(ownerOk) */
function ownerRoom(buyWon = 10000) {
  const room = new Room({ code: 'WLIMXX', settings: sanitizeSettings({ money: 'won', sb: 100, bb: 200, rebuyMax: 9, buyWon }), now: () => 1_000_000, pace: 0.001 });
  room.daily = createWonDaily({ now: () => Date.UTC(2026, 11, 14, 3) });
  const ps = ['boss', 'u1', 'u2'].map((uid, i) => {
    const { player } = room.join({ name: 'P' + i, user: member(uid) });
    player.userId = uid;
    room.connect(player.id); player.ready = true;
    return player;
  });
  ps[0].ownerOk = true;
  room.hostId = ps[0].id;
  return { room, ps };
}

test('한도 값: 기본 3만 원 · 사장님 한도는 비우면 모든 사람 한도와 같음', () => {
  wonLimit._reset();
  assert.equal(wonLimit.allCap(), 30000);
  assert.equal(wonLimit.capFor(true), 30000);
  assert.equal(wonLimit.capFor(false), 30000);
  assert.deepEqual(wonLimit.view(), { all: 30000, mine: 30000, mineSet: false, min: 1000, max: 1000000, def: 30000 });
});

test('한도 바꾸기: 모든 사람 · 사장님 따로 · 저장소에 남고 서버를 다시 켜도 그대로', async () => {
  wonLimit._reset();
  const { store, kv } = memKv();
  await wonLimit.init(kv);
  const v = await wonLimit.set({ all: 50000, mine: 200000 });
  assert.deepEqual([v.all, v.mine, v.mineSet], [50000, 200000, true]);
  assert.equal(wonLimit.allCap(), 50000);
  assert.equal(wonLimit.capFor(true), 200000, '사장님은 사장님 한도');
  assert.equal(wonLimit.capFor(false), 50000, '다른 사람은 모든 사람 한도');
  assert.deepEqual(store.wonLimit, { all: 50000, owner: 200000 });
  // 서버를 다시 켠 셈
  wonLimit._reset();
  assert.equal(wonLimit.allCap(), 30000);
  await wonLimit.init(kv);
  assert.deepEqual([wonLimit.allCap(), wonLimit.capFor(true)], [50000, 200000]);
  // 사장님 한도를 모든 사람 한도와 같게 적거나 비우면 따로 안 둠
  assert.equal((await wonLimit.set({ mine: 50000 })).mineSet, false);
  await wonLimit.set({ mine: 70000 });
  assert.equal((await wonLimit.set({ mine: '' })).mineSet, false);
  assert.equal(wonLimit.capFor(true), 50000);
  // 사장님 한도를 모든 사람보다 낮게도 정할 수 있음
  await wonLimit.set({ all: 30000, mine: 10000 });
  assert.deepEqual([wonLimit.capFor(true), wonLimit.capFor(false)], [10000, 30000]);
  wonLimit._reset();
});

test('한도 바꾸기: 틀린 값은 거절 · 천 원 단위로 맞춤 · 거절되면 그대로', async () => {
  wonLimit._reset();
  await assert.rejects(wonLimit.set({ all: 500 }), /모든 사람 한도/);
  await assert.rejects(wonLimit.set({ all: 2000000 }), /모든 사람 한도/);
  await assert.rejects(wonLimit.set({ all: 'abc' }), /모든 사람 한도/);
  await assert.rejects(wonLimit.set({ all: 30000, mine: 0 }), /내 한도/);
  await assert.rejects(wonLimit.set({ all: 30000, mine: 5000000 }), /내 한도/);
  assert.deepEqual([wonLimit.allCap(), wonLimit.capFor(true)], [30000, 30000], '거절되면 그대로');
  assert.equal((await wonLimit.set({ all: 45400 })).all, 45000, '천 원 단위로');
  wonLimit._reset();
});

test('방: 사장님은 사장님 한도까지 · 다른 사람은 모든 사람 한도까지 넣는다', async () => {
  wonLimit._reset();
  await wonLimit.set({ all: 30000, mine: 100000 });
  const { room, ps } = ownerRoom(10000);
  room.start(ps[0].id);
  const [boss, guest] = ps;
  assert.equal(room.dayCap(boss), 100000);
  assert.equal(room.dayCap(guest), 30000);
  assert.equal(room.viewFor(boss.id).me.won.dailyCap, 100000);
  assert.equal(room.viewFor(guest.id).me.won.dailyCap, 30000);
  // 시작 금액 1만 원을 넣은 뒤 남은 만큼 (방 1칩 = 1원 아니어도 칩으로 셈)
  const r = room.wonPerChip();
  assert.equal(room.capLeft(boss) * r, 90000, '사장님은 3만 원을 넘어서도 더 넣을 수 있음');
  assert.equal(room.capLeft(guest) * r, 20000);
  // 모든 사람 한도를 바꾸면 그 자리에서 바로
  await wonLimit.set({ all: 20000, mine: 100000 });
  assert.equal(room.capLeft(guest) * r, 10000);
  assert.equal(room.capLeft(boss) * r, 90000);
  room.clearAllTimers();
  wonLimit._reset();
});

test('방 만들기: 1인 금액 · 시작 칩은 모든 사람 한도까지 (사장님 한도와 상관없음)', async () => {
  wonLimit._reset();
  await wonLimit.set({ all: 50000, mine: 300000 });
  assert.equal(sanitizeSettings({ money: 'won', buyWon: 100000 }).buyWon, 50000);
  assert.equal(sanitizeSettings({ money: 'won', buyWon: 40000 }).buyWon, 40000);
  await wonLimit.set({ all: 30000 });
  assert.equal(sanitizeSettings({ money: 'won', buyWon: 40000 }).buyWon, 30000);
  wonLimit._reset();
});

async function boot() {
  const { createServer } = require('../server/index');
  const srv = createServer({ port: 0, pace: 0.05, limits: { createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  const signup = async (u) => (await (await fetch(base + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret12', nickname: 'n' + u.slice(-4) }) })).json());
  const get = async (path, token) => (await fetch(base + path, { headers: token ? { authorization: 'Bearer ' + token } : {} })).json();
  const post = async (path, body, token) => (await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) })).json();
  const close = async () => { for (const r of srv.rooms.values()) { try { r.clearAllTimers(); } catch {} } await srv.close(); };
  return { signup, get, post, close };
}

test('서버: 사장님 아이디만 한도를 보고 바꾼다 · 다른 운영자 · 일반 아이디 · 로그인 안 한 사람은 거절', async () => {
  wonLimit._reset();
  const t = await boot();
  try {
    const boss = await t.signup(OWNER_ONLY[0]);
    assert.equal(boss.ok, true, boss.message);
    const other = MASTER_DEFAULT.find((n) => !OWNER_ONLY.includes(n));
    const op = other ? await t.signup(other) : null;
    const user = await t.signup('wlimuser01');
    assert.equal(user.ok, true, user.message);

    // 사장님만 화면에 한도 정하기 값이 옴
    const bt = await t.get('/api/holdem/won-today', boss.token);
    assert.equal(bt.ok, true);
    assert.deepEqual([bt.cap, bt.allCap, bt.limit && bt.limit.all], [30000, 30000, 30000]);
    const ut = await t.get('/api/holdem/won-today', user.token);
    assert.equal(ut.limit, undefined, '일반 아이디에는 한도 정하기 값이 안 감');
    assert.equal(ut.allCap, 30000);

    // 바꾸기: 일반 · 다른 운영자 · 로그인 안 함은 거절
    for (const tok of [user.token, ...(op && op.ok ? [op.token] : []), null]) {
      const r = await t.post('/api/holdem/won-limit', { all: 900000, mine: 900000 }, tok);
      assert.equal(r.ok, false);
      assert.match(r.message, /바꿀 수 없어요/);
    }
    assert.equal(wonLimit.allCap(), 30000, '거절되면 그대로');

    // 사장님은 바뀜
    const ok = await t.post('/api/holdem/won-limit', { all: 40000, mine: 150000 }, boss.token);
    assert.equal(ok.ok, true, ok.message);
    assert.deepEqual([ok.cap, ok.allCap, ok.limit.mine], [150000, 40000, 150000]);
    const bad = await t.post('/api/holdem/won-limit', { all: 10, mine: 150000 }, boss.token);
    assert.equal(bad.ok, false);
    assert.match(bad.message, /천 원 단위/);

    const b2 = await t.get('/api/holdem/won-today', boss.token);
    assert.deepEqual([b2.cap, b2.allCap, b2.left], [150000, 40000, 150000]);
    const u2 = await t.get('/api/holdem/won-today', user.token);
    assert.deepEqual([u2.cap, u2.allCap, u2.left], [40000, 40000, 40000]);
    const g2 = await t.get('/api/holdem/won-today');
    assert.deepEqual([g2.login, g2.cap], [false, 40000]);
  } finally {
    await t.close();
    wonLimit._reset();
  }
});
