// 효과음·음성: 첫 터치 이후에만 재생. 파일이 없으면 Web Audio로 직접 합성한 소리를 쓴다.
const KEY = 'chandem:sound';
let ctx = null;
let master = null;
let unlocked = false;
let inCall = false; // 보이스톡 중 (목소리가 잘 들리게 게임 소리 · 음악을 줄임)
let callGain = 0.55;
const buffers = {};
let manifest = null;

const prefs = (() => {
  const base = { muted: false, volume: 0.7, voice: true, voicePack: 'basic', music: true, musicVolume: 0.35, friendLoud: false, holdemSong: 'all' };
  try { return { ...base, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
  catch { return base; }
})();

function save() { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch {} }

export function getPrefs() { return { ...prefs }; }
export function setMuted(m) { prefs.muted = !!m; save(); applyVolume(); }
export function setVolume(v) { prefs.volume = Math.max(0, Math.min(1, Number(v))); save(); applyVolume(); }
export function setVoice(v) { prefs.voice = !!v; save(); }
export function setMusic(on) { prefs.music = !!on; save(); applyMusic(); }
export function setMusicVolume(v) { prefs.musicVolume = Math.max(0, Math.min(1, Number(v))); save(); applyMusic(); }
// 친구들과 하는 방(사람 2명 이상): 음성(콜!·다이!)과 배경음악은 기본으로 끈다. 카드·칩·노크 같은 효과음은 그대로
let quiet = false;
export function setQuietRoom(on) { on = !!on; if (on === quiet) return; quiet = on; applyMusic(); }
export function setFriendLoud(on) { prefs.friendLoud = !!on; save(); applyMusic(); }
export const isQuietRoom = () => quiet;
const hush = () => quiet && !prefs.friendLoud;
const voiceOK = () => prefs.voice && !hush();

// ── 배경음악 ───────────────
// 안드로이드·컴퓨터: Web Audio 로 튼다. <audio> 로 틀면 안드로이드가 알림창·잠금화면에
//   음악 조작판(「찬덤 홀덤 • chandem.onrender.com/holdem 00:21/01:06」)을 띄운다 (사장님 12/09 "이건 원래 떠야 정상인가")
//   Web Audio 소리는 게임 효과음처럼 취급돼서 조작판이 안 뜨고, 다른 앱 음악도 멈추게 하지 않는다
// 아이폰: 지금처럼 <audio> (무음 스위치를 켜 둬도 음악이 나오던 동작 그대로 · 아이폰은 탭 메모리가 빠듯해서)
const UA_ = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
const IOS_ = /iPad|iPhone|iPod/i.test(UA_) || (/Macintosh/i.test(UA_) && (navigator.maxTouchPoints || 0) > 1);
const WA_MUSIC = !IOS_;
// 곡을 통째로 풀어 두므로 메모리를 아낀다: 32kHz 로 풀기(48kHz 의 2/3 · 폰 스피커·이어폰에선 차이 거의 없음)
// · 3분 넘는 곡(원래 카지노 재즈 5분 46초)은 한 줄(모노)로 · 풀어 둔 곡은 최근 2곡만 기억
const MUSIC_RATE = 32000;
const songCache = new Map();
function songBuffer(url) {
  let p = songCache.get(url);
  if (p) { songCache.delete(url); songCache.set(url, p); return p; } // 최근에 쓴 곡을 맨 뒤로
  p = (async () => {
    const r = await fetch(url);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.arrayBuffer();
    let dec = ctx;
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    try { if (OAC && ctx.sampleRate > MUSIC_RATE) dec = new OAC(2, 1, MUSIC_RATE); } catch { dec = ctx; }
    const buf = await new Promise((res, rej) => { const q = dec.decodeAudioData(data, res, rej); if (q && q.catch) q.catch(rej); });
    return buf.duration > 180 ? toMono(buf) : buf;
  })();
  songCache.set(url, p);
  p.catch(() => { if (songCache.get(url) === p) songCache.delete(url); });
  while (songCache.size > 2) songCache.delete(songCache.keys().next().value);
  return p;
}
function toMono(buf) {
  if (buf.numberOfChannels < 2) return buf;
  const out = ctx.createBuffer(1, buf.length, buf.sampleRate);
  const o = out.getChannelData(0), L = buf.getChannelData(0), R = buf.getChannelData(1);
  for (let i = 0; i < o.length; i++) o[i] = (L[i] + R[i]) * 0.5;
  return out;
}
let musicBus = null; // 배경음악 출구 (효과음 쪽 master·리미터와 따로 · <audio> 때처럼 소리 크기 그대로)
/** <audio> 처럼 쓰는 Web Audio 곡 (paused · volume · loop · src · play() · pause() · 'ended') */
class Song {
  constructor(url) {
    this.src = new URL(url, location.href).href;
    this.loop = false; this.preload = 'auto';
    this.paused = true; this.vol = 1; this.pos = 0; this.t0 = 0; this.dur = 0;
    this.node = null; this.dead = false; this.ends = [];
    if (!musicBus) { musicBus = ctx.createGain(); musicBus.connect(ctx.destination); }
    this.g = ctx.createGain(); this.g.gain.value = 0; this.g.connect(musicBus);
  }
  get volume() { return this.vol; }
  set volume(v) {
    this.vol = v = Math.max(0, Math.min(1, Number(v) || 0));
    if (!this.node) return; // 아직 안 나오는 중이면 시작할 때 맞춘다
    const t = ctx.currentTime, pr = this.g.gain;
    try { pr.cancelScheduledValues(t); pr.setValueAtTime(pr.value, t); pr.linearRampToValueAtTime(v, t + 0.08); } catch { pr.value = v; }
  }
  addEventListener(type, fn) { if (type === 'ended') this.ends.push(fn); }
  play() {
    if (this.dead) return Promise.reject(new Error('stopped'));
    this.paused = false; // <audio> 처럼 바로 '재생 중' (곡을 받는 동안에도)
    return songBuffer(this.src).then((buf) => {
      if (this.dead || this.paused || this.node) return;
      this.start(buf);
    }, (e) => { if (!this.node) this.paused = true; throw e; });
  }
  start(buf) {
    const n = ctx.createBufferSource();
    n.buffer = buf; n.loop = !!this.loop;
    n.connect(this.g);
    const off = this.pos > 0 && this.pos < buf.duration ? this.pos : 0;
    const t = ctx.currentTime, pr = this.g.gain;
    try { pr.cancelScheduledValues(t); pr.setValueAtTime(0, t); pr.linearRampToValueAtTime(this.vol, t + 0.3); } catch { pr.value = this.vol; } // 살짝 키우며 시작
    n.start(t, off);
    this.t0 = t - off; this.dur = buf.duration;
    n.onended = () => {
      if (this.node !== n) return; // 멈춤·곡 바꿈으로 끝난 것
      this.node = null; this.paused = true; this.pos = 0;
      for (const f of this.ends) { try { f(); } catch {} }
    };
    this.node = n;
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    const n = this.node;
    if (!n) return;
    this.node = null;
    const el = ctx.currentTime - this.t0;
    this.pos = this.loop && this.dur ? el % this.dur : el; // 다시 틀 때 이어서
    try { n.stop(); } catch {}
    try { n.disconnect(); } catch {}
  }
  destroy() { this.pause(); this.dead = true; try { this.g.disconnect(); } catch {} }
}
/** 다 쓴 곡 정리 (Web Audio 곡은 연결까지 끊어 메모리를 돌려준다) */
function release(a) { if (!a) return; try { a.pause(); } catch {} if (a.destroy) a.destroy(); }

// 홀덤은 여러 곡을 돌려 튼다 (곡이 끝나면 무작위로 다른 곡 · 12/11 g) · 소리 설정에서 한 곡만 고를 수도 있다
// 12월 1~25일(한국 시간)엔 크리스마스 캐럴 연주곡 5곡이 맨 앞에 붙는다 (12/11 — 징글벨 · 덱 더 홀 · 고요한 밤 · 기쁘다 구주 · 캐럴 오브 더 벨) — 저작권 끝난 옛 캐럴 멜로디를 새로 편곡한 연주만 (가사 없음)
export const isXmas = (t = Date.now()) => { const d = new Date(t + 9 * 3600e3); return d.getUTCMonth() === 11 && d.getUTCDate() <= 25; };
/** 겨울 장식(눈 · 고드름)을 보여 주는 때: 12 · 1 · 2월 (한국 시간) — 크리스마스가 지나면 캐럴 · 전구 · 산타 모자만 빠지고 겨울 장식이 남는다 */
export const isWinter = (t = Date.now()) => [11, 0, 1].includes(new Date(t + 9 * 3600e3).getUTCMonth());
const XMAS_SONGS = [
  ['bgm_xmas1', 'Jingle Swing · 크리스마스 스윙'],
  ['bgm_xmas2', 'Deck the Felt · 캐럴 메들리'],
  ['bgm_xmas3', 'Silent Table · 조용한 캐럴 라운지'],
  ['bgm_xmas4', 'Joy to the World · 기쁘다 구주 오셨네'],
  ['bgm_xmas5', 'Carol of the Bells · 종소리 캐럴'],
];
// 우리가 만든 가사 있는 노래 (12/29 사장님 「메인 노래들은 그것들 위주로」) — 여기에 한 줄 더 적으면 자동으로 섞인다
// 3곡부터는 게임월드 첫 화면도 이 노래들로 바뀐다 (그전엔 첫 화면 원래 곡 · 홀덤에선 이 노래부터 시작)
const OUR_SONGS = [
  ['bgm_holdem6', '오늘도 홀덤 환자들 · 우리 멤버 노래'],
  ['bgm_holdem7', '나는야 방수'],
  ['bgm_holdem8', '포커페이스'],
  ['bgm_holdem9', '리버의 배신'],
  ['bgm_holdem10', '올인 투나잇'],
];
const OUR_KEYS = OUR_SONGS.map((x) => x[0]);
const LEAD_SONG = 'bgm_holdem6'; // 대표 노래 (12/29 사장님 「홀덤환자들 메인으로」) — 켜면 맨 먼저 나오고, 한 바퀴 돌 때마다 다시 맨 앞
const OURS_MAIN = OUR_KEYS.length >= 3;
export const HOLDEM_SONGS = [
  ...(isXmas() ? XMAS_SONGS : []),
  ...OUR_SONGS,
  ['bgm_holdem2', 'Velvet Ante · 딥하우스'],
  ['bgm_holdem3', 'Sunset High Stakes · 아프로 하우스'],
  ['bgm_holdem4', 'Aces on the Felt · 누디스코'],
  ['bgm_holdem5', 'Green Felt Hours · 차분한 재즈 라운지'],
  ['bgm_holdem', '카지노 재즈 (원래 곡)'],
];
const PLAYLIST = { bgm_holdem: HOLDEM_SONGS.map((x) => x[0]) };
const INST_KEYS = PLAYLIST.bgm_holdem.filter((k) => !OUR_KEYS.includes(k)); // 가사 없는 곡
/** 우리 노래 위주로 한 바퀴: 우리 노래를 섞어서 다 틀고, 3곡마다 연주곡 하나 (3곡이 안 되면 우리 노래부터 시작해 전체 골고루) */
const mix = (l) => { const a = [...l]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
export function oursRound(ours, inst, lead) {
  const o = mix(ours.filter((k) => k !== lead)), rest = mix(inst);
  if (ours.includes(lead)) o.unshift(lead);
  if (o.length < 3) return [...o, ...rest];
  const out = [];
  o.forEach((k, i) => { out.push(k); if (i % 3 === 2 && rest.length) out.push(rest.pop()); });
  if (rest.length && ours.includes(out[out.length - 1])) out.push(rest.pop()); // 바퀴가 바뀔 때 같은 노래가 바로 또 나오지 않게
  return out;
}
const oursQueue = [];
function oursAt() { while (oursQueue.length <= songIdx) oursQueue.push(...oursRound(OUR_KEYS, INST_KEYS, LEAD_SONG)); return oursQueue[songIdx]; }
const XMAS_KEYS = isXmas() ? XMAS_SONGS.map((x) => x[0]) : [];
let songIdx = 0; // 몇 번째 곡인지 (곡이 끝날 때마다 +1)
// 돌려 듣기는 무작위 (12/11 g — 사장님 「크리스마스 곡 들려주기하면 랜덤으로」)
// 한 바퀴씩 섞어서 다 듣기 전엔 같은 곡이 다시 안 나오고, 바퀴가 바뀔 때도 방금 곡이 바로 또 나오지 않게 한다
// 화면을 옮겨도(첫 화면 ↔ 홀덤) 같은 순서를 이어 간다
const shuffled = new Map();
function shuffledAt(list) {
  let s = shuffled.get(list);
  if (!s) shuffled.set(list, (s = []));
  while (s.length <= songIdx) {
    const p = list.map((_, i) => i);
    for (let i = p.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
    if (s.length && p.length > 1 && p[0] === s[s.length - 1]) [p[0], p[p.length - 1]] = [p[p.length - 1], p[0]];
    s.push(...p);
  }
  return list[s[songIdx]];
}
// ── 목소리 고르기 (12/10 → 12/11 진짜 녹음) ──
// ElevenLabs 로 만든 녹음을 /sounds/voice/<팩>/<이름>.mp3 에서 쓴다 (팩마다 17개: 콜 · 다이 · 체크 · 베팅 · 레이즈 · 올인 · 이김 · 족보 10개).
// 파일을 못 받으면 기본 목소리로 대신한다.
export const VOICE_PACKS = [
  { id: 'basic', name: '기본 목소리' },
  { id: 'calm', name: '차분한 여자', files: true },
  { id: 'santa', name: '산타 할아버지', files: true },
  { id: 'santagirl', name: '산타 걸', files: true },
  { id: 'rudolph', name: '루돌프', files: true, bell: true },
  { id: 'youngkk', name: '영크크', files: true },
  { id: 'oldkk', name: '늙크크', files: true },
];
const curPack = () => VOICE_PACKS.find((x) => x.id === prefs.voicePack) || VOICE_PACKS[0];
export function setVoicePack(id) { prefs.voicePack = VOICE_PACKS.some((x) => x.id === id) ? id : 'basic'; save(); preloadPack(); }
export function setSong(k) { prefs.holdemSong = k || 'all'; save(); if (track === 'bgm_holdem' || track === 'bgm_hub') restartTrack(); }
// 설정 화면의 「배경음악」 고르기 목록: [값, 이름]
export function songChoices() {
  return [
    ...(isXmas() ? [['all', '크리스마스 곡 무작위로 듣기'], ['mix', '평소 곡까지 전체 무작위로']] : [['all', '우리 노래 위주로 듣기'], ['mix', '전체 곡 골고루 듣기']]),
    ['inst', '가사 없는 곡만 듣기'],
    ...HOLDEM_SONGS.map(([k, t]) => [k, t + '만']),
  ];
}
export function songChoice() { const w = prefs.holdemSong || 'all'; return w === 'xmas' || !songChoices().some((x) => x[0] === w) ? 'all' : w; }
export function currentSong() { return bgm && bgmTrack === 'bgm_holdem' ? curSong : null; }
let curSong = null;
function pickSong(name) {
  if (name === 'bgm_hub' && XMAS_KEYS.length) { // 12월: 게임월드 첫 화면도 캐럴 (캐럴 한 곡을 골랐으면 그 곡 · 평소 곡을 골랐으면 원래 첫 화면 곡)
    const w = prefs.holdemSong;
    if (XMAS_KEYS.includes(w)) return { file: w, loop: true };
    if (!w || w === 'all' || w === 'xmas') return { file: shuffledAt(XMAS_KEYS), loop: false };
  }
  if (name === 'bgm_hub' && !XMAS_KEYS.length) { // 첫 화면: 우리 노래가 3곡 넘으면 그 노래들 · 우리 노래 한 곡을 골랐으면 그 곡 · 가사 없는 쪽을 골랐으면 원래 첫 화면 곡
    const w = songChoice();
    if (OUR_KEYS.includes(w)) return { file: w, loop: true };
    if (w === 'all' && OURS_MAIN) return { file: oursAt(), loop: false };
  }
  const list = PLAYLIST[name];
  if (!list || list.length < 2) return { file: name, loop: true };
  const want = songChoice();
  // 12월: 기본(전체)도 캐럴만 돌려 듣기 (12/11 — 전엔 캐럴 한 곡 뒤 평소 곡으로 넘어가 '안 바뀌었다'고 느낌) · 'mix' 를 고르면 평소 곡까지
  if (XMAS_KEYS.length && (!want || want === 'all' || want === 'xmas')) return { file: shuffledAt(XMAS_KEYS), loop: false };
  if (want && want !== 'all' && list.includes(want)) return { file: want, loop: true };
  if (want === 'inst') return { file: shuffledAt(INST_KEYS), loop: false };
  if (want === 'all') return { file: oursAt(), loop: false };
  return { file: shuffledAt(list), loop: false };
}
function restartTrack() { if (bgm) { const old = bgm; bgm = null; release(old); } applyMusic(); }
let bgm = null;
let track = 'bgm';           // 화면마다 다른 곡: bgm_hub(메인) · bgm(홀덤) · bgm_seotda · bgm_omok
let bgmTrack = null;
/** 곡 바꾸기: 이전 곡은 천천히 줄이고 새 곡으로 */
export function setTrack(name) {
  if (name === track) return;
  track = name;
  if (bgm && bgmTrack !== name) { // 첫 화면 ↔ 홀덤에서 같은 노래면 끊지 않고 이어서
    const p = pickSong(name);
    if (p.file === curSong && !!bgm.loop === p.loop) bgmTrack = name;
  }
  if (bgm && bgmTrack !== name) {
    // 이전 곡: 볼륨을 줄이다가 '정해진 횟수 뒤에는 무조건' 멈춘다.
    // (아이폰은 웹에서 볼륨을 못 바꿔서, 볼륨이 0 이 되기를 기다리면 영원히 안 멈춘다)
    const old = bgm; bgm = null;
    fading.add(old);
    let n = 0;
    const step = () => {
      try { old.volume = Math.max(0, old.volume - 0.06); } catch {}
      if (++n < 16 && old.volume > 0.01) setTimeout(step, 40);
      else { release(old); fading.delete(old); }
    };
    step();
  }
  applyMusic();
}
const fading = new Set(); // 바뀌는 중인 이전 곡들 (음악을 끄면 이것도 함께 멈춤)
function applyMusic() {
  if (!unlocked) return;
  // 친구 방(조용한 방)에서도 잔잔한 배경음악은 튼다 (대신 절반 크기) · 음성·큰 연출 소리만 뺀다
  const want = prefs.music && !prefs.muted && !document.hidden && prefs.musicVolume > 0;
  if (!want) for (const a of fading) { release(a); fading.delete(a); }
  if (!bgm) {
    if (!want) return;
    // 목록(manifest)을 아직 못 받았으면 이름 규칙(곡이름.mp3)으로 바로 시작
    const pick = pickSong(track);
    curSong = pick.file;
    const file = manifest ? (manifest[pick.file] || manifest[track] || manifest.bgm) : pick.file + '.mp3';
    if (!file) return;
    bgm = WA_MUSIC ? new Song('/sounds/' + file) : new Audio('/sounds/' + file);
    bgm.loop = pick.loop;
    if (!pick.loop) {
      const me = bgm;
      bgm.addEventListener('ended', () => { if (bgm !== me) return; songIdx += 1; bgm = null; release(me); applyMusic(); });
    }
    bgm.preload = 'auto';
    bgmTrack = track;
  }
  try { bgm.volume = prefs.musicVolume * (hush() ? 0.5 : 1) * (inCall ? 0.25 : 1); } catch {} // 보이스톡 중에는 작게
  if (want) {
    if (bgm.paused) {
      const a = bgm;
      // 재생 요청이 늦게 끝나는 사이에 음악을 껐다면 곧바로 다시 멈춘다
      a.play().then(() => { if (a !== bgm || !(prefs.music && !prefs.muted && !document.hidden)) a.pause(); }).catch(() => {});
    }
  } else if (!bgm.paused) bgm.pause();
}
/** 지금 재생 중인 배경음악 개수 (검증용) */
export function playingCount() { return [bgm, ...fading].filter((a) => a && !a.paused).length; }
document.addEventListener('visibilitychange', applyMusic);
export function musicState() { return bgm ? { playing: !bgm.paused, src: bgm.src, volume: bgm.volume } : null; }
export function isUnlocked() { return unlocked; }
/** 지금 바로 소리를 낼 수 있나  */
export function audioReady() { return !!(ctx && ctx.state === 'running'); }

function applyVolume() {
  if (master) master.gain.value = prefs.muted ? 0 : prefs.volume * 2.2 * (inCall ? callGain : 1);
  applyMusic();
}

async function loadManifest() {
  try {
    const r = await fetch('/sounds/manifest.json', { cache: 'no-cache' });
    if (r.ok) manifest = await r.json();
  } catch { manifest = {}; }
  if (!manifest) manifest = {};
}

// ── 진짜 녹음한 테이블 소리 (카드·칩·노크) · /sounds/sfx (Kenney 카지노 효과음, 저작권 없음 CC0) ──
// 같은 소리만 반복되면 기계 같아서, 여러 녹음 중 하나를 골라 크기·높이를 살짝씩 바꿔 낸다
const R = (k, n) => Array.from({ length: n }, (_, i) => `sfx/${k}_${i + 1}.mp3`);
const SFX = {
  deal: { f: R('deal', 8), g: 0.5 },          // 카드가 펠트 위로 '슥'
  place: { f: R('place', 4), g: 0.55 },       // 바닥 카드를 '탁' 내려놓기
  fold: { f: R('shove', 4), g: 0.45 },        // 카드를 앞으로 밀어 버리기
  chip: { f: R('chiplay', 3), g: 0.5 },       // 블라인드: 칩 하나 '딱'
  chips: { f: R('stack', 6), g: 0.55 },       // 베팅: 칩 몇 개를 쌓아 내기
  collide: { f: R('collide', 4), g: 0.45 },
  collect: { f: R('handle', 6), g: 0.6 },     // 팟을 쓸어 오기
  knock: { f: R('knock', 3), g: 0.42 },       // 체크: 테이블을 손가락으로 '톡, 톡' (작게)
  shuffle: { f: ['sfx/shuffle.mp3'], g: 0.4 },
  // 큰 족보 · 리버 · 이김 연출 영상(Gemini Veo)에 함께 만들어진 소리
  fx_straight: { f: ['sfx/fx_straight.mp3'], g: 0.55 },
  fx_flush: { f: ['sfx/fx_flush.mp3'], g: 0.55 },
  fx_fullhouse: { f: ['sfx/fx_fullhouse.mp3'], g: 0.6 },
  fx_quads: { f: ['sfx/fx_quads.mp3'], g: 0.6 },
  fx_sf: { f: ['sfx/fx_sf.mp3'], g: 0.65 },
  fx_royal: { f: ['sfx/fx_royal.mp3'], g: 0.7 },
  fx_river: { f: ['sfx/fx_river.mp3'], g: 0.3 },
  fx_potwin: { f: ['sfx/fx_potwin.mp3'], g: 0.35 },
};
const fileBufs = {};
async function fileBuffer(file) {
  if (fileBufs[file] !== undefined) return fileBufs[file];
  fileBufs[file] = null;
  try { const r = await fetch('/sounds/' + file); if (r.ok) fileBufs[file] = await ctx.decodeAudioData(await r.arrayBuffer()); } catch { fileBufs[file] = null; }
  return fileBufs[file];
}
function playSample(buf, gain, rate = 1, at = 0) {
  const src = ctx.createBufferSource(); src.buffer = buf; src.playbackRate.value = rate;
  const g = ctx.createGain(); g.gain.value = gain;
  src.connect(g).connect(master); src.start(ctx.currentTime + at);
}
async function playSfx(name, gain = 1, at = 0) {
  const s = SFX[name];
  const buf = await fileBuffer(s.f[Math.floor(Math.random() * s.f.length)]);
  if (!buf) return false;
  playSample(buf, s.g * gain * (0.85 + Math.random() * 0.2), 0.96 + Math.random() * 0.08, at);
  return true;
}
// 여러 소리를 엮은 것
const COMBO = {
  flip: () => { playSfx('place', 1, 0); playSfx('place', 0.9, 0.14); playSfx('place', 0.85, 0.28); }, // 플랍: 착 착 착
  flip1: () => playSfx('place', 1.1),
  reveal: () => { playSfx('place', 1, 0); playSfx('place', 0.9, 0.11); },                            // 패 공개: 두 장 착 착                                                                 // 턴·리버: 한 장
  check: () => playSfx('knock'),
  allinPush: () => { playSfx('collect', 1.2); playSfx('chips', 0.8, 0.3); },                         // 칩 더미를 '스윽' 밀고 내려놓기
  coins: () => { playSfx('collect', 0.9); playSfx('chips', 0.7, 0.25); playSfx('collide', 0.6, 0.45); },
};

// 받는 중이면 끝날 때까지 기다리고, 못 받았으면 다음에 다시 받는다 (배포 중에 한 번 실패하면 계속 소리가 안 나던 것 고침)
const loading = {};
async function loadBuffer(name) {
  if (buffers[name]) return buffers[name];
  const file = manifest && manifest[name];
  if (!file) return null;
  if (!loading[name]) {
    loading[name] = fetch('/sounds/' + file)
      .then((r) => { if (!r.ok) throw new Error('sound ' + r.status); return r.arrayBuffer(); })
      .then((a) => ctx.decodeAudioData(a))
      .then((b) => (buffers[name] = b))
      .catch(() => null)
      .finally(() => { delete loading[name]; });
  }
  return loading[name];
}

// 휴대폰 브라우저는 '손가락을 뗄 때(touchend/click)'만 소리 재생을 허락한다 (touchstart·pointerdown 은 안 됨).
// 그래서 한 번 풀었어도, 소리가 아직 막혀 있으면(suspended · 음악 멈춤) 다음 터치 때 다시 시도한다.
export function unlock() {
  if (unlocked) {
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
    if (!bgm || bgm.paused) applyMusic();
    return;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  // 폰 스피커에서도 또렷하게: 전체를 키우고 리미터로 찢어지지 않게
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14; comp.knee.value = 6; comp.ratio.value = 6; comp.attack.value = 0.002; comp.release.value = 0.12;
  master.connect(comp).connect(ctx.destination);
  unlocked = true;
  // 소리가 실제로 풀리면 이 탭에 기억 (사이트 안에서 페이지를 옮겨도 다시 '터치해서 시작'을 안 띄우려고)
  const noteOK = () => { if (ctx.state === 'running') { try { sessionStorage.setItem('gw:audioOK', '1'); } catch {} window.dispatchEvent(new Event('gw:audio')); } };
  ctx.onstatechange = noteOK;
  setTimeout(noteOK, 0);
  applyVolume(); // 목록을 받기 전이라도 지금(터치 안에서) 배경음악 재생을 시작한다
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  loadManifest().then(() => {
    for (const n of Object.keys(manifest)) if (!n.startsWith('bgm')) loadBuffer(n);
    for (const s of Object.values(SFX)) s.f.forEach(fileBuffer); // 테이블 소리 미리 받아 두기 (첫 소리가 늦지 않게)
    preloadPack(); // 고른 목소리(산타 등)도
    applyMusic();
  });
}

/** 터치 없이 조용히 소리 풀기 시도 (같은 사이트에서 이미 터치한 탭이면 브라우저가 허락하기도 함) → 풀렸으면 true */
export async function tryResume(ms = 350) {
  unlock();
  if (!ctx) return false;
  if (ctx.state !== 'running') { try { await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, ms))]); } catch {} }
  await new Promise((r) => setTimeout(r, 150)); // 배경음악 play() 결과를 잠깐 기다림
  return !isLocked();
}
/** 아직 소리가 막혀 있나 (오디오가 멈춰 있거나, 음악을 켜 뒀는데 재생이 거절됨) */
export function isLocked() {
  if (!ctx || ctx.state !== 'running') return true;
  const wantMusic = prefs.music && !prefs.muted && prefs.musicVolume > 0 && !document.hidden;
  return wantMusic && (!bgm || bgm.paused);
}
/** 소리를 아예 꺼 둔 사람인가 (그러면 '소리 켜기' 안내가 필요 없음) */
export const soundOff = () => prefs.muted && !prefs.music;

['pointerdown', 'touchstart', 'pointerup', 'touchend', 'click', 'keydown'].forEach((ev) => {
  window.addEventListener(ev, unlock, { once: false, passive: true, capture: true });
});

function playBuffer(buf, gain = 1) {
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const g = ctx.createGain();
  g.gain.value = gain;
  src.connect(g).connect(master);
  src.start();
}

// ── 합성 효과음 (파일이 없을 때) ─────────────────────
function noise(dur, { freq = 2000, q = 1, gain = 0.4, type = 'bandpass', attack = 0.003 } = {}) {
  const len = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain();
  const t = ctx.currentTime;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f).connect(g).connect(master);
  src.start();
}

