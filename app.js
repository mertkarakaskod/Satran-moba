const firebaseConfig = {
  apiKey: "AIzaSyAeTosuPnTiHds42S2aalVOvdRbNkBYcIw",
  authDomain: "satranc-moba-ama.firebaseapp.com",
  databaseURL: "https://satranc-moba-ama-default-rtdb.firebaseio.com",
  projectId: "satranc-moba-ama",
  storageBucket: "satranc-moba-ama.firebasestorage.app",
  messagingSenderId: "729804982059",
  appId: "1:729804982059:web:8d7da3df54cd1a99b7e76e",
  measurementId: "G-LZDRLDY85R"
};

let db = null, roomRef = null, roomCode = null, myColor = null, roomListener = null, adminOpen = false;
try { firebase.initializeApp(firebaseConfig); db = firebase.database(); } catch (e) { console.warn(e); }

const FORFEIT_SEC = 90;
let state, mode = '12orig', showLabels = true, free = false, tool = 'play', palType = 'MK', selId = null, legal = [];
let roomVal = null, presRef = null, connRef = null, serverOffset = 0, oppTimer = null, oppWasOff = false, offFallback = 0, forfeitDone = false, noticeT = null;
let gameType = 'local', botColor = 'black', humanColor = 'white', nickName = '', hist = [], modalId = '';
let botOn = false, botDepth = 2, testing = false;
let setup = null, dType = 'K';
let clockCfg = { min: 0, inc: 0 }, lastTurnSeen = null, lastReactT = 0, reactT = null, lastSend = 0;

const LV = ['Kolay', 'Orta', 'Zor', 'Usta'];
const $ = id => document.getElementById(id);

if (db) db.ref('.info/serverTimeOffset').on('value', s => { serverOffset = s.val() || 0; });
const srvNow = () => Date.now() + serverOffset;

function toggleAdmin() {
  adminOpen = !adminOpen;
  document.querySelectorAll('.admin-only').forEach(el => el.style.display = adminOpen ? 'block' : 'none');
  $('adminToggle').classList.toggle('active', adminOpen);
}

function updateTurnStatus() {
  if (state.winner === 'draw') {
    setStatus(state.stalemate ? '🤝 Beraberlik: yasal hamle kalmadı.' : state.drawAgreed ? '🤝 Beraberlik: iki oyuncu anlaştı.' : `🤝 Beraberlik: ${DRAW_PLIES} hamledir taş yenmedi, piyon oynamadı.`);
    return;
  }
  if (state.winner) {
    setStatus(`🏆 ${state.winner === 'white' ? 'Beyaz' : 'Siyah'} ${state.timeout ? 'rakibin süresi bitti, maçı kazandı!' : state.resigned ? 'rakip teslim oldu, maçı kazandı!' : state.forfeit ? 'rakip ayrıldığı için maçı kazandı!' : 'Şah’ı alarak maçı kazandı!'}`);
    return;
  }
  if (myColor) {
    if (state.turn === myColor) setStatus(`🟢 Sıra SENDE (${myColor === 'white' ? '⚪ Beyaz' : '🟣 Siyah'})`);
    else setStatus(`⏳ Sıra rakipte (${state.turn === 'white' ? '⚪ Beyaz' : '🟣 Siyah'})`);
  } else {
    setStatus(`Sıra: ${state.turn === 'white' ? '⚪ Beyaz' : '🟣 Siyah'}`);
  }
}

function genCode() {
  const c = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 5; i++) s += c[Math.floor(Math.random() * c.length)];
  return s;
}

function syncStateToDB(prev, mover) {
  if (!roomRef) return;
  roomRef.update({ state: JSON.stringify(state), updatedAt: Date.now(), prev: prev || null, lastMover: mover || null, undo: null });
}

function saveSession() { try { localStorage.setItem('mobaRoom', JSON.stringify({ code: roomCode, color: myColor, nick: nickName, t: Date.now() })); } catch (e) {} }
function loadSession() { try { const s = JSON.parse(localStorage.getItem('mobaRoom') || 'null'); return s && Date.now() - s.t < 6e5 ? s : null; } catch (e) { return null; } }
function clearSession() { try { localStorage.removeItem('mobaRoom'); } catch (e) {} }

function pickSlot(val) {
  const pl = val.players || {};
  for (const c of ['white', 'black']) if (!pl[c] || !pl[c].name) return c;
  for (const c of ['white', 'black']) if (!pl[c].online) return c;
  return null;
}

function flash(msg, ms) {
  const nb = $('notice');
  nb.textContent = msg;
  nb.style.display = 'block';
  clearTimeout(noticeT);
  noticeT = setTimeout(() => { if (!oppWasOff) nb.style.display = 'none'; }, ms || 3500);
}

function nameOf(c) {
  const p = ((roomVal || {}).players || {})[c];
  return (p && p.name) || (c === 'white' ? 'Beyaz' : 'Siyah');
}

function showModal(o) {
  $('modalTitle').textContent = o.title;
  if (o.html) $('modalText').innerHTML = o.html;
  else $('modalText').textContent = o.text;
  modalId = o.id || '';
  const bx = $('modalBtns');
  bx.innerHTML = '';
  for (const b of o.buttons) {
    const e = document.createElement('button');
    e.className = b.cls;
    e.textContent = b.t;
    e.onclick = () => { closeModal(); if (b.fn) b.fn(); };
    bx.appendChild(e);
  }
  $('modal').style.display = 'flex';
}
function closeModal(id) { if (id && modalId !== id) return; $('modal').style.display = 'none'; modalId = ''; }

function askConfirm(kind) {
  showModal({
    id: 'confirm', title: '⚠️ Dikkat', text: 'Mevcut oyunun kaybolacak. Emin misin?',
    buttons: [{ t: 'Ayrıl', cls: 'danger', fn: () => kind === 'new' ? newGame() : exitToMenu() }, { t: 'Kal', cls: 'primary' }]
  });
}

function watchOpp(val) {
  clearInterval(oppTimer);
  oppTimer = null;
  const opp = myColor === 'white' ? 'black' : 'white', po = (val.players || {})[opp];
  let over = false;
  try { over = !!(val.state && JSON.parse(val.state).winner); } catch (e) {}
  if (!po || !po.name || po.online) {
    if (oppWasOff && po && po.online) flash('✅ ' + po.name + ' geri döndü.');
    oppWasOff = false; offFallback = 0; return;
  }
  oppWasOff = true;
  const since = po.offlineSince || (offFallback = offFallback || srvNow());
  const tick = () => {
    const left = Math.max(0, FORFEIT_SEC - Math.floor((srvNow() - since) / 1000)), nb = $('notice');
    nb.style.display = 'block';
    nb.textContent = (po.left ? '🚪 ' + po.name + ' odadan ayrıldı' : '⚠️ ' + po.name + ' bağlantısı koptu') + (over ? '' : ` — ${left} sn içinde dönmezse maçı sen kazanırsın`);
    if (left <= 0) { clearInterval(oppTimer); oppTimer = null; if (!over) forfeitWin(); }
  };
  tick();
  oppTimer = setInterval(tick, 1000);
}

function forfeitWin() {
  if (forfeitDone || !roomRef) return;
  forfeitDone = true;
  if (!setup && state && state.pieces.length) { state.winner = myColor; state.forfeit = true; syncStateToDB(); }
  showModal({
    id: 'forfeit', title: '🏆 Maçı kazandın!',
    text: `Rakip ${FORFEIT_SEC} saniye içinde geri dönmedi. Ana menüye dönülüyor…`,
    buttons: [{ t: 'Ana Menü', cls: 'primary', fn: () => exitToMenu() }]
  });
  setTimeout(() => { if (modalId === 'forfeit') { closeModal(); exitToMenu(); } }, 4000);
}

