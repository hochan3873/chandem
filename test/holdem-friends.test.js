'use strict';
// 친구 기록: '방 만들기' 일반 게임이 끝날 때마다 결과를 남기고, 토너먼트 기록과 합쳐 친구 순위(승률 · 우승)를 보여 준다 — 12/22부터 돈 없이
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server/index');
const { createCashHistory, friendBoard } = require('../server/cash-history');
const { Room, sanitizeSettings } = require('../server/room');

async function boot() {
  const srv = createServer({ port: 0, pace: 0.05, limits: { guestRooms: true, approval: false, createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  const { io: connect } = require('socket.io-client');
  const socks = [];
  const mk = () => { const s = connect(base, { transports: ['websocket'], forceNew: true }); s.call = (e, d) => new Promise((r) => s.emit(e, d, r)); socks.push(s); return s; };
  const signup = async (u) => (await (await fetch(base + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ realName: '시험이름', username: u, password: 'secret12', nickname: u.slice(-6) }) })).json());
  const api = async (path, token) => (await fetch(base + path, { headers: token ? { authorization: 'Bearer ' + token } : {} })).json();
  const post = async (path, body, token) => (await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) })).json();
  const close = async () => { for (const r of srv.rooms.values()) { try { r.clearAllTimers(); } catch {} } socks.forEach((s) => s.close()); await srv.close(); };
  return { srv, mk, signup, api, post, close };
}
async function users(t, names) {
  const out = [];
  for (const n of names) { const u = await t.signup(n); assert.equal(u.ok, true, u.message); out.push(u); }
  return out;
}
async function makeRoom(t, us, settings) {
  const cr = await t.mk().call('room:create', { auth: us[0].token, settings });
  assert.equal(cr.ok, true, cr.message);
  const ids = [cr.playerId];
  for (const u of us.slice(1)) { const j = await t.mk().call('room:join', { auth: u.token, code: cr.code }); assert.equal(j.ok, true, j.message); ids.push(j.playerId); }
  const room = t.srv.rooms.get(cr.code);
  room.players.forEach((p) => { p.ready = true; });
  return { room, P: (i) => room.get(ids[i]) };
}
const CASH = { startChips: 20000, sb: 100, bb: 200 };

test('친구 일반 게임: 게임 끝내기 → 친구 순위(승률)가 남고, 같이 한 사람만 본다 · 칩 결과표는 보내고 돈은 안 보냄', async () => {
  const t = await boot();
  try {
    const [a, b, c, d] = await users(t, ['fcash01', 'fcash02', 'fcash03', 'fcash04']);
    const { room, P } = await makeRoom(t, [a, b, c], CASH);
    room.start(room.hostId);
    assert.equal(room.phase, 'playing');
    const buy = P(0).totalBuyIn;
    assert.ok(buy > 0);
    P(0).stack = buy + 5000; P(1).stack = buy - 5000; P(2).stack = buy; // A +5천 · B −5천 · C 본전
    room.hand.finished = true;
    room.endGame(room.hostId);
    assert.equal(room.phase, 'lobby');

    const fa = await t.api('/api/holdem/friends', a.token);
    assert.equal(fa.login, true);
    assert.equal(fa.count, 1);
    assert.deepEqual(fa.ranking.map((r) => [r.name, r.cash.n, r.cash.wins, r.cash.rate]), [['cash01', 1, 1, null], ['cash03', 1, 0, null], ['cash02', 1, 0, null]]); // 끝난 판이 없으면 승률은 아직 없음 ('-')
    assert.deepEqual(fa.ranking.map((r) => [r.cash.losses, r.cash.gameRate]), [[0, 100], [0, 0], [1, 0]]); // 게임 승률 = 딴 채로 끝낸 게임 ÷ 한 게임 (본전은 승도 패도 아님)
    assert.equal(fa.ranking[0].me, true);
    assert.equal(fa.ranking[1].me, false);
    assert.equal(fa.recent.length, 1, '지난 게임 칩 결과표');
    assert.equal(fa.recent[0].rows.length, 3);
    assert.equal(fa.recent[0].rows.filter((r) => r.me).length, 1);
    for (const r of fa.recent[0].rows) assert.equal(r.net, r.out - r.in);
    for (const k of ['money', 'paid', 'won', 'netWon', 'transfers', 'rate']) assert.equal(JSON.stringify(fa).includes(`"${k}":`) && k !== 'won' && k !== 'rate', false, k);
    assert.equal(JSON.stringify(fa).includes(a.user.id), false, '아이디는 화면에 안 보냄');

    const fb = await t.api('/api/holdem/friends', b.token);
    assert.equal(fb.ranking.find((r) => r.me).cash.losses, 1);
    // 같이 안 한 사람은 못 봄 · 로그인 안 하면 없음
    const fd = await t.api('/api/holdem/friends', d.token);
    assert.deepEqual([fd.count, fd.ranking.length, fd.recent.length], [0, 0, 0]);
    assert.equal((await t.api('/api/holdem/friends')).login, false);
  } finally { await t.close(); }
});

