'use strict';
// 실제 돈 방: 리바인은 1번에 1원~2만 원 중 선택 · 한 사람이 넣는 돈 합계 최대 3만 원 (12/12 사장님: 5만 → 3만)
const test = require('node:test');
const assert = require('node:assert/strict');
const { Room, sanitizeSettings, wonRateOf, capStartChips } = require('../server/room');

// 실제 돈 방은 로그인한 사람만 앉으니 시험 손님도 로그인한 사람으로
const member = (id) => ({ id, stats: { omok: { rating: 1000 } } });

function wonRoom(extra = {}) {
  let T = 1_000_000;
  const room = new Room({ code: 'WCAPXX', settings: sanitizeSettings({ money: 'won', sb: 100, bb: 200, rebuyMax: 9, ...extra }), now: () => T, pace: 0.001 });
  const ps = [];
  for (let i = 0; i < 3; i++) { const { player } = room.join({ name: 'P' + i, user: member('u' + i) }); room.connect(player.id); player.ready = true; ps.push(player); }
  room.hostId = ps[0].id;
  return { room, ps };
}

test('원 방: 리바인은 방장 설정과 상관없이 1원~2만 원 · 1인 금액은 최대 3만 원', () => {
  const a = sanitizeSettings({ money: 'won', buyWon: 30000, rebuyAmount: 90000, rebuyFlex: false, rebuyLo: 5000, rebuyHi: 90000 });
  assert.deepEqual([a.rebuyFlex, a.rebuyLo, a.rebuyHi, a.rebuyAmount], [true, 1, 20000, 20000]);
  assert.equal(sanitizeSettings({ money: 'won', buyWon: 5000 }).rebuyAmount, 5000);
  assert.equal(sanitizeSettings({ money: 'won', buyWon: 100000 }).buyWon, 30000);
  assert.equal(sanitizeSettings({ money: 'won', buyWon: 50000 }).buyWon, 30000, '예전 5만 원 방도 3만 원으로');
  // 게임머니 방은 그대로
  assert.equal(sanitizeSettings({ startChips: 1000, rebuyAmount: 3000 }).rebuyAmount, 3000);
});

test('원 방: 시작 1만 + 리바인 1만 + 1만 = 3만에서 더 못 넣는다', () => {
  const { room, ps } = wonRoom({ buyWon: 10000 });
  room.start(ps[0].id);
  const p = ps[1];
  assert.equal(p.totalBuyIn, 10000);
  assert.equal(room.capLeft(p), 20000);
  p.totalBuyIn += 10000; // 리바인 1번 한 셈
  assert.equal(room.capLeft(p), 10000);
  p.totalBuyIn += 10000;
  assert.equal(room.capLeft(p), 0);
  assert.equal(room.canAddon(p), false);
  assert.throws(() => room.addon(p.id, 1000), /3만|30,000/);
  assert.throws(() => room.rebuy(p.id), /./);
  assert.equal(room.viewFor(p.id).me.capLeft, 0);
  room.clearAllTimers();
});

test('원 방: 상한에 가까우면 리바인·칩 추가는 남은 만큼만', () => {
  const { room, ps } = wonRoom({ buyWon: 20000 });
  room.start(ps[0].id);
  const p = ps[1];
  assert.equal(room.capLeft(p), 10000);
  assert.throws(() => room.addon(p.id, 20000), /10,000/);
  room.addon(p.id, 10000);
  assert.equal(p.pendingAdd, 10000);
  assert.equal(room.capLeft(p), 0);
  room.clearAllTimers();
});

