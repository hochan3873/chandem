'use strict';
// 찬덤 홀덤 지갑 · 실력 티어
const test = require('node:test');
const assert = require('node:assert/strict');
const { Hand } = require('../server/engine/hand');
const bot = require('../server/bot');
const { createHoldemPro, handFeatures, evaluate, emptyStats, addHand, BASE } = require('../server/holdem-pro');

// 성향이 뚜렷한 가짜 선수들로 판을 많이 돌려, 티어 점수가 실력 순서대로 나오는지 본다
function simulate(hands = 600, rawStats = false) {
  const kinds = { tag1: 'tag', tag2: 'tag', st1: 'station', st2: 'station', man1: 'maniac', man2: 'maniac' };
  const stacks = Object.fromEntries(Object.keys(kinds).map((k) => [k, 2000]));
  const stats = Object.fromEntries(Object.keys(kinds).map((k) => [k, emptyStats()]));
  const rstats = {};
  for (let i = 0; i < hands; i++) {
    const ids = Object.keys(kinds);
    for (const id of ids) if (stacks[id] < 400) stacks[id] = 2000; // 다시 채움
    const h = new Hand({ players: ids.map((id) => ({ id, stack: stacks[id] })), dealerIndex: i % ids.length, sb: 10, bb: 20 });
    let g = 0;
    while (!h.finished && g++ < 200) {
      const id = h.currentId; const la = h.legalActions(id); const k = kinds[id];
      let a;
      if (k === 'tag') a = bot.decide(h, id, bot.STYLES[0], rstats);
      else if (k === 'station') a = { type: la.canCheck ? 'check' : 'call' };
      else a = la.canRaise || la.canBet ? { type: la.canBet ? 'bet' : 'raise', amount: Math.min(la.maxTo, la.minTo * 2) } : { type: la.canCheck ? 'check' : 'call' };
      try { h.act(id, a); } catch { h.act(id, { type: la.canCheck ? 'check' : 'fold' }); }
    }
    for (const id of ids) { const f = handFeatures(h, id); if (f) addHand(stats[id], f); stacks[id] = h.seatOf(id).stack; }
  }
  if (rawStats) return stats; // 점수 매기기 전 지표 그대로
  return Object.fromEntries(Object.entries(stats).map(([id, st]) => [id, evaluate(st)]));
}

test('티어 점수: 신중한(TAG) 선수 > 콜만 하는 선수 · 스타일 이름도 맞게', () => {
  const ev = simulate(250);
  const avg = (a, b) => (ev[a].score + ev[b].score) / 2;
  const tag = avg('tag1', 'tag2'); const st = avg('st1', 'st2'); const man = avg('man1', 'man2');
  console.log('  점수 TAG', tag, '· 콜만', st, '· 매번 레이즈', man);
  console.log('  ', ev.tag1.tier && ev.tag1.tier.name, ev.tag1.style, JSON.stringify(ev.tag1.parts), '|', ev.st1.tier && ev.st1.tier.name, ev.st1.style, JSON.stringify(ev.st1.parts), '|', ev.man1.tier && ev.man1.tier.name, ev.man1.style);
  assert.ok(tag > st, 'TAG 가 콜만 하는 선수보다 높아야');
  assert.equal(ev.st1.style, '따라가기형');
  assert.ok(ev.tag1.stats.vpip < ev.st1.stats.vpip);
});

