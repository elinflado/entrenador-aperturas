// Tablero táctil: tocar-tocar o arrastrar, animaciones, flechas, casillas marcadas y coronación.
import { Chess } from './xchess.js';
import { settings } from './util.js';

const FILES = 'abcdefgh';
const ARROW = { g: 'rgba(52,168,83,.85)', r: 'rgba(229,84,72,.85)', y: 'rgba(232,180,40,.9)', b: 'rgba(66,133,244,.85)', w: 'rgba(255,255,255,.55)' };
let audio = null;
function tick(capture) {
  if (!settings.sound) return;
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = 'triangle'; o.frequency.value = capture ? 190 : 260;
    g.gain.setValueAtTime(0.0001, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(capture ? 0.22 : 0.15, audio.currentTime + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.09);
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.1);
  } catch (e) {}
}

export class Board {
  constructor(el, { orientation = 'w', onMove = null, movable = 'none' } = {}) {
    this.el = el; this.orientation = orientation; this.onMove = onMove; this.movable = movable;
    this.fen = null; this.pieces = new Map(); this.sel = null; this.legal = new Map();
    el.classList.add('board', 'theme-' + settings.theme);
    el.innerHTML = `<div class="sqs"></div><div class="hls"></div><div class="pcs"></div><svg class="arw" viewBox="0 0 8 8"></svg><div class="promo"></div>`;
    this.sqs = el.querySelector('.sqs'); this.hls = el.querySelector('.hls'); this.pcs = el.querySelector('.pcs');
    this.svg = el.querySelector('.arw'); this.promoEl = el.querySelector('.promo');
    this.drawSquares();
    this.bind();
  }
  setTheme(t) { this.el.className = this.el.className.replace(/theme-\S+/, 'theme-' + t); }
  xy(sq) {
    const f = FILES.indexOf(sq[0]), r = +sq[1];
    return this.orientation === 'w' ? [f, 8 - r] : [7 - f, r - 1];
  }
  sqAt(x, y) {
    const f = this.orientation === 'w' ? x : 7 - x, r = this.orientation === 'w' ? 8 - y : y + 1;
    return FILES[f] + r;
  }
  drawSquares() {
    let h = '';
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const sq = this.sqAt(x, y); const f = FILES.indexOf(sq[0]), r = +sq[1];
      const light = (f + r) % 2 === 0;   // f desde 0 y r desde 1: a1 (0+1) oscura, h1 (7+1) clara
      let coord = '';
      if (settings.coords) {
        if (y === 7) coord += `<i class="cf">${sq[0]}</i>`;
        if (x === 0) coord += `<i class="cr">${sq[1]}</i>`;
      }
      h += `<div class="sq ${light ? 'l' : 'd'}" data-sq="${sq}" style="left:${x * 12.5}%;top:${y * 12.5}%">${coord}</div>`;
    }
    this.sqs.innerHTML = h;
  }
  flip(o) {
    this.orientation = o || (this.orientation === 'w' ? 'b' : 'w');
    this.drawSquares();
    const fen = this.fen; this.fen = null; this.pcs.innerHTML = ''; this.pieces.clear();
    if (fen) this.set(fen, { lastMove: this.lastMove, animate: false });
    this.drawArrows(this.arrows || [], this.marks || []);
  }
  place(el, sq) {
    const [x, y] = this.xy(sq);
    el.style.transform = `translate(${x * 100}%,${y * 100}%)`;
    el.dataset.sq = sq;
  }
  set(fen, { lastMove = null, animate = true, arrows, marks } = {}) {
    const prev = this.fen;
    this.fen = fen; this.lastMove = lastMove; this.clearSel();
    const board = parseBoard(fen);
    const old = new Map(this.pieces); // sq -> el
    const next = new Map();
    const want = [];
    for (const [sq, p] of board) {
      const e = old.get(sq);
      if (e && e.dataset.p === p) { next.set(sq, e); old.delete(sq); } else want.push([sq, p]);
    }
    let captured = prev && want.length && [...old.values()].length > 0;
    for (const [sq, p] of want) {
      // buscar una pieza igual que se fue de su casilla (animación de movimiento)
      let best = null, bd = 99;
      for (const [osq, e] of old) {
        if (e.dataset.p !== p) continue;
        const d = Math.abs(osq.charCodeAt(0) - sq.charCodeAt(0)) + Math.abs(+osq[1] - +sq[1]);
        if (d < bd) { bd = d; best = osq; }
      }
      let e;
      if (best && animate) { e = old.get(best); old.delete(best); e.classList.add('anim'); this.place(e, sq); setTimeout(() => e.classList.remove('anim'), 220); }
      else {
        if (best) { const r = old.get(best); old.delete(best); r.remove(); }
        e = document.createElement('div'); e.className = 'pc'; e.dataset.p = p;
        e.style.backgroundImage = `url(assets/pieces/${p}.svg)`;
        this.place(e, sq); this.pcs.appendChild(e);
      }
      next.set(sq, e);
    }
    for (const e of old.values()) { if (animate) { e.classList.add('fade'); setTimeout(() => e.remove(), 200); } else e.remove(); }
    this.pieces = next;
    // resaltados
    this.sqs.querySelectorAll('.lm,.chk').forEach((s) => s.classList.remove('lm', 'chk'));
    if (lastMove) for (const s of lastMove) this.sqs.querySelector(`[data-sq="${s}"]`)?.classList.add('lm');
    const c = new Chess(fen);
    if (c.inCheck()) {
      const k = c.turn() === 'w' ? 'wK' : 'bK';
      for (const [sq, p] of board) if (p === k) this.sqs.querySelector(`[data-sq="${sq}"]`)?.classList.add('chk');
    }
    this.legal = new Map();
    for (const m of c.moves({ verbose: true })) {
      if (!this.legal.has(m.from)) this.legal.set(m.from, []);
      this.legal.get(m.from).push(m);
    }
    this.turn = c.turn();
    if (prev && animate && lastMove) tick(captured && old.size > 0);
    this.drawArrows(arrows || [], marks || []);
  }
  drawArrows(arrows, marks) {
    this.arrows = arrows; this.marks = marks;
    let h = '';
    for (const m of marks) {
      const [x, y] = this.xy(m.sq);
      h += `<circle cx="${x + 0.5}" cy="${y + 0.5}" r="0.44" fill="none" stroke="${ARROW[m.c] || ARROW.g}" stroke-width="0.07"/>`;
    }
    for (const a of arrows) {
      if (!a.from || !a.to || a.from === a.to) continue;
      const [x1, y1] = this.xy(a.from), [x2, y2] = this.xy(a.to);
      const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
      const ux = dx / len, uy = dy / len, px = -uy, py = ux;
      const sx = x1 + 0.5 + ux * 0.18, sy = y1 + 0.5 + uy * 0.18;      // inicio
      const tx = x2 + 0.5 - ux * 0.12, ty = y2 + 0.5 - uy * 0.12;      // punta
      const bx = tx - ux * 0.42, by = ty - uy * 0.42;                  // base de la punta
      const w = 0.075, hw = 0.24, col = ARROW[a.c] || ARROW.g;
      const pts = [[sx + px * w, sy + py * w], [bx + px * w, by + py * w], [bx + px * hw, by + py * hw], [tx, ty], [bx - px * hw, by - py * hw], [bx - px * w, by - py * w], [sx - px * w, sy - py * w]];
      h += `<polygon points="${pts.map((p) => p[0].toFixed(3) + ',' + p[1].toFixed(3)).join(' ')}" fill="${col}"/>`;
    }
    this.svg.innerHTML = h;
  }
  flash(sq, kind) {
    const s = this.sqs.querySelector(`[data-sq="${sq}"]`);
    if (!s) return;
    s.classList.remove('ok', 'bad'); void s.offsetWidth; s.classList.add(kind);
    setTimeout(() => s.classList.remove(kind), 900);
  }
  canMove(sq) {
    if (this.movable === 'none') return false;
    const p = this.pieces.get(sq)?.dataset.p;
    if (!p || p[0] !== this.turn) return false;
    return this.movable === 'both' || this.movable === p[0];
  }
  clearSel() {
    this.sel = null; this.hls.innerHTML = '';
    this.sqs.querySelectorAll('.sel').forEach((s) => s.classList.remove('sel'));
  }
  select(sq) {
    this.clearSel(); this.sel = sq;
    this.sqs.querySelector(`[data-sq="${sq}"]`)?.classList.add('sel');
    let h = '';
    for (const m of this.legal.get(sq) || []) {
      if (m.promotion && m.promotion !== 'q') continue;
      const [x, y] = this.xy(m.to);
      h += `<div class="dot ${this.pieces.has(m.to) ? 'cap' : ''}" style="left:${x * 12.5}%;top:${y * 12.5}%"></div>`;
    }
    this.hls.innerHTML = h;
  }
  async tryMove(from, to) {
    const ms = (this.legal.get(from) || []).filter((m) => m.to === to);
    if (!ms.length) return false;
    let m = ms[0];
    if (ms.length > 1 || m.promotion) m = await this.askPromo(to, ms) || null;
    if (!m) return false;
    this.clearSel();
    this.onMove && this.onMove(m);
    return true;
  }
  askPromo(to, ms) {
    return new Promise((res) => {
      const color = this.turn; const [x] = this.xy(to);
      this.promoEl.innerHTML = ['q', 'r', 'b', 'n'].map((p, i) => `<div class="pp" data-p="${p}" style="left:${x * 12.5}%;top:${i * 12.5}%;background-image:url(assets/pieces/${color}${p.toUpperCase()}.svg)"></div>`).join('');
      this.promoEl.classList.add('on');
      const h = (e) => {
        e.stopPropagation();
        const p = e.target.closest('.pp')?.dataset.p;
        this.promoEl.classList.remove('on'); this.promoEl.innerHTML = '';
        this.promoEl.removeEventListener('pointerdown', h);
        res(p ? ms.find((m) => m.promotion === p) : null);
      };
      this.promoEl.addEventListener('pointerdown', h);
    });
  }
  bind() {
    let drag = null;
    const sqFromEvent = (e) => {
      const r = this.el.getBoundingClientRect();
      const x = Math.floor((e.clientX - r.left) / r.width * 8), y = Math.floor((e.clientY - r.top) / r.height * 8);
      if (x < 0 || y < 0 || x > 7 || y > 7) return null;
      return this.sqAt(x, y);
    };
    this.el.addEventListener('pointerdown', (e) => {
      if (this.promoEl.classList.contains('on')) return;
      const sq = sqFromEvent(e); if (!sq) return;
      if (this.sel && this.sel !== sq && !this.canMove(sq)) { this.tryMove(this.sel, sq).then((ok) => { if (!ok) this.clearSel(); }); return; }
      if (!this.canMove(sq)) { this.clearSel(); return; }
      e.preventDefault();
      const wasSel = this.sel === sq;
      this.select(sq);
      const pe = this.pieces.get(sq);
      const r = this.el.getBoundingClientRect();
      drag = { sq, pe, x0: e.clientX, y0: e.clientY, moved: false, wasSel, size: r.width / 8, r };
      this.el.setPointerCapture(e.pointerId);
    });
    this.el.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
      if (!drag.moved && Math.hypot(dx, dy) < 6) return;
      drag.moved = true;
      const x = e.clientX - drag.r.left - drag.size / 2, y = e.clientY - drag.r.top - drag.size / 2;
      drag.pe.classList.add('drag');
      drag.pe.style.transform = `translate(${x}px,${y}px) scale(1.18)`;
      const over = sqFromEvent(e);
      this.sqs.querySelectorAll('.over').forEach((s) => s.classList.remove('over'));
      if (over) this.sqs.querySelector(`[data-sq="${over}"]`)?.classList.add('over');
    });
    const end = async (e) => {
      if (!drag) return;
      const d = drag; drag = null;
      this.sqs.querySelectorAll('.over').forEach((s) => s.classList.remove('over'));
      d.pe.classList.remove('drag');
      if (!d.moved) { if (d.wasSel) this.clearSel(); return; }
      const to = sqFromEvent(e);
      if (to && to !== d.sq) {
        // dejar la pieza en destino sin animación; el dueño redibuja la posición
        const legal = (this.legal.get(d.sq) || []).some((m) => m.to === to);
        if (legal) {
          this.place(d.pe, to); this.pieces.delete(d.sq);
          const cap = this.pieces.get(to); if (cap && cap !== d.pe) cap.remove();
          this.pieces.set(to, d.pe);
          const ok = await this.tryMove(d.sq, to);
          if (!ok) { this.place(d.pe, d.sq); this.pieces.delete(to); this.pieces.set(d.sq, d.pe); }
          return;
        }
      }
      this.place(d.pe, d.sq);
    };
    this.el.addEventListener('pointerup', end);
    this.el.addEventListener('pointercancel', end);
  }
}

export function parseBoard(fen) {
  const m = new Map();
  const rows = fen.split(' ')[0].split('/');
  rows.forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) f += +ch;
      else { m.set(FILES[f] + (8 - i), (ch === ch.toUpperCase() ? 'w' : 'b') + ch.toUpperCase()); f++; }
    }
  });
  return m;
}

// Mini tablero estático (SVG/HTML) para listas y vistas previas
export function miniBoard(fen, orientation = 'w', lastMove = null) {
  const b = parseBoard(fen); let h = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const f = orientation === 'w' ? x : 7 - x, r = orientation === 'w' ? 8 - y : y + 1;
    const sq = FILES[f] + r; const p = b.get(sq);
    const lm = lastMove && lastMove.includes(sq) ? ' lm' : '';
    h += `<div class="msq ${(f + r) % 2 ? 'd' : 'l'}${lm}">${p ? `<img src="assets/pieces/${p}.svg" alt="">` : ''}</div>`;
  }
  return `<div class="mini theme-${settings.theme}">${h}</div>`;
}