function updateUndoUI() {
  const b = $('undoBtn');
  const over = !!(state && state.winner);
  document.querySelectorAll('.ob-only, .online-only').forEach(el => {
    const txt = (el.textContent || '').toLowerCase();
    if (txt.includes('teslim') || txt.includes('beraber') || txt.includes('geri al')) {
      el.style.display = (over || anMode) ? 'none' : '';
    }
  });
  if (!b) return;
  if (over || anMode) { b.style.display = 'none'; return; }
  b.style.display = '';
  if (gameType === 'online') {
    const v = roomVal || {}, u = v.undo, pend = u && u.status === 'pending';
    b.disabled = !(!state.winner && !setup && v.prev && v.lastMover === myColor && !pend);
    b.textContent = pend && u.from === myColor ? '⏳ İstek gönderildi' : '↩️ Geri Alma İste';
  } else {
    b.disabled = !hist.length || !!setup;
    b.textContent = '↩️ Geri Al';
  }
}


function handleUndo(val) {
  const u = val.undo;
  if (!u) { closeModal('undo'); return; }
  if (u.status === 'pending' && u.from !== myColor && modalId !== 'undo') {
    showModal({
      id: 'undo', title: '↩️ Geri alma isteği', text: nameOf(u.from) + ' son hamlesini geri almak istiyor. Kabul ediyor musun?',
      buttons: [{ t: 'Reddet', cls: 'danger', fn: () => roomRef.child('undo').set({ from: u.from, status: 'rejected' }) }, { t: 'Kabul Et', cls: 'primary', fn: acceptUndo }]
    });
  }
  if (u.status === 'rejected' && u.from === myColor) { flash('❌ Rakip geri almayı reddetti.'); roomRef.child('undo').remove(); }
}

function acceptUndo() {
  const v = roomVal;
  if (!v || !v.prev) { roomRef.child('undo').remove(); return; }
  const ps = JSON.parse(v.prev);
  if (ps.clock) ps.clock.last = srvNow();
  roomRef.update({ state: JSON.stringify(ps), prev: null, lastMover: null, undo: null, updatedAt: Date.now() });
}

function listenRoom(code) {
  roomCode = code;
  roomRef = db.ref('rooms/' + code);
  try { history.replaceState(null, '', '?oda=' + code); } catch (e) {}
  presRef = roomRef.child('players/' + myColor);
  connRef = db.ref('.info/connected');
  connRef.on('value', s => {
    if (!s.val()) return;
    presRef.update({ name: nickName || 'Oyuncu', online: true, left: false, offlineSince: null });
    presRef.onDisconnect().update({ online: false, offlineSince: firebase.database.ServerValue.TIMESTAMP });
  });
  saveSession();
  roomListener = roomRef.on('value', snap => {
    const val = snap.val();
    if (!val) return;
    roomVal = val; saveSession(); watchOpp(val); updateInfo(); handleUndo(val); handleRematch(val); handleDraw(val); handleReact(val);
    if (val.mode === 'draft12' && val.draft && !val.draft.done) {
      mode = 'draft12';
      const wReady = val.draft.whiteReady, bReady = val.draft.blackReady;
      if (wReady && bReady) {
        if (val.hostColor === myColor) {
          const merged = init('12arena'); merged.pieces = [];
          const wPieces = val.draft.whitePieces ? JSON.parse(val.draft.whitePieces) : [];
          const bPieces = val.draft.blackPieces ? JSON.parse(val.draft.blackPieces) : [];
          for (const p of wPieces) add(merged, p.type, 'white', p.r, p.c);
          for (const p of bPieces) add(merged, p.type, 'black', p.r, p.c);
          const sw = val.draft.whiteSpent || 0, sb = val.draft.blackSpent || 0;
          merged.turn = sw < sb ? 'white' : sb < sw ? 'black' : (Math.random() < .5 ? 'white' : 'black');
          roomRef.update({ 'draft/done': true, state: JSON.stringify(merged), updatedAt: Date.now() });
        }
        return;
      }
      if (!setup || setup.phase !== myColor) {
        if ((myColor === 'white' && wReady) || (myColor === 'black' && bReady)) {
          setup = { phase: 'wait', left: { white: 0, black: 0 }, saved: [] };
          setStatus('⏳ Hazırsın! Rakibin kurulumunu bitirmesi bekleniyor...');
          render(); drawDraft();
        } else if (!setup) {
          setup = { phase: myColor, left: { white: DRAFT_BUDGET, black: DRAFT_BUDGET }, saved: [] };
          state = init('12arena'); state.pieces = []; state.winner = null; state.last = { white: null, black: null };
          dType = 'K';
          setStatus(`${myColor === 'white' ? 'Beyaz: alttaki' : 'Siyah: üstteki'} 3 sırayı diz. Önce Şah’ı koy.`);
          render(); drawDraft();
        }
      }
      updateUndoUI(); return;
    }
    if (!val.state) return;
    setup = null; $('draft').style.display = 'none';
    state = JSON.parse(val.state); mode = val.mode || state.mode; selId = null; legal = [];
    if (state.clock) clockCfg = { min: state.clock.min, inc: state.clock.incs };
    const pt = lastTurnSeen; lastTurnSeen = state.turn;
    if (gameType === 'online' && pt !== null && !state.winner && state.turn === myColor && pt !== myColor) notifyTurn();
   if (!anMode) recordSnap();
if (state.winner && !anMode) showGameOver();
else if (!state.winner) _lastEndModal = false;
    updateTurnStatus(); render(); updateUndoUI();
  });
}

function enterRoom(code) { forfeitDone = false; oppWasOff = false; showGame(); listenRoom(code); }

function createRoom() {
  if (!db) { alert('Firebase bağlantısı kurulamadı.'); return; }
  setNick(); readClock(); gameType = 'online'; botOn = false; free = false; hist = [];
  mode = $('lobbyMode').value;
  const cc = $('lobbyColor').value;
  myColor = cc === 'random' ? (Math.random() < 0.5 ? 'white' : 'black') : cc;
  const code = genCode(), payload = { hostColor: myColor, mode, updatedAt: Date.now() };
  if (mode === 'draft12') { state = init('12arena'); state.pieces = []; payload.draft = { done: false, whiteReady: false, blackReady: false }; }
  else { state = init(mode); payload.state = JSON.stringify(state); }
  db.ref('rooms/' + code).set(payload).then(() => {
    enterRoom(code);
    setStatus(`Oda kuruldu (${code})! Arkadaşına kodu veya bağlantıyı gönder.`);
  }).catch(e => alert('Oda kurulamadı: ' + e.message));
}

function joinRoom(autoCode, sess) {
  if (!db) { alert('Firebase bağlantısı kurulamadı.'); return; }
  const code = (autoCode || $('roomInput').value).trim().toUpperCase();
  if (!code) { alert('Oda kodunu gir.'); return; }
  if (!sess) setNick();
  db.ref('rooms/' + code).once('value', snap => {
    if (!snap.exists()) { alert('Oda bulunamadı!'); clearSession(); return; }
    const val = snap.val(), c = (sess && sess.code === code) ? sess.color : pickSlot(val);
    if (!c) { alert('Oda dolu!'); return; }
    gameType = 'online'; botOn = false; free = false; hist = []; myColor = c; mode = val.mode || mode;
    enterRoom(code);
  }).catch(e => alert('Bağlantı hatası: ' + e.message));
}

