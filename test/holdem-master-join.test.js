'use strict';
// 마스터(운영자) 계정이 친구 방에 들어올 때: 관전을 끄면 보통 사람처럼 앉거나(승인 방은 방장 승인) · 비밀번호 없이 들어오는 건 관전만
const test = require('node:test');
const assert = require('node:assert/strict');
const { Room, sanitizeSettings } = require('../server/room');

const master = { id: 'M1', nickname: '찬마스터', isMaster: true, stats: { omok: { rating: 1000 } } };
const friend = { id: 'F1', nickname: '친구', isMaster: false, stats: { omok: { rating: 1000 } } };

function mk(settings) {
  const room = new Room({ code: 'MASTER', settings: sanitizeSettings({ sb: 10, bb: 20, startChips: 1000, maxPlayers: 6, ...settings }), now: () => 1_000_000, pace: 0.001 });
  const host = room.join({ name: '방장', ip: '1.1.1.1', password: settings.password }).player;
  return { room, host };
}

test('승인 방(비밀번호 없음): 마스터가 관전을 끄고 들어오면 방장 승인을 기다렸다가 앉는다 (예전엔 강제로 운영자 관전이 돼 못 앉음)', () => {
  const { room, host } = mk({ approval: true });
  const r = room.join({ name: '찬마스터', user: master, spectator: false, seat: 3, ip: '2.2.2.2' });
  assert.equal(r.pending, true, '보통 사람처럼 승인 대기');
  assert.ok(!r.player.masterPeek);
  room.approve(host.id, r.player.id, true);
  assert.equal(r.player.role, 'player');
  assert.equal(r.player.seat, 3, '고른 자리에 앉음');
  room.clearAllTimers();
});

test('승인 방(비밀번호 없음): 마스터가 관전으로 들어와도 보통 관전자 → 나중에 앉을 수 있다', () => {
  const { room } = mk({ approval: true });
  const r = room.join({ name: '찬마스터', user: master, spectator: true, ip: '2.2.2.2' });
  assert.equal(r.pending, false);
  assert.equal(r.player.role, 'spectator');
  assert.ok(!r.player.masterPeek, '운영자 관전 표시 없음');
  room.setRole(r.player.id, false); // 대기실이면 바로 앉음 (게임 중이면 방장에게 자리 요청)
  assert.equal(r.player.role, 'player');
  room.clearAllTimers();
});

test('비밀번호 방: 마스터는 비밀번호 없이 관전만 · 관전을 끄면 비밀번호가 필요 · 맞게 넣고 다시 들어오면 앉을 수 있다', () => {
  const { room } = mk({ password: '1234' });
  assert.throws(() => room.join({ name: '친구', user: friend, spectator: true, ip: '3.3.3.3' }), /비밀번호가 맞지 않아요/);
  assert.throws(() => room.join({ name: '찬마스터', user: master, spectator: false, ip: '2.2.2.2' }), /자리에 앉으려면 비밀번호를 넣어 주세요/);
  const r = room.join({ name: '찬마스터', user: master, spectator: true, ip: '2.2.2.2' });
  assert.equal(r.player.role, 'spectator');
  assert.equal(r.player.masterPeek, true, '비밀번호를 건너뛴 운영자 관전');
  assert.throws(() => room.setRole(r.player.id, false), /비밀번호를 넣고 다시 들어와/);
  // 같은 계정으로 비밀번호를 맞게 넣고 다시 들어옴 → 같은 자리(관전) 그대로, 운영자 관전 표시는 풀림
  const again = room.join({ name: '찬마스터', user: master, spectator: false, password: '1234', ip: '2.2.2.2' });
  assert.equal(again.resumed, true);
  assert.equal(again.player, r.player);
  assert.ok(!r.player.masterPeek);
  room.setRole(r.player.id, false);
  assert.equal(r.player.role, 'player');
  // 처음부터 비밀번호를 맞게 넣은 마스터는 보통 관전자
  const { room: room2 } = mk({ password: '1234' });
  const r2 = room2.join({ name: '찬마스터', user: master, spectator: true, password: '1234', ip: '2.2.2.2' });
  assert.ok(!r2.player.masterPeek);
  room.clearAllTimers(); room2.clearAllTimers();
});

test('서버를 다시 켜면: 비밀번호 없는 방에 남아 있던 예전 운영자 관전 표시는 풀린다 (비밀번호 방은 그대로)', () => {
  const { room } = mk({ approval: true });
  const r = room.join({ name: '찬마스터', user: master, spectator: true, ip: '2.2.2.2' });
  r.player.masterPeek = true; // 예전 서버가 승인 방에서 붙이던 표시
  const back = Room.restore(JSON.parse(JSON.stringify(room.serialize())), () => 1_000_000);
  assert.ok(!back.players.find((p) => p.userId === master.id).masterPeek);
  const { room: pw } = mk({ password: '9999' });
  pw.join({ name: '찬마스터', user: master, spectator: true, ip: '2.2.2.2' });
  const back2 = Room.restore(JSON.parse(JSON.stringify(pw.serialize())), () => 1_000_000);
  assert.equal(back2.players.find((p) => p.userId === master.id).masterPeek, true);
  for (const x of [room, back, pw, back2]) x.clearAllTimers();
});
