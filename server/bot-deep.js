'use strict';
// 홀덤 AI 「하이롤러」 두뇌 — 끝까지 내다보기 (사장님 12/30 「하이롤러는 더 어렵게」)
//  1) 고수 두뇌(bot-brain)처럼 상대가 한 행동으로 들고 있을 만한 패를 짐작하고
//  2) 앞으로 깔릴 카드를 여러 벌 상상해 놓고
//  3) 체크 · 콜 · 크기별 베팅마다 그 판을 끝까지 수백 번 머릿속으로 쳐 본 뒤, 칩이 가장 많이 남는 쪽을 고른다
//  상대의 실제 패와 남은 카드는 절대 보지 않는다 — hand.seats 의 hole 은 내 것만 읽고 hand.deck 은 읽지 않는다.
const { decideAfter, strengths, weigh, readOf, num, COMBOS } = require('./bot-brain');
const CARD = Array.from({ length: 52 }, (_, i) => '23456789TJQKA'[i >> 2] + 'shdc'[i & 3]);
const IDX = new Int16Array(52 * 52);
COMBOS.forEach(([a, b], i) => { IDX[a * 52 + b] = IDX[b * 52 + a] = i; });
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ME = { vp: 0.28, wild: 1 };
let PCTS = null;
const CFG = { w: 1, iters: 600, tol: 0.02, rolls: 420, ms: 220 }; // w 내다보기 비중 · ms 한 번에 생각하는 시간의 끝 (무료 서버가 멈칫하지 않게)

