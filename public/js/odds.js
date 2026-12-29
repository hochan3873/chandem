// 홀덤 연습 테이블 「이길 확률 · 들어갈지 말지」 도우미 (사장님 12/10 요청: '확률 뜨는 거 · 들어가야 할지 말아야 할지 뜨는 거')
//  - 이길 확률: 내 패 + 깔린 카드는 그대로 두고, 남은 카드를 무작위로 수백~수천 번 깔아 본 뒤 내가 이긴 비율 (비기면 나눠서 셈)
//    상대 패는 모르니 '아무 패나 든 상대 N명' 기준 → 사람이 많을수록 숫자가 낮게 나옴 (튜토리얼에서 설명)
//  - 추천: 판 시작 전(프리플랍)은 1:1 승률표(PRE)로 → 같은 패엔 늘 같은 추천
//          카드가 깔린 뒤엔 이길 확률과 '콜에 드는 돈 ÷ 콜하고 난 뒤 팟'(팟 오즈)을 견줌
// 카드 글자: '9h' = 숫자(23456789TJQKA) + 무늬(s h d c)

const RANKS = '23456789TJQKA';
const SUITS = 'shdc';
export const cardInt = (c) => (typeof c === 'string' && c.length === 2 ? RANKS.indexOf(c[0]) * 4 + SUITS.indexOf(c[1]) : -1);

// ── 7장 점수 (클수록 셈): 족보 종류 << 20 | 높은 숫자들(4비트씩) ──
//  7장 이하에선 플러시와 포카드 · 풀하우스가 같이 나올 수 없어서 플러시부터 봐도 됨
const cnt = new Uint8Array(13);
const sCnt = new Uint8Array(4);
const sMask = new Uint16Array(4);
function straightTop(m) {
  const ext = (m << 1) | ((m >> 12) & 1); // 맨 아래 칸 = A 를 1 로 (A-2-3-4-5)
  for (let t = 12; t >= 3; t--) if (((ext >> (t - 3)) & 31) === 31) return t;
  return -1;
}
function kick(m, k) { let v = 0; for (let r = 12; r >= 0 && k > 0; r--) if (m & (1 << r)) { v = (v << 4) | r; k--; } return v; }
export function score7(c, n) {
  cnt.fill(0); sCnt.fill(0); sMask.fill(0);
  let mask = 0;
  for (let i = 0; i < n; i++) { const r = c[i] >> 2, s = c[i] & 3; cnt[r]++; sCnt[s]++; sMask[s] |= 1 << r; mask |= 1 << r; }
  for (let s = 0; s < 4; s++) {
    if (sCnt[s] < 5) continue;
    const sf = straightTop(sMask[s]);
    return sf >= 0 ? (8 << 20) | sf : (5 << 20) | kick(sMask[s], 5);
  }
  let q = -1, t1 = -1, t2 = -1, p1 = -1, p2 = -1;
  for (let r = 12; r >= 0; r--) {
    const k = cnt[r];
    if (k === 4) q = r;
    else if (k === 3) { if (t1 < 0) t1 = r; else if (t2 < 0) t2 = r; }
    else if (k === 2) { if (p1 < 0) p1 = r; else if (p2 < 0) p2 = r; }
  }
  if (q >= 0) return (7 << 20) | (q << 4) | kick(mask & ~(1 << q), 1);
  if (t1 >= 0 && (t2 >= 0 || p1 >= 0)) return (6 << 20) | (t1 << 4) | (t2 > p1 ? t2 : p1);
  const st = straightTop(mask);
  if (st >= 0) return (4 << 20) | st;
  if (t1 >= 0) return (3 << 20) | (t1 << 8) | kick(mask & ~(1 << t1), 2);
  if (p2 >= 0) return (2 << 20) | (p1 << 8) | (p2 << 4) | kick(mask & ~(1 << p1) & ~(1 << p2), 1);
  if (p1 >= 0) return (1 << 20) | (p1 << 12) | kick(mask & ~(1 << p1), 3);
  return kick(mask, 5);
}

