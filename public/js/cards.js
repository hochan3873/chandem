// 카드 그림: 직접 만든 HTML/CSS 카드 (외부 이미지 없음)
const SUIT = {
  s: { sym: '♠', name: '스페이드', color: 'black' },
  h: { sym: '♥', name: '하트', color: 'red' },
  d: { sym: '♦', name: '다이아', color: 'red' },
  c: { sym: '♣', name: '클럽', color: 'black' },
};
const RANK_LABEL = { T: '10', J: 'J', Q: 'Q', K: 'K', A: 'A' };

export function rankLabel(r) { return RANK_LABEL[r] || r; }

// ── 화투(섯다) ─────────────────────────────────────
// 월: [이름, 꽃 그림, 특별한 패(A) 그림]
const HW = {
  1: ['송학', '🌲', '🕊️'], 2: ['매조', '🌸', '🐦'], 3: ['벚꽃', '🌸', '🎏'], 4: ['흑싸리', '🌿', '🐦'], 5: ['난초', '🪻', '🌉'],
  6: ['모란', '🌺', '🦋'], 7: ['홍싸리', '🍂', '🐗'], 8: ['공산', '🌾', '🌕'], 9: ['국화', '🌼', '🍶'], 10: ['단풍', '🍁', '🦌'],
};
const isHwatu = (code) => /^(10|[1-9])[AB]$/.test(code || '');
let deckStyle = 'poker';
/** 뒷면 모양: 'poker' | 'hwatu' */
export function setDeckStyle(s) { deckStyle = s; }

function hwatuHTML(code, cls, style) {
  const m = parseInt(code, 10);
  const special = code.endsWith('A');
  const [name, flower, art] = HW[m];
  const gwang = special && [1, 3, 8].includes(m);
  const yeol = special && [4, 7, 9].includes(m);
  cls.push('hwatu', `hw-m${m}`);
  if (gwang) cls.push('hw-gwang');
  // 그림: /img/hwatu/{월}{A|B}.webp (젠스파크로 그린 화투), 없으면 이모지로 대신
  return `<span class="${cls.join(' ')} hw-img" style="background-image:url('/img/hwatu/${m}${code.slice(-1)}.webp');${style ? style.replace(/^ style="|"$/g, '') : ''}" role="img" aria-label="${m}월 ${name}${gwang ? ' 광' : yeol ? ' 열끗' : ''}">`
    + `<b class="hw-num">${m}</b><span class="hw-art">${special ? art : flower}</span><span class="hw-name">${name}</span>`
    + `${gwang ? '<i class="hw-mark hw-mark-g">光</i>' : yeol ? '<i class="hw-mark hw-mark-y">열</i>' : ''}</span>`;
}

export function cardName(code) {
  if (!code || code === '??') return '뒷면 카드';
  if (isHwatu(code)) return `${parseInt(code, 10)}월 ${HW[parseInt(code, 10)][0]}`;
  return `${SUIT[code[1]].name} ${rankLabel(code[0])}`;
}

/**
 * code: "As" | "??"(뒷면) | null(빈 자리)
 * opts: { size: 'sm'|'md'|'lg', anim: bool, highlight: bool, dim: bool, delay: ms }
 */
