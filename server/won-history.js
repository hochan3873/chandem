'use strict';
// 실제 돈(원) 기록: 친구 방(하루 한도 방)에서 앉았다 일어날 때마다 '넣은 돈 · 가지고 나간 돈'을 아이디별로 남긴다.
// 오늘 · 날짜별 · 전체 합계(딴 돈 · 잃은 돈 · 앉은 횟수)와 최근 기록을 보여 주는 용도. 사이트 저장소(kv)에 'wonHistory' 로 저장.
const { kstDay } = require('./won-daily');

const RECENT = 100; // 아이디마다 최근 기록 몇 개까지
const DAYS = 60;    // 날짜별 합계 며칠치까지

const blank = () => ({ in: 0, out: 0, win: 0, lose: 0, n: 0 });
function addTo(s, inn, out) {
  s.in += inn; s.out += out; s.n += 1;
  if (out > inn) s.win += out - inn; else s.lose += inn - out;
}

function createWonHistory({ now = Date.now, kv = null } = {}) {
  let users = {};
  let since = null; // 기록을 시작한 날
  let timer = null;
  let loadOk = !kv; // 저장소에서 기록을 제대로 읽어 왔나 (못 읽었으면 장부 바로잡기·덮어쓰기를 하지 않음)
  const write = () => (kv ? Promise.resolve(kv.set('wonHistory', { since, users })).catch(() => {}) : Promise.resolve());
  const save = () => {
    if (!kv || timer) return;
    timer = setTimeout(() => { timer = null; write(); }, 1500);
    if (timer.unref) timer.unref();
  };
  const ready = kv ? Promise.resolve().then(() => kv.get('wonHistory')).then((v) => {
    loadOk = true;
    if (v && v.users && typeof v.users === 'object') { users = { ...v.users, ...users }; since = v.since || since; }
  }).catch(() => {}) : Promise.resolve();

  return {
    ready,
    loadOk: () => loadOk,
    /** 자리에서 일어남(나가기 · 게임 끝 · 방이 사라짐): 넣은 돈 inn · 가지고 나간 돈 out (원)
     *  실제 돈 토너먼트는 kind 'tourney' · place 순위 (넣은 돈 = 참가비 합계, 가지고 나간 돈 = 받은 상금) */
    record(userId, { code = '', game = 'holdem', inn = 0, out = 0, kind = '', place = 0 } = {}) {
      inn = Math.max(0, Math.round(inn || 0)); out = Math.max(0, Math.round(out || 0));
      if (!userId || (!inn && !out)) return;
      const t = now();
      const day = kstDay(t);
      if (!since) since = day;
      const u = users[userId] || (users[userId] = { tot: blank(), days: {}, recent: [] });
      addTo(u.tot, inn, out);
      addTo(u.days[day] || (u.days[day] = blank()), inn, out);
      const keys = Object.keys(u.days).sort();
      for (const k of keys.slice(0, Math.max(0, keys.length - DAYS))) delete u.days[k];
      const e = { t, code, game, in: inn, out };
      if (kind === 'tourney') { e.kind = 'tourney'; if (place > 0) e.place = Math.floor(place); }
      u.recent.unshift(e);
      if (u.recent.length > RECENT) u.recent.length = RECENT;
      save();
    },
    /** 한 아이디의 기록: 오늘 · 최근 7일 · 전체 · 최근 기록 */
    view(userId) {
      const u = users[userId];
      const today = kstDay(now());
      const net = (s) => ({ ...s, net: s.out - s.in });
      const days = [];
      for (let i = 0; i < 7; i++) {
        const d = kstDay(now() - i * 86400e3);
        if (u && u.days[d]) days.push({ day: d, ...net(u.days[d]) });
      }
      return {
        since: since || today,
        today: net((u && u.days[today]) || blank()),
        total: net((u && u.tot) || blank()),
        days,
        recent: u ? u.recent.slice(0, 50) : [],
      };
    },
    /** 그날 아이디별 (넣은 돈 − 가지고 나간 돈) — 장부 바로잡기용 */
    dayNets(day) {
      const out = {};
      for (const [id, u] of Object.entries(users)) { const s = u && u.days && u.days[day]; if (s) out[id] = (s.in || 0) - (s.out || 0); }
      return out;
    },
    /** 한 아이디의 그날 (넣은 돈 − 가지고 나간 돈) — 하루 장부가 이보다 크게 남아 있으면 바로잡는 데 씀 */
    dayNet(userId, day) {
      const u = users[userId];
      const s = u && u.days && u.days[day];
      return s ? (s.in || 0) - (s.out || 0) : 0;
    },
    async flush() { if (timer) { clearTimeout(timer); timer = null; } await write(); },
  };
}

module.exports = { createWonHistory };
