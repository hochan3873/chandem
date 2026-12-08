'use strict';
// 실제 돈(원) 하루 상한 장부: 한 아이디의 오늘(한국 날짜) 순손실(넣은 돈 − 가지고 나간 돈)을 모든 방에 걸쳐 합산한다.
// 딴 돈을 가지고 나가면 마이너스가 되어 그만큼 더 넣을 수 있다 (하루에 5만 원 넘게 잃지만 않게).
// 방을 바꿔도 이어지고, 한국 시간 0시에 새로 시작. 사이트 저장소(kv)에 'wonDaily' 로 저장.
// 딴 돈(마이너스)은 0시가 지나도 그대로 이어진다 (사장님 12/08: 딴 사람도 딴 돈을 다 잃을 때까지 더 넣을 수 있게 → 돈이 돌게).
const KST = 9 * 3600e3;
const kstDay = (t) => new Date(t + KST).toISOString().slice(0, 10);

/** 날이 바뀔 때 다음 날로 넘길 몫: 딴 돈(마이너스)만, 잃은 돈은 0으로 */
const carry = (obj) => {
  const out = {};
  for (const [k, n] of Object.entries(obj || {})) if (Number(n) < 0) out[k] = Number(n);
  return out;
};

const HEAL_TOL = 100; // 반올림 차이 (원) — 이보다 크게 어긋날 때만 바로잡음

function createWonDaily({ now = Date.now, kv = null } = {}) {
  let day = kstDay(now());
  let used = {};
  let timer = null;
  let loadOk = !kv; // 저장소에서 장부를 제대로 읽어 왔나 (못 읽었으면 빈 장부로 저장소를 덮지 않게)
  // 바로잡기 기준: (아이디, 날짜) → 그날 넣은 돈의 최대치 (기록 + 지금 앉아 있는 방 + 진행 중 토너먼트) · 없으면 안 고침
  let bound = null;
  const healed = []; // 최근에 바로잡은 내역 (운영자 화면용)
  const write = () => (kv ? Promise.resolve(kv.set('wonDaily', { day, used })).catch(() => {}) : Promise.resolve());
  const save = () => {
    if (!kv || timer) return;
    timer = setTimeout(() => { timer = null; write(); }, 1500);
    if (timer.unref) timer.unref();
  };
  const roll = () => { const d = kstDay(now()); if (d !== day) { day = d; used = carry(used); save(); } };
  /** 장부가 실제 기록보다 크게 남아 있으면(서버를 다시 켤 때 예전 서버가 옛 장부를 덮어쓴 경우 등) 기록에 맞춰 낮춘다 — 올리지는 않음 */
  const heal = (id) => {
    if (!bound || !id) return false;
    const cur = used[id] || 0;
    let b;
    try { b = bound(id, day); } catch (e) { return false; }
    if (!Number.isFinite(b) || cur - b <= HEAL_TOL) return false;
    const next = Math.round(b);
    if (next) used[id] = next; else delete used[id];
    healed.unshift({ id, day, before: Math.round(cur), after: next, at: now() });
    if (healed.length > 50) healed.length = 50;
    console.log(`[wonDaily] 장부 바로잡음 ${id}: ${Math.round(cur)} → ${next}`);
    save();
    return true;
  };
  const ready = kv ? Promise.resolve().then(() => kv.get('wonDaily')).then((v) => {
    loadOk = true;
    if (!(v && v.used && typeof v.used === 'object')) return;
    roll();
    const from = v.day === day ? v.used : carry(v.used); // 지난날 장부면 딴 돈만 이어받음
    for (const [k, n] of Object.entries(from)) used[k] = (used[k] || 0) + (Number(n) || 0);
  }).catch(() => {}) : Promise.resolve();
  return {
    ready,
    /** 오늘 순손실 (원) — 읽을 때 기록보다 크게 남아 있으면 먼저 바로잡음 */
    used(userId) { roll(); heal(userId); return used[userId] || 0; },
    /** 바로잡기 없이 장부 값 그대로 (운영자 확인용) */
    raw(userId) { roll(); return used[userId] || 0; },
    /** 바로잡기 기준 함수를 건다 (서버가 방·기록을 다 읽은 뒤) · null 이면 끔 */
    setBound(fn) { bound = typeof fn === 'function' ? fn : null; },
    /** 장부 전체를 한 번 훑어 바로잡음 → 고친 아이디 수 */
    healAll() { roll(); let n = 0; for (const id of Object.keys(used)) if (heal(id)) n += 1; return n; },
    /** 최근 바로잡은 내역 [{ id, day, before, after, at }] */
    heals() { return healed.slice(); },
    loadOk: () => loadOk,
    add(userId, won) { if (!userId || !(won > 0)) return; roll(); used[userId] = (used[userId] || 0) + won; save(); },
    /** 가지고 나간 돈을 돌려 적는다 (순손실이 줄어듦 · 딴 만큼 마이너스도 됨) */
    credit(userId, won) { if (!userId || !(won > 0)) return; roll(); used[userId] = (used[userId] || 0) - won; save(); },
    /** 장부를 직접 고침 (한 번만 하는 바로잡기용) */
    set(userId, won) { if (!userId || !Number.isFinite(won)) return; roll(); if (won) used[userId] = won; else delete used[userId]; save(); },
    /** 오늘 장부 전체 { 아이디: 순손실 } */
    all() { roll(); return { ...used }; },
    /** 오늘 한국 날짜 (예: 2026-12-08) */
    today() { roll(); return day; },
    async flush() { if (timer) { clearTimeout(timer); timer = null; } await write(); },
  };
}

module.exports = { createWonDaily, kstDay };