// 삼성 인터넷(삼성 인터넷으로 설치한 앱 포함)의 '다크 모드'는 화면을 그리는 순간 글자·바탕 색을 바꿔 버린다.
// 사이트가 막을 수도, 켜졌는지 알아챌 수도 없고 아래 '반대 색 + 다시 뒤집기'(.card-face)도 무시해서 카드가 검게 나왔음 (사장님 12/10 '다시 깔았는데 까매졌어')
// 그림(img)은 뒤집지 않고 조금 어둡게만 하므로 → 삼성 인터넷에서는 카드 앞면을 그림(PNG)으로 그려 넣는다 (다크 모드면 밝은 회색 카드 · 아니면 흰 카드)
// 시험용: localStorage 'chandem:cardImg' = '1' 이면 어느 브라우저든 그림 · '0' 이면 끔
const UA = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
let faceImg = /SamsungBrowser/i.test(UA);
try { const f = localStorage.getItem('chandem:cardImg'); if (f === '1') faceImg = true; else if (f === '0') faceImg = false; } catch { /* 무시 */ }
const FW = 210, FH = 294; // 큰 카드(68px)도 폰에서 또렷하게 (3배 화면)
const FACE_FONT = '"Pretendard Variable", Pretendard, "Noto Sans KR", system-ui, sans-serif';
const faceCache = new Map();
try { if (typeof document !== 'undefined' && document.fonts) document.fonts.addEventListener('loadingdone', () => faceCache.clear()); } catch { /* 무시 */ }
function faceURL(r, s, small) {
  const key = r + s.sym + (small ? 's' : '');
  const hit = faceCache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas'); c.width = FW; c.height = FH;
  const g = c.getContext('2d');
  if (!g) return '';
  g.fillStyle = '#fff';
  g.beginPath();
  if (g.roundRect) g.roundRect(1, 1, FW - 2, FH - 2, FW * 0.12); else g.rect(1, 1, FW - 2, FH - 2);
  g.fill();
  g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.16)'; g.stroke();
  g.fillStyle = s.color === 'red' ? '#d0101f' : '#111';
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  // 크기 · 자리는 style.css 의 .card-corner · .card-pip 과 같게 (아주 작은 카드 card-xs 는 글씨를 더 크게)
  const rs = small ? 0.46 : 0.38, ss = small ? 0.38 : 0.28, ps = small ? 0.54 : 0.62;
  const sym = s.sym + '︎'; // 무늬가 그림 글자(이모지)로 바뀌지 않게
  const ink = (t, px) => { g.font = `800 ${Math.round(px)}px ${FACE_FONT}`; const m = g.measureText(t); return { m, w: m.actualBoundingBoxLeft + m.actualBoundingBoxRight, h: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent }; };
  try { if ('letterSpacing' in g) g.letterSpacing = `${(-0.04 * FW * rs).toFixed(1)}px`; } catch { /* 무시 */ }
  const R = ink(r, FW * rs);
  const top = FH * 0.07, x0 = FW * 0.09;
  const colW = R.w;
  g.fillText(r, x0 + R.m.actualBoundingBoxLeft, top + R.m.actualBoundingBoxAscent);
  try { if ('letterSpacing' in g) g.letterSpacing = '0px'; } catch { /* 무시 */ }
  const S1 = ink(sym, FW * ss);
  const cx = x0 + colW / 2;
  g.fillText(sym, cx - S1.w / 2 + S1.m.actualBoundingBoxLeft, top + R.h + FH * 0.035 + S1.m.actualBoundingBoxAscent);
  const P = ink(sym, FW * ps);
  g.fillText(sym, FW * 0.92 - P.w + P.m.actualBoundingBoxLeft, FH * 0.93 - P.m.actualBoundingBoxDescent);
  let u = '';
  try { u = c.toDataURL('image/png'); } catch { u = ''; }
  // 그림 글자(약 1만 자)를 화면 그릴 때마다 넣지 않게 짧은 주소(blob:)로 바꿔 둔다
  try { const b = atob(u.split(',')[1]); const a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); u = URL.createObjectURL(new Blob([a], { type: 'image/png' })); } catch { /* 긴 주소 그대로 */ }
  if (u) faceCache.set(key, u);
  return u;
}

export function cardHTML(code, opts = {}) {
  const size = opts.size || 'md';
  const cls = ['card', `card-${size}`];
  if (opts.anim) cls.push('card-deal');
  if (opts.highlight) cls.push('card-hl');
  if (opts.dim) cls.push('card-dim');
  if (opts.cls) cls.push(opts.cls);
  const style = opts.delay ? ` style="animation-delay:${opts.delay}ms"` : '';
  if (!code) return `<span class="${cls.join(' ')} card-empty" aria-hidden="true"></span>`;
  if (code === '??') {
    if (deckStyle === 'hwatu') return `<span class="${cls.join(' ')} hwatu hw-back"${style} role="img" aria-label="뒷면 화투"><span class="hw-back-mark">찬</span></span>`;
    return `<span class="${cls.join(' ')} card-back"${style} role="img" aria-label="뒷면 카드"><span class="card-back-mark">찬</span></span>`;
  }
  if (isHwatu(code)) return hwatuHTML(code, cls, style);
  const s = SUIT[code[1]];
  const r = rankLabel(code[0]);
  cls.push(`suit-${s.color}`, `suit-${code[1]}`);
  if (faceImg && typeof document !== 'undefined') {
    const src = faceURL(r, s, size === 'xs');
    if (src) return `<span class="${cls.join(' ')} card-pic"${style} role="img" aria-label="${s.name} ${r}"><img class="card-img" src="${src}" alt="" draggable="false"></span>`;
  }
  // 앞면은 반대 색으로 칠한 판(card-face)에 담고 CSS 로 다시 뒤집는다 → 폰이 화면을 '강제로 어둡게' 해도 흰 카드 (style.css .card-face)
  return `<span class="${cls.join(' ')}"${style} role="img" aria-label="${s.name} ${r}">`
    + `<span class="card-face"><span class="card-corner"><b>${r}</b><i>${s.sym}</i></span>`
    + `<span class="card-pip">${s.sym}</span></span>`
    + `</span>`;
}

export function cardsHTML(codes, opts = {}) {
  return (codes || []).map((c, i) => cardHTML(c, { ...opts, delay: opts.stagger ? i * opts.stagger : 0 })).join('');
}
