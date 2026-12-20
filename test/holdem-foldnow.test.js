'use strict';
// 바로 다이 (12/21): 내 차례가 아니어도 누르자마자 접힘 · 지금 차례인 사람 시간은 그대로 · 방에 있은 시간
const test = require('node:test');
const assert = require('node:assert/strict');
const { Room, sanitizeSettings } = require('../server/room');

function cash(n = 4) {
  let T = 1_000_000;
  const room = new Room({ code: 'FOLDNW', settings: sanitizeSettings({ sb: 10, bb: 20, startChips: 1000, maxPlayers: 9 }), now: () => T, pace: 0.001 });
  const ps = [];
  for (let i = 0; i < n; i++) { const { player } = room.join({ name: 'P' + i }); room.connect(player.id); player.ready = true; ps.push(player); }
  room.hostId = ps[0].id;
  return { room, ps, tick: (ms) => { T += ms; } };
}

test('차례가 아닌 사람이 바로 다이: 바로 접히고 차례·남은 시간은 그대로', () => {
  const { room, ps, tick } = cash(4);
  room.start(ps[0].id);
  const h = room.hand;
  const cur = h.currentId;
  const other = ps.find((p) => p.id !== cur && !h.seatOf(p.id).folded);
  tick(3000);
  const deadline = room.turnDeadline;
  room.foldNow(other.id);
  assert.equal(h.seatOf(other.id).folded, true);
  assert.ok(!room.feed.some((f) => /자리 떠남/.test(f.text || f)), '스스로 다이는 자리 떠남으로 안 적음');
  assert.equal(h.currentId, cur);
  assert.equal(room.turnDeadline, deadline); // 시계를 새로 재지 않음
  assert.equal(room.viewFor(other.id).players.find((p) => p.id === other.id).status, 'folded');
  assert.throws(() => room.foldNow(other.id), /이미 다이/);
  // 남은 사람들끼리 계속 진행 · 접은 사람 차례는 오지 않음
  let g = 0;
  while (!h.finished && g++ < 40) {
    assert.notEqual(h.currentId, other.id);
    const la = h.legalActions(h.currentId);
    room.act(h.currentId, { type: la.canCheck ? 'check' : 'call' });
  }
  assert.equal(h.finished, true);
  room.clearAllTimers();
});

test('바로 다이로 한 명만 남으면 판이 바로 끝남 · 내 차례면 그냥 폴드', () => {
  const { room, ps } = cash(3);
  room.start(ps[0].id);
  const h = room.hand;
  const cur = h.currentId;
  const others = ps.filter((p) => p.id !== cur);
  room.foldNow(others[0].id);
  assert.equal(h.finished, false);
  room.foldNow(others[1].id);
  assert.equal(h.finished, true);
  assert.equal(h.result.type, 'fold');
  room.clearAllTimers();

  const b = cash(3);
  b.room.start(b.ps[0].id);
  const id = b.room.hand.currentId;
  b.room.foldNow(id); // 내 차례: 체크할 수 있어도 접음
  assert.equal(b.room.hand.seatOf(id).folded, true);
  b.room.clearAllTimers();
});

test('방에 있은 시간: 자리 정보(since)와 칩 장부(ms)에 보인다', () => {
  const { room, ps, tick } = cash(2);
  room.start(ps[0].id);
  tick(65 * 60 * 1000);
  const v = room.viewFor(ps[0].id);
  assert.equal(typeof v.players[0].since, 'number');
  const L = room.historyView().ledger;
  assert.ok(L.every((e) => e.ms >= 65 * 60 * 1000), JSON.stringify(L.map((e) => e.ms)));
  room.clearAllTimers();
});
