'use strict';
// 보이스톡 (12/28 무전 대신): 소리는 참가자 폰끼리 바로 오가고(WebRTC), 서버는 '누가 들어와 있나'와 연결 신호만 전달한다.
// 소리는 서버를 지나가지 않고, 저장되는 것도 없다. 신호는 같은 방 보이스톡에 함께 들어와 있는 사람끼리만 전달된다.
const crypto = require('node:crypto');

const MAX_TALKERS = 10;          // 모두가 모두에게 직접 보내므로 폰이 버틸 만큼만
const SIGNAL_MAX = 20 * 1024;    // 신호 하나 크기
const SIGNAL_PER_10S = 600;      // 한 사람이 10초에 보낼 수 있는 신호 수
const KINDS = ['offer', 'answer', 'ice'];

function createVoiceTalk(io, { now = Date.now, fail = (m) => new Error(m) } = {}) {
  const rooms = new Map(); // 방 코드 → Map(소켓 번호 → { k, id, mic })
  const list = (code) => [...(rooms.get(code) || new Map()).values()].map(({ k, id, mic }) => ({ k, id, mic }));
  const tell = (code) => io.to('room:' + code).emit('talk:list', { code, list: list(code) });

  function drop(code, sid) {
    const m = rooms.get(code);
    if (!m || !m.delete(sid)) return false;
    if (!m.size) rooms.delete(code);
    tell(code);
    return true;
  }
  // 방을 나감 · 내보내짐 · 테이블을 옮김 · 연결이 끊김: 어떤 길로 방을 떠나도 보이스톡에서 빠진다
  io.sockets.adapter.on('leave-room', (name, sid) => { if (name.startsWith('room:')) drop(name.slice(5), sid); });

  function attach(socket, ctx) {
    let log = { at: 0, n: 0 };
    const reply = (ack, d) => { if (typeof ack === 'function') ack(d); };
    const on = (ev, fn) => socket.on(ev, (d, ack) => {
      try { reply(ack, { ok: true, ...(fn(d || {}) || {}) }); }
      catch (e) { reply(ack, { ok: false, message: e.message }); }
    });
    on('talk:who', () => ({ list: list(ctx().room.code) }));
    on('talk:join', (d) => {
      const { room, pid } = ctx();
      const p = room.get(pid);
      if (!p || p.leaving) throw fail('참가자를 찾을 수 없어요');
      const code = room.code;
      const m = rooms.get(code) || new Map();
      // 같은 사람이 다른 창 · 다른 기기로 또 들어오면 먼저 것은 내보낸다 (소리가 두 겹으로 울리지 않게)
      for (const [sid, x] of [...m]) if (x.id === pid) { m.delete(sid); if (sid !== socket.id) io.to(sid).emit('talk:bye'); }
      if (m.size >= MAX_TALKERS) throw fail(`보이스톡은 ${MAX_TALKERS}명까지 할 수 있어요`);
      const others = [...m.values()].map(({ k, id, mic }) => ({ k, id, mic }));
      const k = crypto.randomBytes(9).toString('base64url');
      m.set(socket.id, { k, id: pid, mic: d.mic !== false });
      rooms.set(code, m);
      tell(code);
      return { k, list: others };
    });
    on('talk:leave', () => { drop(socket.data.code, socket.id); });
    on('talk:mic', (d) => {
      const { room } = ctx();
      const me = (rooms.get(room.code) || new Map()).get(socket.id);
      if (!me) throw fail('보이스톡에 들어와 있지 않아요');
      me.mic = !!d.on; tell(room.code);
    });
    on('talk:signal', (d) => {
      const { room } = ctx();
      const m = rooms.get(room.code) || new Map();
      const me = m.get(socket.id);
      if (!me) throw fail('보이스톡에 들어와 있지 않아요');
      const t = now();
      if (t - log.at > 10000) log = { at: t, n: 0 };
      if (++log.n > SIGNAL_PER_10S) throw fail('조금 있다가 다시 해 주세요');
      if (!KINDS.includes(d.kind) || JSON.stringify(d.data ?? null).length > SIGNAL_MAX) throw fail('잘못된 연결 신호예요');
      const to = [...m].find(([, x]) => x.k === d.to);
      if (!to) return;
      io.to(to[0]).emit('talk:signal', { from: me.k, id: me.id, kind: d.kind, data: d.data });
    });
  }
  return { attach, list };
}

module.exports = { createVoiceTalk, MAX_TALKERS };