test('게임머니 방: 정산 환산(원)을 적어도 한도·상한·로그인 없음 (12/12 사장님 「설마 게임머니도 못하나 오바」)', () => {
  const set = { money: 'chips', startChips: 5000, sb: 50, bb: 100, settlePer: 1000, settleValue: 10000, settleUnit: '원' }; // 칩 1000개 = 1만 원 → 5만 원어치
  assert.equal(wonRateOf(sanitizeSettings(set)), 0);
  assert.equal(capStartChips(sanitizeSettings(set)).startChips, 5000, '시작 칩을 줄이지 않음');
  for (const u of ['천원', '만원', '']) assert.equal(wonRateOf(sanitizeSettings({ ...set, settleUnit: u })), 0);
  const { room, ps } = wonRoom(set);
  assert.equal(room.needLogin(), false);
  assert.deepEqual(room.computeSettlement ? [room.settings.settlePer, room.settings.settleValue, room.settings.settleUnit] : null, [1000, 10000, '원'], '정산 환산 값은 그대로 남음 (정산표에 보여 줌)');
  room.start(ps[0].id);
  assert.equal(room.capLeft(ps[1]), Infinity);
  assert.equal(room.viewFor(ps[1].id).me.won, null, '한도 표시 없음');
  // 환산 없는 게임머니 방: 상한 없음
  const { room: r2, ps: q } = wonRoom({ money: 'chips', startChips: 1000, settleValue: 0 });
  r2.start(q[0].id);
  assert.equal(r2.capLeft(q[1]), Infinity);
  room.clearAllTimers(); r2.clearAllTimers();
});

test('게임머니 방은 한도·로그인 없음 (12/07 밤에 걸었다가 12/08 사장님 말씀으로 되돌림) · 토너먼트·오목도 없음', () => {
  assert.equal(capStartChips(sanitizeSettings({ money: 'chips', startChips: 1_000_000, sb: 100, bb: 200 })).startChips, 1_000_000);
  assert.equal(wonRateOf(sanitizeSettings({ money: 'chips', startChips: 1000 })), 0);
  assert.equal(wonRateOf({ money: 'chips', mode: 'tournament' }), 0);
  assert.equal(wonRateOf({ money: 'chips', game: 'omok' }), 0);
  assert.equal(wonRateOf({ money: 'won' }), 1);
  const { room, ps } = wonRoom({ money: 'chips', startChips: 1_000_000, settleValue: 0 });
  assert.equal(room.needLogin(), false);
  const { player: g } = room.join({ name: '손님' });
  assert.equal(g.role, 'player', '손님도 게임머니 방엔 앉음');
  room.leave(g.id);
  room.start(ps[0].id);
  assert.equal(room.capLeft(ps[1]), Infinity);
  assert.equal(room.viewFor(ps[1].id).me.won, null, '한도 표시 없음');
  room.clearAllTimers();
});

test('원 방: 리바인·칩 추가를 겹쳐 신청해 한 번에 2만 원 넘게 넣을 수 없다 (사장님 12/07)', () => {
  const { room, ps } = wonRoom({ buyWon: 10000 });
  room.start(ps[0].id);
  // 칩 추가 2만 신청 뒤 또 추가 → 막힘
  const a = ps[1];
  room.addon(a.id, 20000);
  assert.equal(room.canAddon(a), false);
  assert.throws(() => room.addon(a.id, 1000), /한 번에 2만 원/);
  // 리바인 신청 뒤 칩 추가 → 막힘
  const b = ps[2]; b.stack = 100;
  room.rebuy(b.id, 20000);
  assert.equal(room.canAddon(b), false);
  assert.throws(() => room.addon(b.id, 5000), /한 번에 2만 원/);
  // 칩 추가 신청 뒤 리바인 → 막힘
  const c = ps[3] || ps[0]; c.stack = 100;
  room.addon(c.id, 1000);
  assert.equal(room.canRebuy(c), false);
  assert.throws(() => room.rebuy(c.id, 20000), /한 번에 2만 원/);
  room.clearAllTimers();
});

test('원 방: 리바인 금액을 고르면 그만큼 · 2만 원 넘게는 안 됨', () => {
  const { room, ps } = wonRoom({ buyWon: 10000 });
  room.start(ps[0].id);
  const p = ps[1]; p.stack = 100;
  room.rebuy(p.id, 7000);
  assert.equal(p.pendingRebuy, 7000);
  const q = ps[2]; q.stack = 100;
  room.rebuy(q.id, 30000); // 범위 밖이면 기본값(1인 금액 1만 원)
  assert.equal(q.pendingRebuy, 10000);
  assert.ok(room.addonLimit() <= 20000);
  // 몰아 사기 안 됨: 2만 원 넘게 한 번에 못 삼
  const { room: r2, ps: z } = wonRoom({ buyWon: 5000 });
  r2.start(z[0].id);
  z[1].stack = 10;
  r2.rebuy(z[1].id, 40000);
  assert.equal(z[1].pendingRebuy, 5000); // 범위 밖 → 기본값(1인 금액)
  assert.throws(() => r2.addon(z[2].id, 25000), /2(0,000|만)/); // 1인 상한(3만)엔 안 걸려도 한 번에 2만 원 넘게는 안 됨
  r2.addon(z[2].id, 20000);
  assert.equal(z[2].pendingAdd, 20000);
  r2.clearAllTimers();
  room.clearAllTimers();
});