test('친구 방 실력: 판이 적어도 사람마다 점수가 벌어진다 (12/10 사장님 「왜 다 똑같아? 거의 36.2점」) · 혼자 연습(티어 · 순위)은 그대로', () => {
  const raw = simulate(20, true); // 20판만 친 지표
  const pro = createHoldemPro({});
  const line = [];
  for (const [id, st] of Object.entries(raw)) {
    const pr = evaluate(st); const fr = evaluate(st, { prior: 40 });
    assert.deepEqual(pr, evaluate(st, { prior: 300 }), '혼자 연습 점수는 예전과 같아야');
    const dp = pr.score - 35; const df = fr.score - 35;
    if (Math.abs(dp) >= 0.3) assert.ok(Math.sign(df) === Math.sign(dp) && Math.abs(df) > 4 * Math.abs(dp), `${id}: ${pr.score} → ${fr.score}`);
    line.push(`${id} ${pr.score}→${fr.score}`);
    // 서버가 내보내는 친구 방 점수(내 정보 · 친구 순위에서 누른 친구)도 덜 당긴 값
    const ident = { user: { id: 'fr-' + id } };
    const r = pro.profile(ident, id);
    r.p.fst = JSON.parse(JSON.stringify(st));
    assert.equal(pro.me(ident).friend.score, fr.score);
    assert.equal(pro.skillOf(r.key).friend.score, fr.score);
  }
  console.log('  20판 점수 (혼자 연습 기준 → 친구 방 기준):', line.join(' · '));
  assert.equal(evaluate(emptyStats(), { prior: 40 }).score, 35, '0판이면 가운데');
});

test('운영자(찬) 계정도 티어 순위 · 시즌 순위에 나온다 (12/11 사장님 「운영자도 순위에 넣어줘」)', () => {
  let t = Date.now();
  const pro = createHoldemPro({ now: () => t });
  pro.me({ user: { id: 'M1', nickname: '찬', isMaster: true } });
  const p = pro.profileOf('u:M1');
  assert.equal(p.master, true);
  p.st.hands = 40; p.season.st.hands = 40; p.season.id = pro.seasonTop(1).id; // 배치(30판) 끝 · 이번 시즌 기록
  t += 61000; // 순위는 60초 기억해 둠
  assert.deepEqual(pro.top(5).top.map((x) => x.name), ['찬']);
  assert.deepEqual(pro.seasonTop(5).top.map((x) => x.name), ['찬']);
  assert.equal(pro.me({ user: { id: 'M1', nickname: '찬', isMaster: true } }).rank.rank, 1);
});

test('사장님 아이디 둘 다 캐릭터 · 꾸미기를 칩 없이 전부 쓴다 · 다른 사람은 사야 한다 (12/28)', () => {
  const pro = createHoldemPro({});
  for (const username of ['gun8401', 'gun84011']) {
    const ident = { user: { id: 'O-' + username, nickname: '찬', username } };
    assert.deepEqual(pro.charsOf(ident).sort((a, b) => a - b), [11, 12, 13, 14, 15, 16]);
    const me = pro.me(ident);
    assert.equal(me.items.owned.length, me.items.shop.length);
    const before = me.wallet;
    assert.equal(pro.buy(ident, 'char-gorilla').me.wallet, before);
  }
  const other = { user: { id: 'X1', nickname: '친구', username: 'friend1' } };
  assert.deepEqual(pro.charsOf(other), []);
  assert.ok(!pro.me(other).items.owned.includes('char-gorilla'));
});

test('지갑: 기본금으로 시작 · 바이인/캐시아웃 · 기본금 아래면 하루 3번 충전', () => {
  let T = Date.UTC(2026, 9, 15, 3);
  const pro = createHoldemPro({ now: () => T });
  const guest = { id: 'guestABCDEFGH', key: 'k'.repeat(20) };
  assert.equal(pro.me({ guest }, '호찬').wallet, BASE);
  const b = pro.buyIn({ guest }, '호찬', 'town', 8000);
  assert.equal(b.amount, 8000);
  assert.equal(pro.me({ guest }).wallet, BASE - 8000);
  pro.cashOut(b.key, 3000);
  assert.equal(pro.me({ guest }).wallet, BASE - 5000);
  assert.throws(() => pro.buyIn({ guest }, '호찬', 'high', 100000), /모자라요/);
  for (let i = 0; i < 3; i++) { pro.buyIn({ guest }, '호찬', 'starter', 4000); pro.refill({ guest }); }
  assert.equal(pro.me({ guest }).refillsLeft, 0);
  pro.buyIn({ guest }, '호찬', 'starter', 4000);
  assert.throws(() => pro.refill({ guest }), /3번/);
  T += 24 * 3600 * 1000; // 다음 날
  assert.equal(pro.refill({ guest }).wallet, BASE);
  // 다른 열쇠로 같은 손님 id 는 못 씀
  assert.equal(pro.me({ guest: { id: guest.id, key: 'x'.repeat(20) } }), null);
});

