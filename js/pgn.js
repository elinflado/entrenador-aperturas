// Lector de PGN completo: varias partidas, variantes anidadas, comentarios, NAG, símbolos,
// posiciones iniciales (FEN/SetUp), flechas y casillas de ChessBase/Lichess ([%cal] [%csl]) y [%eval].
import { Chess } from './xchess.js';
import { START_FEN, posKey } from './util.js';

const SYM = { '!': 1, '?': 2, '!!': 3, '??': 4, '!?': 5, '?!': 6 };
const COLORS = { G: 'g', R: 'r', Y: 'y', B: 'b', O: 'y', C: 'b' };

export function parseComment(raw) {
  const out = { text: '', arrows: [], marks: [], eval: null };
  let txt = raw.replace(/\[%(\w+)\s+([^\]]*)\]/g, (m, cmd, arg) => {
    arg = arg.trim();
    if (cmd === 'cal') arg.split(',').forEach((a) => { a = a.trim(); if (/^[GRYBOC][a-h][1-8][a-h][1-8]$/.test(a)) out.arrows.push({ c: COLORS[a[0]], from: a.slice(1, 3), to: a.slice(3, 5) }); });
    else if (cmd === 'csl') arg.split(',').forEach((a) => { a = a.trim(); if (/^[GRYBOC][a-h][1-8]$/.test(a)) out.marks.push({ c: COLORS[a[0]], sq: a.slice(1, 3) }); });
    else if (cmd === 'eval') { const v = parseFloat(arg); if (!isNaN(v)) out.eval = Math.round(v * 100); else if (/^#/.test(arg)) out.eval = arg.includes('-') ? -3000 : 3000; }
    return '';
  });
  out.text = txt.replace(/\s+/g, ' ').trim();
  return out;
}

function tokenize(text) {
  const toks = [];
  let i = 0; const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === '﻿' || ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') { i++; continue; }
    if (ch === '%' && (i === 0 || text[i - 1] === '\n')) { while (i < n && text[i] !== '\n') i++; continue; }
    if (ch === '[') {
      const j = text.indexOf(']', i);
      const body = text.slice(i + 1, j < 0 ? n : j);
      const m = body.match(/^\s*(\w+)\s+"((?:[^"\\]|\\.)*)"/);
      if (m) toks.push({ t: 'tag', k: m[1], v: m[2].replace(/\\"/g, '"') });
      i = j < 0 ? n : j + 1; continue;
    }
    if (ch === '{') {
      const j = text.indexOf('}', i);
      toks.push({ t: 'com', v: text.slice(i + 1, j < 0 ? n : j) });
      i = j < 0 ? n : j + 1; continue;
    }
    if (ch === ';') { const j = text.indexOf('\n', i); toks.push({ t: 'com', v: text.slice(i + 1, j < 0 ? n : j) }); i = j < 0 ? n : j; continue; }
    if (ch === '(') { toks.push({ t: '(' }); i++; continue; }
    if (ch === ')') { toks.push({ t: ')' }); i++; continue; }
    if (ch === '$') { let j = i + 1; while (j < n && /\d/.test(text[j])) j++; toks.push({ t: 'nag', v: +text.slice(i + 1, j) }); i = j; continue; }
    // palabra
    let j = i;
    while (j < n && !/[\s{}()\[\];$]/.test(text[j])) j++;
    let w = text.slice(i, j); i = j;
    if (!w) { i++; continue; }
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(w)) { toks.push({ t: 'res', v: w }); continue; }
    w = w.replace(/^\d+\.+/, '');
    if (!w) continue;
    if (/^\d+$/.test(w)) continue;
    let sym = w.match(/(!!|\?\?|!\?|\?!|!|\?)$/);
    if (sym && w.length > sym[1].length) { w = w.slice(0, -sym[1].length); }
    else if (sym) { toks.push({ t: 'nag', v: SYM[sym[1]] }); continue; }
    toks.push({ t: 'san', v: w });
    if (sym) toks.push({ t: 'nag', v: SYM[sym[1]] });
  }
  return toks;
}

