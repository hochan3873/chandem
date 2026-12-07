'use strict';
// 게임월드 첫 화면 · 홀덤 내 정보에 보여 주는 '오늘 실제 돈 한도' 경로 (/api/holdem/won-today)
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server/index');

test('오늘 한도: 손님은 login:false · 로그인하면 하루 5만 원 중 쓴 돈과 남은 돈', async () => {
  const srv = createServer({ port: 0, pace: 0.05, limits: { createGapMs: 0, roomsPerIp: 1000 } });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  const get = async (path, token) => (await fetch(base + path, { headers: token ? { authorization: 'Bearer ' + token } : {} })).json();
  try {
    const g = await get('/api/holdem/won-today');
    assert.equal(g.ok, true);
    assert.equal(g.login, false);
    assert.equal(g.cap, 50000);
    const a = await (await fetch(base + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'wontoday1', password: 'secret12', nickname: '한도' }) })).json();
    assert.equal(a.ok, true, a.message);
    const m0 = await get('/api/holdem/won-today', a.token);
    assert.deepEqual([m0.login, m0.cap, m0.used, m0.left], [true, 50000, 0, 50000]);
    srv.wonDaily.add(a.user.id, 12000);
    const m1 = await get('/api/holdem/won-today', a.token);
    assert.deepEqual([m1.used, m1.left], [12000, 38000]);
    srv.wonDaily.add(a.user.id, 60000);
    assert.equal((await get('/api/holdem/won-today', a.token)).left, 0);
    assert.equal((await get('/api/holdem/won-today', a.token + 'x')).login, false);
  } finally { await srv.close(); }
});