function leaveRoom() {
  clearInterval(oppTimer); oppTimer = null;
  if (roomRef) {
    if (roomListener) roomRef.off('value', roomListener);
    if (presRef) {
      presRef.onDisconnect().cancel();
      const refToCheck = roomRef;
      presRef.update({ online: false, left: true, offlineSince: firebase.database.ServerValue.TIMESTAMP })
        .then(() => {
          refToCheck.child('players').once('value', snap => {
            const pl = snap.val() || {};
            const anyOnline = Object.values(pl).some(p => p && p.online);
            if (!anyOnline) refToCheck.remove().catch(() => {});
          });
        });
    }
  }
  if (connRef) connRef.off();
  roomRef = null; roomCode = null; roomListener = null; presRef = null; connRef = null; roomVal = null; lastTurnSeen = null; oppWasOff = false; forfeitDone = false;
  clearSession(); try { history.replaceState(null, '', location.pathname); } catch (e) {}
}


function setStatus(m) { $('status').textContent = m; }

function renderPalette() {
  const pal = $('palette'); pal.innerHTML = '';
  for (const k of Object.keys(META)) {
    const b = document.createElement('button'); b.className = 'pal' + (palType === k ? ' active' : '');
    b.innerHTML = `<span style="font-size:15px">${META[k].i}</span><span>${META[k].n}</span>`;
    b.onclick = () => { palType = k; renderPalette(); }; pal.appendChild(b);
  }
}

function render() { _render(); drawLM(); drawSetup(); drawBars(); }

function _render() {
  const w = state.last.white, b = state.last.black;
  $('chStatus').textContent = `⚪ ${w ? META[w].i + ' ' + META[w].n : 'Kilitli'} | 🟣 ${b ? META[b].i + ' ' + META[b].n : 'Kilitli'}`;
  const board = $('board'), n = state.size;
  const avail = Math.min($('bw').clientWidth - 10, 500), cell = Math.max(24, Math.floor(avail / n)), px = cell * n;
  board.style.width = px + 'px'; board.style.height = px + 'px';
  board.className = showLabels ? '' : 'hide-labels'; board.innerHTML = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const q = document.createElement('div'); q.className = 'sq ' + ((r + c) % 2 === 0 ? 'l' : 'd');
    q.style.cssText = `left:${c * cell}px;top:${r * cell}px;width:${cell}px;height:${cell}px`;
    if (c === 0) q.textContent = r; else if (r === n - 1) q.textContent = c;
    q.onclick = () => onCell(r, c); board.appendChild(q);
  }
  for (const p of state.pieces) {
    if (p.hidden && myColor && p.color !== myColor) continue;
    const el = document.createElement('div');
    el.className = `piece ${p.color}` + (p.id === selId ? ' selected' : '') + (shielded(state, p) ? ' shielded' : '') + (p.hidden ? ' hidden' : '');
    const sz = p.size * cell - 2;
    el.style.cssText = `left:${p.c * cell + 1}px;top:${p.r * cell + 1}px;width:${sz}px;height:${sz}px`;
    const is = showLabels ? Math.max(13, Math.floor(sz * .6)) : Math.max(18, Math.floor(sz * .85));
    const ls = Math.max(7, Math.floor(cell * .17));
    el.innerHTML = `<span class="icon" style="font-size:${is}px">${META[p.type].i}</span><span class="label" style="font-size:${ls}px">${META[p.type].n}</span>`;
    el.onclick = e => { e.stopPropagation(); onPiece(p); }; board.appendChild(el);
  }
  const sel = state.pieces.find(x => x.id === selId);
  for (const m of legal) {
    if (m.jump && sel && sel.size === 2) {
      for (let dr = 0; dr < 2; dr++) for (let dc = 0; dc < 2; dc++) {
        const h = document.createElement('div'); h.className = 'hl';
        h.style.cssText = `left:${(m.c + dc) * cell}px;top:${(m.r + dr) * cell}px;width:${cell}px;height:${cell}px`;
        h.innerHTML = '<div class="mk"></div>'; h.onclick = e => { e.stopPropagation(); doMove(sel, m); }; board.appendChild(h);
      }
    } else {
      const h = document.createElement('div'); h.className = 'hl';
      h.style.cssText = `left:${m.c * cell}px;top:${m.r * cell}px;width:${cell}px;height:${cell}px`;
      h.innerHTML = m.cap ? '<div class="cap"></div>' : '<div class="dot"></div>';
      h.onclick = e => { e.stopPropagation(); doMove(sel, m); }; board.appendChild(h);
    }
  }
}

function doMove(piece, mv) {
  const prev = JSON.stringify(state);
  if (!roomRef) hist.push(prev);
  _doMove(piece, mv);
  if (roomRef) syncStateToDB(prev, myColor);
  else { updateUndoUI(); if (botOn && !state.winner && state.turn === botColor) setTimeout(botPlay, 250); }
}

function _doMove(piece, mv) {
  apply(state, piece, mv); selId = null; legal = [];
  if (!state.winner && !setup && !genMoves(state).length) { state.winner = 'draw'; state.stalemate = true; }
  updateTurnStatus(); render();
}

function onPiece(p) {
  if (draftPiece(p)) return;
  if (tool === 'erase') { state.pieces = state.pieces.filter(x => x.id !== p.id); selId = null; legal = []; setStatus(`${META[p.type].n} silindi.`); render(); return; }
  if (tool !== 'play') return;
  const sel = state.pieces.find(x => x.id === selId);
  if (sel && sel.color !== p.color) {
    const hit = legal.find(m => sel.size === 2 ? (p.r >= m.r && p.r <= m.r + 1 && p.c >= m.c && p.c <= m.c + 1) : (m.r >= p.r && m.r < p.r + p.size && m.c >= p.c && m.c < p.c + p.size));
    if (hit) { doMove(sel, hit); return; }
  }
  if (state.winner) { setStatus('Maç bitti. “Yeni Maç” butonuna bas.'); return; }
  if (myColor && state.turn !== myColor) { setStatus(gameType === 'bot' ? '🤖 Bot düşünüyor…' : '⏳ Sıra rakipte, bekle.'); return; }
  if (!free && p.color !== state.turn) { setStatus(`Şu an ${state.turn === 'white' ? 'Beyaz' : 'Siyah'} oynuyor.`); return; }
  if (selId === p.id && p.type === 'SD') { doMove(p, { toggleStealth: true }); setStatus(p.hidden ? '👻 Gölge gizlendi!' : '👻 Gölge ortaya çıktı!'); return; }
  selId = p.id; legal = legalFor(state, p);
  if (p.type === 'CH' && !state.last[p.color]) setStatus('🦎 Bukalemun kilitli: Rakip henüz hamle yapmadı.');
  else if (p.type === 'SD') setStatus(`👻 Gölge (${p.hidden ? 'Gizli' : 'Görünür'}) — Tekrar dokun: mod değiştir. (${legal.length} hamle)`);
  else setStatus(`Seçili: ${META[p.type].n} (${p.r},${p.c}) — ${legal.length} hamle.`);
  render();
}

function onCell(r, c) {
  if (draftCell(r, c)) return;
  if (tool === 'white' || tool === 'black') {
    const sz = META[palType].s;
    if (r + sz > state.size || c + sz > state.size) { setStatus('Taş tahtanın dışına taşıyor.'); return; }
    add(state, palType, tool, r, c); setStatus(`${tool === 'white' ? 'Beyaz' : 'Siyah'} ${META[palType].n} eklendi.`); render(); return;
  }
  if (tool === 'play') { selId = null; legal = []; render(); }
}

