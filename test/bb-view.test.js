'use strict';
// 토너먼트 '칩 | BB' 스위치 (2026-12-09): 켜면 칩 숫자를 이번 판 빅블라인드로 나눠 보여 준다
// (스택 10,000 · BB 1,000 → 10BB). 섯다는 언제나 칩. 서버로 보내는 금액은 그대로 칩.
// 12/11 f: 일반(캐시) 게임에도 — 그 판 빅블라인드, 판 없으면 방 설정 빅블라인드. 게임 메뉴 · 소리 설정 · 홈 설정에서도 켜고 끔.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Room, sanitizeSettings } = require('../server/room');

const APP = fs.readFileSync(path.join(__dirname, '../public/js/app.js'), 'utf8');
const CSS = fs.readFileSync(path.join(__dirname, '../public/css/style.css'), 'utf8');

// app.js 에서 BB 계산 부분만 떼어 와 화면 없이 돌려 본다
function load(S) {
  const pick = (re) => { const m = APP.match(re); assert.ok(m, `app.js 에 ${re} 가 있어야 한다`); return m[0]; };
  const src = [
    pick(/^const bbText = .*$/m),
    pick(/^function bbUnit\(st\) \{[\s\S]*?\n\}\n/m),
    pick(/^const amtOf = .*$/m),
    pick(/^const signedOf = .*$/m),
  ].join('\n');
  const fmt = (n) => Number(n || 0).toLocaleString('ko-KR');
  const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '±') + fmt(Math.abs(n));
  const gameOf = (st) => (st && st.room && st.room.settings && st.room.settings.game) || 'holdem';
  return new Function('S', 'fmt', 'signed', 'gameOf', `${src}\nreturn { bbText, bbUnit, amtOf, signedOf };`)(S, fmt, signed, gameOf);
}
const tourSt = (o = {}) => ({
  room: { settings: { game: o.game || 'holdem', sb: 10, bb: 20 }, tournament: o.tn === null ? null : { running: o.running !== false, sb: 500, bb: 1000, ...(o.tn || {}) } },
  hand: o.hand === undefined ? { bb: 1000 } : o.hand,
});

test('BB 숫자: 10,000칩 · BB 1,000 → 10BB · 소수는 한 자리 · 1BB 아래는 두 자리 · 100BB 넘으면 정수', () => {
  const { bbText } = load({ bbView: true });
  assert.equal(bbText(10000, 1000), '10BB');
  assert.equal(bbText(12345, 1000), '12.3BB');
  assert.equal(bbText(1500, 1000), '1.5BB');
  assert.equal(bbText(500, 1000), '0.5BB');
  assert.equal(bbText(30, 1000), '0.03BB');
  assert.equal(bbText(0, 1000), '0BB');
  assert.equal(bbText(125000, 1000), '125BB');
  assert.equal(bbText(1234567, 100), '12,346BB');
  assert.equal(bbText(9960, 1000), '10BB', '9.96 → 10 (10.0 이 아니라)');
});

test('BB로 보기는 홀덤에서 스위치를 켠 경우만 (토너먼트는 돌아갈 때만) · 나누는 값은 그 판 빅블라인드', () => {
  const on = load({ bbView: true });
  const off = load({ bbView: false });
  assert.equal(on.amtOf(tourSt(), 10000), '10BB');
  assert.equal(off.amtOf(tourSt(), 10000), '10,000', '스위치를 끄면 칩 그대로');
  // 레벨이 판 도중에 올라가도 이번 판은 이번 판 빅블라인드로 (베팅 칩이 갑자기 바뀌지 않게)
  assert.equal(on.amtOf(tourSt({ tn: { bb: 2000 }, hand: { bb: 1000 } }), 10000), '10BB');
  // 판과 판 사이(판 없음): 지금 레벨 빅블라인드
  assert.equal(on.amtOf(tourSt({ tn: { bb: 2000 }, hand: null }), 10000), '5BB');
  // 예전 서버(판에 bb 없음)여도 토너먼트 빅블라인드로
  assert.equal(on.amtOf(tourSt({ hand: {} }), 10000), '10BB');
  // 일반 게임(12/11 f): 그 판 빅블라인드 · 판 없으면 방 설정 빅블라인드(20)
  assert.equal(on.amtOf(tourSt({ tn: null, hand: { bb: 100 } }), 10000), '100BB', '일반 게임도 BB로');
  assert.equal(on.amtOf(tourSt({ tn: null, hand: null }), 1000), '50BB', '판과 판 사이엔 방 설정 빅블라인드');
  assert.equal(off.amtOf(tourSt({ tn: null, hand: { bb: 100 } }), 10000), '10,000', '스위치를 끄면 일반 게임도 칩');
  assert.equal(on.amtOf({ room: { settings: { game: 'holdem' }, tournament: null }, hand: null }, 10000), '10,000', '빅블라인드를 모르면 칩');
  assert.equal(on.amtOf(tourSt({ running: false }), 10000), '10,000', '토너먼트가 끝났거나 시작 전이면 칩');
  assert.equal(on.amtOf(tourSt({ game: 'seotda' }), 10000), '10,000', '섯다는 칩');
  assert.equal(on.signedOf(tourSt(), 2500), '+2.5BB');
  assert.equal(on.signedOf(tourSt(), -12000), '−12BB');
  assert.equal(on.signedOf(tourSt(), 0), '±0BB');
  assert.equal(off.signedOf(tourSt(), -12000), '−12,000');
});

