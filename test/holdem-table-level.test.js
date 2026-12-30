// 판돈이 큰 테이블일수록 AI 가 세다 (사장님 12/29)
const test = require('node:test');
const assert = require('node:assert');
const { TABLES } = require('../server/holdem-pro');
const { sanitizeSettings } = require('../server/room');
const { Hand } = require('../server/engine/hand');
const bot = require('../server/bot');
const ORDER = ['easy', 'mid', 'hard', 'master', 'boss'];

test('블라인드가 큰 테이블일수록 AI 단계가 낮아지지 않는다 · 처음은 easy, 끝은 하이롤러 전용 boss', () => {
  const lv = [...TABLES].sort((a, b) => a.bb - b.bb).map((t) => ORDER.indexOf(t.style));
  assert.ok(lv.every((x) => x >= 0));
  for (let i = 1; i < lv.length; i++) assert.ok(lv[i] >= lv[i - 1]);
  assert.strictEqual(lv[0], 0);
  assert.strictEqual(lv[lv.length - 1], 4);
});

test('입문만 쉽고 나머지는 어렵게 · 하이롤러는 한 단계 더 (사장님 12/30)', () => {
  for (const t of TABLES) assert.strictEqual(t.style, t.id === 'starter' ? 'easy' : t.id === 'high' ? 'boss' : 'master');
});

test('테이블 단계가 방 설정까지 그대로 간다', () => {
  for (const t of TABLES) assert.strictEqual(sanitizeSettings({ game: 'holdem', aiLevel: t.style }).aiLevel, t.style);
});

test('모든 단계 · 모든 성격이 오류 없이 끝까지 친다', () => {
  for (const level of ORDER) for (let k = 0; k < bot.STYLES.length; k++) for (let g = 0; g < 6; g++) {
    const h = new Hand({ players: ['a', 'b', 'c', 'd'].map((id) => ({ id, stack: 2000 })), dealerIndex: g % 4, sb: 10, bb: 20 });
    for (let i = 0; i < 200 && !h.finished; i++) {
      const id = h.currentId;
      h.act(id, bot.decide(h, id, bot.STYLES[(k + i) % 10], {}, level));
    }
    assert.ok(h.finished);
  }
});
