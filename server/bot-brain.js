'use strict';
// 홀덤 AI 「고수」 두뇌 — 바닥 카드가 깔린 뒤의 판단 (사장님 12/29 「난이도를 좀 올려야」)
//  1) 상대가 이번 판에 한 행동(올림 · 콜 · 체크 · 거는 크기)과 바닥 카드를 맞춰 보고, 들고 있을 만한 패마다 가능성을 매긴다
//  2) 그 패들을 상대로 이길 확률을 재고
//  3) 체크 · 콜 · 폴드 · 크기별 베팅 가운데 칩을 가장 많이 버는 쪽을 고른다 (성격은 그 위에 얹는다)
//  상대의 실제 패는 절대 보지 않는다 — hand.seats 의 hole 은 내 것만 읽는다.
const RV = Object.fromEntries([...'23456789TJQKA'].map((c, i) => [c, i]));
const SV = { s: 0, h: 1, d: 2, c: 3 };
const num = (c) => RV[c[0]] * 4 + SV[c[1]];
const CARD = Array.from({ length: 52 }, (_, i) => '23456789TJQKA'[i >> 2] + 'shdc'[i & 3]);

// ── 5~7장 점수를 숫자 하나로 (클수록 셈) ──
const cnt = new Uint8Array(13), sm = new Uint16Array(4), sc = new Uint8Array(4);
function straight(m) {
  for (let h = 12; h >= 4; h--) if (((m >> (h - 4)) & 31) === 31) return h + 1;
  return (m & 0x100f) === 0x100f ? 4 : 0;
}
function score(cards, n = cards.length) {
  cnt.fill(0); sm.fill(0); sc.fill(0);
  let mask = 0;
  for (let i = 0; i < n; i++) { const c = cards[i], r = c >> 2, s = c & 3; cnt[r]++; sm[s] |= 1 << r; sc[s]++; mask |= 1 << r; }
  let fl = -1;
  for (let s = 0; s < 4; s++) if (sc[s] >= 5) fl = s;
  if (fl >= 0) { const h = straight(sm[fl]); if (h) return 8e6 + h; }
  let q = -1, t = -1, t2 = -1, p = -1, p2 = -1;
  for (let r = 12; r >= 0; r--) {
    const k = cnt[r];
    if (k === 4) q = Math.max(q, r); else if (k === 3) { if (t < 0) t = r; else if (t2 < 0) t2 = r; } else if (k === 2) { if (p < 0) p = r; else if (p2 < 0) p2 = r; }
  }
  const tops = (m, k) => { let v = 0, g = 0; for (let r = 12; r >= 0 && g < k; r--) if (m & (1 << r)) { v = v * 13 + r; g++; } return v; };
  if (q >= 0) return 7e6 + q * 13 + tops(mask & ~(1 << q), 1);
  if (t >= 0 && (t2 >= 0 || p >= 0)) return 6e6 + t * 13 + Math.max(t2, p);
  if (fl >= 0) return 5e6 + tops(sm[fl], 5);
  const st = straight(mask);
  if (st) return 4e6 + st;
  if (t >= 0) return 3e6 + t * 169 + tops(mask & ~(1 << t), 2);
  if (p2 >= 0) return 2e6 + (p * 13 + p2) * 13 + tops(mask & ~(1 << p) & ~(1 << p2), 1);
  if (p >= 0) return 1e6 + p * 2197 + tops(mask & ~(1 << p), 3);
  return tops(mask, 5);
}

