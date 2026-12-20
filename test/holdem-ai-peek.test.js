'use strict';
// 사장님 혼자 연습: AI 패 보기 (12/12 「나만 연습하고 싶어서 나만 쓸 수 있게」 → 「내 아이디만 · 다른 사람들은 몰라야 해」)
//  · 사장님 아이디(gun8401 · gun84011)만 — 다른 운영자(MASTER_USERS)도 안 됨 · 홀덤만 (섯다 · 오목 안 됨)
//  · 12/14 d 연습 방은 처음부터 켜짐 · 일반 방(방 만들기)은 나 말고 한 명이라도 앉아 있으면 켤 수 있음 (처음엔 꺼짐)
//  · 12/14 제한 지움: 지갑 칩 · 실제 돈 방 · 여러 테이블 토너먼트 · 친구가 앉은 방에서도 켜짐 · 친구가 앉아도 안 꺼짐
//  · 다른 사람에게 가는 화면 값엔 흔적이 없음 (스위치 · 글자 · 표식 모두 허용된 사람 화면에만)
//  · 운영자 화면에만 AI 패가 보이고, 다른 사람 화면은 그대로 뒷면 (사람 패는 안 보임)
//  · 12/21 사장님 「다 기록되게」: 패를 본 판도 전적(onRecord)에 남음 · 본 토너먼트도 참가 · 우승 기록에 남음
const test = require('node:test');
const assert = require('node:assert/strict');
const { Room, sanitizeSettings } = require('../server/room');
const { isOwnerName } = require('../server/masters');
const { createMtt } = require('../server/mtt');

/** 서버(index.js wire)처럼 모든 방에 여러 테이블 관리자를 붙임 — 12/14 d 는 이게 없어서 일반 방이 실제 서버에서만 막혔음 */
function wireLike(room) {
  room.mtt = createMtt({ rooms: new Map([[room.code, room]]), makeTable: () => { throw new Error('시험에선 테이블 안 나눔'); }, onMoved: () => {} });
  return room;
}

const master = { id: 'M1', username: 'gun8401', nickname: '찬', isMaster: true, stats: { omok: { rating: 1000 } } };
const otherMaster = { id: 'M2', username: 'helper77', nickname: '도우미', isMaster: true, stats: { omok: { rating: 1000 } } }; // MASTER_USERS 로 더한 운영자
const normal = { id: 'U1', username: 'normal1', nickname: '보통', isMaster: false, stats: { omok: { rating: 1000 } } };
const friend = { id: 'F1', username: 'friend1', nickname: '친구', isMaster: false, stats: { omok: { rating: 1000 } } };
const NO_TRACE = /lens|aiPeek|AI 패/;

/** 혼자 연습 방처럼: 방 + 봇 N명 + 바로 시작 (index.js room:practice 와 같은 순서) */
function practiceRoom(user, { bots = 3, settings = {}, practice = true } = {}) {
  const room = new Room({ code: 'PEEK' + Math.floor(Math.random() * 1e6), settings: sanitizeSettings({ sb: 10, bb: 20, startChips: 1000, maxPlayers: 6, approval: false, ...settings }), now: () => 1_000_000, pace: 0.001 });
  wireLike(room);
  room.practice = practice;
  const { player } = room.join({ name: user.nickname, user, ip: '1.1.1.1' });
  room.connect(player.id);
  for (let i = 0; i < bots; i++) room.addBot(player.id);
  room.start(player.id);
  return { room, me: player };
}
const botsOf = (room) => room.players.filter((p) => p.isBot);
const seatView = (view, id) => view.players.find((p) => p.id === id);
const faceUp = (cards) => Array.isArray(cards) && cards.length === 2 && !cards.includes('??');

/** 낼 돈이 없으면(빅 블라인드 차례 등) 콜 대신 체크 */
function callOrCheck(room, id) { try { room.act(id, { type: 'call' }); } catch { room.act(id, { type: 'check' }); } }

