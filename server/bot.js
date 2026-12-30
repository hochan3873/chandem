'use strict';
// 연습용 봇의 판단.
// 1) 상대마다 성향(몇 판 중 몇 번 레이즈·올인했는지)을 기억해 두고
// 2) 그 성향으로 상대 패의 범위(상위 몇 %)를 추정한 뒤
// 3) 그 범위를 상대로 몬테카를로 승률을 계산해 팟 오즈와 비교한다.
const fs = require('fs');
const path = require('path');
const brain = require('./bot-brain'); // 고수 두뇌
const deep = require('./bot-deep');   // 하이롤러 두뇌 (끝까지 내다보기)
const { newDeck, rankValue } = require('./engine/cards');
// 자리 · 남은 칩(BB)별 시작 패 기준은 화면 코치와 같은 파일을 쓴다 (화면용 모듈이라 export 만 떼고 읽음)
const PF = (() => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'preflop.js'), 'utf8').replace(/^export /gm, '');
  return new Function(`'use strict';${src}\nreturn { preflopAdvice, canPush, cellOf };`)();
})();

// 타짜 인물 · 캐릭터 그림(남 a1 a3 a5 a7, 여 a2 a4 a6 a8)과 성격을 맞춘다
// 상주 플레이어: 귀여운 동물 친구들 (그림 a1~a10 과 같은 동물 · 성격도 저마다)
//  style = STYLES 의 번호 · 열 명이 모두 다르게 친다 (사장님 12/29 「진짜 다 스타일이 달라야 재밌다」) · 화면 소개는 app.js RESIDENTS
const BOTS = ['냥프로', '시바사장', '판다형님', '토순이', '여우신', '코알라', '펭펭', '호돌이', '햄찌', '곰돌이'].map((name, i) => ({ name, avatar: i + 1, style: i }));
const BOT_NAMES = BOTS.map((b) => b.name);
// 성격
//  섯다와 같이 쓰는 것: open 먼저 올리는 패 범위 · loose 콜 여유 · aggro 베팅 빈도 · bluff 블러핑 빈도
//  홀덤 판 시작 전: shift 자리 감각(+ 좁게 · − 넓게) · push 짧은 칩 올인(크면 자주) · limp 올릴 패를 콜만 할 확률 · limpTo 접을 패도 싸면 따라가는 범위(상위 %)
//    flat 레이즈를 따라가는 범위 · steal 안 좋은 패로 훔치기 · re 센 패로 되받아 올릴 확률 · reBluff 약한 패로 되받기 · openBB 올리는 크기 · jamBB 이 칩 이하면 올리는 대신 올인
//  홀덤 바닥 깔린 뒤: size 거는 크기(팟 배수) · cbet 내가 올렸던 판에서 계속 걸 확률 · trap 아주 센 패를 숨길 확률 · barrel 턴 · 리버 블러핑 · jam 좋은 패 · 드로우로 올인할 확률
const BASE = { shift: 0, push: 1, limp: 0, limpTo: 0, flat: 0, steal: 0, re: 0.9, reBluff: 0.05, openBB: 0, jamBB: 0, size: 0.6, cbet: 0.5, trap: 0.1, barrel: 0.12, jam: 0 };
const STYLES = [
  { key: '정석', open: 0.16, loose: 0.00, aggro: 0.60, bluff: 0.12 },
  { key: '공격', open: 0.28, loose: 0.02, aggro: 0.90, bluff: 0.24, shift: -2, push: 0.8, steal: 0.3, re: 1, reBluff: 0.2, openBB: 3, size: 0.75, cbet: 0.85, trap: 0, barrel: 0.25 },
  { key: '콜', open: 0.20, loose: 0.08, aggro: 0.30, bluff: 0.03, limp: 0.75, limpTo: 0.62, flat: 0.45, re: 0.25, reBluff: 0, size: 0.5, cbet: 0.15, trap: 0.3, barrel: 0 },
  { key: '바위', open: 0.10, loose: -0.06, aggro: 0.60, bluff: 0.02, shift: 3, push: 1.4, re: 0.8, reBluff: 0, size: 0.7, cbet: 0.25, trap: 0, barrel: 0 },
  { key: '블러프', open: 0.26, loose: 0.00, aggro: 0.70, bluff: 0.34, shift: -1, steal: 0.35, re: 0.85, reBluff: 0.3, size: 0.75, cbet: 0.8, trap: 0.2, barrel: 0.5 },
  { key: '느긋', open: 0.16, loose: 0.03, aggro: 0.15, bluff: 0.03, shift: 1, limp: 0.85, limpTo: 0.4, flat: 0.25, re: 0.3, reBluff: 0, size: 0.4, cbet: 0.1, trap: 0.5, barrel: 0 },
  { key: '올인', open: 0.22, loose: 0.02, aggro: 0.80, bluff: 0.12, push: 0.55, re: 1, reBluff: 0.08, jamBB: 60, size: 0.9, cbet: 0.55, trap: 0, barrel: 0.1, jam: 0.5 },
  { key: '큰 베팅', open: 0.22, loose: 0.02, aggro: 0.75, bluff: 0.15, re: 1, reBluff: 0.1, openBB: 4.5, size: 1.25, cbet: 0.6, trap: 0, barrel: 0.2 },
  { key: '잔 베팅', open: 0.26, loose: 0.03, aggro: 0.95, bluff: 0.40, shift: -2, steal: 0.2, re: 0.6, reBluff: 0.08, openBB: 2, size: 0.28, cbet: 0.95, trap: 0, barrel: 0.35 },
  { key: '함정', open: 0.16, loose: 0.01, aggro: 0.45, bluff: 0.08, limp: 0.45, limpTo: 0.25, flat: 0.12, re: 0.25, reBluff: 0, size: 0.8, cbet: 0.2, trap: 0.85, barrel: 0.05 },
].map((x) => ({ ...BASE, ...x }));

