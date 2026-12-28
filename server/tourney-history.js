'use strict';
// 친구 토너먼트 기록: '방 만들기'로 만든 토너먼트가 끝날 때마다 순위 · 리바인 횟수 · 상품을 남긴다 (정기전 · 연습은 뺌).
// 같이 한 사람(로그인한 참가자 · 방을 만든 사람)이 '토너먼트 기록'에서 지난 결과와 누적 순위표를 본다.
// 사이트 저장소(kv)에 'tourneyHistory' 로 저장 — 저장할 때마다 저장소 것과 합침 (배포 때 두 서버가 서로 지우지 않게 · server/kv-list.js).

const { createKvList } = require('./kv-list');

const KEEP = 400; // 전체에서 최근 몇 개까지

function createTourneyHistory({ now = Date.now, kv = null } = {}) {
  const store = createKvList({ kv, key: 'tourneyHistory', keep: KEEP });

  const canSee = (e, userId, all) => !!userId && (!!all || e.by === userId || e.rows.some((r) => r.uid === userId)); // all: 운영자(마스터) 계정
  /** 사람별 누적 (봇 제외 · 로그인한 사람은 아이디로, 손님은 이름으로 묶음) */
  const boardOf = (mine, userId) => {
    const board = new Map();
    for (const e of mine) {
      for (const r of e.rows) {
        if (r.bot) continue;
        const k = r.uid ? 'u:' + r.uid : 'g:' + r.name;
        const b = board.get(k) || { name: r.name, me: !!r.uid && r.uid === userId, n: 0, wins: 0, top3: 0, rebuys: 0, placeSum: 0, last: 0 };
        if (e.at >= b.last) { b.name = r.name; b.last = e.at; } // 닉네임이 바뀌었으면 최근 이름으로
        b.n += 1; b.rebuys += r.rebuys; b.placeSum += r.place;
        if (r.place === 1) b.wins += 1;
        if (r.place <= 3) b.top3 += 1;
        board.set(k, b);
      }
    }
    return board;
  };

  return {
    ready: store.ready,
    /**
     * 토너먼트 끝 기록
     * @param e { code, at, game, by(만든 사람 아이디), hostName, startChips, rebuyMax, rows: [{ place, name, uid, bot, rebuys, prize(상품·벌칙 글) }] }
     */
    record(e) {
      if (!e || !Array.isArray(e.rows) || e.rows.filter((r) => !r.bot).length < 2) return null; // 사람이 둘 이상일 때만
      const id = `${e.code}-${e.at}`;
      if (store.has(id)) return null;
      const rows = e.rows.map((r) => ({ place: r.place, name: String(r.name || '?').slice(0, 20), uid: r.uid || null, bot: !!r.bot, rebuys: Math.max(0, r.rebuys | 0), prize: String(r.prize || '').slice(0, 30), ...(r.gone ? { gone: true } : null) })); // gone: 끝나기 전에 방을 나감 (계정 토너먼트 횟수에 안 들어간 사람)
      const ent = { id, at: e.at || now(), code: e.code || '', game: e.game || 'holdem', by: e.by || null, hostName: String(e.hostName || '').slice(0, 20), startChips: e.startChips || 0, rebuyMax: e.rebuyMax || 0, rows };
      store.add(ent);
      return ent;
    },
    /** 사람별 합계 (내가 같이 했거나 만든 토너먼트만): key → { name, me, n, wins, top3, rebuys, placeSum, last } */
    stats(userId, all = false) { return boardOf(store.list.filter((e) => !e.void && canSee(e, userId, all)), userId); },
    /** 한 아이디가 볼 수 있는 기록: 누적 순위표 + 최근 토너먼트 (아이디는 화면에 보내지 않음) */
    view(userId, limit = 30, owner = false) {
      const seen = store.list.filter((e) => (owner || !e.void) && canSee(e, userId));
      const mine = seen.filter((e) => !e.void);
      const board = boardOf(mine, userId);
      const ranking = [...board.values()]
        .map(({ placeSum, last, ...b }) => ({ ...b, avg: b.n ? Math.round((placeSum / b.n) * 10) / 10 : 0 }))
        .sort((a, b) => b.wins - a.wins || b.top3 - a.top3 || a.avg - b.avg || b.n - a.n);
      return {
        count: mine.length,
        ranking,
        recent: seen.slice(0, limit).map(({ money, vAt, ...e }) => ({ ...e, by: undefined, mine: e.by === userId, rows: e.rows.map(({ uid, paid, won, gone, ...r }) => ({ ...r, me: !!uid && uid === userId })) })), // money · paid · won: 예전 기록에 남은 것 (안 보냄)
      };
    },
    /** 이 계정이 기록에 남긴 가장 오래된 이름 → { name, at } | null */
    firstName(uid) {
      for (let i = store.list.length - 1; i >= 0; i--) { const r = store.list[i].rows.find((x) => x.uid === uid); if (r) return { name: r.name, at: store.list[i].at }; }
      return null;
    },
    /** 두 계정이 같이 한 게임이 있나 */
    together: (a, b) => store.list.some((e) => e.rows.some((r) => r.uid === a) && e.rows.some((r) => r.uid === b)),
    /** 사장님: 없는 판으로 / 되돌리기 (순위 · 승률 · 목록에서 빠지고 사장님에게만 흐리게 보임) */
    has: (id) => store.has(id),
    setVoid: (id, on) => store.setVoid(id, on, now()),
    /** 바로 저장 (저장소와 합쳐서) */
    flush: () => store.flush(),
  };
}

module.exports = { createTourneyHistory };
