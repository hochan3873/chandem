'use strict';
// 배경음악 돌려 듣기 = 무작위 (12/11 g): 한 바퀴 안에선 같은 곡이 다시 안 나오고, 방금 곡이 바로 또 나오지 않음
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '../public/js/sound.js'), 'utf8');
const a = src.indexOf('const shuffled = new Map();');
const END = '  return list[s[songIdx]];\n}';
const b = src.indexOf(END, a) + END.length;
assert.ok(a > 0 && b > a, 'sound.js 에서 shuffledAt 을 못 찾음');
const make = () => new Function(`let songIdx = 0;
${src.slice(a, b)}
return { at: (l) => shuffledAt(l), next: () => { songIdx += 1; } };`)();

test('곡 순서는 무작위 · 한 바퀴씩 모든 곡 · 같은 곡 연속 없음', () => {
  for (const list of [['x1', 'x2', 'x3', 'x4', 'x5'], ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'], ['p', 'q']]) {
    const firsts = new Set();
    for (let run = 0; run < 60; run++) {
      const p = make();
      const got = [];
      for (let k = 0; k < list.length * 8; k++) { got.push(p.at(list)); assert.equal(p.at(list), got[k], '같은 차례엔 같은 곡'); p.next(); }
      firsts.add(got[0]);
      for (let k = 0; k < got.length; k += list.length) assert.deepEqual([...got.slice(k, k + list.length)].sort(), [...list].sort(), '한 바퀴에 모든 곡 한 번씩');
      for (let k = 1; k < got.length; k++) assert.notEqual(got[k], got[k - 1], '같은 곡이 바로 또 나옴');
    }
    assert.ok(firsts.size >= Math.min(list.length, 2), '첫 곡이 늘 같음 (무작위 아님)');
  }
});

test('목록마다 순서를 따로 기억 (캐럴 목록 ↔ 전체 목록)', () => {
  const p = make();
  const X = ['x1', 'x2', 'x3'], L = ['l1', 'l2', 'l3', 'l4'];
  const x0 = p.at(X), l0 = p.at(L);
  assert.ok(X.includes(x0) && L.includes(l0));
  assert.equal(p.at(X), x0); assert.equal(p.at(L), l0);
});