// ── 시작 패 순위 (Chen 공식 → 1326 조합 중 상위 몇 %) ─────────────
function chen(a, b) {
  const va = rankValue(a), vb = rankValue(b);
  const hi = Math.max(va, vb), lo = Math.min(va, vb);
  const pts = (v) => (v === 14 ? 10 : v === 13 ? 8 : v === 12 ? 7 : v === 11 ? 6 : v / 2);
  if (hi === lo) return Math.max(5, pts(hi) * 2);
  let s = pts(hi);
  if (a[1] === b[1]) s += 2;
  const gap = hi - lo - 1;
  s -= gap === 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : gap === 3 ? 4 : 5;
  if (gap <= 1 && hi < 12) s += 1;
  return Math.ceil(s);
}
const PCT = new Map(); // 두 장 → 0(최고)~1(최하)
(() => {
  const deck = newDeck();
  const all = [];
  for (let i = 0; i < 52; i++) for (let j = i + 1; j < 52; j++) all.push([deck[i], deck[j], chen(deck[i], deck[j])]);
  all.sort((x, y) => y[2] - x[2]);
  const byScore = new Map();
  all.forEach(([, , sc], i) => { if (!byScore.has(sc)) byScore.set(sc, [i, i]); byScore.get(sc)[1] = i; });
  for (const [a, b, sc] of all) {
    const [s, e] = byScore.get(sc);
    const pct = (s + e + 1) / 2 / all.length;
    PCT.set(a + b, pct);
    PCT.set(b + a, pct);
  }
})();
const handPct = (hole) => PCT.get(hole[0] + hole[1]);

// ── 상대 성향 ─────────────────────────────────────────
function newStats() { return { hands: 0, vpip: 0, raises: 0, allins: 0, lastVpipHand: -1 }; }
/** 판이 시작될 때 */
function observeDeal(stats, ids) { for (const id of ids) (stats[id] = stats[id] || newStats()).hands++; }
/** 누가 행동했을 때 (판마다 vpip는 한 번만) */
function observeAct(stats, id, type, handNo) {
  const s = stats[id] = stats[id] || newStats();
  if (['call', 'bet', 'raise', 'allin'].includes(type) && s.lastVpipHand !== handNo) { s.vpip++; s.lastVpipHand = handNo; }
  if (type === 'bet' || type === 'raise') s.raises++;
  if (type === 'allin') s.allins++;
}