function setTool(t) { tool = t; ['play','white','black','erase'].forEach(x => $('tool' + x).classList.toggle('active', x === t)); selId = null; legal = []; render(); }
function toggleLabels() { showLabels = !showLabels; $('lblBtn').textContent = `🏷️ İsimler: ${showLabels ? 'AÇIK' : 'KAPALI'}`; render(); }
function toggleFree() { free = !free; $('freeBtn').textContent = `🔓 Serbest: ${free ? 'AÇIK' : 'KAPALI'}`; }

function clearBoard() {
  if (setup) { if (setup.phase === 'pass') return; state.pieces = []; setup.left[setup.phase] = DRAFT_BUDGET; setStatus('Kurulumun sıfırlandı.'); render(); drawDraft(); return; }
  state.pieces = []; state.winner = null; state.last = { white: null, black: null }; selId = null; legal = []; setStatus('Tahta temizlendi.'); render();
}

function resetGame() {
  matchHist = []; stopAnalysis(); _lastEndModal = false;
  setup = null; $('draft').style.display = 'none'; state = init(mode); selId = null; legal = [];
  updateTurnStatus(); render();
  if (mode === 'draft12') draftStart(); else if (roomRef) syncStateToDB();
}


function runSim() {
  let w = 0, b = 0, d = 0, oob = 0, dup = 0;
  for (let g = 0; g < 1000; g++) {
    const s = init(mode);
    for (let ply = 0; ply < 180; ply++) {
      if (s.winner) break;
      const all = [];
      for (const mm of genMoves(s)) all.push({ p: s.pieces.find(x => x.id === mm.id), m: mm.m });
      if (!all.length) break;
      const caps = all.filter(x => x.m.cap || x.m.jump);
      const pick = (caps.length && Math.random() < .75) ? caps[Math.floor(Math.random() * caps.length)] : all[Math.floor(Math.random() * all.length)];
      apply(s, pick.p, pick.m);
      const ids = new Set();
      for (const p of s.pieces) { if (p.r < 0 || p.c < 0 || p.r + p.size > s.size || p.c + p.size > s.size) oob++; if (ids.has(p.id)) dup++; ids.add(p.id); }
    }
    if (s.winner === 'white') w++; else if (s.winner === 'black') b++; else d++;
  }
  const note = Math.abs(w - b) <= 80 && d <= 200 ? '✅ Denge sağlıklı görünüyor.' : 'ℹ️ İlk hamle avantajı veya beraberlik oranı biraz yüksek.';
  $('sim').textContent = `Mod: ${mode} (1000 Maç)\n⚪ Beyaz: ${w} (%${(w/10).toFixed(1)})\n🟣 Siyah: ${b} (%${(b/10).toFixed(1)})\n🤝 Beraberlik: ${d} (%${(d/10).toFixed(1)})\n🛠️ Sınır Dışı Bug: ${oob} | Tekrarlanan ID: ${dup}\n${note}`;
}

function botPlay() {
  if (gameType !== 'bot' || state.winner || setup || state.turn !== botColor) return;
  let r = null;
  if (botDepth === 1 && Math.random() < .3) { const mv = genMoves(state); if (mv.length) r = mv[Math.floor(Math.random() * mv.length)]; }
  if (!r) r = botChoose(state, botDepth, 1200);
  if (!r) { setStatus('Bot hamle bulamadı.'); return; }
  _doMove(state.pieces.find(x => x.id === r.id), r.m); updateUndoUI();
}
function cycleDepth() { botDepth = botDepth % 4 + 1; $('depthBtn').textContent = '🧠 Zorluk: ' + LV[botDepth - 1]; updateInfo(); }

function runBotTest() {
  if (testing) return; testing = true; const N = 20, D = botDepth, out = $('sim');
  let g = 0, w = 0, b = 0, d = 0, plies = 0, adj = 0; const atk = {};
  function one() {
    if (g >= N) {
      const top = Object.entries(atk).sort((x, y) => y[1] - x[1]).map(([t, n]) => `${META[t].i} ${META[t].n}: ${n}`).join('\n');
      const gap = Math.abs(w - b);
      const note = d > N / 2 ? 'ℹ️ Çok beraberlik var.' : gap >= N * 0.3 ? '⚠️ Bir taraf belirgin önde.' : '✅ Belirgin bir taraf avantajı görünmüyor.';
      out.textContent = `Bot testi: mod ${mode}, derinlik ${D}, ${N} maç\n⚪ Beyaz: ${w} | 🟣 Siyah: ${b} | 🤝 Beraberlik: ${d}\nOrtalama: ${(plies/N).toFixed(0)} hamle\nTaş üstünlüğüyle biten: ${adj}\nYenilen taş:\n${top || '-'}\n${note}`;
      testing = false; return;
    }
    const s = init(mode); let ply = 0; const cap = s.size === 8 ? 120 : 160;
    for (; ply < cap && !s.winner; ply++) {
      const r = botChoose(s, D); if (!r) break;
      const p = s.pieces.find(x => x.id === r.id), ty = p.type, before = s.pieces.length;
      apply(s, p, r.m);
      const k = before - s.pieces.length; if (k > 0) atk[ty] = (atk[ty] || 0) + k;
    }
    plies += ply;
    if (s.winner === 'white') w++; else if (s.winner === 'black') b++; else if (s.winner === 'draw') d++;
    else { let df = 0; for (const p of s.pieces) if (p.type !== 'K') df += (p.color === 'white' ? 1 : -1) * VAL[p.type]; if (df >= 3) { w++; adj++; } else if (df <= -3) { b++; adj++; } else d++; }
    g++; out.textContent = `Bot testi çalışıyor: ${g}/${N}...`; setTimeout(one, 0);
  }
  out.textContent = 'Bot testi başlıyor...'; setTimeout(one, 0);
}

