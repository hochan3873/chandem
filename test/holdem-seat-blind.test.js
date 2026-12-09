'use strict';
// 홀덤 일반 게임: 게임 중에 자리를 옮기거나 관전했다가 다시 앉으면 그 사람의 첫 판에 빅 블라인드만큼 낸다 (블라인드 차례 건너뛰기 막기 · 12/09)
//  빅 블라인드 자리면 따로 안 냄 · 스몰 블라인드 자리면 빅 블라인드만큼 채움 · 처음 앉는 사람·칩을 다 잃어 관전으로 갔던 사람은 안 냄
// 토너먼트: 노리바인(다시 참가 0번) 고를 수 있음 · 일반 게임은 리바인 최소 1번
const test = require('node:test');
const assert = require('node:assert/strict');
const { Room, sanitizeSettings } = require('../server/room');

function cash(n = 4, extra = {}) {
  let T = 1_000_000;
  const room = new Room({ code: 'SEATBB', settings: sanitizeSettings({ sb: 10, bb: 20, startChips: 1000, maxPlayers: 9, ...extra }), now: () => T, pace: 0.001 });
  const ps = [];
  for (let i = 0; i < n; i++) { const { player } = room.join({ name: 'P' + i }); room.connect(player.id); player.ready = true; ps.push(player); }
  room.hostId = ps[0].id;
  return { room, ps, tick: (ms) => { T += ms; } };
}
function foldOut(room) {
  const h = room.hand;
  let g = 0;
  while (!h.finished && g++ < 20) { const id = h.currentId; try { room.act(id, { type: 'fold' }); } catch { room.act(id, { type: 'check' }); } }
}
/** 다음 판에 id가 role(utg|sb|bb) 자리가 되도록 딜러 위치를 맞춘다 (앉은 사람 3명 이상) */
function aimDealer(room, id, role) {
  const seats = room.seated.map((p) => p.seat);
  const k = room.seated.findIndex((p) => p.id === id);
  const off = role === 'sb' ? 1 : role === 'bb' ? 2 : 3;
  const n = seats.length;
  room.dealerSeat = seats[(((k - off) % n) + n) % n] - 1;
}
const freeSeats = (room) => [...Array(room.tableSeats).keys()].filter((s) => !room.seated.some((p) => p.seat === s));
const posted = (h, id) => h.log.filter((l) => l.type === 'blind' && l.id === id);
function next(room) { room.nextHandAt = 0; room.startHand(); }

test('판 사이에 자리를 옮기면 다음 판에 빅 블라인드만큼 내고, 차례가 오면 체크할 수 있다', () => {
  const { room, ps } = cash(4);
  room.start(ps[0].id);
  foldOut(room);
  const M = ps[1];
  const before = M.stack;
  const r = room.changeSeat(M.id, freeSeats(room).pop());
  assert.equal(r.blind, true);
  assert.equal(M.postBB, 'move');
  aimDealer(room, M.id, 'utg');
  next(room);
  const h = room.hand;
  const i = h.indexOf(M.id);
  assert.notEqual(i, h.sbIndex); assert.notEqual(i, h.bbIndex);
  assert.deepEqual(posted(h, M.id).map((l) => [l.amount, l.label]), [[20, '자리 옮김 블라인드']]);
  assert.equal(h.seats[i].bet, 20);
  assert.equal(M.stack, before - 20);
  assert.equal(M.postBB, null, '한 번 내면 끝');
  assert.ok(room.feed.some((f) => /자리를 옮겨서 이번 판에 빅 블라인드만큼 냈어요 \(20\)/.test(f.text || f)), '판 기록에 안내');
  // 첫 차례(UTG)에 콜할 돈이 없어 체크
  assert.equal(h.currentId, M.id);
  room.act(M.id, { type: 'check' });
  // 그다음 판에는 다시 안 낸다
  foldOut(room);
  next(room);
  assert.deepEqual(posted(room.hand, M.id).filter((l) => l.label === '자리 옮김 블라인드'), []);
  room.clearAllTimers();
});

test('옮긴 자리가 빅 블라인드면 따로 안 내고, 스몰 블라인드면 빅 블라인드만큼 채운다', () => {
  for (const [role, want] of [['bb', []], ['sb', [[10, '스몰 블라인드'], [10, '자리 옮김 블라인드']]]]) {
    const { room, ps } = cash(4);
    room.start(ps[0].id);
    foldOut(room);
    const M = ps[2];
    room.changeSeat(M.id, freeSeats(room)[0]);
    aimDealer(room, M.id, role);
    next(room);
    const h = room.hand;
    const got = posted(h, M.id).map((l) => [l.amount, l.label]);
    if (role === 'bb') assert.deepEqual(got, [[20, '빅 블라인드']]);
    else assert.deepEqual(got, want);
    assert.equal(h.seats[h.indexOf(M.id)].bet, 20);
    assert.equal(M.postBB, null);
    room.clearAllTimers();
  }
});

