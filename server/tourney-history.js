'use strict';
// 친구 토너먼트 기록: '방 만들기'로 만든 토너먼트가 끝날 때마다 순위 · 리바인 횟수 · 상품을 남긴다 (정기전 · 연습은 뺌).
// 같이 한 사람(로그인한 참가자 · 방을 만든 사람)이 '토너먼트 기록'에서 지난 결과와 누적 순위표를 본다 — 나중에 정산할 때 확인용.
// 사이트 저장소(kv)에 'tourneyHistory' 로 저장.

const KEEP = 400; // 전체에서 최근 몇 개까지

function createTourneyHistory({ now = Date.now, kv = null } = {}) {
  let list = []; // 최근 것이 앞
  let timer = null;
  const write = () => (kv ? Promise.resolve(kv.set('tourneyHistory', { list })).catch(() => {}) : Promise.resolve());
  const save = () => {
    if (!kv || timer) return;
    timer = setTimeout(() => { timer = null; write(); }, 1500);
    if (timer.unref) timer.unref();
  };
  const ready = kv ? Promise.resolve().then(() => kv.get('tourneyHistory')).then((v) => {
    if (v && Array.isArray(v.list)) { const have = new Set(list.map((x) => x.id)); list = [...list, ...v.list.filter((x) => x && !have.has(x.id))]; }
  }).catch(() => {}) : Promise.resolve();

  const canSee = (e, userId) => !!userId && (e.by === userId || e.rows.some((r) => r.uid === userId));
  /** 사람별 누적 (봇 제외 · 로그인한 사람은 아이디로, 손님은 이름으로 묶음) */
  const boardOf = (mine, userId) => {
    const board = new Map();
    for (const e of mine) {
      for (const r of e.rows) {
        if (r.bot) continue;
        const k = r.uid ? 'u:' + r.uid : 'g:' + r.name;
        const b = board.get(k) || { name: r.name, me: !!r.uid && r.uid === userId, n: 0, wins: 0, top3: 0, rebuys: 0, placeSum: 0, last: 0, paid: 0, won: 0 };
        if (e.at >= b.last) { b.name = r.name; b.last = e.at; } // 닉네임이 바뀌었으면 최근 이름으로
        b.n += 1; b.rebuys += r.rebuys; b.placeSum += r.place;
        b.paid += r.paid || 0; b.won += r.won || 0; // 실제 돈 토너먼트: 낸 참가비 · 받은 상금 (원)
        if (r.place === 1) b.wins += 1;
        if (r.place <= 3) b.top3 += 1;
        board.set(k, b);
      }
    }
    return board;
  };

  return {
    ready,
    /**
     * 토너먼트 끝 기록
     * @param e { code, at, game, by(만든 사람 아이디), hostName, startChips, rebuyMax, rows: [{ place, name, uid, bot, rebuys, prize, paid, won }], money }
     *   실제 돈 토너먼트면 rows 의 paid(낸 참가비 합계 · 원) · won(받은 상금 · 원), money { fee, pool, payout, label }
     */
    record(e) {
      if (!e || !Array.isArray(e.rows) || e.rows.filter((r) => !r.bot).length < 2) return null; // 사람이 둘 이상일 때만
      const id = `${e.code}-${e.at}`;
      if (list.some((x) => x.id === id)) return null;
      const won = (v) => Math.max(0, Math.round(Number(v) || 0));
      const rows = e.rows.map((r) => {
        const row = { place: r.place, name: String(r.name || '?').slice(0, 20), uid: r.uid || null, bot: !!r.bot, rebuys: Math.max(0, r.rebuys | 0), prize: String(r.prize || '').slice(0, 30) };
        if (won(r.paid) || won(r.won)) { row.paid = won(r.paid); row.won = won(r.won); }
        return row;
      });
      const m = e.money && won(e.money.pool) > 0 ? { fee: won(e.money.fee), pool: won(e.money.pool), payout: String(e.money.payout || '').slice(0, 12), label: String(e.money.label || '').slice(0, 60) } : null;
      const ent = { id, at: e.at || now(), code: e.code || '', game: e.game || 'holdem', by: e.by || null, hostName: String(e.hostName || '').slice(0, 20), startChips: e.startChips || 0, rebuyMax: e.rebuyMax || 0, rows };
      if (m) ent.money = m;
      list.unshift(ent);
      if (list.length > KEEP) list.length = KEEP;
      save();
      return ent;
    },
    /** 사람별 합계 (내가 같이 했거나 만든 토너먼트만): key → { name, me, n, wins, top3, rebuys, placeSum, last, paid, won } */
    stats(userId) { return boardOf(list.filter((e) => canSee(e, userId)), userId); },
    /** 한 아이디가 볼 수 있는 기록: 누적 순위표 + 최근 토너먼트 (아이디는 화면에 보내지 않음) */
    view(userId, limit = 30) {
      const mine = list.filter((e) => canSee(e, userId));
      const board = boardOf(mine, userId);
      const ranking = [...board.values()]
        .map(({ placeSum, last, ...b }) => ({ ...b, net: b.won - b.paid, avg: b.n ? Math.round((placeSum / b.n) * 10) / 10 : 0 }))
        .sort((a, b) => b.wins - a.wins || b.top3 - a.top3 || a.avg - b.avg || b.n - a.n);
      return {
        count: mine.length,
        ranking,
        recent: mine.slice(0, limit).map((e) => ({ ...e, by: undefined, mine: e.by === userId, rows: e.rows.map(({ uid, ...r }) => ({ ...r, me: !!uid && uid === userId })) })),
      };
    },
    async flush() { if (timer) { clearTimeout(timer); timer = null; } await write(); },
  };
}

module.exports = { createTourneyHistory };
