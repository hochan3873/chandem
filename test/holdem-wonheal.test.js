'use strict';
// 하루 한도 장부 바로잡기 (12/08 준영 님: 새벽에 5만 넣고 4만 9천 들고 나와 실제로는 1천 원쯤 잃었는데 '오늘 한도 다 씀')
// 원인: 배포 때 새 서버가 켜진 뒤에도 예전 서버가 잠깐 더 돌다가 꺼지면서 옛 장부로 저장소를 덮어씀 → 다음 배포 때 옛 값(5만)이 되살아남
// 고친 것: ① 장부가 '그날 넣은 돈의 최대치(기록 + 앉아 있는 방 + 진행 중 토너먼트)'보다 크면 낮춤 (올리지는 않음)
//          ② 새 서버가 켜지면 서버 번호를 적고, 예전 서버는 꺼질 때 번호가 자기 것이 아니면 마지막 저장을 건너뜀
//          ③ 운영자 화면에서 한 사람 장부를 보고 바로잡기
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.MASTER_USERS = 'wonboss';
const { createServer } = require('../server/index');
const { createWonDaily, kstDay } = require('../server/won-daily');
const { createWonHistory } = require('../server/won-history');

const T = Date.UTC(2026, 11, 8, 3); // 2026-12-08 12:00 (한국 시간)
const DAY = '2026-12-08';
const tick = () => new Promise((r) => setImmediate(r));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const quiet = async (fn) => { const log = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = log; } };

test('장부 바로잡기: 기준보다 100원 넘게 크면 기준으로 낮추고 · 올리지는 않고 · 기준이 없거나 이상하면 그대로', async () => {
  await quiet(async () => {
    const d = createWonDaily({ now: () => T });
    assert.equal(kstDay(T), DAY);
    d.set('a', 50000); d.set('b', 1050); d.set('c', -6000); d.set('d', 3000);
    assert.equal(d.used('a'), 50000, '기준을 걸기 전에는 그대로');
    const B = { a: 1000, b: 1000, c: 0, d: 5000 };
    const seen = [];
    d.setBound((id, day) => { seen.push(day); return B[id] || 0; });
    assert.equal(d.raw('a'), 50000, 'raw 는 바로잡지 않음');
    assert.equal(d.used('a'), 1000, '5만 → 기록대로 1천');
    assert.equal(d.used('b'), 1050, '100원 차이까지는 그대로');
    assert.equal(d.used('c'), -6000, '딴 돈(마이너스)은 그대로');
    assert.equal(d.used('d'), 3000, '기준보다 작으면 올리지 않음');
    assert.ok(seen.every((x) => x === DAY), '오늘 날짜로 물어봄');
    d.set('e', 20000);
    assert.equal(d.healAll(), 1, '한 번에 훑어서 e 만 고침');
    assert.equal(d.raw('e'), 0);
    assert.equal(d.all().e, undefined, '0이 되면 장부에서 빠짐');
    assert.deepEqual(d.heals().map((h) => [h.id, h.before, h.after]), [['e', 20000, 0], ['a', 50000, 1000]]);
    // 기준이 에러를 내거나 숫자가 아니면 안 고침
    d.set('f', 30000);
    d.setBound(() => { throw new Error('boom'); });
    assert.equal(d.used('f'), 30000);
    d.setBound(() => NaN);
    assert.equal(d.used('f'), 30000);
    d.setBound(null);
    assert.equal(d.used('f'), 30000, '기준을 끄면 안 고침');
    assert.equal(d.healAll(), 0);
  });
});

test('저장소를 제대로 읽었는지 (loadOk): 못 읽으면 false · 읽으면 true · 저장소 없으면 true', async () => {
  const bad = { get: async () => { throw new Error('db down'); }, set: async () => {} };
  const good = { get: async () => null, set: async () => {} };
  const d1 = createWonDaily({ now: () => T, kv: bad }); const h1 = createWonHistory({ now: () => T, kv: bad });
  await d1.ready; await h1.ready;
  assert.equal(d1.loadOk(), false); assert.equal(h1.loadOk(), false);
  const d2 = createWonDaily({ now: () => T, kv: good }); const h2 = createWonHistory({ now: () => T, kv: good });
  await d2.ready; await h2.ready;
  assert.equal(d2.loadOk(), true); assert.equal(h2.loadOk(), true);
  assert.equal(createWonDaily({ now: () => T }).loadOk(), true);
  assert.equal(createWonHistory({ now: () => T }).loadOk(), true);
});

