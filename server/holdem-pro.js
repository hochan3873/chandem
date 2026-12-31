'use strict';
// 찬덤 홀덤 '내 지갑 · 연습 테이블 · 실력 티어'
//  · 지갑: 연습 테이블(상주 플레이어와 치는 판)에 들고 들어가는 칩. 무한이 아니고, 기본금 아래로 떨어지면 하루 3번까지 기본금으로 충전
//  · 손님(비회원)도 이 기기 열쇠(guest id + key)로 지갑·기록이 쌓이고, 나중에 로그인하면 계정으로 옮겨 간다
//  · 실력 티어: 연습 테이블 판마다 내 행동을 기록해 점수를 낸다 (포커 HUD 지표 + 결정 품질 + 심리)
//    - 프리플랍 규율(P): 자리별 참고 범위 안의 패로만 들어갔나 · 림프 · VPIP-PFR 간격
//    - 결정 품질(D): 리버·올인처럼 승부가 정해지는 결정에서 팟 오즈대로 했나 (실제 상대 패 기준 승률)
//    - 공격성(A): AF · AFq 가 이기는 사람 범위(2~3.5 · 45~60%)인가
//    - 쇼다운(S): WTSD 24~30% · W$SD 50% 이상
//    - 결과(R): 판당 BB 손익(bb/100), 판이 적으면 0 쪽으로 강하게 당김 (운 보정)
//    - 심리(Ψ): 큰 판을 진 뒤 7판 동안 VPIP 가 평소보다 크게 오르면 '틸트'
//    참고: deucescracked HUD stats · blackrain79 6-max/풀링 목표치 · AIVAT(결과보다 결정 품질) · Poker Arena composure 지표
const crypto = require('crypto');
const { newDeck, bestHand, compareScore } = require('./engine/cards');
const bot = require('./bot');
const { isOwnerName } = require('./masters');
/** 꾸미기 · 캐릭터를 전부 공짜로 쓰는 계정: 운영자 + 사장님 아이디 둘 다 (12/28 — 크롬 쪽 아이디는 빠져 있었음) */
const freeAll = (u) => !!(u && (u.isMaster || isOwnerName(u.username)));

const BASE = 10000;          // 기본금 (처음 지갑 · 하루 충전 금액)
const REFILLS_PER_DAY = 3;   // 기본금 아래로 떨어졌을 때 하루 충전 횟수
const KV_KEY = 'holdem:pro';
// 다시보기(최대 500개)는 따로 저장 — 프로필 묶음과 같이 두면 한 판마다 통째로(1MB 넘게) 다시 보내야 해서 (12/18 Render 전송량)
//  예전 서버가 holdem:pro 안에 같이 넣어 둔 다시보기도 읽어서 합친다 (처음 한 번 옮겨 저장)
const RKEY = 'holdem:replays';
const SAVE_MS = 30000; // 묶음이 1MB 넘음 — 한 판마다 통째로 저장하면 전송량이 큼 (12/18: 4초 → 30초 · 꺼질 때는 바로 저장)

// 연습 테이블 (상주 플레이어와 치는 판). buy = [최소, 최대] 바이인
const PAIR_DAY_MAX = 40000; // 온라인 테이블: 하루에 한 사람에게서 다른 사람에게 넘어갈 수 있는 칩 (칩 몰아주기 막기 · 12/29)
const TABLES = [
  { id: 'starter', name: '입문 테이블', desc: '처음이라면 여기서', online: true, coach: true, sb: 10, bb: 20, buy: [1000, 4000], seats: 6, style: 'easy' },
  { id: 'town', name: '동네 고수', desc: '6명 · 블라인드 50/100', online: true, sb: 50, bb: 100, buy: [5000, 20000], seats: 6, style: 'master' },
  { id: 'heads', name: '1:1 맞대결', desc: '상대 한 명과 정면 승부', sb: 25, bb: 50, buy: [2500, 10000], seats: 2, style: 'master' },
  { id: 'lounge', name: '라운지', desc: '9명 큰 테이블 · 200/400', sb: 200, bb: 400, buy: [20000, 80000], seats: 9, style: 'master' },
  { id: 'high', name: '하이롤러', desc: '큰손들만 · 1000/2000', sb: 1000, bb: 2000, buy: [100000, 400000], seats: 6, style: 'boss' },
];

// 티어 (점수 0~100, 위 티어는 판 수가 모자라면 한 칸 아래)
const TIERS = [
  { min: 86, name: '그랜드마스터', key: 'gm', color: '#ff5d73', hands: 800 },
  { min: 75, name: '마스터', key: 'master', color: '#c77dff', hands: 400 },
  { min: 64, name: '다이아', key: 'dia', color: '#6fd3ff', hands: 150 },
  { min: 53, name: '플래티넘', key: 'plat', color: '#4fe0c1', hands: 0 },
  { min: 42, name: '골드', key: 'gold', color: '#ffd35a', hands: 0 },
  { min: 30, name: '실버', key: 'silver', color: '#cfd8e3', hands: 0 },
  { min: -Infinity, name: '브론즈', key: 'bronze', color: '#d59a6a', hands: 0 },
];
const PLACEMENT = 30; // 이보다 적으면 '배치 중'
// 친구 방 실력은 덜 당긴다 (12/10 사장님 '왜 다 똑같아? 거의 36.2점'): 친구 방은 판이 적어서(19판이면 300 기준 6%만 반영)
// 누구나 35~37점이 됐다 → 40 (19판이면 32% · 60판이면 60% 반영). 친구 방 점수는 티어 · 순위에 안 들어가서 덜 당겨도 된다
const FRIEND_EVAL = { prior: 40 };

