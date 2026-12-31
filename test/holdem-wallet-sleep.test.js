'use strict';
// 12/31 「게임머니가 하루마다 초기화된대」: 앉은 채 앱을 닫으면 서버가 잠들었다 깨어날 때 테이블 위 칩이 사라지던 문제
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { io: connect } = require('socket.io-client');
const { createServer } = require(process.env.CHANDEM_SERVER || '../server/index');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const guest = { id: 'sleepguest01', key: 'k'.repeat(24) };
const boot = async (file) => {
  const srv = createServer({ limits: { guestRooms: true, approval: false, createGapMs: 0 }, port: 0, dataFile: file });
  const port = await srv.listen();
  const s = connect(`http://127.0.0.1:${port}`, { transports: ['websocket'], forceNew: true, auth: { dev: 'devdevdevdev01' } });
  s.call = (e, d) => new Promise((r) => s.emit(e, d || {}, r));
  return { srv, port, s, off: async () => { s.close(); await srv.close(); } };
};
/** 저장본을 h 시간 전 것으로 (서버가 밤새 잠들어 있었던 셈) */
const age = (file, h) => { const j = JSON.parse(fs.readFileSync(file, 'utf8')); j.savedAt -= h * 3600e3; for (const r of j.rooms) r.touchedAt -= h * 3600e3; fs.writeFileSync(file, JSON.stringify(j)); };
const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'chandem-sl-')), 'rooms.json');

for (const table of ['practice', 'online']) {
  test(`${table}: 앉은 채 서버가 잠들었다 다음 날 깨어나도 칩이 지갑으로 · 두 번은 안 들어감`, async () => {
    const file = tmpFile();
    let a = await boot(file);
    let key = 'g:' + guest.id; let auth;
    if (table === 'online') {
      const r = await a.srv.accounts.signup({ username: 'sleeper1', password: 'secret12', nickname: '잠꾸러기', real: '김잠보' });
      auth = r.token; key = 'u:' + r.user.id; a.srv.pro.profile({ user: r.user }); a.srv.pro.profile({ user: r.user }).p.fst.hands = 1;
    } else a.srv.pro.profile({ guest }, '손님이');
    a.srv.pro.profileOf(key).wallet = 60000;
    const j = await a.s.call(table === 'online' ? 'room:online' : 'room:practice', { name: '손님이', guest, auth, table: 'town', buyIn: 5000 });
    assert.equal(j.ok, true, j.message);
    assert.equal(a.srv.pro.profileOf(key).wallet, 55000);
    const saved = async () => { await a.srv.shutdown(); };
    await saved(); await a.off();
    const night = fs.readFileSync(file, 'utf8');
    for (const h of [9, 30]) { // 하룻밤 · 하루 넘게 — 두 번째는 옛 저장본이 또 남아 있던 경우
      fs.writeFileSync(file, night); age(file, h);
      a = await boot(file); await wait(300);
      assert.equal(a.srv.rooms.size, 0);
      assert.equal(a.srv.pro.profileOf(key).wallet, 60000, `${h}시간 뒤`);
      await saved(); await a.off();
    }
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  });
}

test('손님으로 앉아 있다가 로그인하면 테이블 칩도 계정으로', async () => {
  const file = tmpFile();
  const a = await boot(file);
  const { pro } = a.srv;
  pro.profile({ guest }, '손님이').p.wallet = 60000;
  const j = await a.s.call('room:practice', { name: '손님이', guest, table: 'town', buyIn: 5000 });
  assert.equal(j.ok, true, j.message);
  const r = await a.srv.accounts.signup({ username: 'sleeper2', password: 'secret12', nickname: '옮긴이', real: '김옮김' });
  assert.equal(pro.merge(r.user, guest).merged, true);
  const had = pro.profileOf('u:' + r.user.id).wallet;
  await a.s.call('room:leave');
  const back = pro.profileOf('u:' + r.user.id).wallet - had;
  assert.ok(back > 0 && back <= 5000, `계정으로 돌아온 칩 ${back}`);
  assert.equal(pro.profileOf('g:' + guest.id).wallet, 0);
  await a.off();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('날이 바뀌어도 지갑은 그대로 (충전 횟수 · 미션만 새로)', () => {
  let t = Date.UTC(2026, 11, 31, 14, 59);
  const pro = require('../server/holdem-pro').createHoldemPro({ now: () => t });
  pro.profile({ guest }, '손님이').p.wallet = 123456;
  for (let i = 0; i < 40; i++) { t += 86400e3; assert.equal(pro.me({ guest }).wallet, 123456); }
});