function draftStart() {
  setup = { phase: gameType === 'bot' ? humanColor : 'white', left: { white: DRAFT_BUDGET, black: DRAFT_BUDGET }, saved: [] };
  state.pieces = []; state.winner = null; state.last = { white: null, black: null }; selId = null; legal = []; dType = 'K';
  setStatus(`${setup.phase === 'white' ? 'Beyaz: alttaki' : 'Siyah: üstteki'} 3 sırayı diz. Önce Şah’ı koy.`); render(); drawDraft();
}
function draftCell(r, c) {
  if (!setup) return false; if (setup.phase === 'pass' || setup.phase === 'wait') return true;
  const ph = setup.phase, r0 = ph === 'white' ? 9 : 0, sz = META[dType].s;
  if (r < r0 || r + sz > r0 + 3 || c + sz > state.size) { setStatus('Taş kendi 3 sıranın içinde kalmalı.'); return true; }
  for (let a = 0; a < sz; a++) for (let b = 0; b < sz; b++) if (at(state, r + a, c + b)) { setStatus('Orası dolu.'); return true; }
  const [cost, lim] = DCOST[dType], used = state.pieces.filter(p => p.color === ph && p.type === dType).length;
  if (used >= lim) { setStatus(`${META[dType].n} sınırına ulaştın (${lim}).`); return true; }
  if (cost > setup.left[ph]) { setStatus('Puanın yetmiyor.'); return true; }
  add(state, dType, ph, r, c); setup.left[ph] -= cost; setStatus(`${META[dType].n} yerleşti.`); render(); drawDraft(); return true;
}
function draftPiece(p) {
  if (!setup) return false;
  if (setup.phase !== 'pass' && setup.phase !== 'wait' && p.color === setup.phase) {
    state.pieces = state.pieces.filter(x => x.id !== p.id); setup.left[p.color] += DCOST[p.type][0];
    setStatus(`${META[p.type].n} kaldırıldı.`); render(); drawDraft();
  }
  return true;
}
function drawDraft() {
  const el = $('draft'); if (!setup) { el.style.display = 'none'; return; } el.style.display = 'block'; const ph = setup.phase;
  if (ph === 'wait') { el.innerHTML = '<b>✅ Kurulumun gönderildi!</b><div style="font-size:12px;margin:6px 0">Rakip taşlarını dizip Hazırım dediğinde oyun otomatik başlayacak.</div>'; return; }
  if (ph === 'pass') { el.innerHTML = '<b>🔒 Beyaz kurulum gizlendi.</b><div style="font-size:12px;margin:6px 0">Telefonu siyah oyuncuya ver.</div><button class="primary" onclick="draftBlack()">🟣 Siyah kurulumuna başla</button>'; return; }
  const mine = state.pieces.filter(p => p.color === ph);
  let h = `<b>${ph === 'white' ? '⚪ Beyaz' : '🟣 Siyah'} kuruluyor</b> · Kalan: <b>${setup.left[ph]}</b> / ${DRAFT_BUDGET}<div class="palette">`;
  for (const k of Object.keys(DCOST)) {
    const used = mine.filter(p => p.type === k).length, [c, lim] = DCOST[k];
    h += `<button class="pal${dType === k ? ' active' : ''}" onclick="dType='${k}';drawDraft()"><span style="font-size:15px">${META[k].i}</span><span>${META[k].n}</span><span>${c}p · ${used}/${lim}</span></button>`;
  }
  h += '</div><div style="margin-top:8px"><button class="primary" onclick="draftReady()">✅ Hazırım</button></div>'; el.innerHTML = h;
}
function drawSetup() {
  if (!setup || setup.phase === 'pass' || setup.phase === 'wait') return;
  const board = $('board'), cell = parseFloat(board.style.width) / state.size, w = setup.phase === 'white';
  const z = document.createElement('div');
  z.style.cssText = `position:absolute;z-index:2;pointer-events:none;left:0;top:${(w ? 9 : 0) * cell}px;width:100%;height:${3 * cell}px;background:${w ? 'rgba(250,204,21,.22)' : 'rgba(168,85,247,.25)'};outline:2px dashed ${w ? '#facc15' : '#a855f7'}`;
  board.appendChild(z);
}
function draftBlack() { setup.phase = 'black'; dType = 'K'; setStatus('Siyah: üstteki 3 sırayı diz. Önce Şah’ı koy.'); render(); drawDraft(); }
function draftReady() {
  const ph = setup.phase; if (!state.pieces.some(p => p.color === ph && p.type === 'K')) { setStatus('Önce Şah’ı koymalısın.'); return; }
  if (gameType === 'bot') {
    const hs = DRAFT_BUDGET - setup.left[humanColor], bs = botDraft(botColor);
    const sw = humanColor === 'white' ? hs : bs, sb = humanColor === 'white' ? bs : hs;
    state.turn = sw < sb ? 'white' : sb < sw ? 'black' : (Math.random() < .5 ? 'white' : 'black');
    if (state.clock) state.clock.last = srvNow(); setup = null; drawDraft(); updateTurnStatus(); render(); updateUndoUI(); kickBot(); return;
  }
  if (roomRef && myColor) {
    const myPieces = state.pieces.filter(p => p.color === myColor).map(p => ({ type: p.type, r: p.r, c: p.c }));
    const spent = DRAFT_BUDGET - setup.left[myColor];
    const upd = {}; upd['draft/' + myColor + 'Ready'] = true; upd['draft/' + myColor + 'Pieces'] = JSON.stringify(myPieces); upd['draft/' + myColor + 'Spent'] = spent;
    setup.phase = 'wait'; setStatus('⏳ Hazırsın! Rakibin kurulumunu bitirmesi bekleniyor...'); render(); drawDraft(); roomRef.update(upd); return;
  }
  if (ph === 'white') { setup.saved = state.pieces.filter(p => p.color === 'white').map(p => ({ type: p.type, r: p.r, c: p.c })); state.pieces = []; setup.phase = 'pass'; setStatus('Beyaz hazır. Telefonu siyaha ver.'); render(); drawDraft(); }
  else {
    for (const p of setup.saved) add(state, p.type, 'white', p.r, p.c);
    const sw = DRAFT_BUDGET - setup.left.white, sb = DRAFT_BUDGET - setup.left.black;
    state.turn = sw < sb ? 'white' : sb < sw ? 'black' : (Math.random() < .5 ? 'white' : 'black');
    if (state.clock) state.clock.last = srvNow(); setup = null; drawDraft(); setStatus(`Kurulum bitti. ${state.turn === 'white' ? '⚪ Beyaz' : '🟣 Siyah'} başlar.`); render();
    if (botOn && state.turn === 'black') setTimeout(botPlay, 250);
  }
}

