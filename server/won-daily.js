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

function createWonDaily({ now = Date.now, kv = null } = {}) {
  let day = kstDay(now());
  let used = {};
  let timer = null;
  const write = () => (kv ? Promise.resolve(kv.set('wonDaily', { day, used })).catch(() => {}) : Promise.resolve());
  const save = () => {
    if (!kv || timer) return;
    timer = setTimeout(() => { timer = null; write(); }, 1500);
    if (timer.unref) timer.unref();
  };
  const roll = () => { const d = kstDay(now()); if (d !== day) { day = d; used = carry(used); save(); } };
  const ready = kv ? Promise.resolve().then(() => kv.get('wonDaily')).then((v) => {
    if (!(v && v.used && typeof v.used === 'object')) return;
    roll();
    const from = v.day === day ? v.used : carry(v.used); // 지난날 장부면 딴 돈만 이어받음
    for (const [k, n] of Object.entries(from)) used[k] = (used[k] || 0) + (Number(n) || 0);
  }).catch(() => {}) : Promise.resolve();
  return {
    ready,
    used(userId) { roll(); return used[userId] || 0; },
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
