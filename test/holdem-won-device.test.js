'use strict';
// 실제 돈 하루 한도: 같은 기기(같은 폰 · 컴퓨터의 같은 브라우저)에서 실제 돈 방에 돈을 넣은 아이디끼리는 하루 3만 원을 같이 쓴다
// (사장님 12/12 「앉을 때 IP」 → 12/13 「1번」: 폰 데이터는 여러 사람이 같은 인터넷 주소를 써서 모르는 사람끼리 묶였음 → 기기로)
const test = require('node:test');
const assert = require('node:assert/strict');
const { Room, sanitizeSettings } = require('../server/room');
const { createWonDaily, validDev } = require('../server/won-daily');

const D1 = 'devAAAAAAAAAAAAAAAAAAAA1'; // 시험용 기기 표시
const D2 = 'devBBBBBBBBBBBBBBBBBBBB2';
const D3 = 'devCCCCCCCCCCCCCCCCCCCC3';
const IP = '203.0.113.5'; // 폰 데이터처럼 모두 같은 인터넷 주소
const member = (id) => ({ id, stats: { omok: { rating: 1000 } } });

function memKv() {
  const store = {};
  return { store, kv: { get: async (k) => store[k] || null, set: async (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); } } };
}

/** 실제 돈 방 · [아이디, 기기] 순서로 들어와 앉음 (첫 사람이 방장) · 모두 같은 인터넷 주소 */
function devRoom(daily, buyWon, who) {
  const room = new Room({ code: 'WDVXXX', settings: sanitizeSettings({ money: 'won', sb: 100, bb: 200, rebuyMax: 9, buyWon }), now: () => 1_000_000, pace: 0.001 });
  room.daily = daily;
  const ps = who.map(([uid, dev], i) => {
    const { player } = room.join({ name: 'P' + i, user: member(uid), ip: IP, dev });
    player.userId = uid;
    room.connect(player.id); player.ready = true;
    return player;
  });
  room.hostId = ps[0].id;
  return { room, ps };
}

test('장부: 같은 기기에서 돈을 넣은 아이디끼리 합쳐 셈 · 다른 기기는 따로 · 기기 표시가 없으면 안 묶음', () => {
  const T = Date.UTC(2026, 11, 13, 3);
  const d = createWonDaily({ now: () => T });
  d.link('a', D1); d.add('a', 20000);
  d.link('b', D1); d.add('b', 5000);
  assert.equal(d.used('a'), 20000, '아이디 하나의 장부는 그대로');
  assert.equal(d.groupUsed('a', D1), 25000);
  assert.equal(d.groupUsed('b', D2), 25000, 'b 가 오늘 D1 에서 돈을 넣었으니 다른 기기에서도 같이 셈');
  assert.equal(d.groupUsed('c', D1), 25000, '새 아이디도 D1 에서 들어오면 같이 셈');
  assert.equal(d.groupUsed('c', D2), 0, '다른 기기면 따로');
  assert.deepEqual(d.mates('a', D1).sort(), ['a', 'b']);
  // 딴 돈(마이너스)도 같이 셈
  d.credit('b', 15000);
  assert.equal(d.groupUsed('a', D1), 10000);
  // 기기 표시가 없거나 모양이 틀리면 묶지 않음 (예전 화면 · 이상한 값)
  for (const v of ['', undefined, null, 'short', '203.0.113.5', 'a'.repeat(65), 'has space aaaaaaaaaaaa', 12345678901234567]) assert.equal(validDev(v), false, String(v));
  for (const v of [D1, 'a'.repeat(16), 'a'.repeat(64), '0123456789abcdef0123456789abcdef']) assert.equal(validDev(v), true, v);
  d.link('p', ''); d.add('p', 30000);
  assert.equal(d.groupUsed('q', ''), 0);
  d.link('r'); d.add('r', 30000);
  assert.equal(d.groupUsed('s', undefined), 0);
  assert.deepEqual(d.devGroups(), [['a', 'b']]);
});

