'use strict';
// 저장소(kv)에 목록으로 남기는 기록(친구 토너먼트 · 친구 일반 게임)의 공통 저장 방식.
// 배포 때는 새 서버와 예전 서버가 잠깐 같이 돌면서 둘 다 저장한다. 그냥 덮어쓰면 늦게 저장한 쪽이
// 상대 서버가 남긴 기록을 지운다 → 저장할 때마다 저장소의 목록을 먼저 읽어 기록 번호(id)로 합친 뒤 저장한다.
// 저장소를 못 읽으면 덮어쓰지 않고 잠시 뒤 다시 한다 (못 읽은 채 저장하면 지난 기록이 통째로 지워질 수 있음).

const byNewest = (a, b) => (b.at || 0) - (a.at || 0) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/**
 * @param kv     { get(key), set(key, value) } (없으면 저장 안 함)
 * @param key    저장소 이름
 * @param keep   최근 몇 개까지 남기나
 * @param delay  기록이 생기고 몇 ms 뒤에 저장하나 (여러 개를 한 번에)
 * @param retryMs 저장소를 못 읽었거나 저장이 실패했을 때 다시 할 때까지 (ms)
 */
function createKvList({ kv = null, key, keep, delay = 1500, retryMs = 15000 } = {}) {
  let list = []; // 최근 것이 앞
  let dirty = false; // 저장소에 아직 안 적은 새 기록이 있나
  let timer = null;
  let chain = Promise.resolve(); // 저장은 한 번에 하나씩 (읽기 → 합치기 → 쓰기가 섞이지 않게)

  /** 저장소에서 읽은 것 중 내게 없는 기록을 더한다 · 저장소에 있는 기록 번호들을 돌려줌 */
  function absorb(v) {
    const theirs = v && Array.isArray(v.list) ? v.list.filter((x) => x && x.id) : [];
    const have = new Map(list.map((x) => [x.id, x]));
    for (const x of theirs) { const m = have.get(x.id); if (m && (x.vAt || 0) > (m.vAt || 0)) { m.void = !!x.void; m.vAt = x.vAt; } } // '없는 판' 표시는 나중에 바꾼 쪽
    const add = theirs.filter((x) => !have.has(x.id));
    if (add.length) {
      list = [...list, ...add].sort(byNewest);
      if (list.length > keep) list.length = keep;
    }
    return new Map(theirs.map((x) => [x.id, x.vAt || 0]));
  }

  async function syncOnce() {
    let v;
    try { v = await kv.get(key); } catch (e) { return false; } // 못 읽으면 덮지 않음
    const there = absorb(v);
    if (!dirty && list.every((x) => there.has(x.id) && there.get(x.id) === (x.vAt || 0))) return true; // 저장소에 이미 다 있음
    dirty = false;
    try { await kv.set(key, { list: list.slice() }); return true; } catch (e) { dirty = true; return false; }
  }
  /** 저장소와 합쳐서 저장 (성공하면 true) */
  function sync() {
    if (!kv) return Promise.resolve(true);
    const p = chain.then(syncOnce, syncOnce);
    chain = p.catch(() => {});
    return p;
  }
  function schedule(ms) {
    if (!kv || timer) return;
    timer = setTimeout(() => {
      timer = null;
      sync().then((ok) => { if (!ok) schedule(retryMs); });
    }, ms);
    if (timer.unref) timer.unref();
  }

  const ready = kv ? Promise.resolve().then(() => kv.get(key)).then((v) => { absorb(v); }).catch(() => {}) : Promise.resolve();

  return {
    ready,
    /** 지금 목록 (최근 것이 앞) — 읽기만 할 것 */
    get list() { return list; },
    has: (id) => list.some((x) => x.id === id),
    /** 새 기록을 맨 앞에 넣고 잠시 뒤 저장 */
    add(ent) {
      list.unshift(ent);
      if (list.length > keep) list.length = keep;
      dirty = true;
      schedule(delay);
    },
    /** '없는 판'으로 표시하거나 되돌린다 (기록은 지우지 않음) · 바뀌었으면 그 기록, 아니면 null */
    setVoid(id, on, at = Date.now()) {
      const e = list.find((x) => x.id === id);
      if (!e || !!e.void === !!on) return null;
      e.void = !!on; e.vAt = Math.max(at, (e.vAt || 0) + 1);
      dirty = true;
      schedule(0);
      return e;
    },
    /** 바로 저장 (저장소와 합쳐서) — 꺼지기 전 · 배포 뒤 다시 저장할 때 */
    async flush() {
      if (timer) { clearTimeout(timer); timer = null; }
      return sync();
    },
  };
}

module.exports = { createKvList };