// ── 이 바닥에서 두 장이 얼마나 센가: 0(최하)~1(최고) + 좋아질 수 있는 패(드로우) ──
const COMBOS = [];
for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) COMBOS.push([a, b]);
const STR = new Map(); // 바닥 → { s: 세기, d: 드로우 0~2 } (판마다 되풀이해서 쓰니 잠깐 담아 둔다)
function strengths(board, once) {
  const key = board.join();
  let r = once ? null : STR.get(key); // once: 상상한 바닥 — 다시 안 쓰니 담아 두지 않는다
  if (r) return r;
  const n = board.length, dead = new Set(board), s = new Float32Array(1326).fill(-1), d = new Uint8Array(1326), raw = [];
  const buf = board.concat([0, 0]);
  const suits = [0, 0, 0, 0]; let bm = 0;
  for (const c of board) { suits[c & 3]++; bm |= 1 << (c >> 2); }
  for (let i = 0; i < 1326; i++) {
    const [a, b] = COMBOS[i];
    if (dead.has(a) || dead.has(b)) continue;
    buf[n] = a; buf[n + 1] = b;
    const v = score(buf);
    raw.push([v, i]);
    if (n < 5 && v < 4e6) {
      const fa = suits[a & 3] + 1 + ((a & 3) === (b & 3) ? 1 : 0), fb = suits[b & 3] + 1 + ((a & 3) === (b & 3) ? 1 : 0);
      let q = fa === 4 || fb === 4 ? 2 : 0;
      const m = bm | (1 << (a >> 2)) | (1 << (b >> 2));
      let outs = 0;
      for (let r2 = 0; r2 < 13; r2++) if (!(m & (1 << r2)) && straight(m | (1 << r2)) && straight(bm | (1 << r2)) !== straight(m | (1 << r2))) outs++;
      if (outs >= 2) q = 2; else if (outs === 1 && !q) q = 1;
      d[i] = q;
    }
  }
  raw.sort((x, y) => x[0] - y[0]);
  for (let i = 0; i < raw.length;) { let j = i; while (j < raw.length && raw[j][0] === raw[i][0]) j++; const v = (i + j) / 2 / raw.length; for (; i < j; i++) s[raw[i][1]] = v; }
  r = { s, d };
  if (once) return r;
  if (STR.size > 24) STR.delete(STR.keys().next().value);
  STR.set(key, r);
  return r;
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** 상대 성향 숫자 — 판 수가 적으면 보통 사람으로 본다 */
function readOf(stats, id) {
  const s = (stats && stats[id]) || { hands: 0, vpip: 0, raises: 0, allins: 0 };
  const vp = clamp((s.vpip + 0.28 * 12) / (s.hands + 12), 0.08, 0.95);            // 판에 들어오는 비율
  const ag = clamp((s.raises + s.allins + 0.3 * 12) / (s.hands + 12), 0.05, 1.5); // 한 판에 올리는 횟수
  const jam = clamp((s.allins + 0.03 * 12) / (s.hands + 12), 0.01, 1);
  return { vp, ag, jam, wild: clamp(ag / (vp + 0.1) / 0.8, 0.35, 2) };             // wild: 1 = 보통 · 크면 빈손으로도 거는 사람
}

/** 이 상대가 들고 있을 만한 패마다의 가능성 */
function weigh(hand, id, stats, pctOf, board, known) {
  const w = new Float32Array(1326);
  const R = readOf(stats, id);
  // 판 시작 전 행동
  let bet = hand.bb, raises = 0, kind = 'check', street = -1;
  const post = [[], [], []];
  let pot = 0; const put = {};
  for (const e of hand.log) {
    if (e.type === 'street') { street++; bet = 0; for (const k of Object.keys(put)) put[k] = 0; continue; }
    if (e.type === 'blind') { put[e.id] = (put[e.id] || 0) + e.amount; pot += e.amount; continue; }
    if (e.type === 'ante') { pot += e.amount; continue; }
    if (!['check', 'call', 'bet', 'raise', 'allin'].includes(e.type)) continue;
    const to = e.to || 0, up = to > bet, add = Math.max(0, to - (put[e.id] || 0));
    if (street < 0) {
      if (up) raises++;
      if (e.id === id) kind = up ? (e.type === 'allin' ? 'jam' : raises > 1 ? 'reraise' : 'raise') : e.type === 'check' ? (kind === 'check' ? 'check' : kind) : raises ? (kind === 'raise' ? 'raise' : 'call') : 'limp';
    } else if (e.id === id && street < 3) post[street].push(up ? { a: bet > 0 ? 'raise' : 'bet', f: (to - bet) / Math.max(1, pot + bet) } : { a: add > 0 ? 'call' : 'check', f: add / Math.max(1, pot) });
    if (up) bet = to;
    put[e.id] = to; pot += add;
  }
  const wide = kind === 'jam' ? 0.1 + R.jam * 1.5 : kind === 'reraise' ? 0.05 + R.ag * 0.12 : kind === 'raise' ? clamp(0.08 + R.ag * 0.4, 0.08, R.vp) : kind === 'call' ? R.vp * 0.9 : kind === 'limp' ? R.vp * 1.15 : 1.2;
  for (let i = 0; i < 1326; i++) {
    const [a, b] = COMBOS[i];
    if (known.has(a) || known.has(b)) continue;
    const p = pctOf[i];
    if (hand.bomb) { w[i] = 1; continue; } // 밤팟: 첫 베팅이 없어 어떤 패든 들고 있을 수 있음
    let v = 1 / (1 + Math.exp((p - wide) / 0.035)) + 0.01;
    if (kind === 'call' && p < 0.04) v *= 0.35;                                    // 아주 센 패면 되받아 올렸을 것
    if ((kind === 'limp' || kind === 'check') && p < 0.08) v *= 0.4;
    w[i] = v;
  }
  // 바닥 깔린 뒤 행동
  for (let st = 0; st < 3; st++) {
    if (!post[st].length || board.length < st + 3) continue;
    const { s, d } = strengths(board.slice(0, st + 3));
    for (const { a, f } of post[st]) for (let i = 0; i < 1326; i++) {
      if (!w[i]) continue;
      const x = s[i], dr = d[i]; let m = 1;
      if (a === 'bet') { const big = clamp(f, 0.2, 1.5); m = x > 0.82 ? 1 : x > 0.6 ? clamp(1.05 - big * 0.6, 0.2, 1) : dr === 2 ? 0.55 * R.wild : 0.24 * R.wild; } else if (a === 'raise') m = x > 0.9 ? 1 : x > 0.78 ? 0.4 * R.wild : dr === 2 ? 0.3 * R.wild : 0.07 * R.wild;
      else if (a === 'call') { const need = 0.3 + 0.35 * clamp(f, 0, 0.6) - (R.vp - 0.28) * 0.35; m = x > 0.93 ? 0.6 : x > need + 0.12 ? 1 : dr === 2 ? 0.95 : x > need ? 0.55 : dr ? 0.3 : 0.08; } else m = x > 0.85 ? 0.45 : x > 0.65 ? 0.8 : 1;
      w[i] *= Math.min(1, m);
    }
  }
  return w;
}

/** 가능성표에서 패를 뽑아 끝까지 깔아 본다 → 이길 확률 */
function equityW(me, board, ws, iters) {
  const cum = ws.map((w) => { const c = new Float64Array(1326); let t = 0; for (let i = 0; i < 1326; i++) { t += w[i]; c[i] = t; } return c; });
  if (cum.some((c) => !(c[1325] > 0))) return null;
  const used = new Uint8Array(52), mine = me.concat(board, [0, 0, 0, 0, 0]).slice(0, 7), opp = new Array(7);
  const bl = board.length; let win = 0, done = 0;
  for (let it = 0; it < iters; it++) {
    used.fill(0); for (const c of me) used[c] = 1; for (const c of board) used[c] = 1;
    const hs = []; let bad = false;
    for (const c of cum) {
      let k = 0, ok = false;
      while (k++ < 20) {
        const x = Math.random() * c[1325]; let lo = 0, hi = 1325;
        while (lo < hi) { const m = (lo + hi) >> 1; if (c[m] > x) hi = m; else lo = m + 1; }
        const [a, b] = COMBOS[lo];
        if (used[a] || used[b]) continue;
        used[a] = used[b] = 1; hs.push(lo); ok = true; break;
      }
      if (!ok) { bad = true; break; }
    }
    if (bad) continue;
    for (let k = bl; k < 5; k++) { let c; do c = (Math.random() * 52) | 0; while (used[c]); used[c] = 1; mine[2 + k] = c; }
    const v = score(mine); let ties = 1, lost = false;
    for (let k = 0; k < 5; k++) opp[k + 2] = mine[k + 2];
    for (const h of hs) { opp[0] = COMBOS[h][0]; opp[1] = COMBOS[h][1]; const o = score(opp); if (o > v) { lost = true; break; } if (o === v) ties++; }
    if (!lost) win += 1 / ties;
    done++;
  }
  return done ? win / done : null;
}

let PCTS = null;
/** 바닥 깔린 뒤의 판단 → { type, amount? } (못 정하면 null → 예전 판단으로) */
function decideAfter({ hand, id, la, style, stats, handPct, iters = 260, raw = false }) {
  if (!PCTS) PCTS = Float32Array.from(COMBOS, ([a, b]) => handPct([CARD[a], CARD[b]]));
  const me = hand.seatOf(id), mine = me.hole.map(num), board = hand.board.map(num);
  const others = hand.seats.filter((s) => !s.folded && s.id !== id);
  const known = new Set([...mine, ...board]);
  const near = others.slice().sort((a, b) => b.bet - a.bet).slice(0, 4);
  const ws = near.map((o) => weigh(hand, o.id, stats, PCTS, board, known));
  const eq = equityW(mine, board, ws, iters);
  if (eq == null) return null;
  const pot = hand.totalPot, call = Math.min(la.toCall, me.stack), river = board.length === 5, bb = hand.bb;
  const { s, d } = strengths(board);
  const idx = COMBOS.findIndex(([a, b]) => a === Math.min(...mine) && b === Math.max(...mine));
  const draw = d[idx], n = hand.seats.length;
  const order = (x) => (hand.indexOf(x) - hand.dealerIndex - 1 + n) % n;           // 딜러가 가장 늦게
  const last = others.every((o) => o.allIn || order(o.id) < order(id));
  const live = others.filter((o) => !o.allIn);
  const deep = clamp(me.stack / Math.max(1, pot), 0, 4) / 4;
  // 앞으로 남은 길이 있을 때: 늦게 행동하고 좋아질 수 있는 패일수록 이길 확률을 제대로 살린다
  const real = river ? 1 : clamp(1 - deep * ((last ? 0.02 : 0.12) + (eq < 0.5 ? 0.08 : 0)) + (draw === 2 ? 0.08 : 0), 0.7, 1.1);
  const opts = [];
  if (la.toCall > 0) {
    opts.push({ a: { type: 'fold' }, ev: 0 });
    const closing = me.stack <= call || !live.length;
    opts.push({ a: { type: 'call' }, ev: eq * (closing ? 1 : real) * (pot + call) - call + style.loose * (pot + call) * 0.8 });
  } else {
    const slow = style.trap * (eq > 0.85 && !river ? 0.35 : 0) * pot;
    opts.push({ a: { type: 'check' }, ev: eq * real * pot * (river ? 1 : 0.97) + slow });
  }
  if ((la.canBet || la.canRaise) && live.length) {
    const base = pot + la.toCall, z = style.size;
    const fr = la.toCall > 0 ? [Math.max(0.7, z)] : [...new Set([z, z * 0.6, Math.min(1.5, z * 1.5)])];
    const tos = fr.map((f) => la.currentBet + base * f * (0.92 + Math.random() * 0.16));
    if (la.canAllIn && me.stack <= base * (style.jam ? 3 : 1.6)) tos.push(la.maxTo);
    const seen = new Set();
    for (const raw of tos) {
      let to = clamp(Math.round(raw / bb) * bb, la.minTo, la.maxTo), all = false;
      if (to >= la.maxTo * 0.7) { to = la.maxTo; all = true; }
      if (seen.has(to)) continue; seen.add(to);
      // 이 크기에 상대가 접을 확률 · 안 접고 남는 패
      let foldAll = 1; const keep = [];
      near.forEach((o, k) => {
        const w = ws[k];
        if (o.allIn) { keep.push(w); foldAll = 0; return; }
        const pay = Math.min(to - o.bet, o.stack), f = pay / Math.max(1, pot + (to - la.myBet));  // 상대가 받아야 할 비율 (팟 오즈)
        const R = readOf(stats, o.id);
        const need = clamp(0.24 + f * 0.95 + (la.toCall > 0 ? 0.12 : 0) - (R.vp - 0.28) * 0.7, 0.1, 0.9);
        const c = new Float32Array(1326); let t = 0, g = 0;
        for (let i = 0; i < 1326; i++) if (w[i]) {
          t += w[i];
          const x = s[i], m = x > need + 0.08 ? 1 : x > need - 0.08 ? 0.5 : d[i] === 2 && f < 0.4 ? 0.85 : d[i] === 1 && f < 0.28 ? 0.35 : 0.06;
          c[i] = w[i] * m; g += c[i];
        }
        foldAll *= t ? 1 - g / t : 0; keep.push(c);
      });
      if (others.length > near.length) foldAll *= 0.2;
      const hu = keep.length === 1 ? keep : [keep.reduce((x, y) => (sum(x) > sum(y) ? x : y))];
      const eqC = equityW(mine, board, hu, Math.round(iters * 0.6));
      if (eqC == null) continue;
      const put = to - la.myBet, opp = Math.min(put - la.toCall, Math.max(...near.map((o) => o.stack + o.bet)) - la.currentBet);
      const paid = la.toCall + Math.max(0, opp);                                     // 실제로 걸리는 칩 (상대 칩까지만)
      const multi = 1 - 0.06 * (near.length - 1);
      const evC = eqC * multi * (all || river ? 1 : Math.min(1, real + 0.03)) * (pot + paid + Math.max(0, opp)) - paid;
      const back = all ? 0 : eqC > 0.8 ? 0 : 0.05 * paid;                             // 되받아 올림을 당할 위험
      const mood = (style.aggro - 0.6) * 0.16 + (eq < 0.4 ? (river ? style.barrel - 0.12 : style.bluff - 0.12) * 0.35 : 0) + (style.jam && all ? style.jam * 0.15 : 0);
      opts.push({ a: all ? { type: 'allin' } : { type: la.canBet ? 'bet' : 'raise', amount: to }, ev: foldAll * pot + (1 - foldAll) * evC - back + mood * pot });
    }
  }
  if (raw) return opts; // 하이롤러 두뇌(bot-deep)가 이어서 셈한다
  // 거의 비슷하면 섞어서 — 읽히지 않게
  const top = Math.max(...opts.map((o) => o.ev)), tol = 0.035 * pot;
  const near2 = opts.filter((o) => o.ev >= top - tol);
  return near2[(Math.random() * near2.length) | 0].a;
}
function sum(x) { let t = 0; for (let i = 0; i < x.length; i++) t += x[i]; return t; }

module.exports = { decideAfter, readOf, score, num, weigh, strengths, COMBOS };
