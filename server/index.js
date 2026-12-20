'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const { Room, RoomError, sanitizeSettings, makeCode, guestNameCheck, botStack, capStartChips, wonRateOf } = require('./room');
const wonLimit = require('./won-limit'); // 실제 돈 하루 한도 — 사장님 아이디만 정함 (12/14)
const { isOwnerName } = require('./masters');
const { createMtt } = require('./mtt');
const { createAccounts, hashPassword } = require('./accounts');
const { createSite } = require('./site');
const { createWonDaily, validDev } = require('./won-daily');
const { createWonHistory } = require('./won-history');
const { createTourneyHistory } = require('./tourney-history');
const { createCashHistory, friendBoard } = require('./cash-history');
const { createPlayerNotes } = require('./player-notes');
const { createAdmin } = require('./admin');
const { createRankings } = require('./rankings');
const { createSunggu } = require('./sunggu');
const { createHoldemPro } = require('./holdem-pro');
const { createLbPvp } = require('./langbang-pvp');
const { createPush, createPushStore } = require('./push');
const { createHandoff, createPair, PAIR_OK } = require('./handoff');

const ROOM_TTL_MS = 12 * 60 * 60 * 1000; // 12시간 아무 일 없으면 방 정리
// 과부하 방지: 전체 방 수, 연습 방 수, 한 사람(IP)이 동시에 가진 방 수, 방 만들기 간격
const LIMITS = { rooms: 300, practiceRooms: 60, roomsPerIp: 6, createGapMs: 3000, emptyRoomMs: 5 * 60 * 1000 }; // emptyRoomMs: 사람이 다 나간 친구 방을 지우기까지
const PRACTICE_IDLE_MS = 15 * 60 * 1000;

function lanUrls(port) {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) out.push(`http://${a.address}:${port}`);
    }
  }
  // 사설망(192.168.*, 10.*, 172.16~31.*) 우선
  const score = (u) => (/\/\/192\.168\./.test(u) ? 0 : /\/\/10\./.test(u) ? 1 : /\/\/172\./.test(u) ? 2 : 3);
  return out.sort((a, b) => score(a) - score(b));
}