// ── 이길 확률 (0~1) ── 같은 패 · 같은 바닥 · 같은 상대 수면 다시 셈하지 않음 (화면이 자주 다시 그려져도 가볍게 · 숫자가 안 흔들리게)
const deck = new Uint8Array(52);
const h7 = new Uint8Array(7);
const cache = new Map();
export function equity(hole, board = [], nOpp = 1, iters = 0) {
  nOpp = Math.max(1, Math.min(9, nOpp | 0));
  const key = `${hole.join('')}|${board.join('')}|${nOpp}|${iters}`;
  if (cache.has(key)) return cache.get(key);
  const hi = hole.map(cardInt), bi = board.map(cardInt);
  if (hi.length !== 2 || bi.length > 5 || hi.concat(bi).some((x) => x < 0)) return null;
  const used = new Uint8Array(52);
  for (const c of hi.concat(bi)) { if (used[c]) return null; used[c] = 1; }
  let dn = 0;
  for (let c = 0; c < 52; c++) if (!used[c]) deck[dn++] = c;
  const need = 5 - bi.length + 2 * nOpp;
  if (need > dn) return null;
  // 폰에서도 한 번에 수 ms: 상대가 많으면 한 번 깔 때 셈이 많으니 횟수를 줄임 (오차 ±2% 안팎)
  const N = iters || Math.max(600, Math.min(2500, Math.round(10000 / (nOpp + 1))));
  for (let i = 0; i < bi.length; i++) h7[2 + i] = bi[i];
  let win = 0;
  for (let it = 0; it < N; it++) {
    for (let i = 0; i < need; i++) { const j = i + ((Math.random() * (dn - i)) | 0); const t = deck[i]; deck[i] = deck[j]; deck[j] = t; }
    let d = 0;
    for (let i = bi.length; i < 5; i++) h7[2 + i] = deck[d++];
    h7[0] = hi[0]; h7[1] = hi[1];
    const my = score7(h7, 7);
    let tie = 0, lost = false;
    for (let o = 0; o < nOpp; o++) {
      h7[0] = deck[d++]; h7[1] = deck[d++];
      const s = score7(h7, 7);
      if (s > my) { lost = true; break; }
      if (s === my) tie++;
    }
    if (!lost) win += 1 / (tie + 1);
  }
  const eq = win / N;
  if (cache.size >= 60) cache.delete(cache.keys().next().value);
  cache.set(key, eq);
  return eq;
}

// ── 판 시작 전 패 세기: 아무 패나 든 상대 1명과 끝까지 갔을 때 이길 확률(%) ──
//  13×13 칸: 줄 = 높은 숫자(A→2) · 칸 = 낮은 숫자 · 오른쪽 위 = 같은 무늬(s) · 왼쪽 아래 = 다른 무늬(o) · 가운데 줄 = 같은 숫자 두 장
//  숫자 3자리 = 확률 × 10 (한 번 계산해 넣은 값 · 패마다 30만 번)
const PRE = '851671662654646627619609598599591583572654823634625619600583575566558551540531645615800603596577561543537527519509501635607581773576557540523506499490484475628598572552750539524508490472464457448608578553532516720507491475457438432425599559535514498480691480463445429408402589552518497479462451663455438420401382576543508479460445432422632431414394377578535501469443427414404399604415397379567522492462435407394387382384569387370559513482453425400374365361363353536360550506473444419390368347341343334323504';
function preIdx(hole) {
  const a = RANKS.indexOf(hole[0][0]), b = RANKS.indexOf(hole[1][0]);
  const hiR = Math.max(a, b), loR = Math.min(a, b);
  return hole[0][1] === hole[1][1] && a !== b ? (12 - hiR) * 13 + (12 - loR) : (12 - loR) * 13 + (12 - hiR);
}
export function preHU(hole) {
  const i = preIdx(hole);
  return PRE.length >= 507 ? Number(PRE.substr(i * 3, 3)) / 10 : null;
}
export function handKey(hole) {
  const a = RANKS.indexOf(hole[0][0]), b = RANKS.indexOf(hole[1][0]);
  const x = RANKS[Math.max(a, b)], y = RANKS[Math.min(a, b)];
  return a === b ? x + y : x + y + (hole[0][1] === hole[1][1] ? 's' : 'o');
}
// 누가 봐도 센 패: 같은 숫자 10 이상 · AK · AQ 같은 무늬 → 늘 '올려 봐요'
function premium(hole) {
  const k = handKey(hole);
  return /^(AA|KK|QQ|JJ|TT|AK[so]|AQs)$/.test(k);
}

