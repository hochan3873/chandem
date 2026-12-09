// 랑방 대전 — 앱 설치 (홈 화면에 추가)
//  안드로이드 크롬·삼성 인터넷: 버튼 하나로 바로 설치 창 · 아이폰: 사파리 3단계 그림 안내 · 카톡 등 앱 안 브라우저: 바깥 브라우저로 여는 법
//  (카톡 · 인스타 등에서 열면 index.html 이 크롬 · 사파리로 자동으로 옮긴다 — /js/handoff.js · 옮겨 온 브라우저에서는 여기 arrival() 이 설치 안내를 바로 띄운다)
//  설치한 앱으로 열면 버튼은 숨는다. 로비 위쪽 [앱 설치] → open()
const UA = navigator.userAgent || '';
const IS_IOS = /iPhone|iPad|iPod/i.test(UA) || (/Macintosh|MacIntel/.test(UA + navigator.platform) && navigator.maxTouchPoints > 1);
const IS_KAKAO = /KAKAOTALK/i.test(UA);
const IN_APP = IS_KAKAO || /NAVER|Instagram|FBAN|FBAV|FB_IAB|Line\/|DaumApps|everytimeApp|KAKAOSTORY|Snapchat|BytedanceWebview|musical_ly|GSA\//i.test(UA) || /\bBAND\//.test(UA);
const IOS_OTHER = IS_IOS && /CriOS|FxiOS|EdgiOS|OPiOS|Whale/i.test(UA);
const URL0 = location.origin + '/langbang/';
let C = null; // { popup(html, cls) → 창, toast(msg, ms), closeInfoCard() }
let evt = null; // 크롬이 준 설치 창 (beforeinstallprompt)

