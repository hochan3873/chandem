'use strict';
// 입문 AI: 페어도 없이 큰 올인을 받는 콜은 드물게 · 페어나 센 드로우가 있으면 예전 그대로
const test = require('node:test');
const assert = require('node:assert');
const { Hand } = require('../server/engine/hand');
const bot = require('../server/bot');

/** 1:1, 상대가 매 거리 팟 크기로 밀다가 street 장 깔렸을 때 올인 → 콜한 비율 */
function callRate(hole, board, street, n = 150) {
  let call = 0;
  for (let k = 0; k < n; k++) {
    const h = new Hand({ players: ['H', 'B'].map((id) => ({ id, stack: 1000 })), dealerIndex: 0, sb: 10, bb: 20 });
    h.act('H', { type: 'raise', amount: 60 }); h.act('B', { type: 'call' });
    h.board = board.slice(0, street); h.seatOf('B').hole = hole.slice();
    if (h.currentId === 'B') h.act('B', { type: 'check' });
    h.board = board.slice(0, street);
    h.act('H', { type: 'allin' });
    if (bot.decide(h, 'B', bot.STYLES[k % 10], {}, 'easy').type !== 'fold') call++;
  }
  return call / n;
}
const DRY = ['7s', '4d', '2c', '9h', '3s'];

test('입문 AI는 퀸 하이로 올인을 거의 받지 않는다', () => {
  assert.ok(callRate(['Qd', 'Jc'], DRY, 5) < 0.15);
  assert.ok(callRate(['Ad', 'Jc'], DRY, 5) < 0.45);
  assert.ok(callRate(['Qd', 'Jc'], ['7s', '4d', '4c', '9h', '3s'], 5) < 0.15); // 바닥에만 페어가 있는 것은 내 페어가 아니다
});
test('페어 · 스트레이트 · 센 드로우는 접으라고 하지 않는다', () => {
  assert.ok(callRate(['Qd', '9c'], DRY, 5) > 0.7);
  assert.ok(callRate(['6d', '5c'], DRY, 5) > 0.9);
  assert.ok(callRate(['As', 'Ks'], ['7s', '4s', '2c'], 3) > 0.7);
});