test('장부: 저장했다 다시 켜도 묶음이 이어지고, 저장된 값에 기기 표시 글자는 없음 · 예전 인터넷 주소 묶음은 버림 · 0시에 묶음도 새로', async () => {
  let T = Date.UTC(2026, 11, 13, 3); // 한국 12/13 낮 12시
  const { store, kv } = memKv();
  // 12/12 c 서버가 저장해 둔 오늘 장부 (인터넷 주소 묶음 ips) → 장부는 이어 받고 묶음은 버림
  store.wonDaily = { day: '2026-12-13', used: { x: 30000, y: 0 }, ips: { someKey: ['x', 'y'] }, salt: 'oldsalt' };
  const d = createWonDaily({ now: () => T, kv });
  await d.ready;
  assert.equal(d.used('x'), 30000, '오늘 장부는 그대로');
  assert.equal(d.groupUsed('y', D1), 0, '예전 인터넷 주소 묶음은 풀림');
  assert.deepEqual(d.mates('y', D1), ['y']);
  d.link('a', D1); d.add('a', 30000);
  await d.flush();
  const saved = JSON.stringify(store.wonDaily);
  assert.ok(!saved.includes(D1), '기기 표시는 지문으로만');
  assert.equal(store.wonDaily.ips, undefined, '인터넷 주소 묶음은 더 안 적음');
  assert.ok(store.wonDaily.devs && Object.keys(store.wonDaily.devs).length === 1);
  const again = createWonDaily({ now: () => T, kv });
  await again.ready;
  assert.equal(again.groupUsed('b', D1), 30000, '다시 켜도 같은 기기의 새 아이디는 한도를 다 쓴 걸로');
  assert.equal(again.groupUsed('b', D2), 0);
  // 한국 0시가 지나면 장부 · 묶음 모두 새로
  T = Date.UTC(2026, 11, 13, 15, 1);
  assert.equal(again.groupUsed('b', D1), 0);
  assert.deepEqual(again.mates('a', D1), ['a']);
  again.link('a', D1); again.add('a', 1000);
  await again.flush();
  assert.equal(store.wonDaily.day, '2026-12-14');
  assert.deepEqual(Object.values(store.wonDaily.devs), [['a']]);
});

test('실제 돈 방: 같은 인터넷 주소라도 다른 폰이면 한도가 따로 (12/13 단톡방 「오늘 처음 했는데 15000」)', () => {
  const T = Date.UTC(2026, 11, 13, 3);
  const d = createWonDaily({ now: () => T });
  // 방 A: u1 이 D1 폰에서 1만 5천 원을 넣고 시작 (모두 같은 폰 데이터 주소)
  const A = devRoom(d, 15000, [['u1', D1], ['h1', D2], ['k1', D3]]);
  A.room.start(A.ps[0].id);
  assert.equal(d.used('u1'), 15000);
  // 방 B: 오늘 처음 하는 so 가 자기 폰(D3 아닌 새 폰)에서 들어옴 → 3만 원 그대로
  const B = devRoom(d, 30000, [['h2', 'devHHHHHHHHHHHHHHHHHHHH9'], ['so', 'devSSSSSSSSSSSSSSSSSSSS8']]);
  const w = B.room.wonInfo(B.ps[1]);
  assert.deepEqual([w.dayUsed, w.dayLeft, w.shared], [0, 30000, false]);
  assert.equal(B.room.buyInFor(B.ps[1]), 30000);
  assert.equal(B.room.seatBlock(B.ps[1]), null);
  for (const x of [A, B]) x.room.clearAllTimers();
});

test('실제 돈 방: 같은 폰의 다른 아이디가 오늘 3만 원을 다 쓰면 새 아이디도 못 앉음 · 다른 폰은 앉음', () => {
  const T = Date.UTC(2026, 11, 13, 3);
  const d = createWonDaily({ now: () => T });
  const A = devRoom(d, 30000, [['u1', D1], ['h1', D2], ['k1', 'devKKKKKKKKKKKKKKKKKKKK1']]);
  A.room.start(A.ps[0].id);
  assert.deepEqual(d.mates('u1', D1), ['u1'], '돈을 넣을 때 D1 에 적힘');
  const B = devRoom(d, 10000, [['h2', 'devHHHHHHHHHHHHHHHHHHHH2'], ['u2', D1], ['k2', D3]]);
  assert.equal(B.room.buyInFor(B.ps[1]), 0);
  const why = B.room.seatBlock(B.ps[1]);
  assert.match(why, /오늘/);
  assert.match(why, /같은 폰/);
  const w = B.room.wonInfo(B.ps[1]);
  assert.deepEqual([w.dayUsed, w.dayLeft, w.shared], [30000, 0, true]);
  assert.equal(B.room.seatBlock(B.ps[2]), null, '다른 폰은 그대로');
  assert.equal(B.room.wonInfo(B.ps[2]).shared, false);
  B.room.start(B.ps[0].id);
  assert.equal(B.ps[1].role, 'spectator', '시작할 때 관전으로');
  assert.equal(d.used('u2'), 0);
  for (const x of [A, B]) x.room.clearAllTimers();
});