/** 판을 끝까지: 내 차례면 접고, 봇 차례면 봇이 둠 */
function finishHand(room, myId) {
  for (let i = 0; i < 500 && room.hand && !room.hand.finished; i++) {
    if (room.hand.currentId === myId) { try { room.act(myId, { type: 'fold' }); } catch { room.act(myId, { type: 'check' }); } }
    else room.botTurn();
  }
  assert.ok(room.hand.finished, '판이 끝남');
  // 쇼다운이면 패 까는 연출이 끝난 뒤에 기록됨 → 연출을 바로 끝냄
  if (room.reveal && !room.reveal.done) { room.clearTimer('reveal'); room.finishReveal(); }
}

test('운영자 + AI 연습 방: 켜면 내 화면에만 AI 패가 앞면 · 끄면 다시 뒷면', () => {
  const { room, me } = practiceRoom(master);
  let v = room.viewFor(me.id);
  assert.ok(v.me.lens, '스위치가 보임');
  assert.equal(v.me.lens.on, true, '연습 방은 처음부터 켜져 있음 (12/14 d)');
  for (const b of botsOf(room)) assert.ok(faceUp(seatView(v, b.id).cards), '처음부터 AI 패 앞면');
  room.setAiPeek(me.id, false);
  v = room.viewFor(me.id);
  assert.equal(v.me.lens.on, false, '끄면 꺼진 채');
  assert.equal(v.me.lens.t, 'AI 패 보기');
  assert.equal(v.me.lens.s, '혼자 연습용');
  for (const b of botsOf(room)) assert.deepEqual(seatView(v, b.id).cards, ['??', '??'], '끄면 뒷면');
  assert.equal(room.viewFor(me.id).me.lens.on, false, '한 번 끄면 저절로 다시 안 켜짐');

  const res = room.setAiPeek(me.id, true);
  assert.equal(res.on, true);
  assert.equal(res.msg, 'AI 패를 보여 줘요', '안내 글은 서버가 켠 사람에게만');
  v = room.viewFor(me.id);
  assert.equal(v.me.lens.on, true);
  assert.equal(v.me.lens.t, 'AI 패 숨기기');
  for (const b of botsOf(room)) {
    const s = seatView(v, b.id);
    assert.ok(faceUp(s.cards), 'AI 패 앞면');
    assert.deepEqual(s.cards, room.hand.seatOf(b.id).hole, '진짜 AI 패');
    assert.equal(s.lens, true, '화면 표시용 표식');
  }
  assert.ok(!('lens' in seatView(v, me.id)), '내 자리는 표식 없음');

  // 켜 둔 동안 구경하러 들어온 사람 화면: 뒷면 그대로 · 흔적 없음 · 구경꾼은 자리 주인이 아니라 스위치도 그대로
  const { player: w } = room.join({ name: '구경', user: friend, ip: '3.3.3.3', spectator: true });
  const wv = room.viewFor(w.id);
  assert.doesNotMatch(JSON.stringify(wv), NO_TRACE, '구경하는 사람 화면엔 흔적 없음');
  for (const b of botsOf(room)) { const s = seatView(wv, b.id); if (s.cards) assert.ok(s.cards.every((c) => c === '??'), '구경꾼 화면은 뒷면'); }
  assert.equal(room.viewFor(me.id).me.lens.on, true);

  room.setAiPeek(me.id, false);
  v = room.viewFor(me.id);
  for (const b of botsOf(room)) { assert.deepEqual(seatView(v, b.id).cards, ['??', '??'], '끄면 다시 뒷면'); assert.ok(!('lens' in seatView(v, b.id))); }
  room.clearAllTimers();
});

