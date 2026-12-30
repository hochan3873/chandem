'use strict';
// 친구 승인 · 한 폰에 아이디 하나 (12/30 사장님 「아이디 여러 개 만들어서 누가 누군지 구분이 힘들고 너무 막 생성」)
// - 새로 만든 아이디는 계정 meta.approve = 'wait' (승인 전) → 사장님이 'ok' / 'off'. 표시가 없는 예전 회원은 승인된 것으로 본다
// - 어느 폰(화면이 만든 기기 표시 x-gw-dev)에서 어느 아이디를 썼는지 kv 'members:dev' 에 적는다: { d: { 기기: { ids: [], free, at } } }
//   IP 는 쓰지 않는다 (폰 데이터는 모르는 사람끼리도 같은 주소). 새 짝이 생길 때만 저장 · 저장할 때마다 새로 읽어 합침(배포 때 두 서버가 겹쳐도)
const { AuthError } = require('./accounts');
const { isMasterName, isOwnerName } = require('./masters');

const KEY = 'members:dev';
const IDS_MAX = 12; // 폰 하나에 적어 두는 아이디 수
const DEV_MAX = 1500; // 적어 두는 폰 수 (넘으면 오래된 것부터)
const okDev = (d) => typeof d === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(d);
const boss = (username) => isOwnerName(username) || isMasterName(username);

function createMembers({ kv, acct, saveMeta, now = Date.now, approval = true, onWait = () => {} }) {
  let devs = {};
  const load = async () => { const v = await kv.get(KEY); devs = (v && v.d && typeof v.d === 'object') ? v.d : {}; return devs; };
  const ready = Promise.resolve().then(load).catch((e) => console.error('[members] 읽기', e.message));
  let chain = Promise.resolve();
  const inLine = (fn) => { const p = chain.then(fn); chain = p.catch(() => {}); return p; };
  /** 새로 읽고 → 고치고 → 저장 (줄 서서) */
  async function change(fn) {
    await load();
    fn(devs);
    const keys = Object.keys(devs);
    if (keys.length > DEV_MAX) keys.sort((a, b) => (devs[a].at || 0) - (devs[b].at || 0)).slice(0, keys.length - DEV_MAX).forEach((k) => { delete devs[k]; });
    await kv.set(KEY, { d: devs });
  }
  const has = (dev, id) => !!(devs[dev] && devs[dev].ids.includes(id));
  const add = (dev, id) => (d) => {
    const e = d[dev] || (d[dev] = { ids: [] });
    if (!e.ids.includes(id)) e.ids = [...e.ids, id].slice(-IDS_MAX);
    e.at = now();
  };
  /** 이 폰에서 이 아이디를 썼음 (처음 보는 짝일 때만 저장) */
  async function see(id, dev) {
    if (!id || !okDev(dev)) return;
    await ready;
    if (has(dev, id)) return;
    await inLine(() => (has(dev, id) ? null : change(add(dev, id))));
  }
  /** 이 폰에 이미 아이디가 있으면 오류 (탈퇴한 아이디는 안 셈 · 사장님이 풀어 준 폰은 통과) */
  async function check(dev) {
    await ready;
    const e = okDev(dev) ? devs[dev] : null;
    if (!e || e.free || !e.ids.length) return;
    const nick = [...(await acct.store.nicknames(e.ids)).values()].pop();
    if (nick) throw new AuthError(`이 폰에는 「${nick}」 아이디가 있어요. 새로 만들지 말고 그 아이디로 로그인해 주세요 (가족과 같이 쓰는 폰이면 운영자에게 말해 주세요)`);
  }
  /** 가입: 확인 → 만들기 → 폰 적기를 한 줄로 (빨리 두 번 눌러도 하나만) */
  const guard = (dev, make) => inLine(async () => {
    await check(dev);
    const u = await make();
    if (u && okDev(dev)) { try { await change(add(dev, u.id)); } catch (e) { console.error('[members] 저장', e.message); } }
    if (u && u.meta && u.meta.approve === 'wait') onWait(u); // 사장님 폰에 알림
    return u;
  });
  acct.setSignupGate({ check, guard, mark: (username) => (approval && !boss(username) ? 'wait' : null) });

  const waiting = () => acct.store.waitingCount();
  const devsOf = (id) => Object.keys(devs).filter((k) => devs[k].ids.includes(id));

  /** 사장님 화면: 기다리는 사람 · 같은 폰 아이디 묶음 · 전체 */
  async function list() {
    await ready; await chain;
    const shared = [...new Set(Object.values(devs).filter((e) => e.ids.length > 1).flatMap((e) => e.ids))];
    const rows = await acct.store.memberList(500, shared);
    const by = new Map(rows.map((u) => [u.id, u]));
    const view = (u) => {
      const mine = devsOf(u.id);
      return { id: u.id, nick: u.nickname, first: u.nick0 && u.nick0 !== u.nickname ? u.nick0 : null, real: u.real, user: u.device ? null : u.username, at: u.createdAt, state: boss(u.username) ? 'boss' : (u.approve || 'ok'), phone: mine.length > 0, free: mine.some((k) => devs[k].free) };
    };
    // 같은 폰을 쓴 아이디끼리 잇기 — 사장님 아이디로는 잇지 않는다 (사장님 폰에서 로그인해 본 친구들이 한 사람으로 묶이지 않게)
    const root = new Map();
    const find = (x) => { while (root.has(x) && root.get(x) !== x) x = root.get(x); return x; };
    for (const e of Object.values(devs)) {
      const ids = e.ids.filter((id) => by.has(id) && !boss(by.get(id).username));
      ids.forEach((id) => { if (!root.has(id)) root.set(id, id); root.set(find(id), find(ids[0])); });
    }
    const g = new Map();
    for (const id of root.keys()) { const r = find(id); g.set(r, [...(g.get(r) || []), id]); }
    const groups = [...g.values()].filter((x) => x.length > 1).map((ids) => ids.map((id) => view(by.get(id))).sort((a, b) => a.at - b.at)).sort((a, b) => b.length - a.length);
    const all = rows.map(view);
    return { waiting: all.filter((u) => u.state === 'wait').sort((a, b) => a.at - b.at), groups, all };
  }
  /** 승인('ok') · 끄기('off') */
  async function set(id, state) {
    if (state !== 'ok' && state !== 'off') throw new Error('다시 눌러 주세요');
    return acct.exclusive(async () => {
      const u = await acct.store.byId(String(id || ''));
      if (!u) throw new Error('그 아이디를 찾지 못했어요');
      if (boss(u.username)) throw new Error('사장님 아이디는 끌 수 없어요');
      await saveMeta(u, { ...(u.meta || {}), approve: state });
      return { state };
    });
  }
  /** 이 아이디가 쓰는 폰에서 새 아이디를 더 만들 수 있게 / 다시 막기 (가족이 같이 쓰는 폰) */
  async function phone(id, free) {
    await ready;
    return inLine(async () => {
      await load();
      if (!devsOf(id).length) throw new Error('아직 이 아이디가 쓰는 폰을 몰라요');
      await change((d) => { for (const k of devsOf(id)) { if (free) d[k].free = true; else delete d[k].free; } });
      return { free: !!free };
    });
  }
  return { ready, see, check, list, set, phone, waiting };
}
module.exports = { createMembers };
