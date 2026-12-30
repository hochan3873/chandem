'use strict';
// 방 초대 링크 카톡 미리보기: 홀덤은 토너먼트 · 일반 게임 그림과 문구를 따로 — 사장님 12/09
// ("카카오톡 공유화면도 수정해줘 이미지 다 똑같은거같더라고 토너먼트든 일반이든")
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server/index');

async function boot() {
  const srv = createServer({ port: 0, pace: 0.05, limits: { guestRooms: true, approval: false, createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  const { io: connect } = require('socket.io-client');
  const socks = [];
  const mk = () => { const s = connect(base, { transports: ['websocket'], forceNew: true }); s.call = (e, d) => new Promise((r) => s.emit(e, d, r)); socks.push(s); return s; };
  const og = async (path) => {
    const html = await (await fetch(base + path)).text();
    const get = (k) => ((html.match(new RegExp(`og:${k}" content="([^"]*)`)) || [])[1] || '').replace(/&amp;/g, '&');
    return { title: get('title'), desc: get('description'), img: get('image'), url: get('url') };
  };
  const signup = async (u) => (await (await fetch(base + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ realName: '시험이름', username: u, password: 'secret12', nickname: '지훈이' }) })).json());
  const close = async () => { for (const r of srv.rooms.values()) { try { r.clearAllTimers(); } catch {} } socks.forEach((s) => s.close()); await srv.close(); };
  return { srv, base, mk, og, signup, close };
}

test('홀덤 일반 게임 방: 일반 게임 그림 · "방에 초대했어요" · 블라인드와 인원', async () => {
  const t = await boot();
  try {
    const cr = await t.mk().call('room:create', { name: '지훈이', settings: { game: 'holdem', sb: 50, bb: 100, startChips: 5000 } });
    assert.equal(cr.ok, true, cr.message);
    for (const path of [`/r/${cr.code}`, `/holdem/r/${cr.code}`]) {
      const m = await t.og(path);
      assert.match(m.img, /\/img\/og-holdem-cash\.jpg$/, `${path} 그림 ${m.img}`);
      assert.equal(m.title, '지훈이님이 홀덤 방에 초대했어요 · 찬덤 홀덤');
      assert.ok(m.desc.includes(`방 코드 ${cr.code}`) && m.desc.includes('일반 게임') && m.desc.includes('블라인드 50/100') && m.desc.includes('시작 칩 5,000') && m.desc.includes('지금 1/'), m.desc);
      assert.ok(m.url.endsWith(`/r/${cr.code}`), m.url);
    }
    const res = await fetch(t.base + '/img/og-holdem-cash.jpg');
    assert.equal(res.ok, true);
    assert.match(res.headers.get('content-type') || '', /image\/jpeg/);
  } finally { await t.close(); }
});

test('홀덤 토너먼트 방: 토너먼트 그림 · "토너먼트에 초대했어요" · 블라인드 오르는 간격 · 돈 금액은 안 보임 (예전 실제 돈 설정을 보내도)', async () => {
  const t = await boot();
  try {
    const u = await t.signup('ogtour01');
    assert.equal(u.ok, true, u.message);
    const cr = await t.mk().call('room:create', { auth: u.token, settings: { game: 'holdem', mode: 'tournament', money: 'won', buyWon: 10000, startChips: 10000, sb: 50, bb: 100, levelMinutes: 6, reentryLevels: 2, maxPlayers: 12 } });
    assert.equal(cr.ok, true, cr.message);
    const m = await t.og(`/r/${cr.code}`);
    assert.match(m.img, /\/img\/og-holdem-tour\.jpg$/, m.img);
    assert.equal(m.title, '🏆 지훈이님이 홀덤 토너먼트에 초대했어요 · 찬덤 홀덤');
    for (const part of [`방 코드 ${cr.code}`, '마지막 1명이 우승', '시작 칩 10,000', '6분마다 블라인드↑', '2레벨까지 리바인', '참가 1/12명']) assert.ok(m.desc.includes(part), `${part} 없음: ${m.desc}`);
    assert.ok(!/\d원/.test(m.title + m.desc) && !/상금|참가비/.test(m.desc), `돈 금액이 미리보기에 보이면 안 됨: ${m.desc}`);
    const res = await fetch(t.base + '/img/og-holdem-tour.jpg');
    assert.equal(res.ok, true);
    assert.match(res.headers.get('content-type') || '', /image\/jpeg/);
  } finally { await t.close(); }
});

test('섯다 · 오목 방은 예전 그림 그대로', async () => {
  const t = await boot();
  try {
    const sd = await t.mk().call('room:create', { name: '지훈이', settings: { game: 'seotda', cards: 3 } });
    assert.equal(sd.ok, true, sd.message);
    const a = await t.og(`/r/${sd.code}`);
    assert.match(a.img, /\/img\/og-seotda\.jpg$/, a.img);
    assert.ok(a.title.startsWith('지훈이님이 섯다 방에 초대했어요') && a.desc.includes('세 장 섯다'), `${a.title} / ${a.desc}`);
    const om = await t.mk().call('room:create', { name: '민수', settings: { game: 'omok' } });
    assert.equal(om.ok, true, om.message);
    const b = await t.og(`/r/${om.code}`);
    assert.match(b.img, /\/img\/og-omok\.jpg$/, b.img);
    assert.ok(b.desc.includes('1:1 오목 대국'), b.desc);
    // 없는 방: 기본 미리보기 그대로 (오류 없이)
    const none = await fetch(t.base + '/r/ZZZZZ');
    assert.equal(none.ok, true);
  } finally { await t.close(); }
});
