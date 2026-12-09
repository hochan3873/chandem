'use strict';
// 브라우저 옮겨 가기 (카톡·인스타 등 앱 안 화면 · 삼성 인터넷 → 크롬·사파리): 로그인 · 칩 · 진행 기록을 한 번만 넘겨주는 짧은 보관함
//  앱 안 화면과 크롬은 저장 공간(localStorage)이 따로라서, 그냥 옮기면 로그인이 풀리고 손님 칩 · 랑방 진행이 안 보인다.
//  옮기기 직전에 저장 공간을 여기 잠깐(10분) 맡기고, 새 브라우저가 주소의 번호(?ho=)로 한 번 찾아간다. 찾아가면 바로 지운다.
//  · 번호는 맞히기 불가능한 길이(무작위 18바이트) · 한 번 쓰면 끝 · 메모리에만 두고 서버가 다시 켜지면 사라진다
//  · 우리 게임 저장 이름(chandem: · gw: · langbang: · lb:)만 받는다
//
// 아이폰 홈 화면 아이콘 (createPair): 아이폰은 「홈 화면에 추가」로 만든 아이콘도 사파리와 저장 공간이 따로다.
//  사파리 화면이 기기 번호(무작위 18바이트 · 그 폰 사파리에만 있음)를 정해 두고, 설치 안내를 연 뒤 하루 동안은 화면이 가려질 때마다
//  저장 공간을 여기 올려 둔다(마지막으로 올린 뒤 30분 보관). 설치 정보(manifest)의 첫 주소에 그 번호를 넣어 주니(server/index.js),
//  새로 생긴 아이콘을 처음 열면 그 번호로 한 번 찾아간다. 허브 · 홀덤 · 랑방 아이콘이 따로라서 종류마다 한 번씩.
const crypto = require('crypto');

const KEY_OK = /^(chandem:|gw:|langbang:|lb:)/;
const CODE_OK = /^[A-Za-z0-9_-]{20,64}$/;
const PAIR_OK = CODE_OK; // 기기 번호 (사파리가 정한 무작위 18바이트)
const PAIR_KINDS = new Set(['hub', 'holdem', 'langbang']); // 아이콘 종류 (저장 공간이 아이콘마다 따로)

// IP 하나가 정해진 시간 동안 몇 번 했나 → 넘었나
function makeLimiter(windowMs, now) {
  const hits = new Map(); // 종류 + ip → [시각]
  return function limited(kind, ip, max) {
    const t = now();
    const k = kind + ip;
    const list = (hits.get(k) || []).filter((x) => t - x < windowMs);
    list.push(t);
    hits.set(k, list);
    if (hits.size > 5000) {
      for (const [kk, l] of hits) if (!l.length || t - l[l.length - 1] >= windowMs) hits.delete(kk);
      if (hits.size > 5000) hits.clear();
    }
    return list.length > max;
  };
}
// 받을 것만 골라 담기: 이름이 우리 게임 것이고 값이 글자인 것만
function cleanData(data, maxKeys) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const out = {};
  let n = 0;
  for (const [k, v] of Object.entries(data)) {
    if (k.length > 200 || !KEY_OK.test(k) || typeof v !== 'string') continue;
    if (++n > maxKeys) return null;
    out[k] = v;
  }
  return n ? out : null;
}
const ipOf = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
const no = (res, status, message) => res.status(status).json({ ok: false, message });
// 본문이 너무 크거나 JSON 이 깨졌을 때도 JSON 으로 답한다
// eslint-disable-next-line no-unused-vars
const jsonErrors = (err, req, res, next) => no(res, err && err.status === 413 ? 413 : 400, '보낼 수 없어요');

function createHandoff({
  ttlMs = 10 * 60 * 1000, // 맡긴 뒤 10분 지나면 지움
  maxBytes = 400 * 1024, // 한 번에 맡길 수 있는 크기
  maxTotal = 24 * 1024 * 1024, // 전부 합친 크기 (서버 메모리 보호)
  maxEntries = 800,
  maxKeys = 600,
  putPerIp = 30, // IP 하나가 10분 동안 맡길 수 있는 횟수
  claimPerIp = 80, // IP 하나가 10분 동안 찾아갈 수 있는 횟수
  windowMs = 10 * 60 * 1000,
  now = Date.now,
} = {}) {
  const box = new Map(); // code → { data, bytes, at }
  let total = 0;
  const limited = makeLimiter(windowMs, now);

  function drop(code, e) { box.delete(code); total -= e.bytes; }
  function sweep() {
    const t = now();
    for (const [code, e] of box) if (t - e.at >= ttlMs) drop(code, e);
  }
  /** 맡기기 → { code } · 실패하면 { status, message } */
  function put(data) {
    sweep();
    const d = cleanData(data, maxKeys);
    if (!d) return { status: 400, message: '맡길 게 없어요' };
    const bytes = Buffer.byteLength(JSON.stringify(d));
    if (bytes > maxBytes) return { status: 413, message: '너무 커요' };
    if (box.size >= maxEntries || total + bytes > maxTotal) return { status: 503, message: '잠시 후 다시 해 주세요' };
    const code = crypto.randomBytes(18).toString('base64url');
    box.set(code, { data: d, bytes, at: now() });
    total += bytes;
    return { code };
  }
  /** 찾아가기 (한 번만) → 맡긴 것 · 없거나 지났으면 null */
  function claim(code) {
    sweep();
    const c = String(code || '');
    const e = CODE_OK.test(c) ? box.get(c) : null;
    if (!e) return null;
    drop(c, e);
    return e.data;
  }

  function router(express) {
    const r = express.Router();
    r.use(express.json({ limit: maxBytes + 4096 }));
    r.post('/', (req, res) => {
      if (limited('p', ipOf(req), putPerIp)) return no(res, 429, '잠시 후 다시 해 주세요');
      const out = put(req.body && req.body.data);
      if (!out.code) return no(res, out.status, out.message);
      res.set('Cache-Control', 'no-store');
      res.json({ ok: true, code: out.code });
    });
    r.post('/claim', (req, res) => {
      if (limited('c', ipOf(req), claimPerIp)) return no(res, 429, '잠시 후 다시 해 주세요');
      const data = claim(req.body && req.body.code);
      if (!data) return no(res, 404, '없거나 지났어요');
      res.set('Cache-Control', 'no-store');
      res.json({ ok: true, data });
    });
    r.use(jsonErrors);
    return r;
  }

  return { put, claim, router, size: () => box.size, bytes: () => total };
}

