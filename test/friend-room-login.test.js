'use strict';
// 친구 방은 로그인한 사람만 (12/30): 손님은 만들기 · 참가 · 관전 · 남의 연습 방 들어가기 모두 막힘 · 혼자 연습은 그대로
const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server/index');

test('손님은 친구 방에 못 들어가고, 로그인하면 들어간다', async () => {
  const srv = createServer({ port: 0, pace: 0.05, limits: { approval: false, createGapMs: 0, roomsPerIp: 1000 } });
  const base = `http://127.0.0.1:${await srv.listen()}`;
  const socks = [];
  const open = () => { const s = connect(base, { transports: ['websocket'], forceNew: true }); socks.push(s); return (ev, d) => new Promise((r) => s.emit(ev, d || {}, r)); };
  const acc = async (nickname) => (await (await fetch(base + '/api/site/device-account', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ realName: '시험이름', nickname }) })).json()).token;
  try {
    const host = await acc('방장이'); const pal = await acc('친구야');
    const guest = open();
    for (const game of ['holdem', 'seotda', 'omok']) {
      const no = await guest('room:create', { name: '지나가던이', settings: { game } });
      assert.equal(no.ok, false, game); assert.match(no.message, /로그인/);
    }
    const made = await open()('room:create', { auth: host, settings: { game: 'holdem' } });
    assert.equal(made.ok, true, made.message);
    for (const spectator of [false, true]) {
      const no = await guest('room:join', { code: made.code, name: '지나가던이', spectator });
      assert.equal(no.ok, false); assert.match(no.message, /로그인해야/);
    }
    assert.match((await guest('room:join', { code: made.code, name: '지나가던이', auth: '틀린토큰' })).message, /다시 로그인/);
    const yes = await open()('room:join', { code: made.code, auth: pal });
    assert.equal(yes.ok, true, yes.message);
    // 혼자 연습은 손님도 되지만, 그 방에 다른 손님이 끼어들 수는 없다
    const solo = await open()('room:practice', { name: '혼자연습', bots: 2, settings: { game: 'holdem' } });
    assert.equal(solo.ok, true, solo.message);
    assert.equal((await guest('room:join', { code: solo.code, name: '지나가던이' })).ok, false);
  } finally { socks.forEach((s) => s.close()); await srv.close(); }
});
