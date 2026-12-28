// 무전(누르고 말하기): 버튼을 누르고 있는 동안 녹음 → 손을 떼면 같은 테이블 사람들에게 보내고, 받은 쪽은 바로 재생한다.
// 실시간 통화가 아니라 '한 토막씩' 보내는 방식이라 서버 하나로 충분하고, 모바일 데이터에서도 잘 된다.
import * as sound from './sound.js';

const MAX_MS = 12000;   // 한 번에 말할 수 있는 길이 (서버도 같은 값으로 막음)
const MIN_MS = 400;     // 이보다 짧으면 실수로 누른 것으로 보고 안 보냄
export const MIC = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/></svg>';

let D = null;   // app.js 에서 받는 것들 { socket, emit, toast, vibrate, canHear(v), seatEl(id), fxLayer() }
let rec = null; // 지금 녹음 중인 것

// 아이폰·아이패드 (사파리는 마이크를 켜면 소리 방식을 '통화 모드'로 바꾸고, 끈 뒤에도 그대로 둔다)
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// 오디오 세션 설정(사파리 16.4+). 말하기 전엔 '녹음+재생', 끝나면 '재생'→'자동'으로 되돌려야 통화 모드가 풀린다
function audioSession(type) {
  const a = navigator.audioSession;
  if (!a) return;
  try {
    if (type === 'reset') { a.type = 'playback'; setTimeout(() => { try { a.type = 'auto'; } catch {} }, 60); }
    else a.type = type;
  } catch {}
}
function releaseMic(stream) {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  sound.setTalking(false);
  if (IOS) { setTimeout(() => audioSession('reset'), 80); setTimeout(() => { sound.tryResume(300).catch(() => {}); }, 300); } // 바뀐 뒤 소리가 멈췄으면 다시 켬
}

