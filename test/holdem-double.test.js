'use strict';
// 더블 보드 홀덤 (2027-01-02 사장님 「3가지 방식으로 친구들끼리」): 내 카드 3장 · 바닥 두 줄 · 팟 반반
const test = require('node:test');
const assert = require('node:assert/strict');
const { DoubleHand } = require('../server/games/double');
const { newDeck } = require('../server/engine/cards');
const { Room, sanitizeSettings } = require('../server/room');
const AI = require('../server/bot-double');
const { STYLES } = require('../server/bot');

// 둘이서 딜러 0: A, B 순서로 한 장씩 세 바퀴 · 번 · 위 3 · 아래 3 · 번 · 위 · 아래 · 번 · 위 · 아래
function deckFor(a, b, up, low) {
  const used = new Set([...a, ...b, ...up, ...low]);
  const rest = newDeck().filter((c) => !used.has(c));
  const top = [a[0], b[0], a[1], b[1], a[2], b[2], rest.pop(), ...up.slice(0, 3), ...low.slice(0, 3), rest.pop(), up[3], low[3], rest.pop(), up[4], low[4]];
  return [...top, ...rest];
}
const two = (x = 1000, y = 1000) => [{ id: 'A', stack: x }, { id: 'B', stack: y }];
const UP = ['Ah', '7c', '2d', '9s', '4c'];
const LOW = ['Kh', '8c', '3d', 'Ts', '5c'];
const mk = (dbl, a = ['As', 'Qd', '6h'], b = ['Kd', 'Jc', '6s'], st = two()) => new DoubleHand({ players: st, dealerIndex: 0, sb: 10, bb: 20, dbl, deck: deckFor(a, b, UP, LOW) });
const around = (h) => { const st = h.stage; let n = 0; while (h.currentId && h.stage === st && n++ < 20) { const la = h.legalActions(h.currentId); h.act(h.currentId, { type: la.canCheck ? 'check' : 'call' }); } };

test('슈퍼 홀덤: 세 장 끝까지 · 두 보드가 같이 깔리고 위 · 아래 승자가 반씩', () => {
  const h = mk('super');
  assert.equal(h.phase, null);
  assert.equal(h.seatOf('A').hole.length, 3);
  around(h); assert.equal(h.board.length, 3); assert.equal(h.board2.length, 3);
  around(h); assert.equal(h.board2.length, 4);
  around(h); around(h);
  assert.equal(h.finished, true);
  assert.deepEqual(h.board, UP); assert.deepEqual(h.board2, LOW);
  assert.deepEqual(h.result.sides, [['A'], ['B']]);
  assert.deepEqual(h.result.winners.slice().sort(), ['A', 'B']);
  assert.deepEqual(h.result.potResults.map((p) => [p.board, p.amount]), [[1, 20], [2, 20]]);
  assert.deepEqual(h.seats.map((s) => s.stack), [1000, 1000]);
});

test('파인애플: 첫 베팅 전에 한 장 버리기 — 다 버려야 베팅 시작', () => {
  const h = mk('pine');
  assert.equal(h.phase, 'discard'); assert.equal(h.currentId, null);
  assert.throws(() => h.act('A', { type: 'call' }));
  assert.throws(() => h.phaseAct('A', { type: 'discard', index: 3 }));
  assert.throws(() => h.phaseAct('A', { type: 'discard', index: null }));
  h.phaseAct('A', { type: 'discard', index: 0 }); // A 를 버림
  assert.throws(() => h.phaseAct('A', { type: 'discard', index: 0 }), /이미/);
  assert.equal(h.phase, 'discard');
  h.phaseAct('B', { type: 'discard', index: 2 });
  assert.equal(h.phase, null); assert.equal(h.currentId, 'A');
  assert.deepEqual(h.seatOf('A').hole, ['Qd', '6h']);
  assert.ok(!JSON.stringify(h.log).includes('As'), '버린 카드는 기록에 안 나옴');
  around(h); around(h); around(h); around(h);
  assert.deepEqual(h.result.sides, [['B'], ['B']], '둘 다 이기면 전부');
  assert.deepEqual(h.seats.map((s) => s.stack), [980, 1020]);
});

