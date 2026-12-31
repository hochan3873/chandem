// 찬덤 서비스 워커: 앱 설치(홈 화면)용. 항상 새 버전을 먼저 받고, 인터넷이 끊겼을 때만 저장본을 쓴다.
// 랑방 대전 알림(웹 푸시)도 여기서 받는다: push → 알림 띄우기 · 알림 누르기 → 열린 창으로 가거나 새로 연다.
const CACHE = 'gameworld-v166';
const SHELL = ['/', '/css/style.css', '/js/app.js', '/js/handoff.js', '/js/splash.js', '/js/platform.js', '/js/settings.js', '/js/cards.js', '/js/sound.js', '/js/talk.js', '/js/seotda.js', '/js/evaluator.js', '/js/odds.js', '/js/preflop.js', '/js/betsize.js', '/js/handchart.js', '/img/emblem.webp', '/img/splash2.webp', '/img/gw2-icon-192.png', '/manifest.webmanifest'];

// 무료 서버(Render)는 15분 동안 아무도 없으면 잠든다. 깨는 동안 서버 대신 "Too Many Requests" 같은 영어 화면이 오면
// 「깨우는 중」 화면을 보여 주고, 간격을 두고 다시 두드리다가 서버가 깨면 저절로 들어간다 (사장님 12/29)
const ASLEEP = [429, 502, 503, 504];
const WAKE_HTML = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#0a1226"><title>서버를 깨우는 중</title><style>
*{box-sizing:border-box}html,body{height:100%;margin:0}body{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;background:radial-gradient(circle at 50% 38%,#1b2d57,#0a1226 70%);color:#f3ead2;font-family:system-ui,-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;text-align:center;word-break:keep-all}
img{width:96px;height:96px;border-radius:22px}h1{margin:6px 0 0;font-size:1.35rem}p{margin:0;color:#b9c4dd;line-height:1.55}.bar{width:200px;height:6px;border-radius:6px;background:#ffffff1f;overflow:hidden}.bar i{display:block;width:40%;height:100%;border-radius:6px;background:#e2bd6b;animation:m 1.6s ease-in-out infinite alternate}@keyframes m{to{transform:translateX(150%)}}
button{display:none;margin-top:8px;padding:12px 22px;border:0;border-radius:12px;background:#e2bd6b;color:#1a1406;font-weight:700;font-size:1rem}</style></head><body>
<img src="/img/gw2-icon-192.png" alt="" onerror="this.remove()"><h1>서버를 깨우는 중이에요</h1><p id="m">1분쯤 걸려요<br>깨면 저절로 들어가요</p><div class="bar"><i></i></div><button id="b">다시 해 보기</button>
<script>var n=0,wait=[6,10,12,15,15,20,20,30];
function next(){setTimeout(ping,(wait[n]||30)*1000);n++;if(n>7){document.getElementById('m').innerHTML='평소보다 오래 걸려요<br>인터넷 연결도 확인해 주세요';document.getElementById('b').style.display='block'}}
function ping(){fetch('/api/ver',{cache:'no-store'}).then(function(r){return r.ok?r.json():null}).then(function(j){if(j&&j.v)location.reload();else next()}).catch(next)}
document.getElementById('b').onclick=function(){this.style.display='none';n=5;ping()};next();</script></body></html>`;
const wakePage = () => new Response(WAKE_HTML, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // 실시간 게임(소켓)·API·다른 사이트는 건드리지 않는다
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/socket.io') || url.pathname.startsWith('/api/') || url.pathname.endsWith('.mp4')) return; // 영상은 브라우저가 직접 (조각 받기)
  e.respondWith(
    fetch(req).then((res) => {
      if (ASLEEP.includes(res.status)) return req.mode === 'navigate' ? wakePage() : caches.match(req).then((c) => c || res);
      if (res.ok && (req.mode === 'navigate' || SHELL.includes(url.pathname) || /\.(webp|png|mp3|css|js)$/.test(url.pathname))) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req.mode === 'navigate' ? url.pathname : req, copy)).catch(() => {}); // 화면 주소마다 따로 (랑방 대전 화면이 게임월드 첫 화면 저장본을 덮어쓰지 않게)
      }
      return res;
    }).catch(() => caches.match(req.mode === 'navigate' ? url.pathname : req).then((r) => r || (req.mode === 'navigate' ? caches.match(url.pathname.startsWith('/langbang') ? '/langbang/' : '/') : null)).then((r) => r || new Response('인터넷 연결을 확인해 주세요', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } }))),
  );
});

// ── 웹 푸시 알림 (server/push.js 가 보냄) ──
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || '랑방 대전', {
    body: d.body || '',
    icon: d.icon || '/img/lb/app/icon-192.png',
    badge: d.icon || '/img/lb/app/icon-192.png',
    tag: d.tag || 'lb',
    data: { url: d.url || '/langbang/' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/langbang/', self.location.origin);
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // 친구 승인 알림: 홀덤이 열려 있으면 게임 화면은 그대로 두고 승인 창만 띄운다
    const hd = url.searchParams.has('members') && list.find((c) => new URL(c.url).pathname.startsWith('/holdem'));
    if (hd) { const w = await hd.focus().catch(() => hd); (w || hd).postMessage({ t: 'members' }); return; }
    // 같은 화면(랑방 · 게임월드)이 열려 있으면 그 창으로, 아니면 새로 연다
    const same = list.find((c) => { try { const u = new URL(c.url); return u.origin === url.origin && (url.pathname.startsWith('/langbang') ? u.pathname.startsWith('/langbang') : u.pathname === url.pathname); } catch { return false; } });
    if (same) { const w = await same.focus(); if (url.search && w && w.navigate) w.navigate(url.href).catch(() => {}); return; }
    await self.clients.openWindow(url.href);
  })());
});
