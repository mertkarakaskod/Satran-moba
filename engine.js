const META = {
  K: { n: 'Şah', i: '👑', s: 1 },
  Q: { n: 'Vezir', i: '♛\uFE0E', s: 1 },
  R: { n: 'Kale', i: '♜\uFE0E', s: 1 },
  B: { n: 'Fil', i: '♝\uFE0E', s: 1 },
  N: { n: 'At', i: '♞\uFE0E', s: 1 },
  P: { n: 'Piyon', i: '♟\uFE0E', s: 1 },
  MK: { n: 'Mega', i: '🐴', s: 2 },
  SH: { n: 'Kalkan', i: '🛡️', s: 1 },
  CH: { n: 'Bukalemun', i: '🦎', s: 1 },
  NQ: { n: 'Atlı Vezir', i: '🏇', s: 1 },
  SD: { n: 'Gölge', i: '👻', s: 1 }
};

const MKO = [[-4,-2],[-4,2],[4,-2],[4,2],[-2,-4],[-2,4],[2,-4],[2,4]];
const DRAW_PLIES = 60;
const DRAFT_BUDGET = 60;
const DCOST = {
  K: [0, 1], P: [1, 12], N: [3, 4], B: [3, 4], R: [4, 3], Q: [5, 2],
  NQ: [8, 1], MK: [7, 2], SH: [5, 2], CH: [4, 2], SD: [5, 2]
};
const VAL = { K: 1000, Q: 9, R: 5, B: 3, N: 3, P: 1, MK: 8, SH: 4, CH: 4, NQ: 12, SD: 5 };

const GUIDE = {
  K: 'Her yöne 1 kare. Yenilirse maç biter.',
  Q: 'Düz ve çapraz, sınırsız.',
  R: 'Düz, sınırsız.',
  B: 'Çapraz, sınırsız.',
  N: 'L şeklinde zıplar.',
  P: 'İleri 1 adım; hiç oynamadıysa 2 adım. Önündekini de çaprazdakini de yer. Geri gitmez. Son sıraya varınca Vezir olur.',
  MK: '2x2 dev taş. 4-2 L sıçrayışı yapar, indiği 4 karedeki rakip taşları yer.',
  SH: 'Dik komşularındaki dost taşları yenilmez yapar.',
  CH: 'Rakibin son oynadığı taşın hareketini taklit eder. Rakip oynayana kadar kilitli.',
  NQ: 'Vezir + At gibi hareket eder.',
  SD: 'Her yöne 1-2 kare. Taşa tekrar dokunmak (bir hamle) onu gizler ya da ortaya çıkarır. Gizliyken rakip göremez ve taş yiyemez; üstüne basan rakip taşı yok eder.'
};

let nid = 1;
function add(s, type, color, r, c) {
  const p = { id: nid++, type, color, r, c, size: META[type].s };
  if (type === 'SD') p.hidden = false;
  s.pieces.push(p);
  return p;
}

function init(m) {
  if (m === 'draft12') m = '12arena';
  nid = 1;
  const n = m === '8classic' ? 8 : 12;
  const s = {
    mode: m, size: n, turn: 'white', winner: null, quiet: 0,
    pieces: [], last: { white: null, black: null },
    cap: { white: [], black: [] }, clock: mkClock()
  };
  if (m === '8classic') {
    const b = ['R','N','B','Q','K','B','N','R'];
    for (let c = 0; c < 8; c++) {
      add(s, b[c], 'black', 0, c); add(s, 'P', 'black', 1, c);
      add(s, 'P', 'white', 6, c); add(s, b[c], 'white', 7, c);
    }
  } else if (m === '12orig') {
    const b = ['R','N','B','CH','SH','Q','K','SH','B','N','R','CH'];
    for (const [col, back, pr, mr] of [['black',0,1,1],['white',11,10,9]]) {
      b.forEach((t, c) => add(s, t, col, back, c));
      for (let c = 0; c < 12; c++) {
        if ([2,3,8,9].includes(c)) continue;
        add(s, 'P', col, pr, c);
      }
      add(s, 'MK', col, mr, 2); add(s, 'MK', col, mr, 8);
    }
  } else {
    add(s,'K','black',0,5); add(s,'SH','black',0,6); add(s,'CH','black',1,4); add(s,'SD','black',1,7); add(s,'MK','black',2,2); add(s,'MK','black',2,8);
    add(s,'K','white',11,5); add(s,'SH','white',11,6); add(s,'CH','white',10,4); add(s,'SD','white',10,7); add(s,'MK','white',8,2); add(s,'MK','white',8,8);
  }
  return s;
}