const supported = () => !!(window.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
// 아이폰(사파리)도 안드로이드(크롬)도 다 열 수 있는 mp4(AAC)를 먼저, 안 되면 webm
function pickMime() {
  for (const m of ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']) {
    try { if (MediaRecorder.isTypeSupported(m)) return m; } catch {}
  }
  return '';
}

export const isRecording = () => !!rec;

// ── 무전 듣기 켜기/끄기 (음소거 버튼) ──
const SPK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>';
const SPK_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>';
const listening = () => sound.getPrefs().radio !== false;
// 12/28 스쳐서 꺼지지 않게: 끌 때는 두 번 눌러야 한다 (첫 번째 누르면 빨갛게 「끄기?」 → 3초 안에 한 번 더). 켤 때는 한 번.
let armed = null; // { key, at, timer }
const ARM_MS = 3000, ARM_MIN = 250; // 너무 빨리 두 번 닿은 것(떨림)은 한 번으로 본다
export function confirmTap(key, redraw) {
  const now = Date.now();
  if (armed && armed.key === key && now - armed.at < ARM_MS) {
    if (now - armed.at < ARM_MIN) return false;
    clearTimeout(armed.timer); armed = null;
    return true;
  }
  if (armed) { clearTimeout(armed.timer); const old = armed; armed = null; old.redraw(); }
  armed = { key, at: now, redraw, timer: setTimeout(() => { armed = null; redraw(); }, ARM_MS) };
  redraw();
  return false;
}
const isArmed = (key) => !!armed && armed.key === key;
function redrawMute() {
  const b = document.getElementById('radio-mute');
  if (b) b.outerHTML = muteHTML();
  document.querySelectorAll('.radio-mute-mini').forEach((x) => { x.outerHTML = muteMiniHTML(); });
}
/** 무전 옆 음소거 버튼 HTML */
export function muteHTML() {
  const on = listening(), ask = on && isArmed('radio');
  return `<button type="button" class="tool-btn radio-mute${on ? '' : ' off'}${ask ? ' ask' : ''}" id="radio-mute" aria-pressed="${on ? 'false' : 'true'}" aria-label="${ask ? '한 번 더 누르면 무전 소리 끄기' : on ? '무전 소리 끄기' : '무전 소리 켜기'}">${on && !ask ? SPK : SPK_OFF}<span>${ask ? '끄기?' : on ? '듣기' : '음소거'}</span></button>`;
}
/** 내 차례 줄의 작은 음소거 버튼 (내 차례엔 아래 도구 줄이 숨어서 누를 수 없던 것) */
export function muteMiniHTML() {
  const on = listening(), ask = on && isArmed('radio');
  return `<button type="button" class="radio-mute-mini${on ? '' : ' off'}${ask ? ' ask' : ''}" aria-pressed="${on ? 'false' : 'true'}" aria-label="${ask ? '한 번 더 누르면 무전 소리 끄기' : on ? '무전 소리 끄기' : '무전 소리 켜기'}">${ask ? '<b>끄기?</b>' : on ? SPK : SPK_OFF}</button>`;
}
function toggleListen() {
  const on = !listening();
  if (!on && !confirmTap('radio', redrawMute)) return;
  sound.setRadio(on);
  if (!on) { queue.length = 0; document.querySelectorAll('.fx-radio').forEach((el) => el.remove()); }
  redrawMute();
  D.toast(on ? '무전 소리를 다시 들어요' : '무전 소리를 껐어요 · 다시 누르면 들려요 (내 무전 보내기는 그대로 돼요)', 'info');
}

/** 이 사람 무전만 끊는다: 기다리던 것은 버리고, 지금 나오는 중이면 바로 멈춤 */
export function dropFrom(id) {
  for (let i = queue.length - 1; i >= 0; i--) if (queue[i].id === id) queue.splice(i, 1);
  if (playingId === id) sound.stopClip();
}

/** 버튼 모양을 지금 상태에 맞춘다 (화면을 다시 그린 뒤에도 불러 줌) */
export function syncButton() {
  const b = document.getElementById('radio-btn');
  if (!b) return;
  const on = !!(rec && rec.recorder);
  b.classList.toggle('on', on);
  b.classList.toggle('wait', !!(rec && !rec.recorder));
  const left = on ? Math.max(0, Math.ceil((MAX_MS - (Date.now() - rec.t0)) / 1000)) : 0;
  const label = b.querySelector('span');
  if (label) label.textContent = on ? `${left}초` : rec ? '준비' : '무전';
}

async function begin() {
  if (rec) return;
  if (!supported()) { D.toast('이 브라우저는 무전 녹음이 안 돼요 (크롬·사파리 최신 버전에서 돼요)', 'error'); return; }
  const me = rec = { pressed: true, asked: Date.now(), chunks: [] };
  syncButton();
  let stream;
  sound.setTalking(true);
  if (IOS) audioSession('play-and-record');
  // 아이폰은 '통화용 소리 처리'(에코 제거 등)를 켜면 통화 모드가 더 강하게 걸려서 끈다.
  // 내가 말하는 동안은 게임 소리·받은 무전을 멈추니 울림 걱정은 적다
  const proc = !IOS;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: proc, noiseSuppression: proc, autoGainControl: proc, channelCount: 1 } });
  } catch (e) {
    releaseMic(null);
    rec = null; syncButton();
    D.toast(e && e.name === 'NotAllowedError' ? '마이크를 허락해야 무전을 쓸 수 있어요 (주소창 옆 자물쇠 → 마이크 허용)' : '마이크를 열 수 없어요', 'error');
    return;
  }
  if (rec !== me) { releaseMic(stream); return; }
  me.stream = stream;
  // 마이크 허락 창이 뜨는 사이에 손을 뗐으면: 이번엔 안 보내고 다시 누르라고 안내
  if (!me.pressed) {
    releaseMic(stream); rec = null; syncButton();
    D.toast(Date.now() - me.asked > 700 ? '마이크 준비 끝! 이제 버튼을 누른 채로 말해 보세요' : '버튼을 누른 채로 말해 주세요', 'info');
    return;
  }
  const mime = pickMime();
  let recorder;
  try { recorder = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32000 }); }
  catch { try { recorder = new MediaRecorder(stream); } catch { releaseMic(stream); rec = null; syncButton(); D.toast('이 기기에서는 녹음을 시작할 수 없어요', 'error'); return; } }
  me.recorder = recorder;
  me.mime = recorder.mimeType || mime || 'audio/mp4';
  recorder.ondataavailable = (e) => { if (e.data && e.data.size) me.chunks.push(e.data); };
  recorder.onstop = () => finish(me);
  recorder.start();
  me.t0 = Date.now();
  D.vibrate(25);
  me.tick = setInterval(syncButton, 250);
  me.limit = setTimeout(() => end(), MAX_MS);
  syncButton();
}

function end() {
  const me = rec;
  if (!me) return;
  me.pressed = false;
  if (!me.recorder) return; // 아직 마이크를 여는 중 → begin() 이 정리함
  clearTimeout(me.limit); clearInterval(me.tick);
  me.ms = Math.min(MAX_MS, Date.now() - me.t0);
  try { if (me.recorder.state !== 'inactive') me.recorder.stop(); else finish(me); } catch { finish(me); }
}