function tone(freq, dur, { type = 'sine', gain = 0.25, at = 0 } = {}) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  const t = ctx.currentTime + at;
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(master);
  o.start(t); o.stop(t + dur + 0.05);
}

// 음높이가 뚝 떨어지는 짧은 타격음 (폰 스피커에서도 잘 들리는 300~1200Hz 대역)
function drop(f0, f1, dur, gain, at = 0, type = 'sine') {
  const o = ctx.createOscillator(); const g = ctx.createGain(); const t = ctx.currentTime + at;
  o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + 0.003); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.03);
}
// 나무 테이블을 손가락 마디로 '똑': 아주 짧은 충격을 나무의 울림 주파수 여러 개로 울린다 (모달 합성)
function woodHit(at = 0, g = 1) {
  const t = ctx.currentTime + at;
  const len = Math.floor(ctx.sampleRate * 0.012);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  const src = ctx.createBufferSource(); src.buffer = buf;
  const out = ctx.createGain(); out.gain.value = g;
  // 나무 판 울림: 낮은 '둥' + 가운데 '똑' + 높은 '딱'
  for (const [f, q, v] of [[310, 9, 1.0], [720, 10, 2.4], [1350, 12, 2.2], [2400, 14, 1.3]]) {
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f * (0.96 + Math.random() * 0.08); bp.Q.value = q;
    const gg = ctx.createGain(); gg.gain.value = v;
    src.connect(bp).connect(gg).connect(out);
  }
  out.connect(master);
  src.start(t);
}
// 점토 칩 하나가 '딱' 부딪히는 소리
function clack(at = 0, g = 1) {
  const f = 2600 + Math.random() * 1600;
  tone(f, 0.035, { type: 'triangle', gain: 0.22 * g, at });
  tone(f * 1.48, 0.025, { type: 'sine', gain: 0.1 * g, at: at + 0.004 });
  setTimeout(() => noise(0.025, { freq: 5200, q: 2.5, gain: 0.28 * g }), at * 1000);
}