/** 상대가 이런 행동을 했을 때 들고 있을 법한 패 범위(상위 %) */
function rangeOf(stats, id, kind) {
  const s = (stats && stats[id]) || newStats();
  const n = Math.max(6, s.hands);                 // 판 수가 적으면 보수적으로 본다
  const allinRate = s.allins / n;
  const aggRate = (s.raises + s.allins) / n;
  const vpip = s.vpip / n;
  let range;
  if (kind === 'allin') range = 0.12 + allinRate * 1.6;        // 매판 올인하는 사람이면 아무 패나
  else if (kind === 'raise') range = 0.2 + aggRate * 0.9;
  else range = Math.max(0.35, vpip);                            // 콜만 한 사람
  return Math.min(1, range);
}

// ── 승률: 상대마다 범위 안에서 패를 뽑아 끝까지 깔아 본다 ─────────
const DECK_N = newDeck().map(brain.num);
const PCT_N = new Float32Array(52 * 52);
for (const x of newDeck()) for (const y of newDeck()) if (x !== y) PCT_N[brain.num(x) * 52 + brain.num(y)] = handPct([x, y]);
function equityVs(hole, board, ranges, iters = 300) {
  const me = hole.map(brain.num), bd = board.map(brain.num), used = new Set([...me, ...bd]);
  const d = DECK_N.filter((c) => !used.has(c));
  const seven = new Array(7);
  let win = 0;
  for (let it = 0; it < iters; it++) {
    let top = 0;
    const take = () => { const j = top + Math.floor(Math.random() * (d.length - top)); const x = d[j]; d[j] = d[top]; d[top] = x; return d[top++]; };
    const opp = [];
    for (const r of ranges) {
      // 범위 밖의 패면 다시 뽑는다(너무 좁으면 몇 번 뒤 그냥 받아들임)
      const mark = top;
      let a, b, tries = 0;
      do { top = mark; a = take(); b = take(); } while (r < 1 && PCT_N[a * 52 + b] > r && ++tries < 40);
      opp.push(a, b);
    }
    for (let k = 0; k < 5; k++) seven[k + 2] = k < bd.length ? bd[k] : take();
    seven[0] = me[0]; seven[1] = me[1];
    const mine = brain.score(seven);
    let lost = false, ties = 1;
    for (let k = 0; k < opp.length; k += 2) {
      seven[0] = opp[k]; seven[1] = opp[k + 1];
      const o = brain.score(seven);
      if (o > mine) { lost = true; break; }
      if (o === mine) ties++;
    }
    if (!lost) win += 1 / ties;
  }
  return win / iters;
}

// 상대가 아무 패나 들고 있다고 볼 때의 승률
function equity(hole, board, opponents, iters = 250) { return equityVs(hole, board, new Array(opponents).fill(1), iters); }

/** 성격은 남기되 정석 쪽으로 당긴다 (거는 크기는 그대로라 누군지는 티가 남) */
function sharpen(style, k = 0.35) {
  const ref = { ...BASE, ...STYLES[0] }, o = { ...style };
  for (const x of ['open', 'loose', 'aggro', 'bluff', 'shift', 'push', 'limp', 'limpTo', 'flat', 'steal', 're', 'reBluff', 'cbet', 'trap', 'barrel', 'jam', 'jamBB']) o[x] = ref[x] + (style[x] - ref[x]) * k;
  o.shift = Math.round(o.shift); // 시작 패 표는 자리 단위(정수)로 찾는다
  return o;
}

