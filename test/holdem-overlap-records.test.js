'use strict';
// 배포 때 겹치는 두 서버가 친구 기록(토너먼트 · 일반 게임)과 홀덤 지갑을 서로 지우지 않게 (12/08 밤)
// 원인: Render 는 새 서버를 켠 뒤 예전 서버를 끄기까지 둘이 잠깐 같이 돌고, 둘 다 자기 목록 전체를 저장소에 덮어씀
//       → 늦게 저장한 서버가 상대 서버에서 끝난 게임 기록을 지움.
// 고친 것: ① 기록은 저장할 때마다 저장소 목록을 먼저 읽어 기록 번호로 합친 뒤 저장 (못 읽으면 덮지 않고 잠시 뒤 다시)
//          ② 새 서버는 45초 · 2분 · 5분 뒤 기록 · 지갑도 다시 저장 (예전 서버가 그 사이 새로 만든 것은 가져옴)
//          ③ 예전 서버도 꺼질 때 기록은 합쳐서 저장 (방금 끝난 게임이 빠지지 않게)
//          ④ 홀덤 지갑을 저장소에서 못 읽어 왔으면 저장하지 않음 (빈 지갑들로 전체를 덮지 않게)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createTourneyHistory } = require('../server/tourney-history');
const { createCashHistory } = require('../server/cash-history');
const { createHoldemPro } = require('../server/holdem-pro');
const { createServer } = require('../server/index');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const quiet = async (fn) => { const log = console.log; const err = console.error; console.log = () => {}; console.error = () => {}; try { return await fn(); } finally { console.log = log; console.error = err; } };
/** 실서버 저장소(Postgres)처럼 저장할 때마다 JSON 으로 바꿔 넣는 가짜 저장소 · fail 에 숫자를 넣으면 그만큼 읽기 실패 */
function fakeKv(init = {}) {
  const box = new Map(Object.entries(init).map(([k, v]) => [k, JSON.stringify(v)]));
  const kv = {
    fail: 0, reads: 0, writes: 0,
    get: async (k) => { kv.reads++; if (kv.fail > 0) { kv.fail--; throw new Error('저장소 연결 끊김'); } return box.has(k) ? JSON.parse(box.get(k)) : null; },
    set: async (k, v) => { kv.writes++; box.set(k, JSON.stringify(v)); },
    peek: (k) => (box.has(k) ? JSON.parse(box.get(k)) : null),
  };
  return kv;
}
const tour = (code, at, a = 'u1', b = 'u2') => ({ code, at, by: a, rows: [{ place: 1, name: '찬', uid: a }, { place: 2, name: '민', uid: b }] });
const cash = (code, at, a = 'u1', b = 'u2') => ({ code, at, by: a, rate: 1, rows: [{ name: '찬', uid: a, in: 10000, out: 15000 }, { name: '민', uid: b, in: 10000, out: 5000 }] });
const codes = (kv, key) => (kv.peek(key) || { list: [] }).list.map((e) => e.code).sort();

test('토너먼트 기록: 예전 서버(합치기 전 방식)가 덮어써도 새 서버가 다시 저장하면 양쪽 기록이 다 남는다', async () => {
  const kv = fakeKv({ tourneyHistory: { list: [{ id: 'AAA-100', code: 'AAA', at: 100, by: 'u1', rows: tour('AAA', 100).rows }] } });
  const N = createTourneyHistory({ kv });
  await N.ready;
  N.record(tour('BBB', 200));
  assert.equal(await N.flush(), true);
  assert.deepEqual(codes(kv, 'tourneyHistory'), ['AAA', 'BBB']);
  // 예전 서버(지금 실서버에 있는 방식)는 자기 목록(AAA + 자기가 끝낸 CCC)으로 통째로 덮어씀 → BBB 가 지워짐
  await kv.set('tourneyHistory', { list: [{ id: 'CCC-300', code: 'CCC', at: 300, by: 'u1', rows: tour('CCC', 300).rows }, { id: 'AAA-100', code: 'AAA', at: 100, by: 'u1', rows: tour('AAA', 100).rows }] });
  assert.deepEqual(codes(kv, 'tourneyHistory'), ['AAA', 'CCC']);
  // 새 서버가 다시 저장 → 셋 다
  assert.equal(await N.flush(), true);
  assert.deepEqual(codes(kv, 'tourneyHistory'), ['AAA', 'BBB', 'CCC']);
  assert.deepEqual(N.view('u1').recent.map((e) => e.code), ['CCC', 'BBB', 'AAA'], '예전 서버에서 끝난 것도 화면에 보이고 최근 것이 위');
  // 저장소에 이미 다 있으면 다시 쓰지 않음
  const w = kv.writes;
  await N.flush();
  assert.equal(kv.writes, w, '바뀐 게 없으면 쓰지 않음');
});