test('하루 상한: 같은 아이디는 방을 바꿔도 하루 3만 원까지 (내일 0시에 다시)', async () => {
  const { createWonDaily } = require('../server/won-daily');
  let T = Date.UTC(2026, 11, 7, 3); // 한국 12/07 낮 12시
  const store = {};
  const daily = createWonDaily({ now: () => T, kv: { get: async (k) => store[k] || null, set: async (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); } } });
  await daily.ready;
  const mk = (buyWon) => {
    const { room, ps } = wonRoom({ buyWon });
    room.daily = daily;
    ps.forEach((p, i) => { p.userId = 'u' + i; });
    return { room, ps };
  };
  // 방 A: 시작 2만 원
  const A = mk(20000);
  A.room.start(A.ps[0].id);
  assert.equal(daily.used('u1'), 20000);
  assert.equal(A.room.capLeft(A.ps[1]), 10000);
  // 방 B: 시작 2만 원이지만 오늘 남은 건 1만 원 → 남은 1만 원만 들고 앉는다 (사장님 12/08: 남은 한도로 다음에도 참여)
  const B = mk(20000);
  assert.equal(B.room.seatBlock(B.ps[1]), null);
  B.room.start(B.ps[0].id);
  assert.ok(B.ps[1].stack <= 10000 && B.ps[1].stack >= 9800); // 블라인드를 냈을 수 있음
  assert.equal(B.ps[1].totalBuyIn, 10000);
  assert.equal(daily.used('u1'), 30000);
  assert.equal(B.room.capLeft(B.ps[1]), 0);
  // 방 C: 오늘 3만 원을 다 씀 → 못 앉음
  const C = mk(10000);
  assert.match(C.room.seatBlock(C.ps[1]), /하루|오늘/);
  assert.throws(() => C.room.start(C.ps[0].id), /./); // 다 관전으로 → 사람이 모자라 시작 못 함
  assert.throws(() => B.room.addon(B.ps[1].id, 1000), /오늘/);
  // 비회원(아이디 없음)은 방 안 3만 원 상한만 (B 에서 1만 원 넣음 → 2만 원 남음)
  B.ps[2].userId = undefined;
  assert.equal(B.room.capLeft(B.ps[2]), 20000);
  // 저장 → 다시 켜도 이어짐
  await daily.flush();
  const again = createWonDaily({ now: () => T, kv: { get: async (k) => store[k] || null, set: async () => {} } });
  await again.ready;
  assert.equal(again.used('u1'), 30000);
  // 한국 시간 다음 날 0시가 지나면 새로
  T = Date.UTC(2026, 11, 7, 15, 1);
  assert.equal(daily.used('u1'), 0);
  assert.equal(again.used('u1'), 0);
  for (const x of [A, B, C]) x.room.clearAllTimers();
});

test('하루 한도: 어제부터 열린 방에서도 날이 바뀌면 오늘 한도로 리바인 · 못 하면 이유를 알려 줌 (사장님 12/08)', async () => {
  const { createWonDaily } = require('../server/won-daily');
  let T = Date.UTC(2026, 11, 7, 12); // 한국 12/07 밤 9시
  const store = {};
  const daily = createWonDaily({ now: () => T, kv: { get: async (k) => store[k] || null, set: async (k, v) => { store[k] = v; } } });
  await daily.ready;
  const { room, ps } = wonRoom({ buyWon: 10000, rebuyMax: 9 });
  room.daily = daily; ps.forEach((p, i) => { p.userId = 'u' + i; });
  room.start(ps[0].id);
  const p = ps[1];
  p.totalBuyIn = 30000; // 어제 이 방에서 3만 원을 다 넣음
  daily.add('u1', 20000);
  assert.equal(room.capLeft(p), 0);
  p.stack = 0;
  assert.match(room.rebuyWhy(p), /오늘/);
  T = Date.UTC(2026, 11, 8, 2); // 다음 날 낮
  assert.equal(room.capLeft(p), 30000, '방 합계가 어제 3만이어도 오늘 한도 3만이 새로');
  assert.equal(room.canRebuy(p), true);
  assert.equal(room.rebuyWhy(p), null);
  room.settings.rebuyEnabled = false;
  assert.match(room.rebuyWhy(p), /꺼/);
  room.clearAllTimers();
});