test('손님으로 쌓은 기록·칩은 로그인하면 계정으로 옮겨 간다 (한 번만)', () => {
  const pro = createHoldemPro();
  const guest = { id: 'guestZZZZ1234', key: 'q'.repeat(24) };
  const user = { id: 'U1', nickname: '호찬' };
  const b = pro.buyIn({ guest }, '호찬', 'starter', 1000);
  // 판 하나를 쳐서 기록
  const h = new Hand({ players: [{ id: 'me', stack: 1000 }, { id: 'b1', stack: 1000 }], dealerIndex: 0, sb: 10, bb: 20 });
  h.act(h.currentId, { type: 'fold' });
  pro.recordHand(b.key, h, 'me');
  pro.cashOut(b.key, 3000);
  const r = pro.merge(user, guest);
  assert.equal(r.merged, true);
  assert.equal(r.stats.hands, 1);
  assert.equal(pro.me({ user }).wallet, BASE + 2000);
  assert.equal(pro.merge(user, guest).merged, false, '두 번 옮기지 않음');
});

test('로그아웃한 기기: 손님 이름은 기기에 적힌 그대로 (빈 이름이면 비움) · 옮겨진 손님은 moved 표시 · 순위엔 빈 이름 대신 손님', () => {
  const pro = createHoldemPro();
  const guest = { id: 'guestNAME0001', key: 'n'.repeat(24) };
  const user = { id: 'U9', nickname: '운영자닉' };
  // 예전 앱: 로그인 뒤 손님 이름 칸에 계정 닉네임이 남아 그대로 보냄 → 손님 프로필 이름이 계정 닉네임
  assert.equal(pro.me({ guest }, '운영자닉').name, '운영자닉');
  pro.merge(user, guest);
  // 새 앱: 로그아웃하면 손님 이름 칸을 비우고 빈 이름을 보냄 → 계정 닉네임이 손님 카드에 남지 않음
  const g = pro.me({ guest }, '');
  assert.equal(g.name, '');
  assert.equal(g.moved, true);
  assert.equal(g.key, 'guest');
  // 이름을 안 보내는 요청(충전 등)은 이름을 건드리지 않음
  pro.me({ guest }, '철수');
  pro.refill({ guest });
  assert.equal(pro.me({ guest }).name, '철수');
  // 로그인하면 계정 닉네임
  assert.equal(pro.me({ user, guest }, '').name, '운영자닉');
  assert.equal(pro.me({ user }).moved, false);
});

