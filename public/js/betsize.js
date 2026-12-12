// 홀덤 베팅 금액 버튼 (12/12 a · 혁희 님 요청): 버튼 4개를 사람마다 33% · 75% · 1/3 · 1/4 · 팟 · 올인 으로 바꿔 쓴다.
// 화면(app.js)과 시험(test/bet-sizes.test.js)이 같이 쓴다. 서버는 상관없음 (금액은 늘 최소~올인 사이로 맞춰 보냄).
export const BET_SLOTS = 4;
export const BET_KEYS = ['Q', 'W', 'E', 'R'];
export const DEFAULT_BET_SIZES = ['1/3', '1/2', '팟', '올인'];

// 글자 하나 → { f: 팟의 몇 배, label } 또는 { allin: true, label: '올인' } · 못 읽으면 null
//  33% · 33 % · ３３％ · 1/3 · ½ · 1/2팟 · 팟 · 팟벳 · pot · 2배 · 2x · 올인 · allin
export function parseBetSize(raw) {
  if (raw == null) return null;
  let s = String(raw).normalize('NFKC').toLowerCase().replace(/\s+/g, '').replace(/[⁄∕]/g, '/');
  if (!s) return null;
  if (/^(올인|all-?in|all|max)$/.test(s)) return { allin: true, label: '올인' };
  s = s.replace(/(팟벳|팟|pot)$/, '');
  let f = null;
  let label = null;
  let m;
  if (s === '') { f = 1; label = '팟'; }
  else if ((m = s.match(/^(\d{1,4}(?:\.\d{1,2})?)%$/))) { f = Number(m[1]) / 100; label = `${Number(m[1])}%`; }
  else if ((m = s.match(/^(\d{1,3})\/(\d{1,3})$/))) { const a = Number(m[1]); const b = Number(m[2]); f = b > 0 ? a / b : null; label = `${a}/${b}`; }
  else if ((m = s.match(/^(\d{1,2}(?:\.\d{1,2})?)(x|배)$/))) { f = Number(m[1]); label = `${Number(m[1])}배`; }
  if (!(f >= 0.01) || f > 10) return null; // 0 · 1% 밑 · 10배 넘게는 안 받음
  if (f === 1) label = '팟';
  return { f, label };
}

// 화면에 쓸 이름 (못 읽으면 null)
export function betSizeLabel(raw) {
  const p = parseBetSize(raw);
  return p ? p.label : null;
}

// 저장된 값(오래됐거나 망가졌을 수도) → 언제나 4칸짜리 이름 목록
export function cleanBetSizes(arr) {
  const a = Array.isArray(arr) ? arr : [];
  return DEFAULT_BET_SIZES.map((d, i) => betSizeLabel(a[i]) || d);
}

// 팟의 f배를 걸 때 「몇까지」 (베팅: 팟 × f · 레이즈: 콜 맞춘 뒤 팟 × f 를 더 올림)
export function potBetTo(f, { canBet, totalPot, currentBet, potAfterCall }) {
  return canBet ? totalPot * f : currentBet + potAfterCall * f;
}