const SYNTH = {
  // 카드 한 장이 펠트 위로 '착' 미끄러지는 소리
  deal: () => {
    noise(0.07, { freq: 2600 + Math.random() * 700, q: 0.7, gain: 0.7, attack: 0.004 });
    drop(1800, 900, 0.035, 0.22, 0, 'triangle');
    setTimeout(() => noise(0.05, { freq: 1400, q: 1.1, gain: 0.45 }), 40);
  },
  // 바닥 카드 뒤집기 (플랍·턴·리버): '착 착 착'
  flip: () => { for (let i = 0; i < 3; i++) setTimeout(() => { noise(0.06, { freq: 3000 + Math.random() * 900, q: 0.9, gain: 0.5, attack: 0.004 }); drop(900, 500, 0.05, 0.18); }, i * 130); },
  // 턴·리버: 번 카드를 빼고 한 장을 '착'
  flip1: () => { noise(0.05, { freq: 2000, q: 0.8, gain: 0.25 }); setTimeout(() => { noise(0.07, { freq: 3100, q: 0.9, gain: 0.55, attack: 0.004 }); drop(900, 480, 0.06, 0.2); }, 180); },
  // 딜러 버튼이 다음 자리로 미끄러짐
  button: () => { noise(0.12, { freq: 1800, q: 0.8, gain: 0.18, attack: 0.03 }); drop(700, 420, 0.05, 0.25, 0.12); },
  chip: () => { clack(0); clack(0.04, 0.7); },
  // 베팅·콜: 칩 몇 개를 툭툭 내려놓는 소리
  chips: () => { const n = 4 + Math.floor(Math.random() * 3); for (let i = 0; i < n; i++) clack(i * (0.03 + Math.random() * 0.025), 0.8 + Math.random() * 0.3); },
  // 팟을 가져올 때: 칩 더미가 와르르 모이는 소리 (조용한 방에서도 남김)
  collect: () => { for (let i = 0; i < 14; i++) clack(i * 0.035 + Math.random() * 0.02, 0.55 + Math.random() * 0.4); noise(0.35, { freq: 2200, q: 0.6, gain: 0.12, attack: 0.05 }); },
  check: () => SYNTH.knock(),
  // 폴드: 카드를 던지며 손바닥으로 판을 '툭, 툭' (폰 스피커에서도 또렷한 800~3000Hz 대역)
  fold: () => {
    noise(0.07, { freq: 3000, q: 0.8, gain: 0.3, attack: 0.015 }); // 휙
    const tap = (at, g) => {
      drop(1100, 480, 0.06, 0.55 * g, at);                        // 툭 (나무 울림)
      drop(2200, 1300, 0.025, 0.25 * g, at, 'triangle');           // 탁 (손바닥 닿는 순간)
      setTimeout(() => noise(0.04, { freq: 1600, q: 1.2, gain: 0.75 * g, attack: 0.001 }), at * 1000);
    };
    tap(0.09, 1); tap(0.21, 0.8);
  },
  // 홀덤 올인: 칩 더미를 앞으로 '스윽' 밀고 내려놓는 소리 (외침·요란함 없이)
  allinPush: () => {
    noise(0.22, { freq: 2000, q: 0.7, gain: 0.22, attack: 0.05 });
    for (let i = 0; i < 6; i++) clack(0.16 + i * 0.03, 0.7);
  },
  // 홀덤 올인 승부 시작: 낮고 조용한 심장 박동 두 번 (북 연타 대신)
  allinTension: () => { tone(55, 0.16, { type: 'sine', gain: 0.35 }); tone(50, 0.2, { type: 'sine', gain: 0.25, at: 0.18 }); },
  // 채팅 알림: 맑은 '띠링' (메신저 느낌, 짧고 작게)
  msg: () => { tone(1568, 0.12, { type: 'sine', gain: 0.13 }); tone(2093, 0.22, { type: 'sine', gain: 0.11, at: 0.09 }); },
  // 체크: 주먹으로 테이블을 '탁탁' (나무 두 번 · 폰 스피커에서 잘 들리는 대역)
  knock: () => { woodHit(0, 3.2); woodHit(0.15, 2.6); drop(1300, 700, 0.045, 0.3, 0); drop(1250, 680, 0.045, 0.25, 0.15); },
  // 자리에 앉기 · 일어나기
  sit: () => { drop(600, 300, 0.08, 0.3); clack(0.06, 0.5); },
  // 셔플: 카드 리플 (짧은 딸깍이 빠르게)
  shuffle: () => {
    for (let i = 0; i < 22; i++) setTimeout(() => noise(0.03, { freq: 2800 + Math.random() * 2200, q: 1.1, gain: 0.25 + Math.random() * 0.1 }), i * 22 + Math.random() * 8);
    setTimeout(() => noise(0.12, { freq: 1800, q: 0.6, gain: 0.4, attack: 0.01 }), 520);
  },
  // 감정 표현: 짧은 '띵'
  ding: () => { tone(1320, 0.18, { type: 'sine', gain: 0.16 }); tone(1760, 0.3, { type: 'sine', gain: 0.12, at: 0.08 }); },
  hmm: () => { tone(220, 0.25, { type: 'triangle', gain: 0.14 }); tone(196, 0.3, { type: 'triangle', gain: 0.12, at: 0.22 }); },
  gulp: () => { const o = ctx.createOscillator(); const g = ctx.createGain(); const t = ctx.currentTime; o.frequency.setValueAtTime(500, t); o.frequency.exponentialRampToValueAtTime(160, t + 0.18); g.gain.setValueAtTime(0.2, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.22); o.connect(g).connect(master); o.start(t); o.stop(t + 0.25); },
  allin: () => { for (let i = 0; i < 10; i++) tone(1800 + Math.random() * 1600, 0.06, { type: 'triangle', gain: 0.12, at: i * 0.03 }); tone(110, 0.5, { type: 'sawtooth', gain: 0.08 }); },
  // 12/29 내 차례 「띠링」: 작은 종 두 번, 끝을 길게 울림 (채팅 소리 msg 보다 낮고 길어서 구별됨)
  myturn: () => { for (const [f, at, d, g] of [[1047, 0, 0.3, 0.26], [1568, 0.13, 0.85, 0.28]]) { tone(f, d, { gain: g, at }); tone(f * 2, d * 0.55, { gain: g * 0.28, at }); tone(f * 3, d * 0.25, { gain: g * 0.1, at }); } },
  turn: () => { tone(880, 0.18, { gain: 0.18 }); tone(1320, 0.25, { gain: 0.14, at: 0.1 }); },
  win: () => { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.35, { type: 'triangle', gain: 0.16, at: i * 0.09 })); },
  lose: () => { tone(330, 0.2, { gain: 0.1 }); tone(262, 0.3, { gain: 0.1, at: 0.15 }); },
  tick: () => tone(1500, 0.04, { type: 'square', gain: 0.1 }),
  // 올인 도장: 쿵 + 금속성 충격
  stamp: () => {
    tone(55, 0.6, { type: 'sine', gain: 0.9 });
    tone(110, 0.25, { type: 'square', gain: 0.12 });
    noise(0.35, { freq: 1200, q: 0.5, gain: 0.45, type: 'lowpass' });
    noise(0.5, { freq: 6000, q: 2, gain: 0.08, attack: 0.02 });
  },
  // 플러시 이상: 올라가는 휘파람 + 폭발 + 반짝임
  boom: () => {
    const o = ctx.createOscillator(); const g = ctx.createGain(); const t = ctx.currentTime;
    o.type = 'sawtooth'; o.frequency.setValueAtTime(200, t); o.frequency.exponentialRampToValueAtTime(1600, t + 0.45);
    g.gain.setValueAtTime(0.001, t); g.gain.exponentialRampToValueAtTime(0.09, t + 0.4); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.55);
    setTimeout(() => {
      tone(45, 0.9, { type: 'sine', gain: 1 });
      tone(90, 0.5, { type: 'triangle', gain: 0.3 });
      noise(0.8, { freq: 800, q: 0.3, gain: 0.5, type: 'lowpass' });
      for (let i = 0; i < 16; i++) tone(2500 + Math.random() * 3000, 0.12, { type: 'sine', gain: 0.06, at: 0.1 + i * 0.05 });
    }, 450);
  },
  // 박수 (짧은 잡음 여러 번)
  clap: () => { for (let i = 0; i < 9; i++) setTimeout(() => noise(0.07, { freq: 1500 + Math.random() * 800, q: 1.2, gain: 0.35 }), i * 90 + Math.random() * 40); },
  // 바둑돌 놓는 소리 (나무판에 딱)
  stone: () => { tone(1100, 0.05, { type: 'triangle', gain: 0.35 }); noise(0.06, { freq: 3200, q: 2, gain: 0.3 }); tone(320, 0.08, { type: 'sine', gain: 0.25 }); },
  pop: () => { tone(900, 0.08, { type: 'sine', gain: 0.2 }); tone(1400, 0.1, { type: 'sine', gain: 0.15, at: 0.05 }); },
  tap: () => { tone(1250, 0.035, { type: 'triangle', gain: 0.1 }); tone(1850, 0.03, { type: 'sine', gain: 0.05, at: 0.012 }); },
  // 올인 승부 시작: 점점 커지는 스네어 롤 + 마지막 한 방
  drumroll: () => {
    for (let i = 0; i < 26; i++) setTimeout(() => noise(0.05, { freq: 2600, q: 0.7, gain: 0.05 + i * 0.012 }), i * 45);
    setTimeout(() => { tone(70, 0.5, { type: 'sine', gain: 0.6 }); noise(0.4, { freq: 1500, q: 0.4, gain: 0.35 }); }, 26 * 45);
  },
  // 리버를 쪼는 동안 심장 박동
  heartbeat: () => {
    for (let b = 0; b < 3; b++) {
      setTimeout(() => { tone(58, 0.16, { type: 'sine', gain: 0.8 }); tone(52, 0.2, { type: 'sine', gain: 0.6, at: 0.17 }); }, b * 620);
    }
  },
  // 카드가 확 뒤집힐 때 한 방
  impact: () => { tone(90, 0.45, { type: 'sine', gain: 0.55 }); noise(0.3, { freq: 900, q: 0.4, gain: 0.3, type: 'lowpass' }); },
  // 칩이 와르르 쏟아지는 소리
  coins: () => {
    for (let i = 0; i < 34; i++) {
      const t = i * (40 + Math.random() * 30);
      setTimeout(() => { tone(2000 + Math.random() * 2400, 0.07, { type: 'triangle', gain: 0.1 }); if (i % 3 === 0) noise(0.04, { freq: 5000, gain: 0.06 }); }, t);
    }
  },
  // 승리 팡파르 (브라스 느낌: 톱니파 + 저역 통과)
  fanfare: () => {
    const notes = [[523, 0], [659, 0.12], [784, 0.24], [1047, 0.38], [784, 0.62], [1047, 0.74]];
    for (const [f, at] of notes) {
      const o = ctx.createOscillator(); const g = ctx.createGain(); const lp = ctx.createBiquadFilter();
      const t = ctx.currentTime + at; const d = at >= 0.74 ? 0.9 : 0.22;
      o.type = 'sawtooth'; o.frequency.value = f; lp.type = 'lowpass'; lp.frequency.value = 2400;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.12, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + d);
      o.connect(lp).connect(g).connect(master); o.start(t); o.stop(t + d + 0.05);
    }
    tone(262, 1.4, { type: 'triangle', gain: 0.12, at: 0.74 });
  },
};

