const test = require('node:test');
const assert = require('node:assert');
const { Hand } = require('../server/engine/hand');
const { newDeck, bestHand, compareScore } = require('../server/engine/cards');
const bot = require('../server/bot');
const brain = require('../server/bot-brain');

const play = (h, level, stats = {}) => {
  let g = 0;
  while (!h.finished && g++ < 300) {
    const id = h.currentId, i = h.indexOf(id);
    const a = bot.decide(h, id, bot.STYLES[i % bot.STYLES.length], stats, level);
    h.act(id, a); // 규칙에 안 맞으면 여기서 오류
    bot.observeAct(stats, id, a.type, 1);
  }
  assert.ok(h.finished);
};

test('고수 AI: 족보 비교가 게임 엔진과 같다', () => {
  for (let i = 0; i < 3000; i++) {
    const d = newDeck().sort(() => Math.random() - 0.5), b = d.slice(4, 9), x = d.slice(0, 2).concat(b), y = d.slice(2, 4).concat(b);
    assert.equal(Math.sign(brain.score(x.map(brain.num)) - brain.score(y.map(brain.num))), Math.sign(compareScore(bestHand(x).score, bestHand(y).score)));
  }
});

test('고수 AI: 규칙에 맞는 행동만 하고 칩 합이 그대로다', () => {
  for (let k = 0; k < 250; k++) {
    const n = 2 + (k % 8), players = Array.from({ length: n }, (_, i) => ({ id: 'p' + i, stack: 20 + Math.floor(Math.random() * 3000) }));
    const all = players.reduce((s, p) => s + p.stack, 0);
    const h = new Hand({ players, dealerIndex: k % n, sb: 10, bb: 20 });
    play(h, k % 2 ? 'hard' : 'easy');
    assert.equal(h.seats.reduce((s, p) => s + p.stack, 0), all);
  }
});

test('고수 AI: 상대의 실제 패를 읽지 않는다', () => {
  for (let k = 0; k < 60; k++) {
    const h = new Hand({ players: [0, 1, 2, 3].map((i) => ({ id: 'p' + i, stack: 1500 })), dealerIndex: k % 4, sb: 10, bb: 20 });
    let g = 0;
    while (!h.finished && g++ < 200) {
      const id = h.currentId, keep = h.seats.map((s) => s.hole);
      h.seats.forEach((s) => { if (s.id !== id) Object.defineProperty(s, 'hole', { configurable: true, enumerable: true, get() { throw new Error('남의 패를 봤어요'); } }); });
      let a;
      try { a = bot.decide(h, id, bot.STYLES[k % 10], {}, 'hard'); } finally { h.seats.forEach((s, i) => Object.defineProperty(s, 'hole', { configurable: true, enumerable: true, writable: true, value: keep[i] })); }
      h.act(id, a);
    }
  }
});
