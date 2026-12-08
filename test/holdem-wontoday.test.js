'use strict';
// 게임월드 첫 화면 · 홀덤 내 정보에 보여 주는 '오늘 실제 돈 한도' 경로 (/api/holdem/won-today)
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server/index');

test('오늘 한도: 손님은 login:false · 로그인하면 하루 5만 원 중 쓴 돈과 남은 돈', async () => {
  const srv = createServer({ port: 0, pace: 0.05, limits: { createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  const get = async (path, token) => (await fetch(base + path, { headers: token ? { authorization: 'Bearer ' + token } : {} })).json();
  try {
    const g = await get('/api/holdem/won-today');
    assert.equal(g.ok, true);
    assert.equal(g.login, false);
    assert.equal(g.cap, 50000);
    const a = await (await fetch(base + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'wontoday1', password: 'secret12', nickname: '한도' }) })).json();
    assert.equal(a.ok, true, a.message);
    const m0 = await get('/api/holdem/won-today', a.token);
    assert.deepEqual([m0.login, m0.cap, m0.used, m0.left], [true, 50000, 0, 50000]);
    srv.wonDaily.add(a.user.id, 12000);
    const m1 = await get('/api/holdem/won-today', a.token);
    assert.deepEqual([m1.used, m1.left], [12000, 38000]);
    srv.wonDaily.add(a.user.id, 60000);
    assert.equal((await get('/api/holdem/won-today', a.token)).left, 0);
    assert.equal((await get('/api/holdem/won-today', a.token + 'x')).login, false);
  } finally { await srv.close(); }
});

