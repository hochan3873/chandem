'use strict';
const crypto = require('crypto');
const { Hand, IllegalAction } = require('./engine/hand');
const bot = require('./bot');
const { noteKey } = require('./player-notes');
const { SeotdaHand, bestPair } = require('./games/seotda');
const { OmokGame, omokAI } = require('./games/omok');
const { isOwnerName } = require('./masters');
const wonLimit = require('./won-limit'); // 실제 돈 하루 한도 (사장님만 정함 · 12/14)

class RoomError extends Error {}

const DEFAULT_SETTINGS = {
  startChips: 1000,
  sb: 10,
  bb: 20,
  minPlayers: 2,
  maxPlayers: 9,
  turnSeconds: 20,
  rebuyEnabled: true,
  rebuyAmount: 1000,
  rebuyMax: 3,
  password: '',
  approval: false,
  game: 'holdem',        // holdem | seotda | omok
  aiLevel: 'normal',     // 오목 AI: easy | normal | hard
  mode: 'cash',          // cash | tournament
  levelMinutes: 7,       // 토너먼트 블라인드가 오르는 간격(분) — 6명 기준 약 1시간 10분
  blindLevels: [],       // 토너먼트 블라인드 표 직접 지정 [[sb, bb], ...] (비우면 자동)
  ante: 'none',          // none | bb (BB 앤티: 빅 블라인드 자리가 BB만큼 앤티)
  bounty27: false,       // 27 바운티: 2·7로 이기면 그 판에 카드를 받은 모두에게서 5BB씩 (홀덤 일반 게임 · 게임머니 방만)
  timeBank: 30,          // 1인 타임뱅크(초): 턴 시간이 끝나면 자동으로 이어서 씀 (0 = 없음)
  reentryLevels: 0,      // 토너먼트 리바이·늦은 참가: 이 레벨이 끝나기 전까지 (0 = 없음)
  prizes: ['', '', '', ''], // 토너먼트 순위별 상품·벌칙 [1등, 2등, 3등, 꼴찌] (돈이 아닌 친목용 글)
  tableSize: 9,          // 한 테이블 자리 수 (토너먼트 등록이 이보다 많으면 시작할 때 테이블을 나눔)
  sessionMinutes: 0,     // 일반 게임 시간(분): 지나면 그 판이 끝난 뒤 자동 정산 (0 = 정하지 않음)
  settlePer: 1000,       // 정산 환산: 칩 settlePer 개 = settleValue settleUnit (친구끼리 약속한 값을 보여 주기만 함)
  settleValue: 0,
  settleUnit: '',

  resultSeconds: 10,     // 판이 끝나고 결과(카드)를 보여 주는 시간(초) — 다음 판까지
};

const HOST_GRACE_MS = 30 * 1000;      // 방장 연결이 이만큼 끊기면 권한 이전
const AWAY_SKIP_MS = 60 * 1000;       // 이만큼 끊긴 사람은 다음 판에서 제외(자리 비움)
const AWAY_KICK_MS = 5 * 60 * 1000;   // 친구 방: 자리 비움·연결 끊김이 이만큼 이어지면 판이 끝날 때 방에서 내보냄
const LOBBY_DROP_MS = 2 * 60 * 1000;  // 대기실: 연결이 이만큼 끊긴 사람은 방에서 뺀다 (다른 사람이 접속해 있을 때만 · 다시 들어오면 됨)
const AWAY_ACT_MS = 8 * 1000;        // 오목만: 자리 비움인데 화면은 켜져 있으면 차례에 8초 동안 직접 둘 수 있게 기다린다
const AWAY_KICK_CHECK_MS = 30 * 1000; // 판을 못 열고 기다리는 동안에도 자리 오래 비운 사람을 내보낼지 살피는 간격
const AWAY_FOLD_MS = 700;            // 홀덤·섯다: 자리 비움이면 차례가 오자마자(이만큼 뒤) 바로 다이
const PHASE_MS = 10 * 1000;           // 세 장 섯다: 공개할 카드 · 두 장 고르기 시간
const RESULT_DELAY = { fold: 4500, showdown: 8000 };   // (기본값) 결과를 보여준 뒤 다음 판까지 — 방 설정 resultSeconds 가 우선
// 쇼다운 연출(ms). 올인 승부는 패 공개 → 남은 카드를 한 장씩 → 리버는 뜸을 들여 '쪼기'
const REVEAL = { first: 900, perHand: 1500, allinHands: 2000, flop: 2200, turn: 2800, squeeze: 3000, river: 2500, result: 1000 };
const MAX_TIMEOUTS = 2;               // 연속 시간 초과 시 자리 비움 처리
const AVATAR_COUNT = 10;              // public/img/avatars/a1~a10 (귀여운 동물)
const BOT_THINK = [900, 2200];        // 봇이 생각하는 시간(ms) 범위
const EMOTES = ['goodfold', 'nice', 'laugh', 'clap', 'think', 'sweat', 'angry', 'cry', 'mock', 'gg', 'happy'];
const HISTORY_MAX = 40;               // 핸드 기록 보관 판 수
/** 'As' → 'A♠' (기록용 글) */
const cardTxt = (c) => (c ? (c[0] === 'T' ? '10' : c[0]) + ({ s: '♠', h: '♥', d: '♦', c: '♣' }[c[1]] || '') : '');
const EMOTE_GAP_MS = 1500;
// 무전(누르고 말하기): 한 번에 최대 길이 · 파일 크기 · 1분에 말할 수 있는 총 시간
const VOICE_MAX_MS = 12000;
const VOICE_MAX_BYTES = 240 * 1024;
const VOICE_GAP_MS = 1200;
const VOICE_PER_MIN_MS = 45000;
const VOICE_MIMES = ['audio/mp4', 'audio/webm', 'audio/ogg', 'audio/aac', 'audio/mpeg'];
const BLIND_VOTE_MS = 60 * 1000;
const FINAL_HANDS = 3;                // 방장이 게임 끝내기를 누르면 이만큼 더 하고 자동 정산      // 블라인드 변경 투표: 이 시간 안에 모두 동의해야 바뀜

// 실제 돈 상한: 한 방에서 한 사람이 넣을 수 있는 돈(시작 금액 + 리바인 + 칩 추가) 합계, 원 방 리바인 1번 금액
// 한 사람 상한(WON_CAP) · 하루 한도(WON_DAILY)는 12/14부터 won-limit.js 에서 읽음 (사장님이 정함 · 기본 3만 원)
const WON_REBUY = 20000;
const WON_ONE_MSG = '실제 돈 방은 리바인·칩 추가를 합쳐 한 번에 2만 원까지예요 · 신청한 칩이 다음 판에 들어간 뒤에 더 살 수 있어요';
// 실제 돈 토너먼트 상금 나누기: 순위별 % (사람이 모자라면 남는 몫은 1등에게)
const PAYOUTS = { '100': [100], '70/30': [70, 30], '60/30/10': [60, 30, 10], '50/30/20': [50, 30, 20] };
const payoutOk = (v) => typeof v === 'string' && Object.prototype.hasOwnProperty.call(PAYOUTS, v);
/** 상금 나누기 설명 — '1등 60% · 2등 30% · 3등 10%' */
function payoutLabel(k) {
  const a = PAYOUTS[payoutOk(k) ? k : '60/30/10'];
  return a.length === 1 ? '1등이 다 가져가요' : a.map((x, i) => `${i + 1}등 ${x}%`).join(' · ');
}

function int(v, def) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? n : def;
}

/** 칩 1개가 몇 원인지 (방 설정만으로) — 실제 돈 방만 하루 한도(12/12부터 3만 원)에 들어간다
 *  실제 금액 방 = 1 · 게임머니 방·오목 = 0 (한도 없음)
 *  게임머니 방은 정산 환산(칩 N개 = M원)을 적어도 0 — 환산은 정산표에 보여 주기만 함
 *  (12/12 사장님: 한도 3만 원으로 낮춘 뒤 원 환산 게임머니 방이 '하루 한도 때문에'로 안 만들어지고, 한도를 다 쓴 사람은 칩도 못 받음
 *   → '설마 게임머니도 못하나 오바' · 게임머니 방은 정산 환산이 있어도 한도·로그인 없음)
 *  토너먼트: '실제 돈' 토너먼트만 1 (참가비 = 시작 칩, 칩 1개 = 1원) · 게임머니 토너먼트는 정산 환산을 적어도 0
 *  (12/07 밤 게임머니 방에도 한도를 걸었다가 12/08 사장님 말씀으로 되돌림: '게임돈이니 한도 있으면 안 됨')
 *  (12/08 사장님: 친구끼리 실제 돈은 일반 게임·토너먼트 둘 다 하니 둘을 합쳐 하루 5만 원) */
function wonRateOf(s) {
  if (s.game === 'omok') return 0;
  if (s.mode === 'tournament') return s.money === 'won' ? 1 : 0;
  if (s.money === 'won') return 1;
  return 0;
}

/** 친구 방(연습 테이블 말고): 시작 칩을 한도(3만 원)어치까지로 줄인다 — 방 만들기 · 설정 바꾸기에서만 부른다 (연습 테이블은 지갑 바이인이라 그대로) */
function capStartChips(s) {
  const rate = s.mode === 'tournament' ? 0 : wonRateOf(s);
  if (rate > 0) {
    const maxStart = Math.floor(wonLimit.allCap() / rate + 1e-9);
    if (s.startChips > maxStart) s.startChips = maxStart;
    if (s.bb > s.startChips) throw new RoomError(`시작 칩이 하루 한도(${wonLimit.allCap().toLocaleString()}원) 때문에 ${s.startChips.toLocaleString()}개로 줄었는데, 빅 블라인드가 그보다 커요 · 블라인드를 낮춰 주세요`);
  }
  return s;
}

/** 27 바운티를 켤 수 있는 방: 홀덤 일반 게임 · 게임머니 (토너먼트 · 실제 돈 방은 안 됨) */
const BOUNTY27_BB = 5;
const bounty27Ok = (s) => (s.game || 'holdem') === 'holdem' && s.mode !== 'tournament' && s.money !== 'won';

