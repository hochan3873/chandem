'use strict';
// 자리 · 남은 칩(BB) 추천 · AI 10명 성격 (12/29)
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
const bot = require('../server/bot');
const { Hand } = require('../server/engine/hand');
const mod = (f) => import(pathToFileURL(path.join(__dirname, '../public/js', f)).href);
// 스몰부터 n명 · 모두 S BB · 앞사람은 폴드 → meIdx 자리의 추천
const spot = (PF, hole, n, meIdx, S, extra = {}) => PF.preflopAdvice({ hole, bb: 20, currentBet: 20, pot: 30, meId: 'p' + meIdx, ...extra, seats: Array.from({ length: n }, (_, i) => { const bet = i === 0 ? 10 : i === 1 ? 20 : 0; return { id: 'p' + i, bet, stack: S * 20 - bet, folded: i > 1 && i < meIdx, allIn: false, act: i > 1 && i < meIdx ? 'fold' : null }; }) });

test('같은 패라도 자리에 따라 · 남은 칩에 따라 추천이 달라진다', async () => {
  const PF = await mod('preflop.js');
  const A8 = ['As', '8d'];
  assert.equal(spot(PF, A8, 9, 2, 40).act, 'fold');   // 9명 맨 앞
  assert.equal(spot(PF, A8, 9, 8, 40).act, 'raise');  // 버튼
  assert.equal(spot(PF, A8, 9, 8, 8).act, 'allin');   // 버튼 · 8BB
  assert.equal(spot(PF, ['7s', '2d'], 9, 8, 8).act, 'fold');
  assert.equal(spot(PF, ['As', 'Ah'], 9, 2, 100).act, 'raise');
  for (const S of [5, 10, 40]) { const p = [8, 5, 3, 2, 1].map((after) => PF.openChart({ S, after }).pct); for (let i = 1; i < p.length; i++) assert.ok(p[i] >= p[i - 1], `${S}BB ${p}`); }
});

test('추천 글: 자리 · BB 가 붙고, 올릴 수 없으면 콜 · 공짜면 체크', async () => {
  const PF = await mod('preflop.js'), O = await mod('odds.js');
  const od = { pct: 40, tip: 'x', tone: 'bad', why: '', amount: 0, need: 1 };
  const a = spot(PF, ['As', '8d'], 9, 8, 8);
  const r = O.withSpot(od, a, { toCall: 20, canRaise: true, bb: 20 });
  assert.equal(r.spot, '버튼 · 8BB'); assert.equal(r.tip, '올인해 봐요'); assert.equal(r.allin, true); assert.equal(r.pct, 40);
  assert.equal(O.withSpot(od, a, { toCall: 20, canRaise: false }).tip, '콜해요');
  assert.equal(O.withSpot(od, { ...a, act: 'fold' }, { toCall: 0 }).tone, 'free');
  assert.match(O.review([{ act: 'fold', tone: 'good', best: 'allin', spot: '버튼 · 8BB', street: 0, pct: 40 }]).text, /올인할 만한 패/);
  assert.equal(O.review([{ act: 'call', tone: 'bad', best: 'fold', spot: '앞자리 · 40BB', street: 0, pct: 30 }]).good, false);
});

test('AI 10명: 성격이 모두 다르고, 어떤 상황에서도 규칙에 맞는 행동만 한다', () => {
  assert.equal(new Set(bot.BOTS.map((b) => b.style)).size, 10);
  assert.equal(new Set(bot.STYLES.map((s) => s.key)).size, 10);
  const seen = {};
  for (let g = 0; g < 60; g++) {
    const S = [8, 20, 60][g % 3];
    const h = new Hand({ players: Array.from({ length: 5 }, (_, i) => ({ id: 'b' + ((g + i * 2) % 10), stack: S * 20 })), dealerIndex: g % 5, sb: 10, bb: 20 });
    let n = 0;
    while (!h.finished && n++ < 200) { const id = h.currentId, a = bot.decide(h, id, bot.STYLES[+id.slice(1)], {}); h.act(id, a); seen[a.type] = 1; }
    assert.ok(h.finished);
  }
  assert.ok(seen.fold && seen.call && seen.allin);
});
