'use strict';
// 실제 돈(원) 하루 상한 장부: 한 아이디의 오늘(한국 날짜) 순손실(넣은 돈 − 가지고 나간 돈)을 모든 방에 걸쳐 합산한다.
// 딴 돈을 가지고 나가면 마이너스가 되어 그날은 그만큼 더 넣을 수 있다 (하루에 한도(12/12부터 3만 원) 넘게 잃지만 않게).
// 방을 바꿔도 이어지고, 한국 시간 0시에 누구나 0에서 새로 시작. 사이트 저장소(kv)에 'wonDaily' 로 저장.
// 딴 돈(마이너스)도 그날만 — 0시가 지나면 다음 날로 넘기지 않는다 (사장님 12/12: 딴 돈이 계속 쌓여 한도가 계속 풀림 → 하루 한도 고정, 딴 날만 풀림 · 같은 날 한도도 5만 → 3만).
// (12/08~12/12 에는 딴 돈을 다음 날로 넘겼음)
// 같은 인터넷(IP)에서 실제 돈 방에 들어와 돈을 넣은 아이디끼리는 그날 한도를 같이 쓴다 (사장님 12/12 「앉을 때 IP」: 아이디를 여러 개 만들어 한도를 피하지 못하게).
//  · IP 는 그대로 적지 않고 그날만 쓰는 무작위 값을 섞은 지문으로만 적는다 · 0시에 지문 · 묶음 모두 새로
//  · 집 · 회사 안쪽 주소(10.x · 192.168.x · 127.0.0.1 등)는 묶지 않음 (서버가 진짜 IP 를 못 받은 경우 모두가 한 묶음이 되지 않게)
const crypto = require('crypto');
const KST = 9 * 3600e3;
const kstDay = (t) => new Date(t + KST).toISOString().slice(0, 10);

const HEAL_TOL = 100; // 반올림 차이 (원) — 이보다 크게 어긋날 때만 바로잡음

/** 묶지 않는 IP: 비었거나 안쪽 주소 */
function localIp(ip) {
  const s = String(ip || '').trim().toLowerCase().replace(/^::ffff:/, '');
  if (!s || s === 'unknown' || s === '::1' || s === '::') return true;
  const m = s.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (m) {
    const a = +m[1], b = +m[2];
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  return /^(fc|fd|fe8|fe9|fea|feb)/.test(s);
}
const newSalt = () => crypto.randomBytes(12).toString('base64url');

function createWonDaily({ now = Date.now, kv = null } = {}) {
  let day = kstDay(now());
  let used = {};
  let ips = {}; // 오늘: IP 지문 → [그 인터넷에서 돈을 넣은 아이디]
  let salt = newSalt(); // 오늘만 쓰는 무작위 값 (지문을 만들 때 섞음 · 0시에 새로)
  let timer = null;
  let loadOk = !kv; // 저장소에서 장부를 제대로 읽어 왔나 (못 읽었으면 빈 장부로 저장소를 덮지 않게)
  // 바로잡기 기준: (아이디, 날짜) → 그날 넣은 돈의 최대치 (기록 + 지금 앉아 있는 방 + 진행 중 토너먼트) · 없으면 안 고침
  let bound = null;
  const healed = []; // 최근에 바로잡은 내역 (운영자 화면용)
  const write = () => (kv ? Promise.resolve(kv.set('wonDaily', { day, used, ips, salt })).catch(() => {}) : Promise.resolve());
  const save = () => {
    if (!kv || timer) return;
    timer = setTimeout(() => { timer = null; write(); }, 1500);
    if (timer.unref) timer.unref();
  };
  const roll = () => { const d = kstDay(now()); if (d !== day) { day = d; used = {}; ips = {}; salt = newSalt(); save(); } }; // 0시: 잃은 돈 · 딴 돈 · 같은 IP 묶음 모두 새로
  const ipKey = (ip) => (localIp(ip) ? null : crypto.createHash('sha256').update(salt + '|' + String(ip).trim().toLowerCase().replace(/^::ffff:/, '')).digest('base64url').slice(0, 16));
  /** 이 아이디와 오늘 한도를 같이 쓰는 아이디 (자기 포함): 오늘 이 아이디가 돈을 넣은 인터넷들 + 지금 인터넷에서 돈을 넣은 아이디 */
  const mates = (id, ip) => {
    const out = new Set(id ? [id] : []);
    const k = ipKey(ip);
    for (const [kk, list] of Object.entries(ips)) {
      if (kk === k || (id && list.includes(id))) for (const x of list) out.add(x);
    }
    return [...out];
  };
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
    if (v.day !== day) return; // 지난날 장부는 버림 (딴 돈도 그날만)
    for (const [k, n] of Object.entries(v.used)) used[k] = (used[k] || 0) + (Number(n) || 0);
    // 같은 IP 묶음: 저장된 지문은 그때의 무작위 값으로 만든 것 → 아직 아무도 안 묶였으면 그 값을 이어 씀 (이미 묶였으면 같은 값일 때만 합침)
    if (v.ips && typeof v.ips === 'object' && typeof v.salt === 'string') {
      if (!Object.keys(ips).length) salt = v.salt;
      if (v.salt === salt) {
        for (const [k, list] of Object.entries(v.ips)) {
          if (!Array.isArray(list)) continue;
          const cur = ips[k] || (ips[k] = []);
          for (const x of list) if (typeof x === 'string' && !cur.includes(x)) cur.push(x);
        }
      }
    }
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
    /** 가지고 나간 돈을 돌려 적는다 (순손실이 줄어듦 · 딴 만큼 마이너스도 됨 → 그날은 그만큼 한도가 늘어남) */
    credit(userId, won) { if (!userId || !(won > 0)) return; roll(); used[userId] = (used[userId] || 0) - won; save(); },
    /** 장부를 직접 고침 (한 번만 하는 바로잡기용) */
    set(userId, won) { if (!userId || !Number.isFinite(won)) return; roll(); if (won) used[userId] = won; else delete used[userId]; save(); },
    /** 이 아이디가 지금 이 인터넷(IP)에서 돈을 넣었다고 적어 둠 (오늘 이 IP 의 다른 아이디와 한도를 같이 씀) · 안쪽 주소는 안 적음 */
    link(userId, ip) {
      if (!userId) return;
      roll();
      const k = ipKey(ip);
      if (!k) return;
      const list = ips[k] || (ips[k] = []);
      if (list.includes(userId)) return;
      list.push(userId);
      save();
    },
    /** 오늘 한도를 같이 쓰는 아이디 (자기 포함) */
    mates(userId, ip) { roll(); return mates(userId, ip); },
    /** 묶인 아이디 모두의 오늘 순손실 합 (원) — 묶인 게 없으면 used 와 같음 */
    groupUsed(userId, ip) {
      roll();
      let n = 0;
      for (const id of mates(userId, ip)) { heal(id); n += used[id] || 0; }
      return n;
    },
    /** 오늘 묶음 수 (운영자 확인용 · IP 는 안 보임) */
    ipGroups() { roll(); return Object.values(ips).filter((l) => l.length > 1).map((l) => l.slice()); },
    /** 오늘 장부 전체 { 아이디: 순손실 } */
    all() { roll(); return { ...used }; },
    /** 오늘 한국 날짜 (예: 2026-12-08) */
    today() { roll(); return day; },
    async flush() { if (timer) { clearTimeout(timer); timer = null; } await write(); },
  };
}

module.exports = { createWonDaily, kstDay, localIp };