test('친구 기록: \'게임 끝내기\' 없이 모두 나가서 방이 닫혀도 남고, 친구 순위는 토너먼트(우승)와 합쳐진다', async () => {
  const t = await boot();
  try {
    const [a, b] = await users(t, ['fmix01', 'fmix02']);
    const { room, P } = await makeRoom(t, [a, b], CASH);
    room.start(room.hostId);
    const buy = P(0).totalBuyIn;
    P(0).stack = buy + 3000; P(1).stack = buy - 3000;
    room.hand.finished = true;
    const [idA, idB] = [P(0).id, P(1).id];
    room.leave(idB);
    room.leave(idA);
    room.closeOut(); // 비어 있는 방을 정리할 때
    let f = await t.api('/api/holdem/friends', a.token);
    assert.equal(f.count, 1);
    assert.deepEqual(f.ranking.map((r) => [r.name, r.cash.wins, r.cash.losses]), [['fmix01', 1, 0], ['fmix02', 0, 1]]);

    // 토너먼트: A 우승
    const tr = await makeRoom(t, [a, b], { mode: 'tournament', startChips: 10000, levelMinutes: 5 });
    tr.room.start(tr.room.hostId);
    tr.P(1).stack = 0; tr.room.hand.finished = true; tr.room.startHand();
    assert.equal(tr.room.phase, 'lobby');
    f = await t.api('/api/holdem/friends', a.token);
    const me = f.ranking.find((r) => r.me);
    assert.deepEqual([me.tourney.n, me.tourney.wins, me.tourney.paid, me.tourney.won], [1, 1, undefined, undefined]);
    assert.equal(me.net, undefined);
    assert.equal(me.cash.n, 1);
    const other = f.ranking.find((r) => !r.me);
    assert.deepEqual([other.tourney.n, other.tourney.wins], [1, 0]);
    assert.equal(f.count, 1, '지난 일반 게임 목록엔 토너먼트가 안 들어감');
  } finally { await t.close(); }
});

