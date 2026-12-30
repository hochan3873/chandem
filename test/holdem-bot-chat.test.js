// AI 한마디 (사장님 12/30)
const test = require('node:test');
const assert = require('node:assert');
const C = require('../server/bot-chat');
const bot = require('../server/bot');
const { Room, sanitizeSettings } = require('../server/room');

test('열 캐릭터 모두 상황마다 할 말이 있고 · 짧고 · 서로 겹치지 않는다', () => {
  assert.equal(C.LINES.length, bot.STYLES.length);
  const all = [];
  for (const l of C.LINES) for (const k of ['allin', 'win', 'lose', 'steal', 'idle']) { assert.ok(l[k].length >= 2); all.push(...l[k]); }
  assert.equal(new Set(all).size, all.length);
  for (const t of all) assert.ok([...t].length <= 20, t);
});

test('최근에 한 말은 피한다', () => {
  const [a, b, c] = C.LINES[0].win;
  for (let i = 0; i < 30; i++) assert.equal(C.pickLine(0, 'win', [a, b]), c);
});

test('판이 끝나면 크게 움직인 AI가 말한다 · 결과만 보고 고른다', () => {
  const ps = [{ id: 'a' }, { id: 'b' }], r = (d) => ({ type: 'showdown', winners: ['a'], deltas: { a: d, b: -d } });
  assert.deepEqual(C.afterHand([ps[1]], r(400), 20, () => 0), { p: ps[1], when: 'lose' });
  assert.deepEqual(C.afterHand([ps[0]], r(400), 20, () => 0), { p: ps[0], when: 'win' });
  assert.equal(C.afterHand(ps, r(40), 20, () => 0.9), null);
  assert.equal(C.afterHand([], r(400), 20, () => 0), null);
});

test('방: 띄엄띄엄 말하고 · AI 표시가 붙고 · 사람 대화를 밀어내지 않고 · 나간 AI는 말하지 않는다', async () => {
  let T = 1e6; const wait = () => new Promise((r) => setTimeout(r, 15));
  const room = new Room({ code: 'BOTSAY', settings: sanitizeSettings({ game: 'holdem' }), now: () => T, pace: 0.001 });
  const { player: me } = room.join({ name: '나' }); room.connect(me.id);
  const b = room.join({ name: '냥프로' }).player; b.isBot = true; b.style = 0;
  room.say(me.id, '안녕');
  room.botSay(b, 'win'); room.botSay(b, 'win'); await wait();
  assert.equal(room.chat.filter((m) => m.bot).length, 1);
  assert.ok(!room.chat[0].bot);
  for (let i = 0; i < 12; i++) { T += C.GAP + 1; room.botSay(b, 'idle'); await wait(); }
  assert.equal(room.chat.filter((m) => m.bot).length, C.KEEP);
  assert.equal(room.chat[0].text, '안녕');
  const last = room.chatSeq; T += C.GAP + 1; room.botSay(b, 'win'); b.leaving = true; await wait();
  assert.equal(room.chatSeq, last);
  b.leaving = false; me.connected = false; T += C.GAP + 1; room.botSay(b, 'win'); await wait();
  assert.equal(room.chatSeq, last);
  room.clearAllTimers();
});

test('하이롤러 AI(boss)도 남의 패와 남은 카드 순서를 보지 않는다', () => {
  const { Hand } = require('../server/engine/hand');
  let peeked = 0, turns = 0;
  for (let k = 0; k < 12 || (turns <= 20 && k < 300); k++) { // 일찍 끝나는 판이 많으면 바닥 카드가 깔린 차례가 모일 때까지 더
    const ids = ['a', 'b', 'c', 'd'], stats = {};
    const h = new Hand({ players: ids.map((id) => ({ id, stack: 2000 })), dealerIndex: k % 4, sb: 10, bb: 20 });
    const guard = (o, key, on) => { let v = o[key]; Object.defineProperty(o, key, { configurable: true, get() { if (on()) peeked++; return v; }, set(x) { v = x; } }); };
    let me = null;
    for (const s of h.seats) guard(s, 'hole', () => me && s.id !== me);
    guard(h, 'deck', () => !!me);
    for (let g = 0; !h.finished && g < 60; g++) {
      const id = h.currentId; me = id;
      const a = bot.decide(h, id, bot.STYLES[(k + g) % 10], stats, 'boss');
      me = null; if (h.board.length) turns++;
      h.act(id, a);
    }
  }
  assert.equal(peeked, 0); assert.ok(turns > 20);
});
