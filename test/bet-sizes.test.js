'use strict';
// 홀덤 베팅 금액 버튼 고치기 · PC 단축키 · 마우스 휠 (public/js/betsize.js · app.js · 12/12 a · 혁희 님 요청)
//  - 33% · 75% · 1/3 · 1/4 · 팟 · 올인 을 읽는지, 이상한 글자는 안 받는지
//  - 팟 몇 배 계산이 예전 ½ 팟 · 팟 버튼과 같은지
//  - 화면 코드에 단축키 F · D · S · Q W E R 와 휠이 들어 있는지
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

let B;
test.before(async () => {
  B = await import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'betsize.js')).href);
});
const APP = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');

test('퍼센트 · 분수 · 팟 · 올인 읽기', () => {
  const f = (s) => { const p = B.parseBetSize(s); return p && (p.allin ? 'allin' : p.f); };
  assert.equal(f('33%'), 0.33);
  assert.equal(f('75%'), 0.75);
  assert.equal(f(' 75 % '), 0.75);
  assert.equal(f('３３％'), 0.33); // 전각
  assert.equal(f('1/3'), 1 / 3);
  assert.equal(f('1/4'), 0.25);
  assert.equal(f('½'), 0.5);
  assert.equal(f('1/2팟'), 0.5);
  assert.equal(f('2/3 팟'), 2 / 3);
  assert.equal(f('팟'), 1);
  assert.equal(f('팟벳'), 1);
  assert.equal(f('POT'), 1);
  assert.equal(f('100%'), 1);
  assert.equal(f('150%'), 1.5);
  assert.equal(f('2배'), 2);
  assert.equal(f('2x'), 2);
  assert.equal(f('올인'), 'allin');
  assert.equal(f('All-in'), 'allin');
});

test('이름은 깔끔하게 (팟 = 100%)', () => {
  assert.equal(B.betSizeLabel(' 33 % '), '33%');
  assert.equal(B.betSizeLabel('1/2팟'), '1/2');
  assert.equal(B.betSizeLabel('100%'), '팟');
  assert.equal(B.betSizeLabel('1/1'), '팟');
  assert.equal(B.betSizeLabel('pot'), '팟');
  assert.equal(B.betSizeLabel('allin'), '올인');
  assert.equal(B.betSizeLabel('½'), '1/2');
});

test('못 읽는 글자는 안 받음', () => {
  for (const s of ['', '   ', '33', 'abc', '0%', '1/0', '0/3', '-30%', '2000%', '20배', '1/3/4', '33%%', null, undefined, '0.5%']) {
    assert.equal(B.parseBetSize(s), null, String(s));
  }
});

test('저장값이 망가져 있어도 언제나 4칸 (못 읽는 칸은 기본값)', () => {
  assert.deepEqual(B.cleanBetSizes(null), ['1/3', '1/2', '팟', '올인']);
  assert.deepEqual(B.cleanBetSizes('x'), ['1/3', '1/2', '팟', '올인']);
  assert.deepEqual(B.cleanBetSizes(['33%', '이상함', '1/4']), ['33%', '1/2', '1/4', '올인']);
  assert.deepEqual(B.cleanBetSizes(['75%', '1/4', '2배', 'pot', '더']), ['75%', '1/4', '2배', '팟']);
  assert.equal(B.BET_KEYS.join(''), 'QWER');
});

test('팟 몇 배 계산 = 예전 ½ 팟 · 팟 버튼과 같음', () => {
  // 먼저 거는 경우: 팟 × f
  assert.equal(B.potBetTo(0.5, { canBet: true, totalPot: 600, currentBet: 0, potAfterCall: 600 }), 300);
  assert.equal(B.potBetTo(1, { canBet: true, totalPot: 600, currentBet: 0, potAfterCall: 600 }), 600);
  // 레이즈: 지금 베팅 + (콜 맞춘 뒤 팟) × f — 예전 식 h.currentBet + potAfterCall / 2
  assert.equal(B.potBetTo(0.5, { canBet: false, totalPot: 900, currentBet: 300, potAfterCall: 1200 }), 900);
  assert.equal(B.potBetTo(1, { canBet: false, totalPot: 900, currentBet: 300, potAfterCall: 1200 }), 1500);
});

test('화면: 버튼은 설정값으로 · 단축키 F D S Q W E R · 휠', () => {
  assert.ok(APP.includes("import * as BS from './betsize.js'"));
  assert.ok(APP.includes('S.betSizes.map('), '금액 버튼은 설정값으로');
  assert.ok(!APP.includes("['½ 팟', nice("), '예전 고정 버튼은 없앰');
  assert.ok(/KeyF: '\.ab-fold', KeyD: '\.ab-call', KeyS: '#raise-go'/.test(APP), 'F 폴드 · D 콜 · S 레이즈');
  assert.ok(APP.includes('KeyQ: 0, KeyW: 1, KeyE: 2, KeyR: 3'), 'Q W E R = 금액 버튼 1~4');
  assert.ok(APP.includes("document.addEventListener('wheel'"), '휠');
  assert.ok(APP.includes('box._step = stepOnce'), '휠은 + − 와 같은 만큼');
  assert.ok(/typingIn\(e\.target\)/.test(APP), '채팅 칠 때는 단축키 안 씀');
  const sw = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
  assert.ok(sw.includes("'/js/betsize.js'"), '앱 설치본에도 새 파일');
});
