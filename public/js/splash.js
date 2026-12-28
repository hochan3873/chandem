// 첫 로딩 화면(스플래시): 글꼴·메인 그림·소리를 미리 받으면서 진행 막대를 채우고,
// 다 되면 "화면을 터치해서 시작" → 그 터치로 소리를 풀어서(자동 재생 막힘 해결) 메인 배경음악이 바로 나온다.
// 새로 열 때마다 뜬다 (브라우저가 터치 전엔 소리를 막아서). 단, 이 탭에서 이미 소리를 풀었으면 숨긴 채로
// 조용히 풀기를 먼저 해 보고 안 될 때만 보여 준다. 전에 와 본 사람은 진행 막대 없이 바로 "터치해서 시작" (찬덤 홀덤은 캐릭터 영상이 끝난 뒤).
// 로딩 화면을 건너뛰었는데도 소리가 막혀 있으면 오른쪽 아래에 "소리 켜기" 버튼을 띄운다.
import * as sound from './sound.js';
import { reduceMotion } from './settings.js';
import { activeSeason, syncHub } from '/langbang/season.js'; // 랑방 시즌 테마(할로윈 등): 기간이면 시즌 로딩 그림 · 시즌 키 아트 (허브 카드 그림 값도 여기서 새로 적는다)

const html = document.documentElement;
const el = document.getElementById('splash');
const FAST_MS = 600;       // 이 안에 다 받으면 진행 막대를 건너뜀
const MAX_MS = 6000;       // 느린 인터넷이어도 이만큼 지나면 시작할 수 있게
const ITEM_MAX_MS = 5000;  // 파일 하나 최대 대기

const HOLDEM = html.dataset.app === 'holdem'; // 찬덤 홀덤 앱: 홀덤 로딩 화면
const TIPS_HOLDEM = [
  '팁: 방을 만들고 카톡으로 링크만 보내면 친구들과 바로 한 판',
  '팁: 혼자일 땐 연습 테이블에서 동물 친구들과 실력을 키워요',
  '팁: 매일 출석 체크하면 칩을 받아요',
  '팁: 모두 다이로 끝난 판은 계속했다면 나왔을 카드가 흐리게 펼쳐져요',
  '팁: 테이블 위 메뉴 → 기록에서 지난 판을 다시 볼 수 있어요',
  '팁: 매일 밤 9시 정기 토너먼트! 10분 전에 알림을 받을 수 있어요',
  '팁: 가로 버튼을 누르면 넓은 가로 테이블로 볼 수 있어요',
];
const TIPS = HOLDEM ? TIPS_HOLDEM : [
  '팁: 랑방 대전은 상성 맞는 팀이 유리해요',
  '팁: 매일 출석 체크하면 랑방 코인을 받아요. 7일째엔 300개!',
  '팁: 친구에게 초대 링크만 보내면 가입 없이 바로 같이 놀 수 있어요',
  '팁: 혼자일 땐 홀덤 연습 테이블에서 동물 친구들과 한 판!',
  '팁: 섯다는 세 장 섯다도 있어요. 좋은 두 장을 자동으로 골라 줘요',
  '팁: 오목에서 흑은 삼삼 금지! 로그인하면 티어가 올라가요',
  '팁: 로그인하면 전적과 랭킹이 쌓여요',
  '팁: 설정에서 배경음악·진동을 끄고 켤 수 있어요',
  '팁: 앱 설치를 하면 전체 화면으로 더 편하게 놀 수 있어요',
];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const SSN = (() => { try { syncHub(); return activeSeason(); } catch { return null; } })();
const lbArt0 = () => { let n = 1; try { n = Math.trunc(Number(JSON.parse(localStorage.getItem('langbang:chapter') || '1'))); } catch {} return n >= 1 && n <= 8 ? `/img/lb/keyart${n}.webp` : '/img/lb/keyart1.webp'; };
const lbArt = () => (SSN && SSN.keyart) || lbArt0();
const WINTER_SP = HOLDEM && html.classList.contains('sp-winter'); // 겨울 로딩 그림 (index.html 머리말이 정함)
const spArt = HOLDEM ? (WINTER_SP ? '/img/holdem/splash-winter.webp' : '/img/holdem/splash.webp?v=2') : (SSN && SSN.splash) || '/img/splash2.webp';
if (!HOLDEM && SSN && SSN.splash && el) { const a = el.querySelector('.sp-art'); if (a) a.style.backgroundImage = `url('${SSN.splash}')`; }

