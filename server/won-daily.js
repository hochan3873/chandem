'use strict';
// 실제 돈(원) 하루 상한 장부: 한 아이디의 오늘(한국 날짜) 순손실(넣은 돈 − 가지고 나간 돈)을 모든 방에 걸쳐 합산한다.
// 딴 돈을 가지고 나가면 마이너스가 되어 그만큼 더 넣을 수 있다 (하루에 5만 원 넘게 잃지만 않게).
// 방을 바꿔도 이어지고, 한국 시간 0시에 새로 시작. 사이트 저장소(kv)에 'wonDaily' 로 저장.
const KST = 9 * 3600e3;
const kstDay = (t) => new Date(t + KST).toISOString().slice(0, 10);

function createWonDaily({ now = Date.now, kv = null } = {}) {
  let day = kstDay(now());
  let used = {};
  let timer = null;
  const roll = () => { const d = kstDay(now()); if (d !== day) { day = d; used = {}; } };
  const write = () => (kv ? Promise.resolve(kv.set('wonDaily', { day, used })).catch(() => {}) : Promise.resolve());
  const save = () => {
    if (!kv || timer) return;
    timer = setTimeout(() => { timer = null; write(); }, 1500);
    if (timer.unref) timer.unref();
  };
  const ready = kv ? Promise.resolve().then(() => kv.get('wonDaily')).then((v) => {
    if (v && v.day === kstDay(now()) && v.used && typeof v.used === 'object') {
      day = v.day;
      for (const [k, n] of Object.entries(v.used)) used[k] = (used[k] || 0) + (Number(n) || 0);
    }
  }).catch(() => {}) : Promise.resolve();
  return {
    ready,
    used(userId) { roll(); return used[userId] || 0; },
    add(userId, won) { if (!userId || !(won > 0)) return; roll(); used[userId] = (used[userId] || 0) + won; save(); },
    /** 가지고 나간 돈을 돌려 적는다 (순손실이 줄어듦 · 딴 만큼 마이너스도 됨) */
    credit(userId, won) { if (!userId || !(won > 0)) return; roll(); used[userId] = (used[userId] || 0) - won; save(); },
    /** 오늘 한국 날짜 (예: 2026-12-08) */
    today() { roll(); return day; },
    async flush() { if (timer) { clearTimeout(timer); timer = null; } await write(); },
  };
}

module.exports = { createWonDaily, kstDay };
