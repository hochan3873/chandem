// 보이스톡: 방에서 「보이스톡」을 누른 사람끼리 계속 말하고 듣는다 (12/28 무전 대신).
// 소리는 참가자 폰끼리 바로 오가고(WebRTC) 서버는 연결 신호만 전달한다 → server/voice-talk.js
// 나중에 들어온 사람이 먼저 있던 사람들에게 연결을 건다 (둘이 동시에 걸어 엉키지 않게).
import * as sound from './sound.js';

const ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
const TICK_MS = 300, LOUD = 0.012;
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const MIC = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/></svg>';
const MIC_OFF = MIC.replace('</svg>', '<path d="M4 4l16 16"/></svg>');
const SPK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>';
const SPK_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>';

let D = null;     // app.js 에서 받는 것들 { socket, ask, toast, vibrate, room(), meId(), nameOf(id), isMuted(id), openModal, closeModal, esc }
let call = null;  // 내가 들어와 있을 때 { code, k, mic, hear, stream, peers: Map(k → peer), rejoin }
let list = [];    // 이 방 보이스톡에 있는 사람들 [{ k, id, mic }]
let seen = null;  // list 를 받아 둔 방
let joining = false;
let epoch = 0;    // 들어오고 나갈 때마다 바뀜 (늦게 끝난 옛 준비 작업을 버리려고)
const loud = new Set(); // 지금 말하는 사람 id