test('접은 AI 패도 보임 (원래는 아무것도 안 보냄)', () => {
  const { room, me } = practiceRoom(master, { bots: 3 });
  room.setAiPeek(me.id, true);
  // 봇 하나를 접게 만든다: 그 봇 차례가 올 때까지 진행
  let folded = null;
  for (let i = 0; i < 200 && !folded && !room.hand.finished; i++) {
    if (room.hand.currentId === me.id) callOrCheck(room, me.id);
    else room.botTurn();
    folded = botsOf(room).find((b) => { const hs = room.hand.seatOf(b.id); return hs && hs.folded; });
  }
  if (folded) {
    const s = seatView(room.viewFor(me.id), folded.id);
    assert.equal(s.status, 'folded');
    assert.ok(faceUp(s.cards), '접은 AI 패도 앞면');
    assert.equal(s.lens, true);
  }
  room.clearAllTimers();
});

test('사장님 아이디가 아니면 못 켬 · 화면 값에 흔적도 없음', () => {
  const { room, me } = practiceRoom(normal);
  const v = room.viewFor(me.id);
  assert.ok(!('lens' in v.me), '스위치 칸 자체가 없음');
  assert.doesNotMatch(JSON.stringify(v), NO_TRACE, '보통 사람 화면 값엔 흔적 없음');
  room.setAiPeek(me.id, true); // 켜기 신호를 억지로 보내도
  assert.ok(!('lens' in room.viewFor(me.id).me), '스위치는 계속 없음');
  for (const b of botsOf(room)) assert.deepEqual(seatView(room.viewFor(me.id), b.id).cards, ['??', '??'], '패는 계속 뒷면');
  // 화면이 억지로 보내도(플레이어 객체에 직접 넣어도) 사장님 아이디가 아니면 안 보임
  me.aiPeek = true;
  for (const b of botsOf(room)) assert.deepEqual(seatView(room.viewFor(me.id), b.id).cards, ['??', '??']);
  room.clearAllTimers();
});

test('다른 운영자(MASTER_USERS 로 더한 아이디)도 못 켬 — 사장님 아이디만', () => {
  const old = process.env.MASTER_USERS;
  process.env.MASTER_USERS = 'helper77';
  try {
    const { room, me } = practiceRoom(otherMaster);
    assert.equal(me.isMaster, true, '운영자이긴 함');
    const v = room.viewFor(me.id);
    assert.ok(!('lens' in v.me));
    assert.doesNotMatch(JSON.stringify(v), NO_TRACE);
    room.setAiPeek(me.id, true); // 켜기 신호를 억지로 보내도
    for (const b of botsOf(room)) assert.deepEqual(seatView(room.viewFor(me.id), b.id).cards, ['??', '??'], '다른 운영자는 패가 계속 뒷면');
    room.clearAllTimers();
    assert.equal(isOwnerName('helper77'), false, '환경 변수로는 못 더함');
    assert.equal(isOwnerName('GUN8401'), true, '대소문자 상관없음');
    assert.equal(isOwnerName(' gun8401 '), true);
    assert.equal(isOwnerName(''), false);
    assert.equal(isOwnerName(null), false);
  } finally {
    if (old === undefined) delete process.env.MASTER_USERS; else process.env.MASTER_USERS = old;
  }
});

test('방 안에서 로그인해도 사장님 아이디면 켤 수 있음 (판 중이면 다음 판부터)', () => {
  const room = wireLike(new Room({ code: 'PEEKB' + Math.floor(Math.random() * 1e6), settings: sanitizeSettings({ sb: 10, bb: 20, startChips: 1000, maxPlayers: 6, approval: false }), now: () => 1_000_000, pace: 0.001 }));
  room.practice = true;
  const { player: me } = room.join({ name: '손님', ip: '1.1.1.1' });
  room.connect(me.id);
  for (let i = 0; i < 2; i++) room.addBot(me.id);
  room.start(me.id);
  assert.ok(!('lens' in room.viewFor(me.id).me), '손님일 땐 없음');
  const r = room.bindAccount(me.id, master);
  if (r.from === 'next') { finishHand(room, me.id); room.applyPendingAccounts(); }
  assert.equal(me.ownerOk, true);
  assert.ok(room.viewFor(me.id).me.lens, '로그인 뒤엔 스위치가 보임');
  room.clearAllTimers();
});

