'use strict';
// 밤팟 (2027-01-02 사장님 「한 시간에 한 번씩 밤팟」 · 「선택으로」): 모두 5BB 내고 첫 베팅 없이 바로 플랍
const test = require('node:test');
const assert = require('node:assert/strict');
const { Hand } = require('../server/engine/hand');
const { DoubleHand } = require('../server/games/double');
const { Room, sanitizeSettings } = require('../server/room');
const { decideDouble, pickDiscard } = require('../server/bot-double');
const bot = require('../server/bot');

const seats = (...st) => st.map((stack, i) => ({ id: 'ABCDEF'[i], stack }));
const deal = (players, dbl, dealerIndex = 0) => {
  const o = { players, dealerIndex, sb: 10, bb: 20, ante: 20, posts: [{ id: 'A', label: 'x' }], bomb: 100 };
  return dbl ? new DoubleHand({ ...o, dbl }) : new Hand(o);
};
const total = (h) => h.seats.reduce((a, s) => a + s.stack, 0);

test('모두 똑같이 내고 · 블라인드 · 앤티 없이 바로 플랍 · 딜러 왼쪽부터', () => {
  for (const dbl of ['', 'two', 'super', 'crazy']) {
    const h = deal(seats(1000, 1000, 1000, 1000), dbl);
    assert.deepEqual(h.seats.map((s) => s.stack), [900, 900, 900, 900], dbl);
    assert.equal(h.stage, 'flop'); assert.equal(h.board.length, 3);
    assert.equal((h.board2 || []).length, dbl ? 3 : 0);
    assert.equal(h.seats[0].hole.length, dbl === 'super' || dbl === 'crazy' ? 3 : 2);
    assert.equal(h.currentId, 'B'); assert.equal(h.currentBet, 0); assert.equal(h.minRaise, 20);
    assert.equal(h.legalActions('B').canCheck, true);
    assert.deepEqual([...new Set(h.log.filter((e) => e.type === 'blind').map((e) => `${e.label}${e.amount}`))], ['밤팟100']);
    assert.equal(h.log.filter((e) => e.type === 'ante').length, 0);
  }
  const hu = deal(seats(1000, 1000), ''); // 둘이면 플랍부터 딜러 아닌 사람 먼저
  assert.equal(hu.currentId, 'B');
});

test('파인애플 방: 한 장 버린 뒤 바로 플랍', () => {
  const h = deal(seats(1000, 1000, 1000), 'pine');
  assert.equal(h.phase, 'discard'); assert.equal(h.board.length, 0);
  for (const id of ['A', 'B', 'C']) h.phaseAct(id, { type: 'discard', index: 0 });
  assert.equal(h.stage, 'flop'); assert.equal(h.phase, null); assert.equal(h.currentId, 'B');
});

test('칩이 모자라면 있는 만큼 올인 · 사이드 팟 · 칩 합계 그대로', () => {
  for (const dbl of ['', 'two', 'super', 'pine', 'crazy']) for (const st of [[40, 1000, 1000], [40, 70, 1000], [100, 100, 100], [30, 1000]]) {
    for (let k = 0; k < 15; k++) {
      const h = deal(seats(...st), dbl); const all = st.reduce((a, b) => a + b, 0);
      let g = 0;
      while (!h.finished && g++ < 200) {
        if (h.phase) { const id = h.seats.find((s) => s.hole.length === 3 && !s.folded).id; h.phaseAct(id, { type: 'discard', index: 0 }); continue; }
        const la = h.legalActions(h.currentId); h.act(h.currentId, { type: la.canCheck ? 'check' : 'call' });
      }
      assert.equal(h.finished, true, `${dbl} ${st}`); assert.equal(total(h), all); assert.equal(h.board.length, 5);
      assert.ok((h.result.payouts.A || 0) <= st[0] * st.length, '적게 낸 사람은 낸 만큼만');
    }
  }
});