// 찬덤 홀덤: 캐릭터 영상. 첫 장면이 로딩 그림과 같아서 그림 위에 겹쳐 틀면 그림이 살아 움직이는 것처럼 보인다.
// 한 번만 튼다. 영상은 카메라가 다가가며 끝나서 마지막 장면에 그대로 멈추면 확대된 채 카드가 떠 있어 어색하다(사용자 12/08 "애매하게 끝나")
// → 끝나기 1초 전부터 같은 그림을 마지막 장면과 같은 크기로 밑에 깔고, 영상은 흐려지며 그림이 원래 크기로 물러나 로딩 그림에서 끝난다.
// 화면 흔들림 줄이기·데이터 절약·느린 인터넷이거나 자동 재생이 막히면 그림만.
// 영상: Kling 3.0으로 로딩 그림(splash.webp)을 움직이게 만든 5초짜리 (720x1280, 소리 없음, 약 700KB). 끄려면 '' 로.
// 영상이 도는 동안은 "터치해서 시작"을 미뤄서 끝까지 보이게 한다 (전에 와 본 사람은 시작 글자가 바로 떠서, 영상이 돌기도 전에 눌러 그림만 봤음).
// 못 틀면 바로 · 3초 안에 재생이 안 시작되면 그만 기다림(늦게라도 돌면 그대로 보임) · 길어도 9초면 시작할 수 있다.
const HOLDEM_VID = '/img/holdem/splash.mp4?v=1';
const VID_START_MS = 3000; // 이 안에 재생이 시작 안 되면 기다리지 않음
const VID_PLAY_MS = 5600;  // 재생이 시작되고 이만큼 지나면 끝난 걸로 (영상 5초 · 중간에 멈칫해도)
const VID_MAX_MS = 9000;   // 무슨 일이 있어도 이만큼이면 시작할 수 있게
const END_LEAD_S = 1.0;    // 영상이 끝나기 이만큼(초) 전부터 그림으로 넘긴다
const END_PULL_MS = 1400;  // 그림이 원래 크기로 물러나는 시간 (style.css .sp-still.go 와 같게) — 다 물러나면 '터치해서 시작'
// 영상 마지막 장면(카메라가 다가간 모습)이 로딩 그림보다 얼마나 커졌나: 영상 픽셀(720x1280) (368, 680) 을 중심으로 1.18배
const END_ZOOM = 1.18; const END_CX = 368; const END_CY = 680;
// 영상을 틀면 '시작해도 되는 때'를 알려 주는 약속(Promise)을, 안 틀면 null 을 돌려준다
// 영상 먼저 (사장님 12/09 "그냥 없애고 바로 영상이 뜨게"): 영상이 도는 동안은 html.sp-vf 로 제목 · 팁 · 막대 · 위아래 어둡게를 숨기고 영상만 밝게.
//  보통은 index.html 이 페이지를 읽는 도중에 이미 틀어 둔 영상을 이어받는다 (앱을 켜자마자 영상). 없으면(소리를 조용히 풀려다 실패한 경우 등) 여기서 만든다.
//  영상이 끝나 갈 때 sp-vf 를 떼서 제목과 '화면을 터치해서 시작'이 서서히 나타난다. 못 틀면 바로 원래 로딩 화면.
function holdemVideo() {
  const art = HOLDEM_VID && HOLDEM && !WINTER_SP && el && el.querySelector('.sp-art');
  if (!art) return null;
  let v = art.querySelector('video.sp-vid');
  if (!v) {
    const c = navigator.connection;
    if (reduceMotion() || (matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) || (c && (c.saveData || /2g|3g/.test(c.effectiveType || '')))) return null; // 3G 이하: 영상(약 700KB)이 다른 파일 받기를 늦추므로 그림만
    v = document.createElement('video');
    v.className = 'sp-vid';
    v.muted = true; v.defaultMuted = true; v.playsInline = true; v.autoplay = true; v.preload = 'auto';
    v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', ''); v.setAttribute('aria-hidden', 'true');
    v.disablePictureInPicture = true;
    v.src = HOLDEM_VID;
    art.appendChild(v);
  }
  // 기다리는 시간은 영상을 틀기 시작한 때부터 (index.html 이 먼저 틀었으면 그때부터)
  const t0 = Number(v.getAttribute('data-t0')) || performance.now();
  const left = (ms) => Math.max(0, ms - (performance.now() - t0));
  html.classList.add('sp-vf');
  art.classList.add('has-vid'); // 그림 확대 움직임 끔 (영상을 못 틀어도 그대로 — 그림이 갑자기 커졌다 작아지지 않게)
  el.classList.add('art-in');
  return new Promise((resolve) => {
    const timers = [];
    let started = false;
    const uiIn = () => html.classList.remove('sp-vf'); // 제목 · 팁 · 막대가 서서히 나타남
    const fin = (why) => { timers.forEach(clearTimeout); uiIn(); resolve(why); };
    const drop = () => { v.remove(); fin('dropped'); };
    // 끝맺음: 마지막 장면과 같은 크기의 그림을 영상 밑에 깔고 → 영상은 흐려지고 그림은 원래 크기로 물러남
    let ending = false;
    const endSoft = () => {
      if (ending || !v.isConnected) return;
      ending = true;
      uiIn(); // 그림이 물러나는 동안 제목이 함께 나타남
      const still = document.createElement('div');
      still.className = 'sp-still';
      const W = art.clientWidth; const H = art.clientHeight;
      const k = Math.max(W / 720, H / 1280); // 영상(cover)이 화면에서 커진 비율
      still.style.transformOrigin = `${(W / 2 + (END_CX - 360) * k).toFixed(1)}px ${(H / 2 + (END_CY - 640) * k).toFixed(1)}px`;
      still.style.transform = `scale(${END_ZOOM})`;
      art.insertBefore(still, v);
      void still.offsetWidth; // 커진 채로 한 번 그린 뒤에 물러나기 시작
      still.style.transform = '';
      still.classList.add('go');
      v.classList.add('out');
      setTimeout(() => v.remove(), 900);
      timers.push(setTimeout(() => fin('ended'), END_PULL_MS));
    };
    const onPlay = () => {
      v.classList.add('on');
      // 재생이 시작되고 VID_PLAY_MS 가 지나면 끝난 걸로 (이어받은 영상은 이미 돈 만큼 빼고)
      if (!started) { started = true; timers.push(setTimeout(() => fin('long'), Math.max(0, VID_PLAY_MS - (v.currentTime || 0) * 1000))); }
    };
    v.addEventListener('playing', onPlay);
    v.addEventListener('timeupdate', () => { if (v.duration > 2 && v.currentTime >= v.duration - END_LEAD_S) endSoft(); });
    v.addEventListener('ended', endSoft, { once: true }); // 혹시 끝 1초 전을 못 잡았으면 끝에서라도
    v.addEventListener('error', drop, { once: true });
    timers.push(setTimeout(() => { if (!started) fin('slow'); }, left(VID_START_MS)));
    timers.push(setTimeout(() => fin('max'), left(VID_MAX_MS)));
    // 이어받은 영상이 이 파일을 받는 사이에 이미 틀어졌거나 · 끝났거나 · 실패했을 수 있다
    if (v.error) { drop(); return; }
    if (v.ended) { started = true; timers.forEach(clearTimeout); timers.length = 0; endSoft(); return; } // 이미 끝남: 기다릴 것 없이 바로 끝맺음만
    if (v.classList.contains('on') || (!v.paused && v.readyState >= 3)) onPlay();
    const p = v.play(); // 이미 도는 중이면 아무 일 없음
    if (p && p.catch) p.catch(() => { if (!started) drop(); }); // 자동 재생이 막힘 (아이폰 저전력 모드 등) → 그림만, 바로 시작
  });
}