// ── 추천 ──
//  hole 내 패 2장 · board 깔린 카드 · nOpp 아직 판에 남은 상대 수 · toCall 콜에 드는 돈 · pot 지금 팟(이번 라운드 베팅 포함) · bb 빅 블라인드
//  canRaise 레이즈(베팅)할 수 있나 · currentBet 이번 라운드에서 가장 크게 건 금액
//  → { pct: 이길 확률(%), tip: 추천 글, tone: good · meh · bad · free, why: 까닭 한 줄, amount: 걸 만한 금액(베팅 · 레이즈를 권할 때만), need: 콜에 필요한 확률(%) }
export function advise({ hole, board = [], nOpp = 1, toCall = 0, pot = 0, bb = 1, canRaise = true, currentBet = 0 }) {
  const eq = equity(hole, board, nOpp);
  if (eq == null) return null;
  const pct = Math.max(1, Math.min(99, Math.round(eq * 100)));
  const up = (word) => (canRaise ? `${word}해 봐요` : toCall > 0 ? '콜해요' : '체크해요');
  let tip, tone, why = '', amount = 0, need100 = null;
  if (!board.length) {
    const heq = preHU(hole) ?? eq * 100;
    const m = nOpp + 1; // 나 포함 판에 남은 사람
    let go = m <= 3 ? 55 : m <= 6 ? 60 : 63;
    let mid = m <= 3 ? 48 : m <= 6 ? 54 : 57;
    if (toCall > 3 * bb) { go += 5; mid += 5; } // 누가 크게 올렸으면 더 센 패만
    const top = premium(hole);
    if (toCall > 0) {
      if (top || heq >= go + 12) { tip = `아주 좋아요 · ${up('레이즈')}`; tone = 'good'; why = '아주 센 시작 패예요'; amount = 3 * Math.max(currentBet, bb); }
      else if (heq >= go) { tip = '좋아요 · 콜해요'; tone = 'good'; why = '평균보다 센 시작 패예요'; }
      else if (heq >= mid) { tip = toCall <= 2 * bb ? '애매해요 · 싸니까 콜해 봐요' : '애매해요 · 접어도 돼요'; tone = 'meh'; why = '평균쯤 되는 시작 패예요'; }
      else { tip = '약해요 · 폴드해요'; tone = 'bad'; why = '평균보다 약한 시작 패예요'; }
    } else if (top || heq >= go + 6) { tip = `좋아요 · ${up('레이즈')}`; tone = 'good'; why = '센 시작 패예요'; amount = 3 * Math.max(currentBet, bb); }
    else { tip = '공짜예요 · 체크해요'; tone = 'free'; why = '칩을 안 내고 바닥 카드를 봐요'; }
  } else {
    const need = toCall > 0 ? toCall / (pot + toCall) : 0; // 이만큼은 이겨야 콜이 손해가 아님
    const strong = 2 / (nOpp + 2);
    if (toCall > 0) {
      need100 = Math.round(need * 100);
      why = `콜에 필요한 확률은 ${need100}%${eq >= need + 0.05 ? '' : eq >= need ? ' · 여유가 없어요' : ' · 모자라요'}`;
    }
    if (toCall > 0) {
      // 상대가 베팅했으면 그 사람 패는 '아무 패'보다 세다 → 레이즈 추천은 확실히 앞설 때만 (+0.15)
      if (eq >= need + 0.3 && eq >= strong + 0.15) { tip = `아주 좋아요 · ${up('레이즈')}`; tone = 'good'; amount = 3 * currentBet; }
      else if (eq >= need + 0.2) { tip = '좋아요 · 콜해요'; tone = 'good'; }
      else if (eq >= need + 0.05) { tip = '애매해요 · 콜은 괜찮아요'; tone = 'meh'; }
      else { tip = '약해요 · 폴드해요'; tone = 'bad'; }
    } else if (eq >= strong) { tip = `좋아요 · ${up('베팅')}`; tone = 'good'; why = `상대 ${nOpp}명보다 앞서는 편이에요`; amount = pot * (eq >= strong + 0.15 ? 2 / 3 : 1 / 2); }
    else { tip = '공짜예요 · 체크해요'; tone = 'free'; why = '칩을 안 내고 다음 카드를 봐요'; }
  }
  return { pct, tip, tone, why, amount: canRaise && amount ? Math.max(bb, Math.round(amount)) : 0, need: need100 };
}

