'use strict';
// 친구 일반 게임 기록: '방 만들기'로 만든 일반 게임이 끝날 때마다(게임 끝내기 · 정해 둔 시간/판 수 · 모두 나가서 방이 닫힘)
// 정산표 내용(누가 얼마 넣고 얼마 가지고 나갔나 · 리바인 · 누가 누구에게 얼마)을 남긴다 (정기전 · 연습 · AI 연습은 뺌).
// 같이 한 사람 · 방 만든 사람이 '기록 → 친구 순위'에서 지난 게임과 순위 · 승률을 본다.
// 사이트 저장소(kv)에 'cashHistory' 로 저장 — 저장할 때마다 저장소 것과 합침 (배포 때 두 서버가 서로 지우지 않게 · server/kv-list.js).

const { createKvList } = require('./kv-list');

const KEEP = 600; // 전체에서 최근 몇 개까지

const keyOf = (r) => (r.uid ? 'u:' + r.uid : 'g:' + r.name);
const chipsOf = (v) => Math.max(0, Math.round(Number(v) || 0));

function createCashHistory({ now = Date.now, kv = null } = {}) {
  const store = createKvList({ kv, key: 'cashHistory', keep: KEEP });

  // all: 운영자(마스터) 계정은 모든 친구 게임을 본다 (관전만 하고 같이 치지 않아 친구 순위가 비어 있던 문제 · 12/09 밤)
  const canSee = (e, userId, all) => !!userId && (!!all || e.by === userId || e.rows.some((r) => r.uid === userId));
  /** 원으로 (게임머니 방이면 0) */
  const wonOf = (e, chips) => (e.rate > 0 ? Math.round(chips * e.rate) : 0);

  return {
    ready: store.ready,
    /**
     * 일반 게임 끝 기록
     * @param e { code, at, game, by(만든 사람 아이디), hostName, hands, rate(칩 1개 = 몇 원 · 게임머니면 0), bots,
     *            rows: [{ name, uid, in(넣은 칩), out(가지고 나간 칩), rebuys, left(도중에 나감), hp(친 판), hw(이긴 판) }], transfers: [{ from, to, chips }] }
     */
    record(e) {
      if (!e || !Array.isArray(e.rows)) return null;
      const rows = e.rows.filter((r) => r && !r.bot).map((r) => {
        const row = { name: String(r.name || '?').slice(0, 20), uid: r.uid || null, in: chipsOf(r.in), out: chipsOf(r.out), rebuys: Math.max(0, r.rebuys | 0), left: !!r.left };
        if (r.hp != null) { row.hp = Math.max(0, r.hp | 0); row.hw = Math.min(row.hp, Math.max(0, r.hw | 0)); } // 친 판 · 이긴 판 (12/09부터 · 예전 기록엔 없음)
        return row;
      });
      if (rows.length < 2) return null; // 사람이 둘 이상일 때만
      if (!rows.some((r) => r.out !== r.in)) return null; // 아무도 따거나 잃지 않음 = 판을 안 함
      const id = `${e.code}-${e.at}`;
      if (store.has(id)) return null;
      const rate = Number(e.rate) > 0 ? Number(e.rate) : 0;
      const ent = {
        id, at: e.at || now(), code: e.code || '', game: e.game || 'holdem', by: e.by || null, hostName: String(e.hostName || '').slice(0, 20),
        hands: Math.max(0, e.hands | 0), rate, rows,
        transfers: (Array.isArray(e.transfers) ? e.transfers : []).slice(0, 40).map((t) => ({ from: String(t.from || '?').slice(0, 20), to: String(t.to || '?').slice(0, 20), chips: chipsOf(t.chips) })),
      };
      if (e.bots) ent.bots = true;
      store.add(ent);
      return ent;
    },
    /** 사람별 합계 (내가 같이 했거나 만든 게임만): key → { name, me, n(게임 수), wins(딴 채로 끝낸 게임), losses(잃은 채로 끝낸 게임), hp(친 판), hw(이긴 판), money(실제 돈 게임 수), net(실제 돈 손익 · 원), best, last } */
    stats(userId, all = false) {
      const board = new Map();
      for (const e of store.list) {
        if (!canSee(e, userId, all)) continue;
        for (const r of e.rows) {
          const k = keyOf(r);
          const b = board.get(k) || { name: r.name, me: !!r.uid && r.uid === userId, n: 0, wins: 0, losses: 0, hp: 0, hw: 0, money: 0, net: 0, best: 0, last: 0 };
          if (e.at >= b.last) { b.name = r.name; b.last = e.at; } // 닉네임이 바뀌었으면 최근 이름으로
          b.n += 1;
          if (r.out > r.in) b.wins += 1;
          else if (r.out < r.in) b.losses += 1;
          b.hp += r.hp || 0; b.hw += r.hw || 0;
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
    /** 한 아이디가 볼 수 있는 최근 게임 (아이디는 화면에 보내지 않음) · nick: 계정 아이디 → 지금 닉네임 (있으면 그 이름으로) */
    view(userId, limit = 30, nick = new Map(), all = false) {
      const mine = store.list.filter((e) => canSee(e, userId, all));
      return {
        count: mine.length,
        recent: mine.slice(0, limit).map((e) => {
          const ren = new Map(); // 이 게임에서 바뀐 이름 (예전 이름 → 지금 닉네임) · 누가 누구에게 줄도 같이
          for (const r of e.rows) { const nn = r.uid && nick.get(r.uid); if (nn && nn !== r.name) ren.set(r.name, nn); }
          return {
            ...e, by: undefined, mine: e.by === userId,
            rows: e.rows.map(({ uid, ...r }) => ({ ...r, name: ren.get(r.name) || r.name, me: !!uid && uid === userId, net: r.out - r.in, netWon: wonOf(e, r.out - r.in) })).sort((a, b) => b.net - a.net),
            transfers: (e.transfers || []).map((t) => ({ ...t, from: ren.get(t.from) || t.from, to: ren.get(t.to) || t.to })),
          };
        }),
      };
    },
    /** 바로 저장 (저장소와 합쳐서) */
    flush: () => store.flush(),
  };
}

/**
 * 친구 순위: 일반 게임 + 토너먼트를 사람별로 합친다.
 * @param cash  cashHistory.stats(userId)
 * @param tour  tourneyHistory.stats(userId)
 * @param nick  계정 아이디 → 지금 닉네임 (Map · 있으면 기록에 남은 이름 대신 이 이름)
 * 승률 = 일반 게임에서 친 판 중 이긴 판 (판을 나눠 가진 것도 이긴 판 · 12/09 전 기록은 판 수가 없어 빠짐 → 판 수가 없으면 null)
 * 정렬: 실제 돈 합계(일반 게임 손익 + 토너먼트 받은 상금 − 낸 참가비)가 많은 순 → 우승·딴 게임 많은 순
 * @param skillOf  'u:계정아이디' → 홀덤 실력 (친구를 누르면 보임 · 12/10) · 손님은 실력 기록이 없어 null · 키는 안 내보냄
 */
function friendBoard(cash, tour, nick = new Map(), skillOf = null) {
  const keys = new Set([...cash.keys(), ...tour.keys()]);
  const out = [];
  for (const k of keys) {
    const c = cash.get(k) || { n: 0, wins: 0, losses: 0, hp: 0, hw: 0, money: 0, net: 0, best: 0, last: 0 };
    const t = tour.get(k) || { n: 0, wins: 0, top3: 0, paid: 0, won: 0, last: 0 };
    const recent = (c.last || 0) >= (t.last || 0) ? c : t;
    const name = (k.startsWith('u:') && nick.get(k.slice(2))) || recent.name || c.name || t.name || '?';
    const tNet = (t.won || 0) - (t.paid || 0);
    out.push({
      name, me: !!(c.me || t.me),
      net: (c.net || 0) + tNet, // 실제 돈 합계 (원)
      // gameRate: 딴 채로 끝낸 게임 ÷ 한 게임 (예전 기록도 셈) · rate: 이긴 판 ÷ 친 판 (12/09 밤부터 셈)
      cash: { n: c.n, wins: c.wins, losses: c.losses || 0, gameRate: c.n ? Math.round((c.wins / c.n) * 100) : null, hands: c.hp || 0, won: c.hw || 0, rate: c.hp ? Math.round((c.hw / c.hp) * 100) : null, money: c.money, net: c.net, best: c.best },
      tourney: { n: t.n, wins: t.wins, top3: t.top3 || 0, rate: t.n ? Math.round((t.wins / t.n) * 100) : 0, paid: t.paid || 0, won: t.won || 0, net: tNet },
      games: c.n + t.n,
      last: Math.max(c.last || 0, t.last || 0),
      member: k.startsWith('u:'),
      skill: k.startsWith('u:') && skillOf ? skillOf(k) || null : null,
    });
  }
  return out.sort((a, b) => b.net - a.net || (b.tourney.wins + b.cash.wins) - (a.tourney.wins + a.cash.wins) || b.games - a.games || b.last - a.last);
}

module.exports = { createCashHistory, friendBoard };