// Devuelve [{headers, root, errors}]; root = {fen, key, comment, arrows, marks, children:[nodo]}
// nodo = {san, from, to, fen, key, comment, pre, nags, arrows, marks, eval, children}
export function parsePGN(text, { onProgress } = {}) {
  const toks = tokenize(text.replace(/ /g, ' '));
  const games = [];
  let g = null;
  const chess = new Chess();
  let chessAt = null; // nodo cuya posición tiene cargada `chess`
  let stack, cur, lastMove, skipDepth, pending;

  function newGame() {
    g = { headers: {}, root: null, errors: [] };
    games.push(g);
    stack = []; cur = null; lastMove = null; skipDepth = 0; pending = [];
  }
  function ensureRoot() {
    if (g.root) return;
    let fen = g.headers.FEN && (g.headers.SetUp !== '0') ? g.headers.FEN : START_FEN;
    try { chess.load(fen); fen = chess.fen(); } catch (e) { g.errors.push('FEN inválido'); chess.load(START_FEN); fen = START_FEN; }
    g.root = { fen, key: posKey(fen), comment: '', arrows: [], marks: [], children: [] };
    cur = g.root; chessAt = g.root; lastMove = null;
  }
  function attachComment(node, raw, pre) {
    const c = parseComment(raw);
    if (c.text) { if (pre) node.pre = (node.pre ? node.pre + ' ' : '') + c.text; else node.comment = (node.comment ? node.comment + ' ' : '') + c.text; }
    if (c.arrows.length) node.arrows = [...(node.arrows || []), ...c.arrows];
    if (c.marks.length) node.marks = [...(node.marks || []), ...c.marks];
    if (c.eval != null) node.eval = c.eval;
  }

  let count = 0;
  for (let ti = 0; ti < toks.length; ti++) {
    const tk = toks[ti];
    if (tk.t === 'tag') {
      if (!g || g.root) newGame();
      g.headers[tk.k] = tk.v; continue;
    }
    if (!g) newGame();
    if (tk.t === 'res') { if (!g.root) ensureRoot(); g.result = tk.v; g = null; continue; }
    ensureRoot();
    if (skipDepth > 0) {
      if (tk.t === '(') skipDepth++;
      else if (tk.t === ')') { skipDepth--; if (skipDepth === 0) { const s = stack.pop(); cur = s.cur; lastMove = s.last; } }
      continue;
    }
    if (tk.t === 'com') {
      if (lastMove) attachComment(lastMove, tk.v, false);
      else if (cur === g.root && !g.root.children.length) attachComment(g.root, tk.v, false);
      else pending.push(tk.v);
      continue;
    }
    if (tk.t === 'nag') { if (lastMove) (lastMove.nags ||= []).push(tk.v); continue; }
    if (tk.t === '(') {
      // la variante sale de la posición anterior a la última jugada
      stack.push({ cur, last: lastMove });
      if (lastMove) cur = lastMove.parent;
      lastMove = null;
      continue;
    }
    if (tk.t === ')') {
      const s = stack.pop();
      if (s) { cur = s.cur; lastMove = s.last; }
      pending = [];
      continue;
    }
    if (tk.t === 'san') {
      let san = tk.v.replace(/^0-0-0/, 'O-O-O').replace(/^0-0/, 'O-O').replace(/[+#]+$/, '');
      if (san === '--' || san === 'Z0' || san === 'null') {
        // jugada nula: se ignora el resto de esta variante
        if (stack.length) { skipDepth = 1; } else { g.errors.push('jugada nula en la línea principal'); skipDepth = 1; stack.push({ cur, last: lastMove }); }
        continue;
      }
      const base = cur;
      try {
        if (chessAt !== base) { chess.load(base.fen); chessAt = base; }
        const mv = chess.move(san, { strict: false });
        const fen = chess.fen();
        let node = base.children.find((c) => c.san === mv.san);
        if (!node) {
          node = { san: mv.san, from: mv.from, to: mv.to, promo: mv.promotion, fen, key: posKey(fen), parent: base, children: [] };
          base.children.push(node);
        }
        chessAt = node;
        pending.forEach((p) => attachComment(node, p, true)); pending = [];
        cur = node; lastMove = node;
        if (++count % 5000 === 0 && onProgress) onProgress(count);
      } catch (e) {
        g.errors.push(`jugada ilegal ${san}`);
        // saltar el resto de la variante actual
        if (stack.length) { skipDepth = 1; } else { skipDepth = 1; stack.push({ cur, last: lastMove }); }
      }
    }
  }
  // una "partida" sin encabezados ni jugadas legales es texto suelto, no una partida
  return games.filter((x) => x.root && (Object.keys(x.headers).length || x.root.children.length));
}

export function gameTitle(h, i) {
  const bad = (s) => !s || s === '?' || s === '-';
  const w = bad(h.White) ? '' : h.White, b = bad(h.Black) ? '' : h.Black;
  const ev = bad(h.Event) ? '' : h.Event;
  if (h.ChapterName) return h.ChapterName;
  if (w && b) return `${w} — ${b}`;
  if (w || b) return w || b;
  if (ev) return ev.includes(':') ? ev.split(':').slice(1).join(':').trim() : ev;
  return `Capítulo ${i + 1}`;
}

// Línea principal de una partida como lista de nodos
export function mainline(root) { const out = []; let n = root; while (n.children.length) { n = n.children[0]; out.push(n); } return out; }

// Serializa un árbol (sin referencias circulares) para guardarlo
export function stripTree(node) {
  const o = { san: node.san, from: node.from, to: node.to, key: node.key, fen: node.fen };
  if (node.promo) o.promo = node.promo;
  for (const k of ['comment', 'pre', 'nags', 'arrows', 'marks', 'eval']) if (node[k] != null && !(Array.isArray(node[k]) && !node[k].length) && node[k] !== '') o[k] = node[k];
  o.children = node.children.map(stripTree);
  return o;
}