test('섯다 · 아무도 없는 일반 방에서는 운영자도 못 켬 — 지갑 칩 · 실제 돈 방은 켤 수 있음 (12/14 제한 지움)', () => {
  // 섯다: 스위치 없음 · 억지로 켜도 안 보임
  {
    const { room, me } = practiceRoom(master, { settings: { game: 'seotda' } });
    const v = room.viewFor(me.id);
    assert.ok(!('lens' in v.me), '섯다: 스위치 안 보임');
    assert.doesNotMatch(JSON.stringify(v), NO_TRACE, '섯다: 화면 값에 흔적 없음');
    room.setAiPeek(me.id, true);
    for (const b of botsOf(room)) { const s = seatView(room.viewFor(me.id), b.id); if (s.cards) assert.ok(s.cards.every((c) => c === '??'), '섯다: 뒷면'); }
    room.clearAllTimers();
  }
  // 지갑 칩 · 실제 돈 방(AI 넣음): 스위치 보이고 켜면 AI 패 앞면
  const cases = [
    ['연습 테이블(지갑 칩)', { wallet: true }],
    ['실제 돈 방 (AI 넣음)', { practice: false, settings: { money: 'won' } }],
    ['실제 돈 토너먼트 (AI 넣음)', { practice: false, settings: { mode: 'tournament', money: 'won' } }],
  ];
  for (const [name, opt] of cases) {
    const { room, me } = practiceRoom(master, { practice: opt.practice !== false, settings: opt.settings || {} });
    if (opt.wallet) room.wallet = { key: 'k', pid: me.id, table: 't', tableName: '연습' };
    assert.ok(room.viewFor(me.id).me.lens, name + ': 스위치 보임');
    room.setAiPeek(me.id, true);
    for (const b of botsOf(room)) assert.ok(faceUp(seatView(room.viewFor(me.id), b.id).cards), name + ': 켜면 AI 패 앞면');
    room.clearAllTimers();
  }
  // AI 없이 나 혼자인 일반 방(대기실): 스위치 없음
  const room = wireLike(new Room({ code: 'PEEKN' + Math.floor(Math.random() * 1e6), settings: sanitizeSettings({ sb: 10, bb: 20, startChips: 1000, maxPlayers: 6, approval: false }), now: () => 1_000_000, pace: 0.001 }));
  const { player: me } = room.join({ name: master.nickname, user: master, ip: '1.1.1.1' });
  room.connect(me.id);
  assert.ok(!('lens' in room.viewFor(me.id).me), 'AI 없는 일반 방: 스위치 안 보임');
  room.clearAllTimers();
});