test('친구 기록 저장소: 사람이 둘 이상 · 판을 했을 때만 · 승률만 (돈 · 송금표는 안 남김)', () => {
  const h = createCashHistory({ now: () => 1000 });
  const row = (name, uid, inn, out, hp, hw) => ({ name, uid, in: inn, out, ...(hp != null ? { hp, hw } : {}) });
  assert.equal(h.record({ code: 'A', at: 1, rows: [row('가', 'u1', 100, 200)] }), null, '혼자면 안 남김');
  assert.equal(h.record({ code: 'A', at: 2, rows: [row('가', 'u1', 100, 100), row('나', 'u2', 100, 100)] }), null, '아무도 안 따고 안 잃음');
  assert.ok(h.record({ code: 'A', at: 3, rows: [row('가', 'u1', 100, 150, 4, 3), row('나', 'u2', 100, 50, 4, 1)] }));
  assert.equal(h.record({ code: 'A', at: 3, rows: [row('가', 'u1', 100, 150), row('나', 'u2', 100, 50)] }), null, '같은 게임 두 번 안 남김');
  const B = h.record({ code: 'B', at: 4, rate: 1, transfers: [{ from: '가', to: '나', chips: 1000 }], rows: [row('가', 'u1', 1000, 0, 2, 1), row('나', 'u2', 1000, 2000, 2, 1)] });
  assert.ok(B);
  assert.deepEqual([B.rate, B.transfers], [undefined, undefined], '예전처럼 보내도 돈 · 송금표는 안 남김');
  const s = h.stats('u1');
  assert.deepEqual([s.get('u:u1').n, s.get('u:u1').wins, s.get('u:u1').net, s.get('u:u1').money], [2, 1, undefined, undefined]);
  assert.deepEqual([s.get('u:u2').n, s.get('u:u2').wins], [2, 1]);
  const board = friendBoard(s, new Map());
  // 승률 = 친 판 중 이긴 판: 가 4판/6판 → 67% · 나 2판/6판 → 33% (게임 단위 '딴 채로 끝냄'과 따로)
  assert.deepEqual(board.map((r) => [r.name, r.cash.hands, r.cash.won, r.cash.rate]), [['가', 6, 4, 67], ['나', 6, 2, 33]]);
  // 게임 승률 = 딴 채로 끝낸 게임 ÷ 한 게임: 둘 다 한 번 따고 한 번 잃음 → 50%
  assert.deepEqual(board.map((r) => [r.name, r.cash.n, r.cash.wins, r.cash.losses, r.cash.gameRate]), [['가', 2, 1, 1, 50], ['나', 2, 1, 1, 50]]);
  // 이긴 판은 친 판을 못 넘음 · 예전 기록(친 판 없음)은 승률 없음
  const h2 = createCashHistory({ now: () => 1000 });
  h2.record({ code: 'Z', at: 1, rows: [row('가', 'u1', 100, 150, 2, 9), row('나', 'u2', 100, 50, 2, 0)] });
  assert.deepEqual([h2.stats('u1').get('u:u1').hp, h2.stats('u1').get('u:u1').hw], [2, 2]);
  const h3 = createCashHistory({ now: () => 1000 });
  h3.record({ code: 'Y', at: 1, rows: [row('가', 'u1', 100, 150), row('나', 'u2', 100, 50)] });
  assert.deepEqual(friendBoard(h3.stats('u1'), new Map()).map((r) => r.cash.rate), [null, null]);
  assert.deepEqual(friendBoard(h3.stats('u1'), new Map()).map((r) => [r.cash.gameRate, r.cash.losses]), [[100, 0], [0, 1]], '게임 승률은 예전 기록도 셈');
  const h4 = createCashHistory({ now: () => 1000 });
  h4.record({ code: 'X', at: 1, rows: [row('가', 'u1', 100, 150), row('나', 'u2', 100, 50), row('다', 'u3', 100, 100)] });
  assert.deepEqual(friendBoard(h4.stats('u1'), new Map()).map((r) => [r.name, r.cash.wins, r.cash.losses, r.cash.gameRate]), [['가', 1, 0, 100], ['다', 0, 0, 0], ['나', 0, 1, 0]], '본전은 승도 패도 아님');
  assert.equal(h.stats('u9').size, 0, '같이 안 한 사람');
});

test('친구 순위 승률: 게임에서 친 판 중 이긴 판 (실제 게임을 쳐서 셈)', async () => {
  const t = await boot();
  try {
    const [a, b] = await users(t, ['fhand01', 'fhand02']);
    const { room, P } = await makeRoom(t, [a, b], CASH);
    room.start(room.hostId);
    const [A, B] = [P(0), P(1)];
    const buy = A.totalBuyIn;
    // 다른 사람은 걸고(베팅 · 레이즈), loser 는 걸린 돈이 있으면 접음 → 다른 사람이 이 판을 이김
    const play = (loser) => {
      const h = room.hand;
      let g = 0;
      while (!h.finished && g++ < 60) {
        const id = h.currentId;
        const la = room.viewFor(id).hand.legal || {};
        if (id === loser.id) room.act(id, { type: la.canCheck ? 'check' : 'fold' });
        else if (la.canBet) room.act(id, { type: 'bet', amount: Math.max(la.minTo || 0, 200) });
        else if (la.canRaise) room.act(id, { type: 'raise', amount: la.minTo });
        else room.act(id, { type: la.canCheck ? 'check' : 'call' });
      }
      assert.equal(h.finished, true);
    };
    play(B); room.startHand();
    play(B); room.startHand();
    play(A);
    assert.deepEqual([A.gs.hands, A.gs.won, B.gs.hands, B.gs.won], [3, 2, 3, 1]);
    A.stack = buy + 1000; B.stack = buy - 1000;
    room.endGame(room.hostId);
    assert.equal(room.phase, 'lobby');
    const f = await t.api('/api/holdem/friends', a.token);
    assert.deepEqual(f.ranking.map((r) => [r.name, r.cash.n, r.cash.wins, r.cash.hands, r.cash.won, r.cash.rate]),
      [['hand01', 1, 1, 3, 2, 67], ['hand02', 1, 0, 3, 1, 33]]);
    // 계정 닉네임을 바꾸면 친구 순위도 지금 닉네임으로
    const ch = await t.post('/api/site/account/nickname', { nickname: '찬이왕' }, a.token);
    assert.equal(ch.user && ch.user.nickname, '찬이왕', JSON.stringify(ch));
    const fb = await t.api('/api/holdem/friends', b.token);
    assert.deepEqual(fb.ranking.map((r) => r.name), ['찬이왕', 'hand02']);
  } finally { await t.close(); }
});