test('기록의 그날 (넣은 돈 − 가지고 나간 돈): 여러 번 앉은 것을 합치고 · 다른 날·모르는 아이디는 0', () => {
  let t = T;
  const h = createWonHistory({ now: () => t });
  h.record('u', { inn: 50000, out: 49000 });
  h.record('u', { inn: 10000, out: 12000 });
  assert.equal(h.dayNet('u', DAY), -1000);
  assert.equal(h.dayNet('u', '2026-12-07'), 0);
  assert.equal(h.dayNet('nobody', DAY), 0);
  t = T + 86400e3;
  h.record('u', { inn: 5000, out: 0 });
  assert.equal(h.dayNet('u', '2026-12-09'), 5000);
  assert.equal(h.dayNet('u', DAY), -1000);
});

test('준영 님 경우: 서버를 다시 켰을 때 장부에 옛 값(5만)이 남아 있어도 기록(1천 원 잃음)에 맞춰 바로잡는다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wonheal-'));
  const day = { in: 0, out: 0, win: 0, lose: 0, n: 0 };
  const rec = (inn, out) => ({ tot: { ...day, in: inn, out, lose: Math.max(0, inn - out), win: Math.max(0, out - inn), n: 1 }, days: { [DAY]: { ...day, in: inn, out, lose: Math.max(0, inn - out), win: Math.max(0, out - inn), n: 1 } }, recent: [] });
  fs.writeFileSync(path.join(dir, 'site.json'), JSON.stringify({
    kv: {
      wonDaily: { day: DAY, used: { junyoung: 50000, lost2k: 10000, winner: -6000, ghost: 30000 } },
      wonHistory: { since: DAY, users: { junyoung: rec(50000, 49000), lost2k: rec(10000, 8000) } },
    },
  }));
  const srv = await quiet(async () => {
    const s = createServer({ port: 0, dataFile: path.join(dir, 'rooms.json'), wonHeal: true, now: () => T });
    await s.roomsReady(); await s.wonDaily.ready; await s.wonHistory.ready; await tick(); await tick();
    return s;
  });
  try {
    assert.equal(srv.wonDaily.raw('junyoung'), 1000, '5만 → 1천 (실제로 잃은 돈)');
    assert.equal(srv.wonDaily.raw('lost2k'), 2000, '1만 → 2천');
    assert.equal(srv.wonDaily.raw('winner'), -6000, '딴 사람은 그대로');
    assert.equal(srv.wonDaily.raw('ghost'), 0, '기록도 자리도 없는 옛 값은 0');
    assert.ok(srv.wonDaily.heals().some((h) => h.id === 'junyoung' && h.before === 50000 && h.after === 1000));
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('게임 중에도: 앉아 있는 방 · 진행 중 토너먼트에 넣은 돈은 그대로 두고, 그보다 큰 옛 값만 낮춘다', async () => {
  const srv = createServer({ port: 0, pace: 0.05, limits: { createGapMs: 0, roomsPerIp: 1000 }, wonHeal: true });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  const { io: connect } = require('socket.io-client');
  const socks = [];
  const mk = () => { const s = connect(base, { transports: ['websocket'], forceNew: true }); s.call = (e, d) => new Promise((r) => s.emit(e, d, r)); socks.push(s); return s; };
  const signup = async (u) => (await (await fetch(base + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret12', nickname: u.slice(-6) }) })).json());
  try {
    await srv.roomsReady(); await srv.wonDaily.ready; await srv.wonHistory.ready; await tick();
    const W = srv.wonDaily;
    const today = W.today();
    // 일반 실제 돈 방
    const a = await signup('healcash1'); const b = await signup('healcash2');
    const cr = await mk().call('room:create', { auth: a.token, settings: { money: 'won', buyWon: 10000, sb: 100, bb: 200 } });
    assert.equal(cr.ok, true, cr.message);
    const jb = await mk().call('room:join', { auth: b.token, code: cr.code });
    assert.equal(jb.ok, true, jb.message);
    const A = srv.rooms.get(cr.code);
    A.players.forEach((p) => { p.ready = true; });
    A.start(A.hostId);
    assert.equal(W.used(a.user.id), 10000);
    assert.equal(Math.round(srv.wonBound(a.user.id, today)), 10000, '앉아 있는 방에 넣은 1만 원');
    await quiet(async () => {
      W.set(a.user.id, 50000);
      assert.equal(W.used(a.user.id), 10000, '앉아 있는 1만 원은 남기고 옛 값만 낮춤');
    });
    const pa = A.players.find((p) => p.userId === a.user.id);
    A.leave(pa.id, '나갔어요');
    const net = srv.wonHistory.dayNet(a.user.id, today);
    assert.equal(W.used(a.user.id), net, '나가면 기록과 같아짐');
    await quiet(async () => {
      W.set(a.user.id, 50000);
      assert.equal(W.used(a.user.id), net);
    });
    // 실제 돈 토너먼트
    const c = await signup('healtour1'); const d = await signup('healtour2'); const e = await signup('healtour3');
    const tc = await mk().call('room:create', { auth: c.token, settings: { mode: 'tournament', money: 'won', buyWon: 10000, levelMinutes: 5, reentryLevels: 3, rebuyMax: 2, payout: '70/30' } });
    assert.equal(tc.ok, true, tc.message);
    for (const u of [d, e]) { const j = await mk().call('room:join', { auth: u.token, code: tc.code }); assert.equal(j.ok, true, j.message); }
    const R = srv.rooms.get(tc.code);
    R.players.forEach((p) => { p.ready = true; });
    R.start(R.hostId);
    assert.equal(W.used(c.user.id), 10000);
    assert.equal(Math.round(srv.wonBound(c.user.id, today)), 10000, '토너먼트 참가비 1만 원');
    await quiet(async () => {
      W.set(c.user.id, 50000);
      assert.equal(W.used(c.user.id), 10000, '토너먼트 참가비는 남김');
      W.set('ghost', 30000);
      assert.equal(W.used('ghost'), 0);
    });
    for (const r of srv.rooms.values()) { try { r.clearAllTimers(); } catch {} }
  } finally { socks.forEach((s) => s.close()); await srv.close(); }
});

test('12/12 하루 한도 고정으로 바꿀 때 한 번만: 지난날에서 넘어온 딴 돈은 없애고 · 오늘 딴 돈 · 잃은 돈은 그대로', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'woncarry-'));
  const day = { in: 0, out: 0, win: 0, lose: 0, n: 0 };
  const rec = (inn, out) => ({ tot: { ...day, in: inn, out, lose: Math.max(0, inn - out), win: Math.max(0, out - inn), n: 1 }, days: { [DAY]: { ...day, in: inn, out, lose: Math.max(0, inn - out), win: Math.max(0, out - inn), n: 1 } }, recent: [] });
  fs.writeFileSync(path.join(dir, 'site.json'), JSON.stringify({
    kv: {
      // oldwin: 어제까지 딴 8만 원이 넘어옴(오늘 기록 없음) · mixed: 넘어온 딴 돈 5만 + 오늘 1만 원 땀 · todaywin: 오늘만 3만 원 땀 · loser: 오늘 2만 원 잃음 · oldwin2: 넘어온 3만 + 오늘 1만 원 잃음
      wonDaily: { day: DAY, used: { oldwin: -80000, mixed: -60000, todaywin: -30000, loser: 20000, oldwin2: -20000 } },
      wonHistory: { since: DAY, users: { mixed: rec(10000, 20000), todaywin: rec(20000, 50000), loser: rec(30000, 10000), oldwin2: rec(20000, 10000) } },
    },
  }));
  const file = path.join(dir, 'rooms.json');
  const srv = await quiet(async () => {
    const s = createServer({ port: 0, dataFile: file, wonCarryFix: true, now: () => T });
    await s.roomsReady(); await s.wonDaily.ready; await s.wonHistory.ready;
    for (let i = 0; i < 100 && !(await s.site.store.getKv('wonCarryOff')); i++) await wait(10);
    return s;
  });
  try {
    const W = srv.wonDaily;
    assert.equal(await srv.site.store.getKv('wonCarryOff'), DAY, '한 번 했다고 적어 둠');
    assert.equal(W.raw('oldwin'), 0, '넘어온 딴 돈만 있던 사람은 0 → 오늘 5만 원');
    assert.equal(W.raw('mixed'), -10000, '오늘 딴 1만 원은 남김');
    assert.equal(W.raw('todaywin'), -30000, '오늘 딴 돈은 그대로');
    assert.equal(W.raw('loser'), 20000, '잃은 사람은 그대로');
    assert.equal(W.raw('oldwin2'), 0, '오늘 잃은 기록이 있어도 마이너스였던 사람은 0까지만');
    // 두 번째 켤 때는 안 함 (오늘 새로 딴 돈을 지우지 않게)
    W.set('later', -40000);
    assert.deepEqual(await quiet(() => srv.dropWonCarry()), { skipped: 'done' });
    assert.equal(W.raw('later'), -40000);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('바로잡기를 안 켠 서버(기본값 · 시험용)는 장부를 그대로 둔다', async () => {
  const srv = createServer({ port: 0 });
  try {
    await srv.roomsReady(); await srv.wonDaily.ready; await srv.wonHistory.ready; await tick();
    srv.wonDaily.set('someone', 50000);
    assert.equal(srv.wonDaily.used('someone'), 50000);
  } finally { await srv.close(); }
});

test('배포 때 겹치는 두 서버: 새 서버 번호가 적혀 있으면 예전 서버는 꺼질 때 장부·방을 저장하지 않는다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bootguard-'));
  const file = path.join(dir, 'rooms.json');
  const srv = createServer({ port: 0, dataFile: file, bootGuard: true });
  const kv = srv.site.store;
  try {
    for (let i = 0; i < 100; i++) { const v = await kv.getKv('bootId'); if (v && v.id === srv.bootId) break; await wait(10); }
    assert.equal((await kv.getKv('bootId')).id, srv.bootId, '켜지면 서버 번호를 적음');
    await srv.roomsReady(); await srv.wonDaily.ready;
    srv.wonDaily.add('u1', 50000);
    await srv.wonDaily.flush();
    // 아직 내 번호 → 꺼질 때 저장함
    await kv.setKv('wonDaily', { day: srv.wonDaily.today(), used: { u1: 7 } });
    await quiet(() => srv.shutdown());
    assert.deepEqual({ ...(await kv.getKv('wonDaily')).used }, { u1: 50000 });
    // 새 서버가 켜져 번호를 바꿈 → 예전 서버는 꺼질 때 아무것도 덮어쓰지 않음
    await kv.setKv('bootId', { id: 'new-server', at: Date.now() });
    await kv.setKv('wonDaily', { day: srv.wonDaily.today(), used: { u1: 1000 } });
    fs.writeFileSync(file, '{"marker":"new-server-rooms"}');
    await quiet(() => srv.shutdown());
    assert.deepEqual({ ...(await kv.getKv('wonDaily')).used }, { u1: 1000 }, '새 서버 장부를 옛 값으로 덮지 않음');
    assert.equal(fs.readFileSync(file, 'utf8'), '{"marker":"new-server-rooms"}', '방 저장 파일도 그대로');
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('운영자 화면: 한 사람의 오늘 실제 돈 한도 장부를 보고 기록에 맞춰 낮출 수 있다 (마스터만)', async () => {
  const srv = createServer({ port: 0, pace: 0.05, limits: { createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  let ip = 10;
  const call = async (method, p, token, body) => {
    const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.9.0.${ip++}`, ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...(await r.json()) };
  };
  const signup = async (u) => call('POST', '/api/auth/signup', null, { username: u, password: 'secret12', nickname: u.slice(-6) });
  try {
    const boss = await signup('wonboss'); const jy = await signup('wonjunyoung'); const other = await signup('wonnobody');
    assert.equal(boss.ok, true, boss.message);
    await srv.wonDaily.ready; await srv.wonHistory.ready;
    srv.wonHistory.record(jy.user.id, { code: 'ABCD', inn: 50000, out: 49000 });
    srv.wonDaily.set(jy.user.id, 50000);
    const v = await call('GET', '/api/admin/users/wonjunyoung/won', boss.token);
    assert.equal(v.ok, true, v.message);
    assert.deepEqual([v.won.stored, v.won.bound, v.won.left, v.won.cap], [50000, 1000, 0, 30000]); // 한도는 12/12부터 3만
    assert.equal(v.won.history.in, 50000);
    assert.equal((await call('GET', '/api/admin/users/wonjunyoung/won', other.token)).status, 403, '마스터만');
    const f = await call('POST', '/api/admin/users/wonjunyoung/won-fix', boss.token, {});
    assert.equal(f.ok, true, f.message);
    assert.deepEqual([f.won.stored, f.won.left], [1000, 29000]);
    assert.equal(srv.wonDaily.raw(jy.user.id), 1000);
    assert.equal((await call('POST', '/api/admin/users/wonjunyoung/won-fix', boss.token, {})).ok, false, '이미 맞으면 안 바꿈');
    assert.equal((await call('POST', '/api/admin/users/wonjunyoung/won-fix', boss.token, { to: -5 })).ok, false, '음수는 안 됨');
    const log = await call('GET', '/api/admin/log', boss.token);
    assert.ok(log.log.some((e) => e.action === 'user.won_fix' && e.target === 'wonjunyoung'));
  } finally { await srv.close(); }
});