// ── 소리 켜기 (소리가 막혀 있을 때만) ──
function soundPill() {
  if (sound.soundOff() || (navigator.webdriver && !/[?&]splash\b/.test(location.search))) return;
  let pill = null;
  const check = () => {
    if (!sound.isLocked()) { if (pill) { pill.remove(); pill = null; } return; }
    if (pill) return;
    pill = document.createElement('button');
    pill.id = 'snd-pill';
    pill.type = 'button';
    pill.innerHTML = '소리 켜기';
    pill.setAttribute('aria-label', '소리 켜기');
    pill.onclick = () => { sound.unlock(); setTimeout(check, 400); };
    document.body.appendChild(pill);
  };
  setTimeout(check, 900);
  window.addEventListener('gw:audio', () => setTimeout(check, 200));
  window.addEventListener('click', () => setTimeout(check, 500), true);
}

// 랑방 대전에서 뒤로 가기로 막 나왔으면(2.5초 안) 작은 "랑방 대전으로 돌아가기" 알림 (자동 이동 없음)
function lbReturnToast() {
  let t = 0; try { t = Number(sessionStorage.getItem('lb_active') || 0); } catch {}
  const nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
  if (!t || Date.now() - t > 2500 || !(nav && nav.type === 'back_forward')) return;
  try { sessionStorage.removeItem('lb_active'); } catch {}
  const b = document.createElement('button');
  b.type = 'button'; b.id = 'lb-back-toast';
  b.textContent = '랑방 대전으로 돌아가기';
  b.style.cssText = 'position:fixed;left:50%;bottom:calc(88px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:9999;padding:12px 18px;border-radius:99px;border:2px solid #000;background:#221638;color:#ffd23f;font-weight:900;font-size:14px;box-shadow:0 6px 18px rgba(0,0,0,.45)';
  b.onclick = () => { location.href = '/langbang/'; };
  document.body.appendChild(b);
  setTimeout(() => b.remove(), 6000);
}
window.addEventListener('pageshow', (e) => { if (e.persisted) { const sp = document.getElementById('splash'); if (sp) sp.remove(); html.classList.remove('splashing', 'splash-quiet', 'splash-fast', 'sp-vf'); try { lbReturnToast(); } catch {} } });
async function start() {
  try { lbReturnToast(); } catch {}
  if (!el || !html.classList.contains('splashing')) { if (el) el.remove(); soundPill(); return; }
  // 강성구 키우기에서 로그인하러 온 사람: 로그인 창이 바로 보이게 로딩 화면 없이
  if (/[?&]next=sunggu/.test(location.search)) { el.remove(); html.classList.remove('splashing', 'splash-quiet', 'sp-vf'); window.__gwSplash = { ready: true, quiet: true }; return; }
  // 이 탭에서 이미 소리를 풀었으면: 숨긴 채 조용히 풀어 보고, 되면 로딩 화면 없이 바로
  if (html.classList.contains('splash-quiet')) {
    if (await sound.tryResume()) { el.remove(); html.classList.remove('splashing', 'splash-quiet', 'sp-vf'); window.__gwSplash = { ready: true, quiet: true }; soundPill(); return; }
    html.classList.remove('splash-quiet');
    html.classList.add('splash-fast');
  }
  let vidGate = null;
  try { vidGate = holdemVideo(); } catch {}
  if (!vidGate) html.classList.remove('sp-vf'); // 영상을 안 틀면 제목 · 팁을 바로 (머리말이 영상 먼저로 정해 뒀어도)
  const t0 = performance.now();
  const bar = el.querySelector('.sp-bar i');
  const pctEl = el.querySelector('[data-sp-pct]');
  const whatEl = el.querySelector('[data-sp-what]');
  const tipEl = el.querySelector('[data-sp-tip]');

  // ── 팁 돌리기 ──
  let tipI = Math.floor(Math.random() * TIPS.length);
  tipEl.textContent = TIPS[tipI];
  const tipTimer = setInterval(() => {
    tipEl.classList.add('swap');
    setTimeout(() => { tipI = (tipI + 1) % TIPS.length; tipEl.textContent = TIPS[tipI]; tipEl.classList.remove('swap'); }, 250);
  }, 2600);

  // ── 미리 받기 ──
  const withTimeout = (p) => Promise.race([p.catch(() => {}), new Promise((r) => setTimeout(r, ITEM_MAX_MS))]);
  const img = (src, onErr) => new Promise((res) => {
    const i = new Image();
    i.onload = () => { if (i.decode) i.decode().then(res, res); else res(); };
    i.onerror = () => { if (onErr) onErr(); res(); };
    i.src = src;
  });
  const font = (spec) => (document.fonts && document.fonts.load ? document.fonts.load(spec, '찬이의 게임월드 ABC') : Promise.resolve());
  const get = (url) => fetch(url, { cache: 'force-cache' }).then((r) => r.blob());
  const audioReady = (src) => new Promise((res) => {
    const a = new Audio();
    a.preload = 'auto';
    a.muted = true;
    a.oncanplay = res; a.onerror = res; // 앞부분만 받아 두면 충분 (전체 곡을 기다리지 않음)
    a.src = src;
    a.load();
  });
  setTimeout(() => el.classList.add('art-in'), 1500);
  const jobs = HOLDEM ? [
    ['그림', img(spArt, () => { if (!vidGate) el.classList.add('no-art'); el.classList.add('art-in'); }).then(() => el.classList.add('art-in'))],
    ['글꼴', font("400 1em 'Jua'")],
    ['글꼴', font("700 1em 'Noto Sans KR'")],
    ['그림', img('/img/logo/holdem.webp?v=2')],
    ['그림', img('/img/holdem/table.webp')],
    ['그림', img('/img/holdem/card-back.webp')],
    ['소리', get('/sounds/manifest.json')],
    ['소리', audioReady('/sounds/bgm_holdem.mp3')],
  ] : [
    ['그림', img(spArt, () => el.classList.add('no-art', 'art-in')).then(() => el.classList.add('art-in'))],
    ['글꼴', font("400 1em 'Black Han Sans'")],
    ['글꼴', font("700 1em 'Noto Sans KR'")],
    ['그림', img('/img/gw2-icon-192.png')],
    ['그림', img('/img/bg-lobby.webp')],
    ['그림', img(lbArt())],
    ['그림', img('/img/games/holdem.webp')],
    ['그림', img('/img/games/seotda.webp')],
    ['그림', img('/img/games/omok.webp')],
    ['소리', get('/sounds/manifest.json')],
    ['소리', audioReady('/sounds/bgm_hub.mp3')],
  ];
  let done = 0;
  let shown = 0;           // 화면에 보이는 진행률 (부드럽게 따라감)
  let target = 0;
  let fast = true;
  const total = jobs.length;
  for (const [what, p] of jobs) {
    withTimeout(p).then(() => {
      done++;
      target = done / total;
      if (whatEl && done < total) whatEl.textContent = `${what} 받는 중… (${done}/${total})`;
    });
  }
  // 느리면(0.6초 넘으면) 진행 막대 보이기
  const slowTimer = setTimeout(() => { fast = false; el.classList.add('loading'); }, FAST_MS);

  let raf = 0;
  const tick = () => {
    shown += (target - shown) * 0.18 + (target > shown ? 0.002 : 0);
    if (shown > target) shown = target;
    const pct = Math.round(shown * 100);
    bar.style.width = pct + '%';
    pctEl.textContent = pct + '%';
    if (done >= total && (fast || shown >= 0.999)) { finishLoading(); return; }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  const maxTimer = setTimeout(() => { target = 1; done = total; }, MAX_MS);
  if (html.classList.contains('splash-fast')) setTimeout(() => finishLoading(), 0); // 받기는 뒤에서 계속

  let loaded = false;
  let ready = false;
  function finishLoading() {
    if (loaded) return;
    loaded = true;
    cancelAnimationFrame(raf);
    clearTimeout(slowTimer); clearTimeout(maxTimer);
    bar.style.width = '100%'; pctEl.textContent = '100%';
    if (!vidGate) { showReady(); return; }
    el.classList.remove('loading'); // 영상이 끝날 때까지는 진행 막대 없이 영상만
    vidGate.then(showReady, () => showReady());
  }
  function showReady(vid) {
    if (ready) return;
    ready = true;
    el.classList.add('ready');
    el.setAttribute('aria-label', '화면을 터치해서 시작');
    window.__gwSplash = { ready: true, ms: Math.round(performance.now() - t0), fast, returning: html.classList.contains('splash-fast'), vid: typeof vid === 'string' ? vid : 'none' };
    try { localStorage.setItem('gw:seenSplash', '1'); } catch {}
  }

  // ── 터치해서 시작 ──
  let closed = false;
  function go(e) {
    if (!ready || closed) return;
    if (e && e.type === 'keydown' && !['Enter', ' ', 'Spacebar'].includes(e.key)) return;
    closed = true;
    sound.unlock(); // 이 터치 안에서 소리 풀기 → 메인 배경음악 시작
    try { sessionStorage.setItem('gw:splashed', '1'); } catch {}
    clearInterval(tipTimer);
    el.classList.add('done');
    const end = () => { el.remove(); html.classList.remove('splashing', 'splash-fast', 'sp-vf'); window.dispatchEvent(new Event('gw:splash-done')); soundPill(); };
    if (window.gwSettings && window.gwSettings.reduceMotion()) end(); else setTimeout(end, 460);
  }
  el.addEventListener('click', go);
  el.addEventListener('keydown', go);
  el.focus({ preventScroll: true });
}

start();
