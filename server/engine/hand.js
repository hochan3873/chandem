'use strict';
const { newDeck, shuffle, bestHand, compareScore } = require('./cards');
const { buildPots, distribute } = require('./pots');

const STAGE_NAMES = { preflop: '프리플랍', flop: '플랍', turn: '턴', river: '리버', showdown: '쇼다운' };

class IllegalAction extends Error {}

/**
 * 한 판(핸드)의 진행을 담당하는 순수 로직. 타이머·네트워크는 모른다.
 * players: [{ id, stack }] — 자리 순서(시계방향)
 * dealerIndex: players 배열 안에서 딜러 버튼 위치
 */
class Hand {
  constructor({ players, dealerIndex, sb, bb, deck, ante = 0, posts = [], dbl = '', bomb = 0 }) {
    if (players.length < 2) throw new Error('최소 2명이 필요합니다');
    this.sb = sb;
    this.bb = bb;
    this.dealerIndex = dealerIndex;
    this.deck = deck ? deck.slice() : shuffle(newDeck());
    this.board = [];
    if (dbl) { this.dbl = dbl; this.board2 = []; } // 더블 보드 (games/double.js)
    this.stage = 'preflop';
    this.log = [];
    this.result = null;
    this.finished = false;
    this.seats = players.map((p) => ({
      id: p.id,
      startStack: p.stack,
      stack: p.stack,
      hole: [],
      bet: 0,
      contributed: 0,
      folded: false,
      allIn: false,
      acted: false,
      lastActedLevel: 0,
      lastAction: null,
    }));

    const n = this.seats.length;
    if (n === 2) {
      this.sbIndex = dealerIndex;
      this.bbIndex = (dealerIndex + 1) % n;
    } else {
      this.sbIndex = (dealerIndex + 1) % n;
      this.bbIndex = (dealerIndex + 2) % n;
    }

    // 홀카드 2장씩 (더블 보드는 3장 · 밤팟 두 줄 'two' 는 2장): 스몰 블라인드부터 시계방향
    for (let r = 0; r < (dbl && dbl !== 'two' ? 3 : 2); r++) {
      for (let k = 0; k < n; k++) this.seats[(this.sbIndex + k) % n].hole.push(this.draw());
    }

    this.currentBet = 0;
    this.minRaise = bb;
    this.dead = 0; // 앤티처럼 팟에만 들어가는 칩 (누구의 베팅도 아님)
    if (bomb > 0) {
      // 밤팟: 블라인드 · 앤티 없이 모두 같은 칩을 내고, 첫 베팅 없이 바로 플랍으로
      this.bomb = bomb;
      for (let k = 0; k < n; k++) this.post((this.sbIndex + k) % n, bomb, '밤팟');
      this.currentBet = bomb;
      this.toAct = -1;
      this.startBetting();
      return;
    }
    this.post(this.sbIndex, sb, '스몰 블라인드');
    this.post(this.bbIndex, bb, '빅 블라인드');
    if (ante > 0) {
      // BB 앤티: 빅 블라인드 자리가 판 전체 몫을 한 번에 낸다 (블라인드를 먼저 내고 남은 칩에서)
      const s = this.seats[this.bbIndex];
      const pay = Math.min(ante, s.stack);
      s.stack -= pay;
      s.ante = pay;
      this.dead += pay;
      if (s.stack === 0) s.allIn = true;
      if (pay > 0) this.pushLog({ type: 'ante', id: s.id, amount: pay });
    }
    // 판 도중 자리를 옮기거나 다시 앉은 사람 (posts: [{ id, label }]): 이번 판에 빅 블라인드만큼 낸다 (블라인드 차례를 건너뛰지 못하게)
    //  빅 블라인드 자리면 따로 안 냄 · 스몰 블라인드 자리면 빅 블라인드만큼 채움 · 낸 칩은 자기 베팅이라 차례가 오면 체크할 수 있다
    for (const x of posts || []) {
      const i = this.indexOf(x.id);
      if (i < 0 || i === this.bbIndex) continue;
      const need = i === this.sbIndex ? bb - sb : bb;
      if (need > 0 && this.seats[i].stack > 0) this.post(i, need, x.label || '자리 옮김 블라인드');
    }
    this.currentBet = bb; // 빅 블라인드가 짧게 올인했어도 콜 기준은 빅 블라인드 전액
    this.toAct = -1;
    this.startBetting();
  }