test('크레이지: 플랍 베팅이 끝나고 턴 전에 버리기', () => {
  const h = mk('crazy');
  assert.equal(h.phase, null);
  around(h); assert.equal(h.stage, 'flop'); assert.equal(h.phase, null);
  around(h);
  assert.equal(h.phase, 'discard'); assert.equal(h.board.length, 3);
  const k = DoubleHand.fromJSON(JSON.parse(JSON.stringify(h.toJSON()))); // 서버가 다시 켜져도 이어짐
  for (const x of [h, k]) {
    x.autoPhase();
    assert.equal(x.stage, 'turn'); assert.equal(x.seatOf('A').hole.length, 2);
    assert.ok(x.seatOf('A').hole.includes('As'), '자동은 좋은 카드를 남김');
    around(x); around(x);
    assert.equal(x.finished, true);
  }
});

test('크레이지: 프리플랍에 모두 올인이면 플랍을 보고 버린 뒤 나머지가 깔린다', () => {
  const h = mk('crazy');
  h.act('A', { type: 'allin' }); h.act('B', { type: 'call' });
  assert.equal(h.phase, 'discard'); assert.equal(h.board.length, 3);
  h.phaseAct('B', { type: 'discard', index: 2 }); h.phaseAct('A', { type: 'discard', index: 2 });
  assert.equal(h.finished, true); assert.equal(h.runoutFrom, 3); assert.equal(h.board2.length, 5);
  assert.equal(h.seats[0].stack + h.seats[1].stack, 2000);
});

test('버리는 시간에 나가면 폴드 · 혼자 남으면 끝', () => {
  const h = mk('pine');
  h.forceFold('A');
  assert.equal(h.finished, true); assert.equal(h.phase, null);
  assert.deepEqual(h.result.winners, ['B']);
  assert.equal(h.rabbit.length, 5); assert.equal(h.rabbit2.length, 5);
});

test('마구 돌려도 칩 합계 · 카드가 맞다 (사이드 팟 · 10명까지)', () => {
  for (let t = 0; t < 1500; t++) {
    const dbl = ['pine', 'crazy', 'super'][t % 3];
    const n = 2 + (t % 9);
    const ps = Array.from({ length: n }, (_, i) => ({ id: 'P' + i, stack: 15 + Math.floor(Math.random() * 400) }));
    const sum = ps.reduce((a, p) => a + p.stack, 0);
    const h = new DoubleHand({ players: ps, dealerIndex: t % n, sb: 5, bb: 10, ante: t % 2 ? 10 : 0, dbl });
    let g = 0;
    while (!h.finished && g++ < 500) {
      if (h.phase) { const id = h.phasePending()[0]; if (Math.random() < 0.1) h.forceFold(id); else if (Math.random() < 0.3) h.autoPhase(); else h.phaseAct(id, { type: 'discard', index: Math.floor(Math.random() * 3) }); continue; }
      const id = h.currentId; const la = h.legalActions(id); const x = Math.random();
      if (x < 0.15 && la.canAllIn) h.act(id, { type: 'allin' });
      else if (x < 0.3 && la.canRaise) h.act(id, { type: 'raise', amount: la.minTo });
      else if (x < 0.4 && la.canFold) h.act(id, { type: 'fold' });
      else h.act(id, { type: la.canCheck ? 'check' : 'call' });
    }
    assert.equal(h.finished, true, dbl);
    assert.equal(h.seats.reduce((a, s) => a + s.stack, 0), sum);
    const cards = [...h.board, ...h.board2, ...h.seats.flatMap((s) => [...s.hole, ...(s.out ? [s.out] : [])])];
    assert.equal(new Set(cards).size, cards.length);
    if (h.result.type === 'showdown') { assert.equal(h.board2.length, 5); for (const s of h.live) assert.equal(s.hole.length, dbl === 'super' ? 3 : 2); }
  }
});