test('실제 돈 방: 손님(로그인 안 함)은 관전만 · 로그인하면 앉는다 · (테스트 스위치를 끄면) 환산 없는 게임머니 방은 손님도 앉는다', () => {
  const { room, ps } = wonRoom({ buyWon: 10000 });
  assert.equal(room.needLogin(), true);
  const { player: g } = room.join({ name: '손님' });
  room.connect(g.id);
  assert.notEqual(g.role, 'player', '손님은 관전으로 들어옴');
  assert.match(room.seatBlock(g), /로그인/);
  assert.equal(room.viewFor(g.id).room.needLogin, true);
  // 로그인한 사람은 한도 정보가 보인다
  const w = room.viewFor(ps[1].id).me.won;
  assert.deepEqual([w.roomCap, w.dailyCap, w.login], [30000, 30000, true]);
  room.start(ps[0].id);
  assert.ok(!room.seated.some((p) => p.id === g.id), '손님은 자리에 안 앉음');
  assert.equal(room.viewFor(ps[1].id).me.won.roomUsed, 10000);
  room.clearAllTimers();
  const { room: r2 } = wonRoom({ money: 'chips', startChips: 1000, settleValue: 0 });
  assert.equal(r2.needLogin(), false);
  const { player: g2 } = r2.join({ name: '손님2' });
  assert.equal(g2.role, 'player');
  r2.clearAllTimers();
});

test('하루 한도는 순손실 3만 원: 딴 칩을 가지고 나가면 그만큼 다시 넣을 수 있다 · 잃은 건 3만 원까지 (사장님 12/08 · 12/12 5만 → 3만)', async () => {
  const { createWonDaily } = require('../server/won-daily');
  const T = Date.UTC(2026, 11, 8, 3); // 한국 12/08 낮 12시
  const daily = createWonDaily({ now: () => T });
  const mk = (buyWon) => {
    const { room, ps } = wonRoom({ buyWon });
    room.daily = daily;
    ps.forEach((p, i) => { p.userId = 'u' + i; });
    return { room, ps };
  };
  const finishHand = (room) => {
    const h = room.hand;
    let g = 0;
    while (h && !h.finished && g++ < 60) { const la = room.viewFor(h.currentId).hand.legal || {}; room.act(h.currentId, { type: la.canCheck === false ? 'call' : 'check' }); }
    room.finishReveal();
  };
  // 방 A: 모두 3만 원씩 넣음 → u1 이 4만 원을 따고 게임 끝
  const A = mk(30000);
  A.room.start(A.ps[0].id);
  assert.equal(daily.used('u1'), 30000);
  finishHand(A.room);
  A.ps[0].stack = 20000; A.ps[1].stack = 70000; A.ps[2].stack = 0;
  A.room.endGame(A.ps[0].id);
  assert.equal(daily.used('u1'), -40000, '3만 넣고 7만 가지고 나감 → 4만 원 딴 셈');
  assert.equal(daily.used('u2'), 30000, '다 잃으면 3만 원 그대로');
  assert.equal(daily.used('u0'), 10000);
  // 방 B: u1 은 딴 덕분에 또 3만 원 들고 앉는다 · u2 는 못 앉음
  const B = mk(30000);
  assert.equal(B.room.seatBlock(B.ps[1]), null);
  assert.match(B.room.seatBlock(B.ps[2]), /오늘|하루/);
  assert.equal(B.room.wonInfo(B.ps[1]).dayLeft, 70000);
  // 같은 방 A 에서 다시 시작해도 마찬가지 (지난 게임 칩은 이미 정산)
  A.ps.forEach((p) => { p.ready = true; });
  A.room.start(A.ps[0].id);
  assert.equal(A.ps[1].totalBuyIn, 30000);
  assert.equal(daily.used('u1'), -10000);
  assert.equal(A.ps[2].role, 'spectator', '3만 원을 다 잃은 사람은 관전');
  // 게임 도중에 나가도 가지고 나간 칩만큼 돌려 적음
  finishHand(A.room);
  A.ps[1].stack = 20000; A.ps[0].stack += 10000; // u1 이 1만 원 잃은 채로 나감
  A.room.leave(A.ps[1].id);
  assert.equal(daily.used('u1'), -30000, '오늘 넣은 6만 − 가지고 나간 9만 = 3만 원 딴 셈');
  for (const x of [A, B]) x.room.clearAllTimers();
});

