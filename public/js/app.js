import { cardHTML, cardsHTML, cardName, setDeckStyle } from './cards.js';
import { rankSeotda, seotdaChartHTML, bestPairSeotda } from './seotda.js';
import * as sound from './sound.js';
import { handChartHTML } from './handchart.js';
import { bestHand } from './evaluator.js';
import * as OD from './odds.js';
import * as PF from './preflop.js';
import * as P from './platform.js';
import * as gws from './settings.js';
import * as RK from './ranks.js';
import * as talk from './talk.js';
import * as HO from './handoff.js';
import * as BS from './betsize.js';

/* global io */
const $app = document.getElementById('app');
const $modal = document.getElementById('modal-root');
const $toast = document.getElementById('toast');
// 기기 표시: 이 브라우저에만 두는 무작위 글자 (처음 열 때 한 번 만듦) (12/13 · 인터넷 주소 대신)
const DEV_ID = (() => {
  const ok = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(v);
  try { const v = JSON.parse(localStorage.getItem('chandem:dev') || 'null'); if (ok(v)) return v; } catch { /* 새로 만듦 */ }
  let v = '';
  try { v = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''); } catch { v = ''; }
  if (!ok(v)) v = (Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)).slice(0, 32);
  try { localStorage.setItem('chandem:dev', JSON.stringify(v)); } catch { /* 저장 못 하면 이번에만 */ }
  return v;
})();
const socket = io({ transports: ['websocket', 'polling'], auth: { dev: DEV_ID } });

const AVATAR_COUNT = 10;
// 특별 캐릭터 (12/28): 꾸미기 상점에서 산 사람만 · 번호 → 이름과 특수 표정 [키, 말풍선, 이름, 소리]
const CHARS = {
  11: { id: 'char-raccoon', name: '도박중독 너구리', emotes: [['c11a', '올인이다!!', '올인', 'e_c11a'], ['c11b', '또 잃었어…', '텅 빔', 'e_c11b'], ['c11c', '한 판만 더!', '한 판만', 'e_c11c']] },
  12: { id: 'char-gorilla', name: '고릴라 회장', emotes: [['c12a', '덤벼.', '덤벼', 'e_c12a'], ['c12b', '내 판이다!', '포효', 'e_c12b'], ['c12c', '가소롭군', '비웃음', 'e_c12c']] },
  13: { id: 'char-duck', name: '멘붕 오리', emotes: [['c13a', '꽥!!!!', '꽥', 'e_c13a'], ['c13b', '멘탈 나감', '멘붕', 'e_c13b'], ['c13c', '나 삐졌어', '삐짐', 'e_c13c']] },
  14: { id: 'char-alpaca', name: '포커페이스 알파카', emotes: [['c14a', '퉤!', '퉤', 'e_c14a'], ['c14b', '어쩌라고', '어쩌라고', 'e_c14b'], ['c14c', '훗, 하수들', '도도', 'e_c14c']] },
  15: { id: 'char-otter', name: '타짜 수달', emotes: [['c15a', '쉿, 블러핑', '쉿', 'e_c15a'], ['c15b', '돈 냄새~', '돈 냄새', 'e_c15b'], ['c15c', '다 보인다~', '다 보여', 'e_c15c']] },
  16: { id: 'char-jaeuk', name: '계란장수 재욱', voice: 'jaeuk', emotes: [['c16a', '올인 가자~!', '올인', 'e_c16a'], ['c16b', '또 잃었네 헤헤', '헤헤', 'e_c16b'], ['c16c', '계란 사세요~', '계란', 'e_c16c'], ['c16d', '짠베리~?', '짠베리', 'e_c16d']] },
};
// 전용 목소리가 있는 캐릭터로 앉은 사람이면 그 목소리 이름 (12/31) · 사진으로 앉았으면 없음
const voiceOf = (id) => { const p = S.state && S.state.players.find((x) => x.id === id); return (p && !p.photo && CHARS[p.avatar] && CHARS[p.avatar].voice) || ''; };
const isAvatar = (n) => (n >= 1 && n <= AVATAR_COUNT) || !!CHARS[n];
const S = {
  view: 'boot',          // boot | home | create | join | pending | message | room
  code: null,
  session: null,         // { token, playerId }
  state: null,
  roomInfo: null,
  info: null,            // /api/info
  message: null,
  connected: false,
  lastSeq: null,
  seenCards: new Set(),
  raise: { open: false, to: 0 },
  actionSig: '',
  gameMounted: false,
  lastTurnId: null,
  resultShownFor: 0,
};

// ── 유틸 ─────────────────────────────────────────────
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n || 0).toLocaleString('ko-KR');
const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '±') + fmt(Math.abs(n));
const LS = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
// BB 보기: 켜면 홀덤 칩 숫자를 이번 판 빅블라인드로 나눠 보여 줘요 (10,000칩 · BB 100 → 100BB)
//  토너먼트 막대의 칩|BB 스위치 · 게임 메뉴 · 소리 설정 · 홈 설정에서 바꿈 (12/11 f: 일반 게임에도 — 사장님 「BB도 껐다 켰다」)
S.bbView = LS.get('chandem:bbView', false) === true;
// 홀덤 베팅 금액 버튼 4개 (12/12 a · 혁희 님 요청): 33% · 75% · 1/3 · 1/4 · 팟 · 올인 으로 고쳐 씀 · 이 기기에 저장
S.betSizes = BS.cleanBetSizes(LS.get('chandem:betSizes', null));
// PC 단축키 · 마우스 휠 (F 폴드 · D 콜 · S 레이즈 · QWER 금액 버튼 · 휠로 금액 올리고 내리기) · 기본 켜짐
S.hotkeys = LS.get('chandem:hotkeys', true) !== false;
document.body.classList.toggle('hk-on', S.hotkeys);
const bbText = (n, bb) => { const v = Number(n || 0) / bb; const d = Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 1 ? 1 : 2; return Number(v.toFixed(d)).toLocaleString('ko-KR', { maximumFractionDigits: d }) + 'BB'; };
function bbUnit(st) { // 0 = 칩 그대로
  if (!S.bbView || !st || !st.room || gameOf(st) !== 'holdem') return 0;
  const tn = st.room.tournament;
  if (tn) return tn.running ? (st.hand && st.hand.bb) || tn.bb || 0 : 0;
  return (st.hand && st.hand.bb) || (st.room.settings && st.room.settings.bb) || 0;
}
const amtOf = (st, n) => { const u = bbUnit(st); return u ? bbText(n, u) : fmt(n); };
const signedOf = (st, n) => { const u = bbUnit(st); return u ? (n > 0 ? '+' : n < 0 ? '−' : '±') + bbText(Math.abs(n), u) : signed(n); };
const sessKey = (code) => 'chandem:session:' + code;

function toast(msg, kind = 'info') {
  $toast.textContent = msg;
  $toast.className = 'show ' + kind;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { $toast.className = ''; }, 2600);
}

function emit(ev, data) {
  return new Promise((resolve) => {
    if (!socket.connected) { toast('서버와 연결이 끊겼어요. 다시 연결하는 중이에요', 'error'); resolve({ ok: false }); return; }
    socket.emit(ev, data || {}, (res) => {
      if (res && res.ok === false && res.message) toast(res.message, 'error');
      resolve(res || { ok: false });
    });
  });
}

function avatarIndex(p) {
  if (isAvatar(p.avatar)) return p.avatar;
  let h = 0;
  for (const ch of String(p.id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (h % AVATAR_COUNT) + 1;
}
function avatarHTML(p, size = '') {
  const initial = esc((p.name || '?').trim().charAt(0));
  const src = p.photo && S.code ? `/api/photo/${encodeURIComponent(S.code)}/${encodeURIComponent(p.id)}?v=${Number(p.photo)}` : `/img/avatars/a${avatarIndex(p)}.webp?v=2`;
  return `<span class="avatar ${size}"><span class="avatar-initial">${initial}</span>`
    + `<img src="${src}" alt="" loading="lazy" onerror="this.remove()"></span>`;
}

// 선수 캐릭터 고르기 (0 = 자동)
function avatarPickerHTML() {
  const cur = LS.get('chandem:avatar', 0);
  const photo = LS.get('chandem:photo', '');
  return `<fieldset class="fieldset"><legend>내 캐릭터</legend>
    <div class="av-pick">
      <label class="av-opt av-photo" title="내 사진으로">
        <input type="radio" name="avatar" value="photo" ${cur === 'photo' && photo ? 'checked' : ''}>
        <span class="avatar avatar-photo">${photo ? `<img src="${photo}" alt="내 사진">` : '<small>내 사진</small>'}</span>
        <input type="file" accept="image/*" data-photo-file hidden>
      </label>
      <label class="av-opt"><input type="radio" name="avatar" value="0" ${!cur ? 'checked' : ''}><span class="avatar avatar-auto">자동</span></label>
      ${Array.from({ length: AVATAR_COUNT }, (_, i) => i + 1).map((n) => `
        <label class="av-opt"><input type="radio" name="avatar" value="${n}" ${cur === n ? 'checked' : ''}>
          <span class="avatar"><img src="/img/avatars/a${n}.webp?v=2" alt="캐릭터 ${n}"></span></label>`).join('')}
      ${Object.entries(CHARS).map(([k, c]) => { const n = Number(k); const mine = LS.get('chandem:chars', []).includes(n); return `
        <label class="av-opt av-char ${mine ? '' : 'locked'}" title="${c.name}"><input type="radio" name="avatar" value="${n}" ${mine && cur === n ? 'checked' : ''} ${mine ? '' : 'disabled'}>
          <span class="avatar"><img src="/img/avatars/a${n}.webp?v=2" alt="${c.name}"></span>${mine ? '' : `<i class="av-lock" aria-hidden="true">${IC('lock')}</i>`}</label>`; }).join('')}
    </div>
    <p class="muted tiny av-char-note">자물쇠 캐릭터는 꾸미기 상점에서 칩으로 사요 · 특수 표정 3개가 같이 와요</p></fieldset>`;
}
function readAvatar(form) {
  const raw = new FormData(form).get('avatar');
  if (raw === 'photo') { LS.set('chandem:avatar', 'photo'); pushLook(); return undefined; }
  const v = Number(raw) || 0;
  LS.set('chandem:avatar', v);
  pushLook();
  return v || undefined;
}
function readPhoto(form) {
  return new FormData(form).get('avatar') === 'photo' ? LS.get('chandem:photo', '') || undefined : undefined;
}
// 사진을 가운데 기준 정사각형 128px JPEG로 줄인다 (보통 5~10KB)
async function fileToPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const s = Math.min(img.naturalWidth, img.naturalHeight);
    c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, 128, 128);
    return c.toDataURL('image/jpeg', 0.82);
  } finally { URL.revokeObjectURL(url); }
}
function bindAvatarPicker(root) {
  applyMemberName(root);
  root.querySelectorAll('.av-char.locked').forEach((x) => { x.onclick = (e) => {
    e.preventDefault();
    if (S.view === 'gamehome' && S.hl && S.hl.me) { closeModal(); openLife('shop'); } else toast('홀덤 첫 화면의 꾸미기 상점에서 칩으로 살 수 있어요', 'info');
  }; });
  const opt = root.querySelector('.av-photo');
  if (!opt) return;
  const radio = opt.querySelector('input[type=radio]');
  const file = opt.querySelector('[data-photo-file]');
  opt.querySelector('.avatar-photo').addEventListener('click', (e) => {
    // 사진이 없거나 이미 사진을 고른 상태에서 누르면 사진 고르기
    if (!LS.get('chandem:photo', '') || radio.checked) { e.preventDefault(); file.click(); }
  });
  file.onchange = async () => {
    const f = file.files && file.files[0];
    if (!f) return;
    try {
      const data = await fileToPhoto(f);
      LS.set('chandem:photo', data);
      opt.querySelector('.avatar-photo').innerHTML = `<img src="${data}" alt="내 사진">`;
      radio.checked = true;
    } catch { toast('사진을 읽지 못했어요. 다른 사진으로 해 주세요', 'error'); }
  };
}

// 내 캐릭터 · 사진 바꾸기 (첫 화면 '내 정보'에서): 방에 들어갈 때 이 캐릭터·사진으로 앉는다
// 12/29 사장님 「사진 바꾸는 데서 닉네임도」 — 맨 위에 닉네임 칸 (로그인: 계정 닉네임 · 하루 한 번 / 손님: 이 기기에 적어 둔 이름)
const myNick = () => (S.user ? S.user.nickname : String(LS.get('chandem:name', '')).replace(/ \(\d+\)$/, ''));
async function saveNick(raw) {
  const nick = String(raw || '').replace(/\s+/g, ' ').trim();
  if (nick === myNick()) return true; // 그대로면 하루 한 번을 쓰지 않는다
  if (!nick || BAD_NICK.test(nick)) { toast('친구들이 알아볼 수 있는 닉네임을 입력해 주세요', 'error'); return false; }
  if (S.user) {
    const r = await P.site.post('/account/nickname', { nickname: nick });
    if (!r.ok) { toast(r.message, 'error'); return false; }
    S.user = r.user;
  } else LS.set('chandem:name', nick);
  document.querySelectorAll('.mb-who > b, .hl-who > b, #acct-btn .acct-name').forEach((b) => { b.textContent = myNick(); });
  return 'changed';
}
function openAvatarModal() {
  openModal('내 닉네임 · 사진', `<form class="form" id="av-form">
    <label class="field"><span>닉네임</span><span class="row" style="flex-wrap:nowrap"><input class="input grow" style="min-width:0" name="nickname" maxlength="11" value="${esc(myNick())}" placeholder="게임에서 보일 이름" autocomplete="off"><button class="btn btn-gold" style="flex:none" type="submit">저장</button></span><small class="muted">${S.user ? '최대 11자 · 하루에 한 번 바꿀 수 있어요' : '최대 11자 · 로그인 전에는 이 폰에만 저장돼요'}</small></label>
    ${avatarPickerHTML()}
    <p class="muted small">「내 사진」을 누르면 폰 사진에서 고를 수 있어요. 사진은 이 폰에만 저장되고, 방에 있는 동안만 친구에게 보여요.</p>
    <button class="btn btn-gold btn-lg" type="submit">저장</button></form>`, (b) => {
    const f = b.querySelector('#av-form');
    bindAvatarPicker(f);
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (f.dataset.busy) return;
      if (new FormData(f).get('avatar') === 'photo' && !LS.get('chandem:photo', '')) { toast('사진을 먼저 골라 주세요', 'error'); return; }
      const typed = f.nickname.value;
      let nick = true;
      if (typed.trim() || myNick()) { // 이름이 아직 없는 손님은 비워 둬도 캐릭터만 저장
        f.dataset.busy = '1';
        try { nick = await saveNick(typed); } finally { delete f.dataset.busy; }
        if (!nick) return;
      }
      readAvatar(f);
      closeModal(); toast(nick === 'changed' ? `이제 '${myNick()}'(으)로 보여요!` : '저장했어요', 'ok');
      document.querySelectorAll('.hl-av').forEach((img) => { img.src = myAvatarSrc(); });
    };
  });
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-av-edit]')) openAvatarModal(); });

function siteUrl() {
  const info = S.info || {};
  let base = location.origin;
  if (info.publicUrl) base = info.publicUrl.replace(/\/$/, '');
  else if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) && info.lan && info.lan.length) base = info.lan[0];
  return base;
}

// 홀덤 방은 /holdem/r/코드 — 홀덤 앱 범위라 찬덤 홀덤 앱 · 홀덤 로딩 화면으로 열림 (12/10 i: /r/ 이면 게임월드 앱으로 열렸음)
function inviteUrl(code, g) {
  if (g === undefined) g = S.state ? gameOf(S.state) : HOLDEM_APP ? 'holdem' : '';
  return `${siteUrl()}${g === 'holdem' ? '/holdem' : ''}/r/${code}`;
}

// 링크 공유: 휴대폰은 공유 시트, 안 되면 복사
async function shareLink(url, title, text) {
  if (navigator.share) {
    try { await navigator.share({ title, text, url }); } catch {}
    return;
  }
  try { await navigator.clipboard.writeText(url); toast('링크를 복사했어요', 'ok'); }
  catch { prompt('이 링크를 복사해서 보내 주세요', url); }
}

// 화면 맨 위 공유 버튼: 방 안이면 참가·관전·게임 링크 중에서, 아니면 찬덤 주소
function shareTop() {
  const code = S.state && S.state.room && S.state.room.code;
  if (code) shareRoomPick(code, gameOf(S.state));
  else sharePick();
}
const GAME_SHARE = {
  holdem: ['♠ 찬덤 홀덤', '링크 누르고 바로 홀덤 한 판!'],
  seotda: ['섯다', '링크 누르고 바로 섯다 한 판!'],
  omok: ['오목', '링크 누르고 바로 오목 한 판!'],
};
const gameLink = (g) => `${siteUrl().replace(/\/$/, '')}/${g}`;
// 방 안 공유: 이 방 참가 링크 · 관전 링크 · 이 게임 바로가기
function shareRoomPick(code, g) {
  document.querySelectorAll('.share-pick').forEach((m) => m.remove());
  const box = document.createElement('div');
  box.className = 'share-pick';
  const gname = GAME_NAMES[g] || '게임';
  box.innerHTML = `<div class="sp-card"><h3>공유하기</h3>
    <button class="sp-opt" data-sp="join"><img src="/img/og-${g === 'holdem' ? 'holdem2' : g}.jpg" alt="" draggable="false"><span><b>이 방 참가 링크</b><small>방 ${code} · 누르면 바로 이 방으로</small></span></button>
    ${g === 'omok' ? '' : `<button class="sp-opt" data-sp="watch"><img src="/img/og-${g === 'holdem' ? 'holdem2' : g}.jpg" alt="" draggable="false"><span><b>이 방 관전 링크</b><small>자리에 앉지 않고 구경만</small></span></button>`}
    <button class="sp-opt" data-sp="game"><img src="/img/og-${g === 'holdem' ? 'holdem2' : g}.jpg" alt="" draggable="false"><span><b>${gname} 바로가기</b><small>방을 직접 만들거나 고르는 링크</small></span></button>
    <button class="sp-x" data-sp="x">닫기</button></div>`;
  box.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-sp]');
    if (ev.target === box || (b && b.dataset.sp === 'x')) { box.remove(); return; }
    if (!b) return;
    box.remove();
    if (b.dataset.sp === 'join') shareLink(inviteUrl(code, g), g === 'holdem' ? '찬덤 홀덤 초대' : '찬이의 게임월드 초대', `찬이의 게임월드 ${gname} 방 ${code}에 들어와!`);
    else if (b.dataset.sp === 'watch') shareLink(`${inviteUrl(code, g)}?watch=1`, '찬이의 게임월드 관전', `${gname} 방 ${code} 구경하러 와!`);
    else shareLink(gameLink(g), GAME_SHARE[g][0], GAME_SHARE[g][1]);
  });
  document.body.appendChild(box);
}
// 방 밖 공유: 찬이의 게임월드 · 랑방 대전 링크 중에서 고른다 (카톡 미리보기는 각 페이지의 og:image)
function sharePick() {
  document.querySelectorAll('.share-pick').forEach((m) => m.remove());
  const box = document.createElement('div');
  box.className = 'share-pick';
  box.innerHTML = `<div class="sp-card"><h3>공유하기</h3>
    <button class="sp-opt" data-sp="gw"><img src="/img/og-gw5.jpg" alt="" draggable="false"><span><b>찬이의 게임월드</b><small>랑방 대전 · 홀덤 · 섯다 · 오목 모음</small></span></button>
    <button class="sp-opt" data-sp="lb"><img src="/img/og-lb5.jpg" alt="" draggable="false"><span><b>랑방 대전</b><small>바로 게임으로 들어오는 링크</small></span></button>
    <button class="sp-opt" data-sp="holdem"><img src="/img/og-holdem3.jpg" alt="" draggable="false"><span><b>♠ 찬덤 홀덤</b><small>홀덤 화면으로 바로 들어오는 링크</small></span></button>
    <button class="sp-x" data-sp="x">닫기</button></div>`;
  box.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-sp]');
    if (ev.target === box || (b && b.dataset.sp === 'x')) { box.remove(); return; }
    if (!b) return;
    box.remove();
    if (b.dataset.sp === 'holdem') shareLink(gameLink('holdem'), GAME_SHARE.holdem[0], GAME_SHARE.holdem[1]);
    else if (b.dataset.sp === 'lb') shareLink(siteUrl().replace(/\/?$/, '/') + 'langbang/', '랑방 대전', '랑방 대전 도전장! 진상들로부터 우리 아지트 랑방을 같이 지키자');
    else shareLink(siteUrl(), '찬이의 게임월드', '우리 모임 친구들과 폰으로 랑방 대전 · 홀덤 · 섯다 · 오목 한 판 하자!');
  });
  document.body.appendChild(box);
}

const ICON_NOTE = '<p class="muted tiny install-note">이미 설치한 앱 아이콘은 앱을 지우고 다시 설치해야 새 아이콘으로 바뀌어요</p>';
const SHARE_BTN_ONLY = `<button class="btn btn-sm btn-gold share-top" id="share-top" aria-label="공유하기">${P.hubIcon('link', 'hic-sm')}<span class="ib-text"> 공유</span></button>`;
// 앱 설치 버튼(이미 앱으로 열었으면 숨김) + 공유 버튼
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
// 앱 설치 버튼: 그 앱 안이 아니면 늘 보인다. 찬이의 게임월드 앱 안의 홀덤 화면에선 '홀덤 앱 설치' (따로 설치)
const installBtnHTML = () => {
  if (IS_PC) return ''; // PC: 설치 버튼 안 보이게 (폰 앱 설치용)
  if (!isStandalone() && !HOLDEM_APP && S.view === 'gamehome' && (S.game || 'holdem') === 'holdem') return '<button class="btn btn-sm btn-outline install-btn" id="install-holdem" aria-label="찬덤 홀덤 앱 설치">홀덤 앱 설치</button>'; // 게임월드 주소의 홀덤 화면: 홀덤 앱(/holdem)으로
  if (isStandalone() && HOLDEM_APP && S.view === 'gamehome') return '<button class="btn btn-sm btn-outline install-btn" id="install-gw" aria-label="찬이의 게임월드 앱 설치">게임월드 앱 설치</button>'; // 홀덤 앱 안: 게임월드 앱도 따로
  if (isStandalone() && (HOLDEM_APP || (S.game || 'holdem') !== 'holdem' || S.view !== 'gamehome')) return '';
  if (isStandalone()) return '<button class="btn btn-sm btn-outline install-btn" id="install-holdem" aria-label="찬덤 홀덤 앱 설치">홀덤 앱 설치</button>';
  return '<button class="btn btn-sm btn-outline install-btn" id="install-btn" aria-label="앱 설치">앱 설치</button>';
};
// 게임 첫 화면(홀덤·섯다·오목)에도 설정 톱니: 게임 안에서 음소거한 뒤 배경음악을 다시 켤 수 있게
const GEAR_BTN = () => (S.view === 'gamehome' ? `<button class="btn btn-sm btn-outline gh-gear" id="gh-gear" aria-label="설정 (소리·배경음악)">${P.hubIcon('gear', 'hic-sm')}</button>` : '');
const SHARE_BTN = { toString: () => `<span class="top-btns">${installBtnHTML()}${SHARE_BTN_ONLY}${GEAR_BTN()}</span>` };

// ── 아이폰 사파리 확대 막기 (두 손가락 확대 · 두 번 톡 확대는 CSS touch-action 으로) ──
['gesturestart', 'gesturechange'].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault(), { passive: false }));

// ── 앱 설치 (PWA) ──────────────────────────────────
// (이 파일은 index.html 이 늦게 불러올 수 있어서 — 옮겨 온 기록 받기 — 화면이 다 열린 뒤면 바로 등록한다)
if ('serviceWorker' in navigator) { const reg = () => navigator.serviceWorker.register('/sw.js').catch(() => {}); if (document.readyState === 'complete') reg(); else window.addEventListener('load', reg); }
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.installEvt = e; lateInstallReady(); });
window.addEventListener('appinstalled', () => { S.installEvt = null; LS.set('chandem:installed:' + (HOLDEM_APP ? 'holdem' : 'gw'), Date.now()); installDone(); });
// 홀덤 전용 앱 주소(/holdem)로 열렸는지: 설치하면 '찬덤 홀덤' 앱
const HOLDEM_APP = document.documentElement.dataset.app === 'holdem';
const APP_NAME = HOLDEM_APP ? '찬덤 홀덤' : '찬이의 게임월드';
// 설치했는데 아이콘이 안 보일 때 찾는 법 (삼성·크롬)
const INSTALL_FIND = `<div class="inst-find"><b>바탕화면에 아이콘이 안 보이면?</b><ol>
  <li>홈 화면을 위로 밀어 <b>앱 목록(모든 앱)</b>에서 「${APP_NAME}」를 찾아요</li>
  <li>아이콘을 <b>길게 눌러 → 홈 화면에 추가</b></li>
  <li>그래도 없으면 크롬 <b>⋮ → 「설치 및 바로가기 만들기」</b>를 눌러요. <b>「설치」</b>가 보이면 다시 설치하고, <b>「앱이 이미 설치되어 있습니다」</b>가 보이면 설치는 된 거라 눌러서 열면 돼요</li></ol></div>`;
function installDone() {
  S.installing = null;
  document.querySelectorAll('#install-bar').forEach((b) => b.remove());
  openModal('설치 완료 ', `<div class="install-wait"><div class="install-ok"></div><p><b>${APP_NAME}${HOLDEM_APP ? '이' : '가'} 설치됐어요!</b></p>
    <p class="muted small">바탕화면이나 앱 목록의 아이콘으로 열면 전체 화면으로 즐길 수 있어요.</p>
    ${INSTALL_FIND}
    ${ICON_NOTE}<button class="btn btn-gold btn-lg" data-close>확인</button></div>`);
  sound.play('fanfare');
}
// ── 기기 판별 (아이패드는 요즘 'Mac + 터치'로 보여서 따로 본다) ──
const UA = navigator.userAgent;
const IS_IOS = /iPhone|iPad|iPod/i.test(UA) || (/Macintosh|MacIntel/.test(UA + navigator.platform) && navigator.maxTouchPoints > 1);
const IS_KAKAO = /KAKAOTALK/i.test(UA);
const IS_SAMSUNG = /SamsungBrowser/i.test(UA);
// PC(컴퓨터): 안드로이드·아이폰·태블릿이 아니면 → 앱 설치 버튼 · 설치 권하기 · 아래 설치 막대를 안 띄운다
const IS_PC = !IS_IOS && !/Android|Mobi|Tablet|Silk|Kindle|PlayBook|BlackBerry|Opera Mini/i.test(UA);
if (IS_PC) document.documentElement.classList.add('is-pc');
const IN_APP = IS_KAKAO || /NAVER|Instagram|FBAN|FBAV|FB_IAB|Line\/|DaumApps|everytimeApp|KAKAOSTORY|Snapchat|BytedanceWebview|musical_ly|GSA\//i.test(UA) || /\bBAND\//.test(UA);
const IOS_VER = (() => { const m = UA.match(/OS (\d+)[_.](\d+)/); return m ? Number(m[1]) * 100 + Number(m[2]) : 0; })(); // 16.4 → 1604
const IOS_OTHER = IS_IOS && /CriOS|FxiOS|EdgiOS|OPiOS|Whale/i.test(UA); // 아이폰 크롬·파이어폭스 등 (16.4부터 홈 화면 추가 가능)
// 사파리 버전: iOS 26부터 사파리는 주소에 OS 18_6 을 그대로 두고 'Version/26' 만 올린다 → 이걸로 본다
const SAFARI_VER = (() => { const m = !IOS_OTHER && UA.match(/Version\/(\d+)/); return m ? Number(m[1]) : 0; })();
// 삼성 인터넷 '다크 모드' 같은 '강제로 어둡게'는 사이트가 막을 수도, 켜졌는지 알아낼 수도 없다 (삼성 개발자 게시판 · 12/10 확인).
// 크롬의 '웹사이트 어둡게'는 카드 앞면을 '반대 색으로 칠하고 다시 뒤집어' 그리는 방법(style.css .card-face)으로 흰 카드가 되지만,
// 삼성 인터넷은 그 방법도 무시해서(12/10 다시 깐 앱에서 또 검정) 앞면을 그림으로 넣는다(cards.js faceURL) → 밝은 회색까지만.
// 이 창은 원래 하얀 카드 · 원래 색으로 보고 싶을 때 설정 바꾸는 법을 알려 준다
function openColorHelp() {
  openModal('카드가 검게 보이나요?', `<div class="hih">
    ${IS_SAMSUNG
      ? `<p class="hih-why"><b>삼성 인터넷의 「다크 모드」</b>는 폰이 사이트 색을 강제로 바꿔서, 사이트 쪽에서 막을 수가 없어요. 그래서 카드를 <b>그림</b>으로 넣어 다크 모드에서도 <b>밝은 회색</b>으로는 보이게 했어요.</p>
    <p class="hih-why">원래 <b>하얀 카드</b>로 보고 싶으면 아래 중 하나만 해 주세요.</p>
    <div class="hih-way"><b class="hih-tag">방법 1 · 추천</b>
      <ol><li><b>삼성 인터넷</b> 앱을 열어요</li><li>아래 <b>≡ 메뉴 → 설정</b></li><li><b>실험실(Labs)</b> → <b>「웹사이트 다크 테마 사용」</b>을 켜요</li></ol>
      <p class="muted tiny">다크 모드는 그대로 쓰면서 이 게임은 원래 색으로 보여요</p></div>
    <div class="hih-way"><b class="hih-tag">방법 2</b>
      <ol><li>삼성 인터넷 아래 <b>≡ 메뉴</b>를 눌러요</li><li><b>「다크 모드」</b>를 꺼요 (해 모양 · 라이트 모드)</li></ol></div>
    <div class="hih-way"><b class="hih-tag">방법 3</b>
      <ol><li>이 앱을 지우고 <b>크롬</b>에서 chandem.onrender.com 을 열어요</li><li>크롬에서 <b>앱 설치</b>를 다시 해요 <small class="muted">크롬은 처음부터 사이트 색을 바꾸지 않아요</small></li></ol></div>`
      : `<p class="hih-why">폰 브라우저가 화면을 강제로 어둡게 바꾸면 카드 색이 이상해질 수 있어요. 아래 설정을 한 번만 바꿔 주세요.</p>
    <div class="hih-way"><b class="hih-tag">크롬</b>
      <ol><li>크롬 오른쪽 위 <b>⋮ → 설정 → 테마</b></li><li><b>「웹사이트 어둡게」</b> 체크를 풀어요</li></ol></div>`}
    <p class="muted tiny">바꾼 뒤 이 앱을 완전히 닫았다가 다시 열어 주세요.</p>
    <button class="btn btn-gold btn-lg" data-close type="button">알겠어요</button></div>`);
}
// 예전 「카드 색 바로잡기」 버튼으로 고른 값(12/10 오전판)은 이제 안 쓴다 → 지움
LS.del('gw:fdark');
// (예전에는 삼성 인터넷이면 처음 한 번 띄웠지만, 모두에게 뜨면 번잡해서 없앰 · 메뉴의 '카드가 검게 보여요'로만)
function maybeColorHelp() { return false; }
async function copySiteLink() {
  const url = location.origin + (HOLDEM_APP ? '/holdem' : '/');
  try { await navigator.clipboard.writeText(url); toast('링크를 복사했어요. 사파리 주소창에 붙여 넣어 주세요', 'ok'); }
  catch { prompt('이 주소를 복사해서 사파리에서 열어 주세요', url); }
}
// 아이폰 설치 안내 그림 (SVG)
const SVG_SHARE = '<svg class="ios-ico" viewBox="0 0 40 40" aria-hidden="true"><rect x="9" y="14" width="22" height="20" rx="3" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M20 4v19M13 10l7-7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><rect x="15" y="12" width="10" height="4" fill="var(--ios-bg, #1b1f2a)"/></svg>';
const SVG_ADD = '<svg class="ios-ico" viewBox="0 0 40 40" aria-hidden="true"><rect x="6" y="6" width="28" height="28" rx="7" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M20 13v14M13 20h14" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>';
const SVG_MORE = '<svg class="ios-ico" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="15" fill="none" stroke="currentColor" stroke-width="2.4"/><circle cx="13" cy="20" r="2.2" fill="currentColor"/><circle cx="20" cy="20" r="2.2" fill="currentColor"/><circle cx="27" cy="20" r="2.2" fill="currentColor"/></svg>';
// 아이폰: 사파리 26(iOS 26)은 공유 버튼이 ⋯ 메뉴 안으로 들어가고 '웹 앱으로 열기' 스위치가 생겼다 · 그 전 버전은 아래 막대의 공유 버튼
function iosStepsHTML(ver = SAFARI_VER, forced = false) {
  const notFound = '<p class="muted tiny">목록에 없으면 맨 아래 <b>「동작 편집…」</b>을 눌러 「홈 화면에 추가」를 켜 주세요</p>';
  const lastStep = (n, webApp) => `<li><div class="ios-shot ios-shot-top"><span class="ios-cancel">취소</span><span class="ios-title">홈 화면에 추가</span><b class="ios-hl ios-add">추가</b></div>
        <p><b>${n}</b> ${webApp ? '<b>「웹 앱으로 열기」</b>가 켜져 있는지 확인하고, ' : ''}오른쪽 위 <b>「추가」</b>를 누르면 끝!</p></li>`;
  if (IOS_OTHER && !forced) {
    return `<ol class="ios-steps">
      <li><div class="ios-shot ios-shot-bar"><span class="ios-bar"><i></i><i></i><b class="ios-hl">${SVG_SHARE}</b></span></div>
        <p><b>①</b> 주소창 오른쪽의 <b>공유</b> 버튼(네모에 위쪽 화살표)을 눌러요</p></li>
      <li><div class="ios-shot ios-shot-sheet"><span class="ios-row">복사</span><span class="ios-row ios-hl">${SVG_ADD}<b>홈 화면에 추가</b></span></div>
        <p><b>②</b> 목록을 아래로 내려서 <b>「홈 화면에 추가」</b>를 눌러요</p>${notFound}</li>
      ${lastStep('③', false)}
    </ol><p class="muted tiny">안 되면 <b>사파리</b>로 열어서 해 주세요</p>`;
  }
  if (ver >= 26) {
    return `<ol class="ios-steps">
      <li><div class="ios-shot ios-shot-bar"><span class="ios-bar"><i></i><i class="ios-addr"></i><b class="ios-hl">${SVG_MORE}</b></span></div>
        <p><b>①</b> 화면 아래 주소창 오른쪽의 <b>⋯</b> 버튼을 눌러요</p>
        <p class="muted tiny">아래에 <b>공유</b> 버튼(네모에 위쪽 화살표)이 바로 보이면 그걸 눌러도 돼요</p></li>
      <li><div class="ios-shot ios-shot-sheet"><span class="ios-row ios-hl">${SVG_SHARE}<b>공유</b></span><span class="ios-row">즐겨찾기에 추가</span></div>
        <p><b>②</b> 메뉴에서 <b>「공유」</b>를 눌러요</p></li>
      <li><div class="ios-shot ios-shot-sheet"><span class="ios-row">복사</span><span class="ios-row ios-hl">${SVG_ADD}<b>홈 화면에 추가</b></span></div>
        <p><b>③</b> 목록을 아래로 내려서 <b>「홈 화면에 추가」</b>를 눌러요</p>${notFound}</li>
      ${lastStep('④', true)}
    </ol>`;
  }
  return `<ol class="ios-steps">
      <li><div class="ios-shot ios-shot-bar"><span class="ios-bar"><i></i><i></i><b class="ios-hl">${SVG_SHARE}</b><i></i><i></i></span></div>
        <p><b>①</b> 화면 아래 막대 가운데의 <b>공유</b> 버튼(네모에 위쪽 화살표)을 눌러요</p></li>
      <li><div class="ios-shot ios-shot-sheet"><span class="ios-row">복사</span><span class="ios-row">즐겨찾기에 추가</span><span class="ios-row ios-hl">${SVG_ADD}<b>홈 화면에 추가</b></span></div>
        <p><b>②</b> 목록을 아래로 내려서 <b>「홈 화면에 추가」</b>를 눌러요</p>${notFound}</li>
      ${lastStep('③', false)}
    </ol>`;
}
function openIosInstall() {
  if (IN_APP) {
    openModal('아이폰에 앱 설치', `
      <p><b>${IS_KAKAO ? '카카오톡' : '앱'} 안의 브라우저</b>에서는 설치할 수 없어요. <b>사파리로 열어야 설치할 수 있어요.</b></p>
      <p class="muted small">${IS_KAKAO ? '오른쪽 아래 <b>⋯</b> → <b>「다른 브라우저로 열기」</b>를 누르거나, ' : '메뉴(⋯)에서 <b>「Safari로 열기」</b>를 누르거나, '}아래 링크를 복사해서 사파리 주소창에 붙여 넣어 주세요.</p>
      <div class="row"><button class="btn btn-gold grow" id="ios-copy">링크 복사</button>${IS_KAKAO ? `<a class="btn btn-outline grow" href="kakaotalk://web/openExternal?url=${encodeURIComponent(location.origin + (HOLDEM_APP ? '/holdem' : '/'))}">사파리로 열기</a>` : ''}</div>`,
    (b) => { b.querySelector('#ios-copy').onclick = copySiteLink; });
    return;
  }
  if (IOS_OTHER && IOS_VER && IOS_VER < 1604) {
    openModal('아이폰에 앱 설치', `<p>이 브라우저(iOS ${Math.floor(IOS_VER / 100)})에서는 홈 화면에 추가가 안 돼요. <b>사파리로 열어서</b> 다시 앱 설치를 눌러 주세요.</p>
      <button class="btn btn-gold btn-lg" id="ios-copy">링크 복사</button>`, (b) => { b.querySelector('#ios-copy').onclick = copySiteLink; });
    return;
  }
  HO.pairArm(); // 새 아이콘이 이 사파리의 로그인 · 칩을 이어받게 (public/js/handoff.js)
  openModal(`아이폰에 ${APP_NAME} 설치`, `<p class="ios-lead">아이폰은 <b>다운로드가 아니라 「홈 화면에 추가」</b>로 설치해요. 앱스토어에서 받는 게 아니에요.</p>${iosStepsHTML()}
    <p class="muted small">바탕화면에 생긴 ${APP_NAME} 아이콘으로 열면 주소창 없이 전체 화면이에요. 사파리 화면 그대로 열리면, 아이콘을 지우고 「웹 앱으로 열기」를 켠 채 다시 추가해 주세요.</p>${ICON_NOTE}`, null, { wide: true });
}
// ── 설치 안내 (아이폰 사파리 · 안드로이드 크롬) — 탭으로 둘 다 자세히 ──
const IS_ANDROID = /Android/i.test(UA);
// 옮겨 온 브라우저에서 처음 여는 설치 안내 맨 위 인사 (S.cameFrom: kakao · app · br · nochrome — public/js/handoff.js)
function arrivedHello(os) {
  const f = S.cameFrom;
  if (!f) return '';
  const box = (t, body, tail = '') => `<div class="ios-pre ko-hello"><b>${t}</b><p class="small">${body}</p>${tail}</div>`;
  if (os === 'ios') {
    if (f === 'br' || f === 'nochrome') return '';
    return box(f === 'kakao' ? '카카오톡에서 넘어왔어요' : '앱 안 화면에서 사파리로 넘어왔어요',
      '아이폰은 앱스토어에서 받는 앱이 없어요. 대신 <b>사파리 「홈 화면에 추가」</b>를 한 번 해 두면 바탕화면 아이콘으로 <b>앱처럼 전체 화면</b>으로 열려요. 아래 순서대로 30초면 끝나요.',
      '<p class="muted tiny">이미 추가했다면 이 창을 닫고 바탕화면의 아이콘으로 열어 주세요.</p>');
  }
  if (f === 'kakao') return box('카카오톡에서 브라우저로 넘어왔어요', '앱을 깔아 두면 다음부터는 카톡 링크를 눌러도 <b>앱으로 전체 화면</b>에서 열려요. 아래 <b>「지금 설치하기」</b>를 누르거나 순서대로 해 주세요.');
  if (f === 'app') return box('앱 안 화면에서 브라우저로 넘어왔어요', '앱을 깔아 두면 다음부터는 바탕화면 아이콘으로 <b>앱처럼 전체 화면</b>에서 열려요. 아래 <b>「지금 설치하기」</b>를 누르거나 순서대로 해 주세요.');
  if (f === 'br') return box('크롬으로 넘어왔어요', '크롬에서 앱을 깔아 두면 다음부터는 바탕화면 아이콘으로 <b>앱처럼 전체 화면</b>에서 열려요. 아래 <b>「지금 설치하기」</b>를 누르거나 순서대로 해 주세요.');
  return box('크롬이 없어서 이 브라우저에서 열었어요', '여기서도 바탕화면에 아이콘을 만들 수 있어요. 삼성 인터넷은 아래 <b>≡ → 「현재 페이지 추가」 → 「홈 화면」</b>을 눌러 주세요. 크롬을 깔면 아래 순서대로 앱으로 설치할 수 있어요.');
}
function androidStepsHTML() {
  return `${IS_ANDROID ? arrivedHello('and') : ''}<ol class="ios-steps and-steps">
    <li><div class="ios-shot ios-shot-bar and-bar"><span class="ios-bar"><i class="ios-addr"></i><b class="ios-hl">⋮</b></span></div>
      <p><b>①</b> <b>크롬</b>으로 이 페이지를 열고, 주소창 오른쪽 <b>⋮</b>(점 세 개)를 눌러요</p>
      <p class="muted tiny">카카오톡에서 열었다면 오른쪽 아래 <b>⋮ → 「다른 브라우저로 열기」 → 크롬</b> · 삼성 인터넷은 아래 <b>≡ → 「현재 페이지 추가」 → 「홈 화면」</b></p></li>
    <li><div class="ios-shot ios-shot-sheet"><span class="ios-row">새 탭</span><span class="ios-row ios-hl ios-sm"><b>설치 및 바로가기<br>만들기</b></span></div>
      <p><b>②</b> 메뉴에서 <b>「설치 및 바로가기 만들기」</b>를 눌러요</p>
      <p class="muted tiny">안 보이면 <b>「저장 및 공유」</b> 안에 있어요 · 예전 크롬은 <b>「앱 설치」</b></p></li>
    <li><div class="ios-shot ios-shot-sheet"><span class="ios-row ios-hl">${SVG_ADD}<b>설치</b></span><span class="ios-row ios-sm">바로가기 만들기</span></div>
      <p><b>③</b> 아래에 뜨는 창에서 <b>「설치」</b>를 골라요</p>
      <p class="muted tiny">「바로가기 만들기」는 앱이 아니라 크롬 바로가기예요 · 이 창 없이 바로 설치 창이 뜨면 다음으로</p></li>
    <li><div class="ios-shot ios-shot-top"><span class="ios-title">${APP_NAME} 설치</span><b class="ios-hl ios-add">설치</b></div>
      <p><b>④</b> 한 번 더 <b>「설치」</b>를 누르면 끝! 10~30초 뒤 바탕화면·앱 목록에 아이콘이 생겨요</p></li>
    <li><p><b>⑤</b> <b>「안전하지 않은 앱 차단됨」</b>이 뜨면 「확인」 말고 <b>「자세히」 → 「무시하고 설치」</b> (플레이 스토어 앱이 아니라서 뜨는 안내예요)</p></li>
  </ol>
  <details class="hih-more"><summary>「설치」 대신 <b>「앱이 이미 설치되어 있습니다」</b>가 나와요</summary>${alreadyInstalledHTML()}</details>`;
}
// 크롬 설치 창에 「설치」 대신 「앱이 이미 설치되어 있습니다」: 이 주소를 맡은 앱이 폰에 남아 있다
//  (홀덤 화면은 찬이의 게임월드 앱(주소 전체를 맡음)이나 아이콘만 지운 예전 홀덤 앱 · 게임월드 화면은 게임월드 앱이나 예전 방식 홀덤 앱)
function alreadyInstalledHTML() {
  return HOLDEM_APP
    ? `<p class="small">폰에 <b>찬덤 홀덤</b> 앱이 아직 남아 있거나(아이콘만 지우면 앱은 남아요) <b>찬이의 게임월드</b> 앱이 깔려 있으면, 크롬이 이 화면을 그 앱 것으로 봐서 그래요.</p>
    <ol class="install-steps small"><li><b>설정 → 애플리케이션</b>에서 그 앱을 찾아 <b>삭제</b>해요 <small class="muted">(로그인한 칩·기록은 그대로예요)</small></li>
      <li>크롬에서 이 화면을 다시 열고 위 순서대로 설치해요</li>
      <li>게임월드 앱을 지웠다면 홀덤을 깐 <b>다음에</b> 다시 깔아요 <small class="muted">(그 순서여야 둘 다 깔려요)</small></li></ol>`
    : `<p class="small">폰에 <b>찬이의 게임월드</b> 앱이 이미 있거나, 찬덤 홀덤 앱을 <b>예전 방식</b>으로 깔았으면 크롬이 이 화면을 그 앱 것으로 봐서 그래요. 게임월드 앱이 있으면 앱 목록에서 찾아 열면 돼요.</p>
    <ol class="install-steps small"><li>예전 홀덤 앱이면 <b>설정 → 애플리케이션 → 찬덤 홀덤 → 삭제</b> <small class="muted">(로그인한 칩·기록은 그대로예요)</small></li>
      <li>크롬에서 <b>chandem.onrender.com/holdem</b> 을 열어 홀덤 앱을 <b>먼저</b> 깔아요</li>
      <li>그다음 이 화면에서 위 순서대로 게임월드를 깔아요</li></ol>`;
}
function iosGuideHTML() {
  const inSafari = IS_IOS && !IN_APP && !IOS_OTHER;
  return `${arrivedHello('ios')}<p class="ios-lead">아이폰은 앱스토어가 아니라 <b>사파리의 「홈 화면에 추가」</b>로 설치해요.${inSafari ? ' 지금 사파리라서 바로 할 수 있어요.' : ' <b>꼭 사파리</b>에서 해 주세요.'}</p>
    ${inSafari ? '' : `<div class="ios-pre"><b>⓪ 사파리로 열기</b><p class="small">카카오톡에서 열었다면 오른쪽 아래 <b>⋯ → 「다른 브라우저로 열기」</b> (또는 「Safari로 열기」). 사파리가 홈 화면에 안 보이면 화면 가운데를 아래로 쓸어 <b>검색에 「Safari」</b>를 치면 나와요. 사파리는 아이폰에 원래 깔려 있어요 (지웠다면 앱스토어에서 「Safari」 받기).</p></div>`}
    ${IS_IOS ? iosStepsHTML() : `<h4 class="ios-ver">iOS 26 (사파리 26) 이상</h4>${iosStepsFor(26)}<details class="hih-more"><summary>예전 아이폰 (iOS 18 이하)</summary>${iosStepsFor(18)}</details>`}
    <p class="muted small">끝나면 바탕화면에 생긴 <b>${APP_NAME}</b> 아이콘으로 열어요. 주소창 없이 전체 화면이에요. 사파리 화면 그대로 열리면 아이콘을 지우고 <b>「웹 앱으로 열기」</b>를 켠 채 다시 추가해 주세요.</p>`;
}
// 아이폰이 아닌 기기에서 아이폰 탭을 볼 때: 버전별 안내를 그대로 보여 준다
function iosStepsFor(ver) { return iosStepsHTML(ver, true); }
function openInstallGuide(tab) {
  tab = tab || (IS_IOS ? 'ios' : 'and');
  if (IS_IOS && !IN_APP) HO.pairArm(); // 아이폰 사파리: 새 아이콘이 로그인 · 칩을 이어받게 (사파리가 아니면 알아서 안 함)
  const draw = (t) => `<div class="hist-tabs inst-tabs"><button type="button" class="${t === 'ios' ? 'on' : ''}" data-it="ios">아이폰 (사파리)</button><button type="button" class="${t === 'and' ? 'on' : ''}" data-it="and">안드로이드 (크롬)</button></div>
    <div class="inst-why"><b>왜 설치해요?</b> 주소창 없이 <b>전체 화면</b> · 아이콘 한 번에 바로 · 화면이 꺼져도 방으로 바로 돌아와요. 돈도 용량도 거의 안 들어요.</div>
    ${t === 'ios' ? iosGuideHTML() : androidStepsHTML()}
    ${(t === 'ios' && IS_IOS) || (t === 'and' && !IS_IOS) ? `<button class="btn btn-gold btn-lg" id="inst-go" type="button">${t === 'ios' ? (IN_APP ? '사파리로 열기 · 링크 복사' : '알겠어요 · 따라 하기') : S.installEvt ? '지금 설치하기' : '알겠어요 · 따라 하기'}</button>` : ''}
    ${ICON_NOTE}`;
  openModal(`${APP_NAME} 앱 설치 방법`, draw(tab), (b) => {
    const bind = () => {
      b.querySelectorAll('[data-it]').forEach((x) => { x.onclick = () => { b.innerHTML = draw(x.dataset.it); bind(); }; });
      const go = b.querySelector('#inst-go');
      if (go) go.onclick = () => { if (IS_IOS && IN_APP) { openIosInstall(); return; } if (!IS_IOS && S.installEvt) { closeModal(); installApp(); return; } closeModal(); toast(IS_IOS ? '사파리 아래 ⋯ 또는 공유 버튼 → 「홈 화면에 추가」' : '크롬 ⋮ → 「설치 및 바로가기 만들기」 → 「설치」', 'info'); };
    };
    bind();
  }, { wide: true });
}
// 앱이 안 깔린 휴대폰: 하루 한 번 '앱으로 설치하면 전체 화면' 안내
// 띄우는 때: 기분 좋은 순간 — 내가 한 판 이겼을 때(방 안에선 위쪽에, 내 차례가 오면 바로 사라짐) · 판을 하고 방에서 나왔을 때
function maybeInstallNudge(inRoom = false) {
  if (isStandalone() || !(IS_IOS || IS_ANDROID) || S.nudgeShown || document.getElementById('open-in-app')) return;
  if (document.querySelector('.modal-backdrop') || document.getElementById('inst-nudge')) return;
  if (inRoom) { const st = S.state; if (S.view !== 'room' || !st || (st.hand && st.me && st.hand.toActId === st.me.id && !st.hand.finished)) return; }
  else if (S.view === 'room') return;
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  if (LS.get('chandem:instNudge', '') === today) return;
  S.nudgeShown = true;
  LS.set('chandem:instNudge', today);
  const el = document.createElement('div');
  el.id = 'inst-nudge'; el.className = 'inst-nudge' + (inRoom ? ' top' : '');
  el.innerHTML = `<img src="/img/holdem-icon-192.png?v=2" alt="" width="44" height="44"><div class="grow"><b>${APP_NAME} 앱으로 설치하세요</b><small>${IS_IOS ? (IN_APP ? '카톡 브라우저 말고 사파리에서 설치돼요' : '사파리 공유 → 「홈 화면에 추가」') : '크롬 ⋮ → 「설치 및 바로가기 만들기」'} · 주소창 없이 전체 화면</small></div>
    <div class="in-btns"><button class="btn btn-gold btn-sm" type="button" data-n="go">설치 방법</button><button class="btn btn-ghost btn-sm" type="button" data-n="x">오늘은 그만</button></div>`;
  document.body.appendChild(el);
  el.querySelector('[data-n="go"]').onclick = () => { el.remove(); openInstallGuide(); };
  el.querySelector('[data-n="x"]').onclick = () => el.remove();
  setTimeout(() => el.remove(), inRoom ? 10000 : 20000);
}
// ── 앱이 이미 깔려 있는데 웹(크롬)으로 열었을 때: 위에 「앱으로 열기」 ──
// 브라우저가 웹페이지에서 앱을 저절로 켜는 건 막아 두어서, 한 번 누르게 한다.
// 확인 방법: 크롬의 getInstalledRelatedApps (안드로이드 크롬 84+, PC 크롬·엣지 140+) · 아이폰 사파리는 알 방법이 없음
async function checkInstalledApp() {
  if (S.appCheckDone || isStandalone() || IS_IOS || IN_APP) return;
  S.appCheckDone = true;
  let yes = false;
  try { if (navigator.getInstalledRelatedApps) yes = ((await navigator.getInstalledRelatedApps()) || []).length > 0; } catch {}
  if (yes) showOpenInApp();
}
// 12/09 밤: 안드로이드 크롬은 이 사이트 안의 링크(intent 주소 포함)로는 설치한 앱(WebAPK)을 켜 주지 않는다 —
//  눌러도 같은 화면만 다시 열려서 '안 열린다'로 보였다. 그래서 안드로이드는 버튼을 누르면 「앱으로 여는 법」 안내를 띄운다.
//  (PC 크롬·엣지는 새 창 링크를 설치한 앱으로 열어 줘서 그대로 둔다 · 크롬 139+)
function showOpenInApp() {
  if (document.getElementById('open-in-app') || S.view === 'room' && S.state && S.state.room.phase === 'playing') return;
  if (sessionStorage.getItem('chandem:openAppX') || LS.get('chandem:openAppOff', '')) return;
  const el = document.createElement('div');
  el.id = 'open-in-app'; el.className = 'open-in-app';
  el.innerHTML = `<img src="/img/holdem-icon-192.png?v=2" alt="" width="34" height="34"><div class="grow"><b>${APP_NAME} 앱이 깔려 있어요</b><small>${IS_ANDROID ? '홈 화면의 앱 아이콘으로 열어 주세요' : '안 넘어가면 주소창 오른쪽 「앱에서 열기」 아이콘'}</small></div>
    ${IS_ANDROID ? '<button type="button" class="btn btn-gold btn-sm" data-oia="how">앱으로 열기</button>'
      : `<a class="btn btn-gold btn-sm" href="${esc(location.href)}" target="_blank" rel="noopener">앱으로 열기</a>`}<button type="button" class="oia-x" aria-label="닫기">✕</button>`;
  document.body.appendChild(el);
  el.querySelector('.oia-x').onclick = () => { try { sessionStorage.setItem('chandem:openAppX', '1'); } catch {} el.remove(); };
  const how = el.querySelector('[data-oia="how"]');
  if (how) how.onclick = () => openAppHowTo(el);
}
function openAppHowTo(bar) {
  openModal(`${APP_NAME} 앱으로 여는 법`, `<p class="small">크롬은 웹페이지 안의 버튼으로 앱을 바로 켜지 못하게 막아 둬서, 이렇게 열어 주세요.</p>
    <ol class="install-steps small">
      <li><b>홈 화면</b>(또는 앱 목록)에서 <b>「${APP_NAME}」 아이콘</b>을 눌러요 <small class="muted">← 제일 확실해요</small></li>
      <li>또는 크롬 오른쪽 위 <b>⋮</b> 메뉴에 <b>「${APP_NAME} 열기」</b>나 <b>「앱에서 열기」</b>가 보이면 그걸 눌러요</li>
    </ol>
    <div class="oia-links small"><b>카톡 · 문자 링크도 앱으로 바로 열리게 하려면 (한 번만)</b>
      <ol class="install-steps">
        <li>홈 화면의 <b>${APP_NAME} 아이콘을 꾹</b> 눌러 <b>ⓘ (앱 정보)</b>로 들어가요</li>
        <li><b>「기본으로 설정」</b>(폰에 따라 「기본으로 열기」 · 「기본값으로 설정」)을 눌러요</li>
        <li><b>「지원되는 웹 주소」</b>(또는 「지원되는 링크 열기」)를 켜고, <b>chandem.onrender.com</b> 을 켜요</li>
      </ol>
      <small class="muted">폰에 따라 메뉴 이름이 조금 달라요. 앱을 지우고 다시 깔면 꺼져 있을 수 있어요.</small></div>
    <p class="muted tiny">로그인 · 칩 · 기록은 앱에서도 그대로예요. 이 크롬 창은 닫아도 돼요.</p>
    <div class="row gap" style="margin-top:10px"><button class="btn btn-gold grow" type="button" data-h="ok">알겠어요</button><button class="btn btn-ghost" type="button" data-h="off">이 안내 그만 보기</button></div>`, (b) => {
    b.querySelector('[data-h="ok"]').onclick = () => closeModal();
    b.querySelector('[data-h="off"]').onclick = () => { LS.set('chandem:openAppOff', '1'); if (bar) bar.remove(); closeModal(); };
  });
}
/** 아이폰 + 카톡·네이버 등 앱 안 브라우저: 메인 위에 "사파리로 열어야 설치할 수 있어요" 띠 */
function iosInAppBannerHTML() {
  if (!IS_IOS || !IN_APP || isStandalone()) return '';
  return `<div class="ios-banner" role="note"><b>사파리로 열어야 설치할 수 있어요</b>
    <small>${IS_KAKAO ? '카카오톡은 오른쪽 아래 <b>⋯</b> → <b>「다른 브라우저로 열기」</b>' : '메뉴(⋯) → <b>「Safari로 열기」</b>'} · 또는 링크를 복사해서 사파리에 붙여 넣기</small>
    <button class="btn btn-sm btn-gold" id="ios-banner-copy">링크 복사</button></div>`;
}
document.addEventListener('click', (e) => { if (e.target.closest('#ios-banner-copy')) copySiteLink(); });

// ── 설치한 앱(홈 화면)으로 열었을 때: 화면 높이 맞추기 ──
// 아이폰 설치 앱 + 상태 막대 비침(black-translucent)에서는 innerHeight 가 위쪽 상태 막대만큼 짧게 나와
// 아래에 빈 띠가 생긴다 → 실제 화면 높이(screen)를 쓰고, 위·아래는 CSS 의 safe-area 여백으로 비킨다
// 화면 위 상태 막대가 겹치는 높이(safe-area-inset-top)를 실제 px 로 재 본다
function safeTopPx() {
  try {
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:env(safe-area-inset-top,0px);visibility:hidden;pointer-events:none';
    document.documentElement.appendChild(d);
    const v = d.getBoundingClientRect().height || 0;
    d.remove();
    return v;
  } catch { return 0; }
}
function fitAppHeight() {
  if (!isStandalone()) { document.documentElement.classList.remove('gw-standalone'); return; }
  let h = window.innerHeight;
  if (window.visualViewport) h = Math.max(h, window.visualViewport.height);
  if (IS_IOS && window.screen) {
    const land = window.matchMedia && matchMedia('(orientation: landscape)').matches;
    const sh = land ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
    // 화면 높이로 메우는 건 상태 막대가 화면 위에 겹칠 때만 (그때 innerHeight 가 짧게 나오던 문제)
    // 겹치지 않으면 innerHeight 가 맞는 높이라 화면 높이를 쓰면 오히려 아래가 잘린다
    if (sh > 0 && (land || safeTopPx() > 0)) h = Math.max(h, sh);
  }
  document.documentElement.classList.add('gw-standalone');
  document.documentElement.style.setProperty('--app-h', Math.round(h) + 'px');
}
fitAppHeight();
// 설치한 앱(안드로이드) 화면 방향: 평소엔 세로로 고정 · 게임방에서 돌리기 버튼을 누른 때만 가로 (사장님 12/10)
//  ※ 평소 방향은 설치 정보(manifest)의 orientation 이 정한다 — 두 앱(찬덤 홀덤 · 찬이의 게임월드) 다 'portrait-primary'
//    안드로이드 크롬은 JS 잠금(screen.orientation.lock)을 전체 화면일 때만 받아 준다 (크롬 원본 screen_orientation_provider.cc
//    FullScreenRequired 확인, 12/10) → 아래 잠금은 전체 화면(가로 보기 · 전체 화면 버튼)일 때만 듣고, 평소엔 조용히 실패한다
//    12/10 새벽엔 이 잠금만 믿고 게임월드 설치 정보를 'any' 로 둬서, 폰의 「자동 회전」이 켜진 폰은 기울이면 계속 돌았다 (사장님 '자꾸 저절로 돌아가')
//  설치 정보는 설치할 때 폰에 새겨진다 — 바꾸면 크롬이 앱을 켤 때(하루 한 번) 살펴보고 충전 중 · 와이파이일 때 고쳐 깐다 (바로는 다시 설치)
//  'portrait-primary' = 똑바로 세운 세로 하나(거꾸로도 안 돌아감) · 'landscape' = 가로(어느 쪽으로 눕혀도 바로 보이게)
//  아이폰은 웹 앱이 방향을 정할 수 없어서(폰 설정대로) 건드리지 않음 · 브라우저 탭은 폰 설정대로
// 가로는 홀덤을 치는 동안만 (대기실 · 홈 · 섯다 · 오목은 세로)
function landRoom() { return S.view === 'room' && !!S.state && S.state.room.phase !== 'lobby' && gameOf(S.state) === 'holdem'; }
function wantDir() { return S.landLock && landRoom() ? 'landscape' : 'portrait-primary'; }
function applyOrient(force) {
  if (!isStandalone() || !IS_ANDROID) return Promise.resolve(false);
  const so = screen.orientation;
  if (!so || !so.lock || S.plBusy) return Promise.resolve(false); // 고정을 거는 중엔 끼어들지 않음 (나중 잠금이 앞 잠금을 취소시킴)
  const want = wantDir(); // 게임방을 나오면 다시 세로
  if (!force && S.orientLock === want) return Promise.resolve(true);
  S.orientLock = want;
  try { return so.lock(want).then(() => true, () => false); } catch { return Promise.resolve(false); }
}
applyOrient();
// 앱으로 돌아오거나 전체 화면을 켜고 끄면 폰이 방향 잠금을 놓기도 해서 다시 잠근다
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') applyOrient(true); });
window.addEventListener('pageshow', () => applyOrient(true));
document.addEventListener('fullscreenchange', () => setTimeout(() => applyOrient(true), 300));
// ── 세로 고정 (12/14 사장님 「자꾸 화면이 가로세로 흔들린데 차라리 세로고정버튼을 만들어주던가」) ──
//  왜 흔들리나: 크롬 · 삼성 인터넷 탭(카톡 링크로 열면 여기로 옴)은 폰의 「자동 회전」을 따라 돈다 → 누워서 · 책상에 놓고 치면
//   조금만 기울여도 가로 ↔ 세로가 왔다 갔다 · 가로로 돌아간 채 가로 · 세로 버튼을 눌러도 「폰을 세로로 세워 주세요」만 떴다
//  웹페이지는 전체 화면일 때만 방향을 잠글 수 있어서(안드로이드 크롬 · 삼성 인터넷 · 위 applyOrient 주석) → 켜면 전체 화면으로 바꾸고 세로로 잠근다
//  전체 화면이 풀리면(뒤로 가기 · 다른 앱 다녀오기) 다음에 화면을 누를 때 다시 건다 (전체 화면은 누름이 있어야만 켜짐)
//  12/14 j: 게임방 위 방향 버튼 → 「화면 방향」 창에서 세로로 고정 · 가로로 고정(S.landLock · 홀덤 치는 동안만) · 고정 안 함 · 전체 화면 끄기를 누르면 고정도 꺼짐
//  아이폰 · 잠금이 안 되는 브라우저(카톡 안 등)는 폰에서 직접 고정하는 법을 안내 · PC 는 안 보임
S.portLock = LS.get('chandem:portLock', false) === true;
S.landLock = !S.portLock && LS.get('chandem:landLock', false) === true;
const dirLocked = () => S.portLock || S.landLock; // 세로든 가로든 고정 중
function saveDirLock(dir) { S.portLock = dir === 'port'; S.landLock = dir === 'land'; LS.set('chandem:portLock', S.portLock); LS.set('chandem:landLock', S.landLock); }
const canPortLock = () => !IS_PC && !IS_IOS && !!(screen.orientation && screen.orientation.lock) && !!document.documentElement.requestFullscreen;
// 브라우저가 대답을 안 하고 붙잡고 있으면(앱 안 화면 등) 2.5초 뒤 실패로 친다 — 스위치가 켜진 채 멈춰 있지 않게
const plWithin = (p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 2500))]);
async function portLockApply() {
  if (!dirLocked() || !canPortLock() || S.plBusy) return false;
  const want = wantDir();
  S.plBusy = true;
  try {
    if (!document.fullscreenElement) await plWithin(document.documentElement.requestFullscreen({ navigationUI: 'hide' }));
    await plWithin(screen.orientation.lock(want));
    S.orientLock = want;
    return true;
  } catch { return false; } finally { S.plBusy = false; }
}
function refreshOrientUI() { if (S.view === 'room' && S.state && document.getElementById('g-top')) renderTop(S.state); }
const setPortLock = (on) => setDirLock(on ? 'port' : '');
// dir: 'port' 세로로 고정 · 'land' 가로로 고정 · '' 고정 안 함
async function setDirLock(dir) {
  if (dir && !canPortLock()) { openPortLockHelp(); return false; }
  saveDirLock(dir);
  if (dir) {
    if (!(await portLockApply())) {
      saveDirLock('');
      if (document.fullscreenElement && !S.userFs) document.exitFullscreen().catch(() => {});
      refreshOrientUI(); openPortLockHelp(); return false;
    }
    toast(dir === 'land' ? '화면을 가로로 고정했어요 · 홀덤을 치는 동안만 가로예요' : '화면을 세로로 고정했어요 · 설정에서 끌 수 있어요', 'ok');
  } else {
    try { screen.orientation.unlock(); } catch {}
    if (document.fullscreenElement && !S.userFs) document.exitFullscreen().catch(() => {});
    setTimeout(() => applyOrient(true), 400);
    toast(isStandalone() ? '화면 고정을 풀었어요' : '화면 고정을 풀었어요 · 폰 설정대로 움직여요', 'info');
  }
  refreshOrientUI();
  return true;
}
function openPortLockHelp() {
  openModal('세로로 고정하려면', `<p class="small">${IS_IOS ? '아이폰은 웹페이지가 화면 방향을 정하지 못하게 막아 두었어요 (애플 정책).' : '이 브라우저는 웹페이지가 화면 방향을 잠그지 못하게 해 두었어요.'} 폰에서 직접 고정해 주세요.</p>
    <ol class="install-steps small">${IS_IOS
      ? '<li>화면 <b>오른쪽 위 모서리</b>를 아래로 쓸어내려 <b>제어 센터</b>를 열어요 <small class="muted">(홈 버튼 있는 아이폰은 아래에서 위로)</small></li><li><b>자물쇠 버튼</b>(화살표가 둘러싼 자물쇠)을 눌러 켜요</li>'
      : '<li>화면 <b>맨 위</b>를 아래로 쓸어내려 <b>빠른 설정</b>을 열어요</li><li><b>「자동 회전」</b>을 눌러 꺼요</li>'}</ol>
    ${IS_IOS ? '<p class="muted small">가로로 넓게 보려면 자물쇠를 끄고 폰을 눕히면 돼요.</p>' : '<p class="muted tiny">크롬이나 삼성 인터넷으로 열면 찬덤의 「세로 고정」 버튼 하나로 고정돼요.</p>'}
    <button class="btn btn-gold grow" type="button" data-close style="width:100%;margin-top:6px">알겠어요</button>`);
}
// 게임방 위 방향 버튼 (폰): 세로로 고정 · 가로로 고정 · 고정 안 함 (12/14 j 사장님 「애들이 세로고정 안되는 게 있다고 고정버튼좀」)
function openOrientModal() {
  if (!canPortLock()) { openPortLockHelp(); return; }
  const cur = S.portLock ? 'port' : S.landLock ? 'land' : '';
  const opt = (k, ico, t, sub) => `<button type="button" class="dir-opt${cur === k ? ' on' : ''}" data-dir="${k}" aria-pressed="${cur === k}">${ico}<span><b>${t}</b><small>${sub}</small></span>${cur === k && k ? `<i class="dir-lock" aria-hidden="true">${TI.lock}</i>` : ''}</button>`;
  openModal('화면 방향', `<div class="dir-list">
    ${opt('port', TI.phoneV, '세로로 고정', '폰을 기울여도 안 돌아가요')}
    ${opt('land', TI.phoneH, '가로로 고정', '홀덤 칠 때 넓게 봐요')}
    ${opt('', TI.rotate, '고정 안 함', isStandalone() ? '평소대로 움직여요' : '폰 설정대로 움직여요')}
    </div><p class="muted small">고정하면 전체 화면으로 바뀌어요.</p>`, (b) => {
    b.querySelectorAll('[data-dir]').forEach((x) => {
      x.onclick = () => { const d = x.dataset.dir; closeModal(); sound.play('tap'); if (d || cur) setDirLock(d); };
    });
  });
}
// 켜 둔 채 전체 화면이 풀렸으면 다음 누름에 다시 건다 (버튼 · 메뉴 칸 · 스위치는 제 일을 하게 빼 둠)
document.addEventListener('click', (e) => {
  if (!dirLocked() || document.fullscreenElement || !canPortLock()) return;
  if (S.landLock && !landRoom()) return; // 가로 고정은 홀덤 판에 들어가서 처음 누를 때 건다
  if (e.target && e.target.closest && e.target.closest('[data-nolock], [data-m], .switch, .set-row, input, textarea, select, a[href]')) return;
  portLockApply();
});
// 다른 길(전체 화면 버튼 등)로 전체 화면이 켜져도 켜 둔 방향으로 잠근다
document.addEventListener('fullscreenchange', () => {
  if (!dirLocked() || !document.fullscreenElement || !canPortLock()) return;
  // 고정을 거는 중이면 건너뜀: 폰이 도는 사이(0.12초 뒤) 또 잠그면 브라우저가 앞 잠금을 취소해서 「안 돼요」 안내가 뜨고 고정이 풀렸다 (12/14 j)
  setTimeout(() => { if (document.fullscreenElement && !S.plBusy) screen.orientation.lock(wantDir()).catch(() => {}); }, 120);
});
// 아이폰 사파리·카카오톡 안 브라우저: 아래 도구 막대가 화면을 덮을 수 있어서 '실제로 보이는 높이'로 게임 화면을 맞춘다
function fitVisibleHeight() {
  if (!IS_IOS || isStandalone() || !window.visualViewport) return;
  document.documentElement.style.setProperty('--vv-h', Math.round(window.visualViewport.height) + 'px');
  document.documentElement.classList.add('gw-vv');
}
fitVisibleHeight();
if (window.visualViewport) {
  visualViewport.addEventListener('resize', fitVisibleHeight); visualViewport.addEventListener('scroll', fitVisibleHeight);
  // 키보드가 닫힌 뒤(글자 칸에서 커서가 빠진 상태) 화면이 밀려 있으면 바로 되돌림 — 치는 중에는 건드리지 않음
  visualViewport.addEventListener('resize', () => setTimeout(() => { const a = document.activeElement; if (!a || !/^(INPUT|TEXTAREA)$/.test(a.tagName)) unshiftApp(); }, 80));
}
['resize', 'orientationchange', 'pageshow'].forEach((ev) => window.addEventListener(ev, () => setTimeout(() => { fitAppHeight(); unshiftApp(); }, 60)));
// 아이폰 설치 앱: 키보드를 닫거나 앱으로 돌아왔을 때 화면이 아래로 밀린 채 남아 아래가 잘리던 문제
// → 게임 화면이면 맨 위로 되돌린다 (게임 화면은 style.css 에서 화면에 고정 · 대기실 같은 긴 화면은 건드리지 않음)
function unshiftApp() {
  const de = document.documentElement;
  // 설치 앱 + 아이폰 사파리·카톡 안 브라우저(gw-vv): 키보드를 닫은 뒤 화면이 밀린 채 남지 않게 맨 위로
  if (!(isStandalone() || de.classList.contains('gw-vv')) || !de.classList.contains('gw-ingame')) return;
  try {
    window.scrollTo(0, 0); de.scrollTop = 0; document.body.scrollTop = 0;
    // 글자 칸에 커서가 가면 브라우저가 '넘침 숨김' 상자 안까지 몰래 스크롤하기도 해서 게임 상자도 되돌린다
    document.querySelectorAll('.game, .g-main').forEach((el) => { if (el.scrollTop) el.scrollTop = 0; });
  } catch { /* 무시 */ }
}
document.addEventListener('focusout', () => setTimeout(unshiftApp, 120));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(unshiftApp, 80); });

// 크롬 설치 창 띄우기 (안내를 본 뒤 버튼으로)
async function promptInstall() {
  if (!S.installEvt) { toast('크롬 ⋮ → 「설치 및 바로가기 만들기」 → 「설치」를 눌러 주세요', 'info'); return; }
  S.installEvt.prompt();
  const r = await S.installEvt.userChoice.catch(() => null);
  if (r && r.outcome === 'accepted') {
    S.installEvt = null;
    // 크롬은 진행률을 알려 주지 않아서, 끝났다는 신호(appinstalled)가 올 때까지 '설치 중'을 보여 준다
    S.installing = Date.now();
    openModal('앱 설치 중', `<div class="install-wait"><div class="spinner" aria-hidden="true"></div>
      <p><b>설치하고 있어요…</b></p><p class="small"><b>「안전하지 않은 앱 차단됨」</b>이 뜨면 <b>자세히 → 무시하고 설치</b>를 눌러 주세요</p><p class="muted small">보통 10~30초 걸려요. 끝나면 바탕화면과 앱 목록에 아이콘이 생겨요.</p>
      <p class="muted small" data-install-sec>0초</p>${ICON_NOTE}</div>`);
    const t = setInterval(() => {
      const el = document.querySelector('[data-install-sec]');
      if (!el || !S.installing) { clearInterval(t); return; }
      const sec = Math.round((Date.now() - S.installing) / 1000);
      el.textContent = sec < 60 ? `${sec}초` : '오래 걸리면 알림창이나 바탕화면을 확인해 주세요';
    }, 1000);
  }
}
// 안드로이드: 플레이 스토어 앱이 아니라서 '안전하지 않은 앱 차단됨'(플레이 프로텍트)이 뜰 수 있다 → '무시하고 설치'
function protectHTML() {
  return `<div class="protect">
    <p>설치하다가 아래처럼 <b>「안전하지 않은 앱 차단됨」</b> 창이 뜰 수 있어요. 플레이 스토어를 거치지 않은 앱이라 휴대폰이 보여 주는 안내예요. 찬덤 앱은 안전해요.</p>
    <div class="pt-mock" aria-hidden="true"><b>안전하지 않은 앱 차단됨</b><small>Play 프로텍트에서 이 앱을 인식하지 못했어요…</small>
      <div class="pt-btns"><span class="pt-more">자세히 ▾</span><span>확인</span></div>
      <div class="pt-ignore">무시하고 설치</div></div>
    <ol class="install-steps"><li><b>「확인」은 누르지 마세요</b> (설치가 취소돼요)</li><li><b>「자세히」</b>를 눌러 펼쳐요</li><li><b>「무시하고 설치」</b>를 누르면 끝!</li></ol>
  </div>`;
}
async function installApp() {
  const ua = UA;
  const url = location.origin + (HOLDEM_APP ? '/holdem' : '/');
  const ios = IS_IOS;
  const kakao = IS_KAKAO;
  const inApp = IN_APP;
  if (ios) { openIosInstall(); return; }
  if (S.installEvt && !inApp && !ios) {
    openModal('앱 설치 전에 꼭 보세요', `${protectHTML()}
      <button class="btn btn-gold btn-lg" id="go-install" type="button">알겠어요 · 설치하기</button>`, (b) => {
      b.querySelector('#go-install').onclick = () => { closeModal(); promptInstall(); };
    });
    return;
  }
  if (inApp) {
    const outer = kakao ? `kakaotalk://web/openExternal?url=${encodeURIComponent(url)}`
      : ios ? null : `intent://${location.host}/#Intent;scheme=https;package=com.android.chrome;end`;
    openModal('앱 설치', `
      <p>지금은 <b>${kakao ? '카카오톡' : '앱'} 안의 브라우저</b>라서 설치할 수 없어요.</p>
      <p class="muted small">${ios ? '사파리' : '크롬·삼성 인터넷 같은 브라우저'}로 연 다음 <b>앱 설치</b>를 다시 눌러 주세요.</p>
      ${outer ? `<a class="btn btn-gold btn-lg" href="${outer}">${kakao ? '바깥 브라우저로 열기' : ios ? '사파리로 열기' : '크롬으로 열기'}</a>` : `<p class="muted small">오른쪽 아래(또는 위) <b>⋯ → 다른 브라우저로 열기</b>를 눌러 주세요.</p>`}`);
    return;
  }
  // 크롬이 '설치할 수 있어요' 신호를 아직 안 줬다: 크롬 메뉴로 직접
  //  요즘 크롬(2026)은 ⋮ → 「설치 및 바로가기 만들기」 → 아래 창 「설치」 → 한 번 더 「설치」 (예전 크롬은 「앱 설치」)
  //  신호가 끝내 안 오는 건 보통 이 주소를 맡은 찬덤 앱이 폰에 남아 있어서 → 크롬 창에 「앱이 이미 설치되어 있습니다」
  const otherOn = LS.get('chandem:installed:gw', 0) || LS.get('chandem:installed:holdem', 0);
  const chromeBtn = !/Chrome\//.test(ua) || IS_SAMSUNG || /EdgA|Whale|OPR/i.test(ua)
    ? `<a class="btn btn-gold btn-lg" href="intent://${location.host}${HOLDEM_APP ? '/holdem' : '/'}#Intent;scheme=https;package=com.android.chrome;end">크롬으로 열기</a><p class="muted tiny center">설치는 <b>크롬</b>에서 하는 게 가장 잘 돼요</p>` : '';
  openModal(`${APP_NAME} 앱 설치`, `${chromeBtn}<div id="late-install"></div>
    <ol class="install-steps">
      <li>크롬 오른쪽 위 <b>⋮</b> 를 눌러요</li>
      <li>메뉴에서 <b>「설치 및 바로가기 만들기」</b>를 눌러요 <small class="muted">안 보이면 「저장 및 공유」 안에 있어요 · 예전 크롬은 「앱 설치」</small></li>
      <li>아래에 뜨는 창에서 <b>「설치」</b>를 골라요 <small class="muted">「바로가기 만들기」는 앱이 아니에요 · 이 창 없이 바로 설치 창이 뜨면 다음으로</small></li>
      <li>한 번 더 <b>「설치」</b>를 누르면 바탕화면과 앱 목록에 ${APP_NAME}${HOLDEM_APP ? '이' : '가'} 생겨요</li>
    </ol>
    <details class="hih-more" ${otherOn ? 'open' : ''}><summary>「설치」 대신 <b>「앱이 이미 설치되어 있습니다」</b>가 나와요</summary>${alreadyInstalledHTML()}</details>
    ${protectHTML()}${ICON_NOTE}`);
}
// 위 안내 창이 열린 뒤에 크롬 신호가 오면(페이지를 막 열었을 때) 창 맨 위에 '바로 설치' 버튼을 띄운다
function lateInstallReady() {
  const slot = document.getElementById('late-install');
  if (!slot || slot.firstChild || !S.installEvt) return;
  slot.innerHTML = `<button class="btn btn-gold btn-lg" type="button">지금 바로 설치하기</button><p class="muted tiny center">크롬이 설치 준비를 마쳤어요 · 눌러서 바로 설치</p>`;
  slot.firstChild.onclick = () => { closeModal(); promptInstall(); };
}
document.addEventListener('click', (e) => { if (e.target.closest('#install-btn')) installApp(); else if (e.target.closest('#install-pick')) installPick(); else if (e.target.closest('#install-holdem')) installHoldemApp(); else if (e.target.closest('#install-gw')) installGwApp(); else if (e.target.closest('#gh-gear')) P.openSettings(); });
// 찬덤 홀덤 앱 안에서 '게임월드 앱 설치': 크롬(아이폰은 사파리)으로 첫 화면(/?install=gw)을 열어 거기서 설치
function installGwApp() {
  const url = `${location.origin}/?install=gw`;
  if (IS_KAKAO) { location.href = `kakaotalk://web/openExternal?url=${encodeURIComponent(url)}`; return; }
  if (!isStandalone() && !IN_APP) { location.href = url; return; }
  if (IS_IOS) {
    openModal('찬이의 게임월드 앱 설치', `<p>아이폰은 <b>사파리</b>에서 설치해요.</p>
      <ol class="small"><li>아래 버튼으로 링크를 복사해요</li><li>사파리를 열고 주소창에 붙여 넣어요</li><li>아래 공유 버튼 → <b>홈 화면에 추가</b></li></ol>
      <button class="btn btn-gold btn-lg" id="copy-gw">링크 복사</button>`, (b) => { b.querySelector('#copy-gw').onclick = copyGwLink; });
    return;
  }
  location.href = `intent://${location.host}/?install=gw#Intent;scheme=https;package=com.android.chrome;end`; // 안드로이드: 크롬으로 연다
}
async function copyGwLink() {
  const url = `${location.origin}/?install=gw`;
  try { await navigator.clipboard.writeText(url); toast('복사했어요. 브라우저 주소창에 붙여 넣어 주세요', 'ok'); } catch { prompt('이 주소를 브라우저에서 열어 주세요', url); }
}
// 안드로이드: 예전(10/15 전)에 깐 찬덤 홀덤 앱은 사이트 주소 전체(/)를 맡고 있어서, 크롬이 게임월드 첫 화면도 '홀덤 앱'으로 연다 → 홀덤 앱을 지우고 새로 깔면 된다
function gwInstallHelpHTML() {
  return `<div class="hih">
    <p class="hih-why">찬덤 홀덤 앱을 <b>예전 방식</b>으로 설치한 폰은, 크롬이 게임월드 화면도 홀덤 앱으로 열어서 설치 버튼이 나오지 않아요.</p>
    <div class="hih-way"><b class="hih-tag">이렇게 하면 돼요</b>
      <ol><li><b>찬덤 홀덤</b> 앱을 <b>삭제</b>해요 <small class="muted">(아이콘 길게 → 「삭제」, 안 보이면 설정 → 애플리케이션 · 「홈 화면에서 삭제」는 아이콘만 빠져요 · 로그인한 칩·기록은 그대로예요)</small></li>
      <li>크롬에서 <b>chandem.onrender.com/holdem</b> 을 열고 <b>⋮ → 「설치 및 바로가기 만들기」 → 「설치」</b>로 홀덤 앱을 <b>먼저</b> 깔아요</li>
      <li>그다음 아래 <b>링크 복사</b> → 크롬 주소창에 붙여 넣고 같은 방법으로 게임월드를 깔아요 <small class="muted">(홀덤 → 게임월드 순서여야 둘 다 깔려요)</small></li></ol></div>
    ${protectHTML()}
    <button class="btn btn-gold btn-lg" id="copy-gw" type="button">게임월드 링크 복사</button></div>`;
}

// 앱 설치 고르기: 찬이의 게임월드 / 찬덤 홀덤 (게임월드 앱 안에서도 홀덤 앱을 깔 수 있게)
function installPick() {
  document.querySelectorAll('.share-pick').forEach((m) => m.remove());
  const box = document.createElement('div');
  box.className = 'share-pick';
  const gwDone = isStandalone() && !HOLDEM_APP;
  box.innerHTML = `<div class="sp-card"><h3>앱 설치</h3>
    <button class="sp-opt sp-app" data-ap="holdem"><img src="/img/holdem-icon-192.png?v=2" alt="" draggable="false"><span><b>찬덤 홀덤</b><small>홀덤만 바로 여는 앱 · 토너먼트</small></span></button>
    <button class="sp-opt sp-app" data-ap="gw" ${gwDone ? 'disabled' : ''}><img src="/img/gw2-icon-192.png" alt="" draggable="false"><span><b>찬이의 게임월드</b><small>${gwDone ? '이미 설치됨' : '랑방 대전 · 홀덤 · 섯다 · 오목 모음'}</small></span></button>
    <button class="sp-x" data-ap="x">닫기</button></div>`;
  box.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-ap]');
    if (ev.target === box || (b && b.dataset.ap === 'x')) { box.remove(); return; }
    if (!b || b.disabled) return;
    box.remove();
    if (b.dataset.ap === 'gw') installApp(); else installHoldemApp();
  });
  document.body.appendChild(box);
}
// 홀덤 앱은 /holdem 주소에서 설치된다 (그 페이지가 홀덤 앱 정보를 갖고 있음)
function installHoldemApp() {
  const url = `${location.origin}/holdem?install=1`;
  if (HOLDEM_APP && !isStandalone()) { installApp(); return; }
  if (IS_KAKAO) { location.href = `kakaotalk://web/openExternal?url=${encodeURIComponent(url)}`; return; }
  if (!isStandalone() && !IN_APP) { location.href = url; return; }
  if (IS_IOS) {
    // 아이폰 앱(홈 화면)에서는 사파리를 바로 못 열어서 링크 복사 + 안내
    openModal('찬덤 홀덤 앱 설치', `<p>아이폰은 <b>사파리</b>에서 설치해요.</p>
      <ol class="small"><li>아래 버튼으로 링크를 복사해요</li><li>사파리를 열고 주소창에 붙여 넣어요</li><li>아래 공유 버튼 → <b>홈 화면에 추가</b></li></ol>
      <button class="btn btn-gold btn-lg" id="copy-holdem">링크 복사</button>`, (body) => {
      body.querySelector('#copy-holdem').onclick = async () => { try { await navigator.clipboard.writeText(url); toast('복사했어요. 사파리에 붙여 넣어 주세요', 'ok'); } catch { prompt('이 주소를 사파리에서 열어 주세요', url); } };
    });
    return;
  }
  // 안드로이드 게임월드 앱 안: 게임월드 앱이 이 사이트 주소 전체(/)를 맡고 있어서 크롬이 /holdem 도 '이미 설치됨'으로 본다
  //  → 브라우저로 넘겨도 다시 게임월드 앱이 열리고 설치 버튼이 안 나온다. 되는 방법 두 가지를 안내
  openModal('찬덤 홀덤 앱 설치', holdemInstallHelpHTML(), (b) => { b.querySelector('#copy-holdem').onclick = copyHoldemLink; });
}
async function copyHoldemLink() {
  const url = `${location.origin}/holdem?install=1`;
  try { await navigator.clipboard.writeText(url); toast('복사했어요. 크롬 주소창에 붙여 넣어 주세요', 'ok'); } catch { prompt('이 주소를 크롬에서 열어 주세요', url); }
}
// 안드로이드: 찬이의 게임월드 앱이 깔린 폰에서 홀덤 앱 만들기
function holdemInstallHelpHTML() {
  return `<div class="hih">
    <p class="hih-why">찬이의 게임월드 앱이 깔린 폰은 크롬이 홀덤 화면도 <b>'이미 설치된 앱'</b>으로 봐서, 설치 창에 「설치」 대신 <b>「앱이 이미 설치되어 있습니다」</b>가 나와요.</p>
    <div class="hih-way"><b class="hih-tag">이렇게 하면 돼요</b>
      <ol><li><b>찬이의 게임월드</b> 앱을 <b>삭제</b>해요 <small class="muted">(아이콘 길게 → 「삭제」, 안 보이면 설정 → 애플리케이션 · 「홈 화면에서 삭제」는 아이콘만 빠져요 · 로그인한 칩·기록은 그대로예요)</small></li>
      <li>아래 <b>링크 복사</b> → 크롬 주소창에 붙여 넣고 <b>⋮ → 「설치 및 바로가기 만들기」 → 「설치」</b></li>
      <li>홀덤 앱이 깔리면, 크롬에서 찬이의 게임월드도 다시 설치해요 <small class="muted">(홀덤 → 게임월드 순서여야 둘 다 깔려요)</small></li></ol></div>
    ${protectHTML()}
    <button class="btn btn-gold btn-lg" id="copy-holdem" type="button">홀덤 앱 링크 복사</button></div>`;
}

// ── 모달 ─────────────────────────────────────────────
let modalOnClose = null; // 이 모달이 닫힐 때 한 번 (다른 모달로 바뀌면 부르지 않음)
function openModal(title, html, onMount, { wide = false, onClose = null, lock = false } = {}) { // lock: 닫을 수 없는 창 (이름 적기)
  modalOnClose = onClose;
  $modal.innerHTML = `
    <div class="modal-backdrop" ${lock ? '' : 'data-close'}></div>
    <div class="modal ${wide ? 'modal-wide' : ''}" ${lock ? 'data-lock' : ''} role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head"><h2>${esc(title)}</h2>${lock ? '' : '<button class="icon-btn" data-close aria-label="닫기">✕</button>'}</div>
      <div class="modal-body">${html}</div>
    </div>`;
  $modal.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', closeModal));
  if (onMount) onMount($modal.querySelector('.modal-body'));
}
function closeModal() {
  $modal.innerHTML = '';
  const f = modalOnClose; modalOnClose = null;
  if (f) f();
}

// ── 라우팅 · 뒤로가기 보호 ─────────────────────────────
// 앱 안에서 화면을 옮길 때는 방문 기록을 쌓지 않고 주소만 바꾼다(nav). 대신 맨 위에 '보호용' 기록 하나를 둬서
// 휴대폰·브라우저 뒤로가기를 누르면 바로 떠나지 않고 → 방 안: 나가기 메뉴 · 하위 화면: 한 단계 위 · 메인: 종료 확인.
// (보호 기록은 사용자가 화면을 한 번 누른 뒤에 만든다 — 브라우저 규칙상 그래야 뒤로가기에 걸린다)
// 뒤로가기를 계속 눌러도 이전 페이지(랑방 대전·예전 메인 기록 등)로 가지 않고 메인까지만 올라온다.
// '종료'를 골랐을 때만, 이 탭에서 사이트에 처음 들어온 기록(gw:startIdx) 바로 앞으로 한 번에 돌아가 사이트를 떠난다.
// 기록 상태: { gw: 'base'|'guard', i: 사이트 첫 기록 위치(base), n: 지금 기록 위치 }
// 크롬(안드로이드·설치 앱 포함)은 '손가락이 닿지 않은 채 쌓은 기록'을 뒤로 가기에서 건너뛰어 바로 앱이 닫힐 수 있다.
// → 화면을 누를 때마다(아직 누른 채 건 보호 기록이 없으면) 보호 기록을 하나 더 쌓아 둔다 (랑방 대전과 같은 방식)
const H = { url: location.pathname + location.search, armed: false, gesture: false, exiting: false, base: history.length - 1, n: history.length - 1 };
(() => {
  const st = history.state;
  if (st && (st.gw === 'guard' || st.gw === 'base') && Number.isFinite(st.i)) { H.base = st.i; H.armed = st.gw === 'guard'; H.n = Number.isFinite(st.n) ? st.n : H.base + (H.armed ? 1 : 0); }
  else { try { history.replaceState({ gw: 'base', i: H.base, n: H.base }, '', H.url); } catch {} }
  try {
    const navType = ((performance.getEntriesByType && performance.getEntriesByType('navigation')[0]) || {}).type || 'navigate';
    let outside = true;
    try { outside = !document.referrer || new URL(document.referrer).origin !== location.origin; } catch {}
    // 바깥(다른 사이트·앱 아이콘·새 탭)에서 들어왔으면 여기가 시작. 랑방 대전에서 location.replace('/') 로 오면 시작점은 그대로
    if ((navType === 'navigate' && outside) || sessionStorage.getItem('gw:startIdx') === null) sessionStorage.setItem('gw:startIdx', String(H.base));
    if (sessionStorage.getItem('gw:exitHint')) { sessionStorage.removeItem('gw:exitHint'); H.exitHint = true; }
  } catch {}
})();
function nav(url) {
  // 찬덤 홀덤 앱은 범위가 /holdem 이라 그 안의 주소로 (밖으로 나가면 주소창이 생김)
  if (HOLDEM_APP) { if (url === '/') url = '/holdem'; else if (url.startsWith('/r/')) url = '/holdem' + url; }
  H.url = url;
  try { history.replaceState(history.state, '', url); } catch {}
}
function pushGuard(gesture) {
  try { history.pushState({ gw: 'guard', i: H.base, n: H.n + 1 }, '', H.url); H.n++; H.armed = true; H.gesture = gesture; } catch {}
}
function armGuard(e) {
  if (H.exiting) return;
  // 진짜 사용자 입력(브라우저가 '누름'으로 인정한 순간)일 때만 '누른 채 건 기록'으로 친다
  const gesture = !!(e && e.isTrusted && (!navigator.userActivation || navigator.userActivation.isActive));
  if (H.armed && (H.gesture || !gesture)) return; // 이미 걸려 있음 (누른 채 건 게 아니면 누를 때 한 번 더)
  if (e && e.target && e.target.closest && e.target.closest('[data-exit-go]')) return; // '종료'를 누른 터치로는 다시 걸지 않음
  pushGuard(gesture);
}
['pointerdown', 'click', 'pointerup', 'touchend', 'keydown'].forEach((ev) => window.addEventListener(ev, armGuard, { capture: true, passive: true }));
// 처음부터 보호를 걸어 둔다 (한 번 누르기 전이면 브라우저가 건너뛸 수도 있어서, 누를 때 다시 확인). 종료 직후 돌아온 화면은 제외
if (!H.exitHint) armGuard();
function routeCode() {
  const m = location.pathname.match(/^(?:\/holdem)?\/r\/([A-Za-z0-9]{4,8})/);
  return m ? m[1].toUpperCase() : null;
}

// ── 계정 ───────────────────────────────────────────
const TIERS = [
  [1800, '그랜드마스터', 'crown', '#ff5d73'], [1650, '마스터', 'crown', '#c77dff'], [1500, '다이아몬드', 'trophy', '#6fd3ff'],
  [1350, '플래티넘', 'trophy', '#4fe0c1'], [1200, '골드', 'trophy', '#ffd35a'], [1050, '실버', 'coin', '#cfd8e3'],
  [900, '브론즈', 'coin', '#d59a6a'], [-Infinity, '아이언', 'omok', '#9aa1a8'],
];
function tierOf(r) { const t = TIERS.find((x) => r >= x[0]); return { name: t[1], icon: t[2], color: t[3] }; }
// 계급·등급 아이콘: 서버가 주는 아이콘 이름(crown·trophy…)을 그린 아이콘으로 (예전 이모지 값이면 안 보임)
const tierIco = (icon, cls = 'hic-sm') => (/^[a-z_]+$/.test(String(icon || '')) ? P.hubIcon(icon, cls) : '');
S.auth = LS.get('chandem:auth', null);
// 12/09: 예전에는 로그인할 때 손님 이름 칸(chandem:name)에 계정 닉네임을 적어 두어서, 로그아웃해도 손님 카드에 계정 닉네임이 남았다.
// 이 기기에서 로그인한 적이 있으면(손님 기록을 계정으로 옮긴 표시) 그 칸을 한 번 비운다.
if (!LS.get('chandem:nameV2', false)) {
  const g0 = LS.get('chandem:guest', null);
  if (g0 && g0.id && LS.get('chandem:guestMerged:' + g0.id, false)) LS.del('chandem:name');
  LS.set('chandem:nameV2', true);
}
// 12/10 h: 그 전엔 로그아웃해도 계정 사진 · 캐릭터가 이 기기에 남았다 — 로그아웃한 채로 열었고 이 기기에서 로그인한 적이 있으면 한 번 기본 캐릭터로
if (!LS.get('chandem:lookV2', false)) {
  let was = false; try { for (let i = 0; i < localStorage.length; i++) if (String(localStorage.key(i)).startsWith('chandem:guestMerged:')) { was = true; break; } } catch { /* 무시 */ }
  if (!S.auth && was) { LS.del('chandem:photo'); LS.set('chandem:avatar', 0); }
  LS.set('chandem:lookV2', true);
}
S.user = null;
async function api(path, body) {
  const opt = body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-gw-dev': DEV_ID }, body: JSON.stringify(body) } : { headers: S.auth ? { authorization: 'Bearer ' + S.auth } : {} };
  try { return await (await fetch('/api/auth' + path, opt)).json(); } catch { return { ok: false, message: '서버와 연결할 수 없어요' }; }
}
async function loadMe() {
  if (!S.auth) { S.user = null; return; }
  const r = await api('/me');
  if (r.ok) { S.user = r.user; S.needName = !!r.needName; applyLook(); return; }
  if (!r.message) return;
  S.user = null; S.auth = null; LS.del('chandem:auth');
  // 이 기기 계정(자동으로 만든 계정)이면 저장된 아이디·비밀번호로 다시 로그인
  const dev = LS.get('gw:device', null);
  if (dev && dev.username && dev.password) {
    const l = await api('/login', { username: dev.username, password: dev.password });
    if (l.ok) setAuth(l, { quiet: true });
  }
}
// 내 캐릭터 · 내 사진은 계정에도 둔다 — 카톡 안 · 크롬 · 설치한 앱은 폰 저장 칸이 서로 달라서, 같은 아이디여도 그림이 달랐음
// 로그인하면 계정 것을 이 폰에 받아 쓰고, 계정에 아직 없으면 이 폰 것을 올린다
function applyLook() {
  if (!S.user) return;
  const lk = S.user.stats && S.user.stats.look;
  if (!lk || !lk.at) { pushLook(); return; }
  if (lk.photo) LS.set('chandem:photo', lk.photo);
  if (trialAv()) return; // 무료 체험 중이면 그대로
  LS.set('chandem:avatar', lk.av === 'photo' && lk.photo ? 'photo' : Number(lk.av) || 0);
}
function pushLook() {
  if (!S.auth || !S.user || trialAv()) return; // 체험 중인 캐릭터는 계정에 안 올림
  const av = LS.get('chandem:avatar', 0); const photo = LS.get('chandem:photo', '') || '';
  const lk = (S.user.stats && S.user.stats.look) || null;
  if (lk && lk.av === av && (lk.photo || '') === photo) return; // 그대로면 안 보냄
  if (!lk && !av && !photo) return;
  if (S.user.stats) S.user.stats.look = { av, photo, at: Date.now() };
  fetch('/api/auth/look', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + S.auth }, body: JSON.stringify({ av, photo }) }).catch(() => {});
}
function logout() {
  // 손님 이름 칸에 이 계정 닉네임이 들어 있으면 비운다 (로그아웃한 뒤 손님 카드 · 닉네임 칸에 계정 이름이 남지 않게)
  const nick = S.user && S.user.nickname; const ln = LS.get('chandem:name', '');
  if (nick && ln && String(ln).replace(/ \(\d+\)$/, '') === nick) LS.del('chandem:name');
  // 12/10 h: 캐릭터 · 사진은 계정 것(stats.look) — 로그아웃하면 손님 때 그림으로 되돌린다 (사장님 "사진은 그대로네 로그아웃을 해도")
  if (S.user) {
    const g = LS.get('chandem:guestLook', null); LS.del('chandem:guestLook'); LS.del('chandem:trial');
    if (g && g.photo) LS.set('chandem:photo', g.photo); else LS.del('chandem:photo');
    LS.set('chandem:avatar', g && g.av === 'photo' && g.photo ? 'photo' : Number(g && g.av) || 0);
  }
  S.auth = null; S.user = null; S.checkin = null; S.hl = null;
  LS.del('chandem:auth');
  closeModal();
  render();
}
function setAuth(r, { quiet = false } = {}) {
  // 손님으로 있다가 로그인하면 손님 때 그림을 따로 둔다 (로그아웃하면 되돌림 · 계정 그림이 손님 카드에 남지 않게)
  if (!quiet && !S.user && !LS.get('chandem:auth', null)) LS.set('chandem:guestLook', { av: LS.get('chandem:avatar', 0), photo: LS.get('chandem:photo', '') || '' });
  S.auth = r.token; S.user = r.user; S.needName = !!r.needName;
  LS.set('chandem:auth', r.token);
  applyLook();
  mergeGuest(r.token); // 손님 이름 칸(chandem:name)은 손님일 때 이름만 (계정 닉네임은 S.user 에서)
  { let nx = null; try { nx = sessionStorage.getItem('chandem:next'); sessionStorage.removeItem('chandem:next'); } catch { /* 무시 */ } if (nx === '/langbang/') { setTimeout(() => { location.href = '/langbang/'; }, 400); return; } if (nx === 'sunggu') { S.sgNext = true; setTimeout(() => { if (S.sgNext && !document.getElementById('rc-code')) goSunggu(); }, 1800); } } // 랑방에서 로그인하러 왔으면 바로 돌아간다
  bindSeatToAccount(quiet);
}
// ── 찬덤 홀덤 로비: 이 기기 손님 열쇠 · 지갑 · 티어 ──
function guestCred() {
  let g = LS.get('chandem:guest', null);
  if (!g || !g.id || !g.key) {
    const rnd = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 56]).join('');
    g = { id: 'g' + rnd(15), key: rnd(28) };
    LS.set('chandem:guest', g);
  }
  return g;
}
// 초대 링크(/holdem?ref=코드)로 들어오면 기억해 두었다가 처음 프로필을 만들 때 보낸다
try { const rf = new URLSearchParams(location.search).get('ref'); if (rf && /^[A-Z0-9]{6}$/i.test(rf)) LS.set('chandem:ref', rf.toUpperCase()); } catch { /* 무시 */ }
async function hApi(path, body = {}) {
  try {
    const r = await fetch('/api/holdem' + path, { method: body === null ? 'GET' : 'POST', headers: { 'content-type': 'application/json', 'x-gw-dev': DEV_ID, ...(S.auth ? { authorization: 'Bearer ' + S.auth } : {}) }, body: body === null ? undefined : JSON.stringify({ guest: guestCred(), ref: LS.get('chandem:ref', null), ...body }) });
    return await r.json();
  } catch { return { ok: false, message: '서버와 연결할 수 없어요' }; }
}
// 손님으로 쌓은 지갑·기록 → 로그인한 계정으로 (한 번만)
async function mergeGuest(token) {
  const g = LS.get('chandem:guest', null);
  if (!g || LS.get('chandem:guestMerged:' + g.id, false)) return;
  try {
    const r = await (await fetch('/api/holdem/merge', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ guest: g }) })).json();
    LS.set('chandem:guestMerged:' + g.id, true);
    if (r.ok && r.merged) toast(`손님으로 쌓은 칩·기록을 계정으로 옮겼어요 (${fmt(r.stats.hands)}판)`, 'ok');
  } catch { /* 다음에 다시 */ }
}
// 게임 아이콘 (Gemini 로 그린 그림 · /img/icons)
const IC = (n, cls = '') => `<img class="ic3 ${cls}" src="/img/icons/${n}.webp" alt="" draggable="false">`;
// 기본 이모지 → 직접 그린 아이콘 (12/11) — 화면 글자 속 이모지를 /img/icons 그림으로 바꿔 끼운다
// (서버가 보내는 진행 기록 · 알림 글도 같이 · 고르기 목록(option)·글 입력칸은 그림을 못 넣어 그대로)
const EMO_IC = { '💵': 'cash', '💸': 'cash', '🏁': 'flag', '🏆': 'trophy', '🎄': 'xtree', '🪑': 'chair', '🏅': 'medal', '📊': 'chart', '🎲': 'dice', '🔒': 'lock', '💰': 'moneybag', '🗳': 'ballot', '🎁': 'gift', '🔊': 'speaker', '🎮': 'gamepad', '📒': 'ledger', '🥇': 'medal1', '🥈': 'medal2', '🥉': 'medal3', '⚙': 'gear', '📌': 'pin', '👑': 'crown', '⏰': 'alarm', '⏳': 'hourglass', '⌛': 'hourglass', '🔧': 'wrench', '🐰': 'rabbit' };
const EMO_RE = new RegExp(`(${Object.keys(EMO_IC).join('|')})\\uFE0F?`, 'u');
const EMO_RE_G = new RegExp(EMO_RE.source, 'gu');
const EMO_SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'OPTION', 'SELECT', 'TITLE', 'CANVAS']);
function emoNode(t) {
  const p = t.parentNode;
  if (!p || EMO_SKIP.has(p.nodeName) || p.isContentEditable || !EMO_RE.test(t.data)) return;
  const s = t.data; const f = document.createDocumentFragment(); let last = 0;
  for (const m of s.matchAll(EMO_RE_G)) {
    if (m.index > last) f.appendChild(document.createTextNode(s.slice(last, m.index)));
    const img = document.createElement('img');
    img.className = 'ic3 ic-e'; img.src = `/img/icons/${EMO_IC[m[1]]}.webp`; img.alt = ''; img.draggable = false;
    f.appendChild(img); last = m.index + m[0].length;
  }
  if (last < s.length) f.appendChild(document.createTextNode(s.slice(last)));
  p.replaceChild(f, t);
}
function emoScan(root) {
  if (root.nodeType === 3) { emoNode(root); return; }
  if (root.nodeType !== 1 || EMO_SKIP.has(root.nodeName) || !EMO_RE.test(root.textContent)) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const list = [];
  for (let n = w.nextNode(); n; n = w.nextNode()) list.push(n);
  list.forEach(emoNode);
}
new MutationObserver((ms) => { for (const m of ms) { if (m.type === 'characterData') emoNode(m.target); else m.addedNodes.forEach(emoScan); } })
  .observe(document.body, { childList: true, subtree: true, characterData: true });
emoScan(document.body);
// 게임 제목 로고 (Gemini 로 그린 글씨 그림)
const GAME_LOGO = { holdem: '/img/logo/holdem.webp?v=2', seotda: '/img/logo/seotda.webp?v=1', omok: '/img/logo/omok.webp?v=1' };
const tierBadge = (t, sm = '') => (t ? `<span class="tier-badge ${sm}" style="--tc:${t.color}"><i></i>${esc(t.name)}</span>` : `<span class="tier-badge ${sm} placing"><i></i>배치 중</span>`);
function myAvatarSrc() {
  const a = LS.get('chandem:avatar', 0); const ph = LS.get('chandem:photo', '');
  if (a === 'photo' && ph) return ph;
  return `/img/avatars/a${isAvatar(Number(a)) ? Number(a) : 1}.webp?v=2`;
}
// 연습 테이블 상주 플레이어 (서버 bot.js 의 BOTS 와 같은 순서·그림)
const RESIDENTS = [
  ['냥프로', 1, '정석파', '자리와 칩을 따져 표대로 치는 고양이 프로', 't'], ['시바사장', 2, '공격파', '넓게 올리고 또 올리는 시바 사장님', 'a'], ['판다형님', 3, '콜 좋아함', '웬만하면 끝까지 따라오는 판다', 'l'],
  ['토순이', 4, '아주 신중', '거의 접어요. 토순이가 올리면 진짜예요', 't'], ['여우신', 5, '블러프', '빈손으로도 끝까지 거는 여우', 'a'], ['코알라', 6, '느긋함', '조용히 들어와 잘 안 거는 코알라', 'l'],
  ['펭펭', 7, '올인파', '걸핏하면 전부 밀어 넣는 펭귄', 'a'], ['호돌이', 8, '큰 베팅', '한 번 걸면 팟보다 크게 거는 호랑이', 'a'], ['햄찌', 9, '잔 베팅', '조금씩 쉬지 않고 거는 햄스터', 'l'], ['곰돌이', 10, '함정파', '센 패일수록 조용한 곰. 체크를 조심해요', 't'],
];
// 오늘의 홀덤 팁 (날마다 바뀜)
const HOLDEM_TIPS = [
  '딜러 자리(버튼)는 가장 늦게 행동해서 제일 유리해요. 여기선 더 넓게 들어가도 돼요.',
  '들어갈 땐 콜보다 레이즈! 먼저 레이즈하면 상대가 접어서 바로 이길 수도 있어요.',
  '팟 오즈: 콜할 금액 ÷ (팟 + 콜할 금액). 내 승률이 이보다 높으면 콜해도 손해가 아니에요.',
  '플랍에서 플러시 드로우(같은 무늬 4장)는 리버까지 약 35% 완성돼요.',
  '양쪽 스트레이트 드로우(예: 5-6-7-8)는 리버까지 약 31% 완성돼요.',
  '큰 판을 진 직후엔 한두 판 쉬어 가요. 흔들릴 때 막 치면 칩이 더 새요.',
  '포켓 페어가 플랍에서 트리플이 될 확률은 약 12%예요.',
  '상대가 갑자기 크게 걸면 강한 패일 때가 많아요. 내 패가 애매하면 접는 것도 실력!',
  '같은 패라도 자리가 앞일수록(먼저 행동할수록) 더 좁게 들어가요.',
  'A-K는 강하지만 아직 완성된 패가 아니에요. 플랍에서 못 맞으면 무리하지 마세요.',
  '블러핑은 상대가 한두 명일 때, 보드가 무서울 때 잘 통해요.',
  '스몰 블라인드 자리는 플랍 뒤 먼저 행동해서 불리해요. 애매한 패는 접어요.',
  '같은 무늬 두 장(수딧)은 다른 무늬보다 승률이 2~3% 정도 높아요. 생각보다 크지 않아요.',
  'A-A는 가장 강한 시작 패지만, 상대가 여럿이면 지는 일도 꽤 있어요. 일찍 키워서 사람을 줄여요.',
  '7-2 다른 무늬는 가장 약한 시작 패로 유명해요. 대부분 접어요.',
  '턴에서 아웃츠(나를 이기게 해 줄 카드) 수 × 2 ≈ 리버에 맞을 확률(%)이에요.',
  '플랍에서 아웃츠 수 × 4 ≈ 리버까지 맞을 확률(%)이에요. 플러시 드로우 9장 → 약 36%.',
  '바닥에 같은 무늬가 3장 깔리면 누군가 플러시일 수 있어요. 조심!',
  '바닥에 페어가 깔리면 풀하우스·포카드가 나올 수 있어요.',
  '체크는 공짜로 다음 카드를 보는 것. 아무도 안 걸었으면 체크해도 돼요.',
  '콜만 계속하면(콜링 스테이션) 블러프에 당하기 쉬워요. 가끔은 레이즈나 폴드로!',
  '베팅 크기는 팟의 ½~¾ 정도가 무난해요. 너무 작으면 상대가 싸게 따라와요.',
  '칩이 빅 블라인드의 10배 아래로 줄면 올인 아니면 폴드가 더 나을 때가 많아요.',
  '프리플랍 레이즈는 보통 빅 블라인드의 2.5~3배 정도로 해요.',
  '내가 먼저 레이즈했으면 플랍에서 한 번 더 거는 것(C벳)이 잘 통해요.',
  '상대가 오래 고민하다 체크하면 약한 패일 때가 많아요.',
  '토너먼트에선 살아남는 게 먼저! 큰 승부는 확실할 때만.',
  '좋은 패가 안 올 땐 기다리는 것도 실력이에요. 대부분의 판은 접는 게 맞아요.',
  '킥커: 같은 페어끼리는 남은 카드가 높은 쪽이 이겨요. A-K의 K가 킥커예요.',
  '스트레이트에서 A는 가장 높게(10-J-Q-K-A)도, 가장 낮게(A-2-3-4-5)도 쓸 수 있어요.',
  '같은 족보면 더 높은 카드로 비교하고, 완전히 같으면 팟을 나눠 가져요(찹).',
  '모르는 말이 나오면 내 정보 탭의 「용어집」을 열어 보세요.',
];
const todayTip = () => HOLDEM_TIPS[Math.floor(Math.random() * HOLDEM_TIPS.length)];
// 첫 화면 팁 한 줄: 8초마다 다른 팁으로 (화면을 떠나면 멈춤)
function rotateTip() {
  clearInterval(S.tipT);
  let i = Math.floor(Math.random() * HOLDEM_TIPS.length);
  const show = () => { const el = document.querySelector('.hl-tip1 span'); if (!el) { clearInterval(S.tipT); return; } i = (i + 1) % HOLDEM_TIPS.length; el.style.opacity = '0'; setTimeout(() => { el.textContent = HOLDEM_TIPS[i]; el.style.opacity = '1'; }, 250); };
  S.tipT = setInterval(show, 8000);
  const el = document.querySelector('.hl-tip1'); if (el) el.onclick = show; // 누르면 바로 다음 팁
}
function residentsHTML() {
  return `<div class="hl-res">${RESIDENTS.map(([n, a, st, d, k]) => `<div class="hr-card"><img src="/img/avatars/a${a}.webp?v=2" alt="" loading="lazy"><b>${n}</b><span class="hr-style hr-${k === 't' ? 'tight' : k === 'a' ? 'aggro' : 'loose'}">${st}</span><small>${d}</small></div>`).join('')}</div>`;
}
const recentDots = (s) => (s ? `<span class="hl-recent" title="최근 10판">${[...s].map((c) => `<i class="${c === 'W' ? 'w' : 'l'}"></i>`).join('')}</span>` : '');
const hlMyName = (me) => esc((S.user ? S.user.nickname || me.name : LS.get('chandem:name', '') || me.name) || (S.user ? '' : '손님'));
function hlMeHTML(me) {
  if (!me) return '<p class="muted small">불러오는 중…</p>';
  const ev = me;
  const name = hlMyName(me);
  // 친구 방 실력 (12/09 밤): 로그인하고 '방 만들기'에서 사람끼리 친 판 — 티어 · 시즌 순위와 따로 쌓인다 (me.friend)
  const fs = me.friend && me.friend.stats;
  const frTxt = !S.auth ? '로그인하면 친구 방 실력이 쌓여요' : fs && fs.hands > 0 ? `친구 방 ${fmt(fs.hands)}판 · 판 승률 ${fs.winRate}%${me.friend.style ? ` · ${esc(me.friend.style)}` : ''}` : '친구 방에서 친 판이 아직 없어요';
  // 12/10 h: 계정이 둘이면(크롬 · 설치한 앱이 서로 다른 아이디로 로그인) 닉네임만 봐선 헷갈려서 — 내 로그인 아이디를 작게 (나만 보는 화면)
  const uid = S.user && S.user.username ? `<small class="hl-uid">아이디 ${esc(S.user.username)}</small>` : '';
  return `<div class="hl-me-top">
      <button class="hl-av-edit" type="button" data-av-edit aria-label="닉네임 · 사진 바꾸기"><img class="hl-av" src="${myAvatarSrc()}" alt=""><i>바꾸기</i></button>
      <div class="hl-who" data-only="fr"><b>${name}</b><span class="hl-fr-tag">${IC('handshake', 'ic-in')}친구 방</span>${uid}
        <span class="hl-sub">${frTxt}</span></div>
      <div class="hl-who" data-only="ai"><b>${name}</b>${tierBadge(ev.tier)}${ev.tier ? `<small class="hl-score">${ev.score}점</small>` : ''}
        ${(me.titles || []).length ? `<span class="hl-title">${IC('crown', 'ic-in')}${esc(me.titles[me.titles.length - 1])}</span>` : ''}${uid}
        <span class="hl-sub">${ev.placement ? `배치까지 ${ev.placement}판` : `${ev.rank ? `전체 ${fmt(ev.rank.rank)}위 · ` : ''}${fmt(ev.stats.hands)}판 · 승률 ${ev.stats.winRate}%`}${ev.style ? ` · ${esc(ev.style)}` : ''}</span>${recentDots(me.recent)}</div>
      <button class="hl-ana" id="hl-ana" type="button">실력<br>분석</button>
    </div>
    <div class="hl-wallet" data-only="ai">
      <span class="chip-icon"></span><b>${fmt(me.wallet)}</b><small>내 칩</small>
      <button class="btn btn-sm ${me.canRefill ? 'btn-gold' : 'btn-outline'}" id="hl-refill" ${me.canRefill ? '' : 'disabled'}>충전 ${me.refillsLeft}/3</button>
    </div>
    <p class="hl-note" data-only="ai">칩은 날이 바뀌어도 그대로 쌓여요 · 기본금 ${fmt(me.base)}보다 적을 때만 하루 3번까지 충전할 수 있어요${me.key === 'guest' && !S.user ? (me.moved ? ' · <a href="#" id="hl-login">이 기기 손님 칩 · 기록은 계정으로 옮겨졌어요 · 로그인하면 보여요</a>' : ' · <a href="#" id="hl-login">로그인하면 이 기록이 계정으로 옮겨져요</a>') : ''}</p>`;
}
/** 온라인 테이블에 앉을 수 있나 (초대받은 사람만 · 서버가 정함) — 아니면 같은 테이블을 AI 상대로 */
const canOnline = (t) => !!(t && t.online && S.hl && S.hl.mayOnline);
function hlTablesHTML(tables, me) {
  const note = S.hl && !S.hl.mayOnline ? `<p class="muted small hl-onnote">${S.auth ? '온라인 테이블은 초대받은 사람만 앉아요. 친구 방에서 한 판 치면 열려요' : '로그인하면 친구들과 같은 테이블에 앉을 수 있어요'} (지금은 AI 상대로 쳐요)</p>` : '';
  return note + tables.map((t) => {
    const on = canOnline(t);
    const now = on ? `<small class="ht-now ${t.people ? 'live' : ''}">${t.people ? `지금 ${t.people}명 앉아 있어요` : '아직 아무도 없어요'}</small>` : '';
    const can = me && me.wallet >= t.buy[0];
    return `<button class="hl-table ${can ? '' : 'locked'}" data-table="${t.id}" type="button">
      <span class="ht-felt"><b>${fmt(t.sb)}/${fmt(t.bb)}</b><small>${t.seats}인</small></span>
      <span class="ht-main"><b>${esc(t.name)}</b><small>${t.coach ? '초보 코치가 도와줘요 · ' : ''}${on ? '온라인' : 'AI 상대'} · ${t.seats}명</small>${now}<small class="ht-buy">바이인 ${fmt(t.buy[0])} ~ ${fmt(t.buy[1])}</small></span>
      <span class="ht-go">${can ? '앉기' : '칩 부족'}</span></button>`;
  }).join('');
}
/** 실력 막대 다섯 개 — 내 실력 분석 · 친구 정보 창(12/10)이 같이 씀 */
function anaBarsHTML(p = {}) {
  const bar = (label, v, tip) => `<div class="ana-row"><span>${label}</span><div class="ana-bar"><i style="width:${v}%"></i></div><b>${v}</b><small>${tip}</small></div>`;
  return [
    bar('시작 패 고르기', p.P || 0, '자리에 맞는 패로만 들어갔나 · 콜로만 들어가는 판은 적게'),
    bar('큰 결정', p.D || 0, '리버·올인 앞에서 팟 오즈대로 콜/폴드 했나'),
    bar('공격성', p.A || 0, '좋은 패는 콜보다 베팅·레이즈로'),
    bar('끝까지 승부', p.S || 0, '끝까지 갈 때 이기는가 · 너무 자주 따라가지 않나'),
    bar('결과', p.R || 0, '판당 손익 (운을 고려해 천천히 반영)'),
  ].join('\n    ');
}
/** 실력 숫자 표 (판 수 · 승률 · 참여율 …) — 내 실력 분석 · 친구 정보 창이 같이 씀 */
function anaGridHTML(s = {}) {
  return `<div class="stat-grid pc-grid">
      <span>판 수</span><b>${fmt(s.hands || 0)}</b><span>승률</span><b>${s.winRate || 0}%</b>
      <span>판 참여율</span><b>${s.vpip || 0}%</b><span>먼저 레이즈한 비율</span><b>${s.pfr || 0}%</b>
      <span>공격 비율 (베팅÷콜)</span><b>${s.af || 0}</b><span>끝까지 간 비율 / 거기서 이김</span><b>${s.wtsd || 0}% / ${s.wsd || 0}%</b>
      <span>100판당 손익</span><b class="${s.bb100 > 0 ? 'plus' : s.bb100 < 0 ? 'minus' : ''}">빅블라인드 ${s.bb100 > 0 ? '+' : ''}${s.bb100 || 0}개</b><span>큰 결정 정확도</span><b>${s.decRate == null ? '-' : s.decRate + '%'}</b>
      <span>흔들림 지수</span><b>${s.tilt || 0}</b><span>최고 족보</span><b>${s.best ? esc(s.best) : '-'}</b>
    </div>`;
}
function openAnalysis(me, mode = hlMode()) {
  // 12/09 밤: 친구 방 실력(me.friend · 사람끼리 친 판)과 혼자 연습 실력(연습 테이블 · 티어)을 따로 — 창 위 스위치로 바꿔 본다
  const fr = mode === 'fr';
  const src = fr ? (me.friend || { stats: {} }) : me;
  const p = src.parts || {}; const s = src.stats || {};
  const sw = `<div class="ana-sw" role="tablist">${[['fr', '친구 방'], ['ai', '온라인']].map(([k, t]) => `<button type="button" role="tab" data-ana="${k}" class="${mode === k ? 'on' : ''}" aria-selected="${mode === k}">${t}</button>`).join('')}</div>`;
  const mount = (b) => b.querySelectorAll('[data-ana]').forEach((x) => { x.onclick = () => { if (x.dataset.ana !== mode) { sound.play('tap'); openAnalysis(me, x.dataset.ana); } }; });
  // 아직 친 판이 없으면 기본값(모두 같은 숫자)을 보여 주지 않는다 — 친구끼리 분석이 똑같아 보이던 문제
  if (!(s.hands > 0)) {
    openModal('내 실력 분석', `<div class="ana">${sw}
      ${fr ? `<p><b>아직 친구 방에서 친 판이 없어서 분석할 게 없어요.</b></p>
      <p class="muted small">친구 방 실력은 <b>12월 9일 밤부터</b>, 친구 방('방 만들기')에 <b>로그인한 사람이 2명 이상 앉아서</b> 친 판만 쌓여요. 관전만 한 판 · AI하고만 친 판 · 그 전에 친 판은 안 들어가요.</p>
      <p class="muted small">친구 순위의 돈 기록은 따로 모아서 그 전 게임도 들어 있어요. 친구 방 판은 티어 · 시즌 순위에는 안 들어가요.</p>`
    : `<p><b>아직 온라인에서 친 판이 없어서 분석할 게 없어요.</b></p>
      <p class="muted small">온라인 테이블(바로 한 판 · 테이블 고르기)에서 치면 판마다 쌓여요.${me.placement ? ` <b>${me.placement}판</b>을 치면 티어가 정해져요.` : ''}</p>`}
    </div>`, mount);
    return;
  }
  openModal('내 실력 분석', `<div class="ana">${sw}
    <div class="ana-head">${fr ? `<span class="ana-style ana-fr">${IC('handshake', 'ic-in')}친구 방 실력</span>` : tierBadge(me.tier)}<b>${src.score}점</b>${src.style ? `<span class="ana-style">${esc(src.style)}</span>` : ''}</div>
    <p class="muted small">${fr ? '친구 방(\'방 만들기\')에서 사람끼리 친 판으로 계산해요 (로그인했을 때). 티어 · 시즌 순위에는 안 들어가요.' : `온라인 테이블에서 친 판으로 계산해요. ${me.placement ? `<b>${me.placement}판</b> 더 치면 티어가 정해져요.` : ''}`} 판이 적을 땐 점수를 중간으로 당겨서 운이 덜 섞이게 해요.</p>
    ${anaBarsHTML(p)}
    ${anaGridHTML(s)}
    ${(src.tips || []).length ? `<h3 class="sub-title">이렇게 해 보세요</h3><ul class="ana-tips">${src.tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
    ${fr ? '' : '<p class="muted tiny">티어: 브론즈 → 실버 → 골드 → 플래티넘 → 다이아(150판↑) → 마스터(400판↑) → 그랜드마스터(800판↑)</p>'}
  </div>`, mount, { wide: true });
}
// ── 출석 ──
function renderCheckin(me) {
  const el = document.getElementById('hl-checkin');
  if (!el || !me || !me.checkin) return;
  const c = me.checkin;
  el.innerHTML = `<div class="sec-head"><h2 class="sec-title">출석 보상</h2><small class="muted">${c.streak ? `${c.streak}일 연속` : '오늘부터 시작'}</small></div>
    <div class="ci-days">${c.rewards.map((v, i) => `<div class="ci-day ${i + 1 < c.day || (c.done && i + 1 === c.day) ? 'done' : ''} ${i + 1 === c.day && !c.done ? 'today' : ''} ${i === 6 ? 'big' : ''}"><small>${i + 1}일</small><b>${v >= 10000 ? v / 10000 + '만' : fmt(v)}</b></div>`).join('')}</div>
    ${c.done ? '<p class="muted small center">오늘 출석 완료! 내일 또 와요</p>' : `<button class="btn btn-gold" id="ci-go">출석 체크 · +${fmt(c.rewards[c.day - 1])}칩</button>`}`;
  const b = el.querySelector('#ci-go');
  if (b) b.onclick = async () => { b.disabled = true; const r = await hApi('/checkin'); if (r.ok) { sound.play('collect'); toast(`출석 ${r.streak}일째! +${fmt(r.reward)}칩`, 'ok'); } else toast(r.message, 'error'); loadHoldemLobby(); };
}
// ── 정기 토너먼트 ──
const left = (ms) => { const m = Math.max(0, Math.floor(ms / 60000)); return m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m}분`; };
async function renderDaily() {
  const el = document.getElementById('hl-daily');
  if (!el) return;
  let d = null;
  try { d = await (await fetch('/api/holdem/daily', { cache: 'no-store' })).json(); } catch { return; }
  if (!d || !d.ok) return;
  const now = Date.now() + (S.clockSkew || 0);
  const open = !!d.code;
  el.innerHTML = `<div class="dl-top"><span class="dl-badge">매일 밤 9시</span><b>정기 토너먼트</b></div>
    <p class="dl-sub">${open ? (d.phase === 'playing' ? `진행 중 · ${d.players}명 참가` : `등록 중 · ${d.players}명 · ${left(d.start - now)} 뒤 시작`) : `시작까지 ${left(d.start - now)} · 10분 전에 방이 열려요`}</p>
    <div class="dl-prize"><span>${IC('trophy')}1등 ${fmt(d.prizes[0])}</span><span>${IC('medal')}2등 ${fmt(d.prizes[1])}</span><span>${IC('ribbon')}3등 ${fmt(d.prizes[2])}</span><small>칩 · 시작 칩 ${fmt(d.startChips)} · ${d.levelMinutes}분마다 블라인드↑ · 2레벨까지 리바이 1번</small></div>
    ${open ? `<button class="btn btn-gold" id="dl-go">${d.phase === 'playing' ? '관전하기' : '참가하기'}</button>` : `<button class="btn btn-outline" id="dl-bell">${IC('bell')}10분 전에 알림 받기</button>`}`;
  const go = el.querySelector('#dl-go');
  if (go) go.onclick = () => { S.wantSpectate = d.phase === 'playing'; nav('/r/' + d.code); boot(); };
  const bell = el.querySelector('#dl-bell');
  if (bell) bell.onclick = () => subscribeDaily(bell);
}
async function subscribeDaily(btn) {
  if (await pushOpt('holdemTour') && btn) { toast('매일 밤 8시 50분에 알려 드릴게요', 'ok'); btn.innerHTML = `${IC('bell')}알림 켜짐`; btn.disabled = true; }
}
/** 이 폰에서 알림 하나 켜기 · 끄기 (다른 알림 설정은 그대로). 됐으면 true */
async function pushOpt(kind, on = true) {
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) { toast(IS_IOS ? '아이폰은 홈 화면에 앱을 설치한 뒤에 알림을 받을 수 있어요' : '이 브라우저에서는 알림을 받을 수 없어요', 'error'); return; }
    const k = await (await fetch('/api/push/key')).json();
    if (!k.ok) { toast('지금은 알림 기능이 꺼져 있어요', 'error'); return; }
    const perm = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
    if (perm !== 'granted') { toast('알림이 막혀 있어요 · 브라우저 설정에서 허용해 주세요', 'error'); return; }
    const reg = (await navigator.serviceWorker.getRegistration('/')) || (await navigator.serviceWorker.register('/sw.js'));
    await navigator.serviceWorker.ready;
    const pad = '='.repeat((4 - (k.key.length % 4)) % 4);
    const raw = atob((k.key + pad).replace(/-/g, '+').replace(/_/g, '/'));
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)) }));
    const r = await (await fetch('/api/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json', ...(S.auth ? { authorization: 'Bearer ' + S.auth } : {}) }, body: JSON.stringify({ subscription: sub.toJSON(), add: [kind], remove: on ? [] : [kind] }) })).json();
    if (r.ok) return true;
    toast(r.message || '알림을 바꾸지 못했어요', 'error');
  } catch (e) { toast('알림을 바꾸지 못했어요', 'error'); }
  return false;
}
// ── 꾸미기: 카드 뒷면 · 테이블 색 (게임 화면에도) ──
// 하루 한 번 무료 체험 (12/29): 이 폰엔 체험 전 캐릭터를 적어 뒀다가 끝나면 되돌린다 · 계정 그림은 체험으로 바꾸지 않음
const trialOf = (items) => (items && items.trial && items.trial.until > Date.now() ? items.shop.find((x) => x.id === items.trial.id) || null : null);
const trialAv = () => { const t = LS.get('chandem:trial', null); return t && t.av && t.av === LS.get('chandem:avatar', 0) ? t : null; };
const trialMin = (items) => Math.max(1, Math.ceil((items.trial.until - Date.now()) / 60000));
let trialTimer = 0;
function trialArm() {
  clearTimeout(trialTimer);
  const t = LS.get('chandem:trial', null); if (!t) return;
  trialTimer = setTimeout(async () => {
    const r = await hApi('/me', { name: S.user ? S.user.nickname : LS.get('chandem:name', '') });
    if (!r.ok) { trialTimer = setTimeout(trialArm, 30000); return; }
    if (S.hl) S.hl.me = r.me;
    saveCosmetic(r.me.items);
    if (S.look && document.getElementById('look-sheet')) { tryLook(); drawLook(); }
  }, Math.max(1500, t.until - Date.now() + 1500));
}
function trialSync(items) {
  const old = LS.get('chandem:trial', null); const x = trialOf(items);
  if (x) {
    const have = x.av && items.shop.some((y) => y.kind === 'char' && y.av === x.av && items.owned.includes(y.id)); // 캐릭터는 이미 있고 세트만 체험
    const av = LS.get('chandem:avatar', 0);
    LS.set('chandem:trial', { id: x.id, until: items.trial.until, av: have ? 0 : x.av || 0, prev: old && old.id === x.id ? old.prev : av });
    trialArm(); return;
  }
  if (!old) return;
  LS.del('chandem:trial'); clearTimeout(trialTimer);
  const got = items.owned.includes(old.id); const has = items.shop.some((y) => y.kind === 'char' && y.av === old.av && items.owned.includes(y.id));
  if (old.av && !has && LS.get('chandem:avatar', 0) === old.av) LS.set('chandem:avatar', old.prev || 0);
  pushLook();
  if (!got) { toast('무료 체험이 끝나서 원래 꾸미기로 돌아왔어요', 'info'); sendLook(); }
}
function saveCosmetic(items) { if (!items) return; trialSync(items); const tx = trialOf(items); LS.set('chandem:chars', (items.shop || []).filter((x) => x.kind === 'char' && ((items.owned || []).includes(x.id) || (tx && tx.av === x.av))).map((x) => x.av)); LS.set('chandem:cos', { back: items.back, felt: items.felt, set: items.set || '' }); applyCosmetic(); }
function applyCosmetic() { const c = LS.get('chandem:cos', {}) || {}; document.body.dataset.back = c.back || 'back-red'; document.body.dataset.felt = c.felt || 'felt-red'; document.body.dataset.set = c.set || ''; }
applyCosmetic();
trialArm();
// 겨울 장식 (눈 · 고드름, 12~2월) + 크리스마스 장식 (전구 · 로고 산타 모자, 12월 25일까지) — 소리 설정에서 끌 수 있음 (12/10 · 12/28 겨울로 나눔)
function applyXmas() {
  const on = sound.isWinter() && !LS.get('chandem:xmasOff', false);
  document.body.classList.toggle('winter', on);
  document.body.classList.toggle('xmas', on && sound.isXmas());
  if (on && !document.querySelector('.xmas-snow')) { const d = document.createElement('div'); d.className = 'xmas-snow'; d.setAttribute('aria-hidden', 'true'); document.body.appendChild(d); }
}
applyXmas();
// 12월 크리스마스 꾸미기 — 홈 화면 광고 띠 + 하루 한 번 알림 창 (12/11 · 둘 다 사면 안 보임)
/** 홈의 큰 꾸미기 카드 (12/29): 지금 내 모습 · 다음 목표까지 모은 칩 */
function renderCosCard(me) {
  const box = document.getElementById('hl-cos'); if (!box) return;
  const it = me && me.items; if (!it) { box.innerHTML = ''; return; }
  const own = (x) => it.free || it.owned.includes(x.id);
  const special = it.shop.filter((x) => x.kind === 'char' || x.kind === 'set').sort((a, b) => a.price - b.price);
  const next = special.find((x) => !own(x) && (!x.needs || own(it.shop.find((y) => y.id === x.needs) || {}))); // 다음 목표 = 아직 없는 것 중 가장 싼 것
  const set = it.set && it.shop.find((x) => x.id === it.set);
  const av = LS.get('chandem:avatar', 0); const ph = LS.get('chandem:photo', '');
  const face = av === 'photo' && ph ? ph : `/img/avatars/a${Number(av) || (next && next.av) || 13}.webp?v=2`;
  const nowCh = CHARS[av];
  const have = me.wallet || 0; const pct = next ? Math.min(100, Math.floor((have / next.price) * 100)) : 0;
  const bg = set ? set.av : next ? next.av : 13;
  box.innerHTML = `<button class="hl-cos" data-hl="shop" type="button" style="--cos:url('/img/holdem/set/${bg}-bg-s.webp')">
    <img class="hc-face" src="${face}" alt="">
    <span class="hc-txt"><b>${set ? esc(set.name) : nowCh ? esc(nowCh.name) : '내 캐릭터 꾸미기'}</b>
      ${next ? `<small>${have >= next.price ? `「${esc(next.name)}」 지금 살 수 있어요` : `다음 목표 「${esc(next.name)}」`}</small><i class="hc-bar"><u style="width:${pct}%"></u></i><small class="hc-num">${fmt(next.price)}칩 중 ${fmt(Math.min(have, next.price))}칩 모음</small>` : '<small>캐릭터 · 세트 · 카드 · 테이블</small>'}</span>
    <em>꾸미기</em></button>`;
}
function renderXmasShop(me) {
  const box = document.getElementById('hl-xshop'); if (!box) return;
  const it = me && me.items;
  const rest = it && sound.isXmas() ? (it.shop || []).filter((x) => x.season === 'xmas' && !(it.owned || []).includes(x.id)) : [];
  if (!rest.length) { box.innerHTML = ''; return; }
  const price = Math.min(...rest.map((x) => x.price));
  box.innerHTML = `<button class="hl-xshop" data-hl="shop" type="button"><span class="xs-prev"><i class="xs-felt"></i><i class="xs-back"></i></span><span class="xs-txt"><b>${IC('xtree', 'ic-in')}크리스마스 한정 꾸미기</b><small>카드 뒷면 · 테이블 각 ${fmt(price)}칩</small></span><em>보기 ›</em></button>`;
  const day = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  if (LS.get('chandem:xshopPop', '') === day) return;
  setTimeout(() => {
    if (S.view !== 'gamehome' || document.querySelector('#modal-root .modal') || !document.getElementById('hl-xshop')) return;
    LS.set('chandem:xshopPop', day);
    const need = Math.max(0, price - (me.wallet || 0));
    openModal('크리스마스 한정 꾸미기', `<div class="xs-pop"><div class="xs-pop-prev"><i class="xs-felt"></i><i class="xs-back"></i></div>
      <p class="xs-pop-main">칩 <b>${fmt(price)}</b>을 따면<br>크리스마스 카드 뒷면 · 테이블을<br>낄 수 있어요!</p>
      <p class="muted small">${it.free ? '운영자 계정은 무료예요 · 누르면 바로 끼워져요' : need ? `내 칩 ${fmt(me.wallet)} · <b>${fmt(need)}칩</b> 더 따면 돼요` : `내 칩 ${fmt(me.wallet)} · 지금 바로 살 수 있어요!`}<br>12월 25일까지만 팔아요</p>
      <div class="xs-pop-btns"><button class="btn btn-gold" data-xs-go type="button">상점 보기</button><button class="btn btn-ghost" data-close type="button">다음에</button></div></div>`, (b) => {
      b.querySelector('[data-xs-go]').onclick = () => { closeModal(); openLife('shop'); };
    });
  }, 1400);
}
// ── 미션 · 업적 · 상점 · 명장면 · 초대 창 ──
function openLife(kind, keep = false) {
  const me = S.hl && S.hl.me;
  if (!me) return;
  if (kind === 'missions') {
    openModal('오늘의 미션', `<p class="muted small">온라인 테이블·친구 방에서 친 판으로 채워져요 · 매일 0시에 새 미션</p><div class="mis-list">${me.missions.map((m) => `<div class="mis ${m.claimed ? 'claimed' : ''}"><div class="mis-top"><b>${esc(m.name)}</b><span>+${fmt(m.reward)}칩</span></div>
      <div class="ana-bar"><i style="width:${Math.round((m.prog / m.goal) * 100)}%"></i></div>
      <div class="mis-bot"><small>${m.prog} / ${m.goal}</small>${m.claimed ? '<small class="muted">받음</small>' : m.prog >= m.goal ? `<button class="btn btn-sm btn-gold" data-claim="${m.id}">받기</button>` : ''}</div></div>`).join('')}</div>`, (b) => {
      b.querySelectorAll('[data-claim]').forEach((x) => { x.onclick = async () => { x.disabled = true; const r = await hApi('/mission', { id: x.dataset.claim }); if (r.ok) { sound.play('collect'); toast(`미션 완료! +${fmt(r.reward)}칩`, 'ok'); S.hl.me = r.me; openLife('missions'); loadHoldemLobby(); } else toast(r.message, 'error'); }; });
    });
  } else if (kind === 'ach') {
    const got = me.ach.filter((a) => a.at).length;
    openModal(`업적 ${got} / ${me.ach.length}`, `<div class="ach-grid">${me.ach.map((a) => `<div class="ach ${a.at ? 'got' : ''}"><span>${IC(a.icon)}</span><b>${esc(a.name)}</b><small>${esc(a.desc)}</small>${a.reward ? `<em>+${fmt(a.reward)}</em>` : ''}</div>`).join('')}</div>
      ${(me.titles || []).length ? `<h3 class="sub-title">칭호</h3><ul class="ana-tips">${me.titles.map((t) => `<li>${IC('crown', 'ic-in')}${esc(t)}</li>`).join('')}</ul>` : ''}`, null, { wide: true });
  } else if (kind === 'shop') {
    const it = me.items;
    // 미리 끼워 보기 (12/11 e): 상품을 누르면 위 작은 테이블에 바로 끼워 보고, 마음에 들면 「사기」 — 창을 다시 그려도 보던 것은 그대로
    if (!keep) S.shopTry = null; // 다른 곳에서 새로 열면 처음부터 (산 뒤 다시 그릴 때만 보던 것 유지)
    const pv = S.shopTry || (S.shopTry = { back: it.back || 'back-red', felt: it.felt || 'felt-red', pick: null });
    const inUse = (x) => (x.kind === 'char' ? LS.get('chandem:avatar', 0) === x.av && lookMine(it, x) : it[x.kind] === x.id);
    const tx = trialOf(it);
    const card = (x) => `<button class="shop-it ${it.owned.includes(x.id) ? 'owned' : ''} ${inUse(x) ? 'on' : ''} ${pv.pick === x.id ? 'trying' : ''} ${x.lux ? 'lux' : ''} ${x.season === 'xmas' ? 'xmas' : ''}" data-buy="${x.id}" type="button">
      <span class="shop-prev k-${x.kind}" data-v="${x.id}">${x.kind === 'set' ? `<img src="/img/holdem/set/${x.av}-bg-s.webp" alt="" loading="lazy"><img class="sp-emo" src="/img/emotes/s${x.av}/nice.webp" alt="" loading="lazy">` : x.kind === 'char' ? `<img src="/img/avatars/a${x.av}.webp?v=2" alt="" loading="lazy">` : x.kind === 'back' ? '<i class="card card-md card-back"><span class="card-back-mark">찬</span></i>' : '<i></i>'}</span>
      ${inUse(x) ? '<em class="shop-on" aria-hidden="true"></em>' : ''}${x.lux ? '<em class="shop-lux">고급</em>' : ''}${CHARS[x.av] && CHARS[x.av].voice && x.kind === 'char' ? '<em class="shop-lux">목소리</em>' : ''}${x.season === 'xmas' ? '<em class="shop-xmas">🎄</em>' : ''}<b>${esc(x.name)}</b><small>${tx === x ? '체험 중' : inUse(x) ? '사용 중' : it.free ? '무료 · 끼우기' : it.owned.includes(x.id) ? '가지고 있음 · 끼우기' : x.price ? `${fmt(x.price)}칩` : '기본'}</small></button>`;
    const back = '<i class="card card-sm card-back"><span class="card-back-mark">찬</span></i>';
    const stage = () => {
      const ch = pv.pick && it.shop.find((y) => y.id === pv.pick && y.kind === 'char');
      if (ch) return `<span class="st-char"><img class="st-char-av" src="/img/avatars/a${ch.av}.webp?v=2" alt=""><span class="st-char-emo">${((CHARS[ch.av] || {}).emotes || []).map(([k, say]) => `<span>${emoteImg(k)}<small>${say}</small></span>`).join('')}</span></span>`;
      const f = it.shop.find((y) => y.id === pv.felt) || {};
      const sx = pv.pick && it.shop.find((y) => y.id === pv.pick && y.kind === 'set');
      const extra = sx ? `<span class="st-set" style="background-image:url('/img/holdem/set/${sx.av}-bg-s.webp')"></span><span class="st-set-emo">${['laugh', 'cry', 'angry', 'mock', 'cool'].map((k) => emoteImg(k, sx.av)).join('')}</span>` : '';
      const mode = pv.felt === 'felt-red' ? 'none' : (f.lux || f.season || f.kind === 'set') ? 'img' : pv.felt === 'felt-black' ? 'sat' : 'color';
      return `${extra}<i class="st-table"></i><span class="shop-prev st-over" data-v="${pv.felt}" data-mode="${mode}"><i></i></span>
        <span class="st-board">${['Ah', 'Kd', 'Qs'].map((c) => cardHTML(c, { size: 'xs' })).join('')}</span><span class="shop-prev st-hole" data-v="${pv.back}">${back}${back}</span>`;
    };
    const bar = () => {
      const x = pv.pick && it.shop.find((y) => y.id === pv.pick);
      if (!x) return '<b>미리 보기</b><small class="muted">상품을 누르면 이 테이블에 끼워 볼 수 있어요</small>';
      const head = `<b>${esc(x.name)}</b>`;
      const free = it.trialLeft && !lookOwn(it, x) ? '<button class="btn btn-sm btn-gold" data-try-free type="button">1시간 무료 체험</button>' : '';
      if (tx === x) {
        const no = x.needs && !it.owned.includes(x.needs); const less = x.price > (me.wallet || 0);
        return `${head}<small class="muted">무료 체험 중 · ${trialMin(it)}분 남음</small>${no || less ? '' : `<button class="btn btn-sm btn-gold" data-try-buy type="button">${fmt(x.price)}칩에 사기</button>`}${inUse(x) ? '' : '<button class="btn btn-sm btn-ghost" data-try-free type="button">다시 끼우기</button>'}`;
      }
      if (inUse(x)) return `${head}<small class="muted">지금 쓰는 중이에요</small>${x.kind === 'set' ? '<button class="btn btn-sm btn-ghost" data-set-off type="button">세트 벗기</button>' : ''}`;
      if (x.needs && !it.owned.includes(x.needs)) return `${head}<small class="st-short">${esc((it.shop.find((y) => y.id === x.needs) || {}).name)} 캐릭터를 먼저 사야 해요</small>${free}<button class="btn btn-sm btn-ghost" data-try-reset type="button">원래대로</button>`;
      const short = Math.max(0, (x.price || 0) - (me.wallet || 0));
      return `${head}${free}<button class="btn btn-sm btn-gold" data-try-buy type="button" ${short ? 'disabled' : ''}>${fmt(x.price)}칩에 사기</button>${short ? `<small class="st-short">칩이 ${fmt(short)} 모자라요</small>` : ''}<button class="btn btn-sm btn-ghost" data-try-reset type="button">원래대로</button>`;
    };
    // 운영자(찬) 계정: 전부 무료 (서버가 정함 — it.free)
    openModal('꾸미기 상점', `<div class="shop-try-wrap"><div class="shop-try" aria-hidden="true">${stage()}</div><div class="shop-try-bar">${bar()}</div></div>
      <p class="muted small">${it.free ? '운영자 계정이라 꾸미기 전부 무료예요 · 누르면 바로 끼워져요' : `누르면 위 테이블에 미리 끼워 봐요 · 내 칩 <b>${fmt(me.wallet)}</b>${it.trialLeft ? '<br>오늘 하나는 <b>1시간 무료</b>로 써 볼 수 있어요' : ''}`}</p>
      ${it.shop.some((x) => x.kind === 'char') ? `<h3 class="sub-title">특별 캐릭터 <small class="muted">특수 표정까지 · 재욱은 목소리도 바뀜</small></h3><div class="shop-grid">${it.shop.filter((x) => x.kind === 'char').map(card).join('')}</div>` : ''}
      ${it.shop.some((x) => x.kind === 'set') ? `<h3 class="sub-title">캐릭터 풀세트 <small class="muted">맵 · 테이블 · 카드 · 표정 14개까지</small></h3><div class="shop-grid">${it.shop.filter((x) => x.kind === 'set').map(card).join('')}</div>` : ''}
      ${((xs) => (xs.length ? `<h3 class="sub-title">${sound.isXmas() ? '🎄 크리스마스' : '크리스마스 (12월 25일까지 판매)'}</h3><div class="shop-grid">${xs.map(card).join('')}</div>` : ''))(it.shop.filter((x) => x.season === 'xmas' && (sound.isXmas() || it.owned.includes(x.id))))}
      <h3 class="sub-title">고급 카드 뒷면</h3><div class="shop-grid">${it.shop.filter((x) => x.kind === 'back' && x.lux).map(card).join('')}</div>
      <h3 class="sub-title">고급 테이블</h3><div class="shop-grid">${it.shop.filter((x) => x.kind === 'felt' && x.lux).map(card).join('')}</div>
      <h3 class="sub-title">카드 뒷면</h3><div class="shop-grid">${it.shop.filter((x) => x.kind === 'back' && !x.lux && !x.season).map(card).join('')}</div>
      <h3 class="sub-title">테이블 색</h3><div class="shop-grid">${it.shop.filter((x) => x.kind === 'felt' && !x.lux && !x.season).map(card).join('')}</div>`, (b) => {
      const send = async (item, trial) => {
        const top = b.scrollTop;
        const r = await hApi('/shop', { item: item.id, ...(trial ? { trial: true } : null) });
        if (r.ok) {
          if (r.bought) { toast(`${r.bought} 샀어요!`, 'ok'); sound.play('collect'); }
          S.hl.me = r.me; saveCosmetic(r.me.items);
          if (r.tried) toast(`${r.tried} 1시간 무료 체험 시작!`, 'ok');
          if (item.kind === 'set' && item.av) { LS.set('chandem:avatar', item.av); pushLook(); if (!r.tried) toast('풀세트를 끼웠어요!', 'ok'); }
          if (item.kind === 'char') { LS.set('chandem:avatar', item.av); pushLook(); if (!r.tried) toast(`이제 내 캐릭터는 ${item.name}!`, 'ok'); }
          if (r.me.items) { pv.back = r.me.items.back || pv.back; pv.felt = r.me.items.felt || pv.felt; }
          openLife('shop', true); loadHoldemLobby();
          const nb = document.querySelector('#modal-root .modal-body'); if (nb) nb.scrollTop = top;
        } else toast(r.message, 'error');
      };
      const redraw = () => {
        b.querySelector('.shop-try').innerHTML = stage();
        b.querySelector('.shop-try-bar').innerHTML = bar();
        b.querySelectorAll('.shop-it').forEach((y) => y.classList.toggle('trying', y.dataset.buy === pv.pick));
        const buy = b.querySelector('[data-try-buy]');
        if (buy) buy.onclick = () => { const x = it.shop.find((y) => y.id === pv.pick); if (x) { buy.disabled = true; send(x); } };
        const tf = b.querySelector('[data-try-free]');
        if (tf) tf.onclick = () => { const x = it.shop.find((y) => y.id === pv.pick); if (x) { tf.disabled = true; send(x, true); } };
        const off = b.querySelector('[data-set-off]');
        if (off) off.onclick = () => { off.disabled = true; pv.pick = null; send({ id: 'set-none', kind: 'set' }); };
        const reset = b.querySelector('[data-try-reset]');
        if (reset) reset.onclick = () => { pv.back = it.back || 'back-red'; pv.felt = it.felt || 'felt-red'; pv.pick = null; redraw(); };
      };
      redraw();
      b.querySelectorAll('[data-buy]').forEach((x) => { x.onclick = () => {
        const item = it.shop.find((y) => y.id === x.dataset.buy);
        if (!item) return;
        if (item.kind === 'set') { pv.back = item.id; pv.felt = item.id; } else pv[item.kind] = item.id;
        pv.pick = item.id;
        if (item.kind === 'char' && CHARS[item.av] && CHARS[item.av].voice) { sound.unlock(); sound.play('v_call', 1, CHARS[item.av].voice); } // 목소리 미리 듣기
        // 가지고 있거나 무료(운영자)면 예전처럼 바로 끼운다 · 안 산 것은 미리 보기만 (위 「사기」로 산다)
        if (it.owned.includes(item.id) || it.free || !item.price) { if (!inUse(item)) send(item); else redraw(); return; }
        redraw();
      }; });
    }, { wide: true, onClose: () => { S.shopTry = null; } });
  } else if (kind === 'replays') {
    openModal('명장면 다시보기', me.replays.length ? `<p class="muted small">큰 팟 · 올인 승부 · 스트레이트 이상 판이 자동으로 남아요 (최근 20개)</p><div class="rp-list">${me.replays.map((r) => `<button class="rp-it ${r.won ? 'won' : ''}" data-rp="${r.id}" type="button"><span>${IC(r.won ? 'trophy' : 'fire')}</span><b>${esc(r.title)}</b><small>${hhmm(r.at)} · 팟 ${fmt(r.pot)}</small></button>`).join('')}</div>`
      : '<p class="muted">아직 명장면이 없어요. 온라인 테이블이나 친구 방에서 큰 판을 쳐 보세요!</p>', (b) => {
      b.querySelectorAll('[data-rp]').forEach((x) => { x.onclick = () => openReplay(x.dataset.rp); });
    });
  } else if (kind === 'invite') {
    const url = `${location.origin}/holdem?ref=${me.refCode}`;
    openModal('친구 초대', `<div class="inv-box"><p>이 링크로 친구가 들어와 <b>첫 판</b>(온라인 테이블 · 친구 방)을 치면<br><b>나와 친구 모두 ${fmt(me.referReward)}칩</b>!</p>
      <div class="inv-code">${esc(me.refCode)}</div><p class="muted small">지금까지 초대한 친구 <b>${me.refCount}명</b> (최대 20명까지 보상)</p>
      <button class="btn btn-gold btn-lg" id="inv-share">초대 링크 보내기</button></div>`, (b) => {
      b.querySelector('#inv-share').onclick = () => shareLink(url, '찬덤 홀덤', `찬덤 홀덤에서 같이 홀덤 치자! 이 링크로 들어오면 둘 다 ${fmt(me.referReward)}칩 🎁`);
    });
  }
}
// ── 게임 안에서 바로 꾸미기 (12/29) — 내 캐릭터를 누르면 아래에서 올라오는 창. 테이블이 보이는 채로 바로 바뀐다 ──
// 가진 것: 누르면 바로 끼움 · 안 산 것: 내 화면에서만 끼워 보고 아래 「사기」 · 내 차례가 오면 저절로 닫힘
const LOOK_TABS = [['set', '세트'], ['char', '캐릭터'], ['back', '카드'], ['felt', '테이블']];
const isMyTurn = () => { const h = S.state && S.state.hand; return !!(h && !h.finished && S.state.me && h.toActId === S.state.me.id); };
/** 앉아 있는 방에 지금 꾸민 것을 바로 알린다 (서버가 가진 것인지 다시 확인) */
let lookSent = 0;
async function sendLook() {
  const gap = lookSent + 500 - Date.now(); lookSent = Date.now() + Math.max(0, gap); // 빨리 연달아 바꿔도 서버가 거절하지 않게
  if (gap > 0) await new Promise((r) => setTimeout(r, gap));
  if (S.view !== 'room' || !S.state || !S.state.me) return null;
  const av = LS.get('chandem:avatar', 0);
  return emit('game:look', { auth: S.auth, guest: guestCred(), avatar: av === 'photo' ? undefined : Number(av) || undefined, photo: av === 'photo' ? LS.get('chandem:photo', '') || undefined : undefined });
}
function closeLook() {
  const el = document.getElementById('look-sheet'); if (!el) return;
  el.remove(); S.look = null; applyCosmetic();
  if (S.view === 'room' && S.state) render();
}
async function openLook({ tab, pick } = {}) {
  if (S.view !== 'room' || !S.state) return;
  if (isMyTurn()) { toast('내 차례가 끝나면 바꿀 수 있어요', 'info'); return; }
  closeModal(); closeLook();
  S.look = { tab: tab || LS.get('chandem:lookTab', 'set'), pick: null };
  const el = document.createElement('section');
  el.id = 'look-sheet'; el.className = 'look-sheet'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', '꾸미기');
  el.innerHTML = '<p class="muted small lk-wait">불러오는 중…</p>';
  document.body.appendChild(el);
  sound.play('tap');
  const r = await hApi('/me', { name: S.user ? S.user.nickname : LS.get('chandem:name', '') });
  if (!document.body.contains(el)) return;
  if (!r.ok) { closeLook(); toast(r.message || '불러오지 못했어요', 'error'); return; }
  S.hl = { ...(S.hl || {}), ...r }; saveCosmetic(r.me.items);
  if (pick) { S.look.pick = pick; tryLook(); }
  drawLook();
}
const lookOwn = (it, x) => it.free || !x.price || it.owned.includes(x.id);
const lookMine = (it, x) => lookOwn(it, x) || trialOf(it) === x;
const lookOn = (it, x) => (x.kind === 'char' ? LS.get('chandem:avatar', 0) === x.av : it[x.kind] === x.id);
/** 안 산 것을 내 화면에서만 끼워 보기 */
function tryLook() {
  applyCosmetic();
  const it = S.hl.me.items; const x = S.look.pick && it.shop.find((y) => y.id === S.look.pick);
  S.look.av = 0;
  if (x) {
    if (x.kind === 'back' || x.kind === 'set') document.body.dataset.back = x.id;
    if (x.kind === 'felt' || x.kind === 'set') document.body.dataset.felt = x.id;
    if (x.kind === 'set') document.body.dataset.set = x.id;
    if (x.av) S.look.av = x.av;
  }
  if (S.view === 'room' && S.state) render();
}
function lookPrev(x) {
  if (x.photo) return `<img src="${x.photo}" alt="">`;
  if (x.kind === 'set') return `<img src="/img/holdem/set/${x.av}-bg-s.webp" alt=""><img class="sp-emo" src="/img/emotes/s${x.av}/nice.webp" alt="">`;
  if (x.kind === 'char') return `<img src="/img/avatars/a${x.av}.webp?v=2" alt="">`;
  return x.kind === 'back' ? '<i class="card card-md card-back"><span class="card-back-mark">찬</span></i>' : '<i></i>';
}
function drawLook() {
  const el = document.getElementById('look-sheet'); if (!el || !S.look) return;
  const me = S.hl.me; const it = me.items; const L = S.look;
  let list = it.shop.filter((x) => x.kind === L.tab && (x.season !== 'xmas' || sound.isXmas() || lookMine(it, x)));
  if (L.tab === 'set') list = [{ id: 'set-none', kind: 'set', name: '세트 없음', none: true }, ...list];
  if (L.tab === 'char') {
    const ph = LS.get('chandem:photo', '');
    list = [...list, ...(ph ? [{ id: 'av-photo', kind: 'char', name: '내 사진', av: 'photo', photo: ph, basic: true }] : []), ...Array.from({ length: AVATAR_COUNT }, (_, i) => ({ id: 'av-' + (i + 1), kind: 'char', name: '기본', av: i + 1, basic: true }))];
  }
  const mine = (x) => x.none || x.basic || lookMine(it, x);
  const on = (x) => (x.none ? !it.set : lookOn(it, x));
  if (L.tab !== 'char') list.sort((a, b) => (b.none ? 1 : 0) - (a.none ? 1 : 0) || (mine(b) ? 1 : 0) - (mine(a) ? 1 : 0));
  const x = L.pick && it.shop.find((y) => y.id === L.pick); const tx = trialOf(it);
  let bar = `<span class="lk-tip">가진 것은 누르면 바로 바뀌어요 · 안 산 것도 끼워 볼 수 있어요</span>`;
  if (x) {
    const need = x.needs && !lookMine(it, it.shop.find((y) => y.id === x.needs)) && it.shop.find((y) => y.id === x.needs);
    const short = Math.max(0, (x.price || 0) - (me.wallet || 0));
    const free = it.trialLeft ? '<button class="btn btn-sm btn-ghost lk-try" data-lk-try type="button">1시간 무료</button>' : '';
    bar = `<span class="lk-pv shop-prev k-${x.kind}" data-v="${x.id}">${lookPrev(x)}</span><span class="lk-nm"><b>${esc(x.name)}</b><small>${need ? `${esc(need.name)} 먼저 필요해요` : short ? `칩이 ${fmt(short)} 모자라요` : '지금 끼워 보는 중'}</small></span>
      ${free}${need ? `<button class="btn btn-sm btn-gold" data-lk-need="${need.id}" type="button">캐릭터 보기</button>` : `<button class="btn btn-sm btn-gold" data-lk-buy type="button" ${short ? 'disabled' : ''}>${fmt(x.price)}칩에 사기</button>`}`;
  } else if (tx) {
    const need = tx.needs && !lookOwn(it, it.shop.find((y) => y.id === tx.needs)); const short = Math.max(0, tx.price - (me.wallet || 0));
    bar = `<span class="lk-nm"><b>${esc(tx.name)} 체험 중</b><small>${trialMin(it)}분 남음 · 끝나면 원래대로 돌아와요</small></span>${need || short ? '' : `<button class="btn btn-sm btn-gold" data-lk-keep type="button">${fmt(tx.price)}칩에 사기</button>`}`;
  } else if (it.trialLeft) bar = '<span class="lk-tip">안 산 것도 <b>하루 한 번 1시간 무료</b>로 쓸 수 있어요 · 골라 보세요</span>';
  const row = el.querySelector('.lk-row'); const left = row && el.dataset.tab === L.tab ? row.scrollLeft : 0;
  el.dataset.tab = L.tab;
  el.innerHTML = `<div class="lk-head"><b>꾸미기</b><span class="lk-wal"><span class="chip-icon sm"></span>${fmt(me.wallet)}</span><button class="btn btn-sm btn-ghost" data-lk-card type="button">내 기록</button><button class="icon-btn" data-lk-x type="button" aria-label="닫기">✕</button></div>
    <div class="lk-tabs" role="tablist">${LOOK_TABS.map(([k, t]) => `<button type="button" role="tab" data-lk-tab="${k}" aria-selected="${k === L.tab}" class="${k === L.tab ? 'on' : ''}">${t}</button>`).join('')}</div>
    <div class="lk-row">${list.map((y) => `<button type="button" class="lk-it ${on(y) ? 'on' : ''} ${mine(y) ? '' : 'locked'} ${L.pick === y.id ? 'trying' : ''}" data-lk="${y.id}"><span class="shop-prev k-${y.kind}" data-v="${y.id}">${y.none ? '<em class="lk-none">없음</em>' : lookPrev(y)}</span><b>${esc(y.name)}</b><small>${tx && tx === y ? '체험 중' : on(y) ? '사용 중' : mine(y) ? '바꾸기' : `${fmt(y.price)}칩`}</small></button>`).join('')}</div>
    <div class="lk-bar">${bar}</div>`;
  const nr = el.querySelector('.lk-row'); nr.scrollLeft = left;
  if (!left && L.pick) { const t = nr.querySelector('.trying'); if (t) nr.scrollLeft = Math.max(0, t.offsetLeft - 40); }
  el.querySelector('[data-lk-x]').onclick = closeLook;
  el.querySelector('[data-lk-card]').onclick = () => { closeLook(); openSeatCard(S.state.me.id); };
  el.querySelectorAll('[data-lk-tab]').forEach((b) => { b.onclick = () => { L.tab = b.dataset.lkTab; LS.set('chandem:lookTab', L.tab); L.pick = null; tryLook(); drawLook(); }; });
  const wear = async (y, how) => {
    if (L.busy) return; L.busy = true;
    try {
      let bought = null;
      if (!y.basic) {
        const r = await hApi('/shop', { item: y.id, ...(how === 'try' || (how !== 'buy' && tx === y) ? { trial: true } : null) });
        if (!r.ok) { toast(r.message, 'error'); return; }
        bought = r.bought; S.hl.me = r.me; saveCosmetic(r.me.items);
        if (r.tried) toast(`${r.tried} 1시간 무료 체험 시작!`, 'ok');
      }
      if (y.av) { LS.set('chandem:avatar', y.av); pushLook(); }
      L.pick = null; L.av = 0;
      if (bought) { toast(`${bought} 샀어요!`, 'ok'); sound.play('collect'); } else sound.play('tap');
      await sendLook();
      if (S.look === L) { tryLook(); drawLook(); }
    } finally { L.busy = false; }
  };
  el.querySelectorAll('[data-lk]').forEach((b) => { b.onclick = () => {
    const y = list.find((z) => z.id === b.dataset.lk); if (!y) return;
    if (mine(y)) { if (!on(y)) wear(y); else if (L.pick) { L.pick = null; tryLook(); drawLook(); } return; }
    L.pick = L.pick === y.id ? null : y.id; sound.play('tap'); tryLook(); drawLook();
  }; });
  const buy = el.querySelector('[data-lk-buy]'); if (buy) buy.onclick = () => { buy.disabled = true; wear(x, 'buy'); };
  const tr = el.querySelector('[data-lk-try]'); if (tr) tr.onclick = () => { tr.disabled = true; wear(x, 'try'); };
  const kp = el.querySelector('[data-lk-keep]'); if (kp) kp.onclick = () => { kp.disabled = true; wear(tx, 'buy'); };
  const nd = el.querySelector('[data-lk-need]'); if (nd) nd.onclick = () => { L.tab = 'char'; L.pick = nd.dataset.lkNeed; tryLook(); drawLook(); };
}
/** 친구가 끼운 세트 · 특별 캐릭터 → 선수 카드의 「구경하기」 */
function seeLookHTML(p, st) {
  if (!p || p.isBot || gameOf(st) !== 'holdem' || (st.me && p.id === st.me.id)) return '';
  const ch = !p.photo && CHARS[p.avatar];
  const id = p.set || (ch && ch.id); if (!id) return '';
  return `<div class="pc-look"><button class="btn btn-sm btn-gold" type="button" data-see-look="${id}">${p.set ? '이 세트 구경하기' : '이 캐릭터 구경하기'}</button></div>`;
}
document.addEventListener('click', (e) => { const b = e.target.closest('[data-see-look]'); if (b) openLook({ tab: b.dataset.seeLook.startsWith('set-') ? 'set' : 'char', pick: b.dataset.seeLook }); });

// ── 다시보기 화면: 한 수씩 재생 ──
async function openReplay(id) {
  let r;
  try { r = await (await fetch('/api/holdem/replay/' + encodeURIComponent(id), { cache: 'no-store' })).json(); } catch { r = null; }
  if (!r || !r.ok) { toast((r && r.message) || '다시보기를 불러오지 못했어요', 'error'); return; }
  const x = r.replay;
  const nameOf = (pid) => (x.seats.find((s) => s.id === pid) || {}).name || '?';
  const W = { blind: '블라인드', ante: '앤티', fold: '폴드', check: '체크', call: '콜', bet: '베팅', raise: '레이즈', allin: '올인', return: '돌려받음' };
  let step = 0; let timer = null;
  const frame = () => {
    let board = []; let pot = 0; const lines = []; const folded = new Set(); const stacks = Object.fromEntries(x.seats.map((s) => [s.id, s.start]));
    for (let i = 0; i < Math.min(step, x.log.length); i++) {
      const e = x.log[i];
      if (e.t === 'street') { board = e.b || board; lines.push(`— ${({ 3: '플랍', 4: '턴', 5: '리버' })[board.length] || ''} —`); continue; }
      if (e.t === 'return') { pot -= e.a || 0; stacks[e.id] += e.a || 0; continue; }
      if (e.t === 'fold') folded.add(e.id);
      pot += e.a || 0; if (e.a) stacks[e.id] -= e.a;
      lines.push(`${nameOf(e.id)} ${W[e.t] || e.t}${e.a ? ` ${fmt(e.t === 'raise' || e.t === 'bet' ? e.to : e.a)}` : ''}`);
    }
    const end = step >= x.log.length;
    if (end) board = x.board;
    return `<div class="rp-view">
      <div class="rp-title">${esc(x.title)}<small>${esc(x.table)} · ${fmt(x.sb)}/${fmt(x.bb)} · ${esc(x.owner)}</small></div>
      <div class="rp-felt"><div class="rp-board">${[0, 1, 2, 3, 4].map((k) => cardHTML(board[k] || null, { size: 'sm' })).join('')}</div><b class="rp-pot">팟 ${fmt(Math.max(0, pot))}</b></div>
      <div class="rp-seats">${x.seats.map((s) => `<div class="rp-seat ${folded.has(s.id) ? 'folded' : ''} ${end && (x.winners || []).includes(s.id) ? 'win' : ''} ${s.me ? 'me' : ''}"><img src="/img/avatars/a${s.avatar || 1}.webp?v=2" alt=""><b>${esc(s.name)}</b><span>${(s.hole || ['??', '??']).map((c) => cardHTML(c || '??', { size: 'xs' })).join('')}</span><small>${end && x.deltas ? signed(x.deltas[s.id] || 0) : fmt(stacks[s.id])}</small></div>`).join('')}</div>
      <ol class="rp-log">${lines.slice(-6).map((l) => `<li>${esc(l)}</li>`).join('')}</ol>
      <div class="rp-ctl"><button class="btn btn-sm btn-outline" data-rc="prev">◄</button><button class="btn btn-sm btn-gold" data-rc="play">${timer ? '❚❚ 멈춤' : '► 재생'}</button><button class="btn btn-sm btn-outline" data-rc="next">►</button><button class="btn btn-sm btn-outline" data-rc="share">공유</button></div>
      <div class="rp-prog"><i style="width:${Math.round((step / x.log.length) * 100)}%"></i></div></div>`;
  };
  const draw = () => {
    const body = document.querySelector('#modal-root .modal-body');
    if (!body || !body.querySelector('.rp-view')) { clearInterval(timer); timer = null; return; }
    body.innerHTML = frame();
    bind(body);
  };
  const bind = (body) => body.querySelectorAll('[data-rc]').forEach((b) => { b.onclick = () => {
    const k = b.dataset.rc;
    if (k === 'prev') step = Math.max(0, step - 1);
    if (k === 'next') step = Math.min(x.log.length, step + 1);
    if (k === 'play') { if (timer) { clearInterval(timer); timer = null; } else { if (step >= x.log.length) step = 0; timer = setInterval(() => { step++; if (step >= x.log.length) { clearInterval(timer); timer = null; sound.play('collect'); } else sound.play(x.log[step - 1].t === 'street' ? 'flip1' : x.log[step - 1].t === 'fold' ? 'fold' : x.log[step - 1].t === 'check' ? 'knock' : 'chips'); draw(); }, 700); } }
    if (k === 'share') { shareLink(`${location.origin}/holdem?replay=${x.id}`, '찬덤 홀덤 명장면', `${x.title} · 찬덤 홀덤 명장면 다시보기`); return; }
    draw();
  }; });
  openModal('명장면 다시보기', frame(), (body) => bind(body), { wide: true });
}
function bindRankTabs(rk) {
  document.querySelectorAll('[data-rt]').forEach((b) => { b.onclick = () => { S.rankTab = b.dataset.rt; const box = document.getElementById('hl-rank-box'); if (box) { box.innerHTML = hlRankHTML(rk); bindRankTabs(rk); } }; });
}
// 시즌 마감 D-day: 7일 남으면 'D-7' 표시 · 3일 안이면 빨갛게 깜빡 · 마지막 날은 'D-DAY'
function seasonDday(endsAt) {
  const ms = endsAt - Date.now();
  if (!(ms > 0) || ms > 7 * 864e5) return '';
  const d = Math.ceil(ms / 864e5);
  return `<span class="dday ${d <= 3 ? 'hot' : ''}">${ms < 864e5 ? 'D-DAY' : 'D-' + d}</span>`;
}
function hlRankHTML(r) {
  if (!r || !r.ok) return '<p class="muted small">순위를 불러오지 못했어요</p>';
  const tab = S.rankTab || 'season';
  const tabs = `<div class="hist-tabs"><button type="button" class="${tab === 'season' ? 'on' : ''}" data-rt="season">이번 시즌</button><button type="button" class="${tab === 'all' ? 'on' : ''}" data-rt="all">전체</button></div>`;
  if (tab === 'season' && r.season) {
    const s = r.season;
    const [y, m] = s.id.split('-');
    return `${tabs}<p class="season-head">${seasonDday(s.endsAt)}<b>${y}년 ${Number(m)}월 시즌</b> · ${left(s.endsAt - Date.now())} 남음<br><small>시즌 끝 1~3등: 칭호 + ${s.prizes.map(fmt).join(' / ')}칩</small></p>
      ${s.prev && s.prev.top && s.prev.top.length ? `<p class="muted small">지난 시즌: ${s.prev.top.map((x, i) => `${i + 1}위 ${esc(x.name)}`).join(' · ')}</p>` : ''}
      ${s.top.length ? `<ol class="hl-rank">${s.top.slice(0, 15).map((x) => `<li><span class="hr-n">${x.rank}</span><b>${esc(x.name)}</b>${tierBadge(x.tier, 'sm')}<small>${x.score}점 · 승률 ${x.winRate}% · ${fmt(x.hands)}판</small></li>`).join('')}</ol>` : '<p class="muted small">이번 시즌 배치를 마친 사람이 아직 없어요 · 30판이면 순위에 올라요</p>'}`;
  }
  return tabs + hlRankAll(r);
}
function hlRankAll(r) {
  const dist = r.dist.filter((d) => d.count).map((d) => `<span class="tier-badge sm" style="--tc:${d.color}"><i></i>${esc(d.name)} ${d.count}</span>`).join('');
  return `${dist ? `<div class="hl-dist">${dist}</div>` : ''}
    ${r.top.length ? `<ol class="hl-rank">${r.top.slice(0, 15).map((x) => `<li><span class="hr-n">${x.rank}</span><b>${esc(x.name)}</b>${tierBadge(x.tier, 'sm')}<small>${x.score}점 · 승률 ${x.winRate}% · ${fmt(x.hands)}판</small></li>`).join('')}</ol>` : `<p class="muted small">아직 배치를 마친 사람이 없어요. 온라인 테이블·친구 방에서 ${30}판이면 첫 티어가 나와요!</p>`}`;
}
async function enterTable(t, me) {
  const on = canOnline(t);
  const max = Math.min(t.buy[1], me.wallet);
  if (me.wallet < t.buy[0]) { toast(me.canRefill ? '칩이 모자라요 · 충전을 눌러 기본금을 채워 주세요' : `칩이 모자라요 · 이 테이블은 최소 ${fmt(t.buy[0])}`, 'error'); return; }
  const def = Math.max(t.buy[0], Math.min(max, Math.round((t.buy[0] * 2) / t.bb) * t.bb));
  const needName = !S.user && !LS.get('chandem:name', '');
  openModal(`${t.name} 입장`, `<form class="form" id="buyin-form">
    <p class="muted small">블라인드 ${fmt(t.sb)}/${fmt(t.bb)} · ${t.seats}인 테이블 · ${on ? `${t.people ? `지금 ${t.people}명이 앉아 있어요` : '먼저 앉아 있으면 친구가 바로 옆에 앉을 수 있어요'} · 빈자리는 AI가 채우고, 사람이 오면 비켜 줘요` : 'AI 상대로 쳐요'}</p>
    ${t.coach ? '<p class="coach-intro">초보 코치가 이길 확률과 걸 만한 금액을 알려 줘요. 앉은 사람 모두에게 똑같이 보여요. 상대 패를 모르고 셈한 어림값이에요.</p>' : ''}
    ${needName ? '<label class="field"><span>닉네임 <small class="req">필수</small></span><input class="input" name="name" maxlength="11" required placeholder="닉네임을 입력해 주세요"></label>' : ''}
    <label class="field"><span>가져갈 칩 <b id="bi-val">${fmt(def)}</b> <small class="muted">(지갑 ${fmt(me.wallet)})</small></span>
      <input type="range" name="buy" min="${t.buy[0]}" max="${max}" step="${t.bb}" value="${def}"></label>
    <div class="row"><small class="muted">최소 ${fmt(t.buy[0])}</small><div class="spacer"></div><small class="muted">최대 ${fmt(max)}</small></div>
    <button class="btn btn-gold btn-lg">앉기</button>
    <p class="muted tiny">일어나면 남은 칩은 지갑으로 돌아가요. 리바이도 지갑에서 꺼내요.</p></form>`, (body) => {
    const f = body.querySelector('#buyin-form');
    f.buy.oninput = () => { body.querySelector('#bi-val').textContent = fmt(f.buy.value); };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const name = needName ? String(f.name.value || '').trim() : (S.user ? S.user.nickname : LS.get('chandem:name', ''));
      if (!name) { toast('닉네임을 입력해 주세요', 'error'); return; }
      if (needName) LS.set('chandem:name', name);
      f.querySelector('button').disabled = true;
      const av = LS.get('chandem:avatar', 0);
      const res = await emit(on ? 'room:online' : 'room:practice', { name, table: t.id, buyIn: Number(f.buy.value), guest: guestCred(), auth: S.auth, avatar: av === 'photo' ? 0 : av, photo: av === 'photo' ? LS.get('chandem:photo', '') : '' });
      f.querySelector('button').disabled = false;
      if (!res.ok) return;
      closeModal();
      S.code = res.code;
      S.session = { token: res.token, playerId: res.playerId };
      LS.set(sessKey(res.code), S.session);
      nav('/r/' + res.code);
      S.view = 'room';
      render();
    };
  });
}
// 하루 칩 한도 (친구 방 일반 게임 · 12/28): 오늘 남은 칩 한 줄 + 사장님 아이디만 '한도 정하기'
function chipCapHTML(c, extra = '') {
  const pct = Math.max(0, Math.min(100, (c.left / c.cap) * 100));
  return `<div class="cap-row"><span>오늘 남은 칩 한도 <b>${fmt(c.left)}</b> <small class="muted">/ ${fmt(c.cap)}</small></span>${extra}</div><div class="cap-bar"><i style="width:${pct}%"></i></div>`;
}
async function loadChipToday() {
  const box = document.getElementById('hl-chip-home');
  if (!box) return;
  const c = await hApi('/chip-today', null);
  if (!c.ok || !box.isConnected) return;
  box.innerHTML = chipCapHTML(c, c.owner ? '<button class="btn btn-sm btn-outline" id="chip-limit" type="button">한도 정하기</button>' : '<small class="muted">밤 12시에 다시 채워짐</small>');
  const b = box.querySelector('#chip-limit');
  if (b) b.onclick = () => openChipLimit(c);
}
function openChipLimit(c) {
  openModal('하루 칩 한도', `<form class="cap-box" id="cl-form">
    <label class="field"><span>모든 사람 한도 <small class="muted">(칩)</small></span><input class="input" type="number" inputmode="numeric" name="all" min="1000" value="${c.all}" required></label>
    <label class="field"><span>내 한도 <small class="muted">(비우면 모두와 같음)</small></span><input class="input" type="number" inputmode="numeric" name="mine" min="1000" value="${c.mine || ''}"></label>
    <p class="muted small">친구 방 일반 게임에서 하루에 잃을 수 있는 칩이에요. 가지고 나온 칩은 빼고 세고, 밤 12시에 다시 채워져요.</p>
    <button class="btn btn-gold btn-lg" type="submit">저장</button></form>`, (b) => {
    b.querySelector('#cl-form').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const r = await hApi('/chip-limit', { all: Number(fd.get('all')), mine: fd.get('mine') ? Number(fd.get('mine')) : null });
      if (!r.ok) { toast(r.message || '저장하지 못했어요'); return; }
      closeModal(); toast('하루 칩 한도를 바꿨어요', 'ok'); loadChipToday();
    };
  });
}
const WANT_MEMBERS = new URLSearchParams(location.search).has('members'); // 승인 알림으로 들어옴 (화면이 뜨면서 주소가 바뀌니 처음에 적어 둔다)
const WANT_REPLAY = new URLSearchParams(location.search).get('replay'); // 친구가 보낸 다시보기 링크
async function loadHoldemLobby() {
  loadRecRow('hl-won-home', 'hl-won');
  loadMyRooms('hl-myrooms', 'holdem');
  loadChipToday();
  const [r, rk] = await Promise.all([hApi('/me', { name: S.user ? S.user.nickname : LS.get('chandem:name', '') }), fetch('/api/holdem/rank', { cache: 'no-store' }).then((x) => x.json()).catch(() => null)]);
  if (S.view !== 'gamehome' || (S.game || 'holdem') !== 'holdem') return;
  const meBox = document.getElementById('hl-me'); const tb = document.getElementById('hl-tables'); const rb = document.getElementById('hl-rank-box');
  if (!r.ok) { if (meBox) meBox.innerHTML = `<p class="muted small">${esc(r.message || '불러오지 못했어요')}</p>`; return; }
  S.hl = r;
  paintMembersBtn();
  if (meBox) meBox.innerHTML = hlMeHTML(r.me);
  if (tb) tb.innerHTML = hlTablesHTML(r.tables, r.me);
  const qs = document.getElementById('hl-quick-sub'); const nOn = r.tables.reduce((n, t) => n + (canOnline(t) ? t.people : 0), 0);
  if (qs) qs.textContent = !r.mayOnline ? 'AI 상대 · 내 칩으로 바로' : nOn ? `지금 ${nOn}명이 앉아 있어요` : '빈자리는 AI가 채워요 · 내 칩';
  const tw = document.getElementById('hl-twallet');
  if (tw) tw.innerHTML = `<span class="chip-icon"></span><b>${fmt(r.me.wallet)}</b><small>내 칩</small>${r.me.canRefill ? `<button class="btn btn-sm btn-gold" id="hl-refill2" type="button">충전 ${r.me.refillsLeft}/3</button>` : ''}`;
  if (rb) rb.innerHTML = hlRankHTML(rk);
  const pd = document.getElementById('hl-podium'); if (pd) pd.innerHTML = hlPodiumHTML(rk, r.me);
  const pds = document.getElementById('pd-sub'); if (pds && rk && rk.ok && rk.season && rk.season.top && rk.season.top.length) { const [, mo] = rk.season.id.split('-'); pds.innerHTML = `${seasonDday(rk.season.endsAt)}${Number(mo)}월 시즌 · ${left(rk.season.endsAt - Date.now())} 남음`; }
  saveCosmetic(r.me.items); // 그림보다 먼저 — 무료 체험이 끝났으면 캐릭터부터 되돌리고 그림
  const mb = document.getElementById('hl-mebar'); if (mb) mb.innerHTML = hlMeBarHTML(r.me);
  const myr = document.getElementById('hl-myrank'); if (myr) myr.innerHTML = r.me.rank ? `<p class="pd-me">내 전체 순위 <b>${fmt(r.me.rank.rank)}위</b> · ${r.me.score}점</p>` : r.me.placement ? `<p class="pd-me">나는 <b>${r.me.placement}판</b> 더 치면 순위에 올라요</p>` : '';
  const cid = document.getElementById('ci-dot'); const ciTodo = !!(r.me.checkin && !r.me.checkin.done); if (cid) cid.hidden = !ciTodo;
  if (ciTodo && document.getElementById('hl-mebar') && !document.querySelector('#modal-root .modal')) { // 그날 처음 들어오면 출석 창 한 번
    const day = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    if (LS.get('chandem:ciAuto', '') !== day) { LS.set('chandem:ciAuto', day); setTimeout(() => { if (S.view === 'gamehome' && !document.querySelector('#modal-root .modal')) openCheckin(); }, 500); }
  }
  renderCheckin(r.me);
  renderDaily();
  const md = document.getElementById('mis-dot');
  if (md) { const n = (r.me.missions || []).filter((m) => m.prog >= m.goal && !m.claimed).length; md.hidden = !n; md.textContent = n; }
  renderCosCard(r.me);
  renderXmasShop(r.me);
  document.querySelectorAll('[data-hl]').forEach((b) => { b.onclick = () => openLife(b.dataset.hl); });
  bindRankTabs(rk);
  // 친구 승인 알림을 눌러 들어왔으면 바로 열기 (사장님만)
  if (!S.membersOpened && r.waiting !== undefined && WANT_MEMBERS) { S.membersOpened = true; openMembers(); }
  // 다시보기 링크로 들어왔으면 바로 열기
  if (WANT_REPLAY && !S.replayOpened) { S.replayOpened = true; openReplay(WANT_REPLAY); }
  document.querySelectorAll('#hl-refill, #hl-refill2').forEach((rf) => { rf.onclick = async () => { rf.disabled = true; const x = await hApi('/refill'); if (x.ok) { toast(`기본금으로 충전했어요 (+${fmt(x.me.added)})`, 'ok'); sound.play('collect'); } else toast(x.message, 'error'); loadHoldemLobby(); }; });
  const an = document.getElementById('hl-ana');
  if (an) an.onclick = () => openAnalysis(r.me);
  const lg = document.getElementById('hl-login');
  if (lg) lg.onclick = (e) => { e.preventDefault(); openLogin(); };
  document.querySelectorAll('[data-table]').forEach((b) => { b.onclick = () => enterTable(r.tables.find((t) => t.id === b.dataset.table), r.me); });
}
// ── 홀덤 앱 새 아이콘(판다 포커, 12/08 밤) — 예전에 설치한 폰에 '다시 설치' 안내를 한 번 ──
// 홈 화면 아이콘은 설치할 때 그림으로 남아서 앱을 다시 깔아야 바뀐다 (데스크톱 크롬은 스스로 물어봐서 폰만).
// 안드로이드는 앱을 지워도 크롬에 로그인·칩이 남는다(같은 저장소) → 지우고 크롬에서 다시 설치.
// 아이폰은 홈 화면 앱마다 저장소가 따로라 지우면 로그인·'이 기기 계정'·손님 칩도 같이 지워진다
//  → 새 아이콘을 먼저 만들어 로그인한 뒤 예전 것을 지우게, 비밀번호 없는 계정·손님은 먼저 비밀번호·가입부터.
const ICON_V2_AT = Date.UTC(2026, 11, 8, 11, 0); // 12/08 20:00(한국 시간) 뒤에 설치했으면 이미 새 아이콘
const ICON_FLAG = 'chandem:iconNotice2';
// 확인용: 주소에 ?iconNotice(=ios · =android)를 붙이면 브라우저에서도 띄워 본다
const ICON_TEST = (() => { const m = location.search.match(/[?&]iconNotice(?:=(ios|android))?\b/); return m ? (m[1] || (IS_IOS ? 'ios' : 'android')) : ''; })();
function iconNoticeWanted() {
  if (ICON_TEST) return !S.iconNoticeShown;
  if (!HOLDEM_APP || !isStandalone() || !(IS_ANDROID || IS_IOS) || LS.get(ICON_FLAG, 0)) return false;
  if (Number(LS.get('chandem:installed:holdem', 0)) >= ICON_V2_AT) { LS.set(ICON_FLAG, 'new'); return false; }
  return true;
}
// 로딩 화면·다른 창이 다 닫히고 1.4초쯤 조용할 때 띄운다 (방에 들어가 있으면 로비로 올 때까지 기다림, 못 띄우면 다음 로비 때)
function maybeIconNotice(maxTries = 170) { // 0.7초마다 살핌 — 170번 ≈ 2분
  if (S.iconNoticeAsked || !iconNoticeWanted()) return;
  S.iconNoticeAsked = true;
  let calm = 0;
  let tries = 0;
  const tick = () => {
    if (!iconNoticeWanted()) { S.iconNoticeAsked = false; return; }
    const free = S.view === 'gamehome' && !document.hidden && !document.documentElement.classList.contains('splashing') && !document.querySelector('#modal-root .modal, .share-pick');
    calm = free ? calm + 1 : 0;
    if (calm >= 2) { S.iconNoticeAsked = false; openIconNotice(); return; }
    if (++tries < maxTries) setTimeout(tick, 700); else S.iconNoticeAsked = false;
  };
  setTimeout(tick, 700);
}
// 비밀번호 정하기·가입하러 갔다가 그 창(이어서 뜨는 복구 코드 창까지)을 다 닫으면 이 안내를 다시 띄운다 (10분 넘으면 다음 로비 때)
function iconNoticeDetour(open) {
  LS.del(ICON_FLAG);
  S.iconNoticeShown = false;
  open();
  maybeIconNotice(860);
}
function openIconNotice() {
  S.iconNoticeShown = true;
  LS.set(ICON_FLAG, Date.now());
  const ios = ICON_TEST ? ICON_TEST === 'ios' : IS_IOS;
  const u = S.user;
  const dev = LS.get('gw:device', null);
  const isDev = !!(S.auth && dev && dev.username && dev.password && (!u || dev.username === u.username)); // 가입 없이 '이 기기로 바로 시작'한 계정
  const idB = u ? `<b class="mono">${esc(u.username)}</b>` : ''; // 아이디 바로 뒤엔 조사를 붙이지 않음 (영어·숫자라 '와/과'가 틀릴 수 있어서)
  let acct = '';
  if (isDev) {
    acct = `<div class="icn-warn"><p>${ios ? '<b>아이폰은 앱을 지우면 로그인도 같이 지워져요.</b> ' : ''}지금 계정${u ? `(아이디 ${idB})` : ''}은 비밀번호 없이 만든 <b>'이 기기 계정'</b>이에요. ${ios ? '<b>먼저 비밀번호를 정해야</b> 새 아이콘에서 다시 로그인할 수 있어요.' : '보통은 다시 깔아도 그대로지만, 혹시 몰라 비밀번호를 정해 두면 안전해요.'}</p>
      <button class="btn btn-gold" id="icn-pw" type="button">비밀번호 정하기</button></div>`;
  } else if (ios && S.auth) {
    acct = `<p class="icn-acct">새 아이콘으로 열면 <b>로그인이 풀려 있어요.</b> 내 아이디${u ? `(${idB})` : ''}와 비밀번호로 다시 로그인하면 칩·기록은 그대로예요.</p>`;
  } else if (ios) {
    acct = `<div class="icn-warn"><p>로그인하지 않고 쌓은 칩·기록은 <b>이 앱 안에만 있어서</b> 앱을 지우면 없어져요. 지우기 전에 <b>아이디·비밀번호로 가입</b>(또는 로그인)하면 계정으로 옮겨져요.</p>
      <div class="row"><button class="btn btn-gold grow" id="icn-signup" type="button">아이디로 가입</button><button class="btn btn-outline grow" id="icn-login" type="button">로그인</button></div></div>`;
  }
  // 다시 깔 땐 안드로이드도 늘 크롬으로 (삼성 인터넷으로 깔면 다크 모드가 카드 색까지 바꿔서 · 12/10)
  const br = '크롬';
  const was = IS_SAMSUNG && !ios ? '삼성 인터넷' : '크롬'; // 손님 칩이 남아 있는 곳
  const steps = ios
    ? `<ol><li>아래 <b>「주소 복사」</b> → <b>사파리</b> 주소창에 붙여 넣어 열어요 <small class="muted">chandem.onrender.com/holdem</small></li>
      <li>사파리 <b>공유</b> 버튼(네모에 위쪽 화살표) → <b>「홈 화면에 추가」</b> → <b>「추가」</b> <small class="muted">iOS 26은 주소창 옆 ⋯ → 공유 · 「웹 앱으로 열기」는 켠 채로</small></li>
      <li>새로 생긴 아이콘(이 그림)으로 열고 <b>로그인</b>해요</li>
      <li>로그인된 걸 확인한 뒤 <b>예전 아이콘</b>을 길게 눌러 <b>「북마크 삭제」</b>(또는 「앱 제거」) → <b>삭제</b></li></ol>`
    : `<ol><li>아래 <b>「주소 복사」</b>를 먼저 눌러 두세요</li>
      <li>홈 화면의 찬덤 홀덤 아이콘을 길게 눌러 <b>앱 삭제</b>(「삭제」·「제거」) <small class="muted">「홈 화면에서 삭제」처럼 아이콘만 빼면 안 돼요 · 메뉴가 헷갈리면 설정 → 애플리케이션 → 찬덤 홀덤 → 삭제</small></li>
      <li><b>${br}</b>을 열고 주소창에 붙여 넣어요 <small class="muted">chandem.onrender.com/holdem</small></li>
      <li>화면 아래 <b>「찬덤 홀덤 앱 설치」</b>의 <b>「설치」</b>를 눌러요 <small class="muted">안 되면 크롬 ⋮ → 「설치 및 바로가기 만들기」 → 「설치」 → 한 번 더 「설치」</small></li></ol>
      <p class="muted tiny">크롬 창에 <b>「앱이 이미 설치되어 있습니다」</b>가 뜨면 폰에 찬덤 홀덤 앱이 아직 남았거나 <b>찬이의 게임월드</b> 앱이 있어서예요 → 설정 → 애플리케이션에서 그 앱을 지우고, 홀덤을 먼저 깐 다음 게임월드를 다시 깔아요</p>
      <p class="muted tiny">${S.auth ? '칩·기록은 계정에 있어서 그대로예요. 보통 로그인도 그대로고, 풀려 있으면 아이디로 다시 로그인하면 돼요.' : (was === br ? `로그인 안 한 손님 칩은 이 폰 ${br}에 남아서 보통 그대로예요. 걱정되면 지우기 전에 아이디로 가입해 두세요 (칩이 계정으로 옮겨져요).` : `로그인 안 한 손님 칩은 <b>${was}</b> 안에만 있어서 크롬으로 깔면 안 보여요. <b>지우기 전에 아이디로 가입</b>해 두세요 (칩이 계정으로 옮겨져요).`)}</p>`;
  openModal('홀덤 아이콘이 바뀌었어요', `<div class="icn">
    <div class="icn-top"><img src="/img/holdem-icon-192.png?v=2" alt="새 찬덤 홀덤 아이콘" width="72" height="72">
      <p><b>찬덤 홀덤 아이콘이 이 그림으로 바뀌었어요!</b> 홈 화면 아이콘이 아직 <b>예전 그림</b>이면 앱을 한 번 다시 설치해 주세요. 이미 이 그림이면 그대로 두면 돼요.</p></div>
    ${acct}
    <div class="hih-way"><b class="hih-tag">다시 설치하는 법</b>${steps}</div>
    <div class="row"><button class="btn btn-outline grow" id="icn-copy" type="button">주소 복사</button><button class="btn btn-gold grow" data-close type="button">알겠어요</button></div></div>`, (b) => {
    b.querySelector('#icn-copy').onclick = ios ? copySiteLink : copyHoldemLink;
    const pw = b.querySelector('#icn-pw'); if (pw) pw.onclick = () => iconNoticeDetour(() => P.openAccount());
    const su = b.querySelector('#icn-signup'); if (su) su.onclick = () => iconNoticeDetour(() => openLogin('signup'));
    const li = b.querySelector('#icn-login'); if (li) li.onclick = () => iconNoticeDetour(() => openLogin('login'));
  });
}
// 앱 설치 권하기: 홀덤 로비를 설치 안 한 브라우저로 열면 하루 한 번
function maybeInstallPrompt() {
  if (maybeColorHelp()) return;
  if (ICON_TEST || (isStandalone() && HOLDEM_APP)) { maybeIconNotice(); return; } // 홀덤 앱 안: 설치 권하기 대신 (예전에 깐 폰에) 새 아이콘 안내 한 번
  if (IS_KAKAO || IS_PC || S.installAsked) return;
  const inGw = isStandalone() && !HOLDEM_APP; // 찬이의 게임월드 앱 안: 홀덤 앱을 따로 깔 수 있게
  const day = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  if (LS.get('chandem:installAsk', '') === day) return;
  S.installAsked = true;
  setTimeout(() => {
    if (S.view !== 'gamehome' || document.querySelector('#modal-root .modal')) return;
    LS.set('chandem:installAsk', day);
    openModal('찬덤 홀덤 앱 설치', `<div class="inst-ask"><img src="/img/holdem-icon-192.png?v=2" alt="" width="72" height="72">
      <p>${inGw ? '바탕화면에 <b>홀덤만 바로 여는 「찬덤 홀덤」 아이콘</b>을 하나 더 만들 수 있어요.' : '<b>홈 화면에 앱으로 설치</b>하면 주소창 없이 전체 화면으로, 링크 없이 바로 열려요. 설치는 몇 초면 끝나요.'}</p>
      <button class="btn btn-gold btn-lg" id="ia-go">지금 설치하기</button><button class="btn btn-ghost" id="ia-no">다음에</button></div>`, (b) => {
      b.querySelector('#ia-go').onclick = () => { closeModal(); if (inGw || !HOLDEM_APP) installHoldemApp(); else installApp(); };
      b.querySelector('#ia-no').onclick = () => closeModal();
    });
  }, 1800);
}
/** 홀덤 첫 화면 갈래 — fr: 친구랑 (방 만들기 · 친구 순위) · ai: 혼자 연습 (AI 상대 · 내 칩 · 티어 순위)
 *  사장님 12/09 밤: 친구들과 하는 것과 AI 연습이 섞여 있어 순위도 돈도 헷갈린다 → 위쪽 스위치로 화면을 통째로 나눈다 
 *  12/29 사장님: 온라인이 메인 — 스위치 왼쪽도, 처음 열리는 화면도 온라인 (고른 화면은 폰에 기억 · 모두 한 번 온라인부터 보이게 저장 이름을 새로 씀) */
function hlMode() { return LS.get('chandem:hlMode2', 'ai') === 'fr' ? 'fr' : 'ai'; }
function hlModeSwHTML() {
  const m = hlMode();
  const b = (k, ic, t, sub) => `<button type="button" role="tab" data-mode="${k}" class="${m === k ? 'on' : ''}" aria-selected="${m === k}">${IC(ic)}<span><b>${t}</b><small>${sub}</small></span></button>`;
  return `<div class="hl-mode" role="tablist" aria-label="온라인 · 친구랑">${b('ai', 'cards', '온라인', '바로 앉기 · 내 칩')}${b('fr', 'friends', '친구랑', '방 만들기 · 친구 부르기')}</div>`;
}
function renderHoldemLobby() {
  // 탭 4개 (홈 · 테이블 · 순위 · 내 정보) + 위쪽 「친구랑 | 혼자 연습」 스위치 (12/09 밤) — 갈래마다 보이는 칸이 다르다 (data-only="fr" · "ai")
  // 친구랑: 방 만들기(큰 버튼) → 코드로 참가 · 지난 게임 → 지금 열린 친구 방 → 오늘 한도·기록 → 친구 순위 · 테이블 탭 없음
  // 혼자 연습: 바로 한 판(큰 버튼) → 테이블 고르기 · 토너먼트 연습 → 아이콘 줄(출석 · 미션 · 정기전 …) → 티어 순위
  const mode = hlMode();
  let tab = ['home', 'tables', 'rank', 'me'].includes(S.hlTab) ? S.hlTab : 'home';
  if (mode === 'fr' && tab === 'tables') tab = 'home';
  S.hlTab = tab;
  $app.innerHTML = `
  <main class="home game-home hl-lobby hl-v2 mode-${mode}">
    <div class="top-bar">${HOLDEM_APP ? `${hubAcctHTML()}` : '<button class="btn btn-sm btn-outline" id="to-hub">‹ 게임 선택</button>'}${SHARE_BTN}<i class="xmas-lights" aria-hidden="true"></i></div>
    <div class="hl-pane ${tab === 'home' ? 'on' : ''}" data-pane="home">
      <div class="hl-head"><h1 class="hl-logo"><img src="${GAME_LOGO.holdem}" alt="찬덤 홀덤" draggable="false"></h1>
        <button class="hl-mebar" id="hl-mebar" type="button" data-go-tab="me"><span class="muted small">불러오는 중…</span></button></div>
      ${hlModeSwHTML()}
      <div id="hl-myrooms"></div>
      ${coachAdHTML()}
      <div class="hl-play" data-only="fr">
        <button class="hl-quick hl-create" id="go-create" type="button"><span>${IC('chip')}</span><b>방 만들기</b><small>친구 부르기 · 일반 / 토너먼트</small></button>
        <div class="hl-play2">
          <button class="hf-btn hf-code" id="go-code" type="button"><span>${IC('key')}</span><b>코드로 참가</b><small>받은 방 코드</small></button>
          <button class="hf-btn hf-solo" data-records="friends" type="button"><span>${IC('medal')}</span><b>지난 게임</b><small>칩 결과표 · 순위</small></button>
        </div>
      </div>
      <div class="hl-play" data-only="ai">
        <button class="hl-quick" id="hl-quick" type="button"><span>${IC('cards')}</span><b>바로 한 판</b><small id="hl-quick-sub">사람 있는 테이블부터 · 내 칩</small></button>
        <div class="hl-play2">
          <button class="hf-btn hf-code" data-go-tab="tables" type="button"><span>${IC('chip')}</span><b>테이블 고르기</b><small>판돈 · 인원 골라서</small></button>
          <button class="hf-btn hf-solo" data-practice type="button"><span>${IC('medal')}</span><b>토너먼트 연습</b><small>혼자 · AI 상대</small></button>
        </div>
      </div>
      <div id="hl-cos"></div>
      <div id="hl-members"></div>
      <div id="hl-chip-home" class="chip-today" data-only="fr"></div>
      <div id="hl-xshop"></div>
      <div class="live-rooms hf-live" id="live-rooms" data-only="fr"><div class="hf-live-head"><b>지금 열린 친구 방</b><i class="live-dot"></i></div><div class="lr-list"><p class="muted small">불러오는 중…</p></div></div>
      <div id="hl-won-home" class="hl-won-home" data-mini data-only="fr"></div>
      <section class="panel hl-podium-box hl-fr-home" data-only="fr" data-go-tab="rank"><div class="pd-head"><b>${IC('handshake', 'ic-in')}친구 순위</b><small>방 만들기 · 승률</small><span class="pd-more">전체 ›</span></div><div id="hl-fr-mini"><p class="muted small">불러오는 중…</p></div></section>
      <div class="hl-icons hl-icons6" data-only="ai">
        <button class="hl-ico" data-hlx="checkin" type="button">${IC('calendar')}출석<i class="dot" id="ci-dot" hidden>!</i></button>
        <button class="hl-ico" data-hl="missions" type="button">${IC('target')}미션<i class="dot" id="mis-dot" hidden></i></button>
        <button class="hl-ico" data-hlx="daily" type="button">${IC('medal')}정기전</button>
        <button class="hl-ico" data-hl="shop" type="button">${IC('bag')}꾸미기</button>
        <button class="hl-ico" data-hl="replays" type="button">${IC('clapper')}명장면</button>
        <button class="hl-ico" data-hl="invite" type="button">${IC('handshake')}초대</button>
      </div>
      <section class="panel hl-podium-box" data-only="ai" data-go-tab="rank"><div class="pd-head"><b>${IC('trophy', 'ic-in')}티어 순위</b><small id="pd-sub">온라인 실력 점수</small><span class="pd-more">전체 ›</span></div><div id="hl-podium"><p class="muted small">불러오는 중…</p></div></section>
      <p class="hl-tip1">${IC('bulb', 'ic-in')}<span>${esc(todayTip())}</span></p>
    </div>
    <div class="hl-pane ${tab === 'tables' ? 'on' : ''}" data-pane="tables">
      <section class="panel"><div class="sec-head"><h2 class="sec-title">테이블</h2></div><div class="hl-wallet hl-twallet" id="hl-twallet"><span class="chip-icon"></span><b>-</b><small>내 칩</small></div><p class="muted small hl-tsub">내 칩으로 쳐요 · 빈자리는 AI가 채워요</p><div class="hl-tables" id="hl-tables"><p class="muted small">불러오는 중…</p></div></section>
      <section class="panel"><div class="sec-head"><h2 class="sec-title">빈자리를 채우는 AI</h2><small class="muted">옆으로 밀어 보기</small></div>${residentsHTML()}</section>
      <button class="btn btn-outline hl-wide" data-practice type="button">${IC('medal', 'ic-in')}토너먼트 연습 (혼자)</button>
    </div>
    <div class="hl-pane ${tab === 'rank' ? 'on' : ''}" data-pane="rank">
      ${hlModeSwHTML()}
      <section class="panel hl-rank-top hl-fr-top" data-only="fr"><div class="sec-head"><h2 class="sec-title">${IC('handshake', 'ic-in')}친구 순위</h2><small class="muted">방 만들기 · 승률</small></div><div id="hl-fr-box"><p class="muted small">불러오는 중…</p></div></section>
      <section class="panel hl-rank-top" data-only="ai"><div class="sec-head"><h2 class="sec-title">${IC('trophy', 'ic-in')}티어 순위</h2><small class="muted">온라인 테이블 실력 점수</small></div><div id="hl-myrank"></div><div id="hl-rank-box" class="hl-rank-box open"><p class="muted small">불러오는 중…</p></div></section>
      <p class="muted tiny hl-mode-note" data-only="fr">티어 · 시즌 순위는 위 「온라인」을 누르면 보여요 (친구 방 판은 안 들어가요)</p>
      <p class="muted tiny hl-mode-note" data-only="ai">친구들과 한 게임의 순위 · 승률은 위 「친구랑」을 누르면 보여요</p>
    </div>
    <div class="hl-pane ${tab === 'me' ? 'on' : ''}" data-pane="me">
      ${hlModeSwHTML()}
      <section class="panel hl-me" id="hl-me">${hlMeHTML(null)}</section>
      <div id="hl-fr-me" data-only="fr"></div>
      <div id="hl-won" data-only="fr"></div>
      <div class="hl-icons hl-icons4">
        <button class="hl-ico" data-hl="ach" data-only="ai" type="button">${IC('ribbon')}업적</button>
        <button class="hl-ico" data-hl="missions" data-only="ai" type="button">${IC('target')}미션</button>
        <button class="hl-ico" data-hl="replays" type="button">${IC('clapper')}명장면</button>
        <button class="hl-ico" data-hl="shop" type="button">${IC('bag')}꾸미기</button>
      </div>
      <div class="hl-more"><button class="btn btn-ghost hl-set" id="hl-sound" type="button">${TI.setgear}설정 <small>소리 · 목소리 · 배경음악 · 화면</small></button><button class="btn btn-ghost" data-learn="tut" type="button">처음이에요</button><button class="btn btn-ghost" data-learn="gloss" type="button">홀덤 용어집</button><button class="btn btn-ghost" data-av-edit type="button">캐릭터·사진</button><button class="btn btn-ghost" id="go-rules">게임 방법</button><button class="btn btn-ghost" id="go-chart">족보표</button><button class="btn btn-ghost" data-hl="invite" type="button">친구 초대</button></div>
      <p class="fine">칩은 현금 가치가 없는 친목용 점수예요. 입금·출금·환전 기능은 없어요.</p>
    </div>
  </main>
  <nav class="hl-tabs mode-${mode}" id="hl-tabs">
    ${[['home', 'house', '홈'], ['tables', 'cards', '테이블'], ['rank', 'trophy', '순위'], ['me', 'crown', '내 정보']].map(([k, ic, t]) => `<button type="button" data-tab="${k}" class="${tab === k ? 'on' : ''}"${k === 'tables' ? ' data-only="ai"' : ''}>${IC(ic)}<span>${t}</span></button>`).join('')}
  </nav>`;
  bindCommon();
  const goTab = (k) => {
    S.hlTab = k;
    $app.querySelectorAll('.hl-pane').forEach((p) => p.classList.toggle('on', p.dataset.pane === k));
    $app.querySelectorAll('#hl-tabs [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === k));
    window.scrollTo(0, 0); const m = $app.querySelector('main'); if (m) m.scrollTop = 0;
    sound.play('tap');
    if (k === 'rank') loadFriendRank();
  };
  // 「친구랑 | 혼자 연습」 바꾸기: 화면 세 곳(홈 · 순위 · 내 정보)의 스위치가 같이 움직인다 · 친구랑엔 테이블 탭이 없어 홈으로
  const setMode = (m) => {
    if (m !== 'ai') m = 'fr';
    if (m === hlMode()) return;
    LS.set('chandem:hlMode2', m);
    [$app.querySelector('main.hl-v2'), $app.querySelector('#hl-tabs')].forEach((x) => { if (x) { x.classList.toggle('mode-fr', m === 'fr'); x.classList.toggle('mode-ai', m === 'ai'); } });
    $app.querySelectorAll('.hl-mode [data-mode]').forEach((b) => { const on = b.dataset.mode === m; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
    if (m === 'fr' && S.hlTab === 'tables') goTab('home'); else sound.play('tap');
    if (m === 'fr') loadFriendRank();
  };
  $app.querySelectorAll('.hl-mode [data-mode]').forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });
  $app.querySelectorAll('#hl-tabs [data-tab]').forEach((b) => { b.onclick = () => goTab(b.dataset.tab); });
  $app.querySelectorAll('[data-go-tab]').forEach((b) => { b.onclick = (e) => { if (e.target.closest('[data-av-edit],[data-hl-login],[data-records]')) return; goTab(b.dataset.goTab); }; });
  $app.querySelectorAll('[data-hlx]').forEach((b) => { b.onclick = () => (b.dataset.hlx === 'checkin' ? openCheckin() : openDaily()); });
  $app.querySelectorAll('[data-practice]').forEach((b) => { b.onclick = () => { if (b.closest('#coach-ad')) LS.set('chandem:coachAd', 1); nav('/'); S.view = 'practice'; render(); }; });
  const adx = $app.querySelector('#coach-ad-x'); if (adx) adx.onclick = () => { LS.set('chandem:coachAd', 1); $app.querySelector('#coach-ad').remove(); };
  startRoomList('holdem');
  loadHoldemLobby();
  const fc = frCache(); if (fc) renderFriendBits(fc); // 지난번에 불러온 친구 순위를 먼저 보여 주고 새로 불러옴
  loadFriendRank();
  rotateTip();
  if (!LS.get('chandem:hlTut', 0)) { // 처음 온 사람: 튜토리얼 한 번
    if (!LS.get(ICON_FLAG, 0)) LS.set(ICON_FLAG, 'new'); // 새로 설치한 앱이면 아이콘도 이미 새 그림 → 아이콘 안내는 건너뜀
    setTimeout(() => { if (S.view === 'gamehome' && !document.querySelector('#modal-root .modal')) openHoldemTutorial(); }, 700);
  } else maybeInstallPrompt();
  const hub = $app.querySelector('#to-hub');
  if (hub) hub.onclick = () => { S.view = 'home'; nav('/'); render(); };
  const ab = $app.querySelector('#acct-btn');
  if (ab) ab.onclick = () => (S.user ? openProfile() : openLogin());
  $app.querySelector('#go-create').onclick = () => { nav('/'); S.view = 'create'; render(); };
  $app.querySelector('#go-rules').onclick = () => openModal('찬덤 홀덤 게임 방법', `<div class="rules">${GAME_RULES.holdem}</div>`);
  $app.querySelector('#go-chart').onclick = () => openModal('족보표', handChartHTML(), null, { wide: true });
  $app.querySelector('#hl-sound').onclick = openSoundModal;
  $app.querySelector('#go-code').onclick = () => openModal('방 코드로 참가', `<form class="form" id="code-form"><p class="muted small">친구가 보낸 방 코드(6자리)를 넣어 주세요</p>
    <input class="input code-in" name="c" maxlength="8" autocomplete="off" autocapitalize="characters" placeholder="예: AB12CD" required>
    <button class="btn btn-gold btn-lg">참가하기</button></form>`, (b) => {
    const f = b.querySelector('#code-form'); f.c.focus();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const c = String(f.c.value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (c.length < 4) { toast('방 코드를 확인해 주세요', 'error'); return; }
      const r = await (await fetch('/api/room/' + c)).json().catch(() => ({ ok: false }));
      if (!r.ok) { toast(r.message || '방을 찾을 수 없어요', 'error'); return; }
      closeModal(); nav('/r/' + c); boot();
    };
  });
  $app.querySelector('#hl-quick').onclick = () => {
    const r = S.hl;
    if (!r || !r.ok) return;
    const me = r.me;
    // 사람이 앉아 있는 온라인 테이블부터
    const live = r.tables.filter((t) => canOnline(t) && t.people && t.buy[0] <= me.wallet).sort((a, b) => b.people - a.people)[0];
    if (live) { enterTable(live, me); return; }
    const ok = r.tables.filter((t) => canOnline(t) && t.buy[0] <= me.wallet * 0.5).sort((a, b) => b.bb - a.bb)[0] || r.tables.filter((t) => t.seats > 2 && t.buy[0] <= me.wallet * 0.5).sort((a, b) => b.bb - a.bb)[0] || r.tables.find((t) => t.buy[0] <= me.wallet);
    if (!ok) { toast(me.canRefill ? '칩이 모자라요 · 내 정보에서 충전을 눌러 주세요' : '오늘 충전을 다 썼어요 · 친구 방에서 놀아 보세요', 'error'); return; }
    enterTable(ok, me);
  };
}
// ── 홀덤 용어집 (내 정보 탭 · 게임 메뉴 · 팁 줄에서) ──
const HOLDEM_GLOSSARY = [
  ['자리 · 블라인드', [
    ['딜러 버튼 (D)', '이번 판의 딜러 자리 표시. 판마다 왼쪽으로 한 칸씩 옮겨 가요. 플랍부터는 가장 늦게 행동해서 제일 유리해요.'],
    ['스몰 블라인드 (SB)', '딜러 왼쪽 자리. 카드 받기 전에 빅 블라인드의 절반을 미리 내요.'],
    ['빅 블라인드 (BB)', '스몰 블라인드 왼쪽 자리. 정해진 기본 금액을 미리 내요. 판의 기본 단위예요.'],
    ['앤티', '블라인드와 따로 모두(또는 BB 자리)가 조금씩 내는 돈. 팟이 커져요.'],
    ['27 바운티', '방장이 켠 방에서만. 홀덤에서 제일 안 좋은 패인 2와 7로 이기면(무늬는 상관없어요) 그 판에 카드를 받은 모두에게서 5BB씩 받아요. 모두 폴드해서 이겼을 땐 두 장을 다 보여 줘야 받아요. 팟을 나누면 없어요.'],
    ['포지션', '행동하는 순서. 늦게 행동할수록(딜러 쪽) 상대를 보고 정할 수 있어 유리해요.'],
    ['UTG', '프리플랍에서 가장 먼저 행동하는 자리 (빅 블라인드 왼쪽).'],
  ]],
  ['진행 순서', [
    ['홀 카드', '나만 보는 내 카드 2장.'],
    ['프리플랍', '바닥 카드가 깔리기 전, 내 카드 2장만 보고 하는 첫 베팅.'],
    ['플랍', '바닥에 처음 깔리는 카드 3장.'],
    ['턴', '네 번째 바닥 카드.'],
    ['리버', '다섯 번째(마지막) 바닥 카드.'],
    ['보드 · 커뮤니티 카드', '모두가 같이 쓰는 바닥 카드 5장.'],
    ['쇼다운', '마지막 베팅이 끝나고 남은 사람들이 패를 보여 승부하는 것.'],
    ['팟', '이번 판에 모인 칩 전체. 이긴 사람이 가져가요.'],
    ['사이드 팟', '누가 올인했을 때, 그 사람이 낼 수 없는 만큼 따로 모인 팟.'],
  ]],
  ['행동', [
    ['체크', '아무도 안 걸었을 때 돈을 안 내고 넘기기.'],
    ['벳', '이번 라운드에서 처음으로 칩을 거는 것.'],
    ['콜', '앞사람이 건 만큼 똑같이 내고 따라가기.'],
    ['레이즈', '앞사람이 건 것보다 더 올려서 걸기.'],
    ['리레이즈 · 3벳', '레이즈에 다시 레이즈하는 것.'],
    ['폴드', '이번 판을 포기하고 카드 버리기. 이미 낸 칩은 돌려받지 못해요.'],
    ['올인', '가진 칩을 전부 거는 것.'],
    ['림프', '프리플랍에서 레이즈 없이 빅 블라인드만큼만 콜하고 들어가기.'],
    ['C벳', '프리플랍에 레이즈한 사람이 플랍에서 또 거는 것 (컨티뉴에이션 벳).'],
    ['블러프', '약한 패로 강한 척 크게 걸어 상대를 접게 만드는 것.'],
    ['머크', '쇼다운에서 진 패를 보여 주지 않고 덮는 것.'],
  ]],
  ['패 · 족보', [
    ['포켓 페어', '내 카드 2장이 같은 숫자 (예: 7-7).'],
    ['수딧', '내 카드 2장이 같은 무늬. 다르면 오프수트.'],
    ['킥커', '같은 족보끼리 비교할 때 승부를 가르는 남은 높은 카드.'],
    ['탑 페어', '바닥에서 가장 높은 카드와 내 카드가 페어가 된 것.'],
    ['오버 페어', '바닥의 어떤 카드보다 높은 포켓 페어.'],
    ['셋 · 트립스', '같은 숫자 3장(트리플). 포켓 페어 + 바닥 1장이면 셋, 바닥 2장 + 내 1장이면 트립스.'],
    ['너츠', '지금 바닥에서 나올 수 있는 가장 강한 패.'],
    ['찹 · 스플릿', '같은 족보로 비겨서 팟을 나눠 가지는 것.'],
  ]],
  ['확률 · 전략', [
    ['드로우', '한 장만 더 오면 완성되는 패 (예: 같은 무늬 4장 = 플러시 드로우).'],
    ['아웃츠', '내 패를 이기게 만들어 줄 남은 카드 수.'],
    ['팟 오즈', '콜할 금액 대비 팟 크기. 승률이 팟 오즈보다 높으면 콜해도 손해가 아니에요.'],
    ['배드 빗', '거의 이긴 판을 마지막 카드 때문에 지는 것.'],
    ['틸트', '큰 판을 진 뒤 흔들려서 막 치는 상태.'],
    ['바이인', '테이블에 앉을 때 가져가는 칩.'],
    ['리바이', '칩을 다 잃었을 때 다시 사서 들어오기.'],
  ]],
];
function openGlossary() {
  openModal('홀덤 용어집', `<div class="gloss">
    <input class="input gloss-q" type="search" placeholder="찾을 말 (예: 콜, 킥커)" aria-label="용어 찾기">
    ${HOLDEM_GLOSSARY.map(([g, list]) => `<section class="gloss-sec"><h3>${g}</h3><dl>${list.map(([t, d]) => `<div class="gloss-row"><dt>${t}</dt><dd>${d}</dd></div>`).join('')}</dl></section>`).join('')}
    <p class="muted small gloss-none" hidden>찾는 말이 없어요</p></div>`, (b) => {
    const q = b.querySelector('.gloss-q');
    q.oninput = () => {
      const v = q.value.trim().toLowerCase(); let any = false;
      b.querySelectorAll('.gloss-sec').forEach((sec) => { let n = 0; sec.querySelectorAll('.gloss-row').forEach((r) => { const on = !v || r.textContent.toLowerCase().includes(v); r.hidden = !on; if (on) n++; }); sec.hidden = !n; if (n) any = true; });
      b.querySelector('.gloss-none').hidden = any;
    };
  }, { wide: true });
}
// ── 처음 하는 사람 튜토리얼 (처음 홀덤에 들어오면 한 번 · 내 정보 탭에서 다시 보기) ──
function openHoldemTutorial(i = 0) {
  const C = (cs) => `<div class="tut-cards">${cs.map((c) => (c ? cardHTML(c, { size: 'sm' }) : '<span class="tut-blank"></span>')).join('')}</div>`;
  const steps = [
    ['홀덤이 뭐예요?', `<p>내 카드 <b>2장</b>과 모두가 같이 쓰는 바닥 카드 <b>5장</b>, 합쳐서 7장 중 <b>가장 좋은 5장</b>으로 족보를 겨뤄요.</p>
      <div class="tut-pair"><div><small>내 카드</small>${C(['As', 'Kd'])}</div><div><small>바닥 카드</small>${C(['Ah', '7c', 'Kc', '2s', '9d'])}</div></div>
      <p class="tut-ok">→ A 페어 + K 페어 = <b>투 페어</b></p>`],
    ['칩을 미리 내요 (블라인드)', `<p>판마다 <b>D(딜러)</b> 왼쪽 두 사람이 카드 받기 전에 칩을 미리 내요.</p>
      <ul class="tut-list"><li><span class="blind-tag">SB</span> 스몰 블라인드: 기본 금액의 절반</li><li><span class="blind-tag is-bb">BB</span> 빅 블라인드: 기본 금액</li></ul>
      <p class="muted small">그래서 팟에 처음부터 칩이 있어요. D는 판마다 한 칸씩 옮겨 가요.</p>`],
    ['4번 베팅해요', `<ol class="tut-list"><li><b>프리플랍</b> — 내 카드 2장만 보고${C(['Qs', 'Qh'])}</li>
      <li><b>플랍</b> — 바닥 3장이 깔린 뒤${C(['Qd', '8c', '3h', '', ''])}</li><li><b>턴</b> — 4번째 카드 뒤</li><li><b>리버</b> — 마지막 5번째 카드 뒤</li></ol>
      <p class="muted small">끝까지 남은 사람끼리 패를 보여 승부해요 (쇼다운).</p>`],
    ['내 차례에 할 수 있는 것', `<ul class="tut-list tut-acts"><li><b>체크</b> 아무도 안 걸었으면 그냥 넘기기</li><li><b>콜</b> 앞사람이 건 만큼 따라가기</li>
      <li><b>레이즈</b> 더 올려서 걸기 (½팟·팟 버튼이나 막대를 끌어서)</li><li><b>폴드</b> 이번 판 포기 (낸 칩은 못 돌려받아요)</li><li><b>올인</b> 가진 칩 전부</li></ul>
      <p class="muted small">모두 폴드하고 나만 남으면 패를 안 보여 줘도 이겨요!</p>`],
    ['족보 (강한 순서)', `<ol class="tut-rank"><li>로열 플러시 <small>같은 무늬 10-J-Q-K-A</small></li><li>스트레이트 플러시 <small>같은 무늬 연속 5장</small></li><li>포카드 <small>같은 숫자 4장</small></li>
      <li>풀하우스 <small>트리플 + 페어</small></li><li>플러시 <small>같은 무늬 5장</small></li><li>스트레이트 <small>연속 숫자 5장</small></li><li>트리플 <small>같은 숫자 3장</small></li>
      <li>투 페어</li><li>원 페어</li><li>하이 카드 <small>아무것도 없을 때 가장 높은 카드</small></li></ol>
      <p class="muted small">게임 중에도 메뉴 → <b>족보표</b>에서 볼 수 있어요.</p>`],
    ['들어갈까? 접을까?', `<p><b>초보 테이블</b>이나 <b>혼자 연습</b>에선 내 차례마다 <b>이길 확률</b>과 <b>추천</b>이 떠요.</p>
      <div class="tut-odds"><div class="act2-odds t-good"><span class="odds-pct">이길 확률 <b>약 64%</b></span><span class="odds-tip">좋아요 · 콜해요</span></div>
        <div class="act2-odds t-meh"><span class="odds-pct">이길 확률 <b>약 41%</b></span><span class="odds-tip">애매해요 · 싸니까 콜해 봐요</span></div>
        <div class="act2-odds t-bad"><span class="odds-pct">이길 확률 <b>약 18%</b></span><span class="odds-tip">약해요 · 폴드해요</span></div></div>
      <ul class="tut-list"><li><b class="tx-good">초록</b> 들어가요 · <b class="tx-meh">노랑</b> 애매해요 · <b class="tx-bad">빨강</b> 접어요</li>
        <li>상대가 많을수록 확률은 낮게 나와요. <b>숫자보다 색과 추천</b>을 먼저 보세요</li>
        <li>콜에 드는 돈이 클수록 더 센 패에만 초록이 떠요</li></ul>
      <p class="muted small"><b>친구랑</b> 칠 땐 안 떠요. 익숙해지면 메뉴 → <b>확률 끄기</b>나 <b>설정</b>에서 끄고 혼자 판단해 보세요.</p>`],
    ['이제 한 판 해 봐요!', `<p>맨 위 스위치로 <b>「온라인」</b>(바로 앉기 · 내 칩)과 <b>「친구랑」</b>(방 만들기 · 친구들과)을 바꿔요. 순위 · 돈 · 실력 분석도 따로 보여요.</p><p><b>「온라인」 → 바로 한 판</b>을 누르면 귀여운 상주 플레이어들과 바로 연습할 수 있어요. 잃어도 칩은 매일 충전돼요.</p>
      <ul class="tut-list"><li>처음엔 <b>좋은 패만</b> 들어가 보세요 (A·K·Q 같은 높은 카드, 페어)</li><li>모르는 말은 내 정보 → <b>홀덤 용어집</b></li><li>이 설명은 내 정보 → <b>처음이에요</b>에서 다시 볼 수 있어요</li></ul>`],
  ];
  const [t, body] = steps[i];
  openModal(`홀덤 배우기 ${i + 1}/${steps.length}`, `<div class="tut">
    <h3 class="tut-h">${t}</h3>${body}
    <div class="tut-dots">${steps.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div>
    <div class="tut-nav">${i ? '<button class="btn btn-ghost" id="tut-prev" type="button">이전</button>' : '<button class="btn btn-ghost" id="tut-skip" type="button">건너뛰기</button>'}
      <button class="btn btn-gold" id="tut-next" type="button">${i === steps.length - 1 ? '시작하기!' : '다음'}</button></div></div>`, (b) => {
    const done = () => { LS.set('chandem:hlTut', 1); closeModal(); };
    const pv = b.querySelector('#tut-prev'); if (pv) pv.onclick = () => openHoldemTutorial(i - 1);
    const sk = b.querySelector('#tut-skip'); if (sk) sk.onclick = done;
    b.querySelector('#tut-next').onclick = () => { if (i === steps.length - 1) { done(); const q = document.getElementById(hlMode() === 'fr' ? 'go-create' : 'hl-quick'); if (q) q.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 600, iterations: 2 }); } else openHoldemTutorial(i + 1); };
  }, { onClose: () => LS.set('chandem:hlTut', 1) });
}
document.addEventListener('click', (e) => { const l = e.target.closest('[data-learn]'); if (!l) return; if (l.dataset.learn === 'tut') openHoldemTutorial(); else openGlossary(); });
// 출석 · 정기 토너먼트: 홈 아이콘을 누르면 창으로 (출석은 그날 처음 들어올 때 한 번 저절로)
function openCheckin() { if (!S.hl || !S.hl.me) return; openModal('출석 보상', '<div class="hl-checkin" id="hl-checkin"></div>', () => renderCheckin(S.hl.me)); }
function openDaily() { openModal('정기 토너먼트', '<div class="hl-daily" id="hl-daily"><p class="muted small">불러오는 중…</p></div>', () => renderDaily()); }
// 홈 맨 위: 내 정보 한 줄 (누르면 내 정보 탭)
function hlMeBarHTML(me) {
  const name = hlMyName(me);
  return `<span class="mb-av" data-av-edit role="button" aria-label="닉네임 · 사진 바꾸기"><img class="hl-av" src="${myAvatarSrc()}" alt=""><i>✎</i></span><span class="mb-who"><b>${name}</b><span class="mb-ai" data-only="ai">${me.tier ? tierBadge(me.tier, 'sm') : `<small class="muted">배치까지 ${me.placement || 0}판</small>`}</span><span class="mb-fr" id="hl-mb-fr" data-only="fr">${hlMbFrHTML(frCache())}</span></span><span class="mb-chip" data-only="ai"><span class="chip-icon"></span>${fmt(me.wallet)}</span><i class="mb-go">›</i>`;
}
/** 위쪽 내 정보 줄의 「친구랑」 요약 — 친구 순위 몇 위 · 게임 승률 */
function hlMbFrHTML(d) {
  if (!d) return '<small class="muted">친구 순위…</small>';
  if (!d.ok) return '';
  if (!d.login) return '<small class="muted">로그인하면 친구 순위</small>';
  const rk = d.ranking || [];
  const i = rk.findIndex((r) => r.me);
  if (i < 0) return '<small class="muted">친구 게임 기록 없음</small>';
  const gr = rk[i].cash && rk[i].cash.gameRate;
  return `<small>친구 ${i + 1}위${gr != null ? ` · 승률 ${gr}%` : ''}</small>`;
}
// 홈 순위 시상대: 1~3등 크게 + 4·5등 한 줄 + 내 순위
function hlPodiumHTML(rk, me) {
  if (!rk || !rk.ok) return '<p class="muted small">순위를 불러오지 못했어요</p>';
  const ss = rk.season && rk.season.top && rk.season.top.length ? rk.season : null;
  const list = ss ? ss.top : rk.top || [];
  const mine = me && me.rank ? `<p class="pd-me">내 순위 <b>${fmt(me.rank.rank)}위</b>${me.score ? ` · ${me.score}점` : ''}</p>` : me && me.placement ? `<p class="pd-me">나는 <b>${me.placement}판</b> 더 치면 순위에 올라요</p>` : '';
  if (!list.length) return `<div class="pd-empty"><b>아직 순위에 오른 사람이 없어요</b><small>온라인 30판이면 첫 순위! 1등 자리가 비어 있어요</small></div>${mine}`;
  const slot = (x, n) => (x ? `<div class="pd pd${n}">${n === 1 ? `<span class="pd-crown">${IC('crown')}</span><i class="pd-spark s1"></i><i class="pd-spark s2"></i><i class="pd-spark s3"></i>` : ''}<span class="pd-name"><i class="pd-medal">${n}</i><b>${esc(x.name)}</b></span>${tierBadge(x.tier, 'sm')}<small>${x.score}점 · 승률 ${x.winRate}%</small><span class="pd-step">${n}</span></div>` : `<div class="pd pd${n} pd-none"><span class="pd-name"><i class="pd-medal">${n}</i><b>비어 있음</b></span><span class="pd-step">${n}</span></div>`);
  const rest = list.slice(3, 5).map((x) => `<span><i>${x.rank}</i>${esc(x.name)} <small>${x.score}점</small></span>`).join('');
  return `<div class="pd-row">${slot(list[1], 2)}${slot(list[0], 1)}${slot(list[2], 3)}</div>${rest ? `<p class="pd-rest">${rest}</p>` : ''}${mine}`;
}

// 방 안에서 로그인하면: 손님으로 앉은 이 자리를 계정에 묶는다 (지난 판은 소급 안 함, 다음 판부터 기록)
async function bindSeatToAccount(quiet = false) {
  if (!S.auth || !S.session || !S.state || S.view !== 'room') return;
  const meRow = S.state.players.find((p) => S.state.me && p.id === S.state.me.id);
  if (!meRow || meRow.member) return;
  const r = await new Promise((res) => socket.emit('room:bindAccount', { auth: S.auth }, res));
  if (r && r.ok && !quiet) toast(r.from === 'next' ? '로그인됐어요! 다음 판부터 전적·순위가 쌓여요' : '로그인됐어요! 이제부터 전적·순위가 쌓여요', 'ok');
  else if (r && !r.ok && r.message && !quiet) toast(r.message, 'error');
}
// ── 이 기기로 계속하기: 닉네임만 적으면 바로 계정 (아이디·비밀번호는 서버가 만들어 이 기기에 저장) ──
function openQuickAccount() {
  const name = (S.state && S.state.me && S.state.players.find((p) => p.id === S.state.me.id) || {}).name || LS.get('chandem:name', '');
  openModal('이 기기로 바로 시작', `
    <form class="form" id="quick-form">
      <p class="small">가입 없이 <b>이름과 닉네임</b>만 적으면 끝! 이 휴대폰에 계정이 저장되고, 오늘부터 <b>전적·순위</b>가 쌓여요.</p>
      <label class="field"><span>이름</span><input class="input" name="realName" minlength="2" maxlength="12" required placeholder="진짜 이름" autocomplete="name"><small class="muted small" style="word-break:keep-all">같이 게임한 친구와 운영자만 볼 수 있어요</small></label>
      <label class="field"><span>닉네임</span><input class="input" name="nickname" maxlength="11" required value="${esc(String(name).replace(/ \(\d+\)$/, ''))}" placeholder="게임에서 보일 이름" autocomplete="nickname"></label>
      <button class="btn btn-gold btn-lg">이 기기로 계속하기</button>
      <p class="muted tiny">다른 휴대폰에서도 쓰려면 나중에 설정 → 계정 관리에서 비밀번호만 정하면 돼요. 휴대폰을 바꾸거나 기록을 지우면 복구 코드가 필요해요 (처음 한 번 보여 줘요).</p>
    </form>`, (b) => {
    const f = b.querySelector('#quick-form');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const btn = f.querySelector('button'); btn.disabled = true;
      const fd = new FormData(f);
      const r = await siteApi('/device-account', { nickname: fd.get('nickname'), realName: fd.get('realName') });
      btn.disabled = false;
      if (!r.ok) { toast(r.message || '다시 해 주세요', 'error'); return; }
      LS.set('gw:device', { username: r.username, password: r.password });
      setAuth(r);
      toast(r.user.pending ? `${r.user.nickname}님, 반가워요! 친구 방은 운영자가 승인하면 열려요` : `${r.user.nickname}님, 반가워요! 이제 전적이 쌓여요`, 'ok');
      showRecoveryCode(r.code, { fresh: true });
      render();
    };
  });
}
// 이름 없이 가입한 예전 회원: 친구 방을 만들거나 들어갈 때 이름을 꼭 적는다 (12/31 — 첫 화면을 막던 창은 없앰)
function realFieldHTML() {
  return S.user && S.needName ? `<label class="field" style="word-break:keep-all"><span>이름 <small class="req">필수 · 처음 한 번만</small></span><input class="input" name="realName" minlength="2" maxlength="12" required placeholder="진짜 이름" autocomplete="name"><small class="muted small">같이 게임한 친구와 운영자만 볼 수 있어요. 저장하면 바꿀 수 없어요</small></label>` : '';
}
/** 이름 칸이 있으면 먼저 저장 · 저장됐거나 적을 필요가 없으면 true */
async function saveRealName(form) {
  const el = form.querySelector('[name=realName]');
  if (!el || !S.needName) return true;
  const btn = form.querySelector('[type=submit]'); if (btn) btn.disabled = true;
  const r = await siteApi('/account/realname', { realName: el.value }, S.auth);
  if (btn) btn.disabled = false;
  if (!r.ok) { toast(r.message || '다시 해 주세요', 'error'); el.focus(); return false; }
  S.needName = false;
  if (S.user) delete S.user.noName;
  el.closest('.field').remove();
  return true;
}
function acctBtnHTML() {
  if (S.info && S.info.accounts === false) return '<span></span>';
  if (!S.user) return '<button class="btn btn-sm btn-outline acct-btn" id="acct-btn">로그인</button>';
  const t = tierOf(S.user.stats.omok.rating);
  return `<button class="btn btn-sm btn-outline acct-btn is-user ${S.user.isMaster ? 'is-master' : ''}" id="acct-btn" title="내 전적">${S.user.isMaster ? P.hubIcon('crown', 'hic-sm') : tierIco(t.icon)} <span class="acct-name">${esc(S.user.nickname)}</span></button>`;
}
function openLogin(tab = 'login') {
  openModal(tab === 'login' ? '로그인' : '회원가입', `
    <div class="seg auth-tabs">
      <label class="seg-opt"><input type="radio" name="authtab" value="login" ${tab === 'login' ? 'checked' : ''}><span>로그인</span></label>
      <label class="seg-opt"><input type="radio" name="authtab" value="signup" ${tab === 'signup' ? 'checked' : ''}><span>회원가입</span></label>
    </div>
    <button type="button" class="btn btn-gold btn-lg quick-start" id="quick-start">가입 없이 이 기기로 바로 시작</button>
    ${LS.get('gw:device', null) ? '<button type="button" class="btn btn-outline" id="device-login">이 기기 계정으로 다시 로그인</button>' : ''}
    <div class="divider"><span>아이디로 ${tab === 'login' ? '로그인' : '가입'}</span></div>
    <form class="form" id="auth-form" autocomplete="on">
      <label class="field"><span>아이디</span><input class="input" name="username" maxlength="16" required autocomplete="username" autocapitalize="off" placeholder="영어 소문자·숫자 3~16자"></label>
      <label class="field"><span>비밀번호</span><input class="input" type="password" name="password" maxlength="64" required autocomplete="${tab === 'login' ? 'current-password' : 'new-password'}" placeholder="6자 이상"></label>
      ${tab === 'signup' ? `
      <label class="field"><span>비밀번호 확인</span><input class="input" type="password" name="password2" maxlength="64" required autocomplete="new-password"></label>
      <label class="field"><span>이름</span><input class="input" name="realName" minlength="2" maxlength="12" required placeholder="진짜 이름" autocomplete="name"><small class="muted small" style="word-break:keep-all">같이 게임한 친구와 운영자만 볼 수 있어요</small></label>
      <label class="field"><span>닉네임</span><input class="input" name="nickname" maxlength="11" required value="${esc(LS.get('chandem:name', ''))}" placeholder="게임에서 보일 이름"></label>` : ''}
      <button class="btn btn-gold btn-lg" type="submit">${tab === 'login' ? '로그인' : '가입하고 시작'}</button>
      ${tab === 'login' ? '<div class="auth-links"><button type="button" id="find-id">아이디 찾기</button><span>·</span><button type="button" id="find-pw">비밀번호 찾기</button></div>' : ''}
      <p class="muted small">혼자 연습은 로그인 없이도 돼요. <b>친구들과 하는 방</b>은 로그인해야 하고, 전적·승률과 <b>오목 티어</b>가 쌓여요.</p>
    </form>`, (body) => {
    body.querySelectorAll('input[name=authtab]').forEach((r) => { r.onchange = () => openLogin(r.value); });
    const fi = body.querySelector('#find-id'); if (fi) fi.onclick = openFindId;
    body.querySelector('#quick-start').onclick = openQuickAccount;
    const dl = body.querySelector('#device-login');
    if (dl) dl.onclick = async () => {
      const dev = LS.get('gw:device', null);
      const l = dev ? await api('/login', { username: dev.username, password: dev.password }) : { ok: false };
      if (!l.ok) { toast('이 기기 계정으로 로그인하지 못했어요. 비밀번호를 바꿨다면 아이디로 로그인해 주세요', 'error'); return; }
      setAuth(l); closeModal(); toast(`${l.user.nickname}님, 반가워요!`, 'ok'); render();
    };
    const fp = body.querySelector('#find-pw'); if (fp) fp.onclick = () => openFindPw();
    const f = body.querySelector('#auth-form');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(f);
      if (tab === 'signup' && fd.get('password') !== fd.get('password2')) { toast('비밀번호가 서로 달라요', 'error'); return; }
      const r = await api(tab === 'login' ? '/login' : '/signup', { username: fd.get('username'), password: fd.get('password'), nickname: fd.get('nickname'), realName: fd.get('realName') });
      if (!r.ok) { toast(r.message || '다시 해 주세요', 'error'); return; }
      setAuth(r);
      closeModal();
      toast(tab === 'login' ? `${r.user.nickname}님, 반가워요!` : '가입 완료! 이제 전적이 쌓여요', 'ok');
      if (tab === 'signup') {
        // 비밀번호를 잊었을 때 쓸 복구 코드를 바로 한 번 보여 준다
        const rc = await siteApi('/account/recovery', { password: fd.get('password') }, r.token);
        if (rc.ok) showRecoveryCode(rc.code, { fresh: true });
      }
      render();
    };
  });
}

async function siteApi(path, body, token) {
  try {
    const r = await fetch('/api/site' + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-gw-dev': DEV_ID, ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body || {}), cache: 'no-store' });
    return await r.json();
  } catch { return { ok: false, message: '서버와 연결할 수 없어요' }; }
}
/** 복구 코드 보여 주기 (지금 한 번만) */
function showRecoveryCode(code, { fresh = false, renewed = false } = {}) {
  openModal('복구 코드', `
    <p>${fresh ? '<b>가입 완료!</b> ' : renewed ? '<b>비밀번호를 바꿨어요.</b> 쓴 코드는 끝났고, ' : ''}비밀번호를 잊었을 때 쓰는 ${renewed ? '새 ' : ''}<b>복구 코드</b>예요. <b>지금 한 번만</b> 보여요.</p>
    <div class="rc-code mono" id="rc-code">${esc(code)}</div>
    <p class="small"><b>꼭 캡처해 두세요!</b> 이메일·전화번호를 받지 않아서, 이 코드가 있어야 혼자서 비밀번호를 바꿀 수 있어요.</p>
    <div class="row"><button class="btn btn-outline grow" id="rc-copy">복사하기</button><button class="btn btn-gold grow" data-close>저장했어요</button></div>
    <p class="muted tiny">잃어버렸다면 로그인한 뒤 설정 → 계정 관리에서 새로 받을 수 있어요 (새로 받으면 예전 코드는 못 써요).</p>`, (b) => {
    b.querySelector('#rc-copy').onclick = async () => { try { await navigator.clipboard.writeText(code); toast('복사했어요. 메모장 같은 곳에 붙여 두세요', 'ok'); } catch { prompt('복사해 두세요', code); } };
    b.querySelectorAll('[data-close]').forEach((x) => { x.onclick = closeModal; });
  }, { onClose: () => { if (S.sgNext) goSunggu(); } });
}
function openFindId() {
  openModal('아이디 찾기', `
    <form class="form" id="fid-form">
      <p class="muted small">가입할 때 정한(또는 지금 쓰는) <b>닉네임</b>을 적으면 아이디 일부를 알려 줘요.</p>
      <label class="field"><span>닉네임</span><input class="input" name="nickname" maxlength="11" required autocomplete="off" placeholder="게임에서 보이는 이름"></label>
      <button class="btn btn-gold btn-lg">아이디 찾기</button>
      <div id="fid-out"></div>
      <div class="auth-links"><button type="button" data-go="login">로그인하기</button><span>·</span><button type="button" data-go="pw">비밀번호 찾기</button></div>
    </form>`, (body) => {
    const f = body.querySelector('#fid-form');
    body.querySelector('[data-go=login]').onclick = () => openLogin();
    body.querySelector('[data-go=pw]').onclick = () => openFindPw();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const r = await siteApi('/find-id', { nickname: new FormData(f).get('nickname') });
      const out = body.querySelector('#fid-out');
      if (!r.ok) { out.innerHTML = `<p class="find-result small">${esc(r.message || '찾지 못했어요')}</p>`; return; }
      out.innerHTML = `<div class="find-result">내 아이디는 <b class="mono">${esc(r.masked)}</b><br><small class="muted">가려진(***) 부분은 직접 떠올려 주세요 · ${new Date(r.createdAt).toLocaleDateString('ko-KR')} 가입</small></div>`;
    };
  });
}
function openFindPw(username = '') {
  openModal('비밀번호 찾기', `
    <form class="form" id="fpw-form">
      <p class="muted small">가입할 때 받은 <b>복구 코드</b>(ABCDE-FGHJK 모양)로 새 비밀번호를 정해요.</p>
      <label class="field"><span>아이디</span><input class="input" name="username" maxlength="16" required autocomplete="username" autocapitalize="off" value="${esc(username)}"></label>
      <label class="field"><span>복구 코드</span><input class="input mono" name="code" maxlength="14" required autocomplete="off" autocapitalize="characters" placeholder="ABCDE-FGHJK"></label>
      <label class="field"><span>새 비밀번호</span><input class="input" type="password" name="next" maxlength="64" required autocomplete="new-password" placeholder="6자 이상"></label>
      <label class="field"><span>새 비밀번호 확인</span><input class="input" type="password" name="next2" maxlength="64" required autocomplete="new-password"></label>
      <button class="btn btn-gold btn-lg">비밀번호 바꾸기</button>
      <p class="muted tiny">복구 코드를 5번 틀리면 1시간 동안 잠겨요.</p>
    </form>
    <div class="divider"><span>복구 코드가 없어요</span></div>
    <button class="btn btn-outline" id="fpw-ask">운영자에게 초기화 요청하기</button>
    <div class="auth-links"><button type="button" data-go="id">아이디 찾기</button><span>·</span><button type="button" data-go="login">로그인하기</button></div>`, (body) => {
    const f = body.querySelector('#fpw-form');
    body.querySelector('[data-go=id]').onclick = openFindId;
    body.querySelector('[data-go=login]').onclick = () => openLogin();
    body.querySelector('#fpw-ask').onclick = () => openResetRequest(new FormData(f).get('username') || '');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(f);
      if (fd.get('next') !== fd.get('next2')) { toast('새 비밀번호가 서로 달라요', 'error'); return; }
      const btn = f.querySelector('button:not([type=button])'); btn.disabled = true;
      const r = await siteApi('/reset-password', { username: fd.get('username'), code: fd.get('code'), next: fd.get('next') });
      btn.disabled = false;
      if (!r.ok) { toast(r.message || '다시 해 주세요', 'error'); return; }
      setAuth(r);
      toast(`${r.user.nickname}님, 비밀번호를 바꿨어요! 다른 기기는 로그아웃됐어요`, 'ok');
      showRecoveryCode(r.code, { renewed: true });
      render();
    };
  });
}
function openResetRequest(username = '') {
  openModal('운영자에게 요청', `
    <form class="form" id="rr-form">
      <p class="muted small">운영자(찬)가 확인하고 <b>임시 비밀번호</b>를 만들어 줘요. 누구인지 알아볼 수 있게 적어 주세요.</p>
      <label class="field"><span>아이디</span><input class="input" name="username" maxlength="16" required autocomplete="username" autocapitalize="off" value="${esc(username)}"></label>
      <label class="field"><span>연락 방법 · 메모</span><textarea class="input" name="note" maxlength="200" rows="3" required placeholder="예: 카톡 아이디 chan123 / 찬이 친구 민수예요"></textarea></label>
      <button class="btn btn-gold btn-lg">요청 보내기</button>
      <p class="muted tiny">받은 임시 비밀번호로 로그인한 뒤 설정 → 계정 관리에서 꼭 새 비밀번호로 바꿔 주세요.</p>
    </form>`, (body) => {
    const f = body.querySelector('#rr-form');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(f);
      const r = await siteApi('/reset-request', { username: fd.get('username'), note: fd.get('note') });
      if (!r.ok) { toast(r.message || '다시 해 주세요', 'error'); return; }
      openModal('보냈어요', '<div class="empty-note"><p><b>요청을 보냈어요!</b><br>운영자가 확인하면 적어 준 연락처로 임시 비밀번호를 알려 줄 거예요.</p><button class="btn btn-gold btn-lg" data-close>확인</button></div>', (b) => { b.querySelector('[data-close]').onclick = closeModal; });
    };
  });
}
function pct(a, b) { return b ? Math.round((a / b) * 100) + '%' : '-'; }
async function openProfile() {
  await loadMe();
  if (!S.user) { openLogin(); return; }
  const s = S.user.stats;
  const o = s.omok;
  const t = tierOf(o.rating);
  const next = TIERS.slice().reverse().find((x) => x[0] > o.rating);
  const game = (g, label) => `
    <div class="stat-card"><h3>${label}</h3>
      <div class="stat-grid"><span>판 수</span><b>${fmt(g.hands)}</b><span>이긴 판</span><b>${fmt(g.wins)} (${pct(g.wins, g.hands)})</b>
      <span>누적 칩</span><b class="${g.net > 0 ? 'plus' : g.net < 0 ? 'minus' : ''}">${signed(g.net)}</b><span>가장 큰 팟</span><b>${fmt(g.bestPot)}</b>
      <span>최고 족보</span><b>${esc(g.bestHand || '-')}</b></div></div>`;
  openModal('내 전적', `
    <div class="profile-head"><b>${esc(S.user.nickname)}</b>${P.masterBadge(S.user.isMaster)}<span class="muted small">@${esc(S.user.username)}</span></div>
    <div class="tier-card" style="--tc:${t.color}">
      <div class="tier-icon">${tierIco(t.icon, '')}</div>
      <div class="tier-main"><div class="tier-name">오목 ${t.name}</div><div class="tier-rating">${fmt(o.rating)}점 <small>최고 ${fmt(o.peak)}</small></div>
        ${next ? `<div class="tier-next">다음 티어 ${next[2]} ${next[1]}까지 ${fmt(next[0] - o.rating)}점</div>` : '<div class="tier-next">최고 티어!</div>'}</div>
    </div>
    <div class="stat-card"><h3>오목</h3>
      <div class="stat-grid"><span>대국</span><b>${fmt(o.games)}</b><span>승 / 패 / 무</span><b>${o.wins} / ${o.losses} / ${o.draws}</b>
      <span>승률</span><b>${pct(o.wins, o.games)}</b><span>연속</span><b>${o.streak > 0 ? `${o.streak}연승 ` : o.streak < 0 ? `${-o.streak}연패` : '-'}</b></div></div>
    ${game(s.holdem, '♠ 찬덤 홀덤')}
    ${game(s.seotda, '섯다')}
    ${s.langbang ? `<div class="stat-card"><h3>랑방 대전 · Lv.${s.langbang.level}</h3>
      <div class="stat-grid"><span>최고 스테이지</span><b>${s.langbang.maxStage ? `${Math.ceil(s.langbang.maxStage / 10)}-${((s.langbang.maxStage - 1) % 10) + 1} · ★${fmt(s.langbang.totalStars || 0)}` : '-'}</b><span>무한 도전</span><b>${s.langbang.bestWave ? `W${fmt(s.langbang.bestWave)} · ${fmt(s.langbang.bestScore)}점` : '-'}</b>
      <span>플레이</span><b>${fmt(s.langbang.runs)}판</b><span>코인</span><b>${fmt(s.langbang.coins)}</b></div></div>` : ''}
    <div class="stat-card"><h3>토너먼트</h3><div class="stat-grid"><span>참가</span><b>${fmt(s.tourney.played)}</b><span>우승</span><b>${fmt(s.tourney.wins)}</b></div></div>
    <div class="row">
      <button class="btn btn-outline grow" id="rank-btn">오목 랭킹</button>
      <button class="btn btn-outline grow" id="acct-mng">계정 관리</button>
      <button class="btn btn-ghost danger" id="logout-btn">로그아웃</button>
    </div>`, (body) => {
    body.querySelector('#rank-btn').onclick = openRanking;
    body.querySelector('#acct-mng').onclick = P.openAccount;
    body.querySelector('#logout-btn').onclick = () => { logout(); toast('로그아웃했어요'); };
  }, { wide: true });
}
async function openRanking() {
  const r = await api('/ranking/omok');
  const list = r.ok ? r.ranking : [];
  openModal('오목 랭킹', list.length ? `<ol class="rank-table">${list.map((x) => `
    <li class="${S.user && x.username === S.user.username ? 'is-me' : ''}" data-user="${esc(x.username)}"><span class="rk">${x.rank}</span>
      <span class="rt" style="color:${x.tier.color}" title="${x.tier.name}">${tierIco(x.tier.icon)}</span>
      <b>${esc(x.nickname)}</b>${P.masterBadge(x.isMaster, true)}<span class="spacer"></span><span class="rr">${fmt(x.rating)}</span><small class="muted">${x.wins}승/${x.games}</small></li>`).join('')}</ol>`
    : '<p class="muted">아직 랭킹이 없어요. 로그인하고 오목을 둬 보세요!</p>', (b) => { RK.fitNames(b); b.querySelectorAll('[data-user]').forEach((li) => { li.onclick = () => RK.openPlayerCard({ game: 'omok', username: li.dataset.user }); }); }, { wide: true });
}
// 폼: 로그인했으면 계정 닉네임으로 고정
function applyMemberName(root) {
  const input = root.querySelector('input[name=name]');
  if (!input || !S.user) return;
  input.value = S.user.nickname;
  input.readOnly = true;
  input.classList.add('is-member');
  if (!root.querySelector('.member-note')) input.insertAdjacentHTML('afterend', `<small class="muted member-note">✓ 로그인한 닉네임으로 참가해요 · 전적이 기록돼요</small>`);
}
document.addEventListener('click', (e) => {
  if (e.target.closest('#acct-btn')) { if (S.user) openProfile(); else openLogin(); }
});
socket.on('rating', (list) => {
  const meId = S.state && S.state.me && S.state.me.id;
  const mine = list.find((x) => x.id === meId);
  if (!mine) return;
  const before = tierOf(mine.before), after = tierOf(mine.after);
  if (S.user) S.user.stats.omok.rating = mine.after;
  setTimeout(() => {
    if (after.name !== before.name) {
      banner(mine.delta > 0 ? '▲ 티어 상승!' : '▼ 티어 하락', `${after.name} · ${fmt(mine.after)}점`, mine.delta > 0 ? 'mywin' : 'level', 2600);
      if (mine.delta > 0) { sound.play('fanfare'); coinRain(30); }
    } else toast(`오목 점수 ${mine.delta >= 0 ? '+' : ''}${mine.delta} → ${fmt(mine.after)}점 · ${after.name}`, mine.delta >= 0 ? 'ok' : 'info');
  }, 2600);
});

async function boot() {
  // 랑방 대전(앱)에서 [로그인] → /?login=1&next=langbang : 로그인 창을 바로 열고, 끝나면 랑방으로 돌아간다
  { const q0 = new URLSearchParams(location.search); if (q0.get('next') === 'langbang') { try { sessionStorage.setItem('chandem:next', '/langbang/'); } catch { /* 무시 */ } } if (q0.get('next') === 'sunggu') { if (S.auth) S.sgNext = true; else try { sessionStorage.setItem('chandem:next', 'sunggu'); } catch { /* 무시 */ } } if (q0.get('login') === '1' && !S.auth) setTimeout(() => openLogin(), 300); }
  if (S.sgNext) { loadMe().then(() => { if (S.user) goSunggu(); else { S.sgNext = false; try { sessionStorage.setItem('chandem:next', 'sunggu'); } catch { /* 무시 */ } openLogin(); } }); } // 강성구 키우기에서 로그인하러 왔는데 이미 로그인돼 있으면 바로 돌려보낸다
  // 홀덤 앱 안 [게임월드 앱 설치] → 크롬에서 /?install=gw : 설치 안내를 바로. 그런데 앱 화면으로 열렸다면(예전 홀덤 앱이 / 까지 맡음) 지우고 다시 까는 법
  if (new URLSearchParams(location.search).get('install') === 'gw') {
    nav('/');
    setTimeout(() => { if (isStandalone()) openModal('찬이의 게임월드 앱 설치', gwInstallHelpHTML(), (b) => { b.querySelector('#copy-gw').onclick = copyGwLink; }); else installApp(); }, 900);
  }
  S.meP = loadMe();
  S.meP.then(() => {
    if (S.view === 'home') render();
    // 초대 화면이 로그인 확인보다 먼저 그려져 닉네임 칸이 떠 있으면 → '○○님으로 참가해요'로 다시 그림
    else if (S.view === 'join' && S.user && document.querySelector('#join-form input[name=name]:not([type=hidden])')) render();
    else refreshAcctBtn();
  });
  fetch('/api/info').then((r) => r.json()).then((d) => { S.info = d; if (S.view === 'room' || S.view === 'home') render(); }).catch(() => {});
  const code = routeCode();
  // 게임 바로가기 링크(/holdem 등): 그 게임 화면으로 바로
  const gLink = /^\/(holdem|seotda|omok)\/?$/.exec(location.pathname);
  if (!code && gLink) { if (/[?&]install=1\b/.test(location.search)) S.wantInstall = true; enterGame(gLink[1]); if (HOLDEM_APP) nav('/holdem'); return; }
  // 관전 링크(/r/코드?watch=1): 들어올 때 '관전만 할래요'를 미리 체크
  if (code && /[?&]watch=1/.test(location.search)) S.wantSpectate = true;
  if (!code) { S.view = 'home'; render(); return; }
  S.code = code;
  // 테스트 도구(scripts/bots.js --start)가 준 링크: ?t=토큰&p=아이디 → 저장 후 주소에서 지움
  const qs = new URLSearchParams(location.search);
  if (qs.get('t') && qs.get('p')) {
    LS.set(sessKey(code), { token: qs.get('t'), playerId: qs.get('p') });
    nav('/r/' + code);
  }
  S.session = LS.get(sessKey(code));
  if (!S.session && S.auth) { // 다른 기기(PC↔폰)에서 같은 아이디로 들어가 있던 방이면 그 자리 그대로
    const mine = await myRooms();
    const r = mine.find((x) => x.code === code);
    if (r) { S.session = { token: r.token, playerId: r.playerId }; LS.set(sessKey(code), S.session); }
  }
  if (S.session) {
    S.view = 'boot';
    render();
    if (socket.connected) resume(); // 아니면 connect 이벤트에서
    return;
  }
  await showJoin(code);
}

async function showJoin(code) {
  S.view = 'join';
  S.roomInfo = null;
  render();
  try {
    const r = await fetch('/api/room/' + code);
    const d = await r.json();
    if (!d.ok) { S.view = 'message'; S.message = d.message || '방을 찾을 수 없어요'; }
    else S.roomInfo = d;
  } catch {
    S.view = 'message'; S.message = '서버에 연결할 수 없어요';
  }
  // 로그인돼 있으면 로그인 확인이 끝난 뒤에 그린다 (먼저 그리면 로그인돼 있는데도 닉네임을 묻던 문제 · 3초까지만 기다림)
  if (S.view === 'join' && S.auth && !S.user && S.meP) await Promise.race([S.meP, new Promise((res) => setTimeout(res, 3000))]);
  render();
}

// ── 재연결: 서버가 잠깐 꺼지거나(배포) 연결이 끊겨도 방으로 자동 복귀 (최대 약 90초) ──
const RECONNECT_MS = 90 * 1000;
function reconnectOverlay(on, text) {
  let el = document.getElementById('reconnect');
  if (!on) { if (el) el.remove(); return; }
  if (!el) {
    el = document.createElement('div');
    el.id = 'reconnect';
    el.className = 'reconnect';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.innerHTML = text || `<div class="spinner" aria-hidden="true"></div><b>${S.restartMsg ? esc(S.restartMsg) : '재연결 중…'}</b><small>자리와 칩은 그대로 지켜 두고 있어요</small>`;
}
function reconnectGiveUp() {
  reconnectOverlay(true, `<div class="rc-icon"></div><b>방에 다시 들어가지 못했어요</b><small>인터넷 연결을 확인해 주세요. 방이 정리됐을 수도 있어요.</small>
    <div class="row"><button class="btn btn-gold" id="rc-retry">다시 시도</button><button class="btn btn-outline" id="rc-lobby">로비로</button></div>`);
  document.getElementById('rc-retry').onclick = () => { S.rcStart = Date.now(); reconnectOverlay(true); if (socket.connected) resume(); else socket.connect(); };
  document.getElementById('rc-lobby').onclick = () => {
    reconnectOverlay(false);
    S.rcStart = 0; S.restartMsg = '';
    if (S.code) LS.del(sessKey(S.code));
    S.session = null; S.state = null; S.code = null;
    nav('/'); S.view = S.game ? 'gamehome' : 'home'; render();
  };
}
async function resume() {
  if (!S.code || !S.session) return;
  const res = await new Promise((r) => socket.timeout(8000).emit('room:resume', { code: S.code, token: S.session.token }, (err, x) => r(err ? { ok: false, retry: true } : x)));
  if (res && res.ok) {
    S.rcStart = 0; S.restartMsg = '';
    if (res.code && res.code !== S.code) { S.code = res.code; LS.set(sessKey(res.code), S.session); nav('/r/' + res.code); } // 다른 테이블로 옮겨져 있었음
    reconnectOverlay(false);
    if (res.pending) { S.view = 'pending'; render(); }
    else S.view = 'room';
    return;
  }
  // 방에 있던 중이면(또는 방금 서버가 다시 켜졌으면) 바로 포기하지 않고 잠시 뒤 다시
  const inRoom = S.view === 'room' || S.view === 'boot' || S.rcStart;
  const gone = res && /만료|내보내/.test(res.message || '');
  if (inRoom && !gone) {
    S.rcStart = S.rcStart || Date.now();
    // 방에서 놀던 중이면 90초, 새로 연 링크(예전 방일 수 있음)는 10초만 기다린다
    if (Date.now() - S.rcStart < (S.wasInRoom === S.code ? RECONNECT_MS : 10000)) {
      reconnectOverlay(true);
      const tries = (S.rcTries = (S.rcTries || 0) + 1);
      setTimeout(() => { if (S.rcStart) resume(); }, Math.min(8000, 800 * 2 ** Math.min(tries, 4)));
      return;
    }
    reconnectGiveUp();
    return;
  }
  LS.del(sessKey(S.code));
  S.session = null;
  toast((res && res.message) || '다시 참가해 주세요', 'error');
  await showJoin(S.code);
}
socket.on('server:restarting', (m) => {
  S.restartMsg = (m && m.message) || '서버 업데이트 중 — 잠시 후 자동으로 돌아와요';
  if (S.view === 'room') { S.rcStart = Date.now(); reconnectOverlay(true); }
});

socket.on('connect', () => {
  S.connected = true;
  document.body.classList.remove('offline');
  clearTimeout(S.dcTimer);
  if (S.session && S.code) resume();
  else reconnectOverlay(false);
  if (S.wasConnected) checkUpdate(true); // 다시 붙음 = 서버가 새로 켜졌을 수 있음(배포) → 새 버전인지 물어봄
  S.wasConnected = true;
});

// ── 새 버전 받기 (사장님 12/10 '색이 뒤집혀': 폰 앱이 12/09 에 고친 화면을 못 받고 예전 화면 그대로였음) ──
// 설치한 앱(특히 안드로이드)은 뒤에서 며칠씩 켜진 채라, 새로 배포해도 예전 화면을 계속 쓴다.
// 화면에 다시 나올 때 · 서버에 다시 붙을 때 서버 버전(/api/ver)을 물어보고, 다르면 게임 · 방 · 입력 중이 아닐 때 조용히 새로 고친다.
// 새로 고쳐도 새 버전이 안 오면(중간 저장 등) 10분 동안은 다시 안 함 — 계속 새로 고치는 일 막기
const APP_VER = (() => { try { return new URL(import.meta.url).searchParams.get('v') || ''; } catch { return ''; } })();
let updNew = '', updAt = 0, updTimer = 0;
function updSafe() {
  if (!['home', 'gamehome', 'boot', 'message'].includes(S.view)) return false; // 방 · 게임 · 방 만들기 등은 기다림
  if ($modal.innerHTML.trim()) return false; // 창을 보고 있으면 기다림
  const a = document.activeElement;
  return !(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)); // 글자 입력 중이면 기다림
}
function applyUpdate() {
  if (!updNew || updNew === APP_VER || !updSafe()) return;
  try {
    const t = JSON.parse(sessionStorage.getItem('gw:updTry') || 'null');
    if (t && t.v === updNew && Date.now() - t.at < 10 * 60e3) return;
    sessionStorage.setItem('gw:updTry', JSON.stringify({ v: updNew, at: Date.now() }));
    sessionStorage.setItem('gw:updDone', updNew);
  } catch { return; } // 기록을 못 남기면 되풀이를 못 막으니 안 함
  location.reload();
}
async function checkUpdate(now) {
  if (!APP_VER || (!now && Date.now() - updAt < 60e3)) return;
  updAt = Date.now();
  try {
    const r = await fetch('/api/ver', { cache: 'no-store' });
    const j = r.ok ? await r.json() : null;
    if (!j || !j.v || !(j.v > APP_VER)) return; // 더 새것일 때만 (배포 중 예전 서버가 대답해도 거꾸로 안 감)
    updNew = j.v;
    applyUpdate();
    if (!updTimer) updTimer = setInterval(applyUpdate, 15000); // 게임 중이었으면 끝나고 나오면 바꿈
  } catch { /* 무시 */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(); });
window.addEventListener('pageshow', (e) => { if (e.persisted) checkUpdate(true); }); // 저장해 둔 화면이 그대로 돌아올 때
try { const d = sessionStorage.getItem('gw:updDone'); if (d) { sessionStorage.removeItem('gw:updDone'); /* 바뀌었다는 알림은 안 띄움 (사장님 12/21) */ } } catch { /* 무시 */ }
socket.on('disconnect', () => {
  S.connected = false;
  quietOnce = true;
  document.body.classList.add('offline');
  // 방 안에서 끊기면 1.5초 뒤에도 안 붙으면 "재연결 중…" (잠깐 끊김은 조용히)
  clearTimeout(S.dcTimer);
  if (S.view === 'room') S.dcTimer = setTimeout(() => { if (!S.connected) { S.rcStart = S.rcStart || Date.now(); reconnectOverlay(true); } }, 1500);
});
// ── 나갔다 오면 밀린 일은 조용히 (사장님 12/29 '들어가면 콜 · 다이 · 체크가 한꺼번에 나와서 시끄럽다') ──
// 창을 내렸거나 연결이 끊긴 동안 쌓인 기록은 소리 · 연출 없이 넘기고 지금 상태만 보여 준다. 내 차례 소리만 남긴다.
const CATCH_MS = 1500;
let quietOnce = false, beatAt = Date.now();
setInterval(() => { beatAt = Date.now(); }, 1000); // 폰은 창을 내리면 이 시계도 멈춘다 → 멈췄던 걸 알아챔
function catchingUp() {
  if (Date.now() - beatAt > 4000) { beatAt = Date.now(); sound.hold(CATCH_MS); }
  return document.hidden || sound.held();
}
function cameBack() {
  if (document.hidden) return;
  sound.hold(CATCH_MS);
  document.querySelectorAll('.fx-emote, .fx-chat, .fx-stamp, .fx-allin2, .fx-showdown-pill').forEach((x) => x.remove());
}
document.addEventListener('visibilitychange', cameBack);
window.addEventListener('pageshow', (e) => { if (e.persisted) cameBack(); });
socket.on('state', (st) => {
  if (quietOnce) { quietOnce = false; sound.hold(CATCH_MS); }
  S.quiet = catchingUp();
  const first = !S.state || S.state.room.code !== st.room.code;
  if (!first && S.state.room.hostId && st.room.hostId && S.state.room.hostId !== st.room.hostId) {
    const nh = st.players.find((p) => p.id === st.room.hostId);
    if (nh) toast(nh.id === (st.me && st.me.id) ? '내가 새 방장이에요' : `${nh.name}님이 새 방장이에요`, 'ok');
  }
  if (!first && S.state.me && S.state.me.sittingOut && st.me && !st.me.sittingOut) toast('자리로 돌아왔어요', 'ok');
  if (!first && S.state) {
    const seatsOf = (x) => x.players.filter((p) => p.role === 'player' && !p.leaving).map((p) => p.id).sort().join();
    if (seatsOf(S.state) !== seatsOf(st)) sound.play('sit');
    // 패가 보일 때 소리: 공개 중엔 runEffects, '내 패 보여주기'는 showcaseCards 가 한 번만 낸다 (여기서 또 내면 겹친다)
  }
  S.state = st;
  S.wasInRoom = st.room.code;
  sound.setQuietRoom(!st.room.practice && st.players.filter((p) => !p.isBot && !p.leaving).length >= 2);
  S.clockSkew = st.serverTime - Date.now();
  if (S.view !== 'room') S.view = 'room';
  processEvents(st, first);
  onChat(st, first);
  if (!first) guestHandNudge(st);
  if (st.me && st.hand && st.players.some((p) => p.id === st.me.id && ['inhand', 'allin'].includes(p.status))) S.playedRoom = true; // 한 판이라도 했으면 나올 때 안내
  checkExitAfter(st); // 나가기 예약: 판이 끝났으면 잠깐 뒤 나감
  render();
  syncChatHand();
});
// 여러 테이블 토너먼트: 다른 테이블로 옮겨짐 → 새 방 정보로 바꾸고 주소도 새 방으로
socket.on('room:moved', (d) => {
  S.code = d.code;
  S.session = { token: d.token, playerId: d.playerId };
  LS.set(sessKey(d.code), S.session);
  nav('/r/' + d.code);
  S.seenCards = new Set();
  toast(`테이블 ${d.tableNo}(으)로 자리를 옮겼어요`, 'ok');
  sound.play('chips');
});
socket.on('joined', (d) => {
  S.session = { token: d.token, playerId: d.playerId };
  LS.set(sessKey(d.code), S.session);
  toast('참가가 승인됐어요!', 'ok');
});
socket.on('rejected', (d) => {
  LS.del(sessKey(S.code));
  S.session = null;
  S.view = 'message';
  S.message = d.message;
  render();
});
socket.on('kicked', (d) => {
  LS.del(sessKey(S.code));
  S.session = null;
  S.state = null;
  S.view = 'message';
  S.message = d.message || '방에서 나왔어요';
  render();
});

// ── 자리 비움 자동 복귀: 화면을 다시 보거나 아무 데나 누르면 (시간 초과·연결 끊김으로 비운 경우만) ──
function autoSitIn() {
  const me = S.state && S.state.me;
  if (S.view !== 'room' || !me || !me.sittingOut || me.awayReason === 'self' || S.sitInAt > Date.now() - 1500) return;
  S.sitInAt = Date.now();
  emit('game:sitin');
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(autoSitIn, 300); });
window.addEventListener('pointerdown', () => autoSitIn(), { capture: true, passive: true });

// ── 말하기: 섯다 "삥!" "따당!" "하프!" … · 홀덤 "콜" "레이즈" … + 말풍선 ──
const SD_CALL = { bbing: '삥', ddadang: '따당', half: '하프', call: '콜', die: '다이', check: '체크', allin: '올인', bet: '베팅', raise: '레이즈' };
const HD_CALL = { fold: '폴드', check: '체크', call: '콜', bet: '베팅', raise: '레이즈', allin: '올인' };
function actionCallout(st, e) {
  const game = gameOf(st);
  if (!['fold', 'check', 'call', 'bet', 'raise', 'allin'].includes(e.type)) return;
  let key = e.type, text;
  if (game === 'seotda') {
    const bb = (st.room.tournament && st.room.tournament.running ? st.room.tournament.bb : st.room.settings.bb) || 0;
    if (e.type === 'fold') key = 'die';
    else if (e.type === 'bet') key = e.to <= bb ? 'bbing' : 'half';
    else if (e.type === 'raise') key = S.sdLastTo && e.to <= S.sdLastTo * 2 ? 'ddadang' : 'half';
    if (e.to) S.sdLastTo = Math.max(S.sdLastTo || 0, e.to);
    text = SD_CALL[key];
    sound.callout('seotda_' + key, text);
  } else {
    text = HD_CALL[e.type];
    // 홀덤은 원래 있던 음성(v_call 등)이 나옴 — 말풍선만
  }
  seatBubble(e.id, text + '!');
}
// 말풍선 자리 맞추기 (12/09 아이폰): 화면 오른쪽 끝 자리의 말이 좁은 세로 띠로 접히고, 윗자리 말이 위쪽 줄 버튼을 가리던 것
// → 글 길이만큼 폭을 쓰고 화면 안으로 들이며(꼬리는 말한 사람 쪽을 가리킴), 위쪽 줄·안내 띠 아래로 내린다 (rise: 떠오르는 높이 배수)
//   홀덤: 다른 사람 얼굴·이름·칩 수나 먼저 뜬 말풍선을 덮으면 가까운 빈자리로 비켜 놓는다 (말한 사람 얼굴은 조금 덮어도 됨)
const BUBBLE_STEPS = (() => { const a = []; for (let dy = -24; dy <= 44; dy += 4) for (let dx = -80; dx <= 80; dx += 5) a.push([dx, dy, dx * dx * 0.12 + dy * dy * 0.3]); return a.sort((p, q) => p[2] - q[2]); })();
function fitBubble(el, cx, top, rise, id) {
  const w = el.offsetWidth, hgt = el.offsetHeight;
  let roof = 0;
  for (const k of ['g-top', 'g-banner']) { const b = document.getElementById(k); if (b && b.offsetHeight) roof = Math.max(roof, b.getBoundingClientRect().bottom); }
  const minTop = roof ? roof + hgt * rise + 2 : -Infinity; // 말풍선 아래 끝이 이보다 위면 떠오르다 위쪽 줄을 가림
  const lo = w / 2 + 4, hi = innerWidth - w / 2 - 4;
  let x = Math.max(lo, Math.min(hi, cx)), y = Math.max(minTop, top);
  if (S.state && gameOf(S.state) === 'holdem') {
    const obs = [];
    const add = (e, wt) => { const r = e.getBoundingClientRect(); if (r.width > 1 && r.height > 1) obs.push({ l: r.left, t: r.top, r: r.right, b: r.bottom, w: wt }); };
    document.querySelectorAll('.seat:not(.seat-empty)').forEach((s) => {
      const own = id != null && s.dataset.id === String(id);
      s.querySelectorAll('.seat-av').forEach((e) => add(e, own ? 1 : 3));
      s.querySelectorAll('.seat-name, .seat-stack, .seat-tags .tag, .seat-mycards, .my-hand-lbl').forEach((e) => add(e, own ? 2 : 3));
    });
    document.querySelectorAll('.board .card, .pot, .bet').forEach((e) => add(e, 1));
    // 먼저 뜬 말풍선은 떠오르는 움직임 중이라 화면상 자리가 흔들림 → 놓인 자리(left·top)와 크기로 계산
    document.querySelectorAll('.fx-chat, .fx-say').forEach((e) => {
      if (e === el) return;
      const bl = parseFloat(e.style.left), bt = parseFloat(e.style.top), bw = e.offsetWidth, bh = e.offsetHeight;
      if (bw > 1 && bh > 1 && isFinite(bl) && isFinite(bt)) obs.push({ l: bl - bw / 2 - 3, t: bt - bh - 3, r: bl + bw / 2 + 3, b: bt + 3, w: 3 });
    });
    let best = null;
    for (const [dx, dy, d] of BUBBLE_STEPS) {
      if (best && d >= best.s) break; // 더 멀리 가 봐야 점수가 못 줄어듦
      const bx = Math.max(lo, Math.min(hi, cx + dx)), by = Math.max(minTop, top + dy);
      const l = bx - w / 2, r = bx + w / 2, t = by - hgt;
      let sc = d;
      for (const o of obs) {
        const ow = Math.min(r, o.r) - Math.max(l, o.l); if (ow <= 0) continue;
        const oh = Math.min(by, o.b) - Math.max(t, o.t); if (oh <= 0) continue;
        sc += ow * oh * o.w;
      }
      if (!best || sc < best.s) best = { s: sc, x: bx, y: by };
    }
    x = best.x; y = best.y;
  }
  el.style.left = x + 'px';
  el.style.top = y + 'px';
  el.style.setProperty('--tail', Math.round(Math.max(12, Math.min(w - 12, w / 2 + cx - x))) + 'px');
}
function seatBubble(id, text) {
  const seat = document.querySelector(`.seat[data-id="${id}"] .seat-av`) || document.querySelector(`.omok-player[data-id="${id}"]`);
  if (!seat || !text) return;
  const r = seat.getBoundingClientRect();
  const el = document.createElement('div');
  el.className = 'fx-say';
  el.dataset.from = id;
  el.textContent = text;
  const cx = r.left + r.width / 2, top = Math.max(20, r.top - 6);
  el.style.left = cx + 'px';
  el.style.top = top + 'px';
  fxLayer().appendChild(el);
  fitBubble(el, cx, top, 1.3, id);
  setTimeout(() => el.remove(), 1400);
}

// ── 손님에게 로그인 권하기 (막지 않음 · 닫으면 이 방에서는 안 뜸) ──
/** 기록 버튼 줄을 칸 여러 개에 한 번에 (로그인했을 때만) */
function loadRecRow(...ids) {
  for (const id of ids) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = S.auth ? recordsRowHTML() : '';
  }
}
const GAME_KO = { holdem: '홀덤', seotda: '섯다', omok: '오목' };
// ── 다른 기기에서 하던 방 이어서 하기 (같은 아이디면 PC → 폰, 폰 → PC 그대로) ──
async function myRooms() {
  if (!S.auth) return [];
  const d = await hApi('/my-rooms', null);
  return d && d.ok && Array.isArray(d.rooms) ? d.rooms : [];
}
async function loadMyRooms(id, game) {
  const box = document.getElementById(id);
  if (!box) return;
  if (!S.auth) { box.innerHTML = ''; return; }
  const list = (await myRooms()).filter((r) => !game || r.game === game);
  const el = document.getElementById(id);
  if (!el) return;
  if (!list.length) { el.innerHTML = ''; return; }
  const what = (r) => [GAME_INFO[r.game] ? GAME_INFO[r.game].name : '', r.tournament ? '토너먼트' : r.online ? '온라인' : r.practice ? '연습' : '친구 방', r.phase === 'playing' ? '게임 중' : '대기 중'].filter(Boolean).join(' · ');
  el.innerHTML = `<section class="panel my-rooms"><h2 class="sec-title hub-sec">🎮 하던 방 이어서 하기</h2>
    ${list.map((r) => `<button type="button" class="my-room" data-my-room="${esc(r.code)}"><span class="mr-txt"><b>${r.online ? esc(r.online) : `${esc(r.code)} 방`}</b><small>${esc(what(r))}${r.role === 'player' && r.stack ? ` · 내 칩 ${fmt(r.stack)}` : r.role === 'player' ? '' : ' · 관전'}${r.hostName ? ` · 방장 ${esc(r.hostName)}` : ''}</small></span><span class="btn btn-sm btn-gold">이어서 하기</span></button>`).join('')}
    <small class="muted">같은 아이디로 다른 기기(PC·폰)에서 들어가 있던 방이에요 · 누르면 그 자리·칩 그대로 이어져요</small></section>`;
  el.querySelectorAll('[data-my-room]').forEach((b) => {
    b.onclick = () => {
      const r = list.find((x) => x.code === b.dataset.myRoom);
      if (!r) return;
      S.session = { token: r.token, playerId: r.playerId };
      LS.set(sessKey(r.code), S.session);
      nav('/r/' + r.code);
      boot();
    };
  });
}
// ── 기록 (창 하나에 탭 2개): 🏅 친구 순위 · 🏆 토너먼트 ──
const REC_TABS = [['friends', '🏅 친구 순위'], ['tourney', '🏆 토너먼트']];
const recTime = (t) => { const x = new Date(t + 9 * 3600e3); return `${x.getUTCMonth() + 1}/${x.getUTCDate()} ${String(x.getUTCHours()).padStart(2, '0')}:${String(x.getUTCMinutes()).padStart(2, '0')}`; };
const recFail = (d) => `<p>${d && d.ok ? '로그인한 다음에 볼 수 있어요.' : esc((d && d.message) || '불러오지 못했어요. 잠시 뒤 다시 해 주세요.')}</p>`;
async function recCopy(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg, 'ok'); } catch { toast('복사하지 못했어요', 'error'); }
}
function recordsBtnHTML(tab = 'friends', label = '📊 기록 · 친구 순위') {
  return S.auth ? `<button type="button" class="btn btn-sm btn-outline won-hist-btn" data-records="${tab}">${label}</button>` : '';
}
/** 기록 버튼 한 줄 (홀덤 첫 화면 · 게임월드 첫 화면) */
function recordsRowHTML() {
  return S.auth ? `<div class="rec-row">${REC_TABS.map(([k, label]) => `<button type="button" class="btn btn-sm btn-outline" data-records="${k}">${label}</button>`).join('')}</div>` : '';
}
let recSeq = 0;
/** 기록 창: tab = friends(친구 순위 · 승률) | tourney(토너먼트 순위표 · 리바인) */
function openRecords(tab = 'friends') {
  if (!S.auth) { openLogin(); return; }
  if (!REC_TABS.some(([k]) => k === tab)) tab = 'friends';
  openModal('기록', `<div class="rec-tabs" role="tablist">${REC_TABS.map(([k, t]) => `<button type="button" role="tab" class="rec-tab" data-rec-tab="${k}">${t}</button>`).join('')}</div><div class="rec-body"></div>`, (b) => {
    const body = b.querySelector('.rec-body');
    const show = async (k) => {
      b.querySelectorAll('[data-rec-tab]').forEach((x) => { const on = x.dataset.recTab === k; x.classList.toggle('on', on); x.setAttribute('aria-selected', on ? 'true' : 'false'); });
      body.innerHTML = '<p class="muted">불러오는 중…</p>';
      const seq = ++recSeq;
      let out;
      try { out = await REC_LOAD[k](); } catch { out = [recFail(null)]; }
      if (seq !== recSeq || !body.isConnected) return; // 그사이 다른 탭을 눌렀거나 창을 닫음
      body.innerHTML = out[0];
      if (out[1]) out[1](body);
      body.querySelectorAll('[data-rec-go]').forEach((x) => { x.onclick = () => show(x.dataset.recGo); });
    };
    b.querySelectorAll('[data-rec-tab]').forEach((x) => { x.onclick = () => { if (!x.classList.contains('on')) show(x.dataset.recTab); }; });
    show(tab);
  }, { wide: true });
}
const REC_LOAD = {
  async friends() {
    const d = await hApi('/friends', null);
    if (!d || !d.ok || !d.login) return [recFail(d)];
    S.recOwner = !!d.owner;
    return [recFriendsHTML(d), (b) => {
      bindFrTap(b, d.ranking || [], () => openRecords('friends')); // 친구를 누르면 정보 · 실력 → 「← 기록으로」 (12/10)
      b.querySelectorAll('[data-cash-copy]').forEach((x) => { x.onclick = () => recCopy(chipText(d.recent[+x.dataset.cashCopy]), '결과표를 복사했어요'); });
      bindVoid(b, 'friends');
    }];
  },
  async tourney() {
    const d = await hApi('/tourney-history', null);
    if (!d || !d.ok || !d.login) return [recFail(d)];
    S.recOwner = !!d.owner;
    return [recTourneyHTML(d), (b) => {
      b.querySelectorAll('[data-th-copy]').forEach((x) => { x.onclick = () => recCopy(tourneyHistText(d.recent[+x.dataset.thCopy]), '결과를 복사했어요 · 단톡방에 붙여 넣어 보세요'); });
      bindVoid(b, 'tourney');
    }];
  },
};
document.addEventListener('click', (e) => {
  const x = e.target.closest('[data-records],[data-tourney-hist]');
  if (!x) return;
  openRecords(x.hasAttribute('data-tourney-hist') ? 'tourney' : (x.dataset.records || 'friends'));
});
// ── 🏅 친구 순위: 일반 게임(승률) + 토너먼트(우승)를 사람별로 ──
const frMedal = (i) => (i < 3 ? ['🥇', '🥈', '🥉'][i] : String(i + 1));
/** 일반 게임 몇 승 몇 패 (승 = 딴 채로 끝냄 · 패 = 잃은 채로 끝냄 · 무 = 본전) · long: 위 카드용 긴 말 */
function frWL(c, long) {
  if (c.losses == null) return long ? `${fmt(c.n)}게임 중 ${c.wins}번 땀` : `${c.wins}번 땀`; // 예전 서버 답
  const d = Math.max(0, c.n - c.wins - c.losses);
  // 줄이 넘치면 덩어리 사이에서만 바꿈 ('본전 / 1번'처럼 잘리지 않게)
  return long ? `<span class="nw">${fmt(c.n)}게임 중</span> <span class="nw">${c.wins}번 따고 ${c.losses}번 잃음</span>${d ? ` <span class="nw">· 본전 ${d}번</span>` : ''}` : `<span class="nw">${c.wins}승 ${c.losses}패${d ? ` ${d}무` : ''}</span>`;
}
const frSub = (r) => [r.cash.n ? `일반 ${r.cash.n}번 · ${frWL(r.cash)}${r.cash.rate != null ? ` · 판 승률 ${r.cash.rate}%` : ''}` : '', r.tourney.n ? `토너 ${r.tourney.n}번${r.tourney.wins ? ` · 우승 ${r.tourney.wins}번` : ''}` : ''].filter(Boolean).join(' · ');
/** 친구 순위 한 줄 (i = 0부터 센 등수) — 기록 창 · 홀덤 순위 탭이 같이 씀 · tap: 누르면 친구 정보 (12/10) */
function frRowHTML(r, i, tap) {
  return `<li class="fr-row${r.me ? ' is-me' : ''}${tap ? ' fr-tap' : ''}"${tap ? ` data-fr-i="${i}" role="button" tabindex="0"` : ''}><span class="fr-rank${i < 3 ? ' top' : ''}">${frMedal(i)}</span><span class="fr-who"><span class="fr-name"><b>${esc(r.name)}</b>${r.me ? '<small class="muted">(나)</small>' : ''}</span><small class="fr-sub">${frSub(r) || '-'}</small></span><b class="fr-net">${r.cash.gameRate != null ? `${r.cash.gameRate}%` : r.tourney.wins ? `우승 ${r.tourney.wins}` : '-'}</b>${tap ? '<span class="fr-go" aria-hidden="true">›</span>' : ''}</li>`;
}
/** 친구 순위 줄을 누르면 그 사람 정보 · 실력 (12/10) — back: 창 안에서 열었으면 되돌아갈 곳 */
function bindFrTap(root, rk, back) {
  root.querySelectorAll('[data-fr-i]').forEach((x) => {
    const go = () => { sound.play('tap'); openFriendInfo(rk, +x.dataset.frI, back); };
    x.onclick = go;
    x.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } };
  });
}
/**
 * 친구 정보 창 (12/10 사장님 "순위 보았을 때 친구들 정보 다 볼 수 있었으면 · 실력하고")
 * 친구들과 한 기록(승률 · 순위 · 토너먼트) + 실력(친구 방 / 혼자 연습 스위치 · 점수 · 막대 · 숫자 표)
 * 실력은 서버가 계정 있는 사람만 보내 줌 (r.skill) · 손님은 기록이 없음
 */
function openFriendInfo(rk, i, back) {
  const r = rk && rk[i];
  if (!r) return;
  const sk = r.skill || null;
  let mode = sk && !sk.friend && sk.practice ? 'ai' : 'fr';
  openModal(r.me ? '내 정보' : '친구 정보', `<div class="ana fi">
    <div class="fi-head"><b class="fi-name">${esc(r.name)}</b>${r.me ? '<small class="muted">(나)</small>' : ''}${sk && sk.title ? `<span class="hl-title">${IC('crown', 'ic-in')}${esc(sk.title)}</span>` : ''}${RK.originHTML(r)}</div>
    ${r.me ? '' : noteBox({ name: r.name, nk: r.nk })}
    ${frCardHTML(r, i + 1, rk.length)}
    <h3 class="sub-title">실력</h3>
    <div class="fi-skill">${fiSkillHTML(r, mode)}</div>
    ${back ? '<button type="button" class="btn btn-outline btn-sm hl-wide fi-back" data-fi-back>← 기록으로</button>' : ''}
  </div>`, (b) => {
    // 친구 방 / 혼자 연습 스위치: 창을 다시 열지 않고 실력 칸만 바꿈 → 보던 자리 그대로 · 창이 다시 올라오지 않음
    const box = b.querySelector('.fi-skill');
    const bindSw = () => box.querySelectorAll('[data-fi]').forEach((x) => {
      x.onclick = (e) => {
        if (x.dataset.fi === mode) return;
        sound.play('tap');
        mode = x.dataset.fi;
        box.innerHTML = fiSkillHTML(r, mode);
        bindSw();
        if (e.detail === 0) { const on = box.querySelector('[data-fi].on'); if (on) on.focus({ preventScroll: true }); } // 키보드로 눌렀으면 자리 유지
      };
    });
    bindSw();
    const bk = b.querySelector('[data-fi-back]');
    if (bk) bk.onclick = () => { sound.play('tap'); back(); };
  }, { wide: true });
}
/** 친구 정보 창의 실력 칸 (스위치 + 점수 · 막대 · 숫자 표) */
function fiSkillHTML(r, mode) {
  const sk = r.skill || null;
  const fr = mode === 'fr';
  const src = sk ? (fr ? sk.friend : sk.practice) : null;
  const sw = sk ? `<div class="ana-sw" role="tablist">${[['fr', '친구 방'], ['ai', '온라인']].map(([k, t]) => `<button type="button" role="tab" data-fi="${k}" class="${mode === k ? 'on' : ''}" aria-selected="${mode === k}">${t}</button>`).join('')}</div>` : '';
  let skill;
  if (r.member === false) skill = '<p class="muted small fi-none">로그인 안 하고 친 사람이라 실력 기록이 없어요.</p>';
  else if (!sk) skill = `<p class="muted small fi-none">아직 실력 기록이 없어요. 로그인하고 친구 방이나 온라인에서 치면 쌓여요.</p>`;
  else if (!src) skill = `<p class="muted small fi-none">${fr ? '아직 친구 방에서 친 판이 없어요. 친구 방 실력은 12월 9일 밤부터, 로그인한 사람이 2명 이상 앉아서 친 판만 쌓여요.' : '아직 온라인에서 친 판이 없어요.'}</p>`;
  else {
    const pr = fr ? null : sk.practice;
    const where = fr ? '친구 방(\'방 만들기\')에서 사람끼리 친 판으로 계산해요. 판이 적을 땐 점수를 가운데(35점) 쪽으로 당겨요 · 판이 쌓일수록 차이가 커져요.'
      : pr.rank ? `온라인 순위 <b>${fmt(pr.rank.rank)}위</b> (${fmt(pr.rank.of)}명 중)`
        : pr.placement ? `<b>${pr.placement}판</b> 더 치면 티어가 정해져요.` : '온라인 테이블에서 친 판으로 계산해요.';
    skill = `<div class="ana-head">${fr ? `<span class="ana-style ana-fr">${IC('handshake', 'ic-in')}친구 방 실력</span>` : tierBadge(pr.tier)}<b>${src.score}점</b>${src.style ? `<span class="ana-style">${esc(src.style)}</span>` : ''}</div>
    <p class="muted small">${where}</p>
    ${anaBarsHTML(src.parts)}
    ${anaGridHTML(src.stats)}`;
  }
  return sw + skill;
}
/** 홀덤 순위 탭(「친구랑」): 친구 순위 위 5명(+ 나) · 전체는 기록 창에서 */
function hlFriendRankHTML(d) {
  if (!d || !d.ok) return `<p class="muted small">${esc((d && d.message) || '불러오지 못했어요. 잠시 뒤 다시 해 주세요.')}</p>`;
  if (!d.login) return '<p class="muted small">로그인하면 친구들과 한 게임의 순위·승률이 쌓여요.</p><button type="button" class="btn btn-sm btn-gold hl-wide" data-hl-login>로그인하고 기록 보기</button>';
  const rk = d.ranking || [];
  if (!rk.length) return '<p class="muted small">아직 기록이 없어요. 친구들과 \'방 만들기\'로 게임을 하고 끝내면 여기에 순위·승률이 쌓여요.</p>';
  const rows = rk.slice(0, 5).map((r, i) => frRowHTML(r, i, true));
  const mi = rk.findIndex((r) => r.me);
  if (mi >= 5) rows.push('<li class="fr-gap" aria-hidden="true">⋯</li>', frRowHTML(rk[mi], mi, true));
  return `<ol class="fr-list fr-list-mini">${rows.join('')}</ol>
    <p class="muted tiny fr-more">이름을 누르면 실력까지 보여요 · ${rk.length > 5 ? `${rk.length}명 중 위 5명${mi >= 5 ? ' + 나' : ''} · ` : ''}지금 하는 게임은 끝나면 들어가요${d.all ? ' · 운영자 계정이라 모든 친구 게임을 보여요' : ''}</p>
    <button type="button" class="btn btn-sm btn-outline hl-wide" data-records="friends">📊 전체 기록 · 칩 결과표</button>`;
}
/** 홀덤 홈(「친구랑」)의 친구 순위 칸: 위 3명 + 나 · 누르면 순위 탭 */
function hlFriendMiniHTML(d) {
  if (!d) return '<p class="muted small">불러오는 중…</p>';
  if (!d.ok) return `<p class="muted small">${esc(d.message || '불러오지 못했어요. 잠시 뒤 다시 해 주세요.')}</p>`;
  if (!d.login) return '<div class="pd-empty"><b>로그인하면 친구 순위가 쌓여요</b><small>친구들과 \'방 만들기\'로 한 게임의 승률 · 순위</small></div><button type="button" class="btn btn-sm btn-gold hl-wide" data-hl-login>로그인</button>';
  const rk = d.ranking || [];
  if (!rk.length) return '<div class="pd-empty"><b>아직 친구들과 끝낸 게임이 없어요</b><small>\'방 만들기\'로 게임을 하고 끝내면 순위 · 승률이 쌓여요</small></div>';
  const rows = rk.slice(0, 3).map((r, i) => frRowHTML(r, i));
  const mi = rk.findIndex((r) => r.me);
  if (mi >= 3) rows.push('<li class="fr-gap" aria-hidden="true">⋯</li>', frRowHTML(rk[mi], mi));
  return `<ol class="fr-list fr-list-mini">${rows.join('')}</ol>`;
}
/** 홀덤 내 정보(「친구랑」): 내 친구 기록 요약 카드 */
function hlFrMeHTML(d) {
  if (!d || !d.ok) return '';
  if (!d.login) return '<section class="panel hl-fr-me"><p class="muted small">로그인하면 친구들과 한 게임의 내 승률 · 순위가 여기에 쌓여요.</p><button type="button" class="btn btn-sm btn-gold hl-wide" data-hl-login>로그인</button></section>';
  return `<section class="panel hl-fr-me">${frMeBoxHTML(d.ranking || []) || '<p class="muted small">아직 친구들과 끝낸 게임이 없어요. \'방 만들기\'로 게임을 하고 끝내면 내 승률 · 순위가 여기에 쌓여요.</p>'}</section>`;
}
let frSeq = 0;
/** 지난번에 불러온 친구 순위 (같은 로그인일 때만) — 화면을 다시 그릴 때 먼저 보여 줌 */
function frCache() { return S.hlFr && S.hlFrKey === (S.auth || '') ? S.hlFr : null; }
/** 친구 순위가 들어가는 네 곳을 한꺼번에: 순위 탭 · 홈 친구 순위 칸 · 위쪽 내 정보 줄 · 내 정보 탭 */
function renderFriendBits(d) {
  const put = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
  put('hl-fr-box', hlFriendRankHTML(d));
  put('hl-fr-mini', hlFriendMiniHTML(d));
  put('hl-mb-fr', hlMbFrHTML(d));
  put('hl-fr-me', hlFrMeHTML(d));
  $app.querySelectorAll('[data-hl-login]').forEach((b) => { b.onclick = (e) => { e.stopPropagation(); openLogin(); }; });
  const box = document.getElementById('hl-fr-box');
  if (box && d && d.ok && d.login) bindFrTap(box, d.ranking || []); // 친구를 누르면 정보 · 실력 (12/10)
}
/** 홀덤 첫 화면을 그릴 때 · 순위 탭을 열 때 · 「친구랑」으로 바꿀 때 친구 순위를 새로 불러온다 */
async function loadFriendRank() {
  if (!document.getElementById('hl-fr-box')) return;
  const seq = ++frSeq;
  const key = S.auth || '';
  const d = S.auth ? await hApi('/friends', null) : { ok: true, login: false };
  if (seq !== frSeq || !document.getElementById('hl-fr-box') || key !== (S.auth || '')) return; // 그사이 다시 불렀거나 화면 · 로그인이 바뀜
  if (d && d.ok) { S.hlFr = d; S.hlFrKey = key; } else if (frCache()) return; // 잠깐 못 불러오면 지난 것 그대로
  renderFriendBits(d);
}
const REC_FR_NOTE = '<p class="muted small">\'방 만들기\'로 친구들과 한 게임만 셈해요 (정기전·온라인·AI 연습은 빼요). 순위는 우승 · 딴 채로 끝낸 게임이 많은 순이에요. 승률은 두 가지예요 — <b>게임 승률</b>: 일반 게임을 딴 채로 끝낸 비율 (승 = 딴 채로 끝냄 · 패 = 잃은 채로 끝냄 · 무 = 본전) · <b>판 승률</b>: 일반 게임에서 친 판 중 이긴 판의 비율 (판을 나눠 가진 것도 이긴 판). 내가 같이 했거나 내가 만든 방의 게임만 보여요. <b>지금 하는 게임은 끝나야</b>(게임 끝내기 · 정한 시간·판 수가 다 됨 · 모두 나감) 들어가요.</p>';
/** 내 친구 기록 요약 카드 (게임 승률 · 판 승률 · 순위 · 토너먼트) — 기록 창 · 홀덤 내 정보(「친구랑」)가 같이 씀 */
function frMeBoxHTML(rk) {
  const me = rk.find((r) => r.me);
  if (!me) return '';
  return frCardHTML(me, rk.indexOf(me) + 1, rk.length);
}
/** 친구 기록 카드 한 사람 것 (pos = 친구 순위 · total = 몇 명 중) — 내 것 · 친구 정보 창(12/10)이 같이 씀 */
function frCardHTML(r, pos, total) {
  const c = r.cash; const t = r.tourney;
  return `<div class="fr-me">
      <div class="fr-me-grid">
        <div><small>일반 게임 승률</small><b>${c.n ? `${c.gameRate != null ? c.gameRate : Math.round((c.wins / c.n) * 100)}%` : '-'}</b><small>${c.n ? frWL(c, true) : '아직 없음'}</small></div>
        <div><small>판 승률</small><b>${c.rate != null ? `${c.rate}%` : '-'}</b><small>${c.hands ? `${fmt(c.hands)}판 중 ${fmt(c.won)}판 이김` : c.n ? '다음 게임부터 셈해요' : '아직 없음'}</small></div>
        <div><small>친구 순위</small><b>${pos}위</b><small>${total}명 중</small></div>
        <div><small>토너먼트 우승</small><b>${t.n ? `${t.wins}번` : '-'}</b><small>${t.n ? `${t.n}번 중 · 1~3위 ${t.top3}번` : '아직 없음'}</small></div>
      </div>
    </div>`;
}
function recFriendsHTML(d) {
  const rk = d.ranking || [];
  if (!rk.length) return `<div class="cap-box fr-box"><p class="muted">아직 기록이 없어요. 친구들과 '방 만들기'로 게임을 하고 끝내면(게임 끝내기 · 정한 시간·판 수가 다 됨 · 모두 나감) 여기에 칩 결과표와 순위·승률이 쌓여요.</p>${REC_FR_NOTE}</div>`;
  const meBox = frMeBoxHTML(rk);
  const recent = d.recent || [];
  const board = rk.map((r, i) => frRowHTML(r, i, true)).join('');
  return `<div class="cap-box fr-box">
    ${meBox}
    <h3 class="wh-h">지난 게임 칩 결과표 <small class="muted">눌러서 펼치기</small></h3>
    ${recent.map(cashGameHTML).join('') || '<p class="muted small">아직 끝난 일반 게임이 없어요.</p>'}
    ${d.count > recent.length ? `<p class="muted tiny">최근 ${recent.length}게임만 보여요 (순위·승률은 전체로 셈해요)</p>` : ''}
    <h3 class="wh-h">친구 순위 <small class="muted">이름을 누르면 실력까지</small></h3>
    <ol class="fr-list">${board}</ol>
    <div class="row-btns"><button type="button" class="btn btn-outline btn-sm" data-rec-go="tourney">🏆 토너먼트 보기</button></div>
    ${REC_FR_NOTE}
  </div>`;
}
// ── 🧾 칩 결과표 (12/23 사장님: 칩으로만 — 원 환산 · '누가 누구에게' 송금표는 넣지 않음) ──
/** 표 하나: rows [{ name, me, in, out, net, rebuys, addon, left }] — 게임 끝 창 · 대기실 · 지난 게임이 같이 씀 */
function chipTableHTML(rows) {
  const cls = (n) => (n > 0 ? 'plus' : n < 0 ? 'minus' : '');
  return `<table class="ledger"><thead><tr><th>이름</th><th>받은 칩</th><th>최종 칩</th><th>차이</th></tr></thead><tbody>
    ${rows.map((r) => `<tr class="${r.me ? 'is-me' : ''}${r.left ? ' row-left' : ''}"><td>${esc(r.name)}${r.me ? ' <small class="muted">(나)</small>' : ''}${r.left ? ' <small class="tag-left">중간에 나감</small>' : ''}${r.rebuys ? `<small class="muted row-sub">리바인 ${r.rebuys}번${r.addon ? ` (그중 칩 추가 ${fmt(r.addon)})` : ''}</small>` : ''}</td><td>${fmt(r.in)}</td><td>${fmt(r.out)}</td><td class="${cls(r.net)}">${signed(r.net)}</td></tr>`).join('')}
    </tbody></table>`;
}
function chipText(e) {
  const lines = [`[찬덤 칩 결과표] ${recTime(e.at)}${e.code ? ` · ${e.code} 방` : ''} · ${e.rows.length}명${e.hands ? ` · ${e.hands}판` : ''}`];
  for (const r of e.rows) lines.push(`${r.name}: ${fmt(r.in)} → ${fmt(r.out)} (${signed(r.net)}칩)${r.rebuys ? ` · 리바인 ${r.rebuys}번` : ''}${r.left ? ' · 중간에 나감' : ''}`);
  return lines.join('\n');
}
/** 사장님 아이디에만: 지난 게임을 없는 판으로 / 되돌리기 (서버가 void 값을 사장님에게만 보냄 · 12/28) */
const voidBtnHTML = (kind, e) => !S.recOwner || !e.id ? '' : ` <button type="button" class="btn btn-ghost btn-sm" data-void="${kind}" data-void-id="${esc(e.id)}" data-void-on="${e.void ? '' : '1'}">${e.void ? '되돌리기' : '없는 판으로'}</button>`;
function bindVoid(b, tab) {
  b.querySelectorAll('[data-void]').forEach((x) => {
    x.onclick = async () => {
      const on = !!x.dataset.voidOn;
      const cash = x.dataset.void === 'cash';
      if (on && !confirm(`이 게임을 없는 판으로 할까요?\n기록과 순위에서 빠져요${cash ? ' · 오늘 게임이면 쓴 칩 한도도 돌려줘요' : ''}. 나중에 되돌릴 수 있어요.`)) return;
      x.disabled = true;
      const r = await hApi('/void-game', { kind: x.dataset.void, id: x.dataset.voidId, on });
      if (!r.ok) { x.disabled = false; toast(r.message || '바꾸지 못했어요', 'error'); return; }
      toast(on ? `없는 판으로 했어요${r.chips ? ' · 칩 한도도 돌려줬어요' : ''}` : '되돌렸어요', 'ok');
      loadChipToday();
      openRecords(tab);
    };
  });
}
/** 지난 일반 게임 하나 (기록 창) */
function cashGameHTML(e, i) {
  const mine = e.rows.find((r) => r.me);
  const game = e.game && e.game !== 'holdem' ? ` · ${GAME_KO[e.game] || ''}` : '';
  return `<details class="th-game cg-game${e.void ? ' is-void' : ''}"${i === 0 ? ' open' : ''}><summary>${e.void ? '<b class="void-tag">없는 판</b> ' : ''}<b>${recTime(e.at)}</b>${game} · ${e.rows.length}명${e.hands ? ` · ${e.hands}판` : ''}${mine ? ` · 나 <b>${signed(mine.net)}칩</b>` : ''}</summary>
    ${chipTableHTML(e.rows)}
    <p class="muted tiny">${esc(e.code)} 방${e.hostName ? ` · 방장 ${esc(e.hostName)}` : ''}${e.bots ? ' · AI와 오간 칩이 있어 합계가 안 맞을 수 있어요' : ''}</p>
    <button type="button" class="btn btn-outline btn-sm" data-cash-copy="${i}">이 결과표 복사</button>${voidBtnHTML('cash', e)}
  </details>`;
}
/** 방금 끝난 게임의 결과표를 보여 줄지: 친구 방 일반 게임만 (연습 · 지갑 방 · 정기전 빼고) · 칩이 움직였을 때만 */
function roomSettle(st) {
  const x = st.room.settlement;
  return x && x.rows && x.rows.length && x.hands > 0 && !st.room.practice && !st.room.wallet && !st.room.daily ? x : null;
}
const settleRows = (st, x) => x.rows.map((r) => ({ ...r, in: r.buyIn, me: !!st.me && r.id === st.me.id }));
function settlementHTML(st, x, pop) {
  return `<section class="${pop ? 'settle' : 'panel settle'}">
    <div class="sec-head"><h2 class="sec-title">칩 결과표</h2><small class="muted">${x.hands}판 · ${hhmm(x.at)}${x.reason ? ` · ${esc(x.reason)}` : ''}</small></div>
    ${chipTableHTML(settleRows(st, x))}
    ${x.leftCount ? `<p class="muted tiny">중간에 나간 ${x.leftCount}명은 나갈 때 칩으로 계산했어요</p>` : ''}
    ${x.bots ? '<p class="muted tiny">AI와 오간 칩이 있어 합계가 안 맞을 수 있어요</p>' : ''}
    <div class="row-btns"><button type="button" class="btn btn-sm btn-outline" data-settle-log>판 기록 보기</button><button type="button" class="btn btn-sm btn-gold" data-settle-copy>결과표 복사</button></div>
    <p class="muted tiny">${S.auth ? "나중에 다시 보려면: 홀덤 홈 → 「지난 게임」" : '로그인하고 치면 지난 게임 결과표를 나중에도 다시 볼 수 있어요'}</p>
  </section>`;
}
function bindSettle(root, st, x) {
  root.querySelectorAll('[data-settle-log]').forEach((b) => { b.onclick = () => openHistory('hands'); });
  root.querySelectorAll('[data-settle-copy]').forEach((b) => { b.onclick = () => recCopy(chipText({ at: x.at, code: st.room.code, hands: x.hands, rows: settleRows(st, x) }), '결과표를 복사했어요'); });
}
// ── 🏆 친구 토너먼트 기록: '방 만들기'로 한 토너먼트의 누적 순위표 · 지난 순위 · 리바인 횟수 · 상품 ──
function tourneyHistBtnHTML() {
  return S.auth ? '<button type="button" class="btn btn-sm btn-outline won-hist-btn" data-tourney-hist>🏆 토너먼트 기록 (순위표 · 리바인)</button>' : '';
}
function tourneyHistText(e) {
  const people = e.rows.filter((r) => !r.bot);
  const total = people.reduce((a, r) => a + r.rebuys, 0);
  const lines = [`[찬덤 토너먼트] ${recTime(e.at)} · ${e.code} 방 · ${people.length}명`];
  for (const r of e.rows) lines.push(`${r.place}위 ${r.name}${r.bot ? ' (AI)' : ''} · ${r.rebuys ? `리바인 ${r.rebuys}번` : '리바인 없음'}${r.prize ? ` · ${r.prize}` : ''}`);
  lines.push(`바이인 합계: 참가 ${people.length}번 + 리바인 ${total}번 = 총 ${people.length + total}번`);
  return lines.join('\n');
}
function recTourneyHTML(d) {
  const board = (d.ranking || []).map((b, i) => `<tr class="${b.me ? 'is-me' : ''}"><td>${i + 1}</td><td class="th-name">${esc(b.name)}${b.me ? ' <small class="muted">(나)</small>' : ''}</td><td>${b.n}</td><td>${b.wins}</td><td>${b.n ? Math.round((b.wins / b.n) * 100) : 0}%</td><td>${b.top3}</td><td class="${b.rebuys ? 'th-rb' : ''}">${b.rebuys}</td><td>${b.avg}</td></tr>`).join('');
  const recent = (d.recent || []).map((e, i) => {
    const people = e.rows.filter((r) => !r.bot);
    const total = people.reduce((a, r) => a + r.rebuys, 0);
    return `<details class="th-game${e.void ? ' is-void' : ''}"${i === 0 ? ' open' : ''}><summary>${e.void ? '<b class="void-tag">없는 판</b> ' : ''}<b>${recTime(e.at)}</b> · ${esc(e.code)} 방 · ${people.length}명 · 우승 ${esc((e.rows[0] || {}).name || '-')}${total ? ` · <span class="th-rb">리바인 ${total}번</span>` : ''}</summary>
      <ol class="rank-list">${e.rows.map((r) => `<li class="${r.me ? 'is-me' : ''}"><span class="rank-medal">${r.place}위</span><b>${esc(r.name)}</b>${r.bot ? ' <small class="muted">(AI)</small>' : ''}${r.me ? ' <small class="muted">(나)</small>' : ''}<span class="rank-rebuy ${r.rebuys ? 'on' : ''}">${r.rebuys ? `리바인 ${r.rebuys}번` : '리바인 없음'}</span>${r.prize ? `<span class="rank-prize">${esc(r.prize)}</span>` : ''}</li>`).join('')}</ol>
      <div class="rebuy-sum">바이인 합계: 참가 <b>${people.length}</b>번 + 리바인 <b>${total}</b>번 = 총 <b>${people.length + total}</b>번${e.startChips ? ` <small class="muted">(시작 칩 ${fmt(e.startChips)}${e.rebuyMax ? ` · 리바인 최대 ${e.rebuyMax}번` : ''})</small>` : ''}</div>
      <button type="button" class="btn btn-outline btn-sm" data-th-copy="${i}">이 결과 복사</button>${voidBtnHTML('tourney', e)}
    </details>`;
  }).join('');
  return `<div class="cap-box th-box">
    ${d.count || recent ? `<h3 class="wh-h">누적 순위표 <small class="muted">${d.count}번 한 토너먼트 합계</small></h3>
    <div class="th-scroll"><table class="th-table"><thead><tr><th>#</th><th>이름</th><th>참가</th><th>우승</th><th>우승률</th><th>1~3위</th><th>리바인</th><th>평균 순위</th></tr></thead><tbody>${board}</tbody></table></div>
    <h3 class="wh-h">지난 토너먼트 <small class="muted">눌러서 펼치기</small></h3>${recent}` : '<p class="muted">아직 기록이 없어요. 친구들과 \'방 만들기\'로 토너먼트를 하면 끝날 때마다 여기에 쌓여요.</p>'}
    <p class="muted small">'방 만들기'로 만든 토너먼트만 기록해요 (정기전·온라인·AI 연습은 빼요). 내가 참가했거나 내가 만든 방의 토너먼트만 보여요. 로그인 안 한 사람은 닉네임으로 따로 셈해요.</p>
  </div>`;
}
const BLIND_BACK = '자리에 앉았어요 · 판 도중 다시 앉아서 첫 판에 빅 블라인드만큼 내요';
function guestNudgeHTML(st, compact = false) {
  if (!st || (S.info && S.info.accounts === false)) return '';
  const meRow = st.me && st.players.find((p) => p.id === st.me.id);
  if (!meRow) return '';
  if (meRow.memberNext) return `<div class="banner banner-info guest-nudge"><span>다음 판부터 전적·순위가 쌓여요</span></div>`;
  if (S.user || meRow.member) return '';
  let off = false;
  try { off = sessionStorage.getItem('gw:nudgeOff:' + st.room.code) === '1'; } catch {}
  if (off) return '';
  return `<div class="banner banner-gold guest-nudge ${compact ? 'is-compact' : ''}"><span>${compact ? '로그인하면 전적·순위가 쌓여요' : '로그인하면 이 판부터 전적·순위가 쌓여요'}</span>
    <button class="btn btn-sm btn-gold" data-nudge="quick">바로 시작</button><button class="btn btn-sm btn-outline" data-nudge="login">로그인</button><button class="icon-btn nudge-x" data-nudge="off" aria-label="닫기">✕</button></div>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-nudge]');
  if (!b) return;
  const k = b.dataset.nudge;
  if (k === 'quick') openQuickAccount();
  else if (k === 'login') openLogin();
  else if (k === 'off') {
    try { sessionStorage.setItem('gw:nudgeOff:' + (S.state && S.state.room.code), '1'); } catch {}
    b.closest('.guest-nudge').remove();
  }
});
// 손님이 판을 5번 끝낼 때마다 한 번 살짝 권하기
function guestHandNudge(st) {
  const h = st.hand;
  if (!h || !h.result || S.user || (S.info && S.info.accounts === false)) return;
  const key = st.room.code + ':' + h.no;
  if (S.nudgeHand === key) return;
  S.nudgeHand = key;
  S.guestHands = (S.guestHands || 0) + 1;
  if (S.guestHands % 5 === 0) setTimeout(() => toast('지금 로그인하면 순위에 올라가요 · 가입 없이 바로 시작도 돼요', 'info'), 3200);
}

// 사람을 누르면 선수 카드 (버튼은 제외)
document.addEventListener('click', (e) => {
  if (S.view !== 'room' || !S.state) return;
  if (e.target.closest('button, a, input, .emote-tray')) return;
  const el = e.target.closest('.seat[data-id], .omok-player[data-id], .list-row[data-pid]');
  if (!el) return;
  const pid = el.dataset.id || el.dataset.pid;
  if (el.classList.contains('seat') && gameOf(S.state) === 'holdem' && S.state.me && pid === S.state.me.id && !isMyTurn()) { openLook(); return; } // 내 캐릭터 → 꾸미기 (내 기록은 그 창 위 버튼)
  openSeatCard(pid);
});
function openSeatCard(pid) {
  const p = S.state.players.find((x) => x.id === pid);
  const canKick = p && S.state.me && S.state.room.hostId === S.state.me.id && p.id !== S.state.me.id;
  const canPass = canKick && hostHeirs(S.state).some((x) => x.id === p.id); // 12/14 c 선수 카드에서 바로 방장 넘기기 (봇 · 연습 방 빼고)
  RK.openPlayerCard({ game: gameOf(S.state), code: S.state.room.code, pid, name: p && p.name, extra: (hostCrown(p, S.state) ? `<div class="pc-host">${hostCrown(p, S.state, 'in')}이 방의 방장이에요</div>` : '') + seeLookHTML(p, S.state) + hushHTML(p, S.state) + noteBoxHTML(p, S.state) + (p ? roomStatsHTML(p, S.state) : '') + (canKick ? `<div class="pc-kick">${canPass ? `<button class="btn btn-sm btn-gold" type="button" data-pass="${esc(p.id)}">👑 방장 넘기기</button>` : ''}<button class="btn btn-sm btn-outline danger" type="button" data-kick="${esc(p.id)}">방에서 내보내기${p.isBot || p.connected ? '' : ' · 연결 끊김'}</button></div>` : '')  }).then(syncNoteBox);
}

// ── 상대 메모 · 색깔 표시 (12/11 e — 「상대 누르고 메모하는 거랑 색깔 표시하는 거」, 포커 사이트의 플레이어 노트처럼) ──
// 나만 본다 · 로그인하면 계정에 저장(폰 · PC 같음, server/player-notes.js) · 로그인 안 했으면 이 기기에만
// 계정이 있는 상대는 서버가 주는 열쇠(nk · 닉네임을 바꿔도 따라감), 손님 · 봇은 이름으로 기억
const NOTE_COLORS = [['r', '빨강', '#ef4444'], ['o', '주황', '#f97316'], ['y', '노랑', '#facc15'], ['g', '초록', '#22c55e'], ['s', '하늘', '#38bdf8'], ['b', '파랑', '#3b82f6'], ['p', '보라', '#a855f7'], ['k', '분홍', '#ec4899']];
const noteHex = (c) => (NOTE_COLORS.find((x) => x[0] === c) || [])[2] || '';
const noteKeyOf = (p) => (p ? p.nk || 'n:' + String(p.name || '').slice(0, 24) : '');
const NOTE_PEN = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 12.8l.7-3 6.6-6.6 2.3 2.3-6.6 6.6z" fill="none" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
// S.notesMode: 'local' (이 기기) · 'server' (계정) · 'loading' (계정 메모를 불러오는 중 — 그 사이 고친 것은 S.notesDirty 에 모았다가 합침)
function ensureNotes() {
  const who = S.auth || '';
  if (S.notesFor === who || (S.notesWho === who && S.notesRetryAt && Date.now() < S.notesRetryAt)) return;
  if (S.notesWho !== who) { S.notes = {}; S.notesDirty = null; S.notesWho = who; } // 처음 · 다른 계정 · 로그아웃: 앞사람 메모를 지움
  S.notesFor = who; S.notesRetryAt = 0;
  const local = () => { S.notesMode = 'local'; S.notes = { ...(LS.get('chandem:pnotes', {}) || {}), ...(S.notesDirty || {}) }; if (S.notesDirty) LS.set('chandem:pnotes', S.notes); S.notesDirty = null; };
  if (!who) { local(); return; }
  S.notesMode = 'loading';
  hApi('/notes', null).then((r) => {
    if (S.notesFor !== who) return;
    if (r && r.ok && r.login) {
      const dirty = S.notesDirty || {};
      S.notesMode = 'server'; S.notes = { ...(r.notes || {}), ...dirty }; S.notesDirty = null;
      for (const [k, v] of Object.entries(dirty)) hApi('/note', { k, c: v.c, m: v.m, n: v.n });
      for (const k of Object.keys(dirty)) if (!dirty[k].c && !String(dirty[k].m || '').trim()) delete S.notes[k];
    } else if (r && r.ok) local();
    else { S.notesFor = '\u0000'; S.notesRetryAt = Date.now() + 30000; return; } // 서버에 못 닿음 → 30초 뒤 다시 (그 사이 고친 것은 모아 둠)
    syncNoteBox();
    if (S.view === 'room' && S.state) render();
  });
}
function noteOf(p) { ensureNotes(); return (S.notes && S.notes[noteKeyOf(p)]) || null; }
function noteBoxHTML(p, st) {
  if (!p || gameOf(st) === 'omok' || (st.me && p.id === st.me.id)) return '';
  return noteBox(p);
}
/** 메모 칸 (게임 자리 · 순위 · 친구 정보에서 같이 씀) p = { name, nk, isBot } */
function noteBox(p) {
  ensureNotes(); // 로비에서 처음 여는 것이면 지금 불러오고, 다 오면 syncNoteBox 가 채움
  const k = noteKeyOf(p); const n = noteOf(p) || {};
  return `<div class="pnote" data-pnote="${esc(k)}" data-pname="${esc(p.name)}">
    <div class="pnote-head"><b>내 메모</b><small>나만 보여요${S.notesMode === 'local' ? ' · 이 기기에만 저장' : ''}</small></div>
    <div class="pnote-colors" role="group" aria-label="색깔 표시">${NOTE_COLORS.map(([id, nm, hex]) => `<button type="button" class="pnote-c ${n.c === id ? 'on' : ''}" data-pnote-c="${id}" style="--nc:${hex}" title="${nm}" aria-label="${nm}" aria-pressed="${n.c === id}"></button>`).join('')}<button type="button" class="pnote-c pnote-none ${n.c ? '' : 'on'}" data-pnote-c="" aria-pressed="${!n.c}">없음</button></div>
    <textarea class="pnote-memo" maxlength="200" rows="2" placeholder="예: 블러핑 자주 함 · 큰 패만 레이즈">${esc(n.m || '')}</textarea>
    <small class="pnote-hint">색 뜻은 마음대로 정하면 돼요 (예: 빨강 = 조심, 초록 = 쉬운 상대) · 저절로 저장${p.nk || p.isBot ? '' : ' · 손님은 이름으로 기억해요'}</small>
  </div>`;
}
/** 선수 카드가 기록을 불러와 다시 그려진 뒤: 그 사이 쓴 메모 · 고른 색을 다시 채움 */
function syncNoteBox() {
  const box = document.querySelector('#modal-root [data-pnote]');
  if (!box || !S.notes) return;
  const n = S.notes[box.dataset.pnote] || {};
  box.querySelectorAll('[data-pnote-c]').forEach((x) => { const on = x.dataset.pnoteC === (n.c || ''); x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
  const ta = box.querySelector('.pnote-memo');
  if (ta && document.activeElement !== ta) ta.value = n.m || '';
}
let noteTimer = null;
function saveNote(box, now) {
  ensureNotes();
  if (!S.notes) S.notes = {};
  const k = box.dataset.pnote; const name = box.dataset.pname || '';
  const on = box.querySelector('.pnote-c.on'); const ta = box.querySelector('.pnote-memo');
  const c = on ? on.dataset.pnoteC || '' : ''; const m = ta ? ta.value.slice(0, 200) : '';
  const v = { c, m, n: name, at: Date.now() };
  if (!c && !m.trim()) delete S.notes[k]; else S.notes[k] = v;
  if (S.notesMode === 'loading') (S.notesDirty = S.notesDirty || {})[k] = v; // 계정 메모를 아직 못 불러왔으면 불러온 뒤에 합쳐 저장
  clearTimeout(noteTimer);
  const send = () => {
    noteTimer = null;
    if (S.view === 'room' && S.state) render(); // 자리 색 · 메모 표시
    if (S.notesMode === 'server') hApi('/note', { k, c, m, n: name }).then((r) => { if (!r || !r.ok) toast((r && r.message) || '메모를 저장하지 못했어요', 'error'); });
    else if (S.notesMode === 'local') LS.set('chandem:pnotes', S.notes);
  };
  if (now) send(); else noteTimer = setTimeout(send, 700);
}
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-pnote-c]');
  const box = b && b.closest('[data-pnote]');
  if (!box) return;
  box.querySelectorAll('[data-pnote-c]').forEach((x) => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
  saveNote(box, true);
});
document.addEventListener('input', (e) => {
  const ta = e.target.closest && e.target.closest('.pnote-memo');
  const box = ta && ta.closest('[data-pnote]');
  if (box) saveNote(box, false);
});

function roomStatsHTML(p, st) {
  if (gameOf(st) === 'omok' || st.room.phase !== 'playing' && !p.rs) return '';
  const rs = p.rs || { hands: 0, vpip: 0, won: 0, sd: 0, best: null, bigPot: 0 };
  const net = p.buyIn ? p.stack - p.buyIn : null;
  const holdem = gameOf(st) === 'holdem';
  const rows = [];
  if (p.since) rows.push(['방에 있은 시간', left(Date.now() + (S.clockSkew || 0) - p.since)]); // 얼마나 하고 있는지 (12/21 친구들 요청)
  rows.push(['참여한 판', fmt(rs.hands)], ['이긴 판', `${fmt(rs.won)}${rs.hands ? ` <small class="muted">(${Math.round((rs.won / rs.hands) * 100)}%)</small>` : ''}`]);
  if (holdem) rows.push(['참여율', rs.hands ? Math.round((rs.vpip / rs.hands) * 100) + '%' : '-']);
  rows.push(['바이인', p.buyIn ? fmt(p.buyIn) : '-'], ['손익', net === null ? '-' : `<span class="${net > 0 ? 'plus' : net < 0 ? 'minus' : ''}">${signed(net)}</span>`]);
  if (holdem) rows.push(['보여 준 최고 족보', rs.best ? esc(rs.best) : '-']);
  return `<div class="pc-room"><div class="pc-room-h">이번 방 기록 <small class="muted">· 모두 볼 수 있어요</small></div><div class="stat-grid pc-grid">${rows.map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join('')}</div></div>`;
}

// ── 감정 표현 ───────────────────────────────────────
// 감정 표현: 이모지 대신 짧은 말 (말풍선 색으로 구분)
// [키, 말풍선, 이름, 소리] — 그림은 /img/emotes/<키>.webp
const EMOTES = [['goodfold', '굿폴드!', '굿폴드', 'ding'], ['nice', '나이스!', '나이스', 'e_happy'], ['laugh', 'ㅋㅋㅋ', '웃음', 'e_laugh'], ['clap', '짝짝짝', '박수', 'clap'], ['think', '흠…', '고민', 'hmm'],
  ['sweat', '쫄린다…', '쫄림', 'gulp'], ['angry', '화났어!', '화남', 'e_angry'], ['cry', '엉엉', '울음', 'e_cry'], ['mock', '메롱~', '메롱', 'e_mock'], ['gg', 'GG', 'GG', 'ding'],
  ['shock', '헉!', '헉', 'e_shock'], ['sorry', '미안~', '미안', 'e_sorry'], ['sleepy', '졸려…', '졸려', 'e_sleepy'], ['cool', '훗~', '훗', 'e_cool']];
const CHAR_EMOTE_LIST = Object.values(CHARS).flatMap((c) => c.emotes);
// 내 캐릭터가 특별 캐릭터면 특수 표정 3개가 맨 앞에 (사진으로 앉았으면 없음)
const myEmotes = () => { const st = S.state; const me = st && st.me && st.players.find((p) => p.id === st.me.id); const c = me && !me.photo && CHARS[me.avatar]; return c ? [...c.emotes, ...EMOTES] : EMOTES; };
const EMOTE_ALIAS = { happy: 'nice' }; // 예전 이름
const SET_AV = { 'set-raccoon': 11, 'set-gorilla': 12, 'set-duck': 13, 'set-alpaca': 14, 'set-otter': 15, 'set-jaeuk': 16 }; // 풀세트 → 캐릭터 번호
// 표정 창에 그 동물 그림을 쓸지: 서버가 알려 준 값 그대로 (보낸 표정과 늘 같게)
const mySet = () => { const st = S.state; const me = st && st.me && st.players.find((p) => p.id === st.me.id); return (me && me.emo) || 0; };
/** 표정 창: 캐릭터 · 사진 · 세트가 바뀌면 다시 그린다 */
function syncTray() {
  const tray = document.getElementById('emote-tray'); if (!tray) return;
  const list = myEmotes(); const set = mySet(); const sig = `${list[0][0]}|${set}`;
  if (tray.dataset.sig === sig) return;
  tray.dataset.sig = sig;
  tray.innerHTML = list.map(([k, , t]) => `<button data-emote="${k}" class="emote-${k}${/^c\d/.test(k) ? ' emote-sp' : ''}" aria-label="${t}">${emoteImg(k, set)}<small>${t}</small></button>`).join('');
}
const emoteImg = (k, set = 0) => `<img class="emo-img" src="/img/emotes/${set && !/^c\d/.test(k) ? `s${set}/` : ''}${k}.webp" alt="" draggable="false" onerror="this.remove()">`;
document.addEventListener('click', (e) => {
  const tray = document.getElementById('emote-tray');
  if (tray && !e.target.closest('#emote-tray') && !e.target.closest('#emote-btn')) tray.hidden = true;
});
// 빨리빨리(재촉): 지금 차례인 사람(봇 빼고)에게만, 내 차례가 아닐 때
function hurryBtnHTML(st, h) {
  const t = h && h.toActId && st.players.find((p) => p.id === h.toActId);
  if (!t || t.bot || t.isBot || !st.me || st.me.id === t.id) return '';
  return ` <button type="button" class="hurry-btn" data-hurry>빨리빨리!</button>`;
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-hurry]');
  if (!b || S.view !== 'room') return;
  b.disabled = true;
  const r = await emit('game:emote', { kind: 'hurry' });
  if (!r.ok) toast(r.message, 'info');
  setTimeout(() => { b.disabled = false; }, 8000);
});
// 표정 끄기 (이 기기에서만): 다른 사람 표정 그림·소리를 안 보여 준다 · 내가 보낸 표정과 나한테 온 「빨리빨리」는 그대로
S.emoteOff = !!LS.get('chandem:emoteOff', false);
function setEmoteOff(on) { S.emoteOff = !!on; LS.set('chandem:emoteOff', S.emoteOff); if (S.emoteOff) document.querySelectorAll('.fx-emote').forEach((x) => x.remove()); }
// AI하고만 칠 때 「이길 확률 · 추천 · 시작 패 표」 켜고 끄기 (이 기기에서만 · 12/10) · 초보 테이블은 늘 보임 (12/29 사장님)
S.oddsOff = !!LS.get('chandem:oddsOff', false);
function setOddsOff(on) {
  S.oddsOff = !!on; LS.set('chandem:oddsOff', S.oddsOff);
  const st = S.state;
  if (st && document.getElementById('g-table')) { renderTable(st); S.actionSig = ''; renderActions(st); tickTimers(); }
}
function showHurry(e) {
  if (S.view !== 'room' || (S.muted && S.muted.has(e.fromId))) return;
  const mine = S.state && S.state.me && S.state.me.id === e.id;
  if (S.emoteOff && !mine && !(S.state && S.state.me && S.state.me.id === e.fromId)) return; // 표정 꺼 둠: 남끼리 재촉은 안 보임
  const seat = document.querySelector(`.omok-player[data-id="${e.id}"]`) || document.querySelector(`.seat[data-id="${e.id}"] .seat-av`) || (mine ? document.querySelector('.me-name') || document.getElementById('g-actions') : null);
  if (seat) {
    const el = document.createElement('div');
    el.className = 'fx-emote fx-hurry';
    el.innerHTML = `<span class="emote-say">빨리빨리!</span><small>${esc(e.from)}님이 재촉해요</small>`;
    const r = seat.getBoundingClientRect();
    el.style.left = Math.max(70, Math.min(innerWidth - 70, r.left + r.width / 2)) + 'px';
    el.style.top = (r.top + r.height / 2) + 'px';
    fxLayer().appendChild(el);
    setTimeout(() => el.remove(), 2400);
  }
  sound.play('tick'); setTimeout(() => sound.play('tick'), 140); setTimeout(() => sound.play('tick'), 280);
  if (mine) { gws.vibrate([90, 60, 90, 60, 90]); toast(`${e.from}님이 빨리빨리! 하고 재촉해요`, 'info'); }
}
const SET_NO = new Set(Object.values(SET_AV));
socket.on('emote', (e) => {
  if (catchingUp() && !(document.hidden && e.kind === 'hurry')) return; // 나가 있던 동안 온 표정은 넘김
  if (e.kind === 'hurry') return showHurry(e);
  const kind = EMOTE_ALIAS[e.kind] || e.kind;
  const def = EMOTES.find((x) => x[0] === kind) || CHAR_EMOTE_LIST.find((x) => x[0] === kind);
  if (!def || S.view !== 'room' || (S.muted && S.muted.has(e.id))) return;
  if (S.emoteOff && !(S.state && S.state.me && S.state.me.id === e.id)) return; // 표정 꺼 둠: 내가 보낸 것만 보임
  // 오목: 판을 가리지 않게 그 사람 이름표 오른쪽에 작게 / 카드 게임: 자리 위에
  const chip = document.querySelector(`.omok-player[data-id="${e.id}"]`);
  const seat = chip || document.querySelector(`.seat[data-id="${e.id}"] .seat-av`) || (S.state && S.state.me && S.state.me.id === e.id ? document.querySelector('.me-name') : null);
  if (!seat) return;
  const el = document.createElement('div');
  el.className = `fx-emote fx-emote-${kind} ${chip ? 'fx-emote-side' : ''}`;
  el.dataset.from = e.id;
  el.innerHTML = `${emoteImg(kind, SET_NO.has(e.set) ? e.set : 0)}<span class="emote-say">${def[1]}</span>`;
  const r = seat.getBoundingClientRect();
  el.style.left = (chip ? Math.min(innerWidth - 30, r.right + 26) : r.left + r.width / 2) + 'px';
  el.style.top = Math.max(chip ? 0 : 146, r.top + r.height / 2) + 'px'; // 맨 윗자리 표정이 화면 위로 잘리지 않게
  fxLayer().appendChild(el);
  setTimeout(() => el.remove(), 2400);
  sound.play('pop');
  // 전용 목소리 캐릭터(재욱)가 보낸 일반 표정은 그 캐릭터 목소리로 (특수 표정은 원래 전용 소리)
  const own = EMOTES.includes(def) ? voiceOf(e.id) : '';
  if (def[3]) setTimeout(() => sound.play(own ? 'e_' + kind : def[3], 1, own), 120);
});

// 보이스톡(친구들과 계속 말하기): 홀덤 테이블 아래 도구 줄의 「보이스톡」 버튼
talk.init({
  socket, toast, esc, openModal, closeModal,
  ask: (ev, d) => new Promise((res) => { if (!socket.connected) { res({ ok: false }); return; } socket.timeout(8000).emit(ev, d, (err, r) => res(err ? { ok: false, message: '서버가 답하지 않아요 · 잠시 후 다시 해 주세요' } : r)); }),
  vibrate: (ms) => gws.vibrate(ms),
  room: () => (S.view === 'room' && S.state && gameOf(S.state) === 'holdem' ? S.state.room.code : null),
  meId: () => S.state && S.state.me && S.state.me.id,
  nameOf: (id) => { const p = S.state && S.state.players.find((x) => x.id === id); return p ? p.name : '친구'; },
  isMuted: (id) => S.muted.has(id),
});

// 홀덤 앱 설치 막대: 설치하기 전까지 방 밖 화면 아래에 늘 보인다
function syncInstallBar() {
  let bar = document.getElementById('install-bar');
  const want = HOLDEM_APP && !isStandalone() && !IS_PC && S.view !== 'room';
  if (!want) { if (bar) bar.remove(); document.body.classList.remove('has-install-bar'); return; }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'install-bar'; bar.className = 'install-bar';
    bar.innerHTML = `<img src="/img/holdem-icon-192.png?v=2" alt="" width="40" height="40"><span><b>찬덤 홀덤 앱 설치</b><small>${IS_IOS ? '사파리 공유 → 홈 화면에 추가' : '홈 화면에서 전체 화면으로 바로'}</small></span><button class="btn btn-gold btn-sm" type="button">설치</button>`;
    bar.querySelector('button').onclick = installApp;
    document.body.appendChild(bar);
    if (/[?&]install=1\b/.test(location.search) || S.wantInstall) { S.wantInstall = true; bar.classList.add('install-bar-hl'); }
  }
  document.body.classList.add('has-install-bar');
}

// ── 글 채팅: 떠 있는 '채팅' 버튼 · 채팅 창 · 자리 위 말풍선 ──
function syncChatFab() {
  const b = document.getElementById('chat-btn');
  if (S.view !== 'room' || !S.state || !b) return;
  const unread = (S.state.chat || []).filter((m) => !m.bot && m.seq > (S.chatRead || 0)).length; // AI 한마디는 안 읽음 숫자에 안 셈
  const d = b.querySelector('.dot');
  d.hidden = !unread || !!document.getElementById('chat-list');
  d.textContent = unread > 9 ? '9+' : String(unread);
}
document.addEventListener('click', (e) => { if (e.target.closest('#chat-btn')) openChat(); });
// 채팅 음소거한 사람 (이 기기에서만)
S.muted = new Set(LS.get('chandem:muted', []));
// 채팅 끄기(뮤트 모드): 말풍선·알림 소리·아래 채팅 줄을 모두 숨김 (이 기기에서만)
S.chatOff = !!LS.get('chandem:chatOff', false);
function setChatOff(on) { S.chatOff = !!on; LS.set('chandem:chatOff', S.chatOff); syncChatMini(); const b = document.getElementById('cs-off'); if (b) { b.textContent = S.chatOff ? '채팅 켜기' : '채팅 끄기'; b.classList.toggle('on', S.chatOff); } }
function setMute(id, on) {
  if (on) S.muted.add(id); else S.muted.delete(id);
  LS.set('chandem:muted', [...S.muted].slice(-50));
  if (on) { document.querySelectorAll('.fx-emote').forEach((x) => { if (x.dataset.from === id) x.remove(); }); } // 지금 나오는 것도 바로 끊음
  syncHush(); talk.syncAudio();
}
// 12/28 한 사람만 음소거 (사장님 「너무시끄럽게하는 사람있으면 바로 바로 끄게」): 자리를 눌러 뜨는 선수 카드 · 보이스톡 창
const HUSH_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>';
function hushHTML(p, st) {
  if (!p || p.isBot || (st.me && st.me.id === p.id)) return '';
  const on = S.muted.has(p.id);
  return `<div class="pc-hush"><button class="btn btn-sm btn-outline${on ? ' on' : ''}" type="button" data-hush="${esc(p.id)}">${HUSH_ICON}<span>${on ? '음소거 풀기' : '이 사람 음소거'}</span></button><small class="muted">목소리 · 표정 · 채팅이 나한테만 안 나와요</small></div>`;
}
/** 음소거한 사람 자리에 작은 표시 (다시 그리지 않고도 바로 바뀌게) */
function syncHush() {
  document.querySelectorAll('.seat[data-id]').forEach((s) => s.classList.toggle('seat-hush', S.muted.has(s.dataset.id)));
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-hush]');
  if (!b) return;
  e.preventDefault();
  const id = b.dataset.hush, on = !S.muted.has(id);
  const p = S.state && S.state.players.find((x) => x.id === id);
  setMute(id, on); syncChatMini();
  toast(on ? `${p ? p.name : '그 사람'}님을 음소거했어요 · 그 사람 자리를 누르면 풀 수 있어요` : `${p ? p.name : '그 사람'}님 소리를 다시 들어요`, 'info');
  const box = b.closest('.pc-hush');
  if (box && p) box.outerHTML = hushHTML(p, S.state);
});
const nameHue = (s) => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h % 360; };
const hhmm = (t) => { const d = new Date(t || Date.now()); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
function chatListHTML(st) {
  const meId = st.me && st.me.id;
  const list = (st.chat || []).filter((m) => !S.muted.has(m.id));
  if (!list.length) return '<li class="muted small chat-empty">아직 대화가 없어요. 먼저 한마디 해 보세요!</li>';
  return list.map((m) => `<li class="${m.id === meId ? 'mine' : ''}"><span class="cs-name" style="--h:${nameHue(m.name)}"${m.id !== meId ? ` data-who="${esc(m.id)}"` : ''}>${esc(m.name)}</span><span class="cs-time">${hhmm(m.at)}</span>
    <p>${esc(m.text)}</p></li>`).join('');
}
// 게임 화면 아래 왼쪽: 최근 채팅 두 줄 (누르면 채팅 창)
function chatMiniHTML(st) {
  const land = orientOf() === 'land';
  const list = S.chatOff ? [] : ((st && st.chat) || []).filter((m) => !S.muted.has(m.id)).slice(land ? -12 : -2);
  // 가로(PC) 넓은 칸: 채팅이 적으면 빈 검은 칸 대신 위쪽에 이번 판 진행(콜 · 레이즈 · 승리…)을 흐리게 채움
  const feed = land && list.length < 10 ? ((st && st.feed) || []).slice(-(16 - list.length)) : []; // 칸이 작으면(폰 가로) 오래된 줄은 위로 잘려 안 보임
  const fl = feed.length ? `<span class="cm-feed-head">진행 기록</span>${feed.map((e) => `<span class="cm-line cm-feed cm-${e.type}">${esc(e.text)}</span>`).join('')}${list.length || S.chatOff ? '<span class="cm-sep" aria-hidden="true"></span>' : ''}` : '';
  if (S.chatOff) return fl + '<span class="cm-empty">채팅 꺼 둠 · 눌러서 다시 켤 수 있어요</span>';
  if (!list.length) return fl + '<span class="cm-empty">채팅을 눌러 한마디 해 보세요</span>';
  return fl + list.map((m) => `<span class="cm-line"><b style="--h:${nameHue(m.name)}">${esc(m.name)}</b> ${esc(m.text)}<i class="cm-time">${hhmm(m.at)}</i></span>`).join('');
}
function syncChatMini() { const el = document.getElementById('chat-mini'); if (el && S.state) el.innerHTML = chatMiniHTML(S.state); }
function closeChat() {
  const sh = document.getElementById('chat-sheet');
  if (!sh) return;
  if (sh._off) sh._off();
  sh.classList.add('out');
  const sc = document.getElementById('chat-scrim'); if (sc) sc.remove();
  setTimeout(() => sh.remove(), 160);
  // 키보드가 밀어 올린 게임 화면을 채팅 열기 전 자리로 (키보드가 내려가는 데 시간이 걸려서 두 번)
  if (sh._back) { setTimeout(sh._back, 150); setTimeout(sh._back, 500); }
  syncChatFab();
}
function openChat() {
  const st = S.state;
  if (!st || document.getElementById('chat-sheet')) return;
  const scrim = document.createElement('div');
  scrim.id = 'chat-scrim'; scrim.className = 'chat-scrim';
  scrim.onclick = closeChat;
  const sh = document.createElement('section');
  sh.id = 'chat-sheet'; sh.className = 'chat-sheet';
  sh.innerHTML = `<div class="cs-myhand" id="cs-myhand"></div><div class="cs-head"><b>채팅</b><button type="button" class="cs-off ${S.chatOff ? 'on' : ''}" id="cs-off" aria-label="채팅 끄기 켜기">${S.chatOff ? '채팅 켜기' : '채팅 끄기'}</button><button type="button" class="cs-x" id="cs-x" aria-label="닫기">닫기</button></div>
    <ol class="chat-list cs-list" id="chat-list">${chatListHTML(st)}</ol>
    <div class="cs-quick">${['굿폴드', '나이스 핸드', 'ㅋㅋㅋ', '블러핑이지?', '잠깐만요', 'GG', '한 판만 더'].map((t) => `<button type="button" data-q="${t}">${t}</button>`).join('')}</div>
    <form class="cs-form" id="chat-form" autocomplete="off"><input class="input" name="t" maxlength="80" placeholder="메시지 (Enter로 보내기)" enterkeyhint="send"><button class="btn btn-gold">보내기</button></form>`;
  document.body.append(scrim, sh);
  const list = sh.querySelector('#chat-list');
  list.scrollTop = list.scrollHeight;
  const form = sh.querySelector('#chat-form');
  const send = async (t) => { const r = await emit('room:chat', { text: t }); if (r.ok) form.t.value = ''; };
  form.onsubmit = (e) => { e.preventDefault(); const t = form.t.value.trim(); if (t) send(t); };
  sh.querySelectorAll('[data-q]').forEach((q) => { q.onclick = () => send(q.dataset.q); });
  sh.querySelector('#cs-x').onclick = closeChat;
  sh.querySelector('#cs-off').onclick = () => { setChatOff(!S.chatOff); toast(S.chatOff ? '채팅을 껐어요 · 말풍선과 알림 소리가 안 나와요' : '채팅을 다시 켰어요', 'info'); };
  list.addEventListener('click', (e) => {
    // 12/29 줄마다 있던 음소거 버튼은 자꾸 잘못 눌려서 뺌 → 이름을 누르면 선수 카드(거기에 음소거)
    const b = e.target.closest('[data-who]');
    if (!b || !S.state.players.some((x) => x.id === b.dataset.who)) return;
    closeChat(); openSeatCard(b.dataset.who);
  });
  // 12/14 c 키보드 (사장님 「채팅칠때도 자꾸위로올라가서 불편하데」)
  //  폰은 키보드가 올라오면 '보이는 화면'만 줄이고, 글자 칸이 보이게 화면 전체를 위로 민다
  //  → 채팅 창(화면 높이의 64%)이 키보드 위 남은 칸보다 커서 윗부분(내 패 · 닫기)이 화면 밖으로 잘렸고
  //    「보내기」 · 빠른 말을 누를 때마다 글자 칸에서 커서가 빠져 키보드가 내려갔다 올라오며 화면이 위아래로 흔들렸다
  //  ① 글자 칸에 커서가 있는 동안은 채팅 창을 키보드 바로 위 보이는 칸에 딱 맞춘다 (모자라면 창 높이를 줄임 · PC 는 그대로)
  //  ② 「보내기」 · 빠른 말은 눌러도 커서를 글자 칸에 그대로 둔다 → 키보드가 안 내려감
  //  ③ 채팅을 닫으면 밀렸던 게임 화면을 열기 전 자리로 되돌린다 (closeChat)
  const vv = window.visualViewport;
  const input = form.t;
  let raf = 0;
  const fit = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      if (!sh.isConnected) return;
      const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
      sh.style.top = sh.style.height = sh.style.bottom = '';
      sh.classList.remove('kb', 'kb-tight', 'kb-tiny');
      if (vv && !IS_PC && document.activeElement === input) {
        const nat = sh.getBoundingClientRect().height; // CSS 가 정한 원래 높이
        const h = Math.round(Math.min(nat, vv.height));
        sh.style.bottom = 'auto';
        sh.style.top = Math.max(0, Math.round(vv.offsetTop + vv.height - h)) + 'px';
        sh.style.height = h + 'px';
        if (h < nat - 4 || vv.offsetTop > 0) sh.classList.add('kb');
        if (h < 300) sh.classList.add('kb-tight'); // 가로 화면 등 아주 좁으면 내 패 칸 · 빠른 말을 숨겨 대화 칸을 남김
        if (h < 220) sh.classList.add('kb-tiny');
      }
      if (atEnd) list.scrollTop = list.scrollHeight;
    });
  };
  input.addEventListener('focus', () => { fit(); setTimeout(fit, 250); setTimeout(fit, 600); });
  input.addEventListener('blur', () => setTimeout(fit, 0));
  if (vv) { vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); }
  window.addEventListener('resize', fit);
  sh._off = () => { cancelAnimationFrame(raf); if (vv) { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit); } window.removeEventListener('resize', fit); };
  // 버튼을 누를 때 커서가 버튼으로 옮겨 가지 않게 (터치 · 마우스 모두 mousedown 에서 커서가 옮겨 감) — 키보드가 닫혀 있으면 평소대로
  const keepFocus = (e) => { if (document.activeElement === input) e.preventDefault(); };
  sh.querySelectorAll('.cs-form button, [data-q]').forEach((b) => b.addEventListener('mousedown', keepFocus));
  // 채팅 열기 전 화면 위치 (닫을 때 되돌리기)
  const y0 = window.scrollY;
  sh._back = () => {
    if (document.activeElement && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) return; // 다른 글자 칸을 쓰는 중이면 그대로
    if (Math.abs(window.scrollY - y0) > 2) window.scrollTo(0, y0);
    if (document.documentElement.classList.contains('gw-ingame')) document.querySelectorAll('.game, .g-main').forEach((el) => { if (el.scrollTop) el.scrollTop = 0; });
  };
  S.chatRead = ((st.chat || []).slice(-1)[0] || { seq: 0 }).seq;
  syncChatHand();
  syncChatFab();
}
// 채팅 창을 열어도 내 패·바닥 카드·내 차례를 위에 보여 준다 (채팅하다 내 패를 못 보던 문제)
function syncChatHand() {
  const box = document.getElementById('cs-myhand');
  if (!box) return;
  const st = S.state;
  const h = st && st.hand;
  const mp = st && st.me && st.players.find((p) => p.id === st.me.id);
  if (!h || !mp || !mp.cards || h.game === 'omok') { box.hidden = true; box.innerHTML = ''; return; }
  const myTurn = h.toActId === st.me.id && !h.finished;
  const hn = mp.status !== 'folded' && h.game !== 'seotda' && mp.cards[0] !== '??' ? myHandName(mp.cards, h) : '';
  const sig = JSON.stringify([h.no, mp.cards, h.board, mp.status, myTurn, hn]);
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  box.hidden = false;
  box.innerHTML = `<div class="csh-mine ${mp.status === 'folded' ? 'folded' : ''}"><span class="csh-lbl">내 패</span>${mp.cards.map((c) => cardHTML(c, { size: 'sm' })).join('')}${hn ? `<i>${esc(hn)}</i>` : mp.status === 'folded' ? '<i>폴드</i>' : ''}</div>
    ${h.board && h.board.length ? `<div class="csh-board">${h.board.map((c) => cardHTML(c, { size: 'xs' })).join('')}</div>${h.dbl ? `<div class="csh-board">${(h.board2 || []).map((c) => cardHTML(c, { size: 'xs' })).join('')}</div>` : ''}` : ''}
    ${myTurn ? '<button type="button" class="btn btn-sm btn-gold csh-turn" id="csh-turn">내 차례! 닫고 하기</button>' : ''}`;
  const t = box.querySelector('#csh-turn');
  if (t) t.onclick = closeChat;
}
function onChat(st, first) {
  const list = st.chat || [];
  const last = (list.slice(-1)[0] || { seq: 0 }).seq;
  if (first || S.chatSeen === undefined) { S.chatSeen = last; S.chatRead = Math.max(S.chatRead || 0, last); syncChatFab(); return; }
  const fresh = list.filter((m) => m.seq > S.chatSeen);
  S.chatSeen = last;
  const box = document.getElementById('chat-list');
  // 12/14 c: 전엔 판이 움직일 때마다(새 말이 없어도) 대화 목록을 다시 그리고 맨 아래로 끌어내려서, 위의 말을 읽다가도 자꾸 튀었다
  //  → 새 말이 왔을 때만 다시 그림 · 맨 아래를 보고 있었거나 내가 쓴 말이면 맨 아래로, 위를 읽는 중이면 그 자리 그대로
  if (box && fresh.length) {
    const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    const mine = fresh.some((m) => st.me && m.id === st.me.id);
    const y = box.scrollTop;
    box.innerHTML = chatListHTML(st);
    box.scrollTop = atEnd || mine ? box.scrollHeight : y;
  }
  if (box) S.chatRead = last;
  const shown = S.chatOff || S.quiet ? [] : fresh.filter((m) => !S.muted.has(m.id));
  for (const m of shown) chatBubble(m);
  // 다른 사람이 채팅하면 '띠링' (채팅 창을 열어 둬도)
  if (shown.some((m) => !m.bot && !(st.me && m.id === st.me.id))) sound.play('msg'); // AI 한마디는 소리 없이
  syncChatFab();
  syncChatMini();
}
function chatBubble(m) {
  if (S.view !== 'room') return;
  // 내가 쓴 말은 말풍선을 띄우지 않는다 (내 패를 가려서) — 아래 채팅 줄에 보임
  if (S.state && S.state.me && S.state.me.id === m.id) return;
  const seat = document.querySelector(`.seat[data-id="${m.id}"] .seat-av`);
  // 자리가 없는 사람(죽어서 관전으로 빠진 사람·관전자)의 말은 테이블 가운데 띄우지 않고 채팅창에만
  if (!seat) return;
  document.querySelectorAll(`.fx-chat[data-from="${CSS.escape(String(m.id))}"]`).forEach((x) => x.remove()); // 같은 사람 말풍선은 새 것만
  const el = document.createElement('div');
  el.className = 'fx-chat';
  el.dataset.from = m.id;
  el.innerHTML = `${esc(m.text.length > 28 ? m.text.slice(0, 27) + '…' : m.text)}`;
  const r = seat.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  let top = Math.max(50, r.top - 2);
  // 내 카드 위로 올라가면 비켜서 위쪽으로
  const myc = document.querySelector('.seat-me .seat-mycards');
  if (myc) { const c = myc.getBoundingClientRect(); if (Math.abs(cx - (c.left + c.width / 2)) < c.width && r.top - 2 > c.top && r.top - 40 < c.bottom) top = Math.max(50, c.top - 6); }
  el.style.left = cx + 'px';
  el.style.top = top + 'px';
  fxLayer().appendChild(el);
  fitBubble(el, cx, top, 1.1, m.id);
  setTimeout(() => el.remove(), 4200);
}

// ── 소리·애니메이션 트리거 ─────────────────────────────
function tourneyEffects(st) {
  const tn = st.room.tournament;
  if (!tn) return;
  if (tn.running) {
    if (S.lastLevel && tn.level > S.lastLevel) {
      banner('▲ 블라인드 상승!', `레벨 ${tn.level} · <b>${fmt(tn.sb)}/${fmt(tn.bb)}</b>`, 'level', 2200);
      sound.play(gameOf(st) === 'holdem' ? 'turn' : 'stamp');
    }
    S.lastLevel = tn.level;
  }
  if (tn.result && tn.result.at !== S.tourneyShown) {
    const fresh = S.tourneyShown !== undefined || Date.now() + (S.clockSkew || 0) - tn.result.at < 60000;
    S.tourneyShown = tn.result.at;
    S.lastLevel = 0;
    if (!fresh) return;
    openTourneyResult(st);
    sound.play('fanfare');
    const meId = st.me && st.me.id;
    if (tn.result.ranking[0] && tn.result.ranking[0].id === meId) { coinRain(70); sound.play('coins'); }
  }
}
// 토너먼트 결과: 순위 · 상품 · 리바인 횟수 (끝나고 누가 몇 번 리바인했는지 확인용 — 대기실에서 다시 볼 수 있음)
function tourneyPrizeOf(st, res) {
  const pz = st.room.settings.prizes || [];
  const last = res.ranking.length;
  return (place) => (place <= 3 && pz[place - 1]) || (place === last && place > 1 && pz[3]) || ''; // 꼴찌 벌칙은 맨 마지막 순위에
}
function tourneyResultHTML(st, res) {
  const medal = ['', '', ''];
  const meId = st.me && st.me.id;
  const prizeOf = tourneyPrizeOf(st, res);
  const rb = res.ranking.filter((r) => r.rebuys > 0);
  const total = rb.reduce((a, r) => a + r.rebuys, 0);
  const showRb = res.rebuyOn || total > 0;
  return `
      <ol class="rank-list">${res.ranking.map((r) => `<li class="${r.id === meId ? 'is-me' : ''}"><span class="rank-medal">${medal[r.place - 1] || r.place + '위'}</span><b>${esc(r.name)}</b>${r.id === meId ? ' <span class="muted small">(나)</span>' : ''}${showRb ? `<span class="rank-rebuy ${r.rebuys ? 'on' : ''}">${r.rebuys ? `리바인 ${r.rebuys}번` : '리바인 없음'}</span>` : ''}${prizeOf(r.place) ? `<span class="rank-prize">${esc(prizeOf(r.place))}</span>` : ''}</li>`).join('')}</ol>
      ${showRb ? `<div class="rebuy-sum">${total ? `<b>리바인 합계 ${total}번</b> · ${rb.map((r) => `${esc(r.name)} ${r.rebuys}번`).join(' · ')}` : '리바인한 사람이 없어요'}</div>` : ''}`;
}
function tourneyResultText(st, res) {
  const prizeOf = tourneyPrizeOf(st, res);
  const lines = [`[찬덤 토너먼트 결과] ${res.ranking.length}명`];
  for (const r of res.ranking) lines.push(`${r.place}위 ${r.name}${r.rebuys ? ` · 리바인 ${r.rebuys}번` : ''}${prizeOf(r.place) ? ` · ${prizeOf(r.place)}` : ''}`);
  const total = res.ranking.reduce((a, r) => a + (r.rebuys || 0), 0);
  if (res.rebuyOn || total) lines.push(`리바인 합계 ${total}번`);
  return lines.join('\n');
}
function openTourneyResult(st) {
  const res = st.room.tournament && st.room.tournament.result;
  if (!res) return;
  openModal('토너먼트 결과', `${tourneyResultHTML(st, res)}
      <div class="row-btns"><button class="btn btn-outline" id="tr-copy">결과 복사하기</button><button class="btn btn-gold btn-lg" data-close>확인</button></div>${S.auth && !st.room.daily && !st.room.practice && !st.room.wallet ? `<p class="muted small center">이 결과는 '기록'(토너먼트 · 친구 순위)에 저장돼요 ${recordsBtnHTML('tourney', '🏆 기록 보기')}</p>` : ''}`, (b) => {
    const c = b.querySelector('#tr-copy');
    if (c) c.onclick = async () => { try { await navigator.clipboard.writeText(tourneyResultText(st, res)); toast('결과를 복사했어요 · 단톡방에 붙여 넣어 보세요', 'ok'); } catch { toast('복사하지 못했어요', 'error'); } };
  });
}

function processEvents(st, first) {
  tourneyEffects(st);
  const feed = st.feed || [];
  const maxSeq = feed.length ? feed[feed.length - 1].seq : 0;
  if (first || S.lastSeq === null) { S.lastSeq = maxSeq; return; }
  const meId = st.me && st.me.id;
  const fresh = S.quiet ? [] : feed.filter((e) => e.seq > S.lastSeq); // 나갔다 온 동안의 일은 넘김
  S.lastSeq = Math.max(S.lastSeq, maxSeq);
  for (const p of st.players) { const v = voiceOf(p.id); if (v) sound.preloadVoice(v); }
  let delay = 0;
  for (const e of fresh) {
    if (e.type === 'info') {
      if (/번째 판 시작/.test(e.text)) {
        const n = Math.min(18, (st.hand ? st.players.filter((p) => ['inhand', 'allin'].includes(p.status)).length : 2) * 2);
        if (gameOf(st) === 'holdem') sound.play('shuffle');
        const d0 = gameOf(st) === 'holdem' ? 650 : 150;
        for (let i = 0; i < n; i++) setTimeout(() => sound.play('deal'), delay + d0 + i * 85);
      }
      continue;
    }
    if (e.type === 'allin') setTimeout(() => allinStamp(e.id), delay);
    if (e.type === 'fold' && gameOf(st) === 'holdem') foldFly(e.id);
    if (e.type === 'check' && gameOf(st) === 'holdem') setTimeout(() => knockFx(e.id), delay);
    const iWon = e.type === 'end' && e.winners && e.winners.includes(meId);
    if (e.type === 'street' || e.type === 'end') S.sdLastTo = 0;
    if (e.type === 'street' && gameOf(st) === 'holdem' && e.board) setTimeout(() => dealerBurn(e.board.length), delay);
    const sd = gameOf(st) === 'seotda';
    setTimeout(() => { if (!sd || !['fold', 'check', 'call', 'bet', 'raise', 'allin'].includes(e.type)) sound.playForEvent(e, { isMe: e.id === meId, iWon, by: voiceOf(iWon ? meId : e.id) }); else sound.play(e.type === 'fold' ? 'fold' : e.type === 'check' ? 'check' : e.type === 'allin' ? 'allin' : 'chips'); actionCallout(st, e); }, delay);
    delay += 160;
  }
  const turnId = st.hand && st.hand.toActId;
  if (turnId && turnId === meId && S.lastTurnId !== meId) {
    setTimeout(() => { if (S.state && S.state.hand && S.state.hand.toActId === meId) sound.play('myturn'); }, 200); // 앞사람 칩 소리 바로 뒤에 · 미리 눌러 둔 행동으로 벌써 넘어갔으면 안 울림
    if (sound.isUnlocked()) gws.vibrate(60);
  }
  S.lastTurnId = turnId;
}

// 폴드: 카드를 테이블 가운데(머크)로 휙 던지면 돌면서 스르륵 사라진다 (다시 그리기 전 화면에서 복사)
function foldFly(id) {
  if (gws.reduceMotion()) return;
  const seat = document.querySelector(`#g-table .seat[data-id="${id}"]`);
  const src = seat && seat.querySelector('.seat-cards, .seat-mycards');
  const board = document.querySelector('#g-table .board') || document.getElementById('g-table');
  if (!src || !board) return;
  const to = centerOf(board);
  [...src.querySelectorAll('.card')].forEach((c, i) => {
    const r = c.getBoundingClientRect();
    if (!r.width) return;
    const g = c.cloneNode(true);
    g.classList.remove('card-deal', 'card-flip', 'card-hl');
    g.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;--w:${r.width}px;margin:0;z-index:5;pointer-events:none;animation:none`;
    fxLayer().appendChild(g);
    const dx = to.x - (r.left + r.width / 2) + (i ? 10 : -10); const dy = to.y - (r.top + r.height / 2);
    const spin = (i ? 1 : -1) * (150 + Math.random() * 60);
    g.animate([
      { transform: 'translate(0,0) rotate(0deg) scale(1)', opacity: 1 },
      { transform: `translate(${dx * 0.8}px,${dy * 0.8}px) rotate(${spin * 0.8}deg) scale(.85)`, opacity: 0.95, offset: 0.6 },
      { transform: `translate(${dx}px,${dy}px) rotate(${spin}deg) scale(.7)`, opacity: 0 },
    ], { duration: 720, delay: i * 70, easing: 'cubic-bezier(.2,.75,.3,1)', fill: 'both' }).onfinish = () => g.remove();
    setTimeout(() => g.remove(), 1200 + i * 70); // 움직임이 얼어도 남지 않게
  });
}
// 체크: 주먹으로 테이블을 탁탁 (자리 아래 물결 두 번)
function knockFx(id) {
  if (gws.reduceMotion()) return;
  const av = document.querySelector(`#g-table .seat[data-id="${id}"] .seat-av`);
  if (!av) return;
  const c = centerOf(av);
  // 오프라인처럼: 손가락으로 테이블을 '톡, 톡' (주먹 그림 없이, 펠트에 작은 물결만)
  const t = document.getElementById('g-table');
  const tc = t ? centerOf(t) : c;
  const hx = c.x + (tc.x - c.x) * 0.28; const hy = c.y + (tc.y - c.y) * 0.28 + 6;
  [0, 165].forEach((d) => setTimeout(() => {
    const r = document.createElement('div');
    r.className = 'fx-knock';
    r.style.left = hx + 'px'; r.style.top = (hy + 10) + 'px';
    fxLayer().appendChild(r);
    setTimeout(() => r.remove(), 650);
  }, d));
}

// 딜러가 카드 한 장을 버리고(번) 바닥 카드를 펼치는 모습 + '플랍 · 턴 · 리버' 안내
function dealerBurn(n) {
  if (gws.reduceMotion()) return;
  const board = document.querySelector('#g-table .board');
  if (!board) return;
  const b = board.getBoundingClientRect();
  const card = document.createElement('div');
  card.className = 'fx-burn card card-sm card-back';
  card.innerHTML = '<span class="card-back-mark">찬</span>';
  card.style.left = (b.left + b.width / 2) + 'px'; card.style.top = (b.top - 30) + 'px';
  fxLayer().appendChild(card);
  card.animate([{ transform: 'translate(-50%,-50%) rotate(0deg)', opacity: 0 }, { transform: 'translate(-50%,-50%) rotate(0deg)', opacity: 1, offset: 0.2 }, { transform: `translate(calc(-50% + ${b.width / 2 + 10}px), -50%) rotate(25deg) scale(.8)`, opacity: 0 }], { duration: 600, easing: 'ease-in', fill: 'both' }).onfinish = () => card.remove();
  setTimeout(() => card.remove(), 1100);
  const tag = document.createElement('div');
  tag.className = 'fx-street';
  tag.textContent = { 3: '플랍', 4: '턴', 5: '리버' }[n] || '';
  tag.style.left = (b.left + b.width / 2) + 'px'; tag.style.top = (b.top - 8) + 'px';
  fxLayer().appendChild(tag);
  setTimeout(() => tag.remove(), 1300);
}

function flyPotTo(winners) {
  setTimeout(() => {
    const pot = document.querySelector('.pot-chip');
    if (!pot) return;
    for (const w of winners || []) {
      const seat = document.querySelector(`.seat[data-id="${w}"]`);
      if (!seat) continue;
      const a = pot.getBoundingClientRect();
      const b = seat.getBoundingClientRect();
      const el = document.createElement('div');
      el.className = 'fly-chip';
      el.style.left = a.left + a.width / 2 + 'px';
      el.style.top = a.top + a.height / 2 + 'px';
      document.body.appendChild(el);
      requestAnimationFrame(() => {
        el.style.transform = `translate(${b.left + b.width / 2 - (a.left + a.width / 2)}px, ${b.top + b.height / 2 - (a.top + a.height / 2)}px) scale(.7)`;
        el.style.opacity = '0.2';
      });
      setTimeout(() => el.remove(), 900);
    }
  }, 350);
}

// ── 화면 그리기 ───────────────────────────────────────
// 다른 화면으로 바뀔 때만 살짝 페이드 인 (같은 화면을 다시 그릴 때는 그대로)
function animateIn(soft) {
  if (gws.reduceMotion()) return;
  const cls = soft ? 'view-in-soft' : 'view-in';
  $app.classList.remove('view-in', 'view-in-soft');
  void $app.offsetWidth;
  $app.classList.add(cls);
  clearTimeout(animateIn.t);
  animateIn.t = setTimeout(() => $app.classList.remove(cls), 400);
}
function render() {
  // 찬덤 홀덤 앱엔 게임월드 첫 화면이 없음 — 방에서 나오기 · 처음 화면으로 · 뒤로가 모두 홀덤 로비로 (12/10 i)
  if (HOLDEM_APP && S.view === 'home') { S.view = 'gamehome'; S.game = 'holdem'; }
  const vkey = S.view === 'room' ? 'room:' + (S.state ? S.state.room.phase : '-') : S.view;
  if (vkey !== S.lastVKey) { const first = !S.lastVKey || S.lastVKey === 'boot'; S.lastVKey = vkey; if (!first || vkey !== 'home') animateIn(S.view === 'room'); }
  if (S.view !== 'room') S.gameMounted = false;
  if (S.view !== 'room' && S.fsOn) { S.fsOn = false; if (document.fullscreenElement && !dirLocked()) document.exitFullscreen().catch(() => {}); setTimeout(() => applyOrient(true), 400); }
  if (S.landLock && document.fullscreenElement && S.orientLock !== wantDir()) portLockApply(); // 가로 고정: 홀덤 판이 열리면 가로 · 방을 나오면 다시 세로 (전체 화면은 그대로)
  applyOrient(); // 설치한 앱: 게임방을 나오면 다시 세로로 (바뀔 때만 잠금)
  document.body.dataset.theme = S.view === 'room' && S.state ? gameOf(S.state) : S.view === 'home' || S.view === 'admin' ? 'hub' : (S.game || 'holdem');
  document.body.classList.toggle('in-room', S.view === 'room');
  { // 게임 화면(대기실 말고): 아이폰 설치 앱에서 화면을 제자리에 고정 (style.css 의 gw-ingame)
    const ing = S.view === 'room' && !!S.state && S.state.room.phase !== 'lobby';
    const was = document.documentElement.classList.contains('gw-ingame');
    document.documentElement.classList.toggle('gw-ingame', ing);
    if (ing && !was) setTimeout(unshiftApp, 0);
  }
  syncChatFab();
  syncInstallBar();
  if ((S.view === 'home' || S.view === 'gamehome') && S.playedRoom) { S.playedRoom = false; setTimeout(() => maybeInstallNudge(), 1200); }
  if (S.view !== 'boot') setTimeout(checkInstalledApp, 800);
  // 배경음악: 메인은 메인 곡, 게임 화면·게임방은 그 게임 곡
  const th = document.body.dataset.theme;
  sound.setTrack(th === 'hub' ? 'bgm_hub' : th === 'holdem' ? 'bgm_holdem' : 'bgm_' + th);
  switch (S.view) {
    case 'boot': $app.innerHTML = `<div class="center-screen">${logoHTML()}<p class="muted">불러오는 중…</p></div>`; break;
    case 'home': renderHome(); break;
    case 'gamehome': renderGameHome(); break;
    case 'create': renderCreate(); break;
    case 'practice': renderPractice(); break;
    case 'join': renderJoin(); break;
    case 'pending': renderPending(); break;
    case 'message': renderMessage(); break;
    case 'admin': P.renderAdmin(); break;
    case 'room':
      if (!S.state) { $app.innerHTML = `<div class="center-screen">${logoHTML()}<p class="muted">방에 들어가는 중…</p></div>`; break; }
      if (S.state.room.phase === 'lobby') renderLobby(); else renderGame();
      break;
    default: break;
  }
}

function logoHTML(small = false) {
  // 찬덤 홀덤 앱(또는 홀덤 방): 게임월드 대신 찬덤 홀덤 이름표
  if (HOLDEM_APP || (S.state && gameOf(S.state) === 'holdem')) return `<div class="logo ${small ? 'logo-sm' : ''}"><img class="logo-icon" src="/img/holdem-icon-192.png?v=2" alt="" onerror="this.remove()"><div class="logo-text"><span class="logo-ko">찬덤 홀덤</span>${small ? '' : '<span class="logo-en">CHANDEM HOLDEM</span>'}</div></div>`;
  return `<div class="logo ${small ? 'logo-sm' : ''}">
    <img class="logo-icon" src="/img/gw2-icon-192.png" alt="" onerror="this.remove()">
    <div class="logo-text">${small ? '<span class="logo-ko">게임월드</span>' : '<span class="logo-ko logo-pop" data-text="찬이의 게임월드">찬이의 게임월드</span>'}<span class="logo-en">CHAN'S GAME WORLD</span></div>
  </div>`;
}

const GAME_INFO = {
  langbang: { name: '랑방 대전', icon: '', sub: '스테이지 디펜스 · 30스테이지 · 랭킹', tag: '우리 모임에 쳐들어오는 진상들을 때려잡자', href: '/langbang/', best: true },
  holdem: { name: '찬덤 홀덤', icon: '♠', sub: '노리밋 홀덤 · 온라인 테이블 · 실력 티어', tag: '카드 2장 + 바닥 5장, 최고의 5장으로 승부' },
  seotda: { name: '섯다', icon: '', sub: '화투 두 장 · 광땡 · 땡잡이', tag: '두 장의 화투로 끗발 대결, 기세로 밀어붙여라' },
  omok: { name: '오목', icon: '', sub: '1:1 대국 · AI · 티어', tag: '다섯 알을 먼저 잇는 사람이 승리' },
  // 강성구 키우기: 따로 있는 사이트(Vercel)로 이동 · 같은 탭 (뒤로 가기로 게임월드에 돌아옴)
  sunggu: { name: '강성구 키우기', icon: '', sub: '외모 65세 서울역 거지 강성구를 28세 존잘로! 육성 시뮬 · 결말 88개 · 게임월드 계정 랭킹', tag: '외모 65세 서울역 거지 강성구를 28세 존잘로!', href: 'https://sunggu-game.vercel.app' },
};
const GAME_RULES = {
  holdem: '<p>각자 카드 2장을 받고, 바닥에 5장이 차례로 깔려요. 7장 중 가장 좋은 5장으로 족보를 겨뤄요.</p><p>베팅: 체크(넘기기) · 콜(따라가기) · 레이즈(올리기) · 폴드(포기) · 올인</p><p>토너먼트는 시간마다 블라인드가 올라가고, 칩을 다 잃으면 탈락해요.</p>',
  seotda: '<p><b>두 장 섯다</b>: 모두 판돈을 내고 화투 두 장씩 받아요. 한 바퀴 베팅한 뒤 족보가 높은 사람이 판돈을 가져가요.</p><p><b>세 장 섯다</b>: 두 장을 받고 1차 베팅, 한 장을 더 받고 2차 베팅. 세 장 중 가장 좋은 두 장으로 승부해요(자동으로 골라 줘요). 방 설정 <b>세장섯다 공개</b>가 <b>한 장 공개</b>(기본)면: 두 장을 받자마자 한 장을 골라 모두에게 공개(10초, 안 고르면 낮은 카드), 1차 베팅 → 세 번째 카드(뒷면) → 2차 베팅 → 세 장 중 두 장을 직접 골라 승부(10초, 안 고르면 가장 좋은 두 장). <b>공개 없음</b>이면 쇼다운 전까지 아무 카드도 공개되지 않고 두 장은 자동으로 골라요. 내 화면에 앞면으로 보이는 카드는 나만 봐요.</p><p>베팅: 다이(포기) · 체크 · 삥(판돈만큼) · 콜 · 따당(두 배) · 하프(판의 절반 더) · 올인</p><p>족보는 게임 안의 <b>족보표</b>에서 볼 수 있어요. 구사가 나오면 판돈을 걸고 재경기해요.</p>',
  omok: '<p>흑이 먼저 두고, 가로·세로·대각선으로 <b>정확히 다섯 알</b>을 먼저 이으면 이겨요.</p><p>흑은 <b>삼삼</b>(열린 3이 두 개 생기는 자리)에 둘 수 없어요. 흑의 여섯 알(장목)은 승리가 아니에요.</p><p>로그인하면 대국마다 점수가 오르내리고 티어가 정해져요.</p>',
};
// ── 게임 그림: 랑방 대전은 내 진행 챕터(langbang:chapter, 랑방 화면이 저장)에 맞는 키 아트 ──
const lbChapter = () => { const n = Math.trunc(Number(LS.get('langbang:chapter', 1))); return n >= 1 && n <= 8 ? n : 1; }; // (8장까지 · 키 아트가 없으면 뒤의 기본 그림)
// 시즌 테마 (할로윈 등): 랑방 화면이 적어 둔 시즌 키 아트 — 끝나는 시각이 지나면 원래 챕터 그림
const lbSeasonArt = () => { const v = LS.get('langbang:seasonArt', null); return v && typeof v.art === 'string' && /^\/img\/lb\/season\/[a-z0-9_]+\.webp(\?v=\d+)?$/.test(v.art) && Date.now() < Number(v.until) ? v.art : ''; };
const gameArt = (g) => (g === 'langbang' ? lbSeasonArt() || `/img/lb/keyart${lbChapter()}.webp` : `/img/games/${g}.webp`);
// 키 아트가 없으면 뒤에 깔린 기본 그림이 보인다
const gameArtCSS = (g) => (g === 'langbang' ? `url('${gameArt(g)}'), url('/img/games/langbang.webp')` : `url('${gameArt(g)}')`);
function gameCardArtHTML(k) {
  if (k !== 'langbang' || lbSeasonArt()) return `<span class="gc-art" style="background-image:${gameArtCSS(k)}"></span>`;
  // 챕터가 바뀌었으면 예전 그림에서 새 그림으로 부드럽게 바뀌게
  const cur = lbChapter();
  const prev = Number(LS.get('gw:lbArtShown', 0));
  LS.set('gw:lbArtShown', cur);
  if (!prev || prev === cur || prev < 1 || prev > 8) return `<span class="gc-art" style="background-image:${gameArtCSS(k)}"></span>`;
  return `<span class="gc-art" style="background-image:url('/img/lb/keyart${prev}.webp'), url('/img/games/langbang.webp')"></span>`
    + `<span class="gc-art gc-art-next" style="background-image:${gameArtCSS(k)}"></span>`;
}
// 다른 탭·뒤로 오기로 챕터가 바뀐 채 메인이 보이면 카드 그림만 다시
window.addEventListener('storage', (e) => { if ((e.key === 'langbang:chapter' || e.key === 'langbang:seasonArt') && S.view === 'home') render(); });

// ── 게임 들어가기: 메인이 살짝 작아지며 사라지고 → 게임 그림 로딩 화면 → 게임 화면 ──
const GAME_ASSETS = { holdem: ['/img/felt.webp'], seotda: ['/img/bg-seotda.webp', '/img/felt-seotda.webp'], omok: ['/img/bg-omok.webp'], langbang: [] };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const preloadImg = (src) => new Promise((res) => { const i = new Image(); i.onload = i.onerror = () => res(); i.src = src; });
function enterGame(g) { S.game = g; LS.set('chandem:game', g); nav('/'); S.view = 'gamehome'; render(); }
// 강성구 키우기(따로 있는 사이트): 게임월드 로그인으로 만든 출입증을 주소 # 뒤에 붙여 넘긴다 (서버로는 안 감)
async function sungguPass() {
  if (!S.auth) return null;
  try {
    const r = await Promise.race([fetch('/api/sunggu/pass', { method: 'POST', headers: { authorization: 'Bearer ' + S.auth }, cache: 'no-store' }).then((x) => x.json()), wait(4000).then(() => null)]);
    return r && r.ok ? r : null;
  } catch { return null; }
}
async function goSunggu() {
  S.sgNext = false;
  const r = await sungguPass();
  if (!r) { toast('강성구 키우기로 로그인을 넘기지 못했어요. 다시 해 주세요', 'error'); return; }
  toast(`${r.nickname}님으로 강성구 키우기에 로그인해요`, 'ok');
  setTimeout(() => { location.href = GAME_INFO.sunggu.href + '#sgt=' + encodeURIComponent(r.pass); }, 500);
}
async function launchGame(g) {
  const info = GAME_INFO[g];
  if (!info || S.launching) return;
  if (g === 'sunggu' && S.auth) { S.launching = true; const r = await sungguPass(); S.launching = false; location.href = info.href + (r ? '#sgt=' + encodeURIComponent(r.pass) : ''); return; }
  if (gws.reduceMotion()) { if (info.href) location.href = info.href; else enterGame(g); return; }
  S.launching = true;
  if (info.href) {
    // 랑방 대전은 자기 로딩 화면이 있어서: 메인 로딩 화면 없이 짧게 어두워졌다가 바로 이동 (하얀 번쩍임 없게)
    document.documentElement.classList.add('gw-leave-dark');
    setTimeout(() => { location.href = info.href; }, 220);
    return;
  }
  $app.classList.add('view-out');
  const ov = document.createElement('div');
  ov.className = 'gw-loader';
  ov.setAttribute('role', 'status');
  ov.innerHTML = `<div class="gl-art" style="background-image:${gameArtCSS(g)}"></div><div class="gl-shade"></div>
    <div class="gl-box"><span class="gl-icon">${P.hubIcon(HUB_GAME_ICON[g] || 'cards', 'hic-lg')}</span><span class="logo-pop gl-name" data-text="${esc(info.name)}">${esc(info.name)}</span>
      <div class="gl-bar"><i></i></div><small>${esc(info.tag)}</small></div>`;
  document.body.appendChild(ov);
  requestAnimationFrame(() => ov.classList.add('show'));
  const bar = ov.querySelector('.gl-bar i');
  const jobs = [gameArt(g), ...(GAME_ASSETS[g] || [])].map(preloadImg);
  if (info.href) jobs.push(fetch(info.href).then((r) => r.text()).catch(() => {})); // 랑방 대전 페이지를 미리 받아 둔다
  let n = 0;
  jobs.forEach((j) => j.then(() => { n++; bar.style.width = Math.round((n / jobs.length) * 85) + '%'; }));
  requestAnimationFrame(() => { bar.style.width = '12%'; });
  await Promise.all([Promise.race([Promise.all(jobs), wait(2500)]), wait(info.href ? 750 : 650)]);
  bar.style.width = '100%';
  if (info.href) { await wait(140); location.href = info.href; return; } // 로딩 화면은 그대로 두고 이동 (랑방 쪽이 페이드 인)
  await wait(120);
  ov.classList.add('hide'); // 먼저 터치를 통과시키고
  $app.classList.remove('view-out');
  enterGame(g);
  setTimeout(() => ov.remove(), 320);
  S.launching = false;
}

// 게임별 입장 화면
// ── 지금 열린 방 목록 (5초마다 새로고침) ──────────────
function roomItemHTML(r) {
  const info = GAME_INFO[r.game] || GAME_INFO.holdem;
  const full = r.players >= r.maxPlayers;
  const status = r.practice ? 'AI 상대' : r.phase === 'playing' ? (r.tournament ? '토너먼트 중' : `게임 중${r.handNo ? ` · ${r.handNo}판째` : ''}`) : '대기 중';
  const sub = r.game === 'seotda' ? ` · ${r.cards === 3 ? '세 장' : '두 장'}` : '';
  const canJoin = !r.practice && !full && !(r.tournament && r.phase === 'playing');
  return `<div class="lr-item">
    <span class="lr-icon">${P.hubIcon(HUB_GAME_ICON[r.game] || 'spade')}</span>
    <div class="lr-main"><b>${esc(r.hostName || '방장')}님의 ${info.name}${sub}</b>${r.hasPassword ? P.hubIcon('lock', 'hic-xs') : ''}
      <small>${status} · ${r.players}/${r.maxPlayers}명${r.spectators ? ` · 관전 ${r.spectators}` : ''}${r.bots ? ` · ${r.game === 'holdem' ? '상주' : '봇'} ${r.bots}` : ''}${r.dbl ? ` · <b class="lr-b27">더블 보드 ${esc(DBL_NAMES[r.dbl] || '')}</b>` : ''}${r.bounty27 ? ' · <b class="lr-b27">27 바운티</b>' : ''}${r.bomb ? ` · <b class="lr-b27">밤팟 ${bombEvery(r.bomb)}</b>` : ''}</small></div>
    <div class="lr-btns">
      <button class="btn btn-sm btn-outline" data-watch="${esc(r.code)}">관전</button>
      ${canJoin ? `<button class="btn btn-sm btn-gold" data-enter="${esc(r.code)}">${r.phase === 'playing' ? '참가 신청' : '참가'}</button>` : ''}
    </div></div>`;
}
async function loadRoomList(game) {
  const box = document.querySelector('#live-rooms .lr-list');
  if (!box) return false;
  try {
    const r = await (await fetch('/api/rooms' + (game ? `?game=${encodeURIComponent(game)}` : ''), { cache: 'no-store' })).json();
    const list = (r.rooms || []).filter((x) => !x.practice || x.phase === 'playing');
    const friends = game === 'holdem' ? list.filter((x) => !x.practice) : list;
    box.innerHTML = friends.length ? friends.map(roomItemHTML).join('') : `<p class="muted small">${game === 'holdem' ? '지금 열린 친구 방이 없어요 · <b>방 만들기</b>를 누르고 카톡으로 링크를 보내 보세요!' : '지금 열린 방이 없어요. 방을 만들어 친구를 불러 보세요!'}</p>`;
  } catch { box.innerHTML = '<p class="muted small">목록을 불러오지 못했어요</p>'; }
  box.querySelectorAll('[data-watch],[data-enter]').forEach((b) => {
    b.onclick = () => {
      S.wantSpectate = !!b.dataset.watch;
      nav('/r/' + (b.dataset.watch || b.dataset.enter));
      boot();
    };
  });
  return true;
}
function startRoomList(game) {
  clearInterval(S.roomListTimer);
  loadRoomList(game);
  S.roomListTimer = setInterval(async () => { if (!(await loadRoomList(game))) clearInterval(S.roomListTimer); }, 5000);
}

function renderGameHome() {
  const g = S.game || 'holdem';
  if (g === 'holdem') { renderHoldemLobby(); return; }
  const info = GAME_INFO[g];
  $app.innerHTML = `
  <main class="home game-home">
    <div class="top-bar"><button class="btn btn-sm btn-outline" id="to-hub">‹ 게임 선택</button>${SHARE_BTN}</div>
    ${g === 'holdem' ? '' : S.info && S.info.accounts === false ? '' : RK.hallHTML(g)}
    <div class="gh-hero" style="background-image:url('${g === 'holdem' ? '/img/holdem/hero2.webp' : `/img/games/${g}.webp`}')"><div class="gh-shade"></div>
      <div class="gh-title"><span class="gh-icon">${P.hubIcon(HUB_GAME_ICON[g] || 'cards', 'hic-lg')}</span><h1>${info.name}</h1><p>${info.tag}</p>
      ${g === 'holdem' ? '<div class="gh-chips"><span>토너먼트</span><span>최대 9명</span><span>채팅</span><span>AI 연습</span></div>' : ''}</div>
    </div>
    <section class="panel">
      <button class="btn btn-gold btn-lg" id="go-create">친구와 방 만들기</button>
      <button class="btn btn-outline btn-lg" id="go-practice">${g === 'omok' ? '혼자 대국하기' : '혼자 연습하기'}</button>
      <div class="row">
        <button class="btn btn-ghost grow" id="go-rules">게임 방법</button>
        ${g === 'omok' ? '<button class="btn btn-ghost grow" id="go-rank">랭킹</button>' : ''}
      </div>
    </section>
    <div id="gh-myrooms"></div>
    <section class="panel live-rooms" id="live-rooms"><h2 class="sec-title">지금 열린 ${info.name} 방</h2><div class="lr-list"><p class="muted small">불러오는 중…</p></div></section>
    ${g === 'holdem' && !(S.info && S.info.accounts === false) ? RK.hallHTML(g) : ''}
    <p class="fine">${g === 'omok' ? '로그인하면 대국 결과로 티어가 올라가요.' : '칩은 현금 가치가 없는 친목용 점수예요. 입금·출금·환전 기능은 없어요.'}</p>
  </main>`;
  bindCommon();
  startRoomList(g);
  loadMyRooms('gh-myrooms', g);
  if (document.getElementById('hall')) RK.loadHall(g);
  $app.querySelector('#to-hub').onclick = () => { S.view = 'home'; nav('/'); render(); };
  $app.querySelector('#go-create').onclick = () => { nav('/'); S.view = 'create'; render(); };
  $app.querySelector('#go-practice').onclick = () => { nav('/'); S.view = 'practice'; render(); };
  $app.querySelector('#go-rules').onclick = () => openModal(`${info.name} 게임 방법`, `<div class="rules">${GAME_RULES[g]}</div>`);
  const rk = $app.querySelector('#go-rank');
  if (rk) rk.onclick = () => (S.info && S.info.accounts === false ? toast('랭킹은 로그인 기능이 켜지면 볼 수 있어요') : openRanking());
}

// ── 메인(허브): 모바일 게임 런처처럼 ──
const HUB_GAME_ICON = { holdem: 'spade', seotda: 'hwatu', omok: 'omok', langbang: 'cards', sunggu: 'sunggu' };
// 홀덤 앱처럼 첫 화면이 로그인 확인보다 먼저 그려지면 '로그인' 버튼이 남는다 → 확인 끝나면 그 버튼만 바꾼다
function refreshAcctBtn() {
  const ab = document.getElementById('acct-btn');
  if (!ab) return;
  const t = document.createElement('div'); t.innerHTML = hubAcctHTML();
  const nb = t.firstElementChild; if (!nb) return;
  ab.replaceWith(nb);
  nb.onclick = () => (S.user ? openProfile() : openLogin());
}
function hubAcctHTML() {
  if (S.info && S.info.accounts === false) return '<span></span>';
  if (!S.user) return `<button class="hub-acct tap" id="acct-btn">${P.hubIcon('lock')}<b>로그인</b></button>`;
  const t = tierOf(S.user.stats.omok.rating);
  return `<button class="hub-acct tap is-user ${S.user.isMaster ? 'is-master' : ''}" id="acct-btn" title="내 전적">${S.user.isMaster ? P.hubIcon('crown') : `<span class="acct-dot" style="--tc:${t.color}"></span>`}<b class="acct-name">${esc(S.user.nickname)}</b></button>`;
}
// (랑방 시즌 키 아트가 걸려 있으면 평소 타이틀 영상은 덮지 않게 뺀다)
// 첫 화면 게임 카드: 랑방 대전(크게) → 찬덤 홀덤 · 강성구 키우기(반반 'pair') → 섯다 · 오목(작게 'mini') — 스크롤 없이 한눈에
function hubCardHTML(k, g, size = '') {
  const hero = k === 'langbang';
  const rm = gws.reduceMotion();
  const media = hero
    ? `${gameCardArtHTML(k)}${rm || lbSeasonArt() ? '' : '<video class="gc-video" muted loop playsinline preload="metadata" poster="/img/lb/title_poster.jpg?v=3" aria-hidden="true" disablepictureinpicture><source src="/img/lb/title_loop.mp4?v=3" type="video/mp4"></video>'}`
    : gameCardArtHTML(k);
  const title = hero
    ? '<img class="gc-logo" src="/img/lb/logo_langbang.webp" alt="랑방 대전" onerror="this.replaceWith(Object.assign(document.createElement(\'b\'),{className:\'gc-title\',textContent:\'랑방 대전\'}))">'
    : GAME_LOGO[k] ? `<img class="gc-logo gc-logo-${k}" src="${GAME_LOGO[k]}" alt="${esc(g.name)}" draggable="false">` : `<b class="gc-title">${esc(g.name)}</b>`;
  return `
    <button class="game-card hub-card game-card-${k} ${hero ? 'is-hero' : ''} ${size ? 'is-' + size : ''} ${g.best ? 'is-best' : ''} tap" data-game="${k}">
      ${media}
      <span class="gc-shade"></span>
      ${g.best ? '<span class="gc-ribbon" aria-label="베스트 게임"><span>BEST</span></span>' : ''}
      <span class="gc-body">
        <span class="gc-head">${hero ? '' : `<span class="gc-badge">${P.hubIcon(HUB_GAME_ICON[k])}</span>`}${title}</span>
        <small class="gc-sub">${esc(g.sub)}</small>
        <span class="gc-chips" data-live="${k}">${hero ? '<span class="gc-chip">혼자 즐기는 스테이지 디펜스</span>' : '<span class="gc-chip">지금 바로 시작</span>'}</span>
      </span>
      <span class="gc-enter">입장${P.hubIcon('arrow', 'hic-sm')}</span>
    </button>`;
}
// 게임 카드에 '지금 열린 방 · 몇 명' 표시
async function loadHubLive() {
  try {
    const r = await (await fetch('/api/rooms', { cache: 'no-store' })).json();
    const by = {};
    for (const x of r.rooms || []) {
      if (x.practice) continue;
      const g = (by[x.game] = by[x.game] || { rooms: 0, players: 0 });
      g.rooms++; g.players += x.players - (x.bots || 0);
    }
    for (const k of ['holdem', 'seotda', 'omok']) {
      const el = document.querySelector(`[data-live="${k}"]`);
      if (!el) continue;
      const v = by[k];
      el.innerHTML = v ? `<span class="gc-chip is-live"><i class="live-dot"></i>방 ${v.rooms}개</span><span class="gc-chip">${v.players}명 플레이 중</span>` : '<span class="gc-chip">지금 바로 시작</span>';
    }
  } catch {}
}
// 누를 때: 살짝 눌리고 물결 + 딸깍 소리 (메인 화면)
document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.hub2 .tap');
  if (!el) return;
  if (!gws.reduceMotion()) {
    const r = el.getBoundingClientRect();
    const d = Math.max(r.width, r.height) * 1.2;
    const rip = document.createElement('span');
    rip.className = 'ripple';
    rip.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
    el.appendChild(rip);
    setTimeout(() => rip.remove(), 520);
  }
  sound.play('tap');
}, { passive: true });

function renderHome() {
  const last = LS.get('chandem:name', '');
  $app.innerHTML = `
  <main class="home hub2">
    <div class="top-bar hub-top">${hubAcctHTML()}<span class="top-btns">${IS_PC ? '' : '<button class="hub-pill-btn tap install-btn" id="install-pick" aria-label="앱 설치">앱 설치</button>'}<button class="hub-ico tap" id="share-top" aria-label="공유하기">${P.hubIcon('link')}</button>${P.topIconsHTML()}</span></div>
    <header class="hub-hero">
      <img class="hub-logo" src="/img/hub/logo_world.webp" width="1100" height="594" alt="찬이의 게임월드 CHAN'S GAME WORLD" onerror="this.hidden=true;this.nextElementSibling.hidden=false">
      <div class="hub-logo-text" hidden><span class="logo-pop hub-logo-ko" data-text="찬이의 게임월드">찬이의 게임월드</span><span class="hub-logo-en">CHAN'S GAME WORLD</span></div>
      <p class="hub-tagline">친구들과 휴대폰으로 즐기는 우리들의 게임월드</p>
    </header>
    ${iosInAppBannerHTML()}
    <section class="game-cards hub-cards hub-top3">
      ${S.info && S.info.langbang ? hubCardHTML('langbang', GAME_INFO.langbang) : ''}
      <div class="hub-pair">${['holdem', 'sunggu'].map((k) => hubCardHTML(k, GAME_INFO[k], 'pair')).join('')}</div>
      <div class="hub-minis">${['seotda', 'omok'].map((k) => hubCardHTML(k, GAME_INFO[k], 'mini')).join('')}</div>
    </section>
    <div id="hub-extras">${P.hubExtrasHTML()}</div>
    <div id="hub-myrooms"></div>
    <div id="hub-won"></div>
    <section class="panel live-rooms" id="live-rooms"><h2 class="sec-title hub-sec"><i class="live-dot"></i>지금 열린 방</h2><div class="lr-list"><p class="muted small">불러오는 중…</p></div></section>
    <section class="panel">
      <div class="divider"><span>초대 코드로 참가</span></div>
      <form id="code-form" class="row">
        <label class="sr-only" for="code-in">방 코드</label>
        <input id="code-in" class="input code-input" maxlength="6" placeholder="방 코드 6자리" autocomplete="off" autocapitalize="characters">
        <button class="btn btn-outline">참가</button>
      </form>
      ${last ? `<p class="muted small">최근 닉네임: ${esc(last)}</p>` : ''}
    </section>
    <p class="fine">칩은 현금 가치가 없는 친목용 점수예요. 입금·출금·환전 기능은 없어요.</p>
  </main>`;
  bindCommon();
  P.bindHub($app);
  P.afterHome();
  if (!(S.info && S.info.accounts === false)) RK.loadHubChamps();
  startRoomList('');
  loadHubLive();
  loadRecRow('hub-won');
  loadMyRooms('hub-myrooms');
  // 영상이 재생되지 않는 기기(절전 모드 등): 멈춘 첫 장면(포스터)만 보이게
  // 랑방 대전 타이틀 영상: 카드가 화면에 보일 때만 재생 (안 보이면 멈춤 · 데이터 아끼기)
  const v = $app.querySelector('.gc-video');
  if (v) {
    v.muted = true;
    v.addEventListener('playing', () => v.classList.add('on'), { once: true });
    const go = (on) => { if (on) { const pl = v.play(); if (pl && pl.catch) pl.catch(() => {}); } else v.pause(); };
    if ('IntersectionObserver' in window) {
      const io2 = new IntersectionObserver((es) => { for (const e of es) go(e.isIntersecting && !document.hidden); }, { threshold: 0.35 });
      io2.observe(v.closest('.hub-card'));
      document.addEventListener('visibilitychange', () => { if (document.hidden) v.pause(); }, { once: false });
    } else go(true);
  }
  $app.querySelectorAll('[data-game]').forEach((b) => { b.onclick = () => launchGame(b.dataset.game); });
  $app.querySelector('#code-form').onsubmit = (e) => {
    e.preventDefault();
    const code = $app.querySelector('#code-in').value.trim().toUpperCase();
    if (code.length < 4) { toast('방 코드를 확인해 주세요', 'error'); return; }
    nav('/r/' + code);
    boot();
  };
}

const GAME_NAMES = { holdem: '♠ 찬덤 홀덤', seotda: '섯다', omok: '오목' };
// 더블 보드 (2027-01-02 사장님 「3가지 방식으로 친구들끼리」): 내 카드 3장 · 바닥 두 줄 · 위 · 아래 승자가 팟을 반씩
const DBL_NAMES = { pine: '파인애플', crazy: '크레이지 파인애플', super: '슈퍼 홀덤' };
const shortHand = (n) => n.replace(/\s*\(.*\)$/, ''); // 두 줄을 한 번에 보여 줄 땐 괄호 설명은 뺌
const DBL_HOW = { pine: '첫 베팅 전에 한 장 버리기', crazy: '플랍 베팅 뒤에 한 장 버리기', super: '안 버리고 세 장 끝까지' };
// 밤팟: 모두 빅 블라인드의 5배씩 내고 첫 베팅 없이 바로 플랍 (시간마다 한 판 · 방장이 아무 때나 한 판)
const BOMB_X = 5;
const bombEvery = (m) => (m === 60 ? '1시간마다' : `${m}분마다`);
const bombRows = (s) => (s.bomb ? `<li><span>밤팟</span><b>${bombEvery(s.bomb)} · 바닥 ${s.dbl || s.bombBoards === 2 ? '두 줄' : '한 줄'}<br><small class="muted">모두 ${fmt(s.bb * BOMB_X)}씩 내고 바로 플랍</small></b></li>` : '');
const gameOf = (st) => (st && st.room && st.room.settings && st.room.settings.game) || 'holdem';
function gamePickHTML(cur, name = 'game') {
  return `<div class="seg game-pick">${Object.entries(GAME_NAMES).map(([k, t]) => `<label class="seg-opt"><input type="radio" name="${name}" value="${k}" ${cur === k ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>`;
}

function settingsFormHTML(s, { forCreate = false } = {}) {
  return `
  ${forCreate ? `
  <fieldset class="fieldset ${S.game ? 'hidden-pick' : ''}"><legend>게임</legend>${gamePickHTML(S.game || s.game || 'holdem')}
    <p class="muted small" data-game-note></p></fieldset>
  ${nickFieldHTML('내 닉네임')}
  ${avatarPickerHTML()}` : ''}
  <fieldset class="fieldset dbl-set cash-only">
    <legend>홀덤 방식</legend>
    <div class="seg dbl-pick">
      <label class="seg-opt"><input type="radio" name="dbl" value="" ${!DBL_NAMES[s.dbl] ? 'checked' : ''}><span>보통 홀덤<small>두 장 · 바닥 한 줄</small></span></label>
      ${Object.keys(DBL_NAMES).map((k) => `<label class="seg-opt"><input type="radio" name="dbl" value="${k}" ${s.dbl === k ? 'checked' : ''}><span>${DBL_NAMES[k]}<small>${DBL_HOW[k]}</small></span></label>`).join('')}
    </div>
    <p class="muted small dbl-note">카드 세 장에 바닥이 두 줄이에요. 위쪽 승자와 아래쪽 승자가 팟을 반씩 가져가고, 둘 다 이기면 전부 가져가요. 친구 방에서만 해요.</p>
  </fieldset>
  <fieldset class="fieldset bomb-set cash-only">
    <legend>밤팟</legend>
    <div class="seg bomb-pick">
      ${[[0, '안 함'], [30, '30분마다'], [60, '1시간마다']].map(([v, t]) => `<label class="seg-opt"><input type="radio" name="bomb" value="${v}" ${(Number(s.bomb) || 0) === v ? 'checked' : ''}><span>${t}</span></label>`).join('')}
    </div>
    <div class="seg bomb-pick bomb-boards">
      ${[[1, '바닥 한 줄'], [2, '바닥 두 줄']].map(([v, t]) => `<label class="seg-opt"><input type="radio" name="bombBoards" value="${v}" ${(Number(s.bombBoards) === 2 ? 2 : 1) === v ? 'checked' : ''}><span>${t}</span></label>`).join('')}
    </div>
    <p class="muted small dbl-note">정한 시간마다 한 판은 모두 빅 블라인드의 5배를 내고, 첫 베팅 없이 바로 플랍부터 해요. 시작하기 전에 알려 줘요. 친구 방에서만 해요.</p>
  </fieldset>
  <fieldset class="fieldset seotda-only">
    <legend>섯다 방식</legend>
    <div class="seg">
      <label class="seg-opt"><input type="radio" name="cards" value="2" ${Number(s.cards || 2) !== 3 ? 'checked' : ''}><span>두 장 섯다<small>두 장 받고 한 번 베팅</small></span></label>
      <label class="seg-opt"><input type="radio" name="cards" value="3" ${Number(s.cards) === 3 ? 'checked' : ''}><span>세 장 섯다<small>한 장 더 받고 좋은 두 장</small></span></label>
    </div>
    <div class="sd3-only">
      <div class="field-lbl">세장섯다 공개</div>
      <div class="seg">
        <label class="seg-opt"><input type="radio" name="sdOpen" value="one" ${s.sdOpen !== 'none' ? 'checked' : ''}><span>한 장 공개<small>기본 · 한게임·피망 방식</small></span></label>
        <label class="seg-opt"><input type="radio" name="sdOpen" value="none" ${s.sdOpen === 'none' ? 'checked' : ''}><span>공개 없음<small>두 장 자동 선택</small></span></label>
      </div>
      <p class="muted tiny">한 장 공개: 두 장 중 한 장을 골라 모두에게 보여 준 뒤 베팅, 세 번째 카드를 받고 다시 베팅, 마지막에 세 장 중 두 장을 골라 승부 (한게임·피망 방식). 공개 없음: 공개·고르기 없이 가장 좋은 두 장이 자동</p>
    </div>
  </fieldset>
  <fieldset class="fieldset chips-only">
    <legend>방식</legend>
    <div class="seg">
      <label class="seg-opt"><input type="radio" name="mode" value="cash" ${s.mode !== 'tournament' ? 'checked' : ''}><span>일반<small>리바인 가능 · 언제든 끝내기</small></span></label>
      <label class="seg-opt"><input type="radio" name="mode" value="tournament" ${s.mode === 'tournament' ? 'checked' : ''}><span>토너먼트<small>블라인드 상승·탈락·순위</small></span></label>
    </div>
    <label class="field"><span>시작 칩 <small class="muted">(1인)</small></span><input class="input" type="number" inputmode="numeric" name="startChips" min="100" value="${s.startChips}"></label>
  </fieldset>
  <fieldset class="fieldset chips-only tourney-only">
    <legend>토너먼트 설정</legend>
    <label class="field tourney-only"><span>토너먼트 블라인드 오르는 간격</span>
      <select class="input" name="levelMinutes">${[2, 3, 5, 7, 10, 15, 20].map((m) => `<option value="${m}" ${Number(s.levelMinutes || 7) === m ? 'selected' : ''}>${m}분마다</option>`).join('')}</select></label>
    <p class="tourney-est tourney-only" data-tourney-est></p>
    <label class="field tourney-only"><span>리바이 · 늦은 참가</span>
      <select class="input" name="reentryLevels">${[[0, '없음 (처음 앉은 사람만)'], [2, '레벨 2까지'], [3, '레벨 3까지'], [4, '레벨 4까지'], [6, '레벨 6까지']].map(([v, t]) => `<option value="${v}" ${Number(s.reentryLevels || 0) === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    <label class="field tourney-only"><span>1인당 리바이 횟수 <small class="muted">(리바이를 받을 때만)</small></span>
      <select class="input" name="rebuyMaxT">${[[0, '없음 (노리바인)'], [1, '1번'], [2, '2번'], [3, '3번'], [5, '5번'], [99, '제한 없음']].map(([v, t]) => `<option value="${v}" ${Number(s.rebuyMax == null ? 3 : s.rebuyMax) === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    <div class="prize-grid tourney-only"><span class="prize-head">순위별 상품 · 벌칙 <small class="muted">(선택 · 결과 화면에 나와요)</small></span>
      ${[['1등', '예: 치킨 쏘기 면제'], ['2등', '예: 음료수'], ['3등', ''], ['꼴찌', '예: 커피 쏘기']].map(([t, ph], i) => `<label class="prize-row"><b>${t}</b><input class="input" name="prize${i}" maxlength="24" placeholder="${ph}" value="${esc((s.prizes || [])[i] || '')}" autocomplete="off"></label>`).join('')}</div>
    <p class="muted small tourney-only">토너먼트는 정해진 시간마다 블라인드가 올라가고, 칩을 다 잃으면 탈락해요. 마지막까지 남은 사람이 우승이에요. 리바이 시간 안에는 다 잃어도 시작 칩으로 다시 들어오고, 늦게 온 친구도 앉을 수 있어요. 리바이 횟수를 「없음 (노리바인)」으로 하면 늦게 온 친구는 앉을 수 있지만, 다 잃으면 바로 탈락이에요.</p>
  </fieldset>
  <fieldset class="fieldset chips-only cash-only">
    <legend>게임 시간</legend>
    <label class="field"><span>게임 시간 <small class="muted">(지나면 그 판이 끝난 뒤 자동으로 끝나요)</small></span>
      <select class="input" name="sessionMinutes">${[[0, '무제한 (방장이 끝낼 때까지)'], [10, '10분'], [20, '20분'], [30, '30분'], [45, '45분'], [60, '1시간'], [90, '1시간 30분'], [120, '2시간'], [180, '3시간'], [240, '4시간']].map(([v, t]) => `<option value="${v}" ${Number(s.sessionMinutes || 0) === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
  </fieldset>
  <fieldset class="fieldset chips-only cash-only">
    <legend>리바인</legend>
    <label class="switch"><input type="checkbox" name="rebuyEnabled" ${s.rebuyEnabled ? 'checked' : ''}><span>리바인 허용</span></label>
    <div class="grid2">
      <label class="field"><span>리바인 금액</span><input class="input" type="number" inputmode="numeric" name="rebuyAmount" min="1" value="${s.rebuyAmount}"></label>
      <label class="field"><span>1인당 최대 횟수</span><input class="input" type="number" inputmode="numeric" name="rebuyMax" min="1" max="99" value="${s.rebuyMax}"></label>
    </div>
    <label class="switch"><input type="checkbox" name="rebuyFlex" ${s.rebuyFlex ? 'checked' : ''}><span>리바인 금액을 각자 정하기 <small class="muted">(아래 범위 안에서 신청하는 사람이 골라요)</small></span></label>
    <div class="grid2 rebuy-range">
      <label class="field"><span>최소 금액</span><input class="input" type="number" inputmode="numeric" name="rebuyLo" min="1" value="${s.rebuyLo || Math.round((s.rebuyAmount || 1000) / 2)}"></label>
      <label class="field"><span>최대 금액</span><input class="input" type="number" inputmode="numeric" name="rebuyHi" min="1" value="${s.rebuyHi || (s.rebuyAmount || 1000) * 2}"></label>
    </div>
    <p class="muted small">칩이 남아 있어도 <b>남은 리바인 횟수 안에서</b> 「칩 추가」로 원하는 금액(리바인 금액까지)을 더 살 수 있어요. 칩 추가 1번 = 리바인 1번. 진행 중인 판에는 영향이 없고 다음 판부터 적용돼요.</p>
  </fieldset>
  <fieldset class="fieldset">
    <legend>입장 제한 (선택)</legend>
    <label class="field"><span>비밀번호</span><input class="input" name="password" maxlength="20" value="${esc(s.password || '')}" placeholder="비워두면 없음" autocomplete="off"></label>
    <label class="switch"><input type="checkbox" name="approval" ${s.approval ? 'checked' : ''}><span>방장이 참가를 승인</span></label>
  </fieldset>
  <details class="mfold more-set"><summary>⚙️ 자세한 설정 <small data-more-sum></small></summary>
    <div class="grid2 chips-only">
      <label class="field holdem-only-f"><span>스몰 블라인드</span><input class="input" type="number" inputmode="numeric" name="sb" min="1" value="${s.sb}"></label>
      <label class="field"><span><span class="holdem-only-f">빅 블라인드</span><span class="seotda-only-f">기본 판돈 (삥)</span></span><input class="input" type="number" inputmode="numeric" name="bb" min="1" value="${s.bb}"></label>
      <label class="field"><span>최소 인원</span><input class="input" type="number" inputmode="numeric" name="minPlayers" min="2" max="9" value="${s.minPlayers}"></label>
      <label class="field"><span>최대 인원 <small class="muted">(토너먼트는 30명까지)</small></span><input class="input" type="number" inputmode="numeric" name="maxPlayers" min="2" max="30" value="${s.maxPlayers}"></label>
      <label class="field"><span>턴 제한시간(초)</span><input class="input" type="number" inputmode="numeric" name="turnSeconds" min="10" max="120" value="${s.turnSeconds}"></label>
    </div>
    <label class="field chips-only tourney-only"><span>테이블당 자리 <small class="muted">(이보다 많이 모이면 시작할 때 테이블을 나눠요)</small></span>
      <select class="input" name="tableSize">${[6, 8, 9, 10].map((v) => `<option value="${v}" ${Number(s.tableSize || 9) === v ? 'selected' : ''}>${v}명</option>`).join('')}</select></label>
    <label class="field chips-only tourney-only"><span>블라인드 표 직접 정하기 <small class="muted">(비우면 자동)</small></span>
      <input class="input" name="blindLevels" placeholder="예: 10/20, 15/30, 25/50, 50/100" value="${esc(Array.isArray(s.blindLevels) ? s.blindLevels.map((x) => x.join('/')).join(', ') : String(s.blindLevels || ''))}" autocomplete="off"></label>
    <fieldset class="fieldset holdem-only-f">
      <legend>앤티 · 시간</legend>
      <label class="switch"><input type="checkbox" name="ante" ${s.ante === 'bb' ? 'checked' : ''}><span>BB 앤티 <small class="muted">(빅 블라인드 자리가 BB만큼 더 내서 팟이 커져요)</small></span></label>
      <label class="switch b27-sw cash-only"><input type="checkbox" name="bounty27" ${s.bounty27 ? 'checked' : ''}><span>27 바운티 <small class="muted">(제일 안 좋은 패 2·7로 이기면 모두에게서 5BB씩 받아요)</small></span></label>
      <label class="field"><span>타임뱅크 <small class="muted">(턴 시간이 끝나면 자동으로 더 생각할 시간)</small></span>
        <select class="input" name="timeBank">${[[0, '없음'], [15, '15초'], [30, '30초'], [60, '60초'], [90, '90초']].map(([v, t]) => `<option value="${v}" ${Number(s.timeBank === undefined ? 30 : s.timeBank) === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="field"><span>결과 보는 시간 <small class="muted">(판이 끝나고 카드를 보여 주는 시간 · 다음 판까지)</small></span>
        <select class="input" name="resultSeconds">${[[6, '6초 (빠르게)'], [10, '10초 (보통)'], [14, '14초 (여유 있게)'], [20, '20초 (천천히)']].map(([v, t]) => `<option value="${v}" ${Number(s.resultSeconds || 10) === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    </fieldset>
  </details>`;
}
// '자세한 설정' 접힌 칸: 제목 옆에 지금 값을 짧게 · 잘못된 값이 있으면 저절로 펼침
function bindMoreSet(form) {
  const det = form.querySelector('details.more-set');
  const el = det && det.querySelector('[data-more-sum]');
  if (!el) return;
  const v = (n) => { const x = form.elements[n]; return !x ? '' : x.type === 'checkbox' ? x.checked : x.value; }; // 잠근(disabled) 칸도 읽게 FormData 대신
  const upd = () => {
    const g = form.dataset.game || 'holdem';
    if (g === 'omok') { el.textContent = ''; return; }
    const tour = (form.querySelector('input[name=mode]:checked') || {}).value === 'tournament';
    const parts = [g === 'seotda' ? `판돈 ${fmt(Number(v('bb')) || 0)}` : `블라인드 ${fmt(Number(v('sb')) || 0)}/${fmt(Number(v('bb')) || 0)}${tour && String(v('blindLevels')).trim() ? ' (표 직접)' : ''}`, `${v('minPlayers')}~${v('maxPlayers')}명`, `턴 ${v('turnSeconds')}초`];
    if (tour) parts.push(`테이블 ${v('tableSize')}명`);
    if (g === 'holdem' && v('ante') === true) parts.push('BB 앤티');
    if (g === 'holdem' && !tour && !v('dbl') && v('bounty27') === true) parts.push('27 바운티');
    el.textContent = '· ' + parts.join(' · ');
  };
  form.addEventListener('input', upd); form.addEventListener('change', upd);
  form.addEventListener('invalid', (e) => { const d = e.target.closest && e.target.closest('details'); if (d) d.open = true; }, true);
  upd();
}
/** 설정이 틀렸을 때: 접힌 '자세한 설정'을 펼쳐 보여 준다 (블라인드·인원·턴 시간이 거기 있음) */
function openMoreSet(form) {
  const d = form.querySelector('details.more-set');
  if (d) d.open = true;
}

// 토너먼트 예상 시간: 서버와 같은 블라인드 표로 '칩 합계 ÷ 25 ≥ BB'가 되는 레벨까지 (사람끼리 한 판 ≈ 1분)
const LEVEL_MULT = [1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 150, 200, 300, 400];
const stepOf = (v) => (v < 20 ? 1 : v < 100 ? 5 : v < 1000 ? 25 : v < 10000 ? 100 : 1000);
function blindLadder(sb, bb, custom) {
  const c = String(custom || '').split(/[,\n;]+/).map((t) => t.trim().split(/[\/\s]+/).map(Number)).filter((x) => x[0] > 0 && x[1] > 0);
  if (c.length) return c.map(([s, b]) => ({ sb: s, bb: b }));
  const out = [];
  for (const m of LEVEL_MULT) {
    const prev = out[out.length - 1];
    let s = m === 1 ? sb : Math.max(1, Math.round((sb * m) / stepOf(sb * m)) * stepOf(sb * m));
    if (prev && s <= prev.sb) s = prev.sb + stepOf(prev.sb);
    let b = m === 1 ? bb : Math.round(s * (bb / sb));
    if (prev && b <= prev.bb) b = prev.bb + stepOf(prev.bb);
    out.push({ sb: s, bb: b });
  }
  return out;
}
function bindTourneyEst(form) {
  const el = form.querySelector('[data-tourney-est]');
  if (!el) return;
  const upd = () => {
    const fd = new FormData(form);
    form.dataset.mode = fd.get('mode') === 'tournament' ? 'tournament' : 'cash';
    const start = Number(fd.get('startChips')) || 1000; const sb = Number(fd.get('sb')) || 10; const bb = Number(fd.get('bb')) || 20;
    const mins = Number(fd.get('levelMinutes')) || 7;
    const L = blindLadder(sb, bb, fd.get('blindLevels'));
    const est = (n) => { const tot = n * start; let i = L.findIndex((x) => x.bb >= tot / 25); if (i < 0) i = L.length - 1; return (i + 1) * mins; };
    const fmtM = (m) => (m >= 60 ? `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ''}` : `${m}분`);
    el.innerHTML = `예상 시간 · 4명 <b>${fmtM(est(4))}</b> · 6명 <b>${fmtM(est(6))}</b> · 9명 <b>${fmtM(est(9))}</b><br><span class="muted">시작 칩 ${fmt(start)} = ${Math.round(start / bb)}BB · 블라인드 ${L.slice(0, 6).map((x) => `${fmt(x.sb)}/${fmt(x.bb)}`).join(' → ')} …</span>`;
  };
  form.addEventListener('input', upd); form.addEventListener('change', upd);
  upd();
}

// 게임 고르기에 따라 설정 칸 보이기/숨기기
function bindGamePick(form, name = 'game') {
  bindTourneyEst(form);
  const notes = { holdem: '노리밋 텍사스 홀덤. 개인 카드 2장 + 바닥 5장.', seotda: '화투 두 장 섯다. 판돈(빅 블라인드 금액)을 걸고 한 바퀴 베팅해요.', omok: '두 사람이 오목을 둬요. 나머지는 관전해요. 흑은 삼삼 금지.' };
  const upd = () => {
    const g = (form.querySelector(`input[name=${name}]:checked`) || {}).value || 'holdem';
    form.dataset.game = g;
    const n = form.querySelector('[data-game-note]');
    if (n) n.textContent = notes[g];
  };
  form.querySelectorAll(`input[name=${name}]`).forEach((r) => { r.onchange = upd; });
  upd();
  bindSd3(form);
}
// 세 장 섯다를 고르면 '세장섯다 공개' 칸을 보인다
function bindSd3(form) {
  const upd = () => { const c = form.querySelector('input[name=cards]:checked, input[name=pcards]:checked'); if (c && c.value === '3') form.dataset.sd3 = '1'; else delete form.dataset.sd3; };
  form.querySelectorAll('input[name=cards], input[name=pcards]').forEach((r) => r.addEventListener('change', upd));
  upd();
}

function readSettings(form) {
  const fd = new FormData(form);
  const num = (k) => Number(fd.get(k));
  // 섯다는 스몰 블라인드가 없다: 기본 판돈(삥) = 빅 블라인드 칸
  if ((fd.get('game') || form.dataset.game) === 'seotda') fd.set('sb', fd.get('bb'));
  const cash = fd.get('mode') !== 'tournament';
  return {
    dbl: cash && (fd.get('game') || form.dataset.game || 'holdem') === 'holdem' ? fd.get('dbl') || '' : '', // 더블 보드
    bounty27: cash && (fd.get('game') || form.dataset.game || 'holdem') === 'holdem' && fd.get('bounty27') === 'on' && !fd.get('dbl'), // 홀덤 일반 게임만
    ...(fd.has('bomb') ? { bomb: cash && (fd.get('game') || form.dataset.game || 'holdem') === 'holdem' ? num('bomb') : 0, bombBoards: num('bombBoards') || 1 } : null), // 밤팟
    startChips: num('startChips'), turnSeconds: num('turnSeconds'), sb: num('sb'), bb: num('bb'),
    minPlayers: num('minPlayers'), maxPlayers: num('maxPlayers'),
    rebuyEnabled: fd.get('rebuyEnabled') === 'on', rebuyAmount: num('rebuyAmount'), rebuyFlex: fd.get('rebuyFlex') === 'on', rebuyLo: num('rebuyLo') || undefined, rebuyHi: num('rebuyHi') || undefined, rebuyMax: fd.get('mode') === 'tournament' && fd.get('rebuyMaxT') ? num('rebuyMaxT') : num('rebuyMax'),
    password: String(fd.get('password') || ''), approval: fd.get('approval') === 'on',
    mode: fd.get('mode') === 'tournament' ? 'tournament' : 'cash', levelMinutes: num('levelMinutes') || 7,
    ante: fd.get('ante') === 'on' ? 'bb' : 'none', timeBank: fd.get('timeBank') === null ? 30 : num('timeBank'),
    reentryLevels: num('reentryLevels') || 0, blindLevels: String(fd.get('blindLevels') || '').trim(),
    prizes: [0, 1, 2, 3].map((i) => String(fd.get('prize' + i) || '').trim()),
    tableSize: num('tableSize') || 9,
    resultSeconds: num('resultSeconds') || 10,
    sessionMinutes: num('sessionMinutes') || 0,
    ...(fd.get('game') ? { game: fd.get('game') } : {}),
    cards: Number(fd.get('cards')) === 3 ? 3 : 2,
    sdOpen: fd.get('sdOpen') === 'none' ? 'none' : 'one',
  };
}

function validateSettings(s) {
  if (!(s.startChips >= 100)) return '시작 칩은 100 이상이어야 해요';
  if (!(s.sb >= 1) || !(s.bb >= 1)) return '블라인드는 1 이상이어야 해요';
  if (s.sb > s.bb) return '스몰 블라인드는 빅 블라인드보다 클 수 없어요';
  if (s.bb > s.startChips) return '빅 블라인드는 시작 칩보다 클 수 없어요';
  if (s.minPlayers > s.maxPlayers) return '최소 인원이 최대 인원보다 많아요';
  if (s.mode !== 'tournament' && s.maxPlayers > 10) return '일반 게임은 한 테이블 10명까지예요 (10명 넘게는 토너먼트로)';
  if (s.turnSeconds < 10 || s.turnSeconds > 120) return '턴 제한시간은 10~120초로 정해 주세요';
  return null;
}

const DEFAULTS = { startChips: 1000, sb: 10, bb: 20, minPlayers: 2, maxPlayers: 9, turnSeconds: 20, rebuyEnabled: true, rebuyAmount: 1000, rebuyMax: 3, password: '', approval: false, mode: 'cash', levelMinutes: 5, game: 'holdem' };

/** 방 설정 한 줄 요약 (지난번 설정 알림): 일반 · 시작 칩 1,000 */
function setSummaryText(s) {
  if (s.game === 'omok') return '';
  const mode = s.mode === 'tournament' ? '토너먼트' : '일반';
  return `${DBL_NAMES[s.dbl] && mode === '일반' && (s.game || 'holdem') === 'holdem' ? `더블 보드 ${DBL_NAMES[s.dbl]}` : mode} · 시작 칩 ${fmt(Number(s.startChips) || 1000)}${s.bounty27 && mode === '일반' && (s.game || 'holdem') === 'holdem' ? ' · 27 바운티' : ''}${s.bomb && mode === '일반' && (s.game || 'holdem') === 'holdem' ? ` · 밤팟 ${bombEvery(Number(s.bomb))}` : ''}`;
}
/** 친구 방은 로그인한 사람만 (12/30) — 손님에게는 닉네임 칸 대신 로그인 버튼 */
const needLogin = () => (!S.user && !S.auth) || !!(S.user && S.user.pending);
function loginGateHTML(what) {
  if (S.user && S.user.pending) {
    const off = S.user.pending === 'off';
    return `<div class="login-gate"><b>${off ? '이 아이디로는 들어갈 수 없어요' : '운영자 승인을 기다리는 중이에요'}</b><p class="muted small">${off ? '친구 방은 한 사람이 아이디 하나로 해요. 원래 쓰던 아이디로 로그인해 주세요.' : `새로 만든 아이디 <b>${esc(S.user.nickname)}</b>는 운영자가 승인하면 친구 방에 들어갈 수 있어요. 승인되면 이 화면이 저절로 바뀌어요.`} 혼자 하는 AI 연습은 지금도 돼요.</p>
    ${off ? '' : '<button type="button" class="btn btn-gold btn-lg" data-gate="check">승인됐는지 보기</button>'}
    <button type="button" class="btn btn-outline" data-gate="swap">다른 아이디로 로그인</button></div>`;
  }
  return `<div class="login-gate"><b>로그인하면 ${what}</b><p class="muted small">친구들과 하는 방은 로그인한 사람만 들어가요. 처음이면 이름과 닉네임만 적고 바로 시작할 수 있어요.</p>
    <button type="button" class="btn btn-gold btn-lg" data-gate="login">로그인</button>
    <button type="button" class="btn btn-outline" data-gate="quick">처음이에요</button></div>`;
}
function bindLoginGate() {
  $app.querySelectorAll('[data-gate]').forEach((b) => { b.onclick = () => ({ quick: openQuickAccount, check: () => checkApproved(true), swap: openLogin }[b.dataset.gate] || openLogin)(); });
  clearInterval(S.gateTimer);
  if ($app.querySelector('[data-gate="check"]')) S.gateTimer = setInterval(() => { if (!$app.querySelector('[data-gate="check"]')) clearInterval(S.gateTimer); else if (!document.hidden) checkApproved(); }, 15000);
}
/** 승인됐으면 계정을 다시 읽고 화면을 바꾼다 */
async function checkApproved(tell = false) {
  const r = await hApi('/approved', null);
  if (r.ok && r.approved) { await loadMe(); clearInterval(S.gateTimer); toast('승인됐어요! 이제 친구 방에 들어갈 수 있어요', 'ok'); render(); } else if (tell) toast(r.ok ? '아직 승인 전이에요. 운영자에게 말해 주세요' : r.message);
}
// ── 친구 승인 (사장님 아이디만 · 12/30): 새 아이디 승인 · 같은 폰 아이디 묶음 · 폰 풀어 주기 (server/members.js) ──
const mbDay = (at) => { const d = new Date(at + 9 * 3600e3); return `${d.getUTCFullYear() === new Date().getFullYear() ? '' : d.getUTCFullYear() + '년 '}${d.getUTCMonth() + 1}/${d.getUTCDate()} 가입`; };
function memberRowHTML(u) {
  const st = { wait: '기다림', off: '꺼 둠', ok: '승인', boss: '운영자' }[u.state];
  return `<div class="mb-row is-${u.state}"><div class="mb-who"><b>${esc(u.nick)}</b><span>${u.real ? esc(u.real) : '이름 없음'}</span><small>${mbDay(u.at)}${u.first ? ' · 처음 ' + esc(u.first) : ''}${u.user ? ' · ' + esc(u.user) : ''}</small></div>
    <div class="mb-act">${u.state === 'wait' ? '' : `<em>${st}</em>`}${u.state === 'wait' || u.state === 'off' ? `<button class="btn btn-sm btn-gold" type="button" data-mb="ok" data-id="${esc(u.id)}">승인</button>` : ''}${u.state === 'wait' || u.state === 'ok' ? `<button class="btn btn-sm btn-outline" type="button" data-mb="off" data-id="${esc(u.id)}">${u.state === 'wait' ? '안 받기' : '끄기'}</button>` : ''}</div>
    ${u.phone && u.state !== 'boss' ? `<button class="mb-phone" type="button" data-mb="${u.free ? 'lock' : 'free'}" data-id="${esc(u.id)}">${u.free ? '이 폰은 새 아이디 허락됨 · 다시 막기' : '이 폰에서 새 아이디 허락하기'}</button>` : ''}</div>`;
}
const bellOn = () => LS.get('chandem:mbbell', 0) === 1 && 'Notification' in window && Notification.permission === 'granted';
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.t === 'members' && !document.getElementById('mb-box')) openMembers(); });
async function openMembers() {
  let d = await hApi('/members');
  if (!d.ok) { toast(d.message || '불러오지 못했어요', 'error'); return; }
  let tab = d.waiting.length ? 'wait' : d.groups.length ? 'same' : 'all'; let q = '';
  if (bellOn()) pushOpt('holdemMember'); // 알림 연결이 끊겼으면 다시 잇기
  openModal('친구 승인', '<button class="btn btn-outline mb-bell" type="button"></button><div id="mb-box"></div>', (b) => {
    const bell = b.querySelector('.mb-bell');
    const paintBell = () => { bell.innerHTML = IC('bell') + (bellOn() ? '이 폰 알림 켜짐 · 끄기' : '새 친구 오면 알림 받기'); };
    paintBell();
    bell.onclick = async () => { bell.disabled = true; const on = !bellOn(); if (await pushOpt('holdemMember', on)) { LS.set('chandem:mbbell', on ? 1 : 0); toast(on ? '새 친구가 기다리면 이 폰으로 알려 드릴게요' : '알림을 껐어요', 'ok'); } bell.disabled = false; paintBell(); };
    const box = b.querySelector('#mb-box');
    const listHTML = () => {
      if (tab === 'wait') return d.waiting.length ? d.waiting.map(memberRowHTML).join('') : '<p class="muted small">기다리는 사람이 없어요.</p>';
      if (tab === 'same') return `<p class="muted small">같은 폰에서 쓴 아이디끼리 묶었어요. 쓸 것 하나만 두고 나머지는 <b>끄기</b>를 눌러 주세요. 가족이 폰을 같이 쓰거나 친구 폰에서 로그인해도 묶일 수 있어요.</p>${d.groups.map((g) => `<div class="mb-group"><b class="mb-gh">같은 폰 · 아이디 ${g.length}개</b>${g.map(memberRowHTML).join('')}</div>`).join('') || '<p class="muted small">아직 없어요. 친구들이 접속하면 차츰 모여요.</p>'}`;
      const k = q.trim().toLowerCase();
      const hit = d.all.filter((u) => !k || [u.nick, u.real, u.first, u.user].some((x) => x && x.toLowerCase().includes(k)));
      return hit.slice(0, 100).map(memberRowHTML).join('') + (hit.length > 100 ? '<p class="muted small">더 있어요. 이름으로 찾아 주세요.</p>' : '') || '<p class="muted small">찾는 사람이 없어요.</p>';
    };
    const fill = () => {
      const l = box.querySelector('.mb-list'); l.innerHTML = listHTML();
      l.querySelectorAll('[data-mb]').forEach((x) => { x.onclick = async () => {
        x.disabled = true; const k = x.dataset.mb;
        const r = k === 'ok' || k === 'off' ? await hApi('/member-set', { id: x.dataset.id, state: k }) : await hApi('/member-phone', { id: x.dataset.id, free: k === 'free' });
        if (!r.ok) { x.disabled = false; toast(r.message || '다시 눌러 주세요', 'error'); return; }
        toast({ ok: '승인했어요', off: '친구 방에 못 들어가게 껐어요', free: '이 폰에서 새 아이디를 만들 수 있어요', lock: '다시 막았어요' }[k], 'ok');
        const n = await hApi('/members'); if (n.ok) d = n;
        if (S.hl) S.hl.waiting = d.waiting.length;
        paintMembersBtn();
        if (box.isConnected) draw();
      }; });
    };
    const draw = () => {
      box.innerHTML = `<div class="seg mb-tabs">${[['wait', '승인 ' + d.waiting.length], ['same', '같은 폰 ' + d.groups.length], ['all', '전체']].map(([v, t]) => `<label class="seg-opt"><input type="radio" name="mbtab" value="${v}" ${tab === v ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>
        ${tab === 'all' ? `<input class="input" id="mb-q" placeholder="닉네임 · 이름 찾기" value="${esc(q)}">` : ''}<div class="mb-list"></div>`;
      box.querySelectorAll('[name=mbtab]').forEach((x) => { x.onchange = () => { tab = x.value; draw(); }; });
      const s = box.querySelector('#mb-q'); if (s) s.oninput = () => { q = s.value; fill(); };
      fill();
    };
    draw();
  });
}
/** 홈의 사장님 전용 버튼 (기다리는 사람 수) */
function paintMembersBtn() {
  const box = document.getElementById('hl-members');
  if (!box) return;
  const n = S.hl && S.hl.waiting;
  box.innerHTML = n === undefined ? '' : `<button class="btn btn-outline mb-open" type="button">친구 승인${n ? `<i>${n}명 기다림</i>` : ''}</button>`;
  const b = box.querySelector('button'); if (b) b.onclick = openMembers;
}
function renderCreate() {
  if (needLogin()) {
    $app.innerHTML = `
  <main class="page">
    <header class="page-head"><button class="icon-btn" id="back" aria-label="뒤로">←</button><h1>${S.game ? GAME_INFO[S.game].name + ' ' : ''}방 만들기</h1></header>
    <section class="panel form">${loginGateHTML('방을 만들 수 있어요')}</section>
  </main>`;
    $app.querySelector('#back').onclick = () => { S.view = S.game ? 'gamehome' : 'home'; render(); };
    bindLoginGate();
    return;
  }
  // 지난번에 방을 만든 설정이 있으면 그걸로 채운다 (게임마다 따로 · 비밀번호는 빼고) — 사장님 12/08: 같은 친구들과 같은 방식으로 자주 하니까
  const setKey = 'chandem:lastSet:' + (S.game || LS.get('chandem:lastGame', 'holdem'));
  const saved = LS.get(setKey, null);
  let base = { ...DEFAULTS };
  if (saved && typeof saved === 'object') {
    base = { ...base, ...saved };
    if (saved.money === 'won') { base.startChips = Number(saved.buyWon) || 10000; base.rebuyAmount = base.startChips; } // 예전 '실제 돈' 설정: 금액을 칩 수로
    for (const k of ['money', 'buyWon', 'payout', 'settlePer', 'settleValue', 'settleUnit']) delete base[k];
  }
  const sum = saved ? setSummaryText(base) : '';
  $app.innerHTML = `
  <main class="page">
    <header class="page-head"><button class="icon-btn" id="back" aria-label="뒤로">←</button><h1>${S.game ? GAME_INFO[S.game].name + ' ' : ''}방 만들기</h1></header>
    <form id="create-form" class="panel form">
      ${saved ? `<p class="last-set"><span>📌 지난번 설정으로 채웠어요${sum ? ` · <b>${esc(sum)}</b>` : ''}</span><button type="button" class="btn btn-sm btn-ghost" data-reset-set>처음 설정으로</button></p>` : ''}
      ${realFieldHTML()}
      ${settingsFormHTML(base, { forCreate: true })}
      <button class="btn btn-gold btn-lg" type="submit">방 만들고 초대하기</button>
    </form>
  </main>`;
  $app.querySelector('#back').onclick = () => { S.view = S.game ? 'gamehome' : 'home'; render(); };
  const form = $app.querySelector('#create-form');
  bindAvatarPicker(form);
  bindGamePick(form);
  bindMoreSet(form);
  const rs = form.querySelector('[data-reset-set]');
  if (rs) rs.onclick = () => {
    const nm = (form.querySelector('[name=name]') || {}).value; // 적어 둔 닉네임은 그대로
    LS.del(setKey);
    renderCreate();
    const n2 = $app.querySelector('#create-form [name=name]');
    if (n2 && nm) n2.value = nm;
    toast('처음 설정으로 채웠어요', 'ok');
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const name = String(new FormData(form).get('name') || '').trim();
    if (!name || BAD_NICK.test(name)) { toast('친구들이 알아볼 수 있는 닉네임을 입력해 주세요', 'error'); return; }
    const settings = readSettings(form);
    const bad = validateSettings(settings);
    if (bad) { openMoreSet(form); toast(bad, 'error'); return; }
    if (!S.user) LS.set('chandem:name', name);
    if (!(await saveRealName(form))) return;
    const res = await emit('room:create', { guest: guestCred(), name, settings, avatar: readAvatar(form), photo: readPhoto(form), auth: S.auth });
    if (!res.ok) return;
    { // 다음에 방 만들 때 이 설정으로 채우기 (비밀번호는 안 남김)
      const g = settings.game || S.game || 'holdem';
      const keep = { ...settings };
      delete keep.password;
      LS.set('chandem:lastSet:' + g, keep);
      LS.set('chandem:lastGame', g);
    }
    S.code = res.code;
    S.session = { token: res.token, playerId: res.playerId };
    LS.set(sessKey(res.code), S.session);
    nav('/r/' + res.code);
    S.view = 'room';
    render();
  };
}

// 시작 패 표: 자리 · 남은 칩(BB)을 고르면 어떤 두 장으로 들어갈지 색으로 (12/29) — 공부용. 친구 방 메뉴에는 안 나옴
const SC_SEATS = [[8, '맨 앞'], [6, '앞자리'], [5, '중간'], [3, '컷오프'], [2, '버튼'], [1, '스몰']];
const SC_BB = [5, 8, 10, 12, 20, 40];
function openStartChart(o = {}) {
  const near = (list, v) => list.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
  const cur = { after: o.after > 0 ? near(SC_SEATS.map((x) => x[0]), o.after) : 2, S: o.S ? (o.S > 12 ? near([20, 40], o.S) : near([5, 8, 10, 12], o.S)) : 10 };
  const mine = o.hole && o.hole.length === 2 && o.hole[0] !== '??' ? PF.cellOf(o.hole) : -1;
  openModal('시작 패 표', '<div class="sc" id="sc"></div>', (body) => {
    const el = body.querySelector('#sc');
    const draw = () => {
      const c = PF.openChart({ S: cur.S, after: cur.after, heads: false, ante: !!o.ante });
      el.innerHTML = `<p class="sc-lead">앞에서 아무도 안 들어왔을 때, 어떤 두 장으로 들어갈지 보는 표예요.</p>
        <div class="sc-pick"><b>내 자리</b><div>${SC_SEATS.map(([a, t]) => `<button type="button" data-a="${a}" class="${a === cur.after ? 'on' : ''}">${t}</button>`).join('')}</div></div>
        <div class="sc-pick"><b>남은 칩</b><div>${SC_BB.map((v) => `<button type="button" data-s="${v}" class="${v === cur.S ? 'on' : ''}">${v}${v === 40 ? '+' : ''}BB</button>`).join('')}</div></div>
        <div class="sc-grid">${c.cells.map((x, i) => `<i class="${x}${i === mine ? ' me' : ''}">${PF.cellName(i)}</i>`).join('')}</div>
        <div class="sc-key"><span><i class="jam"></i>올인</span><span><i class="raise"></i>레이즈</span><span><i class="fold"></i>폴드</span><b>들어갈 패 ${c.pct}%</b></div>
        <p class="sc-note">s = 무늬 같음 · o = 무늬 다름. BB = 남은 칩 ÷ 빅 블라인드. 12BB 이하면 올인 아니면 폴드로 단순하게 쳐요.</p>`;
      el.querySelectorAll('[data-a]').forEach((b) => { b.onclick = () => { cur.after = Number(b.dataset.a); draw(); }; });
      el.querySelectorAll('[data-s]').forEach((b) => { b.onclick = () => { cur.S = Number(b.dataset.s); draw(); }; });
    };
    draw();
  }, { wide: true });
}

// 홀덤 첫 화면 알림 띠: AI 연습에 추천 코치가 생겼다고 알린다 (닫거나 누르면 다시 안 뜸 · 1월 20일까지)
function coachAdHTML() {
  if (LS.get('chandem:coachAd', 0) || Date.now() > Date.parse('2027-01-20T00:00:00+09:00')) return '';
  return `<div class="coach-ad" id="coach-ad"><button type="button" class="ca-go" data-practice>${IC('target')}<span><b>AI랑 토너먼트 연습해 봐요</b><small>올인할지 접을지 알려 줘요<br>AI 10명이 다 다르게 쳐요</small></span><em>연습하기</em></button><button type="button" class="ca-x" id="coach-ad-x" aria-label="닫기">✕</button></div>`;
}

// 혼자 연습: 봇들과 바로 한 판
const PRAC_HOLDEM = [[2000, 10, 20], [1000, 10, 20], [1000, 20, 40], [1500, 50, 100], [1000, 50, 100]]; // 100 · 50 · 25 · 15 · 10BB
const PRAC_LEVELS = [[1000, 10, 20], [5000, 25, 50], [10000, 50, 100]];
function renderPractice() {
  const hd = S.game === 'holdem';
  const LV = hd ? PRAC_HOLDEM : PRAC_LEVELS;
  const lvKey = hd ? 'chandem:plevelH' : '';
  const lv0 = hd ? Math.min(LV.length - 1, Number(LS.get(lvKey, 1)) || 0) : 0;
  const modeKey = hd ? 'chandem:pmodeH' : 'chandem:pmode'; // 홀덤은 토너먼트 연습이 기본
  const isT = LS.get(modeKey, hd ? 'tournament' : 'cash') === 'tournament';
  const cnt = LS.get(hd ? 'chandem:botsH' : 'chandem:bots', hd ? 5 : 3);
  $app.innerHTML = `
  <main class="page">
    <header class="page-head"><button class="icon-btn" id="back" aria-label="뒤로">←</button><h1>${S.game === 'holdem' ? '토너먼트 연습' : `${S.game ? GAME_INFO[S.game].name + ' · ' : ''}혼자 연습`}</h1></header>
    <form id="practice-form" class="panel form">
      <p class="muted small">${hd ? '성격이 다 다른 AI와 바로 쳐요. 내 차례마다 자리 · 남은 칩에 맞는 추천이 떠요.' : '친구가 없어도 봇들과 바로 칠 수 있어요. 일반 방식에선 봇 칩이 떨어지면 알아서 다시 채워요.'}</p>
      ${hd ? `<div class="prac-coach"><label class="switch"><input type="checkbox" id="prac-odds" ${S.oddsOff ? '' : 'checked'}><span>확률 · 추천 보기 <small class="muted">(게임 중 메뉴에서도 바꿔요)</small></span></label><button type="button" class="btn btn-sm btn-outline" id="prac-chart">시작 패 표</button></div>` : ''}
      <label class="field"><span>닉네임</span><input class="input" name="name" maxlength="11" required value="${esc(LS.get('chandem:name', ''))}" placeholder="최대 11자"></label>
      ${avatarPickerHTML()}
      <fieldset class="fieldset ${S.game ? 'hidden-pick' : ''}"><legend>게임</legend>${gamePickHTML(S.game || LS.get('chandem:pgame', 'holdem'), 'pgame')}</fieldset>
      <fieldset class="fieldset seotda-only"><legend>섯다 방식</legend>
        <div class="seg">
          <label class="seg-opt"><input type="radio" name="pcards" value="2" ${LS.get('chandem:pcards', 2) !== 3 ? 'checked' : ''}><span>두 장 섯다</span></label>
          <label class="seg-opt"><input type="radio" name="pcards" value="3" ${LS.get('chandem:pcards', 2) === 3 ? 'checked' : ''}><span>세 장 섯다</span></label>
        </div>
        <div class="sd3-only">
          <div class="field-lbl">세장섯다 공개</div>
          <div class="seg">
            <label class="seg-opt"><input type="radio" name="psdOpen" value="one" ${LS.get('chandem:psdOpen', 'one') !== 'none' ? 'checked' : ''}><span>한 장 공개<small>기본</small></span></label>
            <label class="seg-opt"><input type="radio" name="psdOpen" value="none" ${LS.get('chandem:psdOpen', 'one') === 'none' ? 'checked' : ''}><span>공개 없음</span></label>
          </div>
        </div>
      </fieldset>
      ${hd ? `<fieldset class="fieldset"><legend>AI 실력</legend>
        <div class="seg">${[['easy', '보통', '편하게'], ['hard', '고수', '제대로 쳐요']].map(([k, t, d]) => `<label class="seg-opt"><input type="radio" name="ailevel" value="${k}" ${LS.get('chandem:ailevelH', 'hard') === k ? 'checked' : ''}><span>${t}<small>${d}</small></span></label>`).join('')}</div>
      </fieldset>` : `<fieldset class="fieldset ai-only"><legend>AI 실력</legend>
        <div class="seg">${[['easy', '쉬움'], ['normal', '보통'], ['hard', '어려움']].map(([k, t]) => `<label class="seg-opt"><input type="radio" name="ailevel" value="${k}" ${LS.get('chandem:ailevel', 'normal') === k ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>
      </fieldset>`}
      <fieldset class="fieldset chips-only"><legend>상대 봇 수</legend>
        <div class="seg">${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<label class="seg-opt"><input type="radio" name="bots" value="${n}" ${cnt === n ? 'checked' : ''}><span>${n}명</span></label>`).join('')}</div>
      </fieldset>
      <fieldset class="fieldset chips-only"><legend>시작 칩 · 블라인드</legend>
        <div class="seg">${LV.map(([c, sb, bb], i) => `<label class="seg-opt"><input type="radio" name="level" value="${i}" ${i === lv0 ? 'checked' : ''}><span>${hd ? `${c / bb}BB` : fmt(c)}<small>${hd ? `${fmt(c)} · ` : ''}${sb}/${bb}</small></span></label>`).join('')}</div>
      </fieldset>
      <fieldset class="fieldset chips-only"><legend>방식</legend>
        <div class="seg">
          <label class="seg-opt"><input type="radio" name="pmode" value="cash" ${isT ? '' : 'checked'}><span>일반<small>봇 칩 자동 충전</small></span></label>
          <label class="seg-opt"><input type="radio" name="pmode" value="tournament" ${isT ? 'checked' : ''}><span>토너먼트<small>3분마다 블라인드↑</small></span></label>
        </div>
      </fieldset>
      <button class="btn btn-gold btn-lg" type="submit">연습 시작</button>
    </form>
  </main>`;
  $app.querySelector('#back').onclick = () => { S.view = S.game ? 'gamehome' : 'home'; render(); };
  const po = $app.querySelector('#prac-odds'); if (po) po.onchange = () => setOddsOff(!po.checked);
  const pch = $app.querySelector('#prac-chart'); if (pch) pch.onclick = () => openStartChart();
  const form = $app.querySelector('#practice-form');
  bindAvatarPicker(form);
  bindGamePick(form, 'pgame');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const name = String(fd.get('name') || '').trim();
    if (!name) { toast('닉네임을 입력해 주세요', 'error'); return; }
    const bots = Number(fd.get('bots')) || 3;
    const [startChips, sb, bb] = LV[Number(fd.get('level')) || 0];
    if (hd) LS.set(lvKey, Number(fd.get('level')) || 0);
    if (!S.user) LS.set('chandem:name', name);
    LS.set(hd ? 'chandem:botsH' : 'chandem:bots', bots);
    const tourney = fd.get('pmode') === 'tournament';
    const game = fd.get('pgame') || 'holdem';
    LS.set('chandem:pgame', game);
    LS.set(modeKey, tourney ? 'tournament' : 'cash');
    const settings = { ...DEFAULTS, startChips, sb, bb, rebuyAmount: startChips, rebuyMax: 99, mode: tourney && game !== 'omok' ? 'tournament' : 'cash', levelMinutes: 3, game, ...(game === 'seotda' ? { sb: bb } : {}), aiLevel: fd.get('ailevel') || 'normal' };
    LS.set(hd ? 'chandem:ailevelH' : 'chandem:ailevel', settings.aiLevel);
    if (game === 'seotda') { settings.cards = Number(fd.get('pcards')) === 3 ? 3 : 2; LS.set('chandem:pcards', settings.cards); settings.sdOpen = fd.get('psdOpen') === 'none' ? 'none' : 'one'; LS.set('chandem:psdOpen', settings.sdOpen); }
    const res = await emit('room:practice', { guest: guestCred(), name, bots, settings, avatar: readAvatar(form), photo: readPhoto(form), auth: S.auth });
    if (!res.ok) return;
    S.code = res.code;
    S.session = { token: res.token, playerId: res.playerId };
    LS.set(sessKey(res.code), S.session);
    nav('/r/' + res.code);
    S.view = 'room';
    render();
  };
}

// 닉네임 칸: 친구들과 하는 방은 손님(비회원)이 꼭 직접 입력 (지난번 이름은 한 번 눌러 채우기)
function nickFieldHTML(label = '닉네임') {
  if (S.user) return `<input type="hidden" name="name" value="${esc(S.user.nickname)}"><p class="nick-member">${esc(S.user.nickname)}님으로 참가해요</p>`;
  const last = LS.get('chandem:name', '');
  return `<label class="field"><span>${label} <small class="req">필수 · 친구들이 알아볼 이름</small></span><input class="input" name="name" maxlength="11" required value="" placeholder="닉네임을 입력해 주세요" autocomplete="nickname"></label>
    ${last ? `<button type="button" class="nick-last" onclick="this.previousElementSibling.querySelector('input').value=this.dataset.n;this.remove()" data-n="${esc(last)}">지난번 이름 <b>${esc(last)}</b> 쓰기</button>` : ''}`;
}
const BAD_NICK = /^(손님|게스트|guest|player|플레이어|익명|이름|닉네임|nickname|name|[ㅇ?.\-_~!]+)$/i;
function joinSeatMapHTML(d) {
  const N = Math.max(2, Math.min(10, d.tableSeats || 9));
  const pos = landPositions(N, 40, 38, 50);
  return `<div class="seat-map join-map"><div class="sm-felt"></div>${pos.map((xy, seat) => {
    const p = d.seats.find((x) => x.seat === seat);
    return `<button type="button" class="sm-seat ${p ? 'taken' : 'open'}" ${p ? 'disabled' : `data-jseat="${seat}"`} style="left:${xy.x}%;top:${xy.y}%">${p ? `<span class="avatar avatar-sm"><img src="/img/avatars/a${p.avatar || 1}.webp?v=2" alt=""></span><b>${esc(p.name)}</b>` : `<span>+</span><small>${seat + 1}번 빈자리</small>`}</button>`;
  }).join('')}</div>`;
}
function renderJoin() {
  const d = S.roomInfo;
  $app.innerHTML = `
  <main class="page">
    <div class="home-hero compact">${logoHTML()}</div>
    <section class="panel form">
      ${!d ? '<p class="muted">방 정보를 불러오는 중…</p>' : `
      <h1 class="join-title">방 <b class="mono">${esc(d.code)}</b>에 초대받았어요</h1>
      <ul class="facts">
        <li><span>방장</span><b>${esc(d.hostName || '-')}</b></li>
        <li><span>참가 인원</span><b>${d.players} / ${d.maxPlayers}명</b></li>
        ${d.settings.dbl ? `<li><span>방식</span><b>더블 보드 · ${esc(DBL_NAMES[d.settings.dbl] || '')}<br><small class="muted">${esc(DBL_HOW[d.settings.dbl] || '')}</small></b></li>` : ''}
        ${bombRows(d.settings)}
        <li><span>시작 칩</span><b>${fmt(d.settings.startChips)}</b></li>
        <li><span>블라인드</span><b>${fmt(d.settings.sb)} / ${fmt(d.settings.bb)}</b></li>
        ${d.settings.bounty27 ? `<li><span>27 바운티</span><b>2·7로 이기면 모두에게서 5BB(${fmt(d.settings.bb * 5)})씩 받아요</b></li>` : ''}
        <li><span>상태</span><b>${d.phase === 'lobby' ? '대기실' : '게임 중 (다음 판부터 참가)'}</b></li>
      </ul>
      ${needLogin() ? loginGateHTML('바로 참가할 수 있어요') : `<form id="join-form">
        ${nickFieldHTML()}
        ${realFieldHTML()}
        ${d.game !== 'omok' && d.seats && d.tableSeats <= 10 ? `<div class="field"><span>자리 고르기 <small>빈자리를 누르면 그 자리로 들어가요 (안 고르면 알아서 앉혀 드려요)</small></span>${joinSeatMapHTML(d)}</div>` : ''}
        ${d.hasPassword ? `<label class="field"><span>비밀번호</span><input class="input" name="password" maxlength="20" ${S.user && S.user.isMaster ? 'placeholder="마스터는 비워 두고 관전 가능"' : 'required'} autocomplete="off"></label>` : ''}
        ${S.user && S.user.isMaster && d.hasPassword ? '<p class="muted small">마스터는 비밀번호 없이 <b>관전</b>으로 바로 들어갈 수 있어요 · 자리에 앉으려면 비밀번호를 넣어 주세요</p>' : ''}
        ${avatarPickerHTML()}
        <label class="switch"><input type="checkbox" name="spectator" ${S.wantSpectate || d.phase === 'playing' || (S.user && S.user.isMaster && d.hasPassword) ? 'checked' : ''}><span>관전만 할래요${d.phase === 'playing' ? ' <small class="muted">(빈자리를 고르면 다음 판부터 참가)</small>' : ''}</span></label>
        ${d.approval ? `<p class="muted small">${d.phase === 'playing' ? '게임이 진행 중이라 ' : ''}방장이 승인하면 들어갈 수 있어요.</p>` : ''}
        <button class="btn btn-gold btn-lg" type="submit">참가하기</button>
      </form>`}`}
      <button class="btn btn-ghost" id="home">처음 화면으로</button>
    </section>
  </main>`;
  $app.querySelector('#home').onclick = () => { nav('/'); S.code = null; S.view = 'home'; render(); };
  bindLoginGate();
  const form = $app.querySelector('#join-form');
  if (!form) return;
  bindAvatarPicker(form);
  S.joinSeat = undefined;
  form.querySelectorAll('[data-jseat]').forEach((b) => {
    b.onclick = () => {
      S.joinSeat = Number(b.dataset.jseat);
      form.querySelectorAll('[data-jseat]').forEach((x) => x.classList.toggle('picked', x === b));
      const sp = form.querySelector('input[name=spectator]'); if (sp) sp.checked = false;
      sound.play('tap');
    };
  });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const name = String(fd.get('name') || '').trim();
    if (!name || BAD_NICK.test(name)) { toast('친구들이 알아볼 수 있는 닉네임을 입력해 주세요', 'error'); form.name && form.name.focus(); return; }
    const spectate = fd.get('spectator') === 'on';
    // 마스터가 비밀번호 없이 들어오는 건 관전만 (관전을 끄면 보통 사람처럼 비밀번호 · 승인 방이면 방장 승인을 거쳐 앉아요)
    if (d.hasPassword && !fd.get('password') && !spectate) { toast('자리에 앉으려면 비밀번호를 넣어 주세요 · 비밀번호 없이는 관전만 할 수 있어요', 'error'); if (form.password) form.password.focus(); return; }
    if (!S.user) LS.set('chandem:name', name);
    if (!(await saveRealName(form))) return;
    const res = await emit('room:join', { guest: guestCred(), seat: S.joinSeat === undefined ? undefined : S.joinSeat, code: d.code, name, password: fd.get('password') || '', spectator: spectate, avatar: readAvatar(form), photo: readPhoto(form), auth: S.auth });
    if (!res.ok) return;
    S.code = res.code;
    S.session = { token: res.token, playerId: res.playerId };
    LS.set(sessKey(res.code), S.session);
    S.view = res.pending ? 'pending' : 'room';
    render();
  };
}

function renderPending() {
  $app.innerHTML = `
  <main class="center-screen">
    ${logoHTML()}
    <div class="spinner" aria-hidden="true"></div>
    <p>방장의 승인을 기다리고 있어요…</p>
    <button class="btn btn-ghost" id="cancel">요청 취소</button>
  </main>`;
  $app.querySelector('#cancel').onclick = async () => {
    await emit('room:leave');
    LS.del(sessKey(S.code));
    S.session = null;
    nav('/');
    S.view = 'home';
    render();
  };
}

function renderMessage() {
  $app.innerHTML = `
  <main class="center-screen">
    ${logoHTML()}
    <p class="message">${esc(S.message)}</p>
    <button class="btn btn-gold" id="home">처음 화면으로</button>
  </main>`;
  $app.querySelector('#home').onclick = () => { nav('/'); S.code = null; S.view = 'home'; render(); };
}

// ── 대기실 ───────────────────────────────────────────
/** 방장 왕관 (카톡 오픈채팅처럼) — 게임 중 자리 · 오목 이름표 · 내 정보 줄에. 혼자 연습 방은 빼요 */
const hostCrown = (p, st, kind = '') => (p && p.isHost && !(st && st.room && st.room.practice) ? `<i class="host-crown ${kind === 'in' ? 'hc-in' : ''}" title="방장"><img src="/img/icons/crown.webp" alt="방장" draggable="false"></i>` : '');
function statusBadges(p, st) {
  const b = [];
  if (p.isHost) b.push('<span class="badge badge-gold">방장</span>');
  if (p.isBot) b.push('<span class="badge">봇</span>');
  if (p.role === 'spectator') b.push('<span class="badge">관전</span>');
  else if (st.room.phase === 'lobby' && !p.isBot) b.push(p.isHost ? '<span class="badge badge-ok">준비 완료</span>' : p.ready ? '<span class="badge badge-ok">준비 완료</span>' : '<span class="badge badge-wait">준비 전</span>');
  if (!p.connected) b.push('<span class="badge badge-warn">연결 끊김</span>');
  if (p.sittingOut) b.push('<span class="badge badge-wait">자리 비움</span>');
  return b.join('');
}

function settingsSummaryHTML(s) {
  const tour = s.mode === 'tournament';
  const sm = Number(s.sessionMinutes) || 0;
  return `<ul class="facts">
    ${s.dbl ? `<li><span>방식</span><b>더블 보드 · ${esc(DBL_NAMES[s.dbl] || '')}<br><small class="muted">${esc(DBL_HOW[s.dbl] || '')}</small></b></li>` : ''}
    ${bombRows(s)}
    <li><span>시작 칩</span><b>${fmt(s.startChips)}</b></li>
    <li><span>블라인드</span><b>${fmt(s.sb)} / ${fmt(s.bb)}</b></li>
    ${s.bounty27 ? `<li><span>27 바운티</span><b>2·7로 이기면 모두에게서 5BB(${fmt(s.bb * 5)})씩 받아요</b></li>` : ''}
    <li><span>인원</span><b>${s.minPlayers}~${s.maxPlayers}명</b></li>
    <li><span>턴 제한</span><b>${s.turnSeconds}초</b></li>
    <li><span>${tour ? '다시 참가' : '리바인'}</span><b>${tour ? (s.reentryLevels > 0 && s.rebuyMax === 0 ? `없음 (노리바인) · 늦은 참가는 레벨 ${s.reentryLevels}까지` : s.reentryLevels > 0 ? `레벨 ${s.reentryLevels}까지 · 1인 ${s.rebuyMax >= 99 ? '제한 없음' : `최대 ${s.rebuyMax}번`}` : '없음') : s.rebuyEnabled ? `${fmt(s.rebuyAmount)} · 최대 ${s.rebuyMax}번` : '없음'}</b></li>
    ${s.mode !== 'tournament' && s.game !== 'omok' && s.rebuyEnabled ? `<li><span>칩 추가</span><b>리바인 횟수 안에서 언제든 · 한 번에 ${fmt(s.rebuyFlex ? s.rebuyHi : s.rebuyAmount)}까지</b></li>` : ''}
    ${s.game !== 'omok' ? `<li><span>결과 보는 시간</span><b>${s.resultSeconds || 10}초</b></li>` : ''}
    <li><span>게임</span><b>${GAME_NAMES[s.game || 'holdem']}${s.game === 'seotda' ? ` (${s.cards === 3 ? `세 장 · ${s.sdOpen === 'one' ? '한 장 공개' : '공개 없음'}` : '두 장'})` : ''}</b></li>
    <li><span>방식</span><b>${s.mode === 'tournament' ? `토너먼트 · ${s.levelMinutes}분마다 블라인드 상승` : '일반'}</b></li>
    ${s.mode !== 'tournament' && s.game !== 'omok' ? `<li><span>게임 시간</span><b>${sm ? `${sm >= 60 ? `${Math.floor(sm / 60)}시간${sm % 60 ? ` ${sm % 60}분` : ''}` : `${sm}분`} · 끝나면 자동으로 끝나요` : '무제한'}</b></li>` : ''}
    ${s.mode === 'tournament' && (s.prizes || []).some(Boolean) ? `<li><span>상품·벌칙</span><b>${(s.prizes || []).map((t, i) => (t ? `${['1등', '2등', '3등', '꼴찌'][i]} ${esc(t)}` : '')).filter(Boolean).join(' · ')}</b></li>` : ''}
    <li><span>입장</span><b>${[s.hasPassword ? '비밀번호' : '', s.approval ? '방장 승인' : ''].filter(Boolean).join(' + ') || '링크만 있으면 누구나'}</b></li>
  </ul>`;
}

function inviteHTML(code) {
  const url = inviteUrl(code);
  const local = /\/\/(192\.168|10\.|172\.)/.test(url);
  return `
  <div class="invite">
    <img class="qr" src="/api/qr.svg?text=${encodeURIComponent(url)}" alt="방 참가 QR코드" width="168" height="168">
    <div class="invite-side">
      <div class="muted small">방 코드</div>
      <div class="room-code mono">${esc(code)}</div>
      <div class="invite-url mono small">${esc(url)}</div>
      <div class="row">
        <button class="btn btn-sm btn-gold" data-share>공유하기</button>
        <button class="btn btn-sm btn-outline" data-copy>링크 복사</button>
      </div>
      ${local ? '<p class="muted tiny">같은 와이파이에 연결된 휴대폰에서 열려요.</p>' : ''}
    </div>
  </div>`;
}

function bindInvite(root, code) {
  const url = inviteUrl(code);
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); toast('초대 링크를 복사했어요', 'ok'); }
    catch { prompt('이 링크를 복사해서 보내 주세요', url); }
  };
  root.querySelectorAll('[data-copy]').forEach((b) => { b.onclick = copy; });
  root.querySelectorAll('[data-share]').forEach((b) => {
    b.onclick = () => shareLink(url, '찬이의 게임월드 초대', `찬이의 게임월드 ${GAME_NAMES[gameOf(S.state)]} 방 ${code}에 들어와!`);
  });
}

// 여러 테이블 토너먼트에서 파이널로 합쳐져 닫힌 테이블
async function goFinalTable(code) { await emit('room:leave'); LS.del(sessKey(S.code)); S.state = null; S.session = null; S.code = null; S.wantSpectate = true; nav('/r/' + code); boot(); }
function renderClosedTable(st) {
  const m = st.room.tournament.mtt;
  $app.innerHTML = `<main class="home"><section class="panel closed-table">
    <h2 class="sec-title">🏆 파이널 테이블로 합쳐졌어요</h2>
    <p>이 테이블(테이블 ${m.tableNo})의 남은 사람은 모두 파이널 테이블로 옮겼어요. 토너먼트는 거기서 계속돼요.</p>
    <button class="btn btn-gold btn-lg" id="go-final">파이널 테이블 구경하기</button>
    <button class="btn btn-ghost" id="leave-closed">나가기</button></section></main>`;
  $app.querySelector('#go-final').onclick = () => goFinalTable(m.mainCode);
  $app.querySelector('#leave-closed').onclick = async () => { await emit('room:leave'); LS.del(sessKey(S.code)); S.state = null; S.code = null; nav('/'); S.view = 'gamehome'; render(); };
}
function renderLobby() {
  const st = S.state;
  if (st.room.tournament && st.room.tournament.mtt && st.room.tournament.mtt.closed) { renderClosedTable(st); return; }
  const me = st.me;
  const s = st.room.settings;
  const players = st.players.filter((p) => p.role === 'player').sort((a, b) => a.seat - b.seat);
  const specs = st.players.filter((p) => p.role === 'spectator' && (p.connected || p.isBot));
  const isHost = me && me.isHost;
  $app.innerHTML = `
  <main class="page lobby">
    <header class="page-head">${logoHTML(true)}<div class="spacer"></div>
      ${SHARE_BTN}
      <button class="icon-btn txt-btn snd-btn" id="sound-btn" aria-label="설정">설정</button>
      <button class="btn btn-sm btn-ghost" id="chart-btn">족보표</button>
    </header>
    ${guestNudgeHTML(st)}
    ${st.room.tournament && st.room.tournament.result ? `<section class="panel tr-last"><div class="sec-head"><h2 class="sec-title">지난 토너먼트 결과</h2><small class="muted">${hhmm(st.room.tournament.result.at)}</small></div>${tourneyResultHTML(st, st.room.tournament.result)}<div class="row-btns"><button class="btn btn-outline btn-sm" id="tr-open">크게 보기 · 복사</button>${tourneyHistBtnHTML()}</div></section>` : ''}
    ${roomSettle(st) ? settlementHTML(st, roomSettle(st)) : ''}
    <section class="panel">
      <h2 class="sec-title">친구 초대</h2>
      ${inviteHTML(st.room.code)}
    </section>
    ${isHost && st.pending && st.pending.length ? `
    <section class="panel attention">
      <h2 class="sec-title">참가 요청 ${st.pending.length}건</h2>
      ${st.pending.map((p) => `<div class="list-row"><b>${esc(p.name)}</b><div class="spacer"></div>
        <button class="btn btn-sm btn-gold" data-approve="${p.id}">수락</button>
        <button class="btn btn-sm btn-outline" data-reject="${p.id}">거절</button></div>`).join('')}
    </section>` : ''}
    <section class="panel">
      <h2 class="sec-title">참가자 ${players.length} / ${s.maxPlayers}명</h2>
      ${gameOf(st) === 'holdem' ? `<div class="lobby-talk">${talk.buttonsHTML()}</div>` : ''}
      ${me && me.chipCap ? `<div class="chip-today">${chipCapHTML(me.chipCap, me.chipCap.left < s.startChips ? '<small class="cap-low">시작 칩보다 적어요</small>' : '')}</div>` : ''}
      <div class="plist">
        ${players.map((p) => playerRowHTML(p, st, isHost)).join('') || '<p class="muted">아직 참가자가 없어요</p>'}
      </div>
      ${isHost && players.length < s.maxPlayers ? '<button class="btn btn-sm btn-outline add-bot" id="add-bot">봇 추가</button>' : ''}
      ${specs.length ? `<h3 class="sub-title">관전자 ${specs.length}명</h3><div class="plist">${specs.map((p) => playerRowHTML(p, st, isHost)).join('')}</div>` : ''}
    </section>
    ${gameOf(st) !== 'omok' && s.maxPlayers <= 10 ? `<section class="panel"><h2 class="sec-title">자리 고르기</h2>${seatMapHTML(st)}<p class="muted small center">${me && me.role === 'player' ? '빈자리를 누르면 그 자리로 옮겨요' : '빈자리를 누르면 그 자리에 앉아요'} · 딜러 버튼은 번호 순서(시계 방향)로 돌아요</p></section>` : ''}
    <section class="panel">
      <div class="sec-head"><h2 class="sec-title">방 설정</h2>${isHost ? '<button class="btn btn-sm btn-outline" id="edit-settings">설정 바꾸기</button>' : ''}</div>
      ${settingsSummaryHTML(s)}
    </section>
    ${P.roomMasterHTML()}
    <div class="lobby-actions">
      ${me && me.role === 'player' && !isHost ? `<button class="btn btn-lg ${me.ready ? 'btn-outline' : 'btn-gold'}" id="ready">${me.ready ? '준비 취소' : '준비 완료'}</button>` : ''}
      ${isHost ? `<button class="btn btn-lg btn-gold" id="start" ${st.room.startBlocker ? 'disabled' : ''}>게임 시작</button>
        <p class="muted small center">${st.room.startBlocker ? esc(st.room.startBlocker) : '모두 준비됐어요. 시작할 수 있어요!'}</p>` : `<p class="muted small center">방장이 게임을 시작하면 바로 테이블로 이동해요.</p>`}
      <div class="row center">
        ${me && !me.masterPeek ? `<button class="btn btn-sm btn-ghost" id="role">${me.role === 'player' ? '관전으로 바꾸기' : '참가자로 앉기'}</button>` : ''}
        <button class="btn btn-sm btn-ghost danger" id="leave">방 나가기</button>
      </div>
    </div>
  </main>`;
  bindInvite($app, st.room.code);
  bindCommon();
  const tro = $app.querySelector('#tr-open');
  if (tro) tro.onclick = () => openTourneyResult(st);
  // 게임이 끝나면: 같이 친 사람에게 칩 결과표를 한 번 띄운다 (닫아도 대기실과 「지난 게임」에 남음)
  const stl = roomSettle(st);
  if (stl) {
    bindSettle($app, st, stl);
    if (S.settleSeen !== stl.at && st.me && stl.rows.some((r) => r.id === st.me.id)) {
      S.settleSeen = stl.at;
      openModal('게임 끝', settlementHTML(st, stl, true), (b) => bindSettle(b, st, stl), { wide: true });
    }
  }
  RK.fitNames($app);
  RK.refreshRoom(st);
  $app.querySelectorAll('[data-approve]').forEach((b) => { b.onclick = () => emit('host:approve', { id: b.dataset.approve, ok: true }); });
  $app.querySelectorAll('[data-reject]').forEach((b) => { b.onclick = () => emit('host:approve', { id: b.dataset.reject, ok: false }); });
  bindPlayerMenus($app);
  const addBot = $app.querySelector('#add-bot');
  if (addBot) addBot.onclick = () => emit('host:bot');
  const ready = $app.querySelector('#ready');
  if (ready) ready.onclick = () => emit('lobby:ready', { ready: !me.ready });
  const start = $app.querySelector('#start');
  if (start) start.onclick = () => emit('lobby:start');
  const role = $app.querySelector('#role');
  if (role) role.onclick = () => emit('lobby:role', { spectator: me.role === 'player' });
  $app.querySelector('#leave').onclick = leaveRoom;
  P.bindRoomMaster($app, st.room.code);
  const edit = $app.querySelector('#edit-settings');
  if (edit) edit.onclick = () => openSettingsModal();
}

function seatMapHTML(st) {
  const N = Math.max(2, Math.min(10, st.room.tableSeats || st.room.settings.maxPlayers));
  const seated = st.players.filter((p) => p.role === 'player' && p.seat !== null);
  const mine = st.me && seated.find((p) => p.id === st.me.id);
  const base = mine && mine.seat < N ? mine.seat : 0;
  const pos = landPositions(N, 40, 38, 50);
  return `<div class="seat-map"><div class="sm-felt"></div>${pos.map((xy, r) => {
    const seat = (base + r) % N;
    const p = seated.find((x) => x.seat === seat);
    const me = p && st.me && p.id === st.me.id;
    return `<button type="button" class="sm-seat ${p ? 'taken' : ''} ${me ? 'me' : ''}" ${p ? 'disabled' : `data-sit="${seat}"`} style="left:${xy.x}%;top:${xy.y}%">${p ? `${avatarHTML(p, 'avatar-sm')}<b>${esc(p.name)}</b>` : `<span>${seat + 1}</span><small>빈자리</small>`}</button>`;
  }).join('')}</div>`;
}

async function doRebuy(amount) {
  const r = await emit('game:rebuy', amount ? { amount } : {});
  if (r.ok) { toast(`리바인 신청 완료${amount ? ` (+${fmt(amount)})` : ''}! 다음 판부터 적용돼요`, 'ok'); sound.play('chips'); }
}
// 칩 추가(애드온): 칩이 남아 있어도 언제든 · 다음 판부터
function openAddonModal(st) {
  const me = st.me;
  const s = st.room.settings;
  if (!me || !me.canAddon) { toast(!s.rebuyEnabled ? '이 방은 리바인이 꺼져 있어서 칩을 추가할 수 없어요' : me && me.rebuys >= s.rebuyMax ? `리바인 ${s.rebuyMax}번을 다 썼어요` : me && me.role === 'player' && me.chipCap && me.chipCap.left < Math.max(1, me.addonLo || 0) ? `오늘 칩 한도(${fmt(me.chipCap.cap)}칩)까지 ${fmt(me.chipCap.left)}칩 남아서 더 추가할 수 없어요 · 밤 12시에 다시 채워져요` : me && me.stack === 0 ? '칩을 다 잃었을 때는 리바인 버튼으로 사요' : '지금은 칩을 추가할 수 없어요', 'info'); return; }
  const hi = me.addonLeft;
  const per = Math.max(1, me.addonPer || hi);
  const left = s.rebuyMax - me.rebuys;
  const lo = Math.max(me.addonLo || 0, 1);
  const bbStep = Math.max(1, s.bb || 1);
  const step = per % bbStep === 0 && (lo <= bbStep || lo % bbStep === 0) ? bbStep : 1; // 슬라이더가 리바인 금액의 배수에 딱 맞게
  const unit = '칩';
  const nice = (v) => { const u = Math.max(step, v >= 1000 ? 100 : v >= 200 ? 50 : 10); return Math.max(step, Math.round(v / u) * u); };
  // 빠른 버튼: 리바인 1번치의 절반 · 1번치 · 2번치 · … · 남은 횟수 전부 (최대 5개)
  const mult = left >= 99 ? [1, 2, 3, 5] : [...new Set([1, 2, 3, left].filter((k) => k >= 1 && k <= left))];
  const quick = [...new Set([nice(per / 2), ...mult.map((k) => per * k)].filter((v) => v >= Math.max(step, lo) && v <= hi))].slice(0, 5);
  const start = Math.min(hi, per);
  const usesOf = (v) => Math.max(1, Math.ceil(v / per));
  const label = (v) => (v % per === 0 && v > per ? `+${fmt(v)} · ${v / per}번` : `+${fmt(v)}`);
  openModal('칩 추가', `<div class="rebuy-pick">
    <p class="muted small">지금 칩 <b>${fmt(me.stack)}</b> · 바이인 합계 <b>${fmt(me.buyIn)}</b> · 남은 리바인 <b>${left >= 99 ? '제한 없음' : `${left}번`}</b>${me.pendingAdd ? ` · 대기 중 <b>+${fmt(me.pendingAdd)}</b>` : ''}${me.chipCap ? ` · 오늘 남은 칩 한도 <b>${fmt(me.chipCap.left)}</b>` : ''}</p>
    <div class="rp-amt">+<b id="ad-v">${fmt(start)}</b> ${unit}</div>
    <p class="small center" id="ad-use"></p>
    <input type="range" id="ad-r" min="${Math.min(Math.max(step, lo), hi)}" max="${hi}" step="${step}" value="${start}">
    <div class="rp-quick">${quick.map((v) => `<button type="button" class="btn btn-sm btn-outline" data-ad="${v}">${label(v)}</button>`).join('')}</div>
    <p class="muted tiny">리바인 1번 = 최대 ${fmt(per)}. 남은 횟수 안이면 <b>여러 번치를 한 번에</b> 추가할 수 있어요. 진행 중인 판이 끝나면 칩에 더해지고, 내 바이인에도 더해져요${me.pendingAdd ? ' · 대기 중인 금액에 합쳐져요' : ''}</p>
    <button class="btn btn-gold btn-lg" id="ad-go" type="button">칩 추가 신청</button></div>`, (b) => {
    const r = b.querySelector('#ad-r'); const v = b.querySelector('#ad-v'); const u = b.querySelector('#ad-use');
    const set = (x) => { r.value = x; const n = Number(r.value); v.textContent = fmt(n); const k = usesOf(n); u.innerHTML = `리바인 <b>${k}번</b> 사용${left >= 99 ? '' : ` · 남는 리바인 ${left - k}번`}${n % per && k > 1 ? ` <span class="muted tiny">(${fmt(per * k)}까지 같은 횟수)</span>` : ''}`; };
    set(start);
    r.oninput = () => set(r.value);
    b.querySelectorAll('[data-ad]').forEach((q) => { q.onclick = () => set(q.dataset.ad); });
    b.querySelector('#ad-go').onclick = async () => {
      const a = Number(r.value); closeModal();
      const res = await emit('game:addon', { amount: a });
      if (res.ok) { toast(`칩 추가 +${fmt(a)} 신청 완료 · ${st.hand && !st.hand.finished ? '이번 판이 끝나면' : '곧'} 들어가요`, 'ok'); sound.play('chips'); }
    };
  });
}
// 리바인 금액 고르기: '각자 정하기' 방 · 또는 리바인이 2번 이상 남은 일반 방(몰아서 한 번에)
function rebuyPickable(st) {
  const s = st.room.settings;
  if (s.mode === 'tournament' || st.room.practice || st.room.wallet) return false;
  return s.rebuyFlex || (st.me && s.rebuyMax - st.me.rebuys > 1);
}
function openRebuyPick(st, then, label) { // then: 관전석에서 '리바인하고 앉기' (금액을 고른 뒤 앉기까지)
  const s = st.room.settings;
  const me = st.me;
  const left = Math.max(1, s.rebuyMax - (me ? me.rebuys : 0));
  const flex = s.rebuyFlex;
  const per = flex ? s.rebuyHi : s.rebuyAmount;
  const capLeft = me && me.chipCap ? me.chipCap.left : Infinity; // 하루 칩 한도
  const hi = Math.max(1, Math.min(per * Math.min(left, 99), capLeft));
  const lo0 = flex ? s.rebuyLo : s.rebuyAmount;
  const bbStep = Math.max(1, s.bb || 1);
  const step = per % bbStep === 0 && lo0 % bbStep === 0 ? bbStep : 1;
  const lo = Math.min(hi, lo0);
  const unit = '칩';
  const start = Math.min(hi, Math.max(lo, s.rebuyAmount));
  const mult = left >= 99 ? [1, 2, 3, 5] : [...new Set([1, 2, 3, left].filter((k) => k >= 1 && k <= left))];
  const quick = [...new Set([...(flex ? [lo] : []), ...mult.map((k) => per * k)])].filter((v) => v >= lo && v <= hi).slice(0, 5);
  const usesOf = (v) => Math.max(1, Math.ceil(v / per));
  openModal('리바인 금액', `<div class="rebuy-pick">
    <p class="muted small">리바인 1번 = 최대 ${fmt(per)} · 남은 리바인 <b>${left >= 99 ? '제한 없음' : `${left}번`}</b> · 여러 번치를 <b>한 번에</b> 살 수 있어요${capLeft < Infinity ? ` · 오늘 남은 칩 한도 <b>${fmt(capLeft)}</b>` : ''}</p>
    <div class="rp-amt"><b id="rp-v">${fmt(start)}</b> ${unit}</div>
    <p class="small center" id="rp-use"></p>
    <input type="range" id="rp-r" min="${lo}" max="${hi}" step="${step}" value="${start}">
    <div class="rp-quick">${quick.map((v) => `<button type="button" class="btn btn-sm btn-outline" data-rp="${v}">${fmt(v)}${v > per ? ` · ${usesOf(v)}번` : ''}</button>`).join('')}</div>
    <p class="muted tiny">${then ? '자리에 앉고 다음 판부터 칩이 들어가요' : '다음 판부터 적용돼요'}</p>
    <button class="btn btn-gold btn-lg" id="rp-go" type="button">${esc(label || '리바인 신청')}</button></div>`, (b) => {
    const r = b.querySelector('#rp-r'); const v = b.querySelector('#rp-v'); const u = b.querySelector('#rp-use');
    const set = (x) => { r.value = x; const n = Number(r.value); v.textContent = fmt(n); const k = usesOf(n); u.innerHTML = `리바인 <b>${k}번</b> 사용${left >= 99 ? '' : ` · 남는 리바인 ${left - k}번`}`; };
    set(start);
    r.oninput = () => set(r.value);
    b.querySelectorAll('[data-rp]').forEach((q) => { q.onclick = () => set(q.dataset.rp); });
    b.querySelector('#rp-go').onclick = () => { const a = Number(r.value); closeModal(); if (then) then(a); else doRebuy(a); };
  });
}
// 칩을 다 잃어 관전석으로 옮겨진 사람: 관전석에서 바로 '리바인하고 앉기' (일반 게임) · '다시 참가' (토너먼트)
//  seat: 빈자리를 눌렀으면 그 자리 (없으면 원래 앉았던 자리 → 빈 곳)
function comeBack(st, seat) {
  const cb = st.me && st.me.comeBack;
  if (!cb) return;
  if (cb.why) { toast(cb.why, 'info'); return; }
  if (cb.kind === 'rebuy' && rebuyPickable(st)) { openRebuyPick(st, (a) => comeBackGo(a, seat), '리바인하고 앉기'); return; }
  comeBackGo(undefined, seat);
}
async function comeBackGo(amount, seat) {
  const cb = S.state && S.state.me && S.state.me.comeBack;
  const r = await emit('game:comeBack', { amount, seat });
  if (!r.ok) return;
  sound.play('chips');
  if (r.movedTo) return; // 이 테이블이 꽉 차서 다른 테이블로 옮겨 앉음 → 'room:moved' 가 화면을 바꿔요
  if (cb && cb.kind === 'reenter') toast(`다시 참가했어요 · 칩 ${fmt(cb.chips)}`, 'ok');
  else toast(`리바인 신청 완료${amount ? ` (+${fmt(amount)})` : ''} · ${r.seat != null ? `${r.seat + 1}번 자리에 ` : ''}앉았어요 · 다음 판부터 칩이 들어가요`, 'ok');
}
function playerRowHTML(p, st, isHost) {
  const me = st.me && st.me.id === p.id;
  return `<div class="list-row ${me ? 'is-me' : ''}${isHost && !me ? ' has-acts' : ''}" data-pid="${esc(p.id)}">
    ${avatarHTML(p, 'avatar-sm')}
    <div class="grow"><b>${esc(p.name)}</b>${RK.badgeHTML(p.id)}${P.masterBadge(p.master)}${me ? ' <span class="muted small">(나)</span>' : ''}
      ${st.room.phase === 'playing' && p.role === 'player' ? `<div class="muted small">칩 ${fmt(p.stack)}${p.rebuys ? ` · 리바인 ${p.rebuys}회` : ''}</div>` : ''}</div>
    <div class="badges">${statusBadges(p, st)}</div>
    ${isHost && !me ? `<div class="row-acts">${p.isBot || p.leaving || st.room.practice ? '' : `<button class="btn btn-sm btn-gold kick-btn" type="button" data-pass="${esc(p.id)}" aria-label="${esc(p.name)}님에게 방장 넘기기">👑 방장 넘기기</button>`}<button class="btn btn-sm btn-outline danger kick-btn" type="button" data-kick="${esc(p.id)}">내보내기</button></div>` : ''}
  </div>`;
}

function bindPlayerMenus(root) {
  root.querySelectorAll('[data-pmenu]').forEach((b) => {
    b.onclick = () => {
      const p = S.state.players.find((x) => x.id === b.dataset.pmenu);
      if (!p) return;
      openModal(`${p.name}님 관리`, `
        <div class="stack">
          ${p.isBot ? '' : '<button class="btn btn-outline" data-act="transfer">방장 넘기기</button>'}
          <button class="btn btn-outline danger" type="button" data-kick="${esc(p.id)}">방에서 내보내기</button>
        </div>`, (body) => {
        const tr = body.querySelector('[data-act="transfer"]');
        if (tr) tr.onclick = async () => { const r = await emit('host:transfer', { id: p.id }); if (r.ok) { toast('방장을 넘겼어요', 'ok'); closeModal(); } };
      });
    };
  });
}

// 방장: 내보내기 버튼 (참가자 줄 · 자리를 눌러 뜨는 선수 카드 · 메뉴의 「내보내기」 어디서 눌러도 같은 처리)
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-kick]');
  if (!b || !S.state) return;
  e.preventDefault();
  const p = S.state.players.find((x) => x.id === b.dataset.kick);
  if (!p) { toast('이미 나간 사람이에요', 'info'); return; }
  if (!confirm(`${p.name}님을 방에서 내보낼까요?${p.connected || p.isBot ? '' : ' (지금 연결이 끊긴 상태예요)'}`)) return;
  const r = await emit('host:kick', { id: p.id });
  if (r && r.ok) { toast(`${p.name}님을 내보냈어요`, 'ok'); if (b.closest('#modal-root')) closeModal(); }
});
// 12/14 c 방장 미리 넘기기 (사장님 「방장주기도 나갈때만 보여서 불편하데 … 미리넘겨주는 기능도」)
//  전엔 ☰ 메뉴 → 접힌 「참가자」 → 「⋯」 안이나 나갈 때 고르는 칸에만 있어서 못 찾았다
//  → ☰ 메뉴 「방장」 묶음의 「방장 넘기기」 칸 · 자리를 눌러 뜨는 선수 카드의 「방장 넘기기」 버튼 (봇 · 나가는 사람 · 연습 방은 빼고)
function hostHeirs(st) {
  const me = st && st.me;
  if (!me || !me.isHost || st.room.practice) return [];
  return st.players.filter((p) => p.id !== me.id && !p.isBot && !p.leaving).sort((a, b) => (b.connected ? 1 : 0) - (a.connected ? 1 : 0));
}
function openHostPassModal() {
  const heirs = hostHeirs(S.state);
  openModal('방장 넘기기', heirs.length
    ? `<p class="muted small">누른 사람이 바로 새 방장이 돼요. 나는 방에 그대로 남아요.</p>
      <div class="pass-list">${heirs.map((p) => `<button type="button" class="btn btn-outline pass-row" data-pass="${esc(p.id)}"><b>${esc(p.name)}</b>${p.role === 'player' ? '' : '<small class="muted">관전</small>'}${p.connected ? '' : '<small class="muted">연결 끊김</small>'}<span class="pass-go">넘기기</span></button>`).join('')}</div>`
    : '<p class="muted">방장을 넘길 사람이 없어요 · 봇 말고 다른 사람이 들어오면 넘길 수 있어요</p>');
}
// 방장 넘기기 버튼 (메뉴의 「방장 넘기기」 창 · 선수 카드 어디서 눌러도 같은 처리) — 바뀌면 모두에게 「○○님이 새 방장이에요」가 뜸
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-pass]');
  if (!b || !S.state) return;
  e.preventDefault();
  const p = S.state.players.find((x) => x.id === b.dataset.pass);
  if (!p || p.leaving) { toast('이미 나간 사람이에요', 'info'); return; }
  if (!confirm(`${p.name}님에게 방장을 넘길까요?${p.connected ? '' : '\n(지금 연결이 끊긴 상태라 돌아올 때까지 방을 관리하지 못해요)'}`)) return;
  const r = await emit('host:transfer', { id: p.id });
  if (r && r.ok && b.closest('#modal-root')) closeModal();
});
function openKickModal() {
  const st = S.state;
  const others = st.players.filter((p) => !p.leaving && (!st.me || p.id !== st.me.id));
  openModal('방에서 내보내기', others.length
    ? `<p class="muted small">잘못 들어온 사람 · 연결이 끊긴 채 남은 사람을 정리할 수 있어요. 내보낸 사람도 방 코드로 다시 들어올 수 있어요.</p>
      <div class="plist">${others.sort((a, b) => (a.connected ? 1 : 0) - (b.connected ? 1 : 0)).map((p) => playerRowHTML(p, st, true)).join('')}</div>`
    : '<p class="muted">나 말고 다른 참가자가 없어요</p>', (body) => bindPlayerMenus(body));
}

function openSettingsModal() {
  const s = S.state.room.settings;
  const live = S.state.room.phase === 'playing';
  openModal(live ? '게임 중 설정 바꾸기' : '방 설정 바꾸기', `<form class="form" id="set-form">${live ? '<p class="live-note">게임 중이라 <b>게임 종류·방식·블라인드</b>는 그대로예요 (블라인드는 메뉴의 「블라인드 올리기」 투표로). 나머지는 바꾸면 <b>진행 중인 판이 끝난 뒤</b> 적용돼요.</p>' : ''}${settingsFormHTML(s)}<button class="btn btn-gold btn-lg">저장</button></form>`, (body) => {
    const form = body.querySelector('#set-form');
    if (live) {
      form.dataset.live = '1';
      ['mode', 'sb', 'bb', 'minPlayers', 'cards', 'sdOpen', 'dbl', 'levelMinutes', 'tableSize', 'reentryLevels', 'rebuyMaxT', 'blindLevels'].forEach((n) => form.querySelectorAll(`[name="${n}"]`).forEach((i) => { i.disabled = true; const w = i.closest('.seg') || i.closest('.field') || i.closest('label'); if (w) w.classList.add('locked'); }));
    }
    form.dataset.game = s.game || 'holdem'; // 게임에 맞는 칸만 (섯다: 기본 판돈)
    bindSd3(form);
    bindTourneyEst(form); // 일반·토너먼트에 맞는 칸만
    bindMoreSet(form);
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (live) form.querySelectorAll('[disabled]').forEach((i) => { i.disabled = false; }); // 잠근 칸도 값은 그대로 보낸다 (서버가 어차피 무시)
      const next = readSettings(form);
      if (live) Object.assign(next, { mode: s.mode, sb: s.sb, bb: s.bb, minPlayers: s.minPlayers });
      const bad = validateSettings(next);
      if (bad) { openMoreSet(form); toast(bad, 'error'); return; }
      const r = await emit('lobby:settings', { settings: next });
      if (r.ok) { toast(live ? (r.changed ? '바꿨어요 · 이번 판이 끝나면 적용돼요' : '바뀐 게 없어요') : '설정을 저장했어요', 'ok'); closeModal(); }
    };
  });
}

// 나가기: 바로 밖으로 튕기지 않고 — 관전으로 남기 / 이 게임 대기 화면으로 / 메인으로
function leaveRoom() { openExitMenu(); }
/** 방을 나감 (heirId: 방장을 넘길 사람 · 없으면 자동) */
async function exitRoom(toLobby, heirId) {
  const g = gameOf(S.state);
  S.exitAfter = null;
  if (heirId) await emit('host:transfer', { id: heirId }); // 고른 사람에게 방장을 넘기고 나감
  await emit('room:leave');
  LS.del(sessKey(S.code));
  S.session = null; S.state = null; S.code = null;
  S.game = toLobby ? g : S.game;
  nav('/');
  S.view = toLobby ? 'gamehome' : 'home';
  closeModal();
  render();
}
// 12/14 b 나가기 예약 (피망 · 한게임 포커처럼): 판 중에 「이번 판 끝나고 나가기」 → 판을 끝까지 치고, 결과를 잠깐 본 뒤 저절로 나감
function exitReserved(st = S.state) { return !!(S.exitAfter && st && S.exitAfter.code === st.room.code); }
function checkExitAfter(st) {
  const r = S.exitAfter;
  if (!r) return;
  if (r.code !== st.room.code || !st.me) { S.exitAfter = null; return; }
  const h = st.hand;
  if (h && (!h.finished || h.reveal)) return; // 판이 아직 진행 중 · 패 공개 연출 중
  if (r.timer) return;
  r.timer = setTimeout(async () => {
    if (S.exitAfter !== r || !S.state || S.state.room.code !== r.code) return;
    await exitRoom(true, r.heir);
    toast('예약한 대로 방을 나왔어요', 'ok');
  }, h ? 2500 : 300); // 결과를 잠깐 보여 주고 나감
}
function openExitMenu() {
  const st = S.state;
  if (!st) return;
  const me = st.me;
  const g = gameOf(st);
  const inHand = st.hand && !st.hand.finished && st.players.some((p) => p.id === me?.id && ['inhand', 'allin'].includes(p.status));
  const canWatch = me && me.role === 'player' && !st.room.practice && !st.room.online;
  // 토너먼트 중(칩이 남은 사람): 관전 대신 '자리 비우기'(칩 그대로) · 나가면 기권
  const inTourney = !!(st.room.tournament && st.room.tournament.running && me && me.role === 'player' && (me.stack || 0) > 0);
  const reserved = exitReserved(st);
  const canReserve = inHand && !inTourney && !reserved; // 토너먼트는 나가면 기권이라 예약 없이 '자리 비우기'
  // 방장이 나갈 때: 방장을 넘길 사람 고르기 (안 고르면 자동 — 앉아 있는 사람 중 먼저 들어온 사람)
  const heirs = hostHeirs(st);
  const heirHTML = heirs.length ? `<div class="host-pick"><b>👑 방장을 누구에게 넘길까요?</b>
      <label><input type="radio" name="heir" value="" checked><span>자동으로 <small class="muted">(앉아 있는 사람 중 먼저 들어온 사람)</small></span></label>
      ${heirs.map((p) => `<label><input type="radio" name="heir" value="${esc(p.id)}"><span>${esc(p.name)}${p.role === 'player' ? '' : ' <small class="muted">(관전)</small>'}${p.connected ? '' : ' <small class="muted">(연결 끊김)</small>'}</span></label>`).join('')}
      <small class="muted">방 나가기 · 메인으로를 누를 때 넘겨요. 관전으로 남으면 방장 그대로예요.</small></div>` : '';
  openModal(reserved ? '나가기 예약됨' : '게임을 나가시겠습니까?', `
    ${reserved ? '<p class="exit-rsv"><b>이번 판이 끝나면 저절로 나가요.</b><br><small class="muted">판은 끝까지 쳐 주세요.</small></p>' : ''}
    <p class="muted small">${inHand ? (canReserve ? '‘지금 나가기’는 진행 중인 판을 다이(폴드)해요. ' : reserved ? '‘지금 나가기’를 누르면 이번 판은 다이(폴드)돼요. ' : '진행 중인 판은 다이(폴드) 처리돼요. ') : ''}${st.room.practice ? '연습 방은 나가면 사라져요.' : inTourney ? '<b style="color:#ff8a7a">토너먼트 중에 방을 나가면 기권이에요.</b> 칩이 사라지고 지금 순위로 기록돼요. 잠깐 자리를 뜨는 거면 ‘자리 비우기’를 눌러 주세요.' : '방을 나가도 초대 링크로 다시 들어올 수 있어요.'}</p>
    <div class="stack">
      ${reserved ? '<button class="btn btn-gold" data-act="unreserve">나가기 예약 취소</button>' : ''}
      ${canReserve ? `<button class="btn btn-gold" data-act="after">이번 판 끝나고 나가기</button>` : ''}
      ${canWatch && !reserved ? (inTourney ? '<button class="btn btn-gold" data-act="watch">자리 비우기 <small class="muted">(칩 그대로 · 차례엔 바로 다이)</small></button>' : '<button class="btn btn-outline" data-act="watch">관전으로 남기 <small class="muted">(자리만 비우고 구경)</small></button>') : ''}
      ${heirHTML}
      <button class="btn ${canReserve || reserved ? 'btn-outline' : 'btn-gold'}" data-act="lobby">${inHand ? '지금 나가기' : '방 나가기'} → ${GAME_INFO[g].name} 대기 화면</button>
      <button class="btn btn-ghost" data-act="home">${inHand ? '지금 메인으로' : '메인으로'}</button>
      <button class="btn btn-ghost" data-act="stay">계속 있을게요</button>
    </div>`, (body) => {
    body.querySelector('[data-act="stay"]').onclick = closeModal;
    const w = body.querySelector('[data-act="watch"]');
    if (w) w.onclick = async () => { const r = await emit('lobby:role', { spectator: true }); if (r.ok) { S.exitAfter = null; closeModal(); toast(r.sittingOut ? '자리 비움 · 돌아오면 ‘자리로 돌아가기’를 눌러 주세요' : r.later ? '이번 판은 다이, 다음 판부터 관전해요' : '관전으로 바꿨어요. 언제든 다시 앉을 수 있어요', 'ok'); } };
    const heirOf = () => { const h = body.querySelector('input[name="heir"]:checked'); return h && h.value ? h.value : null; };
    const af = body.querySelector('[data-act="after"]');
    if (af) af.onclick = () => {
      S.exitAfter = { code: st.room.code, heir: heirOf() };
      closeModal();
      toast('이번 판이 끝나면 나가요 · 왼쪽 위 「예약」을 누르면 취소', 'ok');
      render();
    };
    const un = body.querySelector('[data-act="unreserve"]');
    if (un) un.onclick = () => { S.exitAfter = null; closeModal(); toast('나가기 예약을 취소했어요', 'ok'); render(); };
    body.querySelector('[data-act="lobby"]').onclick = () => exitRoom(true, heirOf());
    body.querySelector('[data-act="home"]').onclick = () => exitRoom(false, heirOf());
  });
}

function bindCommon() {
  const chart = document.getElementById('chart-btn');
  if (chart) chart.onclick = () => (gameOf(S.state) === 'seotda' ? openModal('섯다 족보', `<div class="sd-chart">${seotdaChartHTML()}</div>`, null, { wide: true }) : openModal('족보표', handChartHTML(), null, { wide: true }));
  const sb = document.getElementById('sound-btn');
  if (sb) sb.onclick = openSoundModal;
  const sh = document.getElementById('share-top');
  if (sh) sh.onclick = shareTop;
}

function openSoundModal() {
  const p = sound.getPrefs();
  // 12/11 g: 제목 「소리 설정」 → 「설정」 (확률 · BB · 표정도 여기서 바꿔서) · 소리 / 배경음악 / 게임 화면으로 묶음
  openModal('설정', `
    <div class="form set-modal">
      <section class="set-group"><h3>소리</h3>
      <label class="switch"><input type="checkbox" id="snd-mute" ${p.muted ? 'checked' : ''}><span>음소거</span></label>
      <label class="switch"><input type="checkbox" id="snd-voice" ${p.voice ? 'checked' : ''}><span>콜·다이 음성 듣기</span></label>
      <label class="switch"><input type="checkbox" id="snd-friend" ${p.friendLoud ? 'checked' : ''}><span>친구 방에서도 콜·다이 음성 <small class="muted">(큰 연출 소리도 · 기본 꺼짐 · 표정 소리는 늘 나요)</small></span></label>
      <label class="field"><span>콜·다이 목소리</span>
        <select class="input" id="snd-pack">${sound.VOICE_PACKS.map((v) => `<option value="${v.id}" ${(p.voicePack || 'basic') === v.id ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select></label>
      <label class="field"><span>효과음·음성 볼륨 <b id="vol-val">${Math.round(p.volume * 100)}%</b></span>
        <input type="range" id="snd-vol" min="0" max="100" value="${Math.round(p.volume * 100)}"></label>
      <button class="btn btn-outline" id="snd-test">소리 들어보기</button>
      </section>
      <section class="set-group"><h3>배경음악</h3>
      <label class="switch"><input type="checkbox" id="snd-music" ${p.music ? 'checked' : ''}><span>배경음악 듣기 <small class="muted">(친구 방에선 작게)</small></span></label>
      <label class="field"><span>배경음악 볼륨 <b id="mvol-val">${Math.round(p.musicVolume * 100)}%</b></span>
        <input type="range" id="snd-mvol" min="0" max="100" value="${Math.round(p.musicVolume * 100)}"></label>
      ${sound.HOLDEM_SONGS.length > 1 ? `<label class="field"><span>배경음악 곡 <small class="muted">(첫 화면 · 홀덤)</small></span>
        <select class="input" id="snd-song">${sound.songChoices().map(([k, t]) => `<option value="${k}" ${sound.songChoice() === k ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>` : ''}
      </section>
      <section class="set-group"><h3>게임 화면</h3>
      ${IS_PC ? '' : `<label class="switch"><input type="checkbox" id="snd-plock" ${S.portLock ? 'checked' : ''}><span>화면 세로로 고정 <small class="muted">(${IS_IOS ? '아이폰은 폰 설정에서 · 켜면 하는 법' : '기울여도 안 돌아요 · 전체 화면'})</small></span></label>`}
      <label class="switch"><input type="checkbox" id="snd-odds" ${S.oddsOff ? '' : 'checked'}><span>이길 확률 · 추천 보기 <small class="muted">(AI하고만 칠 때 · 초보 테이블은 늘 보여요 · 친구 방에선 안 떠요)</small></span></label>
      <label class="switch"><input type="checkbox" id="snd-bb" ${S.bbView ? 'checked' : ''}><span>칩 숫자를 BB로 보기 <small class="muted">(홀덤 · 빅블라인드 몇 배)</small></span></label>
      <label class="switch"><input type="checkbox" id="snd-emote" ${S.emoteOff ? '' : 'checked'}><span>다른 사람 표정 보기 <small class="muted">(그림·소리)</small></span></label>
      ${sound.isWinter() ? `<label class="switch"><input type="checkbox" id="snd-xmas" ${LS.get('chandem:xmasOff', false) ? '' : 'checked'}><span>${sound.isXmas() ? '크리스마스 장식 <small class="muted">(눈 · 전구)</small>' : '겨울 장식 <small class="muted">(눈 · 고드름)</small>'}</span></label>` : ''}
      </section>
      ${!S.state || gameOf(S.state) === 'holdem' ? `<section class="set-group"><h3>홀덤 베팅</h3>
      ${betSizesHTML()}
      <label class="switch"><input type="checkbox" id="snd-hk" ${S.hotkeys ? 'checked' : ''}><span>PC 단축키 · 마우스 휠 <small class="muted">(F 폴드 · D 콜 · S 레이즈 · QWER 금액 버튼 · 휠로 금액 조절 · 남의 차례엔 F · D로 미리 고르기)</small></span></label>
      </section>` : ''}
      <p class="muted small">휴대폰 무음 모드에서는 소리가 나지 않을 수 있어요.</p>
    </div>`, (body) => {
    body.querySelector('#snd-mute').onchange = (e) => { sound.setMuted(e.target.checked); updateSoundIcon(); };
    body.querySelector('#snd-voice').onchange = (e) => sound.setVoice(e.target.checked);
    body.querySelector('#snd-pack').onchange = (e) => { sound.unlock(); sound.setVoicePack(e.target.value); setTimeout(() => sound.play('v_call'), 120); };
    const xm = body.querySelector('#snd-xmas');
    if (xm) xm.onchange = (e) => { LS.set('chandem:xmasOff', !e.target.checked); applyXmas(); };
    body.querySelector('#snd-emote').onchange = (e) => setEmoteOff(!e.target.checked);
    body.querySelector('#snd-odds').onchange = (e) => setOddsOff(!e.target.checked);
    body.querySelector('#snd-bb').onchange = (e) => setBBView(e.target.checked);
    const pl = body.querySelector('#snd-plock');
    if (pl) pl.onchange = async (e) => { const ok = await setPortLock(e.target.checked); if (!ok && e.target.isConnected) e.target.checked = S.portLock; };
    const hk = body.querySelector('#snd-hk');
    if (hk) { hk.onchange = (e) => setHotkeys(e.target.checked); bindBetSizes(body); }
    body.querySelector('#snd-vol').oninput = (e) => { sound.setVolume(e.target.value / 100); body.querySelector('#vol-val').textContent = e.target.value + '%'; };
    body.querySelector('#snd-music').onchange = (e) => { sound.unlock(); sound.setMusic(e.target.checked); };
    body.querySelector('#snd-friend').onchange = (e) => { sound.unlock(); sound.setFriendLoud(e.target.checked); };
    body.querySelector('#snd-mvol').oninput = (e) => { sound.setMusicVolume(e.target.value / 100); body.querySelector('#mvol-val').textContent = e.target.value + '%'; };
    const sg = body.querySelector('#snd-song');
    if (sg) sg.onchange = (e) => { sound.unlock(); sound.setSong(e.target.value); };
    body.querySelector('#snd-test').onclick = () => { sound.unlock(); sound.play('chips'); setTimeout(() => sound.play('v_call'), 200); };
  });
}
// 설정 버튼 그림: 톱니 (12/11 g — 소리만 있는 창이 아니라서 · 사장님 「그냥 설정 이미지여야」) · 음소거면 모서리에 작은 음소거 표시
function setIcoHTML() { return TI.setgear + (sound.getPrefs().muted ? `<i class="tb-mute" aria-hidden="true">${TI.mute}</i>` : ''); }
function updateSoundIcon() {
  const b = document.getElementById('sound-btn');
  if (b && b.classList.contains('tb-ico')) b.innerHTML = setIcoHTML();
}

// ── 게임 테이블 ───────────────────────────────────────
// 인원수별 자리 좌표 (퍼센트). 0번은 나(아래 가운데), 이후 시계방향: 왼쪽 아래 → 위 → 오른쪽.
// 바닥 카드·팟이 있는 가운데 띠(세로 38~58%)는 비워 둔다.
const LAYOUTS = {
  1: [[50, 9]],
  2: [[20, 12], [80, 12]],
  3: [[11, 24], [50, 8], [89, 24]],
  4: [[11, 26], [31, 8], [69, 8], [89, 26]],
  5: [[11, 70], [11, 24], [50, 8], [89, 24], [89, 70]],
  6: [[11, 70], [11, 24], [31, 7], [69, 7], [89, 24], [89, 70]],
  7: [[14, 87], [10, 64], [10, 24], [50, 7], [90, 24], [90, 64], [87, 85]],
  8: [[14, 87], [10, 64], [10, 25], [30, 7], [70, 7], [90, 25], [90, 64], [87, 85]],
  9: [[14, 87], [10, 64], [10, 25], [25, 7], [50, 5], [75, 7], [90, 25], [90, 64], [87, 85]],
};
// 키 작은 폰(테이블 높이 470px 미만): 옆자리를 가운데 줄보다 더 위·아래로
const LAYOUTS_COMPACT = {
  1: [[50, 7]],
  2: [[20, 10], [80, 10]],
  3: [[10, 21], [50, 6], [90, 21]],
  4: [[10, 22], [31, 6], [69, 6], [90, 22]],
  5: [[10, 72], [10, 21], [50, 6], [90, 21], [90, 72]],
  6: [[10, 72], [10, 21], [31, 6], [69, 6], [90, 21], [90, 72]],
  7: [[13, 90], [9, 66], [9, 22], [50, 6], [91, 22], [91, 66], [88, 90]],
  8: [[13, 90], [9, 66], [9, 23], [30, 6], [70, 6], [91, 23], [91, 66], [88, 90]],
  9: [[13, 90], [9, 66], [9, 23], [25, 6], [50, 4], [75, 6], [91, 23], [91, 66], [88, 90]],
};
function seatPositions(n, compact = false) {
  const others = (compact ? LAYOUTS_COMPACT : LAYOUTS)[Math.max(1, Math.min(9, n - 1))];
  return [{ x: S.state && gameOf(S.state) === 'holdem' ? 40 : 50, y: 90 }, ...others.map(([x, y]) => ({ x, y }))];
}

// 가로 화면인가 (폰을 눕히거나 넓은 컴퓨터 화면)
function isLand() { return innerWidth > innerHeight * 1.15; }
function orientOf() { return S.state && gameOf(S.state) !== 'omok' && isLand() ? 'land' : 'port'; }
function mountGame() {
  $app.innerHTML = `
  <div class="game" data-orient="${orientOf()}">
    <header class="g-top" id="g-top"></header>
    <div class="g-banner" id="g-banner"></div>
    <div class="g-main">
      <div class="table-wrap"><div class="table" id="g-table"></div>
        <div class="emote-tray" id="emote-tray" hidden></div>
      </div>
      <div class="g-side">
        <section class="g-me" id="g-me"></section>
        <section class="g-actions" id="g-actions"></section>
      </div>
    </div>
    <div id="fx-layer" aria-hidden="true"></div>
  </div>`;
  S.gameMounted = true;
  S.actionSig = '';
  prefetchFx();
  const tray = document.getElementById('emote-tray');
  document.getElementById('g-me').addEventListener('click', (e) => {
    if (e.target.closest('#emote-btn')) { e.stopPropagation(); tray.hidden = !tray.hidden; }
  });
  syncTray();
  tray.addEventListener('click', (e) => {
    const b = e.target.closest('[data-emote]'); if (!b) return;
    tray.hidden = true; emit('game:emote', { kind: b.dataset.emote });
  });
}

// 화면을 돌리면(가로↔세로) 테이블 모양을 다시 맞춘다
let orientT = 0;
function refitOrient() {
  const g = document.querySelector('.game');
  if (!g || S.view !== 'room' || !S.state || S.state.room.phase === 'lobby') return;
  const o = orientOf();
  if (g.dataset.orient !== o) { releaseActH(); g.dataset.orient = o; S.actionSig = ''; renderGame(); }
  else if (gameOf(S.state) !== 'omok') renderTable(S.state);
}
window.addEventListener('resize', () => {
  clearTimeout(orientT);
  orientT = setTimeout(refitOrient, 160);
});
// 폰은 돌리는 동안 크기를 몇 번에 나눠 알려 줘서, 다 돈 뒤에 한 번 더 맞춘다
window.addEventListener('orientationchange', () => setTimeout(() => { fitAppHeight(); unshiftApp(); refitOrient(); }, 600));
// 지금 그려진 모양(가로/세로)이 화면 모양과 같은지 — 돌리는 도중엔 달라서, 그때 잰 높이는 틀린 값
function orientDrawn() { const g = document.querySelector('.game'); return !g || !g.dataset.orient || g.dataset.orient === orientOf(); }
// 붙잡아 둔 아래쪽(버튼 칸) 높이를 푼다
function releaseActH() {
  S.actH = null; clearTimeout(S.actHRel);
  const a = document.getElementById('g-actions');
  if (a) { a.style.minHeight = ''; if (a.parentElement) a.parentElement.style.minHeight = ''; }
}
// 가로/세로 바꾸기 — 폰: 「화면 방향」 창 · PC(폰의 「PC 화면으로 보기」도): ① 방향만 바로 잠가 본다 ② 안 되면 전체 화면으로 바꾼 뒤 잠근다
// 세로로 돌아갈 땐 전체 화면을 풀어 원래대로
async function toggleOrient() {
  if (!IS_PC) { openOrientModal(); return; }
  const wantLand = !isLand();
  const so = screen.orientation;
  if (!wantLand && document.fullscreenElement) {
    try { so.unlock(); } catch {}
    document.exitFullscreen().catch(() => {});
    S.fsOn = false;
    return;
  }
  const dir = wantLand ? 'landscape' : 'portrait';
  if (so && so.lock) {
    try { await so.lock(dir); S.fsOn = true; return; } catch {}
    const root = document.documentElement;
    if (wantLand && root.requestFullscreen) {
      try {
        await root.requestFullscreen({ navigationUI: 'hide' });
        await so.lock(dir);
        S.fsOn = true;
        return;
      } catch { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
    }
  }
  toast(wantLand ? '폰을 가로로 돌려 주세요 (자동 회전 켜기)' : '폰을 세로로 세워 주세요', 'info');
}

function renderGame() {
  setDeckStyle(gameOf(S.state) === 'seotda' ? 'hwatu' : 'poker');
  if (gameOf(S.state) === 'omok') {
    if (!S.gameMounted || !document.getElementById('g-table')) mountGame();
    const st = S.state;
    syncTray();
    renderTop(st);
    renderBanner(st);
    renderOmok(st);
    tickTimers();
    omokEffects(st);
    return;
  }
  if (!S.gameMounted || !document.getElementById('g-table')) mountGame();
  const st = S.state;
  syncTray();
  renderTop(st);
  renderBanner(st);
  renderTable(st);
  renderMe(st);
  renderActions(st);
  tickTimers();
  runEffects(st);
  if (S.quiet) landAllCards();
}

// 게임 화면 아이콘 (선 아이콘, 글자색 따라감)
const TI = {
  menu: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  cards: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="6" width="10" height="14" rx="2"/><path d="M10 4.5l7.6 2.2a2 2 0 0 1 1.4 2.5l-3 10.3"/></svg>',
  link: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
  list: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 7h12M8 12h12M8 17h12"/><circle cx="4" cy="7" r=".8"/><circle cx="4" cy="12" r=".8"/><circle cx="4" cy="17" r=".8"/></svg>',
  sound: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>',
  mute: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>',
  rotate: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="3" width="10" height="18" rx="2"/><path d="M3 14a9 9 0 0 0 5 6.5M21 10a9 9 0 0 0-5-6.5"/><path d="M3 18v-4h4M21 6v4h-4"/></svg>',
  lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5.5" y="10.5" width="13" height="10" rx="2"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3"/><path d="M12 14.5v2"/></svg>',
  chat: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5h16v10H9l-5 4z"/><path d="M8 10h8"/></svg>',
  full: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg>',
  unfull: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/></svg>',
  // 설정 창 버튼: 홈 화면 설정과 같은 은색 톱니 그림 (12/11 g)
  setgear: '<i class="hic hic-gear" aria-hidden="true"></i>',
  gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.5 5.5l1.8 1.8M16.7 16.7l1.8 1.8M5.5 18.5l1.8-1.8M16.7 7.3l1.8-1.8"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 8v8M8 12h8"/></svg>',
  chip: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4"/><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3"/></svg>',
  seat: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h10v8H7z"/><path d="M5 12h14v3H5zM7 15v5M17 15v5"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M10 9v6M14 9v6"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M10 8.5l5.5 3.5-5.5 3.5z"/></svg>',
  book: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.5h9a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h9"/></svg>',
  eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V6M6 11l6-6 6 6"/></svg>',
  pct: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.5 5.5l-13 13"/><circle cx="7.5" cy="7.5" r="2.5"/><circle cx="16.5" cy="16.5" r="2.5"/></svg>',
  flag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 21V4M6 4h11l-2 4 2 4H6"/></svg>',
  door: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4H6v16h8"/><path d="M11 12h10M18 9l3 3-3 3"/></svg>',
  crown: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17.5L3 7.5l5 4 4-6.5 4 6.5 5-4-1 10z"/><path d="M5 20.5h14"/></svg>',
  phone: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/></svg>',
  phoneV: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="2.5" width="10" height="19" rx="2"/></svg>',
  phoneH: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="7" width="19" height="10" rx="2"/></svg>',
  smile: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M8.5 14.2a4.6 4.6 0 0 0 7 0"/><path d="M9 9.6v.8M15 9.6v.8"/></svg>',
  palette: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.8 1.5-1.8-.4-1.2.3-2.2 1.6-2.2h1.9a3.5 3.5 0 0 0 3.5-3.5c0-5.2-3.8-9.5-8.5-9.5z"/><circle cx="8" cy="11" r="1"/><circle cx="11" cy="7.5" r="1"/><circle cx="15.5" cy="8.5" r="1"/></svg>',
};
// ── 전체 화면 ──
// 안드로이드 크롬·삼성 인터넷·PC: 버튼 한 번으로 전체 화면 · 아이폰 사파리는 웹페이지 전체 화면을 막아 둬서 「홈 화면에 추가(앱 설치)」로만 (앱으로 열면 주소창 없이 꽉 차요)
const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
const canFullscreen = () => !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen) && !(IS_IOS && /iPhone|iPod/i.test(UA));
async function toggleFullscreen() {
  if (fsEl()) {
    // 방향 고정은 전체 화면이어야 걸려서, 전체 화면을 끄면 고정도 같이 푼다 (12/14)
    if (dirLocked()) { saveDirLock(''); toast('전체 화면을 끄면서 화면 고정도 풀었어요', 'info'); }
    try { await (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch {} S.userFs = false; setTimeout(() => { if (S.state) renderTop(S.state); }, 300); return; }
  if (isStandalone() && IS_IOS) { toast('이미 앱으로 열려 있어서 전체 화면이에요', 'info'); return; }
  if (!canFullscreen()) { openFullscreenHelp(); return; }
  const el = document.documentElement;
  try { await (el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen()); S.userFs = true; }
  catch { openFullscreenHelp(); }
  setTimeout(() => { if (S.state && S.view === 'room') renderTop(S.state); }, 300);
}
document.addEventListener('fullscreenchange', () => { if (S.view === 'room' && S.state && document.getElementById('g-top')) renderTop(S.state); });
function openFullscreenHelp() {
  openModal('전체 화면으로 하려면', `<div class="fs-help">
    <p>${IS_IOS ? '<b>아이폰 사파리는 웹페이지가 전체 화면을 쓰지 못하게 막아 두었어요.</b> (애플 정책이라 사이트에서 바꿀 수 없어요)' : '이 브라우저는 전체 화면 버튼을 지원하지 않아요.'}</p>
    <p class="fs-way"><b>방법: 앱으로 설치하기</b> — ${IS_IOS ? '사파리에서 「홈 화면에 추가」' : '크롬 ⋮ → 「설치 및 바로가기 만들기」 → 「설치」'}를 하고, 생긴 아이콘으로 열면 <b>주소창 없이 화면을 꽉 채워요.</b> 1분이면 돼요.</p>
    <button class="btn btn-gold btn-lg" id="fs-inst" type="button">설치 방법 보기</button>
    ${IS_IOS ? '<p class="muted tiny">당장은: 폰을 가로로 돌리면 사파리 주소창이 작아져서 화면을 더 넓게 쓸 수 있어요</p>' : ''}</div>`, (b) => { b.querySelector('#fs-inst').onclick = () => openInstallGuide(); });
}
function renderTop(st) {
  const el = document.getElementById('g-top');
  const pendingCount = st.pending ? st.pending.length : 0;
  const holdem = gameOf(st) === 'holdem';
  el.classList.toggle('top2', holdem);
  if (holdem) {
    const tn = st.room.tournament;
    const mid = tn && tn.running ? `<b>레벨 ${tn.level} · ${fmt(tn.sb)}/${fmt(tn.bb)}${st.room.settings.ante === 'bb' ? ' · 앤티' : ''}</b><small>${tn.paused ? '❚❚ 멈춤' : `다음 <i data-level-at="${tn.nextAt}">-</i>`}</small>`
      : `<b>${st.room.practiceTable ? esc(st.room.practiceTable) + ' · ' : ''}${fmt(st.room.settings.sb)}/${fmt(st.room.settings.bb)}${st.room.settings.ante === 'bb' ? ' · 앤티' : ''}${st.room.settings.bounty27 ? ' · 27 바운티' : ''}${st.room.settings.dbl ? ' · ' + (DBL_NAMES[st.room.settings.dbl] || '').split(' ')[0] : ''}</b><small>${st.room.finalLeft ? `<i class="tb-final">${finalText(st)}</i>` : st.room.endsAt ? `⏰ 정산까지 <i data-level-at="${st.room.endsAt}">-</i>` : `${st.room.practiceTable ? (st.room.online ? '온라인' : 'AI 상대') : `방 ${esc(st.room.code)}`}${st.room.handNo ? ` · ${st.room.handNo}번째 판` : ''}`}</small>`;
    // 관전 중인 사람: 위 줄에 '관전 N명' (누르면 이름 목록)
    const specs = st.players.filter((p) => p.role === 'spectator' && !p.leaving && !p.isBot && p.connected); // 연결 끊긴 사람은 빼고 (다시 들어오면 바로 보임)
    const specBtn = specs.length ? `<button type="button" class="tb-spec" id="tb-spec">관전 ${specs.length}명 · ${esc(specs.slice(0, 2).map((p) => p.name).join(', '))}${specs.length > 2 ? ' 외' : ''}</button>` : '';
    // 12/14 b 나가기를 메뉴 맨 아래(스크롤해야 보임)에서 맨 왼쪽 위로 — 피망 · 한게임 포커처럼 문 그림 + 「나가기」 글자 · 예약하면 「예약」
    const rsv = exitReserved(st);
    el.innerHTML = `
      <button class="tb-ico tb-exit${rsv ? ' on' : ''}" id="exit-btn" aria-label="${rsv ? '나가기 예약됨 · 누르면 취소하거나 바로 나가기' : '나가기'}">${TI.door}<span>${rsv ? '예약' : '나가기'}</span></button>
      <button class="tb-ico" id="menu-btn" aria-label="메뉴">${TI.menu}${pendingCount ? `<span class="dot">${pendingCount}</span>` : ''}</button>
      ${finishBtnHTML(st)}
      <div class="tb-mid">${mid}${specBtn ? `<div class="tb-pills">${specBtn}</div>` : ''}</div>
      <button class="tb-ico" id="log-btn" aria-label="기록 · 칩 장부">${TI.list}</button>
      <button class="tb-ico" id="orient-btn" data-nolock aria-label="${S.portLock ? '화면 방향 (세로로 고정됨)' : S.landLock ? '화면 방향 (가로로 고정됨)' : '화면 방향'}">${TI.rotate}${dirLocked() ? `<i class="tb-lockb" aria-hidden="true">${TI.lock}</i>` : ''}</button>
      ${isStandalone() && IS_IOS ? '' : `<button class="tb-ico" id="fs-btn" data-nolock aria-label="${fsEl() ? '전체 화면 끄기' : '전체 화면'}">${fsEl() ? TI.unfull : TI.full}</button>`}
      <button class="tb-ico" id="sound-btn" aria-label="설정">${setIcoHTML()}</button>`;
    bindCommon();
    const fsb = el.querySelector('#fs-btn');
    if (fsb) fsb.onclick = toggleFullscreen;
    el.querySelector('#log-btn').onclick = () => openHistory();
    const sp = el.querySelector('#tb-spec');
    if (sp) sp.onclick = () => openModal(`관전 중 ${specs.length}명`, `<div class="spec-list">${specs.map((p) => `<div class="list-row">${avatarHTML(p, 'avatar-sm')}<div class="grow"><b>${esc(p.name)}</b></div></div>`).join('')}</div>`);
    el.querySelector('#orient-btn').onclick = toggleOrient;
    el.querySelector('#menu-btn').onclick = openMenuModal;
    el.querySelector('#exit-btn').onclick = openExitMenu;
    bindTopExtras(el, st);
    tickLevel();
    return;
  }
  // 12/14 d 섯다 · 오목도 홀덤처럼 맨 왼쪽 위에 「나가기」 (사장님 「응」 — 전엔 ☰ 메뉴 안에만 있었음) · 예약하면 「예약」
  const rsv2 = exitReserved(st);
  el.innerHTML = `
    <button class="tb-ico tb-exit${rsv2 ? ' on' : ''}" id="exit-btn" aria-label="${rsv2 ? '나가기 예약됨 · 누르면 취소하거나 바로 나가기' : '나가기'}">${TI.door}<span>${rsv2 ? '예약' : '나가기'}</span></button>
    ${logoHTML(true)}
    <div class="g-info"><span class="mono">${esc(st.room.code)}</span><span>${st.room.finalLeft ? `<b class="tb-final">${finalText(st)}</b>` : st.room.handNo ? `${st.room.handNo}번째 판` : ''}</span></div>
    <div class="spacer"></div>
    ${finishBtnHTML(st, true)}
    ${st.room.online ? '' : `<button class="icon-btn share-icon" id="share-top" aria-label="초대 링크 공유">${P.hubIcon('link')}</button>`}
    <button class="btn btn-sm btn-ghost" id="chart-btn">족보표</button>
    <button class="icon-btn txt-btn" id="log-btn" aria-label="베팅 내역">기록</button>
    <button class="icon-btn txt-btn snd-btn" id="sound-btn" aria-label="설정">설정</button>
    <button class="icon-btn" id="menu-btn" aria-label="메뉴"><i class="burger" aria-hidden="true"><i></i></i>${pendingCount ? `<span class="dot">${pendingCount}</span>` : ''}</button>`;
  bindCommon();
  el.querySelector('#log-btn').onclick = openLogModal;
  el.querySelector('#menu-btn').onclick = openMenuModal;
  el.querySelector('#exit-btn').onclick = openExitMenu;
  bindTopExtras(el, st);
}

// ── 게임 끝내기(방장): 몇 판 더 하고 끝낼지 ──
function canFinish(st) {
  return !!(st.me && st.me.isHost && st.room.phase === 'playing' && !st.room.tournament && gameOf(st) !== 'omok' && !st.room.practice && !st.room.wallet); // 친구 방 일반 게임
}
function finalText(st) {
  const n = st.room.finalLeft;
  return st.room.finalDone ? '🏁 곧 끝나요' : n === 1 ? '🏁 마지막 판!' : `🏁 남은 ${n}판`;
}
/** 방장에게만: 위 줄의 '종료' 버튼 (예약하면 남은 판 수) */
function finishBtnHTML(st, txt = false) {
  if (!canFinish(st)) return '';
  const n = st.room.finalLeft;
  if (txt) return `<button class="btn btn-sm ${n ? 'btn-gold' : 'btn-outline'} fin-btn" id="fin-btn">🏁 ${st.room.finalDone ? '곧 끝' : n ? `남은 ${n}판` : '종료'}</button>`;
  return `<button class="tb-ico tb-fin ${n ? 'on' : ''}" id="fin-btn" aria-label="게임 끝내기">${TI.flag}<span>${st.room.finalDone ? '끝' : n ? `${n}판` : '종료'}</span></button>`;
}
function bindTopExtras(el, st) {
  const fb = el.querySelector('#fin-btn');
  if (fb) fb.onclick = () => openFinishModal();
  // 마지막 판이 시작되면 모두에게 크게 한 번 알림
  const n = st.room.finalLeft;
  if (n === 1 && st.room.handNo && S.finalToast !== st.room.code + ':' + st.room.handNo) {
    S.finalToast = st.room.code + ':' + st.room.handNo;
    toast('🏁 마지막 판이에요! 이 판이 끝나면 게임을 마쳐요', 'ok');
    try { sound.play('turn'); } catch {}
  }
}
/** 방장: 몇 판 더 하고 끝낼지 고르기 */
function openFinishModal() {
  const st = S.state;
  if (!st || !canFinish(st)) return;
  const n = st.room.finalLeft;
  const running = !!(st.hand && !st.hand.finished);
  const choices = [[1, running ? '이번 판까지' : '다음 한 판까지'], [2, '2판 더'], [3, '3판 더'], [5, '5판 더'], [10, '10판 더']];
  openModal('게임 끝내기', `<div class="fin-pick">
    ${n ? `<p class="fin-now">${n === 1 ? '🏁 지금 <b>마지막 판</b>이에요' : `🏁 지금 <b>${n}판</b> 남았어요`} · 다 끝나면 자동으로 게임이 끝나요</p>` : ''}
    <p class="fin-q">${n ? '남은 판 수를 바꾸려면 고르세요' : '몇 판 더 하고 끝낼까요?'}</p>
    <div class="fin-grid">${choices.map(([k, t]) => `<button type="button" class="btn ${k === 1 ? 'btn-gold' : 'btn-outline'}" data-fin="${k}">${t}</button>`).join('')}</div>
    <div class="fin-own"><input type="number" id="fin-n" min="1" max="50" inputmode="numeric" placeholder="직접 (1~50)"><button type="button" class="btn btn-outline" id="fin-go">판으로 정하기</button></div>
    <p class="muted small">정한 판이 다 끝나면 <b>모두 대기실로 돌아가고 칩 결과표가 떠요.</b> 마지막 판이 되면 화면 위에 「🏁 마지막 판!」이 보여요.</p>
    ${n ? '<button type="button" class="btn btn-outline danger fin-cancel" id="fin-cancel">끝내기 취소 (계속하기)</button>' : ''}
  </div>`, (b) => {
    const go = async (k) => {
      k = Math.floor(Number(k));
      if (!(k >= 1 && k <= 50)) { toast('1판에서 50판 사이로 정해 주세요', 'info'); return; }
      const r = await emit('host:finish', { n: k });
      if (r && r.ok !== false) { closeModal(); toast(k === 1 ? (running ? '이번 판이 끝나면 끝나요' : '다음 한 판만 하고 끝나요') : `${k}판 더 하고 자동으로 끝나요`, 'ok'); }
    };
    b.querySelectorAll('[data-fin]').forEach((x) => { x.onclick = () => go(x.dataset.fin); });
    b.querySelector('#fin-go').onclick = () => go(b.querySelector('#fin-n').value);
    const c = b.querySelector('#fin-cancel');
    if (c) c.onclick = async () => { await emit('host:finishCancel'); closeModal(); toast('끝내기를 취소했어요 · 계속해요', 'info'); };
  });
}
// 리바인 · 다시 참가 안내 띠 닫기 (✕) — 같은 방 · 같은 리바인 횟수 · 칩 있음/없음이 그대로인 동안은 다시 안 띄움 (12/09)
// 칩이 0이 되거나 리바인을 한 번 더 하면 다시 떠요 · 리바인은 왼쪽 위 메뉴, 관전석에서는 빈 자리를 눌러도 돼요
function rbKey(st, kind) { const me = st.me || {}; return `gw:rbOff:${st.room.code}:${kind}:${me.rebuys || 0}:${me.stack > 0 ? 1 : 0}`; }
function rbOff(k) { try { if (sessionStorage.getItem(k) === '1') return true; } catch {} return !!(S.rbOffMem && S.rbOffMem[k]); }
function rbSetOff(k) { try { sessionStorage.setItem(k, '1'); } catch {} (S.rbOffMem = S.rbOffMem || {})[k] = true; }
const rbX = (k) => `<button type="button" class="rb-x" data-rbx="${esc(k)}" aria-label="닫기" title="닫기">✕</button>`;
function renderBanner(st) {
  const el = document.getElementById('g-banner');
  const me = st.me;
  const msgs = [];
  if (!S.connected) msgs.push(['warn', '서버와 연결이 끊겼어요. 다시 연결하는 중…']);
  if (me && me.role === 'player') {
    if (me.pendingAdd > 0) msgs.push(['info', `칩 추가 대기 중 · 다음 판부터 +${fmt(me.pendingAdd)}`]);
    if (me.pendingRebuy > 0) msgs.push(['info', `리바인 대기 중 · 다음 판부터 +${fmt(me.pendingRebuy)}`]);
    else if (me.canRebuy) {
      const s = st.room.settings;
      const row = st.players.find((p) => p.id === me.id);
      const inHand = st.hand && !st.hand.result && !st.hand.finished && row && row.status && !['folded', 'waiting', 'out'].includes(row.status);
      // 칩이 남아 판을 치는 중이면 안내를 숨겨요 (화면 위가 길어져 콜·다이 버튼이 밀려나지 않게) · 판이 끝나거나 폴드하면 작은 한 줄로
      const rk = rbKey(st, 'rb');
      if (!(inHand && me.stack > 0) && !rbOff(rk)) {
        if (s.mode === 'tournament') msgs.push(['gold rb-slim', `칩 없음 · 다시 참가하면 칩 ${fmt(s.startChips)}${s.rebuyMax >= 99 ? '' : ` · ${s.rebuyMax - me.rebuys}번 남음`}`, `<button class="btn btn-sm btn-gold" id="rebuy-btn">다시 참가</button>${rbX(rk)}`]);
        else msgs.push(['gold rb-slim', `칩 ${me.stack === 0 ? '없음' : '부족'} · 리바인 ${s.rebuyMax >= 99 ? '' : `${s.rebuyMax - me.rebuys}번 남음`}`, '<button class="btn btn-sm btn-gold" id="rebuy-btn">리바인</button>' + rbX(rk)]);
      }
    } else if (me.stack === 0 && !(st.hand && !st.hand.result && st.players.find((p) => p.id === me.id)?.status === 'allin')) {
      msgs.push(['info', `칩이 모두 떨어졌어요${me.rebuyWhy ? ` · ${me.rebuyWhy}` : ''}. 이제 관전하며 응원해 주세요`]);
    }
    if (me.sittingOut) msgs.push(['away', gameOf(st) !== 'omok' && !st.room.tournament ? '자리 비움 중 · 돌아올 때까지 카드를 안 받아요 (화면을 누르면 돌아와요)' : `자리 비움 중 · 내 차례엔 ${gameOf(st) === 'omok' ? '자동으로 한 수 둬요' : '바로 다이해요'} (화면을 누르면 돌아와요)`, '<button class="btn btn-sm btn-gold" id="sitin-btn">자리로 돌아가기</button>']);
    const myRow = st.players.find((p) => p.id === me.id);
    if (st.room.phase === 'playing' && myRow && myRow.status === 'waiting' && !me.sittingOut) msgs.push(['info', '다음 판부터 참여해요 · 이번 판은 구경 중']);
  }
  // 칩을 다 잃어 관전석으로 옮겨진 사람: 관전석에서 바로 돌아오기 (일반 게임 리바인 · 토너먼트 다시 참가)
  const cbk = me && me.role === 'spectator' && me.comeBack ? rbKey(st, me.comeBack.why ? 'cbw' : 'cb') : '';
  if (cbk && !rbOff(cbk)) {
    const cb = me.comeBack;
    const left = cb.left == null ? '' : ` · ${cb.left}번 남음`;
    if (cb.why) msgs.push(['info', `${cb.kind === 'reenter' ? '탈락해서' : '칩을 다 잃어서'} 관전 중 · ${cb.why}`, rbX(cbk)]);
    else if (cb.kind === 'reenter') msgs.push(['gold rb-slim', `탈락해서 관전 중 · 다시 참가하면 칩 ${fmt(cb.chips)}${left}`, `<button class="btn btn-sm btn-gold" id="comeback-btn">다시 참가</button>${rbX(cbk)}`]);
    else msgs.push(['gold rb-slim', `칩을 다 잃어서 관전 중 · 리바인하면 다시 앉아요${left}`, `<button class="btn btn-sm btn-gold" id="comeback-btn">리바인하고 앉기${rebuyPickable(st) ? '' : ` (+${fmt(st.room.settings.rebuyAmount)})`}</button>${rbX(cbk)}`]);
  }
  if (st.room.waiting) msgs.push(['info', '카드를 받을 수 있는 참가자가 2명 이상이 되면 다음 판이 시작돼요']);
  const holdemPlaying = gameOf(st) === 'holdem' && st.room.phase === 'playing';
  const nudge = holdemPlaying ? '' : guestNudgeHTML(st, true);
  const tn = st.room.tournament;
  if (tn && tn.mtt && tn.mtt.closed) msgs.push(['gold', '🏆 파이널 테이블로 합쳐졌어요. 이 테이블은 끝났어요', '<button class="btn btn-sm btn-gold" id="to-final">파이널 테이블 구경</button>']);
  if (tn && tn.running) {
    const canPause = me && (tn.mtt ? tn.mtt.director === me.id : me.isHost);
    const pauseBtn = canPause ? `<button class="btn btn-sm ${tn.paused ? 'btn-gold' : 'btn-outline'}" id="pause-btn">${tn.paused ? '► 다시 시작' : '❚❚ 멈춤'}</button>` : '';
    if (gameOf(st) === 'holdem') msgs.push(['tourney tn-slim', `${tn.mtt && tn.mtt.tables > 1 ? `테이블 ${tn.mtt.tableNo}/${tn.mtt.tables} · ` : ''}남은 ${tn.mtt ? tn.mtt.alive : tn.alive}/${tn.mtt ? tn.mtt.entrants : tn.entrants}명 · 다음 ${fmt(tn.nextSb)}/${fmt(tn.nextBb)}`, `<button type="button" class="bb-sw ${S.bbView ? 'on' : ''}" id="bb-sw" role="switch" aria-checked="${S.bbView}" aria-label="칩 숫자를 BB(빅블라인드 몇 배)로 보기"><i>칩</i><i>BB</i></button>${pauseBtn}`]);
    else msgs.push(['tourney', `레벨 ${tn.level} · ${fmt(tn.sb)}/${fmt(tn.bb)} · ${tn.mtt && tn.mtt.tables > 1 ? `테이블 ${tn.mtt.tableNo}/${tn.mtt.tables} · 전체 남은 ${tn.mtt.alive}/${tn.mtt.entrants}명` : tn.mtt ? `파이널 · 남은 ${tn.mtt.alive}/${tn.mtt.entrants}명` : `남은 ${tn.alive}/${tn.entrants}명`}`, `<span class="lvl-next">다음 ${fmt(tn.nextSb)}/${fmt(tn.nextBb)} · ${tn.paused ? '<b>멈춤</b>' : `<b data-level-at="${tn.nextAt}">-</b>`}</span>${pauseBtn}`]);
    if (tn.paused) msgs.push(['gold', me && me.isHost ? '❚❚ 잠깐 멈춤 중 · 블라인드 시계도 멈춰 있어요' : '❚❚ 방장이 잠깐 멈췄어요 · 곧 다시 시작해요']);
  }
  if (st.room.finalDone) msgs.push(['gold', '🏁 마지막 판이 끝났어요 · 곧 게임이 끝나요']);
  else if (st.room.finalLeft) msgs.push(['gold', st.room.finalLeft === 1 ? '🏁 마지막 판이에요 · 이 판이 끝나면 게임이 끝나요' : `🏁 마지막 ${st.room.finalLeft}판 남았어요 · 다 돌면 게임이 끝나요`]);
  // 블라인드 변경 투표: 자리에 앉은 사람 모두 동의해야 다음 판부터 바뀜
  const bv = st.room.blindVote;
  if (bv) {
    const sd = gameOf(st) === 'seotda';
    const now = sd ? `${fmt(st.room.settings.bb)}` : `${fmt(st.room.settings.sb)}/${fmt(st.room.settings.bb)}`;
    const next = sd ? `${fmt(bv.bb)}` : `${fmt(bv.sb)}/${fmt(bv.bb)}`;
    const what = sd ? '판돈' : '블라인드';
    const count = `동의 ${bv.yes.length}/${bv.voters.length}`;
    if (me && bv.voters.includes(me.id) && !bv.yes.includes(me.id)) {
      msgs.push(['gold', `🗳 ${bv.byName}님 제안: ${what} ${now} → ${next} (${count} · 모두 동의하면 다음 판부터)`, '<button class="btn btn-sm btn-gold" data-bvote="1">동의</button><button class="btn btn-sm btn-outline" data-bvote="0">반대</button>']);
      if (S.blindVoteSeen !== bv.until) { S.blindVoteSeen = bv.until; sound.play('turn'); }
    } else {
      msgs.push(['info', `🗳 ${what} ${next}로 올리기 투표 중 · ${count}`, me && me.isHost ? '<button class="btn btn-sm btn-outline" id="bvote-cancel">취소</button>' : '']);
    }
  }
  // 방장: 게임 중 들어오고 싶은 사람
  if (me && me.isHost && st.pending) {
    for (const p of st.pending) msgs.push(['gold', p.seat ? `${p.name}님이 관전하다 자리에 앉고 싶어해요` : `${p.name}님이 들어오고 싶어해요`, `<button class="btn btn-sm btn-gold" data-approve="${p.id}">수락</button><button class="btn btn-sm btn-outline" data-reject="${p.id}">거절</button>`]);
    const ids = st.pending.map((p) => p.id).join(',');
    if (ids && ids !== S.pendingSeen) { S.pendingSeen = ids; sound.play('turn'); }
  }
  el.innerHTML = msgs.map(([k, t, btn]) => `<div class="banner banner-${k}"><span>${esc(t)}</span>${btn || ''}</div>`).join('') + nudge;
  el.querySelectorAll('[data-rbx]').forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      const k = b.dataset.rbx;
      rbSetOff(k);
      renderBanner(S.state || st);
      toast(k.includes(':cbw:') ? '닫았어요' : k.includes(':cb:') ? '닫았어요 · 빈 자리를 누르면 다시 앉을 수 있어요' : '닫았어요 · 리바인은 왼쪽 위 메뉴(☰)에서도 할 수 있어요');
    };
  });
  tickLevel();
  const bsw = el.querySelector('#bb-sw');
  if (bsw) bsw.onclick = toggleBBView;
  el.querySelectorAll('[data-approve]').forEach((b) => { b.onclick = () => emit('host:approve', { id: b.dataset.approve, ok: true }); });
  el.querySelectorAll('[data-reject]').forEach((b) => { b.onclick = () => emit('host:approve', { id: b.dataset.reject, ok: false }); });
  const rb = el.querySelector('#rebuy-btn');
  if (rb) rb.onclick = () => {
    if (rebuyPickable(st)) { openRebuyPick(st); return; }
    doRebuy();
  };
  const cbb = el.querySelector('#comeback-btn');
  if (cbb) cbb.onclick = () => comeBack(S.state || st);
  const tf = el.querySelector('#to-final');
  if (tf && tn && tn.mtt) tf.onclick = () => goFinalTable(tn.mtt.mainCode);
  el.querySelectorAll('[data-bvote]').forEach((b) => { b.onclick = () => emit('game:blindVote', { yes: b.dataset.bvote === '1' }); });
  const bc = el.querySelector('#bvote-cancel');
  if (bc) bc.onclick = () => emit('host:blindsCancel');
  const pb = el.querySelector('#pause-btn');
  if (pb) pb.onclick = () => emit('host:pause', { on: !(st.room.tournament && st.room.tournament.paused) });
  const si = el.querySelector('#sitin-btn');
  if (si) si.onclick = () => emit('game:sitin');
}

// ── 오목 ────────────────────────────────────────────
function omokStone(c, x, y, extra = '') {
  return `<circle class="stone stone-${c} ${extra}" cx="${x + 0.5}" cy="${y + 0.5}" r="0.44"></circle>`;
}
function omokBoardSVG(o, preview, myColor) {
  const lines = [];
  for (let i = 0; i < 15; i++) {
    lines.push(`<line x1="0.5" y1="${i + 0.5}" x2="14.5" y2="${i + 0.5}"></line><line x1="${i + 0.5}" y1="0.5" x2="${i + 0.5}" y2="14.5"></line>`);
  }
  const stars = [[3, 3], [11, 3], [7, 7], [3, 11], [11, 11]].map(([x, y]) => `<circle class="star" cx="${x + 0.5}" cy="${y + 0.5}" r="0.11"></circle>`).join('');
  const win = new Set((o.winLine || []).map(([x, y]) => y * 15 + x));
  const stones = [];
  for (let i = 0; i < 225; i++) {
    const c = o.cells[i];
    if (c === '.') continue;
    const x = i % 15, y = Math.floor(i / 15);
    const last = o.lastMove && o.lastMove.x === x && o.lastMove.y === y;
    stones.push(omokStone(c, x, y, `${win.has(i) ? 'stone-win' : ''} ${last ? 'stone-last' : ''}`));
    if (last) stones.push(`<circle class="last-dot" cx="${x + 0.5}" cy="${y + 0.5}" r="0.12"></circle>`);
  }
  const pv = preview ? omokStone(myColor, preview.x, preview.y, 'stone-preview') : '';
  return `<svg class="omok-board" id="omok-board" viewBox="0 0 15 15" role="img" aria-label="오목판">
    <rect x="0" y="0" width="15" height="15" class="omok-wood"></rect>
    <g class="omok-grid">${lines.join('')}</g>${stars}${stones.join('')}${pv}</svg>`;
}
function omokPlayerHTML(p, color, st, label) {
  if (!p) return `<div class="omok-player"><span class="muted">상대를 기다리는 중</span></div>`;
  const turn = st.hand && !st.hand.finished && st.hand.toActId === p.id;
  return `<div class="omok-player ${turn ? 'is-turn' : ''}" data-id="${esc(p.id)}">
    ${avatarHTML(p, 'avatar-sm')}<span class="omok-stone-icon stone-${color}"></span>
    <b>${esc(p.name)}</b>${hostCrown(p, st, 'in')}${RK.badgeHTML(p.id)}${P.masterBadge(p.master, true)}${p.member && !p.master ? ' <span class="member-mark">✓</span>' : ''}${p.rating ? `<span class="tier-chip" style="color:${tierOf(p.rating).color}" title="${tierOf(p.rating).name} ${p.rating}점">${tierIco(tierOf(p.rating).icon)}${fmt(p.rating)}</span>` : ''}${label ? `<span class="muted small">${label}</span>` : ''}
    ${turn ? '<span class="tag tag-turn" data-deadline>차례</span>' : ''}</div>`;
}
function renderOmok(st) {
  const h = st.hand;
  const table = document.getElementById('g-table');
  const meEl = document.getElementById('g-me');
  const actEl = document.getElementById('g-actions');
  const meId = st.me && st.me.id;
  const o = h && h.omok;
  if (!o) {
    table.innerHTML = `<div class="omok-wait"><div class="table-brand">오목</div><p class="muted">${st.room.waiting ? '상대를 기다리는 중이에요' : '곧 시작해요'}</p></div>`;
    meEl.innerHTML = '<button class="emote-fab" id="emote-btn" aria-label="감정 표현 보내기">표정</button><button class="chat-fab" id="chat-btn" aria-label="채팅">채팅<span class="dot" hidden></span></button>';
    actEl.innerHTML = '';
    return;
  }
  const ids = Object.keys(o.colors);
  const myColor = o.colors[meId];
  const oppId = myColor ? ids.find((id) => id !== meId) : ids.find((id) => o.colors[id] === 'w');
  const bottomId = myColor ? meId : ids.find((id) => o.colors[id] === 'b');
  const pOf = (id) => st.players.find((p) => p.id === id);
  if (S.omokPreview && (h.no !== S.omokPreview.no || o.cells[S.omokPreview.y * 15 + S.omokPreview.x] !== '.' || !h.legal)) S.omokPreview = null;
  const preview = S.omokPreview;
  table.innerHTML = `
    <div class="omok-wrap">
      ${omokPlayerHTML(pOf(oppId), o.colors[oppId], st, myColor ? '' : '')}
      <div class="omok-board-box">${omokBoardSVG(o, preview, myColor)}</div>
      ${h.result ? `<div class="omok-result">${h.result.type === 'draw' ? '무승부예요' : `${esc(h.result.winnerNames.join(', '))} 승리${h.result.reason === 'resign' ? ' (기권)' : ''}`}<small>곧 흑백을 바꿔 다음 판을 시작해요</small></div>` : ''}
    </div>`;
  meEl.innerHTML = `${omokPlayerHTML(pOf(bottomId), o.colors[bottomId], st, myColor ? '(나)' : '')}
    <button class="emote-fab" id="emote-btn" aria-label="감정 표현 보내기">표정</button><button class="chat-fab" id="chat-btn" aria-label="채팅">채팅<span class="dot" hidden></span></button>`;
  RK.fitNames(table); RK.fitNames(meEl);
  RK.refreshRoom(st);
  const la = h.legal;
  if (la) {
    actEl.innerHTML = `
      <div class="timebar"><div class="timebar-fill" data-deadline-bar></div></div>
      <div class="act-info"><span class="my-turn">내 차례 (${myColor === 'b' ? '흑' : '백'}) · <span data-deadline-text>남은 시간 -</span></span><span>${preview ? '한 번 더 누르면 둬요' : '둘 곳을 누르세요'}${myColor === 'b' ? ' · 흑은 삼삼 금지' : ''}</span></div>
      <div class="act-row">
        <button class="btn act act-fold" id="omok-resign">기권</button>
        <button class="btn act act-raise grow" id="omok-place" ${preview ? '' : 'disabled'}>${preview ? `여기에 두기 (${String.fromCharCode(65 + preview.x)}${preview.y + 1})` : '자리를 고르세요'}</button>
      </div>`;
  } else if (h.finished) {
    actEl.innerHTML = '<div class="wait-line"><span data-next>다음 판을 준비하고 있어요</span></div>';
  } else {
    actEl.innerHTML = `<div class="wait-line"><b>${esc(nameOf(h.toActId))}</b>님이 생각 중이에요 · <span data-deadline-text>남은 시간 -</span>${hurryBtnHTML(st, h)}</div>
      <div class="timebar"><div class="timebar-fill" data-deadline-bar></div></div>`;
  }
  const place = (x, y) => { S.omokPreview = null; doAct({ type: 'place', x, y }); };
  const board = document.getElementById('omok-board');
  board.onclick = (e) => {
    if (!h.legal) return;
    const r = board.getBoundingClientRect();
    const x = Math.floor((e.clientX - r.left) / r.width * 15);
    const y = Math.floor((e.clientY - r.top) / r.height * 15);
    if (x < 0 || y < 0 || x > 14 || y > 14 || o.cells[y * 15 + x] !== '.') return;
    if (S.omokPreview && S.omokPreview.x === x && S.omokPreview.y === y) { place(x, y); return; }
    S.omokPreview = { x, y, no: h.no };
    sound.play('tick');
    renderOmok(S.state);
    tickTimers();
  };
  const pb = document.getElementById('omok-place');
  if (pb) pb.onclick = () => { if (S.omokPreview) place(S.omokPreview.x, S.omokPreview.y); };
  const rb = document.getElementById('omok-resign');
  if (rb) rb.onclick = () => { if (confirm('기권할까요?')) doAct({ type: 'resign' }); };
}
function omokEffects(st) {
  const h = st.hand;
  if (!h || !h.omok) return;
  const key = `${h.no}:${h.omok.moves}`;
  if (S.omokLast !== key) { if (S.omokLast && h.omok.moves) sound.play('stone'); S.omokLast = key; }
  if (h.result && S.omokDone !== h.no) {
    S.omokDone = h.no;
    const iWon = h.result.winners.includes(st.me && st.me.id) && h.result.type !== 'draw';
    if (h.result.type === 'draw') banner('무승부', '', 'win', 1800);
    else {
      banner(iWon ? '내가 이겼다!' : `${h.result.winnerNames.join(', ')} 승리`, h.result.reason === 'resign' ? '상대 기권' : '오목 완성!', iWon ? 'mywin' : 'win', 2400);
      sound.play('fanfare');
      if (iWon) { coinRain(40); setTimeout(() => maybeInstallNudge(true), 3200); }
    }
  }
}

function orderedSeats(st) {
  const seated = st.players.filter((p) => p.role === 'player' || p.leaving).filter((p) => p.seat !== null).sort((a, b) => a.seat - b.seat);
  const meIdx = st.me ? seated.findIndex((p) => p.id === st.me.id) : -1;
  if (meIdx <= 0) return seated;
  return seated.slice(meIdx).concat(seated.slice(0, meIdx));
}

const STATUS_TEXT = { folded: '폴드', allin: '올인', busted: '칩 소진', away: '자리 비움', waiting: '다음 판 대기' };
const ACTION_TEXT = { check: '체크', call: '콜', bet: '베팅', raise: '레이즈', allin: '올인', fold: '폴드' };

// 다시 그리기 전 베팅 칩 위치를 기억해 둔다 (라운드가 끝나면 그 자리에서 팟으로 모이게)
function snapBets() {
  const out = {};
  document.querySelectorAll('#g-table .bet[data-id]').forEach((b) => { out[b.dataset.id] = { at: centerOf(b), amt: Number(b.dataset.amt) || 0 }; });
  return out;
}
function flyChip(from, to, { delay = 0, dur = 420, cls = '' } = {}) {
  if (gws.reduceMotion()) return;
  const c = document.createElement('div');
  c.className = 'fx-chip fx-chip-sm ' + cls;
  c.style.left = from.x + 'px'; c.style.top = from.y + 'px';
  fxLayer().appendChild(c);
  c.animate([{ transform: 'translate(0,0) scale(.9)', opacity: 1 }, { transform: `translate(${to.x - from.x}px,${to.y - from.y}px) scale(.7)`, opacity: 0.95 }],
    { duration: dur, delay, easing: 'cubic-bezier(.3,.7,.3,1)', fill: 'both' }).onfinish = () => c.remove();
  setTimeout(() => c.remove(), delay + dur + 500);
}
// 카드 움직임이 멈춰도 카드는 꼭 제자리에 (12/14 「가끔 렉 걸려서 안 보일 때가 있대」)
//  왜: 날아오기 · 뒤집기는 움직임이 끝나야 카드가 제자리에 보인다 → 아이폰이 버벅이거나 다른 앱에 갔다 와서 움직임이 얼면
//   카드가 팟 위에 걸린 채 다음 화면까지 그대로였다 · 그래서 끝날 시각이 조금 지나면 움직임을 지우고 원래 자리로 놓는다
const CARD_FX_MS = { 'card-deal': 420, 'card-flip': 550, 'card-pop': 1400, 'card-flip-slow': 1000, 'card-squeeze': 1300 };
const CARD_FX_SEL = Object.keys(CARD_FX_MS).map((c) => '.game .' + c).join(', ');
function landCard(card) {
  clearTimeout(card._landT); card._landT = 0;
  if (card._fly) { try { card._fly.cancel(); } catch { /* 이미 끝남 */ } card._fly = null; }
  card.classList.remove(...Object.keys(CARD_FX_MS));
  card.style.animation = '';
}
function landLater(card, ms) { clearTimeout(card._landT); card._landT = setTimeout(() => landCard(card), ms + 350); }
function landAllCards() { document.querySelectorAll(CARD_FX_SEL).forEach(landCard); }
function guardCards() {
  document.querySelectorAll(CARD_FX_SEL).forEach((card) => {
    if (card._landT) return;
    const own = Math.max(...Object.entries(CARD_FX_MS).map(([c, ms]) => (card.classList.contains(c) ? ms : 0)));
    const seat = card.classList.contains('card-deal') && card.closest('.seat-cards, .seat-mycards'); // 돌리는 순서대로 늦게 출발 (tableMotion 이 정확한 시각으로 다시 맞춤)
    landLater(card, seat ? 1900 : own + (parseInt(card.style.animationDelay, 10) || 0));
  });
}
// 다른 앱에 갔다 오면: 멈춘 움직임을 이어 하지 않고 카드를 바로 보여 준다
document.addEventListener('visibilitychange', landAllCards);
window.addEventListener('pageshow', landAllCards);
function tableMotion(st, before) {
  guardCards();
  if (gws.reduceMotion()) return;
  const h = st.hand;
  if (!h || h.game === 'seotda') return;
  const table = document.getElementById('g-table');
  if (!table) return; // 그 사이 방을 나와 테이블이 없어짐
  const center = document.querySelector('#g-table .board') || table;
  const c0 = centerOf(center);
  // 카드 돌리기: 새로 받은 카드는 테이블 가운데에서 자기 자리로 (돌리는 순서대로 조금씩 늦게)
  const seatEls = [...table.querySelectorAll('.seat[data-id]')]; // 화면 순서 = 시계방향
  const dIdx = Math.max(0, seatEls.findIndex((s) => s.querySelector('.dealer-btn')));
  const N = seatEls.length || 1;
  const fresh = [...table.querySelectorAll('.seat-cards .card-deal, .seat-mycards .card-deal')].map((card) => {
    const si = seatEls.indexOf(card.closest('.seat'));
    const k = [...card.parentElement.querySelectorAll('.card')].indexOf(card);
    return { card, key: k * N + ((si - dIdx - 1 + N) % N) };
  }).sort((a, b) => a.key - b.key).map((x) => x.card);
  fresh.forEach((card, i) => {
    const r = card.getBoundingClientRect();
    const dx = c0.x - (r.left + r.width / 2); const dy = c0.y - (r.top + r.height / 2);
    card.style.animation = 'none';
    const delay = 60 + (i % 20) * 75;
    card._fly = card.animate([{ transform: `translate(${dx}px,${dy}px) rotate(-30deg) scale(.5)`, opacity: 0 }, { opacity: 1, offset: 0.2 }, { transform: getComputedStyle(card).transform === 'none' ? 'none' : getComputedStyle(card).transform, opacity: 1 }],
      { duration: 420, delay, easing: 'cubic-bezier(.2,.8,.25,1)', fill: 'both' });
    landLater(card, delay + 420);
  });
  // 딜러 버튼: 판이 바뀌면 이전 자리에서 다음 자리로 미끄러진다
  const btn = table.querySelector('.dealer-btn');
  if (btn) {
    const at = centerOf(btn);
    if (S.btnAt && S.btnHand !== h.no && (Math.abs(S.btnAt.x - at.x) + Math.abs(S.btnAt.y - at.y)) > 8) {
      btn.animate([{ transform: `translate(${S.btnAt.x - at.x}px,${S.btnAt.y - at.y}px)` }, { transform: 'translate(0,0)' }], { duration: 600, easing: 'cubic-bezier(.3,.7,.3,1)' });
      sound.play('button');
    }
    S.btnAt = at; S.btnHand = h.no;
  }
  // 베팅: 금액이 늘어난 사람은 자기 자리에서 칩이 날아간다
  const now = {};
  table.querySelectorAll('.bet[data-id]').forEach((b) => { now[b.dataset.id] = { at: centerOf(b), amt: Number(b.dataset.amt) || 0 }; });
  for (const [id, v] of Object.entries(now)) {
    const prev = before[id];
    if (prev && prev.amt >= v.amt) continue;
    const seat = table.querySelector(`.seat[data-id="${id}"] .seat-av`);
    if (seat) {
      const s0 = centerOf(seat);
      const bb = (st.room.tournament && st.room.tournament.running ? st.room.tournament.bb : st.room.settings.bb) || 1;
      const n = Math.max(1, Math.min(6, 1 + Math.round(Math.log2(Math.max(1, (v.amt - (prev ? prev.amt : 0)) / bb)))));
      for (let c = 0; c < n; c++) flyChip(s0, { x: v.at.x + (Math.random() - 0.5) * 8, y: v.at.y - c * 2 }, { delay: c * 55 });
    }
  }
  // 라운드가 끝남(베팅 칩이 사라짐): 그 자리에서 팟으로 모은다
  const pot = table.querySelector('.pot');
  const gone = Object.entries(before).filter(([id]) => !now[id]);
  if (pot && gone.length && !h.finished) {
    const p0 = centerOf(pot);
    gone.forEach(([, v], i) => { flyChip(v.at, p0, { delay: i * 40, dur: 380 }); flyChip(v.at, p0, { delay: i * 40 + 60, dur: 380 }); });
    sound.play('chips');
  }
}
// 아래 칸 높이 고정: 내 차례(버튼 3줄)·남의 차례·판 끝남마다 높이가 달라 테이블·바닥 카드가 줄었다 늘었다 하던 것
// → 지금까지 가장 컸던 높이를 최소 높이로 붙잡아 둔다 (화면 크기·방향이 바뀌면 새로 잼)
// 세로 화면(12/09 아이폰 사파리): 버튼 영역만 붙잡고 아래로 붙이니 남의 차례·판 끝에 도구 줄(보이스톡·표정·채팅) 밑으로 큰 빈칸이 생겼다
// → 아래 칸 전체(도구 줄 + 버튼 영역)를 붙잡고, 내 차례엔 도구 줄을 숨겨 그 자리를 버튼이 쓰며(.act-mine), 남는 곳은 위아래 가운데로 나눈다
//   판 끝 안내(카드 공개 등)는 짧다가 길어지기도 해서 재지 않는다 — 내 차례·남의 차례 때만 잰다
function holdActionsHeight(st) {
  const a = document.getElementById('g-actions');
  if (!a) return;
  const side = a.parentElement;
  const clear = () => { S.actH = null; a.style.minHeight = ''; if (side) side.style.minHeight = ''; };
  if (gameOf(st) !== 'holdem') { if (S.actH) clear(); return; }
  const key = `${innerWidth}x${innerHeight}:${orientOf()}`;
  if (S.actH && S.actH.key !== key) clear();
  // 화면을 돌리는 도중(그려진 모양 ≠ 화면 모양)엔 붙잡은 높이를 풀고 다시 그려질 때까지 안 붙잡음
  //   (사장님 12/10 「돌리고 나면 화면이 위로 밀려」 — 가로 모양일 때 잰 세로로 긴 높이가 세로 화면에 남아 테이블이 위로 눌렸음)
  if (!orientDrawn()) { if (S.actH) clear(); }
  // 세로 화면: 판이 없을 때(참가자 기다림 등)는 붙잡은 높이를 풀어 아래가 비지 않게 · 판이 시작되면 다시 붙잡음
  //   (판과 판 사이 잠깐 비는 순간에 테이블이 출렁이지 않게 1.5초 기다렸다 풂)
  else if (S.actH && S.actH.h && side && orientOf() !== 'land') {
    clearTimeout(S.actHRel);
    if (st.hand) side.style.minHeight = S.actH.h + 'px';
    else S.actHRel = setTimeout(() => { if (S.state && !S.state.hand) side.style.minHeight = ''; }, 1500);
  }
  if (!a._ro) {
    if (S.actH) clear(); // 방을 새로 그렸으면 처음부터 다시 잼
    const ro = new ResizeObserver(() => {
      if (S.view !== 'room' || !S.state || gameOf(S.state) !== 'holdem' || !orientDrawn()) return;
      const port = orientOf() !== 'land' && side;
      if (port && S.actMode !== 'act' && S.actMode !== 'wait') return;
      const k = `${innerWidth}x${innerHeight}:${orientOf()}`;
      if (!S.actH || S.actH.key !== k) { clear(); S.actH = { key: k, h: 0 }; }
      const box = port ? side : a;
      let hh = box.offsetHeight;
      // 세로 화면: 아래 칸이 화면의 60% 를 넘게 붙잡지는 않음 (잘못 잰 값이 남아도 테이블이 눌리지 않게 · 내용이 크면 그만큼은 그대로 보임)
      if (port) { const g = a.closest('.game'); hh = Math.min(hh, Math.round((g ? g.clientHeight : innerHeight) * 0.6)); }
      if (hh > S.actH.h) { S.actH.h = hh; box.style.minHeight = hh + 'px'; }
    });
    ro.observe(a);
    if (side) ro.observe(side);
    a._ro = ro;
  }
}
// 칩 | BB 스위치: 바꾸면 테이블 · 버튼 숫자만 다시 그림 (효과 · 소리는 다시 안 냄)
function toggleBBView() {
  setBBView(!S.bbView);
  sound.play('tap');
  toast(S.bbView ? '칩 숫자를 BB(빅블라인드 몇 배)로 보여 줘요' : '칩 숫자를 그대로 보여 줘요');
}
function setBBView(on) {
  S.bbView = !!on;
  LS.set('chandem:bbView', S.bbView);
  const st = S.state;
  if (!st || !document.getElementById('g-table')) return;
  renderBanner(st); renderTable(st); S.actionSig = ''; renderActions(st); tickTimers();
}
// PC(넓은 화면 + 마우스) 홀덤: 테이블 크기에 맞춰 자리 · 카드 · 베팅 금액 크기 배율(--ts) — CSS 의 같은 조건 블록이 씀 (12/10 i)
const PC_TABLE_MQ = matchMedia('(min-width: 1100px) and (min-height: 600px) and (pointer: fine)');
function fitTableScale() {
  const t = document.getElementById('g-table');
  const g = t && t.closest('.game');
  if (!g) return;
  if (!PC_TABLE_MQ.matches || g.dataset.orient !== 'land') { g.style.removeProperty('--ts'); return; }
  const w = t.clientWidth, h = t.clientHeight;
  if (!w || !h) return;
  const ts = Math.max(1, Math.min(2.2, Math.min(w / 720, h / 440)));
  g.style.setProperty('--ts', ts.toFixed(3));
}
function renderTable(st) {
  holdActionsHeight(st);
  const el = document.getElementById('g-table');
  if (el && !el._tsRo && window.ResizeObserver) { el._tsRo = new ResizeObserver(fitTableScale); el._tsRo.observe(el); }
  fitTableScale();
  const betsBefore = snapBets();
  try { renderTableInner(st, el); } finally { guardCards(); requestAnimationFrame(() => tableMotion(st, betsBefore)); }
}
// 가로 화면: 넓은 타원 둘레에 고르게 (0번 = 아래 가운데, 시계방향)
function landPositions(n, rx = 43, ry = 38, cy = 48) {
  const out = [];
  for (let i = 0; i < n; i++) { const a = Math.PI / 2 + (i * 2 * Math.PI) / n; out.push({ x: 50 + rx * Math.cos(a), y: cy + ry * Math.sin(a) }); }
  return out;
}
// 테이블 자리 칸: 방의 자리 수만큼 (빈자리 포함). 내가 앉아 있으면 내 자리가 아래 가운데
function tableSlots(st, compact, land) {
  const seated = st.players.filter((p) => (p.role === 'player' || p.leaving) && p.seat !== null && p.seat !== undefined);
  const N = Math.max(2, Math.min(10, st.room.tableSeats || st.room.settings.maxPlayers || 9));
  const posOf = (n) => (land ? landPositions(n) : seatPositions(n, compact));
  if (seated.some((p) => p.seat >= N)) { // 예외(자리 번호가 테이블보다 큼): 예전처럼 앉은 순서대로
    const seats = orderedSeats(st);
    const pos = posOf(Math.max(seats.length, 2));
    return seats.map((p, i) => ({ p, ...pos[i], seat: p.seat }));
  }
  const mine = st.me && seated.find((p) => p.id === st.me.id);
  const base = mine ? mine.seat : 0;
  if (!canSitNow(st)) { // 앉을 수 없는 사람(이미 앉은 사람 포함)에겐 빈자리를 안 보여 주고, 앉은 사람끼리 테이블에 고르게
    const ring = seated.slice().sort((a, b) => ((a.seat - base + N) % N) - ((b.seat - base + N) % N));
    const pos2 = posOf(Math.max(ring.length, 2));
    return ring.map((p, i) => ({ p, ...pos2[i], seat: p.seat }));
  }
  const pos = posOf(N);
  const slots = [];
  for (let r = 0; r < N; r++) { const seat = (base + r) % N; slots.push({ p: seated.find((p) => p.seat === seat) || null, ...pos[r], seat }); }
  return slots;
}
function canSitNow(st) {
  const me = st.me; const tn = st.room.tournament; const s = st.room.settings;
  if (!me || me.role === 'player' || me.masterPeek || (tn && tn.mtt && tn.mtt.closed)) return false;
  return !tn || !tn.running || (s.reentryLevels > 0 && tn.level <= s.reentryLevels);
}
function emptySeatHTML(st, sl, canSit) {
  return `<button type="button" class="seat seat-empty ${canSit ? 'can-sit' : ''}" data-sit="${sl.seat}" style="left:${sl.x}%;top:${sl.y}%" aria-label="${sl.seat + 1}번 빈자리"><i class="se-plus">+</i><b>${canSit ? '앉기' : '빈자리'}</b><small>${sl.seat + 1}번</small></button>`;
}
// 빈자리 누르기: 관전 중이면 그 자리에 앉고, 대기실에서는 자리를 옮긴다
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-sit]');
  if (!b || S.view !== 'room' || !S.state) return;
  const st = S.state;
  const lobby = st.room.phase === 'lobby';
  const move = !lobby && st.me && st.me.role === 'player' && !st.room.tournament; // 게임 중 앉은 사람: 자리 옮기기(메뉴의 자리 지도)
  // 칩을 다 잃어 관전 중인 사람: 빈자리를 누르면 '리바인하고 앉기' · '다시 참가' (그냥 앉으면 칩 없이 앉게 돼서)
  if (!lobby && !move && st.me && st.me.comeBack && canSitNow(st)) { comeBack(st, Number(b.dataset.sit)); return; }
  if (!lobby && !move && !canSitNow(st)) { toast(st.me && st.me.role === 'player' ? `${Number(b.dataset.sit) + 1}번 빈자리예요 · 자리는 대기실에서 옮길 수 있어요` : '지금은 앉을 수 없어요 (늦은 참가 시간이 끝났어요)', 'info'); return; }
  if (!lobby && !move) { sitAt(b, lobby, move); return; }
  sitAt(b, lobby, move);
});
async function sitAt(b, lobby, move) {
  const r = await emit('lobby:seat', { seat: Number(b.dataset.sit) });
  if (move && r.ok) { closeModal(); toast((r.next ? `다음 판부터 ${Number(b.dataset.sit) + 1}번 자리로 옮겨요` : `${Number(b.dataset.sit) + 1}번 자리로 옮겼어요`) + (r.blind ? ' · 옮긴 판에 빅 블라인드만큼 내요' : ''), 'ok'); }
  else if (r.ok && r.requested) toast('방장에게 자리 요청을 보냈어요. 수락되면 다음 판부터 참가해요', 'ok');
  else if (r.ok && !lobby) toast(`${Number(b.dataset.sit) + 1}번 자리에 앉았어요 · 다음 판부터 참가해요${r.blind ? ' · 판 도중 다시 앉아서 첫 판에 빅 블라인드만큼 내요' : ''}`, 'ok');
  if (r.ok) sound.play('chips');
}
function myHandName(cards, h) {
  if (!cards || !h || h.game === 'seotda' || cards[0] === '??') return '';
  if (h.dbl) { // 두 보드: 위 · 아래 족보를 따로
    if ((h.board || []).length < 3) return cards.some((c, i) => cards.some((d, j) => j > i && c[0] === d[0])) ? '포켓 페어' : '';
    return `위 ${shortHand(bestHand(cards.concat(h.board)).name)} / 아래 ${shortHand(bestHand(cards.concat(h.board2 || [])).name)}`;
  }
  const all = cards.concat(h.board || []);
  if (all.length >= 5) return bestHand(all).name;
  return cards[0][0] === cards[1][0] ? '포켓 페어' : '';
}
// 연습 테이블 「이길 확률 · 들어갈지 말지」 (사장님 12/10) — 연습 방(로비 연습 테이블 · 혼자 연습)에서만 · 메뉴에서 끌 수 있음
//  la 가 있으면(내 차례) 콜 금액 · 팟으로 추천까지, 없으면 확률만 (계산은 odds.js · 같은 패 · 바닥 · 상대 수면 다시 셈하지 않음)
// 확률은 AI 하고만 칠 때만 — 연습 방이라도 나 말고 사람(친구)이 한 명이라도 자리에 앉아 있으면 안 띄운다
//  (사장님 12/10 「친구들이랑 할 때는 확률 뜨면 안 돼」 · 연습 방도 초대 링크 · 방 코드로 들어올 수 있어서)
function oddsRoom(st) {
  if (!st || !st.room || !st.me || !Array.isArray(st.players)) return false;
  if (st.room.online && st.room.coach) return true; // 온라인 초보 테이블: 앉은 모두에게 똑같이 (12/29)
  if (!st.room.practice && !st.room.online) return false;
  return !st.players.some((p) => p.id !== st.me.id && !p.isBot && !p.leaving && p.role === 'player'); // 연습 · 온라인 테이블: 상대가 전부 AI 일 때만
}
/** 초보 테이블은 끄기 설정과 상관없이 늘 보인다 (12/29 사장님 「초보라인에서는 무조건 나오게」) */
const oddsForced = (st) => !!(st && st.room && st.room.coach);
const oddsOn = (st) => oddsRoom(st) && (oddsForced(st) || !S.oddsOff);
const curBB = (st) => (st.room.tournament && st.room.tournament.running ? st.room.tournament.bb : st.room.settings.bb) || 1;
/** 판 시작 전: 자리 · 남은 칩(BB)까지 본 추천 (표는 preflop.js · AI 도 같은 표를 씀) */
function preflopSpot(st, me, bb) {
  const h = st.hand;
  if (!h || (h.board || []).length) return null;
  const ring = st.players.filter((p) => ['inhand', 'allin', 'folded'].includes(p.status) && p.seat != null).sort((a, b) => a.seat - b.seat);
  const i = ring.findIndex((p) => p.isSB);
  if (i < 0) return null;
  const seats = ring.slice(i).concat(ring.slice(0, i)).map((p) => ({ id: p.id, bet: p.bet || 0, stack: p.stack, folded: p.status === 'folded', allIn: p.status === 'allin', act: p.lastAction }));
  return PF.preflopAdvice({ hole: me.cards, seats, meId: me.id, bb, currentBet: h.currentBet || 0, pot: h.totalPot || 0, ante: st.room.settings.ante === 'bb' });
}
function oddsFor(st, la) {
  const h = st && st.hand;
  if (!h || !oddsOn(st) || h.game === 'seotda' || h.finished || h.result) return null;
  const me = st.players.find((p) => p.id === st.me.id);
  if (!me || !me.cards || me.cards.length !== 2 || me.cards[0] === '??' || (me.status !== 'inhand' && me.status !== 'allin')) return null;
  const nOpp = st.players.filter((p) => p.id !== me.id && (p.status === 'inhand' || p.status === 'allin')).length;
  if (!nOpp) return null;
  const bb = curBB(st);
  const toCall = la && !la.canCheck ? Math.min(la.toCall, la.callAmount || la.toCall) : 0;
  const canRaise = !!(la && (la.canBet || la.canRaise));
  try {
    const od = OD.advise({ hole: me.cards, board: h.board || [], nOpp, toCall, pot: h.totalPot || 0, bb, canRaise, currentBet: h.currentBet || 0 });
    const a = od && la ? preflopSpot(st, me, bb) : null;
    return a ? OD.withSpot(od, a, { toCall, canRaise, bb }) : od;
  } catch { return null; }
}
/** 자리에 붙는 꾸미기 표시: 산 카드 뒷면(내 것은 화면 전체 설정이 맡음) · 끼운 세트 */
const seatLook = (p, isMe) => `${p.back && !isMe ? ` data-back="${esc(p.back)}"` : ''}${p.set ? ` data-set="${esc(p.set)}"` : ''}`;
/** 판 결과에서 밝게 보일 카드: 더블 보드는 이긴 쪽(위 · 아래) 족보만 */
function winCards(h, result, id, hand) {
  if (!h.dbl || !result.sides) return new Set(hand.best);
  return new Set([...(result.sides[0].includes(id) ? hand.best : []), ...(result.sides[1].includes(id) ? hand.best2 || [] : [])]);
}
function renderTableInner(st, el) {
  const g0 = gameOf(st);
  if (S.look && isMyTurn()) setTimeout(closeLook, 0); // 내 차례가 오면 꾸미기 창은 저절로 닫힘
  const h = st.hand;
  const compact = el.clientHeight > 0 && el.clientHeight < 470;
  const land = orientOf() === 'land';
  const slots = tableSlots(st, compact, land);
  const canSit = canSitNow(st);
  const handNo = h ? h.no : 0;
  const result = h && h.result;
  const winners = new Set(result ? result.winners : []);

  const seatHTML = slots.map((sl) => {
    if (!sl.p) return emptySeatHTML(st, sl, canSit);
    const p = sl.p;
    const { x, y } = sl;
    const isMe = st.me && p.id === st.me.id;
    const cls = ['seat'];
    if (isMe) cls.push('seat-me');
    if (p.isTurn) cls.push('seat-turn');
    if (p.status === 'folded') cls.push('seat-folded');
    if (p.status === 'allin') cls.push('seat-allin');
    if (winners.has(p.id)) cls.push('seat-winner');
    if (!p.connected) cls.push('seat-offline');
    if (y < 30) cls.push('seat-top');
    if (x > 60) cls.push('seat-right'); // 오른쪽 자리는 카드를 안쪽(왼쪽)에
    const nt = isMe ? null : noteOf(p); // 내 메모 · 색깔 표시 (나만 보임)
    if (nt && nt.c) cls.push('has-pnote');
    let cards = '';
    if (isMe && h && h.game !== 'seotda' && p.cards && p.cards[0] !== '??') {
      const mine = result && result.hands && result.hands[p.id];
      const best = mine ? winCards(h, result, p.id, mine) : null;
      const hn = p.status === 'folded' || result ? '' : myHandName(p.cards, h);
      const od = oddsFor(st); // 연습 테이블: 족보 이름 옆에 이길 확률
      const meS = S.state && S.state.me; const pubAll = result && meS && !meS.canShow && S.shownHand === handNo; const pubSet = new Set(result && meS ? meS.shownOne || [] : []); // 판이 끝난 뒤 내가 공개한 장
      const nPub = pubAll ? p.cards.length : pubSet.size;
      cards = `<div class="seat-mycards ${p.cards.length === 3 ? 'three' : ''} ${p.status === 'folded' ? 'folded' : ''} ${nPub ? 'has-pub' : ''}">${p.cards.map((c, k) => cardHTML(c, { size: 'lg', anim: markCard(`${handNo}:me:${k}`), delay: k * 120, highlight: best && best.has(c), cls: pubAll || pubSet.has(k) ? 'card-pub' : '' })).join('')}${nPub ? `<i class="pub-tag">${EYE_SVG}${nPub < p.cards.length ? '1장 ' : ''}공개됨</i>` : ''}${hn || od ? `<span class="my-hand-lbl">${esc(hn)}${od ? `<i class="my-odds">${hn ? ' · ' : '이길 확률 '}${od.pct}%</i>` : ''}</span>` : ''}</div>`;
    } else if (p.cards && !isMe) {
      const reveal = result && result.hands && result.hands[p.id];
      const best = reveal ? winCards(h, result, p.id, reveal) : null;
      cards = `<div class="seat-cards${p.lens ? ' lens' : ''}">${p.cards.map((c, k) => {
        const fresh = markCard(`${handNo}:${p.id}:${k}:${c === '??' ? 'b' : 'f'}`);
        const flip = fresh && c !== '??'; // 쇼다운에서 패를 까는 순간
        if (flip && result && !h.reveal) (S.showFx = S.showFx || new Set()).add(p.id); // 판이 끝난 뒤 '내 패 보여주기'
        return cardHTML(c, { size: 'xs', anim: fresh && !flip, cls: flip ? (result && !h.reveal ? 'card-flip card-pop' : 'card-flip') : '', highlight: best && best.has(c), delay: k * 90 });
      }).join('')}</div>`;
    }
    const tags = [];
    if (p.isTurn) tags.push(`<span class="tag tag-turn" data-deadline>차례</span>`);
    else if (STATUS_TEXT[p.status] && p.status !== 'waiting') tags.push(`<span class="tag tag-${p.status}">${STATUS_TEXT[p.status]}</span>`);
    else if (p.lastAction && h && !h.finished && !(p.bet > 0)) tags.push(`<span class="tag tag-act">${ACTION_TEXT[p.lastAction] || ''}</span>`); // 베팅이 있으면 칩에 '레이즈 1,000' 으로
    if (st.room.phase === 'playing' && p.status === 'waiting' && !p.sittingOut) tags.push('<span class="tag">다음 판 대기</span>');
    if (!p.connected) tags.push('<span class="tag tag-off">연결 끊김</span>');
    else if (p.sittingOut && st.room.phase === 'playing' && !tags.some((t) => t.includes('자리 비움'))) tags.push('<span class="tag tag-away">자리 비움</span>');
    const ht = S.seatHands && S.seatHands[handNo + ':' + p.id];
    if (ht) tags.unshift(`<span class="tag tag-hand ${ht.big ? 'tag-hand-big' : ''}">${esc(ht.text)}</span>`);
    if (result && result.deltas && result.deltas[p.id] !== undefined) {
      const d = deltaOf(result, p.id);
      tags.push(`<span class="tag ${d > 0 ? 'tag-plus' : d < 0 ? 'tag-minus' : ''}">${signedOf(st, d)}</span>`);
    }
    const pos2 = [];
    if (p.isDealer && h && h.game === 'seotda') pos2.push('<span class="dealer-btn" title="딜러">D</span>');
    if (h && h.game !== 'seotda' && !h.finished && (p.isSB || p.isBB)) pos2.push(`<span class="blind-tag ${p.isBB ? 'is-bb' : ''}" title="${p.isBB ? '빅 블라인드' : '스몰 블라인드'}">${p.isBB ? 'BB' : 'SB'}</span>`); // 작게 · 판 끝나면 숨김
    const bet = p.bet > 0 ? (() => {
      const k = y < 30 ? 0.52 : x < 20 || x > 80 ? 0.5 : 0.4; const bx = x + (50 - x) * k; let by = isMe && h && h.game !== 'seotda' ? 63 : y + (47 - y) * k;
      let bx2 = bx;
      if ((isMe || (y > 80 && x > 30 && x < 70)) && h && h.game !== 'seotda') { bx2 = x - 3; by = y - (orientOf() === 'land' ? 26 : 17); } // 아래 가운데 자리: 얼굴 바로 위 // 내 베팅: 내 얼굴 바로 위 (가운데 안내 줄과 안 겹치게)
      if (y < 30 && h && h.game !== 'seotda') { bx2 = x + (x < 45 ? 10 : x > 55 ? -10 : 13); by = y + 13; } // 윗자리: 바닥 카드에 안 겹치게 자기 옆 아래로
      if (!isMe && y > 80 && h && h.game !== 'seotda') { bx2 = x + (50 - x) * 0.15; by = y - 15; } // 아래 양옆 자리: 내 카드에 안 가리게 자기 머리 위로
      return `<div class="bet" data-id="${p.id}" data-amt="${p.bet}" style="left:${bx2}%;top:${by}%" title="${esc(p.name)} 이번 라운드 베팅"><span class="chip-icon sm"></span><small>${(p.lastAction && p.lastAction !== 'check' && p.lastAction !== 'fold' && ACTION_TEXT[p.lastAction]) || (p.isBB ? 'BB' : p.isSB ? 'SB' : '베팅')}</small><b>${amtOf(st, p.bet)}</b></div>`;
    })() : '';
    return `
      <div class="${cls.join(' ')}${S.muted.has(p.id) ? ' seat-hush' : ''}${talk.seatClass(p.id)}" data-id="${p.id}"${seatLook(p, isMe)} style="left:${x}%;top:${y}%${nt && nt.c ? `;--nc:${noteHex(nt.c)}` : ''}">
        ${cards}
        ${p.isDealer && h && h.game !== 'seotda' ? '<div class="dealer-chip" title="딜러 버튼 (이번 판의 선)"><b><i>D</i></b></div>' : ''}
        <div class="seat-body"${nt && nt.m ? ` title="${esc('내 메모: ' + nt.m)}"` : ''}>
          <div class="seat-av">${avatarHTML(isMe && S.look && S.look.av ? { ...p, photo: 0, avatar: S.look.av } : p)}${isMe && g0 === 'holdem' ? `<i class="look-dot" aria-hidden="true">${IC('bag')}</i>` : ''}${hostCrown(p, st)}<div class="seat-pos">${pos2.join('')}</div>
            ${p.isTurn ? '<svg class="ring" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="20" data-ring></circle></svg>' : ''}</div>
          <div class="seat-name">${nt && nt.m ? `<i class="pnote-mark" style="--nc:${noteHex(nt.c) || '#64748b'}">${NOTE_PEN}</i>` : ''}${P.masterBadge(p.master, true)}${esc(p.name)}</div>
          <div class="seat-stack"><span class="chip-icon sm"></span>${amtOf(st, p.stack)}</div>
          <div class="seat-tags">${tags.join('')}</div>
        </div>
      </div>${bet}`;
  }).join('');

  let center = '';
  if (h) {
    const rv = h.reveal;
    if (rv && rv.allin && S.runoutHand !== handNo) { S.runoutHand = handNo; S.runoutFrom = h.board.length; }
    // 바닥 한 줄 (더블 보드는 위 · 아래 두 번 부른다)
    const boardRow = (low) => {
      const board = [];
      const cardsOn = (low ? h.board2 : h.board) || [];
      const rab = h.result && (low ? h.result.rabbit2 : h.result.rabbit);
      const wins = result && result.type === 'showdown' ? (result.sides ? result.sides[low ? 1 : 0] : result.winners) : null;
      const winBest = wins ? new Set(wins.flatMap((w) => (result.hands[w] ? (low ? result.hands[w].best2 : result.hands[w].best) || [] : []))) : null;
      for (let i = 0; i < 5; i++) {
        const c = cardsOn[i];
        if (c) {
          const fresh = markCard(`${handNo}:board${low ? 2 : ''}:${i}`);
          // 올인 승부에서 새로 깔리는 카드는 천천히 뒤집고, 리버는 '쪼듯이' 더 천천히
          // 1:1 승부의 리버는 베팅 중이어도 '쪼듯이' 천천히 (두 사람만 남은 판)
          const heads = st.players.filter((p) => ['inhand', 'allin'].includes(p.status)).length === 2;
          const slow = fresh && ((S.runoutHand === handNo && i >= S.runoutFrom) || (i === 4 && heads));
          if (fresh && i === 4) S.riverFx = { hand: handNo, slow };
          if (fresh && !low && i === 4 && heads && S.runoutHand !== handNo) { sound.play('heartbeat'); const a = document.getElementById('app'); a.classList.add('tension'); setTimeout(() => { a.classList.remove('tension'); sound.play('impact'); }, 1400); }
          board.push(cardHTML(c, {
            size: compact ? 'sm' : 'md', anim: fresh && !slow, delay: (i < 3 && !slow ? i : 0) * 120,
            cls: slow ? (i === 4 ? 'card-squeeze' : 'card-flip-slow') : '',
            highlight: winBest && winBest.has(c), dim: winBest && !winBest.has(c),
          }));
        } else if (rv && rv.squeeze && i === cardsOn.length) {
          board.push(cardHTML('??', { size: compact ? 'sm' : 'md', cls: 'card-squeeze-wait' }));
        } else if (rab && rab[i - cardsOn.length]) {
          // 토끼 사냥: 계속했다면 나왔을 카드 (흐리게)
          board.push(cardHTML(rab[i - cardsOn.length], { size: compact ? 'sm' : 'md', anim: markCard(`${handNo}:rabbit${low ? 2 : ''}:${i}`), delay: (i - cardsOn.length) * 160, cls: 'card-rabbit' }));
        } else board.push(cardHTML(null, { size: compact ? 'sm' : 'md' }));
      }
      return `<div class="board">${h.dbl ? `<i class="bd-lbl">${low ? '아래' : '위'}</i>` : ''}${board.join('')}</div>`;
    };
    const potText = `<small>팟</small>${amtOf(st, h.totalPot)}`;
    const sidePots = h.pots && h.pots.length > 1
      ? `<div class="side-pots">${h.pots.map((pt, i) => `<span>${i === 0 ? '메인' : `사이드${i}`} ${amtOf(st, pt.amount)}</span>`).join('')}</div>` : '';
    center = `
      <div class="table-center">
        <div class="stage-lbl ${h.stage === 'allin' ? 'stage-allin' : ''}" ${h.game === 'seotda' ? '' : 'hidden'}>${(h.game === 'seotda' ? '' : { preflop: '프리플랍', flop: '플랍', turn: '턴', river: '리버', showdown: '쇼다운', allin: '올인 승부' }[h.stage] || '')}</div>
        ${h.game === 'seotda' ? `<div class="sd-center">${st.room.settings.cards === 3 ? '세 장' : '두 장'} 섯다${h.stage === 'open' ? ' · 한 장 공개' : h.stage === 'pick' ? ' · 두 장 고르기' : h.stage === 'betting' ? (st.room.settings.cards === 3 ? ' · 1차 베팅' : ' · 베팅') : h.stage === 'betting2' ? ' · 2차 베팅' : ''}</div>` : h.dbl ? `<div class="dbl-boards">${boardRow(false)}${boardRow(true)}</div>` : boardRow(false)}
        <div class="pot"><span class="chip-icon pot-chip"></span><b>${potText}</b></div>
        ${sidePots}
        ${h.game === 'seotda' || result ? '' : feltInfoHTML(st)}
        ${result ? resultHTML(st, result) : ''}
      </div>`;
  } else {
    const s0 = st.room.settings;
    center = `<div class="table-center"><div class="table-blinds">${gameOf(st) === 'seotda' ? '섯다' : 'NL 홀덤'} · ${fmt(s0.sb)}/${fmt(s0.bb)}</div><p class="muted small">${st.room.waiting ? (canSit ? '빈자리를 눌러 앉아 주세요' : '참가자를 기다리는 중') : '곧 시작해요'}</p></div>`;
  }
  el.innerHTML = `<div class="felt"><div class="felt-rail"></div>${center}${seatHTML}</div>`;
  requestAnimationFrame(() => clampSeats(el));
  if (S.showFx && S.showFx.size) { const ids = [...S.showFx]; S.showFx.clear(); setTimeout(() => ids.forEach((id, i) => { seatBubble(id, '패 공개!'); const pl = st.players.find((x) => x.id === id); if (pl && pl.cards) showcaseCards(id, pl.cards.filter((c) => c !== '??'), `${pl.name}의 패`); void i; }), 120); }
  if (S.riverFx && S.riverFx.hand === handNo && !S.riverFx.done) { S.riverFx.done = true; setTimeout(riverGlint, S.riverFx.slow ? 1500 : 380); }
  const hb = gameOf(st) === 'holdem'; // 홀덤: 베팅 칩을 빈자리로 비켜 놓기 (섯다는 예전대로)
  requestAnimationFrame(() => { if (!hb) unstackBets(el); fitBoard(el); if (hb) placeBets(el); });
  clearTimeout(S.fitT); S.fitT = setTimeout(() => { fitBoard(el); if (hb) placeBets(el); }, 450); // 자리·이름표가 자리 잡은 뒤 한 번 더
  RK.fitNames(el);
  RK.refreshRoom(st);
}

// 베팅 칩이 자기 자리(이름·칩 수) 위에 겹치면 테이블 가운데 쪽으로 비켜 놓는다
function unstackBets(el) {
  el.querySelectorAll('.bet[data-id]').forEach((b) => {
    const body = el.querySelector(`.seat[data-id="${b.dataset.id}"] .seat-body`);
    if (!body) return;
    b.style.marginTop = '';
    const r = b.getBoundingClientRect(); const s = body.getBoundingClientRect();
    if (r.right < s.left || r.left > s.right || r.bottom < s.top || r.top > s.bottom) return;
    const T = el.getBoundingClientRect();
    const down = (s.top + s.bottom) / 2 < T.top + T.height / 2; // 위쪽 자리면 아래로, 아래쪽 자리면 위로
    b.style.marginTop = Math.round(down ? s.bottom + 3 - r.top : s.top - 3 - r.bottom) + 'px';
  });
}

// 홀덤(12/09 아이폰): 베팅 칩(「콜 20」「올인 4,650」)이 다른 사람 이름·칩 수·카드, 바닥 카드·팟을 덮던 것
// → 정해 둔 자리에 놓아 보고, 무언가를 덮으면 가까운 빈자리를 찾아 몇 픽셀 비켜 놓는다 (덮는 게 없으면 그대로)
//   빈자리가 정말 없으면 덜 중요한 것(자기 카드 뒷면)을 덮는 쪽을 고른다 · 크기는 그림 효과(커지며 나타남)와 상관없이 실제 크기로 잰다
const BET_STEPS = (() => { const a = []; for (let dy = -36; dy <= 36; dy += 4) for (let dx = -48; dx <= 48; dx += 4) a.push([dx, dy, (dx * dx + dy * dy) * 0.25]); return a.sort((p, q) => p[2] - q[2]); })();
function placeBets(el) {
  const bets = [...el.querySelectorAll('.bet[data-id]')];
  if (!bets.length) return;
  bets.forEach((b) => { b.style.marginLeft = ''; b.style.marginTop = ''; });
  const felt = bets[0].offsetParent;
  if (!felt) return;
  const F = felt.getBoundingClientRect();
  const ox = F.left + felt.clientLeft, oy = F.top + felt.clientTop;
  const L = F.left + 4, T = F.top + 4, R = F.right - 4, B = F.bottom - 4; // 테이블 밖으로는 안 나가게
  const obs = [];
  const add = (e, w, id) => { const r = e.getBoundingClientRect(); if (r.width > 1 && r.height > 1) obs.push({ l: r.left, t: r.top, r: r.right, b: r.bottom, w, id }); };
  el.querySelectorAll('.seat:not(.seat-empty)').forEach((s) => {
    s.querySelectorAll('.seat-av, .seat-pos, .seat-name, .seat-stack, .seat-tags .tag, .dealer-chip, .seat-mycards, .my-hand-lbl').forEach((e) => add(e, 3));
    s.querySelectorAll('.seat-cards .card').forEach((e) => add(e, 1.5, s.dataset.id)); // 남의 카드 뒷면: 덜 중요 · 자기 카드 뒷면은 더 덜 중요
  });
  el.querySelectorAll('.board .card, .pot, .felt-info > *').forEach((e) => add(e, 2));
  const fit = (it) => {
    let best = null;
    for (const [dx, dy, d] of BET_STEPS) {
      if (best && d >= best.s) break; // 더 멀리 가 봐야 점수가 못 줄어듦
      const l = it.l0 + dx, t = it.t0 + dy, r = l + it.w, bt = t + it.h;
      let sc = d + (it.w * it.h - Math.max(0, Math.min(r, R) - Math.max(l, L)) * Math.max(0, Math.min(bt, B) - Math.max(t, T))) * 4;
      for (const o of obs) {
        const ow = Math.min(r, o.r) - Math.max(l, o.l); if (ow <= 0) continue;
        const oh = Math.min(bt, o.b) - Math.max(t, o.t); if (oh <= 0) continue;
        sc += ow * oh * (o.id && o.id === it.id ? 0.5 : o.w);
      }
      if (!best || sc < best.s) best = { s: sc, dx, dy };
      if (!sc) break;
    }
    return best;
  };
  const items = bets.map((b) => ({ b, w: b.offsetWidth, h: b.offsetHeight, id: b.dataset.id })).filter((it) => it.w && it.h);
  // 각자 따로 놓아 보고, 자리가 가장 빠듯한 베팅부터 먼저 자리를 잡는다 (넉넉한 쪽이 비켜 줌)
  items.forEach((it) => { it.l0 = ox + it.b.offsetLeft - it.w / 2; it.t0 = oy + it.b.offsetTop - it.h / 2; it.solo = fit(it).s; }); // translate(-50%, -50%) 기준
  items.sort((p, q) => q.solo - p.solo);
  for (const it of items) {
    const best = fit(it);
    if (best.dx || best.dy) { it.b.style.marginLeft = best.dx + 'px'; it.b.style.marginTop = best.dy + 'px'; }
    const l = it.l0 + best.dx, t = it.t0 + best.dy;
    obs.push({ l: l - 3, t: t - 3, r: l + it.w + 3, b: t + it.h + 3, w: 3 }); // 다음 베팅은 이것과 3px 띄워 놓음
  }
}

// 세로·가로 모두: 양옆 윗자리(이름·칩·카드)나 그 베팅 칩이 바닥 카드를 덮으면 → 가운데(바닥 카드·팟)를 그만큼 아래로 내린다
//  (12/10 폰 토너먼트 6명: 아래 양옆 자리까지 '막힌다'고 쳐서 못 내리고 왼쪽 위 이름표가 첫 카드를 가리던 것 →
//   아래 자리는 가운데 내용(카드·팟·안내 글씨)과 실제로 가로로 겹칠 때만 막는 것으로 침 · 그래도 다 못 내리면 카드를 이름표 위로)
function fitBoard(el) {
  const tc = el.querySelector('.table-center');
  const bd = tc && (tc.querySelector('.dbl-boards') || tc.querySelector('.board'));
  if (!bd) return;
  tc.style.marginTop = ''; tc.classList.remove('tc-over');
  const B = bd.getBoundingClientRect();
  const seats = [...el.querySelectorAll('.seat:not(.seat-empty)')];
  if (!seats.length) return;
  const mid = (B.top + B.bottom) / 2;
  const across = (a, b) => a.right > b.left + 2 && a.left < b.right - 2; // 가로로 겹치나
  let need = 0; const below = [];
  for (const s of seats) {
    const sb = s.querySelector('.seat-body'); if (!sb) continue;
    const r0 = sb.getBoundingClientRect();
    const parts = [...s.children, el.querySelector(`.bet[data-id="${s.dataset.id}"]`)].filter(Boolean);
    if (r0.top > mid) { parts.forEach((c) => { const r = c.getBoundingClientRect(); if (r.width) below.push(r); }); continue; } // 가운데보다 아래 자리: 여기까지는 내려갈 수 있음
    // 이름표 밑 꼬리표 줄('차례 19초' · '폴드' 등)이 비어 있으면 한 줄 있다고 치고 잰다 → 차례가 돌 때마다 바닥 카드가 오르내리지 않게
    const tg = sb.querySelector('.seat-tags');
    const extra = tg && !tg.children.length ? 16 * (r0.height / (sb.offsetHeight || r0.height || 1)) : 0;
    for (const c of parts) {
      const r = c.getBoundingClientRect();
      if (!r.width || !across(r, B)) continue;
      const bot = r.bottom + (c === sb ? extra : 0);
      if (bot > B.top) need = Math.max(need, bot - B.top + 6);
    }
  }
  if (!need) return;
  const C = tc.getBoundingClientRect();
  let room = el.getBoundingClientRect().bottom - 6 - C.bottom;
  for (const c of tc.children) { // 카드 · 팟 · 안내 글씨 줄마다: 바로 밑에서 가로로 겹치는 자리까지
    if (c.classList.contains('result')) continue; // 판 결과 상자는 잠깐 떠 있는 것이라 빼고 잼 (결과 때 카드가 튀어 오르지 않게)
    const r = c.getBoundingClientRect(); if (!r.width || !r.height) continue;
    for (const q of below) if (q.top > r.top && across(q, r)) room = Math.min(room, q.top - 4 - r.bottom);
  }
  const dy = Math.max(0, Math.min(need, room));
  if (dy) tc.style.marginTop = Math.round(dy) + 'px';
  if (dy < need - 3) tc.classList.add('tc-over'); // 끝까지 못 내리면 바닥 카드를 이름표보다 앞에 (카드가 먼저 보이게)
}

// 펠트 위 안내: 'NL 홀덤 · 블라인드 10/20 (앤티 20)' + 토너먼트면 '다음 20/40 · 4:31 후'
function feltInfoHTML(st) {
  const tn = st.room.tournament;
  const run = tn && tn.running;
  const next = run && tn.nextAt && (tn.nextBb !== tn.bb) ? `<span class="fi-next">다음 블라인드 ${fmt(tn.nextSb)}/${fmt(tn.nextBb)} · ${tn.paused ? '멈춤' : `<i data-level-at="${tn.nextAt}">-</i> 후`}</span>` : '';
  const h = st.hand;
  const stage = h ? { preflop: '프리플랍', flop: '플랍', turn: '턴', river: '리버', showdown: '쇼다운', allin: '올인 승부' }[h.stage] || '' : '';
  const bm = st.room.bomb; // 밤팟: 지금 판 · 다음 판 예고 · 남은 시간
  const bomb = bm && bm.next ? `<span class="fi-bomb on">다음 판은 밤팟! 모두 ${fmt(bm.amount)}씩</span>`
    : h && h.bomb && !h.finished ? `<span class="fi-bomb">밤팟 · 모두 ${fmt(h.bomb)}씩</span>`
      : bm && bm.at ? `<span class="fi-next">밤팟 <i data-level-at="${bm.at}">-</i></span>` : '';
  return `<div class="felt-info">${stage ? `<em class="fi-stage">${stage}</em>` : ''}${next}${bomb}</div>`;
}

// 리버(마지막 한 장)가 깔릴 때: 카드 위로 AI 영상 빛줄기가 '스윽' 지나간다
function riverGlint() {
  const cards = document.querySelectorAll('#g-table .board .card');
  const c = cards[4];
  if (!c || gws.reduceMotion()) return;
  const r = c.getBoundingClientRect();
  const el = blendVideo('/img/holdem/fx/river.mp4?v=1', 'fx-glint');
  el.style.left = (r.left + r.width / 2) + 'px'; el.style.top = (r.top + r.height / 2) + 'px';
  el.style.width = (r.width * 3) + 'px'; el.style.height = (r.height * 2.2) + 'px';
  document.body.appendChild(el);
  sound.play('fx_river');
  setTimeout(() => el.remove(), 2200);
}

// 가장자리 자리: 이름·태그·순위 배지가 화면 밖으로 잘리지 않게 안쪽으로 살짝 민다
function clampSeats(el) {
  const wrap = el.closest('.table-wrap') || el;
  const W = wrap.getBoundingClientRect();
  const lo = Math.max(W.left, 0) + 3; const hi = Math.min(W.right, innerWidth) - 3;
  el.querySelectorAll('.seat:not(.seat-empty)').forEach((s) => {
    s.style.marginLeft = ''; s.style.marginTop = '';
    let L = Infinity; let Rr = -Infinity; let T = Infinity;
    s.querySelectorAll('.seat-body, .seat-body *').forEach((c) => { const r = c.getBoundingClientRect(); if (!r.width) return; L = Math.min(L, r.left); Rr = Math.max(Rr, r.right); T = Math.min(T, r.top); });
    if (!Number.isFinite(L)) return;
    const dx = L < lo ? lo - L : Rr > hi ? hi - Rr : 0;
    if (dx) s.style.marginLeft = Math.round(dx) + 'px';
    if (T < W.top + 2) s.style.marginTop = Math.round(W.top + 2 - T) + 'px'; // 윗자리: 위 안내 줄을 덮지 않게
  });
}

function markCard(key) {
  if (S.seenCards.has(key)) return false;
  S.seenCards.add(key);
  if (S.seenCards.size > 400) S.seenCards = new Set([...S.seenCards].slice(-200));
  return true;
}

function resultHTML(st, r) {
  const names = r.winnerNames.map(esc).join(', ');
  const nextIn = '';
  if (r.redeal) {
    return `<div class="result"><div class="result-title">${esc(r.redeal)}! 재경기</div><p>판돈 ${fmt(r.carry)}을 걸고 살아 있는 사람끼리 다시 쳐요</p></div>`;
  }
  if (r.type === 'fold') {
    return `<div class="result"><div class="result-title">${names}</div><p>다른 사람이 모두 폴드해서 팟을 가져갔어요</p>${nextIn}</div>`;
  }
  if (r.sides) { // 더블 보드: 위 · 아래 승자를 따로
    const line = (ids, low) => `<div class="dbl-win"><i class="bd-lbl">${low ? '아래' : '위'}</i><b>${ids.map((id) => esc(nameOf(id))).join(', ')}</b><span>${esc(shortHand((r.hands[ids[0]] || {})[low ? 'name2' : 'name'] || ''))}</span></div>`;
    const scoop = r.sides[0].length === 1 && r.sides[1].length === 1 && r.sides[0][0] === r.sides[1][0];
    return `<div class="result result-dbl">${line(r.sides[0], false)}${line(r.sides[1], true)}${scoop ? '<p>둘 다 이겨서 전부 가져가요!</p>' : ''}</div>`;
  }
  const w = r.hands[r.winners[0]];
  const split = r.winners.length > 1;
  return `<div class="result">
    <div class="result-title">${names}${split ? ' <span class="small">(나눠 가짐)</span>' : ''}</div>
    <div class="result-hand">${esc(w ? w.name : '')}</div>
    ${r.pots.length > 1 ? `<div class="result-pots">${r.pots.map((p, i) => `<span>${p.returned ? '돌려받음' : i === 0 ? '메인 팟' : `사이드 팟${i}`} ${amtOf(st, p.amount)} → ${p.winners.map((id) => esc(nameOf(id))).join(', ')}</span>`).join('')}</div>` : ''}
    ${nextIn}
  </div>`;
}

function nameOf(id) { const p = S.state.players.find((x) => x.id === id); return p ? p.name : '(나간 사람)'; }

function renderMe(st) {
  const el = document.getElementById('g-me');
  const me = st.me;
  const mp = me && st.players.find((p) => p.id === me.id);
  if (!me || !mp) { el.innerHTML = ''; return; }
  if (gameOf(st) === 'holdem') {
    el.className = 'g-me me-tools';
    const spec = me.role === 'spectator' && !mp.cards;
    const cb = me.comeBack && !me.comeBack.why ? me.comeBack : null; // 칩을 다 잃어 관전 중 → 빈자리를 누르면 돌아와요
    el.innerHTML = `${spec ? `<div class="me-spec2">${mp.seatRequest ? '방장이 자리 요청을 확인하고 있어요' : me.masterPeek ? '운영자 관전 중 · 앉으려면 나갔다가 비밀번호를 넣고 다시 들어와요' : cb && canSitNow(st) ? `관전 중 · <b>빈자리를 누르면 ${cb.kind === 'reenter' ? '다시 참가해요' : '리바인하고 앉아요'}</b>` : canSitNow(st) ? '관전 중 · <b>빈자리를 누르면 앉아요</b>' : '관전 중'}</div>` : ''}
      <button type="button" class="chat-mini" id="chat-mini" aria-label="채팅 열기">${chatMiniHTML(st)}</button>
      ${talk.buttonsHTML()}
      <button type="button" class="tool-btn" id="emote-btn" aria-label="감정 표현 보내기">${emoteImg('goodfold')}<span>표정</span></button>
      <button type="button" class="tool-btn" id="chat-btn" aria-label="채팅">${TI.chat}<span>채팅</span><span class="dot" hidden></span></button>`;
    syncChatFab();
    return;
  }
  el.className = 'g-me';
  if (me.role === 'spectator' && !mp.cards) {
    const waitingSeat = mp.seatRequest;
    const cb = me.comeBack; // 칩을 다 잃어 관전 중: 버튼이 '리바인하고 앉기' · '다시 참가'로 (못 하면 누를 때 이유를 알려 줘요)
    const sitLabel = cb ? (cb.kind === 'reenter' ? '다시 참가' : '리바인하고 앉기') : st.room.phase === 'playing' ? '자리 요청하기' : '참가자로 앉기';
    el.innerHTML = `<div class="me-spec"><span>${me.masterPeek ? '운영자 관전 중이에요 · 앉으려면 나갔다가 비밀번호를 넣고 다시 들어와요' : cb ? (cb.kind === 'reenter' ? '탈락해서 관전 중이에요' : '칩을 다 잃어서 관전 중이에요') : '관전 중이에요'}${waitingSeat ? ' · 방장이 자리 요청을 확인하고 있어요' : ''}</span>
      ${waitingSeat || me.masterPeek ? '' : `<button class="btn btn-sm ${cb && !cb.why ? 'btn-gold' : 'btn-outline'}" id="sit-btn">${sitLabel}</button>`}</div>
      <button class="emote-fab" id="emote-btn" aria-label="감정 표현 보내기">표정</button><button class="chat-fab" id="chat-btn" aria-label="채팅">채팅<span class="dot" hidden></span></button>`;
    const sit = el.querySelector('#sit-btn');
    if (sit && cb) sit.onclick = () => comeBack(S.state || st);
    else if (sit) sit.onclick = (async () => { const r = await emit('lobby:role', { spectator: false }); if (r.ok && r.requested) toast('방장에게 자리 요청을 보냈어요. 수락되면 다음 판부터 참가해요', 'ok'); else if (r.ok && r.blind) toast(BLIND_BACK, 'ok'); });
    syncChatFab();
    return;
  }
  const h = st.hand;
  const cards = mp.cards && mp.cards[0] !== '??' ? mp.cards : null;
  let handName = '';
  if (cards && h && h.game === 'seotda') {
    const bp = bestPairSeotda(cards);
    handName = rankSeotda(bp[0], bp[1]).name + (cards.length === 3 ? ' (가장 좋은 두 장)' : '');
  } else if (cards && h) {
    const all = cards.concat(h.board);
    if (all.length >= 5) handName = bestHand(all).name;
    else handName = cards[0][0] === cards[1][0] ? '포켓 페어' : '';
  }
  const result = h && h.result;
  const delta = result && result.deltas && result.deltas[me.id] !== undefined ? deltaOf(result, me.id) : undefined;
  const onTable = h && h.game !== 'seotda' && cards; // 홀덤: 내 카드는 테이블 위 내 자리에
  el.classList.toggle('me-slim', !!(h && h.game !== 'seotda'));
  el.innerHTML = `
    <div class="me-cards ${mp.status === 'folded' ? 'folded' : ''} ${cards && cards.length === 3 ? 'three' : ''}" ${onTable ? 'hidden' : ''}>
      ${onTable ? '' : cards ? cards.map((c, k) => cardHTML(c, { size: 'lg', anim: markCard(`${h.no}:me:${k}`), delay: k * 120, cls: h && h.myOpen === k ? 'card-opened' : '', highlight: result && result.hands && result.hands[me.id] && result.hands[me.id].best.includes(c) })).join('') : `<span class="muted">${st.room.phase === 'playing' ? '이번 판은 쉬는 중이에요' : ''}</span>`}
    </div>
    <div class="me-info">
      <div class="me-name">${avatarHTML(mp, 'avatar-sm')}<b>${esc(me.name)}</b>${hostCrown(mp, st, 'in')}${P.masterBadge(mp.master, true)}${mp.isDealer ? '<span class="dealer-btn">D</span>' : ''}</div>
      <div class="me-stack"><span class="chip-icon"></span><b>${fmt(me.stack)}</b><span class="muted small">내 칩</span>${me.canAddon ? '<button type="button" class="addon-btn" id="addon-btn" aria-label="칩 추가">+ 칩 추가</button>' : ''}</div>
      ${mp.bet ? `<div class="muted small">이번 베팅 ${fmt(mp.bet)}</div>` : ''}
      ${handName ? `<div class="me-hand">${esc(handName)}</div>` : ''}
      ${mp.status === 'folded' ? '<div class="tag tag-folded">폴드함</div>' : ''}
      ${mp.status === 'allin' ? '<div class="tag tag-allin">올인</div>' : ''}
      ${delta !== undefined ? `<div class="me-delta ${delta > 0 ? 'plus' : delta < 0 ? 'minus' : ''}">이번 판 ${signed(delta)}</div>` : ''}
      ${me.canShow && cards ? '<button class="btn btn-sm btn-outline show-btn" id="show-btn">내 패 보여주기</button>' : ''}
      ${h && !h.finished && h.game !== 'seotda' && st.room.settings.timeBank ? `<div class="muted tiny tb-left">⏳ 타임뱅크 ${me.timeBank || 0}초</div>` : ''}
    </div>
    <button class="emote-fab" id="emote-btn" aria-label="감정 표현 보내기">표정</button><button class="chat-fab" id="chat-btn" aria-label="채팅">채팅<span class="dot" hidden></span></button>`;
  const sb = el.querySelector('#show-btn');
  if (sb) sb.onclick = () => emit('game:show');
  const ab = el.querySelector('#addon-btn');
  if (ab) ab.onclick = () => openAddonModal(S.state);
  syncChatFab();
}

const kb = (k) => `<i class="kb" aria-hidden="true">${k}</i>`; // PC 단축키 글자 (단축키 켜고 마우스 쓰는 화면에서만 보임)
function renderActions(st) {
  const el = document.getElementById('g-actions');
  const h = st.hand;
  const la = h && h.legal;
  const sig = JSON.stringify([la, h && h.toActId, h && h.finished, !!(h && h.result), S.raise.open, h && h.no, st.room.nextHandAt, st.me && [st.me.canShow, (st.me.shownOne || []).join(), st.me.bounty27 && st.me.bounty27.total], h && h.canRabbit, h && h.phase && [h.phase.kind, h.phase.done, h.phase.done || h.phase.watching ? h.phase.waiting : 0], S.pickSel && S.pickSel.cards.join(), oddsRoom(st)]); // 고르는 중엔 남은 인원 변화로 다시 그리지 않음 (누른 게 사라지지 않게) · oddsRoom: 내 차례 도중 친구가 앉으면 확률을 바로 지움
  if (sig === S.actionSig) return;
  S.actionSig = sig;
  // 버튼 판이 바뀐 직후(내 차례가 옴·판이 끝남 등) 0.4초는 안 눌리게 — 바뀌기 직전에 누르던 손가락이 새 버튼(폴드 등)을 누르는 실수 방지
  const actMode = !h || h.finished ? 'end' : h.phase ? 'phase:' + h.phase.kind : la ? 'act' : 'wait';
  if (actMode !== S.actMode) { const prev = S.actMode; S.actMode = actMode; if (prev) armActGuard(el); S.turnAt = prev === 'wait' && actMode === 'act' ? performance.now() : 0; }
  { const g = el.closest('.game'); if (g) { g.classList.toggle('act-mine', actMode === 'act' && gameOf(st) === 'holdem'); g.classList.toggle('no-hand', !h && gameOf(st) === 'holdem'); } } // 홀덤 세로: 내 차례엔 아래 도구 줄을 숨기고 그 자리를 버튼이 씀 · 판이 없으면(참가자 기다림) 아래 칸을 글 높이만큼만

  if (!h || h.finished) {
    S.raise.open = false;
    el.innerHTML = h && h.finished && !h.result
      ? `<div class="wait-line reveal-line">${h.reveal && h.reveal.allin ? '올인 승부! 카드를 한 장씩 공개하고 있어요' : '패를 공개하고 있어요'}</div>`
      : h && h.finished
      ? `${coachReviewHTML(st)}${finishedExtrasHTML(st)}<div class="wait-line"><span data-next>다음 판을 준비하고 있어요</span></div>`
      : `<div class="wait-line">${st.room.waiting ? '참가자를 기다리는 중이에요' : '곧 카드를 나눠 드려요'}</div>`;
    el.querySelectorAll('[data-show]').forEach((b) => { b.onclick = async () => { const v = b.dataset.show; const r = await emit('game:show', { which: v === 'both' ? 'both' : Number(v) }); if (r.ok === false) return; if (st.me) { seatBubble(st.me.id, '패 공개!'); const mp = st.players.find((x) => x.id === st.me.id); if (mp && mp.cards) showcaseCards(st.me.id, v === 'both' ? mp.cards.filter((c) => !(st.me.shownOne || []).includes(mp.cards.indexOf(c))) : [mp.cards[Number(v)]], '모두에게 공개!', true); } toast(v === 'both' ? '내 패를 모두에게 보여줬어요' : '고른 한 장을 모두에게 보여줬어요', 'ok'); S.shownHand = st.hand && st.hand.no; }; });
    const rb = el.querySelector('#rabbit-btn');
    if (rb) rb.onclick = () => { rb.disabled = true; emit('game:rabbit'); };
    el.querySelectorAll('[data-manner]').forEach((b) => { b.onclick = () => { b.disabled = true; emit('room:chat', { text: b.dataset.manner }); sound.play('tap'); }; });
    return;
  }
  if (h.phase) { S.raise.open = false; (h.phase.kind === 'discard' ? renderDiscard : renderSeotdaPhase)(el, st); return; }
  if (!la) {
    S.raise.open = false;
    const turnName = nameOf(h.toActId);
    const mineP = st.me && st.players.find((p) => p.id === st.me.id);
    const inHand = !!(mineP && mineP.status === 'inhand');
    const canPre = h.game !== 'seotda' && inHand; // 섯다는 「바로 다이」만
    // 미리 고르기 (내 차례가 오면 바로): 체크/폴드 · 콜 아무거나 · 폴드(공짜로 볼 수 있어도 그냥 접음 — 12/18 요청)
    if (!canPre || (S.pre && S.pre.hand !== h.no)) S.pre = null;
    el.innerHTML = `<div class="wait-line"><b>${esc(turnName)}</b>님 차례예요 · <span data-deadline-text>남은 시간 -</span>${hurryBtnHTML(st, h)}</div>
      <div class="timebar"><div class="timebar-fill" data-deadline-bar></div></div>
      ${canPre ? `<div class="pre-row"><div class="pre-left"><button class="pre-btn ${S.pre && S.pre.kind === 'cf' ? 'on' : ''}" data-pre="cf" aria-keyshortcuts="F">${kb('F')}<span class="nb">체크 /</span> <span class="nb">폴드</span></button><button class="pre-btn pre-fold" data-foldnow aria-keyshortcuts="A">${kb('A')}바로 다이</button></div><button class="pre-btn ${S.pre && S.pre.kind === 'cc' ? 'on' : ''}" data-pre="cc" aria-keyshortcuts="D">${kb('D')}<span class="nb">체크 /</span> <span class="nb">콜</span></button></div>` : inHand ? `<div class="pre-row solo"><button class="pre-btn pre-fold" data-foldnow aria-keyshortcuts="A">${kb('A')}바로 다이</button></div>` : ''}`;
    el.querySelectorAll('[data-pre]').forEach((b) => {
      b.onclick = () => { sound.play('tap'); const k = b.dataset.pre; S.pre = S.pre && S.pre.kind === k ? null : { kind: k, hand: h.no, bet: h.currentBet }; S.actionSig = ''; renderActions(S.state); };
    });
    // 바로 다이: 내 차례를 기다리지 않고 누르자마자 접음 (사장님 12/21)
    const fn = el.querySelector('[data-foldnow]');
    if (fn) fn.onclick = async () => { if (fn.disabled) return; fn.disabled = true; sound.play('tap'); S.pre = null; const r = await emit('game:foldNow'); if (r.ok === false) { fn.disabled = false; S.actionSig = ''; renderActions(S.state); } };
    return;
  }
  // 미리 골라 둔 행동: 내 차례가 오면 바로 (콜은 그 사이 판이 커졌으면 취소)
  if (S.pre && S.pre.hand === h.no && h.game !== 'seotda') {
    const pre = S.pre; S.pre = null;
    if (pre.kind === 'cf') { doAct({ type: la.canCheck ? 'check' : 'fold' }); return; }
    if (pre.kind === 'f') { doAct({ type: 'fold', force: true }); return; } // 그냥 폴드: 체크할 수 있어도 접음
    if (pre.kind === 'cc' && (la.canCheck || h.currentBet <= pre.bet)) { doAct({ type: la.canCheck ? 'check' : 'call' }); return; }
  }

  const potAfterCall = h.totalPot + la.toCall;
  const clamp = (v) => Math.max(la.minTo, Math.min(la.maxTo, Math.round(v)));
  const raiseMode = la.canBet ? 'bet' : la.canRaise ? 'raise' : null;
  const raiseWord = la.canBet ? '베팅' : '레이즈';
  const onlyAllIn = raiseMode && la.minTo >= la.maxTo;
  if (!S.raise.to || S.raise.to < la.minTo || S.raise.to > la.maxTo) S.raise.to = la.minTo;

  const info = [];
  if (la.toCall > 0) info.push(`콜 금액 <b>${fmt(la.callAmount)}</b>${la.callAmount < la.toCall ? ' (칩이 부족해 올인 콜)' : ''}`);
  else info.push('체크할 수 있어요');
  if (raiseMode && !onlyAllIn) info.push(`최소 ${raiseWord} <b>${fmt(la.minTo)}</b>까지`);
  if (la.toCall > 0 && !la.canRaise && la.stack > la.toCall) info.push('레이즈는 할 수 없어요 (불완전 레이즈)');
  info.push(`내 칩 <b>${fmt(la.stack)}</b>`);

  if (S.raise.open && raiseMode && !onlyAllIn) {
    const presets = [
      ['최소', la.minTo],
      ['½ 팟', clamp(la.canBet ? h.totalPot / 2 : h.currentBet + potAfterCall / 2)],
      ['팟', clamp(la.canBet ? h.totalPot : h.currentBet + potAfterCall)],
      ['올인', la.maxTo],
    ];
    const step = Math.max(1, st.room.settings.sb);
    const mine = st.players.find((p) => st.me && p.id === st.me.id);
    const myCards = mine && mine.cards && mine.cards[0] !== '??' ? mine.cards : null;
    el.innerHTML = `
      <div class="raise-sheet">
        <div class="timebar"><div class="timebar-fill" data-deadline-bar></div></div>
        <div class="raise-top">${myCards ? `<span class="raise-mine">${myCards.map((c) => cardHTML(c, { size: 'sm' })).join('')}</span>` : ''}<span class="grow">${raiseWord} 금액<br><small>이번 라운드 총액</small></span><b class="raise-val" id="raise-val">${fmt(S.raise.to)}</b></div>
        <input type="range" id="raise-range" min="${la.minTo}" max="${la.maxTo}" step="${step}" value="${S.raise.to}" aria-label="${raiseWord} 금액">
        <div class="raise-row"><span class="muted small">${fmt(la.minTo)}</span><span class="muted small">${fmt(la.maxTo)} (올인)</span></div>
        <div class="presets">${presets.map(([t, v]) => `<button class="btn btn-sm btn-outline" data-preset="${v}">${t}</button>`).join('')}</div>
        <div class="act-row raise-actions">
          <button class="btn btn-ghost" id="raise-cancel">취소</button>
          <button class="btn btn-outline step-btn" data-step="-${st.room.settings.bb}" aria-label="${fmt(st.room.settings.bb)} 줄이기">−</button>
          <button class="btn btn-outline step-btn" data-step="${st.room.settings.bb}" aria-label="${fmt(st.room.settings.bb)} 늘리기">+</button>
          <button class="btn btn-gold grow" id="raise-ok"></button>
        </div>
      </div>`;
    const range = el.querySelector('#raise-range');
    const ok = el.querySelector('#raise-ok');
    const upd = () => {
      el.querySelector('#raise-val').textContent = fmt(S.raise.to);
      ok.textContent = S.raise.to >= la.maxTo ? `올인 ${fmt(la.maxTo)}` : `${raiseWord} ${fmt(S.raise.to)}${la.canBet ? '' : '까지'}`;
    };
    upd();
    range.oninput = () => { S.raise.to = Number(range.value); upd(); };
    el.querySelectorAll('[data-preset]').forEach((b) => { b.onclick = () => { S.raise.to = Number(b.dataset.preset); range.value = S.raise.to; upd(); }; });
    el.querySelectorAll('[data-step]').forEach((b) => { b.onclick = () => { S.raise.to = clamp(S.raise.to + Number(b.dataset.step)); range.value = S.raise.to; upd(); }; });
    el.querySelector('#raise-cancel').onclick = () => { S.raise.open = false; S.actionSig = ''; renderActions(S.state); tickTimers(); };
    ok.onclick = () => {
      const to = S.raise.to;
      S.raise.open = false;
      if (to >= la.maxTo) doAct({ type: 'allin' });
      else doAct({ type: raiseMode, amount: to });
    };
    tickTimers();
    return;
  }

  const awayNote = st.me && st.me.sittingOut ? '<div class="away-turn">자리 비움 중이에요 — 아래 버튼을 누르면 <b>자리로 돌아가며 바로 행동</b>해요</div>' : '';
  if (h.game === 'seotda') { renderSeotdaActions(el, st, la, info, awayNote); return; }
  renderHoldemActions(el, st, la, { raiseMode, raiseWord, onlyAllIn, clamp, potAfterCall, awayNote });
  return;
  el.innerHTML = `${awayNote}
    <div class="timebar"><div class="timebar-fill" data-deadline-bar></div></div>
    <div class="act-info"><span class="my-turn">내 차례 · <span data-deadline-text>남은 시간 -</span></span><span>${info.join(' · ')}</span></div>
    <div class="act-row">
      <button class="btn act act-fold" data-act="fold" ${la.canFold ? '' : 'disabled'} aria-label="폴드${la.canFold ? '' : ' (체크할 수 있어 불가)'}">폴드<small>다이</small></button>
      ${la.canCheck
        ? '<button class="btn act act-check" data-act="check">체크<small>넘기기</small></button>'
        : `<button class="btn act act-call" data-act="call">${la.callAmount < la.toCall ? '올인 콜' : '콜'}<small>${fmt(la.callAmount)}</small></button>`}
      <button class="btn act act-raise" data-act="raise" ${raiseMode ? '' : 'disabled'}>${onlyAllIn ? '올인' : raiseWord}<small>${raiseMode ? (onlyAllIn ? fmt(la.maxTo) : `${fmt(la.minTo)}~`) : '불가'}</small></button>
      <button class="btn act act-allin" data-act="allin" ${la.canAllIn ? '' : 'disabled'}>올인<small>${fmt(la.stack)}</small></button>
    </div>`;
  el.querySelectorAll('[data-act]').forEach((b) => {
    b.onclick = () => {
      const t = b.dataset.act;
      if (t === 'raise') {
        if (onlyAllIn) { doAct({ type: 'allin' }); return; }
        S.raise.open = true; S.raise.to = la.minTo; S.actionSig = ''; renderActions(S.state); return;
      }
      if (t === 'allin' && !confirm(`${fmt(la.stack)} 올인할까요?`)) return;
      doAct({ type: t });
    };
  });
}

/** 이번 판 칩 변화: 팟 손익 + 27 바운티 */
function deltaOf(r, id) {
  const b = r.bounty;
  return (r.deltas[id] || 0) + (!b ? 0 : b.id === id ? b.total : -(b.paid[id] || 0));
}

function finishedExtrasHTML(st) {
  const h = st.hand; const me = st.me;
  if (!h || !h.result || h.game === 'seotda' || !me) return '';
  const mp = st.players.find((p) => p.id === me.id);
  const out = [];
  if (!me.canShow && S.shownHand === h.no) out.push('<div class="shown-note">✓ 내 패를 모두에게 보여줬어요</div>');
  if (me.bounty27) out.push(`<div class="shown-note b27-note">🎯 2·7로 이겼어요! 두 장을 다 보여 주면 <b>${amtOf(st, me.bounty27.total)}</b>을 받아요</div>`);
  if (me.canShow && mp && mp.cards && mp.cards[0] !== '??') {
    const done = me.shownOne || [];
    if (done.length) out.push('<div class="shown-note">✓ 한 장을 보여줬어요</div>');
    out.push(`<div class="show-row"><span>내 패<br>보여주기</span>${mp.cards.map((c, i) => (done.includes(i) ? '' : `<button type="button" class="show-c" data-show="${i}">${cardHTML(c, { size: 'sm' })}<small>이 장만</small></button>`)).join('')}<button type="button" class="show-both" data-show="both">${done.length ? '나머지도' : mp.cards.length === 3 ? '세 장 다' : '두 장 다'}</button></div>`);
  }
  return out.length ? `<div class="fin-row">${out.join('')}</div>` : '';
}

// 홀덤 내 차례: 금액 고르기(½팟·팟·올인 버튼 + 끌어서 고르는 슬라이더 + −/+ 미세 조정)는 늘 펼쳐 두고, 큰 버튼 3개로 결정
// −/+ 를 꾹 누르고 있으면 반복 (처음 0.35초 쉬고 → 점점 빨라짐) · 짧게 누르면 한 번
function holdRepeat(btn, fn) {
  let t = 0, n = 0;
  const stop = () => { clearTimeout(t); t = 0; window.removeEventListener('pointerup', stop); window.removeEventListener('pointercancel', stop); };
  const tick = () => { n++; if (fn() === false) return stop(); if (n % 3 === 1) sound.play('tap'); t = setTimeout(tick, Math.max(45, 160 - n * 12)); };
  btn.addEventListener('pointerdown', (e) => { if (e.button) return; e.preventDefault(); stop(); n = 0; fn(); sound.play('tap'); t = setTimeout(tick, 350); window.addEventListener('pointerup', stop); window.addEventListener('pointercancel', stop); });
  btn.addEventListener('click', (e) => { if (e.detail === 0) fn(); }); // 키보드(엔터·스페이스)
  btn.addEventListener('contextmenu', (e) => e.preventDefault()); // 길게 누를 때 폰 메뉴 안 뜨게
}
function renderHoldemActions(el, st, la, o) {
  const h = st.hand;
  const { raiseMode, raiseWord, onlyAllIn, clamp, potAfterCall, awayNote } = o;
  if (!S.raise.to || S.raise.to < la.minTo || S.raise.to > la.maxTo || S.raise.hand !== h.no + ':' + h.currentBet) { S.raise.to = la.minTo; S.raise.hand = h.no + ':' + h.currentBet; S.raise.arm = false; S.raise.pick = -1; }
  const step = Math.max(1, st.room.tournament && st.room.tournament.running ? st.room.tournament.sb : st.room.settings.sb);
  const nice = (v) => clamp(Math.round(v / step) * step); // 블라인드 단위로 반올림 (103 → 100)
  // 금액 버튼 4개: 설정에서 고친 대로 (기본 1/3 · 1/2 · 팟 · 올인) · 팟 몇 배는 블라인드 단위로 반올림 (12/12 a)
  const sizes = raiseMode && !onlyAllIn ? S.betSizes.map((t) => {
    const p = BS.parseBetSize(t) || { allin: true, label: '올인' };
    return [p.label, p.allin ? la.maxTo : nice(BS.potBetTo(p.f, { canBet: la.canBet, totalPot: h.totalPot, currentBet: h.currentBet, potAfterCall }))];
  }) : [];
  const od = oddsFor(st, la); // 연습 테이블: 이길 확률 + 들어갈지 말지
  const coachTo = od && raiseMode && !onlyAllIn ? (od.allin ? la.maxTo : od.amount ? nice(od.amount) : 0) : 0; // 걸 만한 금액 (표가 올인이라고 할 때만 올인 금액)
  const coach = od && od.why ? `<div class="coach-row"><span>${od.spot ? `<em class="coach-spot">${od.spot}</em> ` : ''}${od.why}</span>${od.spot ? '<button type="button" class="coach-amt coach-tab" data-pfchart>표</button>' : ''}${coachTo && (od.allin || coachTo < la.maxTo) ? `<button type="button" class="coach-amt" data-coach="${coachTo}">${h.board && h.board.length && !h.currentBet ? `팟 ${amtOf(st, h.totalPot)} → ` : ''}<b>${od.allin ? '올인' : amtOf(st, coachTo)}</b> 맞추기</button>` : ''}</div>` : '';
  el.innerHTML = `${awayNote}
    <div class="act2">
      <div class="act2-head"><span class="act2-turn">내 차례</span><span class="act2-left" data-deadline-text>-</span><div class="timebar"><div class="timebar-fill" data-deadline-bar></div></div>${talk.miniHTML()}</div>
      ${od ? `<div class="act2-odds t-${od.tone}"><span class="odds-pct">이길 확률 <b>약 ${od.pct}%</b></span><span class="odds-tip">${od.tip}</span>${oddsForced(st) ? '' : '<button type="button" class="odds-sw" data-oddsw>끄기</button>'}${coach}</div>` : oddsRoom(st) && !oddsOn(st) ? '<button type="button" class="odds-sw odds-show" data-oddsw>확률 · 추천 보기</button>' : ''}
      ${sizes.length ? `<div class="act2-sizes act2-sizes-lite" style="--n:${sizes.length}"><button class="sz sl-step" data-step="-1" aria-label="줄이기">−</button>${sizes.map(([t, v], i) => `<button class="sz ${t === '올인' ? 'sz-allin' : ''}" data-size="${v}" data-si="${i}" aria-keyshortcuts="${BS.BET_KEYS[i]}">${kb(BS.BET_KEYS[i])}${esc(t)}<small>${amtOf(st, v)}</small></button>`).join('')}<button class="sz sl-step" data-step="1" aria-label="늘리기">+</button></div>
      <div class="act2-slide"><span>${amtOf(st, la.minTo)}</span><input type="range" id="raise-range" min="${la.minTo}" max="${la.maxTo}" step="1" value="${S.raise.to}" aria-label="${raiseWord} 금액"><span>올인</span></div>` : ''}
      <div class="act2-row">
        <button class="ab ab-fold" data-act="fold" aria-keyshortcuts="F" ${la.canFold ? '' : 'disabled'}>${kb('F')}폴드</button>
        ${la.canCheck ? `<button class="ab ab-call" data-act="check" aria-keyshortcuts="D">${kb('D')}체크</button>` : `<button class="ab ab-call" data-act="call" aria-keyshortcuts="D">${kb('D')}${la.callAmount < la.toCall ? '올인 콜' : '콜'}<small>${amtOf(st, la.callAmount)}</small></button>`}
        ${raiseMode || la.canAllIn ? `<button class="ab ab-raise" id="raise-go" aria-keyshortcuts="S"></button>` : ''}
      </div>
    </div>`;
  const go = el.querySelector('#raise-go');
  const range = el.querySelector('#raise-range');
  const allInPick = () => !raiseMode || onlyAllIn || S.raise.to >= la.maxTo;
  const upd = () => {
    if (!go) return;
    const all = allInPick();
    go.classList.toggle('ab-allin', all);
    go.classList.toggle('armed', all && !!S.raise.arm);
    go.innerHTML = kb('S') + (all ? (S.raise.arm ? `올인 확정<small>한 번 더 눌러요</small>` : `올인<small>${amtOf(st, la.stack)}</small>`) : `${raiseWord}<small>${amtOf(st, S.raise.to)}</small>`);
    // 고른 버튼 하나만 밝게 (팟이 작으면 1/3 · 1/2 가 같은 금액일 수 있어서 마지막에 누른 것)
    const bs = [...el.querySelectorAll('[data-size]')];
    let on = bs.findIndex((b) => Number(b.dataset.si) === S.raise.pick && Number(b.dataset.size) === S.raise.to);
    if (on < 0) on = bs.findIndex((b) => Number(b.dataset.size) === S.raise.to);
    bs.forEach((b, i) => b.classList.toggle('on', i === on));
  };
  upd();
  if (range) range.oninput = () => { const v = Number(range.value); S.raise.to = v >= la.maxTo ? la.maxTo : Math.max(la.minTo, nice(v)); S.raise.arm = false; upd(); };
  el.querySelectorAll('[data-size]').forEach((b) => { b.onclick = () => { S.raise.to = Number(b.dataset.size); S.raise.pick = Number(b.dataset.si); S.raise.arm = false; if (range) range.value = S.raise.to; upd(); sound.play('chip'); }; });
  const osw = el.querySelector('[data-oddsw]'); if (osw) osw.onclick = () => setOddsOff(!S.oddsOff);
  const pc = el.querySelector('[data-pfchart]');
  if (pc) pc.onclick = () => openStartChart({ after: od.after, S: od.S, heads: od.heads, hole: (st.players.find((p) => p.id === st.me.id) || {}).cards, ante: st.room.settings.ante === 'bb' });
  const cb = el.querySelector('[data-coach]');
  if (cb) cb.onclick = () => { S.raise.to = Number(cb.dataset.coach); S.raise.pick = -1; S.raise.arm = false; if (range) range.value = S.raise.to; upd(); sound.play('chip'); };
  // + − : 금액이 클수록 한 번에 크게 (빅블라인드 ×1 → ×2 → ×5 → ×10) · 꾹 누르면 점점 빨라지며 계속
  const bb = Math.max(step, st.room.settings.bb);
  const inc = (v) => bb * (v < 10 * bb ? 1 : v < 40 * bb ? 2 : v < 100 * bb ? 5 : 10);
  const stepOnce = (dir) => { const cur = S.raise.to; const d = dir > 0 ? inc(cur) : inc(Math.max(0, cur - 1)); const nx = clamp(dir > 0 ? Math.floor((cur + d) / d) * d : Math.ceil((cur - d) / d) * d); if (nx === cur) return false; S.raise.to = nx; S.raise.arm = false; if (range) range.value = S.raise.to; upd(); return true; };
  el.querySelectorAll('[data-step]').forEach((b) => holdRepeat(b, () => stepOnce(Number(b.dataset.step))));
  const box = el.querySelector('.act2');
  if (box && sizes.length) box._step = stepOnce; // 마우스 휠이 씀 (+ − 버튼과 같은 만큼)
  if (go) go.onclick = () => {
    if (allInPick()) {
      // 올인은 실수 방지로 두 번 눌러 확정 (3초 안에)
      if (!S.raise.arm) { S.raise.arm = true; upd(); clearTimeout(S.raise.armT); S.raise.armT = setTimeout(() => { S.raise.arm = false; upd(); }, 3000); return; }
      S.raise.arm = false; doAct({ type: 'allin' }); return;
    }
    doAct({ type: raiseMode, amount: S.raise.to });
  };
  el.querySelectorAll('[data-act]').forEach((b) => { b.onclick = () => doAct({ type: b.dataset.act }); });
  tickTimers();
}

// 더블 보드: 세 장 중 한 장 버리기 (누르면 고르기만 · 아래 버튼을 눌러야 버림)
function renderDiscard(el, st) {
  const h = st.hand; const ph = h.phase;
  const mine = st.players.find((p) => st.me && p.id === st.me.id);
  const cards = mine && mine.cards && mine.cards[0] !== '??' ? mine.cards : null;
  const bar = '<div class="timebar"><div class="timebar-fill" data-deadline-bar></div></div>';
  if (ph.watching || !cards || ph.done) {
    el.innerHTML = `${bar}<div class="wait-line">한 장씩 버리는 중${ph.done && h.myOut ? ' · 나는 버렸어요' : ''} (${ph.waiting}명 남음) · <span data-deadline-text>남은 시간 -</span></div>`;
    return;
  }
  const key = h.no + ':discard';
  if (S.dropRang !== key) { S.dropRang = key; if (!S.pickSel || S.pickSel.key !== key) sound.play('myturn'); } // 버릴 차례 알림 한 번
  if (!S.pickSel || S.pickSel.key !== key) S.pickSel = { key, cards: [] };
  const sel = S.pickSel.cards[0];
  el.innerHTML = `${bar}
    <div class="act-info"><span class="my-turn">버릴 카드 한 장을 고르세요 · <span data-deadline-text>남은 시간 -</span></span></div>
    <div class="sd-pick-row three dbl-drop">${cards.map((c) => `<button type="button" class="sd-pick-card ${sel === c ? 'on' : ''}" data-drop="${esc(c)}">${cardHTML(c, { size: 'md' })}<small>${sel === c ? '버릴 카드' : '고르기'}</small></button>`).join('')}</div>
    <button type="button" class="btn btn-gold btn-lg sd-pick-ok" id="drop-ok" ${sel ? '' : 'disabled'}>${sel ? '이 카드 버리기' : '카드를 눌러 주세요'}</button>`;
  el.querySelectorAll('[data-drop]').forEach((b) => { b.onclick = () => { S.pickSel.cards = [b.dataset.drop]; S.actionSig = ''; renderActions(S.state); tickTimers(); }; });
  el.querySelector('#drop-ok').onclick = () => { const i = cards.indexOf(S.pickSel.cards[0]); if (i >= 0) doAct({ type: 'discard', index: i }); };
}
// 세 장 섯다(한 장 공개): 공개할 카드 고르기 · 마지막에 두 장 고르기
function renderSeotdaPhase(el, st) {
  const h = st.hand;
  const ph = h.phase;
  const mine = st.players.find((p) => st.me && p.id === st.me.id);
  const cards = mine && mine.cards && mine.cards[0] !== '??' ? mine.cards : null;
  const bar = '<div class="timebar"><div class="timebar-fill" data-deadline-bar></div></div>';
  if (ph.watching || !cards || ph.done) {
    el.innerHTML = `${bar}<div class="wait-line">${ph.kind === 'open' ? '모두 공개할 카드를 고르는 중' : '모두 두 장을 고르는 중'}${ph.done ? ' · 나는 골랐어요' : ''} (${ph.waiting}명 남음) · <span data-deadline-text>남은 시간 -</span></div>`;
    return;
  }
  if (ph.kind === 'open') {
    el.innerHTML = `${bar}
      <div class="act-info"><span class="my-turn">공개할 카드를 한 장 고르세요 · <span data-deadline-text>남은 시간 -</span></span><span>안 고르면 낮은 카드가 자동으로 공개돼요</span></div>
      <div class="sd-pick-row">${cards.slice(0, 2).map((c, i) => `<button class="sd-pick-card" data-open="${i}">${cardHTML(c, { size: 'md' })}<small>이 카드 공개</small></button>`).join('')}</div>`;
    el.querySelectorAll('[data-open]').forEach((b) => { b.onclick = () => { S.pickSel = null; doAct({ type: 'open', index: Number(b.dataset.open) }); }; });
    return;
  }
  // 두 장 고르기: 가장 좋은 두 장이 미리 골라져 있음
  const key = h.no + ':pick';
  if (!S.pickSel || S.pickSel.key !== key) S.pickSel = { key, cards: (ph.best || cards.slice(0, 2)).slice() };
  const sel = S.pickSel.cards;
  const bp = sel.length === 2 ? rankSeotda(sel[0], sel[1]).name : '';
  el.innerHTML = `${bar}
    <div class="act-info"><span class="my-turn">승부할 두 장을 고르세요 · <span data-deadline-text>남은 시간 -</span></span><span>가장 좋은 두 장이 미리 골라져 있어요</span></div>
    <div class="sd-pick-row three">${cards.map((c) => `<button class="sd-pick-card ${sel.includes(c) ? 'on' : ''}" data-pick="${esc(c)}">${cardHTML(c, { size: 'md' })}<small>${sel.includes(c) ? '✓ 선택' : '빼기'}</small></button>`).join('')}</div>
    <button class="btn btn-gold btn-lg sd-pick-ok" id="pick-ok" ${sel.length === 2 ? '' : 'disabled'}>${sel.length === 2 ? `이 두 장으로 승부 · ${esc(bp)}` : '두 장을 골라 주세요'}</button>`;
  el.querySelectorAll('[data-pick]').forEach((b) => {
    b.onclick = () => {
      const c = b.dataset.pick;
      const i = sel.indexOf(c);
      if (i >= 0) sel.splice(i, 1); else { if (sel.length >= 2) sel.shift(); sel.push(c); }
      S.actionSig = ''; renderActions(S.state); tickTimers();
    };
  });
  el.querySelector('#pick-ok').onclick = () => { if (sel.length === 2) doAct({ type: 'pick', cards: sel.slice() }); };
}

// 섯다 베팅: 다이 · 체크 · 삥 · 콜 · 따당 · 하프 · 올인
function renderSeotdaActions(el, st, la, info, awayNote = '') {
  const h = st.hand;
  const bb = h.pot !== undefined ? st.room.tournament && st.room.tournament.running ? st.room.tournament.bb : st.room.settings.bb : st.room.settings.bb;
  const canUp = la.canBet || la.canRaise;
  const clampTo = (v) => Math.max(la.minTo, Math.min(la.maxTo, Math.round(v)));
  const btns = [];
  btns.push(['fold', '다이', '포기', la.canFold || la.canCheck ? { type: la.canFold ? 'fold' : 'check' } : null, 'act-fold']);
  if (la.canCheck) btns.push(['check', '체크', '넘기기', { type: 'check' }, 'act-check']);
  else btns.push(['call', la.callAmount < la.toCall ? '올인 콜' : '콜', fmt(la.callAmount), { type: 'call' }, 'act-call']);
  if (canUp && la.canBet) btns.push(['bbing', '삥', fmt(la.minTo), { type: 'bet', amount: la.minTo }, 'act-raise']);
  if (canUp && la.canRaise) {
    const dd = clampTo(la.currentBet * 2);
    btns.push(['ddadang', '따당', `${fmt(dd)}까지`, dd >= la.maxTo ? { type: 'allin' } : { type: 'raise', amount: dd }, 'act-raise']);
  }
  if (canUp) {
    const half = clampTo(la.currentBet + (h.totalPot + la.toCall) / 2);
    btns.push(['half', '하프', `${fmt(half)}까지`, half >= la.maxTo ? { type: 'allin' } : { type: la.canBet ? 'bet' : 'raise', amount: Math.max(half, la.minTo) }, 'act-raise']);
  }
  btns.push(['allin', '올인', fmt(la.stack), la.canAllIn ? { type: 'allin' } : null, 'act-allin']);
  // 금액을 직접: 슬라이더·½팟·팟·올인 (레이즈 창)
  if (canUp && la.minTo < la.maxTo) btns.push(['custom', '금액 ', '직접 정하기', { custom: true }, 'act-custom']);
  void bb;
  el.innerHTML = `${awayNote}
    <div class="timebar"><div class="timebar-fill" data-deadline-bar></div></div>
    <div class="act-info"><span class="my-turn">내 차례 · <span data-deadline-text>남은 시간 -</span></span><span>${info.join(' · ')}</span></div>
    <div class="act-row sd-acts ${btns.length > 4 ? 'sd-acts-6' : ''} ${btns.length > 6 ? 'sd-acts-7' : ''}">${btns.map(([k, t, sub, a, c]) => `<button class="btn act ${c}" data-sd="${k}" ${a ? '' : 'disabled'}>${t}<small>${sub}</small></button>`).join('')}</div>`;
  el.querySelectorAll('[data-sd]').forEach((b) => {
    const def = btns.find((x) => x[0] === b.dataset.sd);
    b.onclick = () => {
      if (!def[3]) return;
      if (def[3].custom) { S.raise.open = true; S.raise.to = la.minTo; S.actionSig = ''; renderActions(S.state); return; }
      if (def[3].type === 'allin' && !confirm(`${fmt(la.stack)} 올인할까요?`)) return;
      doAct(def[3]);
    };
  });
}

const ACT_GUARD_MS = 400;
const RAISE_GUARD_MS = 900;
function armActGuard(el) {
  const t = performance.now();
  S.actGuard = { from: t, until: t + ACT_GUARD_MS };
  el.classList.add('act-guard');
  clearTimeout(S.actGuardT);
  S.actGuardT = setTimeout(() => { const g = document.getElementById('g-actions'); if (g) g.classList.remove('act-guard'); }, ACT_GUARD_MS);
}
// 버튼 영역 누름 막기: 바뀐 뒤 0.4초 안 · 또는 바뀌기 전에 이미 손가락을 대고 있던 누름
document.addEventListener('pointerdown', (e) => { if (e.target.closest && e.target.closest('#g-actions')) S.actDownAt = performance.now(); }, true);
document.addEventListener('click', (e) => {
  const g = S.actGuard;
  if (!g || !e.target.closest || !e.target.closest('#g-actions')) return;
  const t = performance.now();
  const early = S.actDownAt && S.actDownAt < g.from && t - S.actDownAt < 1500;
  // 미리 누르기 줄에서 내 차례로 막 바뀐 뒤엔 레이즈 · 금액 버튼만 더 오래 막음 (폴드를 미리 누르려다 레이즈가 눌리던 일 · 12/25)
  const raiseLate = S.turnAt && t - S.turnAt < RAISE_GUARD_MS && e.target.closest('#raise-go, [data-size]');
  if (t < g.until || early || raiseLate) { e.preventDefault(); e.stopPropagation(); }
}, true);

/** 초보 테이블 · AI 상대: 판이 끝난 뒤 한마디에 쓸 내 결정 적어 두기 (이 화면에서만) */
function noteCoach(action) {
  const st = S.state; const h = st && st.hand; const la = h && h.legal;
  if (!la) return;
  const od = oddsFor(st, la);
  if (!od) return;
  if (!S.coachLog || S.coachLog.no !== h.no || S.coachLog.code !== st.room.code) S.coachLog = { no: h.no, code: st.room.code, list: [] };
  S.coachLog.list.push({ act: action.type, tone: od.tone, pct: od.pct, need: od.need, canCheck: !!la.canCheck, canRaise: !!(la.canBet || la.canRaise), street: (h.board || []).length, spot: od.spot || '', best: od.best || '' });
}
function coachReviewHTML(st) {
  const l = S.coachLog;
  if (!oddsOn(st) || !l || !st.hand || l.no !== st.hand.no || l.code !== st.room.code) return '';
  const r = OD.review(l.list);
  return r ? `<div class="coach-end ${r.good ? 'good' : ''}"><b>${r.good ? '잘한 점' : '고칠 점'}</b><span>${esc(r.text)}</span></div>` : '';
}
async function doAct(action) {
  noteCoach(action);
  document.querySelectorAll('#g-actions button').forEach((b) => { b.disabled = true; });
  const r = await emit('game:act', action);
  if (!r.ok) { S.actionSig = ''; renderActions(S.state); }
}

// ── 홀덤 PC 단축키 · 마우스 휠 (12/12 a · 혁희 님 요청) ──
//  F 폴드 · D 콜(체크) · S 레이즈(올인이면 두 번 눌러 확정 그대로) · Q W E R 첫째~넷째 금액 버튼
//  남의 차례엔 F 체크/폴드 · D 체크/콜 미리 고르기 (같은 키를 다시 누르면 취소 · 12/14 j 혁희 님 요청) · A 바로 다이 (12/21)
//  글 쓰는 칸에 있거나 창이 열려 있으면 안 씀 · 한글 자판이어도 같은 자리 키
const HK_ACT = { KeyF: '.ab-fold', KeyD: '.ab-call', KeyS: '#raise-go' };
const HK_SIZE = { KeyQ: 0, KeyW: 1, KeyE: 2, KeyR: 3 };
const HK_PRE = { KeyF: 'cf', KeyD: 'cc', KeyA: 'f' };
const PRE_LATE_MS = 500; // 미리 누르려던 F 가 내 차례로 막 바뀐 뒤에 들어와도 「체크 / 폴드」로 (공짜로 볼 수 있는데 폴드되지 않게)
function typingIn(t) {
  if (!t || !t.tagName) return false;
  if (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
  return t.tagName === 'INPUT' && !/^(range|checkbox|radio|button|submit)$/i.test(t.type || '');
}
document.addEventListener('keydown', (e) => {
  if (!S.hotkeys || e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target) || $modal.children.length) return;
  if (!(e.code in HK_ACT) && !(e.code in HK_SIZE) && !(e.code in HK_PRE)) return;
  const box = document.querySelector('#g-actions .act2');
  if (!box) { // 남의 차례: 미리 고르기
    const pb = e.code in HK_PRE && document.querySelector(e.code === 'KeyA' ? '#g-actions [data-foldnow]' : `#g-actions [data-pre="${HK_PRE[e.code]}"]`); // A 는 바로 다이
    if (!pb) return;
    e.preventDefault();
    // 버튼 판이 막 바뀐 직후(0.4초)와 미리 고른 게 처리되는 중엔 안 받음 · 누름 막이는 마우스용이라 거치지 않고 바로 부른다
    if (e.repeat || pb.disabled || S.actMode !== 'wait' || (S.actGuard && performance.now() < S.actGuard.until)) return;
    pb.onclick();
    return;
  }
  const la = S.state && S.state.hand && S.state.hand.legal;
  if (e.code === 'KeyF' && la && S.turnAt && performance.now() - S.turnAt < PRE_LATE_MS) {
    e.preventDefault();
    if (e.repeat) return;
    S.turnAt = 0;
    doAct({ type: la.canCheck ? 'check' : 'fold' });
    return;
  }
  const b = e.code in HK_ACT ? box.querySelector(HK_ACT[e.code]) : box.querySelectorAll('[data-size]')[HK_SIZE[e.code]];
  if (!b) return;
  e.preventDefault();
  if (e.repeat || b.disabled) return; // 꾹 누르고 있어도 한 번만
  b.click();
});
// 휠: 버튼 줄 · 테이블 위에서 올리면 금액 ↑ 내리면 ↓ (+ − 버튼 한 번씩) · 채팅처럼 스크롤되는 곳은 그대로
let wheelAcc = 0, wheelAt = 0, wheelSnd = 0;
document.addEventListener('wheel', (e) => {
  if (!S.hotkeys || e.ctrlKey || !e.deltaY) return;
  const box = document.querySelector('#g-actions .act2');
  const t = e.target;
  if (!box || !box._step || !t || !t.closest) return;
  const zone = t.closest('#g-actions, .table-wrap');
  if (!zone || t.closest('.emote-tray')) return;
  for (let n = t; n && n !== zone; n = n.parentElement) {
    if (n.scrollHeight > n.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(n).overflowY)) return;
  }
  e.preventDefault();
  const now = performance.now();
  if (now - wheelAt > 250) wheelAcc = 0;
  wheelAt = now;
  wheelAcc += e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
  if (Math.abs(wheelAcc) < 50) return; // 마우스 한 칸(보통 100) = 한 번 · 터치패드는 조금씩 모아서
  const dir = wheelAcc < 0 ? 1 : -1;
  wheelAcc = 0;
  if (box._step(dir) && now - wheelSnd > 90) { wheelSnd = now; sound.play('tap'); }
}, { passive: false });
function setHotkeys(on) {
  S.hotkeys = !!on;
  LS.set('chandem:hotkeys', S.hotkeys);
  document.body.classList.toggle('hk-on', S.hotkeys);
}
function redrawActions() {
  const st = S.state;
  if (!st || !document.getElementById('g-actions')) return;
  S.actionSig = ''; renderActions(st); tickTimers();
}
// 설정 창(게임 안 · 홈)에 같이 쓰는 「금액 버튼 4개」 칸
function betSizesHTML() {
  return `<div class="bs-box">
    <div class="bs-head"><b>금액 버튼 4개</b><small>33% · 75% · 1/3 · 1/4 · 팟 · 올인 처럼 적어요 · 팟 = 팟 크기만큼</small></div>
    <div class="bs-row">${S.betSizes.map((v, i) => `<label class="bs-cell"><span class="bs-k"><b>${i + 1}번</b><i class="bs-key">${BS.BET_KEYS[i]}</i></span><input class="input" data-bs="${i}" value="${esc(v)}" maxlength="8" autocomplete="off" spellcheck="false" enterkeyhint="done" aria-label="${i + 1}번째 금액 버튼"></label>`).join('')}</div>
    <p class="bs-msg" data-bs-msg hidden></p>
    <button type="button" class="btn btn-outline btn-sm bs-reset" data-bs-reset>처음대로 (1/3 · 1/2 · 팟 · 올인)</button>
  </div>`;
}
function bindBetSizes(body) {
  const msg = body.querySelector('[data-bs-msg]');
  const inputs = [...body.querySelectorAll('[data-bs]')];
  const say = (t) => { if (msg) { msg.textContent = t; msg.hidden = !t; } };
  const put = (i, lab) => {
    if (S.betSizes[i] === lab) return;
    S.betSizes[i] = lab;
    LS.set('chandem:betSizes', S.betSizes);
    redrawActions();
  };
  inputs.forEach((inp) => {
    const i = Number(inp.dataset.bs);
    inp.oninput = () => { const lab = BS.betSizeLabel(inp.value); inp.classList.remove('bad'); say(''); if (lab) put(i, lab); };
    inp.onchange = () => {
      const lab = BS.betSizeLabel(inp.value);
      if (lab) { put(i, lab); inp.value = lab; return; }
      if (inp.value.trim()) say(`「${inp.value.trim()}」은 못 읽어서 ${S.betSizes[i]} 그대로 둬요 · 예: 33% · 1/3 · 팟 · 올인`);
      inp.value = S.betSizes[i];
    };
    inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } };
  });
  const rs = body.querySelector('[data-bs-reset]');
  if (rs) rs.onclick = () => {
    BS.DEFAULT_BET_SIZES.forEach((d, i) => put(i, d));
    inputs.forEach((inp, i) => { inp.value = S.betSizes[i]; });
    say(''); sound.play('tap');
  };
}

// 남은 시간 표시: 글자 + 막대 + 자리 테두리
// 토너먼트 다음 레벨까지 남은 시간
function tickLevel() {
  const now = Date.now() + (S.clockSkew || 0);
  document.querySelectorAll('[data-level-at]').forEach((el) => {
    const left = Math.max(0, Number(el.dataset.levelAt) - now);
    const m = Math.floor(left / 60000); const sec = Math.floor(left / 1000) % 60;
    el.textContent = left > 0 ? `${m}:${String(sec).padStart(2, '0')}` : '다음 판부터';
  });
}
setInterval(tickLevel, 1000);

function tickTimers() {
  const st = S.state;
  if (!st || S.view !== 'room') return;
  const h = st.hand;
  const now = Date.now() + (S.clockSkew || 0);
  if (h && !h.finished && h.deadline) {
    const left = Math.max(0, h.deadline - now);
    const sec = Math.ceil(left / 1000);
    const frac = Math.max(0, Math.min(1, left / (h.turnSeconds * 1000)));
    document.querySelectorAll('[data-deadline-text]').forEach((e) => { e.textContent = `남은 시간 ${sec}초`; });
    document.querySelectorAll('[data-deadline]').forEach((e) => { e.textContent = `차례 ${sec}초`; });
    document.querySelectorAll('[data-deadline-bar]').forEach((e) => {
      e.style.width = (frac * 100) + '%';
      e.classList.toggle('low', sec <= 5);
    });
    document.querySelectorAll('[data-ring]').forEach((e) => {
      e.style.strokeDashoffset = String(126 * (1 - frac));
      e.classList.toggle('low', sec <= 5);
    });
    const meTurn = st.me && h.toActId === st.me.id;
    if (meTurn && sec <= 5 && sec > 0 && S.lastTick !== sec) { S.lastTick = sec; sound.play('tick'); }
    // 5초 남으면 한 번 진동 (설정에서 켜 둔 경우만)
    const vkey = `${h.no}:${h.deadline}`;
    if (meTurn && sec <= 5 && sec > 0 && S.vib5 !== vkey) { S.vib5 = vkey; gws.vibrate([120, 80, 120]); }
  }
  if (st.room.nextHandAt) {
    const s2 = Math.max(0, Math.ceil((st.room.nextHandAt - now) / 1000));
    document.querySelectorAll('[data-next]').forEach((e) => { e.textContent = st.room.finalDone ? (s2 > 0 ? `🏁 ${s2}초 뒤 게임이 끝나요` : '🏁 곧 게임이 끝나요') : s2 > 0 ? `다음 판까지 ${s2}초` : '곧 다음 판을 시작해요'; });
  }
}
setInterval(tickTimers, 250);

async function openHistory(tab = S.histTab || 'hands') {
  S.histTab = tab;
  const draw = (r) => {
    const tabs = [['hands', '핸드 기록'], ['ledger', '칩 장부'], ['log', '진행 로그']];
    const head = `<div class="hist-tabs">${tabs.map(([k, t]) => `<button type="button" class="${k === tab ? 'on' : ''}" data-ht="${k}">${t}</button>`).join('')}</div>`;
    let body = '';
    if (tab === 'hands') {
      const hs = (r && r.hands) || [];
      body = hs.length ? hs.map((x) => `<div class="hh">
        <div class="hh-head"><b>#${x.no}</b>${x.bomb ? '<b class="hh-bomb">밤팟</b>' : ''}<span>${x.type === 'fold' ? '모두 폴드' : '쇼다운'} · 팟 <b>${fmt(x.pot)}</b></span><span class="muted tiny">${hhmm(x.at)}</span></div>
        <div class="hh-board">${(x.board || []).map((c) => cardHTML(c, { size: 'sm' })).join('')}${(x.rabbit || []).map((c) => cardHTML(c, { size: 'sm', cls: 'card-rabbit' })).join('')}${!(x.board || []).length && !(x.rabbit || []).length ? '<span class="muted small">바닥 카드 없이 끝남</span>' : ''}</div>
        ${x.dbl && ((x.board2 || []).length || (x.rabbit2 || []).length) ? `<div class="hh-board">${(x.board2 || []).map((c) => cardHTML(c, { size: 'sm' })).join('')}${(x.rabbit2 || []).map((c) => cardHTML(c, { size: 'sm', cls: 'card-rabbit' })).join('')}</div>` : ''}
        ${(x.hands || []).map((v) => `<div class="hh-hand ${v.won ? 'won' : ''}"><b>${esc(v.name)}</b>${v.cards.map((c) => cardHTML(c || '??', { size: 'xs' })).join('')}<span>${v.hand ? (v.hand2 ? `위 ${esc(v.hand)} / 아래 ${esc(v.hand2)}` : esc(v.hand)) : v.self ? '보여 줌' : ''}${v.won ? ' 🏆' : ''}</span></div>`).join('')}
        ${x.bounty ? `<div class="hh-b27">🎯 27 바운티 · ${esc(x.bounty.name)} +${fmt(x.bounty.total)} <span class="muted">(아래 손익에 들어 있어요)</span></div>` : ''}
        <div class="hh-deltas">${(x.deltas || []).filter((d) => d.d).map((d) => `<span class="${d.d > 0 ? 'plus' : 'minus'}">${esc(d.name)} ${signed(d.d)}</span>`).join('')}</div>
        <details><summary>진행 보기</summary><ol>${(x.lines || []).map((t) => `<li>${esc(t)}</li>`).join('')}</ol></details></div>`).join('') : '<p class="muted">아직 끝난 판이 없어요</p>';
    } else if (tab === 'ledger') {
      const L = ((r && r.ledger) || []).slice().sort((a, b) => (b.stack - b.buyIn) - (a.stack - a.buyIn));
      body = L.length ? `<table class="ledger"><thead><tr><th>이름</th><th>바이인</th><th>지금 칩</th><th>손익</th><th>판(참여율)</th></tr></thead><tbody>${L.map((p) => {
        const net = p.buyIn ? p.stack - p.buyIn : 0;
        return `<tr class="${p.left ? 'row-left' : ''}"><td>${esc(p.name)}${p.ms != null ? ` <small class="muted">⏱ ${left(p.ms)}</small>` : ''}${p.isBot ? ' <small class="muted">상주</small>' : ''}${p.leaving || p.left ? ' <small class="tag-left">나감</small>' : ''}${p.rebuys ? ` <small class="muted">리바인 ${p.rebuys}</small>` : ''}${p.addon ? ` <small class="muted">추가 ${fmt(p.addon)}</small>` : ''}${p.pending ? ` <small class="muted">+${fmt(p.pending)} 대기</small>` : ''}</td><td>${fmt(p.buyIn)}</td><td>${fmt(p.stack)}</td><td class="${net > 0 ? 'plus' : net < 0 ? 'minus' : ''}">${p.buyIn ? signed(net) : '-'}</td><td>${p.rs ? `${p.rs.hands}${p.rs.hands ? ` (${Math.round((p.rs.vpip / p.rs.hands) * 100)}%)` : ''}` : '0'}</td></tr>`;
      }).join('')}</tbody></table><p class="muted tiny">⏱ 방에 들어와 있은 시간 (나간 사람은 나갈 때까지) · 참여율: 카드를 받고 스스로 칩을 넣은(콜·레이즈) 판의 비율 · 나간 사람은 나갈 때 칩으로 계산해요 · 게임을 끝내면 친구 순위에 들어가요</p>` : '<p class="muted">아직 기록이 없어요</p>';
    } else {
      const feed = (S.state.feed || []).slice().reverse();
      body = `<ol class="log">${feed.map((e) => `<li class="log-${e.type}">${e.hand ? `<span class="muted tiny">#${e.hand}</span> ` : ''}${esc(e.text)}</li>`).join('') || '<li class="muted">아직 기록이 없어요</li>'}</ol>`;
    }
    return head + `<div class="hist-body">${body}</div>`;
  };
  const bind = (root, r) => root.querySelectorAll('[data-ht]').forEach((b) => { b.onclick = () => { tab = S.histTab = b.dataset.ht; root.innerHTML = draw(r); bind(root, r); }; });
  openModal('기록', '<p class="muted">불러오는 중…</p>', null, { wide: true });
  const r = await emit('room:history');
  const body = document.querySelector('#modal-root .modal-body');
  if (!body) return;
  body.innerHTML = draw(r.ok ? r : null);
  bind(body, r.ok ? r : null);
}

function openLogModal() {
  const feed = (S.state.feed || []).slice().reverse();
  openModal('베팅 내역', `<ol class="log">${feed.map((e) => `<li class="log-${e.type}">${e.hand ? `<span class="muted tiny">#${e.hand}</span> ` : ''}${esc(e.text)}</li>`).join('') || '<li class="muted">아직 기록이 없어요</li>'}</ol>`);
}

/** 방장: 게임 중 블라인드(섯다는 판돈) 올리기 제안 → 자리에 앉은 사람 모두 동의하면 다음 판부터 */
function openBombModal(st) {
  const b = st.room.bomb; const s = st.room.settings;
  if (!b) return;
  openModal('밤팟 한 판', `
    <div class="stack">
      <p class="muted keep">다음 판에 모두 <b>${fmt(b.amount)}</b>씩 내고, 첫 베팅 없이 바로 바닥 세 장을 펼쳐요. 그다음은 평소처럼 베팅해요.</p>
      ${s.dbl ? '<button class="btn btn-gold" data-bomb="2">다음 판 밤팟</button>'
    : `<div class="menu-quick"><button class="btn btn-gold" data-bomb="1">바닥 한 줄</button><button class="btn btn-gold" data-bomb="2">바닥 두 줄</button></div>
      <p class="muted small keep">두 줄이면 위쪽 승자와 아래쪽 승자가 반씩 가져가요.</p>`}
    </div>`, (body) => {
    body.querySelectorAll('[data-bomb]').forEach((el) => { el.onclick = async () => {
      const r = await emit('host:bomb', { on: true, boards: Number(el.dataset.bomb) });
      if (r && r.ok !== false) { closeModal(); toast('다음 판은 밤팟이에요', 'ok'); }
    }; });
  });
}

function openBlindsModal(st) {
  const s = st.room.settings;
  const sd = gameOf(st) === 'seotda';
  const opts = [2, 3, 5].map((k) => [s.sb * k, s.bb * k, `${k}배`]);
  openModal(sd ? '판돈 올리기' : '블라인드 올리기', `
    <div class="stack">
      <p class="muted">지금 ${sd ? `판돈 <b>${fmt(s.bb)}</b>` : `블라인드 <b>${fmt(s.sb)}/${fmt(s.bb)}</b>`} · 자리에 앉은 사람이 <b>모두 동의</b>하면 다음 판부터 바뀌어요 (1분 안에 동의 안 하면 그대로)</p>
      <div class="menu-quick">${opts.map(([a, b, t]) => `<button class="btn btn-outline" data-bl="${a},${b}">${t} · ${sd ? fmt(b) : `${fmt(a)}/${fmt(b)}`}</button>`).join('')}</div>
      <div class="list-row">
        ${sd ? '' : `<label class="field"><span>스몰</span><input class="input" type="number" inputmode="numeric" min="1" id="bl-sb" value="${s.sb * 2}"></label>`}
        <label class="field"><span>${sd ? '판돈' : '빅'}</span><input class="input" type="number" inputmode="numeric" min="1" id="bl-bb" value="${s.bb * 2}"></label>
      </div>
      <button class="btn btn-gold" id="bl-go">이 금액으로 투표 올리기</button>
    </div>`, (body) => {
    const send = async (sb, bb) => {
      if (sd) sb = Math.max(1, Math.floor(bb / 2));
      const r = await emit('host:blinds', { sb, bb });
      if (r && r.ok !== false) { closeModal(); toast('투표를 올렸어요 · 모두 동의하면 다음 판부터 바뀌어요', 'ok'); }
    };
    body.querySelectorAll('[data-bl]').forEach((b) => { b.onclick = () => { const [a, c] = b.dataset.bl.split(',').map(Number); send(a, c); }; });
    body.querySelector('#bl-go').onclick = () => {
      const bb = Number(body.querySelector('#bl-bb').value);
      const sbEl = body.querySelector('#bl-sb');
      send(sbEl ? Number(sbEl.value) : 0, bb);
    };
  });
}

// 메뉴: 포커 앱처럼 묶음별 큰 아이콘 버튼 (내 칩 · 게임 · 방장 · 화면) + 참가자 · 초대 · 방 설정은 접어 두기
function openMenuModal() {
  const st = S.state;
  const me = st.me;
  const isHost = me && me.isHost;
  const inHand = st.hand && !st.hand.finished && st.players.some((p) => p.id === me.id && p.cards);
  const others = st.players.filter((p) => p.id !== me.id);
  const g = gameOf(st);
  const playing = st.room.phase === 'playing';
  const cashGame = playing && !st.room.tournament && g !== 'omok';
  const s = st.room.settings;
  const tile = (m, icon, label, sub = '', cls = '') => `<button type="button" class="mtile ${cls}" data-m="${m}">${TI[icon] || ''}<b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</button>`;
  const mine = [];
  if (me.role === 'player' && cashGame) {
    if (me.canAddon) mine.push(tile('addon', 'plus', '칩 추가', `리바인 ${s.rebuyMax - me.rebuys}번 남음`, 'gold'));
    else if (me.pendingAdd) mine.push(tile('addon', 'plus', '칩 추가', `대기 +${fmt(me.pendingAdd)}`));
    if (me.canRebuy) mine.push(tile('rebuy', 'chip', '리바인', `남은 ${s.rebuyMax - me.rebuys}번`, 'gold'));
    mine.push(tile('seat', 'seat', '자리 옮기기'));
  }
  if (me.role === 'player') mine.push(tile(me.sittingOut ? 'sitin' : 'sitout', me.sittingOut ? 'play' : 'pause', me.sittingOut ? '자리로 돌아가기' : '자리 비우기'));
  if (!inHand && !me.masterPeek) mine.push(tile('role', 'eye', me.role === 'player' ? '관전으로' : '참가자로 앉기'));
  const game = [g === 'holdem' ? `<button type="button" class="mtile gold" data-m="look">${IC('bag')}<b>꾸미기</b></button>` : '', tile('chart', 'cards', '족보표'), tile('hist', 'list', '기록 · 장부'), g === 'holdem' ? `<button type="button" class="mtile" data-learn="gloss">${TI.book}<b>용어집</b></button>` : '', tile('share', 'link', '친구 초대')];
  const host = [];
  if (isHost) {
    if (!st.room.tournament && g !== 'omok') host.push(tile('settings', 'gear', playing ? '설정 바꾸기' : '방 설정', playing ? '리바인·칩 추가·시간' : ''));
    if (hostHeirs(st).length) host.push(tile('pass', 'crown', '방장 넘기기', '나가지 않고 미리')); // 12/14 c
    if (st.players.some((p) => !p.leaving && p.id !== me.id)) host.push(tile('kick', 'door', '내보내기', st.players.some((p) => !p.isBot && !p.connected && p.id !== me.id) ? '연결 끊긴 사람 있음' : '잘못 들어온 사람', st.players.some((p) => !p.isBot && !p.connected && p.id !== me.id) ? 'warn' : ''));
    if (cashGame && !st.room.blindVote) host.push(tile('blinds', 'up', g === 'seotda' ? '판돈 올리기' : '블라인드 올리기', '모두 동의하면'));
    if (st.room.bomb) host.push(st.room.bomb.next ? tile('bombOff', 'flag', '밤팟 취소', '다음 판 밤팟') : tile('bomb', 'flag', '밤팟 한 판', `다음 판에 모두 ${fmt(st.room.bomb.amount)}씩`, 'gold'));
    if (canFinish(st)) {
      if (st.room.finalLeft) { host.push(tile('finish', 'flag', '끝내기 바꾸기', `남은 ${st.room.finalLeft}판`, 'gold')); host.push(tile('end', 'flag', '지금 끝내기', '대기실로', 'warn')); host.push(tile('finishCancel', 'play', '끝내기 취소')); }
      else host.push(tile('finish', 'flag', '게임 끝내기', '몇 판 더 할지 고르기'));
    } else if (playing || st.room.tournament) host.push(tile('end', 'flag', st.room.tournament ? '대기실로' : '게임 끝내기', cashGame ? '대기실로' : ''));
  }
  const view = [
    isStandalone() && IS_IOS ? '' : tile('fullscreen', fsEl() ? 'unfull' : 'full', fsEl() ? '전체 화면 끄기' : '전체 화면'),
    g === 'holdem' ? tile('orient', 'rotate', IS_PC ? '가로 · 세로' : '화면 방향') : '',
    IS_PC ? '' : tile('portlock', 'lock', S.portLock ? '세로 고정 끄기' : '세로 고정', IS_IOS ? '하는 법' : S.portLock ? '지금 켜 둠' : '흔들림 막기', S.portLock ? 'gold' : ''),
    tile('sound', 'setgear', '설정', '소리 · 화면'),
    tile('emote', 'smile', S.emoteOff ? '표정 켜기' : '표정 끄기', S.emoteOff ? '지금 꺼 둠' : '남의 표정 안 보기'),
    g === 'holdem' && oddsRoom(st) && !oddsForced(st) ? tile('odds', 'pct', S.oddsOff ? '추천 켜기' : '추천 끄기', S.oddsOff ? '지금 꺼 둠' : '확률 · 추천 · 표') : '',
    g === 'holdem' && oddsOn(st) ? tile('pfchart', 'cards', '시작 패 표', '자리 · 칩별') : '',
    g === 'holdem' && me.lens ? tile('lens', 'eye', me.lens.t, me.lens.s, me.lens.on ? 'gold' : '') : '',
    g === 'holdem' ? tile('bb', 'chip', S.bbView ? '칩으로 보기' : 'BB로 보기', S.bbView ? '지금 BB로 보는 중' : '빅블라인드 몇 배로') : '',
    tile('color', 'palette', '카드가 검게 보여요'),
    isStandalone() || IS_PC ? '' : tile('install', 'phone', '앱 설치', '전체 화면으로'),
    S.muted.size ? tile('unmute', 'chat', '음소거 풀기', `${S.muted.size}명 모두 다시`) : '',
  ];
  // 12/29 사장님: 다 펼쳐져 있으면 정신없음 → 제목만 보이고 누른 칸만 열림 (하나 열면 다른 건 닫힘)
  const sec = (title, icon, hint, items) => (items.filter(Boolean).length ? `<details class="mfold mtab" name="mtab"><summary>${TI[icon] || ''}<b>${title}</b><small>${hint}</small></summary><div class="mgrid">${items.join('')}</div></details>` : '');
  const lost = isHost && st.players.some((p) => !p.isBot && !p.connected && p.id !== me.id);
  openModal('메뉴', `
    <div class="menu2">
      <button class="btn btn-outline danger mleave${exitReserved(st) ? ' on' : ''}" data-m="leave">${TI.door} ${exitReserved(st) ? '나가기 예약됨 · 바꾸기' : '방 나가기'}</button>
      ${isHost && st.pending && st.pending.length ? `<section class="attention"><h3 class="sub-title">참가 요청</h3>
        ${st.pending.map((p) => `<div class="list-row"><b>${esc(p.name)}</b><div class="spacer"></div>
          <button class="btn btn-sm btn-gold" data-approve="${p.id}">수락</button><button class="btn btn-sm btn-outline" data-reject="${p.id}">거절</button></div>`).join('')}</section>` : ''}
      ${me.role === 'player' && playing && !st.room.tournament ? `<div class="mme">${avatarHTML(st.players.find((p) => p.id === me.id) || me, 'avatar-sm')}<div class="grow"><b>${esc(me.name)}</b><small>칩 <b>${fmt(me.stack)}</b> · 바이인 ${fmt(me.buyIn || 0)}${me.buyIn ? ` · <span class="${me.stack - me.buyIn >= 0 ? 'plus' : 'minus'}">${signed(me.stack - me.buyIn)}</span>` : ''}</small></div></div>` : ''}
      ${sec('내 자리', 'seat', me.canRebuy ? '<i class="mdot">리바인 가능</i>' : me.canAddon ? '<i class="mdot">칩 추가 가능</i>' : '자리 · 관전', mine)}
      ${sec('방장', 'crown', lost ? '<i class="mdot">연결 끊긴 사람</i>' : '방 설정 · 내보내기', host)}
      ${sec('게임', 'cards', '족보 · 기록 · 용어', game)}
      ${sec('화면', 'full', '설정 · 표정 · 확률', view)}
      <details class="mfold" name="mtab"><summary>참가자 ${st.players.filter((p) => !p.leaving).length}명</summary><div class="plist">${[st.players.find((p) => p.id === me.id), ...others].filter(Boolean).map((p) => playerRowHTML(p, st, isHost)).join('')}</div></details>
      <details class="mfold" name="mtab"><summary>친구 초대 · QR</summary>${inviteHTML(st.room.code)}</details>
      <details class="mfold" name="mtab"><summary>방 설정 보기</summary>${settingsSummaryHTML(s)}</details>
      ${P.roomMasterHTML()}
    </div>`, (body) => {
    bindInvite(body, st.room.code);
    P.bindRoomMaster(body, st.room.code);
    bindPlayerMenus(body);
    body.querySelectorAll('[data-approve]').forEach((b) => { b.onclick = async () => { await emit('host:approve', { id: b.dataset.approve, ok: true }); closeModal(); }; });
    body.querySelectorAll('[data-reject]').forEach((b) => { b.onclick = async () => { await emit('host:approve', { id: b.dataset.reject, ok: false }); closeModal(); }; });
    body.querySelectorAll('[data-m]').forEach((b) => {
      b.onclick = async () => {
        const m = b.dataset.m;
        if (m === 'look') { closeModal(); openLook(); return; }
        if (m === 'chart') { closeModal(); document.getElementById('chart-btn') ? document.getElementById('chart-btn').click() : openModal('족보표', handChartHTML(), null, { wide: true }); return; }
        if (m === 'hist') { openHistory(); return; }
        if (m === 'settings') { openSettingsModal(); return; }
        if (m === 'kick') { openKickModal(); return; }
        if (m === 'pass') { openHostPassModal(); return; }
        if (m === 'addon') { if (me.canAddon) openAddonModal(S.state); else toast(me.pendingAdd || me.pendingRebuy ? `${me.pendingAdd ? '칩 추가' : '리바인'} +${fmt(me.pendingAdd || me.pendingRebuy)} 대기 중 · 다음 판부터 들어가요` : '지금은 칩을 추가할 수 없어요', 'info'); return; }
        if (m === 'rebuy') { closeModal(); if (rebuyPickable(S.state)) openRebuyPick(S.state); else doRebuy(); return; }
        if (m === 'fullscreen') { closeModal(); toggleFullscreen(); return; }
        if (m === 'orient') { closeModal(); toggleOrient(); return; }
        if (m === 'portlock') { closeModal(); setPortLock(!S.portLock); return; }
        if (m === 'install') { openInstallGuide(); return; }
        if (m === 'share') { closeModal(); shareTop(); return; }
        if (m === 'sound') { openSoundModal(); return; }
        if (m === 'color') { openColorHelp(); return; }
        if (m === 'emote') { setEmoteOff(!S.emoteOff); toast(S.emoteOff ? '표정을 껐어요 · 다른 사람 표정이 안 보이고 소리도 안 나요' : '표정을 다시 켰어요', 'ok'); }
        if (m === 'bb') toggleBBView();
        if (m === 'lens') { const r = await emit('game:lens', { on: !me.lens.on }); if (r && r.ok && r.msg) toast(r.msg, 'ok'); }
        if (m === 'pfchart') { closeModal(); openStartChart(); return; }
        if (m === 'odds') { setOddsOff(!S.oddsOff); toast(S.oddsOff ? '확률 · 추천을 껐어요 · 메뉴에서 다시 켤 수 있어요' : '확률 · 추천을 보여 줘요', 'ok'); }
        if (m === 'unmute') { S.muted.clear(); LS.set('chandem:muted', []); syncChatMini(); syncHush(); toast('음소거한 사람을 모두 풀었어요', 'ok'); }
        if (m === 'sitin') await emit('game:sitin');
        if (m === 'sitout') await emit('game:sitout');
        if (m === 'role') { if (me.role === 'spectator') { closeModal(); const r = await emit('lobby:role', { spectator: false }); if (r && r.ok && r.blind) toast(BLIND_BACK, 'ok'); return; } await emit('lobby:role', { spectator: true }); }
        if (m === 'end') { if (!confirm('게임을 끝내고 대기실로 돌아갈까요?')) return; const r = await emit('host:end'); if (r && r.scheduled) toast('이번 판이 끝나면 게임을 끝낼게요', 'info'); }
        if (m === 'leave') { await leaveRoom(); return; }
        if (m === 'blinds') { openBlindsModal(st); return; }
        if (m === 'bomb') { openBombModal(st); return; }
        if (m === 'bombOff') { const r = await emit('host:bomb', { on: false }); if (r && r.ok !== false) toast('다음 판 밤팟을 취소했어요', 'info'); }
        if (m === 'finish') { openFinishModal(); return; }
        if (m === 'finishCancel') await emit('host:finishCancel');
        if (m === 'seat') {
          const mine = st.players.find((p) => p.id === me.id);
          openModal('자리 옮기기', `${seatMapHTML(st)}<p class="muted small center">빈자리를 누르면 그 자리로 옮겨요 · 지금 판에 참여 중이면 <b>다음 판부터</b> 옮겨져요${gameOf(st) === 'holdem' && st.room.phase === 'playing' && !st.room.tournament ? ' · 게임 중에 옮기면 옮긴 판에 <b>빅 블라인드만큼</b> 내요 (빅 블라인드 자리면 따로 안 내요)' : ''}${mine && mine.nextSeat != null ? ` · 지금 <b>${mine.nextSeat + 1}번</b>으로 옮길 예정` : ''}</p>`, null, { wide: true });
          return;
        }
        closeModal();
      };
    });
  }, { wide: true });
}

// ── 연출: 올인 배너, 리버 쪼기, 승리 폭죽 ─────────────────
S.fx = {};
function runEffects(st) {
  const h = st.hand;
  if (!h) return;
  const k = h.no;
  const app = document.getElementById('app');
  const once = (name) => { const key = `${k}:${name}`; if (S.fx[key]) return false; S.fx[key] = 1; return !S.quiet; };
  if (S.quiet) app.classList.remove('tension');
  if (h.reveal) {
    if (h.reveal.allin && once('allin')) {
      if (gameOf(st) === 'holdem') { const pill = document.createElement('div'); pill.className = 'fx-showdown-pill'; pill.textContent = '올인 승부 · 카드 공개'; centerFx(pill); fxLayer().appendChild(pill); setTimeout(() => pill.remove(), 2600); }
      else banner('올인 승부!', '', 'allin');
      sound.play(gameOf(st) === 'holdem' ? 'allinTension' : 'drumroll');
      if (sound.isUnlocked()) gws.vibrate([40, 40, 40]);
    }
    if (!h.reveal.allin && h.reveal.shown > 0 && once(`shown${h.reveal.shown}`)) sound.play('reveal');
    if (h.reveal.squeeze && once('squeeze')) {
      sound.play('heartbeat');
      app.classList.add('tension');
    }
    if (h.board.length === 5 && S.runoutHand === k && S.runoutFrom < 5 && once('river')) {
      setTimeout(() => sound.play('impact'), 700);
      app.classList.remove('tension');
    }
  }
  announceHands(st, once);
  if (h.result && once('win')) {
    app.classList.remove('tension');
    celebrate(st);
  }
  if (h.bomb && !h.result && once('bomb')) {
    banner('밤팟!', `<span class="fx-hand">모두 ${fmt(h.bomb)}씩 · 바로 ${h.phase === 'discard' ? '한 장 버리고 플랍' : '플랍'}</span>`, 'win', 1700).classList.add('fx-b27');
    sound.play('coins');
  }
  // 27 바운티: 쇼다운이면 승리 배너가 지나간 뒤, 모두 폴드였으면 두 장을 보여 준 순간
  if (h.result && h.result.bounty && once('b27')) {
    const b = h.result.bounty; const meId = st.me && st.me.id;
    setTimeout(() => {
      if (!S.state || !S.state.hand || S.state.hand.no !== k) return;
      const mine = b.id === meId; const paid = b.paid[meId] || 0;
      const el = banner('27 바운티!', `<span class="fx-hand">${mine ? '2·7로 이겨서 받았어요' : `${esc(b.name)}님이 2·7로 이겼어요`}</span><b class="fx-amt">+0</b>${paid ? `<span class="fx-hand b27-paid">나는 −${amtOf(st, paid)}</span>` : ''}`, mine ? 'mywin' : 'win', 2200);
      el.classList.add('fx-b27');
      countUp(el.querySelector('.fx-amt'), b.total, 900, (n) => amtOf(st, n));
      sound.play('coins');
      if (paid && sound.isUnlocked()) gws.vibrate([30, 40, 30]);
    }, h.result.type === 'showdown' ? 2000 : 500);
  }
  for (const key of Object.keys(S.fx)) if (Number(key.split(':')[0]) < k - 2) delete S.fx[key];
}

// 누가 올인하면 화면에 '올~인!' 도장이 쾅
function allinStamp(id) {
  if (S.state && gameOf(S.state) === 'holdem') { allinBadge(id); return; }
  const p = S.state && S.state.players.find((x) => x.id === id);
  const el = document.createElement('div');
  el.className = 'fx-stamp';
  el.innerHTML = `<div class="fx-stamp-main">ALL-IN!</div><div class="fx-stamp-sub">${p ? esc(p.name) + ' 올~인!' : '올~인!'}</div>`;
  centerFx(el);
  fxLayer().appendChild(el);
  sound.play('stamp');
  quake();
  const seat = document.querySelector(`.seat[data-id="${id}"]`);
  if (seat) { seat.classList.add('seat-allin-fx'); setTimeout(() => seat.classList.remove('seat-allin-fx'), 2200); }
  if (sound.isUnlocked()) gws.vibrate([100, 50, 100]);
  setTimeout(() => el.remove(), 1900);
}

// 홀덤 올인: 그 사람 자리 옆에 작고 묵직한 'ALL IN' 판이 찍힌다 (흔들림·화면 가득 연출 없음)
function allinBadge(id) {
  const seat = document.querySelector(`.seat[data-id="${id}"] .seat-av`) || (S.state && S.state.me && S.state.me.id === id ? document.querySelector('.seat-me .seat-av') : null);
  if (!seat) return;
  const at = centerOf(seat);
  const el = document.createElement('div');
  el.className = 'fx-allin2';
  el.innerHTML = '<b>ALL IN</b>';
  el.style.left = at.x + 'px';
  el.style.top = (at.y - 34) + 'px';
  fxLayer().appendChild(el); // 소리는 기록 소리(allinPush) 하나만
  if (sound.isUnlocked()) gws.vibrate(60);
  setTimeout(() => el.remove(), 1700);
}

function quake() {
  const g = document.querySelector('.game');
  if (!g || gws.reduceMotion()) return;
  g.classList.remove('quake'); void g.offsetWidth; g.classList.add('quake');
  setTimeout(() => g.classList.remove('quake'), 700);
}

// 쇼다운: 공개된 패마다 족보를 음성으로. 플러시 이상은 특별 연출
const HAND_TIERS = ['하이카드', '원페어', '투페어', '트리플', '스트레이트', '플러시', '풀하우스', '포카드', '스트레이트 플러시', '로열 스트레이트 플러시'];
const BIG_EN = { 3: 'TRIPLE', 4: 'STRAIGHT', 5: 'FLUSH', 6: 'FULL HOUSE', 7: 'FOUR OF A KIND', 8: 'STRAIGHT FLUSH', 9: 'ROYAL FLUSH' };
const BIG_MIN = 3; // 투페어보다 높은 족보부터 큰 연출
function handTier(cards, board) {
  const sc = bestHand(cards.concat(board)).score;
  return sc.category === 8 && sc.tiebreak[0] === 14 ? 9 : sc.category;
}
const SD_BIG = { '38광땡': 9, '18광땡': 8, '13광땡': 8, '장땡': 7 };
function announceSeotda(st, once) {
  const h = st.hand;
  if (!h || !h.reveal) return;
  const shown = st.players.filter((p) => p.cards && p.cards.length >= 2 && p.cards[0] !== '??' && !p.lens && ['inhand', 'allin'].includes(p.status));
  for (const p of shown) {
    if (!once('ann:' + p.id)) continue;
    const bp = bestPairSeotda(p.cards);
    const r = rankSeotda(bp[0], bp[1]);
    const big = r.tier === 'gwang' || r.tier === 'ddaeng';
    const at = Math.max(Date.now() + 250, S.annAt || 0);
    S.annAt = at + (big ? 2400 : 1000);
    setTimeout(() => {
      handTag(p.id, r.name, big ? 6 : 0);
      if (big) bigHand(SD_BIG[r.name] || 6, p, { en: r.tier === 'gwang' ? 'GWANG-DDAENG' : 'DDAENG', ko: r.name });
      sound.say(r.name);
    }, at - Date.now());
  }
}
function announceHands(st, once) {
  const h = st.hand;
  if (h && h.game === 'seotda') { announceSeotda(st, once); return; }
  if (!h || h.board.length < 5) return;
  const r = h.result && h.result.type === 'showdown' ? h.result : null;
  if (!h.reveal && !r) return;
  const contest = st.players.filter((p) => p.cards && (h.dbl ? p.cards.length >= 2 : p.cards.length === 2) && ['inhand', 'allin'].includes(p.status));
  const shown = contest.filter((p) => p.cards[0] !== '??' && !p.lens);
  // 공개될 때마다: 족보 이름표 + 목소리. 큰 족보(스트레이트 이상) 영상은 이긴 사람만 (아래)
  if (h.reveal) for (const p of shown) {
    if (!once('ann:' + p.id)) continue;
    if (h.dbl) { const a = handTier(p.cards, h.board); const b = handTier(p.cards, h.board2); setTimeout(() => handTag(p.id, `${HAND_TIERS[a]} / ${HAND_TIERS[b]}`, Math.max(a, b)), 250); continue; }
    const tier = handTier(p.cards, h.board);
    const at = Math.max(Date.now() + 250, S.annAt || 0);
    S.annAt = at + 1000;
    setTimeout(() => {
      handTag(p.id, HAND_TIERS[tier], tier);
      if (tier < 4) sound.play('v_h' + tier, 1, voiceOf(p.id));
    }, at - Date.now());
  }
  // 이긴 사람: 모두 공개됐으면 패를 비교해서 바로, 아니면(덮은 사람이 있으면) 결과가 왔을 때
  if (h.dbl && !r) return; // 두 보드는 결과가 온 뒤에
  if (!shown.length || !(r || shown.length === contest.length) || !once('annwin')) return;
  let winners;
  if (r) winners = shown.filter((p) => r.winners.includes(p.id));
  else {
    const sc = new Map(shown.map((p) => [p.id, bestHand(p.cards.concat(h.board)).score]));
    const best = shown.reduce((a, p) => (cmpScore(sc.get(p.id), sc.get(a.id)) > 0 ? p : a), shown[0]);
    winners = shown.filter((p) => cmpScore(sc.get(p.id), sc.get(best.id)) === 0);
  }
  if (!winners.length) return;
  let tier = handTier(winners[0].cards, h.board);
  if (h.dbl && r.sides) { // 이긴 쪽(위 · 아래) 중 가장 큰 족보
    const won = winners.map((p) => ({ p, t: Math.max(r.sides[0].includes(p.id) ? handTier(p.cards, h.board) : 0, r.sides[1].includes(p.id) ? handTier(p.cards, h.board2) : 0) })).sort((a, b) => b.t - a.t);
    tier = won[0].t; winners = won.filter((x) => x.t === tier).map((x) => x.p);
  }
  if (tier < 4) return;
  const at = Math.max(Date.now() + 250, S.annAt || 0);
  S.annAt = at + (tier < 8 ? HV_LITE_MS : HV_MS[Math.min(9, tier)]) - 400;
  setTimeout(() => bigHandVideo(tier, { name: winners.map((p) => p.name).join(', '), voice: voiceOf(winners[0].id) }), at - Date.now());
}
function cmpScore(a, b) {
  if (a.category !== b.category) return a.category - b.category;
  for (let i = 0; i < Math.max(a.tiebreak.length, b.tiebreak.length); i++) {
    const d = (a.tiebreak[i] || 0) - (b.tiebreak[i] || 0);
    if (d) return d;
  }
  return 0;
}
function handTag(id, text, tier) {
  const handNo = S.state && S.state.hand ? S.state.hand.no : 0;
  const seatEl = document.querySelector(`.seat[data-id="${id}"]`);
  if (seatEl) {
    S.seatHands = S.seatHands || {};
    for (const k of Object.keys(S.seatHands)) if (!k.startsWith(handNo + ':')) delete S.seatHands[k];
    S.seatHands[handNo + ':' + id] = { text, big: tier >= 5 };
    const tagsEl = seatEl.querySelector('.seat-tags');
    if (tagsEl && !tagsEl.querySelector('.tag-hand')) tagsEl.insertAdjacentHTML('afterbegin', `<span class="tag tag-hand tag-hand-in ${tier >= 5 ? 'tag-hand-big' : ''}">${esc(text)}</span>`);
    return;
  }
  const seat = S.state && S.state.me && S.state.me.id === id ? document.querySelector('.me-cards') : null;
  if (!seat) return;
  const at = centerOf(seat);
  const el = document.createElement('div');
  el.className = `fx-handtag ${tier >= 5 ? 'fx-handtag-big' : ''}`;
  el.textContent = text;
  el.style.left = at.x + 'px';
  el.style.top = at.y + 'px';
  fxLayer().appendChild(el);
  setTimeout(() => el.remove(), 2800);
}
function bigHand(tier, p, custom = null) {
  // 족보가 셀수록 더 크게·오래: 트리플/스트레이트 1.4초 · 플러시/풀하우스 1.8초 · 포카드 이상 2.3초 (우주 폭발)
  const ms = tier >= 7 ? 2300 : tier >= 5 ? 1800 : 1400;
  const burst = holdemFxArt(tier);
  const el = document.createElement('div');
  el.className = `fx-bighand fx-tier${tier} ${tier >= 7 ? 'fx-big-max' : tier >= 5 ? 'fx-big-mid' : 'fx-big-low'}`;
  el.innerHTML = `${burst ? `<img class="fx-big-burst" src="${burst}" alt=""><img class="fx-big-burst fx-big-burst2" src="${burst}" alt="">` : ''}<div class="fx-big-rays"></div><div class="fx-big-en">${custom ? custom.en : BIG_EN[tier]}</div><div class="fx-big-ko">${esc(custom ? custom.ko : HAND_TIERS[tier])}!</div><div class="fx-big-who">${esc(p.name)}</div>`;
  fitFx(el);
  fxLayer().appendChild(el);
  sound.play('boom');
  if (!custom) setTimeout(() => sound.play('v_h' + tier, 1.3), 380);
  // 터지는 순간: 충격파 고리 3겹 + 카드 무늬·불꽃이 사방으로
  const fa = fxArea(); const c = { x: fa.cx, y: fa.top + fa.height * 0.45 };
  setTimeout(() => { shockwave(c, tier); sparkBurst(c, tier >= 7 ? 45 : 30, tier); }, 280);
  if (tier >= 8) setTimeout(() => { moneyRain(60); quake(); }, 450);
  if (sound.isUnlocked()) gws.vibrate(tier >= 7 ? [80, 40, 200, 60, 300] : [60, 40, 200]);
  setTimeout(() => el.classList.add('out'), ms - 500);
  setTimeout(() => el.remove(), ms);
}
// 홀덤 큰 족보 (스트레이트 이상): AI(Gemini Veo)로 만든 영상을 화면에 겹쳐 틀고, 금빛 족보 글씨를 띄운다
// 영상은 검은 배경이라 '스크린' 섞기로 검은 부분이 투명해진다. 족보가 셀수록 더 화려한 영상.
// 영상 원래 길이는 4~5초인데 길다는 의견 → 1.6배속으로 틀어 2.5~3초. 화면을 누르면 바로 끝난다
const HV_RATE = 1.6;
const HV_LITE_MS = 1600; // 스트레이트~포카드: 영상 없이 족보 글씨만 1.6초 ('정신없다'는 의견)
const HV_MS = Object.fromEntries(Object.entries({ 4: 4000, 5: 4500, 6: 4800, 7: 4600, 8: 5000, 9: 5000 }).map(([k, v]) => [k, Math.round(v / HV_RATE)]));
const FX_VID = { 4: 'straight', 5: 'flush', 6: 'fullhouse', 7: 'quads', 8: 'sf', 9: 'royal' };
function bigHandVideo(tier, p) {
  const key = FX_VID[Math.min(9, tier)];
  const lite = tier < 8;
  const ms = lite ? HV_LITE_MS : HV_MS[Math.min(9, tier)];
  const el = document.createElement('div');
  el.className = `fx-hv fx-hv${tier}${lite ? ' lite' : ''}`;
  el.innerHTML = `<img class="fx-hv-title" src="/img/holdem/fx/title_${key}.webp?v=1" alt="${esc(HAND_TIERS[tier])}">
    <div class="fx-hv-who">${esc(p.name)}</div>`;
  const t = el.querySelector('.fx-hv-title');
  t.onerror = () => { t.replaceWith(Object.assign(document.createElement('div'), { className: 'fx-hv-title-txt', textContent: HAND_TIERS[tier] })); };
  // 영상은 페이지에 바로 붙여야 '스크린' 섞기가 테이블과 섞인다 (연출 층 안에 넣으면 검은 화면이 됨)
  let parts = [el];
  if (lite) { fitFx(el); document.body.append(el); sound.play('v_h' + tier, 1.2, p.voice); }
  else {
    const dim = Object.assign(document.createElement('div'), { className: 'fx-hv-dim' });
    const vw = blendVideo(`/img/holdem/fx/${key}.mp4?v=1`, 'fx-hv-vid', HV_RATE);
    fitFx(dim, vw, el);
    document.body.append(dim, vw, el);
    parts = [dim, vw, el];
    sound.play('fx_' + key);
    setTimeout(() => sound.play('v_h' + tier, 1.2, p.voice), 500);
  }
  if (sound.isUnlocked()) gws.vibrate(tier >= 7 ? [60, 40, 160] : [50]);
  let done = false;
  const end = (fade) => {
    if (done) return; done = true;
    document.removeEventListener('pointerdown', skip, true);
    parts.forEach((x) => x.classList.add('out'));
    setTimeout(() => parts.forEach((x) => x.remove()), fade);
  };
  const skip = () => end(250);
  setTimeout(() => document.addEventListener('pointerdown', skip, true), 400);
  setTimeout(() => end(500), ms - 500);
}
// 검은 배경 영상을 화면에 '스크린'으로 섞어 붙이기 (검은 곳은 투명해짐). 감싼 칸 자체가 섞이도록 body 바로 아래에 둔다
// 연출 영상 미리 받아 두기 (첫 큰 족보 때 영상이 늦게 뜨지 않게) · 한 번만, 천천히
function prefetchFx() {
  if (S.fxPrefetched || !S.state || gameOf(S.state) !== 'holdem') return;
  S.fxPrefetched = true;
  const list = ['river', 'potwin', 'straight', 'flush', 'fullhouse', 'quads', 'sf', 'royal'];
  let i = 0;
  const next = () => { if (i >= list.length) return; const k = list[i++]; fetch(`/img/holdem/fx/${k}.mp4?v=1`).then((r) => r.blob()).catch(() => {}).finally(() => setTimeout(next, 400)); };
  setTimeout(next, 3000);
}
function blendVideo(src, cls, rate = 1) {
  const w = document.createElement('div');
  w.className = 'fx-blend ' + cls;
  const v = document.createElement('video');
  Object.assign(v, { src, muted: true, playsInline: true, autoplay: true, preload: 'auto' });
  v.setAttribute('playsinline', ''); v.setAttribute('muted', '');
  if (rate !== 1) { v.defaultPlaybackRate = rate; v.playbackRate = rate; v.addEventListener('loadedmetadata', () => { v.playbackRate = rate; }); }
  v.onerror = () => w.remove();
  w.appendChild(v);
  setTimeout(() => { if (v.play) v.play().catch(() => {}); }, 0);
  return w;
}
// 큰 족보 연출 그림 (Gemini): 포카드 이상은 우주 폭발, 그 아래는 금빛 폭발
function holdemFxArt(tier) {
  if (tier >= 7 && S.cosmicOk !== false) return '/img/holdem/burst-cosmic.webp';
  return '/img/holdem/burst-gold.webp';
}

function fxLayer() { return document.getElementById('fx-layer') || document.body; }
// 패 공개 연출에 쓰는 눈 아이콘
const EYE_SVG = '<svg class="eye-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5C6.5 5 2.4 9.2 1 12c1.4 2.8 5.5 7 11 7s9.6-4.2 11-7c-1.4-2.8-5.5-7-11-7Zm0 11.5A4.5 4.5 0 1 1 12 7.5a4.5 4.5 0 0 1 0 9Zm0-2.3a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z" fill="currentColor"/></svg>';
// 패 공개 연출 (12/18 친구 의견 「가운데 말고 자기 자리에서 뒤집어 보여 주면」): 공개한 카드가 그 사람 자리에서 뒷면→앞면으로 뒤집히며
//  조금 커졌다가 자리 카드로 돌아간다 — 가운데 판(바닥 카드 · 팟)을 가리지 않고, 여러 명이 같이 공개해도 자리마다 따로라 안 겹침
function showcaseCards(id, cards, label, mine = false) {
  if (!cards || !cards.length || S.view !== 'room') return;
  const anchor = (mine && document.querySelector('#g-table .seat-me .seat-mycards')) || document.querySelector(`#g-table .seat[data-id="${id}"] .seat-cards`) || document.querySelector(`#g-table .seat[data-id="${id}"] .seat-mycards`) || document.querySelector(`#g-table .seat[data-id="${id}"] .seat-av`);
  if (!anchor) return;
  const r = anchor.getBoundingClientRect();
  const w = Math.round(Math.max(38, Math.min(58, (r.width / cards.length) * 1.15))); // 자리 카드보다 조금 크게
  const half = (w * cards.length + 6 * (cards.length - 1)) / 2 + 6;
  const x = Math.max(half, Math.min(innerWidth - half, r.left + r.width / 2));
  const y = Math.max(w * 0.8, Math.min(innerHeight - w * 0.8, r.top + r.height / 2));
  const el = document.createElement('div');
  el.className = 'fx-showcase at-seat' + (mine ? ' mine' : '');
  el.style.setProperty('--scw', w + 'px');
  el.innerHTML = `<div class="sc-cards">${cards.map((c, i) => `<div class="sc-card" style="--i:${i}"><div class="sc-in"><div class="sc-face sc-back">${cardHTML('??', { size: 'lg' })}</div><div class="sc-face sc-front">${cardHTML(c, { size: 'lg' })}</div></div></div>`).join('')}</div>`;
  el.setAttribute('aria-label', label || '패 공개');
  el.style.left = x + 'px'; el.style.top = y + 'px';
  document.body.appendChild(el);
  const ms = 2300;
  const end = () => el.remove();
  setTimeout(() => sound.play('reveal'), 160);
  if (gws.reduceMotion()) { el.classList.add('still'); setTimeout(end, 1600); return; }
  el.animate([
    { transform: 'translate(-50%, -50%) scale(.85)', opacity: 0 },
    { transform: 'translate(-50%, -50%) scale(1.18)', opacity: 1, offset: 0.12 },
    { transform: 'translate(-50%, -50%) scale(1.1)', opacity: 1, offset: 0.2 },
    { transform: 'translate(-50%, -50%) scale(1.1)', opacity: 1, offset: 0.82 },
    { transform: 'translate(-50%, -50%) scale(.95)', opacity: 0 },
  ], { duration: ms, easing: 'ease-out', fill: 'both' }).onfinish = end;
}
// 큰 연출이 덮을 곳: 가로 화면이면 테이블 칸만 (오른쪽 버튼 칸까지 덮거나 글씨가 테이블 밖으로 치우치지 않게) · 세로면 화면 전체
function fxArea() {
  const tw = document.querySelector('.game[data-orient="land"] .table-wrap');
  const r = tw && tw.getBoundingClientRect();
  return r && r.width > 50 ? { left: r.left, top: r.top, width: r.width, height: r.height, cx: r.left + r.width / 2 } : { left: 0, top: 0, width: innerWidth, height: innerHeight, cx: innerWidth / 2 };
}
function fitFx(...els) { // 화면 전체 연출을 테이블 칸에 맞춘다 (세로 화면은 그대로)
  if (!document.querySelector('.game[data-orient="land"]')) return;
  const a = fxArea();
  for (const el of els) Object.assign(el.style, { inset: 'auto', left: a.left + 'px', top: a.top + 'px', width: a.width + 'px', height: a.height + 'px' });
}
function centerFx(el) { if (document.querySelector('.game[data-orient="land"]')) el.style.left = fxArea().cx + 'px'; } // 가운데(left:50%) 연출을 테이블 가운데로

function banner(title, sub, kind = '', ms = 1800) {
  const el = document.createElement('div');
  el.className = `fx-banner fx-${kind}`;
  el.innerHTML = `<div class="fx-title">${esc(title)}</div>${sub ? `<div class="fx-sub">${sub}</div>` : ''}`;
  centerFx(el);
  fxLayer().appendChild(el);
  setTimeout(() => el.classList.add('out'), ms);
  setTimeout(() => el.remove(), ms + 500);
  return el;
}

function centerOf(el) { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }

// 팟에서 이긴 사람 자리로 칩이 폭발하듯 날아간다
// 팟 밀어 주기: 가운데 칩 더미 하나가 이긴 사람 자리로 미끄러져 간다 (나눠 가지면 나눠서)
function pushPot(winners) {
  const pot = document.querySelector('#g-table .pot-chip') || document.querySelector('#g-table .board');
  if (!pot || gws.reduceMotion()) return;
  const from = centerOf(pot);
  winners.forEach((w, wi) => {
    const seat = document.querySelector(`.seat[data-id="${w}"] .seat-av`);
    if (!seat) return;
    const to = centerOf(seat);
    const el = document.createElement('div');
    el.className = 'fx-potstack';
    el.innerHTML = '<i></i><i></i><i></i><i></i><i></i>';
    el.style.left = from.x + 'px'; el.style.top = from.y + 'px';
    fxLayer().appendChild(el);
    const dx = to.x - from.x; const dy = to.y - from.y + 18;
    el.animate([
      { transform: 'translate(-50%,-50%) scale(1)', opacity: 0 },
      { transform: 'translate(-50%,-50%) scale(1)', opacity: 1, offset: 0.12 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.9)`, opacity: 1, offset: 0.8 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.85)`, opacity: 0 },
    ], { duration: 1000, delay: 250 + wi * 150, easing: 'cubic-bezier(.3,.6,.25,1)', fill: 'both' }).onfinish = () => el.remove();
  });
}
// 내가 이겼을 때: 화면을 시끄럽게 덮지 않고, 내 자리에 은은한 금빛 (AI 영상이 있으면 그걸로)
function winGlow(huge) {
  if (gws.reduceMotion()) return;
  const me = document.querySelector('#g-table .seat-me .seat-av');
  const c = me ? centerOf(me) : { x: innerWidth / 2, y: innerHeight * 0.7 };
  const el = blendVideo('/img/holdem/fx/potwin.mp4?v=1', 'fx-winglow' + (huge ? ' huge' : ''));
  el.style.left = c.x + 'px'; el.style.top = c.y + 'px';
  document.body.appendChild(el);
  sound.play('fx_potwin');
  setTimeout(() => el.classList.add('out'), 1200);
  setTimeout(() => el.remove(), 1800);
}
function burstChips(winners, count) {
  const pot = document.querySelector('.pot-chip') || document.querySelector('.board');
  if (!pot) return;
  const from = centerOf(pot);
  winners.forEach((w, wi) => {
    const seat = document.querySelector(`.seat[data-id="${w}"] .seat-av`);
    if (!seat) return;
    const to = centerOf(seat);
    const n = Math.round(count / winners.length);
    for (let i = 0; i < n; i++) {
      const el = document.createElement('div');
      el.className = 'fx-chip';
      el.style.left = from.x + 'px';
      el.style.top = from.y + 'px';
      fxLayer().appendChild(el);
      const ang = Math.random() * Math.PI * 2;
      const pop = 60 + Math.random() * 90;
      const mx = Math.cos(ang) * pop; const my = Math.sin(ang) * pop - 40;
      const dx = to.x - from.x + (Math.random() - 0.5) * 24; const dy = to.y - from.y + (Math.random() - 0.5) * 24;
      const dur = 900 + Math.random() * 500;
      el.animate([
        { transform: 'translate(0,0) scale(.4) rotate(0deg)', opacity: 0 },
        { transform: `translate(${mx}px,${my}px) scale(1.15) rotate(${180 + Math.random() * 180}deg)`, opacity: 1, offset: 0.35 },
        { transform: `translate(${dx}px,${dy}px) scale(.55) rotate(540deg)`, opacity: 0.9, offset: 0.92 },
        { transform: `translate(${dx}px,${dy}px) scale(.3)`, opacity: 0 },
      ], { duration: dur, delay: wi * 120 + i * 18, easing: 'cubic-bezier(.25,.8,.3,1)', fill: 'both' }).onfinish = () => el.remove();
    }
  });
}

// 내가 이기면 내 자리에서 돈·칩이 위로 '팡' 솟구쳐 올랐다가 흩어진다 (분수처럼)
function coinFountain(n = 50) {
  if (gws.reduceMotion()) return;
  const me = document.querySelector('#g-table .seat-me .seat-av') || document.querySelector('#g-table');
  if (!me) return;
  const o = centerOf(me);
  const H = window.innerHeight;
  for (let i = 0; i < n; i++) {
    const el = document.createElement('div');
    const r = Math.random();
    el.className = r < 0.4 ? 'fx-bill' : r < 0.7 ? 'fx-coin' : 'fx-chip fx-chip-lg';
    el.style.left = o.x + 'px'; el.style.top = o.y + 'px';
    fxLayer().appendChild(el);
    // 위로 쏘아 올린 뒤 중력으로 떨어지는 포물선
    const vx = (Math.random() - 0.5) * 360; const up = H * (0.45 + Math.random() * 0.35);
    const T = 1300 + Math.random() * 700; const spin = (Math.random() - 0.5) * 1080;
    const frames = [];
    for (let k = 0; k <= 10; k++) {
      const t = k / 10;
      const y = -up * (4 * t - 4 * t * t) * (t < 0.5 ? 1 : 1) + (t > 0.5 ? (t - 0.5) * (t - 0.5) * H * 1.6 : 0);
      frames.push({ transform: `translate(${vx * t}px,${y}px) rotate(${spin * t}deg) scale(${0.5 + 0.6 * Math.min(1, t * 4)})`, opacity: t > 0.85 ? (1 - t) / 0.15 : 1 });
    }
    el.animate(frames, { duration: T, delay: i * 22 + Math.random() * 120, easing: 'linear', fill: 'both' }).onfinish = () => el.remove();
  }
}
// (예전) 화면 위에서 금화·칩이 쏟아진다
// 충격파: 화면 가운데서 금빛 고리가 퍼진다
function shockwave(c, tier = 5) {
  if (gws.reduceMotion()) return;
  for (let i = 0; i < 3; i++) {
    const r = document.createElement('div');
    r.className = 'fx-wave' + (tier >= 7 ? ' max' : '');
    r.style.left = c.x + 'px'; r.style.top = c.y + 'px';
    fxLayer().appendChild(r);
    r.animate([{ transform: 'translate(-50%,-50%) scale(.1)', opacity: 1 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 0 }], { duration: 900, delay: i * 160, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'both' }).onfinish = () => r.remove();
  }
}
// 불꽃 폭발: ♠♥♦♣ · 별 · 반짝이가 사방으로 날아가며 떨어진다
function sparkBurst(c, n = 50, tier = 5) {
  if (gws.reduceMotion()) return;
  const sym = ['♠', '♥', '♦', '♣', '★', '✦', '★', '✦'];
  for (let i = 0; i < n; i++) {
    const el = document.createElement('div');
    const s = sym[Math.floor(Math.random() * sym.length)];
    el.className = 'fx-spark ' + (s === '♥' || s === '♦' ? 'red' : s === '♠' || s === '♣' ? 'blk' : 'gold');
    el.textContent = s;
    el.style.left = c.x + 'px'; el.style.top = c.y + 'px';
    el.style.fontSize = (14 + Math.random() * (tier >= 7 ? 26 : 18)) + 'px';
    fxLayer().appendChild(el);
    const a = Math.random() * Math.PI * 2; const d = 120 + Math.random() * Math.min(innerWidth, innerHeight) * 0.55;
    const dx = Math.cos(a) * d; const dy = Math.sin(a) * d;
    el.animate([
      { transform: 'translate(-50%,-50%) scale(.2) rotate(0deg)', opacity: 1 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(1.1) rotate(${(Math.random() - 0.5) * 540}deg)`, opacity: 1, offset: 0.55 },
      { transform: `translate(calc(-50% + ${dx * 1.1}px), calc(-50% + ${dy + 160}px)) scale(.8) rotate(${(Math.random() - 0.5) * 720}deg)`, opacity: 0 },
    ], { duration: 1300 + Math.random() * 700, delay: Math.random() * 120, easing: 'cubic-bezier(.15,.75,.35,1)', fill: 'both' }).onfinish = () => el.remove();
  }
}
// 돈 비: 지폐·금화·칩이 하늘에서 팔랑팔랑 떨어진다 (지폐는 좌우로 흔들리며)
function moneyRain(n = 50) {
  if (gws.reduceMotion()) return;
  const W = innerWidth; const H = innerHeight;
  for (let i = 0; i < n; i++) {
    const el = document.createElement('div');
    const r = Math.random();
    const bill = r < 0.5;
    el.className = bill ? 'fx-bill' : r < 0.8 ? 'fx-coin' : 'fx-chip fx-chip-lg';
    el.style.left = Math.random() * W + 'px';
    el.style.top = '-40px';
    fxLayer().appendChild(el);
    const T = 2200 + Math.random() * 1600; const sway = 40 + Math.random() * 60;
    const frames = [];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      const x = Math.sin(t * Math.PI * (bill ? 3 : 1.5) + i) * (bill ? sway : sway / 3);
      frames.push({ transform: `translate(${x}px, ${t * (H + 80)}px) rotate(${bill ? Math.sin(t * 9 + i) * 35 : t * 720}deg) rotateY(${bill ? t * 540 : 0}deg)`, opacity: t > 0.9 ? 0 : 1 });
    }
    el.animate(frames, { duration: T, delay: Math.random() * 1200, easing: 'linear', fill: 'both' }).onfinish = () => el.remove();
  }
}
function coinRain(n = 46) {
  const W = window.innerWidth; const H = window.innerHeight;
  for (let i = 0; i < n; i++) {
    const el = document.createElement('div');
    el.className = Math.random() < 0.55 ? 'fx-coin' : 'fx-chip fx-chip-lg';
    el.style.left = Math.random() * W + 'px';
    el.style.top = '-40px';
    fxLayer().appendChild(el);
    const drift = (Math.random() - 0.5) * 160;
    el.animate([
      { transform: 'translate(0,0) rotateY(0deg) rotate(0deg)', opacity: 1 },
      { transform: `translate(${drift}px,${H + 80}px) rotateY(${720 + Math.random() * 720}deg) rotate(${Math.random() * 360}deg)`, opacity: 0.9 },
    ], { duration: 1600 + Math.random() * 1400, delay: Math.random() * 900, easing: 'cubic-bezier(.4,.1,.8,.6)', fill: 'both' }).onfinish = () => el.remove();
  }
}

function countUp(el, to, ms = 1200, f = fmt) {
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / ms);
    el.textContent = '+' + f(Math.round(to * (1 - Math.pow(1 - k, 3))));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function celebrate(st) {
  const r = st.hand.result;
  if (r.redeal) { banner(`${r.redeal}!`, '판돈을 걸고 재경기', 'level', 2200); sound.play('stamp'); return; }
  const meId = st.me && st.me.id;
  const iWon = r.winners.includes(meId);
  if (iWon) setTimeout(() => maybeInstallNudge(true), 3200);
  const big = r.type === 'showdown';
  const gain = Math.max(0, ...r.winners.map((w) => r.deltas[w] || 0));
  const huge = st.hand.totalPot >= st.room.settings.startChips; // 시작 칩 이상 걸린 큰 판
  const holdem = !st.hand.game || st.hand.game === 'holdem';
  if (holdem) { pushPot(r.winners); setTimeout(() => sound.play('collect'), 150); }
  else {
    burstChips(r.winners, big ? (huge ? 60 : 36) : 18);
    setTimeout(() => sound.play('collect'), 380);
    sound.play('coins');
    if (big || iWon) setTimeout(() => sound.play('fanfare'), 250);
  }
  const names = r.winnerNames.join(', ');
  const sides = big && r.sides; // 더블 보드: 어느 쪽을 이겼는지
  const mineUp = sides && sides[0].includes(meId); const mineLow = sides && sides[1].includes(meId);
  const handName = sides ? (iWon ? (mineUp && mineLow ? '위 · 아래 모두 승리' : mineUp ? '위 보드 승리' : '아래 보드 승리') : '위 · 아래 보드')
    : big && r.hands[r.winners[0]] ? esc(r.hands[r.winners[0]].name) : '모두 폴드';
  const el = banner(iWon ? '내가 이겼다!' : `${names} 승리`, `<span class="fx-hand">${handName}</span><b class="fx-amt">+0</b>`, iWon ? 'mywin' : 'win', big ? 1800 : 1400);
  countUp(el.querySelector('.fx-amt'), gain, 1200, (n) => amtOf(st, n));
  if (iWon && holdem) {
    winGlow(huge);
    if (sound.isUnlocked()) gws.vibrate([60]);
  } else if (iWon) {
    coinFountain(huge ? 80 : 50);
    setTimeout(() => moneyRain(huge ? 70 : 36), 700);
    const flash = document.createElement('div');
    flash.className = 'fx-flash';
    fitFx(flash);
    fxLayer().appendChild(flash);
    setTimeout(() => flash.remove(), 900);
    if (sound.isUnlocked()) gws.vibrate([80, 60, 140]);
  }
}

// 뒤로가기: 보호 기록이 빠지면(= 뒤로가기를 눌렀으면) 화면에 맞게 처리하고 다시 보호를 건다
window.addEventListener('popstate', (e) => {
  if (H.exiting) return;
  const st = e.state || {};
  const n = Number.isFinite(st.n) ? st.n : H.base;
  if (n > H.n) { H.n = n; H.armed = true; return; } // 앞으로 가기로 돌아옴
  H.n = n;
  H.armed = false; H.gesture = false;
  try { history.replaceState({ gw: n > H.base ? 'guard' : 'base', i: H.base, n }, '', H.url); } catch {}
  handleBack();
});
function handleBack() {
  const stay = () => armGuard();
  if (S.launching) { stay(); return; } // 게임 들어가는 중
  if ($modal.querySelector('.modal')) {
    if ($modal.querySelector('[data-lock]')) { toast('이름을 적으면 바로 시작할 수 있어요'); stay(); return; }
    if ($modal.querySelector('[data-exit-ask]')) {
      // 종료 확인 창이 뜬 뒤 2초 안에 또 뒤로 → 진짜 나가기. 늦으면 다시 안내
      if (Date.now() - (H.askAt || 0) < 2000) { reallyExit(); return; }
      H.askAt = Date.now(); toast('한 번 더 누르면 종료돼요'); stay(); return;
    }
    closeModal(); stay(); return;
  }
  const raise = document.getElementById('raise-cancel');
  if (raise) { raise.click(); stay(); return; }
  // 홀덤 로비: 테이블 · 순위 · 내 정보 탭에서 뒤로 → 홈 탭 (바로 게임월드나 종료로 가지 않게)
  if ((S.view === 'gamehome' || S.view === 'home') && S.hlTab && S.hlTab !== 'home') {
    const t = $app.querySelector('#hl-tabs [data-tab="home"]');
    if (t) { t.click(); stay(); return; }
  }
  switch (S.view) {
    case 'room':
      if (S.state) openExitMenu(); else toHome();
      break;
    case 'create': case 'practice':
      S.view = S.game ? 'gamehome' : 'home'; nav('/'); render();
      break;
    case 'pending': {
      const c = $app.querySelector('#cancel');
      if (c) c.click(); else toHome();
      break;
    }
    case 'home': askExit(); break; // 확인 창이 떠 있는 동안에도 보호 (또 뒤로 → 종료)
    case 'gamehome': if (HOLDEM_APP) askExit(); else toHome(); break; // 홀덤 앱: 로비가 첫 화면 → 종료 확인
    case 'boot': break;
    default: toHome(); // gamehome · admin · join · message
  }
  stay();
}
function toHome() { S.code = null; S.view = 'home'; nav('/'); render(); }
function askExit() {
  H.askAt = Date.now();
  toast('한 번 더 누르면 종료돼요');
  openModal('종료하시겠습니까?', `<div class="exit-ask" data-exit-ask>
      <p class="center">조금 더 놀다 가요!<br><span class="muted small">뒤로 가기를 한 번 더 누르면 종료돼요 · 다시 들어오면 로그인은 그대로예요</span></p>
      <div class="row"><button class="btn btn-outline grow" data-close>취소</button><button class="btn btn-gold grow" data-exit-go>종료</button></div>
    </div>`, (body) => { body.querySelector('[data-exit-go]').onclick = reallyExit; }, { onClose: () => armGuard() });
}
function reallyExit() {
  H.exiting = true;
  modalOnClose = null; closeModal();
  let left = false;
  window.addEventListener('pagehide', () => { left = true; }, { once: true });
  const gone = () => left || document.visibilityState === 'hidden';
  let start = NaN;
  try { start = Number(sessionStorage.getItem('gw:startIdx')); } catch {}
  const cur = H.n; // 지금 있는 기록 위치
  if (!Number.isFinite(start) || start > H.base) start = H.base;
  // 사이트에 들어오기 전 페이지가 있으면 거기로 한 번에 (중간의 메인·랑방 대전 기록은 건너뜀)
  if (start > 0) { try { history.go(-(cur - start + 1)); } catch {} }
  setTimeout(() => {
    if (gone()) return;
    try { window.close(); } catch {} // 앱으로 바로 연 경우: 창 닫기 시도
    setTimeout(() => {
      if (gone()) return;
      // 이 탭의 첫 기록이 사이트라 더 뒤로 갈 곳이 없음 → 첫 기록으로 가서, 거기서 뒤로 한 번 더 누르면 종료
      if (cur > 0) {
        try { sessionStorage.setItem('gw:exitHint', '1'); } catch {}
        try { history.go(-cur); } catch {}
        setTimeout(() => { if (!gone()) { try { sessionStorage.removeItem('gw:exitHint'); } catch {} H.exiting = false; H.base = 0; H.n = 0; H.armed = false; toast('뒤로 가기를 한 번 더 누르면 종료돼요'); } }, 400);
        return;
      }
      H.exiting = false;
      toast('뒤로 가기를 한 번 더 누르면 종료돼요');
    }, 250);
  }, 400);
}
if (H.exitHint) setTimeout(() => toast('뒤로 가기를 한 번 더 누르면 종료돼요'), 300);
// 다른 페이지(랑방 대전 등)에서 뒤로 와서 저장된 화면이 그대로 복원될 때: 로딩 화면 · 전환 상태 정리
window.addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  H.exiting = false;
  H.armed = !!(history.state && history.state.gw === 'guard');
  if (history.state && Number.isFinite(history.state.n)) H.n = history.state.n;
  S.launching = false;
  document.querySelectorAll('.gw-loader').forEach((x) => x.remove());
  document.documentElement.classList.remove('gw-leave-dark');
  $app.classList.remove('view-out');
  if (S.view === 'home' && Number(LS.get('gw:lbArtShown', 0)) !== lbChapter()) render(); // 랑방 챕터가 바뀌었으면 카드 그림 갱신
});
// 로고(찬덤)를 누르면 메인으로
document.addEventListener('click', (e) => {
  if (e.target.closest('.logo') && S.view !== 'home') goHome();
});

function goHome() {
  if (S.view !== 'room' || !S.state) { toHome(); return; }
  openExitMenu();
}
RK.init({ noteBox: (p, g) => (g === 'omok' ? '' : noteBox(p)), S, esc, fmt, signed, openModal, closeModal, render: () => render(), openLogin: () => openLogin() });
P.init({
  S, openModal, closeModal, toast, esc, fmt, signed, render, loadMe, openLogin, setAuth, logout, sound, LS, app: $app,
  watchRoom: (code) => { S.wantSpectate = true; nav('/r/' + code); boot(); },
  showRecoveryCode, nav, setOddsOff, setBBView, betSizesHTML, bindBetSizes, setHotkeys,
  setPortLock, isPC: IS_PC, isIOS: IS_IOS,
});
// ── 카톡 · 인스타 · 라인 같은 앱 안 화면이나 삼성 인터넷 등에서 열면: 크롬(안드로이드) · 사파리(아이폰)로 자동으로 옮긴다 ──
// 앱 안 화면은 앱 설치가 안 되고, 화면이 꺼지면 방이 자주 끊긴다. 로그인 · 칩 · 기록은 서버에 10분만 맡겨서 같이 가져간다 (public/js/handoff.js)
// 옮기는 화면에서는 방에 들어가지 않는다 (넘어간 브라우저에서 또 들어가면 한 사람이 두 자리를 차지해서). 「그냥 여기서 할게요」를 누르면 그때 연다.
// 넘어간 브라우저에서는 주소의 ?from= 을 보고, 앱이 없으면 설치 안내를 바로 띄운다.
// (boot 가 주소를 /holdem 등으로 바꾸기 전에 확인해야 해서, boot 보다 먼저 부른다)
async function arrival() {
  const from = HO.arrivedFrom();
  if (!from) return;
  await null; // 아래는 boot 가 화면을 잡은 뒤에
  if (isStandalone() || IN_APP || !(IS_IOS || IS_ANDROID)) return;
  if (IS_IOS && (from === 'br' || from === 'nochrome')) return;
  let installed = false;
  if (IS_ANDROID) { try { if (navigator.getInstalledRelatedApps) installed = ((await navigator.getInstalledRelatedApps()) || []).length > 0; } catch { /* 무시 */ } }
  if (installed) { S.appCheckDone = true; try { sessionStorage.removeItem('chandem:openAppX'); } catch { /* 무시 */ } setTimeout(showOpenInApp, 600); return; }
  S.nudgeShown = true; // 아래 띠 안내는 겹치니 안 띄움
  const show = () => {
    if (document.querySelector('.modal-backdrop')) { setTimeout(show, 1500); return; } // 방 입장 창 등이 떠 있으면 닫힌 뒤에
    if (S.view === 'room' && S.state && S.state.room.phase === 'playing') { setTimeout(show, 5000); return; }
    S.cameFrom = from;
    openInstallGuide(IS_IOS ? 'ios' : 'and');
  };
  setTimeout(show, 1200);
}
{
  const plan = HO.escapePlan();
  if (plan) {
    document.documentElement.classList.remove('splashing');
    document.documentElement.classList.add('no-splash');
    HO.runEscape(plan, { icon: '/img/' + (HOLDEM_APP ? 'holdem-icon-192.png?v=2' : 'gw2-icon-192.png'), bg: 'radial-gradient(circle at 50% 30%, #3a0a14, #0b0816 70%)', appName: APP_NAME, onStay: () => { arrival(); boot(); } });
  } else { HO.pairSetup(); arrival(); boot(); } // 아이폰 사파리면 설치 정보 주소에 기기 번호 (홈 화면 아이콘이 로그인 · 칩을 이어받게)
}

// 디버그/검증용 (자동 테스트에서 상태 확인)
window.__chandem = { S, cardName, sound, fx: { allinStamp, bigHand, bigHandVideo, riverGlint, showcaseCards, winGlow, pushPot, handTag, goHome, openColorHelp, openRebuyPick } };
