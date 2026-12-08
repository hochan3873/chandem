'use strict';
// 브라우저 옮겨 가기 (카톡·인스타 등 앱 안 화면 · 삼성 인터넷 → 크롬·사파리): 로그인 · 칩 · 진행 기록을 한 번만 넘겨주는 짧은 보관함
//  앱 안 화면과 크롬은 저장 공간(localStorage)이 따로라서, 그냥 옮기면 로그인이 풀리고 손님 칩 · 랑방 진행이 안 보인다.
//  옮기기 직전에 저장 공간을 여기 잠깐(10분) 맡기고, 새 브라우저가 주소의 번호(?ho=)로 한 번 찾아간다. 찾아가면 바로 지운다.
//  · 번호는 맞히기 불가능한 길이(무작위 18바이트) · 한 번 쓰면 끝 · 메모리에만 두고 서버가 다시 켜지면 사라진다
//  · 우리 게임 저장 이름(chandem: · gw: · langbang: · lb:)만 받는다
const crypto = require('crypto');

const KEY_OK = /^(chandem:|gw:|langbang:|lb:)/;
const CODE_OK = /^[A-Za-z0-9_-]{20,64}$/;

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
  const hits = new Map(); // 'p' / 'c' + ip → [시각]

  function drop(code, e) { box.delete(code); total -= e.bytes; }
  function sweep() {
    const t = now();
    for (const [code, e] of box) if (t - e.at >= ttlMs) drop(code, e);
  }
  function limited(kind, ip, max) {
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
  }
  // 받을 것만 골라 담기: 이름이 우리 게임 것이고 값이 글자인 것만
  function clean(data) {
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
  /** 맡기기 → { code } · 실패하면 { status, message } */
  function put(data) {
    sweep();
    const d = clean(data);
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
    const ipOf = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const no = (res, status, message) => res.status(status).json({ ok: false, message });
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
    // 본문이 너무 크거나 JSON 이 깨졌을 때도 JSON 으로 답한다
    // eslint-disable-next-line no-unused-vars
    r.use((err, req, res, next) => no(res, err && err.status === 413 ? 413 : 400, '보낼 수 없어요'));
    return r;
  }

  return { put, claim, router, size: () => box.size, bytes: () => total };
}

module.exports = { createHandoff };