// 출석: 7일 연속이면 큰 보상, 그 뒤로 다시 1일째부터
const CHECKIN = [1000, 1500, 2000, 2500, 3000, 4000, 10000];
// 오늘의 미션: 날마다 3개 (날짜로 고름) · 연습 테이블 판으로 센다
const MISSIONS = {
  play10: { name: '온라인 테이블 10판 치기', goal: 10, reward: 2000, f: (x) => 1 },
  play25: { name: '온라인 테이블 25판 치기', goal: 25, reward: 4000, f: (x) => 1 },
  win3: { name: '3판 이기기', goal: 3, reward: 2000, f: (x) => x.won },
  win8: { name: '8판 이기기', goal: 8, reward: 4000, f: (x) => x.won },
  sd2: { name: '끝까지 가서 2번 이기기', goal: 2, reward: 3000, f: (x) => x.sdWon },
  twopair: { name: '투페어 이상으로 이기기', goal: 2, reward: 2500, f: (x) => (x.won && x.cat >= 2 ? 1 : 0) },
  straight: { name: '스트레이트 이상으로 이기기', goal: 1, reward: 4000, f: (x) => (x.won && x.cat >= 4 ? 1 : 0) },
  raise5: { name: '프리플랍에 레이즈로 5번 들어가기', goal: 5, reward: 1500, f: (x) => x.pfr },
  bigpot: { name: '빅블라인드 30개 넘는 팟 이기기', goal: 1, reward: 3000, f: (x) => (x.won && x.potBB >= 30 ? 1 : 0) },
  good5: { name: '큰 결정 맞게 하기 5번', goal: 5, reward: 3000, f: (x) => x.decOk },
};
const MISSION_KEYS = Object.keys(MISSIONS);
// 업적 (한 번만 · 칩 보상)
const ACHIEVEMENTS = {
  first_win: { name: '첫 승리', desc: '온라인 테이블에서 처음 이기기', reward: 1000, icon: 'thumbs' },
  hands100: { name: '100판 돌파', desc: '온라인 테이블 100판', reward: 3000, icon: 'ribbon' },
  hands500: { name: '500판 돌파', desc: '온라인 테이블 500판', reward: 10000, icon: 'medal' },
  hands1000: { name: '1000판의 사나이', desc: '온라인 테이블 1000판', reward: 20000, icon: 'trophy' },
  streak5: { name: '5연승', desc: '다섯 판 연속 이기기', reward: 5000, icon: 'fire' },
  flush: { name: '플러시', desc: '플러시로 이기기', reward: 2000, icon: 'cards' },
  fullhouse: { name: '풀하우스', desc: '풀하우스로 이기기', reward: 3000, icon: 'house' },
  quads: { name: '포카드', desc: '포카드로 이기기', reward: 10000, icon: 'clover' },
  sflush: { name: '스트레이트 플러시', desc: '스트레이트 플러시로 이기기', reward: 30000, icon: 'rainbow' },
  royal: { name: '로열 플러시', desc: '꿈의 족보로 이기기', reward: 100000, icon: 'crown' },
  bigpot100: { name: '대박 팟', desc: '빅블라인드 100개 넘는 팟 이기기', reward: 5000, icon: 'moneybag' },
  gold: { name: '골드 달성', desc: '실력 티어 골드', reward: 5000, icon: 'medal' },
  dia: { name: '다이아 달성', desc: '실력 티어 다이아', reward: 20000, icon: 'gem' },
  master: { name: '마스터 달성', desc: '실력 티어 마스터', reward: 50000, icon: 'gradcap' },
  refer1: { name: '친구 초대', desc: '초대한 친구가 첫 판 치기', reward: 0, icon: 'handshake' },
  daily1: { name: '정기전 우승', desc: '정기 토너먼트 1등', reward: 0, icon: 'trophy' },
  week7: { name: '7일 개근', desc: '7일 연속 출석', reward: 0, icon: 'calendar' },
};
// 꾸미기 상점: 카드 뒷면 · 테이블 색 (칩으로 사고 바로 적용)
const TRIAL_MS = 60 * 60 * 1000; // 하루 한 번 무료 체험 시간
const SHOP = [
  { id: 'back-red', kind: 'back', name: '클래식 레드', price: 0 },
  { id: 'back-navy', kind: 'back', name: '네이비 블루', price: 15000 },
  { id: 'back-black', kind: 'back', name: '블랙 골드', price: 30000 },
  { id: 'back-mint', kind: 'back', name: '민트 체크', price: 20000 },
  { id: 'back-paw', kind: 'back', name: '동물 발자국', price: 40000 },
  { id: 'felt-red', kind: 'felt', name: '레드 벨벳', price: 0 },
  { id: 'felt-green', kind: 'felt', name: '카지노 그린', price: 25000 },
  { id: 'felt-blue', kind: 'felt', name: '로열 블루', price: 35000 },
  { id: 'felt-purple', kind: 'felt', name: '퍼플 나이트', price: 50000 },
  { id: 'felt-black', kind: 'felt', name: '블랙 다이아', price: 80000 },
  // 고급(그림) — Gemini 로 그린 무늬
  { id: 'back-deco', kind: 'back', name: '아르데코 왕관', price: 120000, lux: true },
  { id: 'back-damask', kind: 'back', name: '실버 다마스크', price: 100000, lux: true },
  { id: 'back-emerald', kind: 'back', name: '에메랄드 대리석', price: 150000, lux: true },
  { id: 'back-dragon', kind: 'back', name: '황금 쌍용', price: 200000, lux: true },
  { id: 'back-rose', kind: 'back', name: '로즈골드 하트', price: 120000, lux: true },
  { id: 'back-neon', kind: 'back', name: '네온 사이버', price: 150000, lux: true },
  { id: 'back-dancheong', kind: 'back', name: '단청 태극', price: 180000, lux: true },
  { id: 'back-crystal', kind: 'back', name: '크리스털 왕관', price: 250000, lux: true },
  { id: 'felt-damask', kind: 'felt', name: '에메랄드 다마스크', price: 150000, lux: true },
  { id: 'felt-wave', kind: 'felt', name: '청록 물결', price: 150000, lux: true },
  { id: 'felt-fleur', kind: 'felt', name: '버건디 백합', price: 180000, lux: true },
  { id: 'felt-leather', kind: 'felt', name: '블랙 가죽', price: 200000, lux: true },
  { id: 'felt-cloud', kind: 'felt', name: '주홍 구름 비단', price: 220000, lux: true },
  { id: 'felt-galaxy', kind: 'felt', name: '은하수', price: 250000, lux: true },
  { id: 'felt-marble', kind: 'felt', name: '카라라 대리석', price: 300000, lux: true },
  // 크리스마스 (12/10) — 5만 칩
  { id: 'back-xmas', kind: 'back', name: '크리스마스 트리', price: 50000, season: 'xmas' },
  { id: 'felt-xmas', kind: 'felt', name: '크리스마스 체크', price: 50000, season: 'xmas' },
  // 특별 캐릭터 (12/28) — 칩으로 사야 쓸 수 있고, 저마다 특수 표정 3개가 붙는다 (표정은 room.js CHAR_EMOTES)
  { id: 'char-duck', kind: 'char', name: '멘붕 오리', price: 300000, av: 13 },
  { id: 'char-alpaca', kind: 'char', name: '포커페이스 알파카', price: 300000, av: 14 },
  { id: 'char-otter', kind: 'char', name: '타짜 수달', price: 350000, av: 15 },
  { id: 'char-raccoon', kind: 'char', name: '도박중독 너구리', price: 400000, av: 11 },
  { id: 'char-gorilla', kind: 'char', name: '고릴라 회장', price: 500000, av: 12 },
  { id: 'char-jaeuk', kind: 'char', name: '계란장수 재욱', price: 550000, av: 16 }, // 12/31 · 콜 · 레이즈 목소리까지 바뀜
  // 캐릭터 풀세트 (12/28) — 맵 · 테이블 · 카드 뒷면 · 일반 표정까지 그 동물로. 그 캐릭터가 있어야 살 수 있다
  //  값 기준: 출석 + 미션을 다 하면 하루 약 1만 2천 칩 → 캐릭터까지 합쳐 두 달 ~ 네 달 (연습 테이블에서 따면 더 빠름)
  { id: 'set-duck', kind: 'set', name: '오리 농장', price: 400000, av: 13, needs: 'char-duck' },
  { id: 'set-alpaca', kind: 'set', name: '알파카 목장', price: 400000, av: 14, needs: 'char-alpaca' },
  { id: 'set-otter', kind: 'set', name: '수달 도박선', price: 500000, av: 15, needs: 'char-otter' },
  { id: 'set-raccoon', kind: 'set', name: '너구리 뒷골목', price: 600000, av: 11, needs: 'char-raccoon' },
  { id: 'set-jaeuk', kind: 'set', name: '재욱네 계란가게', price: 700000, av: 16, needs: 'char-jaeuk' }, // 12/31
  { id: 'set-gorilla', kind: 'set', name: '고릴라 회장실', price: 800000, av: 12, needs: 'char-gorilla' },
];
/** 크리스마스 꾸미기는 12월 1~25일(한국 시간)에만 판다 (이미 산 것은 계속 씀) */
const xmasOpen = (t) => { const d = new Date(t + 9 * 3600e3); return d.getUTCMonth() === 11 && d.getUTCDate() <= 25; };
const REFER_REWARD = 5000; const REFER_MAX = 20;
// 정기 토너먼트: 매일 밤 9시(한국 시간) · 10분 전부터 등록 · 상금은 지갑으로
const DAILY = { hour: 21, openMin: 10, startChips: 5000, prizes: [30000, 15000, 7000] };

const kstDay = (t) => new Date(t + 9 * 3600 * 1000).toISOString().slice(0, 10);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const band = (x, lo, hi, soft) => (x >= lo && x <= hi ? 100 : 100 * Math.max(0, 1 - (x < lo ? lo - x : x - hi) / soft));
const shrink = (k, n, p0, m = 30) => (k + m * p0) / (n + m);
const hashKey = (k) => crypto.createHash('sha256').update(String(k)).digest('hex').slice(0, 32);

function emptyStats() {
  return {
    hands: 0, won: 0, net: 0, netBB: 0, vpip: 0, pfr: 0, limpOpp: 0, limp: 0,
    aggB: 0, aggC: 0, aggF: 0, sawFlop: 0, sd: 0, sdWon: 0, wwsf: 0,
    judged: 0, inRange: 0, dec: 0, decOk: 0, decW: 0, decOkW: 0,
    postN: 0, postV: 0, baseN: 0, baseV: 0, tiltLeft: 0, bigLoss: 0,
    best: null, bestRank: -1, bigPot: 0,
  };
}

// ── 한 판에서 내 행동 뽑기 ─────────────────────────────
// 자리 이름: 버튼에서 몇 번째인가 (n명 테이블)
function positionOf(hand, id) {
  const order = hand.orderFromButton(); // [SB, BB, ..., BTN]
  const n = order.length;
  const i = order.indexOf(id);
  if (n === 2) return i === 1 ? 'BB' : 'BTN'; // 헤즈업: 버튼이 SB
  if (i === 0) return 'SB';
  if (i === 1) return 'BB';
  const fromBtn = n - 1 - i; // 0 = BTN, 1 = CO, 2 = HJ ...
  return ['BTN', 'CO', 'HJ'][fromBtn] || 'EP';
}
// 먼저 들어갈 때(레이즈) 참고 범위: 상위 몇 % (6-max 기준, 풀링은 좁게) · 헤즈업 버튼은 넓게
const RFI = { BTN: 0.45, CO: 0.28, HJ: 0.21, EP: 0.16, SB: 0.35, BB: 0.35 };

/** 실제 상대 패를 알고 있을 때 승률 (보드가 덜 깔렸으면 무작위로 채워 여러 번) */
function equityVsHands(hole, opps, board, iters = 240) {
  if (!opps.length) return 1;
  const used = new Set([...hole, ...board, ...opps.flat()]);
  const rest = newDeck().filter((c) => !used.has(c));
  const need = 5 - board.length;
  const runs = need === 0 ? 1 : iters;
  let win = 0;
  for (let it = 0; it < runs; it++) {
    const d = rest.slice();
    for (let k = 0; k < need; k++) { const j = k + Math.floor(Math.random() * (d.length - k)); [d[k], d[j]] = [d[j], d[k]]; }
    const full = board.concat(d.slice(0, need));
    const mine = bestHand(hole.concat(full)).score;
    let lost = false; let ties = 1;
    for (const o of opps) {
      const c = compareScore(mine, bestHand(o.concat(full)).score);
      if (c < 0) { lost = true; break; }
      if (c === 0) ties++;
    }
    if (!lost) win += 1 / ties;
  }
  return win / runs;
}