function sanitizeSettings(input = {}, base = DEFAULT_SETTINGS) {
  const s = { ...base };
  const src = input || {};
  s.startChips = Math.min(10000000, Math.max(100, int(src.startChips, base.startChips)));
  // 돈 방식: 'chips' 게임머니(칩으로만) · 'won' 실제 금액(모두 같은 금액, 칩 1개 = 1원, 리바인도 같은 금액, 정산표에 원)
  s.money = src.money === undefined ? (base.money || 'chips') : src.money === 'won' ? 'won' : 'chips';
  s.buyWon = Math.min(wonLimit.allCap(), Math.max(1000, int(src.buyWon, base.buyWon || 10000)));
  if (s.money === 'won') s.startChips = s.buyWon;
  s.sb = Math.max(1, int(src.sb, base.sb));
  s.bb = Math.max(s.sb, int(src.bb, base.bb));
  if (s.bb > s.startChips) throw new RoomError('빅 블라인드는 시작 칩보다 클 수 없어요');
  if (s.sb > s.bb) throw new RoomError('스몰 블라인드는 빅 블라인드보다 클 수 없어요');
  // 한 테이블은 최대 10자리. 토너먼트는 30명까지 등록하고 시작할 때 테이블을 나눈다 (모드는 아래에서 정해지므로 일단 30까지 받고 뒤에서 자름)
  s.maxPlayers = Math.min(30, Math.max(2, int(src.maxPlayers, base.maxPlayers)));
  s.tableSize = Math.min(10, Math.max(6, int(src.tableSize, base.tableSize || 9)));
  s.sessionMinutes = Math.min(600, Math.max(0, int(src.sessionMinutes, base.sessionMinutes || 0)));
  s.settlePer = Math.min(10000000, Math.max(1, int(src.settlePer, base.settlePer || 1000)));
  s.settleValue = Math.min(100000000, Math.max(0, int(src.settleValue, base.settleValue || 0)));
  s.settleUnit = String(src.settleUnit === undefined ? (base.settleUnit || '') : src.settleUnit).replace(/[<>&"]/g, '').trim().slice(0, 6);
  s.minPlayers = Math.min(s.maxPlayers, Math.max(2, int(src.minPlayers, base.minPlayers)));
  s.turnSeconds = Math.min(120, Math.max(10, int(src.turnSeconds, base.turnSeconds)));
  s.rebuyEnabled = src.rebuyEnabled === undefined ? base.rebuyEnabled : !!src.rebuyEnabled;
  s.rebuyAmount = Math.min(10000000, Math.max(1, int(src.rebuyAmount, s.startChips)));
  s.rebuyMax = Math.min(99, Math.max(0, int(src.rebuyMax, base.rebuyMax))); // 0 = 노리바인 (토너먼트만 · 일반 게임은 아래에서 최소 1번)
  // 리바인 금액을 각자 정하기: 방장이 정한 최소~최대 안에서 신청하는 사람이 고른다
  s.rebuyFlex = src.rebuyFlex === undefined ? !!base.rebuyFlex : !!src.rebuyFlex;
  s.rebuyLo = Math.min(10000000, Math.max(1, int(src.rebuyLo, base.rebuyLo || Math.max(1, Math.round(s.rebuyAmount / 2)))));
  s.rebuyHi = Math.min(10000000, Math.max(s.rebuyLo, int(src.rebuyHi, base.rebuyHi || s.rebuyAmount * 2)));
  delete s.addonOn; delete s.addonMax; // (잠깐 있던 '리바인과 따로인 칩 추가' 설정 — 칩 추가는 리바인 횟수 안에서)
  s.resultSeconds = Math.min(30, Math.max(4, int(src.resultSeconds, base.resultSeconds || 10)));
  s.password = typeof src.password === 'string' ? src.password.trim().slice(0, 20) : base.password;
  s.approval = src.approval === undefined ? base.approval : !!src.approval;
  s.game = ['holdem', 'seotda', 'omok'].includes(src.game) ? src.game : (base.game || 'holdem');
  s.mode = src.mode === undefined ? (base.mode || 'cash') : src.mode === 'tournament' ? 'tournament' : 'cash';
  s.levelMinutes = Math.min(60, Math.max(1, int(src.levelMinutes, base.levelMinutes || 7)));
  s.blindLevels = src.blindLevels === undefined ? (base.blindLevels || []) : parseBlindLevels(src.blindLevels);
  if (s.blindLevels.length) {
    [s.sb, s.bb] = s.blindLevels[0];
    if (s.bb > s.startChips) throw new RoomError('블라인드 표 첫 레벨의 빅 블라인드가 시작 칩보다 커요');
  }
  s.ante = src.ante === undefined ? (base.ante || 'none') : src.ante === 'bb' ? 'bb' : 'none';
  s.bounty27 = src.bounty27 === undefined ? !!base.bounty27 : !!src.bounty27;
  s.timeBank = Math.min(300, Math.max(0, int(src.timeBank, base.timeBank === undefined ? 30 : base.timeBank)));
  s.reentryLevels = Math.min(20, Math.max(0, int(src.reentryLevels, base.reentryLevels || 0)));
  const pz = Array.isArray(src.prizes) ? src.prizes : (base.prizes || []);
  s.prizes = [0, 1, 2, 3].map((i) => String(pz[i] || '').replace(/\s+/g, ' ').trim().slice(0, 24));
  if (s.mode !== 'tournament') s.maxPlayers = Math.min(10, s.maxPlayers);
  s.minPlayers = Math.min(s.maxPlayers, s.minPlayers);
  if (s.money === 'won' && s.game === 'omok') s.money = 'chips'; // 오목은 실제 금액 없음 (토너먼트는 12/08부터 실제 금액 가능)
  // 실제 돈 토너먼트 상금 나누기 (참가비를 모두 모은 돈을 순위대로 %로): '100' 1등이 다 · '70/30' · '60/30/10' · '50/30/20'
  s.payout = payoutOk(src.payout) ? src.payout : payoutOk(base.payout) ? base.payout : '60/30/10';
  if (s.money === 'won') {
    // 원 방 리바인: 방장 설정과 상관없이 각자 1원~2만 원 중에서 골라요 (기본값은 1인 금액, 2만 원 넘으면 2만 원) · 3만 원 상한에 걸리면 남은 만큼만
    s.rebuyFlex = true; s.rebuyLo = 1; s.rebuyHi = WON_REBUY; s.rebuyAmount = Math.min(s.buyWon, WON_REBUY);
    s.settlePer = 1; s.settleValue = 1; s.settleUnit = '원';
  }
  // 친구 방 3만 원 상한: 시작 칩이 상한보다 크면 아무도 못 앉으니 상한까지로 줄인다
  if (s.mode === 'tournament') {
    // 토너먼트: 칩을 다 잃으면 탈락. 리바이는 정한 레벨까지만, 금액은 시작 칩 (실제 돈 토너먼트는 리바이 1번 = 참가비 1번)
    s.rebuyEnabled = s.reentryLevels > 0;
    s.rebuyAmount = s.startChips;
    s.rebuyFlex = false;
  }
  s.cards = src.cards === undefined ? (base.cards || 2) : Number(src.cards) === 3 ? 3 : 2; // 섯다: 두 장 / 세 장
  // 세 장 섯다 공개 방식: 'one' 한 장 공개(새 방 기본) · 'none' 공개 없음 (예전 방은 값이 없어서 공개 없음 그대로)
  s.sdOpen = src.sdOpen === 'none' ? 'none' : src.sdOpen === 'one' ? 'one' : (base.sdOpen || 'one');
  s.aiLevel = ['easy', 'normal', 'hard'].includes(src.aiLevel) ? src.aiLevel : (base.aiLevel || 'normal');
  if (s.game === 'omok') {
    // 오목: 두 사람만 두고 나머지는 관전, 칩·토너먼트 없음
    s.maxPlayers = 2; s.minPlayers = 2; s.mode = 'cash'; s.rebuyEnabled = false; s.ante = 'none';
    s.turnSeconds = Math.max(30, s.turnSeconds); // 오목은 한 수에 최소 30초
  }
  if (!bounty27Ok(s)) s.bounty27 = false;
  if (s.mode !== 'tournament') s.rebuyMax = Math.max(1, s.rebuyMax); // 노리바인(다시 참가 0번)은 토너먼트만 (12/09)
  return s;
}

// 손님(비회원)은 친구들이 알아볼 수 있는 닉네임을 직접 정해야 한다 ('손님' 같은 빈 이름은 안 받음)
const PLACEHOLDER_NAME = /^(손님|게스트|guest|player|플레이어|익명|이름|닉네임|nickname|name|[ㅇ?.\-_~!]+)$/i;
function guestNameCheck(name) {
  const n = String(name || '').replace(/\s+/g, ' ').trim();
  if (!n) throw new RoomError('닉네임을 입력해 주세요');
  if (PLACEHOLDER_NAME.test(n)) throw new RoomError('친구들이 알아볼 수 있는 닉네임을 정해 주세요');
}
/** 연습 테이블 상주 플레이어 칩: 바이인(시작 칩)의 0.6~2.5배, 빅 블라인드 단위 */
function botStack(s) {
  const k = 0.6 + Math.random() * 1.9;
  return Math.max(s.bb * 20, Math.round((s.startChips * k) / s.bb) * s.bb);
}
function cleanName(name) {
  const n = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 11);
  if (!n) throw new RoomError('닉네임을 입력해 주세요');
  return n;
}

// 토너먼트 블라인드: 레벨마다 스몰 블라인드 배수 (빅 블라인드는 처음 SB:BB 비율 그대로)
const LEVEL_MULT = [1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 150, 200, 300, 400];
const stepOf = (v) => (v < 20 ? 1 : v < 100 ? 5 : v < 1000 ? 25 : v < 10000 ? 100 : 1000);
function niceRound(v) {
  const step = stepOf(v);
  return Math.max(1, Math.round(v / step) * step);
}
/** '10/20, 15/30, 25/50' 같은 글이나 [[10,20],...] → [[sb, bb], ...] (빈 값이면 []) */
function parseBlindLevels(v) {
  if (v === null || v === '' || (Array.isArray(v) && !v.length)) return [];
  const items = Array.isArray(v) ? v : String(v).split(/[,\n;]+/).map((t) => t.trim()).filter(Boolean).map((t) => t.split(/[\/\s]+/));
  const out = [];
  for (const it of items.slice(0, 40)) {
    const sb = Math.floor(Number(it[0])); const bb = Math.floor(Number(it[1]));
    if (!(sb >= 1 && bb >= sb && bb <= 100000000)) throw new RoomError('블라인드 표는 "10/20, 15/30, 25/50" 처럼 적어 주세요');
    if (out.length && bb < out[out.length - 1][1]) throw new RoomError('블라인드 표는 레벨마다 같거나 커져야 해요');
    out.push([sb, bb]);
  }
  return out;
}
function autoLevels(settings) {
  const out = [];
  const ratio = settings.bb / settings.sb;
  for (const m of LEVEL_MULT) {
    const prev = out[out.length - 1];
    let sb = m === 1 ? settings.sb : niceRound(settings.sb * m);
    if (prev && sb <= prev.sb) sb = prev.sb + stepOf(prev.sb);
    let bb = m === 1 ? settings.bb : Math.round(sb * ratio);
    if (prev && bb <= prev.bb) bb = prev.bb + stepOf(prev.bb);
    out.push({ sb, bb });
  }
  return out;
}
function levelCount(settings) { return settings.blindLevels && settings.blindLevels.length ? settings.blindLevels.length : LEVEL_MULT.length; }
function levelBlinds(settings, level) {
  const L = settings.blindLevels;
  const i = Math.min(level, levelCount(settings) - 1);
  if (L && L.length) return { sb: L[i][0], bb: L[i][1] };
  return autoLevels(settings)[i];
}

// 프로필 사진: 휴대폰에서 줄인 작은 이미지(data URL)만 받는다
const PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const PHOTO_MAX = 60000;
function cleanPhoto(photo) {
  if (typeof photo !== 'string' || photo.length > PHOTO_MAX || !PHOTO_RE.test(photo)) return null;
  return photo;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function makeCode() {
  let c = '';
  for (let i = 0; i < 6; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
  return c;
}
const newId = () => crypto.randomBytes(6).toString('hex');
const newToken = () => crypto.randomBytes(18).toString('base64url');

class Room {
  constructor({ code, settings, now = Date.now, pace = 1 }) {
    this.code = code;
    this.pace = pace;           // 테스트에서 연출 시간을 줄이는 배율
    this.reveal = null;         // 쇼다운 연출 진행 상태
    this.settings = settings;
    this.now = now;
    this.players = [];          // 참가자·관전자
    this.pending = [];          // 승인 대기
    this.hostId = null;
    this.phase = 'lobby';       // lobby | playing
    this.handNo = 0;
    this.dealerSeat = null;
    this.hand = null;
    this.handPlayers = [];      // 현재 판에 들어간 사람 id
    this.turnDeadline = null;
    this.nextHandAt = null;
    this.logSeq = 0;
    this.feed = [];             // 화면용 진행 기록(최근 것만)
    this.notice = null;         // 방 전체 안내 { text, at }
    this.createdAt = now();
    this.touchedAt = now();
    this.timers = {};
    this.onChange = () => {};
    this.onEmote = () => {};
    this.onRecord = () => {};   // 판이 끝나면 전적 기록 (index.js 에서 연결)
    this.emoteAt = {};
    this.stats = {};            // 봇이 읽는 상대 성향(레이즈·올인 빈도)
  }

  // ── 조회 ────────────────────────────────────────────
  get(id) { return this.players.find((p) => p.id === id); }
  byToken(token) { return this.players.find((p) => p.token === token) || this.pending.find((p) => p.token === token); }
  get seated() { return this.players.filter((p) => p.role === 'player').sort((a, b) => a.seat - b.seat); }
  get host() { return this.get(this.hostId); }
  name(id) { const p = this.get(id); return p ? p.name : '(나간 사람)'; }

  uniqueName(raw, ignoreLeaving = false) {
    const base = cleanName(raw);
    const taken = new Set([...this.players, ...this.pending].filter((p) => !(ignoreLeaving && p.leaving)).map((p) => p.name));
    if (!taken.has(base)) return base;
    for (let i = 2; ; i++) {
      const cand = `${base} (${i})`;
      if (!taken.has(cand)) return cand;
    }
  }

  /** 테이블에 그려지는 자리 수 (한 테이블 최대 10) */
  get tableSeats() { return Math.max(2, Math.min(10, this.settings.maxPlayers)); }

  /** 빈 자리 번호. want 가 비어 있는 테이블 자리면 그 자리 */
  freeSeat(want) {
    const used = new Set(this.seated.map((p) => p.seat));
    const w = Math.floor(Number(want));
    if (want !== undefined && want !== null && want !== '' && w >= 0 && w < this.tableSeats && !used.has(w)) return w;
    // 고르지 않았으면 테이블에 고르게 퍼지도록: 이미 앉은 사람과 가장 멀리 떨어진 빈자리
    const n = this.tableSeats;
    let best = null; let bestD = -1;
    for (let s = 0; s < n; s++) {
      if (used.has(s)) continue;
      let d = Infinity;
      for (const u of used) if (u < n) { const k = Math.abs(s - u); d = Math.min(d, k, n - k); }
      if (d > bestD) { bestD = d; best = s; }
    }
    if (best !== null) return best;
    for (let s = 0; s < this.settings.maxPlayers; s++) if (!used.has(s)) return s;
    return null;
  }

  // ── 입장 ────────────────────────────────────────────
  pickAvatar(want) {
    const n = Math.floor(Number(want));
    if (n >= 1 && n <= AVATAR_COUNT) return n;
    const used = new Map();
    for (const p of [...this.players, ...this.pending]) used.set(p.avatar, (used.get(p.avatar) || 0) + 1);
    let best = 1;
    for (let a = 1; a <= AVATAR_COUNT; a++) if ((used.get(a) || 0) < (used.get(best) || 0)) best = a;
    return best;
  }

  createPlayer(name, wantSpectator, avatar) {
    const p = {
      id: newId(),
      token: newToken(),
      name,
      avatar: this.pickAvatar(avatar),
      role: 'spectator',
      seat: null,
      stack: 0,
      ready: false,
      connected: false,
      disconnectedAt: null,
      joinedAt: this.now(),
      rebuys: 0,
      pendingRebuy: 0,
      sittingOut: false,
      timeouts: 0,
      leaving: false,
      totalBuyIn: 0,
    };
    if (!wantSpectator) this.takeSeat(p);
    return p;
  }

  /** 자리에 앉히기 — 못 앉히면 false, 이유는 this.seatWhy (화면 안내용) */
  takeSeat(p, want) {
    this.seatWhy = '';
    if (this.phase === 'playing' && this.isTournament && !this.reentryOpen()) { this.seatWhy = '늦은 참가 시간이 지나서 관전만 할 수 있어요'; return false; } // 토너먼트: 늦은 참가 시간이 지나면 관전만
    const tour = this.phase === 'playing' && this.isTournament;
    const again = tour && (this.tourney.busted.includes(p.id) || (p.totalBuyIn || 0) > 0);
    if (tour) {
      // 늦은 참가(또는 탈락 후 다시 참가)는 참가비 = 시작 칩 · 실제 돈 토너먼트는 오늘 남은 한도가 참가비보다 적으면 못 앉는다 (일부만 내고 앉기 없음)
      //  (예전엔 자리부터 주고 검사해서, 막혀도 칩 없이 '앉은 사람'으로 남던 문제가 있었음)
      if (!p.isBot && !p.userId && this.needLogin()) { this.seatWhy = this.loginMsg(); return false; }
      if (again && (p.rebuys || 0) >= this.settings.rebuyMax) { this.seatWhy = this.reenterNoMsg(); return false; }
      if ((again ? this.capLeft(p) : this.dailyLeft(p)) < this.settings.startChips) { this.seatWhy = this.feeMsg(p); return false; }
    }
    const seat = this.freeSeat(want);
    if (seat === null) { this.seatWhy = '빈 자리가 없어요'; return false; }
    p.role = 'player';
    p.seat = seat;
    p.ready = false;
    const wasAuto = !!p.autoSpec; // 칩을 다 잃어 관전으로 옮겨졌던 사람 (돌아올 때 블라인드를 따로 안 냄)
    p.autoSpec = false; p.lastSeat = null; // 다시 앉았으니 '칩을 다 잃어 관전' 표시는 끝
    if (p.bank === undefined) p.bank = this.settings.timeBank;
    if (tour) {
      if (again) {
        p.rebuys = (p.rebuys || 0) + 1;
        // 여러 테이블: 탈락 순서(순위)에서 빼 준다 — 다시 탈락하면 그때 순서로 다시 들어감
        const g = this.mtt && this.mtt.groupOf(this);
        if (g) g.out = g.out.filter((x) => x.id !== p.id);
      }
      this.tourney.busted = this.tourney.busted.filter((x) => x !== p.id);
      p.stack = this.settings.startChips;
      p.totalBuyIn = (p.totalBuyIn || 0) + this.settings.startChips;
      this.spend(p, this.settings.startChips);
      p.rebuys = p.rebuys || 0; p.pendingRebuy = 0; p.sittingOut = false; p.timeouts = 0;
      if (!again) { const g = this.mtt && this.mtt.groupOf(this); if (g) g.entrants += 1; else this.tourney.entrants += 1; }
      this.pushFeed(`${p.name}님 ${again ? '다시 참가' : '늦은 참가'} · 칩 ${this.settings.startChips.toLocaleString()}${this.wonPerChip() > 0 && !p.isBot ? ` (참가비 ${this.feeWon().toLocaleString()}원)` : ''}`);
      return true;
    }
    if (this.phase === 'playing' && p.totalBuyIn === 0) {
      const buy = this.buyInFor(p);
      if (!buy) { p.role = 'spectator'; p.seat = null; return false; } // 오늘 하루 상한을 다 씀
      p.stack = buy;
      p.totalBuyIn = buy;
      this.spend(p, buy);
      if (buy < this.settings.startChips) this.pushFeed(`${p.name}님은 오늘 남은 한도만큼 ${buy.toLocaleString()}으로 앉았어요`);
    } else if (!wasAuto && this.owesBlind(p)) p.postBB = 'back'; // 이미 치던 사람이 관전으로 갔다가 다시 앉음: 빠진 블라인드 대신 빅 블라인드만큼
    return true;
  }

  setPhoto(p, photo) {
    const ok = cleanPhoto(photo);
    if (!ok) return;
    p.photo = ok;
    p.photoV = (p.photoV || 0) + 1;
  }

  /** 연습용 봇을 자리에 앉힌다 */
  addBot(hostId) {
    this.requireHost(hostId);
    const used = new Set(this.players.map((p) => p.name));
    const def = bot.BOTS.find((b) => !used.has(b.name)) || bot.BOTS[crypto.randomInt(bot.BOTS.length)];
    const p = this.createPlayer(this.uniqueName(def.name), false, def.avatar);
    if (p.role !== 'player') throw new RoomError('빈자리가 없어요');
    p.isBot = true;
    p.style = def.style;
    p.connected = true;
    p.ready = true;
    this.players.push(p);
    this.pushFeed(`${p.name}님이 자리에 앉았어요 `);
    this.maybeStartWaitingHand();
    this.touch();
    return p;
  }

  /** 연습 테이블: 진짜 홀덤바처럼 상주 플레이어가 가끔 일어나고 새 사람이 빈자리에 앉는다 */
  practiceChurn() {
    const N = this.tableSeats;
    if (N < 6) return;
    const bots = this.seated.filter((p) => p.isBot && !p.leaving);
    const r = Math.random();
    // 칩을 다 잃은 상주 플레이어는 절반쯤 그냥 자리를 뜬다
    const broke = bots.find((p) => p.stack === 0);
    if (broke && bots.length > 2 && r < 0.5) { this.players = this.players.filter((x) => x !== broke); this.pushFeed(`${broke.name}님이 자리를 떠났어요`); return; }
    if (bots.length > 2 && this.seated.length >= N - 1 && r < 0.06) {
      const p = bots[crypto.randomInt(bots.length)];
      this.players = this.players.filter((x) => x !== p);
      this.pushFeed(`${p.name}님이 자리를 떠났어요`);
      return;
    }
    if (this.seated.length < N - 1 && r < 0.3) { try { const p = this.addBot(this.hostId); p.stack = botStack(this.settings); p.totalBuyIn = p.stack; } catch {} }
  }

  botTurn() {
    const h = this.hand;
    if (!h || h.finished) return;
    const p = this.get(h.currentId);
    if (!p || !p.isBot) return;
    let action;
    try {
      if (h.kind === 'omok') {
        const mv = omokAI.bestMove(h.cells, h.seatOf(p.id).color, this.settings.aiLevel);
        action = { type: 'place', x: mv.x, y: mv.y };
      } else if (h.kind === 'seotda') action = bot.decideSeotda(h, p.id, bot.STYLES[p.style || 0], this.stats, this.settings.aiLevel);
      else action = bot.decide(h, p.id, bot.STYLES[p.style || 0], this.stats);
    } catch (e) { console.error('[bot]', e); }
    try { this.act(p.id, action || { type: 'fold' }); }
    catch { this.act(p.id, { type: h.legalActions(p.id).canCheck ? 'check' : 'fold' }); }
  }

  /** 빨리빨리: 지금 차례인 사람에게 재촉 (그 사람 자리 위에 말풍선 · 그 사람 폰은 진동). 한 사람이 8초에 한 번, 한 판에 같은 사람에게 3번까지 */
  hurry(p) {
    const h = this.hand;
    const target = h && !h.finished && h.currentId ? this.get(h.currentId) : null;
    if (!target) throw new RoomError('지금은 재촉할 사람이 없어요');
    if (target.id === p.id) throw new RoomError('지금 내 차례예요');
    const t = this.now();
    const key = 'hurry:' + p.id;
    if (t - (this.emoteAt[key] || 0) < 8000) throw new RoomError('재촉은 조금 있다가 다시 할 수 있어요');
    const turn = `${this.handNo}:${h.currentId}`;
    if (!this.hurryTurn || this.hurryTurn.turn !== turn) this.hurryTurn = { turn, n: 0 };
    if (this.hurryTurn.n >= 3) throw new RoomError('이번 판엔 벌써 많이 재촉했어요');
    this.hurryTurn.n += 1;
    this.emoteAt[key] = t;
    this.onEmote({ id: target.id, kind: 'hurry', name: target.name, fromId: p.id, from: p.name });
  }

  /** 감정 표현(이모티콘 + 소리). 너무 자주 못 보내게 막는다 */
  emote(id, kind) {
    const p = this.get(id);
    if (!p || p.leaving) throw new RoomError('참가자를 찾을 수 없어요');
    if (kind === 'hurry') return this.hurry(p);
    if (!EMOTES.includes(kind)) throw new RoomError('알 수 없는 표현이에요');
    const t = this.now();
    if (t - (this.emoteAt[id] || 0) < EMOTE_GAP_MS) throw new RoomError('조금 있다가 다시 보내 주세요');
    this.emoteAt[id] = t;
    this.onEmote({ id, kind, name: p.name });
  }

  /** 무전 한 토막을 같은 방에 보내도 되는지 확인 (음성 자체는 저장하지 않고 바로 넘김) */
  voice(id, { mime, ms, bytes } = {}) {
    const p = this.get(id);
    if (!p || p.leaving) throw new RoomError('참가자를 찾을 수 없어요');
    const type = String(mime || '').split(';')[0].trim().toLowerCase();
    if (!VOICE_MIMES.includes(type)) throw new RoomError('이 기기의 녹음 형식은 보낼 수 없어요');
    bytes = Number(bytes) || 0;
    if (bytes <= 0) throw new RoomError('녹음된 소리가 없어요');
    if (bytes > VOICE_MAX_BYTES) throw new RoomError('무전이 너무 길어요');
    ms = Math.round(Number(ms) || 0);
    if (ms < 300) throw new RoomError('버튼을 누른 채로 말해 주세요');
    ms = Math.min(ms, VOICE_MAX_MS);
    const t = this.now();
    this.voiceLog = this.voiceLog || {};
    const log = (this.voiceLog[id] || []).filter((x) => t - x.at < 60000);
    const last = log[log.length - 1];
    if (last && t - last.at < VOICE_GAP_MS) throw new RoomError('조금 있다가 다시 말해 주세요');
    if (log.reduce((a, x) => a + x.ms, 0) + ms > VOICE_PER_MIN_MS) throw new RoomError('무전을 너무 많이 했어요. 잠깐 쉬었다가 해 주세요');
    log.push({ at: t, ms });
    this.voiceLog[id] = log;
    return { id, name: p.name, mime: String(mime).slice(0, 60), ms };
  }

  /** 판이 끝나면 봇이 가끔 감정 표현을 한다 */
  botEmotes(result) {
    if (result.type === 'omok') {
      for (const p of this.seated) {
        if (!p.isBot) continue;
        const kind = result.winners.includes(p.id) ? (Math.random() < 0.6 ? ['nice', 'mock', 'laugh'][crypto.randomInt(3)] : null) : (Math.random() < 0.5 ? ['angry', 'cry'][crypto.randomInt(2)] : null);
        if (kind) this.setTimer('emote:' + p.id, 1200 * this.pace, () => { try { this.emote(p.id, kind); } catch {} });
      }
      return;
    }
    const bb = this.settings.bb;
    for (const p of this.seated) {
      if (!p.isBot) continue;
      const d = (result.deltas || {})[p.id] || 0;
      let kind = null;
      if (d >= bb * 15 && Math.random() < 0.5) kind = ['nice', 'mock', 'laugh', 'gg'][crypto.randomInt(4)];
      else if (d <= -bb * 15 && Math.random() < 0.4) kind = ['angry', 'cry'][crypto.randomInt(2)];
      if (kind) this.setTimer('emote:' + p.id, (1200 + crypto.randomInt(1500)) * this.pace, () => { try { this.emote(p.id, kind); } catch {} });
    }
  }

  /** 참가 요청. 반환: { player, pending } */
  join({ name, password, spectator, avatar, photo, user, seat, ip, dev }) {
    // 마스터(운영자)는 비밀번호를 몰라도 관전으로는 들어올 수 있다 ('운영자 관전' · 이렇게 들어오면 자리에 앉을 수 없음)
    // '참가 승인' 방은 누구나 관전은 승인 없이 들어오고 앉을 때만 방장이 받아 준다 → 마스터도 보통 사람과 같게
    // (예전엔 승인 방에서도 마스터를 '운영자 관전'으로 넣어, 관전을 끄고 들어와도 앉을 수 없던 문제)
    const pwOk = !this.settings.password || password === this.settings.password;
    const masterPeek = !!(user && user.isMaster && spectator) && !pwOk;
    if (!pwOk && !masterPeek) {
      throw new RoomError(user && user.isMaster ? '자리에 앉으려면 비밀번호를 넣어 주세요 · 비밀번호 없이는 관전만 할 수 있어요' : '비밀번호가 맞지 않아요');
    }
    // 같은 계정으로 다시 들어오면(다른 기기·새 탭) 새 자리를 만들지 않고 원래 자리로 돌려보낸다
    if (user) {
      const ex = this.players.find((x) => x.userId === user.id && !x.leaving && !x.isBot);
      if (ex) {
        if (ex.masterPeek && pwOk) delete ex.masterPeek; // 운영자 관전 중이던 마스터가 비밀번호를 맞게 넣고 다시 들어옴 → 보통 관전자 ('자리 요청하기'로 앉을 수 있음)
        if (dev) ex.dev = String(dev).slice(0, 64); // 다른 기기로 다시 들어오면 그 기기로 (하루 한도 묶음)
        this.touch(); return { player: ex, pending: false, resumed: true };
      }
    }
    const back = this.departedOf(user, name, ip);
    const uname = this.uniqueName(name, !!back); // 나갔다 온 사람: 판이 끝나기 전이라 예전 자리가 아직 남아 있어도 같은 이름 그대로 ('지훈 (2)' 안 되게)
    const p = this.createPlayer(uname, true, avatar);
    if (ip) p.ip = ip;
    if (dev) p.dev = String(dev).slice(0, 64); // 기기 표시 (하루 한도를 같은 기기의 다른 아이디와 같이 셈 · 12/13)
    if (back) p.backFrom = back.id;
    else if (ip && this.ipBusted(ip)) { p.ipBlocked = this.ipBusted(ip).name; spectator = true; } // 같은 인터넷에서 칩·리바인 다 쓰고 나간 사람이 있으면: 기록은 따로 두고 앉는 것만 막음 // 게임 중에 나갔다 온 사람: 들어오면(admit) 칩·리바인 횟수를 이어받는다
    this.setPhoto(p, photo);
    if (user) { p.userId = user.id; p.omokRating = user.stats.omok.rating; if (user.isMaster) p.isMaster = true; if (isOwnerName(user.username)) p.ownerOk = true; }
    if (masterPeek) p.masterPeek = true;
    p.wantSpectator = !!spectator || (!p.userId && this.needLogin()); // 실제 돈 방은 로그인한 사람만 앉는다 (손님은 관전)
    if (seat !== undefined && seat !== null && seat !== '') p.wantSeat = Number(seat); // 초대 링크에서 고른 빈자리
    // 토너먼트가 진행 중이면 관전으로만 (늦은 참가 시간 안이면 앉을 수 있음)
    if (this.phase === 'playing' && this.isTournament && !this.reentryOpen()) p.wantSpectator = true;
    // '참가 승인' 방 설정이 켜져 있을 때만 방장이 받아 준다 (게임 중이면 이번 판은 관전, 다음 판부터 참여)
    if (!masterPeek && this.settings.approval && !p.wantSpectator && this.players.some((x) => !x.isBot)) {
      this.pending.push(p);
      this.touch();
      return { player: p, pending: true };
    }
    this.admit(p);
    return { player: p, pending: false };
  }

  /** 이번 게임 중에 나간 기록 (같은 계정 → 손님은 같은 닉네임 → 같은 인터넷 주소(IP)) — 친구 방 일반 게임만.
   *  닉네임을 바꾸거나 계정을 바꿔 다시 들어와도 같은 IP면 같은 사람으로 보고 칩·리바인 기록을 이어받는다 */
  departedOf(user, name, ip) {
    if (this.phase !== 'playing' || this.isTournament || this.wallet || this.practice) return null;
    const list = this.departed || [];
    const nm = String(name || '').trim();
    return (user && list.find((d) => d.userId === user.id))
      || (!user && list.find((d) => !d.userId && d.name === nm))
      || null; // (예전엔 같은 IP면 이어받았지만, 같은 와이파이·통신사 공유 IP의 다른 사람이 나간 사람 기록을 가져가 정산에서 빠지던 문제로 뺌)
  }

  ipBusted(ip) {
    if (this.phase !== 'playing' || this.isTournament || this.wallet || this.practice) return null;
    const s = this.settings;
    return (this.departed || []).find((d) => d.ip === ip && d.out <= 0 && !(s.rebuyEnabled && (d.rebuys || 0) < s.rebuyMax)) || null;
  }

  /** 나갔다 온 사람: 가지고 나간 칩·바이인·리바인 횟수를 그대로 (나갔다 오면 리바인이 다시 생기던 문제) */
  restoreDeparted(p) {
    const id = p.backFrom;
    delete p.backFrom;
    const d = id && (this.departed || []).find((x) => x.id === id);
    if (!d || this.phase !== 'playing') return;
    this.departed = this.departed.filter((x) => x !== d);
    // 판이 끝나길 기다리는 예전 자리가 아직 있으면: 칩은 새 자리로 넘어갔으니 장부 · 정산에서 뺀다 (같은 사람이 두 줄로 잡히지 않게)
    const old = this.players.find((x) => x.id === d.id);
    if (old) old.handedOff = true;
    p.stack = d.out;
    p.totalBuyIn = d.buyIn;
    p.riskIn = 0; p.riskDayIn = 0;
    this.spend(p, d.out); // 나갈 때 돌려 적은 칩을 다시 테이블에 건다 (막지는 않음)
    p.rebuys = d.rebuys || 0;
    p.addonTotal = d.addon || 0;
    if (d.gs) p.gs = { ...d.gs }; // 이번 게임 친 판 · 이긴 판 (친구 순위 승률)
    if (d.rs) p.rs = { ...d.rs }; // 친 판 수 · 참여율도 이어서 (나갔다 오면 칩 장부에 0판으로 보이던 문제)
    p.wasBack = true;
    if (d.name !== p.name) p.backName = d.name; // 다른 이름으로 왔지만 같은 사람(IP)
    // 칩도 없고 리바인도 다 썼으면 이번 게임엔 앉을 수 없다
    if (p.stack <= 0 && !(this.settings.rebuyEnabled && p.rebuys < this.settings.rebuyMax)) p.wantSpectator = true;
  }

  /** 앉을 수 없는 이유 (칩도 리바인도 다 쓴 사람) */
  seatBlock(p) {
    if (!p.isBot && !p.userId && this.needLogin()) return this.loginMsg();
    if (this.isTournament && !p.isBot && this.wonPerChip() > 0) {
      // 실제 돈 토너먼트: 오늘 남은 한도가 참가비보다 적으면 못 앉음 (다시 참가는 앞서 신청한 칩까지 빼고 봄)
      const again = this.phase === 'playing' && this.tourney && (this.tourney.busted.includes(p.id) || (p.totalBuyIn || 0) > 0);
      if ((again ? this.capLeft(p) : this.dailyLeft(p)) < this.settings.startChips) return this.feeMsg(p);
    }
    if (!this.isTournament && !((p.totalBuyIn || 0) > 0) && !this.buyInFor(p)) return this.dailyMsg(p);
    if (p.ipBlocked && this.phase === 'playing' && !this.isTournament && (p.totalBuyIn || 0) === 0 && this.ipBusted(p.ip)) return `같은 인터넷에서 ${p.ipBlocked}님이 칩을 다 잃고 리바인도 다 써서 나갔어요. 이번 게임엔 앉을 수 없어요 (관전만)`;
    if (this.phase !== 'playing' || this.isTournament || !p.wasBack || p.stack > 0) return null;
    if (this.settings.rebuyEnabled && (p.rebuys || 0) < this.settings.rebuyMax) return null;
    return '칩을 다 잃고 리바인도 다 써서 이번 게임엔 앉을 수 없어요 (관전만)';
  }

  admit(p) {
    this.players.push(p);
    if (p.backFrom) this.restoreDeparted(p);
    const want = !p.wantSpectator;
    if (want) this.takeSeat(p, p.wantSeat);
    delete p.wantSpectator; delete p.wantSeat;
    if (want && p.role !== 'player' && this.reentryOpen() && this.mtt && this.mtt.groupOf(this)) {
      const t = this.mtt.placeLate(this, p);
      if (t) { this.pushFeed(`${p.name}님 늦은 참가 → 테이블 ${t.tourney.tableNo}`); this.touch(); return; }
    }
    if (!this.hostId) this.hostId = p.id;
    this.pushFeed(p.wasBack
      ? `${p.name}님이 다시 왔어요${p.backName ? ` (같은 인터넷이라 ${p.backName}님 기록을 이어받음)` : ''} · 칩 ${p.stack.toLocaleString()} · 리바인 ${p.rebuys}/${this.settings.rebuyMax} 그대로${p.role === 'player' ? '' : ' (관전)'}`
      : `${p.name}님이 ${p.role === 'player' ? '참가' : '관전하러 입장'}했어요`);
    this.maybeStartWaitingHand();
    this.touch();
  }

  approve(hostId, targetId, ok) {
    this.requireHost(hostId);
    // 관전하다가 자리에 앉겠다는 요청
    const seatReq = this.players.find((p) => p.id === targetId && p.seatRequest);
    if (seatReq) {
      seatReq.seatRequest = false;
      if (ok) {
        if (!this.takeSeat(seatReq, seatReq.seatWant)) throw new RoomError(this.seatWhy || '빈 자리가 없어요');
        delete seatReq.seatWant;
        this.pushFeed(`${seatReq.name}님이 자리에 앉았어요 (다음 판부터 참가)`);
        this.maybeStartWaitingHand();
      }
      this.touch();
      return seatReq;
    }
    const idx = this.pending.findIndex((p) => p.id === targetId);
    if (idx === -1) throw new RoomError('이미 처리된 요청이에요');
    const [p] = this.pending.splice(idx, 1);
    if (ok) this.admit(p);
    else p.rejected = true;
    this.touch();
    return p;
  }

  requireHost(id) {
    if (id !== this.hostId) throw new RoomError('방장만 할 수 있어요');
  }

  // ── 대기실 ──────────────────────────────────────────
  setReady(id, ready) {
    const p = this.get(id);
    if (!p || p.role !== 'player') throw new RoomError('참가자만 준비할 수 있어요');
    p.ready = !!ready;
    this.touch();
  }

  setRole(id, spectator, seat) {
    const p = this.get(id);
    if (!p) throw new RoomError('참가자를 찾을 수 없어요');
    if (!spectator && p.masterPeek) throw new RoomError('비밀번호 없이 운영자 관전으로 들어와서 앉을 수 없어요 · 앉으려면 방을 나갔다가 비밀번호를 넣고 다시 들어와 주세요');
    if (spectator) {
      if (p.role === 'spectator') return;
      if (this.phase === 'playing' && this.isTournament && p.role === 'player' && p.stack > 0) {
        // 토너먼트는 다시 앉을 수 없으니 관전 대신 자리 비움: 칩·자리는 그대로, 차례가 오면 바로 다이
        this.sitOut(p.id);
        return { sittingOut: true };
      }
      if (this.phase === 'playing' && this.isTournament && p.role === 'player') this.tourneyOut(p);
      if (this.handPlayers.includes(p.id) && this.hand && !this.hand.finished) {
        // 판 도중: 이번 판은 다이하고, 판이 끝나면 관전석으로
        p.pendingSpectate = true;
        this.hand.forceFold(p.id);
        this.syncStacks();
        this.afterHandChange();
        this.pushFeed(`${p.name}님이 다이하고 관전으로 바꿔요 (다음 판부터)`);
        this.touch();
        return { later: true };
      }
      p.role = 'spectator';
      p.seat = null;
      p.autoSpec = false; p.lastSeat = null; // 스스로 관전을 고름: 게임이 끝나도 자리로 돌려놓지 않음
      if (!p.isBot) p.ready = false;
    } else {
      if (p.role === 'player') return;
      const cb = this.comeBackInfo(p);
      if (cb && cb.kind === 'rebuy' && cb.why) throw new RoomError(`칩을 다 잃어서 앉을 수 없어요 · ${cb.why}`); // 칩 없이 앉았다가 다음 판에 다시 관전으로 가는 일 없게
      if (this.phase === 'playing' && this.isTournament && !this.reentryOpen()) throw new RoomError('늦은 참가 시간이 지나서 관전만 할 수 있어요');
      if (this.phase === 'playing' && this.isTournament && (this.tourney.busted.includes(p.id) || (p.totalBuyIn || 0) > 0) && (p.rebuys || 0) >= this.settings.rebuyMax) throw new RoomError(this.reenterNoMsg());
      const block = this.seatBlock(p);
      if (block) throw new RoomError(block);
      if (this.settings.approval && this.phase === 'playing' && p.id !== this.hostId && this.players.some((x) => !x.isBot && x.id !== p.id)) {
        // '참가 승인' 방이면 게임 중에 관전하다 앉으려면 방장이 받아 줘야 한다
        if (this.freeSeat() === null) throw new RoomError('빈 자리가 없어요');
        if (!p.seatRequest) { p.seatRequest = true; this.pushFeed(`${p.name}님이 자리에 앉고 싶어해요`); }
        p.seatWant = seat;
        this.touch();
        return { requested: true };
      }
      if (!this.takeSeat(p, seat)) throw new RoomError(this.seatWhy || '빈 자리가 없어요');
      this.maybeStartWaitingHand();
      if (p.postBB) { this.touch(); return { blind: true }; }
    }
    this.touch();
  }

  /** 자리 고르기: 관전자는 그 자리에 앉고, 대기실에서는 앉은 사람이 자리를 옮긴다 */
  changeSeat(id, seat) {
    const p = this.get(id);
    if (!p) throw new RoomError('참가자를 찾을 수 없어요');
    const w = Math.floor(Number(seat));
    if (!(w >= 0 && w < this.tableSeats)) throw new RoomError('없는 자리예요');
    const who = this.seated.find((x) => x.seat === w);
    if (who && who !== p) throw new RoomError(`${who.name}님이 앉은 자리예요`);
    if (who === p) { if (p.nextSeat != null) { p.nextSeat = null; this.touch(); } return; }
    const booked = this.seated.find((x) => x !== p && x.nextSeat === w);
    if (booked) throw new RoomError(`${booked.name}님이 옮기기로 한 자리예요`);
    if (p.role !== 'player') return this.setRole(id, false, w);
    if (this.phase !== 'lobby') {
      if (this.isTournament) throw new RoomError('토너먼트 중에는 자리를 옮길 수 없어요');
      // 일반 게임: 지금 판에 카드를 받은 사람은 판이 끝난 뒤(다음 판 시작 때) 옮긴다
      if (this.hand && !this.hand.finished && this.handPlayers.includes(p.id)) {
        p.nextSeat = w;
        this.pushFeed(`${p.name}님이 다음 판부터 ${w + 1}번 자리로 옮겨요`);
        this.touch();
        return { next: true, blind: this.owesBlind(p) };
      }
    }
    p.seat = w; p.nextSeat = null;
    const blind = this.owesBlind(p);
    if (blind) p.postBB = 'move';
    this.pushFeed(`${p.name}님이 ${w + 1}번 자리로 옮겼어요${blind ? ' · 다음 판에 빅 블라인드만큼 내요' : ''}`);
    this.touch();
    return { blind };
  }

  /** 홀덤 일반 게임 도중 자리를 옮기거나 다시 앉은 사람은 첫 판에 빅 블라인드만큼 낸다 (블라인드 차례를 건너뛰지 못하게 · 사장님 12/09)
   *  토너먼트는 게임 중 자리 옮기기가 없고, 섯다·오목은 블라인드 차례가 없어서 빼요 */
  owesBlind(p) {
    return !!p && !p.isBot && this.phase === 'playing' && !this.isTournament && this.settings.game === 'holdem';
  }

  /** 판 시작 전: 예약해 둔 자리 옮기기를 적용 (그새 누가 앉았으면 취소) */
  applySeatMoves() {
    for (const p of this.seated) {
      if (p.nextSeat == null) continue;
      const w = p.nextSeat; p.nextSeat = null;
      if (this.seated.some((x) => x !== p && x.seat === w)) { this.pushFeed(`${w + 1}번 자리에 다른 사람이 앉아서 ${p.name}님 자리 옮기기를 취소했어요`); continue; }
      p.seat = w;
      if (this.owesBlind(p)) p.postBB = 'move';
      this.pushFeed(`${p.name}님이 ${w + 1}번 자리로 옮겼어요`);
    }
  }

  updateSettings(hostId, input) {
    this.requireHost(hostId);
    if (this.phase !== 'lobby') return this.updateSettingsLive(input);
    const next = sanitizeSettings(input, this.settings);
    if (!this.practice && !this.wallet) capStartChips(next);
    if (this.seated.length > next.maxPlayers) throw new RoomError('이미 앉은 인원보다 최대 인원을 적게 할 수 없어요');
    this.settings = next;
    // 자리 번호가 최대 인원을 넘으면 앞자리로 당긴다
    this.seated.forEach((p, i) => { p.seat = i; });
    this.touch();
  }

  /** 게임 중 설정 바꾸기 (일반 게임 · 방장): 게임 종류·방식·돈 방식·블라인드는 그대로 두고 나머지만. 칩·리바인은 다음 판부터 */
  updateSettingsLive(input) {
    if (this.isTournament) throw new RoomError('토너먼트 중에는 설정을 바꿀 수 없어요');
    const cur = this.settings;
    const keep = ['game', 'mode', 'money', 'buyWon', 'sb', 'bb', 'blindLevels', 'cards', 'sdOpen', 'levelMinutes', 'reentryLevels', 'prizes', 'payout', 'tableSize', 'minPlayers'];
    const src = { ...(input || {}) };
    for (const k of keep) src[k] = cur[k];
    const next = sanitizeSettings(src, cur);
    if (!this.practice && !this.wallet) capStartChips(next);
    if (this.wallet) next.bounty27 = false;
    if (this.seated.length > next.maxPlayers) throw new RoomError(`지금 앉은 사람(${this.seated.length}명)보다 최대 인원을 적게 할 수 없어요`);
    const label = {
      startChips: '늦게 온 사람 시작 칩', turnSeconds: '턴 시간', timeBank: '타임뱅크', ante: '앤티', bounty27: '27 바운티', maxPlayers: '최대 인원',
      rebuyEnabled: '리바인', rebuyAmount: '리바인 금액', rebuyMax: '리바인 횟수', rebuyFlex: '리바인 각자 정하기', rebuyLo: '리바인 최소', rebuyHi: '리바인 최대',
      resultSeconds: '결과 보는 시간', sessionMinutes: '게임 시간',
      settlePer: '정산 환산', settleValue: '정산 환산', settleUnit: '정산 단위', password: '비밀번호', approval: '참가 승인',
    };
    const show = (k, v) => (typeof v === 'boolean' ? (v ? '켬' : '끔') : k === 'password' ? (v ? '있음' : '없음') : k === 'ante' ? (v === 'bb' ? 'BB 앤티' : '없음') : typeof v === 'number' ? v.toLocaleString() : String(v || '-'));
    const changed = [];
    for (const k of Object.keys(label)) if (JSON.stringify(cur[k]) !== JSON.stringify(next[k])) changed.push(`${label[k]} ${show(k, next[k])}`);
    if (!changed.length) return { changed: 0 };
    this.settings = next;
    if (cur.sessionMinutes !== next.sessionMinutes) {
      this.endsAt = next.sessionMinutes > 0 && next.game !== 'omok' ? (this.startedAt || this.now()) + next.sessionMinutes * 60000 : null;
      if (this.endsAt && this.endsAt < this.now()) this.endsAt = this.now(); // 이미 지난 시간이면 이번 판 끝나고 정산
    }
    this.pushFeed(`⚙️ 방장이 설정을 바꿨어요 · ${[...new Set(changed)].join(' · ')} (진행 중인 판이 끝나면 적용)`);
    this.touch();
    return { changed: changed.length };
  }

  startCheck() {
    const seated = this.seated;
    if (seated.length < this.settings.minPlayers) return `참가자가 ${this.settings.minPlayers}명 이상 필요해요 (지금 ${seated.length}명)`;
    const notReady = seated.filter((p) => p.id !== this.hostId && !p.ready);
    if (notReady.length) return `아직 준비 안 한 사람: ${notReady.map((p) => p.name).join(', ')}`;
    return null;
  }

  start(hostId) {
    this.requireHost(hostId);
    if (this.phase !== 'lobby') throw new RoomError('이미 게임이 시작됐어요');
    if (this.tourney && this.tourney.closed) throw new RoomError('파이널 테이블로 합쳐진 테이블이에요');
    for (const p of this.players) {
      p.postBB = null; // 지난 게임에서 남은 '자리 옮김 블라인드' 표시는 새 게임에 안 넘김
      p.awayMissed = false;
      // 지난 게임 마지막 판에 예약해 둔 자리 옮기기: 대기실에서는 그냥 옮기는 거라 지금 옮김 (첫 판에 블라인드를 따로 안 냄)
      if (p.nextSeat != null) { const w = p.nextSeat; p.nextSeat = null; if (p.role === 'player' && !this.seated.some((x) => x !== p && x.seat === w)) p.seat = w; }
    }
    for (const p of this.seated) {
      // 실제 돈 방: 로그인 안 한 손님은 시작할 때 관전으로
      if (!p.isBot && !p.userId && this.needLogin()) { p.role = 'spectator'; p.seat = null; p.ready = false; this.pushFeed(`${p.name}님은 로그인하지 않아 관전으로 옮겼어요 (실제 돈 방은 로그인해야 앉을 수 있어요)`); continue; }
      // 오늘 하루 상한(5만 원)을 다 쓴 아이디는 시작할 때 관전으로 (실제 돈 토너먼트는 남은 한도가 참가비보다 적으면)
      if (!this.buyInFor(p)) {
        p.role = 'spectator'; p.seat = null; p.ready = false;
        this.pushFeed(this.isTournament
          ? `${p.name}님은 오늘 남은 한도가 참가비(${this.feeWon().toLocaleString()}원)보다 적어서 관전으로 옮겼어요 (일반 게임·토너먼트 합쳐${p.ownerOk ? '서 셈해요' : ` 하루 ${wonLimit.allCap().toLocaleString()}원`})`
          : `${p.name}님은 오늘 한도${p.ownerOk ? '' : `(하루 순손실 ${wonLimit.allCap().toLocaleString()}원)`}를 다 써서 관전으로 옮겼어요`);
      }
    }
    const why = this.startCheck();
    if (why) throw new RoomError(why);
    this.phase = 'playing';
    // 토너먼트 정보는 참가비를 받기 전에 만든다 (실제 돈 토너먼트: 누가 얼마 냈는지 장부를 여기에 적음)
    if (this.isTournament) this.tourney = { startedAt: this.now(), level: 0, busted: [], result: null, entrants: this.seated.length, ledger: {} };
    for (const p of this.seated) {
      const buy = this.buyInFor(p); // 오늘 남은 한도가 시작 칩보다 적으면 남은 만큼만 들고 앉는다
      p.stack = buy;
      p.totalBuyIn = buy;
      p.riskIn = 0; p.riskDayIn = 0; // 지난 게임 칩은 끝날 때 이미 정산함
      this.spend(p, buy);
      if (buy < this.settings.startChips) this.pushFeed(`${p.name}님은 오늘 남은 한도만큼 ${buy.toLocaleString()}으로 시작해요`);
      p.rebuys = 0;
      p.pendingRebuy = 0;
      p.sittingOut = false;
      p.timeouts = 0;
      p.bank = this.settings.timeBank;
    }
    if (this.isTournament) {
      const pool = this.potWon();
      this.pushFeed(`토너먼트 시작 · ${this.settings.levelMinutes}분마다 블라인드가 올라가요${pool > 0 ? ` · 상금 ${pool.toLocaleString()}원 (${payoutLabel(this.settings.payout)})` : ''}`);
      if (this.mtt && this.seated.length > this.settings.tableSize) this.mtt.split(this); // 인원이 많으면 테이블 나누기
      else if (this.settings.maxPlayers > 10) this.settings = { ...this.settings, maxPlayers: 10 }; // 한 테이블: 늦은 참가도 10자리까지
    } else {
      this.tourney = null;
      this.settlement = null;
      this.departed = [];
      this.startedAt = this.now();
      this.gameHand0 = this.handNo; // 이번 게임에서 몇 판 했는지 (친구 기록용)
      for (const p of [...this.players, ...(this.pending || [])]) p.gs = { hands: 0, won: 0 }; // 이번 게임에서 친 판 · 이긴 판 (친구 순위 승률 = 이긴 판 ÷ 친 판)
      this.endsAt = this.settings.sessionMinutes > 0 && this.settings.game !== 'omok' ? this.now() + this.settings.sessionMinutes * 60000 : null;
      this.pushFeed(this.endsAt ? `게임을 시작합니다 · ${this.settings.sessionMinutes}분 뒤 자동 정산` : '게임을 시작합니다');
    }
    this.startHand();
  }

  /** 일반 게임이 끝남(게임 끝내기 · 정한 시간/판 수 · 모두 나가서 방이 닫힘): 친구 기록(순위 · 승률)에 남기도록 알린다
   *  정산표 + 누가 어느 아이디인지 { id: { uid, bot } } (아이디는 화면에 안 보냄) */
  reportCash(st) {
    if (!this.onCashEnd || !st) return;
    const who = {};
    for (const d of this.departed || []) who[d.id] = { uid: d.userId || null, bot: false };
    for (const p of this.players) who[p.id] = { uid: p.userId || null, bot: !!p.isBot };
    try { this.onCashEnd(st, who); } catch (e) { console.error('[cash end]', e.message); }
  }

  /** 정산: 사람마다 바이인 · 최종 칩 · 손익, 그리고 누가 누구에게 얼마 (가장 적은 횟수로) */
  computeSettlement(reason) {
    const s = this.settings;
    const rows = [];
    for (const p of this.players) {
      if (p.isBot || p.handedOff || !(p.totalBuyIn > 0)) continue;
      rows.push({ id: p.id, name: p.name, buyIn: p.totalBuyIn, out: p.stack, rebuys: p.rebuys || 0, addon: p.addonTotal || 0, left: false, watching: p.role !== 'player', hp: (p.gs && p.gs.hands) || 0, hw: (p.gs && p.gs.won) || 0 });
    }
    for (const d of this.departed || []) if (!rows.some((r) => r.id === d.id)) rows.push({ ...d, left: true, hp: (d.gs && d.gs.hands) || 0, hw: (d.gs && d.gs.won) || 0 });
    for (const r of rows) r.net = r.out - r.buyIn;
    // 확인: 사람끼리만 놀았으면 손익 합계가 0 (봇과 오간 칩이 있으면 그만큼 어긋남)
    const sumNet = rows.reduce((a, r) => a + r.net, 0);
    rows.sort((a, b) => b.net - a.net);
    // 송금 최소화: 가장 많이 잃은 사람이 가장 많이 딴 사람에게부터
    const cred = rows.filter((r) => r.net > 0).map((r) => ({ name: r.name, left: r.net }));
    const debt = rows.filter((r) => r.net < 0).map((r) => ({ name: r.name, left: -r.net })).sort((a, b) => b.left - a.left);
    const transfers = [];
    for (const d of debt) {
      for (const c of cred) {
        if (d.left <= 0) break;
        if (c.left <= 0) continue;
        const x = Math.min(d.left, c.left);
        transfers.push({ from: d.name, to: c.name, chips: x });
        d.left -= x; c.left -= x;
      }
    }
    const value = s.settleValue > 0 ? { per: s.settlePer, value: s.settleValue, unit: s.settleUnit || '' } : null;
    const lh = (this.history || []).slice(-1)[0] || null;
    const lastHand = lh ? { no: lh.no, board: lh.board, hands: lh.hands, winners: lh.winners, pot: lh.pot, type: lh.type } : null;
    return { at: this.now(), reason: reason || null, hands: Math.max(0, this.handNo - (this.gameHand0 || 0)), rows, transfers, value, bots: this.players.some((p) => p.isBot), sumNet, lastHand, leftCount: rows.filter((r) => r.left).length };
  }

  /** 일반 게임 끝내기 예약 (방장): 지금 판을 포함해 N판 더 하고 자동으로 끝내고 정산.
   *  n = 1 이면 '이번 판까지' (판 사이면 다음 한 판까지). 이미 예약돼 있으면 남은 판 수를 새로 정한다 */
  finishAfter(hostId, n = FINAL_HANDS) {
    this.requireHost(hostId);
    if (this.phase !== 'playing') throw new RoomError('게임 중에만 할 수 있어요');
    if (this.isTournament || this.settings.game === 'omok') return this.endGame(hostId);
    n = Math.floor(Number(n));
    if (!(n >= 1 && n <= 50)) throw new RoomError('1판에서 50판 사이로 정해 주세요');
    const again = !!this.finalHands;
    const running = this.hand && !this.hand.finished;
    this.pendingEnd = null;
    this.finalHands = { last: this.handNo + n - (running ? 1 : 0), n };
    const what = n === 1 ? (running ? '이번 판이 마지막' : '다음 한 판이 마지막') : `${n}판 더 하고 끝`;
    this.pushFeed(`🏁 방장이 ${again ? '끝내기를 바꿨어요' : '게임 끝내기를 정했어요'} · ${what} · 끝나면 모두에게 정산표가 떠요`);
    this.touch();
    return { final: n };
  }
  /** 남은 판 수 (지금 진행 중인 판 포함) */
  finalLeft() {
    const f = this.finalHands;
    if (!f) return 0;
    const running = this.hand && !this.hand.finished;
    return Math.max(0, f.last - this.handNo + (running ? 1 : 0));
  }
  cancelFinish(hostId) {
    this.requireHost(hostId);
    if (!this.finalHands && !this.pendingEnd) return;
    this.finalHands = null;
    this.pendingEnd = null;
    this.pushFeed('방장이 게임 끝내기를 취소했어요 · 계속해요');
    this.touch();
  }

  endGame(hostId, reason) {
    if (hostId !== null) this.requireHost(hostId);
    if (this.hand && !this.hand.finished) {
      // 판 도중에 누르면: 이번 판이 끝나는 대로 끝내고 정산 (다음 판이 금방 시작돼 누를 틈이 없던 문제)
      if (hostId === null) throw new RoomError('진행 중인 판이 끝난 뒤에 끝낼 수 있어요');
      this.pendingEnd = reason || '방장이 게임을 끝냈어요';
      this.pushFeed('방장이 게임 끝내기를 눌렀어요 · 이번 판이 끝나면 정산해요');
      this.touch();
      return { scheduled: true };
    }
    this.pendingEnd = null;
    this.finalHands = null;
    if (this.hand && this.hand.finished && this.hand.result) { try { this.pushHistory(); } catch (e) { console.error('[history]', e); } }
    if (this.phase === 'playing' && !this.isTournament && this.settings.game !== 'omok') {
      this.settlement = this.computeSettlement(reason || '방장이 게임을 끝냈어요');
      this.reportCash(this.settlement);
      for (const p of this.players) if ((p.riskIn || 0) > 0 || (p.riskIn == null && (p.totalBuyIn || 0) > 0)) this.cashOut(p, p.stack); // 남은 칩은 정산 = 가지고 나감
    }
    if (this.phase === 'playing' && this.isTournament) this.refundTourney(); // 실제 돈 토너먼트를 도중에 끝냄: 참가비는 없던 걸로
    this.endsAt = null;
    this.clearTimer('next');
    this.blindVote = null; this.clearTimer('blindVote');
    this.phase = 'lobby';
    this.hand = null;
    this.handPlayers = [];
    this.nextHandAt = null;
    this.restoreAutoSpec();
    for (const p of this.players) { p.ready = !!p.isBot; if (!p.isBot && !p.connected) this.scheduleLobbyDrop(p.id); }
    this.pushFeed('방장이 게임을 끝내고 대기실로 돌아왔어요');
    this.touch();
  }

  // ── 판 진행 ─────────────────────────────────────────
  /** 자리 비움(스스로 비움, 시간 초과 반복, 오래 연결 끊김): 일반 게임 홀덤·섯다는 판에서 빠짐(카드·블라인드 없음) ·
   *  토너먼트·오목은 판에 들어가되 차례가 오면 바로 다이(오목은 자동으로 한 수) · 판 도중 비우면 그 판은 차례에 바로 다이 */
  isAway(p) {
    if (p.isBot) return false;
    if (p.sittingOut) return true;
    return !p.connected && !!p.disconnectedAt && this.now() - p.disconnectedAt > AWAY_SKIP_MS;
  }

  /** 자리 비움 안내 꼬리말 */
  awayNote(id) {
    if (this.settings.game === 'omok') return '(차례가 오면 자동으로 한 수)';
    if (!this.skipsAway()) return '(차례가 오면 바로 다이)';
    const seat = id && this.hand && !this.hand.finished && this.hand.seatOf ? this.hand.seatOf(id) : null;
    return seat && !seat.folded ? '(이번 판은 차례에 바로 다이 · 돌아올 때까지 카드를 안 받아요)' : '(돌아올 때까지 카드를 안 받아요)';
  }

  /** 자리 비운 사람을 판에서 빼는지: 일반 게임 홀덤·섯다 (토너먼트는 비워도 블라인드로 칩이 줄어드는 게 규칙 · 오목은 둘이서 두는 게임) */
  skipsAway() { return !this.isTournament && this.settings.game !== 'omok'; }

  /** 자리 비움에서 돌아옴: 그동안 판을 건너뛰었으면 (일반 홀덤) 다음 판에 빅 블라인드만큼 한 번 — 블라인드 차례만 골라 피하지 못하게. 반환: 안내 꼬리말 */
  backFromAway(p) {
    if (!p || !p.awayMissed) return '';
    p.awayMissed = false;
    if (!this.owesBlind(p) || p.postBB) return '';
    p.postBB = 'back';
    return ' · 다음 판에 빅 블라인드만큼 내요';
  }

  get isTournament() { return this.settings.mode === 'tournament'; }
  /** 토너먼트에서 탈락한 사람이 더는 다시 참가할 수 없을 때 안내 (노리바인이면 처음부터 다시 참가 없음) */
  reenterNoMsg() { const m = this.settings.rebuyMax; return m > 0 ? `다시 참가는 1인 ${m}번까지예요` : '노리바인 토너먼트라 탈락하면 다시 참가할 수 없어요'; }

  /** 토너먼트 리바이·늦은 참가를 받는 중인지 (정한 레벨이 끝나기 전) */
  reentryOpen() {
    const t = this.tourney;
    return !!(this.isTournament && t && this.phase === 'playing' && !t.result && t.level < (this.settings.reentryLevels || 0));
  }

  /** 지금 적용할 블라인드 */
  blinds() {
    return this.isTournament && this.tourney ? levelBlinds(this.settings, this.tourney.level) : { sb: this.settings.sb, bb: this.settings.bb };
  }

  eligibleForHand() {
    const skip = this.skipsAway();
    return this.seated.filter((p) => {
      if (p.leaving) return false;
      if (p.stack + p.pendingRebuy + (p.pendingAdd || 0) <= 0) return false;
      if (skip && this.isAway(p)) return false; // 일반 게임: 자리 비운 사람은 카드도 블라인드도 없이 건너뜀
      return true;
    });
  }

  /**
   * 방 안에서 로그인했을 때 이 자리를 계정에 묶는다 (손님으로 논 판은 소급하지 않음).
   * 판이 진행 중이면 '다음 판부터', 판 사이면 바로. 반환 { from: 'now' | 'next' }
   */
  bindAccount(pid, user) {
    const p = this.get(pid);
    if (!p || p.isBot) throw new RoomError('이 방의 참가자가 아니에요');
    if (!user) throw new RoomError('다시 로그인해 주세요');
    if (p.userId === user.id || p.pendingUserId === user.id) return { from: p.userId ? 'now' : 'next', already: true };
    if (p.userId) throw new RoomError('이미 다른 계정으로 참가 중이에요');
    if (this.players.some((x) => x.id !== pid && (x.userId === user.id || x.pendingUserId === user.id))) throw new RoomError('이 계정은 이미 이 방에 들어와 있어요');
    const apply = () => {
      p.userId = user.id; p.omokRating = user.stats && user.stats.omok ? user.stats.omok.rating : p.omokRating;
      if (user.isMaster) p.isMaster = true;
      if (isOwnerName(user.username)) p.ownerOk = true;
      this.renameToAccount(p, user.nickname);
      delete p.pendingUserId; delete p.pendingUser;
    };
    if (this.hand && !this.hand.finished && (this.handPlayers || []).includes(pid)) {
      p.pendingUserId = user.id;
      p.pendingUser = { rating: user.stats && user.stats.omok ? user.stats.omok.rating : null, isMaster: !!user.isMaster, ownerOk: isOwnerName(user.username), nickname: user.nickname || null };
      this.touch();
      return { from: 'next' };
    }
    apply();
    this.touch();
    return { from: 'now' };
  }
  applyPendingAccounts() {
    for (const p of this.players) {
      if (!p.pendingUserId) continue;
      p.userId = p.pendingUserId;
      if (p.pendingUser) { if (p.pendingUser.rating != null) p.omokRating = p.pendingUser.rating; if (p.pendingUser.isMaster) p.isMaster = true; if (p.pendingUser.ownerOk) p.ownerOk = true; if (p.pendingUser.nickname) this.renameToAccount(p, p.pendingUser.nickname); }
      delete p.pendingUserId; delete p.pendingUser;
    }
  }
  /** 계정에 묶을 때 그 계정 닉네임으로 (손님일 때 아무렇게나 넣은 이름이 기록·순위에 남지 않게) · 같은 이름이 있으면 '이름 (2)' */
  renameToAccount(p, nick) {
    let base;
    try { base = cleanName(nick); } catch { return; }
    if (!p || p.name === base) return;
    const taken = new Set([...this.players, ...(this.pending || [])].filter((x) => x !== p).map((x) => x.name));
    let cand = base;
    for (let i = 2; taken.has(cand); i++) cand = `${base} (${i})`;
    p.name = cand;
  }

  startHand() {
    if (this.pendingEnd && this.phase === 'playing') { const why = this.pendingEnd; this.pendingEnd = null; this.endGame(null, why); return false; }
    // 방장이 '끝내기'로 정한 마지막 판까지 다 돌았으면: 자동으로 끝내고 정산
    if (this.finalHands && this.phase === 'playing' && this.handNo >= this.finalHands.last) { this.endGame(null, `방장이 정한 마지막 ${this.finalHands.n || FINAL_HANDS}판까지 끝났어요`); return false; }
    this.applyPendingAccounts(); // 방 안에서 로그인한 사람: 이 판부터 기록
    this.applySeatMoves();
    this.showIds = [];   // 판이 끝난 뒤 '내 패 보여주기'(두 장 다)를 누른 사람
    this.showOne = {};   // 한 장만 보여 준 사람: { id: [카드 번호] }
    this.rabbitOn = false; // 누가 '남은 카드 보기'(토끼 사냥)를 눌렀나
    this.bankUse = null;
    this.clearTimer('next');
    this.clearTimer('reveal');
    this.clearTimer('bounty');
    // 정한 게임 시간이 지났으면: 판을 더 돌리지 않고 정산
    if (this.phase === 'playing' && this.endsAt && this.now() >= this.endsAt && !this.isTournament) {
      if (this.hand && !this.hand.finished) return false;
      this.players = this.players.filter((p) => !p.leaving);
      this.endGame(null, `⏰ 정한 시간(${this.settings.sessionMinutes}분)이 끝났어요`);
      this.pushFeed('⏰ 정한 시간이 끝나 게임을 마치고 정산했어요');
      this.touch();
      return false;
    }
    this.reveal = null;
    this.nextHandAt = null;
    // 판과 판 사이: 나간 사람 정리, 리바인 적용
    this.players = this.players.filter((p) => !p.leaving);
    this.kickAway();
    // 판 도중 '관전으로 남기'를 고른 사람: 이제 관전석으로 (칩은 그대로 보관)
    for (const p of this.players) {
      if (p.pendingSpectate) { p.pendingSpectate = false; p.role = 'spectator'; p.seat = null; if (!p.isBot) p.ready = false; }
    }
    for (const p of this.seated) {
      // 다른 방에서 그사이 돈을 넣었으면 오늘 남은 만큼만 (남은 게 없으면 취소 · 리바인 횟수도 돌려줌)
      let dayLeft = this.dailyLeft(p);
      for (const [k, uk, label] of [['pendingRebuy', 'pendingRebuyUses', '리바인'], ['pendingAdd', 'pendingAddUses', '칩 추가']]) {
        if (!(p[k] > 0)) continue;
        if (p[k] > dayLeft) {
          // 실제 돈 토너먼트 리바이는 참가비를 다 낼 수 없으면 취소 (일부만 받지 않음)
          const all = dayLeft <= 0 || (this.isTournament && k === 'pendingRebuy');
          if (all) {
            p.rebuys = Math.max(0, (p.rebuys || 0) - (p[uk] || 1)); p[uk] = 0;
            this.pushFeed(this.isTournament
              ? `${p.name}님 오늘 남은 한도가 참가비(${this.feeWon().toLocaleString()}원)보다 적어서 다시 참가가 취소됐어요 (일반 게임·토너먼트 합쳐${p.ownerOk ? '서 셈해요' : ` 하루 ${wonLimit.allCap().toLocaleString()}원`})`
              : `${p.name}님 오늘 하루 상한${p.ownerOk ? '' : `(${wonLimit.allCap().toLocaleString()}원)`}을 다 써서 ${label}이 취소됐어요`);
          }
          p[k] = all ? 0 : Math.max(0, dayLeft);
        }
        dayLeft -= p[k];
      }
      if (p.pendingRebuy > 0) {
        this.spend(p, p.pendingRebuy);
        p.stack += p.pendingRebuy;
        p.totalBuyIn += p.pendingRebuy;
        this.pushFeed(`${p.name}님 리바인 적용: +${p.pendingRebuy.toLocaleString()}`);
        p.pendingRebuy = 0; p.pendingRebuyUses = 0;
      }
      if (p.pendingAdd > 0) {
        this.spend(p, p.pendingAdd);
        p.stack += p.pendingAdd;
        p.totalBuyIn += p.pendingAdd;
        p.addonTotal = (p.addonTotal || 0) + p.pendingAdd;
        this.pushFeed(`${p.name}님 칩 추가 적용: +${p.pendingAdd.toLocaleString()} (바이인 합계 ${p.totalBuyIn.toLocaleString()})`);
        p.pendingAdd = 0; p.pendingAddUses = 0;
      }
    }
    // 일반 게임: 칩을 다 잃고 리바인 신청도 안 했으면 관전석으로 → 누가 판에 있는지 헷갈리지 않게 (사장님 12/08)
    //  리바인할 수 있으면 관전석에서 '리바인하고 앉기'로 바로 돌아온다 (comeBack) · 연습 테이블·AI 연습은 예전처럼 자리 유지
    if (!this.isTournament && this.settings.game !== 'omok') {
      for (const p of this.seated) {
        if (p.isBot || p.stack > 0 || p.pendingRebuy > 0 || p.pendingAdd > 0) continue;
        const can = this.canRebuy(p) || this.canAddon(p);
        if (can && (this.wallet || this.practice)) continue;
        const s = this.settings;
        p.lastSeat = p.seat; p.autoSpec = true;
        p.role = 'spectator'; p.seat = null; p.ready = false; p.sittingOut = false;
        this.pushFeed(`${p.name}님 칩을 다 잃어 관전으로 옮겼어요${can ? ' · 리바인하면 다시 앉아요' : !s.rebuyEnabled ? '' : (p.rebuys || 0) >= s.rebuyMax ? ` (리바인 ${s.rebuyMax}번 다 씀)` : ' (오늘 한도를 다 씀)'}`);
      }
    }
    if (this.wallet && !this.isTournament) this.practiceChurn();
    for (const p of this.seated) {
      if (!this.isTournament && p.isBot && p.stack === 0) {
        // 상주 플레이어는 저마다 다른 금액으로 다시 앉는다 (연습 테이블: 바이인의 0.6~2.5배)
        p.stack = this.wallet ? botStack(this.settings) : this.settings.startChips;
        p.totalBuyIn += this.settings.startChips;
        this.pushFeed(`${p.name} 칩 충전 +${p.stack.toLocaleString()}`);
      }
    }
    if (this.isTournament && this.tourney) {
      // 탈락자 기록(칩이 0이 된 순서대로), 한 명만 남으면 끝
      const prev = this.hand && this.hand.seats ? this.hand.seats : [];
      const startOf = (id) => { const x = prev.find((q) => q.id === id); return x ? x.startStack : 0; };
      const newly = this.seated.filter((p) => p.stack === 0 && !this.tourney.busted.includes(p.id));
      newly.sort((a, b) => startOf(a.id) - startOf(b.id) || a.seat - b.seat);
      for (const p of newly) this.tourneyOut(p);
      if (this.mtt && this.mtt.groupOf(this)) {
        this.mtt.beforeHand(this); // 여러 테이블: 파이널 테이블로 합치기 · 인원 맞추기
        if (this.tourney.closed) { this.hand = null; this.handPlayers = []; return false; }
      }
      const alive = this.seated.filter((p) => p.stack > 0 && !p.leaving);
      if (alive.length <= 1) {
        if (this.mtt && this.mtt.aliveElsewhere(this) > 0) {
          // 다른 테이블에 아직 사람이 있으면 기다린다 (옮겨 오면 다시 시작)
          this.hand = null; this.handPlayers = []; this.waiting = true; this.touch();
          return false;
        }
        this.finishTournament(alive[0]);
        return false;
      }
      if (this.tourney.pausedAt) {
        // 방장이 잠깐 멈춤: 판을 돌리지 않고 기다린다 (블라인드 시계도 멈춤)
        this.hand = null; this.handPlayers = []; this.waiting = true; this.touch();
        return false;
      }
      const lvl = Math.floor((this.now() - this.tourney.startedAt) / (this.settings.levelMinutes * 60000));
      if (lvl > this.tourney.level) {
        const wasOpen = this.reentryOpen();
        this.tourney.level = Math.min(lvl, levelCount(this.settings) - 1);
        if (wasOpen && !this.reentryOpen()) this.pushFeed('🔒 리바이·늦은 참가가 마감됐어요');
        const b = this.blinds();
        this.pushFeed(`▲ 블라인드 상승! 레벨 ${this.tourney.level + 1} · ${b.sb.toLocaleString()}/${b.bb.toLocaleString()}`);
      }
    }
    let eligible = this.eligibleForHand();
    let carry = null;
    if (this.seotdaCarry && this.settings.game === 'seotda') {
      carry = this.seotdaCarry;
      this.seotdaCarry = null;
      const inCarry = this.seated.filter((p) => carry.ids.includes(p.id) && !p.leaving);
      if (inCarry.length >= 2) eligible = inCarry;
      else {
        // 재경기할 사람이 한 명만 남았으면 이월된 판돈은 그 사람 것
        if (inCarry[0]) { inCarry[0].stack += carry.amount; this.pushFeed(`${inCarry[0].name}님이 이월된 판돈 ${carry.amount.toLocaleString()}을 가져갔어요`); }
        carry = null;
      }
    }
    // 자리에 있는 사람이 아무도 없으면 봇끼리 계속 치지 않는다
    const hasHuman = eligible.some((p) => !p.isBot && !this.isAway(p));
    if (eligible.length < 2 || !hasHuman) {
      this.hand = null;
      this.handPlayers = [];
      this.waiting = true;
      this.scheduleAwayKick();
      this.touch();
      return false;
    }
    this.waiting = false;
    // 일반 게임에서 자리 비움으로 이번 판을 건너뛴 사람: 돌아오면 (홀덤) 빅 블라인드만큼 한 번 낸다
    if (this.skipsAway()) for (const p of this.seated) if (!p.isBot && !p.leaving && !eligible.includes(p) && p.stack > 0 && this.isAway(p)) p.awayMissed = true;
    // 딜러 버튼: 이전 딜러 자리 다음(시계방향)의 참가자
    const seats = eligible.map((p) => p.seat);
    let dealerIndex;
    if (this.dealerSeat === null) dealerIndex = crypto.randomInt(eligible.length);
    else {
      dealerIndex = seats.findIndex((s) => s > this.dealerSeat);
      if (dealerIndex === -1) dealerIndex = 0;
    }
    this.dealerSeat = seats[dealerIndex];
    this.checkBlindVote(); // 동의 안 한 사람이 나갔으면 남은 사람 동의로 이번 판부터
    this.handNo += 1;
    this.handPlayers = eligible.map((p) => p.id);
    bot.observeDeal(this.stats, this.handPlayers);
    const players = eligible.map((p) => ({ id: p.id, stack: p.stack }));
    const postMsgs = []; // 자리 옮김·다시 앉음 블라인드 안내 (판 시작 안내 뒤에)
    if (this.settings.game === 'omok') {
      // 판마다 흑백을 바꾼다 (첫 번째 = 흑)
      const two = players.slice(0, 2);
      if (this.handNo % 2 === 0) two.reverse();
      this.hand = new OmokGame({ players: two, dealerIndex: 0 });
    } else if (this.settings.game === 'seotda') {
      this.hand = SeotdaHand.create({ players, dealerIndex, bb: this.blinds().bb, carry, cards: this.settings.cards, open: this.settings.cards === 3 && this.settings.sdOpen === 'one' });
      if (carry) this.pushFeed(`재경기 · 이월된 판돈 ${carry.amount.toLocaleString()}`);
    } else {
      const b = this.blinds();
      // 판 도중 자리를 옮기거나 다시 앉은 사람: 이번 판에 빅 블라인드만큼 (빅 블라인드 자리면 따로 안 냄 · 스몰 블라인드 자리면 빅 블라인드만큼 채움)
      const posts = this.isTournament ? [] : eligible.filter((p) => p.postBB).map((p) => ({ id: p.id, label: p.postBB === 'move' ? '자리 옮김 블라인드' : '다시 앉음 블라인드' }));
      this.hand = new Hand({ players, dealerIndex, sb: b.sb, bb: b.bb, ante: this.settings.ante === 'bb' ? b.bb : 0, posts });
      if (this.settings.bounty27 && bounty27Ok(this.settings) && !this.isTournament && !this.wallet) this.hand.bounty27 = BOUNTY27_BB; // 판 시작 때 정한 대로 (도중에 설정을 바꾸면 다음 판부터)
      for (const x of posts) {
        const p = this.get(x.id);
        if (p) p.postBB = null;
        const e = this.hand.log.find((l) => l.type === 'blind' && l.id === x.id && l.label === x.label);
        if (p && e) postMsgs.push(`${p.name}님이 ${x.label === '자리 옮김 블라인드' ? '자리를 옮겨서' : '판 도중 다시 앉아서'} 이번 판에 빅 블라인드만큼 냈어요 (${this.hand.seats[this.hand.sbIndex].id === p.id ? `스몰 블라인드에 ${e.amount.toLocaleString()} 더` : e.amount.toLocaleString()})`);
      }
      // 타임뱅크: 판마다 조금씩 다시 찬다 (최대 설정값까지)
      for (const p of eligible) p.bank = Math.min(this.settings.timeBank || 0, (p.bank === undefined ? this.settings.timeBank || 0 : p.bank) + 2);
    }
    this.lastSeenLog = 0;
    this.pushFeed(`${this.handNo}번째 판 시작 · 딜러 ${this.name(eligible[dealerIndex].id)}`);
    for (const m of postMsgs) this.pushFeed(m);
    this.syncStacks();
    this.afterHandChange();
    return true;
  }

  syncStacks() {
    if (!this.hand) return;
    for (const s of this.hand.seats) {
      const p = this.get(s.id);
      if (p) p.stack = s.stack;
    }
  }

  act(id, action) {
    if (!this.hand || this.hand.finished) throw new RoomError('진행 중인 판이 없어요');
    const phaseAct = !!this.hand.phase;
    try {
      if (phaseAct) this.hand.phaseAct(id, action || {}); // 세 장 섯다: 카드 공개 · 두 장 고르기 (모두 동시에)
      else this.hand.act(id, action);
    } catch (e) {
      if (e instanceof IllegalAction) throw new RoomError(e.message);
      throw e;
    }
    const p = this.get(id);
    if (p && this.bankUse && this.bankUse.id === id) {
      p.bank = Math.max(0, (p.bank || 0) - Math.ceil((this.now() - this.bankUse.at) / 1000));
      this.bankUse = null;
    }
    if (p) {
      p.timeouts = 0;
      // 자리 비움이었어도 직접 누르면 바로 자리로 돌아온 것으로
      if (p.sittingOut) { p.sittingOut = false; p.awayReason = null; this.pushFeed(`${p.name}님이 자리로 돌아왔어요${this.backFromAway(p)}`); }
    }
    const seat = this.hand.seatOf(id);
    if (seat && seat.lastAction && !phaseAct) bot.observeAct(this.stats, id, seat.lastAction, this.handNo);
    this.syncStacks();
    this.afterHandChange();
  }

  /** 바로 다이: 내 차례가 아니어도 누르자마자 접는다 (홀덤 · 섯다 베팅 중 · 사장님 12/21) — 지금 차례인 사람의 남은 시간은 그대로 */
  foldNow(id) {
    const h = this.hand;
    if (!h || h.finished) throw new RoomError('진행 중인 판이 없어요');
    if (h.kind === 'omok' || h.phase) throw new RoomError('지금은 다이할 수 없어요');
    if (h.currentId === id) return this.act(id, { type: 'fold', force: true });
    const s = h.seatOf(id);
    if (!s) throw new RoomError('이번 판에 참여하지 않았어요');
    if (s.folded) throw new RoomError('이미 다이했어요');
    if (s.allIn) throw new RoomError('올인해서 다이할 수 없어요');
    const cur = h.currentId;
    const at = h.log.length;
    h.forceFold(id);
    const e = h.log[at];
    if (e && e.type === 'fold' && e.id === id) delete e.forced; // 스스로 다이: '자리 떠남'으로 적지 않음
    const p = this.get(id);
    if (p) p.timeouts = 0;
    bot.observeAct(this.stats, id, 'fold', this.handNo);
    this.syncStacks();
    if (!h.finished && !h.phase && h.currentId === cur) { this.drainHandLog(); this.touch(); return; } // 차례는 그대로: 시계를 새로 재지 않음
    this.afterHandChange();
  }

  afterHandChange() {
    this.clearTimer('turn');
    this.clearTimer('bot');
    this.clearTimer('auto');
    this.turnDeadline = null;
    if (!this.hand) { this.touch(); return; }
    if (this.hand.finished) {
      this.onHandFinished(); // 연출 상태를 먼저 정해야 공개 전 기록(리버·승리)이 새지 않는다
      this.drainHandLog();
    } else if (this.hand.phase) {
      // 모두 동시에 고르는 단계: 10초 (단계가 바뀔 때만 새로 잰다) · 봇은 잠깐 뒤 스스로 고름
      this.drainHandLog();
      const key = this.handNo + ':' + this.hand.phase;
      if (this.phaseKey !== key || !this.phaseDeadline) { this.phaseKey = key; this.phaseDeadline = this.now() + PHASE_MS; }
      this.turnDeadline = this.phaseDeadline;
      this.setTimer('turn', Math.max(0, this.phaseDeadline - this.now()), () => this.onPhaseTimeout());
      if (this.hand.phasePending().some((id) => { const p = this.get(id); return p && (p.isBot || this.isAway(p)); })) {
        this.setTimer('bot', (600 + crypto.randomInt(700)) * this.pace, () => this.botPhase());
      }
    } else {
      this.drainHandLog();
      const ms = this.settings.turnSeconds * 1000;
      if (this.bankUse && this.bankUse.id === this.hand.currentId) {
        // 타임뱅크를 쓰는 중이면 그 시간 그대로
        this.turnDeadline = this.bankUse.until;
        this.setTimer('turn', Math.max(0, this.bankUse.until - this.now()), () => this.onTurnTimeout());
      } else {
        this.bankUse = null;
        this.turnDeadline = this.now() + ms;
        this.setTimer('turn', ms, () => this.onTurnTimeout());
      }
      const cur = this.get(this.hand.currentId);
      if (cur && this.isAway(cur)) {
        const id = cur.id;
        // 홀덤·섯다: 자리 비움이면 기다리지 않고 바로 다이 (체크할 수 있어도 — 자리에 없는 사람이 끝까지 남아 판을 끌지 않게)
        // 오목은 다이가 없으니 예전처럼: 화면이 켜져 있으면 잠깐 기다렸다가 자동으로 한 수
        const omok = this.settings.game === 'omok';
        const wait = omok && cur.connected && cur.sittingOut ? Math.min(AWAY_ACT_MS, ms) : AWAY_FOLD_MS;
        if (wait > AWAY_FOLD_MS) this.turnDeadline = this.now() + wait;
        this.setTimer('auto', wait * this.pace, () => {
          if (!this.hand || this.hand.finished || this.hand.currentId !== id) return;
          if (omok) this.hand.autoAct(id); else this.hand.forceFold(id);
          this.syncStacks();
          this.afterHandChange();
        });
      } else if (cur && cur.isBot) {
        const think = BOT_THINK[0] + crypto.randomInt(BOT_THINK[1] - BOT_THINK[0]);
        this.setTimer('bot', think * this.pace, () => this.botTurn());
      }
    }
    this.touch();
  }

  onPhaseTimeout() {
    const h = this.hand;
    if (!h || h.finished || !h.phase) return;
    h.autoPhase();
    this.phaseDeadline = null;
    this.syncStacks();
    this.afterHandChange();
  }
  /** 봇(과 자리 비운 사람): 공개는 낮은 카드, 두 장은 가장 좋은 조합 */
  botPhase() {
    const h = this.hand;
    if (!h || h.finished || !h.phase) return;
    for (const id of h.phasePending()) {
      const p = this.get(id);
      if (!p || !(p.isBot || this.isAway(p))) continue;
      const seat = h.seatOf(id);
      try {
        if (h.phase === 'open') h.phaseAct(id, { type: 'open', index: SeotdaHand.lowerIndex(seat.hole) });
        else if (h.phase === 'pick') h.phaseAct(id, { type: 'pick', cards: bestPair(seat.hole) });
      } catch (e) { console.error('[bot phase]', e.message); }
      if (!h.phase) break;
    }
    if (!h.phase) this.phaseDeadline = null;
    this.syncStacks();
    this.afterHandChange();
  }

  /** 엔진 로그를 화면용 기록(번호 붙임)으로 옮긴다 */
  drainHandLog() {
    if (!this.hand) return;
    const log = this.hand.log;
    while (this.lastSeenLog < log.length) {
      const e = log[this.lastSeenLog];
      const rv = this.reveal;
      if (rv && !rv.done && ((e.type === 'street' && e.board.length > rv.board) || e.type === 'end')) break;
      this.lastSeenLog++;
      this.logSeq += 1;
      this.feed.push({ seq: this.logSeq, hand: this.handNo, ...e, name: e.id ? this.name(e.id) : undefined, text: this.describe(e) });
    }
    if (this.feed.length > 60) this.feed.splice(0, this.feed.length - 60);
  }

  describe(e) {
    const n = e.id ? this.name(e.id) : '';
    const amt = (v) => Number(v).toLocaleString();
    switch (e.type) {
      case 'blind': return `${n} ${e.label} ${amt(e.amount)}`;
      case 'fold': return e.forced ? `${n} 폴드 (자리 떠남)` : `${n} 폴드`;
      case 'check': return `${n} 체크`;
      case 'call': return `${n} 콜 ${amt(e.amount)}`;
      case 'bet': return `${n} 베팅 ${amt(e.to)}`;
      case 'raise': return `${n} 레이즈 ${amt(e.to)}까지`;
      case 'allin': return `${n} 올인 (${amt(e.to)})`;
      case 'ante': return `${n} BB 앤티 ${amt(e.amount)}`;
      case 'return': return `${n} 받는 사람 없는 ${amt(e.amount)} 돌려받음`;
      case 'street': return e.third ? '세 번째 패를 받았어요' : { 3: '플랍', 4: '턴', 5: '리버' }[e.board.length] + ' 공개';
      case 'place': return `${n} ${e.color === 'b' ? '' : ''} ${String.fromCharCode(65 + e.x)}${e.y + 1}`;
      case 'resign': return `${n} 기권`;
      case 'open': return `${n} 한 장 공개${e.auto ? ' (시간 초과 · 자동)' : ''}`;
      case 'pick': return `${n} 두 장 고름${e.auto ? ' (자동)' : ''}`;
      case 'end': return e.result === 'draw' ? '무승부' : e.result === 'redeal' ? `${e.redeal}! 재경기` : `${e.winners.map((w) => this.name(w)).join(', ')} 승리`;
      default: return '';
    }
  }

  pushFeed(text) {
    this.logSeq += 1;
    this.feed.push({ seq: this.logSeq, hand: this.handNo, type: 'info', text });
    if (this.feed.length > 60) this.feed.splice(0, this.feed.length - 60);
  }

  onTurnTimeout() {
    if (!this.hand || this.hand.finished) return;
    const id = this.hand.currentId;
    const p = this.get(id);
    if (p && !this.hand.kind && !p.isBot && p.connected && !this.isAway(p) && (p.bank || 0) >= 1 && !(this.bankUse && this.bankUse.id === id)) {
      // 턴 시간이 끝나면 타임뱅크를 자동으로 이어서 쓴다
      const ms = p.bank * 1000;
      this.bankUse = { id, at: this.now(), until: this.now() + ms };
      this.turnDeadline = this.bankUse.until;
      this.setTimer('turn', ms, () => this.onTurnTimeout());
      this.pushFeed(`⏳ ${p.name}님 타임뱅크 사용 (+${p.bank}초)`);
      this.touch();
      return;
    }
    if (p && this.bankUse && this.bankUse.id === id) { p.bank = 0; this.bankUse = null; }
    const did = this.hand.autoAct(id);
    if (p) {
      p.timeouts += 1;
      this.pushFeed(`${p.name}님 시간 초과 → ${did === 'place' ? '자동으로 한 수 둠' : `자동 ${did === 'check' ? '체크' : '폴드'}`}`);
      if (p.timeouts >= MAX_TIMEOUTS && !p.sittingOut) {
        p.sittingOut = true;
        p.awayReason = 'timeout';
        p.awaySince = this.now();
        this.pushFeed(`${p.name}님은 자리 비움으로 바뀌었어요 ${this.awayNote(id)}`);
      }
    }
    this.syncStacks();
    this.afterHandChange();
  }

  onHandFinished() {
    const h = this.hand;
    if (this.reveal && this.reveal.handNo === this.handNo) return; // 이미 연출 중
    if (h.result.type === 'showdown') this.payBounty(); // 칩은 바로 옮기고 (연출 중에 나가도 냄) 화면 · 안내는 연출이 끝난 뒤
    if (h.result.type !== 'showdown') { this.reveal = null; this.finishReveal(); return; }

    // 쇼다운 연출 순서 만들기
    const from = h.runoutFrom !== undefined ? h.runoutFrom : h.board.length;
    const allin = !this.hand.kind && from < 5; // 올인 런아웃 연출은 홀덤만
    const order = h.orderFromButton().filter((id) => h.result.hands[id] && this.handShown(id));
    const rv = { handNo: this.handNo, allin, board: from, shown: [], squeeze: false, done: false, stage: allin ? 'allin' : 'showdown' };
    this.reveal = rv;
    const steps = [];
    const P = this.pace;
    if (allin) {
      steps.push([REVEAL.first, () => { rv.shown = order.slice(); }]);
      if (from < 3) steps.push([REVEAL.allinHands, () => { rv.board = 3; }]);
      if (from < 4) steps.push([from < 3 ? REVEAL.flop : REVEAL.allinHands, () => { rv.board = 4; }]);
      steps.push([from < 4 ? REVEAL.turn : REVEAL.allinHands, () => { rv.squeeze = true; }]);
      steps.push([REVEAL.squeeze, () => { rv.squeeze = false; rv.board = 5; }]);
      steps.push([REVEAL.river, () => {}]);
    } else {
      order.forEach((id, i) => steps.push([i === 0 ? REVEAL.first : REVEAL.perHand, () => { rv.shown.push(id); }]));
      steps.push([REVEAL.perHand, () => {}]);
    }
    const run = (i) => {
      if (this.reveal !== rv) return;
      if (i >= steps.length) { this.finishReveal(); return; }
      this.setTimer('reveal', steps[i][0] * P, () => { steps[i][1](); this.drainHandLog(); this.touch(); run(i + 1); });
    };
    run(0);
  }

  /** 연출이 끝나면 결과·칩 이동을 공개하고 다음 판 예약 */
  finishReveal() {
    if (!this.hand) return; // (여러 테이블) 연출 중에 테이블이 닫힘
    if (this.reveal) { this.reveal.done = true; this.reveal.squeeze = false; this.reveal.board = 5; }
    this.drainHandLog();
    this.lastResult = { handNo: this.handNo, ...this.hand.result };
    try { this.recordResult(); } catch (e) { console.error('[record]', e); }
    try { this.pushHistory(); } catch (e) { console.error('[history]', e); }
    if (this.hand.result.redeal) {
      this.seotdaCarry = this.hand.result.carry;
      this.pushFeed(`${this.hand.result.redeal}! 판돈 ${this.seotdaCarry.amount.toLocaleString()}을 걸고 다시 쳐요`);
    }
    this.botEmotes(this.hand.result);
    for (const p of this.seated) {
      if (p.stack === 0 && p.pendingRebuy === 0) {
        this.pushFeed(this.canRebuy(p) ? `${p.name}님 칩 소진 · 리바인할 수 있어요` : `${p.name}님 칩 소진`);
      }
    }
    const rs = (this.settings.resultSeconds || 10) * 1000;
    const delay = (this.hand.kind === 'omok' ? (RESULT_DELAY[this.hand.result.type] || 5000) : this.hand.result.type === 'showdown' ? rs : Math.max(4000, Math.round(rs * 0.6))) * this.pace;
    this.nextHandAt = this.now() + delay;
    this.setTimer('next', delay, () => this.startHand());
    // 봇이 2·7로 모두 폴드시켰으면 잠깐 뒤 스스로 두 장을 보여 주고 받는다
    const bw = this.bountyOffer();
    if (bw && (this.get(bw.id) || {}).isBot) {
      const h = this.hand;
      this.setTimer('bounty', 1200 * this.pace, () => { if (this.hand === h) try { this.showCards(bw.id, 'both'); } catch {} });
    }
    this.touch();
  }

  // ── 27 바운티 ─────────────────────────────────────
  /** 이번 판을 2·7로 혼자 이긴 사람 (무늬 상관없음 · 팟을 나누면 없음 · 사이드 팟이 있으면 메인 팟을 이긴 사람) */
  bountyWinner() {
    const h = this.hand;
    if (!h || !h.bounty27 || h.kind || !h.finished || !h.result || this.phase !== 'playing') return null;
    const main = h.result.type === 'fold' ? h.result.winners : ((h.result.potResults || [])[0] || {}).winners || [];
    if (main.length !== 1) return null;
    const p = this.get(main[0]);
    const hs = h.seatOf(main[0]);
    if (!p || p.leaving || !hs) return null;
    return hs.hole.map((c) => c[0]).sort().join('') === '27' ? main[0] : null;
  }

  /** 누가 얼마씩 내는지: 그 판에 카드를 받은 사람 모두 (폴드했어도) 5BB씩 · 칩이 모자라면 남은 만큼만 · 이미 나간 사람은 빼고 */
  bountyShare(id) {
    const h = this.hand;
    const per = h.bounty27 * h.bb;
    const paid = {};
    let total = 0;
    for (const s of h.seats) {
      const p = s.id === id ? null : this.get(s.id);
      if (!p || p.leaving) continue;
      const n = Math.min(per, Math.max(0, p.stack));
      if (n > 0) { paid[s.id] = n; total += n; }
    }
    return { id, per, total, paid };
  }

  /** 모두 폴드시키고 2·7로 이겼는데 아직 두 장을 안 보여 줬으면: 보여 주면 받을 바운티 (이긴 사람에게만 알려 줌) */
  bountyOffer() {
    const id = this.bountyWinner();
    if (!id || this.hand.result.type !== 'fold' || this.hand.result.bounty || (this.showIds || []).includes(id)) return null;
    const b = this.bountyShare(id);
    return b.total > 0 ? b : null;
  }

  /** 바운티 칩 옮기기 (한 판에 한 번). 팟 손익(result.deltas)은 그대로 두고 result.bounty 에 따로 적는다 */
  payBounty() {
    const id = this.bountyWinner();
    if (!id || this.hand.result.bounty) return null;
    const b = this.bountyShare(id);
    if (!b.total) return null;
    const move = (pid, d) => {
      const p = this.get(pid); const hs = this.hand.seatOf(pid);
      p.stack += d;
      hs.stack = p.stack;
    };
    for (const [pid, n] of Object.entries(b.paid)) move(pid, -n);
    move(id, b.total);
    this.hand.result.bounty = b;
    return b;
  }

  /** 이 판에서 바운티로 늘거나 준 칩 */
  bountyDelta(r, id) {
    const b = r && r.bounty;
    return !b ? 0 : b.id === id ? b.total : -(b.paid[id] || 0);
  }

  bountyText(b) {
    const list = Object.values(b.paid);
    const same = list.every((n) => n === b.per);
    return `🎯 27 바운티! ${this.name(b.id)}님이 2·7로 이겨 ${list.length}명에게서 ${same ? `${b.per.toLocaleString()}씩 ` : ''}모두 ${b.total.toLocaleString()}을 받았어요`;
  }

  /** 전적 기록용 요약을 만들어 onRecord 로 넘긴다 */
  recordResult() {
    const h = this.hand;
    const r = h.result;
    if (this.onHand) { try { this.onHand(h); } catch (e) { console.error('[onHand]', e.message); } }
    const game = h.kind || 'holdem';
    if (game === 'omok') {
      const [a, b] = h.seats.map((s) => this.get(s.id) || { id: s.id });
      const side = (p) => ({ id: p.id, userId: p.userId || null, ai: p.isBot ? this.settings.aiLevel : null });
      const res = r.type === 'draw' ? 'draw' : r.winners.includes(h.seats[0].id) ? 'a' : 'b';
      this.onRecord({ game, a: side(a), b: side(b), result: res });
      return;
    }
    const vol = new Set((h.log || []).filter((e) => e.stage === 'preflop' && ['call', 'bet', 'raise', 'allin'].includes(e.type)).map((e) => e.id));
    for (const id of this.handPlayers) {
      const p = this.get(id);
      if (!p) continue;
      const rs = p.rs || (p.rs = { hands: 0, vpip: 0, won: 0, sd: 0, best: null, bestRank: -1, bigPot: 0 });
      rs.hands += 1;
      if (!r.redeal) { const gs = p.gs || (p.gs = { hands: 0, won: 0 }); gs.hands += 1; if (r.winners.includes(id)) gs.won += 1; } // 친구 순위 승률 (다시 돌린 판은 빼고)
      if (!h.kind && vol.has(id)) rs.vpip += 1;
      if (r.winners.includes(id)) { rs.won += 1; rs.bigPot = Math.max(rs.bigPot, (r.deltas[id] || 0)); }
      else if ((r.deltas[id] || 0) < 0 && (h.log || []).some((e) => e.id === id && ['call', 'bet', 'raise', 'allin'].includes(e.type))) rs.lost = (rs.lost || 0) + 1;
      const hi = r.hands && r.hands[id];
      if (hi && r.type === 'showdown' && this.handShown(id)) {
        rs.sd += 1;
        const rank = typeof hi.rank === 'number' ? hi.rank : hi.category;
        if (typeof rank === 'number' && rank > rs.bestRank) { rs.bestRank = rank; rs.best = hi.name; }
      }
    }
    const players = this.handPlayers.map((id) => {
      const p = this.get(id) || {};
      const hi = r.hands && r.hands[id];
      return { id, userId: p.userId || null, delta: r.deltas[id] || 0, won: r.winners.includes(id), handName: hi ? hi.name : null, handRank: hi ? (typeof hi.rank === 'number' ? hi.rank : hi.category) : null };
    });
    // 12/21 사장님 「다 기록되게」: AI 패를 본 판도 전적에 남김 (예전엔 여기서 빼고 끝냈음)
    this.onRecord({ game, players, pot: h.totalPot, redeal: !!r.redeal, practice: !!this.practice });
  }

  get revealing() { return !!(this.reveal && !this.reveal.done && this.hand && this.hand.finished); }

  /** 토너먼트에서 빠지는 사람(탈락·나감·관전): 순위에 남도록 기록 */
  tourneyOut(p) {
    const t = this.tourney;
    if (!t || t.busted.includes(p.id)) return;
    t.busted.push(p.id);
    t.names = t.names || {};
    t.names[p.id] = p.name;
    const mttOut = this.mtt ? this.mtt.out(this, p) : false;
    // 탈락하면 관전석으로 (사람은 한 테이블이어도 · 여러 테이블이면 봇도: 옮겨 올 사람이 앉게) — 다시 참가는 관전석에서 '다시 참가'로
    //  진행 중인 판에 아직 들어 있는 사람(올인 등)은 판이 끝난 뒤에
    if ((mttOut || !p.isBot) && p.role === 'player' && p.stack + (p.pendingRebuy || 0) <= 0 && !(this.hand && !this.hand.finished && (this.handPlayers || []).includes(p.id))) {
      p.lastSeat = p.seat; p.autoSpec = true;
      p.role = 'spectator'; p.seat = null; p.sittingOut = false;
      if (!p.isBot) p.ready = false;
    }
  }

  /** 토너먼트 잠깐 멈춤 / 다시 시작 (방장) — 진행 중인 판은 끝까지 하고, 그다음 판부터 멈춘다 */
  setPause(hostId, on) {
    const t = this.tourney;
    if (this.phase !== 'playing' || !t) throw new RoomError('토너먼트 중에만 멈출 수 있어요');
    if (this.mtt && this.mtt.groupOf(this)) {
      try { this.mtt.pause(this, hostId, on); } catch (e) { throw new RoomError(e.message); }
      return;
    }
    this.requireHost(hostId);
    this.applyPause(on);
  }

  applyPause(on) {
    const t = this.tourney;
    if (!t || this.phase !== 'playing') return;
    if (on) {
      if (t.pausedAt) return;
      t.pausedAt = this.now();
      this.pushFeed(this.hand && !this.hand.finished ? '❚❚ 이번 판이 끝나면 잠깐 멈춰요 (블라인드 시계도 멈춤)' : '❚❚ 잠깐 멈춤 (블라인드 시계도 멈춤)');
    } else {
      if (!t.pausedAt) return;
      t.startedAt += this.now() - t.pausedAt; // 멈춘 시간만큼 레벨 시계를 미룬다
      t.pausedAt = null;
      this.pushFeed('► 다시 시작!');
      this.maybeStartWaitingHand();
    }
    this.touch();
  }

  // ── 일반 게임 중 블라인드 바꾸기: 방장이 제안 → 자리에 앉은 사람 모두 동의하면 다음 판부터 ──
  proposeBlinds(hostId, sbIn, bbIn) {
    this.requireHost(hostId);
    if (this.phase !== 'playing') throw new RoomError('게임 중에만 블라인드를 바꿀 수 있어요');
    if (this.isTournament) throw new RoomError('토너먼트는 블라인드가 레벨대로 자동으로 올라요');
    if (this.settings.game === 'omok') throw new RoomError('오목은 블라인드가 없어요');
    const sb = Math.floor(Number(sbIn)); const bb = Math.floor(Number(bbIn));
    if (!(sb >= 1 && bb >= sb && bb <= 10000000)) throw new RoomError('블라인드 금액을 확인해 주세요 (스몰 ≤ 빅)');
    if (sb === this.settings.sb && bb === this.settings.bb) throw new RoomError('지금 블라인드와 같아요');
    const voters = this.seated.filter((p) => !p.isBot && !p.leaving).map((p) => p.id);
    const host = this.get(hostId);
    this.blindVote = { sb, bb, by: hostId, byName: host ? host.name : '', at: this.now(), until: this.now() + BLIND_VOTE_MS, voters, yes: [hostId] };
    this.pushFeed(`🗳 ${host ? host.name : '방장'}님이 블라인드 ${sb.toLocaleString()}/${bb.toLocaleString()}로 올리자고 했어요 — 모두 동의하면 다음 판부터`);
    this.setTimer('blindVote', BLIND_VOTE_MS, () => {
      if (!this.blindVote) return;
      this.blindVote = null;
      this.pushFeed('⌛ 블라인드 변경 투표 시간이 지나 그대로 가요');
    });
    this.checkBlindVote();
    this.touch();
  }

  voteBlinds(id, yes) {
    const v = this.blindVote;
    if (!v || this.phase !== 'playing' || this.now() > v.until) throw new RoomError('진행 중인 투표가 없어요');
    if (!v.voters.includes(id)) throw new RoomError('자리에 앉은 사람만 투표할 수 있어요');
    const p = this.get(id);
    if (!yes) {
      this.blindVote = null; this.clearTimer('blindVote');
      this.pushFeed(`✕ ${p ? p.name : '누군가'}님이 반대해서 블라인드는 그대로예요`);
      this.touch();
      return;
    }
    if (!v.yes.includes(id)) v.yes.push(id);
    this.checkBlindVote();
    this.touch();
  }

  /** 방장 취소 · 모두 동의했는지 확인 (투표 중 나간 사람은 빼고 센다) */
  cancelBlindVote(hostId) {
    this.requireHost(hostId);
    if (!this.blindVote) return;
    this.blindVote = null; this.clearTimer('blindVote');
    this.pushFeed('블라인드 변경 제안을 취소했어요');
    this.touch();
  }

  checkBlindVote() {
    const v = this.blindVote;
    if (!v) return;
    const still = v.voters.filter((id) => { const p = this.get(id); return p && p.role === 'player' && !p.leaving; });
    if (!still.every((id) => v.yes.includes(id))) return;
    this.settings.sb = v.sb; this.settings.bb = v.bb;
    this.blindVote = null; this.clearTimer('blindVote');
    this.pushFeed(`✓ 모두 동의! ${this.hand && !this.hand.finished ? '다음 판부터' : '이제부터'} 블라인드 ${v.sb.toLocaleString()}/${v.bb.toLocaleString()}`);
  }

  blindVoteView() {
    const v = this.blindVote;
    if (!v || this.phase !== 'playing' || this.now() > v.until) return null;
    return { sb: v.sb, bb: v.bb, by: v.by, byName: v.byName, until: v.until, voters: v.voters, yes: v.yes };
  }

  /** 토너먼트 끝: 순위 정리 후 대기실로 */
  finishTournament(winner) {
    const t = this.tourney;
    const order = [];
    if (winner) order.push(winner.id);
    if (t.group) {
      t.names = t.names || {};
      for (const x of t.group.out) t.names[x.id] = x.name;
      for (const x of [...t.group.out].reverse()) if (!order.includes(x.id)) order.push(x.id);
    }
    for (const id of [...t.busted].reverse()) if (!order.includes(id)) order.push(id);
    // 리바인 횟수: 그룹의 모든 테이블에 있는 사람 + 도중에 나간 사람 (끝나고 누가 몇 번 리바인했는지 확인용)
    const tables = this.mtt ? this.mtt.tablesFor(this) : [this];
    const rb = {};
    const who = {}; // 토너먼트 기록용: { id: { uid, bot } } — 화면에는 안 보냄
    for (const tb of tables) {
      const lr = (tb.tourney && tb.tourney.leftRebuys) || {};
      for (const id of Object.keys(lr)) rb[id] = lr[id];
      const lu = (tb.tourney && tb.tourney.leftUser) || {};
      for (const id of Object.keys(lu)) who[id] = { uid: lu[id] || null, bot: false };
    }
    for (const tb of tables) for (const p of tb.players) { who[p.id] = { uid: p.userId || null, bot: !!p.isBot }; if (!p.isBot) rb[p.id] = p.rebuys || 0; }
    t.result = { at: this.now(), rebuyOn: !!this.settings.rebuyEnabled, rebuyMax: this.settings.rebuyMax, ranking: order.map((id, i) => ({ id, name: (this.get(id) && this.get(id).name) || (t.names && t.names[id]) || this.name(id), place: i + 1, rebuys: rb[id] || 0 })) };
    try { this.settleTourney(order, who); } catch (e) { console.error('[tourney money]', e.message); } // 실제 돈 토너먼트: 상금 나누기
    if (this.onTourneyEnd) { try { this.onTourneyEnd(t.result, who); } catch (e) { console.error('[tourney end]', e.message); } }
    try { this.onRecord({ game: 'tourney', userIds: this.players.filter((p) => p.userId && order.includes(p.id)).map((p) => p.userId), winnerUserId: winner && winner.userId }); } catch {}
    this.pushFeed(winner ? `${winner.name}님 토너먼트 우승!` : '토너먼트가 끝났어요');
    this.phase = 'lobby';
    this.hand = null;
    this.handPlayers = [];
    this.nextHandAt = null;
    this.waiting = false;
    this.clearTimer('next');
    this.restoreAutoSpec();
    for (const p of this.players) { p.ready = !!p.isBot; if (!p.isBot && !p.connected) this.scheduleLobbyDrop(p.id); }
    this.touch();
  }

  /** 게임이 끝나 대기실로 갈 때: 칩을 다 잃어 저절로 관전석에 갔던 사람을 자리로 돌려놓는다 (다음 게임에 바로 준비할 수 있게)
   *  스스로 관전을 고른 사람 · 나가는 사람 · 연결이 끊긴 사람은 그대로 */
  restoreAutoSpec() {
    for (const p of this.players) {
      if (p.autoSpec && !p.isBot && p.role === 'spectator' && !p.leaving && p.connected && !p.masterPeek) {
        const seat = this.freeSeat(p.lastSeat);
        if (seat !== null) { p.role = 'player'; p.seat = seat; p.ready = false; }
      }
      p.autoSpec = false; p.lastSeat = null;
    }
  }

  /** 실제 돈 토너먼트가 끝났을 때: 모인 참가비(다시 참가 포함)를 정한 비율대로 순위에 나누고(100원 단위 · 남는 돈과 받을 사람이 없는 순위 몫은 1등),
   *  하루 장부(받은 상금만큼 한도가 다시 열림)와 '내 실제 돈 기록'(토너먼트 · 순위)에 적는다. 봇·참가비를 안 낸 사람은 상금 없음 */
  settleTourney(order, who) {
    const m = this.tourneyMain();
    const mt = m.tourney;
    const L = mt && mt.ledger;
    if (!L || mt.ledgerDone || !(this.wonPerChip() > 0)) return;
    mt.ledgerDone = true;
    const entries = Object.values(L).filter((e) => e && e.uid && e.paid > 0);
    if (!entries.length) return;
    const pool = entries.reduce((a, e) => a + e.paid, 0);
    const key = payoutOk(this.settings.payout) ? this.settings.payout : '60/30/10';
    const pct = PAYOUTS[key];
    // 자리 id → 아이디 (나갔다 다시 들어와 id가 바뀐 사람도 장부에 적힌 id로 찾음)
    const byId = {};
    for (const e of entries) for (const id of e.ids || []) byId[id] = e.uid;
    const uidOf = (id) => { const w = who[id]; if (w && w.bot) return null; return (w && w.uid && L[w.uid] ? w.uid : null) || byId[id] || null; };
    const places = []; // 상금 받을 순서 (같은 아이디는 가장 좋은 순위 한 번만)
    const placeOf = {};
    order.forEach((id, i) => { const uid = uidOf(id); if (uid && L[uid] && !placeOf[uid]) { placeOf[uid] = i + 1; places.push(uid); } });
    const prize = {};
    if (!places.length) { for (const e of entries) prize[e.uid] = e.paid; } // 순위를 못 찾으면(이상한 경우) 낸 만큼 그대로
    else {
      let given = 0;
      places.slice(0, pct.length).forEach((uid, i) => { const x = Math.floor((pool * pct[i]) / 100 / 100) * 100; prize[uid] = x; given += x; });
      prize[places[0]] += pool - given;
    }
    const today = this.daily && this.daily.today ? this.daily.today() : null;
    for (const e of entries) {
      const out = prize[e.uid] || 0;
      const dayIn = e.day === today ? e.dayIn : 0;
      const back = Math.min(out, dayIn) + Math.max(0, out - e.paid); // 오늘 낸 참가비까지 + 딴 만큼 (일반 게임 정산과 같은 셈)
      if (back > 0 && this.daily) this.daily.credit(e.uid, back);
      if (this.wonLog) this.wonLog.record(e.uid, { code: m.code, game: this.settings.game || 'holdem', kind: 'tourney', inn: e.paid, out, place: placeOf[e.uid] || 0 });
      e.won = out;
    }
    const t = this.tourney;
    if (t && t.result) {
      for (const r of t.result.ranking) { const uid = uidOf(r.id); if (uid && placeOf[uid] === r.place) { r.paid = L[uid].paid; r.won = L[uid].won || 0; } }
      t.result.money = { fee: this.feeWon(), pool, payout: key, label: payoutLabel(key) };
    }
    const top = places.slice(0, pct.length).filter((u) => prize[u] > 0).map((u) => `${L[u].name} ${prize[u].toLocaleString()}원`);
    this.pushFeed(`💰 상금 ${pool.toLocaleString()}원 · ${top.join(' · ')}`);
  }

  /** 실제 돈 토너먼트가 도중에 끝남(방장이 끝냄 · 방이 사라짐): 참가비는 없던 걸로 — 오늘 낸 만큼 하루 한도로 돌려준다 (상금 · 기록 없음) */
  refundTourney() {
    if (this.tourneyMain() !== this) return; // 여러 테이블의 다른 테이블: 장부는 본 방에 있음
    const t = this.tourney;
    if (!t || !t.ledger || t.result || t.ledgerDone) return;
    t.ledgerDone = true;
    const today = this.daily && this.daily.today ? this.daily.today() : null;
    let n = 0; let sum = 0;
    for (const e of Object.values(t.ledger)) {
      const back = e && e.uid && e.day === today ? e.dayIn || 0 : 0;
      if (back > 0 && this.daily) { this.daily.credit(e.uid, back); n += 1; sum += back; }
    }
    if (n) this.pushFeed(`토너먼트를 끝까지 안 하고 끝내서 참가비는 없던 걸로 해요 · ${n}명이 낸 ${sum.toLocaleString()}원을 오늘 한도로 돌려줬어요`);
  }

  /** 누군가 돌아오거나 리바인해서 판을 시작할 수 있게 됐는지 확인 */
  maybeStartWaitingHand() {
    const el = this.eligibleForHand();
    if (this.phase === 'playing' && this.waiting && el.length >= 2 && el.some((p) => !p.isBot && !this.isAway(p))) {
      this.nextHandAt = this.now() + 2000;
      this.setTimer('next', 2000, () => this.startHand());
    } else if (this.waiting) this.scheduleAwayKick();
  }

  // ── 실제 돈 상한 ──
  /** 칩 1개가 몇 원인지 (원 방 = 1, 게임머니 방은 정산 환산을 적어도 0 = 상한 없음 · 12/12) */
  wonPerChip() {
    if (this.wallet || this.practice) return 0;
    return wonRateOf(this.settings);
  }
  /** 토너먼트 돈 장부가 있는 방: 여러 테이블이면 본 방, 아니면 이 방 */
  tourneyMain() { return (this.mtt && this.mtt.mainOf(this)) || this; }
  /** 실제 돈 토너먼트 참가비 (원) — 시작 칩 1번어치 */
  feeWon() { return Math.round(this.settings.startChips * this.wonPerChip()); }
  /** 실제 돈 토너먼트 지금까지 모인 상금 (원) = 낸 참가비(다시 참가 포함) 합계 */
  potWon() {
    const t = this.tourneyMain().tourney;
    return t && t.ledger ? Object.values(t.ledger).reduce((a, e) => a + ((e && e.paid) || 0), 0) : 0;
  }
  /** 실제 돈 토너먼트: 오늘 남은 한도가 참가비보다 적을 때 안내 */
  feeMsg(p) {
    const left = Math.max(0, Math.floor(Math.min(this.capLeft(p), this.dailyLeft(p)) * this.wonPerChip()));
    return `오늘 남은 한도(${left.toLocaleString()}원)가 참가비(${this.feeWon().toLocaleString()}원)보다 적어서 참가할 수 없어요 · 하루 한도는 일반 게임과 토너먼트를 합쳐 ${this.dayCap(p).toLocaleString()}원 (내일 0시에 새로 시작 · 관전은 돼요)${this.shareNote(p)}`;
  }
  /** 상한까지 더 넣을 수 있는 칩 (상한 없는 방은 Infinity) */
  capLeft(p) {
    const r = this.wonPerChip();
    if (!r || !p || p.isBot) return Infinity;
    const pend = (p.pendingRebuy || 0) + (p.pendingAdd || 0);
    const used = (p.totalBuyIn || 0) + pend;
    // 로그인한 사람은 하루 한도(모든 방 합계 5만)만 본다 — 하루 안에선 방 상한과 같고, 날이 바뀌면 같은 방에서도 새 하루 한도로 이어서 할 수 있게
    //  (방 합계를 날짜 없이 세면, 어제부터 열린 방에선 오늘 한도가 남아도 리바인이 안 됐음 · 사장님 12/08)
    const roomLeft = this.dailyOn(p) ? Infinity : Math.floor(wonLimit.allCap() / r + 1e-9) - used;
    return Math.max(0, Math.min(roomLeft, this.dailyLeft(p) - pend));
  }
  /** 이 사람은 하루 장부로 한도를 세나 (로그인 + 장부 있음) */
  dailyOn(p) { return !!(p && !p.isBot && p.userId && this.daily && this.wonPerChip() > 0); }
  /** 칩이 떨어졌는데 리바인을 못 하는 이유 (화면 안내용) */
  rebuyWhy(p) {
    const s = this.settings;
    if (!p || p.role !== 'player' || this.isTournament || this.canRebuy(p)) return null;
    if (!s.rebuyEnabled) return '이 방은 방장이 리바인을 꺼 뒀어요 (방장이 설정에서 켤 수 있어요)';
    if ((p.rebuys || 0) >= s.rebuyMax) return `리바인 ${s.rebuyMax}번을 다 썼어요`;
    if (this.capLeft(p) <= 0) return this.capMsg(p);
    return null;
  }
  /** 오늘 이 아이디가 더 넣을 수 있는 칩 (하루 5만 원 · 모든 방 합산 · 비회원·상한 없는 방은 Infinity) */
  dailyLeft(p) {
    const r = this.wonPerChip();
    if (!r || !p || p.isBot || !p.userId || !this.daily) return Infinity;
    return Math.max(0, Math.floor((this.dayCap(p) - this.dayUsedOf(p)) / r + 1e-9));
  }
  /** 이 사람의 하루 한도 (원) — 사장님 아이디는 사장님이 정한 자기 한도 · 다른 사람은 모두 한도 (12/14) */
  dayCap(p) { return wonLimit.capFor(!!(p && p.ownerOk)); }
  /** 오늘 이 아이디가 쓴 한도 (원, 순손실) — 같은 기기(폰 · 컴퓨터의 같은 브라우저)에서 실제 돈 방에 돈을 넣은 다른 아이디와 합쳐서 (사장님 12/12 · 12/13 IP → 기기) */
  dayUsedOf(p) {
    if (!this.daily || !p || !p.userId) return 0;
    return this.daily.groupUsed ? this.daily.groupUsed(p.userId, p.dev) : this.daily.used(p.userId);
  }
  /** 같은 기기의 다른 아이디와 하루 한도를 같이 쓰고 있나 */
  dayShared(p) { return !!(this.daily && this.daily.mates && p && p.userId && this.daily.mates(p.userId, p.dev).length > 1); }
  /** 한도 안내 끝에 붙이는 말 (묶인 아이디가 있을 때만) */
  shareNote(p) { return this.dayShared(p) ? ' · 같은 폰(컴퓨터)에서 실제 돈 방을 친 다른 아이디와 합쳐서 셈해요' : ''; }
  /** 실제로 넣은 돈을 하루 장부에 적는다 (적용될 때만) · 테이블에 걸린 칩(riskIn)과 그중 오늘 넣은 칩(riskDayIn)도 기억 */
  spend(p, chips) {
    const r = this.wonPerChip();
    if (!(r && p && !p.isBot && p.userId && this.daily && chips > 0)) return;
    const d = this.daily.today ? this.daily.today() : null;
    if (p.riskIn == null) p.riskIn = 0;
    if (p.riskDay !== d) { p.riskDay = d; p.riskDayIn = 0; }
    p.riskIn += chips;
    p.riskDayIn = (p.riskDayIn || 0) + chips;
    if (this.isTournament) {
      // 실제 돈 토너먼트: 누가 참가비를 얼마 냈는지 본 방 장부에 (여러 테이블이어도 한 곳 · 아이디별) → 끝나면 상금을 나누고, 도중에 끝나면 돌려줌
      const mt = this.tourneyMain().tourney;
      if (mt) {
        const L = mt.ledger || (mt.ledger = {});
        const won = chips * r;
        const e = L[p.userId] || (L[p.userId] = { uid: p.userId, name: p.name, ids: [], paid: 0, day: d, dayIn: 0 });
        if (e.day !== d) { e.day = d; e.dayIn = 0; }
        e.paid += won; e.dayIn += won; e.name = p.name;
        if (!e.ids.includes(p.id)) e.ids.push(p.id);
      }
    }
    // 장부는 맨 마지막에 적는다: 테이블·토너먼트 기록(riskDayIn · ledger)이 먼저 늘어 있어야 '장부 바로잡기'가 방금 넣은 돈을 지우지 않음
    if (this.daily.link) this.daily.link(p.userId, p.dev); // 오늘 이 기기에서 돈을 넣은 아이디로 적음 → 같은 기기의 다른 아이디와 한도를 같이 씀
    this.daily.add(p.userId, chips * r);
  }
  /** 칩을 가지고 테이블을 떠날 때(나가기 · 게임 끝): 하루 장부에 돌려 적는다 → 하루 한도는 '순손실 5만 원'
   *  · 오늘 넣은 돈까지는 그대로 돌려 적고, 넣은 돈보다 많이 가져가면 딴 만큼도 돌려 적음(마이너스 가능)
   *  · 어제 넣은 칩을 오늘 가지고 나가는 건 오늘 장부에 안 적음(어제 장부에 이미 적혔으므로) — 딴 만큼만 적음 */
  cashOut(p, chips) {
    const r = this.wonPerChip();
    if (!(r && p && !p.isBot && p.userId && this.daily) || this.isTournament) return;
    const inn = p.riskIn != null ? p.riskIn : (p.totalBuyIn || 0); // 배포 전부터 앉아 있던 사람은 바이인 기준
    const today = this.daily.today ? this.daily.today() : null;
    const dayIn = p.riskDay === today ? (p.riskDayIn || 0) : 0;
    const out = Math.max(0, chips || 0);
    const back = Math.min(out, dayIn) + Math.max(0, out - inn);
    if (back > 0) this.daily.credit(p.userId, back * r);
    if (this.wonLog && (inn > 0 || out > 0)) this.wonLog.record(p.userId, { code: this.code, game: this.settings.game || 'holdem', inn: inn * r, out: out * r }); // 내 기록: 넣은 돈 · 가지고 나간 돈
    p.riskIn = 0; p.riskDayIn = 0;
  }
  /** 방이 사라질 때(오래 비어 있음 · 운영자가 닫음): 아직 앉아 있던 사람의 칩을 가지고 나간 것으로 돌려 적는다 */
  cashOutAll() {
    if (this.phase === 'playing' && this.isTournament) { this.refundTourney(); return; } // 끝나기 전에 방이 사라진 실제 돈 토너먼트: 참가비는 없던 걸로
    if (this.phase !== 'playing' || this.isTournament || this.settings.game === 'omok') return;
    try { this.reportCash(this.computeSettlement('모두 나가서 방이 닫혔어요')); } catch (e) { console.error('[cash end]', e.message); } // '게임 끝내기'를 안 눌러도 친구 기록엔 남게
    for (const p of this.players) if (!p.isBot && ((p.riskIn || 0) > 0 || (p.riskIn == null && (p.totalBuyIn || 0) > 0))) this.cashOut(p, p.stack);
  }
  /** 이 아이디가 이 방에 칩을 들고 앉아 있나 (하루 한도 방만) → { code, chips } */
  seatedChips(userId) {
    if (!userId || !(this.wonPerChip() > 0) || this.phase !== 'playing' || this.isTournament) return null;
    const p = this.players.find((x) => !x.isBot && !x.leaving && x.userId === userId);
    if (!p || !((p.riskIn || 0) > 0 || (p.totalBuyIn || 0) > 0)) return null;
    const inn = p.riskIn != null ? p.riskIn : (p.totalBuyIn || 0);
    return { code: this.code, game: this.settings.game || 'holdem', chips: Math.max(0, p.stack || 0), won: Math.round(Math.max(0, p.stack || 0) * this.wonPerChip()), in: Math.round(inn * this.wonPerChip()) };
  }
  capMsg(p) {
    if (p && this.dailyLeft(p) - (p.pendingRebuy || 0) - (p.pendingAdd || 0) <= 0) return `오늘은 이 아이디로 ${this.dayCap(p).toLocaleString()}원까지만 잃을 수 있어요 (모든 방 합계 · 딴 칩을 가지고 나가면 그날은 그만큼 다시 열려요 · 내일 0시에 새로 시작)${this.shareNote(p)}`;
    return `한 사람당 최대 ${wonLimit.allCap().toLocaleString()}원까지만 넣을 수 있어요 (시작 금액 + 리바인 + 칩 추가)`;
  }
  /** 하루 상한이 걸리는 방(친구 방 일반 게임 전부)은 로그인한 사람만 앉는다 — 손님은 하루 상한에 안 걸리므로 */
  needLogin() { return this.wonPerChip() > 0; }
  loginMsg() { return `실제 돈 방은 로그인해야 앉을 수 있어요 (하루 ${wonLimit.allCap().toLocaleString()}원 한도 때문에) · 로그인하면 바로 앉을 수 있어요 (손님은 관전만)`; }
  /** 화면에 보여 줄 실제 돈 한도 (원) — 상한 없는 방이면 null */
  wonInfo(p) {
    const r = this.wonPerChip();
    if (!r || !p || p.isBot) return null;
    const pend = (p.pendingRebuy || 0) + (p.pendingAdd || 0);
    const roomUsed = Math.round(((p.totalBuyIn || 0) + pend) * r);
    const cap = wonLimit.allCap(); const dcap = this.dayCap(p);
    const out = { roomCap: cap, roomUsed, roomLeft: Math.max(0, cap - roomUsed), dailyCap: dcap, login: !!p.userId };
    if (p.userId) {
      const dayUsed = Math.round(this.dayUsedOf(p) + pend * r);
      Object.assign(out, { dayUsed, dayLeft: Math.max(0, dcap - dayUsed), shared: this.dayShared(p) }); // dayUsed 는 순손실이라 딴 돈을 가지고 나가면 마이너스도 됨 (그날만 · 0시에 0으로)
      if (this.dailyOn(p)) Object.assign(out, { roomCap: null, roomLeft: out.dayLeft }); // 로그인한 사람은 하루 한도만 (방 따로 상한 없음)
    }
    return out;
  }
  /** 이 사람이 들고 앉을 칩: 시작 칩 · 오늘 남은 한도가 더 적으면 남은 만큼 (빅 블라인드보다 적으면 0 = 못 앉음) · 토너먼트는 시작 칩 그대로 */
  buyInFor(p) {
    const s = this.settings;
    // 실제 돈 토너먼트: 참가비(시작 칩)를 다 낼 수 있어야 참가 (일부만 내고 참가 없음) · 일반 게임·토너먼트 합쳐 하루 5만 원
    if (this.isTournament) return p && !p.isBot && this.wonPerChip() > 0 && this.dailyLeft(p) < s.startChips ? 0 : s.startChips;
    if (!p || p.isBot) return s.startChips;
    const left = Math.min(s.startChips, this.dailyLeft(p), p.buyWant > 0 ? p.buyWant : Infinity); // 직접 고른 금액이 있으면 그만큼만
    return left >= Math.max(1, s.bb || 1) ? left : 0;
  }
  /** 들고 앉을 금액을 고를 수 있는 방: 하루 한도가 걸리는 친구 방 일반 게임 */
  canPickBuy(p) { return !!p && !p.isBot && !this.isTournament && this.settings.game !== 'omok' && this.wonPerChip() > 0; }
  /** 들고 앉을 칩 고르기 (사장님 12/08: 남은 한도로 앉을 때도 금액을 조정) · 빅 블라인드 ~ 시작 칩 · 이미 넣고 하는 중이면 리바인으로 */
  setBuyIn(id, chips) {
    const p = this.get(id);
    if (!p) throw new RoomError('참가자를 찾을 수 없어요');
    if (!this.canPickBuy(p)) throw new RoomError('이 방은 들고 앉을 금액을 고를 수 없어요');
    if (this.phase === 'playing' && (p.totalBuyIn || 0) > 0) throw new RoomError('이미 게임 중이에요 · 칩이 모자라면 리바인·칩 추가로 넣어 주세요');
    const s = this.settings;
    const lo = Math.max(1, s.bb || 1);
    const n = Math.floor(Number(chips));
    if (!Number.isFinite(n) || n < lo) throw new RoomError(`빅 블라인드(${lo.toLocaleString()}) 이상으로 골라 주세요`);
    p.buyWant = n >= s.startChips ? null : n;
    this.touch();
    return { buyIn: this.buyInFor(p) };
  }
  /** 화면용: 들고 앉을 금액 고르기 범위 */
  buyPickView(p) {
    if (!this.canPickBuy(p)) return null;
    const s = this.settings;
    const lo = Math.max(1, s.bb || 1);
    const max = Math.min(s.startChips, this.dailyLeft(p));
    return { min: lo, max: max >= lo ? max : 0, want: p.buyWant > 0 ? p.buyWant : null, now: this.buyInFor(p), start: s.startChips, open: this.phase !== 'playing' || !((p.totalBuyIn || 0) > 0), unit: s.money === 'won' ? '원' : '칩' };
  }
  dailyMsg(p) { return `오늘은 이 아이디로 잃을 수 있는 돈(하루 ${this.dayCap(p).toLocaleString()}원)을 다 써서 앉을 수 없어요 · 다른 방에서 칩을 가지고 나가면 그만큼 열려요 · 내일 0시에 새로 시작 (관전은 돼요)${this.shareNote(p)}`; }

  // ── 리바인 ──────────────────────────────────────────
  canRebuy(p) {
    const s = this.settings;
    if (!s.rebuyEnabled || this.phase !== 'playing' || p.role !== 'player') return false;
    if (p.rebuys >= s.rebuyMax || p.pendingRebuy > 0) return false;
    if (this.wonPending(p)) return false; // 실제 돈 방: 신청한 칩이 들어가기 전에는 더 못 삼 (한 번에 2만 원까지)
    if (this.capLeft(p) <= 0) return false;
    if (this.revealing && (this.handPlayers || []).includes(p.id)) return false; // 결과 공개 전에는 이번 판 사람의 칩 상태를 드러내지 않는다 (관전석에서 돌아오는 사람은 괜찮음)
    // 토너먼트 리바이: 다 잃었을 때만 · 실제 돈이면 오늘 남은 한도가 참가비 이상일 때만
    if (this.isTournament) return this.reentryOpen() && this.effectiveStack(p) === 0 && !(this.wonPerChip() > 0 && this.capLeft(p) < s.rebuyAmount);
    return this.effectiveStack(p) < s.startChips / 2; // 시작 칩의 절반 미만(0 포함)일 때
  }

  /** 진행 중인 판에 걸어 둔 칩은 아직 잃은 게 아니므로 더해서 본다 */
  effectiveStack(p) {
    const hs = this.hand && !this.hand.finished ? this.hand.seatOf(p.id) : null;
    return p.stack + (hs ? hs.contributed + (hs.ante || 0) : 0);
  }

  rebuy(id, amount) {
    const p = this.get(id);
    if (!p) throw new RoomError('참가자를 찾을 수 없어요');
    if (!this.settings.rebuyEnabled) throw new RoomError('이 방은 리바인이 꺼져 있어요');
    if (p.rebuys >= this.settings.rebuyMax) throw new RoomError(`리바인은 최대 ${this.settings.rebuyMax}번까지예요`);
    if (p.pendingRebuy > 0) throw new RoomError('이미 신청했어요. 다음 판부터 적용돼요');
    if (this.wonPending(p)) throw new RoomError(WON_ONE_MSG);
    if (this.capLeft(p) <= 0) throw new RoomError(this.capMsg(p));
    if (this.isTournament && this.wonPerChip() > 0 && this.capLeft(p) < this.settings.rebuyAmount) throw new RoomError(this.feeMsg(p));
    if (!this.canRebuy(p)) throw new RoomError(this.isTournament ? '리바이는 칩을 다 잃었을 때, 리바이 마감 전까지만 할 수 있어요' : '칩이 시작 칩의 절반보다 적을 때만 리바인할 수 있어요');
    if (this.tourney) {
      this.tourney.busted = this.tourney.busted.filter((x) => x !== p.id);
      const g = this.mtt && this.mtt.groupOf(this);
      if (g) g.out = g.out.filter((x) => x.id !== p.id); // 여러 테이블: 탈락 순서에서도 빼 줌
    }
    const s = this.settings;
    const want = Math.round(Number(amount));
    // 일반 친구 방: 남은 리바인 횟수만큼 한 번에 몰아서 살 수 있다 (리바인 1번 = 리바인 금액(각자 정하기 방은 최대 금액)까지)
    //  최소는 리바인 금액(각자 정하기 방은 최소 금액) · 범위 밖·이상한 값이면 기본 금액 1번
    //  실제 돈 방은 1번에 1원~2만 원까지만 (몰아 사기 없음) · 한 사람 합계 5만 원 상한에 걸리면 남은 만큼만
    const multi = !this.isTournament && !this.wallet && !this.practice && s.money !== 'won';
    const per = this.addonLimit();
    const lo = s.rebuyFlex ? s.rebuyLo : s.rebuyAmount;
    const hi = multi ? per * this.addonLeftFor(p) : s.rebuyFlex && !this.isTournament ? s.rebuyHi : s.rebuyAmount;
    const amt = Math.min(this.capLeft(p), (multi || (s.rebuyFlex && !this.isTournament)) && Number.isFinite(want) && want >= lo && want <= hi ? want : s.rebuyAmount);
    const uses = multi ? Math.max(1, Math.ceil(amt / per)) : 1;
    p.rebuys += uses;
    p.pendingRebuy = amt;
    p.pendingRebuyUses = uses;
    p.sittingOut = false;
    this.backFromAway(p);
    this.pushFeed(`${p.name}님 리바인 ${p.pendingRebuy.toLocaleString()} 신청 (${uses > 1 ? `${uses}번 묶음 · ` : ''}${p.rebuys}/${s.rebuyMax}) · 다음 판부터 적용`);
    this.maybeStartWaitingHand();
    this.touch();
  }

  /** 칩을 다 잃어 관전석으로 간 사람이 다시 앉을 수 있나 (화면 안내용)
   *  일반 게임(실제 돈·게임머니 친구 방): 리바인하고 앉기 · 토너먼트: 다시 참가(참가비 = 시작 칩 1번어치)
   *  돌려줌 null(해당 없음) | { kind: 'rebuy' | 'reenter', left(남은 횟수 · 무제한이면 null), fee(원 · 토너먼트), chips, why(못 하는 이유) } */
  comeBackInfo(p) {
    if (!p || p.isBot || p.role !== 'spectator' || p.masterPeek || p.leaving || this.phase !== 'playing' || this.settings.game === 'omok') return null;
    const s = this.settings;
    const left = s.rebuyMax >= 99 ? null : Math.max(0, s.rebuyMax - (p.rebuys || 0));
    if (this.isTournament) {
      const t = this.tourney;
      if (!t || t.result || t.closed || !this.reentryOpen()) return null;
      if (!(t.busted.includes(p.id) || (p.totalBuyIn || 0) > 0)) return null; // 처음부터 관전하던 사람은 자리를 눌러 '늦은 참가'로
      const info = { kind: 'reenter', fee: this.wonPerChip() > 0 ? this.feeWon() : 0, chips: s.startChips, left };
      if ((p.rebuys || 0) >= s.rebuyMax) info.why = this.reenterNoMsg();
      else if (!p.userId && this.needLogin()) info.why = this.loginMsg();
      else if (this.capLeft(p) < s.startChips) info.why = this.feeMsg(p);
      return info;
    }
    if (this.wallet || this.practice || !((p.totalBuyIn || 0) > 0) || p.stack > 0) return null;
    const info = { kind: 'rebuy', left };
    if (!s.rebuyEnabled) info.why = '이 방은 방장이 리바인을 꺼 뒀어요';
    else if ((p.rebuys || 0) >= s.rebuyMax) info.why = `리바인 ${s.rebuyMax}번을 다 썼어요`;
    else if (this.capLeft(p) <= 0) info.why = this.capMsg(p);
    return info;
  }

  /** 관전석에서 바로 다시 앉기 (칩을 다 잃어 관전으로 간 사람) — 이미 함께하던 사람이라 방장 승인은 필요 없음
   *  일반 게임: 자리 + 리바인 신청(다음 판부터 칩) · 토너먼트: 자리 + 다시 참가(참가비를 내고 칩을 바로 받음)
   *  여러 테이블 토너먼트에서 이 테이블에 자리가 없으면 자리가 빈 다른 테이블로 → { movedTo, tableNo } */
  comeBack(id, amount, seat) {
    const p = this.get(id);
    if (!p) throw new RoomError('참가자를 찾을 수 없어요');
    const info = this.comeBackInfo(p);
    if (!info) throw new RoomError(p.role === 'player' ? '이미 자리에 앉아 있어요' : '지금은 다시 앉을 수 없어요');
    if (info.why) throw new RoomError(info.why);
    const want = seat !== undefined && seat !== null && seat !== '' ? seat : p.lastSeat;
    const prev = { autoSpec: p.autoSpec, lastSeat: p.lastSeat };
    if (!this.takeSeat(p, want)) {
      if (info.kind === 'reenter' && this.seatWhy === '빈 자리가 없어요' && this.mtt && this.mtt.groupOf(this)) {
        const t = this.mtt.placeLate(this, p);
        if (t) {
          this.tourney.busted = this.tourney.busted.filter((x) => x !== p.id);
          this.pushFeed(`${p.name}님 다시 참가 → 테이블 ${t.tourney.tableNo}`);
          this.touch();
          return { movedTo: t.code, tableNo: t.tourney.tableNo };
        }
      }
      throw new RoomError(this.seatWhy || '빈 자리가 없어요');
    }
    p.seatRequest = false;
    if (info.kind === 'reenter') {
      this.maybeStartWaitingHand();
      this.touch();
      return { seat: p.seat };
    }
    p.sittingOut = false;
    try { this.rebuy(p.id, amount); } catch (e) {
      p.role = 'spectator'; p.seat = null; p.autoSpec = prev.autoSpec; p.lastSeat = prev.lastSeat;
      throw e;
    }
    return { seat: p.seat };
  }

  // ── 칩 추가: 리바인 횟수 안에서 (칩이 남아 있어도 언제든) ──
  // 리바인 1번 = 리바인 금액만큼. 남은 횟수가 되면 한 번에 여러 번치를 묶어서 추가할 수 있다
  // (예: 리바인 금액 1만 · 3번 남음 → 한 번에 최대 3만 · 2만 추가 = 리바인 2번 사용). 대기 중에 더 신청하면 금액이 합쳐진다
  addonLimit() { const s = this.settings; return s.rebuyFlex ? s.rebuyHi : s.rebuyAmount; }
  /** 실제 돈 방에서 아직 안 들어간 리바인·추가 신청이 있나 — 있으면 더 못 삼 (대기 신청을 쌓아 한 번에 2만 원 넘게 넣는 것 막기) */
  wonPending(p) { return this.settings.money === 'won' && !!p && ((p.pendingRebuy || 0) + (p.pendingAdd || 0)) > 0; }
  addonLeftFor(p) { return Math.max(0, this.settings.rebuyMax - (p.rebuys || 0)); }
  canAddon(p) {
    const s = this.settings;
    if (!s.rebuyEnabled || this.phase !== 'playing' || this.isTournament || this.wallet || this.practice || s.game === 'omok') return false;
    if (!p || p.isBot || p.role !== 'player' || p.leaving) return false;
    if (this.addonLeftFor(p) <= 0) return false;
    if (this.wonPending(p)) return false;
    if (this.capLeft(p) <= 0) return false;
    if (this.revealing) return false;
    return this.effectiveStack(p) + (p.pendingRebuy || 0) + (p.pendingAdd || 0) > 0; // 다 잃었으면 리바인 버튼으로 (리바인 신청 뒤에는 더 추가 가능)
  }
  addon(id, amount) {
    const p = this.get(id);
    if (!p) throw new RoomError('참가자를 찾을 수 없어요');
    const s = this.settings;
    if (!s.rebuyEnabled) throw new RoomError('이 방은 리바인이 꺼져 있어서 칩을 추가할 수 없어요 (방장이 설정에서 켤 수 있어요)');
    if ((p.rebuys || 0) >= s.rebuyMax) throw new RoomError(`리바인 ${s.rebuyMax}번을 다 써서 더 추가할 수 없어요`);
    if (this.wonPending(p)) throw new RoomError(WON_ONE_MSG);
    if (this.capLeft(p) <= 0) throw new RoomError(this.capMsg(p));
    if (!this.canAddon(p)) throw new RoomError(p.role !== 'player' ? '자리에 앉아 있어야 칩을 추가할 수 있어요' : this.effectiveStack(p) <= 0 ? '칩을 다 잃었을 때는 리바인 버튼으로 사요' : '지금은 칩을 추가할 수 없어요');
    const lim = this.addonLimit();
    const lo = s.rebuyFlex ? Math.min(s.rebuyLo, lim) : 1;
    const want = Math.floor(Number(amount));
    if (!Number.isFinite(want) || want < 1) throw new RoomError('추가할 칩을 골라 주세요');
    const left = this.addonLeftFor(p);
    const cap = this.capLeft(p);
    if (want > cap) throw new RoomError(`${this.capMsg(p)} · 지금은 ${cap.toLocaleString()}까지 추가할 수 있어요`);
    if (s.money === 'won' && want > lim) throw new RoomError(`실제 돈 방은 한 번에 ${lim.toLocaleString()}원까지 추가할 수 있어요`);
    if (want > lim * left) throw new RoomError(`남은 리바인 ${left}번으로 ${(lim * left).toLocaleString()}까지 추가할 수 있어요`);
    if (want < lo) throw new RoomError(`${lo.toLocaleString()} 이상 추가해 주세요`);
    const uses = Math.max(1, Math.ceil(want / lim)); // 리바인 금액 몇 번치인지
    p.rebuys = (p.rebuys || 0) + uses;
    p.pendingAdd = (p.pendingAdd || 0) + want;
    p.pendingAddUses = (p.pendingAddUses || 0) + uses;
    p.sittingOut = false;
    this.backFromAway(p);
    const running = this.hand && !this.hand.finished;
    this.pushFeed(`${p.name}님 칩 추가 ${want.toLocaleString()} 신청 (리바인 ${uses}번 사용 · ${p.rebuys}/${s.rebuyMax})${p.pendingAdd > want ? ` · 대기 합계 ${p.pendingAdd.toLocaleString()}` : ''}${running ? ' · 다음 판부터 적용' : ''}`);
    this.maybeStartWaitingHand();
    this.touch();
    return { pending: p.pendingAdd };
  }

  /** 친구 방 일반 게임: 자리 비움·연결 끊김이 AWAY_KICK_MS 넘게 이어진 사람은 방에서 내보낸다 (칩·리바인 기록은 남아서 돌아오면 이어받음) */
  kickAway() {
    if (this.phase !== 'playing' || this.isTournament || this.wallet || this.practice || this.settings.game === 'omok') return;
    const t = this.now();
    for (const p of this.seated.slice()) {
      if (p.isBot) continue;
      if (!p.sittingOut) p.awaySince = null;
      else if (!p.awaySince) p.awaySince = t;
      const since = p.sittingOut ? p.awaySince : !p.connected ? p.disconnectedAt : null;
      if (!since || t - since < AWAY_KICK_MS) continue;
      const msg = `자리를 ${Math.round(AWAY_KICK_MS / 60000)}분 넘게 비워서 방에서 나왔어요 (다시 들어오면 칩·리바인은 그대로예요)`;
      this.leftNote = { ...(this.leftNote || {}), [p.id]: msg };
      this.leave(p.id, `자리를 ${Math.round(AWAY_KICK_MS / 60000)}분 넘게 비워 방에서 나갔어요`);
    }
  }

  /** 판을 못 열고 기다리는 동안(사람이 모자람)에도 자리를 오래 비운 사람은 내보낸다 — 판이 끝날 때만 살피면 기다리는 방에선 못 내보냄 */
  scheduleAwayKick() {
    if (this.phase !== 'playing' || this.isTournament || this.wallet || this.practice || this.settings.game === 'omok') return;
    const here = this.seated.some((p) => !p.isBot && p.connected && !p.sittingOut); // 모두 끊긴 상태(서버 재시작 등)에서는 아무도 안 내보냄
    const gone = this.seated.some((p) => !p.isBot && (p.sittingOut || !p.connected));
    if (!here || !gone) return;
    this.setTimer('awaykick', AWAY_KICK_CHECK_MS * this.pace, () => {
      if (!this.waiting || (this.hand && !this.hand.finished)) return;
      this.kickAway();
      this.touch();
      this.scheduleAwayKick();
    });
  }

  sitIn(id) {
    const p = this.get(id);
    if (!p) return;
    if (!p.sittingOut) return;
    p.sittingOut = false;
    p.awayReason = null;
    p.timeouts = 0;
    this.pushFeed(`${p.name}님이 자리로 돌아왔어요${this.backFromAway(p)}`);
    this.maybeStartWaitingHand();
    this.touch();
  }

  sitOut(id) {
    const p = this.get(id);
    if (!p || p.role !== 'player') return;
    p.sittingOut = true;
    p.awayReason = 'self';
    p.awaySince = this.now();
    this.pushFeed(`${p.name}님이 자리를 비웠어요 ${this.awayNote(id)}`);
    // 지금 내 차례였다면 바로 자동 처리되도록 타이머를 다시 건다
    if (this.hand && !this.hand.finished && this.hand.currentId === id) this.afterHandChange();
    this.touch();
  }

  // ── 연결·퇴장·방장 ─────────────────────────────────
  connect(id) {
    const p = this.get(id);
    if (!p) return;
    const wasAway = !p.connected;
    p.connected = true;
    p.disconnectedAt = null;
    this.clearTimer('drop:' + id);
    if (wasAway) {
      // 오래 끊겨 판을 건너뛴 사람이 다시 들어옴 (스스로 비운 자리 비움은 '자리로 돌아가기'를 눌러야 돌아옴)
      if (!p.sittingOut && p.awayMissed) { const tail = this.backFromAway(p); if (tail) this.pushFeed(`${p.name}님이 다시 들어왔어요${tail}`); }
      this.maybeStartWaitingHand();
    }
    this.touch();
  }

  disconnect(id) {
    const p = this.get(id);
    if (!p) return;
    p.connected = false;
    p.disconnectedAt = this.now();
    this.scheduleLobbyDrop(id);
    if (id === this.hostId) {
      this.setTimer('host', HOST_GRACE_MS, () => {
        const h = this.host;
        if (h && !h.connected) this.transferHostAuto(`방장 ${h.name}님의 연결이 끊겨`);
      });
    }
    this.touch();
  }

  /** 대기실에서 연결이 끊긴 사람: LOBBY_DROP_MS 뒤에도 끊겨 있으면 방에서 뺀다 (다른 브라우저로 다시 들어와 이름이 두 개 남는 경우 등) */
  scheduleLobbyDrop(id, ms = LOBBY_DROP_MS) {
    const p = this.get(id);
    if (!p || p.isBot) return;
    this.setTimer('drop:' + id, ms, () => this.dropIfGone(id));
  }

  dropIfGone(id) {
    const p = this.get(id);
    if (!p || p.isBot || p.connected || this.phase !== 'lobby') return false;
    // 모두 끊긴 상태(서버 재시작 등)에서는 아무도 빼지 않는다 — 누군가 접속해 있을 때만 정리
    if (!this.players.some((x) => x.id !== id && !x.isBot && !x.leaving && x.connected)) return false;
    const min = Math.round(LOBBY_DROP_MS / 60000);
    this.leftNote = { ...(this.leftNote || {}), [id]: `연결이 ${min}분 넘게 끊겨서 대기실에서 빠졌어요 (방 코드로 다시 들어오면 돼요)` };
    this.leave(id, `연결이 ${min}분 넘게 끊겨 대기실에서 빠졌어요`);
    return true;
  }

  pickNextHost(excludeId) {
    const cands = this.players
      .filter((p) => p.id !== excludeId && !p.leaving && p.connected && !p.isBot)
      .sort((a, b) => (a.role === 'player' ? 0 : 1) - (b.role === 'player' ? 0 : 1) || a.joinedAt - b.joinedAt);
    return cands[0] || null;
  }

  transferHostAuto(reason) {
    const next = this.pickNextHost(this.hostId);
    if (!next) return;
    this.hostId = next.id;
    this.pushFeed(`${reason} ${next.name}님이 새 방장이 됐어요`);
    this.touch();
  }

  transferHost(hostId, targetId) {
    this.requireHost(hostId);
    const t = this.get(targetId);
    if (!t || t.leaving) throw new RoomError('넘길 사람을 찾을 수 없어요');
    this.hostId = t.id;
    this.pushFeed(`방장이 ${t.name}님으로 바뀌었어요`);
    this.touch();
  }

  leave(id, reason = '나갔어요') {
    const p = this.get(id);
    if (!p) {
      const pi = this.pending.findIndex((x) => x.id === id);
      if (pi >= 0) this.pending.splice(pi, 1);
      return;
    }
    const inHand = this.hand && !this.hand.finished && this.handPlayers.includes(id);
    // 이미 나가는 중(판이 끝나길 기다림)인데 나가기가 또 옴 — 두 번 누름 · 렉으로 다시 보냄 · 다른 기기 창에서 누름
    // → 이미 장부에 적었으니 다시 적지 않는다 (12/18: 그사이 다시 들어와 칩을 이어받은 사람이 장부에 두 번 잡혀 7,125칩이 남던 문제)
    if (p.leaving) {
      if (!inHand) this.players = this.players.filter((x) => x.id !== id);
      this.touch();
      return;
    }
    if (p.pendingRebuy > 0) { p.rebuys = Math.max(0, (p.rebuys || 0) - (p.pendingRebuyUses || 1)); p.pendingRebuy = 0; p.pendingRebuyUses = 0; } // 적용 전에 나가면 신청 취소
    if (p.pendingAdd > 0) { p.rebuys = Math.max(0, (p.rebuys || 0) - (p.pendingAddUses || 1)); p.pendingAdd = 0; p.pendingAddUses = 0; }
    if (this.phase === 'playing' && this.isTournament && p.role === 'player') this.tourneyOut(p);
    if (this.phase === 'playing' && this.isTournament && this.tourney && !p.isBot) { this.tourney.leftRebuys = this.tourney.leftRebuys || {}; this.tourney.leftRebuys[p.id] = p.rebuys || 0; this.tourney.leftUser = this.tourney.leftUser || {}; this.tourney.leftUser[p.id] = p.userId || null; } // 끝나고 결과에 리바인 횟수 보이게 · 토너먼트 기록에 아이디로 남기게
    if (inHand) {
      p.leaving = true;
      this.hand.forceFold(id);
      this.syncStacks();
      this.afterHandChange();
    } else {
      this.players = this.players.filter((x) => x.id !== id);
    }
    this.pushFeed(`${p.name}님이 ${reason}`);
    // 일반 게임 중에 나간 사람도 정산에 남긴다 (가지고 나간 칩)
    if (this.phase === 'playing' && !this.isTournament && !p.isBot && p.totalBuyIn > 0) {
      this.departed = (this.departed || []).filter((d) => d.id !== p.id);
      this.departed.push({ id: p.id, name: p.name, ms: this.now() - (p.joinedAt || this.now()), userId: p.userId || null, ip: p.ip || null, rebuys: p.rebuys || 0, buyIn: p.totalBuyIn, out: p.stack, addon: p.addonTotal || 0, left: true, rs: p.rs ? { ...p.rs } : null, gs: p.gs ? { ...p.gs } : null }); // rs: 친 판 수 · 참여율 (나갔다 와도 칩 장부에 이어서)
      this.cashOut(p, p.stack); // 가지고 나간 칩은 하루 장부에서 빼 줌 (순손실 한도)
    }
    if (id === this.hostId) {
      const next = this.pickNextHost(id) || this.players.find((x) => x.id !== id && !x.leaving && !x.isBot);
      this.hostId = next ? next.id : null;
      if (next) this.pushFeed(`${next.name}님이 새 방장이 됐어요`);
    }
    this.touch();
  }

  kick(hostId, targetId) {
    this.requireHost(hostId);
    if (targetId === hostId) throw new RoomError('자기 자신은 내보낼 수 없어요');
    const p = this.get(targetId);
    if (!p) throw new RoomError('참가자를 찾을 수 없어요');
    p.kicked = true;
    this.leave(targetId, '방장에 의해 내보내졌어요');
    p.token = null;
  }

  get isEmpty() {
    return this.players.filter((p) => !p.leaving && !p.isBot).length === 0;
  }

  // ── 타이머 ─────────────────────────────────────────
  setTimer(key, ms, fn) {
    this.clearTimer(key);
    this.timers[key] = setTimeout(() => {
      delete this.timers[key];
      try { fn(); } catch (e) { console.error('[timer]', e); }
      try { this.onChange(this); } catch (e) { console.error('[broadcast]', e); } // 한 방의 오류로 서버가 꺼지지 않게
    }, Math.max(0, ms));
    if (this.timers[key].unref) this.timers[key].unref();
  }

  clearTimer(key) {
    if (this.timers[key]) { clearTimeout(this.timers[key]); delete this.timers[key]; }
  }

  clearAllTimers() { for (const k of Object.keys(this.timers)) this.clearTimer(k); }

  touch() { this.touchedAt = this.now(); }

  // ── 운영자 연습: AI 패 보기 (사장님 12/12 「나만 연습하고 싶어서 나만 쓸 수 있게」) ──
  //  · 사장님 아이디만 (masters.js OWNER_ONLY — 서버가 로그인 아이디로 판단, 화면이 보내는 값은 안 믿음 · 다른 운영자도 안 됨)
  //  · 다른 사람은 이 기능이 있는 줄 모르게: 허용된 사람 화면에만 스위치 · 글자를 보내고, 다른 사람에게 가는 값엔 흔적 없음
  //  · 토너먼트 연습도 됨 (12/13) — 한 번이라도 본 토너먼트는 참가 · 우승 기록(acct.recordTourney)에 안 남김
  //  · 12/14 d 연습 방은 처음부터 켜짐 (사장님 「응」) · 끄면 그 방에선 꺼진 채 · 일반 방은 메뉴에서 켬
  //  · 패를 본 판은 전적(내 기록)에 안 남김 · AI 판단은 그대로 (AI 는 내 패를 모름)
 aiPeekAllowed(p) {
  if (!p || !p.ownerOk || p.isBot || p.role !== 'player' || p.leaving) return false;
  if ((this.settings.game || 'holdem') !== 'holdem') return false;

  const seated = this.players.filter((x) => x.id !== p.id && !x.leaving && x.role === 'player');
  return this.practice || seated.length > 0; // 일반 방은 AI 가 한 명이라도 앉아 있어야
}

/** 전체 패 보기가 지금 켜져 있나 — 연습 방은 처음부터 켬 · 조건이 깨지면 꺼 둠 (친구가 나가도 저절로 다시 켜지지 않게) */
aiPeekOn(p) {
  if (!p || !p.ownerOk) return false;
  if (p.aiPeek === undefined && this.practice && this.aiPeekAllowed(p)) p.aiPeek = true;

  return !!p.aiPeek;
}

setAiPeek(pid, on) {
  const p = this.get(pid);
  if (!p) throw new RoomError('방에 없는 사람이에요');

  if (this.hand && !this.hand.finished && (on || p.aiPeek)) this.hand.aiPeeked = true; // 이번 판은 전적에서 뺌
  if (on && this.isTournament && this.tourney && !this.tourney.result) this.tourney.aiPeeked = true; // 이 토너먼트는 참가 · 우승 기록에서 뺌
  p.aiPeek = !!on;
  this.touch();
  return { on: p.aiPeek, msg: p.aiPeek ? '전체 패를 보여 줘요' : '전체 패를 다시 가렸어요' };
}

// ── 화면 데이터: 각자 볼 수 있는 정보만 ───────────────
viewFor(viewerId) {
  const me = this.get(viewerId) || null;
  const h = this.hand;
  const showdown = h && h.finished && h.result && h.result.type === 'showdown';
  const n = h ? h.seats.length : 0;
  const seatId = (i) => (h && h.seats[i] ? h.seats[i].id : null); // 오목에는 딜러·블라인드가 없다
  const dealerId = h && h.kind !== 'omok' ? seatId(h.dealerIndex) : null;
  const sbId = h && !h.kind ? seatId(h.sbIndex) : null;
  const bbId = h && !h.kind ? seatId(h.bbIndex) : null;
  const rv = this.revealing ? this.reveal : null;           // 쇼다운 연출 중이면 아직 결과를 숨긴다
  const payouts = rv && h.result ? h.result.payouts : {};
  const bountyOffer = h && h.finished && !rv ? this.bountyOffer() : null;
  const shownStack = (p) => p.stack - (payouts[p.id] || 0) - (rv ? this.bountyDelta(h.result, p.id) : 0);
  const aiPeek = !!(this.aiPeekOn(me) && h && !h.kind); // 운영자 연습: 전체 패 보기 (이 사람 화면에만 · 조건이 깨지면 aiPeekOn 이 꺼 둠)
  if (aiPeek && !h.finished) { h.aiPeeked = true; if (this.isTournament && this.tourney) this.tourney.aiPeeked = true; } // 패를 보여 준 판 → 전적에 안 남김 (recordResult) · 토너먼트면 우승 기록도

  const players = this.players.filter((p) => !(p.leaving && !(h && h.seatOf(p.id)))).map((p) => {
    const hs = h ? h.seatOf(p.id) : null;
    let status = 'waiting';
    if (p.role === 'spectator') status = 'spectator';
    else if (hs) status = hs.folded ? 'folded' : hs.allIn ? 'allin' : 'inhand';
    else if (this.phase === 'playing' && shownStack(p) + p.pendingRebuy + (p.pendingAdd || 0) === 0) status = 'busted';
    else if (p.sittingOut) status = 'away';
    let cards = null;
    if (hs) {
      if (p.id === viewerId) cards = hs.hole;
      else if (showdown && h.result.hands[p.id] && this.handShown(p.id) && (!rv || rv.shown.includes(p.id))) cards = h.result.hands[p.id].hole;
      else if (h.finished && (this.showIds || []).includes(p.id) && !this.revealing) cards = hs.hole; // 판이 끝나고 스스로 보여 준 패
      else if (h.finished && this.showOne && this.showOne[p.id] && !this.revealing) cards = hs.hole.map((c, i) => (this.showOne[p.id].includes(i) ? c : '??')); // 한 장만 보여 줌
      else if (!hs.folded) cards = hs.hole.map((c, i) => (hs.open === i ? c : '??')); // 남의 카드는 뒷면 (세 장 섯다 공개 모드: 공개한 한 장만 앞면)
    }

    // ★ 수정된 부분: p.isBot 조건 제거 → 모든 좌석의 패를 보여줌
    const aiPeekSeat = !!(aiPeek && hs && (!cards || cards.includes('??')));
    if (aiPeekSeat) cards = hs.hole;

    return {
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      role: p.role,
      seat: p.seat,
      stack: shownStack(p),
      pendingRebuy: p.pendingRebuy,
      pendingAdd: p.pendingAdd || 0,
      rebuys: p.rebuys,
      ready: p.ready,
      connected: p.connected,
      isBot: !!p.isBot,
      photo: p.photo ? p.photoV : 0,
      since: p.isBot ? null : p.joinedAt || null, // 방에 들어온 때 (얼마나 하고 있는지 · 12/21)
      member: !!p.userId,
      nk: p.userId ? noteKey(p.userId) : null, // 상대 메모 열쇠 (계정 번호를 섞은 글자 · 닉네임을 바꿔도 메모가 따라감)
      memberNext: !!p.pendingUserId, // 방 안에서 로그인 → 다음 판부터 기록
      master: !!p.isMaster,
      seatRequest: !!p.seatRequest,
      nextSeat: p.nextSeat == null ? null : p.nextSeat, // 다음 판부터 옮길 자리
      rating: p.userId && this.settings.game === 'omok' ? p.omokRating : null,
      buyIn: p.totalBuyIn || 0,
      rs: p.rs ? { hands: p.rs.hands, vpip: p.rs.vpip, won: p.rs.won, lost: p.rs.lost || 0, sd: p.rs.sd, best: p.rs.best, bigPot: p.rs.bigPot } : null,
      isHost: p.id === this.hostId,
      sittingOut: p.sittingOut,
      leaving: p.leaving,
      status,
      bet: hs ? hs.bet : 0,
      lastAction: hs ? hs.lastAction : null,
      cards,
      ...(aiPeekSeat ? { lens: true } : null), // 화면: 원래는 안 보이는 패 표시 — 켠 사람 화면에만 (쇼다운에서 원래 공개되는 패는 없음)
      isDealer: p.id === dealerId,
      isSB: p.id === sbId,
      isBB: p.id === bbId,
      isTurn: h && !h.finished && h.currentId === p.id,
    };
  });

  const view = {
    serverTime: this.now(),
    room: {
      code: this.code,
      phase: this.phase,
      hostId: this.hostId,
      handNo: this.handNo,
      waiting: !!this.waiting,
      tournament: this.isTournament ? this.tourneyView() : null,
      practice: !!this.practice, wallet: !!this.wallet, daily: !!this.isDaily,
      practiceTable: this.wallet ? this.wallet.tableName : null,
      nextHandAt: this.nextHandAt,
      settings: { ...this.settings, password: undefined, hasPassword: !!this.settings.password },
      startBlocker: this.phase === 'lobby' ? this.startCheck() : null,
      endsAt: this.phase === 'playing' ? this.endsAt || null : null,
      settlement: this.phase === 'lobby' ? this.settlement || null : null,
      myLastCards: this.phase === 'lobby' && this.settlement && me && this.lastHoles && this.settlement.lastHand && this.lastHoles.no === this.settlement.lastHand.no ? this.lastHoles.cards[me.id] || null : null,
      tableSeats: this.tableSeats,
      blindVote: this.blindVoteView(),
      // 끝내기를 정했으면 마지막 판이 끝난 뒤(정산 직전)에도 1로 둔다 — 버튼이 '종료'로 돌아가 취소된 것처럼 보이지 않게
      finalLeft: this.phase !== 'playing' ? 0 : this.finalHands ? Math.max(1, this.finalLeft()) : this.pendingEnd ? 1 : 0,
      finalDone: this.phase === 'playing' && !!(this.finalHands ? this.finalLeft() === 0 : this.pendingEnd && this.hand && this.hand.finished),
      needLogin: this.needLogin(), // 실제 돈 방: 로그인한 사람만 앉을 수 있음
    },
    me: me && {
      id: me.id,
      name: me.name,
      role: me.role,
      seat: me.seat,
      isHost: me.id === this.hostId,
      stack: shownStack(me),
      ready: me.ready,
      rebuys: me.rebuys,
      pendingRebuy: me.pendingRebuy,
      canRebuy: this.canRebuy(me),
      rebuyWhy: this.rebuyWhy(me),
      comeBack: this.comeBackInfo(me), // 칩을 다 잃어 관전 중: 리바인하고 앉기 · 다시 참가 (못 하면 why)
      canAddon: this.canAddon(me),
      addonLeft: this.canAddon(me) ? Math.min(this.capLeft(me), this.addonLimit() * (this.settings.money === 'won' ? 1 : this.addonLeftFor(me))) : 0, // 실제 돈 방은 한 번에 2만 원까지
      capLeft: Number.isFinite(this.capLeft(me)) ? this.capLeft(me) : null, // 5만 원 상한까지 남은 칩 (상한 없는 방은 null)
      sitPick: this.buyPickView(me), // 들고 앉을 금액 고르기 (친구 방만)
      won: this.wonInfo(me), // 실제 돈 한도 (원): 이 방에서 넣은 돈 · 오늘 모든 방 합계 — 화면 위 '한도' 표시용
      addonPer: this.addonLimit(),
      addonLo: this.settings.rebuyFlex ? Math.min(this.settings.rebuyLo, this.addonLimit()) : 0,
      pendingAdd: me.pendingAdd || 0,
      buyIn: me.totalBuyIn || 0,
      addonTotal: me.addonTotal || 0,
      timeBank: me.bank === undefined ? this.settings.timeBank : me.bank,
      canShow: !!(h && h.finished && !h.kind && this.handPlayers.includes(me.id) && !this.revealing && !(this.showIds || []).includes(me.id) && !this.shownAtShowdown(me.id)),
      shownOne: (this.showOne && this.showOne[me.id]) || [],
      bounty27: bountyOffer && bountyOffer.id === me.id ? { per: bountyOffer.per, total: bountyOffer.total } : null, // 2·7로 모두 폴드시키고 이김: 두 장을 보여 주면 받을 칩 (본인에게만)
      sittingOut: me.sittingOut,
      awayReason: me.sittingOut ? me.awayReason || 'timeout' : null,
      masterPeek: !!me.masterPeek, // 운영자 관전(비밀번호·승인 건너뜀) — 자리에 앉을 수 없음
      ...(this.aiPeekAllowed(me) ? { lens: me.aiPeek ? { on: true, t: '전체 패 숨기기', s: '기록 안 남음' } : { on: false, t: '전체 패 보기', s: this.practice ? '혼자 연습용' : 'AI 하고만' } } : null), // 스위치 · 글자는 허용된 사람 화면에만
    },
    players,
    feed: this.feed.slice(-40),
    chat: (this.chat || []).slice(-30),
    hand: null,
  };

    if (me && me.id === this.hostId) {
      view.pending = this.pending.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, photo: p.photo ? p.photoV : 0 }))
        // 관전하다 자리에 앉고 싶은 사람도 같은 승인 목록에
        .concat(this.players.filter((p) => p.seatRequest).map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, photo: p.photo ? p.photoV : 0, seat: true })));
      view.room.settings.password = this.settings.password;
    }

    if (h) {
      const hasAllIn = h.seats.some((s) => s.allIn);
      const omok = h.kind === 'omok' ? {
        size: 15, cells: h.cells, lastMove: h.lastMove, moves: h.moves.length,
        colors: Object.fromEntries(h.seats.map((s) => [s.id, s.color])),
        winLine: h.result ? h.result.winLine || null : null,
      } : null;
      view.hand = {
        game: h.kind || 'holdem',
        omok,
        no: this.handNo,
        stage: rv ? (rv.allin ? 'allin' : 'showdown') : h.stage,
        board: rv ? h.board.slice(0, rv.board) : h.board.slice(),
        reveal: rv ? { allin: rv.allin, squeeze: rv.squeeze, shown: rv.shown.length } : null,
        pot: h.collectedPot,
        totalPot: h.totalPot,
        pots: hasAllIn ? h.potsView().map((pt) => ({ amount: pt.amount, count: pt.eligible.length })) : null,
        currentBet: h.currentBet,
        minRaise: h.minRaise,
        bb: h.bb || 0, // 이 판 빅블라인드 (토너먼트 'BB로 보기'가 나눌 값)
        toActId: h.finished ? null : h.currentId,
        deadline: this.turnDeadline,
        turnSeconds: this.settings.turnSeconds,
        finished: h.finished,
        legal: me ? h.legalActions(me.id) : null,
        phase: h.phase && me && h.seatOf(me.id) && !h.seatOf(me.id).folded ? {
          kind: h.phase,
          done: h.phase === 'open' ? h.seatOf(me.id).open !== null : !!h.seatOf(me.id).pick,
          open: h.seatOf(me.id).open,
          best: h.phase === 'pick' ? bestPair(h.seatOf(me.id).hole) : null,
          waiting: h.phasePending().length,
        } : (h.phase ? { kind: h.phase, watching: true, waiting: h.phasePending().length } : null),
        openMode: !!h.openMode,
        myOpen: me && h.seatOf && h.seatOf(me.id) && h.seatOf(me.id).open != null ? h.seatOf(me.id).open : null, // 내가 공개한 카드 번호
        result: h.finished && !rv ? this.publicResult(h.result) : null,
        canRabbit: false, // 남은 카드는 이제 자동으로 펼쳐진다
      };
    }
    return view;
  }

  /** 첫 화면 '진행 중인 방' 목록에 보일 요약 (카드·칩 같은 비밀 정보 없음) */
  listing() {
    const humans = this.players.filter((p) => !p.isBot && !p.leaving);
    return {
      code: this.code,
      game: this.settings.game || 'holdem',
      hostName: this.host ? this.host.name : null,
      phase: this.phase,
      practice: !!this.practice,
      tournament: this.isTournament,
      cards: this.settings.cards,
      players: this.seated.length,
      maxPlayers: this.settings.maxPlayers,
      spectators: this.players.filter((p) => p.role === 'spectator' && !p.leaving).length,
      bots: this.players.filter((p) => p.isBot).length,
      hasPassword: !!this.settings.password,
      approval: !!this.settings.approval,
      bounty27: !!this.settings.bounty27,
      handNo: this.handNo,
      online: humans.some((p) => p.connected),
      touchedAt: this.touchedAt,
    };
  }

  tourneyView() {
    const t = this.tourney;
    const lvl = t && this.phase === 'playing' ? t.level : 0;
    const cur = levelBlinds(this.settings, lvl);
    const next = levelBlinds(this.settings, Math.min(lvl + 1, LEVEL_MULT.length - 1));
    return {
      running: !!(t && this.phase === 'playing'),
      level: lvl + 1,
      sb: cur.sb, bb: cur.bb,
      nextSb: next.sb, nextBb: next.bb,
      nextAt: t && this.phase === 'playing' ? t.startedAt + (lvl + 1) * this.settings.levelMinutes * 60000 + (t.pausedAt ? this.now() - t.pausedAt : 0) : null,
      paused: !!(t && t.pausedAt),
      levelMinutes: this.settings.levelMinutes,
      alive: this.seated.filter((p) => p.stack > 0).length,
      entrants: t ? t.entrants : this.seated.length,
      result: t && t.result ? t.result : null,
      mtt: this.mtt ? this.mtt.info(this) : null,
      // 실제 돈 토너먼트: 참가비 · 지금까지 모인 상금 · 상금 나누기
      money: this.wonPerChip() > 0 ? { fee: this.feeWon(), pool: this.potWon(), payout: this.settings.payout, label: payoutLabel(this.settings.payout) } : null,
    };
  }

  /**
   * 쇼다운에서 이 사람 패를 모두에게 보여 주는지 (홀덤).
   * 쇼다운까지 간 사람(폴드 안 한 사람)은 이기든 지든 모두 공개한다 — 친구끼리 '왜 졌는지' 보이게 (예전엔 진 패를 덮었다)
   */
  handShown(id) {
    const h = this.hand;
    if (!h || h.kind || !h.result || h.result.type !== 'showdown') return true;
    const hs = h.seatOf(id);
    return !!(h.result.hands && h.result.hands[id]) || !!(hs && !hs.folded) || (this.showIds || []).includes(id);
  }

  /** 쇼다운에서 이미 모두에게 공개된 패인지 (이긴 사람 · 올인한 사람): 그러면 '보여주기'를 물을 필요가 없다 */
  shownAtShowdown(id) {
    const h = this.hand;
    return !!(h && !h.kind && h.result && h.result.type === 'showdown' && h.result.hands && h.result.hands[id] && this.handShown(id));
  }

  /** 판이 끝난 뒤 '내 패 보여주기' (쇼다운에선 이미 다 공개되니: 다 폴드시키고 이겼을 때 · 폴드했을 때만) */
  showCards(id, which) {
    const h = this.hand;
    if (!h || !h.finished || h.kind || !this.handPlayers.includes(id)) throw new RoomError('판이 끝난 뒤에 보여 줄 수 있어요');
    if (this.revealing) throw new RoomError('결과가 나온 뒤에 보여 줄 수 있어요');
    if (this.shownAtShowdown(id)) return; // 이미 모두에게 공개됨
    this.showIds = this.showIds || [];
    this.showOne = this.showOne || {};
    if (this.showIds.includes(id)) return;
    const hs = h.seatOf(id);
    if (!hs) return;
    const idx = [0, 1, '0', '1'].includes(which) ? Number(which) : null;
    const next = idx === null ? [0, 1] : [...new Set([...(this.showOne[id] || []), idx])];
    if (next.length >= 2) {
      this.showIds.push(id);
      delete this.showOne[id];
      this.pushFeed(`${this.name(id)}님이 패를 보여 줬어요 · ${hs.hole.map(cardTxt).join(' ')}`);
    } else {
      this.showOne[id] = next;
      this.pushFeed(`${this.name(id)}님이 한 장을 보여 줬어요 · ${cardTxt(hs.hole[idx])}`);
    }
    const last = (this.history || []).slice(-1)[0];
    // 모두 폴드시키고 이긴 사람이 2·7 두 장을 다 보여 주면 27 바운티
    const b = next.length >= 2 && h.result.type === 'fold' && this.bountyWinner() === id ? this.payBounty() : null;
    if (b) {
      const text = this.bountyText(b);
      this.pushFeed(text);
      if (last && last.no === this.handNo) {
        last.bounty = { name: this.name(id), per: b.per, total: b.total };
        for (const x of last.deltas) x.d += this.bountyDelta(h.result, x.id);
        last.lines.push(text);
      }
      for (const pid of Object.keys(b.paid)) {
        const p = this.get(pid);
        if (p.stack === 0 && !p.pendingRebuy) this.pushFeed(this.canRebuy(p) ? `${p.name}님 칩 소진 · 리바인할 수 있어요` : `${p.name}님 칩 소진`);
      }
      this.holdNext(3000); // 볼 시간: 다음 판까지 3초는 남긴다
    }
    if (last && last.no === this.handNo) {
      const shown = hs.hole.map((c, i) => (next.includes(i) ? c : null));
      last.hands = last.hands.filter((x) => x.id !== id).concat({ id, name: this.name(id), cards: shown, hand: null, self: true });
    }
    this.touch();
  }

  /** 토끼 사냥: 모두 폴드로 끝난 판에서 '계속했다면 나왔을' 남은 카드를 모두에게 */
  rabbitHunt(id) {
    const h = this.hand;
    const p = this.get(id);
    if (!p) throw new RoomError('방에 있는 사람만 볼 수 있어요');
    if (!h || !h.finished || h.kind || !h.result || h.result.type !== 'fold' || !Array.isArray(h.rabbit) || !h.rabbit.length) throw new RoomError('모두 폴드로 끝난 판에서만 볼 수 있어요');
    if (this.rabbitOn) return;
    this.rabbitOn = true;
    this.pushFeed(`🐰 ${p.name}님이 남은 카드를 열었어요 · ${h.rabbit.map(cardTxt).join(' ')}`);
    const last = (this.history || []).slice(-1)[0];
    if (last && last.no === this.handNo) last.rabbit = h.rabbit.slice();
    this.holdNext(3000); // 카드를 볼 시간: 다음 판까지 3초는 남긴다
    this.touch();
  }

  /** 다음 판까지 적어도 ms 만큼은 남긴다 */
  holdNext(ms) {
    if (this.phase === 'playing' && this.nextHandAt && this.nextHandAt - this.now() < ms) {
      this.nextHandAt = this.now() + ms * this.pace;
      this.setTimer('next', ms * this.pace, () => this.startHand());
    }
  }

  /** 핸드 기록: 판마다 바닥 카드 · 공개된 패 · 칩 변화 · 진행 (모두가 볼 수 있음, 공개 안 된 패는 없음) */
  pushHistory() {
    const h = this.hand;
    const r = h && h.result;
    if (!r || h.kind === 'omok') return;
    if ((this.history || []).some((x) => x.no === this.handNo)) return; // 이미 넣음 (연출 중에 끝내기)
    // 게임이 끝난 뒤에도 각자 자기 마지막 패를 볼 수 있게 (남에게는 안 보냄)
    this.lastHoles = { no: this.handNo, cards: Object.fromEntries((h.seats || []).filter((s) => Array.isArray(s.hole)).map((s) => [s.id, s.hole.slice()])) };
    if (r.bounty) this.pushFeed(this.bountyText(r.bounty));
    const pr = this.publicResult(r);
    const hands = Object.entries(pr.hands || {}).map(([id, v]) => ({ id, name: this.name(id), cards: v.hole, hand: v.name, won: r.winners.includes(id) }));
    this.history = this.history || [];
    this.history.push({
      no: this.handNo,
      at: this.now(),
      game: h.kind || 'holdem',
      type: r.type,
      board: (r.board || h.board || []).slice(),
      pot: h.totalPot,
      winners: r.winners.map((w) => this.name(w)),
      hands,
      deltas: this.handPlayers.map((id) => ({ id, name: this.name(id), d: ((r.deltas || {})[id] || 0) + this.bountyDelta(r, id) })),
      bounty: r.bounty ? { name: this.name(r.bounty.id), per: r.bounty.per, total: r.bounty.total } : null,
      lines: this.feed.filter((e) => e.hand === this.handNo).map((e) => e.text).filter(Boolean).slice(-40),
      rabbit: r.type === 'fold' && !h.kind && Array.isArray(h.rabbit) ? h.rabbit.slice() : null,
    });
    if (this.history.length > HISTORY_MAX) this.history.splice(0, this.history.length - HISTORY_MAX);
  }

  /** 기록 보기: 핸드 기록 + 칩 장부 (요청할 때만 보냄) */
  historyView() {
    return {
      hands: (this.history || []).slice().reverse(),
      ledger: this.players.filter((p) => !p.handedOff && ((p.totalBuyIn || 0) > 0 || p.role === 'player')).map((p) => ({
        id: p.id, name: p.name, ms: p.isBot ? null : this.now() - (p.joinedAt || this.now()), buyIn: p.totalBuyIn || 0, stack: p.stack, pending: (p.pendingRebuy || 0) + (p.pendingAdd || 0), rebuys: p.rebuys || 0, addon: p.addonTotal || 0, role: p.role, leaving: !!p.leaving, isBot: !!p.isBot,
        rs: p.rs ? { hands: p.rs.hands, vpip: p.rs.vpip, won: p.rs.won } : null,
      })).concat(this.isTournament ? [] : (this.departed || []).filter((d) => !this.players.some((p) => p.id === d.id)).map((d) => ({
        id: d.id, name: d.name, ms: d.ms == null ? null : d.ms, buyIn: d.buyIn, stack: d.out, pending: 0, rebuys: d.rebuys || 0, addon: d.addon || 0, role: 'left', left: true, isBot: false, rs: d.rs ? { hands: d.rs.hands, vpip: d.rs.vpip, won: d.rs.won } : null,
      }))),
    };
  }

  /** 글 채팅 (최근 40개 보관) */
  say(id, text) {
    const p = this.get(id);
    if (!p) throw new RoomError('방에 있는 사람만 말할 수 있어요');
    const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!t) return;
    const now = this.now();
    if (p.chatAt && now - p.chatAt < 700) throw new RoomError('조금 천천히 보내 주세요');
    p.chatAt = now;
    this.chat = this.chat || [];
    this.chatSeq = (this.chatSeq || 0) + 1;
    this.chat.push({ seq: this.chatSeq, id, name: p.name, text: t, at: now });
    if (this.chat.length > 40) this.chat.splice(0, this.chat.length - 40);
    this.touch();
  }

  publicResult(r) {
    const hands = {};
    for (const [id, v] of Object.entries(r.hands || {})) {
      if (!this.handShown(id)) continue;
      hands[id] = { hole: v.hole, best: v.best, name: v.name, category: v.category };
    }
    return {
      type: r.type,
      winners: r.winners,
      winnerNames: r.winners.map((w) => this.name(w)),
      reason: r.reason || null,
      redeal: r.redeal || null,
      carry: r.carry ? r.carry.amount : 0,
      board: r.board,
      hands,
      pots: r.potResults.map((p) => ({ amount: p.amount, winners: p.winners, returned: p.eligible.length === 1 })),
      deltas: r.deltas,
      bounty: r.bounty ? { ...r.bounty, name: this.name(r.bounty.id) } : null, // 27 바운티 (deltas 와 따로)
      rabbit: r.type === 'fold' && this.hand && !this.hand.kind && Array.isArray(this.hand.rabbit) ? this.hand.rabbit : [], // 모두 폴드로 끝나면 남은 카드를 흐리게 바로 펼쳐 보여 준다
      shown: (this.showIds || []).slice(),
    };
  }

  // ── 저장/복구 ─────────────────────────────────────
  serialize() {
    const { timers, onChange, onEmote, onHand, onTourneyEnd, onCashEnd, emoteAt, voiceLog, now, hand, mtt, daily, wonLog, ...rest } = this;
    return { ...rest, hand: hand ? hand.toJSON() : null };
  }

  /** 복구한 판이 말이 되는지 (칩 합계가 판 시작 때와 같고, 자리의 사람이 다 있는지) */
  handConsistent() {
    const h = this.hand;
    if (!h || h.kind === 'omok' || !Array.isArray(h.seats)) return true;
    if (h.seats.some((s) => !this.get(s.id))) return false;
    const now = h.seats.reduce((a, s) => a + (Number(s.stack) || 0) + (Number(s.contributed) || 0), 0);
    const start = h.seats.reduce((a, s) => a + (Number(s.startStack) || 0), 0);
    return Number.isFinite(now) && now === start;
  }
  /** 판 무효: 모두 판 시작 전 칩으로 되돌리고 다음 판을 준비 */
  voidHand(hand, why) {
    const seats = (hand && hand.seats) || [];
    for (const s of seats) { const p = this.get(s.id); if (p && Number.isFinite(Number(s.startStack))) p.stack = Number(s.startStack); }
    this.handPlayers = [];
    this.reveal = null;
    this.pushFeed(`${why} 이번 판은 무효가 됐어요 — 판 시작 전 칩으로 돌려드려요`);
    if (this.phase === 'playing') this.nextHandAt = 0;
  }

  static restore(obj, now = Date.now) {
    const r = new Room({ code: obj.code, settings: obj.settings, now });
    const { hand, ...rest } = obj;
    Object.assign(r, rest);
    r.timers = {};
    // 순손실 한도 이전에 앉은 사람: 테이블에 걸린 칩을 바이인으로 본다 (오늘 넣은 몫은 모름 → 딴 만큼만 돌려 적음)
    if (r.phase === 'playing' && !r.isTournament) for (const p of r.players || []) if (p && p.riskIn == null && (p.totalBuyIn || 0) > 0) { p.riskIn = p.totalBuyIn; p.riskDayIn = 0; }
    // 예전엔 비밀번호 없는 '참가 승인' 방에서도 마스터 관전을 '운영자 관전'(앉기 불가)으로 넣었음 → 보통 관전자로 되돌림 (앉을 때 방장이 받아 줌)
    for (const p of r.players || []) if (p && p.masterPeek && !(r.settings && r.settings.password)) delete p.masterPeek;
    try {
      r.hand = hand ? (hand.kind === 'seotda' ? SeotdaHand.fromJSON(hand) : hand.kind === 'omok' ? OmokGame.fromJSON(hand) : Hand.fromJSON(hand)) : null;
    } catch (e) { r.hand = null; r.voidHand(hand, '판을 되살리지 못해'); }
    // 진행 중인 판이 앞뒤가 안 맞으면(칩 합계·자리) 그 판은 없던 일로: 판 시작 전 칩으로 돌려주고 다음 판
    if (r.hand && !r.hand.finished && !r.handConsistent()) { const h0 = r.hand; r.hand = null; r.voidHand(h0, '서버가 다시 켜지며'); }
    if (r.reveal) { r.reveal.done = true; r.reveal.board = 5; r.reveal.squeeze = false; } // 재시작하면 연출은 건너뜀
    for (const p of r.players) { if (p.isBot) continue; p.connected = false; p.disconnectedAt = p.disconnectedAt || now(); if (r.phase === 'lobby') r.scheduleLobbyDrop(p.id); }
    r.setTimer('host', HOST_GRACE_MS, () => {
      const h = r.host;
      if (h && !h.connected) r.transferHostAuto(`방장 ${h.name}님의 연결이 끊겨`);
    });
    // 타이머 다시 걸기
    if (r.hand && !r.hand.finished && r.hand.phase) {
      r.phaseDeadline = now() + PHASE_MS; // 고르는 단계 중에 다시 켜졌으면 10초 다시
      r.phaseKey = r.handNo + ':' + r.hand.phase;
      r.afterHandChange();
    } else if (r.hand && !r.hand.finished) {
      const left = Math.max(5000, (r.turnDeadline || 0) - now());
      r.turnDeadline = now() + left;
      r.setTimer('turn', left, () => r.onTurnTimeout());
      const cur = r.get(r.hand.currentId);
      if (cur && cur.isBot) r.setTimer('bot', 1500, () => r.botTurn());
    } else if (r.phase === 'playing') {
      const left = Math.max(3000, (r.nextHandAt || 0) - now());
      r.nextHandAt = now() + left;
      r.setTimer('next', left, () => r.startHand());
    }
    return r;
  }
}

module.exports = { wonRateOf, capStartChips, botStack, guestNameCheck, levelBlinds, cleanPhoto, EMOTES, Room, RoomError, sanitizeSettings, DEFAULT_SETTINGS, makeCode, cleanName };