/** hand: 엔진 Hand, id: 봇 id, style: STYLES 중 하나, stats: 방의 상대 성향, level: easy(보통 · 입문 테이블) 말고는 모두 고수 두뇌 → { type, amount? } */
function decide(hand, id, style = STYLES[0], stats = {}, level = 'hard') {
  // 판돈이 클수록 세게 (사장님 12/29): easy 예전 두뇌 → mid 반반 → hard 고수 → master 고수 + 성격 때문에 새는 칩을 줄임 → boss 하이롤러 전용, 끝까지 내다보기 (12/30)
  const pro = level === 'easy' ? false : level === 'mid' ? Math.random() < 0.5 : true;
  style = level === 'master' || level === 'boss' ? sharpen({ ...BASE, ...style }) : { ...BASE, ...style };
  const la = hand.legalActions(id);
  const me = hand.seatOf(id);
  const others = hand.seats.filter((s) => !s.folded && s.id !== id);
  const pot = hand.totalPot;
  const facing = la.toCall > 0;
  const odds = facing ? la.toCall / (pot + la.toCall) : 0;
  const preflop = hand.board.length === 0;
  const bb = hand.bb;
  const myStack = me.stack + me.bet;
  const roll = Math.random; // 갈림길마다 새로 뽑는다

  // 가장 최근에 판을 키운 사람(베팅·레이즈·올인)
  const raisers = others.filter((s) => ['bet', 'raise', 'allin'].includes(s.lastAction));
  const aggressor = facing ? raisers.find((s) => s.bet === hand.currentBet) || raisers[0] || null : null;
  const aggKind = aggressor ? (aggressor.allIn ? 'allin' : 'raise') : null;
  // 상대별 패 범위. 판을 키운 사람은 그 사람 성향으로, 나머지는 콜 성향으로
  let eqMemo = null;
  const eqNow = () => (eqMemo ??= equityVs(me.hole, hand.board, others.slice(0, 4).map((s) => rangeOf(stats, s.id, raisers.includes(s) ? (s.allIn ? 'allin' : 'raise') : 'call'))));

  // 금액 to 로 올리기. 칩 대부분을 거는 크기면 이길 확률이 충분할 때만 올인 (아니면 null)
  const raiseTo = (to, shoveEq) => {
    if (!la.canBet && !la.canRaise) return null;
    const amount = Math.max(la.minTo, Math.min(la.maxTo, Math.round(to / bb) * bb));
    if (amount >= la.maxTo * 0.75) return shoveEq <= 1 && eqNow() >= shoveEq ? { type: 'allin' } : null;
    return { type: la.canBet ? 'bet' : 'raise', amount };
  };
  const allIn = () => (la.canAllIn ? { type: 'allin' } : la.canCall !== false && facing ? { type: 'call' } : { type: 'check' });
  const callOrCheck = () => (facing ? { type: 'call' } : { type: 'check' });
  const giveUp = () => (facing ? { type: 'fold' } : { type: 'check' });
  // 팟 오즈 기준 콜: 이길 확률이 내가 넣을 칩의 비율보다 크면 받는다
  const callIfPriced = (margin) => (eqNow() > odds + margin - style.loose ? { type: 'call' } : { type: 'fold' });

  if (preflop) return decidePreflop();
  if (pro) {
    const b = level === 'boss' && deep.decideDeep({ hand, id, la, style, stats, handPct });
    if (b) return b;
    const a = brain.decideAfter({ hand, id, la, style, stats, handPct });
    if (a) return a;
  }
  return decidePostflop();

  function decidePreflop() {
    const pct = handPct(me.hole);
    const S = Math.min(myStack, Math.max(...others.map((s) => s.stack + s.bet))) / bb;
    const n = hand.seats.length;
    const seats = Array.from({ length: n }, (_, k) => hand.seats[(hand.sbIndex + k) % n]).map((s) => ({ id: s.id, bet: s.bet, stack: s.stack, folded: s.folded, allIn: s.allIn, act: s.lastAction }));
    const adv = PF.preflopAdvice({ hole: me.hole, seats, meId: id, bb, currentBet: hand.currentBet, pot, ante: hand.dead > 0, shift: style.shift });
    if (!adv) return facing ? callIfPriced(0.03) : { type: 'check' };
    const raised = hand.currentBet > bb;
    if (!raised) {
      if (adv.act === 'fold' || adv.act === 'check' || adv.act === 'call') {
        // 올인파는 짧은 칩에서 남보다 넓게 밀어 넣는다 · 바위는 좁게
        if (S <= 15 && adv.after > 0 && style.push < 1 && PF.canPush(PF_CELL(me.hole), Math.max(1, S * style.push), adv.after, hand.dead > 0)) return allIn();
        if (adv.act === 'fold' && S > 12) {
          if (adv.after > 0 && adv.after <= 4 && pct <= 0.7 && roll() < style.steal) return raiseTo((style.openBB || 2.5) * bb, 2) || giveUp();
          if (pct <= style.limpTo) return callOrCheck();
        }
        return adv.act === 'fold' ? giveUp() : callOrCheck();
      }
      if (S <= 12) return style.push > 1 && adv.after > 0 && !PF.canPush(PF_CELL(me.hole), Math.min(20, S * style.push), adv.after, hand.dead > 0) ? giveUp() : allIn();
      if (style.jamBB && S <= style.jamBB && roll() < (S <= 25 ? 0.8 : 0.4)) return allIn();                                    // 올인파
      if (pct <= 0.06 ? roll() < style.trap * 0.5 : roll() < style.limp) return callOrCheck();                 // 콜만 하고 들어가기 · 센 패 숨기기
      const limpers = others.filter((s) => s.lastAction === 'call').length;
      return raiseTo(style.openBB ? (style.openBB + limpers) * bb : adv.to || 2.5 * bb, 0.5) || (adv.act === 'allin' ? allIn() : callOrCheck());
    }
    // ── 누가 올림 ──
    const cheap = la.toCall <= myStack * 0.12;
    if (aggKind === 'allin' || la.toCall >= me.stack * 0.6) {
      // 올인을 받았을 때: 그 사람이 평소 얼마나 자주 올인하는지로 판단 + 짧은 칩은 표대로도 받는다
      if (adv.act === 'call' && Math.min(hand.currentBet, myStack) <= 20 * bb && style.loose >= 0) return { type: 'call' };
      return callIfPriced(0.01);
    }
    if (adv.act === 'raise' || adv.act === 'allin') {
      if (style.jamBB && S <= 60 && roll() < 0.6) return allIn();
      if (roll() > style.re) return { type: 'call' };
      if (adv.act === 'allin') return allIn();
      return raiseTo(adv.to * (style.openBB >= 4 ? 1.3 : 1), 0.5) || { type: 'call' };
    }
    if (cheap && S > 20 && pct <= 0.5 && roll() < style.reBluff) return raiseTo(hand.currentBet * 3, 2) || giveUp();
    if (adv.act === 'call') return style.shift >= 3 && pct > 0.12 && facing ? giveUp() : { type: 'call' };
    if (cheap && S > 12 && pct <= style.flat) return { type: 'call' };
    // 자주 올리는 사람에겐 넓게 맞선다
    const st = aggressor && stats[aggressor.id];
    if (cheap && st && st.hands >= 10 && (st.raises + st.allins) / st.hands > 0.45 && pct <= 0.25) return callIfPriced(0.04);
    return { type: 'fold' };
  }

  function decidePostflop() {
    const eq = eqNow();
    const heads = others.length === 1;
    const street = hand.board.length;
    const spr = me.stack / Math.max(1, pot);
    const jitter = 0.85 + Math.random() * 0.3;
    const betTo = (frac, shoveEq) => raiseTo(la.currentBet + Math.max(pot + la.toCall, bb * 2) * frac * jitter, shoveEq);
    const draw = street < 5 && eq >= 0.3 && eq < 0.55;
    // 쉬운 AI도 페어조차 없이 큰 올인을 받는 황당한 콜은 거의 안 한다 (12/30 준영 「퀸 하이로 콜」). 에이스 하이는 가끔, 나머지는 드물게만
    if (level === 'easy' && facing && la.toCall > pot * 0.3 && (aggKind === 'allin' || la.toCall >= me.stack * 0.5) && noPair(me.hole, hand.board)) {
      if (roll() > (me.hole.some((c) => c[0] === 'A') ? 0.25 : 0.05)) return { type: 'fold' };
    }
    if (style.jam && spr <= 6 && eq > (facing ? 0.66 : 0.6) && Math.random() < style.jam) return allIn();
    if (style.jam && draw && heads && spr <= 3 && Math.random() < style.jam * 0.3) return allIn();
    if (!facing) {
      const strong = eq > (heads ? 0.62 : 0.5);
      if (eq > 0.78 && street < 5 && roll() < style.trap) return { type: 'check' };
      if (strong && roll() < 0.45 + style.aggro * 0.5) return betTo(style.size * (eq > 0.8 ? 1.2 : 1), 0.62) || { type: 'check' };
      // 판 시작 전에 내가 올렸으면 플랍에서 한 번 더 건다
      if (street === 3 && others.length <= 2 && lastRaiser(hand) === id && roll() < style.cbet) return betTo(style.size * 0.8, 1.01) || { type: 'check' };
      // 세미 블러핑: 아직 약하지만 좋아질 수 있는 패(드로우)로 베팅
      if (draw && roll() < style.aggro * 0.35) return betTo(style.size, 1.01) || { type: 'check' };
      // 순수 블러핑: 1:1이면 자주, 여럿이면 가끔 (올인 블러핑은 안 함)
      if (eq < 0.35 && roll() < (street >= 4 ? style.barrel : style.bluff) * (heads ? 1.2 : 0.4)) return betTo(style.size, 1.01) || { type: 'check' };
      return { type: 'check' };
    }
    if (eq > 0.75) {
      if (street < 4 && roll() < style.trap * 0.7) return { type: 'call' };                                    // 함정: 플랍에선 따라만 간다
      if (roll() < (style.trap > 0.6 ? 0.9 : 0.3 + style.aggro * 0.5)) return betTo(Math.max(0.6, style.size), 0.68) || { type: 'call' };
    }
    // 체크 레이즈 블러핑: 1:1에서 작은 베팅을 받으면 가끔 되받아친다
    if (heads && street < 5 && eq >= 0.25 && eq < 0.5 && la.toCall <= pot * 0.4 && roll() < style.bluff * 0.45) return betTo(0.9, 1.01) || callIfPriced(0.03);
    return callIfPriced(aggKind === 'allin' ? 0.01 : 0.03);
  }
}
/** 내 카드로 페어도, 스트레이트 · 플러시도, 그럴 가망(센 드로우)도 없나 */
function noPair(hole, board) {
  if (hole[0][0] === hole[1][0] || hole.some((c) => board.some((b) => b[0] === c[0]))) return false;
  const h = hole.map(brain.num), b = board.map(brain.num);
  if (brain.score([...b, ...h]) >= 4e6) return false;
  if (b.length === 5) return true;
  const lo = Math.min(...h), hi = Math.max(...h);
  return brain.strengths(b).d[brain.COMBOS.findIndex(([x, y]) => x === lo && y === hi)] < 2;
}
const PF_CELL = PF.cellOf;
/** 판 시작 전에 마지막으로 올린 사람 */
function lastRaiser(hand) {
  let id = null;
  for (const e of hand.log) { if (e.type === 'street') break; if (['raise', 'bet', 'allin'].includes(e.type)) id = e.id; }
  return id;
}

