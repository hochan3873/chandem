'use strict';
// 상대 메모 · 색깔 표시 (12/11 e): 쓴 사람만 봄 · 로그인한 사람은 계정마다 저장 · 상대는 계정 번호를 섞은 열쇠(nk)로
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPlayerNotes, noteKey } = require('../server/player-notes');
const { createServer } = require('../server/index');

const memKv = () => { const m = new Map(); return { m, get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null), set: async (k, v) => { m.set(k, JSON.stringify(v)); } }; };

test('메모 저장: 색 · 메모 · 이름 · 둘 다 비우면 지움 · 잘못된 값은 거름', async () => {
  let t = 1000;
  const kv = memKv();
  const notes = createPlayerNotes({ kv, now: () => t });
  const k = noteKey('user-1');
  assert.match(k, /^u[0-9a-f]{12}$/);
  assert.equal(noteKey('user-1'), k, '같은 계정은 늘 같은 열쇠');
  assert.notEqual(noteKey('user-2'), k);
  assert.ok(!k.includes('user-1'), '계정 번호는 그대로 안 보냄');

  assert.deepEqual(await notes.list('me'), {});
  const v = await notes.save('me', { k, c: 'r', m: '블러핑 자주 함', n: '여져니' });
  assert.deepEqual(v, { c: 'r', m: '블러핑 자주 함', n: '여져니', at: 1000 });
  t = 2000;
  await notes.save('me', { k: 'n:손님1', c: 'zz', m: 'a'.repeat(300) });
  const all = await notes.list('me');
  assert.deepEqual(Object.keys(all).sort(), [k, 'n:손님1'].sort());
  assert.equal(all['n:손님1'].c, '', '없는 색은 빼고 저장');
  assert.equal(all['n:손님1'].m.length, 200, '메모는 200자까지');
  assert.deepEqual(await notes.list('other'), {}, '다른 사람 메모는 따로');

  // 이름 없이 색만 바꿔도 예전 이름은 남김
  await notes.save('me', { k, c: 'g', m: '블러핑 자주 함' });
  assert.equal((await notes.list('me'))[k].n, '여져니');
  // 색도 메모도 비우면 지움
  assert.equal(await notes.save('me', { k, c: '', m: '   ' }), null);
  assert.ok(!(k in (await notes.list('me'))));

  await assert.rejects(notes.save('me', { k: 'u-bad', c: 'r' }), /상대/);
  await assert.rejects(notes.save('me', { k: 'n:', c: 'r' }), /상대/);
  await assert.rejects(notes.save(null, { k, c: 'r' }), /로그인/);
});

test('메모가 500개를 넘으면 가장 오래 안 고친 것부터 지움 · 빨리 연달아 저장해도 안 섞임', async () => {
  let t = 0;
  const notes = createPlayerNotes({ kv: memKv(), now: () => ++t });
  await Promise.all(Array.from({ length: 502 }, (_, i) => notes.save('me', { k: 'n:p' + i, c: 'b' })));
  const all = await notes.list('me');
  assert.equal(Object.keys(all).length, 500);
  assert.ok(!('n:p0' in all) && !('n:p1' in all) && 'n:p501' in all);
});

test('서버: 손님은 저장 안 됨 · 로그인하면 내 메모만 보임 · 방 화면에 계정 열쇠(nk)', async () => {
  const srv = createServer({ port: 0, pace: 0.05, limits: { guestRooms: true, approval: false, createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  const { io: connect } = require('socket.io-client');
  const socks = [];
  const mk = () => { const s = connect(base, { transports: ['websocket'], forceNew: true }); s.call = (e, d) => new Promise((r) => s.emit(e, d, r)); socks.push(s); return s; };
  const json = async (path, token, body) => (await fetch(base + path, body ? { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) } : { headers: token ? { authorization: 'Bearer ' + token } : {} })).json();
  const signup = (u) => json('/api/auth/signup', null, { realName: '시험이름', username: u, password: 'secret12', nickname: u });
  try {
    const g = await json('/api/holdem/notes');
    assert.deepEqual([g.ok, g.login], [true, false]);
    const gs = await json('/api/holdem/note', null, { k: 'n:누구', c: 'r', m: 'x' });
    assert.equal(gs.ok, false, '손님은 서버에 저장 못 함 (그 기기에만)');

    const a = await signup('noteuser1'); const b = await signup('noteuser2');
    assert.equal(a.ok, true, a.message);
    // 방 화면: 로그인한 사람은 nk(계정 열쇠) · 손님은 없음
    const c1 = await mk().call('room:create', { auth: a.token, settings: {} });
    assert.equal(c1.ok, true, c1.message);
    const j = await mk().call('room:join', { code: c1.code, name: '손님이' });
    assert.equal(j.ok, true, j.message);
    const room = srv.rooms.get(c1.code);
    const view = room.viewFor(room.hostId);
    const pa = view.players.find((p) => p.name === 'noteuser1');
    const pg = view.players.find((p) => p.name === '손님이');
    assert.equal(pa.nk, noteKey(a.user.id));
    assert.equal(pg.nk, null);
    assert.ok(!JSON.stringify(view).includes(a.user.id), '방 화면에 계정 번호는 안 나감');

    // b 가 a 에게 메모
    const s1 = await json('/api/holdem/note', b.token, { k: pa.nk, c: 'p', m: '리버에서 큰 베팅은 진짜', n: 'noteuser1' });
    assert.equal(s1.ok, true, s1.message);
    assert.equal(s1.note.c, 'p');
    await json('/api/holdem/note', b.token, { k: 'n:손님이', c: 'y', m: '' });
    const lb = await json('/api/holdem/notes', b.token);
    assert.equal(lb.login, true);
    assert.deepEqual(Object.keys(lb.notes).sort(), [pa.nk, 'n:손님이'].sort());
    assert.equal(lb.notes[pa.nk].m, '리버에서 큰 베팅은 진짜');
    // a 는 b 가 쓴 메모를 못 봄
    const la = await json('/api/holdem/notes', a.token);
    assert.deepEqual(la.notes, {});
    // 지우기
    await json('/api/holdem/note', b.token, { k: pa.nk, c: '', m: '' });
    assert.deepEqual(Object.keys((await json('/api/holdem/notes', b.token)).notes), ['n:손님이']);
  } finally {
    socks.forEach((s) => s.close());
    await srv.close();
  }
});

test('친구 순위 줄에도 게임 자리와 같은 메모 열쇠가 온다 (손님은 없음)', () => {
  const { friendBoard } = require('../server/cash-history');
  const { noteKey } = require('../server/player-notes');
  const row = (name) => ({ n: 1, wins: 1, losses: 0, hp: 10, hw: 3, last: 1, name });
  const rows = friendBoard(new Map([['u:42', row('민수')], ['n:손님', row('손님')]]), new Map());
  assert.equal(rows.find((r) => r.name === '민수').nk, noteKey('42'));
  assert.equal(rows.find((r) => r.name === '손님').nk, null);
  assert.ok(!JSON.stringify(rows).includes('u:42'), '계정 번호는 안 보냄');
});