function setTab(x) { ['local','online','bot'].forEach(k => { $('tab' + k).classList.toggle('active', k === x); $('set' + k).style.display = k === x ? 'block' : 'none'; }); }
function setNick() { nickName = $('nick').value.trim().slice(0, 14) || ('Oyuncu' + Math.floor(100 + Math.random() * 900)); $('nick').value = nickName; }
function nickInGame(v) { nickName = (v.trim() || 'Oyuncu').slice(0, 14); $('nick2').value = nickName; $('nick').value = nickName; if (presRef) presRef.update({ name: nickName }); saveSession(); updateInfo(); }
function startGame(type) {
  setNick(); readClock(); gameType = type; mode = $('lobbyMode').value; botOn = type === 'bot'; free = false; hist = []; myColor = null;
  if (type === 'bot') { botDepth = +$('botLevel').value; const sd = $('botSide').value; humanColor = sd === 'random' ? (Math.random() < .5 ? 'white' : 'black') : sd; botColor = humanColor === 'white' ? 'black' : 'white'; myColor = humanColor; }
  showGame(); resetGame(); kickBot();
}
function showGame() { $('menu').style.display = 'none'; $('game').style.display = 'flex'; $('nick2').value = nickName; applyCtx(); updateInfo(); render(); }
function applyCtx() {
  const L = gameType === 'local', B = gameType === 'bot', O = gameType === 'online';
  document.querySelectorAll('.local-only').forEach(e => e.style.display = L ? '' : 'none');
  document.querySelectorAll('.bot-only').forEach(e => e.style.display = B ? '' : 'none');
  document.querySelectorAll('.online-only').forEach(e => e.style.display = O ? '' : 'none');
  document.querySelectorAll('.ob-only').forEach(e => e.style.display = (O || B) ? '' : 'none');
  if (!L) { adminOpen = false; document.querySelectorAll('.admin-only').forEach(e => e.style.display = 'none'); }
  $('depthBtn').textContent = '🧠 Zorluk: ' + LV[botDepth - 1]; $('notice').style.display = 'none'; updateUndoUI();
}
function updateInfo() {
  let s;
  if (gameType === 'online' && roomCode) { const opp = myColor === 'white' ? 'black' : 'white', p = ((roomVal || {}).players || {})[opp]; s = `🟢 Oda: ${roomCode} | Sen: ${myColor === 'white' ? '⚪' : '🟣'} ${nickName} | Rakip: ${p && p.name ? p.name : 'bekleniyor…'}`; }
  else if (gameType === 'bot') s = `🤖 Bota karşı | Sen: ${humanColor === 'white' ? '⚪ Beyaz' : '🟣 Siyah'} (${nickName}) | Zorluk: ${LV[botDepth - 1]}`;
  else s = `🖐️ Yerel oyun | ${nickName}`;
  $('onlineInfo').textContent = s;
}
function exitToMenu() {
  leaveRoom(); closeModal(); gameType = 'local'; botOn = false; myColor = null; setup = null; hist = []; selId = null; legal = [];
  $('draft').style.display = 'none'; $('game').style.display = 'none'; $('menu').style.display = 'flex';
}
function newGame() {
  hist = [];
  if (gameType === 'online' && roomRef) {
    const rq = roomVal && roomVal.rematch; if (rq && rq.status === 'pending') { flash('⏳ İstek zaten bekliyor.'); return; }
    roomRef.child('rematch').set({ from: myColor, status: 'pending' }); flash('🔄 Yeni maç isteği gönderildi. Rakibin onayı bekleniyor.'); return;
  }
  resetGame(); kickBot();
}
function acceptRematch() {
  hist = []; roomRef.child('rematch').remove();
  if (mode === 'draft12') { setup = null; roomRef.update({ state: null, prev: null, lastMover: null, undo: null, updatedAt: Date.now(), draft: { done: false, whiteReady: false, blackReady: false } }); }
  else resetGame();
}
function handleRematch(val) {
  const u = val.rematch; if (!u) { closeModal('rematch'); return; }
  if (u.status === 'pending' && u.from !== myColor && modalId !== 'rematch') {
    showModal({
      id: 'rematch', title: '🔄 Yeni maç isteği', text: nameOf(u.from) + ' yeni maç başlatmak istiyor. Mevcut oyun kaybolacak. Kabul ediyor musun?',
      buttons: [{ t: 'Reddet', cls: 'danger', fn: () => roomRef.child('rematch').set({ from: u.from, status: 'rejected' }) }, { t: 'Kabul Et', cls: 'primary', fn: acceptRematch }]
    });
  }
  if (u.status === 'rejected' && u.from === myColor) { flash('❌ Rakip yeni maçı reddetti.'); roomRef.child('rematch').remove(); }
}
function kickBot() { if (gameType === 'bot' && !setup && !state.winner && state.turn === botColor) setTimeout(botPlay, 400); }
function botDraft(color) {
  const r0 = color === 'white' ? 9 : 0, cnt = {}; let left = DRAFT_BUDGET;
  const put = (ty, r, c) => {
    const z = META[ty].s; if (r < r0 || r + z > r0 + 3 || c + z > state.size) return false;
    for (let a = 0; a < z; a++) for (let b = 0; b < z; b++) if (at(state, r + a, c + b)) return false;
    add(state, ty, color, r, c); return true;
  };
  put('K', color === 'white' ? 11 : 0, 4 + Math.floor(Math.random() * 4));
  const types = Object.keys(DCOST).filter(k => k !== 'K');
  for (let i = 0; i < 500 && left > 0; i++) {
    const ty = types[Math.floor(Math.random() * types.length)], [cost, lim] = DCOST[ty];
    if (cost > left || (cnt[ty] || 0) >= lim) continue;
    if (put(ty, r0 + Math.floor(Math.random() * 3), Math.floor(Math.random() * state.size))) { cnt[ty] = (cnt[ty] || 0) + 1; left -= cost; }
  }
  return DRAFT_BUDGET - left;
}
function copyLink() {
  const url = location.origin + location.pathname + '?oda=' + roomCode;
  if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => flash('🔗 Bağlantı kopyalandı.')).catch(() => prompt('Bağlantı:', url)); else prompt('Bağlantı:', url);
}
function undoClick() {
  if (gameType === 'online') { if (!roomRef) return; roomRef.child('undo').set({ from: myColor, status: 'pending' }); flash('↩️ Geri alma isteği gönderildi.'); return; }
  if (!hist.length || setup) return;
  state = JSON.parse(hist.pop()); if (state.clock) state.clock.last = srvNow(); selId = null; legal = []; updateTurnStatus(); render(); updateUndoUI();
}
function initMenu() {
  const q = (new URLSearchParams(location.search).get('oda') || '').toUpperCase(), ss = loadSession();
  if (ss && (!q || q === ss.code)) { nickName = ss.nick || ''; $('nick').value = nickName; joinRoom(ss.code, ss); return; }
  if (q) { $('roomInput').value = q; setTab('online'); }
}

function readClock() { clockCfg = { min: +$('clockMin').value, inc: +$('clockInc').value }; }
function mkClock() { return clockCfg.min > 0 ? { w: clockCfg.min * 60000, b: clockCfg.min * 60000, inc: clockCfg.inc * 1000, last: srvNow(), min: clockCfg.min, incs: clockCfg.inc } : null; }
function tickClock(s, who) { const k = who === 'white' ? 'w' : 'b', now = srvNow(); s.clock[k] = Math.max(0, s.clock[k] - (now - s.clock.last)) + s.clock.inc; s.clock.last = now; }
function fmt(ms) { ms = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(ms / 60) + ':' + String(ms % 60).padStart(2, '0'); }
function updateClock() {
  const el = $('clockBar'), c = state && state.clock; if (!c || setup) { el.style.display = 'none'; return; }
  const run = !state.winner, left = col => c[col === 'white' ? 'w' : 'b'] - (run && state.turn === col ? srvNow() - c.last : 0);
  const w = left('white'), b = left('black'); el.style.display = 'flex';
  el.innerHTML = `<span class="${run && state.turn === 'white' ? 'on' : ''}">⚪ ${fmt(w)}</span><span class="${run && state.turn === 'black' ? 'on' : ''}">🟣 ${fmt(b)}</span>`;
  if (run && (state.turn === 'white' ? w : b) <= 0) flagFall();
}
function flagFall() { if (state.winner) return; state.winner = state.turn === 'white' ? 'black' : 'white'; state.timeout = true; if (roomRef) syncStateToDB(); updateTurnStatus(); render(); updateUndoUI(); }
function drawLM() {
  const lm = state.lm; if (!lm || setup) return; if (lm.h && myColor && lm.c !== myColor) return;
  const board = $('board'), cell = parseFloat(board.style.width) / state.size;
  for (const q of [lm.a, lm.b]) { const d = document.createElement('div'); d.className = 'lm'; d.style.cssText = `left:${q[1] * cell}px;top:${q[0] * cell}px;width:${lm.z * cell}px;height:${lm.z * cell}px`; board.appendChild(d); }
}
function drawBars() {
  const c = state.cap || { white: [], black: [] }, f = a => a.length ? a.map(t => META[t].i).join(' ') : '–';
  $('capBar').innerHTML = `<span>⚪ kaybetti: ${f(c.white)}</span><span>🟣 kaybetti: ${f(c.black)}</span>`; updateClock();
}
function notifyTurn() {
  if (document.hidden) document.title = '🟢 Sıra sende — MOBA Satranç';
  try { if (navigator.vibrate) navigator.vibrate(150); } catch (e) {}
  try { const ac = new (window.AudioContext || window.webkitAudioContext)(), o = ac.createOscillator(), g = ac.createGain(); o.connect(g); g.connect(ac.destination); o.frequency.value = 660; g.gain.value = .05; o.start(); o.stop(ac.currentTime + .12); } catch (e) {}
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) document.title = 'MOBA Satranç v3.7'; });

