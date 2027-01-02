'use strict';
// 더블 보드 홀덤 AI (2027-01-02 사장님 「더블 보드에도 AI 앉히기」): 카드 2~3장 · 바닥 두 줄 · 팟 반반
//  1) 상대가 들고 있을 만한 패를 뽑아(세게 나온 사람일수록 센 패) 두 바닥을 끝까지 깔아 보고 「내가 가져갈 팟의 몫」을 잰다
//  2) 반만 먹을 판인지 다 먹을 수 있는 판인지 나눠서 걸기 · 따라가기 · 접기를 고르고, 성격은 그 위에 얹는다
//  상대의 실제 패 · 버린 카드 · 덱은 절대 보지 않는다 — hand.seats 의 hole · out 은 내 것만 읽는다.
const brain = require('./bot-brain');
const { num, score, strengths, COMBOS } = brain;

const IDX = new Int16Array(52 * 52);
COMBOS.forEach(([a, b], i) => { IDX[a * 52 + b] = i; IDX[b * 52 + a] = i; });
const PAIRS = [[0, 1], [0, 2], [1, 2]];

/** 두 장 시작 패의 대략적인 세기 */
function pre2(a, b) {
  const x = a >> 2, y = b >> 2, hi = Math.max(x, y), lo = Math.min(x, y);
  if (hi === lo) return 40 + hi * 3;
  const gap = hi - lo;
  return hi * 2 + lo + ((a & 3) === (b & 3) ? 5 : 0) + (gap <= 1 ? 4 : gap <= 2 ? 2 : gap <= 4 ? 0 : -2);
}
function preVal(c) {
  if (c.length === 2) return pre2(c[0], c[1]);
  const v = PAIRS.map(([i, j]) => pre2(c[i], c[j]));
  return Math.max(...v) + (v[0] + v[1] + v[2]) * 0.15;
}
/** 지금 깔린 두 바닥에서의 세기 (한쪽만 아주 세도 높게) */
function postVal(c, U, L) {
  let u = 0, l = 0;
  for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) {
    const k = IDX[c[i] * 52 + c[j]];
    u = Math.max(u, U.s[k] + U.d[k] * 0.08); l = Math.max(l, L.s[k] + L.d[k] * 0.08);
  }
  return u * u * u + l * l * l;
}

/** 이번 판에 세게 나온 만큼 좋은 패를 들었다고 본다: 몇 벌 뽑아 가장 좋은 것을 고를까 */
function pressure(hand, id, stats) {
  const post = hand.board.length > 0, R = brain.readOf(stats, id);
  let street = -1, k = 1;
  for (const e of hand.log) {
    if (e.type === 'street') { street++; continue; }
    if (e.id !== id) continue;
    const v = e.type === 'allin' ? 6 : e.type === 'raise' ? 5 : e.type === 'bet' ? 3.5 : e.type === 'call' ? (post ? 1.8 : 1.4) : 1;
    k = Math.max(k, street < 0 && post ? 1 + (v - 1) * 0.4 : v);
  }
  if (k > 2) k = Math.max(1, k - (R.wild > 1.3 ? 0.8 : 0) - R.jam * 4); // 아무 때나 거는 사람이면 덜 믿는다
  return k;
}