/** 판 시작 전 추천을 자리 · 남은 칩(BB) 표의 답(preflop.js)으로 바꿔 끼운다 · 확률은 그대로 */
export function withSpot(od, a, { toCall = 0, canRaise = true, bb = 1 } = {}) {
  const spot = `${a.pos} · ${a.S >= 10 ? Math.round(a.S) : Math.round(a.S * 10) / 10}BB`;
  let act = a.act;
  if (!canRaise && (act === 'raise' || act === 'allin')) act = toCall > 0 ? 'call' : 'check';
  if (act === 'fold' && toCall <= 0) act = 'check';
  const [tip, tone] = { allin: ['올인해 봐요', 'good'], raise: ['레이즈해 봐요', 'good'], call: ['콜해요', 'good'], check: ['공짜예요 · 체크해요', 'free'], fold: ['폴드해요', 'bad'] }[act];
  return { ...od, tip, tone, why: String(a.why || '').replace(/^(\d+BB · )?/, '').replace(a.pos + '에선 ', ''), need: null, amount: act === 'raise' ? Math.max(bb, Math.round(a.to)) : 0, allin: act === 'allin', best: act, spot, after: a.after, S: a.S };
}

// ── 판이 끝난 뒤 한마디 (초보 테이블 · AI 상대) ──
//  list = 이번 판에서 내가 한 결정들 [{ act: fold·check·call·bet·raise·allin, tone, pct, need, canCheck, canRaise, street: 깔린 카드 수 }]
//  이기고 진 결과가 아니라 결정이 좋았는지로 말한다. 고칠 점이 있으면 그것 하나, 없으면 잘한 점 하나 → { good, text } | null
export function review(list = []) {
  const push = (d) => d.act === 'bet' || d.act === 'raise' || d.act === 'allin';
  const at = (d) => (d.street >= 5 ? '리버에서' : d.street === 4 ? '턴에서' : d.street === 3 ? '플랍에서' : '처음에');
  const bad = (f, text) => { const d = list.find(f); return d ? { good: false, text: text(d) } : null; };
  const good = (f, text) => { const d = list.slice().reverse().find(f); return d ? { good: true, text: text(d) } : null; };
  const sp = (d) => d.spot && d.street === 0; // 자리 · 칩 표로 추천한 결정은 확률 말고 자리로 말한다
  const W = { allin: '올인', raise: '레이즈', call: '콜' };
  return bad((d) => sp(d) && d.tone === 'bad' && d.act !== 'fold', (d) => `${d.spot}에선 접는 패였어요. 다음엔 접고 기다려요`)
    || bad((d) => sp(d) && W[d.best] && d.act === 'fold' && !d.canCheck, (d) => `${d.spot}에선 ${W[d.best]}할 만한 패였어요. 접기엔 아까웠어요`)
    || bad((d) => sp(d) && (d.best === 'allin' || d.best === 'raise') && (d.act === 'call' || d.act === 'check'), (d) => `${d.spot}에선 ${W[d.best]}하면 더 좋은 패였어요. 상대가 접어서 바로 이길 수도 있어요`)
    || bad((d) => d.act === 'fold' && d.canCheck, (d) => `${at(d)} 공짜로 볼 수 있었어요. 그럴 땐 폴드 대신 체크해요`)
    || bad((d) => d.tone === 'bad' && push(d), (d) => `${at(d)} 이길 확률이 약 ${d.pct}%인데 크게 걸었어요. 약한 패는 접는 편이 좋아요`)
    || bad((d) => d.tone === 'bad' && d.act === 'call', (d) => (d.need != null ? `${at(d)} 이길 확률 약 ${d.pct}%, 콜에 필요한 확률 ${d.need}%였어요. 접는 편이 좋아요` : `${at(d)} 약한 패로 따라갔어요. 접고 다음 판을 기다려요`))
    || bad((d) => d.tone === 'good' && d.act === 'fold', (d) => `${at(d)} 접기엔 아까운 패였어요 (이길 확률 약 ${d.pct}%)`)
    || bad((d) => d.tone === 'good' && d.act === 'check' && d.canRaise, (d) => `${at(d)} 앞서는 패였어요 (약 ${d.pct}%). 그럴 땐 걸어서 팟을 키워요`)
    || good((d) => sp(d) && (d.best === 'allin' || d.best === 'raise') && push(d), (d) => `${d.spot}에서 ${W[d.best]}할 패를 잘 골랐어요`)
    || good((d) => d.tone === 'good' && push(d), (d) => `${at(d)} 좋은 패로 잘 걸었어요 (이길 확률 약 ${d.pct}%)`)
    || good((d) => d.tone === 'bad' && d.act === 'fold', () => '약한 패를 잘 접었어요. 칩을 아끼는 게 실력이에요')
    || good((d) => d.tone === 'good' && d.act === 'call', (d) => `${at(d)} 좋은 패로 잘 따라갔어요 (이길 확률 약 ${d.pct}%)`)
    || good((d) => d.tone === 'free' && d.act === 'check', (d) => `${at(d)} 칩을 안 쓰고 잘 넘겼어요`);
}