// ── 방 ──
function make(dbl, n = 3, extra = {}) {
  let T = 1_000_000;
  const room = new Room({ code: 'DBL', settings: sanitizeSettings({ sb: 10, bb: 20, startChips: 1000, maxPlayers: 9, dbl, ...extra }), now: () => T, pace: 0.001 });
  const ps = [];
  for (let i = 0; i < n; i++) { const { player } = room.join({ name: 'P' + i }); room.connect(player.id); player.ready = true; ps.push(player); }
  room.hostId = ps[0].id;
  return { room, ps, tick: (ms) => { T += ms; } };
}

test('설정: 홀덤 일반 게임만 · 27 바운티와 같이 안 됨 · 이상한 값은 보통 홀덤', () => {
  assert.equal(sanitizeSettings({}).dbl, '');
  assert.equal(sanitizeSettings({ dbl: 'pine' }).dbl, 'pine');
  assert.equal(sanitizeSettings({ dbl: 'toString' }).dbl, '');
  assert.equal(sanitizeSettings({ dbl: 'pine', mode: 'tournament' }).dbl, '');
  assert.equal(sanitizeSettings({ dbl: 'pine', game: 'seotda' }).dbl, '');
  assert.equal(sanitizeSettings({ dbl: 'crazy', bounty27: true }).bounty27, false);
});

test('방: AI 를 앉히고 · 앉은 채로 방식을 바꿀 수 있음', (t) => {
  const { room, ps } = make('crazy'); t.after(() => { for (const k of Object.keys(room.timers)) room.clearTimer(k); });
  room.addBot(ps[0].id);
  room.updateSettings(ps[0].id, { ...room.settings, dbl: 'super' });
  assert.equal(room.settings.dbl, 'super');
  for (const p of [...ps]) assert.ok(room.viewFor(p.id));
});

test('방: AI 가 차례와 버리기를 스스로 한다', (t) => {
  for (const dbl of ['pine', 'crazy', 'super']) {
    const { room, ps } = make(dbl); t.after(() => { for (const k of Object.keys(room.timers)) room.clearTimer(k); });
    const b = room.addBot(ps[0].id);
    room.start ? room.start(ps[0].id) : room.startGame(ps[0].id);
    const h = room.hand; let g = 0, botMoves = 0;
    while (!h.finished && g++ < 200) {
      if (h.phase) { const before = h.phasePending().includes(b.id); if (before) { room.botPhase(); assert.ok(!h.phase || !h.phasePending().includes(b.id)); botMoves++; } else room.onPhaseTimeout(); continue; }
      const id = h.currentId;
      if (id === b.id) { room.botTurn(); botMoves++; } else { const la = h.legalActions(id); room.act(id, { type: la.canCheck ? 'check' : 'call' }); }
    }
    assert.ok(h.finished, dbl); assert.ok(botMoves > 0);
  }
});

const botPlay = (h, guard) => {
  let g = 0;
  while (!h.finished && g++ < 400) {
    const id = h.phase ? h.phasePending()[0] : h.currentId;
    const back = guard ? guard(h, id) : () => {};
    let a;
    try { a = h.phase ? { type: 'discard', index: AI.pickDiscard(h, id, 40) } : AI.decideDouble(h, id, STYLES[h.indexOf(id) % 10], {}); } finally { back(); }
    if (h.phase) h.phaseAct(id, a); else h.act(id, a); // 규칙에 안 맞으면 여기서 오류
  }
  assert.ok(h.finished);
};

test('AI: 세 방식 모두 규칙에 맞는 행동만 하고 칩 합이 그대로', () => {
  for (let k = 0; k < 120; k++) {
    const n = 2 + (k % 8), players = Array.from({ length: n }, (_, i) => ({ id: 'p' + i, stack: 20 + Math.floor(Math.random() * 3000) }));
    const all = players.reduce((s, p) => s + p.stack, 0);
    const h = new DoubleHand({ players, dealerIndex: k % n, sb: 10, bb: 20, dbl: ['pine', 'crazy', 'super'][k % 3] });
    botPlay(h);
    assert.equal(h.seats.reduce((s, p) => s + p.stack, 0), all);
  }
});