/** 내 몫 재기 → { eq 팟에서 가져갈 평균 몫, scoop 다 먹을 확률, lose 하나도 못 먹을 확률 } */
function share({ hole, out = null, up, low, opps, oppCards, keep = false, iters = 500 }) {
  const me = hole.map(num), b1 = up.map(num), b2 = low.map(num), n0 = b1.length;
  const dead = new Set([...me, ...b1, ...b2]); if (out) dead.add(num(out));
  const d = []; for (let c = 0; c < 52; c++) if (!dead.has(c)) d.push(c);
  const U = n0 ? strengths(b1) : null, L = n0 ? strengths(b2) : null;
  const val = n0 ? (c) => postVal(c, U, L) : preVal;
  const B1 = b1.slice(), B2 = b2.slice(), buf = new Array(8), five = new Array(5);
  // 크레이지: 아직 버리기 전이면 플랍에서 두 바닥 합쳐 가장 센 두 장만 남긴다
  const drop = (c) => {
    if (!keep || c.length < 3) return c;
    let best = null, bv = -1;
    for (const [i, j] of PAIRS) {
      let v = 0;
      if (n0) v = postVal([c[i], c[j]], U, L);
      else for (const B of [B1, B2]) { five[0] = c[i]; five[1] = c[j]; five[2] = B[0]; five[3] = B[1]; five[4] = B[2]; v += score(five); }
      if (v > bv) { bv = v; best = [c[i], c[j]]; }
    }
    return best;
  };
  const sc = (c, B) => { const m = c.length; for (let i = 0; i < m; i++) buf[i] = c[i]; for (let i = 0; i < 5; i++) buf[m + i] = B[i]; return score(buf, m + 5); };
  const mineFixed = n0 ? drop(me) : null;
  let eq = 0, scoop = 0, lose = 0, top = 0;
  const take = () => { const j = top + Math.floor(Math.random() * (d.length - top)), x = d[j]; d[j] = d[top]; d[top] = x; return d[top++]; };
  for (let it = 0; it < iters; it++) {
    top = 0;
    const os = [];
    for (const k0 of opps) {
      const k = Math.random() < 0.12 ? 1 : Math.floor(k0) + (Math.random() < k0 % 1 ? 1 : 0); // 가끔은 빈손으로도 건다
      const mark = top; let best = null, bv = -1;
      for (let t = 0; t < k; t++) {
        top = mark;
        const c = []; for (let i = 0; i < oppCards; i++) c.push(take());
        const v = k > 1 ? val(c) : 0;
        if (v > bv) { bv = v; best = c; }
      }
      // 고른 패를 더미 앞쪽으로 옮겨 다시 안 나오게
      for (let i = 0; i < oppCards; i++) { const j = d.indexOf(best[i], mark + i), x = d[mark + i]; d[mark + i] = d[j]; d[j] = x; }
      top = mark + oppCards;
      os.push(best);
    }
    for (let i = n0; i < 5; i++) { B1[i] = take(); B2[i] = take(); }
    const mine = mineFixed || drop(me);
    const m1 = sc(mine, B1), m2 = sc(mine, B2);
    let t1 = 1, t2 = 1;
    for (const o0 of os) {
      const o = drop(o0), a = sc(o, B1), b = sc(o, B2);
      if (a > m1) t1 = 0; else if (a === m1 && t1) t1++;
      if (b > m2) t2 = 0; else if (b === m2 && t2) t2++;
      if (!t1 && !t2) break;
    }
    const s = (t1 ? 0.5 / t1 : 0) + (t2 ? 0.5 / t2 : 0);
    eq += s; if (s > 0.99) scoop++; if (!s) lose++;
  }
  return { eq: eq / iters, scoop: scoop / iters, lose: lose / iters };
}

/** 버릴 카드 고르기: 남길 두 장마다 몫을 재서 가장 좋은 쪽 */
function pickDiscard(hand, id, iters = 500) {
  const me = hand.seatOf(id), n = Math.min(4, hand.seats.filter((s) => !s.folded && s.id !== id).length);
  let best = 0, bv = -1;
  for (let i = 0; i < 3; i++) {
    const r = share({ hole: me.hole.filter((_, k) => k !== i), out: me.hole[i], up: hand.board, low: hand.board2, opps: new Array(n).fill(hand.board.length ? 1.6 : 1.3), oppCards: 2, iters });
    if (r.eq > bv) { bv = r.eq; best = i; }
  }
  return best;
}

// 1:1 로 아무 패나 상대할 때의 몫 → 상위 몇 % 시작 패인가 (5%씩 · 미리 재어 둔 값)
const Q = {
  pine: [0.765, 0.669, 0.651, 0.638, 0.624, 0.613, 0.601, 0.59, 0.579, 0.566, 0.554, 0.541, 0.529, 0.516, 0.5, 0.486, 0.469, 0.442, 0.405, 0.319],
  crazy: [0.714, 0.618, 0.586, 0.567, 0.554, 0.543, 0.529, 0.518, 0.504, 0.495, 0.485, 0.474, 0.463, 0.45, 0.441, 0.431, 0.413, 0.397, 0.374, 0.321],
  super: [0.673, 0.609, 0.582, 0.557, 0.542, 0.528, 0.518, 0.507, 0.498, 0.488, 0.477, 0.469, 0.457, 0.448, 0.439, 0.428, 0.415, 0.401, 0.384, 0.315],
};
function topPct(kind, eq) {
  const q = Q[kind];
  if (eq >= q[0]) return 0.025;
  for (let i = 1; i < q.length; i++) if (eq >= q[i]) return (i + (q[i - 1] - eq) / Math.max(1e-6, q[i - 1] - q[i])) * 0.05;
  return 1;
}