  startBetting() {
    if (this.bomb) { this.endStreet(); return; } // 밤팟: 바로 플랍 (낸 사람이 모두 올인이면 끝까지 깐다)
    this.moveToNext(this.bbIndex);
  }

  draw() { return this.deck.shift(); }

  seatOf(id) { return this.seats.find((s) => s.id === id); }
  indexOf(id) { return this.seats.findIndex((s) => s.id === id); }

  post(i, amount, label) {
    const s = this.seats[i];
    const pay = Math.min(amount, s.stack);
    s.stack -= pay;
    s.bet += pay;
    s.contributed += pay;
    if (s.stack === 0) s.allIn = true;
    this.pushLog({ type: 'blind', id: s.id, amount: pay, label });
  }

  pushLog(entry) {
    this.log.push({ ...entry, stage: this.stage });
  }

  get currentId() { return this.toAct >= 0 ? this.seats[this.toAct].id : null; }
  get live() { return this.seats.filter((s) => !s.folded); }
  get canActCount() { return this.seats.filter((s) => !s.folded && !s.allIn).length; }

  needsAction(s) {
    if (s.folded || s.allIn) return false;
    if (s.acted && s.bet >= this.currentBet) return false;
    // 혼자만 칩이 남았고 이미 맞춰 놓았다면 더 할 일이 없다 (나머지 전원 올인)
    if (this.canActCount === 1 && s.bet >= this.currentBet) return false;
    return true;
  }

  moveToNext(fromIndex) {
    const n = this.seats.length;
    for (let k = 1; k <= n; k++) {
      const i = (fromIndex + k) % n;
      if (this.needsAction(this.seats[i])) { this.toAct = i; return; }
    }
    this.toAct = -1;
    this.endStreet();
  }

  /** 현재 차례인 플레이어가 할 수 있는 행동 */
  legalActions(id) {
    const s = this.seatOf(id);
    if (this.finished || !s || this.currentId !== id) return null;
    const toCall = Math.max(0, this.currentBet - s.bet);
    const maxTo = s.bet + s.stack;
    const reopened = !s.acted || this.currentBet - s.lastActedLevel >= this.minRaise;
    // 나 말고는 전부 폴드·올인이면 더 올려 봐야 받을 사람이 없다: 콜/폴드만
    const othersCanAct = this.seats.some((o) => o !== s && !o.folded && !o.allIn);
    const la = {
      toCall,
      callAmount: Math.min(toCall, s.stack),
      stack: s.stack,
      currentBet: this.currentBet,
      myBet: s.bet,
      canFold: toCall > 0,
      canCheck: toCall === 0,
      canCall: toCall > 0,
      canBet: false,
      canRaise: false,
      minTo: 0,
      maxTo,
      canAllIn: false,
    };
    if (this.currentBet === 0) {
      la.canBet = s.stack > 0;
      la.minTo = Math.min(this.bb, maxTo);
      la.canAllIn = s.stack > 0;
    } else if (s.stack > toCall && reopened && othersCanAct) {
      la.canRaise = true;
      la.minTo = Math.min(this.currentBet + this.minRaise, maxTo);
      la.canAllIn = true;
    }
    if (s.stack > 0 && s.stack <= toCall) la.canAllIn = true; // 칩이 모자란 콜 = 올인 콜
    return la;
  }