// 음성 파일이 없을 때 쓰는 기기 음성(TTS) 문구
const TTS = {
  v_h0: '하이카드', v_h1: '원페어', v_h2: '투페어', v_h3: '트리플', v_h4: '스트레이트',
  v_h5: '플러시!', v_h6: '풀하우스!', v_h7: '포카드!', v_h8: '스트레이트 플러시!', v_h9: '로열 스트레이트 플러시!',
  e_angry: '아 진짜 열받네!', e_happy: '나이스!', e_mock: '쫄리냐?', e_laugh: '크하하하!', e_cry: '아이고 내 칩',
};
let koVoice = null;
function pickVoice() {
  try {
    const vs = speechSynthesis.getVoices() || [];
    koVoice = vs.find((v) => /^ko/i.test(v.lang) && /Yuna|유나|Google|Heami|SunHi/i.test(v.name)) || vs.find((v) => /^ko/i.test(v.lang)) || null;
  } catch {}
}
if (window.speechSynthesis) { pickVoice(); try { speechSynthesis.addEventListener('voiceschanged', pickVoice); } catch {} }
function speak(text, rate = 1.05) {
  try {
    if (!window.speechSynthesis || hushed('say')) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ko-KR'; u.rate = rate; u.volume = Math.min(1, prefs.volume + 0.2);
    if (koVoice) u.voice = koVoice;
    speechSynthesis.speak(u);
  } catch {}
}