test('판 도중 자리 옮기기를 예약하면, 다음 판 시작 때 옮기면서 빅 블라인드만큼 낸다', () => {
  const { room, ps } = cash(4);
  room.start(ps[0].id);
  const M = ps[3];
  const to = freeSeats(room).pop();
  const r = room.changeSeat(M.id, to);
  assert.deepEqual(r, { next: true, blind: true });
  assert.ok(!M.postBB, '아직은 표시 안 함 (판 시작 때 옮기면서)');
  foldOut(room);
  next(room);
  assert.equal(M.seat, to);
  const h = room.hand;
  const i = h.indexOf(M.id);
  const extra = posted(h, M.id).filter((l) => l.label === '자리 옮김 블라인드');
  if (i === h.bbIndex) assert.equal(extra.length, 0);
  else assert.equal(extra[0].amount, i === h.sbIndex ? 10 : 20);
  assert.equal(h.seats[i].bet, 20);
  room.clearAllTimers();
});

test('관전으로 갔다가 게임 중에 다시 앉으면 빅 블라인드 · 처음 앉는 사람과 대기실 자리 옮기기는 안 낸다', () => {
  const { room, ps } = cash(4);
  // 대기실에서 옮기기: 블라인드 없음
  room.changeSeat(ps[1].id, freeSeats(room)[0]);
  assert.ok(!ps[1].postBB);
  // 게임 전에 들어와 있던 관전자 (처음 앉는 사람)
  const { player: N } = room.join({ name: 'New', spectator: true }); room.connect(N.id);
  room.start(ps[0].id);
  foldOut(room);
  // 이미 치던 B: 관전으로 갔다가 다시 앉음
  const B = ps[2];
  room.setRole(B.id, true);
  assert.equal(B.role, 'spectator');
  const r = room.setRole(B.id, false);
  assert.equal(B.role, 'player');
  assert.equal(B.postBB, 'back');
  assert.deepEqual(r, { blind: true });
  // 처음 앉는 N: 바이인만, 블라인드 표시 없음
  room.setRole(N.id, false);
  assert.equal(N.role, 'player');
  assert.ok(!N.postBB);
  aimDealer(room, B.id, 'utg');
  next(room);
  const h = room.hand;
  assert.deepEqual(posted(h, B.id).map((l) => [l.amount, l.label]), [[20, '다시 앉음 블라인드']]);
  assert.ok(room.feed.some((f) => /판 도중 다시 앉아서 이번 판에 빅 블라인드만큼 냈어요/.test(f.text || f)));
  assert.ok(!posted(h, N.id).some((l) => /자리 옮김|다시 앉음/.test(l.label)));
  room.clearAllTimers();
});

test('칩을 다 잃어 관전으로 갔던 사람이 리바인하고 돌아오면 블라인드를 따로 안 낸다', () => {
  const { room, ps } = cash(4, { rebuyMax: 2, rebuyAmount: 1000 });
  room.start(ps[0].id);
  foldOut(room);
  const B = ps[1];
  B.stack = 0; // 칩을 다 잃음 → 다음 판 시작 때 관전으로 옮겨짐
  next(room);
  assert.equal(B.role, 'spectator');
  assert.equal(B.autoSpec, true);
  foldOut(room);
  room.comeBack(B.id);
  assert.equal(B.role, 'player');
  assert.ok(!B.postBB);
  room.clearAllTimers();
});

test('토너먼트: 자리 옮김 블라인드 없음 · 노리바인(0번)이면 늦은 참가는 되고 탈락 뒤 다시 참가는 안 된다', () => {
  let T = 1_000_000;
  const s = sanitizeSettings({ mode: 'tournament', reentryLevels: 3, rebuyMax: 0, sb: 10, bb: 20, startChips: 1000, levelMinutes: 2 });
  assert.equal(s.rebuyMax, 0);
  assert.equal(s.levelMinutes, 2);
  const room = new Room({ code: 'TNORBY', settings: s, now: () => T, pace: 0.001 });
  const ps = ['A', 'B', 'C'].map((name) => { const { player } = room.join({ name }); room.connect(player.id); player.ready = true; return player; });
  room.hostId = ps[0].id;
  const { player: L } = room.join({ name: 'Late', spectator: true }); room.connect(L.id);
  room.start(ps[0].id);
  // 늦은 참가는 된다
  room.setRole(L.id, false);
  assert.equal(L.role, 'player');
  assert.ok(!L.postBB);
  // 탈락한 B는 다시 못 들어온다
  const B = ps[1];
  room.hand.finished = true;
  B.stack = 0; room.tourneyOut(B); B.role = 'spectator'; B.seat = null;
  assert.throws(() => room.setRole(B.id, false), /노리바인/);
  const cb = room.comeBackInfo(B);
  assert.ok(!cb || cb.why && /노리바인/.test(cb.why), JSON.stringify(cb));
  room.clearAllTimers();
});

test('일반 게임은 리바인을 0번으로 못 정한다 (최소 1번) · 참가비·1인 금액 1천 원도 받는다', () => {
  assert.equal(sanitizeSettings({ rebuyMax: 0 }).rebuyMax, 1);
  assert.equal(sanitizeSettings({ mode: 'tournament', reentryLevels: 2, rebuyMax: 0 }).rebuyMax, 0);
  assert.equal(sanitizeSettings({ mode: 'tournament', reentryLevels: 2, rebuyMax: 3 }).rebuyMax, 3);
  const w = sanitizeSettings({ money: 'won', mode: 'tournament', buyWon: 1000, sb: 10, bb: 20 });
  assert.equal(w.buyWon, 1000);
  const w3 = sanitizeSettings({ money: 'won', mode: 'tournament', buyWon: 3000, sb: 30, bb: 60 });
  assert.equal(w3.buyWon, 3000);
});