/** 더블 보드에서 봇의 행동 → { type, amount? } */
function decideDouble(hand, id, style, stats = {}) {
  const la = hand.legalActions(id), me = hand.seatOf(id);
  const others = hand.seats.filter((s) => !s.folded && s.id !== id);
  const pot = hand.totalPot, bb = hand.bb, facing = la.toCall > 0, pay = la.callAmount;
  const odds = facing ? pay / (pot + pay) : 0;
  const street = hand.board.length, heads = others.length === 1, roll = Math.random;
  const keep = hand.dbl === 'crazy' && !hand.discarded;
  const base = { hole: me.hole, out: me.out || null, up: hand.board, low: hand.board2, oppCards: hand.dbl === 'super' || keep ? 3 : 2, keep };
  let memo = null;
  const real = () => (memo ??= share({ ...base, opps: others.slice().sort((a, b) => b.cont - a.cont).slice(0, 5).map((s) => pressure(hand, s.id, stats)), iters: 600 }));
  const raiseTo = (to, shoveEq) => { // 칩 대부분을 거는 크기면 몫이 충분할 때만 올인 (아니면 null)
    if (!la.canBet && !la.canRaise) return null;
    const amount = Math.max(la.minTo, Math.min(la.maxTo, Math.round(to / bb) * bb));
    if (amount >= la.maxTo * 0.75) return la.canAllIn && real().eq >= shoveEq ? { type: 'allin' } : null;
    return { type: la.canBet ? 'bet' : 'raise', amount };
  };
  const call = () => (facing ? { type: 'call' } : { type: 'check' });
  const giveUp = () => (facing ? { type: 'fold' } : { type: 'check' });
  const priced = (m) => (real().eq > odds + m - style.loose * 0.6 ? call() : giveUp());

  if (!street) {
    const pct = topPct(hand.dbl, share({ ...base, opps: [1], iters: 1200 }).eq);
    const S = (me.stack + me.bet) / bb;
    const big = pay >= me.stack * 0.35 || others.some((s) => s.allIn && s.bet === hand.currentBet);
    if (facing && big) return priced(0.02);
    const late = me.id === hand.seats[hand.dealerIndex].id || heads ? 1.35 : 1;
    const open = Math.min(0.6, style.open * 1.15 * late * (heads ? 1.5 : 1));
    if (S <= 10 && pct < Math.min(0.5, 0.3 / style.push * late)) return raiseTo(la.maxTo, 0) || call();
    if (hand.currentBet <= bb) {
      const limpers = others.filter((s) => s.lastAction === 'call').length;
      if (pct < open && roll() >= (pct < 0.06 ? style.trap * 0.5 : style.limp)) return raiseTo(((style.openBB || 2.5) + limpers) * bb, 0.55) || call();
      if (late > 1 && !limpers && roll() < style.steal * 0.5) return raiseTo((style.openBB || 2.5) * bb, 2) || giveUp();
      return pct < Math.max(0.45 - style.shift * 0.04, style.limpTo) * (pay < bb ? 1.35 : 1) ? call() : giveUp();
    }
    if (pct < 0.07 && roll() < style.re) return raiseTo(hand.currentBet * 3, 0.55) || call();
    if (pct < 0.5 && roll() < style.reBluff * 0.4) return raiseTo(hand.currentBet * 3, 2) || giveUp();
    const wide = (0.3 - style.shift * 0.025 + style.flat * 0.35) * (me.bet >= bb ? 1.3 : 1) * (pay > 6 * bb ? 0.65 : 1);
    return pct < wide ? call() : giveUp();
  }

  const r = real();
  const betTo = (f, shoveEq) => raiseTo(la.currentBet + Math.max(pot + la.toCall, bb * 2) * f * (0.85 + roll() * 0.3), shoveEq);
  const free = r.lose < 0.1 && r.scoop > r.lose + 0.08;   // 적어도 반은 내 것 + 다 먹을 가망: 키워도 손해가 없다
  const good = r.eq > (heads ? 0.6 : Math.max(0.42, 1.5 / (others.length + 1)));
  const shove = heads ? 0.6 : 0.5;
  if (!facing) {
    if (r.eq > 0.8 && street < 5 && roll() < style.trap) return { type: 'check' };
    if ((good || free) && roll() < 0.5 + style.aggro * 0.5) return betTo(style.size * (r.eq > 0.78 ? 1.2 : 1), free ? 0.5 : shove) || { type: 'check' };
    if (street === 3 && others.length <= 2 && r.eq > 0.33 && roll() < style.cbet * 0.45) return betTo(style.size * 0.7, 2) || { type: 'check' };
    // 두 바닥이면 누군가는 맞기 쉬워서 빈손 블러핑은 보통 홀덤보다 드물게
    if (r.eq < 0.35 && roll() < (street > 3 ? style.barrel : style.bluff) * (heads ? 0.7 : 0.15)) return betTo(style.size, 2) || { type: 'check' };
    return { type: 'check' };
  }
  if (r.eq > (heads ? 0.7 : 0.58) || (free && r.eq > 0.55)) {
    if (street === 3 && roll() < style.trap * 0.6) return call();
    if (roll() < 0.35 + style.aggro * 0.5) return betTo(Math.max(0.6, style.size), free ? 0.5 : shove) || call();
  }
  if (heads && street < 5 && r.eq > 0.3 && r.eq < 0.5 && pay <= pot * 0.35 && roll() < style.bluff * 0.25) return betTo(0.8, 2) || priced(0.02);
  // 내가 이길 수 있는 몫이 늘 반쪽뿐이면 뒤에 더 낼 칩까지 생각해 조금 더 깐깐하게
  return priced(street < 5 && r.scoop < 0.12 && !free ? 0.05 : 0.02);
}

module.exports = { decideDouble, pickDiscard, share, pressure, topPct, Q };