  /** action: { type: fold|check|call|bet|raise|allin, amount?(베팅/레이즈 후 총액) } */
  act(id, action) {
    const la = this.legalActions(id);
    if (!la) throw new IllegalAction('지금은 내 차례가 아닙니다');
    const s = this.seatOf(id);
    const type = action && action.type;

    if (type === 'fold') {
      if (!la.canFold && !action.force) throw new IllegalAction('체크할 수 있을 때는 폴드할 수 없습니다'); // force: 미리 고른 「폴드」 (본인이 일부러 고름)
      s.folded = true;
      this.record(s, 'fold', 0);
    } else if (type === 'check') {
      if (!la.canCheck) throw new IllegalAction('콜할 금액이 있어 체크할 수 없습니다');
      this.record(s, 'check', 0);
    } else if (type === 'call') {
      if (!la.canCall) throw new IllegalAction('콜할 금액이 없습니다');
      this.putTo(s, s.bet + la.callAmount);
      this.record(s, s.allIn ? 'allin' : 'call', la.callAmount);
    } else if (type === 'bet' || type === 'raise') {
      const to = Math.floor(Number(action.amount));
      if (!Number.isFinite(to)) throw new IllegalAction('금액을 입력해 주세요');
      if (type === 'bet' && !la.canBet) throw new IllegalAction('지금은 베팅할 수 없습니다');
      if (type === 'raise' && !la.canRaise) throw new IllegalAction('지금은 레이즈할 수 없습니다');
      if (to > la.maxTo) throw new IllegalAction('보유 칩보다 많이 걸 수 없습니다');
      if (to < la.minTo) throw new IllegalAction(`최소 ${la.minTo}까지 걸어야 합니다`);
      const add = to - s.bet;
      this.putTo(s, to);
      this.record(s, s.allIn ? 'allin' : type, add);
    } else if (type === 'allin') {
      if (!la.canAllIn) throw new IllegalAction('지금은 올인할 수 없습니다');
      const add = s.stack;
      this.putTo(s, s.bet + s.stack);
      this.record(s, 'allin', add);
    } else {
      throw new IllegalAction('알 수 없는 행동입니다');
    }
    this.afterAction();
  }

  putTo(s, to) {
    const add = to - s.bet;
    s.stack -= add;
    s.bet = to;
    s.contributed += add;
    if (s.stack === 0) s.allIn = true;
    if (to > this.currentBet) {
      const inc = to - this.currentBet;
      if (inc >= this.minRaise) this.minRaise = inc; // 완전한 레이즈만 최소 레이즈 폭을 바꾼다
      this.currentBet = to;
    }
  }

  record(s, type, amount) {
    s.acted = true;
    s.lastActedLevel = this.currentBet;
    s.lastAction = type;
    this.pushLog({ type, id: s.id, amount, to: s.bet });
  }

  /** 시간 초과: 체크가 되면 체크, 아니면 폴드 */
  autoAct(id) {
    const la = this.legalActions(id);
    if (!la) return null;
    const type = la.canCheck ? 'check' : 'fold';
    this.act(id, { type });
    return type;
  }

  /** 나가거나 강퇴된 사람: 차례와 상관없이 폴드 처리 */
  forceFold(id) {
    const s = this.seatOf(id);
    if (!s || s.folded || this.finished) return;
    if (this.currentId === id) {
      s.folded = true;
      this.record(s, 'fold', 0);
      this.afterAction();
      return;
    }
    s.folded = true;
    s.lastAction = 'fold';
    this.pushLog({ type: 'fold', id: s.id, amount: 0, forced: true });
    if (this.live.length === 1) this.finishByFold();
    else if (this.toAct === -1) this.moveToNext(this.dealerIndex);
  }

  afterAction() {
    if (this.live.length === 1) { this.finishByFold(); return; }
    this.moveToNext(this.toAct);
  }

  endStreet() {
    if (this.finished) return;
    if (this.live.length === 1) { this.finishByFold(); return; }
    if (this.stage === 'river') { this.showdown(); return; }
    if (this.canActCount <= 1) {
      // 더 이상 베팅할 사람이 없으면 남은 카드를 모두 깔고 쇼다운 (화면 연출용으로 시작 위치 기록)
      this.runoutFrom = this.board.length;
      while (this.stage !== 'river') this.nextStage();
      this.showdown();
      return;
    }
    this.nextStage();
    this.moveToNext(this.dealerIndex);
  }

  nextStage() {
    for (const s of this.seats) {
      s.bet = 0;
      s.acted = false;
      s.lastActedLevel = 0;
      if (!s.folded && !s.allIn) s.lastAction = null;
    }
    this.currentBet = 0;
    this.minRaise = this.bb;
    this.draw(); // 번 카드
    const n = this.stage === 'preflop' ? 3 : 1;
    this.stage = this.stage === 'preflop' ? 'flop' : this.stage === 'flop' ? 'turn' : 'river';
    for (let i = 0; i < n; i++) this.board.push(this.draw());
    if (this.board2) for (let i = 0; i < n; i++) this.board2.push(this.draw());
    this.pushLog({ type: 'street', board: this.board.slice(), ...(this.board2 ? { board2: this.board2.slice() } : {}) });
  }