test('순손실 한도: 어제 넣은 칩을 오늘 가지고 나가면 딴 만큼만 오늘 장부에서 뺌 (어제 장부에 이미 적힘)', () => {
  const { createWonDaily } = require('../server/won-daily');
  let T = Date.UTC(2026, 11, 7, 13); // 한국 12/07 밤 10시
  const daily = createWonDaily({ now: () => T });
  const mk = () => { const { room, ps } = wonRoom({ buyWon: 30000 }); room.daily = daily; ps.forEach((p, i) => { p.userId = 'u' + i; }); return { room, ps }; };
  const A = mk();
  A.room.start(A.ps[0].id);
  T = Date.UTC(2026, 11, 7, 16); // 다음 날 새벽 1시
  assert.equal(daily.used('u1'), 0);
  A.room.cashOut(A.ps[1], 20000); // 어제 3만 넣고 2만 들고 나감 → 오늘 장부는 그대로
  assert.equal(daily.used('u1'), 0);
  A.room.cashOut(A.ps[2], 60000); // 어제 3만 넣고 6만 들고 나감 → 딴 3만만 오늘 장부에서 뺌
  assert.equal(daily.used('u2'), -30000);
  A.room.clearAllTimers();
});

test('들고 앉을 금액 고르기: 빅 블라인드 ~ 시작 칩(오늘 남은 한도) 사이 · 게임 중 관전자도 고르고 앉음 (사장님 12/08)', async () => {
  const { createWonDaily } = require('../server/won-daily');
  const daily = createWonDaily({ now: () => Date.UTC(2026, 11, 8, 3) });
  const { room, ps } = wonRoom({ buyWon: 30000 });
  room.daily = daily; ps.forEach((p, i) => { p.userId = 'u' + i; });
  // 대기실: u1 은 1만 원만 들고 앉기로
  assert.throws(() => room.setBuyIn(ps[1].id, 100), /빅 블라인드/);
  room.setBuyIn(ps[1].id, 10000);
  assert.deepEqual(room.viewFor(ps[1].id).me.sitPick.want, 10000);
  room.setBuyIn(ps[2].id, 999999); // 시작 칩보다 크게 고르면 시작 칩 그대로
  assert.equal(ps[2].buyWant, null);
  // u0 은 오늘 2만 원을 이미 잃음 → 최대 1만 원
  daily.add('u0', 20000);
  assert.equal(room.viewFor(ps[0].id).me.sitPick.max, 10000);
  room.start(ps[0].id);
  assert.equal(ps[1].totalBuyIn, 10000);
  assert.equal(ps[2].totalBuyIn, 30000);
  assert.equal(ps[0].totalBuyIn, 10000);
  assert.equal(daily.used('u1'), 10000);
  // 이미 넣고 하는 중이면 리바인으로
  assert.throws(() => room.setBuyIn(ps[1].id, 5000), /리바인/);
  // 게임 중에 들어온 관전자: 금액을 고르고 앉음
  const { player: q } = room.join({ name: 'Q', user: member('u9'), spectator: true });
  room.connect(q.id); q.userId = 'u9';
  if (q.role === 'player') room.setRole(q.id, true);
  assert.equal(room.viewFor(q.id).me.sitPick.open, true);
  room.setBuyIn(q.id, 7000);
  room.setRole(q.id, false);
  assert.equal(q.role, 'player');
  assert.equal(q.totalBuyIn, 7000);
  assert.equal(daily.used('u9'), 7000);
  room.clearAllTimers();
});