// wonHeal: 하루 장부가 실제 기록보다 크게 남아 있으면 읽을 때 바로잡음 · bootGuard: 배포 때 예전 서버가 꺼지면서 새 서버 장부를 덮어쓰지 않게 (둘 다 실서버에서만 기본으로 켬)
function createServer({ port = 3000, dataFile = null, publicUrl = process.env.PUBLIC_URL || '', pace = 1, limits = {}, accounts = null, now = Date.now, lbpvp = {}, push: pushOpt = {}, handoff: handoffOpt = {}, pair: pairOpt = {}, wonHeal = !!process.env.RENDER, bootGuard = !!process.env.RENDER, wonCarryFix = !!process.env.RENDER } = {}) {
  const LIM = { ...LIMITS, ...limits };
  const acct = accounts || createAccounts({ file: dataFile ? path.join(path.dirname(dataFile), 'accounts.json') : null });
  // 공지 · 출석 · 계정 관리 · 건의함 · 점검 모드 (server/site.js)
  const site = createSite({ acct, file: dataFile ? path.join(path.dirname(dataFile), 'site.json') : null, now });
  // 찬덤 홀덤: 지갑 · 연습 테이블 · 실력 티어 (server/holdem-pro.js)
  const pro = createHoldemPro({ kv: { get: (k) => Promise.resolve(site.ready).then(() => site.store.getKv(k)), set: (k, v) => Promise.resolve(site.ready).then(() => site.store.setKv(k, v)) }, now });
  // 실제 돈 방 하루 상한: 한 아이디가 하루(한국 날짜)에 넣는 돈 · 모든 방 합산 (server/won-daily.js)
  //  금액은 server/won-limit.js — 기본 3만 원(12/12) · 12/14부터 사장님 아이디만 모든 사람 한도와 자기 한도를 정함 (저장소 'wonLimit')
  wonLimit.init({ get: (k) => Promise.resolve(site.ready).then(() => site.store.getKv(k)), set: (k, v) => Promise.resolve(site.ready).then(() => site.store.setKv(k, v)) });
  const wonDaily = createWonDaily({ now, kv: { get: (k) => Promise.resolve(site.ready).then(() => site.store.getKv(k)), set: (k, v) => Promise.resolve(site.ready).then(() => site.store.setKv(k, v)) } });
  // 실제 돈 기록: 앉았다 일어날 때마다 넣은 돈 · 가지고 나간 돈 (아이디별 · server/won-history.js)
  const wonHistory = createWonHistory({ now, kv: { get: (k) => Promise.resolve(site.ready).then(() => site.store.getKv(k)), set: (k, v) => Promise.resolve(site.ready).then(() => site.store.setKv(k, v)) } });
  // 친구 토너먼트 기록: '방 만들기'로 만든 토너먼트 순위 · 리바인 횟수 · 상품 (server/tourney-history.js)
  const tourneyHistory = createTourneyHistory({ now, kv: { get: (k) => Promise.resolve(site.ready).then(() => site.store.getKv(k)), set: (k, v) => Promise.resolve(site.ready).then(() => site.store.setKv(k, v)) } });
  // 친구 일반 게임 기록: '방 만들기'로 만든 일반 게임이 끝날 때마다 정산표(넣은 칩 · 가지고 나간 칩 · 리바인) → 친구 순위 · 승률 (server/cash-history.js)
  const cashHistory = createCashHistory({ now, kv: { get: (k) => Promise.resolve(site.ready).then(() => site.store.getKv(k)), set: (k, v) => Promise.resolve(site.ready).then(() => site.store.setKv(k, v)) } });
  // 상대 메모 · 색깔 표시: 쓴 사람만 봄 · 로그인한 사람은 계정마다 저장 (server/player-notes.js)
  const playerNotes = createPlayerNotes({ now, kv: { get: (k) => Promise.resolve(site.ready).then(() => site.store.getKv(k)), set: (k, v) => Promise.resolve(site.ready).then(() => site.store.setKv(k, v)) } });
  // ── 찬덤 홀덤 정기 토너먼트: 매일 밤 9시(한국 시간) · 10분 전에 방이 열리고 알림 · 9시에 자동 시작 ──
  const KST = 9 * 3600e3;
  function dailyTimes(t = now()) {
    const d = new Date(t + KST);
    let start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), pro.DAILY.hour) - KST;
    if (t > start + 30 * 60e3) start += 86400e3; // 시작하고 30분 지나면 다음 날 것
    return { start, open: start - pro.DAILY.openMin * 60e3, id: new Date(start + KST).toISOString().slice(0, 10) };
  }
  let dailyRoom = null;
  function dailyInfo() {
    const tm = dailyTimes();
    const r = dailyRoom && rooms.get(dailyRoom) ? rooms.get(dailyRoom) : null;
    return { start: tm.start, open: tm.open, code: r ? r.code : null, phase: r ? r.phase : null, players: r ? r.seated.length : 0, prizes: pro.DAILY.prizes, startChips: pro.DAILY.startChips, levelMinutes: 5 };
  }
  function dailyTick() {
    const t = now(); const tm = dailyTimes(t);
    let r = dailyRoom ? rooms.get(dailyRoom) : null;
    if (r && r.dailyId !== tm.id && r.phase === 'lobby') r = null; // 지난 날 방
    if (!r && t >= tm.open && t < tm.start) {
      let code; do { code = makeCode(); } while (rooms.has(code));
      const settings = sanitizeSettings({ game: 'holdem', mode: 'tournament', startChips: pro.DAILY.startChips, sb: 25, bb: 50, levelMinutes: 5, maxPlayers: 30, tableSize: 9, reentryLevels: 2, rebuyMax: 1, minPlayers: 2, turnSeconds: 25, approval: false, password: '', prizes: ['상금 30,000칩', '상금 15,000칩', '상금 7,000칩', ''] });
      r = new Room({ code, settings, pace });
      r.isDaily = true; r.dailyId = tm.id; r.dailyStart = tm.start;
      wire(r); rooms.set(code, r); dailyRoom = code;
      r.pushFeed(`🏆 ${tm.id} 정기 토너먼트 · 9시 정각에 자동으로 시작해요 · 1~3등 상금은 지갑으로`);
      push.broadcastOpt('holdemTour', { url: '/holdem/r/' + code }).catch(() => {});
      scheduleSave();
    }
    if (r && r.isDaily && r.phase === 'lobby' && !r.tourney && t >= (r.dailyStart || tm.start)) {
      const seated = r.seated.filter((p) => !p.isBot);
      if (seated.length >= 2) {
        for (const p of r.seated) p.ready = true;
        if (!r.get(r.hostId) || r.get(r.hostId).role !== 'player') r.hostId = seated[0].id;
        try { r.start(r.hostId); broadcast(r); } catch (e) { console.error('[daily]', e.message); }
      } else if (t >= (r.dailyStart || tm.start) + 5 * 60e3) {
        r.pushFeed('사람이 모자라 오늘 정기 토너먼트는 쉬어요 · 내일 밤 9시에 다시 열려요');
        r.isDaily = false; dailyRoom = null; broadcast(r);
      }
    }
  }
  const dailyTimer = setInterval(() => { try { dailyTick(); } catch (e) { console.error('[daily]', e); } }, 20 * 1000);
  dailyTimer.unref();
  // 비상 비밀번호 재설정: 서버 환경 변수 RESET_USER(아이디) · RESET_PASSWORD(새 비밀번호, 6자 이상)를 넣고 배포하면
  // 켜질 때 한 번 바꾸고 그 계정의 모든 기기를 로그아웃한다. 로그인되면 두 변수를 지우고 다시 배포할 것.
  // RESET_PASSWORD 없이 RESET_USER 만 넣으면 서버가 임시 비밀번호를 만들어 로그에 한 번만 찍는다.
  // 같은 설정으로는 한 번만 실행된다(재시작해도 다시 안 바꿈). 다시 하려면 RESET_ID 값을 바꾼다.
  site.bootstrapMasterRecovery([...require('./masters').masterList()]).catch((e) => console.error('[master] 복구 코드 준비 실패:', e.message));
  const resetUser = String(process.env.RESET_USER || '').trim().toLowerCase();
  const resetPass = String(process.env.RESET_PASSWORD || '');
  if (resetUser && (!resetPass || (resetPass.length >= 6 && resetPass.length <= 64))) {
    const key = `${resetUser}:${process.env.RESET_ID || '1'}:${resetPass ? 'set' : 'auto'}`;
    site.ready.then(async () => {
      const u = await acct.store.byName(resetUser);
      if (!u) { console.warn('[reset] 없는 아이디:', resetUser); return; }
      let temp = null;
      await acct.exclusive(async () => {
        const cur = await acct.store.byId(u.id);
        const meta = site.metaOf(cur);
        if (meta.envReset === key) return;
        const pw = resetPass || (temp = require('crypto').randomBytes(6).toString('base64url'));
        await site.store.setPass(u.id, hashPassword(pw));
        await site.saveMeta(cur, { ...meta, tv: (meta.tv | 0) + 1, envReset: key });
      });
      if (temp) console.log(`[reset] ${resetUser} 임시 비밀번호: ${temp}  — 로그인 후 비밀번호를 바꾸고 RESET_USER 를 지우세요`);
      else console.log('[reset] 처리 완료(또는 이미 처리됨):', resetUser);
    }).catch((e) => console.error('[reset] 실패:', e.message));
  }
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, { pingInterval: 10000, pingTimeout: 8000, maxHttpBufferSize: 256 * 1024 }) // 무전(음성 토막 최대 240KB)가 들어오도록;
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "frame-ancestors 'none'",
    });
    next();
  });
  const rooms = new Map();
  // 여러 테이블 토너먼트 (server/mtt.js): 새 테이블 방 만들기 · 사람을 옮기면 그 사람 화면도 새 방으로
  const mtt = createMtt({
    rooms,
    makeTable(main, no) {
      let code;
      do { code = makeCode(); } while (rooms.has(code));
      const t = new Room({ code, settings: { ...main.settings, maxPlayers: main.settings.tableSize }, pace });
      t.phase = 'playing';
      t.tourney = { startedAt: main.tourney.startedAt, level: main.tourney.level, busted: [], result: null, entrants: 0, mainCode: main.code, tableNo: no };
      t.creatorIp = main.creatorIp;
      t.creatorUserId = main.creatorUserId || null;
      wire(t);
      rooms.set(code, t);
      return t;
    },
    onMoved(from, p, to) {
      const sockets = io.sockets.adapter.rooms.get('room:' + from.code);
      for (const sid of sockets ? [...sockets] : []) {
        const s = io.sockets.sockets.get(sid);
        if (!s || s.data.playerId !== p.id) continue;
        s.leave('room:' + from.code);
        s.join('room:' + to.code);
        s.data.code = to.code;
        s.emit('room:moved', { code: to.code, playerId: p.id, token: p.token, tableNo: to.tourney.tableNo });
      }
      setImmediate(() => { broadcast(from); broadcast(to); });
    },
  });


  // ── 저장/복구 ─────────────────────────────────────
  // 방은 메모리에 있다. 배포(재시작)해도 게임이 끊기지 않게 스냅숏을 남긴다:
  //  · DATABASE_URL 이 있으면 PostgreSQL 표 rooms_snapshot (배포 서버는 디스크가 매번 새로 만들어짐)
  //  · 없으면 data/rooms.json (로컬·테스트)
  //  바뀌었으면 10초에 한 번 + 꺼질 때(SIGTERM) 저장. 켜질 때 10분 안의 스냅숏만 복구.
  //  (12/18: 예전엔 바뀔 때마다 0.3초 뒤에 방 전체(150KB 넘음)를 통째로 저장해서, 게임 중엔 1초에 몇 번씩 DB 로 보냈다
  //   → Render 전송량의 대부분(이번 달 47GB). 배포 때는 꺼지기 직전에 저장하니 이어받는 데는 그대로)
  const pool = acct.store && acct.store.pool;
  const SNAP_MAX_AGE_MS = 10 * 60 * 1000;
  let saveTimer = null;
  let dirty = false;
  let saving = Promise.resolve();
  const snapshot = () => ({ savedAt: Date.now(), rooms: [...rooms.values()].map((r) => r.serialize()) });
  async function writeSnapshot() {
    const data = snapshot();
    if (pool) {
      await pool.query(`INSERT INTO rooms_snapshot (id, data, saved_at) VALUES ('rooms', $1, $2)
        ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, saved_at = EXCLUDED.saved_at`, [JSON.stringify(data), data.savedAt]);
    } else if (dataFile) {
      fs.mkdirSync(path.dirname(dataFile), { recursive: true });
      fs.writeFileSync(dataFile + '.tmp', JSON.stringify(data));
      fs.renameSync(dataFile + '.tmp', dataFile);
    }
  }
  function saveNow() {
    dirty = false;
    saving = saving.then(writeSnapshot).catch((e) => console.error('[rooms] 저장 실패:', e.message));
    return saving;
  }
  function scheduleSave() {
    if (!dataFile && !pool) return;
    dirty = true; // 저장은 아래 10초마다 (바뀌었을 때만)
  }
  const periodic = (dataFile || pool) ? setInterval(() => { if (dirty) saveNow(); }, 10 * 1000) : null;
  if (periodic && periodic.unref) periodic.unref();
  function restoreFrom(data) {
    const list = Array.isArray(data) ? data : (data && data.rooms) || [];
    const savedAt = Array.isArray(data) ? Date.now() : Number(data && data.savedAt) || 0;
    if (!Array.isArray(data) && Date.now() - savedAt > SNAP_MAX_AGE_MS) { console.log('[rooms] 스냅숏이 10분보다 오래돼서 건너뜀'); return; }
    for (const obj of list) {
      try {
        if (Date.now() - obj.touchedAt > ROOM_TTL_MS) continue;
        if (rooms.has(obj.code)) continue;
        const r = Room.restore(obj);
        wire(r);
        rooms.set(r.code, r);
      } catch (e) { console.error('[rooms] 방 복구 실패:', obj && obj.code, e.message); }
    }
    console.log(`저장된 방 ${rooms.size}개를 복구했어요`);
  }
  let roomsReady = Promise.resolve();
  let roomsLoadOk = !pool; // 저장해 둔 방을 제대로 읽었나 (못 읽었으면 하루 장부 바로잡기 · 다시 저장을 안 함)
  if (pool) {
    roomsReady = acct.ready.then(async () => {
      await pool.query('CREATE TABLE IF NOT EXISTS rooms_snapshot (id TEXT PRIMARY KEY, data JSONB NOT NULL, saved_at BIGINT NOT NULL)');
      const r = await pool.query("SELECT data FROM rooms_snapshot WHERE id = 'rooms'");
      roomsLoadOk = true;
      if (r.rows[0]) restoreFrom(r.rows[0].data);
    }).catch((e) => console.error('[rooms] 스냅숏 읽기 실패:', e.message));
  } else if (dataFile && fs.existsSync(dataFile)) {
    roomsLoadOk = false;
    try { restoreFrom(JSON.parse(fs.readFileSync(dataFile, 'utf8'))); roomsLoadOk = true; }
    catch (e) { console.error('저장 파일을 읽지 못했어요:', e.message); }
  }
  /** 한 번만: 그날 장부를 '실제로 잃은 돈' 기준으로 다시 맞춘다 (사장님 12/08: 2천 잃었는데 1만 원 사용, 오전에 5만 넣은 사람 못 들어감)
   *  = 그날 기록(넣은 돈 − 가지고 나간 돈) + 지금 테이블에 걸린 칩 · 기존 장부보다 적을 때만 낮춤 (딴 돈은 그대로) */
  async function fixWonLedger(day) {
    await roomsReady; await wonDaily.ready; await wonHistory.ready;
    if (wonDaily.today() !== day) return { skipped: 'day' };
    const kvGet = (k) => Promise.resolve(site.ready).then(() => site.store.getKv(k)).catch(() => null);
    if ((await kvGet('wonDailyFix')) === day) return { skipped: 'done' };
    const want = { ...wonHistory.dayNets(day) };
    for (const r of rooms.values()) {
      const rate = r.wonPerChip();
      if (!(rate > 0) || r.phase !== 'playing' || r.isTournament || r.settings.game === 'omok') continue;
      for (const p of r.players) {
        if (p.isBot || !p.userId || p.leaving || !((p.riskIn || 0) > 0)) continue;
        p.riskDay = day; p.riskDayIn = p.riskIn; // 테이블에 걸린 칩은 오늘 넣은 것으로 (나갈 때 그대로 돌려 적힘)
        want[p.userId] = (want[p.userId] || 0) + p.riskIn * rate;
      }
    }
    const cur = wonDaily.all();
    const changed = [];
    for (const id of new Set([...Object.keys(cur), ...Object.keys(want)])) {
      const before = cur[id] || 0;
      const next = Math.round(Math.min(before, want[id] || 0));
      if (next !== before) { wonDaily.set(id, next); changed.push({ id, before, next }); }
    }
    await wonDaily.flush();
    await Promise.resolve(site.ready).then(() => site.store.setKv('wonDailyFix', day)).catch(() => {});
    console.log(`[wonDaily] ${day} 장부 바로잡기: ${changed.length}명`);
    return { changed };
  }
  if (process.env.RENDER) fixWonLedger('2026-12-08').catch((e) => console.error('[wonDaily] 바로잡기 실패:', e.message));

  // ── 하루 장부 바로잡기 (12/08 준영 님: 실제로는 1천 원쯤 잃었는데 '오늘 한도 다 씀'으로 나옴) ──
  // 배포 때 새 서버가 켜진 뒤에도 예전 서버가 잠깐 더 돌다가 꺼지면서 자기 장부(옛 값)로 저장소를 덮어써서, 다음 배포 때 옛 값이 되살아났다.
  // 그래서 장부 값이 '그날 넣은 돈의 최대치'보다 크면 그만큼 낮춘다 (올리지는 않음):
  //   그날 기록(넣은 돈 − 가지고 나간 돈) + 지금 앉아 있는 방에 그날 넣은 돈 + 아직 안 끝난 실제 돈 토너먼트에 그날 낸 참가비
  //   (장부는 늘 이 값 이하 — 앉을 때 장부와 앉은 칩을 같이 적고, 일어날 때 장부와 기록을 같이 적기 때문)
  function wonBound(userId, day) {
    let b = wonHistory.dayNet(userId, day);
    const tours = new Set();
    for (const r of rooms.values()) {
      const rate = r.wonPerChip ? r.wonPerChip() : 0;
      if (!(rate > 0)) continue;
      if (r.isTournament) { const m = r.tourneyMain(); if (m && m.tourney) tours.add(m.tourney); continue; }
      for (const p of r.players || []) {
        if (p && !p.isBot && p.userId === userId && p.riskDay === day && p.riskDayIn > 0) b += p.riskDayIn * rate;
      }
    }
    for (const t of tours) {
      if (!t.ledger || t.ledgerDone) continue;
      const e = t.ledger[userId];
      if (e && e.day === day && e.dayIn > 0) b += e.dayIn;
    }
    return b;
  }
  /** 한 번만 (12/12 하루 한도를 5만 원 고정으로 바꿀 때): 지난날에서 넘어온 딴 돈을 오늘 장부에서 없앤다
   *  (사장님 12/12: 딴 돈이 다음 날로 계속 넘어가 한도가 계속 풀림 → 하루 5만 원 고정, 딴 사람은 그날만 풀림)
   *  장부가 마이너스(딴 돈)인 사람만: 오늘 기록 기준(wonBound = 오늘 기록 + 앉아 있는 방 + 진행 중 토너먼트)보다 더 마이너스인 몫이 지난날에서 넘어온 몫 → 없앰
   *  오늘 딴 돈 · 잃은 돈 기록은 그대로 둠 · 저장소에 'wonCarryOff' 를 적어 두 번 하지 않음 */
  async function dropWonCarry() {
    await roomsReady; await wonDaily.ready; await wonHistory.ready;
    if (!roomsLoadOk || !wonHistory.loadOk() || !wonDaily.loadOk()) return { skipped: 'load' };
    const kvGet = (k) => Promise.resolve(site.ready).then(() => site.store.getKv(k));
    let done;
    try { done = await kvGet('wonCarryOff'); } catch (e) { return { skipped: 'load' }; }
    if (done) return { skipped: 'done' };
    const day = wonDaily.today();
    const changed = [];
    for (const [id, cur] of Object.entries(wonDaily.all())) {
      if (!(cur < 0)) continue;
      let b;
      try { b = wonBound(id, day); } catch (e) { continue; }
      if (!Number.isFinite(b)) continue;
      const next = Math.round(Math.max(cur, Math.min(0, b)));
      if (next !== Math.round(cur)) { wonDaily.set(id, next); changed.push({ id, before: Math.round(cur), next }); }
    }
    await wonDaily.flush();
    await Promise.resolve(site.ready).then(() => site.store.setKv('wonCarryOff', day)).catch(() => {});
    console.log(`[wonDaily] 지난날 딴 돈 없앰 (${day}): ${changed.length}명`);
    return { day, changed };
  }
  if (wonCarryFix) dropWonCarry().catch((e) => console.error('[wonDaily] 지난날 딴 돈 없애기 실패:', e.message));
  let healTimer = null;
  if (wonHeal) {
    // 방 · 장부 · 기록을 다 읽은 뒤에만 켠다 (읽기 전에 켜면 앉아 있는 칩을 못 봐서 장부를 잘못 낮춤)
    Promise.all([roomsReady, wonDaily.ready, wonHistory.ready]).then(() => {
      if (!roomsLoadOk || !wonHistory.loadOk()) { console.log('[wonDaily] 방이나 기록을 못 읽어서 장부 바로잡기는 끔'); return; }
      wonDaily.setBound(wonBound);
      const n = wonDaily.healAll();
      if (n) console.log(`[wonDaily] 켤 때 장부 바로잡음: ${n}명`);
      healTimer = setInterval(() => { try { wonDaily.healAll(); } catch (e) { console.error('[wonDaily] 바로잡기 실패:', e.message); } }, 60 * 1000);
      if (healTimer.unref) healTimer.unref();
    }).catch((e) => console.error('[wonDaily] 바로잡기 켜기 실패:', e.message));
  }

  // ── 배포 때 겹치는 두 서버: 새 서버가 켜지면 저장소에 서버 번호를 적는다 ──
  // 예전 서버는 꺼질 때 이 번호가 자기 것이 아니면 마지막 저장을 건너뛴다 (새 서버가 이미 읽어 간 뒤라 옛 값으로 덮기만 함).
  // 새 서버는 켜지고 45초 · 2분 · 5분 뒤에 자기 상태를 한 번 더 저장한다 (예전 서버가 그 사이 덮어쓴 것을 되돌림).
  // 친구 기록(토너먼트 · 일반 게임)은 저장할 때마다 저장소 것과 합치므로, 다시 저장하면 예전 서버가 남긴 기록도 함께 남는다.
  // kv 에 저장하는 새 상태를 만들면 아래 다시 저장 목록에도 넣을 것.
  const bootId = require('crypto').randomUUID();
  let bootOk = false;
  const kvRaw = { get: (k) => Promise.resolve(site.ready).then(() => site.store.getKv(k)), set: (k, v) => Promise.resolve(site.ready).then(() => site.store.setKv(k, v)) };
  if (bootGuard) kvRaw.set('bootId', { id: bootId, at: Date.now() }).then(() => { bootOk = true; }, (e) => console.error('[boot] 서버 번호 저장 실패:', e.message));
  /** 지금 저장소의 서버 번호가 내 것인가 (못 읽거나 번호를 안 적었으면 내 것으로 봄 = 예전처럼 저장) */
  async function stillMine() {
    if (!bootGuard || !bootOk) return true;
    try { const v = await kvRaw.get('bootId'); return !(v && v.id && v.id !== bootId); } catch (e) { return true; }
  }
  /** 배포 뒤 다시 저장 (켜지고 45초 · 2분 · 5분 뒤) */
  async function reflush() {
    const step = async (name, fn) => { try { await fn(); } catch (e) { console.error(`[boot] 다시 저장 실패 (${name}):`, e.message); } };
    // 합쳐서 저장하는 것: 새 서버가 또 켜졌어도 해도 됨
    await step('토너먼트 기록', async () => { await tourneyHistory.ready; await tourneyHistory.flush(); });
    await step('일반 게임 기록', async () => { await cashHistory.ready; await cashHistory.flush(); });
    try {
      await Promise.all([roomsReady, wonDaily.ready, wonHistory.ready, pro.ready]);
      if (!(await stillMine())) return;
    } catch (e) { console.error('[boot] 다시 저장 실패:', e.message); return; }
    if (roomsLoadOk && (pool || dataFile)) await step('방', () => saveNow());
    if (wonDaily.loadOk()) await step('하루 한도 장부', () => wonDaily.flush());
    if (wonHistory.loadOk()) await step('실제 돈 기록', () => wonHistory.flush());
    await step('홀덤 지갑', () => pro.sync());
  }
  const reflushTimers = [];
  if (bootGuard) {
    for (const ms of [45e3, 120e3, 300e3]) {
      const t = setTimeout(reflush, ms);
      if (t.unref) t.unref();
      reflushTimers.push(t);
    }
  }

  /** 꺼지기 직전(배포): 알리고 · 마지막으로 저장 (새 서버가 이미 켜져 있으면 방 · 장부 · 지갑 저장은 건너뜀) */
  async function shutdown() {
    try { io.emit('server:restarting', { message: '🔧 서버 업데이트 중 — 잠시 후 자동으로 돌아와요' }); } catch {}
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (!(await stillMine())) {
      console.log('[boot] 새 서버가 이미 켜져 있어서 방 · 장부 · 지갑 마지막 저장은 건너뜀 (새 서버 값을 옛 값으로 덮지 않게)');
    } else {
      try { await saveNow(); } catch (e) { console.error('[shutdown] 방 저장 실패:', e.message); }
      try { await pro.flush(); } catch {}
      try { await wonDaily.flush(); } catch {}
      try { await wonHistory.flush(); } catch {}
    }
    // 친구 기록(토너먼트 · 일반 게임)은 저장소 것과 합쳐서 저장하므로 새 서버가 켜져 있어도 저장한다 (방금 끝난 게임이 빠지지 않게)
    try { await tourneyHistory.flush(); } catch {}
    try { await cashHistory.flush(); } catch {}
  }

  function wire(room) {
    room.mtt = mtt;
    room.daily = wonDaily;
    room.wonLog = wonHistory;
    room.onChange = () => broadcast(room);
    room.onRecord = (rec) => {
      if (rec.game === 'omok') {
        acct.recordOmok(rec.a, rec.b, rec.result).then((out) => {
          if (!out) return;
          for (const [userId, v] of Object.entries(out)) {
            const p = room.players.find((x) => x.userId === userId);
            if (p) p.omokRating = v.after;
          }
          if (Object.keys(out).length) { io.to('room:' + room.code).emit('rating', Object.entries(out).map(([userId, v]) => ({ id: (room.players.find((x) => x.userId === userId) || {}).id, ...v }))); broadcast(room); }
        });
      } else if (rec.game === 'tourney') acct.recordTourney(rec.userIds, rec.winnerUserId);
      else if (!rec.redeal) acct.recordHand(rec.game, rec.players, rec.pot, { practice: !!rec.practice }); // AI 연습 판은 순위에서 빠짐
      else acct.recordHand(rec.game, rec.players.map((p) => ({ ...p, won: false, handName: null })), 0, { practice: !!rec.practice });
    };
    room.onEmote = (e) => io.to('room:' + room.code).emit('emote', e);
    // 판마다 실력 지표를 쌓는다 — 홀덤만
    //  · 연습 테이블(지갑으로 들어온 방): 그 사람 (실력 분석 · 티어 · 시즌 순위 · 미션 · 업적)
    //  · 친구 방('방 만들기' 일반 게임 · 토너먼트): 카드를 받은 로그인한 사람 모두 — '친구 방 실력'에만 (순위 · 미션 · 칩과 따로 · 12/09 밤)
    //    (사람이 둘 이상인 판만 — 혼자 AI 상대로 쌓기 막기)
    //  · AI 연습 · 정기전은 뺌
    room.onHand = (h) => {
      if (h.kind) return;
      const w = room.wallet;
      const main = (mtt.mainOf && mtt.mainOf(room)) || room;
      if (w ? !room.handPlayers.includes(w.pid) : (room.practice || room.isDaily || main.isDaily)) return;
      const names = {}; const avatars = {};
      for (const s of h.seats) { const p = room.get(s.id); names[s.id] = p ? p.name : '?'; avatars[s.id] = p ? p.avatar : 1; }
      const meta = { names, avatars, shown: (id) => room.handShown(id) };
      if (w) { pro.recordHand(w.key, h, w.pid, { ...meta, table: w.tableName }); return; }
      const humans = room.handPlayers.map((id) => room.get(id)).filter((p) => p && !p.isBot);
      if (humans.length < 2) return;
      const table = `친구 방 ${main.code || room.code}`;
      for (const p of humans) {
        if (!p.userId) continue; // 손님은 계정이 없어 뺌
        try { pro.recordUserHand(p.userId, p.name, h, p.id, { ...meta, table }); } catch (e) { console.error('[holdem-pro] 친구 방 기록 실패', e.message); }
      }
    };
    // 일반 게임이 끝나면 친구 기록(순위 · 승률)에
    room.onCashEnd = (st, who) => recordFriendCash(room, st, who || {});
    // 정기 토너먼트: 끝나면 1~3등 상금을 지갑으로
    room.onTourneyEnd = (result, who) => {
      if (!room.isDaily) { recordFriendTourney(room, result, who || {}); return; }
      if (room.dailyPaid) return;
      room.dailyPaid = true;
      const title = `${room.dailyId} 정기전 우승`;
      for (const r of (result && result.ranking) || []) {
        const p = room.get(r.id) || (room.allEver || {})[r.id];
        const key = p && p.proKey;
        if (key && r.place <= 3) { const amt = pro.payPrize(key, r.place, title); if (amt) room.pushFeed(`🏆 ${r.place}등 ${r.name}님 상금 ${amt.toLocaleString()}칩 → 지갑`); }
      }
      broadcast(room);
    };
  }
  /** 친구 토너먼트 기록: '방 만들기'로 만든 방만 (정기전 · 연습 테이블 · AI 연습은 뺌) */
  function recordFriendTourney(room, result, who) {
    if (!result || !Array.isArray(result.ranking) || room.isDaily || room.practice || room.wallet) return;
    const main = (mtt.mainOf && mtt.mainOf(room)) || room;
    const pz = room.settings.prizes || [];
    const last = result.ranking.length;
    const prizeOf = (place) => (place <= 3 && pz[place - 1]) || (place === last && place > 1 && pz[3]) || ''; // 화면(tourneyPrizeOf)과 같은 규칙
    const host = main.get && main.get(main.hostId);
    tourneyHistory.record({
      code: main.code, at: result.at, game: room.settings.game || 'holdem', by: main.creatorUserId || room.creatorUserId || null, hostName: host ? host.name : '',
      startChips: room.settings.startChips || 0, rebuyMax: result.rebuyOn ? result.rebuyMax || 0 : 0,
      rows: result.ranking.map((r) => ({ place: r.place, name: r.name, uid: (who[r.id] && who[r.id].uid) || null, bot: !!(who[r.id] && who[r.id].bot), rebuys: r.rebuys || 0, prize: prizeOf(r.place), paid: r.paid || 0, won: r.won || 0 })),
      money: result.money || null, // 실제 돈 토너먼트: 참가비 · 상금 합계 · 나누기
    });
  }
  /** 친구 일반 게임 기록: '방 만들기'로 만든 방만 (정기전 · 연습 테이블 · AI 연습은 뺌) */
  function recordFriendCash(room, st, who) {
    if (!st || !Array.isArray(st.rows) || room.isDaily || room.practice || room.wallet || room.isTournament) return;
    const host = room.get && room.get(room.hostId);
    cashHistory.record({
      code: room.code, at: st.at, game: room.settings.game || 'holdem', by: room.creatorUserId || null, hostName: host ? host.name : '',
      hands: st.hands || 0, rate: room.wonPerChip(), bots: !!st.bots,
      rows: st.rows.map((r) => ({ name: r.name, uid: (who[r.id] && who[r.id].uid) || null, bot: !!(who[r.id] && who[r.id].bot), in: r.buyIn || 0, out: r.out || 0, rebuys: r.rebuys || 0, left: !!r.left, hp: r.hp || 0, hw: r.hw || 0 })),
      transfers: st.transfers || [],
    });
  }
  /** 연습 테이블에서 나가거나 방이 닫히면 남은 칩을 지갑으로 */
  function walletOut(room, p) {
    const w = room && room.wallet;
    if (!w || w.done) return;
    const me = p || room.players.find((x) => x.id === w.pid);
    if (!me) return;
    w.done = true;
    pro.cashOut(w.key, (me.stack || 0) + (me.pendingRebuy || 0));
  }

  function broadcast(room) {
    const sockets = io.sockets.adapter.rooms.get('room:' + room.code);
    if (sockets) {
      for (const sid of sockets) {
        const s = io.sockets.sockets.get(sid);
        if (!s) continue;
        if (s.data.pendingId) {
          const still = room.pending.find((p) => p.id === s.data.pendingId);
          const admitted = room.get(s.data.pendingId);
          if (admitted) {
            s.data.playerId = admitted.id;
            s.data.pendingId = null;
            room.connect(admitted.id);
            s.emit('joined', { code: room.code, playerId: admitted.id, token: admitted.token });
          } else if (!still) {
            s.emit('rejected', { message: '방장이 참가를 거절했어요' });
            s.leave('room:' + room.code);
            s.data.pendingId = null;
            continue;
          } else continue;
        }
        const pid = s.data.playerId;
        if (!pid) continue;
        const p = room.get(pid);
        if (!p) {
          const note = room.leftNote && room.leftNote[pid];
          if (note) delete room.leftNote[pid];
          s.emit('kicked', { message: note || '방에서 나왔어요' });
          s.leave('room:' + room.code);
          s.data.playerId = null;
          continue;
        }
        s.emit('state', room.viewFor(pid));
      }
    }
    scheduleSave();
  }

  // 오래된 방 정리
  const sweeper = setInterval(() => {
    const t = Date.now();
    for (const [code, r] of rooms) {
      // 연습 방은 사람이 떠나고 15분 지나면 정리
      const idle = r.practice && !r.players.some((p) => !p.isBot && p.connected);
      if (t - r.touchedAt > ROOM_TTL_MS || (idle && t - r.touchedAt > PRACTICE_IDLE_MS)) { walletOut(r); r.cashOutAll(); r.clearAllTimers(); rooms.delete(code); }
    }
  }, 2 * 60 * 1000);
  sweeper.unref();

  // 운영자: 방 닫기 / 한 사람 내보내기
  function closeRoom(code, message) {
    const room = rooms.get(code);
    if (!room) return false;
    const sockets = io.sockets.adapter.rooms.get('room:' + code);
    for (const sid of sockets ? [...sockets] : []) {
      const s = io.sockets.sockets.get(sid);
      if (!s) continue;
      s.emit('kicked', { message });
      s.leave('room:' + code);
      s.data.playerId = null; s.data.pendingId = null;
    }
    walletOut(room);
    room.cashOutAll();
    room.clearAllTimers();
    rooms.delete(code);
    scheduleSave();
    return true;
  }
  /** 같은 아이디가 다른 친구 방(하루 한도 방)에 아직 앉아 있으면 그 방에서 나오게 한다
   *  → 나가기를 안 누르고 링크로 다른 방에 들어가도, 들고 있던 칩이 하루 한도에 돌려 적힘 */
  function leaveOtherRooms(user, keepCode) {
    if (!user || !user.id) return;
    for (const [code, r] of rooms) {
      if (code === keepCode || r.isTournament || r.practice || r.wallet || !(r.wonPerChip() > 0)) continue;
      const p = r.players.find((x) => !x.isBot && !x.leaving && x.userId === user.id);
      if (!p) continue;
      try {
        r.leftNote = { ...(r.leftNote || {}), [p.id]: '다른 방에 들어가서 이 방에서 나왔어요 · 들고 있던 칩은 하루 한도에 돌려 적었어요' };
        r.leave(p.id, '다른 방으로 옮겨 나갔어요');
        if (!closeIfEmpty(r)) broadcast(r);
      } catch (e) { console.error('[leaveOtherRooms]', e); }
    }
  }
  // 사람이 모두 나간 방: 연습 방은 바로, 친구 방은 잠깐(5분) 기다렸다가 그래도 비어 있으면 지운다
  function closeIfEmpty(room) {
    if (!room.isEmpty) return false;
    if (room.practice) { walletOut(room); room.clearAllTimers(); rooms.delete(room.code); return true; }
    room.setTimer('empty', LIM.emptyRoomMs, () => {
      if (!(room.isEmpty && rooms.get(room.code) === room)) return;
      // 여러 테이블 토너먼트의 본 방은 다른 테이블이 아직 하는 중이면 안 지운다 (참가비 장부 · 파이널 테이블이 여기)
      const g = mtt.groupOf && mtt.groupOf(room);
      if (g && g.main === room.code && g.tables.length > 1 && room.phase === 'playing') return;
      room.cashOutAll(); // 끝나기 전에 비어 버린 실제 돈 토너먼트: 참가비는 없던 걸로 (일반 게임은 나갈 때 이미 정산됨)
      room.clearAllTimers(); rooms.delete(room.code);
    });
    return false;
  }
  function kickPlayer(code, id, reason) {
    const room = rooms.get(code);
    const p = room && room.get(id);
    if (!p) return false;
    p.kicked = true;
    room.leave(id, reason);
    p.token = null;
    if (room.isEmpty) closeRoom(code, '방이 닫혔어요');
    else broadcast(room);
    return true;
  }

  // ── HTTP ──────────────────────────────────────────
  const pub = path.join(__dirname, '..', 'public');
  // 그림 · 소리 · 영상: 파일 '내용'으로 이름표(ETag)를 붙인다 — 배포마다 수정 시각이 바뀌어 전부 다시 받던 문제 (Render 무료 전송량 5GB를 4일 만에 다 씀)
  //  하루는 폰에 저장해 두고, 그 뒤엔 바뀐 파일만 다시 받는다 (안 바뀌었으면 304 — 거의 0바이트)
  const MEDIA = /\.(webp|png|jpe?g|gif|svg|mp3|ogg|wav|mp4|webm|woff2?)$/i, etags = new Map();
  app.use((req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !MEDIA.test(req.path)) return next();
    let rel; try { rel = decodeURIComponent(req.path); } catch { return next(); }
    const file = path.join(pub, rel);
    if (!file.startsWith(pub + path.sep)) return next();
    let tag = etags.get(file);
    if (tag === undefined) { try { tag = '"' + require('crypto').createHash('sha1').update(fs.readFileSync(file)).digest('base64url').slice(0, 20) + '"'; } catch { tag = null; } etags.set(file, tag); }
    if (!tag) return next();
    res.set('Cache-Control', 'public, max-age=21600, stale-while-revalidate=86400');
    res.set('ETag', tag);
    if (req.headers['if-none-match'] === tag) return res.status(304).end();
    res.sendFile(file, { etag: false, lastModified: false, headers: { 'Cache-Control': 'public, max-age=21600, stale-while-revalidate=86400', ETag: tag } });
  });
  // 아이폰 홈 화면 아이콘이 사파리의 로그인 · 칩을 이어받게 (server/handoff.js createPair · public/js/handoff.js pairSetup):
  //  아이폰 사파리 화면은 설치 정보 주소에 ?pair=기기번호 를 붙여 부른다 → 아이콘이 처음 열 주소(start_url)에 그 번호를 넣어 준다
  //  (앱 이름표 id 는 그대로 · 번호가 없거나 이상하면 원래 파일 그대로)
  {
    const MANI = { '/manifest.webmanifest': 'manifest.webmanifest', '/manifest-holdem.webmanifest': 'manifest-holdem.webmanifest', '/langbang/manifest.webmanifest': path.join('langbang', 'manifest.webmanifest') };
    const maniCache = new Map();
    app.get(Object.keys(MANI), (req, res, next) => {
      const id = typeof req.query.pair === 'string' ? req.query.pair : '';
      if (!PAIR_OK.test(id)) return next();
      let j = maniCache.get(req.path);
      if (!j) { try { j = JSON.parse(fs.readFileSync(path.join(pub, MANI[req.path]), 'utf8')); maniCache.set(req.path, j); } catch { return next(); } }
      const m = { ...j };
      try { const u = new URL(m.start_url || '/', 'https://x'); u.searchParams.set('pair', id); m.start_url = u.pathname + u.search; } catch { return next(); }
      res.set('Cache-Control', 'no-store').type('application/manifest+json').send(JSON.stringify(m));
    });
  }
  app.use(express.static(pub, { extensions: ['html'] }));
  // 웹 푸시 알림 (server/push.js) — VAPID 열쇠가 환경 변수에 있을 때만 켜진다
  const push = createPush({ acct, store: createPushStore({ pool: acct.store.pool || null, file: dataFile ? path.join(path.dirname(dataFile), 'push.json') : null }), now, ...pushOpt });
  app.use('/api/push', push.router(express));
  // 브라우저 옮겨 가기(카톡 → 크롬·사파리): 로그인 · 칩 · 진행 기록을 새 브라우저로 한 번 넘겨주는 10분짜리 보관함 (server/handoff.js)
  app.use('/api/handoff', createHandoff({ now, ...handoffOpt }).router(express));
  // 아이폰 홈 화면 아이콘: 사파리가 올려 둔 로그인 · 칩 · 진행을 새 아이콘이 처음 열릴 때 한 번 찾아간다 (server/handoff.js createPair)
  app.use('/api/pair', createPair({ now, ...pairOpt }).router(express));
  // 찬덤 홀덤 로비: 내 지갑 · 충전 · 티어 · 순위 · 연습 테이블 · 손님 기록 옮기기
  {
    const r = express.Router();
    r.use(express.json({ limit: '4kb' }));
    const who = async (req) => {
      const tok = String(req.headers.authorization || '').replace(/^Bearer /, '');
      let user = null;
      if (tok) { try { user = await acct.me(tok); } catch { user = null; } }
      const g = (req.body && req.body.guest) || null;
      return { user, guest: g && typeof g === 'object' ? { id: String(g.id || ''), key: String(g.key || '') } : null, ref: req.body && typeof req.body.ref === 'string' ? req.body.ref.slice(0, 8) : null };
    };
    const wrap = (fn) => async (req, res) => {
      try { await pro.ready; res.set('Cache-Control', 'no-store').json({ ok: true, ...(await fn(req)) }); }
      catch (e) { res.status(400).json({ ok: false, message: e.message || '잠시 후 다시 해 주세요' }); }
    };
    const live = () => [...rooms.values()].filter((x) => x.wallet && !x.wallet.done).length;
    r.post('/me', wrap(async (req) => {
      const id = await who(req);
      const me = pro.me(id, req.body && req.body.name);
      return { me, tables: pro.TABLES.map((t) => ({ ...t, playing: [...rooms.values()].filter((x) => x.wallet && !x.wallet.done && x.wallet.table === t.id).length })), practicing: live() };
    }));
    r.post('/refill', wrap(async (req) => ({ me: pro.refill(await who(req)) })));
    r.post('/merge', wrap(async (req) => {
      const id = await who(req);
      if (!id.user) throw new Error('로그인한 다음에 옮길 수 있어요');
      return pro.merge(id.user, id.guest);
    }));
    r.get('/rank', wrap(async () => ({ ...pro.top(30), season: pro.seasonTop(20) })));
    r.post('/checkin', wrap(async (req) => pro.checkin(await who(req))));
    r.post('/mission', wrap(async (req) => pro.claimMission(await who(req), String((req.body || {}).id || ''))));
    r.post('/shop', wrap(async (req) => pro.buy(await who(req), String((req.body || {}).item || ''))));
    r.get('/replay/:id', wrap(async (req) => ({ replay: pro.replay(req.params.id) })));
    r.get('/daily', wrap(async () => dailyInfo()));
    // 오늘 실제 돈 한도 (하루 3만 원 · 모든 방 합계) — 게임월드 첫 화면 · 홀덤 내 정보에 보여 주는 용도
    // 내 실제 돈 기록 (오늘 · 최근 7일 · 전체 · 최근 기록 · 지금 앉아 있는 방) — 어디서든 '내 기록' 창으로 보여 줌
    r.get('/won-history', wrap(async (req) => {
      const id = await who(req);
      if (!id.user) return { login: false };
      await wonHistory.ready;
      const seated = [];
      for (const x of rooms.values()) { const c = x.seatedChips ? x.seatedChips(id.user.id) : null; if (c) seated.push(c); }
      return { login: true, ...wonHistory.view(id.user.id), seated };
    }));
    // 친구 토너먼트 기록 (누적 순위표 · 지난 토너먼트 순위 · 리바인 횟수 · 상품) — 같이 한 사람 · 방 만든 사람만 봄
    r.get('/tourney-history', wrap(async (req) => {
      const id = await who(req);
      if (!id.user) return { login: false };
      await tourneyHistory.ready;
      return { login: true, ...tourneyHistory.view(id.user.id) };
    }));
    // 친구 순위 · 지난 일반 게임: 같이 한 친구들끼리 실제 돈 합계 · 일반 게임 승률 · 토너먼트 우승 (같이 한 게임 · 내가 만든 방만)
    r.get('/friends', wrap(async (req) => {
      const id = await who(req);
      if (!id.user) return { login: false };
      await Promise.all([cashHistory.ready, tourneyHistory.ready]);
      const all = !!id.user.isMaster; // 운영자 계정은 모든 친구 게임 (같이 안 쳐도)
      const cs = cashHistory.stats(id.user.id, all);
      const ts = tourneyHistory.stats(id.user.id, all);
      // 계정이 있는 사람은 지금 계정 닉네임으로 (손님일 때 넣은 이름 'ㅗ' 등이 순위에 남지 않게)
      const uids = [...new Set([...cs.keys(), ...ts.keys()].filter((k) => k.startsWith('u:')).map((k) => k.slice(2)))];
      let nick = new Map();
      try { if (acct.store && acct.store.nicknames) nick = await acct.store.nicknames(uids); } catch (e) { console.error('[friends] 닉네임', e.message); }
      const v = cashHistory.view(id.user.id, 30, nick, all);
      // 친구를 누르면 실력까지 보임 (12/10) — 계정 있는 친구만 (손님은 실력 기록이 없음)
      const skill = (k) => { try { return pro.skillOf(k); } catch { return null; } };
      return { login: true, all, ranking: friendBoard(cs, ts, nick, skill), count: v.count, recent: v.recent };
    }));
    // 같은 아이디로 들어가 있는 방 (PC에서 하다가 폰으로 넘어가도 그 자리 그대로 이어서 하기)
    r.get('/my-rooms', wrap(async (req) => {
      const id = await who(req);
      if (!id.user) return { login: false, rooms: [] };
      await roomsReady;
      const out = [];
      for (const x of rooms.values()) {
        const p = x.players.find((q) => q.userId === id.user.id && !q.isBot && !q.leaving && !q.kicked && q.token);
        if (!p) continue;
        const l = x.listing();
        out.push({ code: x.code, game: l.game, phase: l.phase, practice: l.practice, tournament: l.tournament, hostName: l.hostName, players: l.players, role: p.role, stack: p.stack || 0, token: p.token, playerId: p.id, touchedAt: x.touchedAt || 0 });
      }
      out.sort((a, b) => b.touchedAt - a.touchedAt);
      return { login: true, rooms: out.slice(0, 5).map(({ touchedAt, ...v }) => v) };
    }));
    r.get('/won-today', wrap(async (req) => {
      const id = await who(req);
      await wonLimit.ready();
      if (!id.user) return { login: false, cap: wonLimit.allCap(), allCap: wonLimit.allCap() };
      await wonDaily.ready;
      const owner = isOwnerName(id.user.username); // 사장님 아이디는 자기가 정한 한도 (서버가 로그인 아이디로만 판단)
      const cap = wonLimit.capFor(owner);
      // 같은 기기에서 실제 돈 방에 돈을 넣은 다른 아이디와 합쳐서 (사장님 12/12 · 12/13 인터넷 주소 → 기기 · 지금 이 화면을 연 기기 기준, x-gw-dev 머리글)
      const dev = String(req.headers['x-gw-dev'] || '');
      let used = wonDaily.groupUsed(id.user.id, dev);
      const shared = wonDaily.mates(id.user.id, dev).length > 1;
      for (const x of rooms.values()) { // 아직 다음 판에 들어갈 리바인·칩 추가도 미리 셈 (게임 화면 표시와 같게)
        const p = x.players && x.players.find((q) => q.userId === id.user.id && !q.isBot);
        const r0 = p && x.wonPerChip ? x.wonPerChip() : 0;
        if (r0 > 0) used += ((p.pendingRebuy || 0) + (p.pendingAdd || 0)) * r0;
      }
      used = Math.round(used);
      const seated = []; // 아직 칩을 들고 앉아 있는 방 (나가면 돌려 적힘)
      for (const x of rooms.values()) { const c = x.seatedChips ? x.seatedChips(id.user.id) : null; if (c) seated.push(c); }
      return { login: true, cap, used, left: Math.max(0, cap - used), seated, shared, allCap: wonLimit.allCap(), ...(owner ? { limit: wonLimit.view() } : {}) };
    }));
    // 하루 한도 바꾸기 — 사장님 아이디만 (12/14 사장님 「마스터 계정은 자기가 한도 정할 수 있게 · 유일하게」 · 모든 사람 한도 + 내 한도)
    r.post('/won-limit', wrap(async (req) => {
      const id = await who(req);
      if (!id.user || !isOwnerName(id.user.username)) throw new Error('이 아이디는 하루 한도를 바꿀 수 없어요');
      await wonLimit.ready();
      const b = req.body || {};
      const before = wonLimit.view();
      const limit = await wonLimit.set({ all: b.all, mine: b.mine });
      console.log(`[wonLimit] 모든 사람 ${before.all} → ${limit.all} · 사장님 ${before.mine} → ${limit.mine}`);
      for (const x of rooms.values()) { if (x.wonPerChip && x.wonPerChip() > 0) { try { broadcast(x); } catch { /* 다음 알림 때 */ } } } // 앉아 있는 실제 돈 방 화면도 새 한도로
      return { limit, cap: wonLimit.capFor(true), allCap: limit.all };
    }));
    // 상대 메모 · 색깔 표시 (나만 보는 것 · 로그인한 사람만 서버에 저장 · 손님은 그 기기에만)
    r.get('/notes', wrap(async (req) => {
      const id = await who(req);
      if (!id.user) return { login: false };
      return { login: true, notes: await playerNotes.list(id.user.id) };
    }));
    r.post('/note', wrap(async (req) => {
      const id = await who(req);
      if (!id.user) throw new Error('로그인한 다음에 저장할 수 있어요');
      const b = req.body || {};
      return { note: await playerNotes.save(id.user.id, { k: b.k, c: b.c, m: b.m, n: b.n }) };
    }));
    app.use('/api/holdem', r);
  }
  const pushTimer = push.enabled ? setInterval(() => { push.tick().catch((e) => console.error('[push] tick 실패:', e.message)); }, 15 * 60 * 1000) : null; // 서버가 깨어 있는 동안 15분마다
  if (pushTimer && pushTimer.unref) pushTimer.unref();
  let rankings = null;
  const accountsOn = !!process.env.DATABASE_URL || !process.env.RENDER;
  if (accountsOn) {
    app.use('/api/auth', acct.router(express));
    app.use('/api/langbang/ranking', site.decorateRanking); // 랭킹에 마스터 표시만 덧붙임
    app.use('/api/langbang', acct.langbangRouter(express)); // 랑방 대전: 기록·강화·랭킹
    app.use('/api/site', site.router(express));
    app.use('/api/admin', createAdmin({ acct, site, rooms, api: { closeRoom, kickPlayer }, won: { wonDaily, wonHistory, wonBound, cap: (u) => wonLimit.capFor(isOwnerName(u && u.username)) } }).router(express));
    rankings = createRankings({ acct, rooms, now });
    app.use('/api/rank', rankings.router(express)); // 게임별 등급·순위·선수 카드
    // 강성구 키우기(다른 주소의 사이트): 출입증(sgt)으로 진행 상황 저장·불러오기 — 그 사이트만 부를 수 있게(CORS)
    //  (출입증 라우터의 1kb 본문 제한보다 먼저 붙인다)
    const sgPass = createSunggu({ acct, seed: acct.subKey('sunggu') });
    {
      const SG_ORIGINS = ['https://sunggu-game.vercel.app', 'http://localhost:8765', 'http://127.0.0.1:8765'];
      const r = express.Router();
      r.use((req, res, next) => {
        const o = req.headers.origin;
        if (o && (SG_ORIGINS.includes(o) || /^https:\/\/sunggu-game(-[a-z0-9-]+)?\.vercel\.app$/.test(o))) {
          res.set({ 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS', 'Access-Control-Max-Age': '86400', Vary: 'Origin' });
        }
        if (req.method === 'OPTIONS') return res.status(204).end();
        res.set('Cache-Control', 'no-store');
        return next();
      });
      r.use(express.json({ limit: '500kb' }));
      const who = (req) => { const v = sgPass.verifyPass(String(req.headers.authorization || '').replace(/^Bearer /, '')); if (!v) throw new Error('다시 로그인해 주세요'); return v.id; };
      const wrap = (fn) => async (req, res) => {
        try { res.json({ ok: true, ...(await fn(req)) }); }
        catch (e) { res.status(/로그인/.test(e.message) ? 401 : 400).json({ ok: false, message: e.message || '잠시 후 다시 해 주세요' }); }
      };
      r.get('/', wrap((req) => acct.sgLoad(who(req))));
      r.put('/', wrap((req) => acct.sgSave(who(req), (req.body || {}).data, (req.body || {}).at)));
      app.use('/api/sunggu/save', r);
    }
    app.use('/api/sunggu', sgPass.router(express)); // 강성구 키우기(따로 있는 사이트) 로그인 출입증
  } else {
    app.use(['/api/auth', '/api/langbang', '/api/site', '/api/admin'], (req, res) => res.status(503).json({ ok: false, message: '로그인 준비 중이에요' }));
  }
  app.get('/api/info', (req, res) => {
    // 배포 서버(Render)에서는 DB가 연결됐을 때만 로그인을 켠다 (파일 저장은 배포마다 지워지므로)
    res.json({ lan: lanUrls(server.address().port), publicUrl, accounts: accountsOn, maintenance: site.maintenance(), langbang: fs.existsSync(path.join(pub, 'langbang', 'index.html')) });
  });
  // 지금 열려 있는 방 목록: 접속한 사람이 있는 방만, 게임 중인 방 먼저 → 최근 활동 순
  app.get('/api/rooms', (req, res) => {
    const game = String(req.query.game || '');
    const list = [...rooms.values()].map((r) => r.listing())
      .filter((x) => x.online && (!game || x.game === game))
      .sort((a, b) => (a.phase === b.phase ? b.touchedAt - a.touchedAt : a.phase === 'playing' ? -1 : 1))
      .slice(0, 30)
      .map(({ touchedAt, online, ...x }) => x);
    res.set('Cache-Control', 'no-store').json({ ok: true, rooms: list });
  });
  app.get('/api/room/:code', (req, res) => {
    const r = rooms.get(String(req.params.code).toUpperCase());
    if (!r) return res.status(404).json({ ok: false, message: '방을 찾을 수 없어요. 코드를 확인해 주세요' });
    res.json({
      ok: true,
      code: r.code,
      hostName: r.host ? r.host.name : null,
      phase: r.phase,
      players: r.seated.length,
      maxPlayers: r.settings.maxPlayers,
      hasPassword: !!r.settings.password,
      approval: r.settings.approval,
      settings: { startChips: r.settings.startChips, sb: r.settings.sb, bb: r.settings.bb, money: r.settings.money || 'chips', bounty27: !!r.settings.bounty27 },
      // 초대 링크 화면에서 빈자리를 고를 수 있게: 자리 수와 앉은 사람
      tableSeats: r.tableSeats, game: r.settings.game || 'holdem',
      seats: r.seated.map((p) => ({ seat: p.seat, name: p.name, avatar: p.avatar, bot: !!p.isBot })),
    });
  });
  // 프로필 사진 (주소에 버전이 붙어 있어 오래 캐시해도 된다)
  app.get('/api/photo/:code/:id', (req, res) => {
    const r = rooms.get(String(req.params.code).toUpperCase());
    const p = r && (r.get(req.params.id) || r.pending.find((x) => x.id === req.params.id));
    if (!p || !p.photo) return res.status(404).end();
    const m = /^data:(image\/[a-z]+);base64,(.*)$/.exec(p.photo);
    res.set('Cache-Control', 'public, max-age=86400').type(m[1]).send(Buffer.from(m[2], 'base64'));
  });
  app.get('/api/qr.svg', async (req, res) => {
    const text = String(req.query.text || '').slice(0, 300);
    if (!/^https?:\/\//.test(text)) return res.status(400).send('bad');
    const svg = await QRCode.toString(text, { type: 'svg', margin: 1, color: { dark: '#111111', light: '#ffffff' } });
    res.type('image/svg+xml').send(svg);
  });
  // 초대 링크: 링크 미리보기(오픈그래프) 제목에 방장 이름·방 정보를 넣는다
  const indexHtml = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
  // 지금 배포된 화면 버전 (index.html 의 app.js?v=…) — 설치한 앱이 며칠씩 뒤에서 켜져 있어도 새 배포를 알아채고
  //  게임 중이 아닐 때 스스로 새로 고치게 (public/js/app.js checkUpdate · 사장님 12/10 '색이 뒤집혀': 폰 앱이 예전 화면 그대로였음)
  //  아주 작은 응답 · 저장 금지
  const APP_VER = (indexHtml.match(/app\.js\?v=([\w.-]+)/) || [])[1] || '';
  app.get('/api/ver', (req, res) => { res.set('Cache-Control', 'no-store').json({ v: APP_VER }); });
  const escHtml = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // 게임별 바로가기 링크 (/holdem · /seotda · /omok): 카톡 미리보기를 그 게임 그림·문구로
  const OG_IMG = { holdem: 'og-holdem3.jpg', seotda: 'og-seotda.jpg', omok: 'og-omok.jpg' };
  // 홀덤 방 초대 링크는 토너먼트 · 일반 게임 그림을 따로 (사장님 12/09 "이미지 다 똑같은거같더라고 토너먼트든 일반이든")
  //   카카오톡은 그림 주소로 미리보기를 기억하므로 새 그림은 새 이름으로
  const OG_HOLDEM_ROOM = { tournament: 'og-holdem-tour.jpg', cash: 'og-holdem-cash.jpg' };
  /** 방 초대 링크 미리보기 [제목, 설명] — 토너먼트 · 일반 게임을 나눠서
   *  (실제 돈 금액은 일부러 안 넣는다: 카톡 미리보기에 돈·상금이 보이면 도박 광고로 오해받아 링크가 막힐 수 있어서) */
  function roomLinkText(r) {
    const s = r.settings;
    const game = s.game || 'holdem';
    const host = r.host.name;
    const num = (v) => Number(v || 0).toLocaleString('ko-KR');
    if (game === 'omok') return [`${host}님이 오목 방에 초대했어요 · 찬이의 게임월드`, `방 코드 ${r.code} · 1:1 오목 대국 · 지금 ${r.seated.length}/2명`];
    const name = game === 'seotda' ? '섯다' : '홀덤';
    const brand = game === 'holdem' ? '찬덤 홀덤' : '찬이의 게임월드';
    const kind = game === 'seotda' ? `${s.cards === 3 ? '세 장' : '두 장'} 섯다` : '';
    if (r.isTournament) {
      const main = (r.tourneyMain && r.tourneyMain()) || r;
      const started = main.phase === 'playing';
      return [
        `🏆 ${host}님이 ${name} 토너먼트에 초대했어요 · ${brand}`,
        [`방 코드 ${r.code}`, kind, '마지막 1명이 우승', `시작 칩 ${num(s.startChips)}`, `${s.levelMinutes}분마다 블라인드↑`,
          s.reentryLevels > 0 ? (s.rebuyMax === 0 ? `${s.reentryLevels}레벨까지 늦은 참가 · 노리바인` : `${s.reentryLevels}레벨까지 리바인`) : '',
          started ? '지금 진행 중' : `참가 ${main.seated.length}/${s.maxPlayers}명`].filter(Boolean).join(' · '),
      ];
    }
    return [
      `${host}님이 ${name} 방에 초대했어요 · ${brand}`,
      [`방 코드 ${r.code}`, game === 'seotda' ? `${kind} · 판돈 ${num(s.bb)}` : `일반 게임 · 블라인드 ${num(s.sb)}/${num(s.bb)}`,
        `시작 칩 ${num(s.startChips)}`, `지금 ${r.seated.length}/${s.maxPlayers}명`].join(' · '),
    ];
  }
  const GAME_LINK = {
    holdem: ['♠ 찬덤 홀덤', '링크 누르고 친구들과 바로 홀덤 한 판! 토너먼트 · 최대 10명 · 앱 설치 가능'],
    seotda: ['섯다 · 찬이의 게임월드', '링크 누르고 바로 섯다 한 판! 두 장 · 세 장 섯다'],
    omok: ['오목 · 찬이의 게임월드', '링크 누르고 바로 오목 한 판! 친구와 1:1 대국'],
  };
  // 홀덤 전용 앱: 설치하면 '찬덤 홀덤' 아이콘으로 홀덤 화면이 바로 열림 (앱 범위 /holdem · 방은 /holdem/r/코드)
  const holdemHtml = (html) => html
    .replace('href="/manifest.webmanifest"', 'href="/manifest-holdem.webmanifest"')
    .replace('<link rel="apple-touch-icon" href="/img/gw2-icon-180.png">', '<link rel="apple-touch-icon" href="/img/holdem-icon-180.png?v=2">')
    .replace('<link rel="icon" href="/img/gw2-icon-192.png" type="image/png">', '<link rel="icon" href="/img/holdem-icon-192.png?v=2" type="image/png">')
    .replace('<meta name="apple-mobile-web-app-title" content="게임월드">', '<meta name="apple-mobile-web-app-title" content="찬덤 홀덤">')
    .replace('<title>찬이의 게임월드</title>', '<title>찬덤 홀덤</title>')
    .replace('<html lang="ko">', '<html lang="ko" data-app="holdem">')
    // 로딩 화면도 찬덤 홀덤 것으로 (게임월드 로고·그림이 끼어 보이지 않게)
    .replace('<link rel="preload" as="image" href="/img/splash2.webp">', '<link rel="preload" as="image" href="/img/holdem/splash.webp?v=2">')
    .replace('<link rel="preload" as="image" href="/img/hub/logo_title.webp">', '<link rel="preload" as="image" href="/img/logo/holdem.webp?v=2">')
    .replace('aria-label="찬이의 게임월드 · 화면을 터치해서 시작"', 'aria-label="찬덤 홀덤 · 화면을 터치해서 시작"')
    .replace('<img class="sp-icon" src="/img/gw2-icon-512.png" alt="">', '<img class="sp-icon" src="/img/holdem-icon-512.png?v=2" alt="">')
    .replace(/<img class="sp-title-img"[^>]*>/, '<img class="sp-title-img" src="/img/logo/holdem.webp?v=2" width="1421" height="360" alt="찬덤 홀덤" draggable="false">')
    .replace('팁: 친구에게 초대 링크만 보내면 가입 없이 바로 같이 놀 수 있어요</p>', '팁: 방을 만들고 카톡으로 링크만 보내면 친구들과 바로 한 판</p>');
  app.get(['/holdem', '/seotda', '/omok'], (req, res) => {
    const g = req.path.slice(1);
    const base = (publicUrl || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    const [title, desc] = GAME_LINK[g];
    let html = indexHtml;
    if (g === 'holdem') html = holdemHtml(html);
    res.type('html').send(html
      .replace(/(<meta property="og:title" content=")[^"]*/, `$1${escHtml(title)}`)
      .replace(/(<meta property="og:description" content=")[^"]*/, `$1${escHtml(desc)}`)
      .replace(/(<meta property="og:url" content=")[^"]*/, `$1${escHtml(`${base}/${g}`)}`)
      .replace(/(<meta property="og:image" content=")[^"]*/, `$1${escHtml(`${base}/img/${OG_IMG[g]}`)}`));
  });
  app.get(['/r/:code', '/holdem/r/:code'], (req, res) => {
    const r = rooms.get(String(req.params.code).toUpperCase());
    // 예전에 보낸 /r/코드 홀덤 방 링크 → /holdem/r/코드 (홀덤 앱 · 홀덤 로딩 화면으로 열리게, 12/10 i)
    if (r && r.host && !req.path.startsWith('/holdem/') && (r.settings.game || 'holdem') === 'holdem') {
      const q = req.originalUrl.indexOf('?');
      return res.redirect(302, `/holdem/r/${r.code}${q >= 0 ? req.originalUrl.slice(q) : ''}`);
    }
    let html = req.path.startsWith('/holdem/') ? holdemHtml(indexHtml) : indexHtml;
    if (r && r.host) {
      const s = r.settings;
      const [title, desc] = roomLinkText(r);
      const game = s.game || 'holdem';
      const img = game === 'holdem' ? OG_HOLDEM_ROOM[r.isTournament ? 'tournament' : 'cash'] : OG_IMG[game];
      const base = (publicUrl || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
      html = html
        .replace(/(<meta property="og:title" content=")[^"]*/, `$1${escHtml(title)}`)
        .replace(/(<meta property="og:description" content=")[^"]*/, `$1${escHtml(desc)}`)
        // 카카오톡은 og:url 을 기준으로 미리보기를 저장하므로 방마다 자기 주소를, 사진은 그 게임 그림을 (홀덤은 토너먼트 · 일반 따로)
        .replace(/(<meta property="og:url" content=")[^"]*/, `$1${escHtml(`${base}${game === 'holdem' ? '/holdem' : ''}/r/${r.code}`)}`)
        .replace(/(<meta property="og:image" content=")[^"]*/, `$1${escHtml(`${base}/img/${img}`)}`);
    }
    res.type('html').send(html);
  });

  // ── 소켓 ──────────────────────────────────────────
  const clientIp = (socket) => String(socket.handshake.headers['x-forwarded-for'] || socket.handshake.address || '').split(',')[0].trim();
  // 기기 표시: 화면이 처음 열릴 때 만들어 그 브라우저에 두는 무작위 글자 (소켓을 열 때 auth.dev 로 보냄) · 하루 한도를 같은 기기의 아이디끼리 묶는 데만 씀
  const clientDev = (socket) => { const d = socket.handshake && socket.handshake.auth && socket.handshake.auth.dev; return validDev(d) ? d : ''; };
  const lastCreate = new Map();
  function checkCreate(socket, practice, user) {
    if (site.maintenance().on && !(user && user.isMaster)) throw new RoomError('지금은 점검 중이라 새 방을 만들 수 없어요. 조금만 기다려 주세요!');
    const ip = clientIp(socket);
    const t = Date.now();
    if (t - (lastCreate.get(ip) || 0) < LIM.createGapMs) throw new RoomError('조금 있다가 다시 만들어 주세요');
    if (rooms.size >= LIM.rooms) throw new RoomError('지금 방이 너무 많아요. 잠시 후 다시 해 주세요');
    if (practice && [...rooms.values()].filter((r) => r.practice).length >= LIM.practiceRooms) throw new RoomError('지금 연습 방이 너무 많아요. 잠시 후 다시 해 주세요');
    if ([...rooms.values()].filter((r) => r.creatorIp === ip && t - r.touchedAt < 30 * 60 * 1000).length >= LIM.roomsPerIp) throw new RoomError('이미 만든 방이 많아요. 안 쓰는 방에서 나간 뒤 다시 해 주세요');
    lastCreate.set(ip, t);
    if (lastCreate.size > 5000) lastCreate.clear();
    return ip;
  }

  // 소켓 요청에 붙어 온 로그인 토큰 → 계정 (없거나 틀리면 손님)
  async function userOf(payload) {
    if (!payload || !payload.auth) return null;
    try { return await acct.me(payload.auth); } catch { return null; }
  }

  // 랑방 대전 1:1 대전 (/lbpvp 네임스페이스 — 방 게임 소켓과 따로)
  const lbPvp = createLbPvp({ accounts: acct, normLb: require('./accounts').normLb, eloDelta: require('./accounts').eloDelta, isMaster: require('./masters').isMasterName, ...lbpvp });
  lbPvp.attach(io.of('/lbpvp'));

  io.on('connection', (socket) => {
    const reply = (ack, data) => { if (typeof ack === 'function') ack(data); };
    const fail = (ack, e) => {
      if (!(e instanceof RoomError)) console.error(e);
      reply(ack, { ok: false, message: e instanceof RoomError ? e.message : '서버에서 문제가 생겼어요. 잠시 후 다시 해 주세요' });
    };
    const ctx = () => {
      const room = rooms.get(socket.data.code);
      if (!room) throw new RoomError('방이 사라졌어요. 새로 만들어 주세요');
      const pid = socket.data.playerId;
      if (!pid || !room.get(pid)) throw new RoomError('이 방의 참가자가 아니에요');
      return { room, pid };
    };
    const bind = (room, pid) => {
      socket.data.code = room.code;
      socket.data.playerId = pid;
      socket.join('room:' + room.code);
      room.connect(pid);
    };
    const handler = (fn) => (payload, ack) => {
      payload = payload || {};
      try {
        const out = fn(payload || {});
        const { room } = ctx();
        broadcast(room);
        reply(ack, { ok: true, ...(out || {}) });
      } catch (e) { fail(ack, e); }
    };

    socket.on('room:create', async (payload, ack) => {
      payload = payload || {};
      const user = await userOf(payload);
      if (user) payload.name = user.nickname;
      else if (!(payload.code === undefined && payload.bots !== undefined)) { try { guestNameCheck(payload.name); } catch (e) { return fail(ack, e); } } // 손님은 진짜 닉네임 (AI 연습 제외)
      try {
        const settings = capStartChips(sanitizeSettings(payload.settings || {})); // 실제 돈 방: 시작 칩 하루 한도(모든 사람 한도)어치까지
        if (!user && wonRateOf(settings) > 0) throw new RoomError(`실제 돈 방은 하루 ${wonLimit.allCap().toLocaleString()}원 한도 때문에 로그인해야 만들 수 있어요 · 로그인한 뒤 다시 만들어 주세요`);
        const ip = checkCreate(socket, false, user);
        let code;
        do { code = makeCode(); } while (rooms.has(code));
        const room = new Room({ code, settings, pace });
        room.creatorIp = ip;
        room.creatorUserId = (user && user.id) || null; // 토너먼트 기록: 방 만든 사람도 볼 수 있게
        wire(room);
        rooms.set(code, room);
        leaveOtherRooms(user, room.code); // 예전 방 칩을 먼저 돌려 적어야 새 방에 남은 한도로 앉음
        const { player } = room.join({ name: payload.name, password: settings.password, avatar: payload.avatar, photo: payload.photo, user, ip, dev: clientDev(socket) });
        bind(room, player.id);
        broadcast(room);
        reply(ack, { ok: true, code, playerId: player.id, token: player.token });
      } catch (e) { fail(ack, e); }
    });

    socket.on('room:join', async (payload, ack) => {
      payload = payload || {};
      await roomsReady;
      const user = await userOf(payload);
      if (user) payload.name = user.nickname;
      else if (!(payload.code === undefined && payload.bots !== undefined)) { try { guestNameCheck(payload.name); } catch (e) { return fail(ack, e); } } // 손님은 진짜 닉네임 (AI 연습 제외)
      try {
        const room = rooms.get(String(payload.code || '').toUpperCase());
        if (!room) throw new RoomError('방을 찾을 수 없어요. 코드를 확인해 주세요');
        // 예전 친구 방 칩을 먼저 돌려 적는다 (앉을 수 있는지 볼 때 한도가 이미 열려 있게 · 나중에 하면 관전으로 들어가던 문제)
        if (!room.isTournament && !room.practice) leaveOtherRooms(user, room.code);
        const joined = room.join({ name: payload.name, password: payload.password, spectator: payload.spectator, avatar: payload.avatar, photo: payload.photo, user, seat: payload.seat, ip: clientIp(socket), dev: clientDev(socket) });
        const { player, pending } = joined;
        if (room.isDaily) { const pr = pro.profile({ user, guest: payload.guest }, payload.name); if (pr) player.proKey = pr.key; }
        if (player.movedTo && rooms.get(player.movedTo)) {
          // 여러 테이블 토너먼트 늦은 참가: 자리가 있는 다른 테이블로 배정됨
          const t = rooms.get(player.movedTo);
          delete player.movedTo;
          bind(t, player.id);
          broadcast(room); broadcast(t);
          reply(ack, { ok: true, code: t.code, playerId: player.id, token: player.token });
          return;
        }
        socket.data.code = room.code;
        socket.join('room:' + room.code);
        if (pending) {
          socket.data.pendingId = player.id;
          broadcast(room);
          reply(ack, { ok: true, pending: true, code: room.code, token: player.token, playerId: player.id });
          return;
        }
        bind(room, player.id);
        broadcast(room);
        reply(ack, { ok: true, code: room.code, playerId: player.id, token: player.token });
      } catch (e) { fail(ack, e); }
    });

    // 새로고침·재접속: 저장해 둔 토큰으로 같은 플레이어로 복귀
    socket.on('room:resume', async (payload, ack) => {
      payload = payload || {};
      await roomsReady;
      try {
        let room = rooms.get(String(payload.code || '').toUpperCase());
        if (!room) throw new RoomError('방이 없어졌어요');
        let p = payload.token && room.byToken(payload.token);
        if (!p && payload.token) {
          // 여러 테이블 토너먼트: 다른 테이블로 옮겨졌으면 그 테이블로 이어 준다
          const g = mtt.groupOf(room);
          for (const c of g ? g.tables : []) { const t = rooms.get(c); const q = t && t.byToken(payload.token); if (q) { room = t; p = q; break; } }
        }
        if (!p) throw new RoomError('이전 참가 정보가 만료됐어요. 다시 참가해 주세요');
        socket.data.code = room.code;
        socket.join('room:' + room.code);
        if (room.pending.includes(p)) {
          socket.data.pendingId = p.id;
          reply(ack, { ok: true, pending: true, playerId: p.id });
          return;
        }
        bind(room, p.id);
        // 다시 연결한 방이 지금 있는 방 → 다른 친구 방에 칩을 들고 남아 있으면 나와서 돌려 적음 (고치기 전에 옮긴 사람도)
        if (p.userId && !room.practice && !room.isTournament) leaveOtherRooms({ id: p.userId }, room.code);
        broadcast(room);
        reply(ack, { ok: true, playerId: p.id, code: room.code });
      } catch (e) { fail(ack, e); }
    });

    socket.on('lobby:ready', handler((d) => { const { room, pid } = ctx(); room.setReady(pid, d.ready); }));
    socket.on('lobby:role', handler((d) => { const { room, pid } = ctx(); return room.setRole(pid, !!d.spectator, d.seat); }));
    socket.on('lobby:seat', handler((d) => { const { room, pid } = ctx(); return room.changeSeat(pid, d && d.seat); }));
    socket.on('lobby:buyin', handler((d) => { const { room, pid } = ctx(); return room.setBuyIn(pid, d && d.chips); }));
    // 방 안에서 로그인 → 이 자리를 계정에 묶기 (다음 판부터 전적·순위)
    socket.on('room:bindAccount', async (payload, ack) => {
      try {
        const user = await userOf(payload || {});
        if (!user) throw new RoomError('다시 로그인해 주세요');
        const { room, pid } = ctx();
        const out = room.bindAccount(pid, user);
        broadcast(room);
        reply(ack, { ok: true, ...out });
      } catch (e) { fail(ack, e); }
    });
    socket.on('lobby:settings', handler((d) => { const { room, pid } = ctx(); return room.updateSettings(pid, d.settings); }));
    socket.on('lobby:start', handler(() => { const { room, pid } = ctx(); room.start(pid); }));
    socket.on('host:approve', handler((d) => { const { room, pid } = ctx(); room.approve(pid, d.id, !!d.ok); }));
    socket.on('game:emote', handler((d) => { const { room, pid } = ctx(); room.emote(pid, String(d.kind || '')); }));
    socket.on('host:bot', handler(() => { const { room, pid } = ctx(); room.addBot(pid); }));
    // 혼자 연습: 방 + 봇 N명 + 바로 시작
    socket.on('room:practice', async (payload, ack) => {
      payload = payload || {};
      const user = await userOf(payload);
      if (user) payload.name = user.nickname;
      else if (!(payload.code === undefined && payload.bots !== undefined)) { try { guestNameCheck(payload.name); } catch (e) { return fail(ack, e); } } // 손님은 진짜 닉네임 (AI 연습 제외)
      let bought = null;
      try {
        let settings = sanitizeSettings({ ...(payload.settings || {}), approval: false, password: '' });
        const ip = checkCreate(socket, true, user);
        // 연습 테이블(찬덤 홀덤 로비): 지갑에서 바이인을 꺼내 상주 플레이어들과
        if (payload.table) {
          try { bought = pro.buyIn({ user, guest: payload.guest }, payload.name, String(payload.table), payload.buyIn); } catch (e) { throw new RoomError(e.message); }
          const t = bought.table;
          settings = sanitizeSettings({ game: 'holdem', mode: 'cash', sb: t.sb, bb: t.bb, startChips: bought.amount, rebuyEnabled: true, rebuyAmount: bought.amount, rebuyMax: 99, maxPlayers: t.seats, turnSeconds: 25, approval: false, password: '' });
          payload.bots = t.seats >= 6 ? t.seats - 2 : t.seats - 1; // 실제 테이블처럼 빈자리 하나 (상주 플레이어가 들고 나감)
        }
        let code;
        do { code = makeCode(); } while (rooms.has(code));
        const room = new Room({ code, settings, pace });
        room.practice = true;
        room.creatorIp = ip;
        wire(room);
        rooms.set(code, room);
        const { player } = room.join({ name: payload.name, avatar: payload.avatar, photo: payload.photo, user });
        bind(room, player.id);
        const n = Math.max(1, Math.min(settings.maxPlayers - 1, Number(payload.bots) || 3));
        for (let i = 0; i < n; i++) room.addBot(player.id);
        room.start(player.id);
        if (bought) {
          room.wallet = { key: bought.key, pid: player.id, table: bought.table.id, tableName: bought.table.name };
          for (const b of room.seated) if (b.isBot) { b.stack = botStack(settings); b.totalBuyIn = b.stack; }
          if (room.hand && room.hand.seats) for (const s of room.hand.seats) { const b = room.get(s.id); if (b && b.isBot) { const diff = b.stack - (s.stack + s.contributed); s.stack += diff; s.startStack += diff; } }
          room.syncStacks && room.syncStacks();
        }
        broadcast(room);
        reply(ack, { ok: true, code, playerId: player.id, token: player.token });
      } catch (e) { if (bought) pro.cashOut(bought.key, bought.amount); fail(ack, e); }
    });
    socket.on('host:kick', handler((d) => { const { room, pid } = ctx(); room.kick(pid, d.id); }));
    socket.on('host:transfer', handler((d) => { const { room, pid } = ctx(); room.transferHost(pid, d.id); }));
    socket.on('host:end', handler(() => { const { room, pid } = ctx(); return room.endGame(pid); }));
    socket.on('host:finish', handler((d) => { const { room, pid } = ctx(); return room.finishAfter(pid, d && d.n !== undefined ? d.n : undefined); }));
    socket.on('host:finishCancel', handler(() => { const { room, pid } = ctx(); room.cancelFinish(pid); }));
    socket.on('room:chat', handler((d) => { const { room, pid } = ctx(); room.say(pid, d.text); }));
    // 무전: 누르고 말한 음성 한 토막을 같은 방의 다른 사람에게 바로 넘긴다 (저장 안 함)
    socket.on('voice:send', (payload, ack) => {
      try {
        const d = payload || {};
        const data = d.data;
        const bytes = Buffer.isBuffer(data) ? data.length : data instanceof ArrayBuffer ? data.byteLength : 0;
        const { room, pid } = ctx();
        const out = room.voice(pid, { mime: d.mime, ms: d.ms, bytes });
        socket.to('room:' + room.code).emit('voice', { ...out, data });
        reply(ack, { ok: true });
      } catch (e) { fail(ack, e); }
    });
    socket.on('game:show', handler((d) => { const { room, pid } = ctx(); room.showCards(pid, d && d.which); }));
    socket.on('game:rabbit', handler(() => { const { room, pid } = ctx(); room.rabbitHunt(pid); }));
    socket.on('game:lens', handler((d) => { const { room, pid } = ctx(); return room.setAiPeek(pid, !!(d && d.on)); })); // 사장님 혼자 연습: AI 패 보기 (규칙은 room.aiPeekAllowed · 화면엔 이름 안 드러냄)
    socket.on('room:history', handler(() => { const { room } = ctx(); return room.historyView(); }));
    socket.on('host:blinds', handler((d) => { const { room, pid } = ctx(); room.proposeBlinds(pid, d && d.sb, d && d.bb); }));
    socket.on('host:blindsCancel', handler(() => { const { room, pid } = ctx(); room.cancelBlindVote(pid); }));
    socket.on('game:blindVote', handler((d) => { const { room, pid } = ctx(); room.voteBlinds(pid, !!(d && d.yes)); }));
    socket.on('host:pause', handler((d) => { const { room, pid } = ctx(); room.setPause(pid, !!(d && d.on)); }));
    socket.on('game:foldNow', handler(() => { const { room, pid } = ctx(); room.foldNow(pid); })); // 바로 다이 (내 차례가 아니어도)
    socket.on('game:act', handler((d) => { const { room, pid } = ctx(); room.act(pid, { type: d.type, force: d.force === true, amount: d.amount, x: d.x, y: d.y, index: d.index, cards: Array.isArray(d.cards) ? d.cards.slice(0, 3).map(String) : undefined }); }));
    socket.on('game:rebuy', handler((d) => {
      const { room, pid } = ctx();
      const w = room.wallet;
      if (w && w.pid === pid && !w.done) {
        // 연습 테이블: 리바이는 지갑에서
        if (!room.canRebuy(room.get(pid))) return room.rebuy(pid); // 안 되는 이유를 그대로 알려 줌
        try { pro.rebuy(w.key, room.settings.rebuyAmount); } catch (e) { throw new RoomError(e.message); }
        try { room.rebuy(pid); } catch (e) { pro.cashOut(w.key, room.settings.rebuyAmount); throw e; }
        return { wallet: (pro.profileOf(w.key) || {}).wallet };
      }
      room.rebuy(pid, d && d.amount);
    }));
    socket.on('game:addon', handler((d) => { const { room, pid } = ctx(); return room.addon(pid, d && d.amount); }));
    // 칩을 다 잃어 관전 중인 사람이 관전석에서 바로 다시 앉기 (일반 게임: 리바인하고 앉기 · 토너먼트: 다시 참가)
    socket.on('game:comeBack', handler((d) => {
      const { room, pid } = ctx();
      const out = room.comeBack(pid, d && d.amount, d && d.seat);
      if (out && out.movedTo) {
        // 여러 테이블 토너먼트: 이 테이블이 꽉 차서 자리가 빈 다른 테이블로 옮겨 앉음
        const t = rooms.get(out.movedTo);
        const p = t && t.get(pid);
        if (t && p) {
          delete p.movedTo;
          socket.leave('room:' + room.code);
          bind(t, pid);
          socket.emit('room:moved', { code: t.code, playerId: pid, token: p.token, tableNo: t.tourney.tableNo });
          broadcast(room);
        }
      }
      return out;
    }));
    socket.on('game:sitin', handler(() => { const { room, pid } = ctx(); room.sitIn(pid); }));
    socket.on('game:sitout', handler(() => { const { room, pid } = ctx(); room.sitOut(pid); }));

    socket.on('room:leave', (payload, ack) => {
      payload = payload || {};
      try {
        const room = rooms.get(socket.data.code);
        const id = socket.data.playerId || socket.data.pendingId;
        if (room && id) {
          const leaver = room.get(id);
          room.leave(id);
          if (room.wallet && room.wallet.pid === id) walletOut(room, leaver);
          socket.leave('room:' + room.code);
          socket.data.playerId = null;
          socket.data.pendingId = null;
          if (!closeIfEmpty(room)) broadcast(room);
        }
        reply(ack, { ok: true });
      } catch (e) { fail(ack, e); }
    });

    socket.on('disconnect', () => {
      const room = rooms.get(socket.data.code);
      const pid = socket.data.playerId;
      if (!room || !pid) return;
      // 같은 플레이어의 다른 탭이 아직 연결돼 있으면 그대로 둔다
      const others = io.sockets.adapter.rooms.get('room:' + room.code);
      const stillHere = others && [...others].some((sid) => io.sockets.sockets.get(sid)?.data.playerId === pid);
      if (!stillHere) {
        room.disconnect(pid);
        broadcast(room);
      }
    });
  });

  return {
    app, server, io, rooms, accounts: acct, site, wonDaily, wonHistory, tourneyHistory, cashHistory, fixWonLedger, dropWonCarry, lbPvp, push, get rankings() { return rankings; },
    saveNow, shutdown, reflush, pro, roomsReady: () => roomsReady, wonBound, bootId,
    listen: () => new Promise((resolve) => server.listen(port, '0.0.0.0', () => resolve(server.address().port))),
    close: () => new Promise((resolve) => {
      if (periodic) clearInterval(periodic);
      if (pushTimer) clearInterval(pushTimer);
      if (healTimer) clearInterval(healTimer);
      for (const t of reflushTimers) clearTimeout(t);
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      for (const r of rooms.values()) r.clearAllTimers();
      lbPvp.close();
      io.close(() => resolve());
    }),
  };
}

module.exports = { createServer, lanUrls };

if (require.main === module) {
  // 예상 못 한 오류가 나도 서버 전체가 꺼지지 않게 기록만 남긴다
  process.on('uncaughtException', (e) => console.error('[uncaught]', e));
  process.on('unhandledRejection', (e) => console.error('[unhandled]', e));
  const port = Number(process.env.PORT) || 3000;
  const srv = createServer({ port, dataFile: path.join(__dirname, '..', 'data', 'rooms.json') });
  // 배포(Render)는 SIGTERM 을 보내고 잠시 뒤 끈다 → 방 상태를 저장하고 알린 뒤 끈다
  let stopping = false;
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, () => {
      if (stopping) return;
      stopping = true;
      console.log(`[${sig}] 방 상태를 저장하고 끕니다`);
      const force = setTimeout(() => process.exit(0), 8000);
      srv.shutdown().catch(() => {}).finally(() => { clearTimeout(force); setTimeout(() => process.exit(0), 300); });
    });
  }
  srv.listen().then((p) => {
    console.log('');
    console.log('  ♠ 찬이의 게임월드 서버가 켜졌어요');
    console.log(`  이 컴퓨터에서:   http://localhost:${p}`);
    for (const u of lanUrls(p)) console.log(`  같은 와이파이 휴대폰에서: ${u}`);
    console.log('  (끄려면 Ctrl + C)');
    console.log('');
  });
}
