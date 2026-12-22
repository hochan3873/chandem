// 27 바운티 (12/14 준영 부탁): 2·7로 이기면 그 판에 카드를 받은 모두에게서 5BB씩
// 게임머니 일반 게임만 · 처음엔 꺼짐 · 모두 폴드로 이겼으면 두 장을 다 보여 줘야 받음 · 팟을 나누면 없음
const test = require('node:test');
const assert = require('node:assert/strict');
const { Room, sanitizeSettings } = require('../server/room');

function cash(n = 4, extra = {}) {
  let T = 1_000_000;
  const room = new Room({
    code: 'B27',
    settings: sanitizeSettings({ sb: 10, bb: 20, startChips: 1000, maxPlayers: 9, bounty27: true, ...extra }),
    now: () => T, pace: 0.001,
  });
  const ps = [];
  for (let i = 0; i < n; i++) {
    const { player } = room.join({ name: 'P' + i });
    room.connect(player.id);
    player.ready = true;
    ps.push(player);
  }
  room.hostId = ps[0].id;
  return { room, ps, tick: (ms) => { T += ms; } };
}
const total = (room) => room.seated.reduce((a, p) => a + p.stack, 0); // 판이 끝난 뒤의 칩 합계
const lines = (room) => room.feed.map((e) => e.text).filter((t) => t.includes('27 바운티!'));

/** 손패 · 바닥을 정해 두고 판을 끝낸다 */
function setHoles(room, map, rest = ['Kc', 'Qd']) {
  for (const s of room.hand.seats) s.hole = map[s.id] || rest;
}
/** winner 만 남기고 모두 폴드 */
function foldTo(room, winner) {
  let g = 0;
  while (!room.hand.finished && g++ < 30) {
    const id = room.hand.currentId;
    if (id !== winner) { room.act(id, { type: 'fold' }); continue; }
    const la = room.hand.legalActions(id);
    room.act(id, { type: la.canCheck ? 'check' : 'call' });
  }
  assert.equal(room.hand.result.type, 'fold');
}
/** 끝까지 체크 · 콜로 쇼다운 (바닥에 깔릴 카드를 미리 정해 둔다 · 사이의 4c 5c 6c 는 버리는 카드) */
function showdown(room, board) {
  const h = room.hand;
  h.deck = ['4c', ...board.slice(0, 3), '5c', board[3], '6c', board[4], '8c', '8h'];
  let g = 0;
  while (!h.finished && g++ < 60) {
    const id = h.currentId;
    const la = h.legalActions(id);
    room.act(id, { type: la.canCheck ? 'check' : 'call' });
  }
  assert.equal(h.result.type, 'showdown');
  assert.deepEqual(h.board, board);
}
/** 쇼다운 공개 연출을 끝까지 */
function finishReveal(room) {
  if (room.revealing) room.finishReveal();
  assert.equal(!!room.revealing, false);
}
const BOARD_27 = ['2c', '7d', '9s', 'Jh', '3h']; // 2·7이면 투 페어

test('처음에는 꺼져 있고, 켤 수 있는 건 홀덤 일반 게임뿐', () => {
  assert.equal(sanitizeSettings({}).bounty27, false);
  assert.equal(sanitizeSettings({ bounty27: true }).bounty27, true);
  assert.equal(sanitizeSettings({ bounty27: true, mode: 'tournament' }).bounty27, false);
  assert.equal(sanitizeSettings({ bounty27: true, money: 'won', buyWon: 10000, startChips: 10000 }).bounty27, true, '예전 실제 돈 설정은 무시');
  assert.equal(sanitizeSettings({ bounty27: true, game: 'seotda' }).bounty27, false);
  assert.equal(sanitizeSettings({ bounty27: true, game: 'omok' }).bounty27, false);
  // 설정을 바꿀 때 안 보내면 그대로
  assert.equal(sanitizeSettings({ turnSeconds: 30 }, sanitizeSettings({ bounty27: true })).bounty27, true);
});