/** 엔진 Hand 하나 → 이 사람의 지표 조각 */
function handFeatures(hand, id) {
  const me = hand.seatOf(id);
  if (!me || !hand.result || !Array.isArray(me.hole) || me.hole.length !== 2) return null;
  const bb = hand.bb || 1;
  const pos = positionOf(hand, id);
  const n = hand.seats.length;
  const f = { vpip: 0, pfr: 0, limpOpp: 0, limp: 0, aggB: 0, aggC: 0, aggF: 0, sawFlop: 0, sd: 0, sdWon: 0, wwsf: 0, judged: 0, inRange: 0, dec: 0, decOk: 0, decW: 0, decOkW: 0 };
  // 기록을 다시 따라가며 팟·콜 금액을 계산
  let pot = 0; let streetMax = 0; const streetBet = {}; const folded = new Set();
  let board = []; let stage = 'preflop'; let preRaised = false; let preCalled = false; let firstVoluntary = true;
  for (const e of hand.log) {
    if (e.type === 'street') { board = (e.board || []).slice(); stage = { 3: 'flop', 4: 'turn', 5: 'river' }[board.length] || stage; streetMax = 0; for (const k in streetBet) streetBet[k] = 0; continue; }
    if (e.type === 'blind' || e.type === 'ante') { pot += e.amount || 0; if (e.type === 'blind') { streetBet[e.id] = (streetBet[e.id] || 0) + (e.amount || 0); streetMax = Math.max(streetMax, streetBet[e.id]); } continue; }
    if (e.type === 'return') { pot -= e.amount || 0; continue; }
    if (!['fold', 'check', 'call', 'bet', 'raise', 'allin'].includes(e.type)) continue;
    const toCall = Math.max(0, streetMax - (streetBet[e.id] || 0));
    if (e.id === id) {
      const voluntary = ['call', 'bet', 'raise', 'allin'].includes(e.type);
      const aggressive = ['bet', 'raise'].includes(e.type) || (e.type === 'allin' && (e.to || 0) > streetMax);
      if (stage === 'preflop') {
        if (voluntary && !f.vpip) {
          f.vpip = 1;
          // 프리플랍 규율: 이 자리에서 들어가도 되는 패였나
          const pct = bot.handPct(me.hole);
          let width = preRaised ? (pos === 'BB' ? 0.35 : 0.15) : (RFI[pos] || 0.2);
          if (n === 2) width = preRaised ? 0.45 : 0.75;
          else if (n >= 8) width *= 0.8;
          f.judged = 1; f.inRange = pct <= width + 0.05 ? 1 : 0;
        }
        if (aggressive) f.pfr = 1;
        if (firstVoluntary && !preRaised && !preCalled && pos !== 'BB' && (voluntary || e.type === 'fold')) {
          f.limpOpp = 1;
          if (e.type === 'call' && pos !== 'SB') f.limp = 1;
        }
        if (voluntary || e.type === 'fold') firstVoluntary = false;
      } else {
        if (aggressive) f.aggB++; else if (e.type === 'call' || (e.type === 'allin' && toCall > 0)) f.aggC++; else if (e.type === 'fold') f.aggF++;
      }
      // 결정 품질: 큰 베팅(팟의 1/3 이상)을 받았을 때, 리버거나 올인이 걸린 결정만 (실제 상대 패로 승률)
      const opp = hand.seats.filter((s) => s.id !== id && !folded.has(s.id));
      const bigFace = toCall > 0 && toCall >= pot / 3;
      const allinSpot = toCall > 0 && (toCall >= (me.startStack || 0) * 0.5 || opp.some((s) => s.allIn));
      if (bigFace && (stage === 'river' || allinSpot) && opp.length) {
        const eq = equityVsHands(me.hole, opp.map((s) => s.hole), board, stage === 'river' ? 1 : 200);
        const need = toCall / (pot + toCall);
        const cont = e.type !== 'fold';
        const ok = cont ? eq >= need - 0.03 : eq < need + 0.03;
        const w = Math.max(1, (pot + toCall) / bb);
        f.dec++; f.decW += w; if (ok) { f.decOk++; f.decOkW += w; }
      }
    }
    if (e.type === 'fold') folded.add(e.id);
    if (['call', 'bet', 'raise', 'allin'].includes(e.type)) {
      pot += e.amount || 0;
      streetBet[e.id] = e.to != null ? e.to : (streetBet[e.id] || 0) + (e.amount || 0);
      if (stage === 'preflop' && e.id !== id) { if (streetBet[e.id] > streetMax && streetBet[e.id] > bb) preRaised = true; else preCalled = true; }
      streetMax = Math.max(streetMax, streetBet[e.id]);
    }
  }
  const r = hand.result;
  const finalBoard = r.board || hand.board || [];
  const won = (r.winners || []).includes(id);
  // 플랍을 봤나: 프리플랍에 폴드하지 않았고 바닥이 3장 이상 깔렸다
  const foldedPre = hand.log.some((e) => e.id === id && e.type === 'fold' && e.stage === 'preflop');
  if (!foldedPre && finalBoard.length >= 3) {
    f.sawFlop = 1;
    if (won) f.wwsf = 1;
    if (r.type === 'showdown' && r.hands && r.hands[id]) { f.sd = 1; if (won) f.sdWon = 1; }
  }
  const delta = (r.deltas || {})[id] || 0;
  const hi = r.type === 'showdown' && r.hands && r.hands[id];
  return { ...f, won: won ? 1 : 0, delta, deltaBB: delta / bb, bb, handName: hi ? hi.name : null, handRank: hi ? (typeof hi.rank === 'number' ? hi.rank : hi.category) : null, pot: hand.totalPot };
}

/** 지표 누적 */
function addHand(st, f) {
  st.hands++; if (f.won) st.won++;
  st.net += f.delta; st.netBB += f.deltaBB;
  for (const k of ['vpip', 'pfr', 'limpOpp', 'limp', 'aggB', 'aggC', 'aggF', 'sawFlop', 'sd', 'sdWon', 'wwsf', 'judged', 'inRange', 'dec', 'decOk', 'decW', 'decOkW']) st[k] += f[k] || 0;
  // 틸트: 20BB 이상 크게 진 판 뒤 7판 동안의 VPIP 를 따로 센다
  if (st.tiltLeft > 0) { st.postN++; st.postV += f.vpip; st.tiltLeft--; } else { st.baseN++; st.baseV += f.vpip; }
  if (f.deltaBB <= -20) { st.tiltLeft = 7; st.bigLoss++; }
  if (f.won && f.handName && (f.handRank || 0) > st.bestRank) { st.bestRank = f.handRank || 0; st.best = f.handName; }
  if (f.won) st.bigPot = Math.max(st.bigPot, f.pot || 0);
}

/** 지표 → 점수 · 티어 · 스타일 · 심리
 *  prior: 판이 적을 때 점수를 35점 쪽으로 당기는 세기 (친 판 수가 prior 와 같으면 35점과의 차이를 절반만 반영) — 혼자 연습(티어 · 순위)은 300 */