// ── 섯다 외치기 ("삥!" "따당!" …): /sounds/seotda_<말>.mp3 가 있으면 그 파일, 없으면 기기 음성 ──
const fileKnown = {};
async function hasFile(name) {
  if (fileKnown[name] !== undefined) return fileKnown[name];
  if (manifest && manifest[name]) return (fileKnown[name] = true);
  try { const r = await fetch('/sounds/' + name + '.mp3', { method: 'HEAD' }); fileKnown[name] = r.ok; } catch { fileKnown[name] = false; }
  return fileKnown[name];
}
let calloutChain = Promise.resolve();
export function callout(name, text) {
  if (!unlocked || prefs.muted || !voiceOK() || hushed(name)) return;
  // 여러 사람이 연달아 해도 겹치지 않게 줄 세운다 (한 마디 + 잠깐 쉼)
  calloutChain = calloutChain.then(async () => {
    if (await hasFile(name)) {
      if (manifest && !manifest[name]) manifest[name] = name + '.mp3';
      await play(name, 1.1);
      await new Promise((r) => setTimeout(r, 650));
    } else {
      speak(text, 1.1);
      await new Promise((r) => setTimeout(r, 520));
    }
  }).catch(() => {});
}

/** 짧은 말을 기기 음성으로 (섯다 족보 등 파일이 없는 말) */
export function say(text) {
  if (!unlocked || prefs.muted || !voiceOK()) return;
  speak(text);
}

