'use strict';
// 게임 안에서 바로 꾸미기 (12/29): 자리에 산 카드 뒷면 · 풀세트가 붙고, 안 산 캐릭터는 못 낀다
const test = require('node:test');
const assert = require('node:assert');
const { Room, sanitizeSettings } = require('../server/room');
const { createHoldemPro } = require('../server/holdem-pro');
const mk = () => { let t = 1e12; const r = new Room({ code: 'LOOK', settings: sanitizeSettings({ game: 'holdem', mode: 'cash' }), now: () => t }); return { r, tick: (ms) => { t += ms; } }; };

test('앉을 때 · 게임 중에 바꾸면 남의 화면에도 보인다', () => {
  const { r, tick } = mk();
  const a = r.join({ name: '가', avatar: 1, look: { chars: [13], emoSet: 13, back: 'set-duck', set: 'set-duck' } }).player;
  const b = r.join({ name: '나', avatar: 2 }).player;
  const see = () => r.viewFor(b.id).players.find((p) => p.id === a.id);
  assert.equal(see().back, 'set-duck'); assert.equal(see().set, 'set-duck');
  assert.equal(r.viewFor(a.id).players.find((p) => p.id === b.id).back, undefined);
  tick(1000);
  r.setLook(a.id, { avatar: 13, look: { chars: [13], emoSet: 0, back: 'back-red', set: null } });
  assert.equal(see().avatar, 13); assert.equal(see().back, undefined); assert.equal(see().set, undefined); assert.equal(a.emoSet, 0);
  assert.throws(() => r.setLook(a.id, { avatar: 2, look: {} }), /천천히/);
});
test('안 산 캐릭터는 게임 중에도 못 낀다', () => {
  const { r } = mk();
  const a = r.join({ name: '가', avatar: 1 }).player;
  r.setLook(a.id, { avatar: 12, look: { chars: [], emoSet: 0, back: 'back-red', set: null } });
  assert.notEqual(a.avatar, 12);
});