// 앱 화면인가 (찬이의 게임월드 앱 안에서 랑방으로 넘어온 것도 앱 화면이다)
const appView = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
// 랑방 대전 앱으로 열었나: 랑방 앱은 /langbang/?source=app 으로 시작한다 → 그 창(세션) 동안 기억 · 한 번 본 적 있으면 '설치함' 도 기억
const LB_APP = (() => { const q = /source=app/.test(location.search); try { if (q) { sessionStorage.setItem('langbang:inApp', '1'); localStorage.setItem('langbang:appInstalled', '1'); } return q || sessionStorage.getItem('langbang:inApp') === '1'; } catch { return q; } })();
const lbInstalled = () => { try { return localStorage.getItem('langbang:appInstalled') === '1'; } catch { return false; } };
// 허브(찬이의 게임월드) 앱 안에서 열린 랑방: 앱 화면이지만 랑방 앱은 아님 → [앱 설치] 를 보여 주고, 누르면 브라우저로 열어 설치하는 법
const inHubApp = () => appView() && !LB_APP;
export const standalone = () => LB_APP || (inHubApp() && lbInstalled());
export function initInstall(ctx) {
  C = ctx;
  // (game.js 는 index.html 이 늦게 불러올 수 있다 — 화면이 다 열린 뒤면 바로 등록)
  if ('serviceWorker' in navigator) { const reg = () => navigator.serviceWorker.register('/sw.js').catch(() => {}); if (document.readyState === 'complete') reg(); else window.addEventListener('load', reg); }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); evt = e; });
  window.addEventListener('appinstalled', () => { evt = null; try { localStorage.setItem('langbang:appInstalled', '1'); } catch { /* 무시 */ } for (const b of document.querySelectorAll('[data-act="lbInstall"]')) b.remove(); C.toast('랑방 대전 앱을 설치했어요! 바탕화면 아이콘으로 열어 보세요', 3200); });
  arrival();
  return { open, standalone };
}
// 아이폰 사파리: 설치 안내를 열 때 저장 공간을 서버에 올려 둔다 → 새 홈 화면 아이콘이 로그인 · 진행을 이어받는다 (/js/handoff.js pairArm · 주소는 index.html 과 같게)
const armPair = () => { import('/js/handoff.js?v=20261209d').then((HO) => HO.pairArm()).catch(() => {}); };
// 다른 화면에서 옮겨 온 브라우저(?from=kakao · app · br · nochrome — /js/handoff.js): 앱이 없으면 설치 안내를 바로 (로딩 화면 · 다른 창이 닫힌 뒤에)
//  안드로이드는 설치 창이 '누를 때만' 열려서 [지금 설치하기] 버튼으로 · 아이폰은 홈 화면에 추가 순서를 바로
function arrival() {
  const q = new URLSearchParams(location.search);
  const from = q.get('from') || '';
  if (!from) return;
  q.delete('from'); q.delete('openExternalBrowser');
  try { history.replaceState(history.state, '', location.pathname + (q.toString() ? `?${q}` : '') + location.hash); } catch { /* 무시 */ }
  // 이 탭에서 크롬으로 보냈는데 돌아옴 = 크롬이 없는 폰 → 다음부터는 안 보낸다 (handoff.js arrivedFrom 과 같은 규칙)
  try { if (from === 'nochrome' && sessionStorage.getItem('chandem:escTried')) localStorage.setItem('chandem:noChrome', '1'); } catch { /* 무시 */ }
  if (!/^(kakao|app|br|nochrome)$/.test(from)) return;
  if (standalone() || appView() || IN_APP || !(IS_IOS || /Android/i.test(UA))) return;
  if (IS_IOS && (from === 'br' || from === 'nochrome')) return;
  let tries = 0; let idle = 0;
  const show = () => {
    const ld = document.getElementById('bootld');
    const busy = (ld && getComputedStyle(ld).display !== 'none' && getComputedStyle(ld).opacity !== '0') || document.querySelector('.info-modal, .tutor, .gate');
    idle = busy ? 0 : idle + 1;
    if (idle < 3 && tries++ < 60) { setTimeout(show, 1500); return; } // 로비가 자리 잡고(알림 받기 등 다른 창이 먼저 뜨고 닫힌 뒤) 4초쯤 조용할 때
    const came = from === 'kakao' ? '카카오톡에서' : '앱 안 화면에서';
    const hello = from === 'nochrome' ? '<p class="ins-warn"><b>크롬이 없어서 이 브라우저에서 열었어요.</b> 여기서도 바탕화면에 아이콘을 만들 수 있어요. 아래 <b>「지금 설치하기」</b>를 눌러 주세요.</p>'
      : from === 'br' ? '<p class="ins-warn"><b>크롬으로 넘어왔어요.</b> 크롬에서 앱을 깔아 두면 바탕화면 아이콘으로 <b>전체 화면</b>에서 바로 열려요.</p>'
      : `<p class="ins-warn"><b>${came} ${IS_IOS ? '사파리' : '브라우저'}로 넘어왔어요.</b> ${IS_IOS ? '아이폰은 앱스토어 앱이 없어요. 대신 아래처럼 <b>「홈 화면에 추가」</b>를 한 번 해 두면 바탕화면 아이콘으로 <b>앱처럼 전체 화면</b>으로 열려요.' : '앱을 깔아 두면 바탕화면 아이콘으로 <b>전체 화면</b>에서 바로 열려요.'}</p>`;
    if (IS_IOS) {
      armPair();
      const first = IOS_OTHER ? '주소창 오른쪽 <b>공유</b> 버튼 (네모에 위 화살표)' : '화면 아래 오른쪽 <b>⋯</b> 를 눌러 <b>「공유」</b><small>예전 아이폰은 아래 막대 가운데의 공유 버튼 (네모에 위 화살표)</small>';
      sheet(`${hello}${steps([[SVG_SHARE, first], [SVG_ADD, '목록을 내려서 <b>「홈 화면에 추가」</b><small>안 보이면 맨 아래 「작업 편집」 · 「더 보기」 안에 있어요</small>'], [null, '<b>「웹 앱으로 열기」</b>가 켜져 있으면 그대로 두고 오른쪽 위 <b>「추가」</b> → 바탕화면의 <b>랑방 대전</b> 아이콘으로 열면 끝!']])}
        <p class="ins-note">이미 추가했다면 이 창을 닫고 바탕화면의 <b>랑방 대전</b> 아이콘으로 열어 주세요</p>`);
    } else {
      sheet(`${hello}<p class="ins-note">이미 설치했다면 이 창을 닫고 바탕화면이나 앱 목록의 <b>랑방 대전</b>으로 열어 주세요</p>`, '<button class="btn primary" data-ins="go">지금 설치하기</button>');
    }
  };
  setTimeout(show, 2500);
}
async function copyLink() {
  try { await navigator.clipboard.writeText(URL0); C.toast('링크를 복사했어요 · 사파리(또는 크롬) 주소창에 붙여 넣어 주세요', 2600); }
  catch { C.toast(URL0, 5000); }
}
const SVG_SHARE = '<svg class="ins-ico" viewBox="0 0 40 40" aria-hidden="true"><rect x="9" y="14" width="22" height="20" rx="3" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M20 4v19M13 10l7-7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const SVG_ADD = '<svg class="ins-ico" viewBox="0 0 40 40" aria-hidden="true"><rect x="6" y="6" width="28" height="28" rx="7" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M20 13v14M13 20h14" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>';
const SVG_DOTS = '<svg class="ins-ico" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="9" r="3.4" fill="currentColor"/><circle cx="20" cy="20" r="3.4" fill="currentColor"/><circle cx="20" cy="31" r="3.4" fill="currentColor"/></svg>';
const head = '<div class="ins-head"><img src="/img/lb/app/icon-192.png" alt="" draggable="false"><div><b>랑방 대전</b><small>바탕화면 아이콘으로 바로 열고 · 전체 화면으로 더 크게</small></div></div>';
const steps = (list) => `<ol class="ins-steps">${list.map(([ico, t], i) => `<li><i class="ins-n">${i + 1}</i>${ico ? `<span class="ins-key">${ico}</span>` : ''}<p>${t}</p></li>`).join('')}</ol>`;
const sheet = (body, btns = '') => { const m = C.popup(`<h3>앱으로 설치하기</h3>${head}${body}${btns ? `<div class="ins-btns">${btns}</div>` : ''}`, 'lb-sheet ins-sheet'); const cp = m.querySelector('[data-ins="copy"]'); if (cp) cp.onclick = copyLink; const go = m.querySelector('[data-ins="go"]'); if (go) go.onclick = () => { C.closeInfoCard(); open(); }; return m; };

