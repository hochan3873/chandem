'use strict';
// 실제 돈 하루 한도: 같은 인터넷(IP)에서 실제 돈 방에 돈을 넣은 아이디끼리는 하루 3만 원을 같이 쓴다 (사장님 12/12 「앉을 때 IP」)
const test = require('node:test');
const assert = require('node:assert/strict');
const { Room, sanitizeSettings } = require('../server/room');
const { createWonDaily, localIp } = require('../server/won-daily');

const X = '203.0.113.5'; // 시험용 주소 (실제로 쓰이지 않는 대역)
const Y = '198.51.100.9';
const Z = '192.0.2.44';
const member = (id) => ({ id, stats: { omok: { rating: 1000 } } });

function memKv() {
  const store = {};
  return { store, kv: { get: async (k) => store[k] || null, set: async (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); } } };
}

/** 실제 돈 방 · [아이디, IP] 순서로 들어와 앉음 (첫 사람이 방장) */
function ipRoom(daily, buyWon, who) {
  const room = new Room({ code: 'WIPXXX', settings: sanitizeSettings({ money: 'won', sb: 100, bb: 200, rebuyMax: 9, buyWon }), now: () => 1_000_000, pace: 0.001 });
  room.daily = daily;
  const ps = who.map(([uid, ip], i) => {
    const { player } = room.join({ name: 'P' + i, user: member(uid), ip });
    player.userId = uid;
    room.connect(player.id); player.ready = true;
    return player;
  });
  room.hostId = ps[0].id;
  return { room, ps };
}

test('장부: 같은 IP 에서 돈을 넣은 아이디끼리 합쳐 셈 · 다른 IP 는 따로 · 안쪽 주소는 안 묶음', () => {
  const T = Date.UTC(2026, 11, 12, 3);
  const d = createWonDaily({ now: () => T });
  d.link('a', X); d.add('a', 20000);
  d.link('b', X); d.add('b', 5000);
  assert.equal(d.used('a'), 20000, '아이디 하나의 장부는 그대로');
  assert.equal(d.groupUsed('a', X), 25000);
  assert.equal(d.groupUsed('b', Y), 25000, 'b 가 오늘 X 에서 돈을 넣었으니 다른 인터넷에서도 같이 셈');
  assert.equal(d.groupUsed('c', X), 25000, '새 아이디도 X 에서 들어오면 같이 셈');
  assert.equal(d.groupUsed('c', Y), 0, '다른 인터넷이면 따로');
  assert.equal(d.groupUsed('c', '::ffff:' + X), 25000, 'IPv6 모양으로 와도 같은 주소');
  assert.deepEqual(d.mates('a', X).sort(), ['a', 'b']);
  // 딴 돈(마이너스)도 같이 셈 → 묶인 아이디가 따면 그날은 그만큼 같이 열림
  d.credit('b', 15000);
  assert.equal(d.groupUsed('a', X), 10000);
  // 안쪽 주소 · 빈 주소는 묶지 않음 (서버가 진짜 IP 를 못 받으면 모두가 한 묶음이 되지 않게)
  for (const ip of ['10.0.0.1', '127.0.0.1', '::1', '::ffff:127.0.0.1', '192.168.0.3', '172.20.1.1', '', undefined]) assert.equal(localIp(ip), true, String(ip));
  for (const ip of [X, Y, Z, '8.8.8.8', '2001:db8::1']) assert.equal(localIp(ip), false, ip);
  d.link('p', '10.0.0.1'); d.add('p', 30000);
  assert.equal(d.groupUsed('q', '10.0.0.1'), 0);
  d.link('r'); d.add('r', 30000);
  assert.equal(d.groupUsed('s', undefined), 0);
});

test('장부: 저장했다 다시 켜도 묶음이 이어지고, 저장된 값에 IP 글자는 없음 · 0시에 묶음도 새로', async () => {
  let T = Date.UTC(2026, 11, 12, 3); // 한국 12/12 낮 12시
  const { store, kv } = memKv();
  const d = createWonDaily({ now: () => T, kv });
  await d.ready;
  d.link('a', X); d.add('a', 30000);
  await d.flush();
  const saved = JSON.stringify(store.wonDaily);
  assert.ok(!saved.includes('203.0.113'), 'IP 는 지문으로만');
  assert.ok(store.wonDaily.ips && Object.keys(store.wonDaily.ips).length === 1);
  const again = createWonDaily({ now: () => T, kv });
  await again.ready;
  assert.equal(again.groupUsed('b', X), 30000, '다시 켜도 같은 IP 의 새 아이디는 한도를 다 쓴 걸로');
  assert.equal(again.groupUsed('b', Y), 0);
  // 한국 0시가 지나면 장부 · 묶음 모두 새로
  T = Date.UTC(2026, 11, 12, 15, 1);
  assert.equal(again.groupUsed('b', X), 0);
  assert.deepEqual(again.mates('a', X), ['a']);
  again.link('a', X); again.add('a', 1000);
  await again.flush();
  assert.equal(store.wonDaily.day, '2026-12-13');
  assert.deepEqual(Object.values(store.wonDaily.ips), [['a']]);
});