test('친구 순위에서 친구를 누르면 실력: 계정 있는 친구는 친구 방 실력 · 혼자 연습 티어 · 손님은 없음 · 아이디는 안 보냄 (12/10)', async () => {
  const t = await boot();
  try {
    const [a, b] = await users(t, ['frskl001', 'frskl002']);
    const cr = await t.mk().call('room:create', { auth: a.token, settings: { sb: 10, bb: 20 } });
    assert.equal(cr.ok, true, cr.message);
    const j = await t.mk().call('room:join', { auth: b.token, code: cr.code });
    assert.equal(j.ok, true, j.message);
    const g = await t.mk().call('room:join', { name: '지훈이', code: cr.code });
    assert.equal(g.ok, true, g.message);
    const room = t.srv.rooms.get(cr.code);
    room.players.forEach((p) => { p.ready = true; });
    room.start(room.hostId);
    const [A, B] = [room.get(cr.playerId), room.get(j.playerId)];
    const h = room.hand;
    let n = 0;
    while (h && !h.finished && n++ < 30) room.act(h.currentId, { type: 'fold' });
    const fh = (uid) => { const p = t.srv.pro.profileOf('u:' + uid); return p && p.fst ? p.fst.hands : 0; };
    const t0 = Date.now();
    while ((fh(A.userId) < 1 || fh(B.userId) < 1) && Date.now() - t0 < 4000) await new Promise((r) => setTimeout(r, 20));
    assert.ok(fh(A.userId) >= 1 && fh(B.userId) >= 1, '두 계정 모두 친구 방 실력에 쌓여야 함');
    room.clearTimer('next');
    room.endGame(room.hostId);
    assert.equal(room.phase, 'lobby');
    // 친구(B)는 혼자 연습도 친 걸로 (티어 · 순위가 보이는지)
    const pb = t.srv.pro.profileOf('u:' + B.userId);
    pb.st = JSON.parse(JSON.stringify(pb.fst));

    const f = await t.api('/api/holdem/friends', a.token);
    assert.equal(f.ranking.length, 3, JSON.stringify(f.ranking.map((r) => r.name)));
    const me = f.ranking.find((r) => r.me);
    assert.ok(me.skill && me.skill.friend && me.skill.friend.stats.hands >= 1, JSON.stringify(me.skill));
    assert.equal(me.skill.practice, null, '혼자 연습은 0판이라 없음');
    const pal = f.ranking.find((r) => r.name === 'skl002');
    assert.ok(pal, '친구 줄');
    assert.equal(pal.member, true);
    assert.ok(pal.skill && pal.skill.friend.stats.hands >= 1, '친구 실력도 보임');
    assert.equal(typeof pal.skill.friend.score, 'number');
    assert.deepEqual(Object.keys(pal.skill.friend.parts).sort(), ['A', 'D', 'P', 'R', 'S']);
    assert.equal(pal.skill.friend.tips, undefined, '조언은 안 내보냄');
    assert.ok(pal.skill.practice && pal.skill.practice.stats.hands >= 1, '혼자 연습 실력');
    assert.equal(pal.skill.practice.tier, null, '30판 전이면 배치 중');
    assert.ok(pal.skill.practice.placement > 0);
    assert.equal(pal.skill.practice.rank, null, '배치 중이면 순위 없음');
    const guest = f.ranking.find((r) => r.name === '지훈이');
    assert.ok(guest, '손님 줄');
    assert.deepEqual([guest.member, guest.skill], [false, null], '손님은 실력 기록이 없음');
    const js = JSON.stringify(f);
    assert.equal(js.includes(a.user.id), false, '아이디는 화면에 안 보냄');
    assert.equal(js.includes(b.user.id), false);
    assert.equal(js.includes('wallet'), false, '칩 · 지갑은 안 보냄');
  } finally { await t.close(); }
});

