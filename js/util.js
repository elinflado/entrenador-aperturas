// Utilidades generales: claves de posición, notación, formato, DOM.
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Clave de posición: 4 campos del FEN; la casilla al paso solo si hay un peón que pueda capturar
// (mismo criterio que python-chess con en_passant="xfen", usado en el precálculo).
export function posKey(fen) {
  const [p, t, c, e] = fen.split(' ');
  let ep = '-';
  if (e && e !== '-') {
    const file = e.charCodeAt(0) - 97;
    const rows = p.split('/');
    const rank = t === 'w' ? 5 : 4; // fila donde están los peones que capturan
    const row = expandRow(rows[8 - rank]);
    const pawn = t === 'w' ? 'P' : 'p';
    if (row[file - 1] === pawn || row[file + 1] === pawn) ep = e;
  }
  return `${p} ${t} ${c} ${ep}`;
}
function expandRow(r) {
  let out = [];
  for (const ch of r) { if (/\d/.test(ch)) for (let i = 0; i < +ch; i++) out.push('.'); else out.push(ch); }
  return out;
}

// Notación: la app guarda todo en SAN inglés y lo muestra según el ajuste.
const ES = { K: 'R', Q: 'D', R: 'T', B: 'A', N: 'C' };
const EN = { R: 'K', D: 'Q', T: 'R', A: 'B', C: 'N' };
export const settings = {
  lang: localStorage.getItem('notation') || 'es',
  theme: localStorage.getItem('boardTheme') || 'grafito',
  target: +(localStorage.getItem('targetSec') || 8),
  sound: localStorage.getItem('sound') !== '0',
  coords: localStorage.getItem('coords') !== '0',
};
export function saveSetting(k, v) {
  settings[k] = v;
  const map = { lang: 'notation', theme: 'boardTheme', target: 'targetSec', sound: 'sound', coords: 'coords' };
  localStorage.setItem(map[k], typeof v === 'boolean' ? (v ? '1' : '0') : v);
}
export function fig(san) {
  if (!san) return '';
  if (settings.lang !== 'es') return san;
  return san.replace(/[KQRBN]/g, (m) => ES[m]);
}
// Texto libre (comentarios): traduce SAN de la forma "Nf3", "Bxe5", "O-O" dentro del texto.
export function figText(txt) {
  if (settings.lang === 'es' || !txt) return txt;
  return txt.replace(/\b([RDTAC])([a-h1-8]?x?[a-h][1-8])/g, (m, p, r) => EN[p] + r);
}
export function sanFromInput(s) {
  s = s.trim().replace(/0-0-0/g, 'O-O-O').replace(/0-0/g, 'O-O');
  if (settings.lang === 'es') s = s.replace(/^[RDTAC]/, (m) => EN[m]).replace(/=([DTAC])/, (m, p) => '=' + EN[p]);
  return s;
}
export function moveLabel(ply, san, rootTurn = 'w') {
  // ply: índice 0 = primera jugada desde la raíz
  const offset = rootTurn === 'w' ? 0 : 1;
  const n = Math.floor((ply + offset) / 2) + 1;
  const white = (ply + offset) % 2 === 0;
  return white ? `${n}.${fig(san)}` : `${n}…${fig(san)}`;
}
export function lineText(sans, rootTurn = 'w', from = 0) {
  const offset = rootTurn === 'w' ? 0 : 1;
  let out = [];
  sans.forEach((s, i) => {
    if (i < from) return;
    const n = Math.floor((i + offset) / 2) + 1;
    const white = (i + offset) % 2 === 0;
    if (white) out.push(`${n}.${fig(s)}`);
    else out.push(i === from ? `${n}…${fig(s)}` : fig(s));
  });
  return out.join(' ');
}
export const NAG = { 1: '!', 2: '?', 3: '‼', 4: '⁇', 5: '⁉', 6: '⁈', 7: '□', 10: '=', 13: '∞', 14: '⩲', 15: '⩱', 16: '±', 17: '∓', 18: '+−', 19: '−+', 22: '⨀', 32: '⟳', 36: '→', 40: '↑', 132: '⇆', 140: '∆', 146: 'N' };
export const nagText = (nags) => (nags || []).map((n) => NAG[n] || '').join('');

export function cpText(cp) {
  if (cp == null) return '';
  if (Math.abs(cp) >= 2900) return cp > 0 ? '#' : '−#';
  const v = (cp / 100).toFixed(2).replace('.', ',');
  return cp > 0 ? '+' + v : cp < 0 ? '−' + v.slice(1) : '0,00';
}
export const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);