test('쇼다운에서 2·7로 이기면 카드를 받은 모두에게서 5BB씩 (폴드한 사람도) · 칩 합계는 그대로', () => {
  const { room, ps } = cash(4);
  room.start(ps[0].id);
  const w = room.hand.currentId;
  setHoles(room, { [w]: ['2s', '7h'] });
  const order = room.hand.seats.map((s) => s.id).filter((id) => id !== w);
  room.act(w, { type: 'call' });
  const folder = room.hand.currentId;
  room.act(folder, { type: 'fold' });
  showdown(room, BOARD_27);
  const b = room.hand.result.bounty;
  assert.equal(b.id, w);
  assert.equal(b.per, 100);
  assert.equal(b.total, 300);
  for (const id of order) assert.equal(b.paid[id], 100);
  assert.equal(total(room), 4000);
  finishReveal(room);
  const d = room.hand.result.deltas;
  for (const p of room.seated) assert.equal(p.stack, 1000 + (d[p.id] || 0) + (p.id === w ? 300 : -100));
  assert.equal(lines(room).length, 1);
  assert.match(lines(room)[0], /3명에게서 100씩 모두 300/);
  const last = room.history.slice(-1)[0];
  assert.equal(last.bounty.total, 300);
  assert.equal(last.deltas.reduce((a, x) => a + x.d, 0), 0);
  assert.equal(last.deltas.find((x) => x.id === w).d, (d[w] || 0) + 300);
  assert.ok(last.lines.some((t) => t.includes('27 바운티!')));
  room.clearAllTimers();
});

test('쇼다운 연출 중에는 보이는 칩에 바운티가 미리 드러나지 않는다', () => {
  const { room, ps } = cash(3);
  room.start(ps[0].id);
  const w = room.hand.currentId;
  setHoles(room, { [w]: ['2s', '7h'] });
  showdown(room, BOARD_27);
  assert.ok(room.revealing);
  assert.ok(room.hand.result.bounty);
  const v = room.viewFor(ps[0].id);
  assert.equal(v.hand.result, null);
  for (const p of v.players) assert.equal(p.stack, 980, '콜 20만 빠진 칩'); // 3명 모두 20씩
  assert.equal(JSON.stringify(v).includes('"bounty":{'), false);
  finishReveal(room);
  const v2 = room.viewFor(ps[0].id);
  assert.equal(v2.hand.result.bounty.total, 200);
  assert.equal(v2.players.find((p) => p.id === w).stack, 980 + 60 + 200);
  room.clearAllTimers();
});

test('모두 폴드로 이기면 두 장을 다 보여 줘야 받는다 (한 장씩 열어도 됨) · 안내는 이긴 사람에게만', () => {
  const { room, ps } = cash(4);
  room.start(ps[0].id);
  const bb = room.hand.seats.find((s) => s.contributed === 20).id;
  setHoles(room, { [bb]: ['7c', '2d'] });
  foldTo(room, bb);
  assert.equal(room.hand.result.bounty, undefined);
  assert.deepEqual(room.viewFor(bb).me.bounty27, { per: 100, total: 300 });
  for (const p of ps) if (p.id !== bb) {
    const v = room.viewFor(p.id);
    assert.equal(v.me.bounty27, null);
    assert.equal(v.players.find((x) => x.id === bb).cards.join(), '??,??');
  }
  room.showCards(bb, 0);
  assert.equal(room.hand.result.bounty, undefined, '한 장만 열면 아직');
  assert.ok(room.viewFor(bb).me.bounty27);
  const s0 = room.get(bb).stack;
  room.showCards(bb, 1);
  assert.equal(room.hand.result.bounty.total, 300);
  assert.equal(room.get(bb).stack, s0 + 300);
  assert.equal(total(room), 4000);
  assert.equal(room.viewFor(bb).me.bounty27, null);
  assert.equal(lines(room).length, 1);
  const last = room.history.slice(-1)[0];
  assert.equal(last.bounty.total, 300);
  assert.equal(last.deltas.reduce((a, x) => a + x.d, 0), 0);
  assert.equal(last.deltas.find((x) => x.id === bb).d, 10 + 300); // SB 10 + 바운티
  room.clearAllTimers();
});