test('실제 돈 방: 같은 폰의 다른 아이디가 2만 원을 썼으면 새 아이디는 남은 1만 원만 들고 앉음 · 기기 표시 없는 사람은 안 묶임', () => {
  const T = Date.UTC(2026, 11, 13, 3);
  const d = createWonDaily({ now: () => T });
  const A = devRoom(d, 20000, [['u1', D1], ['h1', D2], ['k1', '']]);
  A.room.start(A.ps[0].id);
  const B = devRoom(d, 20000, [['h2', 'devHHHHHHHHHHHHHHHHHHHH3'], ['u2', D1], ['k2', '']]);
  assert.equal(B.room.buyInFor(B.ps[1]), 10000);
  B.room.start(B.ps[0].id);
  assert.equal(B.ps[1].totalBuyIn, 10000);
  assert.equal(d.groupUsed('u2', D1), 30000);
  assert.equal(d.groupUsed('u1', 'devNEWNEWNEWNEWNEWNEW00'), 30000, 'u1 이 새 기기로 옮겨도 오늘은 같이');
  assert.equal(A.room.dailyLeft(A.ps[0]), 0);
  assert.throws(() => B.room.addon(B.ps[1].id, 1000), /같은 폰/);
  // 기기 표시 없는 k1 · k2 는 서로 안 묶임 (각자 2만 원)
  assert.equal(B.ps[2].totalBuyIn, 20000);
  assert.equal(d.groupUsed('k2', ''), 20000);
  for (const x of [A, B]) x.room.clearAllTimers();
});

test('서버: 소켓을 열 때 보낸 기기 표시로 묶고, 오늘 한도 경로(/won-today)도 그 기기 기준 · 인터넷 주소가 같아도 다른 기기면 따로', async () => {
  const { createServer } = require('../server/index');
  const { io: connect } = require('socket.io-client');
  const srv = createServer({ port: 0, pace: 0.05, limits: { createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  const socks = [];
  const mk = (dev) => { const s = connect(base, { transports: ['websocket'], forceNew: true, auth: dev ? { dev } : {} }); s.call = (e, x) => new Promise((r) => s.emit(e, x, r)); socks.push(s); return s; };
  const signup = async (u) => (await (await fetch(base + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret12', nickname: u.slice(-6) }) })).json());
  const today = async (token, dev) => (await fetch(base + '/api/holdem/won-today', { headers: { authorization: 'Bearer ' + token, ...(dev ? { 'x-gw-dev': dev } : {}), 'x-forwarded-for': IP } })).json();
  try {
    const a = await signup('wondev01'); const b = await signup('wondev02'); const c = await signup('wondev03');
    const c1 = await mk(D1).call('room:create', { auth: a.token, settings: { money: 'won', buyWon: 20000, sb: 100, bb: 200 } });
    assert.equal(c1.ok, true, c1.message);
    assert.equal((await mk(D2).call('room:join', { auth: b.token, code: c1.code })).ok, true);
    const A = srv.rooms.get(c1.code);
    assert.deepEqual(A.players.map((p) => p.dev), [D1, D2], '소켓의 기기 표시가 자리로');
    A.players.forEach((p) => { p.ready = true; });
    A.start(A.hostId);
    assert.equal(srv.wonDaily.used(a.user.id), 20000);
    // c 가 a 와 같은 폰(D1)에서 오늘 한도를 보면 합쳐서, 다른 폰(D3)이면 따로 (인터넷 주소는 셋 다 같음)
    const same = await today(c.token, D1);
    assert.deepEqual([same.used, same.left, same.shared], [20000, 10000, true]);
    const other = await today(c.token, D3);
    assert.deepEqual([other.used, other.left, other.shared], [0, 30000, false]);
    const none = await today(c.token, '');
    assert.deepEqual([none.used, none.shared], [0, false], '기기 표시 없으면 안 묶음');
    const self = await today(a.token, D3);
    assert.deepEqual([self.used, self.shared], [20000, false], '혼자면 shared 아님');
    // 이상한 기기 표시는 받지 않음
    const c2 = await mk('bad dev').call('room:create', { auth: c.token, settings: { money: 'won', buyWon: 10000, sb: 100, bb: 200 } });
    assert.equal(c2.ok, true, c2.message);
    assert.equal(srv.rooms.get(c2.code).players[0].dev, undefined);
  } finally { socks.forEach((s) => s.close()); await srv.close(); }
});