export const inCall = () => !!call;
const supported = () => !!(window.RTCPeerConnection && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

// ── 스쳐서 꺼지지 않게: 끌 때는 두 번 (첫 번째 누르면 빨갛게 「끄기?」 → 3초 안에 한 번 더). 켤 때는 한 번 ──
let armed = null; // { key, at, timer }
const ARM_MS = 3000, ARM_MIN = 250; // 너무 빨리 두 번 닿은 것(떨림)은 한 번으로 본다
function confirmTap(key) {
  const now = Date.now();
  if (armed && armed.key === key && now - armed.at < ARM_MS) {
    if (now - armed.at < ARM_MIN) return false;
    clearTimeout(armed.timer); armed = null;
    return true;
  }
  if (armed) clearTimeout(armed.timer);
  armed = { key, at: now, timer: setTimeout(() => { armed = null; redraw(); }, ARM_MS) };
  redraw();
  return false;
}
const isArmed = (key) => !!armed && armed.key === key;

// ── 화면 ──
/** 도구 줄 버튼: 들어가기 전엔 「보이스톡」 하나, 들어가면 마이크 버튼이 옆에 생긴다 */
export function buttonsHTML() {
  const n = list.length, on = !!call;
  const main = `<button type="button" class="tool-btn talk-btn${on ? ' on' : ''}" id="talk-btn" aria-label="${on ? '보이스톡 창 열기' : '보이스톡 들어가기'}"><img src="/img/holdem/voicetalk.webp" alt="" width="24" height="24"><span>${joining ? '연결 중' : '보이스톡'}</span>${n ? `<span class="dot">${n}</span>` : ''}</button>`;
  if (!on) return main;
  const ask = call.mic && isArmed('mic');
  return main + `<button type="button" class="tool-btn talk-mic${call.mic ? ' live' : ' off'}${ask ? ' ask' : ''}" data-talk="mic" aria-pressed="${call.mic}" aria-label="${ask ? '한 번 더 누르면 내 마이크 끄기' : call.mic ? '내 마이크 끄기' : '내 마이크 켜기'}">${call.mic && !ask ? MIC : MIC_OFF}<span>${ask ? '끄기?' : call.mic ? '마이크' : '꺼짐'}</span></button>`;
}
/** 내 차례 줄의 작은 소리 끄기 버튼 (내 차례엔 아래 도구 줄이 숨는다) · 보이스톡 중에만 */
export function miniHTML() {
  if (!call) return '<i class="talk-mini-slot" hidden></i>';
  const on = call.hear, ask = on && isArmed('hear');
  return `<button type="button" class="talk-mini${on ? '' : ' off'}${ask ? ' ask' : ''}" data-talk="hear" aria-label="${ask ? '한 번 더 누르면 보이스톡 소리 끄기' : on ? '보이스톡 소리 끄기' : '보이스톡 소리 켜기'}">${ask ? '<b>끄기?</b>' : on ? SPK : SPK_OFF}</button>`;
}
/** 자리에 붙는 표시: 보이스톡 중 · 지금 말하는 중 */
export function seatClass(id) {
  const x = list.find((t) => t.id === id);
  return x ? ` seat-talk${x.mic ? '' : ' seat-micoff'}${loud.has(id) ? ' seat-loud' : ''}` : '';
}
function syncSeats() {
  document.querySelectorAll('.seat[data-id]').forEach((s) => {
    const x = list.find((t) => t.id === s.dataset.id);
    s.classList.toggle('seat-talk', !!x);
    s.classList.toggle('seat-micoff', !!x && !x.mic);
    s.classList.toggle('seat-loud', !!x && loud.has(x.id));
  });
}
function redraw() {
  const b = document.getElementById('talk-btn');
  if (b) { document.querySelectorAll('.talk-mic').forEach((x) => x.remove()); b.outerHTML = buttonsHTML(); }
  document.querySelectorAll('.talk-mini, .talk-mini-slot').forEach((x) => { x.outerHTML = miniHTML(); });
  syncSeats(); drawPanel();
}
function rowHTML(x) {
  const me = x.id === D.meId();
  const peer = call && call.peers.get(x.k);
  const state = me ? '나' : !peer || peer.state === 'try' ? '연결 중' : peer.state === 'fail' ? '연결 안 됨' : '';
  const off = !me && D.isMuted(x.id);
  return `<li data-tk="${D.esc(x.id)}" class="${loud.has(x.id) ? 'loud' : ''}"><i class="tk-dot"></i><b>${D.esc(D.nameOf(x.id))}</b><small class="${state === '연결 안 됨' ? 'bad' : ''}">${[state, x.mic ? '' : '마이크 꺼짐'].filter(Boolean).join(' · ')}</small>${me ? '' : `<button type="button" class="btn btn-sm btn-outline${off ? ' on' : ''}" data-hush="${D.esc(x.id)}">${off ? '음소거 풀기' : '음소거'}</button>`}</li>`;
}
function drawPanel() {
  const el = document.getElementById('talk-panel');
  if (!el) return;
  if (!call) { D.closeModal(); return; }
  el.innerHTML = `<ul class="tk-list">${list.map(rowHTML).join('')}</ul>
    ${list.length < 2 ? '<p class="muted small tk-alone">아직 나 혼자예요. 친구가 「보이스톡」을 누르면 바로 이어져요.</p>' : ''}
    <div class="tk-btns">
      <button type="button" class="btn btn-outline" data-talk="mic1">${call.mic ? '마이크 끄기' : '마이크 켜기'}</button>
      <button type="button" class="btn btn-outline" data-talk="hear1">${call.hear ? '소리 끄기' : '소리 켜기'}</button>
      <button type="button" class="btn btn-danger" data-talk="leave">나가기</button>
    </div>
    <p class="muted small">소리가 울리면 이어폰을 써 주세요. 음소거는 나한테만 안 들려요.</p>`;
}
const openPanel = () => D.openModal('보이스톡', '<div id="talk-panel"></div>', drawPanel);
function askFirst() {
  // 처음 한 번만: 마이크가 계속 켜진다는 것과 인터넷 주소가 오간다는 것을 알려 준다
  try { if (localStorage.getItem('chandem:talkOk')) return join(); } catch {}
  D.openModal('보이스톡', `<p>이 방에서 보이스톡을 누른 친구들과 <b>계속 말하고 들어요.</b> 나갈 때까지 마이크가 켜져 있어요.</p>
    <p class="muted small">소리는 저장되지 않아요. 친구 폰과 바로 이어지는 방식이라 참가자끼리 인터넷 주소(IP)를 주고받아요. 이어폰을 쓰면 더 잘 들려요.</p>
    <button type="button" class="btn btn-gold btn-block" id="talk-go">들어가기</button>`, (el) => {
    el.querySelector('#talk-go').onclick = () => { try { localStorage.setItem('chandem:talkOk', '1'); } catch {} D.closeModal(); join(); };
  });
}

// ── 마이크 ──
function audioSession(type) { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch {} }
async function openMic() {
  if (IOS) audioSession('play-and-record'); // 사파리: 말하기와 듣기를 같이
  return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
}
const track = () => (call && call.stream && call.stream.getAudioTracks()[0]) || null;
const stopStream = (s) => { if (s) s.getTracks().forEach((t) => t.stop()); };

// ── 들어가기 · 나가기 ──
async function join() {
  if (call || joining) return;
  if (!supported()) { D.toast('이 브라우저는 보이스톡이 안 돼요 (크롬 · 사파리 최신 버전에서 돼요)', 'error'); return; }
  const code = D.room(); if (!code) return;
  const mine = ++epoch;
  joining = true; redraw();
  let stream = null;
  try { stream = await openMic(); }
  catch (e) { D.toast(e && e.name === 'NotAllowedError' ? '마이크가 막혀 있어 듣기만 돼요 (주소창 옆 자물쇠 → 마이크 허용)' : '마이크를 열 수 없어 듣기만 돼요', 'error'); }
  if (mine !== epoch || D.room() !== code) { stopStream(stream); joining = false; redraw(); return; }
  call = { code, k: null, mic: !!stream, hear: true, stream, peers: new Map(), rejoin: false, tries: 0 };
  sound.setCall(true, IOS);
  const ok = await enter();
  joining = false;
  if (mine !== epoch) return;
  if (!ok) { leave(true); return; }
  D.vibrate(25);
  D.toast(list.length > 1 ? '보이스톡에 들어왔어요' : '보이스톡을 열었어요 · 친구가 누르면 이어져요', 'success');
  redraw();
}
/** 서버에 이름을 올리고, 먼저 있던 사람들에게 연결을 건다 (끊겼다 돌아왔을 때도 같은 길) */
async function enter() {
  const c = call;
  c.rejoin = false;
  closePeers();
  const r = await D.ask('talk:join', { mic: c.mic });
  if (call !== c) return false;
  if (!r || !r.ok) { c.why = r && r.message; return false; }
  c.k = r.k; c.code = D.room() || c.code; c.tries = 0;
  for (const x of r.list) dial(x.k, x.id);
  return true;
}
export function leave(quiet = false) {
  epoch += 1; joining = false;
  if (!call) { redraw(); return; }
  const c = call;
  closePeers(); stopStream(c.stream);
  call = null; loud.clear();
  if (D.socket.connected) D.socket.emit('talk:leave');
  sound.setCall(false);
  if (IOS) { setTimeout(() => { if (!call) { audioSession('playback'); setTimeout(() => { if (!call) audioSession('auto'); }, 60); } }, 80); setTimeout(() => { sound.tryResume(300).catch(() => {}); }, 300); } // 통화 모드를 풀어 게임 소리를 되돌림
  if (quiet) { if (c.why) D.toast(c.why, 'error'); } else D.toast('보이스톡에서 나왔어요', 'info');
  redraw();
}

// ── 사람마다 연결 하나 ──
function makePeer(k, id, caller) {
  const pc = new RTCPeerConnection(ICE);
  const audio = document.createElement('audio');
  audio.autoplay = true; audio.setAttribute('playsinline', ''); audio.style.display = 'none';
  document.body.appendChild(audio);
  const p = { k, id, pc, audio, caller, state: 'try', wait: [], chain: Promise.resolve(), retry: 0, stamp: 0 };
  call.peers.set(k, p);
  pc.onicecandidate = (e) => { if (e.candidate) signal(k, 'ice', e.candidate.toJSON()); };
  pc.ontrack = (e) => { audio.srcObject = e.streams[0] || new MediaStream([e.track]); play(p); };
  pc.onconnectionstatechange = () => {
    const s = pc.connectionState;
    if (s === 'connected') { p.state = 'on'; p.retry = 0; clearTimeout(p.timer); }
    else if (s === 'failed') again(p);
    else if (s === 'disconnected') p.state = 'try';
    redraw();
  };
  watch(p);
  syncAudio();
  return p;
}
/** 15초 안에 안 이어지면 두 번까지 다시 걸고, 그래도 안 되면 알려 준다 */
function watch(p) { clearTimeout(p.timer); p.timer = setTimeout(() => { if (p.pc.connectionState !== 'connected') again(p); }, 15000); }
function again(p) {
  if (!call || call.peers.get(p.k) !== p || p.state === 'fail') return;
  if (p.retry >= 2) {
    p.state = 'fail'; clearTimeout(p.timer);
    D.toast(`${D.nameOf(p.id)}님과 연결이 안 돼요 · 와이파이로 바꾸면 될 수 있어요`, 'error');
    redraw(); return;
  }
  p.retry += 1; p.state = 'try'; watch(p);
  if (p.caller) offer(p, true);
}
function closePeer(k) {
  const p = call && call.peers.get(k); if (!p) return;
  call.peers.delete(k); clearTimeout(p.timer);
  p.pc.onconnectionstatechange = p.pc.onicecandidate = p.pc.ontrack = null;
  try { p.pc.close(); } catch {}
  p.audio.srcObject = null; p.audio.remove();
}
const closePeers = () => { if (call) for (const k of [...call.peers.keys()]) closePeer(k); };
const signal = (to, kind, data) => D.socket.emit('talk:signal', { to, kind, data });
function dial(k, id) {
  const p = makePeer(k, id, true);
  const t = track();
  if (t) p.pc.addTrack(t, call.stream); else p.pc.addTransceiver('audio', { direction: 'sendrecv' });
  offer(p, false);
}
function offer(p, restart) {
  p.chain = p.chain.then(async () => {
    await p.pc.setLocalDescription(await p.pc.createOffer({ iceRestart: restart }));
    signal(p.k, 'offer', { type: p.pc.localDescription.type, sdp: p.pc.localDescription.sdp });
  }).catch((e) => console.warn('talk offer', e));
}
function onSignal(m) {
  if (!call || !m || m.from === call.k) return;
  let p = call.peers.get(m.from);
  if (!p) { if (m.kind !== 'offer') return; p = makePeer(m.from, m.id, false); }
  p.chain = p.chain.then(async () => {
    const pc = p.pc;
    if (pc.signalingState === 'closed') return;
    if (m.kind === 'ice') { if (pc.remoteDescription) await pc.addIceCandidate(m.data).catch(() => {}); else p.wait.push(m.data); return; }
    await pc.setRemoteDescription(m.data);
    for (const c of p.wait.splice(0)) await pc.addIceCandidate(c).catch(() => {});
    if (m.kind === 'offer') {
      const tr = pc.getTransceivers()[0];
      if (tr) { tr.direction = 'sendrecv'; await tr.sender.replaceTrack(track()); }
      await pc.setLocalDescription(await pc.createAnswer());
      signal(p.k, 'answer', { type: pc.localDescription.type, sdp: pc.localDescription.sdp });
    }
    slim(pc);
  }).catch((e) => console.warn('talk signal', e));
}
/** 목소리에 필요한 만큼만 보낸다 (한 사람당 약 32kbps · 여럿이면 데이터가 금방 늘어서) */
function slim(pc) {
  try { const s = pc.getSenders()[0], q = s && s.getParameters(); if (q && q.encodings && q.encodings[0]) { q.encodings[0].maxBitrate = 32000; s.setParameters(q).catch(() => {}); } } catch {}
}
function play(p) { const r = p.audio.play(); if (r) r.catch(() => { p.blocked = true; }); }

/** 음소거한 사람 · 소리 끄기를 지금 연결에 맞춘다 */
export function syncAudio() {
  if (!call) return;
  for (const p of call.peers.values()) p.audio.muted = !call.hear || D.isMuted(p.id);
  drawPanel();
}
async function toggleMic(sure) {
  if (!call) return;
  const c = call;
  if (c.mic) {
    if (!sure && !confirmTap('mic')) return;
    c.mic = false;
  } else {
    if (!track() || track().readyState === 'ended') {
      try { const s = await openMic(); if (call !== c) { stopStream(s); return; } stopStream(c.stream); c.stream = s; await feed(); }
      catch { D.toast('마이크를 허락해야 말할 수 있어요 (주소창 옆 자물쇠 → 마이크 허용)', 'error'); return; }
    }
    c.mic = true;
  }
  if (track()) track().enabled = c.mic;
  D.socket.emit('talk:mic', { on: c.mic });
  D.toast(c.mic ? '내 마이크를 켰어요 · 친구들에게 들려요' : '내 마이크를 껐어요 · 내 말이 안 들려요', 'info');
  redraw();
}
/** 새로 연 마이크를 지금 연결들에 끼운다 */
async function feed() {
  const t = track();
  for (const p of call.peers.values()) { const s = p.pc.getSenders()[0]; if (s) await s.replaceTrack(t).catch(() => {}); }
}
function toggleHear(sure) {
  if (!call) return;
  if (call.hear && !sure && !confirmTap('hear')) return;
  call.hear = !call.hear;
  syncAudio(); redraw();
  D.toast(call.hear ? '보이스톡 소리를 다시 들어요' : '보이스톡 소리를 껐어요 · 내 마이크는 그대로예요', 'info');
}

// ── 0.3초마다: 방이 바뀌었나 · 끊겼나 · 누가 말하나 ──
let quietAt = {};
function tick() {
  const code = D.room();
  if (code !== seen) {
    seen = code; list = []; loud.clear();
    if (code) D.ask('talk:who', {}).then((r) => { if (r && r.ok && D.room() === code) { list = r.list; redraw(); } else if (seen === code && D.room() === code) setTimeout(() => { seen = null; }, 1500); });
  }
  if (!call) return;
  if (!code) { leave(true); return; }
  if (code !== call.code) call.rejoin = true; // 토너먼트에서 테이블을 옮김 → 새 테이블 보이스톡으로
  if (call.rejoin && D.socket.connected && !joining && Date.now() > (call.next || 0)) {
    const c = call;
    if (c.tries++ > 12) { c.why = '보이스톡 연결이 끊겼어요 · 다시 눌러 주세요'; leave(true); return; }
    c.next = Date.now() + 2500; joining = true;
    enter().then((ok) => { joining = false; if (call === c && !ok) c.rejoin = true; redraw(); });
    return;
  }
  const t0 = Date.now(), before = [...loud].sort().join();
  for (const p of call.peers.values()) {
    let s = null; try { s = p.pc.getReceivers()[0].getSynchronizationSources()[0]; } catch {}
    if (s && s.timestamp !== p.stamp && s.audioLevel > LOUD) quietAt[p.id] = t0 + 600; // 말끝마다 깜빡이지 않게 조금 더 켜 둠
    if (s) p.stamp = s.timestamp;
    if (quietAt[p.id] > t0 && !p.audio.muted) loud.add(p.id); else loud.delete(p.id);
  }
  if ([...loud].sort().join() !== before) {
    syncSeats();
    document.querySelectorAll('#talk-panel [data-tk]').forEach((el) => el.classList.toggle('loud', loud.has(el.dataset.tk)));
  }
}

export function init(deps) {
  D = deps;
  D.socket.on('talk:list', (d) => {
    if (!d || d.code !== D.room()) return;
    list = d.list || []; seen = d.code;
    if (call) for (const k of [...call.peers.keys()]) if (!list.some((x) => x.k === k)) closePeer(k);
    for (const id of [...loud]) if (!list.some((x) => x.id === id)) loud.delete(id);
    redraw();
  });
  D.socket.on('talk:signal', onSignal);
  D.socket.on('talk:bye', () => { if (call) { call.why = '다른 창에서 보이스톡에 들어가서 여기는 나왔어요'; leave(true); } });
  D.socket.on('disconnect', () => { if (call) call.rejoin = true; seen = null; });
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('#talk-btn, [data-talk]');
    if (!b) return;
    e.preventDefault();
    const a = b.dataset.talk;
    if (a === 'mic' || a === 'mic1') toggleMic(a === 'mic1');
    else if (a === 'hear' || a === 'hear1') toggleHear(a === 'hear1');
    else if (a === 'leave') leave();
    else if (call) openPanel(); else askFirst();
  });
  // 브라우저가 소리를 막았으면 화면을 한 번 누를 때 다시 튼다
  document.addEventListener('pointerup', () => { if (call) for (const p of call.peers.values()) if (p.blocked) { p.blocked = false; play(p); } }, true);
  // 전화가 오거나 다른 앱에 다녀와 마이크가 끊겼으면 돌아왔을 때 다시 연다
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden || !call) return;
    for (const p of call.peers.values()) play(p);
    const c = call, t = track();
    if (c.mic && t && t.readyState === 'ended') {
      try { const s = await openMic(); if (call !== c) { stopStream(s); return; } c.stream = s; await feed(); } catch { c.mic = false; D.socket.emit('talk:mic', { on: false }); redraw(); }
    }
  });
  window.addEventListener('pagehide', (e) => { if (call && !e.persisted) stopStream(call.stream); });
  setInterval(tick, TICK_MS);
}
/** 시험용: 지금 연결 상태 */
export const debug = () => (call ? { mic: call.mic, hear: call.hear, peers: [...call.peers.values()].map((p) => ({ id: p.id, state: p.state, pc: p.pc.connectionState, muted: p.audio.muted, playing: !p.audio.paused })) } : null);