test('토너먼트 기록: 두 서버가 다 새 방식이면 저장 순서와 상관없이 둘 다 남고, 같은 기록은 한 번만', async () => {
  const kv = fakeKv();
  const N = createTourneyHistory({ kv }); const O = createTourneyHistory({ kv });
  await Promise.all([N.ready, O.ready]);
  N.record(tour('NEW', 500));
  O.record(tour('OLD', 400));
  await N.flush(); await O.flush();
  assert.deepEqual(codes(kv, 'tourneyHistory'), ['NEW', 'OLD']);
  await N.flush();
  assert.deepEqual(N.view('u1').recent.map((e) => e.code), ['NEW', 'OLD']);
  assert.equal(N.record(tour('OLD', 400)), null, '다른 서버에서 이미 남긴 기록은 다시 안 남김');
  assert.equal((kv.peek('tourneyHistory').list).length, 2);
});

test('토너먼트 기록: 저장소를 못 읽으면 덮어쓰지 않고, 처음에 못 읽었어도 나중에 합쳐서 저장한다', async () => {
  const kv = fakeKv({ tourneyHistory: { list: [{ id: 'AAA-100', code: 'AAA', at: 100, by: 'u1', rows: tour('AAA', 100).rows }] } });
  kv.fail = 1; // 켤 때 못 읽음
  const h = createTourneyHistory({ kv });
  await h.ready;
  assert.equal(h.view('u1').count, 0);
  h.record(tour('BBB', 200));
  kv.fail = 1; // 저장할 때도 한 번 못 읽음
  assert.equal(await h.flush(), false);
  assert.deepEqual(codes(kv, 'tourneyHistory'), ['AAA'], '못 읽은 채로는 덮지 않음 (지난 기록이 안 지워짐)');
  assert.equal(await h.flush(), true);
  assert.deepEqual(codes(kv, 'tourneyHistory'), ['AAA', 'BBB'], '다시 읽히면 합쳐서 저장');
  assert.equal(h.view('u1').count, 2);
});

test('토너먼트 기록: 400개를 넘으면 오래된 것부터 빠진다 (합칠 때도)', async () => {
  const kv = fakeKv({ tourneyHistory: { list: Array.from({ length: 400 }, (_, i) => ({ id: `K${i}-${i + 1}`, code: `K${i}`, at: i + 1, by: 'u1', rows: tour('K', 1).rows })) } });
  const h = createTourneyHistory({ kv });
  await h.ready;
  h.record(tour('NEW', 10000));
  await h.flush();
  const list = kv.peek('tourneyHistory').list;
  assert.equal(list.length, 400);
  assert.equal(list[0].code, 'NEW');
  assert.ok(!list.some((e) => e.code === 'K0'), '제일 오래된 것이 빠짐');
});

test('일반 게임 정산 기록도 같은 방식: 예전 서버가 덮어써도 다시 저장하면 둘 다 남는다', async () => {
  const kv = fakeKv();
  const N = createCashHistory({ kv });
  await N.ready;
  N.record(cash('N1', 200));
  await N.flush();
  await kv.set('cashHistory', { list: [{ id: 'O1-150', code: 'O1', at: 150, by: 'u1', rate: 1, hands: 3, rows: cash('O1', 150).rows, transfers: [] }] });
  await N.flush();
  assert.deepEqual(codes(kv, 'cashHistory'), ['N1', 'O1']);
  const me = N.stats('u1').get('u:u1');
  assert.deepEqual([me.n, me.wins, me.net], [2, 2, 10000], '친구 순위에도 예전 서버 게임이 들어감');
});