test('손님일 때 아무 이름이나 넣었어도 로그인하면 계정 닉네임으로 (같은 이름이 있으면 (2) · 판 도중이면 다음 판부터)', () => {
  let T = 1_000_000;
  const room = new Room({ code: 'NICKXX', settings: sanitizeSettings({ sb: 10, bb: 20, startChips: 1000, maxPlayers: 9 }), now: () => T, pace: 0.001 });
  const ps = [];
  for (const name of ['ㅗ', '찬이', 'ㅋ']) { const { player } = room.join({ name, ip: '1.1.1.1' }); room.connect(player.id); player.ready = true; ps.push(player); }
  room.hostId = ps[0].id;
  // 대기실에서 로그인: 바로 계정 닉네임
  assert.equal(room.bindAccount(ps[0].id, { id: 'u1', nickname: '호찬' }).from, 'now');
  assert.equal(ps[0].name, '호찬');
  // 같은 이름이 이미 있으면 '이름 (2)'
  room.bindAccount(ps[2].id, { id: 'u3', nickname: '찬이' });
  assert.equal(ps[2].name, '찬이 (2)');
  // 판 도중에 로그인: 이번 판은 그대로, 다음 판부터 계정 닉네임
  room.start(room.hostId);
  assert.equal(room.bindAccount(ps[1].id, { id: 'u2', nickname: '민수' }).from, 'next');
  assert.equal(ps[1].name, '찬이');
  let g = 0;
  while (!room.hand.finished && g++ < 20) room.act(room.hand.currentId, { type: 'fold' });
  room.startHand();
  assert.equal(ps[1].name, '민수');
  assert.equal(ps[1].userId, 'u2');
  room.clearAllTimers();
});

test('운영자(마스터) 계정은 같이 안 친 친구 게임도 친구 순위에 보인다 (관전만 해서 비어 있던 문제 · 12/09 밤)', () => {
  const h = createCashHistory({ now: () => 1000 });
  const row = (name, uid, inn, out) => ({ name, uid, in: inn, out });
  h.record({ code: 'M1', at: 1, by: 'u1', rows: [row('가', 'u1', 100, 160), row('나', 'u2', 100, 40)] });
  assert.equal(h.stats('m9').size, 0, '보통은 같이 한 사람만');
  assert.equal(h.count('m9'), 0);
  const s = h.stats('m9', true);
  assert.deepEqual([...s.values()].map((x) => [x.name, x.wins, x.me]).sort(), [['가', 1, false], ['나', 0, false]], '운영자 줄은 없음');
  assert.equal(h.count('m9', true), 1);
  const { createTourneyHistory } = require('../server/tourney-history');
  const t = createTourneyHistory({ now: () => 1000 });
  t.record({ code: 'T1', at: 1, by: 'u1', rows: [{ name: '가', uid: 'u1', place: 1 }, { name: '나', uid: 'u2', place: 2 }] });
  assert.equal(t.stats('m9').size, 0);
  assert.equal(t.stats('m9', true).size, 2);
});

test('지난 게임 칩 결과표: 같이 한 사람만 · 칩만 보임 (아이디 · 예전 돈 환산 · 송금표는 안 보냄 · 12/23)', () => {
  const h = createCashHistory({ now: () => 1000 });
  h.record({ code: 'R1', at: 1, by: 'u1', hands: 7, rows: [{ name: '가', uid: 'u1', in: 100, out: 40, rebuys: 1 }, { name: '나', uid: 'u2', in: 100, out: 160, left: true }] });
  h.record({ code: 'R2', at: 2, by: 'u3', rows: [{ name: '다', uid: 'u3', in: 100, out: 0 }, { name: '라', uid: 'u4', in: 100, out: 200 }] });
  const r = h.recent('u1', 30, new Map([['u2', '새이름']]));
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].rows.map((x) => [x.name, x.me, x.in, x.out, x.net, x.rebuys, x.left]), [['새이름', false, 100, 160, 60, 0, true], ['가', true, 100, 40, -60, 1, false]]);
  assert.equal(/"(uid|by|rate|transfers|netWon)"/.test(JSON.stringify(r)), false);
  assert.equal(h.recent('u9').length, 0);
  assert.equal(h.recent('u9', 30, new Map(), true).length, 2, '운영자는 모두');
});