function evaluate(st, { prior = 300 } = {}) {
  const n = st.hands | 0;
  const vpip = shrink(st.vpip, n, 0.32) * 100;
  const pfr = shrink(st.pfr, n, 0.14) * 100;
  const af = (st.aggB + 1) / (st.aggC + 1);
  const afq = shrink(st.aggB, st.aggB + st.aggC + st.aggF, 0.38) * 100;
  const wtsd = shrink(st.sd, st.sawFlop, 0.30) * 100;
  const wsd = shrink(st.sdWon, st.sd, 0.48, 15) * 100;
  const inRange = shrink(st.inRange, st.judged, 0.6, 20);
  const limpPct = st.limpOpp ? st.limp / st.limpOpp : 0;
  const P = clamp(0.7 * (100 * inRange - 20 * Math.min(1, limpPct / 0.15) - 15 * Math.max(0, (vpip - pfr - 6) / 15)) + 0.3 * (0.5 * band(vpip, 17, 30, 15) + 0.5 * band(pfr, 12, 25, 12)), 0, 100);
  const D = 100 * shrink(st.decOkW, st.decW, 0.6, 15);
  const A = 0.5 * band(af, 1.8, 3.5, 2) + 0.5 * band(afq, 40, 60, 25);
  const S = clamp(0.5 * band(wtsd, 22, 32, 10) + 0.5 * band(wsd, 48, 60, 10) - (wtsd > 34 && wsd < 46 ? 20 : 0), 0, 100);
  // 결과: bb/100 을 판 수에 맞게 0 쪽으로 당김 (σ=90, τ=10)
  const wr = n ? (st.netBB / n) * 100 : 0;
  const w = n ? 100 / (100 + 8100 / (n / 100)) : 0;
  const R = clamp(50 + 2.5 * w * wr, 0, 100);
  // 심리: 틸트(큰 판 진 뒤 VPIP 상승)
  const baseV = st.baseN ? st.baseV / st.baseN : 0.3;
  const postV = st.postN ? st.postV / st.postN : baseV;
  const tilt = st.postN >= 5 ? clamp(Math.max(0, (postV - baseV) / Math.max(baseV, 0.05)) * 0.8, 0, 1) * (st.bigLoss / (st.bigLoss + 5)) : 0;
  const psi = 6 * tilt;
  const raw = 0.25 * P + 0.25 * D + 0.15 * A + 0.15 * S + 0.20 * R - psi;
  const c = n / (n + prior);
  const score = Math.round((35 + c * (raw - 35)) * 10) / 10;
  // 티어: 판 수가 모자라면 한 칸 아래
  let ti = TIERS.findIndex((t) => score >= t.min);
  while (ti < TIERS.length - 1 && n < TIERS[ti].hands) ti++;
  const tier = n < PLACEMENT ? null : { ...TIERS[ti], hands: undefined };
  // 플레이 스타일 (50판부터)
  let style = null;
  if (n >= 50) {
    const aggressive = pfr / Math.max(vpip, 1) >= 0.7 && (af >= 2 || afq >= 42);
    if (vpip >= 40 && pfr >= 30 && af > 4) style = '폭주형';
    else if (vpip >= 30 && pfr / vpip < 0.45 && af < 1.5) style = '따라가기형';
    else if (vpip > 26 && aggressive) style = '과감한 공격형';
    else if (vpip > 26) style = '느긋한 참여형';
    else if (vpip < 13 && aggressive) style = '철벽형';
    else if (vpip < 17 && !aggressive) style = '바위형';
    else if (aggressive) style = '신중한 공격형';
    else style = '소극형';
  }
  const tips = [];
  if (n >= 30) {
    if (limpPct > 0.15) tips.push('콜로만 들어가는 판이 많아요 · 들어갈 땐 레이즈로');
    if (vpip > 35) tips.push('너무 많은 패로 들어가요 · 자리별 시작 패를 좁혀 보세요');
    if (vpip < 14) tips.push('너무 조심스러워요 · 딜러 자리와 그 오른쪽 자리에선 더 넓게');
    if (af < 1.3 && st.aggB + st.aggC > 20) tips.push('플랍 이후 콜만 해요 · 좋은 패는 베팅으로');
    if (wtsd > 34 && wsd < 46) tips.push('끝까지 너무 자주 따라가요 (무리한 콜 주의)');
    if (st.decW > 0 && st.decOkW / st.decW < 0.55) tips.push('큰 베팅 앞에서 팟 오즈와 다르게 결정했어요');
    if (tilt > 0.3) tips.push('큰 판을 진 뒤 흔들려요 (마음 다잡기)');
  }
  return {
    score, tier, placement: n < PLACEMENT ? PLACEMENT - n : 0, style, tips,
    parts: { P: Math.round(P), D: Math.round(D), A: Math.round(A), S: Math.round(S), R: Math.round(R) },
    stats: { hands: n, winRate: n ? Math.round((st.won / n) * 100) : 0, vpip: Math.round(vpip), pfr: Math.round(pfr), af: Math.round(af * 10) / 10, wtsd: Math.round(wtsd), wsd: Math.round(wsd), bb100: Math.round(wr * 10) / 10, net: st.net, decisions: st.dec, decRate: st.decW ? Math.round((st.decOkW / st.decW) * 100) : null, tilt: Math.round(tilt * 100), best: st.best, bigPot: st.bigPot },
  };
}

