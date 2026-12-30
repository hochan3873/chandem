'use strict';
// 보이스톡: 서버는 명단과 연결 신호만 다룬다 — 같은 방 보이스톡에 함께 있는 사람끼리만 전달되고, 방을 떠나면 바로 빠지는지
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server/index');
const { io: ioc } = require('socket.io-client');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const call = (s, ev, d) => new Promise((res) => s.emit(ev, d, res));

async function setup() {
  const srv = createServer({ port: 0, pace: 0.05, limits: { guestRooms: true, approval: false, createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const all = [];
  const conn = () => { const s = ioc(`http://127.0.0.1:${port}`, { transports: ['websocket'], forceNew: true }); s.lists = []; s.sigs = []; s.byes = 0; s.on('talk:list', (d) => s.lists.push(d)); s.on('talk:signal', (d) => s.sigs.push(d)); s.on('talk:bye', () => { s.byes += 1; }); all.push(s); return s; };
  const A = conn(); const B = conn(); const C = conn();
  const made = await call(A, 'room:create', { name: '가', settings: { game: 'holdem', approval: false } });
  assert.ok(made.ok, made.message);
  const jb = await call(B, 'room:join', { code: made.code, name: '나' });
  assert.ok(jb.ok, jb.message);
  assert.ok((await call(C, 'room:create', { name: '딴방', settings: { game: 'holdem' } })).ok);
  return { srv, conn, A, B, C, code: made.code, jb, last: (s) => s.lists[s.lists.length - 1].list, done: async () => { all.forEach((s) => s.close()); await srv.close(); } };
}

test('보이스톡 신호는 같은 방 보이스톡에 있는 사람끼리만 전달된다', async () => {
  const x = await setup();
  try {
    const a = await call(x.A, 'talk:join', { mic: true });
    assert.ok(a.ok, a.message); assert.deepEqual(a.list, [], '처음 들어온 사람은 혼자');
    assert.equal((await call(x.B, 'talk:signal', { to: a.k, kind: 'offer', data: {} })).ok, false, '안 들어온 사람은 신호를 못 보냄');
    const b = await call(x.B, 'talk:join', { mic: false });
    assert.deepEqual(b.list.map((p) => p.k), [a.k], '나중에 온 사람이 먼저 있던 사람을 받음');
    assert.ok((await call(x.C, 'talk:join', {})).ok);
    await call(x.C, 'talk:signal', { to: a.k, kind: 'offer', data: { sdp: '딴방' } });
    assert.ok((await call(x.B, 'talk:signal', { to: a.k, kind: 'offer', data: { sdp: 'hi' } })).ok);
    await wait(80);
    assert.deepEqual(x.A.sigs.map((s) => [s.from, s.kind, s.data.sdp]), [[b.k, 'offer', 'hi']], '다른 방 신호는 안 옴');
    assert.deepEqual(x.last(x.A).map((p) => p.mic), [true, false]);
    assert.ok(!x.C.lists.some((l) => l.code === x.code), '다른 방 명단은 안 보임');
    await call(x.B, 'talk:mic', { on: true }); await wait(50);
    assert.equal(x.last(x.A)[1].mic, true);
    const st = JSON.stringify(x.srv.rooms ? [...(x.srv.rooms.values ? x.srv.rooms.values() : [])].map((r) => r.serialize()) : []);
    assert.ok(!st.includes(a.k), '방 저장에 안 들어감');
  } finally { await x.done(); }
});

test('보이스톡: 이상한 신호 · 너무 큰 신호 · 너무 많은 신호는 막는다', async () => {
  const x = await setup();
  try {
    const a = await call(x.A, 'talk:join', {}); await call(x.B, 'talk:join', {});
    assert.equal((await call(x.B, 'talk:signal', { to: a.k, kind: 'evil', data: {} })).ok, false);
    assert.equal((await call(x.B, 'talk:signal', { to: a.k, kind: 'offer', data: 'x'.repeat(30000) })).ok, false);
    let bad = 0;
    for (let i = 0; i < 640; i++) if (!(await call(x.B, 'talk:signal', { to: 'nobody', kind: 'ice', data: {} })).ok) bad += 1;
    assert.ok(bad >= 40, `10초에 600개까지 (막힌 수 ${bad})`);
    const D = x.conn();
    assert.equal((await call(D, 'talk:join', {})).ok, false, '방에 없는 사람은 못 들어옴');
    assert.equal((await call(D, 'talk:who', {})).ok, false);
  } finally { await x.done(); }
});

test('보이스톡: 나가기 · 방 나가기 · 연결 끊김이면 명단에서 빠지고, 같은 사람이 다른 창에서 들어오면 먼저 창이 나온다', async () => {
  const x = await setup();
  try {
    await call(x.A, 'talk:join', {}); await call(x.B, 'talk:join', {}); await wait(50);
    assert.equal(x.last(x.A).length, 2);
    await call(x.B, 'talk:leave', {}); await wait(50);
    assert.equal(x.last(x.A).length, 1, '나가기');
    await call(x.B, 'talk:join', {});
    assert.ok((await call(x.B, 'room:leave', {})).ok); await wait(80);
    assert.equal(x.last(x.A).length, 1, '방 나가기');
    const B2 = x.conn();
    const j = await call(B2, 'room:join', { code: x.code, name: '다' });
    assert.ok(j.ok, j.message);
    await call(B2, 'talk:join', {}); await wait(50);
    assert.equal(x.last(x.A).length, 2);
    // 같은 사람이 다른 창에서 이어 들어와 보이스톡을 누르면 먼저 창은 나온다 (한 사람 소리가 두 번 나지 않게)
    let bye = 0; B2.on('talk:bye', () => { bye += 1; });
    const B3 = x.conn();
    assert.ok((await call(B3, 'room:resume', { code: x.code, token: j.token })).ok);
    assert.ok((await call(B3, 'talk:join', {})).ok); await wait(80);
    assert.equal(bye, 1, '먼저 창에 알림');
    assert.equal(x.last(x.A).length, 2, '명단엔 한 번만');
    B3.close(); B2.close(); await wait(200);
    assert.equal(x.last(x.A).length, 1, '연결 끊김');
  } finally { await x.done(); }
});