function at(s, r, c) {
  for (const p of s.pieces)
    if (!p.hidden && r >= p.r && r < p.r + p.size && c >= p.c && c < p.c + p.size) return p;
  return null;
}

function atHiddenSD(s, r, c, notColor) {
  for (const p of s.pieces)
    if (p.hidden && p.color !== notColor && p.r === r && p.c === c) return p;
  return null;
}

function shielded(s, t) {
  if (!t || t.type === 'SH' || t.hidden) return false;
  for (const p of s.pieces) {
    if (p.color !== t.color || p.type !== 'SH') continue;
    for (let dr = 0; dr < t.size; dr++)
      for (let dc = 0; dc < t.size; dc++)
        if (Math.abs(p.r - (t.r + dr)) + Math.abs(p.c - (t.c + dc)) === 1) return true;
  }
  return false;
}

function pawnMoves(s, p, inB) {
  const out = [], dir = p.color === 'white' ? -1 : 1, nr = p.r + dir;
  if (!inB(nr, p.c)) return out;
  const f = at(s, nr, p.c);
  if (!f) out.push({ r: nr, c: p.c, cap: false });
  else if (f.color !== p.color && !shielded(s, f)) out.push({ r: nr, c: p.c, cap: true });
  if (!f && !p.moved) {
    const n2 = p.r + dir * 2;
    if (inB(n2, p.c) && !at(s, n2, p.c)) out.push({ r: n2, c: p.c, cap: false });
  }
  for (const dc of [-1, 1]) {
    const nc = p.c + dc;
    if (inB(nr, nc)) {
      const o = at(s, nr, nc);
      if (o && o.color !== p.color && !shielded(s, o)) out.push({ r: nr, c: nc, cap: true });
    }
  }
  return out;
}

function movesFor(s, p, et) {
  const out = [], n = s.size, inB = (r, c) => r >= 0 && r < n && c >= 0 && c < n;
  const free_ = occ => !occ || (occ.color !== p.color && !shielded(s, occ));

  if (et === 'SD') {
    const dirs = [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]];
    if (p.hidden) {
      for (const [dr, dc] of dirs) for (let k = 1; k <= 2; k++) {
        const nr = p.r + dr * k, nc = p.c + dc * k;
        if (!inB(nr, nc)) break;
        if (!at(s, nr, nc) && !s.pieces.some(x => x.hidden && x.id !== p.id && x.r === nr && x.c === nc))
          out.push({ r: nr, c: nc, cap: false });
      }
    } else {
      for (const [dr, dc] of dirs) for (let k = 1; k <= 2; k++) {
        const nr = p.r + dr * k, nc = p.c + dc * k;
        if (!inB(nr, nc)) break;
        const o = at(s, nr, nc);
        if (!o) out.push({ r: nr, c: nc, cap: false });
        else { if (o.color !== p.color && !shielded(s, o)) out.push({ r: nr, c: nc, cap: true }); break; }
      }
    }
    return out;
  }

  if (et === 'MK') {
    if (p.size === 2) {
      for (const [dr, dc] of MKO) {
        const nr = p.r + dr, nc = p.c + dc;
        if (!inB(nr, nc) || !inB(nr + 1, nc + 1)) continue;
        let bl = false;
        for (let rr = nr; rr <= nr + 1; rr++) for (let cc = nc; cc <= nc + 1; cc++) {
          const o = at(s, rr, cc);
          if (o && o.id !== p.id && (o.color === p.color || shielded(s, o))) bl = true;
        }
        if (!bl) out.push({ r: nr, c: nc, jump: true });
      }
    } else {
      for (const [dr, dc] of MKO) {
        const nr = p.r + dr, nc = p.c + dc;
        if (!inB(nr, nc)) continue;
        const o = at(s, nr, nc);
        if (free_(o)) out.push({ r: nr, c: nc, cap: !!o });
      }
    }
    return out;
  }

  if (et === 'NQ') return movesFor(s, p, 'N').concat(movesFor(s, p, 'Q'));

  if (et === 'N') {
    for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) {
      const nr = p.r + dr, nc = p.c + dc;
      if (!inB(nr, nc)) continue;
      const o = at(s, nr, nc);
      if (free_(o)) out.push({ r: nr, c: nc, cap: !!o });
    }
    return out;
  }

  if (et === 'K' || et === 'SH') {
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      const nr = p.r + dr, nc = p.c + dc;
      if (!inB(nr, nc)) continue;
      const o = at(s, nr, nc);
      if (free_(o)) out.push({ r: nr, c: nc, cap: !!o });
    }
    return out;
  }

  if (et === 'P') return pawnMoves(s, p, inB);

  const dirs = [];
  if (et === 'R' || et === 'Q') dirs.push([-1,0],[1,0],[0,-1],[0,1]);
  if (et === 'B' || et === 'Q') dirs.push([-1,-1],[-1,1],[1,-1],[1,1]);
  for (const [dr, dc] of dirs) {
    let nr = p.r + dr, nc = p.c + dc;
    while (inB(nr, nc)) {
      const o = at(s, nr, nc);
      if (!o) out.push({ r: nr, c: nc, cap: false });
      else { if (o.color !== p.color && !shielded(s, o)) out.push({ r: nr, c: nc, cap: true }); break; }
      nr += dr; nc += dc;
    }
  }
  return out;
}

