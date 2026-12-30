'use strict';
// 같은 아이디면 다른 기기(PC → 폰)에서도 하던 방을 그 자리 그대로 이어서 (/api/holdem/my-rooms) — 사장님 12/08
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server/index');

test('하던 방 이어서 하기: 같은 아이디로 들어가 있는 방이 보이고, 받은 열쇠로 폰에서 같은 자리로 이어진다', async () => {
  const srv = createServer({ port: 0, pace: 0.05, limits: { guestRooms: true, approval: false, createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  const { io: connect } = require('socket.io-client');
  const socks = [];
  const mk = () => { const s = connect(base, { transports: ['websocket'], forceNew: true }); s.call = (e, d) => new Promise((r) => s.emit(e, d, r)); socks.push(s); return s; };
  const signup = async (u) => (await (await fetch(base + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ realName: '시험이름', username: u, password: 'secret12', nickname: u.slice(-6) }) })).json());
  const mine = async (token) => (await fetch(base + '/api/holdem/my-rooms', { headers: token ? { authorization: 'Bearer ' + token } : {} })).json();
  try {
    assert.deepEqual(await mine(), { ok: true, login: false, rooms: [] }, '손님은 없음');
    const a = await signup('myroom01'); const b = await signup('myroom02');
    assert.deepEqual((await mine(a.token)).rooms, []);
    const pc = mk();
    const c = await pc.call('room:create', { auth: a.token, settings: { sb: 10, bb: 20 } });
    assert.equal(c.ok, true, c.message);
    const j = await mk().call('room:join', { auth: b.token, code: c.code });
    assert.equal(j.ok, true, j.message);
    const m = await mine(a.token);
    assert.equal(m.rooms.length, 1);
    assert.equal(m.rooms[0].code, c.code);
    assert.equal(m.rooms[0].game, 'holdem');
    assert.equal(m.rooms[0].playerId, c.playerId);
    assert.equal(m.rooms[0].token, c.token, '그 자리 열쇠');
    // 폰: 받은 열쇠로 다시 연결 → 같은 사람, 새 자리 안 생김
    const phone = mk();
    const r = await phone.call('room:resume', { code: c.code, token: m.rooms[0].token });
    assert.equal(r.ok, true, r.message);
    assert.equal(r.playerId, c.playerId);
    const room = srv.rooms.get(c.code);
    assert.equal(room.players.filter((p) => !p.isBot).length, 2, '자리가 늘지 않음');
    // PC 창을 닫아도 폰이 연결돼 있으니 그대로 연결됨
    pc.close();
    await new Promise((res) => setTimeout(res, 150));
    assert.equal(room.get(c.playerId).connected, true);
    // 방을 나가면 목록에서 빠짐 · 다른 사람 방은 안 보임
    await phone.call('room:leave', {});
    assert.deepEqual((await mine(a.token)).rooms, []);
    assert.equal((await mine(b.token)).rooms.length, 1);
  } finally { socks.forEach((s) => s.close()); await srv.close(); }
});