/** name: 효과음 이름 (deal, chip, check …) 또는 음성 이름 (v_call …, e_angry …) */
// 친구 방(조용한 방)에서는 연출용 큰 소리를 내지 않는다: 홀덤에만 집중 (카드·칩·노크·차례·채팅 알림만)
const DRAMA = new Set(['heartbeat', 'impact', 'drumroll', 'allinTension', 'boom', 'fanfare', 'coins', 'stamp', 'lose']); // 'collect'(팟 가져오기)는 남김
// 같은 순간 여러 곳에서 같은 소리를 부르면 겹쳐서 지저분하다: 카드 뒤집는 소리는 0.25초 안에 한 번만, 다른 소리도 같은 이름은 0.09초 안에 한 번만
const CARD_SND = new Set(['flip', 'flip1', 'reveal']);
const lastAt = {};
// 나갔다 온 직후에는 밀린 소리를 내지 않는다 (내 차례 소리만). 창이 내려가 있을 때는 내 차례 · 재촉만
let holdUntil = 0;
export function hold(ms) { holdUntil = Math.max(holdUntil, performance.now() + ms); }
export const held = () => performance.now() < holdUntil;
const TURN_SND = new Set(['turn', 'myturn']);
const hushed = (name) => (held() && !TURN_SND.has(name)) || (document.hidden && ((!TURN_SND.has(name) && name !== 'tick') || !ctx || ctx.state !== 'running'));
document.addEventListener('visibilitychange', () => { if (document.hidden) { try { speechSynthesis.cancel(); } catch { /* 없음 */ } } });
// by: 전용 목소리가 있는 캐릭터가 한 말이면 그 목소리 팩 이름 (예: 'jaeuk') — 듣는 사람 설정과 상관없이 그 목소리로 난다
export async function play(name, gain = 1, by = '') {
  if (!unlocked || prefs.muted || !ctx || hushed(name)) return;
  const now = performance.now(), key = CARD_SND.has(name) ? 'card' : name;
  if (now - (lastAt[key] || -1e9) < (key === 'card' ? 250 : 90)) return;
  lastAt[key] = now;
  if (hush() && DRAMA.has(name)) return;
  // 표정 소리(e_)는 사람이 일부러 누른 것이라 친구 방에서도 난다 (12/28) · 콜 · 다이 음성(v_)만 친구 방에서 기본 꺼짐
  //  전용 목소리 캐릭터가 한 말은 친구 방에서도 난다 (12/31) · 설정에서 음성을 끄면 안 남
  if (name.startsWith('v_') && !(by ? prefs.voice : voiceOK())) return;
  if (name.startsWith('e_') && !prefs.voice) return;
  if (COMBO[name]) { COMBO[name](gain); return; }
  if (by && await playPack(name, gain, by)) return;
  if (SFX[name] && await playSfx(name, gain)) return;
  if (name.startsWith('v_') && await playPack(name, gain, '')) return;
  if (!manifest) await loadManifest();
  const buf = await loadBuffer(name);
  if (buf) { playBuffer(buf, gain); return; }
  if (SYNTH[name]) SYNTH[name]();
  else if (TTS[name]) speak(TTS[name]);
}

