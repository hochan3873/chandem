'use strict';
// 게임 안에서 바로 꾸미기 (12/29): 자리에 산 카드 뒷면 · 풀세트가 붙고, 안 산 캐릭터는 못 낀다
const test = require('node:test');
const assert = require('node:assert');
const { Room, sanitizeSettings } = require('../server/room');
const { createHoldemPro } = require('../server/holdem-pro');
const mk = () => { let t = 1e12; const r = new Room({ code: 'LOOK', settings: sanitizeSettings({ game: 'holdem', mode: 'cash' }), now: () => t }); return { r, tick: (ms) => { t += ms; } }; };

test('앉을 때 · 게임 중에 바꾸면 남의 화면에도 보인다', () => {
  const { r, tick } = mk();
  const a = r.join({ name: '가', avatar: 1, look: { chars: [13], emoSets: [13], back: 'set-duck', set: 'set-duck' } }).player;
  const b = r.join({ name: '나', avatar: 2 }).player;
  const see = () => r.viewFor(b.id).players.find((p) => p.id === a.id);
  assert.equal(see().back, 'set-duck'); assert.equal(see().set, 'set-duck');
  assert.equal(r.viewFor(a.id).players.find((p) => p.id === b.id).back, undefined);
  tick(1000);
  r.setLook(a.id, { avatar: 13, look: { chars: [13], emoSets: [], back: 'back-red', set: null } });
  assert.equal(see().avatar, 13); assert.equal(see().back, undefined); assert.equal(see().set, undefined); assert.deepEqual(a.emoSets, []);
  assert.throws(() => r.setLook(a.id, { avatar: 2, look: {} }), /천천히/);
});
test('안 산 캐릭터는 게임 중에도 못 낀다', () => {
  const { r } = mk();
  const a = r.join({ name: '가', avatar: 1 }).player;
  r.setLook(a.id, { avatar: 12, look: { chars: [], emoSets: [], back: 'back-red', set: null } });
  assert.notEqual(a.avatar, 12);
});

// ── 하루 한 번 무료 체험 (12/29) ──
const G = { guest: { id: 'trialguest1', key: 'k'.repeat(24) } };
const H = 3600 * 1000;
test('무료 체험: 칩 안 나가고 1시간 쓰고 원래대로 · 하루 한 번 · 다음 날 다시', () => {
  const clock = { t: Date.UTC(2026, 11, 29, 3) }; // 한국 낮 12시
  const pro = createHoldemPro({ now: () => clock.t });
  const id = { ...G, name: '가' };
  const p = pro.profile(id, '가').p; p.wallet = 20000;
  pro.buy(id, 'back-navy'); const wal = p.wallet;
  const r = pro.tryOn(id, 'set-duck');
  assert.equal(r.tried, '오리 농장'); assert.equal(p.wallet, wal); assert.equal(r.me.items.trial.id, 'set-duck'); assert.equal(r.me.items.trialLeft, false);
  assert.ok(!p.items.owned.includes('set-duck'));
  const l = pro.looksOf(id);
  assert.deepEqual([l.chars, l.emoSets, l.back, l.set, l.trialAv], [[13], [13], 'set-duck', 'set-duck', 13]);
  assert.deepEqual(l.after, { back: 'back-navy', set: null, emoSets: [] });
  assert.throws(() => pro.tryOn(id, 'char-otter'), /오늘 무료 체험|없는 물건/);
  pro.buy(id, 'set-none'); assert.equal(p.items.back, 'back-navy');
  pro.tryOn(id, 'set-duck'); assert.equal(p.items.set, 'set-duck'); // 체험 중엔 다시 끼울 수 있음
  clock.t += H;
  const e = pro.looksOf(id);
  assert.deepEqual([e.chars, e.emoSets, e.back, e.set, e.until], [[], [], 'back-navy', null, undefined]);
  assert.equal(p.items.felt, 'felt-red');
  assert.throws(() => pro.tryOn(id, 'char-duck'), /이미 썼어요/);
  clock.t += 12 * H; // 밤 12시 지남
  assert.equal(pro.tryOn(id, 'char-duck').tried, '멘붕 오리');
});
test('무료 체험 중에 사면 시간이 지나도 그대로 · 산 것과 기본은 체험 못 함', () => {
  const clock = { t: Date.UTC(2026, 11, 29, 3) };
  const pro = createHoldemPro({ now: () => clock.t });
  const id = { ...G, name: '가' }; const p = pro.profile(id, '가').p; p.wallet = 20000;
  assert.throws(() => pro.tryOn(id, 'back-red'), /이미 쓸 수/);
  pro.tryOn(id, 'back-navy'); const r = pro.buy(id, 'back-navy');
  assert.equal(p.wallet, 5000); assert.equal(r.me.items.trial, null);
  clock.t += 2 * H;
  assert.equal(pro.looksOf(id).back, 'back-navy');
  assert.throws(() => pro.tryOn(id, 'back-navy'), /이미 쓸 수/);
});
test('방에서도 체험 시간이 지나면 저절로 원래 모습', () => {
  const { r, tick } = mk();
  const a = r.join({ name: '가', avatar: 2 }).player; const b = r.join({ name: '나', avatar: 3 }).player;
  tick(1000);
  r.setLook(a.id, { avatar: 13, look: { chars: [13], emoSets: [13], back: 'set-duck', set: 'set-duck', until: 1e12 + 5000, trialAv: 13, after: { back: 'back-navy', set: null, emoSets: [] } } });
  const see = () => r.viewFor(b.id).players.find((p) => p.id === a.id);
  assert.equal(see().avatar, 13); assert.equal(see().set, 'set-duck');
  tick(5000);
  assert.equal(see().avatar, 2); assert.equal(see().set, undefined); assert.equal(see().back, 'back-navy'); assert.deepEqual(a.emoSets, []);
});

test('게임 중에 캐릭터를 바꾸면 표정도 그 캐릭터 것 · 화면 값과 보낸 값이 같다', () => {
  const { r, tick } = mk(); const got = []; r.onEmote = (e) => got.push([e.kind, e.set || 0]);
  const look = { chars: [12, 13], emoSets: [12, 13], back: 'set-duck', set: 'set-duck' };
  const a = r.join({ name: '가', avatar: 13, look }).player;
  const emo = () => r.viewFor(a.id).players.find((p) => p.id === a.id).emo || 0;
  const say = (k) => { tick(60000); r.emote(a.id, k); };
  assert.equal(emo(), 13); say('nice'); say('c13a');
  tick(1000); r.setLook(a.id, { avatar: 12, look });
  assert.equal(emo(), 12); say('nice'); say('c12a');
  assert.throws(() => say('c13a'), /알 수 없는/);
  tick(1000); r.setLook(a.id, { avatar: 2, look });
  assert.equal(emo(), 0); say('nice');
  assert.deepEqual(got, [['nice', 13], ['c13a', 0], ['nice', 12], ['c12a', 0], ['nice', 0]]);
  r.clearAllTimers();
});
test('운영자 계정은 어느 캐릭터든 그 동물 표정', () => {
  const pro = createHoldemPro({ kv: null, now: () => 1e12 });
  assert.deepEqual(pro.looksOf({ user: { id: 'm1', username: 'm1', isMaster: true } }).emoSets.sort(), [11, 12, 13, 14, 15, 16]);
  assert.deepEqual(pro.looksOf({ user: { id: 'n1', username: 'n1' } }).emoSets, []);
});
