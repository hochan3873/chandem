'use strict';
// 더블 보드 홀덤: 내 카드 3장 · 바닥 두 줄(위/아래). 위 보드 승자가 팟 절반, 아래 보드 승자가 나머지 절반 (둘 다 이기면 전부)
//  pine  파인애플        : 첫 베팅 전에 한 장 버리고 2장으로
//  crazy 크레이지 파인애플: 플랍 베팅까지 3장을 들고, 턴이 깔리기 전에 한 장 버림
//  super 슈퍼 홀덤       : 안 버리고 3장을 끝까지
//  two   (밤팟 두 줄)    : 카드는 보통 홀덤처럼 2장 · 바닥만 두 줄 — 방 설정에는 없고 밤팟에서만 씀
const { Hand, IllegalAction } = require('../engine/hand');
const { bestHand, compareScore, rankValue } = require('../engine/cards');
const { distribute } = require('../engine/pots');

const DBL_NAMES = { pine: '파인애플', crazy: '크레이지 파인애플', super: '슈퍼 홀덤' };
const DISCARD_MS = 25 * 1000; // 버릴 카드 고르는 시간

/** 두 장 시작 패의 대략적인 세기 (자동으로 버릴 때만 씀) */
function pairValue(a, b) {
  const hi = Math.max(rankValue(a), rankValue(b));
  const lo = Math.min(rankValue(a), rankValue(b));
  if (hi === lo) return 40 + hi * 3;
  const gap = hi - lo;
  return hi * 2 + lo + (a[1] === b[1] ? 5 : 0) + (gap <= 1 ? 4 : gap <= 2 ? 2 : gap <= 4 ? 0 : -2);
}

class DoubleHand extends Hand {
  constructor(opts) {
    super({ ...opts, dbl: DBL_NAMES[opts.dbl] || opts.dbl === 'two' ? opts.dbl : 'super' });
  }

  get phase() { return this.discarding && !this.finished ? 'discard' : null; }
  get phaseMs() { return DISCARD_MS; }
  phasePending() { return this.discarding ? this.seats.filter((s) => !s.folded && !s.out).map((s) => s.id) : []; }

  startBetting() {
    if (this.dbl === 'pine') { this.openDiscard(); return; }
    super.startBetting();
  }

  openDiscard() {
    this.toAct = -1;
    this.discarding = true;
    this.discardAt = this.stage;
    if (this.stage !== 'preflop') {
      // 플랍 베팅이 끝난 뒤: 건 칩을 팟으로 모으고 고르기 시작
      for (const s of this.seats) { s.bet = 0; if (!s.folded && !s.allIn) s.lastAction = null; }
      this.currentBet = 0;
    }
  }

  dropCard(s, i, auto) {
    s.out = s.hole[i];
    s.hole = s.hole.filter((_, k) => k !== i);
    this.pushLog({ type: 'discard', id: s.id, ...(auto ? { auto: true } : {}) }); // 무엇을 버렸는지는 기록에 남기지 않는다 (기록은 모두가 봄)
  }

  phaseAct(id, action) {
    const s = this.seatOf(id);
    if (!this.discarding || this.finished) throw new IllegalAction('지금은 버리는 시간이 아니에요');
    if (!s || s.folded) throw new IllegalAction('지금은 할 수 없어요');
    if (action.type !== 'discard') throw new IllegalAction('먼저 버릴 카드를 한 장 골라 주세요');
    if (s.out) throw new IllegalAction('이미 버렸어요');
    const i = typeof action.index === 'number' ? action.index : NaN;
    if (![0, 1, 2].includes(i)) throw new IllegalAction('세 장 중 하나를 골라 주세요');
    this.dropCard(s, i, false);
    this.afterPhase();
  }