test('AI: 남의 패 · 버린 카드 · 덱을 읽지 않는다', () => {
  const trap = (o, key) => { const v = o[key]; Object.defineProperty(o, key, { configurable: true, enumerable: true, get() { throw new Error('몰래 봤어요: ' + key); } }); return () => Object.defineProperty(o, key, { configurable: true, enumerable: true, writable: true, value: v }); };
  for (let k = 0; k < 45; k++) {
    const h = new DoubleHand({ players: [0, 1, 2, 3].map((i) => ({ id: 'p' + i, stack: 1500 })), dealerIndex: k % 4, sb: 10, bb: 20, dbl: ['pine', 'crazy', 'super'][k % 3] });
    assert.ok(Array.isArray(h.deck));
    botPlay(h, (hand, id) => { const un = [trap(hand, 'deck'), ...hand.seats.filter((s) => s.id !== id).flatMap((s) => [trap(s, 'hole'), trap(s, 'out')])]; return () => un.forEach((f) => f()); });
  }
});

test('AI: 몫 계산 — 둘 다 이긴 패는 전부, 못 이길 패는 0, 한쪽만이면 반', () => {
  const up = ['Ah', 'Kh', 'Qh', '2c', '3d'], low = ['As', 'Ks', 'Qs', '2d', '3c'];
  const of = (hole) => AI.share({ hole, up, low, opps: [1], oppCards: 2, iters: 300 });
  assert.ok(of(['Jh', 'Th']).eq > 0.5); assert.equal(of(['Jh', 'Th']).lose, 0);
  assert.ok(AI.share({ hole: ['Jh', 'Th', '4c'], up, low: ['7s', '7d', '7h', '7c', 'Ac'], opps: [1], oppCards: 3, iters: 300 }).eq > 0.7);
});

test('방: 파인애플 한 판 — 버린 카드는 본인만 · 남의 패는 아무도 못 봄 · 기록엔 두 보드', (t) => {
  const { room, ps } = make('pine'); 
  t.after(() => { for (const k of Object.keys(room.timers)) room.clearTimer(k); });
  ps[1].ownerOk = true; ps[1].aiPeek = true;
  room.start ? room.start(ps[0].id) : room.startGame(ps[0].id);
  assert.ok(room.hand.dbl); assert.equal(room.hand.phase, 'discard');
  let v = room.viewFor(ps[1].id);
  assert.equal(v.hand.phase.kind, 'discard'); assert.equal(v.hand.phase.done, false); assert.equal(v.hand.phase.waiting, 3);
  for (const p of v.players.filter((x) => x.id !== ps[1].id)) assert.ok((p.cards || []).every((c) => c === '??'), '운영자도 남의 패 못 봄');
  const mine = room.hand.seatOf(ps[1].id).hole.slice();
  room.act(ps[1].id, { type: 'discard', index: 1 });
  v = room.viewFor(ps[1].id);
  assert.equal(v.hand.myOut, mine[1]); assert.equal(v.hand.phase.done, true);
  assert.ok(!JSON.stringify(room.viewFor(ps[0].id)).includes(`"${mine[1]}"`), '버린 카드가 남에게 안 감');
  room.onPhaseTimeout(); // 나머지는 시간 초과 → 자동
  assert.equal(room.hand.phase, null);
  let g = 0;
  while (!room.hand.finished && g++ < 60) { const id = room.hand.currentId; const la = room.hand.legalActions(id); room.act(id, { type: la.canCheck ? 'check' : 'call' }); }
  assert.equal(room.hand.result.type, 'showdown');
  room.reveal = null; room.finishReveal();
  const r = room.viewFor(ps[0].id).hand;
  assert.equal(r.result.board2.length, 5); assert.ok(r.result.pots.some((p) => p.board === 2));
  assert.ok(Object.values(r.result.hands).every((x) => x.name2));
  const last = room.history[room.history.length - 1];
  assert.equal(last.board2.length, 5); assert.ok(last.sides && last.hands[0].hand2);
  assert.ok(last.lines.some((x) => /위/.test(x) && /승리/.test(x)));
  const back = Room.restore(JSON.parse(JSON.stringify(room.serialize())));
  for (const k of Object.keys(back.timers)) back.clearTimer(k);
  assert.ok(back.hand instanceof DoubleHand);
});