test('일반 방(방 만들기) + AI: 켤 수 있음 · 처음엔 꺼짐 · 친구가 앉아도 켜진 채 · 다른 사람은 못 켬', () => {
  const { room, me } = practiceRoom(master, { practice: false, bots: 2 });
  assert.equal(room.practice, false);
  let v = room.viewFor(me.id);
  assert.ok(v.me.lens, '스위치가 보임');
  assert.equal(v.me.lens.on, false, '일반 방은 처음엔 꺼짐 (메뉴에서 켬)');
  assert.equal(v.me.lens.s, 'AI 하고만');
  for (const b of botsOf(room)) assert.deepEqual(seatView(v, b.id).cards, ['??', '??']);
  room.setAiPeek(me.id, true);
  v = room.viewFor(me.id);
  for (const b of botsOf(room)) assert.ok(faceUp(seatView(v, b.id).cards), '켜면 AI 패 앞면');
  // 구경꾼 화면엔 흔적 없음
  const { player: w } = room.join({ name: '구경', user: friend, ip: '3.3.3.3', spectator: true });
  assert.doesNotMatch(JSON.stringify(room.viewFor(w.id)), NO_TRACE);
  // 친구가 앉아도 켜진 채 (12/14 제한 지움)
  w.role = 'player';
  v = room.viewFor(me.id);
  assert.equal(v.me.lens && v.me.lens.on, true, '친구가 앉아도 켜진 채');
  for (const b of botsOf(room)) assert.ok(faceUp(seatView(v, b.id).cards), '친구가 앉아도 AI 패 앞면');
  // 친구 화면엔 흔적 없음 · AI 패 뒷면
  const fv = room.viewFor(w.id);
  assert.doesNotMatch(JSON.stringify(fv), NO_TRACE, '친구 화면 값엔 흔적 없음');
  for (const b of botsOf(room)) { const s = seatView(fv, b.id); if (s.cards) assert.ok(s.cards.every((c) => c === '??'), '친구 화면은 뒷면'); }
  room.clearAllTimers();
  // 보통 사람이 만든 일반 방 + AI: 못 켬 · 흔적 없음
  {
    const { room: r2, me: n } = practiceRoom(normal, { practice: false, bots: 2 });
    const nv = r2.viewFor(n.id);
    assert.ok(!('lens' in nv.me));
    assert.doesNotMatch(JSON.stringify(nv), NO_TRACE);
    r2.setAiPeek(n.id, true); // 억지로 보내도
    for (const b of botsOf(r2)) assert.deepEqual(seatView(r2.viewFor(n.id), b.id).cards, ['??', '??'], '보통 사람은 뒷면');
    r2.clearAllTimers();
  }
});

test('다른 사람이 자리에 앉아도 켜진 채 · 그 사람 화면엔 뒷면 · 흔적 없음 (12/14 제한 지움)', () => {
  const { room, me } = practiceRoom(master, { bots: 2 });
  room.setAiPeek(me.id, true);
  assert.ok(faceUp(seatView(room.viewFor(me.id), botsOf(room)[0].id).cards));

  // 친구가 초대 링크로 들어와 앉음 (게임 중이면 다음 판부터 앉는 사람도 자리 주인으로 셈)
  const { player: f } = room.join({ name: '친구', user: friend, ip: '2.2.2.2', spectator: false });
  room.connect(f.id);
  if (f.role !== 'player') { f.role = 'player'; }
  // 친구 화면: AI 패는 뒷면 그대로
  const fv = room.viewFor(f.id);
  assert.ok(!('lens' in fv.me));
  assert.doesNotMatch(JSON.stringify(fv), NO_TRACE, '친구 화면 값엔 흔적 없음');
  for (const b of botsOf(room)) { const s = seatView(fv, b.id); if (s.cards) assert.ok(s.cards.every((c) => c === '??'), '친구 화면은 뒷면'); }
  // 내 화면: 켜진 채 · AI 패 앞면
  const v = room.viewFor(me.id);
  assert.equal(v.me.lens && v.me.lens.on, true, '켜진 채');
  for (const b of botsOf(room)) { const s = seatView(v, b.id); if (s.cards && room.hand.seatOf(b.id)) assert.ok(faceUp(s.cards), '내 화면은 AI 패 앞면'); }
  // 사람(친구) 패는 사장님 화면에도 안 보임
  const fs = seatView(v, f.id);
  if (fs && fs.cards) assert.ok(fs.cards.every((c) => c === '??'), '친구 패는 뒷면');
  room.clearAllTimers();
});