function createHoldemPro({ kv = null, now = Date.now, loadRetryMs = 30000 } = {}) {
  let data = { profiles: {} };
  let dirty = false; let timer = null;
  let rdirty = false; // 다시보기가 바뀌었나 (바뀐 때만 다시보기 묶음을 저장)
  // 저장소에서 제대로 읽어 왔나: 못 읽었으면 저장하지 않는다 (빈 지갑들로 저장소 전체를 덮어 모두의 기록이 지워지지 않게).
  // 못 읽었으면 30초마다 다시 읽어 보고, 읽히면 저장소 것을 바탕으로 그사이 처음 온 사람만 더해서 다시 저장하기 시작한다.
  let loadOk = !kv;
  let loadTimer = null;
  async function load(first) {
    let v;
    try { v = await readBoth(); } catch (e) {
      console.error('[holdem-pro] 불러오기 실패 — 읽힐 때까지 저장하지 않음', e.message);
      if (!loadTimer) { loadTimer = setTimeout(() => { loadTimer = null; load(false); }, loadRetryMs); if (loadTimer.unref) loadTimer.unref(); }
      return;
    }
    if (v && v.profiles && typeof v.profiles === 'object') {
      if (first) data = v;
      else { const mine = data; data = v; if (adopt(data, mine)) rdirty = true; rankCache = null; }
    }
    loadOk = true;
    if (!first) { console.log('[holdem-pro] 다시 불러옴 — 이제 저장함'); save(); }
  }
  /** 프로필 묶음 + 다시보기 묶음을 읽어 하나로 (다시보기는 둘 다 합침 — 예전 방식으로 묶음 안에 든 것도) */
  async function readBoth() {
    const [v, r] = await Promise.all([kv.get(KV_KEY), kv.get(RKEY)]);
    if (!v || typeof v !== 'object') return v;
    const inside = v.replays && typeof v.replays === 'object' ? v.replays : null;
    if (inside && Object.keys(inside).length) rdirty = true; // 예전 방식 → 따로 옮겨 저장
    return { ...v, replays: { ...(r && typeof r === 'object' ? r : {}), ...(inside || {}) } }; // 저장소 물건은 건드리지 않게 새로 만듦
  }
  /** 저장: 다시보기가 바뀌었으면 다시보기 묶음 먼저, 그다음 프로필 묶음(다시보기 빼고) */
  async function writeAll() {
    const { replays, ...rest } = data;
    if (rdirty) { rdirty = false; try { await kv.set(RKEY, replays || {}); } catch (e) { rdirty = true; throw e; } }
    await kv.set(KV_KEY, rest);
  }
  const ready = kv ? load(true) : Promise.resolve();
  /** from 에만 있는 프로필(과 그 다시보기) · 초대 코드 · 지난 시즌 기록을 into 에 더한다 (둘 다 있으면 into 것) · 더한 프로필 수 */
  function adopt(into, from) {
    const took = [];
    for (const [k, p] of Object.entries(from.profiles || {})) if (p && !into.profiles[k]) { into.profiles[k] = p; took.push(p); }
    const rs = from.replays || {};
    for (const p of took) for (const rid of Array.isArray(p.replays) ? p.replays : []) if (rs[rid]) { into.replays = into.replays || {}; if (!into.replays[rid]) into.replays[rid] = rs[rid]; }
    for (const f of ['codes', 'seasons']) {
      if (!from[f] || typeof from[f] !== 'object') continue;
      into[f] = into[f] || {};
      for (const [k, x] of Object.entries(from[f])) if (!(k in into[f])) into[f][k] = x;
    }
    return took.length;
  }
  function save() {
    dirty = true;
    if (!kv || timer) return;
    timer = setTimeout(async () => { timer = null; if (!dirty || !loadOk) return; dirty = false; try { await writeAll(); } catch (e) { console.error('[holdem-pro] 저장 실패', e.message); dirty = true; } }, SAVE_MS);
  }
  async function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (kv && (dirty || rdirty) && loadOk) { dirty = false; try { await writeAll(); } catch (e) { dirty = true; throw e; } }
  }
  /**
   * 배포 뒤 새 서버가 다시 저장 (server/index.js 가 켜고 45초 · 2분 · 5분 뒤에 부름).
   * 배포 때는 예전 서버가 잠깐 같이 돌며 저장소를 덮어쓸 수 있다 → 예전 서버가 그동안 새로 만든 프로필(과 그 다시보기) ·
   * 초대 코드 · 지난 시즌 기록은 가져오고, 나머지는 이 서버 값으로 다시 저장한다.
   */
  async function sync() {
    if (!kv || !loadOk) return false;
    let v;
    try { v = await readBoth(); } catch (e) { return false; }
    if (v && v !== data && v.profiles && typeof v.profiles === 'object') {
      const n = adopt(data, v);
      if (n) { rdirty = true; rankCache = null; console.log(`[holdem-pro] 배포 때 예전 서버가 만든 프로필 ${n}개를 가져옴`); }
    }
    if (timer) { clearTimeout(timer); timer = null; }
    dirty = false;
    try { await writeAll(); return true; } catch (e) { dirty = true; console.error('[holdem-pro] 다시 저장 실패', e.message); return false; }
  }

  function fresh(name) { return { name: name || '', wallet: BASE, refill: { day: '', used: 0 }, st: emptyStats(), recent: '', created: now(), updated: now(), checkin: { last: '', streak: 0 }, mis: { day: '', prog: {}, done: [] }, ach: {}, season: { id: '', st: emptyStats() }, titles: [], items: { owned: ['back-red', 'felt-red'], back: 'back-red', felt: 'felt-red' }, replays: [], ref: null, refCount: 0, streak: 0 }; }
  // 예전 프로필에 새 칸 채우기
  function up(p) {
    if (!p.checkin) p.checkin = { last: '', streak: 0 };
    if (!p.mis) p.mis = { day: '', prog: {}, done: [] };
    if (!p.ach) p.ach = {};
    if (!p.season) p.season = { id: '', st: emptyStats() };
    if (!p.titles) p.titles = [];
    if (!p.items) p.items = { owned: ['back-red', 'felt-red'], back: 'back-red', felt: 'felt-red' };
    if (!p.replays) p.replays = [];
    if (p.refCount === undefined) p.refCount = 0;
    if (p.streak === undefined) p.streak = 0;
    if (!p.fst) p.fst = emptyStats(); // 친구 방 실력 (티어 · 시즌 순위와 따로)
    return p;
  }
  /** 신원 → 프로필 키. user = 계정, guest = { id, key } (이 기기 열쇠) */
  function keyOf({ user, guest }) {
    if (user) return 'u:' + user.id;
    if (guest && /^[A-Za-z0-9_-]{8,40}$/.test(String(guest.id || '')) && String(guest.key || '').length >= 16) {
      const k = 'g:' + guest.id;
      const p = data.profiles[k];
      if (p && p.keyHash && p.keyHash !== hashKey(guest.key)) return null; // 다른 사람이 같은 id 를 쓰려 함
      return k;
    }
    return null;
  }
  function profile(ident, name) {
    const k = keyOf(ident);
    if (!k) return null;
    let p = data.profiles[k];
    if (p) up(p);
    if (!p) {
      p = data.profiles[k] = fresh(name);
      if (k.startsWith('g:')) p.keyHash = hashKey(ident.guest.key);
      if (ident.user) p.userId = ident.user.id;
      // 초대 링크로 처음 온 사람: 누가 초대했는지 기억 (첫 판을 치면 둘 다 보상)
      const by = ident.ref && data.codes && data.codes[String(ident.ref).toUpperCase()];
      if (by && by !== k && data.profiles[by]) p.ref = { by, paid: false };
      save();
    }
    if (ident.user) p.name = ident.user.nickname;
    // 손님 이름은 이 기기에 적힌 이름 그대로 · 빈 이름이 오면 비운다 (로그아웃한 계정 닉네임이 손님 카드에 남지 않게)
    else if (typeof name === 'string') p.name = name.trim().slice(0, 11);
    if (freeAll(ident.user)) p.master = true;
    return { key: k, p };
  }
  const refillsLeft = (p) => (p.refill.day === kstDay(now()) ? REFILLS_PER_DAY - p.refill.used : REFILLS_PER_DAY);
  function summary(k, p) {
    const ev = evaluate(p.st);
    up(p); lapse(p);
    const day = kstDay(now());
    rollMissions(p);
    const ci = p.checkin; const ciToday = ci.last === day;
    const ciNext = ciToday ? ci.streak : (ci.last === kstDay(now() - 86400000) ? ci.streak : 0) % 7;
    const sev = evaluate(p.season.id === seasonId() ? p.season.st : emptyStats());
    const fe = p.fst && p.fst.hands > 0 ? evaluate(p.fst, FRIEND_EVAL) : null; // 친구 방 실력 (순위엔 안 들어감)
    return {
      key: k.startsWith('g:') ? 'guest' : 'member', moved: !!p.mergedInto, name: p.name, wallet: p.wallet, base: BASE, refillsLeft: refillsLeft(p), canRefill: p.wallet < BASE && refillsLeft(p) > 0, nextReset: nextResetAt(), recent: p.recent, ...ev, rank: rankOf(k),
      checkin: { done: ciToday, streak: ci.streak, day: ciToday ? ((ci.streak - 1) % 7) + 1 : ciNext + 1, rewards: CHECKIN },
      missions: p.mis.list.map((id) => ({ id, name: MISSIONS[id].name, goal: MISSIONS[id].goal, reward: MISSIONS[id].reward, prog: Math.min(MISSIONS[id].goal, p.mis.prog[id] || 0), claimed: p.mis.done.includes(id) })),
      ach: Object.entries(ACHIEVEMENTS).map(([id, a]) => ({ id, ...a, at: p.ach[id] || null })),
      friend: fe ? { score: fe.score, style: fe.style, tips: fe.tips, parts: fe.parts, stats: fe.stats } : null,
      season: { id: seasonId(), endsAt: seasonEnds(), score: sev.score, tier: sev.tier, hands: p.season.id === seasonId() ? p.season.st.hands : 0, rank: seasonRankOf(k) },
      titles: p.titles.slice(-5),
      // 운영자(찬) 계정은 꾸미기 전부 가진 것으로 보여 줌 (12/10) — 끼우면 칩이 안 나감 (buy)
      items: p.master ? { ...p.items, owned: SHOP.map((x) => x.id), free: true, shop: SHOP } : { ...p.items, shop: SHOP, trial: trialItem(p) ? { id: p.trial.id, until: p.trial.until } : null, trialLeft: canTry(p) },
      refCode: codeOf(k), refCount: p.refCount, referReward: REFER_REWARD,
      replays: p.replays.slice(-12).reverse().map((id) => replaySummary(id)).filter(Boolean),
    };
  }
  function nextResetAt() { const t = now(); const d = new Date(t + 9 * 3600 * 1000); d.setUTCHours(24, 0, 0, 0); return d.getTime() - 9 * 3600 * 1000; }

  // 순위: 배치 끝난 사람 중 점수순 (60초 캐시) · 운영자(찬) 계정도 같이 (12/11 — 전엔 뺐음)
  let rankCache = null; let rankAt = 0;
  function ranking() {
    if (rankCache && now() - rankAt < 60000) return rankCache;
    const list = Object.entries(data.profiles).filter(([, p]) => p.st.hands >= PLACEMENT).map(([k, p]) => ({ k, p, ev: evaluate(p.st) }))
      .sort((a, b) => b.ev.score - a.ev.score || b.p.st.hands - a.p.st.hands);
    const dist = {};
    for (const x of list) dist[x.ev.tier.key] = (dist[x.ev.tier.key] || 0) + 1;
    rankCache = { list, dist, total: list.length };
    rankAt = now();
    return rankCache;
  }
  function rankOf(k) { const r = ranking(); const i = r.list.findIndex((x) => x.k === k); return i < 0 ? null : { rank: i + 1, of: r.total }; }
  function top(n = 20) {
    const r = ranking();
    return {
      total: r.total,
      dist: TIERS.map((t) => ({ key: t.key, name: t.name, color: t.color, count: r.dist[t.key] || 0 })),
      top: r.list.slice(0, n).map((x, i) => ({ rank: i + 1, name: x.p.name || '손님', member: x.k.startsWith('u:'), tier: x.ev.tier, score: x.ev.score, hands: x.p.st.hands, winRate: x.ev.stats.winRate, style: x.ev.style, bb100: x.ev.stats.bb100 })),
    };
  }
  /**
   * 친구 순위에서 친구를 눌렀을 때 보여 줄 실력 (12/10) — 친구 방 실력 + 혼자 연습 티어
   * 읽기만 함 (프로필을 새로 만들지 않음) · 친 판이 없으면 null · 조언(tips)·칩·키는 안 내보냄
   */
  function skillOf(k) {
    const p = data.profiles[k];
    if (!p || !p.st) return null;
    const f = p.fst && p.fst.hands > 0 ? evaluate(p.fst, FRIEND_EVAL) : null;
    const s = p.st.hands > 0 ? evaluate(p.st) : null;
    if (!f && !s) return null;
    const pick = (e) => ({ score: e.score, style: e.style, parts: e.parts, stats: (({ hands, winRate, vpip, pfr, af, wtsd, wsd, bb100, decRate, tilt, best }) => ({ hands, winRate, vpip, pfr, af, wtsd, wsd, bb100, decRate, tilt, best }))(e.stats) });
    return {
      friend: f ? pick(f) : null,
      practice: s ? { ...pick(s), tier: s.tier, placement: s.placement, rank: rankOf(k) } : null,
      title: (p.titles || []).length ? p.titles[p.titles.length - 1] : null,
    };
  }

  function refill(ident) {
    const r = profile(ident);
    if (!r) throw new Error('다시 들어와 주세요');
    const { p } = r;
    const day = kstDay(now());
    if (p.refill.day !== day) p.refill = { day, used: 0 };
    if (p.wallet >= BASE) throw new Error(`지갑이 기본금(${BASE.toLocaleString()}) 이상이라 충전할 필요가 없어요`);
    if (p.refill.used >= REFILLS_PER_DAY) throw new Error('오늘 충전 3번을 다 썼어요 · 내일 0시(한국 시간)에 다시 생겨요');
    p.refill.used++;
    const add = BASE - p.wallet;
    p.wallet = BASE;
    p.updated = now();
    save();
    return { added: add, ...summary(r.key, p) };
  }

  /** 연습 테이블 입장: 지갑에서 바이인을 꺼낸다 */
  function buyIn(ident, name, tableId, amount) {
    const t = TABLES.find((x) => x.id === tableId);
    if (!t) throw new Error('없는 테이블이에요');
    const r = profile(ident, name);
    if (!r) throw new Error('이 기기 정보를 만들지 못했어요. 새로고침해 주세요');
    const amt = clamp(Math.round(Number(amount) || t.buy[0]), t.buy[0], t.buy[1]);
    if (r.p.wallet < t.buy[0]) throw new Error(`칩이 모자라요 · 이 테이블은 최소 ${t.buy[0].toLocaleString()} (지갑 ${r.p.wallet.toLocaleString()})`);
    const take = Math.min(amt, r.p.wallet);
    r.p.wallet -= take;
    r.p.updated = now();
    // 테이블에 들고 나간 칩 표시: 일어날 때 지움 → 서버가 꺼졌다 켜져도 한 번만 돌려준다 (12/31)
    const sid = require('crypto').randomBytes(6).toString('hex');
    r.p.out = Object.fromEntries([...Object.entries(r.p.out || {}).sort((a, b) => a[1] - b[1]).slice(-19), [sid, now()]]);
    save();
    return { key: r.key, table: t, amount: take, sid };
  }
  /** 리바이(연습 테이블): 지갑에서 */
  function rebuy(key, amount) {
    const p = data.profiles[key];
    if (!p) throw new Error('지갑을 찾을 수 없어요');
    if (p.wallet < amount) throw new Error(`지갑 칩이 모자라요 (${p.wallet.toLocaleString()})`);
    p.wallet -= amount; save();
    return p.wallet;
  }
  /** 테이블에서 일어나기: 남은 칩을 지갑으로 */
  function cashOut(key, chips, sid) {
    let p = data.profiles[key];
    if (!p) return 0;
    if (sid) { if (!p.out || !p.out[sid]) return 0; delete p.out[sid]; save(); } // 이미 돌려준 자리
    if (!(chips > 0)) return 0;
    if (p.mergedInto && data.profiles[p.mergedInto]) p = data.profiles[p.mergedInto]; // 손님으로 앉아 있다가 로그인한 사람: 계정 지갑으로
    p.wallet += Math.floor(chips);
    p.updated = now();
    save();
    return Math.floor(chips);
  }
  /** 연습 테이블 한 판 기록 */
  function recordHand(key, hand, id, meta = {}) {
    const p = data.profiles[key];
    if (!p) return null;
    up(p);
    let f = null;
    try { f = handFeatures(hand, id); } catch (e) { console.error('[holdem-pro] 지표 계산 실패', e.message); }
    if (!f) return null;
    addHand(p.st, f);
    // 이번 달 시즌 기록도 따로
    if (p.season.id !== seasonId()) p.season = { id: seasonId(), st: emptyStats() };
    addHand(p.season.st, f);
    p.recent = (String(p.recent || '') + (f.won ? 'W' : 'L')).slice(-10);
    p.streak = f.won ? (p.streak || 0) + 1 : 0;
    const hi = hand.result && hand.result.hands && hand.result.hands[id];
    const cat = f.won && hi ? (typeof hi.category === 'number' ? hi.category : (typeof hi.rank === 'number' ? hi.rank : -1)) : -1;
    const royal = cat === 8 && /로열/.test(hi && hi.name || '');
    const x = { won: f.won, sdWon: f.sdWon, pfr: f.pfr, decOk: f.decOk, cat, potBB: (f.pot || 0) / (f.bb || 1) };
    // 오늘의 미션
    rollMissions(p);
    for (const mid of p.mis.list) p.mis.prog[mid] = (p.mis.prog[mid] || 0) + (MISSIONS[mid].f(x) || 0);
    // 업적
    const got = [];
    const give = (aid) => { if (p.ach[aid]) return; p.ach[aid] = now(); p.wallet += ACHIEVEMENTS[aid].reward; got.push(aid); };
    if (f.won) give('first_win');
    if (p.st.hands >= 100) give('hands100');
    if (p.st.hands >= 500) give('hands500');
    if (p.st.hands >= 1000) give('hands1000');
    if (p.streak >= 5) give('streak5');
    if (cat === 5) give('flush');
    if (cat === 6) give('fullhouse');
    if (cat === 7) give('quads');
    if (cat === 8) give(royal ? 'royal' : 'sflush');
    if (f.won && x.potBB >= 100) give('bigpot100');
    const ev = evaluate(p.st);
    if (ev.tier) { const tk = ev.tier.key; if (['gold', 'plat', 'dia', 'master', 'gm'].includes(tk)) give('gold'); if (['dia', 'master', 'gm'].includes(tk)) give('dia'); if (['master', 'gm'].includes(tk)) give('master'); }
    // 초대: 초대받은 사람이 첫 판을 치면 둘 다 보상
    if (p.ref && !p.ref.paid) {
      p.ref.paid = true;
      const r = data.profiles[p.ref.by];
      if (r && (r.refCount || 0) < REFER_MAX) { up(r); r.refCount = (r.refCount || 0) + 1; r.wallet += REFER_REWARD; p.wallet += REFER_REWARD; if (!r.ach.refer1) r.ach.refer1 = now(); }
    }
    // 명장면: 큰 팟 · 올인 승부 · 스트레이트 이상 · 큰 손실 → 다시보기로 남김
    const big = (f.pot || 0) / (f.bb || 1) >= 40 || cat >= 4 || f.deltaBB <= -40 || hand.seats.some((s) => s.allIn && !s.folded);
    if (big && hand.result) { try { saveReplay(key, p, hand, id, meta, f); } catch (e) { console.error('[replay]', e.message); } }
    p.updated = now();
    save();
    return { ...f, achievements: got };
  }

  /** 친구 방('방 만들기') 한 판: 로그인한 사람마다 '친구 방 실력'(p.fst)에만 쌓는다 (프로필이 없으면 새로 만듦 · 이름은 있던 것 그대로)
   *  티어 · 시즌 순위 · 미션 · 업적 · 칩(연습 테이블 쪽)과는 따로 — 12/09 밤 사장님 "왜 친구들하고 게임방 만들어서 하는 게 이번 시즌 순위로 나와"
   *  (12/09 오후 223f548 에서는 같은 지표에 쌓았음) · 큰 판은 명장면으로 남김 */
  function recordUserHand(userId, name, hand, id, meta = {}) {
    if (!userId) return null;
    const k = 'u:' + userId;
    let p = data.profiles[k];
    if (!p) { p = data.profiles[k] = fresh(String(name || '').slice(0, 11)); p.userId = userId; }
    up(p);
    let f = null;
    try { f = handFeatures(hand, id); } catch (e) { console.error('[holdem-pro] 지표 계산 실패', e.message); }
    if (!f) return null;
    addHand(p.fst, f);
    const hi = hand.result && hand.result.hands && hand.result.hands[id];
    const cat = f.won && hi ? (typeof hi.category === 'number' ? hi.category : (typeof hi.rank === 'number' ? hi.rank : -1)) : -1;
    const big = (f.pot || 0) / (f.bb || 1) >= 40 || cat >= 4 || f.deltaBB <= -40 || hand.seats.some((s) => s.allIn && !s.folded);
    if (big && hand.result) { try { saveReplay(k, p, hand, id, meta, f); } catch (e) { console.error('[replay]', e.message); } }
    p.updated = now();
    save();
    return { ...f, achievements: [] };
  }

  // ── 출석 · 미션 ──
  function rollMissions(p) {
    const day = kstDay(now());
    if (p.mis.day === day && p.mis.list) return;
    // 날짜로 섞어서 3개 (매일 다르게, 모두 같은 미션)
    const seed = Number(day.replace(/-/g, ''));
    const pool = MISSION_KEYS.slice();
    const list = [];
    let r = seed;
    while (list.length < 3) { r = (r * 1103515245 + 12345) % 2147483648; const i = r % pool.length; list.push(pool.splice(i, 1)[0]); }
    p.mis = { day, list, prog: {}, done: [] };
  }
  function checkin(ident) {
    const r = profile(ident); if (!r) throw new Error('다시 들어와 주세요');
    const p = up(r.p); const day = kstDay(now());
    if (p.checkin.last === day) throw new Error('오늘은 이미 출석했어요');
    const yesterday = kstDay(now() - 86400000);
    const streak = p.checkin.last === yesterday ? p.checkin.streak + 1 : 1;
    const reward = CHECKIN[(streak - 1) % 7];
    p.checkin = { last: day, streak };
    p.wallet += reward;
    if (streak >= 7) p.ach.week7 = p.ach.week7 || now();
    save();
    return { reward, streak, me: summary(r.key, p) };
  }
  function claimMission(ident, mid) {
    const r = profile(ident); if (!r) throw new Error('다시 들어와 주세요');
    const p = up(r.p); rollMissions(p);
    const m = MISSIONS[mid];
    if (!m || !p.mis.list.includes(mid)) throw new Error('오늘의 미션이 아니에요');
    if (p.mis.done.includes(mid)) throw new Error('이미 받았어요');
    if ((p.mis.prog[mid] || 0) < m.goal) throw new Error('아직 다 못 했어요');
    p.mis.done.push(mid); p.wallet += m.reward; save();
    return { reward: m.reward, me: summary(r.key, p) };
  }
  // ── 상점 ──
  /** 끼우기 — 풀세트는 테이블 · 카드 뒷면까지 한꺼번에 (그 뒤 카드 뒷면만 따로 바꿔도 맵 · 표정은 그대로) · null 이면 풀세트 벗기 */
  function wear(p, it) {
    if (it && it.kind !== 'set') { p.items[it.kind] = it.id; return; }
    const old = p.items.set;
    p.items.set = it ? it.id : null;
    if (it) { p.items.back = it.id; p.items.felt = it.id; return; }
    if (p.items.back === old) p.items.back = 'back-red';
    if (p.items.felt === old) p.items.felt = 'felt-red';
  }
  // ── 하루 한 번 무료 체험 (12/29): 안 산 것 하나를 1시간 진짜처럼 (친구에게도 보임) · 끝나면 원래 꾸미기로 · 밤 12시에 다시 ──
  /** 지금 체험 중인 물건 (이미 샀거나 시간이 지났으면 null) */
  function trialItem(p) {
    const t = p && p.trial;
    if (!t || !t.id || now() >= t.until || !p.items || p.items.owned.includes(t.id)) return null;
    return SHOP.find((x) => x.id === t.id) || null;
  }
  const canTry = (p) => !p.master && !(p.trial && p.trial.day === kstDay(now()));
  /** 체험이 끝났으면 체험하던 칸만 전에 끼우던 것으로 되돌린다 */
  function lapse(p) {
    const t = p && p.trial;
    if (!t || !t.id || trialItem(p)) return;
    if (p.items && !p.items.owned.includes(t.id)) p.items = { ...p.items, ...worn(p) };
    p.trial = { day: t.day };
  }
  /** 체험을 뺀 진짜 꾸미기 */
  function worn(p) {
    const t = p.trial || {}; const back = t.prev || {}; const pick = (k, d) => (t.id && p.items[k] === t.id ? back[k] || d : p.items[k]);
    return { back: pick('back', 'back-red'), felt: pick('felt', 'felt-red'), set: pick('set', null) };
  }
  function tryOn(ident, itemId) {
    const r = profile(ident); if (!r) throw new Error('다시 들어와 주세요');
    const p = up(r.p); lapse(p);
    const it = SHOP.find((x) => x.id === itemId);
    if (!it) throw new Error('없는 물건이에요');
    if (p.master || !it.price || p.items.owned.includes(it.id)) throw new Error('이미 쓸 수 있는 꾸미기예요');
    const cur = trialItem(p);
    if (cur && cur.id === it.id) { wear(p, it); save(); return { me: summary(r.key, p) }; } // 체험 중에 벗었다가 다시 끼우기
    if (!canTry(p)) throw new Error('오늘 무료 체험은 이미 썼어요 · 밤 12시에 다시 생겨요');
    if (it.season === 'xmas' && !xmasOpen(now())) throw new Error('크리스마스 꾸미기는 12월 25일까지만 있어요');
    p.trial = { day: kstDay(now()), id: it.id, until: now() + TRIAL_MS, prev: { back: p.items.back, felt: p.items.felt, set: p.items.set || null } };
    wear(p, it); save();
    return { tried: it.name, me: summary(r.key, p) };
  }
  /** 지금 끼운 풀세트의 캐릭터 번호 (없으면 0) — 방에서 일반 표정을 그 동물 그림으로 */
  function setOf(ident) {
    const p = data.profiles[keyOf(ident)];
    if (p) lapse(p);
    const it = p && p.items && SHOP.find((x) => x.kind === 'set' && x.id === p.items.set);
    return it && (p.master || p.items.owned.includes(it.id) || trialItem(p) === it) ? it.av : 0;
  }
  /** 표정까지 그 동물로 바뀌는 캐릭터 번호들 — 가진(체험 중인) 풀세트 전부. 캐릭터를 바꾸면 표정도 따라간다 (12/29) */
  function emoSetsOf(ident) {
    const k = keyOf(ident); const p = k && data.profiles[k]; const all = freeAll(ident.user) || !!(p && p.master);
    const t = p && p.items ? trialItem(p) : null;
    return SHOP.filter((x) => x.kind === 'set' && (all || (p && p.items && p.items.owned.includes(x.id)) || t === x)).map((x) => x.av);
  }
  function buy(ident, itemId) {
    const r = profile(ident); if (!r) throw new Error('다시 들어와 주세요');
    const p = up(r.p); lapse(p); const it = SHOP.find((x) => x.id === itemId);
    if (itemId === 'set-none') { const t = trialItem(p); if (t && t.id === p.items.set) p.items = { ...p.items, ...worn(p) }; else wear(p, null); save(); return { me: summary(r.key, p) }; }
    if (!it) throw new Error('없는 물건이에요');
    // 운영자(찬) 계정은 꾸미기 전부 무료로 바로 끼움 (12/10) — 칩 안 나감
    if (p.items.owned.includes(it.id) || p.master) { wear(p, it); save(); return { me: summary(r.key, p) }; }
    if (it.season === 'xmas' && !xmasOpen(now())) throw new Error('크리스마스 꾸미기는 12월 25일까지만 팔아요');
    if (it.needs && !p.items.owned.includes(it.needs)) throw new Error(`「${SHOP.find((x) => x.id === it.needs).name}」 캐릭터가 먼저 있어야 해요`);
    if (p.wallet < it.price) throw new Error(`칩이 모자라요 (${it.price.toLocaleString()} 필요)`);
    p.wallet -= it.price; p.items.owned.push(it.id); wear(p, it); save();
    return { bought: it.name, me: summary(r.key, p) };
  }
  /** 이 사람이 쓸 수 있는 특별 캐릭터 번호들 (방에 앉을 때 서버가 확인) */
  function charsOf(ident) {
    const k = keyOf(ident); const p = k && data.profiles[k];
    if (freeAll(ident.user)) return SHOP.filter((x) => x.kind === 'char').map((x) => x.av);
    if (!p || !p.items) return [];
    const t = trialItem(p); // 체험 중인 캐릭터 · 풀세트의 캐릭터도
    return SHOP.filter((x) => x.kind === 'char' && (p.master || p.items.owned.includes(x.id) || (t && t.av === x.av))).map((x) => x.av);
  }
  /** 방에서 남에게도 보이는 꾸미기 — 정말 가진 것만 (12/29) */
  function looksOf(ident) {
    const k = keyOf(ident); const p = k && data.profiles[k];
    if (p && p.items) lapse(p);
    const t = p && p.items && !freeAll(ident.user) && !p.master ? trialItem(p) : null;
    const it = p && p.items; const has = (id) => !!it && ((t && t.id === id) || p.master || freeAll(ident.user) || it.owned.includes(id) || SHOP.some((x) => x.id === id && !x.price));
    const back = it && it.back && has(it.back) ? it.back : 'back-red';
    const set = it && it.set && has(it.set) ? it.set : null;
    const look = { chars: charsOf(ident), emoSets: emoSetsOf(ident), back, set };
    if (!t) return look;
    // 체험 중: 끝나는 시각과 그 뒤 모습을 같이 줘서, 앱을 닫아 둬도 방이 스스로 되돌린다
    const w = worn(p); const ws = SHOP.find((x) => x.id === w.set);
    return { ...look, until: p.trial.until, trialAv: (t.av && !SHOP.some((x) => x.kind === 'char' && x.av === t.av && it.owned.includes(x.id)) && t.av) || 0,
      after: { back: has(w.back) ? w.back : 'back-red', set: ws && has(ws.id) ? ws.id : null, emoSets: emoSetsOf(ident).filter((a) => a !== t.av || SHOP.some((x) => x.kind === 'set' && x.av === a && it.owned.includes(x.id))) } };
  }
  // ── 온라인 테이블 (12/29) ──
  /** 앉을 수 있는 사람: 로그인 + 초대로 왔거나 · 초대한 적 있거나 · 친구 방에서 한 판이라도 친 사람 (모르는 사람에겐 안 열어 둠) */
  function mayOnline(ident) {
    if (!ident || !ident.user) return false;
    if (ident.user.isMaster) return true;
    const p = data.profiles[keyOf(ident)];
    return !!p && !!(p.master || p.ref || p.refCount > 0 || (p.fst && p.fst.hands > 0));
  }
  function flowDay() {
    const day = kstDay(now());
    if (!data.flows || data.flows.day !== day) data.flows = { day, m: {} };
    return data.flows.m;
  }
  const pairKey = (a, b) => (a < b ? [`${a}|${b}`, 1] : [`${b}|${a}`, -1]);
  /** 한 판에서 사람끼리 넘어간 칩: 잃은 칩을 딴 사람들 몫대로 나눠 적는다. seats = [{ key(사람만), delta }] */
  function noteFlow(seats) {
    const won = seats.reduce((n, s) => n + Math.max(0, s.delta), 0);
    if (!won) return;
    const m = flowDay();
    for (const a of seats) if (a.key && a.delta < 0) for (const b of seats) {
      if (!b.key || b.key === a.key || b.delta <= 0) continue;
      const [k, dir] = pairKey(a.key, b.key);
      m[k] = (m[k] || 0) + dir * Math.round((-a.delta * b.delta) / won);
    }
    save();
  }
  function pairBlocked(a, b) { return !!a && !!b && a !== b && Math.abs(flowDay()[pairKey(a, b)[0]] || 0) >= PAIR_DAY_MAX; }
  // ── 초대 코드 (짧은 6자) ──
  function codeOf(k) {
    data.codes = data.codes || {};
    const p = data.profiles[k]; if (!p) return null;
    if (p.code && data.codes[p.code] === k) return p.code;
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let c;
    do { c = Array.from(crypto.randomBytes(6), (b) => abc[b % abc.length]).join(''); } while (data.codes[c]);
    data.codes[c] = k; p.code = c; save();
    return c;
  }
  // ── 시즌: 달마다 새로 · 지난 시즌 1~3등에게 칭호 ──
  const seasonId = () => kstDay(now()).slice(0, 7);
  function seasonEnds() { const d = new Date(now() + 9 * 3600e3); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - 9 * 3600e3; }
  let sCache = null; let sAt = 0;
  function seasonRanking() {
    if (sCache && now() - sAt < 60000) return sCache;
    const sid = seasonId();
    data.seasons = data.seasons || {};
    // 지난 시즌 마감 (아직 안 했으면): 그 시즌 기록이 있는 사람으로 순위 → 칭호
    for (const [k, p] of Object.entries(data.profiles)) {
      up(p);
      if (p.season.id && p.season.id !== sid && !(data.seasons[p.season.id] && data.seasons[p.season.id].closed)) {
        const old = p.season.id;
        const list = Object.entries(data.profiles).filter(([, q]) => q.season && q.season.id === old && q.season.st.hands >= PLACEMENT)
          .map(([kk, q]) => ({ kk, q, sc: evaluate(q.season.st).score })).sort((a, b) => b.sc - a.sc);
        const [y, m] = old.split('-');
        list.slice(0, 3).forEach((x, i) => { x.q.titles.push(`${y}년 ${Number(m)}월 시즌 ${i + 1}위`); x.q.wallet += [50000, 25000, 10000][i]; });
        data.seasons[old] = { closed: true, top: list.slice(0, 3).map((x) => ({ name: x.q.name, score: x.sc })) };
        save();
      }
      void k;
    }
    const list = Object.entries(data.profiles).filter(([, p]) => p.season.id === sid && p.season.st.hands >= PLACEMENT)
      .map(([k, p]) => ({ k, p, ev: evaluate(p.season.st) })).sort((a, b) => b.ev.score - a.ev.score);
    sCache = { sid, list }; sAt = now();
    return sCache;
  }
  function seasonRankOf(k) { const r = seasonRanking(); const i = r.list.findIndex((x) => x.k === k); return i < 0 ? null : { rank: i + 1, of: r.list.length }; }
  function seasonTop(n = 20) {
    const r = seasonRanking();
    const prevId = (() => { const d = new Date(now() + 9 * 3600e3); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })();
    return { id: r.sid, endsAt: seasonEnds(), prizes: [50000, 25000, 10000], top: r.list.slice(0, n).map((x, i) => ({ rank: i + 1, name: x.p.name || '손님', tier: x.ev.tier, score: x.ev.score, hands: x.p.season.st.hands, winRate: x.ev.stats.winRate })), prev: (data.seasons || {})[prevId] || null };
  }
  // ── 명장면 다시보기 ──
  function saveReplay(key, p, hand, id, meta, f) {
    data.replays = data.replays || {};
    const rid = crypto.randomBytes(5).toString('hex');
    const r = hand.result;
    const shown = new Set([id, ...Object.keys(r.hands || {}).filter((x) => (meta.shown ? meta.shown(x) : true))]);
    data.replays[rid] = {
      id: rid, at: now(), owner: p.name, table: meta.table || '온라인 테이블', sb: hand.sb, bb: hand.bb,
      seats: hand.seats.map((s) => ({ id: s.id, name: (meta.names && meta.names[s.id]) || '?', avatar: (meta.avatars && meta.avatars[s.id]) || 1, start: s.startStack, hole: shown.has(s.id) ? s.hole : null, me: s.id === id })),
      dealer: hand.orderFromButton().slice(-1)[0],
      log: hand.log.filter((e) => ['blind', 'ante', 'fold', 'check', 'call', 'bet', 'raise', 'allin', 'street', 'return'].includes(e.type)).map((e) => ({ t: e.type, id: e.id, a: e.amount, to: e.to, b: e.board })),
      board: (r.board || hand.board || []).slice(),
      winners: r.winners, deltas: r.deltas, pot: hand.totalPot,
      title: f.won ? (f.handName ? `${f.handName}로 ${Math.round((f.pot || 0) / (f.bb || 1))}BB 팟 승리` : `${Math.round((f.pot || 0) / (f.bb || 1))}BB 팟 승리`) : `${Math.round(-f.deltaBB)}BB 아쉬운 승부`,
    };
    p.replays.push(rid);
    if (p.replays.length > 20) { const old = p.replays.shift(); delete data.replays[old]; }
    // 전체 보관은 500개까지
    rdirty = true;
    const ids = Object.keys(data.replays);
    if (ids.length > 500) { ids.sort((a, b) => data.replays[a].at - data.replays[b].at); for (const x of ids.slice(0, ids.length - 500)) delete data.replays[x]; }
  }
  function replaySummary(rid) { const x = (data.replays || {})[rid]; return x ? { id: x.id, at: x.at, title: x.title, pot: x.pot, bb: x.bb, won: (x.winners || []).includes((x.seats.find((s) => s.me) || {}).id) } : null; }
  function replay(rid) { const x = (data.replays || {})[String(rid)]; if (!x) throw new Error('다시보기를 찾을 수 없어요 (오래돼서 지워졌을 수 있어요)'); return x; }
  // ── 정기 토너먼트 상금 ──
  function payPrize(key, place, title) {
    const p = data.profiles[key]; if (!p) return 0;
    up(p);
    const amt = DAILY.prizes[place - 1] || 0;
    if (!amt) return 0;
    p.wallet += amt;
    if (place === 1) { p.ach.daily1 = p.ach.daily1 || now(); if (title) p.titles.push(title); }
    save();
    return amt;
  }
  /** 손님으로 쌓은 것 → 계정으로 (한 번만) */
  function merge(user, guest) {
    const gk = keyOf({ guest });
    if (!user || !gk || !data.profiles[gk]) return { merged: false };
    const g = data.profiles[gk];
    if (g.mergedInto) return { merged: false, already: true };
    const r = profile({ user });
    const u = r.p;
    // 지갑: 둘 중 많은 쪽 + 손님 쪽에서 번 만큼 (기본금 넘는 부분)
    u.wallet = Math.max(u.wallet, g.wallet) + Math.max(0, Math.min(u.wallet, g.wallet) - BASE);
    const a = u.st; const b = g.st;
    for (const k of Object.keys(emptyStats())) if (typeof a[k] === 'number' && typeof b[k] === 'number' && !['tiltLeft', 'bestRank', 'bigPot'].includes(k)) a[k] += b[k];
    if ((b.bestRank || -1) > (a.bestRank || -1)) { a.bestRank = b.bestRank; a.best = b.best; }
    a.bigPot = Math.max(a.bigPot || 0, b.bigPot || 0);
    u.recent = (String(g.recent || '') + String(u.recent || '')).slice(-10);
    up(u); up(g);
    for (const [aid, at] of Object.entries(g.ach)) if (!u.ach[aid]) u.ach[aid] = at;
    for (const it of g.items.owned) if (!u.items.owned.includes(it)) u.items.owned.push(it);
    if (g.trial && g.trial.day === kstDay(now()) && !(u.trial && u.trial.day === g.trial.day)) { // 손님 때 쓴 오늘 체험은 이어서 (두 번은 안 됨)
      const t = trialItem(g);
      u.trial = t && !u.items.owned.includes(t.id) ? { ...g.trial, prev: { back: u.items.back, felt: u.items.felt, set: u.items.set || null } } : { day: g.trial.day };
      if (u.trial.id) wear(u, t);
    }
    u.titles = u.titles.concat(g.titles);
    u.replays = u.replays.concat(g.replays).slice(-20);
    if (g.season.id === seasonId()) { if (u.season.id !== seasonId()) u.season = { id: seasonId(), st: emptyStats() }; for (const kk of Object.keys(emptyStats())) if (typeof u.season.st[kk] === 'number' && typeof g.season.st[kk] === 'number' && !['tiltLeft', 'bestRank', 'bigPot'].includes(kk)) u.season.st[kk] += g.season.st[kk]; }
    u.refCount = (u.refCount || 0) + (g.refCount || 0);
    g.mergedInto = r.key; g.wallet = 0; g.st = emptyStats(); g.season = { id: '', st: emptyStats() };
    save(); rankCache = null;
    return { merged: true, ...summary(r.key, u) };
  }
  function me(ident, name) { const r = profile(ident, name); return r ? summary(r.key, r.p) : null; }

  return { mayOnline, noteFlow, pairBlocked, ready, flush, sync, loadOk: () => loadOk, TABLES, BASE, REFILLS_PER_DAY, DAILY, me, refill, buyIn, rebuy, cashOut, recordHand, recordUserHand, merge, top, keyOf, profileOf: (k) => data.profiles[k], _data: () => data,
    checkin, claimMission, buy, tryOn, charsOf, setOf, looksOf, seasonTop, replay, payPrize, codeOf, profile, skillOf };
}

module.exports = { createHoldemPro, handFeatures, evaluate, emptyStats, addHand, TABLES, TIERS, BASE, MISSIONS, ACHIEVEMENTS, SHOP, CHECKIN, DAILY };