function legalFor(s, p) {
  if (p.type === 'CH') {
    const m = s.last[p.color];
    return m ? movesFor(s, p, m) : [];
  }
  return movesFor(s, p, p.type);
}

function apply(s, piece, mv) {
  const who = s.turn;
  if (!mv.toggleStealth) s.lm = { a: [piece.r, piece.c], b: [mv.r, mv.c], z: piece.size, h: !!piece.hidden, c: piece.color };
  if (mv.toggleStealth) {
    piece.hidden = !piece.hidden;
    s.quiet = (s.quiet || 0) + 1;
    if (s.quiet >= DRAW_PLIES && !s.winner) s.winner = 'draw';
    s.turn = piece.color === 'white' ? 'black' : 'white';
  } else {
    const caps = new Set();
    const stealthKills = new Set();
    if (piece.size === 2) {
      for (let rr = mv.r; rr <= mv.r + 1; rr++) for (let cc = mv.c; cc <= mv.c + 1; cc++) {
        const o = at(s, rr, cc);
        if (o && o.id !== piece.id && o.color !== piece.color) caps.add(o.id);
        const h = atHiddenSD(s, rr, cc, piece.color);
        if (h) stealthKills.add(h.id);
      }
    } else {
      const o = at(s, mv.r, mv.c);
      if (o && o.color !== piece.color) caps.add(o.id);
      const h = atHiddenSD(s, mv.r, mv.c, piece.color);
      if (h) stealthKills.add(h.id);
    }
    let kc = false;
    if (caps.size) {
      kc = s.pieces.some(x => caps.has(x.id) && x.type === 'K');
      const cp = s.cap || (s.cap = { white: [], black: [] });
      for (const x of s.pieces) if (caps.has(x.id)) cp[x.color].push(x.type);
      s.pieces = s.pieces.filter(x => !caps.has(x.id));
    }
    if (stealthKills.size) {
      const cp = s.cap || (s.cap = { white: [], black: [] });
      for (const x of s.pieces) if (stealthKills.has(x.id)) cp[x.color].push(x.type);
      s.pieces = s.pieces.filter(x => !stealthKills.has(x.id));
    }
    piece.r = mv.r; piece.c = mv.c; piece.moved = true;
    if (caps.size || piece.type === 'P') s.quiet = 0;
    else s.quiet = (s.quiet || 0) + 1;
    if (piece.type === 'P' && ((piece.color === 'white' && piece.r === 0) || (piece.color === 'black' && piece.r === s.size - 1)))
      piece.type = 'Q';
    const opp = piece.color === 'white' ? 'black' : 'white';
    if (piece.type !== 'CH' && !piece.hidden) s.last[opp] = piece.type;
    if (kc) s.winner = piece.color;
    else if (s.quiet >= DRAW_PLIES) s.winner = 'draw';
    s.turn = opp;
  }
  if (s.clock && !s.winner) tickClock(s, who);
}

