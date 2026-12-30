'use strict';
// 새 아이디 승인 · 한 폰에 아이디 하나 · 같은 폰 묶어 보기 (12/30)
const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server/index');
const { createAccounts } = require('../server/accounts');
const acct = createAccounts({ file: null });

const D1 = 'phoneAAAAAAAAAAAAAAA1'; const D2 = 'phoneBBBBBBBBBBBBBBB2'; const DB = 'phoneBossBossBossBoss';
const sent = []; let srv; let base; const socks = [];
let n = 0; // 가입 횟수 제한(주소당 1분 8번)에 안 걸리게 부를 때마다 다른 주소
const post = async (path, body, { auth, dev, get } = {}) => (await fetch(base + path, { method: get ? 'GET' : 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${++n}`, ...(auth ? { authorization: 'Bearer ' + auth } : {}), ...(dev ? { 'x-gw-dev': dev } : {}) }, body: get ? undefined : JSON.stringify(body || {}) })).json();
const join = (username, dev, nickname = username) => post('/api/auth/signup', { username, password: 'test-1234', nickname, realName: '시험이' }, { dev });
const sock = () => { const s = connect(base, { transports: ['websocket'], forceNew: true }); socks.push(s); return (ev, d) => new Promise((r) => s.emit(ev, d || {}, r)); };
test.before(async () => { srv = createServer({ port: 0, pace: 0.05, accounts: acct, limits: { createGapMs: 0, roomsPerIp: 1000 }, push: { env: { VAPID_PUBLIC_KEY: 'p', VAPID_PRIVATE_KEY: 'k' }, sender: async (s, p) => { sent.push([s.endpoint, p.body, p.url]); } } }); base = `http://127.0.0.1:${await srv.listen()}`; });
test.after(async () => { socks.forEach((s) => s.close()); await srv.close(); });

test('승인 전엔 친구 방을 못 만들고 못 들어가고, 승인하면 되고, 끄면 다시 막힌다', async () => {
  const boss = await join('gun8401', DB, '사장'); assert.equal(boss.ok, true, boss.message); assert.equal(boss.user.pending, undefined);
  const a = await join('minsu', D1, '민수'); assert.equal(a.user.pending, 'wait');
  const room = await sock()('room:create', { auth: boss.token, settings: { game: 'holdem' } }); assert.equal(room.ok, true, room.message);
  const go = () => sock()('room:join', { code: room.code, auth: a.token });
  assert.match((await go()).message, /승인/);
  assert.match((await sock()('room:join', { code: room.code, auth: a.token, spectator: true })).message, /승인/);
  assert.match((await sock()('room:create', { auth: a.token, settings: { game: 'seotda' } })).message, /승인/);
  assert.equal((await sock()('room:practice', { auth: a.token, bots: 2, settings: { game: 'holdem' } })).ok, true, 'AI 연습은 그대로');
  assert.equal((await post('/api/holdem/approved', null, { auth: a.token, get: true })).approved, false);
  assert.equal((await post('/api/holdem/me', {}, { auth: boss.token })).waiting, 1);
  assert.equal((await post('/api/holdem/me', {}, { auth: a.token })).waiting, undefined);
  for (const p of ['/members', '/member-set', '/member-phone']) assert.match((await post('/api/holdem' + p, { id: a.user.id, state: 'ok' }, { auth: a.token })).message, /사장님/);
  const l = await post('/api/holdem/members', {}, { auth: boss.token });
  assert.deepEqual(l.waiting.map((u) => [u.nick, u.real, u.state]), [['민수', '시험이', 'wait']]);
  assert.equal((await post('/api/holdem/member-set', { id: a.user.id, state: 'ok' }, { auth: boss.token })).ok, true);
  assert.equal((await post('/api/holdem/approved', null, { auth: a.token, get: true })).approved, true);
  assert.equal((await go()).ok, true);
  await post('/api/holdem/member-set', { id: a.user.id, state: 'off' }, { auth: boss.token });
  assert.match((await go()).message, /들어갈 수 없게/);
  assert.equal((await post('/api/holdem/member-set', { id: boss.user.id, state: 'off' }, { auth: boss.token })).ok, false);
});

test('아이디가 있는 폰에서는 새로 못 만들고, 풀어 주면 만든다 · 같은 폰 아이디는 묶여 보인다', async () => {
  const boss = await post('/api/auth/login', { username: 'gun8401', password: 'test-1234' });
  const no = await join('minsu2', D1); assert.equal(no.ok, false); assert.match(no.message, /「민수」 아이디가 있어요/);
  const no2 = await post('/api/site/device-account', { nickname: '민수삼', realName: '시험이' }, { dev: D1 }); assert.match(no2.message, /「민수」/);
  const two = await Promise.all([join('twina', D2), join('twinb', D2)]); // 빨리 두 번 눌러도 하나만
  assert.equal(two.filter((x) => x.ok).length, 1);
  const id = (await post('/api/holdem/members', {}, { auth: boss.token })).all.find((u) => u.nick === '민수').id;
  assert.equal((await post('/api/holdem/member-phone', { id, free: true }, { auth: boss.token })).ok, true);
  assert.equal((await join('family', D1, '가족')).ok, true);
  await post('/api/holdem/member-phone', { id, free: false }, { auth: boss.token });
  assert.equal((await join('family2', D1)).ok, false);
  // 예전 회원(표시 없음)은 승인된 것 · 접속하면 폰이 적힌다 · 사장님 폰으로는 묶지 않는다
  const old = await join('oldie', null, '예전'); assert.equal(old.ok, true, old.message); const u = await acct.store.byId(old.user.id); delete u.meta.approve;
  const me = await post('/api/auth/me', null, { auth: old.token, get: true }); assert.equal(me.user.pending, undefined);
  await post('/api/holdem/me', {}, { auth: old.token, dev: DB }); await post('/api/holdem/me', {}, { auth: old.token, dev: D1 });
  await new Promise((r) => setTimeout(r, 50));
  const l = await post('/api/holdem/members', {}, { auth: boss.token });
  assert.equal(l.groups.length, 1); assert.deepEqual(l.groups[0].map((x) => x.nick).sort(), ['가족', '민수', '예전']);
});

test('새 아이디가 기다리면 알림을 켠 사장님 폰에만 알림이 간다 · 끄면 안 간다', async () => {
  const boss = await post('/api/auth/login', { username: 'gun8401', password: 'test-1234' });
  const other = await post('/api/auth/login', { username: 'minsu', password: 'test-1234' });
  const sub = (ep, auth, x = {}) => post('/api/push/subscribe', { subscription: { endpoint: 'https://push.example/' + ep, keys: { p256dh: 'p', auth: 'a' } }, add: ['holdemMember'], ...x }, { auth });
  assert.deepEqual((await sub('boss', boss.token)).opt, ['holdemMember']); await sub('other', other.token); await sub('guest');
  sent.length = 0;
  assert.equal((await join('newbie', 'phoneNNNNNNNNNNNNNNN9', '새내기')).ok, true);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(sent.length, 1); assert.equal(sent[0][0], 'https://push.example/boss'); assert.match(sent[0][1], /새내기 \(시험이\)/); assert.equal(sent[0][2], '/holdem?members=1');
  const off = await sub('boss', boss.token, { remove: ['holdemMember'] }); assert.deepEqual([off.opt, off.kinds], [[], []]);
  await join('newbie2', 'phoneMMMMMMMMMMMMMMM8'); await new Promise((r) => setTimeout(r, 80));
  assert.equal(sent.length, 1);
});