/**
 * 아이폰 홈 화면 아이콘이 사파리의 로그인 · 칩 · 진행을 이어받는 보관함 (기기 번호마다 하나)
 *  put(id, data, keep): 올리기 · 새로 올리면 아이콘들이 다시 한 번씩 찾아갈 수 있다
 *    keep: 이번에 크기 때문에 못 올린 이름들 → 그것만 지난번 것을 그대로 둔다 (나머지는 이번 것으로 바꿈 = 지운 것은 지워짐)
 *  claim(id, kind): 아이콘 종류(hub · holdem · langbang)마다 한 번만
 */
function createPair({
  ttlMs = 30 * 60 * 1000, // 마지막으로 올린 뒤 30분
  maxBytes = 400 * 1024,
  maxTotal = 16 * 1024 * 1024,
  maxEntries = 500,
  maxKeys = 600,
  putPerIp = 120, // 화면이 가려질 때마다 올라와서 넉넉히 (같은 내용은 화면 쪽에서 안 보냄)
  claimPerIp = 80,
  windowMs = 10 * 60 * 1000,
  now = Date.now,
} = {}) {
  const box = new Map(); // 기기 번호 → { data, bytes, at, got: Set(종류) }
  let total = 0;
  const limited = makeLimiter(windowMs, now);
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  function drop(id, e) { box.delete(id); total -= e.bytes; }
  function sweep() {
    const t = now();
    for (const [id, e] of box) if (t - e.at >= ttlMs) drop(id, e);
  }
  /** 올리기 → { ok: true } · 실패하면 { status, message } */
  function put(id, data, keep) {
    sweep();
    const i = String(id || '');
    if (!PAIR_OK.test(i)) return { status: 400, message: '번호가 이상해요' };
    let d = cleanData(data, maxKeys);
    if (!d) return { status: 400, message: '맡길 게 없어요' };
    const old = box.get(i);
    if (old && Array.isArray(keep) && keep.length) {
      const m = {};
      let n = 0;
      for (const k of keep.slice(0, maxKeys)) {
        if (typeof k !== 'string' || !has(old.data, k) || has(d, k)) continue;
        m[k] = old.data[k]; n++;
      }
      if (n) {
        const merged = { ...m, ...d };
        // 합쳐서 너무 크면 이번 것만 (꼭 챙길 것은 화면 쪽에서 맨 마지막까지 남겨서 보낸다)
        if (Object.keys(merged).length <= maxKeys && Buffer.byteLength(JSON.stringify(merged)) <= maxBytes) d = merged;
      }
    }
    const bytes = Buffer.byteLength(JSON.stringify(d));
    if (bytes > maxBytes) return { status: 413, message: '너무 커요' };
    const rest = total - (old ? old.bytes : 0);
    if ((!old && box.size >= maxEntries) || rest + bytes > maxTotal) return { status: 503, message: '잠시 후 다시 해 주세요' };
    if (old) drop(i, old);
    box.set(i, { data: d, bytes, at: now(), got: new Set() });
    total += bytes;
    return { ok: true };
  }
  /** 아이콘이 찾아가기 (종류마다 한 번) → 올려 둔 것 · 없거나 · 지났거나 · 이미 찾아갔으면 null */
  function claim(id, kind) {
    sweep();
    const i = String(id || '');
    const k = String(kind || '');
    if (!PAIR_OK.test(i) || !PAIR_KINDS.has(k)) return null;
    const e = box.get(i);
    if (!e || e.got.has(k)) return null;
    e.got.add(k);
    return e.data;
  }

  function router(express) {
    const r = express.Router();
    r.use(express.json({ limit: maxBytes + 48 * 1024 })); // 못 올린 이름 목록(keep)까지
    r.post('/', (req, res) => {
      if (limited('p', ipOf(req), putPerIp)) return no(res, 429, '잠시 후 다시 해 주세요');
      const b = req.body || {};
      const out = put(b.id, b.data, b.keep);
      if (!out.ok) return no(res, out.status, out.message);
      res.set('Cache-Control', 'no-store');
      res.json({ ok: true });
    });
    r.post('/claim', (req, res) => {
      if (limited('c', ipOf(req), claimPerIp)) return no(res, 429, '잠시 후 다시 해 주세요');
      const b = req.body || {};
      const data = claim(b.id, b.kind);
      if (!data) return no(res, 404, '없거나 지났어요');
      res.set('Cache-Control', 'no-store');
      res.json({ ok: true, data });
    });
    r.use(jsonErrors);
    return r;
  }

  return { put, claim, router, size: () => box.size, bytes: () => total };
}

module.exports = { createHandoff, createPair, PAIR_OK };