test('AI: 밤팟에서도 규칙에 맞게 치고 남의 패 · 덱을 안 봄', () => {
  for (const dbl of ['', 'two', 'pine', 'crazy', 'super']) for (let k = 0; k < 4; k++) {
    const h = deal(seats(1000, 1500, 800, 2000), dbl); let g = 0;
    while (!h.finished && g++ < 300) {
      const id = h.phase ? h.seats.find((s) => s.hole.length === 3 && !s.folded).id : h.currentId;
      const keep = h.seats.map((s) => s.hole); const deck = h.deck;
      h.seats.forEach((s) => { if (s.id !== id) Object.defineProperty(s, 'hole', { configurable: true, enumerable: true, get() { throw new Error('남의 패를 봄'); } }); });
      Object.defineProperty(h, 'deck', { configurable: true, enumerable: true, get() { throw new Error('덱을 봄'); } });
      let a;
      try { a = h.phase ? { type: 'discard', index: pickDiscard(h, id, 40) } : h.dbl ? decideDouble(h, id, bot.STYLES[k % 10], {}) : bot.decide(h, id, bot.STYLES[k % 10], {}); } finally {
        h.seats.forEach((s, i) => Object.defineProperty(s, 'hole', { configurable: true, enumerable: true, writable: true, value: keep[i] }));
        Object.defineProperty(h, 'deck', { configurable: true, enumerable: true, writable: true, value: deck });
      }
      if (h.phase) h.phaseAct(id, a); else h.act(id, a);
    }
    assert.equal(h.finished, true); assert.equal(total(h), 5300);
  }
});

// ── 방 ──
function make(t, extra = {}, n = 3) {
  let T = 1_000_000;
  const room = new Room({ code: 'BMB', settings: sanitizeSettings({ sb: 10, bb: 20, startChips: 10000, maxPlayers: 9, ...extra }), now: () => T, pace: 0.001 });
  t.after(() => { for (const k of Object.keys(room.timers)) room.clearTimer(k); });
  const ps = [];
  for (let i = 0; i < n; i++) { const { player } = room.join({ name: 'P' + i }); room.connect(player.id); player.ready = true; ps.push(player); }
  room.hostId = ps[0].id;
  return { room, ps, tick: (ms) => { T += ms; } };
}
const clear = (room) => { for (const k of Object.keys(room.timers)) room.clearTimer(k); };
// 한 판을 모두 폴드로 끝내고 결과까지 (다음 판은 아직)
function foldOut(room) {
  let g = 0;
  while (!room.hand.finished && g++ < 30) { const la = room.hand.legalActions(room.hand.currentId); room.act(room.hand.currentId, la.canCheck ? { type: 'allin' } : { type: 'fold' }); clear(room); }
  clear(room);
  if (!room.nextHandAt) { room.finishReveal(); clear(room); }
}

test('설정: 처음엔 꺼짐 · 30분 / 1시간만 · 홀덤 일반 게임만', () => {
  assert.equal(sanitizeSettings({}).bomb, 0); assert.equal(sanitizeSettings({}).bombBoards, 1);
  assert.equal(sanitizeSettings({ bomb: 60, bombBoards: 2 }).bomb, 60); assert.equal(sanitizeSettings({ bomb: 60, bombBoards: 2 }).bombBoards, 2);
  assert.equal(sanitizeSettings({ bomb: '30' }).bomb, 30);
  for (const bad of [7, -1, 'x', null, {}]) assert.equal(sanitizeSettings({ bomb: bad }).bomb, 0);
  assert.equal(sanitizeSettings({ bomb: 60, mode: 'tournament' }).bomb, 0);
  assert.equal(sanitizeSettings({ bomb: 60, game: 'seotda' }).bomb, 0);
  assert.equal(sanitizeSettings({ startChips: 500 }, sanitizeSettings({ bomb: 60 })).bomb, 60, '안 보내면 그대로');
});

test('시간이 되면: 먼저 예고하고 그다음 판만 밤팟 · 그 뒤 다시 1시간', (t) => {
  const { room, ps, tick } = make(t, { bomb: 60 });
  room.start(ps[0].id); clear(room);
  assert.ok(!room.hand.bomb); assert.equal(room.viewFor(ps[1].id).room.bomb.at, room.now() + 3600000);
  foldOut(room); assert.equal(room.bombNext, 0);
  room.startHand(); clear(room); assert.ok(!room.hand.bomb);
  tick(3600000);
  assert.ok(!room.hand.bomb, '치던 판은 그대로');
  foldOut(room);
  assert.equal(room.viewFor(ps[1].id).room.bomb.next, 1);
  assert.ok(room.feed.some((f) => /다음 판은 밤팟! 모두 100씩/.test(f.text)));
  room.startHand(); clear(room);
  assert.equal(room.hand.bomb, 100); assert.equal(room.hand.stage, 'flop'); assert.ok(!room.hand.dbl);
  const v = room.viewFor(ps[1].id);
  assert.equal(v.hand.bomb, 100); assert.ok(!v.players.some((p) => p.isSB || p.isBB)); assert.equal(v.room.bomb.next, 0);
  foldOut(room); assert.equal(room.history[room.history.length - 1].bomb || room.history[0].bomb, 100);
  room.startHand(); clear(room); assert.ok(!room.hand.bomb, '한 판만');
  assert.ok(room.bombAt > room.now());
});

