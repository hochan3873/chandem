'use strict';
// 친구 일반 게임 기록: '방 만들기'로 만든 일반 게임이 끝날 때마다(게임 끝내기 · 정해 둔 시간/판 수 · 모두 나가서 방이 닫힘)
// 정산표 내용(누가 얼마 넣고 얼마 가지고 나갔나 · 리바인 · 누가 누구에게 얼마)을 남긴다 (정기전 · 연습 · AI 연습은 뺌).
// 같이 한 사람 · 방 만든 사람이 '기록 → 친구 순위'에서 지난 게임과 순위 · 승률을 본다.
// 사이트 저장소(kv)에 'cashHistory' 로 저장.

const KEEP = 600; // 전체에서 최근 몇 개까지

const keyOf = (r) => (r.uid ? 'u:' + r.uid : 'g:' + r.name);
const chipsOf = (v) => Math.max(0, Math.round(Number(v) || 0));

function createCashHistory({ now = Date.now, kv = null } = {}) {
  let list = []; // 최근 것이 앞
  let timer = null;
  const write = () => (kv ? Promise.resolve(kv.set('cashHistory', { list })).catch(() => {}) : Promise.resolve());
  const save = () => {
    if (!kv || timer) return;
    timer = setTimeout(() => { timer = null; write(); }, 1500);
    if (timer.unref) timer.unref();
  };
  const ready = kv ? Promise.resolve().then(() => kv.get('cashHistory')).then((v) => {
    if (v && Array.isArray(v.list)) { const have = new Set(list.map((x) => x.id)); list = [...list, ...v.list.filter((x) => x && !have.has(x.id))]; }
  }).catch(() => {}) : Promise.resolve();

  const canSee = (e, userId) => !!userId && (e.by === userId || e.rows.some((r) => r.uid === userId));
  /** 원으로 (게임머니 방이면 0) */
  const wonOf = (e, chips) => (e.rate > 0 ? Math.round(chips * e.rate) : 0);

  return {
    ready,
    /**
     * 일반 게임 끝 기록
     * @param e { code, at, game, by(만든 사람 아이디), hostName, hands, rate(칩 1개 = 몇 원 · 게임머니면 0), bots,
     *            rows: [{ name, uid, in(넣은 칩), out(가지고 나간 칩), rebuys, left(도중에 나감) }], transfers: [{ from, to, chips }] }
     */
    record(e) {
      if (!e || !Array.isArray(e.rows)) return null;
      const rows = e.rows.filter((r) => r && !r.bot).map((r) => ({
        name: String(r.name || '?').slice(0, 20), uid: r.uid || null, in: chipsOf(r.in), out: chipsOf(r.out), rebuys: Math.max(0, r.rebuys | 0), left: !!r.left,
      }));
      if (rows.length < 2) return null; // 사람이 둘 이상일 때만
      if (!rows.some((r) => r.out !== r.in)) return null; // 아무도 따거나 잃지 않음 = 판을 안 함
      const id = `${e.code}-${e.at}`;
      if (list.some((x) => x.id === id)) return null;
      const rate = Number(e.rate) > 0 ? Number(e.rate) : 0;
      const ent = {
        id, at: e.at || now(), code: e.code || '', game: e.game || 'holdem', by: e.by || null, hostName: String(e.hostName || '').slice(0, 20),
        hands: Math.max(0, e.hands | 0), rate, rows,
        transfers: (Array.isArray(e.transfers) ? e.transfers : []).slice(0, 40).map((t) => ({ from: String(t.from || '?').slice(0, 20), to: String(t.to || '?').slice(0, 20), chips: chipsOf(t.chips) })),
      };
      if (e.bots) ent.bots = true;
      list.unshift(ent);
      if (list.length > KEEP) list.length = KEEP;
      save();
      return ent;
    },
    /** 사람별 합계 (내가 같이 했거나 만든 게임만): key → { name, me, n(게임 수), wins(딴 게임), money(실제 돈 게임 수), net(실제 돈 손익 · 원), best, last } */
    stats(userId) {
      const board = new Map();
      for (const e of list) {
        if (!canSee(e, userId)) continue;
        for (const r of e.rows) {
          const k = keyOf(r);
          const b = board.get(k) || { name: r.name, me: !!r.uid && r.uid === userId, n: 0, wins: 0, money: 0, net: 0, best: 0, last: 0 };
          if (e.at >= b.last) { b.name = r.name; b.last = e.at; } // 닉네임이 바뀌었으면 최근 이름으로
          b.n += 1;
          if (r.out > r.in) b.wins += 1;
          if (e.rate > 0) {
            const w = wonOf(e, r.out - r.in);
            b.money += 1; b.net += w;
            if (w > b.best) b.best = w;
          }
          board.set(k, b);
        }
      }
      return board;
    },
    /** 한 아이디가 볼 수 있는 최근 게임 (아이디는 화면에 보내지 않음) */
    view(userId, limit = 30) {
      const mine = list.filter((e) => canSee(e, userId));
      return {
        count: mine.length,
        recent: mine.slice(0, limit).map((e) => ({
          ...e, by: undefined, mine: e.by === userId,
          rows: e.rows.map(({ uid, ...r }) => ({ ...r, me: !!uid && uid === userId, net: r.out - r.in, netWon: wonOf(e, r.out - r.in) })).sort((a, b) => b.net - a.net),
        })),
      };
    },
    async flush() { if (timer) { clearTimeout(timer); timer = null; } await write(); },
  };
}

/**
 * 친구 순위: 일반 게임 + 토너먼트를 사람별로 합친다.
 * @param cash  cashHistory.stats(userId)
 * @param tour  tourneyHistory.stats(userId)
 * 정렬: 실제 돈 합계(일반 게임 손익 + 토너먼트 받은 상금 − 낸 참가비)가 많은 순 → 우승·딴 게임 많은 순
 */
function friendBoard(cash, tour) {
  const keys = new Set([...cash.keys(), ...tour.keys()]);
  const out = [];
  for (const k of keys) {
    const c = cash.get(k) || { n: 0, wins: 0, money: 0, net: 0, best: 0, last: 0 };
    const t = tour.get(k) || { n: 0, wins: 0, top3: 0, paid: 0, won: 0, last: 0 };
    const recent = (c.last || 0) >= (t.last || 0) ? c : t;
    const name = recent.name || c.name || t.name || '?';
    const tNet = (t.won || 0) - (t.paid || 0);
    out.push({
      name, me: !!(c.me || t.me),
      net: (c.net || 0) + tNet, // 실제 돈 합계 (원)
      cash: { n: c.n, wins: c.wins, rate: c.n ? Math.round((c.wins / c.n) * 100) : 0, money: c.money, net: c.net, best: c.best },
      tourney: { n: t.n, wins: t.wins, top3: t.top3 || 0, rate: t.n ? Math.round((t.wins / t.n) * 100) : 0, paid: t.paid || 0, won: t.won || 0, net: tNet },
      games: c.n + t.n,
      last: Math.max(c.last || 0, t.last || 0),
    });
  }
  return out.sort((a, b) => b.net - a.net || (b.tourney.wins + b.cash.wins) - (a.tourney.wins + a.cash.wins) || b.games - a.games || b.last - a.last);
}

module.exports = { createCashHistory, friendBoard };
