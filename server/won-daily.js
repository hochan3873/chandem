'use strict';
// 실제 돈(원) 하루 상한 장부: 한 아이디가 오늘(한국 날짜) 넣은 돈을 모든 방에 걸쳐 합산한다.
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
      for (const [k, n] of Object.entries(v.used)) used[k] = Math.max(used[k] || 0, 0) + (Number(n) || 0);
    }
  }).catch(() => {}) : Promise.resolve();
  return {
    ready,
    used(userId) { roll(); return used[userId] || 0; },
    add(userId, won) { if (!userId || !(won > 0)) return; roll(); used[userId] = (used[userId] || 0) + won; save(); },
    async flush() { if (timer) { clearTimeout(timer); timer = null; } await write(); },
  };
}

module.exports = { createWonDaily, kstDay };
