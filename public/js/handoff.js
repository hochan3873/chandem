// 브라우저 옮겨 가기 — 카톡 · 인스타 · 라인 같은 앱 안 화면이나 삼성 인터넷 등에서 열면 크롬(안드로이드) · 사파리(아이폰)로 자동으로 옮긴다
//  앱 안 화면에서는 '앱 설치(홈 화면에 추가)'가 안 되고, 화면이 꺼지면 게임이 자주 끊긴다.
//  앱 안 화면과 크롬 · 사파리는 저장 공간이 따로라서, 옮기기 직전에 로그인 · 칩 · 진행 기록을 서버에 10분만 맡기고(/api/handoff)
//  새 브라우저가 주소의 ?ho= 번호로 한 번 찾아간다 (server/handoff.js). 찾아가면 서버에서 바로 지운다.
//  찬덤 허브(index.html → app.js)와 랑방 대전(langbang/index.html)이 같이 쓴다. 여기서 무슨 일이 나도 게임은 그냥 열려야 한다.
//
//  어떻게 옮기나 (2026-12 기준)
//   · 카카오톡: 아이폰 kakaotalk://web/openExternal (기본 브라우저 = 보통 사파리) · 안드로이드 intent (찬덤 앱이 깔려 있으면 앱, 없으면 기본 브라우저)
//   · 라인: 주소에 openExternalBrowser=1 을 붙이면 라인이 바깥 브라우저로 연다
//   · 그 밖의 앱 (인스타 · 페이스북 · 네이버 · 밴드 …): 안드로이드는 intent (잘 열리는 앱만 자동) · 아이폰은 자동으로 못 나가서 버튼(x-safari-https, iOS 17+) + 메뉴 안내
//   · 삼성 인터넷 · 웨일 · 파이어폭스 등 크롬이 아닌 안드로이드 브라우저: 크롬 intent (크롬이 없으면 ?from=nochrome 으로 돌아와 그대로 쓴다)
//  무한 반복 막기: 탭마다 자동은 한 번(escTried) · 옮겨 온 화면이 또 앱 안 화면이면 크롬을 콕 집는다(bounced) · from=nochrome 이면 다시 안 보낸다
//
//  아이폰 홈 화면 아이콘 이어받기 (pairSetup · pairArm · pairClaim, 맨 아래): 아이콘도 사파리와 저장 공간이 따로라서 같은 방법으로 넘겨준다

const KEY_OK = /^(chandem:|gw:|langbang:|lb:)/;
// 이 브라우저에만 해당하는 것 (설치 여부 · 알림 구독 · 이 브라우저에서 고른 것) → 옮기지 않는다
const KEY_SKIP = /^(chandem:installed:|chandem:installAsk|chandem:instNudge|chandem:noChrome|chandem:stayBrowser|chandem:pair|langbang:appInstalled|langbang:push|langbang:visits)/;
// 꼭 챙길 것 (크기가 넘쳐도 마지막까지 남긴다): 로그인 · 기기 계정 · 손님 칩 · 이름 · 방 자리 · 랑방 진행
const KEY_MUST = /^(chandem:auth$|gw:device$|chandem:guest$|chandem:name$|chandem:avatar$|chandem:session:|langbang:guest|langbang:snap$)/;
const MAX_BYTES = 360 * 1024; // 서버 한도(400KB)보다 조금 작게
const MAX_KEYS = 550; // 서버 한도 600

const ESC_TRIED = 'chandem:escTried'; // 이 탭에서 자동으로 한 번 옮겨 봤다 (또 자동으로 하지 않는다)
const STAY_HERE = 'chandem:stayHere'; // 앱 안 화면에서 「그냥 여기서 할게요」 (이 탭 동안)
const STAY_BROWSER = 'chandem:stayBrowser'; // 삼성 인터넷 등에서 「그냥 여기서 할게요」 (이 브라우저에서 계속)
const NO_CHROME = 'chandem:noChrome'; // 크롬이 없는 폰 (이 탭에서 크롬으로 보냈다가 돌아옴)