export function fmtSec(ms) {
  if (ms == null || isNaN(ms)) return '—';
  const s = ms / 1000;
  return s < 10 ? s.toFixed(1).replace('.', ',') + ' s' : Math.round(s) + ' s';
}
export function median(arr) {
  if (!arr.length) return null;
  const a = [...arr].sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
export const pct = (x) => (x == null || isNaN(x) ? '—' : Math.round(x * 100) + '%');
export const DAY = 86400000;
// Reloj "activo": no avanza mientras la app está en segundo plano (pantalla bloqueada, otra app).
// Se usa para medir respuestas y el reloj del Modo Uber.
let hiddenTotal = 0, hiddenAt = typeof document !== 'undefined' && document.hidden ? Date.now() : null;
const hideHooks = [];
export function onHide(fn) { hideHooks.push(fn); return () => { const i = hideHooks.indexOf(fn); if (i >= 0) hideHooks.splice(i, 1); }; }
if (typeof document !== 'undefined') {
  const hide = () => { if (hiddenAt == null) { hiddenAt = Date.now(); hideHooks.forEach((f) => { try { f(); } catch (e) {} }); } };
  const show = () => { if (hiddenAt != null) { hiddenTotal += Date.now() - hiddenAt; hiddenAt = null; } };
  document.addEventListener('visibilitychange', () => (document.hidden ? hide() : show()));
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', () => { if (!document.hidden) show(); });
}
export const vnow = () => Date.now() - hiddenTotal - (hiddenAt != null ? Date.now() - hiddenAt : 0);
export const today0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
export function relDays(t) {
  if (!t) return 'nunca';
  const d = Math.round((today0() - new Date(t).setHours(0, 0, 0, 0)) / DAY);
  return d <= 0 ? 'hoy' : d === 1 ? 'ayer' : `hace ${d} días`;
}
export function hash(str) {
  let h1 = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h1 ^= str.charCodeAt(i); h1 = Math.imul(h1, 16777619); }
  return (h1 >>> 0).toString(36);
}
export function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
export function weightedPick(items, w) {
  const tot = items.reduce((s, x) => s + w(x), 0);
  let r = Math.random() * tot;
  for (const x of items) { r -= w(x); if (r <= 0) return x; }
  return items[items.length - 1];
}
export function toast(msg, ms = 2200) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms);
}
export function haptic() { try { navigator.vibrate && navigator.vibrate(8); } catch (e) {} }

// Hoja inferior genérica (bottom sheet)
export function sheet(html, { onOpen, cls = '' } = {}) {
  closeSheet();
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet-bg"></div><div class="sheet ${cls}"><div class="sheet-grip"></div>${html}</div>`;
  document.body.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add('open'));
  wrap.querySelector('.sheet-bg').addEventListener('click', closeSheet);
  onOpen && onOpen(wrap.querySelector('.sheet'));
  return wrap.querySelector('.sheet');
}
export function closeSheet() {
  const w = document.querySelector('.sheet-wrap');
  if (!w) return;
  w.classList.remove('open');
  setTimeout(() => w.remove(), 220);
}
export function confirmSheet(title, text, okLabel = 'Aceptar', danger = false) {
  return new Promise((res) => {
    const s = sheet(`<h3 class="sheet-title">${esc(title)}</h3><p class="sheet-text">${esc(text)}</p>
      <div class="sheet-actions"><button class="btn ghost" data-a="no">Cancelar</button><button class="btn ${danger ? 'danger' : 'primary'}" data-a="si">${esc(okLabel)}</button></div>`);
    s.addEventListener('click', (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (!a) return;
      closeSheet(); res(a === 'si');
    });
  });
}
// Guardar un archivo: en iPhone, hoja de compartir (Guardar en Archivos); si no hay, descarga común.
// Se pide un toque propio porque iOS solo abre la hoja de compartir con un gesto directo.
export function saveFile(name, text, type = 'application/json', title = 'Archivo listo') {
  const kb = new Blob([text]).size / 1024;
  const size = kb > 1024 ? (kb / 1024).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(kb)) + ' KB';
  const s = sheet(`<h3 class="sheet-title">${esc(title)}</h3><p class="sheet-text">${esc(name)} · ${size}<br>En el iPhone elegí «Guardar en Archivos».</p>
    <div class="sheet-actions"><button class="btn ghost" data-x="no">Cancelar</button><button class="btn primary" data-x="ok">Guardar</button></div>`);
  s.addEventListener('click', (e) => {
    const x = e.target.closest('[data-x]')?.dataset.x; if (!x) return;
    closeSheet(); if (x !== 'ok') return;
    let file = null;
    try { file = new File([text], name, { type }); } catch (err) {}
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: name }).catch((err) => { if (err && err.name !== 'AbortError') download(name, text, type); });
    } else download(name, text, type);
  });
}

export function download(name, text, type = 'application/json') {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}