test('서버: 판 정보에 그 판 빅블라인드(bb)가 실린다 · 레벨이 올라도 판 도중엔 그대로 · 다음 판부터 새 값', () => {
  let T = 1_000_000;
  const room = new Room({ code: 'BBVIEW', settings: sanitizeSettings({ mode: 'tournament', levelMinutes: 1, sb: 10, bb: 20, startChips: 1000 }), now: () => T, pace: 0.001 });
  const ps = ['A', 'B', 'C'].map((name) => { const { player } = room.join({ name }); room.connect(player.id); player.ready = true; return player; });
  room.hostId = ps[0].id;
  room.start(ps[0].id);
  try {
    let v = room.viewFor(ps[0].id);
    assert.equal(v.hand.bb, 20);
    assert.equal(v.room.tournament.running, true);
    assert.equal(v.room.tournament.bb, 20);
    T += 61_000; // 1분 지나 레벨 오름 (판 도중)
    v = room.viewFor(ps[0].id);
    assert.equal(v.hand.bb, 20, '판 도중엔 그 판 빅블라인드 그대로');
    room.hand.finished = true; room.startHand();
    v = room.viewFor(ps[0].id);
    assert.ok(v.hand.bb > 20, `다음 판은 올라간 빅블라인드 (${v.hand.bb})`);
    assert.equal(v.hand.bb, room.hand.bb);
    assert.equal(v.hand.bb, v.room.tournament.bb);
  } finally { room.clearAllTimers(); }
});

test('화면 연결: 스위치 · 저장 · 바뀌는 숫자 · 보내는 값은 칩 그대로', () => {
  // 위쪽 토너먼트 줄(홀덤)에 칩 | BB 스위치, 누르면 저장하고 다시 그림
  assert.match(APP, /msgs\.push\(\['tourney tn-slim',[^\n]*class="bb-sw \$\{S\.bbView \? 'on' : ''\}" id="bb-sw" role="switch" aria-checked="\$\{S\.bbView\}"[^\n]*<i>칩<\/i><i>BB<\/i><\/button>\$\{pauseBtn\}/);
  assert.match(APP, /if \(bsw\) bsw\.onclick = toggleBBView;/);
  const tog = APP.match(/function toggleBBView\(\) \{[\s\S]*?\n\}\n/);
  assert.ok(tog);
  assert.match(tog[0], /setBBView\(!S\.bbView\);/);
  const set = APP.match(/function setBBView\(on\) \{[\s\S]*?\n\}\n/);
  assert.ok(set, 'setBBView 가 있어야 한다 (홈 설정 · 소리 설정 · 게임 메뉴가 같이 씀)');
  assert.match(set[0], /S\.bbView = !!on;/);
  assert.match(set[0], /LS\.set\('chandem:bbView', S\.bbView\)/);
  assert.match(set[0], /S\.actionSig = ''; renderActions\(st\)/, '버튼 줄은 서명이 같아도 다시 그리게');
  assert.match(set[0], /renderTable\(st\)/);
  // 다른 곳에서도 켜고 끔 (12/11 f): 게임 메뉴 타일 · 소리 설정 · 홈 설정(platform.js)
  assert.match(APP, /g === 'holdem' \? tile\('bb', 'chip'/);
  assert.match(APP, /if \(m === 'bb'\) toggleBBView\(\);/);
  assert.match(APP, /querySelector\('#snd-bb'\)\.onchange = \(e\) => setBBView\(e\.target\.checked\);/);
  assert.match(APP, /showRecoveryCode, nav, setOddsOff, setBBView,/);
  const PLAT = fs.readFileSync(path.join(__dirname, '../public/js/platform.js'), 'utf8');
  assert.match(PLAT, /sw\('st-bb', C\.S\.bbView,/);
  assert.match(PLAT, /\$\('st-bb'\)\.onchange = \(e\) => C\.setBBView\(e\.target\.checked\);/);
  assert.match(APP, /^S\.bbView = LS\.get\('chandem:bbView', false\) === true;$/m);
  // 숫자가 바뀌는 곳: 자리 칩 · 베팅 칩 · 팟 · 사이드 팟 · 결과 팟 · 칩 변화 · 버튼들 · 이긴 사람 알림
  for (const s of ['amtOf(st, p.stack)', 'amtOf(st, p.bet)', 'amtOf(st, h.totalPot)', 'amtOf(st, pt.amount)', 'amtOf(st, p.amount)', 'signedOf(st, d)',
    'amtOf(st, v)', 'amtOf(st, la.minTo)', 'amtOf(st, la.callAmount)', 'amtOf(st, la.stack)', 'amtOf(st, S.raise.to)', "countUp(el.querySelector('.fx-amt'), gain, 1200, (n) => amtOf(st, n))"]) {
    assert.ok(APP.includes(s), `${s} 가 있어야 한다`);
  }
  assert.match(APP, /function countUp\(el, to, ms = 1200, f = fmt\) \{[\s\S]*?el\.textContent = '\+' \+ f\(/);
  // 움직임 · 보내는 값은 칩 그대로
  assert.ok(APP.includes('data-amt="${p.bet}"'), '칩 날아가는 효과는 칩 숫자로 계산');
  assert.ok(APP.includes('data-size="${v}"'), '크기 버튼 값은 칩');
  assert.ok(APP.includes('min="${la.minTo}" max="${la.maxTo}"'), '슬라이더는 칩');
  assert.match(CSS, /\.bb-sw \{/);
  assert.match(CSS, /\.bb-sw:not\(\.on\) i:first-child, \.bb-sw\.on i:last-child \{/);
});
