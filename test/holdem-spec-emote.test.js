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

test('특별 캐릭터: 산 사람만 앉을 수 있고, 특수 표정은 그 캐릭터만 보낸다', () => {
  const { CHAR_EMOTES } = require('../server/room');
  const { room, A, tick } = make();
  assert.ok(room.pickAvatar(11) <= 10, '안 산 사람은 자동으로 (1~10)');
  assert.ok(room.pickAvatar(12, [11]) <= 10, '다른 캐릭터를 산 것으로는 안 됨');
  assert.equal(room.pickAvatar(11, [11]), 11);
  assert.ok(room.pickAvatar(99, [99]) <= 10);
  const got = []; room.onEmote = (e) => got.push(e.kind);
  A.photo = null; A.avatar = 3; tick(60_000);
  assert.throws(() => room.emote(A.id, 'c11a'));
  A.avatar = 11; tick(60_000); room.emote(A.id, 'c11a');
  tick(60_000); assert.throws(() => room.emote(A.id, 'c12a'));
  tick(60_000); room.emote(A.id, 'cool');
  assert.deepEqual(got, ['c11a', 'cool']);
  const src = fs.readFileSync(path.join(PUB, 'js', 'app.js'), 'utf8');
  for (const [n, keys] of Object.entries(CHAR_EMOTES)) {
    assert.ok(fs.existsSync(path.join(PUB, 'img', 'avatars', `a${n}.webp`)), `a${n} 그림`);
    for (const k of keys) {
      assert.ok(src.includes(`['${k}', `), k + ' 화면');
      assert.ok(fs.existsSync(path.join(PUB, 'img', 'emotes', k + '.webp')), k + ' 그림');
    }
  }
  room.clearAllTimers();
});

test('겨울 장식은 12~2월, 크리스마스(캐럴 · 전구)는 12월 25일까지 (한국 시간)', () => {
  const src = fs.readFileSync(path.join(PUB, 'js', 'sound.js'), 'utf8');
  const pick = (n) => new Function('return ' + src.match(new RegExp(`export const ${n} = (.*);`))[1])();
  const isXmas = pick('isXmas'); const isWinter = pick('isWinter');
  const at = (x) => Date.parse(x + '+09:00');
  assert.equal(isXmas(at('2026-12-25T23:59:00')), true);
  assert.equal(isXmas(at('2026-12-26T00:00:00')), false);
  assert.equal(isXmas(at('2026-12-01T00:00:00')), true);
  assert.equal(isWinter(at('2026-12-28T12:00:00')), true);
  assert.equal(isWinter(at('2027-02-28T23:00:00')), true);
  assert.equal(isWinter(at('2027-03-01T00:00:00')), false);
});

test('캐릭터 풀세트: 그 캐릭터로 앉았을 때만 일반 표정에 세트 번호가 붙는다', () => {
  const { room, tick } = make();
  const got = []; room.onEmote = (e) => got.push(e.set || 0);
  const { player: D } = room.join({ name: '오리', avatar: 13, look: { chars: [13], emoSets: [13] } });
  assert.equal(D.avatar, 13);
  const say = (k) => { tick(60_000); room.emote(D.id, k); };
  say('cool'); say('c13a');
  D.avatar = 3; say('cool');
  D.avatar = 13; D.photo = 'x'; say('cool'); D.photo = null;
  const { player: N } = room.join({ name: '세트없음', avatar: 13, look: { chars: [13], emoSets: [] } });
  tick(60_000); room.emote(N.id, 'cool');
  assert.deepEqual(got, [13, 0, 0, 0, 0]);
  room.clearAllTimers();
});

test('표정 도배 막기: 3초에 한 번 · 짧은 사이 4번이면 15초 쉬기 (12/29)', () => {
  const { room, A, S1, tick } = make();
  tick(60_000);
  const got = []; room.onEmote = (e) => got.push(e.kind);
  room.emote(A.id, 'cool');
  assert.throws(() => room.emote(A.id, 'cool'), /조금 있다가/);
  for (let i = 0; i < 3; i++) { tick(3000); room.emote(A.id, 'cool'); }
  tick(3000);
  assert.throws(() => room.emote(A.id, 'cool'), /너무 많이/);
  room.emote(S1.id, 'cool'); // 다른 사람은 그대로 보낼 수 있음
  tick(12_000); room.emote(A.id, 'cool');
  assert.equal(got.length, 6);
  room.clearAllTimers();
});