// ── 섯다 ───────────────────────────────────────────
const seotda = require('./games/seotda');
const SD_PCT = new Map(); // 두 장 → 190 조합 중 상위 몇 %
(() => {
  const d = seotda.newSeotdaDeck();
  const all = [];
  for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++) all.push([d[i], d[j], seotda.rankSeotda(d[i], d[j]).rank]);
  all.sort((a, b) => b[2] - a[2]);
  all.forEach(([a, b], i) => { SD_PCT.set(a + b, (i + 0.5) / all.length); SD_PCT.set(b + a, (i + 0.5) / all.length); });
})();

function seotdaEquity(hole, ranges, iters = 400, per = 2) {
  const rest = seotda.newSeotdaDeck().filter((c) => !hole.includes(c));
  let win = 0;
  for (let it = 0; it < iters; it++) {
    const d = rest.slice();
    let top = 0;
    const take = () => { const j = top + Math.floor(Math.random() * (d.length - top)); [d[top], d[j]] = [d[j], d[top]]; return d[top++]; };
    const mine = hole.slice();
    while (mine.length < per) mine.push(take()); // 세 장 섯다: 아직 안 받은 패도 뽑아 본다
    const hands = { me: mine };
    ranges.forEach((r, k) => {
      const mark = top; let a, b, tries = 0;
      do { top = mark; a = take(); b = take(); } while (r < 1 && SD_PCT.get(a + b) > r && ++tries < 30);
      hands['o' + k] = per === 3 ? [a, b, take()] : [a, b];
    });
    const { eff, redeal } = seotda.resolveShowdown(per === 3 ? seotda.choosePairs(hands) : hands);
    if (redeal) { win += 0.5; continue; }
    const best = Math.max(...Object.values(eff));
    const ties = Object.values(eff).filter((v) => v === best).length;
    if (eff.me === best) win += 1 / ties;
  }
  return win / iters;
}