// 고른 목소리로 콜·다이 등을 말한다 (기본이면 false → 원래 파일)
async function playPack(name, gain, by) {
  if (by) { const b = await packBuffer(by, name); if (b) { playSample(b, gain, 1); return true; } }
  const pk = curPack();
  if (pk.id === 'basic') return false;
  if (!pk.files) return false;
  const b = await packBuffer(pk.id, name);
  if (!b) return false; // 못 받으면 기본 목소리
  playSample(b, gain, 1);
  if (pk.bell) sleighBell(b.duration);
  return true;
}
// 고른 목소리 파일: 받는 중이면 끝날 때까지 기다린다 (처음 한 번은 조금 늦을 수 있음 · 고르면 미리 받아 둔다)
const VOICE_NAMES = ['v_call', 'v_fold', 'v_check', 'v_bet', 'v_raise', 'v_allin', 'v_win', ...Array.from({ length: 10 }, (_, i) => 'v_h' + i)];
const packBufs = {};
function packBuffer(id, name) {
  const f = `voice/${id}/${name}.mp3`;
  if (!(f in packBufs)) packBufs[f] = fetch('/sounds/' + f).then((r) => (r.ok ? r.arrayBuffer() : null)).then((a) => (a ? ctx.decodeAudioData(a) : null)).catch(() => null)
    .then((b) => { if (!b) delete packBufs[f]; return b; }); // 못 받았으면 다음에 다시 받는다 (12/31)
  return packBufs[f];
}
/** 전용 목소리 캐릭터가 테이블에 앉으면 미리 받아 둔다 */
const EMOTE_VOICES = ['goodfold', 'nice', 'laugh', 'clap', 'think', 'sweat', 'angry', 'cry', 'mock', 'gg', 'shock', 'sorry', 'sleepy', 'cool'].map((k) => 'e_' + k);
export function preloadVoice(id) { if (ctx && prefs.voice) [...VOICE_NAMES, ...EMOTE_VOICES].forEach((n) => packBuffer(id, n)); }
function preloadPack() { const pk = curPack(); if (ctx && pk.files) VOICE_NAMES.forEach((n) => packBuffer(pk.id, n)); }
// 루돌프: 말끝에 작은 썰매 방울 '찰랑'
function sleighBell(at = 0) {
  [0, 0.07, 0.13, 0.2].forEach((d, i) => { tone(2350 + (i % 2) * 380, 0.22, { type: 'triangle', gain: 0.05, at: at + d }); tone(3520 + (i % 2) * 300, 0.12, { type: 'sine', gain: 0.025, at: at + d }); });
}