test('하루 3만 원 고정: 딴 날은 딴 만큼 더 넣을 수 있지만 밤 12시가 지나면 딴 사람도 잃은 사람도 다시 3만 원 (사장님 12/12)', async () => {
  const { createWonDaily } = require('../server/won-daily');
  let T = Date.UTC(2026, 11, 8, 10); // 한국 12/08 저녁 7시
  const store = {};
  const kv = { get: async (k) => store[k] || null, set: async (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); } };
  const daily = createWonDaily({ now: () => T, kv });
  await daily.ready;
  daily.add('win', 30000); daily.credit('win', 80000); // 3만 넣고 8만 가지고 나감
  daily.add('lose', 30000);
  assert.equal(daily.used('win'), -50000);
  assert.equal(30000 - daily.used('win'), 80000, '그날은 딴 5만 원만큼 더 (8만 원까지 넣을 수 있음)');
  T = Date.UTC(2026, 11, 8, 14, 59); // 한국 밤 11시 59분: 아직 그날
  assert.equal(daily.used('win'), -50000);
  T = Date.UTC(2026, 11, 8, 16); // 다음 날 새벽 1시
  assert.equal(daily.used('win'), 0, '딴 돈은 다음 날로 안 넘어감');
  assert.equal(daily.used('lose'), 0, '잃은 돈도 새로');
  daily.add('win', 30000);
  assert.equal(30000 - daily.used('win'), 0, '다음 날은 딴 사람도 3만 원까지');
  await daily.flush();
  assert.deepEqual({ day: store.wonDaily.day, used: store.wonDaily.used }, { day: '2026-12-09', used: { win: 30000 } });
  assert.deepEqual(store.wonDaily.ips, {}, '같은 인터넷 묶음도 날이 바뀌면 새로');
  // 서버를 다시 켰는데 장부가 지난날 것이면: 딴 돈 · 잃은 돈 모두 버림
  store.wonDaily = { day: '2026-12-08', used: { a: -20000, b: 40000 } };
  const again = createWonDaily({ now: () => T, kv });
  await again.ready;
  assert.equal(again.used('a'), 0);
  assert.equal(again.used('b'), 0);
  // 같은 날 장부면 그대로 이어받음
  store.wonDaily = { day: '2026-12-09', used: { a: -20000, b: 40000 } };
  const same = createWonDaily({ now: () => T, kv });
  await same.ready;
  assert.equal(same.used('a'), -20000);
  assert.equal(same.used('b'), 40000);
});

test('오늘 실제 돈 한도를 다 쓴 사람도 게임머니 방(정산 환산 원 포함)은 만들고 칩을 받아 친다 (12/12 사장님 「연습게임 할 수 있어야」)', async () => {
  const { createWonDaily } = require('../server/won-daily');
  const T = Date.UTC(2026, 11, 12, 3); // 한국 12/12 낮 12시
  const store = {};
  const daily = createWonDaily({ now: () => T, kv: { get: async (k) => store[k] || null, set: async (k, v) => { store[k] = v; } } });
  await daily.ready;
  daily.add('u1', 30000); // 오늘 3만 원 다 씀
  // 실제 돈 방: 못 앉음 (그대로)
  const W = wonRoom({ buyWon: 10000 });
  W.room.daily = daily; W.ps.forEach((p, i) => { p.userId = 'u' + i; });
  assert.equal(W.room.buyInFor(W.ps[1]), 0);
  // 게임머니 방 (정산 환산 칩 1000개 = 1만 원): 칩을 그대로 받음 · 장부에 안 적음
  const { room, ps } = wonRoom({ money: 'chips', startChips: 5000, sb: 50, bb: 100, settlePer: 1000, settleValue: 10000, settleUnit: '원' });
  room.daily = daily; ps.forEach((p, i) => { p.userId = 'u' + i; });
  assert.equal(room.buyInFor(ps[1]), 5000);
  room.start(ps[0].id);
  assert.equal(ps[1].totalBuyIn, 5000);
  assert.equal(daily.used('u1'), 30000, '게임머니는 하루 장부에 안 적음');
  assert.equal(daily.used('u0'), 0);
  room.clearAllTimers(); W.room.clearAllTimers();
});