/** 섯다 봇: 상대 범위 대비 승률 → 팟 오즈 */
// 섯다 AI 난이도: easy 는 대충 계산하고 잘 따라옴, hard 는 정밀 계산 + 상대 성향을 적극 반영
const SD_LEVEL = {
  easy: { iters: 120, noise: 0.14, loose: 0.1, bluff: 0.18, read: false },            // 대충 계산, 상대를 안 읽음
  normal: { iters: 200, noise: 0.12, loose: 0.14, bluff: 0.16, read: true },          // 덜 정밀하고 자주 따라가고 블러핑이 잦음
  hard: { iters: 700, noise: 0.05, loose: 0.03, bluff: 0.04, read: true },            // 시뮬레이션으로 찾은 가장 강한 설정(약간의 무작위성이 오히려 유리)
};
function decideSeotda(hand, id, style = STYLES[0], stats = {}, level = 'normal') {
  const L = SD_LEVEL[level] || SD_LEVEL.normal;
  style = { ...style, loose: style.loose + L.loose, bluff: style.bluff + L.bluff };
  const la = hand.legalActions(id);
  const me = hand.seatOf(id);
  const others = hand.seats.filter((s) => !s.folded && s.id !== id);
  const pot = hand.totalPot;
  const facing = la.toCall > 0;
  const odds = facing ? la.toCall / (pot + la.toCall) : 0;
  const r = Math.random();
  const ranges = others.slice(0, 5).map((s) => {
    if (L.read && ['bet', 'raise', 'allin'].includes(s.lastAction)) return rangeOf(stats, s.id, s.allIn ? 'allin' : 'raise');
    if (L.readCall && s.lastAction === 'call') return rangeOf(stats, s.id, 'call'); // 콜로 따라온 사람도 아무 패는 아니다
    return 1;
  });
  const eq = Math.max(0, Math.min(1, seotdaEquity(me.hole, ranges, L.iters, hand.cardsPer || 2) + (L.noise ? (Math.random() * 2 - 1) * L.noise : 0)));
  const sizeTo = (frac) => {
    const to = Math.round((la.currentBet + Math.max(pot + la.toCall, hand.bb) * frac) / hand.bb) * hand.bb;
    return Math.max(la.minTo, Math.min(la.maxTo, to));
  };
  const aggressive = (frac, shoveEq) => {
    if (!la.canBet && !la.canRaise) return null;
    const to = sizeTo(frac);
    if (to >= la.maxTo * 0.75) return eq >= shoveEq ? { type: 'allin' } : null;
    return { type: la.canBet ? 'bet' : 'raise', amount: to };
  };
  const heads = others.length === 1;
  const strong = (heads ? 0.72 : 0.55) + (L.strongAdj || 0);
  const vmul = L.value || 1;
  if (!facing) {
    if (eq > strong && r < 0.5 + style.aggro * 0.5) return aggressive((eq > 0.85 ? 0.8 : 0.5) * vmul, 0.7) || { type: 'check' };
    if (eq > (heads ? 0.55 : 0.4) && r < style.aggro * 0.6) return aggressive(0.3, 1.01) || { type: 'check' };
    if (r < style.bluff) return aggressive(0.3, 1.01) || { type: 'check' };
    return { type: 'check' };
  }
  if (eq > 0.8 && r < 0.3 + style.aggro * 0.5) return aggressive(0.8, 0.72) || { type: 'call' };
  // 어려움: 상대가 약하게 베팅했을 때 좋은 패로 되받아치기
  if (L.semi && heads && eq > 0.6 && la.toCall <= pot * 0.35 && r < 0.45) return aggressive(0.7, 0.75) || { type: 'call' };
  return eq > odds + 0.02 - style.loose ? { type: 'call' } : { type: 'fold' };
}

module.exports = { SD_LEVEL, decide, decideSeotda, seotdaEquity, equity, equityVs, rangeOf, handPct, observeDeal, observeAct, BOTS, BOT_NAMES, STYLES };
