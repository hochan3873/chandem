'use strict';
// 처음 닉네임 · 가입할 때 적는 이름 (12/29 — 닉네임을 자꾸 바꿔 누가 누군지 모르겠다)
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server/index');

let srv, base, ip = 0;
test.before(async () => { srv = createServer({ port: 0, limits: { approval: false } }); base = `http://127.0.0.1:${await srv.listen()}`; });
test.after(async () => { await srv.close(); });
const req = (method, url, body, token) => fetch(base + url, {
  method, headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.77.0.${++ip}`, ...(token ? { authorization: 'Bearer ' + token } : {}) },
  body: body ? JSON.stringify(body) : undefined,
}).then((r) => r.json());
const join = (username, nickname, realName) => req('POST', '/api/auth/signup', { username, password: 'secret12', nickname, realName });
const card = async (u, token) => (await req('GET', `/api/rank/card/holdem?user=${u}`, null, token)).card;

test('가입할 때 이름을 꼭 적어야 함 (아이디 가입 · 이 기기로 시작)', async () => {
  for (const bad of [undefined, '', '김', '1234', 'ㅋㅋ', '<b>홍</b>']) {
    assert.equal((await join('noname1', '무명', bad)).ok, false, String(bad));
    assert.equal((await req('POST', '/api/site/device-account', { nickname: '무명', realName: bad })).ok, false, String(bad));
  }
  const d = await req('POST', '/api/site/device-account', { nickname: '기기', realName: ' 홍 길동 ' });
  assert.equal(d.ok, true, d.message);
  assert.equal((await srv.accounts.store.byId(d.user.id)).meta.real, '홍 길동');
});

test('처음 닉네임은 누구나 · 이름은 같이 게임한 친구에게만', async () => {
  const a = await join('org_a', '처음이', '김하나'), b = await join('org_b', '친구', '이두리'), c = await join('org_c', '남남', '박세모');
  assert.ok(a.ok && b.ok && c.ok);
  assert.equal(a.user.real, undefined); assert.equal(a.user.meta, undefined);
  assert.equal((await card('org_a')).first, null, '안 바꿨으면 안 보임');
  assert.equal((await req('POST', '/api/site/account/nickname', { nickname: '바뀐이' }, a.token)).ok, true);
  assert.deepEqual([(await card('org_a')).first, (await card('org_a')).real], ['처음이', null], '로그인 안 한 사람');
  assert.equal((await card('org_a', c.token)).real, null, '같이 안 친 사람');
  srv.cashHistory.record({ code: 'AAAA', at: Date.now(), by: b.user.id, hands: 5, rows: [{ name: '처음이', uid: a.user.id, in: 100, out: 200 }, { name: '친구', uid: b.user.id, in: 100, out: 0 }] });
  assert.deepEqual([(await card('org_a', b.token)).first, (await card('org_a', b.token)).real], ['처음이', '김하나']);
  assert.equal((await card('org_a', c.token)).real, null);
  const f = await req('GET', '/api/holdem/friends', null, b.token);
  const r = f.ranking.find((x) => x.name === '바뀐이'); assert.deepEqual([r.first, r.real], ['처음이', '김하나'], '친구 순위에서 누른 창');
  // 또 바꿔도(하루 지난 셈) 처음 닉네임은 그대로
  const u = await srv.accounts.store.byId(a.user.id); u.meta.nickAt = 0;
  assert.equal((await req('POST', '/api/site/account/nickname', { nickname: '또바꿈' }, a.token)).ok, true);
  assert.equal((await card('org_a')).first, '처음이');
});

test('예전에 바꾼 사람: 지난 게임 기록에 남은 가장 오래된 이름이 처음 닉네임', async () => {
  const a = await join('old_a', '지금이름', '최옛날'), b = await join('old_b', '옆사람', '정옆집');
  const u = await srv.accounts.store.byId(a.user.id); u.meta = {}; // 12/29 전 계정
  const rows = (n) => [{ name: n, uid: a.user.id, in: 1, out: 2 }, { name: '옆사람', uid: b.user.id, in: 2, out: 1 }];
  srv.cashHistory.record({ code: 'BBBB', at: 1000, rows: rows('옛이름 (2)') });
  srv.cashHistory.record({ code: 'CCCC', at: 2000, rows: rows('중간이름') });
  assert.deepEqual([(await card('old_a')).first, (await card('old_a', b.token)).real], ['옛이름', null]);
  await req('POST', '/api/site/account/nickname', { nickname: '새이름' }, a.token);
  assert.equal((await srv.accounts.store.byId(a.user.id)).meta.nick0, '옛이름');
});

test('이름 없이 가입한 예전 회원은 한 번만 이름을 적음', async () => {
  const old = await srv.accounts.signup({ username: 'nonreal', password: 'secret12', nickname: '예전회원' });
  const me = () => req('GET', '/api/auth/me', null, old.token);
  assert.equal((await me()).needName, true);
  // 이름을 적기 전엔 친구 방을 만들 수도 들어갈 수도 없고, 같이 친 친구에게는 '아직 안 적음' 이 보인다 (12/30)
  const pal = await join('norealpal', '짝꿍', '이짝꿍');
  srv.cashHistory.record({ code: 'DDDD', at: Date.now(), by: pal.user.id, hands: 5, rows: [{ name: '예전회원', uid: old.user.id, in: 1, out: 2 }, { name: '짝꿍', uid: pal.user.id, in: 2, out: 1 }] });
  const seen = async (t) => { const c = await card('nonreal', t); return [c.real, c.noReal]; };
  assert.deepEqual(await seen(pal.token), [null, true]); assert.deepEqual(await seen(), [null, false], '남남에게는 안 보임');
  const { io: connect } = require('socket.io-client');
  const sock = connect(base, { transports: ['websocket'], forceNew: true });
  const emit = (ev, d) => new Promise((r) => sock.emit(ev, d, r));
  const palRoom = await emit('room:create', { auth: pal.token, settings: { game: 'holdem' } }); assert.equal(palRoom.ok, true, palRoom.message);
  const s2 = connect(base, { transports: ['websocket'], forceNew: true });
  const emit2 = (ev, d) => new Promise((r) => s2.emit(ev, d, r));
  for (const spectator of [false, true]) assert.match((await emit2('room:join', { code: palRoom.code, auth: old.token, spectator })).message, /이름을 먼저/);
  assert.match((await emit2('room:create', { auth: old.token, settings: { game: 'holdem' } })).message, /이름을 먼저/);
  assert.equal((await req('POST', '/api/auth/login', { username: 'nonreal', password: 'secret12' })).needName, true);
  assert.equal((await req('POST', '/api/site/account/realname', { realName: '나예전' })).ok, false, '로그인 안 함');
  assert.equal((await req('POST', '/api/site/account/realname', { realName: '1' }, old.token)).ok, false);
  assert.equal((await req('POST', '/api/site/account/realname', { realName: '나예전' }, old.token)).ok, true);
  assert.equal((await me()).needName, false);
  assert.deepEqual(await seen(pal.token), ['나예전', false]);
  const inNow = await emit2('room:join', { code: palRoom.code, auth: old.token }); assert.equal(inNow.ok, true, inNow.message);
  sock.close(); s2.close();
  assert.equal((await req('POST', '/api/site/account/realname', { realName: '딴이름' }, old.token)).ok, false, '두 번은 안 됨');
  const u = await srv.accounts.store.byId(old.user.id);
  assert.deepEqual([u.meta.real, u.meta.nick0], ['나예전', '예전회원']);
  assert.equal((await join('hasreal', '새회원', '김새별')).needName, undefined);
});