  /** 시간이 지났거나 자리에 없을 때 버릴 카드: 지금 두 보드에서 가장 세게 남는 쪽 */
  worstIndex(s) {
    let best = null;
    for (let i = 0; i < 3; i++) {
      const keep = s.hole.filter((_, k) => k !== i);
      const o = { i, pre: pairValue(keep[0], keep[1]), up: null, low: null, wins: 0 };
      if (this.board.length >= 3) {
        o.up = bestHand(keep.concat(this.board)).score;
        o.low = bestHand(keep.concat(this.board2)).score;
      }
      if (best) {
        const d = o.up ? compareScore(o.up, best.up) + compareScore(o.low, best.low) : 0;
        const cat = o.up ? (o.up.category + o.low.category) - (best.up.category + best.low.category) : 0;
        if (cat > 0 || (cat === 0 && (d > 0 || (d === 0 && o.pre > best.pre)))) best = o;
      } else best = o;
    }
    return best.i;
  }
  autoDiscard(id) {
    const s = this.seatOf(id);
    if (!this.discarding || !s || s.folded || s.out) return;
    this.dropCard(s, this.worstIndex(s), true);
    this.afterPhase();
  }
  autoPhase() { for (const id of this.phasePending()) this.autoDiscard(id); }

  afterPhase() {
    if (!this.discarding || this.phasePending().length) return;
    this.discarding = false;
    this.discarded = true;
    if (this.discardAt === 'preflop') { super.startBetting(); return; }
    if (this.canActCount <= 1) { this.runout(); return; }
    this.nextStage();
    this.moveToNext(this.dealerIndex);
  }

  /** 버리는 시간에 나간 사람 */
  forceFold(id) {
    if (!this.phase) { super.forceFold(id); return; }
    const s = this.seatOf(id);
    if (!s || s.folded) return;
    s.folded = true; s.lastAction = 'fold';
    this.pushLog({ type: 'fold', id: s.id, amount: 0, forced: true });
    if (this.live.length === 1) { this.discarding = false; this.finishByFold(); } else this.afterPhase();
  }

  runout() {
    this.runoutFrom = this.board.length;
    while (this.stage !== 'river') this.nextStage();
    this.showdown();
  }

  endStreet() {
    if (this.dbl !== 'crazy' || this.discarded || this.finished || this.live.length === 1) { super.endStreet(); return; }
    if (this.stage === 'preflop') {
      this.nextStage();
      if (this.canActCount <= 1) this.openDiscard(); // 모두 올인: 플랍을 보고 버린 뒤 나머지를 깐다
      else this.moveToNext(this.dealerIndex);
    } else this.openDiscard();
  }

  showdown() {
    this.stage = 'showdown';
    this.returnUncalled();
    const hands = {};
    for (const s of this.live) {
      const a = bestHand(s.hole.concat(this.board));
      const b = bestHand(s.hole.concat(this.board2));
      hands[s.id] = {
        hole: s.hole.slice(),
        best: a.cards, name: a.name, category: a.score.category, score: a.score,
        best2: b.cards, name2: b.name, category2: b.score.category, score2: b.score,
      };
    }
    const order = this.orderFromButton();
    const payouts = {};
    const potResults = [];
    for (const pot of this.pots()) {
      const low = pot.eligible.length > 1 ? Math.floor(pot.amount / 2) : 0; // 홀수로 남는 1칩은 위 보드
      const parts = low || pot.eligible.length > 1 ? [[pot.amount - low, 'score', 1], [low, 'score2', 2]] : [[pot.amount, 'score', 0]];
      for (const [amount, key, board] of parts) {
        const r = distribute([{ amount, eligible: pot.eligible }], (id) => hands[id][key], compareScore, order);
        for (const [id, v] of Object.entries(r.payouts)) payouts[id] = (payouts[id] || 0) + v;
        potResults.push({ ...r.potResults[0], ...(board ? { board } : {}) });
      }
    }
    const of = (n) => [...new Set(potResults.filter((p) => p.board === n).flatMap((p) => p.winners))];
    const sides = [of(1), of(2)];
    const winners = [...new Set(sides.flat())];
    this.settle(payouts, { type: 'showdown', winners: winners.length ? winners : potResults[0].winners, potResults, hands, sides });
  }

  static fromJSON(obj) { return Object.assign(Object.create(DoubleHand.prototype), obj); }
}

module.exports = { DoubleHand, DBL_NAMES };
