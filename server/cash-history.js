'use strict';
// 친구 일반 게임 기록: '방 만들기'로 만든 일반 게임이 끝날 때마다(게임 끝내기 · 정해 둔 시간/판 수 · 모두 나가서 방이 닫힘)
// 결과(누가 칩을 얼마 넣고 얼마 가지고 나갔나 · 리바인 · 친 판 · 이긴 판)를 남긴다 (정기전 · 연습 · AI 연습은 뺌).
// 같이 한 사람 · 방 만든 사람이 '기록 → 친구 순위'에서 지난 게임 칩 결과표와 순위 · 승률을 본다 (칩만 · 돈 환산이나 송금표는 없음 · 12/23).
// 사이트 저장소(kv)에 'cashHistory' 로 저장 — 저장할 때마다 저장소 것과 합침 (배포 때 두 서버가 서로 지우지 않게 · server/kv-list.js).

const { createKvList } = require('./kv-list');
const { noteKey } = require('./player-notes');

const KEEP = 600; // 전체에서 최근 몇 개까지

const keyOf = (r) => (r.uid ? 'u:' + r.uid : 'g:' + r.name);
const chipsOf = (v) => Math.max(0, Math.round(Number(v) || 0));

function createCashHistory({ now = Date.now, kv = null } = {}) {
  const store = createKvList({ kv, key: 'cashHistory', keep: KEEP });

  // all: 운영자(마스터) 계정은 모든 친구 게임을 본다 (관전만 하고 같이 치지 않아 친구 순위가 비어 있던 문제 · 12/09 밤)
  const canSee = (e, userId, all) => !!userId && (!!all || e.by === userId || e.rows.some((r) => r.uid === userId));

  return {
    ready: store.ready,
    /**
     * 일반 게임 끝 기록
     * @param e { code, at, game, by(만든 사람 아이디), hostName, hands, bots,
     *            rows: [{ name, uid, in(넣은 칩), out(가지고 나간 칩), rebuys, left(도중에 나감), hp(친 판), hw(이긴 판) }] }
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
      const ent = {
        id, at: e.at || now(), code: e.code || '', game: e.game || 'holdem', by: e.by || null, hostName: String(e.hostName || '').slice(0, 20),
        hands: Math.max(0, e.hands | 0), rows,
      };
      if (e.bots) ent.bots = true;
      store.add(ent);
      return ent;
    },
    /** 사람별 합계 (내가 같이 했거나 만든 게임만): key → { name, me, n(게임 수), wins(딴 채로 끝낸 게임), losses(잃은 채로 끝낸 게임), hp(친 판), hw(이긴 판), last } */
    stats(userId, all = false) {
      const board = new Map();
      for (const e of store.list) {
        if (e.void || !canSee(e, userId, all)) continue;
        for (const r of e.rows) {
          const k = keyOf(r);
          const b = board.get(k) || { name: r.name, me: !!r.uid && r.uid === userId, n: 0, wins: 0, losses: 0, hp: 0, hw: 0, last: 0 };
          if (e.at >= b.last) { b.name = r.name; b.last = e.at; } // 닉네임이 바뀌었으면 최근 이름으로
          b.n += 1;
          if (r.out > r.in) b.wins += 1;
          else if (r.out < r.in) b.losses += 1;
          b.hp += r.hp || 0; b.hw += r.hw || 0;
          board.set(k, b);
        }
      }
      return board;
    },
    /** 한 아이디가 볼 수 있는 게임 수 */
    count(userId, all = false) { return store.list.filter((e) => !e.void && canSee(e, userId, all)).length; },
    /** 지난 게임 칩 결과표 (최근 것부터 · 아이디와 예전 돈 정보는 안 보냄) · nick: 계정 아이디 → 지금 닉네임 */
    recent(userId, limit = 30, nick = new Map(), all = false, owner = false) {
      return store.list.filter((e) => (owner || !e.void) && canSee(e, userId, all)).slice(0, limit).map((e) => ({
        at: e.at, code: e.code, game: e.game, hostName: e.hostName, hands: e.hands, bots: !!e.bots, ...(owner ? { id: e.id, void: !!e.void } : null),
        rows: e.rows.map((r) => ({
          name: (r.uid && nick.get(r.uid)) || r.name, me: !!r.uid && r.uid === userId,
          in: r.in, out: r.out, net: r.out - r.in, rebuys: r.rebuys || 0, left: !!r.left,
        })).sort((a, b) => b.net - a.net),
      }));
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

/**
 * 친구 순위: 일반 게임 + 토너먼트를 사람별로 합친다.
 * @param cash  cashHistory.stats(userId)
 * @param tour  tourneyHistory.stats(userId)
 * @param nick  계정 아이디 → 지금 닉네임 (Map · 있으면 기록에 남은 이름 대신 이 이름)
 * 승률 = 일반 게임에서 친 판 중 이긴 판 (판을 나눠 가진 것도 이긴 판 · 12/09 전 기록은 판 수가 없어 빠짐 → 판 수가 없으면 null)
 * 정렬: 우승 · 딴 채로 끝낸 게임이 많은 순 → 게임 승률 → 잃은 게임이 적은 순 → 게임 수
 * @param skillOf  'u:계정아이디' → 홀덤 실력 (친구를 누르면 보임 · 12/10) · 손님은 실력 기록이 없어 null · 키는 안 내보냄
 */
function friendBoard(cash, tour, nick = new Map(), skillOf = null, originOf = null) {
  const keys = new Set([...cash.keys(), ...tour.keys()]);
  const out = [];
  for (const k of keys) {
    const c = cash.get(k) || { n: 0, wins: 0, losses: 0, hp: 0, hw: 0, last: 0 };
    const t = tour.get(k) || { n: 0, wins: 0, top3: 0, last: 0 };
    const recent = (c.last || 0) >= (t.last || 0) ? c : t;
    const name = (k.startsWith('u:') && nick.get(k.slice(2))) || recent.name || c.name || t.name || '?';
    out.push({
      name, me: !!(c.me || t.me),
      // gameRate: 딴 채로 끝낸 게임 ÷ 한 게임 (예전 기록도 셈) · rate: 이긴 판 ÷ 친 판 (12/09 밤부터 셈)
      cash: { n: c.n, wins: c.wins, losses: c.losses || 0, gameRate: c.n ? Math.round((c.wins / c.n) * 100) : null, hands: c.hp || 0, won: c.hw || 0, rate: c.hp ? Math.round((c.hw / c.hp) * 100) : null },
      tourney: { n: t.n, wins: t.wins, top3: t.top3 || 0, rate: t.n ? Math.round((t.wins / t.n) * 100) : 0 },
      games: c.n + t.n,
      last: Math.max(c.last || 0, t.last || 0),
      member: k.startsWith('u:'),
      nk: k.startsWith('u:') ? noteKey(k.slice(2)) : null, // 상대 메모 열쇠 (게임 자리에서 쓴 메모와 같은 것 · 계정 번호는 안 보냄)
      skill: k.startsWith('u:') && skillOf ? skillOf(k) || null : null,
      ...(k.startsWith('u:') && originOf ? originOf(k.slice(2), name) : null), // first: 처음 닉네임 · real: 가입 때 적은 이름
    });
  }
  const gr = (x) => (x.cash.gameRate == null ? -1 : x.cash.gameRate);
  return out.sort((a, b) => (b.tourney.wins + b.cash.wins) - (a.tourney.wins + a.cash.wins) || gr(b) - gr(a) || (a.cash.losses || 0) - (b.cash.losses || 0) || b.games - a.games || b.last - a.last);
}

module.exports = { createCashHistory, friendBoard };