export async function open() {
  if (standalone()) { C.toast('이미 앱으로 열려 있어요', 1600); return; }
  // 찬이의 게임월드 앱 안: 여기서는 랑방 앱을 따로 설치할 수 없다 → 브라우저(사파리 · 크롬)로 열어서
  if (inHubApp()) {
    sheet(`<p class="ins-warn">지금은 <b>찬이의 게임월드 앱</b> 안이에요. 랑방 대전만 따로 바탕화면에 두려면 <b>${IS_IOS ? '사파리' : '크롬'}</b>에서 열어 설치해 주세요.</p>
      ${steps([[null, '아래 <b>[링크 복사]</b>'], [null, `<b>${IS_IOS ? '사파리' : '크롬'}</b> 주소창에 붙여 넣고 열기`], [null, '로비 위 <b>[앱 설치]</b> 를 눌러 따라 하기']])}`,
      `${IS_IOS ? '' : `<a class="btn primary" href="intent://${location.host}/langbang/#Intent;scheme=https;package=com.android.chrome;end">크롬으로 열기</a>`}<button class="btn" data-ins="copy">링크 복사</button>`);
    return;
  }
  // 카톡 · 네이버 등 앱 안 브라우저: 여기서는 설치가 안 된다 → 바깥 브라우저로
  if (IN_APP) {
    const ext = IS_KAKAO ? `<a class="btn primary" href="kakaotalk://web/openExternal?url=${encodeURIComponent(URL0)}">바깥 브라우저로 열기</a>` : '';
    sheet(`<p class="ins-warn"><b>${IS_KAKAO ? '카카오톡' : '앱'} 안의 화면</b>에서는 설치할 수 없어요. <b>${IS_IOS ? '사파리' : '크롬'}로 열어서</b> 다시 [앱 설치]를 눌러 주세요.</p>
      ${steps([[SVG_DOTS, IS_KAKAO ? '오른쪽 아래(또는 위) <b>⋯</b> 버튼' : '메뉴 <b>⋯</b> 버튼'], [null, `<b>「다른 브라우저로 열기」</b>${IS_IOS ? ' → 사파리' : ' → 크롬'}`], [null, '열린 화면에서 로비 위 <b>[앱 설치]</b>']])}`,
      `${ext}<button class="btn" data-ins="copy">링크 복사</button>`);
    return;
  }
  if (IS_IOS) {
    armPair();
    // (iOS 26 사파리: 공유 버튼이 아래 오른쪽 ⋯ 메뉴 안으로 들어갔다 — 예전 아이폰은 아래 막대에 바로)
    const first = IOS_OTHER ? '주소창 오른쪽 <b>공유</b> 버튼 (네모에 위 화살표)' : '화면 아래 오른쪽 <b>⋯</b> 를 눌러 <b>「공유」</b><small>예전 아이폰은 아래 막대 가운데의 공유 버튼 (네모에 위 화살표)</small>';
    sheet(`<p class="ins-warn"><b>앱스토어에는 없어요.</b> 사파리에서 바탕화면에 추가하면 앱처럼 열려요.</p>
      ${steps([[SVG_SHARE, first], [SVG_ADD, '목록을 내려서 <b>「홈 화면에 추가」</b><small>안 보이면 맨 아래 「작업 편집」 · 「더 보기」 안에 있어요</small>'], [null, '<b>「웹 앱으로 열기」</b>가 켜져 있으면 그대로 두고 오른쪽 위 <b>「추가」</b> → 바탕화면의 <b>랑방 대전</b> 아이콘으로 열면 끝!']])}
      <p class="ins-note">아이폰은 애플 정책상 버튼 하나로 바로 설치가 안 돼서 이 3단계로 넣어요</p>`);
    return;
  }
  // 안드로이드 크롬 · 삼성 인터넷: 설치 창이 준비돼 있으면 바로
  if (evt) {
    const e = evt; evt = null;
    e.prompt();
    const r = await e.userChoice.catch(() => null);
    if (r && r.outcome === 'accepted') C.toast('설치하는 중이에요… 끝나면 바탕화면에 랑방 대전 아이콘이 생겨요', 3200);
    return;
  }
  // 설치 창이 아직 없을 때 (이미 설치했거나 · 브라우저가 아직 준비 전): 메뉴로 직접
  //  요즘 크롬(2026)은 ⋮ → 「설치 및 바로가기 만들기」 → 아래 창 「설치」 → 한 번 더 「설치」 (예전 크롬은 「앱 설치」)
  sheet(`${steps([[SVG_DOTS, '오른쪽 위 <b>⋮</b> (삼성 인터넷은 아래 <b>≡</b>)'], [SVG_ADD, '<b>「설치 및 바로가기 만들기」</b><small>안 보이면 「저장 및 공유」 안 · 예전 크롬은 「앱 설치」 · 삼성 인터넷은 「현재 페이지 추가」</small>'], [null, '아래 창에서 <b>「설치」</b> → 한 번 더 <b>「설치」</b> → 바탕화면의 <b>랑방 대전</b> 아이콘으로 열면 끝!<small>「바로가기 만들기」는 앱이 아니에요</small>']])}
    <p class="ins-note">크롬 창에 <b>「앱이 이미 설치되어 있습니다」</b>가 뜨면 이미 깔린 거예요 · 바탕화면이나 앱 목록에서 <b>랑방 대전</b>(또는 <b>찬이의 게임월드</b>)을 찾아 열어 주세요</p>`);
}