test('홀덤 지갑: 저장소에서 못 읽어 왔으면 저장하지 않고, 다시 읽히면 저장소 것을 바탕으로 이어서 저장한다', async () => {
  await quiet(async () => {
    const kv = fakeKv({ 'holdem:pro': { profiles: { 'u:u1': { name: '찬', wallet: 777777 } } } });
    kv.fail = 1;
    const pro = createHoldemPro({ kv, loadRetryMs: 200 });
    await pro.ready;
    assert.equal(pro.loadOk(), false);
    pro.me({ user: { id: 'u1' } }, '찬'); // 못 읽은 사이 들어온 사람 → 새 지갑으로 보임
    pro.me({ user: { id: 'u2' } }, '민'); // 처음 온 사람
    await pro.flush();
    assert.equal(await pro.sync(), false);
    assert.equal(kv.writes, 0, '못 읽은 동안은 한 번도 안 씀 (모두의 지갑을 덮지 않음)');
    assert.equal(kv.peek('holdem:pro').profiles['u:u1'].wallet, 777777);
    // 잠시 뒤 다시 읽힘 → 저장소에 있던 사람은 저장소 값, 그사이 처음 온 사람은 더해서 저장
    for (let i = 0; i < 50 && !pro.loadOk(); i++) await wait(20);
    assert.equal(pro.loadOk(), true);
    assert.equal(pro.profileOf('u:u1').wallet, 777777);
    await pro.flush();
    const saved = kv.peek('holdem:pro');
    assert.equal(saved.profiles['u:u1'].wallet, 777777, '원래 지갑 그대로');
    assert.ok(saved.profiles['u:u2'], '처음 온 사람도 남음');
  });
});

test('홀덤 지갑: 배포 뒤 다시 저장 — 예전 서버가 새로 만든 프로필은 가져오고, 나머지는 새 서버 값으로', async () => {
  await quiet(async () => {
    const kv = fakeKv();
    const N = createHoldemPro({ kv });
    await N.ready;
    N.me({ user: { id: 'u1' } }, '찬');
    await N.flush();
    N.profileOf('u:u1').wallet = 123456; // 새 서버에서 바뀐 지갑 (아직 저장 전)
    // 예전 서버가 덮어씀: 옛 u1 + 그 사이 처음 온 u9 (다시보기 1개 · 초대 코드)
    const old = kv.peek('holdem:pro');
    old.profiles['u:u1'].wallet = 1;
    old.profiles['u:u9'] = { ...old.profiles['u:u1'], name: '새친구', wallet: 5000, replays: ['r9'], code: 'NINE99' };
    old.replays = { r9: { id: 'r9', at: 1, seats: [] } };
    old.codes = { NINE99: 'u:u9' };
    await kv.set('holdem:pro', old);
    assert.equal(await N.sync(), true);
    const now = kv.peek('holdem:pro');
    assert.equal(now.profiles['u:u1'].wallet, 123456, '새 서버 값이 이김');
    assert.equal(now.profiles['u:u9'].wallet, 5000, '예전 서버에서 처음 온 사람은 가져옴');
    assert.ok(kv.peek('holdem:replays').r9, '그 사람 다시보기도 (다시보기는 따로 저장)');
    assert.equal(now.replays, undefined, '프로필 묶음엔 다시보기를 안 넣음');
    assert.equal(now.codes.NINE99, 'u:u9', '초대 코드도');
    assert.equal(N.profileOf('u:u9').name, '새친구');
  });
});