test('한 판에 한 번만 · 이기지 않은 사람이 2·7을 보여 줘도 없음', () => {
  const { room, ps } = cash(3);
  room.start(ps[0].id);
  const bb = room.hand.seats.find((s) => s.contributed === 20).id;
  const other = room.hand.seats.find((s) => s.id !== bb).id;
  setHoles(room, { [bb]: ['7c', '2d'], [other]: ['2h', '7s'] });
  foldTo(room, bb);
  try { room.showCards(other, 'both'); } catch {}
  assert.equal(room.hand.result.bounty, undefined);
  room.showCards(bb, 'both');
  const t = room.get(bb).stack;
  try { room.showCards(bb, 'both'); } catch {}
  assert.equal(room.get(bb).stack, t);
  assert.equal(room.payBounty(), null);
  assert.equal(lines(room).length, 1);
  room.clearAllTimers();
});

test('2·7이 아니거나, 꺼진 방이거나, 팟을 나누면 바운티 없음', () => {
  { // 2·8
    const { room, ps } = cash(3);
    room.start(ps[0].id);
    const bb = room.hand.seats.find((s) => s.contributed === 20).id;
    setHoles(room, { [bb]: ['2c', '8d'] });
    foldTo(room, bb);
    assert.equal(room.viewFor(bb).me.bounty27, null);
    room.showCards(bb, 'both');
    assert.equal(room.hand.result.bounty, undefined);
    room.clearAllTimers();
  }
  { // 꺼진 방
    const { room, ps } = cash(3, { bounty27: false });
    room.start(ps[0].id);
    const bb = room.hand.seats.find((s) => s.contributed === 20).id;
    setHoles(room, { [bb]: ['2c', '7d'] });
    foldTo(room, bb);
    assert.equal(room.viewFor(bb).me.bounty27, null);
    room.showCards(bb, 'both');
    assert.equal(room.hand.result.bounty, undefined);
    room.clearAllTimers();
  }
  { // 바닥이 스트레이트라 셋이 나눔
    const { room, ps } = cash(3);
    room.start(ps[0].id);
    const w = room.hand.currentId;
    setHoles(room, { [w]: ['2c', '7d'] }, ['2h', '3d']);
    showdown(room, ['Ts', 'Jh', 'Qd', 'Kc', 'As']);
    assert.ok(room.hand.result.winners.length > 1);
    assert.equal(room.hand.result.bounty, undefined);
    room.clearAllTimers();
  }
});

test('칩이 5BB보다 적으면 남은 만큼만 · 0 아래로 안 내려감', () => {
  const { room, ps } = cash(3);
  room.start(ps[0].id);
  const bb = room.hand.seats.find((s) => s.contributed === 20).id;
  const poor = room.hand.seats.find((s) => s.contributed === 0).id; // 블라인드를 안 낸 자리
  room.hand.seatOf(poor).stack = 30; room.get(poor).stack = 30;
  setHoles(room, { [bb]: ['7c', '2d'] });
  foldTo(room, bb);
  assert.equal(room.viewFor(bb).me.bounty27.total, 130);
  room.showCards(bb, 'both');
  assert.equal(room.hand.result.bounty.paid[poor], 30);
  assert.equal(room.get(poor).stack, 0);
  assert.doesNotMatch(lines(room)[0], /씩/);
  assert.ok(room.feed.some((e) => e.text.includes('칩 소진')));
  room.clearAllTimers();
});