// Bot & Arama Fonksiyonları
function cloneS(s) {
  return {
    mode: s.mode, size: s.size, turn: s.turn, winner: s.winner, quiet: s.quiet || 0,
    pieces: s.pieces.map(p => ({ ...p })), last: { ...s.last }
  };
}

function evalS(s, c) {
  let v = 0;
  const ks = {};
  const mid = (s.size - 1) / 2;
  for (const p of s.pieces) if (p.type === 'K') ks[p.color] = p;

  for (const p of s.pieces) {
    const col = p.color;
    const opp = col === 'white' ? 'black' : 'white';
    let x = VAL[p.type] || 1;

    if (p.type === 'P') {
      const adv = col === 'white' ? s.size - 1 - p.r : p.r;
      x += adv * adv * 0.015 + adv * 0.06;
    } else if (p.type === 'SH') {
      const k = ks[col];
      if (k && Math.abs(k.r - p.r) + Math.abs(k.c - p.c) === 1) x += 1.4;
      if (shielded(s, p)) x += 0.2;
    } else if (p.type !== 'K') {
      // Merkez kontrolü
      const distMid = Math.abs(p.r - mid) + Math.abs(p.c - mid);
      x += Math.max(0, (s.size - distMid) * 0.04);

      // Rakip şaha baskı
      const ek = ks[opp];
      if (ek) {
        const dEk = Math.max(Math.abs(p.r - ek.r), Math.abs(p.c - ek.c));
        x += (s.size * 2 - dEk) * 0.035;
      }

      // Korunan (Kalkanlı) taş avantajı
      if (shielded(s, p)) x += 0.5;
    }

    // Gizli gölge pozisyon avantajı
    if (p.type === 'SD' && p.hidden) x += 0.3;

    v += col === c ? x : -x;
  }
  return v;
}


function genMoves(s) {
  const a = [];
  for (const p of s.pieces) if (p.color === s.turn) {
    for (const m of legalFor(s, p)) a.push({ id: p.id, m });
    if (p.type === 'SD') a.push({ id: p.id, m: { toggleStealth: true } });
  }
  a.sort((x, y) => ((y.m.cap || y.m.jump) ? 1 : 0) - ((x.m.cap || x.m.jump) ? 1 : 0));
  return a;
}

let DL = 0;
function search(s, d, al, be, root) {
  if (s.winner) return s.winner === 'draw' ? 0 : s.winner === root ? 1e4 + d : -1e4 - d;
  if (DL && Date.now() > DL) throw 'T';
  if (d === 0) return evalS(s, root);
  const mv = genMoves(s);
  if (!mv.length) return evalS(s, root);
  const max = s.turn === root;
  let best = max ? -1e9 : 1e9;
  for (const { id, m } of mv) {
    const t = cloneS(s);
    apply(t, t.pieces.find(x => x.id === id), m);
    const v = search(t, d - 1, al, be, root);
    if (max) { if (v > best) best = v; if (best > al) al = best; }
    else { if (v < best) best = v; if (best < be) be = best; }
    if (al >= be) break;
  }
  return best;
}

function rootSearch(s, d) {
  const root = s.turn, mv = genMoves(s);
  if (!mv.length) return null;
  let bv = -1e9, bm = null;
  for (const mm of mv) {
    const t = cloneS(s);
    apply(t, t.pieces.find(x => x.id === mm.id), mm.m);
    const v = search(t, d - 1, -1e9, 1e9, root) + Math.random() * 0.01;
    if (v > bv) { bv = v; bm = mm; }
  }
  return bm;
}

function botChoose(s, d, ms) {
  if (!ms) return rootSearch(s, d);
  DL = Date.now() + ms;
  let best = null;
  for (let k = 1; k <= d; k++) {
    try { const r = rootSearch(s, k); if (r) best = r; }
    catch (e) { if (e !== 'T') { DL = 0; throw e; } break; }
  }
  DL = 0;
  return best || rootSearch(s, 1);
}