function decideDeep({ hand, id, la, style, stats, handPct, runs = { 3: 14, 4: 20, 5: 1 } }) {
  if (!PCTS) PCTS = Float32Array.from(COMBOS, ([a, b]) => handPct([CARD[a], CARD[b]]));
  const me = hand.seatOf(id), mine = me.hole.map(num), board = hand.board.map(num), bb = hand.bb;
  const t0 = performance.now(), late = () => performance.now() - t0 > CFG.ms;
  const opts = decideAfter({ hand, id, la, style, stats, handPct, iters: CFG.iters, raw: true });
  if (!opts) return null;
  const pick = () => { const top = Math.max(...opts.map((o) => o.ev)), ok = opts.filter((o) => o.ev >= top - CFG.tol * hand.totalPot); return ok[(Math.random() * ok.length) | 0].a; };
  if (!CFG.w || opts.length < 2) return pick();
  const n = hand.seats.length, order = (x) => (hand.indexOf(x) - hand.dealerIndex - 1 + n) % n;
  const others = hand.seats.filter((s) => !s.folded && s.id !== id);
  if (!others.length) return null;
  const near = others.slice().sort((a, b) => b.contributed - a.contributed).slice(0, 3);
  const known = new Set([...mine, ...board]);
  // 자리 순서대로: 나 + 상대 (최대 셋)
  const P = [me, ...near].sort((a, b) => order(a.id) - order(b.id)), k = P.length, mi = P.indexOf(me);
  const R = P.map((p) => (p === me ? ME : readOf(stats, p.id)));
  const cum = P.map((p) => {
    if (p === me) return null;
    const w = weigh(hand, p.id, stats, PCTS, board, known), c = new Float64Array(1326);
    let t = 0; for (let i = 0; i < 1326; i++) { t += w[i]; c[i] = t; }
    return c;
  });
  if (cum.some((c) => c && !(c[1325] > 0))) return null;
  const myIdx = IDX[mine[0] * 52 + mine[1]], st0 = board.length;

  // 앞으로 깔릴 카드 여러 벌 — 길마다 그 바닥에서의 패 세기를 미리 재 둔다 (승부도 이 세기로 바로 비교)
  const cur = strengths(board), paths = [];
  for (let i = 0; i < runs[st0]; i++) {
    const b = board.slice(), path = [cur], add = [];
    while (b.length < 5) {
      const c = (Math.random() * 52) | 0;
      if (known.has(c) || add.includes(c)) continue;
      b.push(c); add.push(c); path.push(strengths(b, true));
    }
    paths.push({ path, add });
    if (paths.length >= 5 && late()) break;
  }
  // 상상 한 번 = 길 하나 + 상대마다 패 하나 (모든 선택지를 같은 상상으로 비교한다)
  const deals = [];
  for (let it = 0; it < CFG.rolls; it++) {
    const pa = paths[it % paths.length], h = new Array(k); let ok = true;
    const used = pa.add.slice();
    for (let j = 0; j < k && ok; j++) {
      if (j === mi) { h[j] = myIdx; continue; }
      const c = cum[j]; let t = 0;
      for (; t < 15; t++) {
        const x = Math.random() * c[1325]; let lo = 0, hi = 1325;
        while (lo < hi) { const m = (lo + hi) >> 1; if (c[m] > x) hi = m; else lo = m + 1; }
        const [a, b] = COMBOS[lo];
        if (used.includes(a) || used.includes(b)) continue;
        used.push(a, b); h[j] = lo; break;
      }
      if (t === 15) ok = false;
    }
    if (ok) deals.push({ path: pa.path, h });
  }
  if (deals.length < 40) return null;

  const pot0 = hand.totalPot, dead = pot0 - P.reduce((s, p) => s + p.contributed, 0);
  const S = new Float64Array(k), B = new Float64Array(k), C = new Float64Array(k), out = new Uint8Array(k), need = new Uint8Array(k);

  /** 내가 to 까지 올렸을 때(또는 콜 · 체크) 이 상상에서 내 칩이 얼마나 늘고 주나 */
  function play(deal, kind, to0) {
    let level = hand.currentBet, pot = pot0, raises = 0, alive = k, agg = -1;
    for (let j = 0; j < k; j++) { const p = P[j]; S[j] = p.stack; B[j] = p.bet; C[j] = p.contributed; out[j] = 0; need[j] = !p.allIn && (!p.acted || p.bet < level) ? 1 : 0; }
    const pay = (j, to) => { const a = Math.min(S[j], to - B[j]); S[j] -= a; B[j] += a; C[j] += a; pot += a; };
    const up = (j, to) => { pay(j, to); if (B[j] > level) { level = B[j]; agg = j; raises++; for (let q = 0; q < k; q++) if (q !== j && !out[q] && S[q] > 0) need[q] = 1; } };
    need[mi] = 0;
    if (kind === 'raise') up(mi, to0); else if (kind === 'call') pay(mi, level);
    let start = mi + 1;
    for (let st = st0; st <= 5; st++) {
      const { s, d } = deal.path[st - st0];
      if (st > st0) {
        level = 0; raises = 0; start = 0; let can = 0;
        for (let j = 0; j < k; j++) { B[j] = 0; if (!out[j] && S[j] > 0) can++; }
        for (let j = 0; j < k; j++) need[j] = can > 1 && !out[j] && S[j] > 0 ? 1 : 0;
      }
      for (let g = 0, j = start % k; g < 24; g++, j = (j + 1) % k) {
        if (!need[j] || out[j]) { let any = false; for (let q = 0; q < k; q++) if (need[q] && !out[q]) any = true; if (!any) break; continue; }
        need[j] = 0;
        const x = s[deal.h[j]], dr = d[deal.h[j]], r = R[j], call = Math.min(level - B[j], S[j]), z = Math.random();
        let foe = 0; for (let q = 0; q < k; q++) if (q !== j && !out[q] && S[q] > 0) foe++;
        if (call > 0) {
          const f = call / Math.max(1, pot);
          const nd = clamp(0.24 + f * 0.95 + (raises > 1 ? 0.12 : 0) - (r.vp - 0.28) * 0.7 + (alive > 2 ? 0.05 : 0), 0.1, 0.92);
          if (raises < 3 && foe && S[j] > call && (x > 0.93 ? z < 0.55 : dr === 2 && z < 0.1 * r.wild)) { const t = level + (pot + call) * 0.8; up(j, t > (B[j] + S[j]) * 0.65 ? B[j] + S[j] : t); continue; }
          const c = x > nd + 0.08 ? 1 : x > nd - 0.08 ? 0.5 : dr === 2 && f < 0.4 ? 0.85 : dr === 1 && f < 0.28 ? 0.35 : 0.06;
          if (z < c) pay(j, level); else { out[j] = 1; alive--; if (j === mi) return C[mi] - me.contributed > 0 ? me.contributed - C[mi] : 0; if (alive === 1) return pot - (C[mi] - me.contributed); }
        } else if (foe) {
          const wasAgg = agg === j ? 0.12 : 0;
          const c = x > 0.85 ? 0.7 : x > 0.66 ? 0.38 + wasAgg : dr === 2 ? (0.35 + wasAgg) * r.wild : x < 0.4 ? (alive > 2 ? 0.06 : 0.16 + wasAgg) * r.wild : 0.1;
          if (z < c) { const t = pot * (x > 0.85 ? 0.75 : 0.6); up(j, t > S[j] * 0.65 ? S[j] : Math.max(bb, t)); }
        }
      }
    }
    // 승부: 나를 이긴 사람이 건 만큼은 잃고, 그 위의 칩만 돌려받는다 (곁 팟)
    const s = deal.path[deal.path.length - 1].s, v = s[myIdx];
    let M = 0, ties = 1;
    for (let j = 0; j < k; j++) if (j !== mi && !out[j]) { const o = s[deal.h[j]]; if (o > v) M = Math.max(M, C[j]); else if (o === v) ties++; }
    let win = M ? 0 : dead;
    for (let j = 0; j < k; j++) { const c = Math.min(C[j], C[mi]); if (c > M) win += c - M; }
    return win / ties - (C[mi] - me.contributed);
  }
  // 상상마다 모든 선택지를 나란히 쳐 본다 → 시간이 모자라 중간에 멈춰도 공평하게 비교된다
  const go = opts.filter((o) => o.a.type !== 'fold').map((o) => ({ o, t: 0, kind: o.a.type === 'check' || o.a.type === 'call' ? o.a.type : 'raise', to: o.a.type === 'allin' ? la.maxTo : o.a.amount }));
  let n2 = 0;
  for (const d of deals) { for (const g of go) g.t += play(d, g.kind, g.to); if (++n2 >= 60 && n2 % 20 === 0 && late()) break; }
  for (const g of go) g.o.ev += CFG.w * (g.t / n2 - g.o.ev);
  return pick();
}
module.exports = { decideDeep, CFG };