test('자리 비움 · 관전으로 카드를 안 받은 사람, 이미 나간 사람은 안 낸다', () => {
  const { room, ps } = cash(5);
  const watcher = room.join({ name: '구경', spectator: true }).player;
  room.connect(watcher.id);
  room.start(ps[0].id);
  const bb = room.hand.seats.find((s) => s.contributed === 20).id;
  const gone = room.hand.seats.find((s) => s.contributed === 0).id;
  setHoles(room, { [bb]: ['7c', '2d'] });
  foldTo(room, bb);
  const goneStack = room.get(gone).stack;
  room.leave(gone);
  room.showCards(bb, 'both');
  const b = room.hand.result.bounty;
  assert.equal(b.paid[gone], undefined);
  assert.equal(b.paid[watcher.id], undefined);
  assert.equal(b.total, 300);
  const dep = (room.departed || []).find((d) => d.name === ps.find((p) => p.id === gone).name);
  if (dep) assert.equal(dep.out, goneStack);
  room.clearAllTimers();
});

test('보여 준 뒤 다음 판까지 3초는 남고, 다음 판 칩이 맞게 이어진다', () => {
  const { room, ps, tick } = cash(3);
  room.start(ps[0].id);
  const bb = room.hand.seats.find((s) => s.contributed === 20).id;
  setHoles(room, { [bb]: ['7c', '2d'] });
  foldTo(room, bb);
  tick(Math.max(0, room.nextHandAt - room.now()));
  room.showCards(bb, 'both');
  assert.ok(room.nextHandAt > room.now());
  const stacks = Object.fromEntries(room.seated.map((p) => [p.id, p.stack]));
  room.nextHandAt = 0; room.startHand();
  for (const s of room.hand.seats) assert.equal(s.stack + s.contributed, stacks[s.id]);
  assert.equal(room.seated.reduce((a, p) => a + p.stack, 0) + room.hand.seats.reduce((a, s) => a + s.contributed, 0), 3000);
  room.clearAllTimers();
});

test('게임 중에 켜면 다음 판부터 · 방 목록에 표시', () => {
  const { room, ps } = cash(3, { bounty27: false });
  room.start(ps[0].id);
  assert.equal(room.listing().bounty27, false);
  room.updateSettings(ps[0].id, { ...room.settings, bounty27: true });
  assert.equal(room.settings.bounty27, true);
  assert.equal(room.listing().bounty27, true);
  assert.ok(room.feed.some((e) => e.text.includes('27 바운티 켬')));
  assert.ok(!room.hand.bounty27, '지금 판은 그대로');
  const bb = room.hand.seats.find((s) => s.contributed === 20).id;
  foldTo(room, bb);
  room.nextHandAt = 0; room.startHand();
  assert.equal(room.hand.bounty27, 5);
  room.clearAllTimers();
});

test('저장했다 되살려도 이미 준 바운티를 다시 주지 않는다', () => {
  const { room, ps } = cash(3);
  room.start(ps[0].id);
  const bb = room.hand.seats.find((s) => s.contributed === 20).id;
  setHoles(room, { [bb]: ['7c', '2d'] });
  foldTo(room, bb);
  room.showCards(bb, 'both');
  const t = room.get(bb).stack;
  const data = JSON.parse(JSON.stringify(room.serialize()));
  room.clearAllTimers();
  const back = Room.restore(data, () => room.now());
  assert.equal(back.hand.bounty27, 5);
  assert.equal(back.payBounty(), null);
  assert.equal(back.get(bb).stack, t);
  back.clearAllTimers();
});

test('컴퓨터가 2·7로 모두 폴드시키면 잠깐 뒤 저절로 보여 주고 받는다', async () => {
  const { room, ps } = cash(3);
  ps[1].isBot = true; ps[2].isBot = true;
  room.start(ps[0].id);
  const bb = room.hand.seats.find((s) => s.contributed === 20).id;
  for (const p of ps) p.isBot = p.id === bb; // 빅 블라인드만 컴퓨터로
  setHoles(room, { [bb]: ['7c', '2d'] });
  const h = room.hand;
  foldTo(room, bb);
  for (let i = 0; i < 50 && !h.result.bounty; i++) await new Promise((r) => setTimeout(r, 2)); // 다음 판이 먼저 시작될 수 있어 이 판만 본다
  assert.equal(h.result.bounty.id, bb);
  assert.equal(h.result.bounty.total, 200);
  assert.equal(room.history.find((x) => x.bounty).bounty.total, 200);
  room.clearAllTimers();
});