test('홀덤 다시보기: 예전 방식(프로필 묶음 안)은 처음에 따로 옮기고 · 그 뒤로는 다시보기가 바뀐 때만 다시보기 묶음을 저장', async () => {
  await quiet(async () => {
    const kv = fakeKv();
    const first = createHoldemPro({ kv });
    await first.ready;
    first.me({ user: { id: 'u1' } }, '찬');
    await first.flush();
    const old = kv.peek('holdem:pro'); // 예전 서버가 저장한 모양: 다시보기가 묶음 안에
    old.profiles['u:u1'].wallet = 5000; old.profiles['u:u1'].replays = ['r1'];
    old.replays = { r1: { id: 'r1', at: 1, seats: [] } };
    await kv.set('holdem:pro', old);
    await kv.set('holdem:replays', {});
    const pro = createHoldemPro({ kv });
    await pro.ready;
    pro.me({ user: { id: 'u1' } }, '찬');
    await pro.flush();
    assert.ok(kv.peek('holdem:replays').r1, '예전 다시보기가 따로 옮겨짐');
    assert.equal(kv.peek('holdem:pro').replays, undefined, '프로필 묶음엔 이제 다시보기가 없음');
    assert.equal(kv.peek('holdem:pro').profiles['u:u1'].wallet, 5000);
    // 다시 켜도 다시보기 그대로
    const again = createHoldemPro({ kv });
    await again.ready;
    assert.ok(again.profileOf('u:u1'));
    const w0 = kv.writes;
    again.me({ user: { id: 'u2' } }, '민'); // 프로필만 바뀜
    await again.flush();
    assert.equal(kv.writes - w0, 1, '다시보기가 안 바뀌었으면 프로필 묶음만 저장');
    assert.ok(kv.peek('holdem:replays').r1, '다시보기는 그대로 남음');
  });
});

test('서버: 배포 뒤 다시 저장에 친구 기록 · 지갑이 들어가고, 꺼질 때는 새 서버가 켜져 있어도 기록만은 합쳐서 저장', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overlap-'));
  const file = path.join(dir, 'rooms.json');
  const srv = createServer({ port: 0, dataFile: file, bootGuard: true });
  const kv = srv.site.store;
  try {
    for (let i = 0; i < 100; i++) { const v = await kv.getKv('bootId'); if (v && v.id === srv.bootId) break; await wait(10); }
    await Promise.all([srv.tourneyHistory.ready, srv.cashHistory.ready, srv.pro.ready]);
    srv.tourneyHistory.record(tour('T1', 100));
    srv.cashHistory.record(cash('C1', 100));
    await srv.tourneyHistory.flush(); await srv.cashHistory.flush();
    // 예전 서버가 덮어씀
    await kv.setKv('tourneyHistory', { list: [{ id: 'T0-50', code: 'T0', at: 50, by: 'u1', rows: tour('T0', 50).rows }] });
    await kv.setKv('cashHistory', { list: [] });
    await kv.setKv('holdem:pro', { profiles: { 'u:old': { name: '옛', wallet: 1 } } });
    await quiet(() => srv.reflush());
    const tl = (await kv.getKv('tourneyHistory')).list.map((e) => e.code).sort();
    assert.deepEqual(tl, ['T0', 'T1']);
    assert.deepEqual((await kv.getKv('cashHistory')).list.map((e) => e.code), ['C1']);
    assert.ok((await kv.getKv('holdem:pro')).profiles['u:old'], '지갑도 다시 저장 (예전 서버 프로필 가져옴)');
    // 더 새 서버가 켜짐 → 이 서버는 꺼질 때 방 · 장부 · 지갑은 안 덮지만, 방금 끝난 게임 기록은 합쳐서 남김
    await kv.setKv('bootId', { id: 'new-server', at: Date.now() });
    await kv.setKv('tourneyHistory', { list: [{ id: 'T9-900', code: 'T9', at: 900, by: 'u1', rows: tour('T9', 900).rows }] });
    srv.tourneyHistory.record(tour('T2', 200));
    await quiet(() => srv.shutdown());
    const after = (await kv.getKv('tourneyHistory')).list.map((e) => e.code).sort();
    assert.deepEqual(after, ['T0', 'T1', 'T2', 'T9'], '새 서버 기록(T9)도 안 지우고 방금 끝난 것(T2)도 남김');
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