test('연습 테이블: 지갑에서 바이인 → 상주 플레이어 칩은 제각각 → 나가면 남은 칩이 지갑으로', async () => {
  const { io: connect } = require('socket.io-client');
  const { createServer } = require('../server/index');
  const srv = createServer({ port: 0, pace: 0.05, limits: { createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  const post = async (path, body) => (await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  const guest = { id: 'guestTEST0001', key: 'z'.repeat(24) };
  try {
    const m0 = await post('/api/holdem/me', { guest, name: '호찬' });
    assert.equal(m0.me.wallet, BASE);
    assert.ok(m0.tables.length >= 4);
    const s = connect(base, { transports: ['websocket'], forceNew: true });
    s.last = null; s.on('state', (v) => { s.last = v; });
    const call = (ev, d) => new Promise((r) => s.emit(ev, d, r));
    const r = await call('room:practice', { name: '호찬', table: 'town', buyIn: 6000, guest });
    assert.equal(r.ok, true, r.message);
    const t0 = Date.now(); while (!s.last && Date.now() - t0 < 3000) await new Promise((x) => setTimeout(x, 20));
    assert.equal(s.last.players.length, 5); // 6인 테이블: 실제처럼 빈자리 하나
    const bots = s.last.players.filter((p) => p.isBot);
    assert.ok(new Set(bots.map((p) => p.stack + p.bet)).size > 1, '상주 플레이어 칩이 제각각');
    assert.equal((await post('/api/holdem/me', { guest })).me.wallet, BASE - 6000);
    const mine = s.last.players.find((p) => p.id === s.last.me.id);
    await call('room:leave');
    const after = (await post('/api/holdem/me', { guest })).me.wallet;
    assert.ok(after > BASE - 6000 - 1 && after <= BASE - 6000 + mine.stack + 200, `나간 뒤 지갑 ${after}`);
    // 칩이 모자라면 못 들어감
    const r2 = await call('room:practice', { name: '호찬', table: 'high', guest });
    assert.equal(r2.ok, false);
    s.close();
  } finally { await srv.close(); }
});

test('크리스마스 꾸미기: 카드 뒷면 · 테이블 둘 다 5만 칩이고 그림 · CSS 가 있다', () => {
  const fs = require('fs'); const path = require('path');
  const { SHOP } = require('../server/holdem-pro');
  const css = fs.readFileSync(path.join(__dirname, '../public/css/style.css'), 'utf8');
  const xs = SHOP.filter((x) => x.season === 'xmas');
  assert.deepEqual(xs.map((x) => x.kind).sort(), ['back', 'felt']);
  for (const it of xs) {
    assert.equal(it.price, 50000);
    const key = it.kind === 'back' ? `body[data-back="${it.id}"] .card-back` : `body[data-felt="${it.id}"] .felt::before`;
    const rule = css.split('\n').find((l) => l.startsWith(key) && l.includes('url('));
    assert.ok(rule, `${it.id} CSS`);
    const img = rule.match(/url\('\/(img\/holdem\/cos\/[^'?]+)(?:\?[^']*)?'\)/)[1]; // ?v= 는 빼고 파일 확인
    assert.ok(fs.existsSync(path.join(__dirname, '../public', img)), img);
  }
});

test('고급 꾸미기: 그림 파일과 CSS 가 모두 있고 값은 기본보다 비싸다', () => {
  const fs = require('fs'); const path = require('path');
  const { SHOP } = require('../server/holdem-pro');
  const css = fs.readFileSync(path.join(__dirname, '../public/css/style.css'), 'utf8');
  const lux = SHOP.filter((x) => x.lux);
  assert.ok(lux.length >= 15);
  const plain = Math.max(...SHOP.filter((x) => !x.lux && x.kind !== 'char' && x.kind !== 'set').map((x) => x.price));
  for (const it of lux) {
    assert.ok(it.price > plain, it.id);
    const key = it.kind === 'back' ? `body[data-back="${it.id}"] .card-back` : `body[data-felt="${it.id}"] .felt::before`;
    const rule = css.split('\n').find((l) => l.startsWith(key) && l.includes('url('));
    assert.ok(rule, `${it.id} CSS`);
    const img = rule.match(/url\('\/(img\/holdem\/cos\/[^']+)'\)/)[1];
    assert.ok(fs.existsSync(path.join(__dirname, '../public', img)), img);
  }
});

test('특별 캐릭터: 칩으로 사야 쓸 수 있고 크리스마스 꾸미기는 12월 25일까지만 판다', () => {
  let t = Date.parse('2026-12-28T12:00:00+09:00');
  const pro = createHoldemPro({ now: () => t });
  const me = { user: { id: 'C1', nickname: '산사람' } };
  pro.me(me); const p = pro.profileOf('u:C1');
  assert.deepEqual(pro.charsOf(me), []);
  assert.deepEqual(pro.charsOf({ user: { id: 'nobody' } }), []);
  assert.deepEqual(pro.charsOf({ user: { id: 'M1', isMaster: true } }).sort(), [11, 12, 13, 14, 15, 16]);
  p.wallet = 1000;
  assert.throws(() => pro.buy(me, 'char-raccoon'), /칩이 모자라요/);
  p.wallet = 1_000_000;
  const r = pro.buy(me, 'char-raccoon');
  assert.equal(p.wallet, 600_000);
  assert.ok(r.me.items.owned.includes('char-raccoon'));
  assert.deepEqual(pro.charsOf(me), [11]);
  pro.buy(me, 'char-raccoon'); assert.equal(p.wallet, 600_000, '두 번 눌러도 한 번만 냄');
  const xmas = require('../server/holdem-pro').SHOP.find((x) => x.season === 'xmas').id;
  assert.throws(() => pro.buy(me, xmas), /12월 25일까지만/);
  t = Date.parse('2027-12-10T12:00:00+09:00');
  pro.buy(me, xmas); assert.equal(p.wallet, 550_000);
});

test('캐릭터 풀세트: 캐릭터가 먼저 있어야 사고 · 끼우면 카드 · 테이블까지 · 벗으면 기본으로', () => {
  const pro = createHoldemPro({ now: () => Date.parse('2026-12-28T12:00:00+09:00') });
  const me = { user: { id: 'S1', nickname: '오리주인' } };
  pro.me(me); const p = pro.profileOf('u:S1');
  p.wallet = 1_000_000;
  assert.equal(pro.setOf(me), 0);
  assert.throws(() => pro.buy(me, 'set-duck'), /먼저 있어야/);
  assert.equal(p.wallet, 1_000_000, '못 사면 칩도 그대로');
  pro.buy(me, 'char-duck');
  const r = pro.buy(me, 'set-duck');
  assert.equal(p.wallet, 300_000);
  assert.deepEqual([r.me.items.set, r.me.items.back, r.me.items.felt], ['set-duck', 'set-duck', 'set-duck']);
  assert.equal(pro.setOf(me), 13);
  pro.buy(me, 'back-red');
  assert.equal(pro.setOf(me), 13, '카드 뒷면만 바꿔도 세트는 그대로');
  const off = pro.buy(me, 'set-none').me.items;
  assert.deepEqual([off.set, off.back, off.felt], [null, 'back-red', 'felt-red']);
  assert.equal(pro.setOf(me), 0);
  pro.buy(me, 'set-duck'); assert.equal(p.wallet, 300_000, '다시 끼우는 건 공짜');
  assert.equal(pro.setOf({ user: { id: 'nobody' } }), 0);
});

test('캐릭터 풀세트: 맵 · 테이블 · 카드 · 표정 그림이 모두 있고 CSS 와 이어진다', () => {
  const fs = require('fs'); const path = require('path');
  const { SHOP } = require('../server/holdem-pro');
  const { EMOTES } = require('../server/room');
  const pub = path.join(__dirname, '../public');
  const css = fs.readFileSync(path.join(pub, 'css/style.css'), 'utf8');
  const app = fs.readFileSync(path.join(pub, 'js/app.js'), 'utf8');
  const sets = SHOP.filter((x) => x.kind === 'set');
  assert.equal(sets.length, 5);
  for (const it of sets) {
    assert.equal(SHOP.find((x) => x.id === it.needs).av, it.av, it.id);
    assert.ok(app.includes(`'${it.id}': ${it.av}`), `${it.id} 앱 번호`);
    for (const f of ['bg', 'map', 'map-l', 'back']) assert.ok(css.includes(`/img/holdem/set/${it.av}-${f}.webp`), `${it.id} ${f} CSS`);
    for (const f of ['bg', 'bg-s', 'map', 'map-l', 'back']) assert.ok(fs.existsSync(path.join(pub, `img/holdem/set/${it.av}-${f}.webp`)), `${it.id} ${f}`);
    for (const k of EMOTES.filter((x) => x !== 'happy')) assert.ok(fs.existsSync(path.join(pub, `img/emotes/s${it.av}/${k}.webp`)), `${it.id} ${k}`);
  }
});
