'use strict';
// 하루 칩 한도 (12/28 사장님 「칩으로 한도 정해 놔야지」) — 친구 방 일반 게임(홀덤 · 섯다)에서 하루에 잃을 수 있는 칩. 칩으로만 센다.
//  · 쓴 칩 = 오늘 넣은 칩(시작 칩 · 리바인 · 칩 추가) − 가지고 나온 칩 (게임이 끝났거나 방을 나간 자리만) · 한국 시간 밤 12시에 새로
//  · 게임마다 '지금까지 넣은 칩 · 가지고 나온 칩'을 통째로 덮어쓴다 (더하고 빼지 않음) → 같은 칩이 두 번 세어지지 않고, 서버가 다시 켜져도 방이 다시 적어 맞춘다
//  · 사람은 로그인 아이디로, 같은 기기에서 쓴 아이디 · 손님은 한 사람으로 묶는다. 인터넷 주소(IP)로는 묶지 않는다 (통신사 공유 주소라 모르는 사람과 합쳐짐)
const crypto = require('crypto');

const KST = 9 * 3600e3;
const MIN = 1000;
const MAX = 100000000;
const DEFAULT = 30000;
const validDev = (d) => typeof d === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(d);

function createChipDaily({ kv = null, now = Date.now, delay = 1500, retryMs = 15000 } = {}) {
  let games = {}; // { 게임 번호: { at, rows: [{ u, d, in, out }] } }
  let day = null;
  let limit = { all: DEFAULT, mine: null }; // mine: 사장님 아이디만 따로 (없으면 모두와 같음)
  let limitLoaded = !kv;
  let timer = null;
  let dirty = false;
  let chain = Promise.resolve();

  const today = () => new Date(now() + KST).toISOString().slice(0, 10);
  function roll() { const t = today(); if (t !== day) { day = t; games = {}; } return day; }
  const devKey = (dev) => (validDev(dev) ? crypto.createHash('sha256').update(`${roll()}|${dev}`).digest('hex').slice(0, 20) : null); // 기기 표시는 그대로 저장하지 않음 (날마다 다른 글자)

  const num = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= MIN && n <= MAX ? n : null; };
  function cleanLimit(v) { return { all: num(v && v.all) || DEFAULT, mine: (v && num(v.mine)) || null }; }

  /** 저장소 것과 합치기: 같은 게임은 나중에 적은 쪽 */
  function absorb(v) {
    roll();
    if (!v || v.day !== day || !v.games || typeof v.games !== 'object') return;
    for (const [id, g] of Object.entries(v.games)) if (g && Array.isArray(g.rows) && (!games[id] || (g.at || 0) > games[id].at)) games[id] = g;
  }
  async function loadLimit() {
    if (limitLoaded) return;
    const v = await kv.get('chipLimit');
    if (!limitLoaded) { if (v) limit = cleanLimit(v); limitLoaded = true; }
  }
  async function saveOnce() {
    try {
      absorb(await kv.get('chipDaily')); // 못 읽으면 덮지 않고 나중에 다시
      dirty = false;
      await kv.set('chipDaily', { day, games });
    } catch (e) { dirty = true; later(retryMs); }
  }
  function flush() {
    if (!kv) return Promise.resolve();
    if (timer) { clearTimeout(timer); timer = null; }
    chain = chain.then(() => (dirty ? saveOnce() : null));
    return chain;
  }
  function later(ms = delay) {
    if (!kv || timer) return;
    timer = setTimeout(() => { timer = null; flush(); }, ms);
    if (timer.unref) timer.unref();
  }
  async function load() {
    try { await loadLimit(); absorb(await kv.get('chipDaily')); } catch (e) {
      console.error('[chip daily] 읽기 실패, 다시 함:', e.message);
      const t = setTimeout(load, retryMs); if (t.unref) t.unref();
    }
  }
  const ready = kv ? load() : Promise.resolve();

  /** 한 게임의 오늘 장부를 통째로 다시 적는다. rows: [{ uid, dev, id, in, out }] */
  function setGame(id, rows) {
    roll();
    const next = rows.map((r) => ({ u: r.uid ? `u:${r.uid}` : `g:${r.id}`, d: devKey(r.dev), in: r.in, out: r.out }));
    const old = games[id];
    if (old ? JSON.stringify(old.rows) === JSON.stringify(next) : !next.length) return;
    games[id] = { at: Math.max(now(), old ? old.at + 1 : 0), rows: next, ...(old && old.void ? { void: true } : null) };
    dirty = true;
    later();
  }
  /** 오늘 쓴 칩 (딴 채로 끝낸 날은 0보다 작을 수 있음 — 그날만 그만큼 더 칠 수 있음) */
  function used({ uid, dev, id }) {
    roll();
    const rows = Object.values(games).flatMap((g) => (g.void ? [] : g.rows));
    const us = new Set([uid ? `u:${uid}` : id ? `g:${id}` : null].filter(Boolean));
    const ds = new Set([devKey(dev)].filter(Boolean));
    for (let n = -1; n !== us.size + ds.size;) {
      n = us.size + ds.size;
      for (const r of rows) if (us.has(r.u) || (r.d && ds.has(r.d))) { us.add(r.u); if (r.d) ds.add(r.d); }
    }
    return rows.reduce((a, r) => a + (us.has(r.u) ? r.in - r.out : 0), 0);
  }
  /** 없는 판으로 / 되돌리기: 그 방에서 endedAt 에 끝난 게임을 오늘 셈에서 뺀다 (오늘 장부에 없으면 false) */
  function setVoid(code, endedAt, on) {
    roll();
    const startOf = (id) => Number(id.slice(code.length + 1));
    const id = Object.keys(games).filter((k) => k.startsWith(`${code}-`) && startOf(k) <= endedAt).sort((a, b) => startOf(b) - startOf(a))[0];
    if (!id) return false;
    const g = games[id];
    games[id] = { at: Math.max(now(), g.at + 1), rows: g.rows, ...(on ? { void: true } : null) };
    dirty = true;
    later(0);
    return true;
  }
  const capFor = (owner) => (owner && limit.mine) || limit.all;
  /** 이 설정으로는 방을 만들 수 없는 이유 (시작 칩이 하루 한도보다 큼) */
  function roomWhy(s, owner) {
    if (!s || s.mode === 'tournament' || s.game === 'omok') return null;
    const cap = capFor(owner);
    return s.startChips > cap ? `시작 칩이 하루 칩 한도(${cap.toLocaleString()}칩)보다 커요 · 시작 칩을 줄여 주세요` : null;
  }
  async function setLimit({ all, mine } = {}) {
    const a = num(all);
    const m = mine === null || mine === undefined || mine === '' ? null : num(mine);
    if (!a || (mine && !m)) throw new Error(`한도는 ${MIN.toLocaleString()}칩에서 ${MAX.toLocaleString()}칩 사이로 정해 주세요`);
    const next = { all: a, mine: m };
    if (kv) await kv.set('chipLimit', next);
    limit = next; limitLoaded = true;
    return { ...limit };
  }

  return { ready, today: roll, setGame, used, setVoid, capFor, roomWhy, limit: () => ({ ...limit }), setLimit, flush };
}

module.exports = { createChipDaily, DEFAULT, MIN, MAX };