function resign() { showModal({ id: 'confirm', title: '🏳️ Teslim ol', text: 'Maçı kaybetmiş sayılacaksın. Emin misin?', buttons: [{ t: 'Teslim Ol', cls: 'danger', fn: doResign }, { t: 'Vazgeç', cls: 'primary' }] }); }
function doResign() { if (state.winner || setup) return; const me = gameType === 'bot' ? humanColor : myColor; state.winner = me === 'white' ? 'black' : 'white'; state.resigned = true; if (roomRef) syncStateToDB(); updateTurnStatus(); render(); updateUndoUI(); }
function offerDraw() {
  if (!roomRef || state.winner || setup) return; const d = roomVal && roomVal.draw;
  if (d && d.status === 'pending') { flash('⏳ Teklif zaten bekliyor.'); return; }
  roomRef.child('draw').set({ from: myColor, status: 'pending' }); flash('🤝 Beraberlik teklifi gönderildi.');
}
function handleDraw(val) {
  const u = val.draw; if (!u) { closeModal('draw'); return; }
  if (u.status === 'pending' && u.from !== myColor && modalId !== 'draw') {
    showModal({
      id: 'draw', title: '🤝 Beraberlik teklifi', text: nameOf(u.from) + ' beraberlik teklif ediyor. Kabul ediyor musun?',
      buttons: [{ t: 'Reddet', cls: 'danger', fn: () => roomRef.child('draw').set({ from: u.from, status: 'rejected' }) }, { t: 'Kabul Et', cls: 'primary', fn: acceptDraw }]
    });
  }
  if (u.status === 'rejected' && u.from === myColor) { flash('❌ Rakip beraberliği reddetti.'); roomRef.child('draw').remove(); }
}
function acceptDraw() { roomRef.child('draw').remove(); if (state.winner || setup) return; state.winner = 'draw'; state.drawAgreed = true; syncStateToDB(); updateTurnStatus(); render(); }

function sendReact(e) { if (!roomRef || Date.now() - lastSend < 1000) return; lastSend = Date.now(); roomRef.child('react').set({ from: myColor, e, t: srvNow() }); }
function handleReact(val) {
  const r = val.react; if (!r || r.t === lastReactT) return; lastReactT = r.t; if (srvNow() - r.t > 5000) return;
  const el = $('react'); el.textContent = (r.from === myColor ? 'Sen' : nameOf(r.from)) + ': ' + r.e; el.style.display = 'block';
  clearTimeout(reactT); reactT = setTimeout(() => { el.style.display = 'none'; }, 2500);
}

function showGuide() {
  let h = '';
  for (const k of Object.keys(META)) {
    const d = DCOST[k] ? ` <span style="color:#94a3b8">(Draft: ${DCOST[k][0]}p, en fazla ${DCOST[k][1]})</span>` : '';
    h += `<div style="text-align:left;margin:8px 0"><b>${META[k].i} ${META[k].n}</b>${d}<br>${GUIDE[k] || ''}</div>`;
  }
  showModal({ id: 'guide', title: '❓ Taş Rehberi', html: h, buttons: [{ t: 'Kapat', cls: 'primary' }] });
}

window.addEventListener('resize', () => { if (state && $('game').style.display !== 'none') render(); });
window.addEventListener('beforeunload', e => { if (roomRef && state && !state.winner) { e.preventDefault(); e.returnValue = ''; } });
renderPalette(); resetGame(); initMenu(); setInterval(() => { if (state && $('game').style.display !== 'none') updateClock(); }, 250);
// 4. Ses Efektleri & Oyun Sonu Ekranı
function playSfx(type) {
  try {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const now = ac.currentTime;

    if (type === 'move') {
      // Tok ahşap tıkırtısı
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(220, now);
      o.frequency.exponentialRampToValueAtTime(75, now + 0.055);
      g.gain.setValueAtTime(0.18, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      o.connect(g); g.connect(ac.destination);
      o.start(now); o.stop(now + 0.065);
    } else if (type === 'cap' || type === 'mega') {
      // Ağır çarpma + kısa gürültü
      const heavy = type === 'mega';
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(heavy ? 110 : 160, now);
      o.frequency.exponentialRampToValueAtTime(35, now + (heavy ? 0.22 : 0.12));
      g.gain.setValueAtTime(heavy ? 0.24 : 0.16, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.24 : 0.13));
      const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500;
      o.connect(f); f.connect(g); g.connect(ac.destination);
      o.start(now); o.stop(now + (heavy ? 0.25 : 0.14));
    } else if (type === 'stealth') {
      // Gölge gizlenme/çıkma
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(520, now);
      o.frequency.exponentialRampToValueAtTime(180, now + 0.18);
      g.gain.setValueAtTime(0.08, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      o.connect(g); g.connect(ac.destination);
      o.start(now); o.stop(now + 0.21);
    } else if (type === 'win') {
      // Kısa zafer akoru
      [523.25, 659.25, 783.99].forEach((freq, i) => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(freq, now + i * 0.09);
        g.gain.setValueAtTime(0.09, now + i * 0.09);
        g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.09 + 0.35);
        o.connect(g); g.connect(ac.destination);
        o.start(now + i * 0.09); o.stop(now + i * 0.09 + 0.36);
      });
    }
  } catch (e) {}
}

function triggerHitFX(r, c, size, heavy) {
  const board = $('board');
  if (!board) return;
  if (heavy) {
    board.classList.remove('shake');
    void board.offsetWidth;
    board.classList.add('shake');
  }
  const cell = parseFloat(board.style.width) / state.size;
  const fx = document.createElement('div');
  fx.className = 'fx-burst';
  const sz = (size || 1) * cell;
  fx.style.cssText = `left:${c * cell}px;top:${r * cell}px;width:${sz}px;height:${sz}px`;
  board.appendChild(fx);
  setTimeout(() => fx.remove(), 380);
}


let _lastEndModal = false;
const _origDoMove = _doMove;
_doMove = function(piece, mv) {
  const before = state.pieces.length;
  _origDoMove(piece, mv);
   if (!anMode) recordSnap();
  if (state.winner && !_lastEndModal) {
    _lastEndModal = true;
    playSfx('win');
    const isDraw = state.winner === 'draw';
    const isKingKill = !isDraw && !state.timeout && !state.resigned && !state.forfeit;
    const showEnd = () => {
      const title = isDraw ? '🤝 Beraberlik!' : `🏆 ${state.winner === 'white' ? 'Beyaz' : 'Siyah'} Kazandı!`;
      const sub = isDraw ? 'Maç berabere bitti.' : (state.timeout ? 'Rakibin süresi doldu.' : state.resigned ? 'Rakip teslim oldu.' : state.forfeit ? 'Rakip ayrıldı.' : 'Şah alındı!');
      showModal({
        id: 'gameover',
        title,
        html: `<div class="end-badge">${isDraw ? '🤝' : '👑'}</div><p>${sub}</p>`,
        buttons: [
          { t: '🔄 Yeni Maç', cls: 'primary', fn: () => { _lastEndModal = false; newGame(); } },
          { t: '🏠 Ana Menü', cls: '', fn: () => { _lastEndModal = false; exitToMenu(); } }
        ]
      });
    };
    if (isKingKill) playFinisher(piece.type, showEnd);
    else showEnd();

    } else if (!state.winner) {
    _lastEndModal = false;
    if (mv.toggleStealth) playSfx('stealth');
    else if (state.pieces.length < before) {
      const isMega = piece.type === 'MK';
      playSfx(isMega ? 'mega' : 'cap');
      triggerHitFX(mv.r, mv.c, piece.size, isMega);
    } else playSfx('move');
  }
};