test('방장이 지금 한 판: 두 줄 · 취소 · 방장만', (t) => {
  const { room, ps } = make(t, { bounty27: true });
  assert.throws(() => room.queueBomb(ps[0].id, true, 1), /게임 중/);
  room.start(ps[0].id); clear(room);
  assert.equal(room.hand.bounty27, 5);
  assert.throws(() => room.queueBomb(ps[1].id, true, 1));
  room.queueBomb(ps[0].id, true, 1); room.queueBomb(ps[0].id, false); foldOut(room); room.startHand(); clear(room);
  assert.ok(!room.hand.bomb);
  room.queueBomb(ps[0].id, true, 2); foldOut(room); room.startHand(); clear(room);
  assert.equal(room.hand.bomb, 100); assert.equal(room.hand.dbl, 'two'); assert.equal(room.hand.board2.length, 3);
  assert.ok(!room.hand.bounty27, '두 줄 판에는 27 바운티 없음');
  const v = room.viewFor(ps[0].id); assert.equal(v.hand.board2.length, 3); assert.equal(v.players.find((p) => p.id === ps[0].id).cards.length, 2);
  const back = Room.restore(JSON.parse(JSON.stringify(room.serialize()))); t.after(() => clear(back));
  assert.equal(back.hand.dbl, 'two'); assert.equal(back.hand.bomb, 100); assert.ok(back.hand instanceof DoubleHand);
  foldOut(room); room.startHand(); clear(room); assert.ok(!room.hand.dbl && !room.hand.bomb);
  assert.equal(room.hand.bounty27, 5);
});

test('더블 보드 방의 밤팟은 그 방식 그대로', (t) => {
  for (const dbl of ['pine', 'crazy', 'super']) {
    const { room, ps } = make(t, { dbl });
    room.start(ps[0].id); clear(room); room.queueBomb(ps[0].id, true, 1);
    room.startHand.call(Object.assign(room, { hand: null })); clear(room);
    assert.equal(room.hand.dbl, dbl); assert.equal(room.hand.bomb, 100);
  }
});

test('게임 중에 켜고 끄기 · 끝나면 지워짐 · 밤팟은 친구 방에서만', (t) => {
  const { room, ps } = make(t);
  room.start(ps[0].id); clear(room);
  assert.equal(room.bombAt, null);
  room.updateSettings(ps[0].id, { ...room.settings, bomb: 30 });
  assert.equal(room.bombAt, room.now() + 1800000);
  room.updateSettings(ps[0].id, { ...room.settings, bomb: 0 });
  assert.equal(room.bombAt, null);
  for (const k of ['practice', 'wallet', 'online']) { room[k] = true; assert.throws(() => room.queueBomb(ps[0].id, true, 1)); room[k] = k === 'practice' ? false : null; }
});

test('마지막 판 뒤에는 예고 안 함 · 밤팟은 성향 · 점수 기록에서 빠짐', (t) => {
  const { room, ps, tick } = make(t, { bomb: 30 });
  room.start(ps[0].id); clear(room); tick(1800000);
  foldOut(room); room.bombNext = 0; room.bombAt = room.now(); // 이번 판이 끝난 자리에서
  room.finalHands = { last: room.handNo, n: 1 };
  room.checkBomb(room.now()); assert.equal(room.bombNext, 0);
  room.finalHands = null;
  const before = JSON.stringify(room.stats);
  room.bombNext = 1; room.hand = null; room.startHand(); clear(room);
  foldOut(room);
  assert.equal(JSON.stringify(room.stats), before);
});