async function finish(me) {
  if (me.done) return;
  me.done = true;
  releaseMic(me.stream);
  if (rec === me) rec = null;
  syncButton();
  if (!me.ms || me.ms < MIN_MS) { D.toast('버튼을 누른 채로 말해 주세요', 'info'); return; }
  const blob = new Blob(me.chunks, { type: me.mime });
  if (!blob.size) { D.toast('녹음된 소리가 없어요. 마이크를 확인해 주세요', 'error'); return; }
  const data = await blob.arrayBuffer();
  const r = await D.emit('voice:send', { mime: me.mime, ms: me.ms, data });
  if (r && r.ok) flash('보냄');
  pump();
}

function flash(text) {
  const b = document.getElementById('radio-btn');
  const label = b && b.querySelector('span');
  if (!label) return;
  label.textContent = text;
  setTimeout(syncButton, 900);
}

// ── 받은 무전: 한 사람씩 차례로 재생 ──
const queue = [];
let playing = false;
let playingId = null;
let lockNoticeAt = 0;
const failNoticed = new Set();

function onVoice(v) {
  if (!v || !v.data || !D.canHear(v)) return;
  queue.push(v);
  if (queue.length > 4) queue.shift(); // 너무 밀리면 오래된 것부터 버림
  pump();
}

async function pump() {
  if (playing || rec) return; // 내가 말하는 동안은 기다렸다가
  const v = queue.shift();
  if (!v) return;
  if (!D.canHear(v)) { pump(); return; }
  playing = true; playingId = v.id;
  const badge = showTalking(v);
  try {
    if (!sound.audioReady()) throw Object.assign(new Error('locked'), { locked: true });
    sound.radioBeep(true);
    await new Promise((r) => setTimeout(r, 160));
    if (D.canHear(v)) { await sound.playClip(v.data, v.mime); sound.radioBeep(false); }
  } catch (e) {
    if (e && e.locked) {
      if (Date.now() - lockNoticeAt > 8000) { lockNoticeAt = Date.now(); D.toast(`${v.name}님 무전이 왔어요 · 화면을 한 번 누르면 다음부터 들려요`, 'info'); }
    } else if (!failNoticed.has(v.mime)) {
      failNoticed.add(v.mime);
      D.toast(`이 기기에서는 ${v.name}님 무전을 재생하지 못했어요`, 'error');
    }
  }
  if (badge) badge.remove();
  playing = false; playingId = null;
  pump();
}

// 말하는 사람 자리 위에 '무전 중' 표시
function showTalking(v) {
  const seat = D.seatEl(v.id);
  if (!seat) return null;
  // 누르면 이 사람만 바로 음소거 (app.js 의 [data-hush] 가 처리)
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'fx-radio';
  el.dataset.hush = v.id;
  el.setAttribute('aria-label', `${v.name}님 음소거`);
  el.innerHTML = `${MIC}<i></i><i></i><i></i><b>끄기</b>`;
  const r = seat.getBoundingClientRect();
  if (r.top < 130) { // 화면 맨 위 자리: 위쪽 메뉴를 가리지 않게 얼굴 옆에
    el.classList.add('side');
    el.style.left = Math.min(innerWidth - 84, r.right + 6) + 'px';
    el.style.top = (r.top + r.height / 2) + 'px';
  } else {
    el.style.left = Math.max(44, Math.min(innerWidth - 44, r.left + r.width / 2)) + 'px';
    el.style.top = (r.top - 6) + 'px';
  }
  D.fxLayer().appendChild(el);
  setTimeout(() => el.remove(), MAX_MS + 3000); // 혹시 재생이 안 끝나도 남지 않게
  return el;
}

export function init(deps) {
  D = deps;
  D.socket.on('voice', onVoice);
  // 누르고 있는 동안 녹음 (화면이 다시 그려져도 되게 문서 전체에서 받는다)
  document.addEventListener('pointerdown', (e) => {
    const b = e.target.closest && e.target.closest('#radio-btn');
    if (!b || e.button > 0) return;
    e.preventDefault();
    try { b.setPointerCapture(e.pointerId); } catch {}
    begin();
  }, true);
  const up = () => { if (rec) end(); };
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  window.addEventListener('blur', up);
  document.addEventListener('visibilitychange', () => { if (document.hidden) up(); });
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#radio-mute, .radio-mute-mini')) { e.preventDefault(); toggleListen(); } }, true);
  // 길게 누를 때 뜨는 메뉴·글자 선택 막기
  document.addEventListener('contextmenu', (e) => { if (e.target.closest && e.target.closest('#radio-btn')) e.preventDefault(); }, true);
}
