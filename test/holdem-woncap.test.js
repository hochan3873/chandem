'use strict';
// 실제 돈 방: 리바인은 1번에 1원~2만 원 중 선택 · 한 사람이 넣는 돈 합계 최대 5만 원
const test = require('node:test');
const assert = require('node:assert/strict');
const { Room, sanitizeSettings } = require('../server/room');

function wonRoom(extra = {}) {
  let T = 1_000_000;
  const room = new Room({ code: 'WCAPXX', settings: sanitizeSettings({ money: 'won', sb: 100, bb: 200, rebuyMax: 9, ...extra }), now: () => T, pace: 0.001 });
  const ps = [];
  for (let i = 0; i < 3; i++) { const { player } = room.join({ name: 'P' + i }); room.connect(player.id); player.ready = true; ps.push(player); }
  room.hostId = ps[0].id;
  return { room, ps };
}

test('원 방: 리바인은 방장 설정과 상관없이 1원~2만 원 · 1인 금액은 최대 5만 원', () => {
  const a = sanitizeSettings({ money: 'won', buyWon: 30000, rebuyAmount: 90000, rebuyFlex: false, rebuyLo: 5000, rebuyHi: 90000 });
  assert.deepEqual([a.rebuyFlex, a.rebuyLo, a.rebuyHi, a.rebuyAmount], [true, 1, 20000, 20000]);
  assert.equal(sanitizeSettings({ money: 'won', buyWon: 5000 }).rebuyAmount, 5000);
  assert.equal(sanitizeSettings({ money: 'won', buyWon: 100000 }).buyWon, 50000);
  // 게임머니 방은 그대로
  assert.equal(sanitizeSettings({ startChips: 1000, rebuyAmount: 3000 }).rebuyAmount, 3000);
});

test('원 방: 시작 1만 + 리바인 2만 + 2만 = 5만에서 더 못 넣는다', () => {
  const { room, ps } = wonRoom({ buyWon: 10000 });
  room.start(ps[0].id);
  const p = ps[1];
  assert.equal(p.totalBuyIn, 10000);
  assert.equal(room.capLeft(p), 40000);
  p.totalBuyIn += 20000; // 리바인 1번 한 셈
  assert.equal(room.capLeft(p), 20000);
  p.totalBuyIn += 20000;
  assert.equal(room.capLeft(p), 0);
  assert.equal(room.canAddon(p), false);
  assert.throws(() => room.addon(p.id, 1000), /5만|50,000/);
  assert.throws(() => room.rebuy(p.id), /./);
  assert.equal(room.viewFor(p.id).me.capLeft, 0);
  room.clearAllTimers();
});

test('원 방: 상한에 가까우면 리바인·칩 추가는 남은 만큼만', () => {
  const { room, ps } = wonRoom({ buyWon: 40000 });
  room.start(ps[0].id);
  const p = ps[1];
  assert.equal(room.capLeft(p), 10000);
  assert.throws(() => room.addon(p.id, 20000), /10,000/);
  room.addon(p.id, 10000);
  assert.equal(p.pendingAdd, 10000);
  assert.equal(room.capLeft(p), 0);
  room.clearAllTimers();
});

test('게임머니 방: 정산 환산이 원이면 5만 원어치 칩까지 · 환산 없으면 상한 없음', () => {
  const { room, ps } = wonRoom({ money: 'chips', startChips: 1000, settlePer: 1000, settleValue: 10000, settleUnit: '원' });
  room.start(ps[0].id);
  assert.equal(room.capLeft(ps[1]), 5000 - 1000); // 칩 1000개 = 1만 원 → 5만 원 = 칩 5000개
  const { room: r2, ps: q } = wonRoom({ money: 'chips', startChips: 1000, settleValue: 0 });
  r2.start(q[0].id);
  assert.equal(r2.capLeft(q[1]), Infinity);
  room.clearAllTimers(); r2.clearAllTimers();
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
  assert.throws(() => r2.addon(z[2].id, 30000), /2(0,000|만)/);
  r2.addon(z[2].id, 20000);
  assert.equal(z[2].pendingAdd, 20000);
  r2.clearAllTimers();
  room.clearAllTimers();
});
