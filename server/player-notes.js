'use strict';
// 상대 메모 · 색깔 표시 (12/11 e — 사장님 친구 「상대 누르고 메모하는 거랑 색깔 표시하는 거」, 포커 사이트의 플레이어 노트처럼)
// - 메모는 쓴 사람만 본다. 로그인한 사람은 계정마다 저장소(kv)에 'hnote:<계정 번호>' 로 저장 → 폰 · PC 어디서나 같음
//   (로그인 안 한 사람은 그 기기에만 저장 — 화면 쪽 localStorage)
// - 상대를 가리키는 열쇠: 계정이 있는 사람은 계정 번호를 섞은 짧은 글자(nk · 닉네임을 바꿔도 메모가 따라감),
//   손님 · 봇은 'n:' + 이름
// - 요청마다 저장소에서 읽고 → 고치고 → 저장한다 (서버 안에 따로 들고 있지 않음 → 배포 때 두 서버가 겹쳐도 덮어쓸 것이 없음)
const crypto = require('crypto');

const COLORS = ['r', 'o', 'y', 'g', 's', 'b', 'p', 'k']; // 빨강 · 주황 · 노랑 · 초록 · 하늘 · 파랑 · 보라 · 분홍 (화면 쪽 NOTE_COLORS 와 같은 순서)
const MEMO_MAX = 200;
const NAME_MAX = 24;
const KEEP = 500; // 한 사람이 남길 수 있는 메모 수 (넘으면 가장 오래 안 고친 것부터 지움)

/** 계정 번호 → 화면에 보내는 상대 열쇠 (계정 번호 자체는 안 보냄) */
const keyCache = new Map(); // 방 화면을 보낼 때마다 계산하지 않게
function noteKey(userId) {
  const id = String(userId);
  let k = keyCache.get(id);
  if (!k) {
    k = 'u' + crypto.createHash('sha256').update('chandem-note:' + id).digest('hex').slice(0, 12);
    if (keyCache.size > 5000) keyCache.clear();
    keyCache.set(id, k);
  }
  return k;
}
const validKey = (k) => typeof k === 'string' && (/^u[0-9a-f]{12}$/.test(k) || (/^n:/.test(k) && k.length > 2 && k.length <= 2 + NAME_MAX));

function createPlayerNotes({ kv = null, now = Date.now } = {}) {
  const keyOf = (uid) => 'hnote:' + uid;
  let chain = Promise.resolve(); // 한 서버 안에서는 저장을 한 번에 하나씩 (같은 사람이 빨리 두 번 눌러도 섞이지 않게)

  async function read(uid) {
    if (!kv) return {};
    const v = await kv.get(keyOf(uid));
    return v && typeof v === 'object' && v.notes && typeof v.notes === 'object' ? v.notes : {};
  }

  /** 내 메모 전부: { 열쇠: { c: 색, m: 메모, n: 마지막으로 본 이름, at } } */
  async function list(uid) {
    if (!uid) return {};
    return read(uid);
  }

  /** 메모 하나 저장 (색 · 메모가 둘 다 비면 지움) → 저장한 값 (지웠으면 null) */
  function save(uid, { k, c, m, n } = {}) {
    if (!uid) return Promise.reject(new Error('로그인한 다음에 저장할 수 있어요'));
    if (!validKey(k)) return Promise.reject(new Error('메모할 상대를 찾지 못했어요'));
    const color = COLORS.includes(c) ? c : '';
    const memo = String(m == null ? '' : m).replace(/\r\n?/g, '\n').slice(0, MEMO_MAX);
    const name = String(n == null ? '' : n).slice(0, NAME_MAX);
    const run = async () => {
      const notes = { ...(await read(uid)) };
      let out = null;
      if (!color && !memo.trim()) delete notes[k];
      else {
        out = { c: color, m: memo, n: name || (notes[k] && notes[k].n) || '', at: now() };
        notes[k] = out;
        const ks = Object.keys(notes);
        if (ks.length > KEEP) ks.sort((a, b) => (notes[a].at || 0) - (notes[b].at || 0)).slice(0, ks.length - KEEP).forEach((x) => { delete notes[x]; });
      }
      if (kv) await kv.set(keyOf(uid), { notes });
      return out;
    };
    const p = chain.then(run, run);
    chain = p.catch(() => {});
    return p;
  }

  return { list, save };
}

module.exports = { createPlayerNotes, noteKey, NOTE_COLORS: COLORS, MEMO_MAX };
