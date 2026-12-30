'use strict';
// 친구 토너먼트 기록 ('방 만들기' 토너먼트의 순위 · 리바인 횟수 · 상품 · 누적 순위표) — 사장님 12/08
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTourneyHistory } = require('../server/tourney-history');
const { createServer } = require('../server/index');

test('토너먼트 기록: 같이 한 사람·방 만든 사람만 보고, 누적 순위표에 우승·입상·리바인 합계', async () => {
  const store = {};
  const kv = { get: async (k) => store[k], set: async (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); } };
  const h = createTourneyHistory({ kv });
  await h.ready;
  const row = (place, name, uid, rebuys = 0, extra = {}) => ({ place, name, uid, rebuys, ...extra });
  assert.equal(h.record({ code: 'AAA', at: 1, rows: [row(1, '찬', 'u1'), row(2, '봇', null, 0, { bot: true })] }), null, '사람이 하나뿐이면 안 남김');
  h.record({ code: 'AAA', at: 100, by: 'u1', rows: [row(1, '찬', 'u1'), row(2, '민', 'u2', 2), row(3, '손님', null, 1), row(4, 'AI', null, 0, { bot: true })] });
  h.record({ code: 'BBB', at: 200, by: 'u9', rows: [row(1, '민', 'u2', 1), row(2, '찬', 'u1', 3), row(3, '손님', null)] });
  assert.equal(h.record({ code: 'BBB', at: 200, rows: [row(1, 'x', 'a'), row(2, 'y', 'b')] }), null, '같은 토너먼트는 한 번만');
  h.record({ code: 'CCC', at: 300, by: 'u7', rows: [row(1, '남', 'u7'), row(2, '남2', 'u8')] }); // 내 것 아님

  const v = h.view('u1');
  assert.equal(v.count, 2);
  assert.deepEqual(v.recent.map((e) => e.code), ['BBB', 'AAA'], '최근 것이 위');
  assert.ok(!JSON.stringify(v).includes('u2'), '다른 사람 아이디는 화면에 안 보냄');
  const by = Object.fromEntries(v.ranking.map((b) => [b.name, b]));
  assert.deepEqual([by['찬'].n, by['찬'].wins, by['찬'].top3, by['찬'].rebuys, by['찬'].avg, by['찬'].me], [2, 1, 2, 3, 1.5, true]);
  assert.deepEqual([by['민'].wins, by['민'].rebuys, by['민'].avg], [1, 3, 1.5]);
  assert.deepEqual([by['손님'].n, by['손님'].rebuys], [2, 1], '로그인 안 한 사람은 닉네임으로 셈');
  assert.ok(!by.AI, 'AI는 순위표에서 빠짐');
  assert.equal(v.recent[1].rows.find((r) => r.name === '민').rebuys, 2);
  assert.equal(h.view('u9').count, 1, '방 만든 사람은 참가 안 해도 봄');
  assert.equal(h.view(null).count, 0);

  await h.flush();
  const again = createTourneyHistory({ kv });
  await again.ready;
  assert.equal(again.view('u1').count, 2, '서버를 다시 켜도 남아 있음');
});

test('방 만들기 토너먼트가 끝나면 기록되고 /api/holdem/tourney-history 로 본다 (정기전·연습은 안 남김)', async () => {
  const srv = createServer({ port: 0, pace: 0.05, limits: { guestRooms: true, approval: false, createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  const { io: connect } = require('socket.io-client');
  const socks = [];
  const mk = () => { const s = connect(base, { transports: ['websocket'], forceNew: true }); s.call = (e, d) => new Promise((r) => s.emit(e, d, r)); socks.push(s); return s; };
  const signup = async (u) => (await (await fetch(base + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ realName: '시험이름', username: u, password: 'secret12', nickname: u.slice(-6) }) })).json());
  const hist = async (token) => (await fetch(base + '/api/holdem/tourney-history', { headers: token ? { authorization: 'Bearer ' + token } : {} })).json();
  try {
    assert.deepEqual(await hist(), { ok: true, login: false }, '손님은 로그인 안내');
    const a = await signup('thist001'); const b = await signup('thist002'); const c = await signup('thist003');
    const cr = await mk().call('room:create', { auth: a.token, settings: { mode: 'tournament', startChips: 1000, levelMinutes: 5, reentryLevels: 3, prizes: ['치킨', '', '', '설거지'] } });
    assert.equal(cr.ok, true, cr.message);
    const jb = await mk().call('room:join', { auth: b.token, code: cr.code });
    assert.equal(jb.ok, true, jb.message);
    const jc = await mk().call('room:join', { code: cr.code, name: '손님짱' });
    assert.equal(jc.ok, true, jc.message);
    const room = srv.rooms.get(cr.code);
    for (const p of room.players) p.ready = true;
    room.start(cr.playerId);
    const B = room.get(jb.playerId); const G = room.get(jc.playerId);
    B.rebuys = 2;
    G.stack = 0; room.hand.finished = true; room.startHand();
    B.stack = 0; room.hand.finished = true; room.startHand();
    assert.equal(room.phase, 'lobby');
    const v = await hist(a.token);
    assert.equal(v.login, true);
    assert.equal(v.count, 1);
    const e = v.recent[0];
    assert.equal(e.code, cr.code);
    assert.deepEqual(e.rows.map((r) => [r.place, r.rebuys, r.prize]), [[1, 0, '치킨'], [2, 2, ''], [3, 0, '설거지']]);
    assert.equal(e.rows[0].me, true);
    assert.equal(v.ranking.find((x) => x.me).wins, 1);
    assert.equal((await hist(b.token)).count, 1, '같이 한 사람도 봄');
    assert.equal((await hist(c.token)).count, 0, '안 한 사람은 못 봄');
    // 연습 테이블에서 끝난 토너먼트는 안 남김
    const before = srv.tourneyHistory.view(a.user ? a.user.id : null).count;
    room.practice = true;
    room.onTourneyEnd({ at: 999, ranking: [{ id: cr.playerId, name: 'x', place: 1, rebuys: 0 }, { id: jb.playerId, name: 'y', place: 2, rebuys: 0 }] }, { [cr.playerId]: { uid: 'q1' }, [jb.playerId]: { uid: 'q2' } });
    assert.equal(srv.tourneyHistory.view('q1').count, 0, '연습은 기록 안 함');
    room.practice = false;
    assert.equal(srv.tourneyHistory.view(a.user ? a.user.id : null).count, before);
  } finally { socks.forEach((s) => s.close()); await srv.close(); }
});