test('패를 본 판도 안 본 판도 전적에 다 남음 (12/21 「다 기록되게」)', () => {
  const { room, me } = practiceRoom(master, { bots: 1 });
  const recs = [];
  room.onRecord = (r) => recs.push(r);
  room.setAiPeek(me.id, false); // 연습 방은 처음부터 켜져 있음 → 먼저 끔

  // 1판: 안 봄 → 기록됨
  finishHand(room, me.id);
  assert.equal(recs.length, 1, '안 본 판은 기록');
  assert.equal(recs[0].practice, true);

  // 2판: 판 중간에 켬 → 기록됨
  room.clearTimer('next'); room.startHand();
  room.viewFor(me.id);
  room.setAiPeek(me.id, true);
  finishHand(room, me.id);
  assert.equal(recs.length, 2, '켠 판도 기록');

  // 3판: 켠 채로 시작 → 기록됨
  room.clearTimer('next'); room.startHand();
  room.viewFor(me.id);
  finishHand(room, me.id);
  assert.equal(recs.length, 3, '켜 둔 판도 기록');

  // 4판: 판 중간에 끔 → 기록됨
  room.clearTimer('next'); room.startHand();
  room.viewFor(me.id);
  room.setAiPeek(me.id, false);
  finishHand(room, me.id);
  assert.equal(recs.length, 4, '보다가 끈 판도 기록');

  // 5판: 끈 채로 시작 → 기록됨
  room.clearTimer('next'); room.startHand();
  room.viewFor(me.id);
  finishHand(room, me.id);
  assert.equal(recs.length, 5, '끈 뒤 새 판도 기록');
  room.clearAllTimers();
});

test('AI 판단은 패 보기와 상관없음 — 같은 판에서 켜든 끄든 AI 가 고르는 행동이 같다', () => {
  const { room, me } = practiceRoom(master, { bots: 3 });
  // 봇 차례까지 진행
  for (let i = 0; i < 50 && room.hand.currentId === me.id; i++) callOrCheck(room, me.id);
  const cur = room.get(room.hand.currentId);
  if (cur && cur.isBot) {
    const before = JSON.parse(JSON.stringify(room.hand.toJSON()));
    room.setAiPeek(me.id, true); room.viewFor(me.id);
    const after = JSON.parse(JSON.stringify(room.hand.toJSON()));
    assert.equal(after.aiPeeked, true);
    delete after.aiPeeked;
    assert.deepEqual(after, before, '패 보기를 켜도 판 상태(카드 · 칩 · 차례)는 표식 말고 그대로 — AI 는 판 상태로만 고름');
  }
  room.clearAllTimers();
});

test('서버를 다시 켜도(저장 · 복구) 본 판 표시는 남지만 기록은 됨', () => {
  const { room, me } = practiceRoom(master, { bots: 1 });
  room.setAiPeek(me.id, true);
  room.viewFor(me.id);
  room.setAiPeek(me.id, false);
  const obj = JSON.parse(JSON.stringify(room.serialize()));
  room.clearAllTimers();
  const r2 = Room.restore(obj, () => 1_000_000);
  const recs = [];
  r2.onRecord = (r) => recs.push(r);
  assert.equal(r2.hand.aiPeeked, true, '본 판 표시가 저장됨');
  finishHand(r2, me.id);
  assert.equal(recs.length, 1, '본 판도 기록');
  r2.clearAllTimers();
});

test('사장님 두 번째 아이디(gun84011 · 크롬 쪽)도 켤 수 있음', () => {
  const second = { id: 'M3', username: 'gun84011', nickname: '호찬월드운영자', isMaster: false, stats: { omok: { rating: 1000 } } };
  assert.equal(isOwnerName('gun84011'), true);
  assert.equal(isOwnerName('gun840111'), false, '비슷한 아이디는 안 됨');
  const { room, me } = practiceRoom(second);
  assert.ok(room.viewFor(me.id).me.lens, '스위치가 보임');
  room.setAiPeek(me.id, true);
  for (const b of botsOf(room)) assert.ok(faceUp(seatView(room.viewFor(me.id), b.id).cards), 'AI 패 앞면');
  room.clearAllTimers();
});