  orderFromButton() {
    const n = this.seats.length;
    const out = [];
    for (let k = 1; k <= n; k++) out.push(this.seats[(this.dealerIndex + k) % n].id);
    return out;
  }

  /** 아무도 받지 않은 베팅(가장 많이 건 사람이 두 번째보다 더 낸 만큼)은 그 사람에게 돌려준다 */
  returnUncalled() {
    const sorted = this.seats.slice().sort((a, b) => b.contributed - a.contributed);
    const top = sorted[0];
    const excess = top.contributed - (sorted[1] ? sorted[1].contributed : 0);
    if (excess <= 0) return;
    top.contributed -= excess;
    top.bet = Math.max(0, top.bet - excess);
    top.stack += excess;
    if (top.stack > 0) top.allIn = false;
    this.pushLog({ type: 'return', id: top.id, amount: excess });
  }

  /** 메인·사이드 팟 (앤티는 메인 팟에) */
  pots() {
    const pots = buildPots(this.seats);
    if (this.dead) {
      if (pots.length) pots[0].amount += this.dead;
      else pots.push({ amount: this.dead, eligible: this.live.map((s) => s.id) });
    }
    return pots;
  }

  /** 모두 폴드로 끝났을 때 '계속했다면 나왔을' 남은 바닥 카드 (토끼 사냥 · 판 결과엔 영향 없음) */
  rabbitCards() {
    const deck = this.deck.slice();
    const board = this.board.slice();
    const board2 = this.board2 ? this.board2.slice() : null;
    while (board.length < 5 && deck.length > 1) {
      deck.shift(); // 번 카드
      const n = board.length === 0 ? 3 : 1;
      for (let i = 0; i < n; i++) board.push(deck.shift());
      if (board2) for (let i = 0; i < n; i++) board2.push(deck.shift());
    }
    if (board2) this.rabbit2 = board2.slice(this.board2.length);
    return board.slice(this.board.length);
  }

  finishByFold() {
    this.returnUncalled();
    this.rabbit = this.rabbitCards();
    const pots = this.pots();
    const winner = this.live[0];
    const { payouts, potResults } = distribute(pots, () => 0, () => 0, this.orderFromButton());
    this.settle(payouts, { type: 'fold', winners: [winner.id], potResults, hands: {} });
  }

  showdown() {
    this.stage = 'showdown';
    this.returnUncalled();
    const hands = {};
    for (const s of this.live) {
      const b = bestHand(s.hole.concat(this.board));
      hands[s.id] = { hole: s.hole.slice(), best: b.cards, name: b.name, category: b.score.category, score: b.score };
    }
    const pots = this.pots();
    const { payouts, potResults } = distribute(
      pots, (id) => hands[id].score, compareScore, this.orderFromButton(),
    );
    const winners = [...new Set(potResults.filter((p) => p.eligible.length > 1).flatMap((p) => p.winners))];
    this.settle(payouts, { type: 'showdown', winners: winners.length ? winners : potResults[0].winners, potResults, hands });
  }

  settle(payouts, info) {
    for (const s of this.seats) {
      s.stack += payouts[s.id] || 0;
      s.bet = 0;
    }
    const deltas = {};
    for (const s of this.seats) deltas[s.id] = s.stack - s.startStack;
    this.toAct = -1;
    this.finished = true;
    this.result = { ...info, board: this.board.slice(), ...(this.board2 ? { board2: this.board2.slice() } : {}), payouts, deltas };
    this.pushLog({ type: 'end', winners: info.winners, result: info.type, ...(info.sides ? { sides: info.sides } : {}) });
  }

  get totalPot() { return this.seats.reduce((a, s) => a + s.contributed, 0) + (this.dead || 0); }
  get collectedPot() { return this.seats.reduce((a, s) => a + s.contributed - s.bet, 0) + (this.dead || 0); }
  potsView() { return this.pots().map((p) => ({ amount: p.amount, eligible: p.eligible })); }

  toJSON() {
    return { ...this };
  }

  static fromJSON(obj) {
    const h = Object.create(Hand.prototype);
    Object.assign(h, obj);
    return h;
  }
}

module.exports = { Hand, IllegalAction, STAGE_NAMES };