test('실제 돈 방: 같은 IP 의 다른 아이디가 오늘 3만 원을 다 쓰면 새 아이디도 못 앉음 · 다른 IP 는 앉음', () => {
  const T = Date.UTC(2026, 11, 12, 3);
  const d = createWonDaily({ now: () => T });
  // 방 A: u1 이 X 에서 3만 원을 넣고 시작
  const A = ipRoom(d, 30000, [['u1', X], ['h1', '198.51.100.1'], ['k1', '198.51.100.2']]);
  A.room.start(A.ps[0].id);
  assert.equal(d.used('u1'), 30000);
  assert.deepEqual(d.mates('u1', X), ['u1'], '돈을 넣을 때 X 에 적힘');
  // 방 B: 새 아이디 u2 가 같은 X 에서 들어옴 → 못 앉음 (이유에 같은 인터넷 안내)
  const B = ipRoom(d, 10000, [['h2', '198.51.100.3'], ['u2', X], ['k2', Z]]);
  assert.equal(B.room.buyInFor(B.ps[1]), 0);
  const why = B.room.seatBlock(B.ps[1]);
  assert.match(why, /오늘/);
  assert.match(why, /같은 인터넷/);
  const w = B.room.wonInfo(B.ps[1]);
  assert.deepEqual([w.dayUsed, w.dayLeft, w.shared], [30000, 0, true]);
  // 다른 인터넷의 사람은 그대로
  assert.equal(B.room.seatBlock(B.ps[2]), null);
  assert.equal(B.room.wonInfo(B.ps[2]).shared, false);
  B.room.start(B.ps[0].id);
  assert.equal(B.ps[1].role, 'spectator', '시작할 때 관전으로');
  assert.equal(d.used('u2'), 0);
  for (const x of [A, B]) x.room.clearAllTimers();
});

test('실제 돈 방: 같은 IP 의 다른 아이디가 2만 원을 썼으면 새 아이디는 남은 1만 원만 들고 앉음', () => {
  const T = Date.UTC(2026, 11, 12, 3);
  const d = createWonDaily({ now: () => T });
  const A = ipRoom(d, 20000, [['u1', X], ['h1', '198.51.100.1'], ['k1', Z]]);
  A.room.start(A.ps[0].id);
  const B = ipRoom(d, 20000, [['h2', '198.51.100.3'], ['u2', X], ['k2', Z]]);
  assert.equal(B.room.buyInFor(B.ps[1]), 10000);
  B.room.start(B.ps[0].id);
  assert.equal(B.ps[1].totalBuyIn, 10000);
  assert.equal(d.used('u2'), 10000);
  assert.equal(d.groupUsed('u2', X), 30000);
  assert.equal(d.groupUsed('u1', Y), 30000, 'u1 이 다른 인터넷으로 옮겨도 오늘은 같이');
  assert.equal(B.room.wonInfo(B.ps[1]).dayLeft, 0);
  assert.equal(A.room.dailyLeft(A.ps[0]), 0);
  assert.throws(() => B.room.addon(B.ps[1].id, 1000), /같은 인터넷/);
  // 다른 인터넷끼리는 따로: h2 는 혼자 2만 원 · k1 과 k2 는 둘 다 Z 라 같이 (k1 2만 → k2 는 남은 1만만)
  assert.equal(d.groupUsed('h2', '198.51.100.3'), 20000);
  assert.equal(B.ps[2].totalBuyIn, 10000);
  assert.equal(d.groupUsed('k2', Z), 30000);
  for (const x of [A, B]) x.room.clearAllTimers();
});

test('오늘 한도 경로(/won-today): 화면을 연 인터넷이 같으면 묶어서 보여 줌', async () => {
  const { createServer } = require('../server/index');
  const srv = createServer({ port: 0, pace: 0.05, limits: { createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  let n = 1;
  const signup = async (username) => (await fetch(base + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.77.0.${n++}` }, body: JSON.stringify({ username, password: 'secret12', nickname: username.slice(-4) }) })).json();
  const today = async (token, ip) => (await fetch(base + '/api/holdem/won-today', { headers: { authorization: 'Bearer ' + token, 'x-forwarded-for': ip } })).json();
  try {
    const a = await signup('wonipaa1');
    const b = await signup('wonipbb2');
    assert.equal(a.ok && b.ok, true);
    srv.wonDaily.link(a.user.id, X); srv.wonDaily.add(a.user.id, 25000);
    const same = await today(b.token, X);
    assert.deepEqual([same.used, same.left, same.shared], [25000, 5000, true]);
    const other = await today(b.token, Y);
    assert.deepEqual([other.used, other.left, other.shared], [0, 30000, false]);
    const self = await today(a.token, Y);
    assert.deepEqual([self.used, self.shared], [25000, false], '혼자면 shared 아님');
  } finally { await srv.close(); }
});