// 앱 안 화면: [알아보는 표시, 이름, 종류, 안드로이드에서 자동으로 옮기나]
//  (intent 주소를 못 여는 앱 안 화면은 오류 화면이 뜰 수 있어서, 잘 열린다고 알려진 앱만 자동 · 나머지는 버튼과 메뉴 안내)
export const IN_APPS = [
  [/KAKAOTALK/i, '카카오톡', 'kakao', true],
  [/\bLine\//i, '라인', 'line', true],
  [/Instagram/i, '인스타그램', 'insta', true],
  [/FBAN|FBAV|FB_IAB|FBIOS/i, '페이스북', 'app', true],
  [/NAVER/i, '네이버 앱', 'app', true],
  [/DaumApps/i, '다음 앱', 'app', true],
  [/KAKAOSTORY/i, '카카오스토리', 'app', false],
  [/everytimeApp/i, '에브리타임', 'app', false],
  [/\bBAND\//, '밴드', 'app', false],
  [/Snapchat/i, '스냅챗', 'app', false],
  [/BytedanceWebview|musical_ly|\btrill_/i, '틱톡', 'app', false],
  [/\bGSA\//, '구글 앱', 'app', false],
];
// 크롬이 아닌 안드로이드 브라우저 (크롬처럼 보이는 것 포함)
export const OTHER_BR = [
  [/SamsungBrowser/i, '삼성 인터넷'],
  [/Whale\//i, '웨일'],
  [/Firefox\//i, '파이어폭스'],
  [/EdgA\//i, '엣지'],
  [/OPR\/|Opera/i, '오페라'],
  [/YaBrowser/i, '얀덱스'],
  [/UCBrowser/i, 'UC 브라우저'],
  [/MiuiBrowser/i, '샤오미 브라우저'],
  [/DuckDuckGo/i, '덕덕고'],
  [/HuaweiBrowser|HeyTapBrowser|VivoBrowser|OppoBrowser|QQBrowser|Silk\//i, '이 브라우저'],
];
// 아이폰의 진짜 브라우저 (사파리 말고도 iOS 16.4+ 는 여기서 홈 화면에 추가된다)
const IOS_BR = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|Whale|DuckDuckGo|YaBrowser/i;

const ls = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const ss = (k) => { try { return sessionStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* 무시 */ } };
const ssSet = (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* 무시 */ } };
const utf8 = (s) => { try { return new TextEncoder().encode(s).length; } catch { return String(s).length * 3; } };
// 받침이 있으면 '으로' (ㄹ 받침은 '로'): 크롬으로 · 사파리로
export const ro = (w) => { const s = String(w); const c = s.charCodeAt(s.length - 1) - 0xac00; const j = c >= 0 && c < 11172 ? c % 28 : 0; return s + (j === 0 || j === 8 ? '로' : '으로'); };

/** 주소에서 이름(들)을 지우거나 바꾼다 (화면을 다시 불러오지 않는다) */
function editQuery(fn) {
  try {
    const u = new URL(location.href);
    fn(u.searchParams);
    const q = u.searchParams.toString();
    history.replaceState(history.state, '', u.pathname + (q ? `?${q}` : '') + u.hash);
  } catch { /* 무시 */ }
}

export function isStandalone() {
  try { return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; } catch { return false; }
}

/** 옮겨 온 번호(?ho=)가 주소에 있나 */
export function pending(search) {
  try { return /[?&]ho=/.test(search != null ? search : location.search); } catch { return false; }
}

/** 새 브라우저: 맡겨 둔 저장 공간을 한 번 찾아와서 '여기 없는 것만' 채운다 (이 브라우저에 있던 로그인 · 기록은 그대로) → 채웠나 */
export async function claim() {
  let code = '';
  try { code = new URLSearchParams(location.search).get('ho') || ''; } catch { return false; }
  if (!code) return false;
  editQuery((q) => { q.delete('ho'); q.delete('openExternalBrowser'); }); // 새로 고침해도 다시 찾지 않게 먼저 지운다
  let ac = null; let t = 0;
  try {
    ac = typeof AbortController === 'function' ? new AbortController() : null;
    t = setTimeout(() => { try { if (ac) ac.abort(); } catch { /* 무시 */ } }, 3500);
    const r = await fetch('/api/handoff/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }), cache: 'no-store', signal: ac ? ac.signal : undefined });
    const j = r.ok ? await r.json() : null;
    if (!j || !j.data || typeof j.data !== 'object') return false;
    let n = 0;
    for (const [k, v] of Object.entries(j.data)) {
      if (!KEY_OK.test(k) || KEY_SKIP.test(k) || typeof v !== 'string' || ls(k) !== null) continue;
      lsSet(k, v); n++;
    }
    return n > 0;
  } catch { return false; } finally { clearTimeout(t); }
}

/** 맡길 것 고르기: 우리 게임 저장 이름만 · 이 브라우저 전용은 빼고 · 너무 크면 덜 중요한 큰 것부터 뺀다 → { 이름: 값 } 또는 null */
export function collect(store, max = MAX_BYTES) {
  return collectAll(store, max).data;
}
/** collect 와 같고, 크기 때문에 뺀 이름들도 같이 → { data, dropped: [이름] } */
export function collectAll(store, max = MAX_BYTES) {
  try {
    if (store === undefined) store = typeof localStorage !== 'undefined' ? localStorage : null;
    if (!store) return { data: null, dropped: [] };
    const list = [];
    const keys = typeof store.key === 'function' ? Array.from({ length: store.length }, (_, i) => store.key(i)) : Object.keys(store);
    for (const k of keys) {
      if (!k || k.length > 200 || !KEY_OK.test(k) || KEY_SKIP.test(k)) continue;
      const v = typeof store.getItem === 'function' ? store.getItem(k) : store[k];
      if (typeof v !== 'string') continue;
      list.push([k, v, utf8(JSON.stringify(k)) + utf8(JSON.stringify(v)) + 2]);
    }
    let total = 2 + list.reduce((s, e) => s + e[2], 0);
    let count = list.length;
    const drop = new Set();
    if (total > max || count > MAX_KEYS) {
      // 꼭 챙길 것은 맨 뒤로 · 그 안에서는 큰 것부터 뺀다
      const order = list.slice().sort((a, b) => (KEY_MUST.test(a[0]) - KEY_MUST.test(b[0])) || (b[2] - a[2]));
      for (const e of order) {
        if (total <= max && count <= MAX_KEYS) break;
        drop.add(e[0]); total -= e[2]; count--;
      }
    }
    const out = {};
    for (const [k, v] of list) if (!drop.has(k)) out[k] = v;
    return { data: Object.keys(out).length ? out : null, dropped: [...drop] };
  } catch { return { data: null, dropped: [] }; }
}

/**
 * 지금 화면을 크롬 · 사파리로 옮겨야 하나 → 아니면 null
 * 옮겨야 하면 { kind, name, target, ios, android, inApp, auto, appFirst, bounced, src, build(code) → 여는 주소('' 이면 버튼 없음), web(code) → https 주소, how(안 될 때 손으로) }
 * o: 시험용으로 바꿔 넣는 값 (ua, platform, maxTouchPoints, standalone, search, href, stayHere, stayBrowser, noChrome, escTried)
 */
export function escapePlan(o = {}) {
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : {};
    const ua = String(o.ua != null ? o.ua : nav.userAgent || '');
    const platform = String(o.platform != null ? o.platform : nav.platform || '');
    const touch = Number(o.maxTouchPoints != null ? o.maxTouchPoints : nav.maxTouchPoints || 0);
    const search = String(o.search != null ? o.search : location.search);
    const href = String(o.href != null ? o.href : location.href);
    const standalone = o.standalone != null ? !!o.standalone : isStandalone();
    const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh|MacIntel/.test(ua + platform) && touch > 1);
    const android = !ios && /Android/i.test(ua);
    if (standalone || !(ios || android)) return null; // 설치한 앱 · 컴퓨터: 그대로

    const app = IN_APPS.find(([re]) => re.test(ua));
    let kind; let name;
    if (app) { kind = app[2]; name = app[1]; }
    else if (android && /; wv\)/.test(ua)) { kind = 'app'; name = '앱'; } // 이름 모를 앱 안 화면 (안드로이드 웹뷰)
    else if (ios && IOS_BR.test(ua)) return null; // 아이폰 크롬 · 파이어폭스 등
    else if (ios && !/Safari\//.test(ua)) { kind = 'app'; name = '앱'; } // 이름 모를 앱 안 화면 (아이폰: 사파리 표시가 없음)
    else if (android) {
      const br = OTHER_BR.find(([re]) => re.test(ua));
      if (!br && /Chrome\/\d/.test(ua)) return null; // 진짜 크롬
      kind = 'browser'; name = br ? br[1] : '이 브라우저';
    } else return null; // 아이폰 사파리

    const inApp = kind !== 'browser';
    const from = (search.match(/[?&]from=([a-z]+)/) || [])[1] || '';
    const tried = o.escTried != null ? !!o.escTried : !!ss(ESC_TRIED);
    // 다른 화면에서 옮겨져 막 왔는데 또 앱 안 화면 (이 탭에서 옮겨 본 적은 없음): 같은 곳으로 또 돌지 않게 크롬을 콕 집는다
    const bounced = !!from && from !== 'nochrome' && !tried;
    if (inApp) {
      const stay = o.stayHere != null ? !!o.stayHere : !!(ss(STAY_HERE) || ss('chandem:stayKakao'));
      if (stay) return null;
    } else {
      const stay = o.stayBrowser != null ? !!o.stayBrowser : !!ls(STAY_BROWSER);
      const noChrome = o.noChrome != null ? !!o.noChrome : ls(NO_CHROME) === '1';
      if (stay || noChrome || from === 'nochrome') return null; // 그냥 여기서 · 크롬이 없음 (크롬으로 보냈다가 돌아옴)
    }

    const src = kind === 'kakao' ? 'kakao' : inApp ? 'app' : 'br';
    const target = ios ? '사파리' : '크롬';
    const web = (code, f = src) => {
      const u = new URL(href);
      ['ho', 'from', 'openExternalBrowser'].forEach((k) => u.searchParams.delete(k));
      if (code) u.searchParams.set('ho', code);
      u.searchParams.set('from', f);
      u.hash = '';
      return u;
    };
    // 안드로이드 intent: chrome=false 면 '이 주소를 여는 앱'(찬덤 앱이 깔려 있으면 앱 · 없으면 기본 브라우저 = 카톡 앱 우선),
    //  true 면 크롬을 콕 집는다 (크롬이 없으면 ?from=nochrome 주소로 여기서 연다)
    const intent = (code, chrome) => {
      const u = web(code);
      const back = chrome ? web(code, 'nochrome') : u;
      return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;${chrome ? 'package=com.android.chrome;' : ''}S.browser_fallback_url=${encodeURIComponent(back.toString())};end`;
    };
    const iosVer = (() => { const m = ua.match(/OS (\d+)[_.]\d+/); return m ? Number(m[1]) : 0; })();

    let build; let auto = true; let how; let appFirst = false;
    if (kind === 'kakao') {
      appFirst = android && !bounced;
      build = (code) => (ios ? `kakaotalk://web/openExternal?url=${encodeURIComponent(web(code).toString())}` : intent(code, bounced));
      how = ios ? '오른쪽 아래 <b>⋯</b> → <b>「다른 브라우저로 열기」</b>' : '오른쪽 아래 <b>⋮</b> → <b>「다른 브라우저로 열기」 → 크롬</b>';
    } else if (kind === 'line') {
      build = (code) => { const u = web(code); u.searchParams.set('openExternalBrowser', '1'); return u.toString(); };
      how = `메뉴(<b>${ios ? '⋯' : '⋮'}</b>)에서 <b>「${ios ? 'Safari로 열기' : '다른 브라우저로 열기'}」</b>`;
    } else if (inApp && ios) {
      auto = false; // 아이폰은 앱 안 화면에서 자동으로 못 나간다 (누를 때만 · 인스타는 그것도 막음)
      build = (code) => { if (kind === 'insta' || iosVer < 17) return ''; const u = web(code); return `x-safari-https://${u.host}${u.pathname}${u.search}`; };
      how = '화면 위나 아래의 <b>⋯</b> 메뉴 → <b>「외부 브라우저에서 열기」</b>나 <b>「Safari로 열기」</b> (안 보이면 링크 복사 → 사파리 주소창에 붙여 넣기)';
    } else if (inApp) {
      auto = !!(app && app[3]);
      appFirst = !bounced;
      build = (code) => intent(code, bounced);
      how = '메뉴 <b>⋮</b> → <b>「다른 브라우저로 열기」</b>나 <b>「Chrome으로 열기」</b>';
    } else {
      build = (code) => intent(code, true);
      how = '확인 창이 뜨면 <b>크롬</b>이나 <b>열기</b>를 골라 주세요 · 크롬이 없으면 여기서 그대로 열려요';
    }
    return { kind, name, target, ios, android, inApp, auto, appFirst, bounced, src, build, web: (code) => web(code).toString(), how };
  } catch { return null; }
}

/**
 * 옮기는 화면: 맡기기(최대 1.5초 기다림) → 자동으로 한 번 옮기기 → 안 되면 버튼 · 메뉴 안내 · 링크 복사 · 「그냥 여기서 할게요」
 * o: { icon, bg, appName, onStay, navigate(url) }
 */
export function runEscape(plan, o = {}) {
  const onStay = typeof o.onStay === 'function' ? o.onStay : () => {};
  const navigate = typeof o.navigate === 'function' ? o.navigate : (url) => { location.href = url; };
  let el = null;
  try {
    const appName = o.appName || '찬덤';
    const goName = plan.appFirst ? '앱(없으면 크롬)으로' : ro(plan.target);
    const title = plan.auto ? `${goName} 여는 중이에요` : `${plan.target}에서 열어 주세요`;
    const where = plan.name === '앱' ? '<b>앱 안 화면</b>에서는' : `<b>${plan.name}</b> 안에서는`;
    const why = plan.inApp
      ? `${where} <b>앱 설치가 안 되고</b> 화면이 꺼지면 게임이 자주 끊겨요. ${plan.auto ? `그래서 <b>${ro(plan.target)}</b> 옮겨서 열어요.` : `<b>${ro(plan.target)}</b> 열어 주세요.`}`
      : `<b>${plan.name}</b>보다 <b>크롬</b>에서 앱 설치가 쉬워요. 그래서 <b>크롬으로</b> 옮겨서 열어요.`;
    const label = plan.appFirst ? '앱 · 브라우저로 열기' : `${ro(plan.target)} 열기`;
    const stayLabel = plan.name === '앱' ? '그냥 여기서 할게요' : `그냥 ${plan.name}에서 할게요`;
    const hasBtn = !!plan.build('x');
    const B = 'display:block;width:100%;box-sizing:border-box;padding:14px;border:0;border-radius:14px;font:inherit;font-weight:900;font-size:1.05rem;text-decoration:none;text-align:center;background:linear-gradient(180deg,#ffe08a,#d9a640);color:#2a1600';
    const G = 'padding:8px 12px;border:0;background:none;color:inherit;opacity:.72;font:inherit;font-size:.85rem;cursor:pointer';
    el = document.createElement('div');
    el.id = 'esc-out';
    el.setAttribute('style', `position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:16px;overflow:auto;background:${o.bg || '#0b0a16'};color:#fff4e4;font-family:"Pretendard Variable",Pretendard,"Noto Sans KR",sans-serif;text-align:center;line-height:1.5`);
    el.innerHTML = `<div style="width:100%;max-width:380px;display:flex;flex-direction:column;align-items:center;gap:12px">
      ${o.icon ? `<img src="${o.icon}" alt="" width="64" height="64" style="border-radius:16px;box-shadow:0 6px 20px rgba(0,0,0,.5)">` : ''}
      <h2 style="margin:4px 0 0;font-size:1.3rem;color:#ffe08a">${title}</h2>
      <p style="margin:0;font-size:.92rem">${why}</p>
      ${hasBtn ? `<a data-esc="go" role="button" aria-disabled="true" style="${B};opacity:.55;pointer-events:none">${label}</a>` : ''}
      <p data-ho style="margin:0;font-size:.82rem;color:#bfe9c4">로그인 · 칩 · 기록 챙기는 중…</p>
      <p style="margin:0;font-size:${hasBtn ? '.78rem;opacity:.78' : '.95rem'}">${hasBtn ? '안 넘어가면 ' : '이렇게 열어 주세요: '}${plan.how}${plan.appFirst ? ` · <b>${appName}</b> 앱이 깔려 있으면 앱이 바로 열려요` : ''}</p>
      <button type="button" data-esc="copy" style="${G};text-decoration:underline">링크 복사</button>
      <button type="button" data-esc="stay" style="${G}">${stayLabel}</button>
      <p data-esc="after" style="margin:0;font-size:.78rem;opacity:.7" hidden>넘어갔으면 이 화면은 닫아도 돼요</p>
    </div>`;
    const put = () => { if (!el.isConnected) document.body.appendChild(el); };
    if (document.body) put(); else document.addEventListener('DOMContentLoaded', put, { once: true });

    const $ = (s) => el.querySelector(s);
    let code = null; let started = false; let left = false;
    const shownAt = Date.now();
    const setLine = (state) => {
      const p = $('[data-ho]');
      if (!p) return;
      if (state === 'none') { p.hidden = true; return; }
      p.hidden = false;
      p.textContent = state === 'ok' ? '✓ 로그인 · 칩 · 진행 기록도 그대로 가져가요' : '기록은 못 챙겼어요 · 넘어가서 로그인이 풀려 있으면 다시 로그인해 주세요';
      p.style.color = state === 'ok' ? '#bfe9c4' : '#ffc9a8';
    };
    const arm = () => {
      // 지금 주소에도 붙여 둔다: 앱 메뉴 「다른 브라우저로 열기」로 옮겨도 기록이 같이 가고, 넘어간 곳에서 설치 안내가 뜬다
      editQuery((q) => { if (code) q.set('ho', code); q.set('from', plan.src); });
      const a = $('[data-esc="go"]');
      if (a) { a.href = plan.build(code); a.removeAttribute('aria-disabled'); a.style.opacity = ''; a.style.pointerEvents = ''; }
    };
    const start = (c, state) => {
      if (started) { // 늦게 온 번호: 버튼 · 주소만 바꾼다 (자동으로 또 옮기지는 않는다)
        if (c && !code && !left) { code = c; arm(); setLine('ok'); }
        return;
      }
      started = true; code = c || null;
      arm(); setLine(state);
      if (plan.auto && !ss(ESC_TRIED)) {
        ssSet(ESC_TRIED, '1');
        setTimeout(() => {
          if (left) return;
          navigate(plan.build(code));
          setTimeout(() => { const p = $('[data-esc="after"]'); if (p && !left) p.hidden = false; }, 2000);
        }, Math.max(150, 400 - (Date.now() - shownAt))); // 화면을 잠깐 보여 준 뒤
      }
    };
    const data = collect();
    if (!data) start(null, 'none');
    else {
      const t = setTimeout(() => start(null, 'slow'), 1500);
      fetch('/api/handoff', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data }), cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => { clearTimeout(t); start(j && j.code ? j.code : null, j && j.code ? 'ok' : 'fail'); })
        .catch(() => { clearTimeout(t); start(null, 'fail'); });
    }

    el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-esc]');
      if (!b) return;
      const act = b.dataset.esc;
      if (act === 'copy') {
        const url = plan.web(code);
        let ok = false;
        try { await navigator.clipboard.writeText(url); ok = true; } catch { /* 아래 */ }
        if (ok) { b.textContent = `복사했어요 · 10분 안에 ${plan.target} 주소창에 붙여 넣어 주세요`; setTimeout(() => { b.textContent = '링크 복사'; }, 4000); }
        else { try { prompt(`이 주소를 ${plan.target}에서 열어 주세요`, url); } catch { /* 무시 */ } }
      } else if (act === 'stay') {
        left = true;
        if (plan.inApp) ssSet(STAY_HERE, '1'); else lsSet(STAY_BROWSER, '1');
        editQuery((q) => { q.delete('ho'); q.delete('from'); });
        // 맡긴 것은 바로 지운다 (찾아가기 = 지우기)
        if (code) { try { fetch('/api/handoff/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }), cache: 'no-store', keepalive: true }).catch(() => {}); } catch { /* 무시 */ } }
        el.remove();
        onStay();
      }
    });
  } catch {
    try { if (el) el.remove(); } catch { /* 무시 */ }
    onStay();
  }
}

/** 옮겨서 도착한 브라우저: 주소의 ?from= 을 읽고 지운다 → 'kakao' | 'app' | 'br' | 'nochrome' | '' */
export function arrivedFrom() {
  let from = '';
  try { from = new URLSearchParams(location.search).get('from') || ''; } catch { return ''; }
  if (!from) return '';
  editQuery((q) => { q.delete('from'); q.delete('openExternalBrowser'); });
  // 이 탭에서 크롬으로 보냈는데 돌아옴 = 크롬이 없음 → 다음부터는 안 보낸다 (남이 보낸 링크만으로는 정하지 않는다)
  if (from === 'nochrome' && ss(ESC_TRIED)) lsSet(NO_CHROME, '1');
  return /^(kakao|app|br|nochrome)$/.test(from) ? from : '';
}

// ── 아이폰 홈 화면 아이콘이 사파리의 로그인 · 칩 · 진행을 이어받기 ──
//  아이폰은 「홈 화면에 추가」로 만든 아이콘이 사파리와 저장 공간이 따로라서, 그냥 두면 아이콘을 처음 열 때 로그인이 풀려 있고 손님 칩 · 랑방 진행이 안 보인다.
//  1) 사파리 화면 (pairSetup): 이 사파리만의 기기 번호를 정해 설치 정보(manifest) 주소에 붙여 둔다
//     → 서버가 아이콘이 처음 열 주소(start_url)에 그 번호를 넣어 준다 (server/index.js · 「홈 화면에 추가」 때 아이폰이 이 주소로 설치 정보를 읽는다)
//  2) 설치 안내를 열면 (pairArm) 저장 공간을 서버에 올리고, 그 뒤 하루 동안은 화면이 가려질 때마다 다시 올린다
//     (「추가」를 누르면 홈 화면으로 나가면서 가려진다 → 그때 것이 제일 새것)
//  3) 새 아이콘을 처음 열면 (pairClaim) 주소의 ?pair= 번호로 한 번 찾아가 '없는 것만' 채운다 · 허브 · 홀덤 · 랑방 아이콘마다 한 번
//  서버는 마지막으로 올린 뒤 30분만 갖고 있다 (server/handoff.js createPair). 여기서 무슨 일이 나도 게임은 그냥 열린다.
const PAIR_ID = 'chandem:pairId'; // 이 사파리의 기기 번호 (무작위 18바이트)
const PAIR_ARM = 'chandem:pairArm'; // 설치 안내를 연 시각 (하루 동안 올린다)
const PAIR_DONE = 'chandem:pairDone'; // 아이콘: 이 번호로 이미 받았다
const PAIR_TRY = 'chandem:pairTry'; // 아이콘: 못 받은 횟수 ('번호|횟수' · 세 번이면 그만)
const PAIR_SENT = 'chandem:pairSent'; // 마지막으로 올린 내용 표시 (같은 내용은 3분 안에 또 안 보낸다 · 이 탭만)
const PAIR_OK = /^[A-Za-z0-9_-]{20,64}$/;
const ARM_MS = 24 * 60 * 60 * 1000;
const KEEP_MAX = 44 * 1024; // 화면이 가려질 때 보내는 크기 (그때 쓰는 sendBeacon · keepalive 는 64KB까지)
const BEACON_MAX = 63 * 1024;
let pairOn = false;

/** 아이폰 · 아이패드의 사파리(또는 홈 화면에 추가되는 브라우저) 화면인가 (설치한 앱 · 앱 안 화면이 아니고) · o: 시험용 */
export function iosWeb(o = {}) {
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : {};
    const ua = String(o.ua != null ? o.ua : nav.userAgent || '');
    const platform = String(o.platform != null ? o.platform : nav.platform || '');
    const touch = Number(o.maxTouchPoints != null ? o.maxTouchPoints : nav.maxTouchPoints || 0);
    const standalone = o.standalone != null ? !!o.standalone : isStandalone();
    const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh|MacIntel/.test(ua + platform) && touch > 1);
    if (!ios || standalone || IN_APPS.some(([re]) => re.test(ua))) return false;
    return /Safari\//.test(ua) || IOS_BR.test(ua);
  } catch { return false; }
}

function pairId() {
  const old = ls(PAIR_ID);
  if (old && PAIR_OK.test(old)) return old;
  try {
    const b = new Uint8Array(18);
    crypto.getRandomValues(b);
    const id = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    lsSet(PAIR_ID, id);
    return ls(PAIR_ID) === id ? id : ''; // 저장이 안 되는 사파리(설정)면 쓰지 않는다
  } catch { return ''; }
}

/** 사파리 화면이 뜰 때: 설치 정보 주소에 기기 번호를 붙이고, 화면이 가려질 때 올릴 준비 (아이폰 사파리가 아니면 아무것도 안 함) */
export function pairSetup() {
  if (pairOn) return;
  try {
    if (!iosWeb()) return;
    const id = pairId();
    if (!id) return;
    pairOn = true;
    for (const l of document.querySelectorAll('link[rel="manifest"]')) {
      try {
        const u = new URL(l.getAttribute('href') || '/manifest.webmanifest', location.href);
        u.searchParams.set('pair', id);
        l.setAttribute('href', u.pathname + u.search);
      } catch { /* 무시 */ }
    }
    try { document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') pairSend(true); }); } catch { /* 무시 */ }
    try { window.addEventListener('pagehide', () => pairSend(true)); } catch { /* 무시 */ }
  } catch { /* 무시 */ }
}

// 같은 내용인지 알아보는 짧은 표시
function fp(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return `${s.length}.${(h >>> 0).toString(36)}`;
}

/**
 * 저장 공간을 서버에 올린다 (설치 안내를 연 뒤 하루 동안만)
 *  hiding: 화면이 가려지는 중 → 작게(44KB) 잘라 sendBeacon 으로 · 못 실은 이름(keep)은 서버가 지난번 것을 그대로 둔다
 *  → 보냈나 (hiding 이 아니면 Promise)
 */
export function pairSend(hiding) {
  try {
    const id = ls(PAIR_ID);
    if (!id || !PAIR_OK.test(id)) return false;
    const armed = Number(ls(PAIR_ARM) || 0);
    if (!armed || Date.now() - armed > ARM_MS) return false;
    const { data, dropped } = collectAll(undefined, hiding ? KEEP_MAX : MAX_BYTES);
    if (!data) return false;
    const body = JSON.stringify(dropped.length ? { id, data, keep: dropped } : { id, data });
    const mark = `${id}.${fp(body)}`;
    const [lastMark, lastAt] = (ss(PAIR_SENT) || '').split('|');
    if (lastMark === mark && Date.now() - Number(lastAt || 0) < 3 * 60 * 1000) return true; // 방금 같은 걸 보냈다
    ssSet(PAIR_SENT, `${mark}|${Date.now()}`);
    const undo = () => { try { if ((ss(PAIR_SENT) || '').startsWith(`${mark}|`)) sessionStorage.removeItem(PAIR_SENT); } catch { /* 무시 */ } };
    const post = (keepalive) => fetch('/api/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, cache: 'no-store', keepalive })
      .then((r) => { if (!r.ok) undo(); return r.ok; })
      .catch(() => { undo(); return false; });
    if (hiding) {
      const small = utf8(body) <= BEACON_MAX;
      let ok = false;
      if (small) { try { ok = !!(navigator.sendBeacon && navigator.sendBeacon('/api/pair', new Blob([body], { type: 'application/json' }))); } catch { ok = false; } }
      if (!ok) post(small);
      return true;
    }
    return post(false);
  } catch { return false; }
}

/** 설치 안내를 열 때: 지금 저장 공간을 올리고, 하루 동안은 화면이 가려질 때마다 다시 올린다 (아이폰 사파리가 아니면 아무것도 안 함) */
export function pairArm() {
  try {
    if (!iosWeb()) return false;
    pairSetup();
    if (!pairOn) return false;
    lsSet(PAIR_ARM, String(Date.now()));
    return pairSend(false);
  } catch { return false; }
}

/**
 * 새로 만든 홈 화면 아이콘을 처음 열 때: 주소의 ?pair= 번호로 사파리가 올려 둔 것을 한 번 찾아와 '없는 것만' 채운다 → 채웠나
 *  kind: 'hub' | 'holdem' | 'langbang' (아이콘마다 저장 공간이 따로라 종류마다 한 번) · 번호는 주소에서 먼저 지운다
 *  최대 5초 · 없으면(아직 안 올라옴) 처음 한 번만 1.2초 뒤 다시 · 못 받으면 다음에 열 때 다시 (세 번까지)
 */
export async function pairClaim(kind) {
  let id = '';
  try { id = new URLSearchParams(location.search).get('pair') || ''; } catch { return false; }
  if (!id) return false;
  editQuery((q) => { q.delete('pair'); });
  try {
    if (!isStandalone() || !PAIR_OK.test(id) || ls(PAIR_DONE) === id) return false;
    const [tid, tn] = (ls(PAIR_TRY) || '').split('|');
    const n = tid === id ? Number(tn) || 0 : 0;
    if (n >= 3) return false;
    const until = Date.now() + 5000;
    const once = async () => {
      const left = until - Date.now();
      if (left < 300) return null;
      let ac = null; let t = 0;
      try {
        ac = typeof AbortController === 'function' ? new AbortController() : null;
        t = setTimeout(() => { try { if (ac) ac.abort(); } catch { /* 무시 */ } }, Math.min(2500, left));
        const r = await fetch('/api/pair/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, kind }), cache: 'no-store', signal: ac ? ac.signal : undefined });
        if (r.status === 404) return 404;
        const j = r.ok ? await r.json() : null;
        return j && j.data && typeof j.data === 'object' ? j.data : null;
      } catch { return null; } finally { clearTimeout(t); }
    };
    let d = await once();
    if (d === 404 && n === 0) { await new Promise((res) => setTimeout(res, 1200)); d = await once(); }
    if (!d || d === 404) { lsSet(PAIR_TRY, `${id}|${n + 1}`); return false; }
    let c = 0;
    for (const [k, v] of Object.entries(d)) {
      if (!KEY_OK.test(k) || KEY_SKIP.test(k) || typeof v !== 'string' || ls(k) !== null) continue;
      lsSet(k, v); c++;
    }
    lsSet(PAIR_DONE, id);
    try { localStorage.removeItem(PAIR_TRY); } catch { /* 무시 */ }
    return c > 0;
  } catch { return false; }
}