test('토너먼트 연습에서도 켤 수 있음 · 본 토너먼트도 참가 · 우승 기록에 남음 (12/21)', () => {
  const tour = { settings: { mode: 'tournament' } };
  // 안 본 토너먼트: 기록됨
  {
    const { room, me } = practiceRoom(master, tour);
    assert.ok(room.isTournament && room.tourney, '토너먼트 연습 방');
    const recs = [];
    room.onRecord = (r) => recs.push(r);
    room.setAiPeek(me.id, false); // 처음부터 켜져 있음 → 끄고 시작
    assert.ok(room.viewFor(me.id).me.lens, '토너먼트 연습에서도 스위치가 보임');
    room.finishTournament(room.get(me.id));
    const t = recs.filter((r) => r.game === 'tourney');
    assert.equal(t.length, 1, '안 본 토너먼트는 기록');
    assert.equal(t[0].winnerUserId, master.id);
    room.clearAllTimers();
  }
  // 본 토너먼트: 패는 보이고, 판 · 토너먼트 모두 기록됨
  {
    const { room, me } = practiceRoom(master, tour);
    const recs = [];
    room.onRecord = (r) => recs.push(r);
    room.setAiPeek(me.id, true);
    for (const b of botsOf(room)) assert.ok(faceUp(seatView(room.viewFor(me.id), b.id).cards), '토너먼트 연습에서도 AI 패 앞면');
    room.setAiPeek(me.id, false);
    finishHand(room, me.id);
    assert.equal(recs.length, 1, '본 판도 전적에 남음');
    room.finishTournament(room.get(me.id));
    assert.equal(recs.filter((r) => r.game === 'tourney').length, 1, '본 토너먼트도 참가 · 우승 기록');
    room.clearAllTimers();
  }
  // 일반 방 토너먼트(게임머니) + AI: 켤 수 있음 (처음엔 꺼짐) · 본 토너먼트도 기록
  {
    const { room, me } = practiceRoom(master, { ...tour, practice: false });
    const recs = [];
    room.onRecord = (r) => recs.push(r);
    const v = room.viewFor(me.id);
    assert.ok(v.me.lens && v.me.lens.on === false, '일반 방 토너먼트: 스위치 보임 · 처음엔 꺼짐');
    room.setAiPeek(me.id, true);
    for (const b of botsOf(room)) assert.ok(faceUp(seatView(room.viewFor(me.id), b.id).cards));
    room.finishTournament(room.get(me.id));
    assert.equal(recs.filter((r) => r.game === 'tourney').length, 1, '본 토너먼트도 기록');
    room.clearAllTimers();
  }
});

test('토너먼트 저장 · 복구 뒤에도 본 토너먼트 표시는 남지만 기록은 됨', () => {
  const { room, me } = practiceRoom(master, { settings: { mode: 'tournament' } });
  room.setAiPeek(me.id, true);
  room.viewFor(me.id);
  const obj = JSON.parse(JSON.stringify(room.serialize()));
  room.clearAllTimers();
  const r2 = Room.restore(obj, () => 1_000_000);
  assert.equal(r2.tourney.aiPeeked, true);
  const recs = [];
  r2.onRecord = (r) => recs.push(r);
  r2.finishTournament(r2.get(me.id));
  assert.equal(recs.filter((r) => r.game === 'tourney').length, 1, '본 토너먼트도 기록');
  r2.clearAllTimers();
});

test('여러 테이블로 나뉜 토너먼트(묶음이 있는 방)에서도 켤 수 있음 (12/14 제한 지움)', () => {
  const { room, me } = practiceRoom(master, { practice: false, bots: 2 });
  assert.ok(room.aiPeekAllowed(me), '관리자만 붙은 일반 방: 켤 수 있음');
  room.tourney = { ...(room.tourney || {}), group: { tables: [room.code] } }; // 여러 테이블 묶음이 생긴 것처럼
  assert.equal(room.aiPeekAllowed(me), true, '묶음이 있어도 켤 수 있음');
  assert.ok(room.viewFor(me.id).me.lens, '스위치 보임');
  room.clearAllTimers();
});