// 5. Draft Denge Testi
function runDraftTest() {
  if (testing) return;
  testing = true;
  const N = 20, out = $('sim');
  let g = 0, w = 0, b = 0, d = 0;
  const winsByType = {}, usedByType = {};

  function buildDraftState() {
    const s = init('12arena');
    s.pieces = [];
    for (const col of ['white', 'black']) {
      const r0 = col === 'white' ? 9 : 0;
      const cnt = {};
      let left = DRAFT_BUDGET;
      const put = (ty, r, c) => {
        const z = META[ty].s;
        if (r < r0 || r + z > r0 + 3 || c + z > s.size) return false;
        for (let a = 0; a < z; a++) for (let b = 0; b < z; b++) if (at(s, r + a, c + b)) return false;
        add(s, ty, col, r, c);
        return true;
      };
      put('K', col === 'white' ? 11 : 0, 4 + Math.floor(Math.random() * 4));
      const types = Object.keys(DCOST).filter(k => k !== 'K');
      for (let i = 0; i < 400 && left > 0; i++) {
        const ty = types[Math.floor(Math.random() * types.length)], [cost, lim] = DCOST[ty];
        if (cost > left || (cnt[ty] || 0) >= lim) continue;
        if (put(ty, r0 + Math.floor(Math.random() * 3), Math.floor(Math.random() * s.size))) {
          cnt[ty] = (cnt[ty] || 0) + 1;
          left -= cost;
        }
      }
    }
    return s;
  }

  function step() {
    if (g >= N) {
      const rows = Object.keys(DCOST).filter(k => k !== 'K' && usedByType[k]).map(k => {
        const rate = ((winsByType[k] || 0) / usedByType[k] * 100).toFixed(0);
        return `${META[k].i} ${META[k].n} (${DCOST[k][0]}p): %${rate} (${winsByType[k] || 0}/${usedByType[k]})`;
      }).join('\n');
      out.textContent = `Draft Denge Testi (${N} maç, derinlik 2)\n⚪ Beyaz: ${w} | 🟣 Siyah: ${b} | 🤝 Beraberlik: ${d}\n\nTaş Kazanma Oranları:\n${rows}`;
      testing = false;
      return;
    }
    const s = buildDraftState();
    const wTypes = new Set(s.pieces.filter(p => p.color === 'white').map(p => p.type));
    const bTypes = new Set(s.pieces.filter(p => p.color === 'black').map(p => p.type));
    for (let ply = 0; ply < 100 && !s.winner; ply++) {
      const r = botChoose(s, 2, 300);
      if (!r) break;
      apply(s, s.pieces.find(x => x.id === r.id), r.m);
    }
    let res = s.winner;
    if (!res) {
      let df = 0;
      for (const p of s.pieces) if (p.type !== 'K') df += (p.color === 'white' ? 1 : -1) * VAL[p.type];
      res = df >= 3 ? 'white' : df <= -3 ? 'black' : 'draw';
    }
    if (res === 'white') w++; else if (res === 'black') b++; else d++;
    wTypes.forEach(t => { usedByType[t] = (usedByType[t] || 0) + 1; if (res === 'white') winsByType[t] = (winsByType[t] || 0) + 1; });
    bTypes.forEach(t => { usedByType[t] = (usedByType[t] || 0) + 1; if (res === 'black') winsByType[t] = (winsByType[t] || 0) + 1; });
    g++;
    out.textContent = `Draft denge testi çalışıyor: ${g}/${N}...`;
    setTimeout(step, 0);
  }
  out.textContent = 'Draft denge testi başlıyor...';
  setTimeout(step, 0);
}
// Şah Yeme Bitiriş (Finisher) Sistemi
const FINISHER_TEXT = {
  MK: 'EZİLDİ! 💥',
  B: 'KESKİN NİŞANCI! 🎯',
  Q: 'ŞAH MAT! ♛',
  NQ: 'EFSANEVİ BİTİRİŞ! 🏇',
  SD: 'SUİKAST! 👻',
  CH: 'KOPYALANDI! 🦎',
  SH: 'KALKANLA BİTİRİŞ! 🛡️',
  N: 'SÜRPRİZ SALDIRI! ♞',
  R: 'YIKIM! ♜',
  P: 'TERFİ ÖNCESİ ŞOK! ♟'
};

function playFinisher(attackerType, onDone) {
  let el = $('finisher');
  if (!el) {
    el = document.createElement('div');
    el.id = 'finisher';
    document.body.appendChild(el);
  }
  const gifPath = `./finisher_${attackerType}.gif`;
  const txt = FINISHER_TEXT[attackerType] || 'ŞAH ALINDI! 👑';
  const ico = (META[attackerType] && META[attackerType].i) || '👑';

  // Eğer GitHub'da finisher_MK.gif gibi bir dosya varsa onu oynatır, yoksa şık ikon animasyonu gösterir
  el.innerHTML = `
    <img class="fin-media" src="${gifPath}" onerror="this.remove();this.nextElementSibling.style.display='block'" />
    <div class="fin-icon" style="display:none">${ico}</div>
    <div class="fin-text">${txt}</div>
  `;
  el.classList.add('show');
  triggerHitFX(Math.floor(state.size / 2), Math.floor(state.size / 2), 2, true);

  setTimeout(() => {
    el.classList.remove('show');
    if (onDone) onDone();
  }, 1600);
}
const SFX_FILES = {
  win: new Audio('./win.mp3'),
  rook: new Audio('./rook.mp3'),
  cap: new Audio('./cap.mp3'),
  move: new Audio('./move.mp3')
};

function playMp3(name) {
  const a = SFX_FILES[name];
  if (!a) return false;
  a.currentTime = 0;
  a.play().catch(() => {});
  return true;
}
// --- Maç Analizi & Gelişmiş Oyun Sonu Sistemi ---
let matchHist = []; // Tüm hamlelerin tahta geçmişi
let anMode = false, anIdx = 0;

function recordSnap() {
  if (!state) return;
  const s = JSON.stringify(state);
  if (!matchHist.length || matchHist[matchHist.length - 1] !== s) {
    matchHist.push(s);
  }
}

function showGameOver() {
  if (!state || !state.winner || _lastEndModal || anMode) return;
  _lastEndModal = true;
  if (typeof playSfx === 'function') playSfx('win');
  const isDraw = state.winner === 'draw';
  const title = isDraw ? '🤝 Beraberlik!' : `🏆 ${state.winner === 'white' ? 'Beyaz' : 'Siyah'} Kazandı!`;
  const sub = isDraw
    ? 'Maç berabere bitti.'
    : state.timeout ? 'Rakibin süresi doldu.'
    : state.resigned ? 'Rakip teslim oldu.'
    : state.forfeit ? 'Rakip oyundan ayrıldı.'
    : 'Şah alındı!';

  const btns = [
    { t: '🔍 Analiz Et', cls: 'primary', fn: () => startAnalysis() },
    { t: '🔄 Rövanş İste', cls: 'primary', fn: () => { _lastEndModal = false; newGame(); } }
  ];
  if (gameType === 'online') {
    btns.push({ t: '🆕 Yeni Oda', cls: '', fn: () => { leaveRoom(); createRoom(); } });
  }
  btns.push({ t: '🏠 Ana Menü', cls: '', fn: () => { _lastEndModal = false; exitToMenu(); } });

  showModal({
    id: 'gameover',
    title,
    html: `<div class="end-badge">${isDraw ? '🤝' : '👑'}</div><p>${sub}</p>`,
    buttons: btns
  });
}

function startAnalysis() {
  if (!matchHist.length) recordSnap();
  anMode = true;
  anIdx = matchHist.length - 1;
  $('analysisBar').style.display = 'flex';
  updateAnalysisView();
}

function stopAnalysis() {
  anMode = false;
  $('analysisBar').style.display = 'none';
}

function anStep(delta) {
  if (!anMode || !matchHist.length) return;
  anIdx = Math.max(0, Math.min(matchHist.length - 1, anIdx + delta));
  updateAnalysisView();
}

function updateAnalysisView() {
  state = JSON.parse(matchHist[anIdx]);
  selId = null; legal = [];
  $('anInfo').textContent = `${anIdx}/${matchHist.length - 1}`;
  setStatus(`🔍 Analiz Modu — Hamle ${anIdx}/${matchHist.length - 1}`);
  render();
}