/** 게임 기록 한 줄 → 소리 */
export function playForEvent(e, { isMe = false, iWon = false, by = '' } = {}) {
  switch (e.type) {
    case 'blind': play('chip'); break;
    case 'fold': play('fold'); play('v_fold', 1, by); break;
    case 'check': play('knock'); play('v_check', 1, by); break;
    case 'call': play('chips'); play('v_call', 1, by); break;
    case 'bet': play('chips'); play('v_bet', 1, by); break;
    case 'raise': play('chips'); play('v_raise', 1, by); break;
    case 'allin': play('allinPush'); if (by) play('v_allin', 1, by); break; // 홀덤: 외치는 음성·요란한 소리 없이 (전용 목소리 캐릭터만 외침)
    case 'street': play(e.board && e.board.length > 3 ? 'flip1' : 'flip'); break; // 플랍은 착착착, 턴·리버는 한 장
    case 'end': if (iWon) play('v_win', 1, by); break; // 칩·팡파르는 승리 연출(celebrate)에서
    default: break;
  }
  return isMe;
}

/** 보이스톡 중에는 게임 소리와 음악을 줄인다 (아이폰은 마이크를 켜면 통화 모드로 바뀌어 게임 소리가 커지므로 더 줄임) */
export function setCall(on, ios = false) {
  inCall = !!on; callGain = ios ? 0.35 : 0.55;
  applyVolume();
}
