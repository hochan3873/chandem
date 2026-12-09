'use strict';
// 홀덤 연습 테이블 「이길 확률 · 들어갈지 말지」 도우미 (public/js/odds.js · 12/10)
//  - 빠른 족보 점수(score7)가 서버 족보 판정(server/engine/cards.js)과 같은 순서로 세는지
//  - 이길 확률이 알려진 값과 맞는지 (AA 1:1 ≈ 85%)
//  - 추천 글이 판마다 흔들리지 않을 만큼 분명한 경우에 맞게 나오는지
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');
const { bestHand, compareScore } = require('../server/engine/cards');

let O;
test.before(async () => {
  O = await import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'odds.js')).href);
});

const RANKS = '23456789TJQKA';
const SUITS = 'shdc';
const DECK = [];
for (const r of RANKS) for (const s of SUITS) DECK.push(r + s);

// 시험마다 같은 카드가 나오게 (실패하면 다시 돌려 볼 수 있게)
function rng(seed) {
  let x = seed >>> 0;
  return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 4294967296; };
}
function deal(rand, n) {
  const d = DECK.slice();
  for (let i = 0; i < n; i++) { const j = i + Math.floor(rand() * (d.length - i)); [d[i], d[j]] = [d[j], d[i]]; }
  return d.slice(0, n);
}
const sign = (v) => (v > 0 ? 1 : v < 0 ? -1 : 0);

test('빠른 족보 점수가 서버 족보 판정과 같은 순서 (무작위 7장 4000쌍)', () => {
  const rand = rng(20261210);
  let checked = 0;
  for (let k = 0; k < 4000; k++) {
    const cards = deal(rand, 9); // 바닥 5장 + 내 2장 + 상대 2장
    const board = cards.slice(0, 5);
    const a = cards.slice(5, 7).concat(board);
    const b = cards.slice(7, 9).concat(board);
    const fast = sign(O.score7(a.map(O.cardInt), 7) - O.score7(b.map(O.cardInt), 7));
    const server = sign(compareScore(bestHand(a).score, bestHand(b).score));
    assert.equal(fast, server, `${a.join(' ')} vs ${b.join(' ')}`);
    checked++;
  }
  assert.equal(checked, 4000);
});

test('빠른 족보 점수: 휠 스트레이트(A-2-3-4-5) · 스트레이트 플러시 · 포카드 순서', () => {
  const s = (cs) => O.score7(cs.map(O.cardInt), 7);
  const wheel = s(['As', '2d', '3c', '4h', '5s', '9d', 'Kc']);
  const six = s(['6s', '2d', '3c', '4h', '5s', '9d', 'Kc']);
  const trips = s(['As', 'Ad', 'Ac', '4h', '7s', '9d', 'Kc']);
  assert.ok(six > wheel, '6 하이 스트레이트 > 5 하이(휠)');
  assert.ok(wheel > trips, '휠 스트레이트 > 트리플');
  const sf = s(['9h', 'Th', 'Jh', 'Qh', 'Kh', '2c', '3d']);
  const quads = s(['Ac', 'Ad', 'Ah', 'As', 'Kd', '2c', '3d']);
  assert.ok(sf > quads, '스트레이트 플러시 > 포카드');
});

test('이길 확률: AA 1:1 ≈ 85% · 72o 1:1 ≈ 35% · 같은 카드 두 번이면 계산 안 함', () => {
  const aa = O.equity(['As', 'Ah'], [], 1, 20000);
  assert.ok(Math.abs(aa - 0.852) < 0.02, `AA ${aa}`);
  const seven2 = O.equity(['7s', '2d'], [], 1, 20000);
  assert.ok(Math.abs(seven2 - 0.346) < 0.02, `72o ${seven2}`);
  assert.equal(O.equity(['As', 'As'], [], 1), null);
  assert.equal(O.equity(['As', 'Kd'], ['As', '2c', '3d'], 1), null);
});

test('판 시작 전 1:1 승률표 · 패 이름', () => {
  assert.equal(O.preHU(['Ks', 'As']), 67.1);
  assert.equal(O.preHU(['Ad', 'Ks']), 65.4);
  assert.equal(O.preHU(['2d', '2c']), 50.4);
  assert.equal(O.preHU(['2d', '3c']), 32.3);
  assert.equal(O.handKey(['Td', 'As']), 'ATo');
  assert.equal(O.handKey(['9h', '9c']), '99');
  assert.equal(O.handKey(['2s', 'Ks']), 'K2s');
});

test('추천: 분명한 경우마다 맞는 색과 글', () => {
  const A = (a) => O.advise({ bb: 20, ...a });
  // 판 시작 전
  let r = A({ hole: ['As', 'Ah'], nOpp: 1, toCall: 20, pot: 30 });
  assert.equal(r.tone, 'good'); assert.match(r.tip, /레이즈해 봐요/);
  r = A({ hole: ['As', 'Ah'], nOpp: 1, toCall: 20, pot: 30, canRaise: false });
  assert.equal(r.tip, '아주 좋아요 · 콜해요');
  r = A({ hole: ['7s', '2d'], nOpp: 1, toCall: 10, pot: 30 });
  assert.equal(r.tone, 'bad');
  r = A({ hole: ['7s', '2d'], nOpp: 3, toCall: 0, pot: 80 });
  assert.equal(r.tone, 'free'); assert.equal(r.tip, '공짜예요 · 체크해요');
  // 카드 깔린 뒤
  r = A({ hole: ['7s', '7d'], board: ['7h', 'Kc', '2d'], nOpp: 2, toCall: 50, pot: 150 }); // 트리플 ≈ 95%
  assert.equal(r.tone, 'good'); assert.match(r.tip, /레이즈/);
  r = A({ hole: ['Ah', 'Kh'], board: ['7h', '8h', '2c'], nOpp: 1, toCall: 50, pot: 150 }); // 플러시 드로 ≈ 70% → 레이즈까진 아님
  assert.equal(r.tip, '좋아요 · 콜해요');
  r = A({ hole: ['Qs', 'Jd'], board: ['2h', '7c', '9s', '3d', '4c'], nOpp: 1, toCall: 100, pot: 200 }); // 리버 빈손
  assert.equal(r.tone, 'bad'); assert.equal(r.tip, '약해요 · 폴드해요');
  r = A({ hole: ['Ks', 'Qd'], board: ['Kh', '7c', '2s'], nOpp: 1, toCall: 0, pot: 60 }); // 탑 페어 · 아무도 안 걸었음
  assert.equal(r.tone, 'good'); assert.equal(r.tip, '좋아요 · 베팅해 봐요');
  assert.ok(r.pct >= 1 && r.pct <= 99);
});
