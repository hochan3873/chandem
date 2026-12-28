'use strict';
// 12/28: 관전 인원에 연결 끊긴 사람은 안 셈 · 새 표정 4개
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Room, EMOTES, sanitizeSettings } = require('../server/room');
const PUB = path.join(__dirname, '..', 'public');

function make() {
  let T = 1_000_000;
  const room = new Room({ code: 'SPEC28', settings: sanitizeSettings({ sb: 10, bb: 20, startChips: 1000 }), now: () => T, pace: 0.001 });
  const join = (name, spectator) => { const { player } = room.join({ name, spectator }); room.connect(player.id); return player; };
  const A = join('A'), B = join('B'), S1 = join('S1', true), S2 = join('S2', true);
  A.ready = B.ready = true; room.hostId = A.id;
  return { room, A, S1, S2, tick: (ms) => { T += ms; } };
}

test('관전 인원: 연결 끊긴 사람은 빼고, 다시 들어오면 다시 셈', () => {
  const { room, A, S1, S2 } = make();
  room.start(A.id);
  assert.equal(room.listing().spectators, 2);
  room.disconnect(S2.id);
  assert.equal(room.listing().spectators, 1);
  const seen = room.viewFor(A.id).players.filter((p) => p.role === 'spectator' && p.connected).map((p) => p.name);
  assert.deepEqual(seen, [S1.name]);
  room.connect(S2.id);
  assert.equal(room.listing().spectators, 2);
  room.clearAllTimers();
});

test('표정: 새 표정 4개를 보낼 수 있고, 화면에 있는 표정은 모두 그림과 서버 이름이 있다', () => {
  const { room, A, tick } = make();
  const got = []; room.onEmote = (e) => got.push(e.kind);
  for (const k of ['shock', 'sorry', 'sleepy', 'cool']) { tick(60_000); room.emote(A.id, k); }
  assert.deepEqual(got, ['shock', 'sorry', 'sleepy', 'cool']);
  const src = fs.readFileSync(path.join(PUB, 'js', 'app.js'), 'utf8');
  const keys = [...src.match(/const EMOTES = (\[\[[\s\S]*?\]\]);/)[1].matchAll(/\['(\w+)', '/g)].map((m) => m[1]);
  assert.equal(keys.length, 14);
  for (const k of keys) {
    assert.ok(EMOTES.includes(k), k);
    assert.ok(fs.existsSync(path.join(PUB, 'img', 'emotes', k + '.webp')), k + ' 그림');
  }
  room.clearAllTimers();
});
