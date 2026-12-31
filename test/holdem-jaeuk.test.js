'use strict';
// 12/31: 계란장수 재욱 — 특별 캐릭터 + 콜 · 레이즈 전용 목소리
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SHOP } = require('../server/holdem-pro');
const { Room, sanitizeSettings } = require('../server/room');
const PUB = path.join(__dirname, '..', 'public');
const EMO = ['goodfold', 'nice', 'laugh', 'clap', 'think', 'sweat', 'angry', 'cry', 'mock', 'gg', 'shock', 'sorry', 'sleepy', 'cool'];
const has = (f) => fs.existsSync(path.join(PUB, f)) && fs.statSync(path.join(PUB, f)).size > 1000;

test('재욱: 다른 특별 캐릭터보다 비싸고, 얼굴 · 표정 그림 · 표정 소리가 다 있다', () => {
  const me = SHOP.find((x) => x.id === 'char-jaeuk');
  assert.equal(me.av, 16);
  for (const x of SHOP.filter((y) => y.kind === 'char' && y !== me)) assert.ok(me.price > x.price, x.id);
  assert.ok(has('img/avatars/a16.webp'));
  for (const k of 'abcd') { assert.ok(has(`img/emotes/c16${k}.webp`), k); assert.ok(has(`sounds/e_c16${k}.mp3`), k); }
});

test('재욱: 게임 목소리 17개가 모두 있다', () => {
  const names = ['v_call', 'v_fold', 'v_check', 'v_bet', 'v_raise', 'v_allin', 'v_win', ...Array.from({ length: 10 }, (_, i) => 'v_h' + i)];
  for (const n of names) assert.ok(has(`sounds/voice/jaeuk/${n}.mp3`), n);
});

test('재욱: 특수 표정은 재욱으로 앉은 사람만 보낼 수 있다', () => {
  let T = 1_000_000;
  const room = new Room({ code: 'JAEUK1', settings: sanitizeSettings({ sb: 10, bb: 20, startChips: 1000 }), now: () => T, pace: 0.001 });
  const { player: a } = room.join({ name: 'A' }); const { player: b } = room.join({ name: 'B' });
  room.connect(a.id); room.connect(b.id); a.avatar = 16; b.avatar = 3;
  const got = []; room.onEmote = (e) => got.push([e.id, e.kind]);
  for (const p of [a, b]) { T += 60_000; try { room.emote(p.id, 'c16d'); } catch { /* 막히면 정상 */ } }
  assert.deepEqual(got, [[a.id, 'c16d']]);
  room.clearAllTimers();
});

test('재욱 풀세트: 맵 · 테이블 · 카드 뒷면 · 표정 14개 그림과 목소리가 다 있고, 재욱이 있어야 산다', () => {
  const set = SHOP.find((x) => x.id === 'set-jaeuk');
  assert.deepEqual([set.kind, set.av, set.needs], ['set', 16, 'char-jaeuk']);
  for (const k of ['back', 'bg', 'bg-s', 'map', 'map-l']) assert.ok(has(`img/holdem/set/16-${k}.webp`), k);
  for (const k of EMO) { assert.ok(has(`img/emotes/s16/${k}.webp`), k); assert.ok(has(`sounds/voice/jaeuk/e_${k}.mp3`), k); }
  const css = fs.readFileSync(path.join(PUB, 'css/style.css'), 'utf8');
  const n = (id) => css.split(id).length;
  assert.equal(n('set-jaeuk'), n('set-otter'), '다른 세트와 똑같이 화면에 걸려 있다');
  assert.match(fs.readFileSync(path.join(PUB, 'js/app.js'), 'utf8'), /'set-jaeuk': 16/);
});
test('특수 표정 소리: 모든 캐릭터 것이 소리 목록과 파일에 다 있다 (목록에 없으면 소리가 안 남)', () => {
  const fs = require('fs'); const path = require('path');
  const dir = path.join(__dirname, '../public/sounds');
  const list = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const app = fs.readFileSync(path.join(__dirname, '../public/js/app.js'), 'utf8');
  const names = [...new Set(app.match(/'e_c\d+[a-z]'/g).map((x) => x.slice(1, -1)))];
  assert.ok(names.length >= 19);
  for (const n of names) { assert.ok(list[n], `${n} 소리 목록`); assert.ok(fs.existsSync(path.join(dir, list[n])), `${n} 파일`); }
});