test('나가기를 안 누르고 다른 방에 들어가면: 예전 방에서 자동으로 나와 남은 칩이 하루 한도에 돌려 적힌다 (사장님 12/08 · 2천 원 잃었는데 1만 원 그대로)', async () => {
  const srv = createServer({ port: 0, pace: 0.05, limits: { createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  const { io: connect } = require('socket.io-client');
  const socks = [];
  const mk = () => { const s = connect(base, { transports: ['websocket'], forceNew: true }); s.call = (e, d) => new Promise((r) => s.emit(e, d, r)); socks.push(s); return s; };
  const signup = async (u) => (await (await fetch(base + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret12', nickname: u.slice(-6) }) })).json());
  const today = async (token) => (await fetch(base + '/api/holdem/won-today', { headers: { authorization: 'Bearer ' + token } })).json();
  try {
    const a = await signup('moveroom1'); const b = await signup('moveroom2');
    const settings = { money: 'won', buyWon: 10000, sb: 100, bb: 200 };
    const c1 = await mk().call('room:create', { auth: a.token, settings });
    assert.equal(c1.ok, true, c1.message);
    const j2 = await mk().call('room:join', { auth: b.token, code: c1.code });
    assert.equal(j2.ok, true, j2.message);
    const A = srv.rooms.get(c1.code);
    A.players.forEach((p) => { p.ready = true; });
    A.start(A.hostId);
    assert.equal(srv.wonDaily.used(a.user.id), 10000);
    const pa = A.players.find((p) => p.userId === a.user.id);
    const t0 = await today(a.token);
    assert.equal(t0.seated.length, 1, '아직 앉아 있는 방이 보임');
    assert.equal(t0.seated[0].code, c1.code);
    // 카톡 링크로 새 창에서 다른 방을 만듦 (예전 방은 나가기를 안 누름)
    const c2 = await mk().call('room:create', { auth: a.token, settings });
    assert.equal(c2.ok, true, c2.message);
    assert.ok(!A.players.some((p) => p.userId === a.user.id && !p.leaving), '예전 방에서 나옴');
    assert.ok(pa.stack > 0);
    assert.equal(srv.wonDaily.used(a.user.id), 10000 - pa.stack, '들고 있던 칩만큼 돌려 적음');
    assert.deepEqual((await today(a.token)).seated, []);
    // 방이 오래돼 지워질 때도 남은 칩을 돌려 적음
    const pb = A.players.find((p) => p.userId === b.user.id);
    const before = srv.wonDaily.used(b.user.id);
    A.cashOutAll();
    assert.equal(srv.wonDaily.used(b.user.id), before - pb.stack);
  } finally { socks.forEach((s) => s.close()); await srv.close(); }
});

test('다시 연결(새로고침)한 방이 지금 방 → 다른 친구 방에 칩을 들고 남아 있으면 나와서 돌려 적는다 (12/08 "아직 적용 안 됐대")', async () => {
  const srv = createServer({ port: 0, pace: 0.05, limits: { createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  const { io: connect } = require('socket.io-client');
  const socks = [];
  const mk = () => { const s = connect(base, { transports: ['websocket'], forceNew: true }); s.call = (e, d) => new Promise((r) => s.emit(e, d, r)); socks.push(s); return s; };
  const signup = async (u) => (await (await fetch(base + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret12', nickname: u.slice(-6) }) })).json());
  try {
    const a = await signup('resume01'); const b = await signup('resume02');
    // 먼저 만들어 둔 방(고치기 전에 옮겨 간 방이라고 침)
    const cb = await mk().call('room:create', { auth: a.token, settings: { game: 'omok' } });
    assert.equal(cb.ok, true, cb.message);
    const c1 = await mk().call('room:create', { auth: a.token, settings: { money: 'won', buyWon: 10000, sb: 100, bb: 200 } });
    assert.equal(c1.ok, true, c1.message);
    assert.equal((await mk().call('room:join', { auth: b.token, code: c1.code })).ok, true);
    const A = srv.rooms.get(c1.code);
    A.players.forEach((p) => { p.ready = true; });
    A.start(A.hostId);
    const pa = A.players.find((p) => p.userId === a.user.id);
    assert.equal(srv.wonDaily.used(a.user.id), 10000);
    // 먼저 만든 방 화면을 새로고침 → 그 방으로 다시 연결
    const r = await mk().call('room:resume', { code: cb.code, token: cb.token });
    assert.equal(r.ok, true, r.message);
    assert.ok(!A.players.some((p) => p.userId === a.user.id && !p.leaving), '칩 들고 있던 방에서 나옴');
    assert.equal(srv.wonDaily.used(a.user.id), 10000 - pa.stack, '남은 칩만큼 돌려 적음');
  } finally { socks.forEach((s) => s.close()); await srv.close(); }
});

test('내 실제 돈 기록: 앉았다 나가면 넣은 돈 · 가지고 나간 돈이 쌓이고 오늘 · 전체 합계(딴 돈 · 잃은 돈)로 보인다', async () => {
  const srv = createServer({ port: 0, pace: 0.05, limits: { createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  const { io: connect } = require('socket.io-client');
  const socks = [];
  const mk = () => { const s = connect(base, { transports: ['websocket'], forceNew: true }); s.call = (e, d) => new Promise((r) => s.emit(e, d, r)); socks.push(s); return s; };
  const signup = async (u) => (await (await fetch(base + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret12', nickname: u.slice(-6) }) })).json());
  const hist = async (token) => (await fetch(base + '/api/holdem/won-history', token ? { headers: { authorization: 'Bearer ' + token } } : {})).json();
  try {
    assert.equal((await hist()).login, false);
    const a = await signup('wonhist1'); const b = await signup('wonhist2');
    const h0 = await hist(a.token);
    assert.equal(h0.login, true);
    assert.deepEqual([h0.today.n, h0.total.n, h0.recent.length], [0, 0, 0]);
    const sa = mk();
    const c1 = await sa.call('room:create', { auth: a.token, settings: { money: 'won', buyWon: 10000, sb: 100, bb: 200 } });
    assert.equal(c1.ok, true, c1.message);
    assert.equal((await mk().call('room:join', { auth: b.token, code: c1.code })).ok, true);
    const A = srv.rooms.get(c1.code);
    A.players.forEach((p) => { p.ready = true; });
    A.start(A.hostId);
    const pa = A.players.find((p) => p.userId === a.user.id);
    const h1 = await hist(a.token);
    assert.equal(h1.seated.length, 1, '앉아 있는 방');
    assert.deepEqual([h1.seated[0].in, h1.seated[0].won], [10000, pa.stack]);
    assert.equal(h1.total.n, 0, '앉아 있는 동안은 아직 기록 안 됨');
    A.leave(pa.id, '나갔어요');
    const h2 = await hist(a.token);
    assert.deepEqual(h2.seated, []);
    const out = h2.recent[0].out; // 첫 판 블라인드를 내고 나감
    assert.ok(out > 0 && out <= 10000);
    assert.deepEqual([h2.today.in, h2.today.out, h2.today.win, h2.today.lose, h2.today.net, h2.today.n], [10000, out, 0, 10000 - out, out - 10000, 1]);
    assert.deepEqual([h2.total.net, h2.recent.length, h2.recent[0].code, h2.recent[0].in], [out - 10000, 1, c1.code, 10000]);
    assert.equal(srv.wonDaily.used(a.user.id), 10000 - out, '하루 장부와 같은 금액');
    assert.equal(h2.days.length, 1);
    // 상대는 게임이 끝날 때 기록 (잃은 쪽)
    const pb = A.players.find((p) => p.userId === b.user.id);
    pb.stack = 16000; // 6천 원 땄다고 침
    A.cashOutAll();
    const hb = await hist(b.token);
    assert.deepEqual([hb.total.win, hb.total.lose, hb.total.net, hb.today.n], [6000, 0, 6000, 1]);
  } finally { socks.forEach((s) => s.close()); await srv.close(); }
});

test('5만 원 넣고 앉아 있던 사람이 다른 방 링크로 들어가면: 예전 방 칩을 먼저 돌려 적고 새 방에 바로 앉는다 (12/08 "방 안 들어가진대")', async () => {
  const srv = createServer({ port: 0, pace: 0.05, limits: { createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  const { io: connect } = require('socket.io-client');
  const socks = [];
  const mk = () => { const s = connect(base, { transports: ['websocket'], forceNew: true }); s.call = (e, d) => new Promise((r) => s.emit(e, d, r)); socks.push(s); return s; };
  const signup = async (u) => (await (await fetch(base + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret12', nickname: u.slice(-6) }) })).json());
  try {
    const a = await signup('fullcap01'); const b = await signup('fullcap02'); const c = await signup('fullcap03'); const d = await signup('fullcap04');
    const c1 = await mk().call('room:create', { auth: a.token, settings: { money: 'won', buyWon: 50000, sb: 100, bb: 200 } });
    assert.equal(c1.ok, true, c1.message);
    assert.equal((await mk().call('room:join', { auth: b.token, code: c1.code })).ok, true);
    const A = srv.rooms.get(c1.code);
    A.players.forEach((p) => { p.ready = true; });
    A.start(A.hostId);
    assert.equal(srv.wonDaily.used(a.user.id), 50000, '오늘 한도를 다 넣고 앉아 있음');
    // 친구들이 이미 게임 중인 다른 방 링크로 들어감 (예전 방은 나가기 안 누름)
    const c2 = await mk().call('room:create', { auth: c.token, settings: { money: 'won', buyWon: 10000, sb: 100, bb: 200 } });
    assert.equal((await mk().call('room:join', { auth: d.token, code: c2.code })).ok, true);
    const B0 = srv.rooms.get(c2.code);
    B0.players.forEach((p) => { p.ready = true; });
    B0.start(B0.hostId);
    const j = await mk().call('room:join', { auth: a.token, code: c2.code });
    assert.equal(j.ok, true, j.message);
    const B = srv.rooms.get(c2.code);
    const me = B.players.find((p) => p.userId === a.user.id);
    assert.equal(me.role, 'player', '관전이 아니라 자리에 앉음');
    assert.ok(srv.wonDaily.used(a.user.id) < 50000, '예전 방 칩이 먼저 돌려 적힘');
    // 새로 방을 만들 때도 마찬가지
    const A2 = srv.rooms.get(c1.code);
    const pb = A2.players.find((p) => p.userId === b.user.id);
    assert.ok(pb && pb.stack > 0);
    const c3 = await mk().call('room:create', { auth: b.token, settings: { money: 'won', buyWon: 50000, sb: 100, bb: 200 } });
    assert.equal(c3.ok, true, c3.message);
    assert.equal(srv.rooms.get(c3.code).players.find((p) => p.userId === b.user.id).role, 'player');
  } finally { socks.forEach((s) => s.close()); await srv.close(); }
});

test('오늘 장부 한 번 바로잡기: 실제로 잃은 돈(기록) + 테이블에 걸린 칩 기준으로 낮춤 · 딴 돈은 그대로 · 두 번은 안 함', async () => {
  const srv = createServer({ port: 0, pace: 0.05, limits: { createGapMs: 0, roomsPerIp: 1000 } });
  await srv.listen();
  try {
    await srv.wonDaily.ready; await srv.wonHistory.ready;
    const day = srv.wonDaily.today();
    srv.wonDaily.set('stuck', 10000);                 // 옛 방식으로 1만 원 그대로 남은 사람 (기록 없음) → 0
    srv.wonDaily.set('lost2k', 10000);                // 1만 넣고 8천 가지고 나감 → 2천
    srv.wonHistory.record('lost2k', { code: 'X', inn: 10000, out: 8000 });
    srv.wonDaily.set('winner', -6000);                // 딴 사람 → 그대로
    srv.wonHistory.record('winner', { code: 'X', inn: 10000, out: 12000 });
    const { Room, sanitizeSettings } = require('../server/room');
    const r = new Room({ code: 'FIXT01', settings: sanitizeSettings({ money: 'won', buyWon: 10000, sb: 100, bb: 200 }) });
    r.daily = srv.wonDaily;
    const { player: p1 } = r.join({ name: '앉음1', user: { id: 'seated', nickname: '앉음1', stats: { omok: { rating: 1000 } } } });
    const { player: p2 } = r.join({ name: '앉음2', user: { id: 'other', nickname: '앉음2', stats: { omok: { rating: 1000 } } } });
    r.players.forEach((p) => { p.ready = true; });
    r.start(r.hostId);
    srv.wonDaily.set('seated', 50000);                // 오전에 4만 넣고 나간 몫이 장부에 남아 있음
    srv.rooms.set(r.code, r);
    const out = await srv.fixWonLedger(day);
    assert.ok(out.changed);
    assert.equal(srv.wonDaily.used('stuck'), 0);
    assert.equal(srv.wonDaily.used('lost2k'), 2000, '2천 원 잃은 사람은 4만 8천 남음');
    assert.equal(srv.wonDaily.used('winner'), -6000);
    assert.equal(srv.wonDaily.used('seated'), 10000, '지금 테이블에 걸린 1만 원만');
    assert.equal(p1.riskDayIn, p1.riskIn);
    assert.deepEqual(await srv.fixWonLedger(day), { skipped: 'done' });
    assert.deepEqual(await srv.fixWonLedger('2000-01-01'), { skipped: 'day' });
    // 두 번째 바로잡기(다른 이름표): 토너먼트로 깎인 한도(기록 없음)를 돌려줌 · 기록된 손실은 그대로
    srv.wonDaily.set('tourney', 5000);
    const again = await srv.fixWonLedger(day, day + 'b');
    assert.ok(again.changed);
    assert.equal(srv.wonDaily.used('tourney'), 0);
    assert.equal(srv.wonDaily.used('lost2k'), 2000);
    assert.deepEqual(await srv.fixWonLedger(day, day + 'b'), { skipped: 'done' });
    r.clearAllTimers(); srv.rooms.delete(r.code); void p2;
  } finally { await srv.close(); }
});
