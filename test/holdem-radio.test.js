'use strict';
// 무전(누르고 말하기): 방 규칙 확인 + 실제 소켓으로 같은 방 사람에게만 전달되는지
const test = require('node:test');
const assert = require('node:assert/strict');
const { Room, sanitizeSettings } = require('../server/room');

function room2() {
  let T = 1_000_000;
  const room = new Room({ code: 'RADIOX', settings: sanitizeSettings({ sb: 10, bb: 20, startChips: 1000, maxPlayers: 6 }), now: () => T, pace: 0.001 });
  const a = room.join({ name: 'A', ip: '1.1.1.1' }).player;
  const b = room.join({ name: 'B', ip: '1.1.1.2' }).player;
  return { room, a, b, tick: (ms) => { T += ms; } };
}

test('무전 규칙: 형식·길이·크기 확인, 너무 자주·너무 많이는 막음, 저장 안 됨', () => {
  const { room, a, tick } = room2();
  const ok = room.voice(a.id, { mime: 'audio/mp4;codecs=mp4a.40.2', ms: 3000, bytes: 12000 });
  assert.equal(ok.name, 'A');
  assert.equal(ok.ms, 3000);
  assert.throws(() => room.voice(a.id, { mime: 'audio/mp4', ms: 2000, bytes: 9000 }), /조금 있다가/);
  tick(2000);
  assert.throws(() => room.voice(a.id, { mime: 'text/html', ms: 2000, bytes: 9000 }), /형식/);
  assert.throws(() => room.voice(a.id, { mime: 'audio/webm', ms: 100, bytes: 900 }), /누른 채로/);
  assert.throws(() => room.voice(a.id, { mime: 'audio/webm', ms: 2000, bytes: 0 }), /소리가 없어요/);
  assert.throws(() => room.voice(a.id, { mime: 'audio/webm', ms: 2000, bytes: 300 * 1024 }), /너무 길어요/);
  assert.equal(room.voice(a.id, { mime: 'audio/webm;codecs=opus', ms: 99999, bytes: 50000 }).ms, 12000, '길이는 12초로 자름');
  // 1분에 45초까지: 3 + 12 + 12 + 12 = 39 → 12초 더는 막힘
  tick(2000); room.voice(a.id, { mime: 'audio/webm', ms: 12000, bytes: 50000 });
  tick(2000); room.voice(a.id, { mime: 'audio/webm', ms: 12000, bytes: 50000 });
  tick(2000);
  assert.throws(() => room.voice(a.id, { mime: 'audio/webm', ms: 12000, bytes: 50000 }), /너무 많이/);
  tick(60000);
  assert.ok(room.voice(a.id, { mime: 'audio/webm', ms: 12000, bytes: 50000 }), '1분 지나면 다시 됨');
  assert.equal(room.serialize().voiceLog, undefined, '방 저장에 안 들어감');
  assert.throws(() => room.voice('nobody', { mime: 'audio/mp4', ms: 2000, bytes: 9000 }), /참가자/);
  room.clearAllTimers();
});

test('무전 전달: 보낸 사람 빼고 같은 방 사람만 음성을 그대로 받음', async () => {
  const { createServer } = require('../server/index');
  const { io: ioc } = require('socket.io-client');
  const srv = createServer({ port: 0, pace: 0.05, limits: { createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const url = `http://127.0.0.1:${port}`;
  const conn = () => ioc(url, { transports: ['websocket'], forceNew: true });
  const call = (s, ev, d) => new Promise((res) => s.emit(ev, d, res));
  const A = conn(); const B = conn(); const C = conn();
  try {
    const made = await call(A, 'room:create', { name: '무전가', settings: { game: 'holdem', approval: false } });
    assert.ok(made.ok, made.message);
    const joined = await call(B, 'room:join', { code: made.code, name: '무전나' });
    assert.ok(joined.ok, joined.message);
    const other = await call(C, 'room:create', { name: '딴방사람', settings: { game: 'holdem' } });
    assert.ok(other.ok, other.message);
    let gotA = 0; let gotC = 0;
    A.on('voice', () => { gotA += 1; });
    C.on('voice', () => { gotC += 1; });
    const bytes = Buffer.alloc(20000, 7);
    const heard = new Promise((res) => B.once('voice', res));
    const r = await call(A, 'voice:send', { mime: 'audio/mp4', ms: 2500, data: bytes });
    assert.ok(r.ok, r.message);
    const v = await heard;
    assert.equal(v.name, '무전가');
    assert.equal(v.mime, 'audio/mp4');
    assert.equal(Buffer.from(v.data).length, 20000);
    assert.equal(Buffer.from(v.data)[123], 7);
    await new Promise((res) => setTimeout(res, 150));
    assert.equal(gotA, 0, '보낸 사람은 안 받음');
    assert.equal(gotC, 0, '다른 방은 안 받음');
    // 방에 없는 사람은 못 보냄
    const D = conn();
    const bad = await call(D, 'voice:send', { mime: 'audio/mp4', ms: 2500, data: bytes });
    assert.equal(bad.ok, false);
    D.close();
  } finally {
    A.close(); B.close(); C.close();
    await srv.close();
  }
});
