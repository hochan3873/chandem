'use strict';
// 실제 돈 하루 한도 (원) — 사장님 아이디만 정한다 (12/14 사장님 「마스터 계정은 자기가 한도 정할 수 있게 · 유일하게」 → 「가, 나 둘 다」)
//  · all  : 모든 사람의 하루 한도 (기본 3만 원 · 12/12 사장님) — 방 만들 때 시작 금액 · 시작 칩도 이만큼까지
//  · owner: 사장님 아이디(masters.js OWNER_ONLY) 자기 하루 한도 — null 이면 모든 사람 한도와 같음
//  · 로그인한 사람은 하루 한도가 곧 한 방에 넣을 수 있는 돈의 상한이라(room.js capLeft) 사장님 한도를 올리면 사장님만 더 넣을 수 있음
//  · 사이트 저장소(kv)에 'wonLimit' 로 저장 · 사장님인지는 서버가 로그인 아이디로만 판단 (화면이 보내는 값은 안 믿음)
const DEFAULT_ALL = 30000;
const MIN = 1000;
const MAX = 1000000; // 0 하나 잘못 쳐서 생기는 사고 막기 (100만 원)
const STEP = 1000;

let all = DEFAULT_ALL;
let owner = null;
let kv = null;
let ready = Promise.resolve();

/** 1천 원 단위 · 1천 ~ 100만 원 — 틀리면 null */
function clean(v) {
  const raw = Number(v);
  if (v === null || v === '' || !Number.isFinite(raw) || raw < MIN || raw > MAX) return null; // 1천 원보다 적거나 100만 원보다 많으면 거절 (올려 주지 않음)
  return Math.round(raw / STEP) * STEP;
}

/** 저장소에서 읽어 온다 (서버 켤 때 한 번) */
function init(store) {
  kv = store || null;
  ready = kv ? Promise.resolve().then(() => kv.get('wonLimit')).then((v) => {
    if (!v || typeof v !== 'object') return;
    const a = clean(v.all);
    if (a) all = a;
    owner = v.owner == null ? null : clean(v.owner);
  }).catch((e) => { console.error('[wonLimit] 불러오기 실패:', e && e.message); }) : Promise.resolve();
  return ready;
}

/** 모든 사람의 하루 한도 (원) */
const allCap = () => all;
/** 이 사람의 하루 한도 (원) — 사장님 아이디면 사장님 한도 */
const capFor = (isOwner) => (isOwner && owner != null ? owner : all);
/** 사장님 화면에만 보여 줄 지금 값 */
const view = () => ({ all, mine: owner == null ? all : owner, mineSet: owner != null, min: MIN, max: MAX, def: DEFAULT_ALL });

/** 사장님이 바꿈 — { all, mine } (mine 이 all 과 같거나 비우면 따로 안 둠) */
async function set(input = {}) {
  const b = input || {};
  const a = b.all === undefined ? all : clean(b.all);
  if (!a) throw new Error(`모든 사람 한도는 ${MIN.toLocaleString()}원 ~ ${MAX.toLocaleString()}원, 천 원 단위로 적어 주세요`);
  let o = owner;
  if (b.mine !== undefined) {
    if (b.mine === null || b.mine === '') o = null;
    else {
      o = clean(b.mine);
      if (!o) throw new Error(`내 한도는 ${MIN.toLocaleString()}원 ~ ${MAX.toLocaleString()}원, 천 원 단위로 적어 주세요`);
    }
  }
  if (o === a) o = null;
  all = a; owner = o;
  if (kv) await kv.set('wonLimit', { all, owner });
  return view();
}

/** 시험용: 처음 값으로 */
function _reset() { all = DEFAULT_ALL; owner = null; kv = null; ready = Promise.resolve(); }

module.exports = { init, allCap, capFor, view, set, clean, ready: () => ready, DEFAULT_ALL, MIN, MAX, _reset };
