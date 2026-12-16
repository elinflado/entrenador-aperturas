// Modelo de datos: repertorios -> grafo de posiciones por color (las transposiciones se unen solas),
// capítulos, líneas, tarjetas de repetición, notas, contenido del paquete privado.
import { Chess } from './xchess.js';
import { db } from './db.js';
import { parsePGN, gameTitle, stripTree, mainline } from './pgn.js';
import { posKey, START_FEN, hash, settings } from './util.js';
import { recallNow, dueNow } from './srs.js';

export const CATS = {
  w: [['e4', '1.e4'], ['d4', '1.d4'], ['otras', 'Otras alternativas']],
  b: [['e4', 'Contra 1.e4'], ['d4', 'Contra 1.d4'], ['c4', 'Contra 1.c4'], ['nf3', 'Contra 1.Cf3'], ['otras', 'Sistemas secundarios']],
};

export const S = {
  ready: false,
  reps: [],
  graph: { w: new Map(), b: new Map() },
  chapters: [],
  chapterById: new Map(),
  lines: { w: [], b: [] },
  cards: new Map(),
  notes: new Map(),
  ideas: new Map(),       // color|key -> idea
  ideasList: [],
  pre: { mine: {}, rival: {}, deviations: [] },
  exercises: [],
  crit: {},                // momentos críticos de las partidas modelo (Stockfish), por Id de partida
  games: [],               // partidas modelo / colecciones: {id, title, info, side, sans, comments, repName}
  kv: {},
};

// ---------- importación ----------
// Arma el registro de un repertorio en memoria (no graba nada). Si el PGN no sirve, tira error.
function makeRep(text, { id, name, color, kind = 'rep', source = 'import' }, prev, onProgress) {
  if (typeof text !== 'string' || !text.trim()) throw new Error(`«${name}» está vacío.`);
  const games = parsePGN(text, { onProgress });
  if (!games.length) throw new Error(`No se encontró ninguna partida en «${name}».`);
  const errors = games.flatMap((g, i) => g.errors.map((e) => `Cap. ${i + 1}: ${e}`));
  const trees = games.map((g, i) => ({ title: gameTitle(g.headers, i), headers: pick(g.headers), root: stripTree(g.root), result: g.result }));
  return {
    id: id || 'r' + Date.now().toString(36), name: prev && prev.renamed ? prev.name : name, renamed: !!(prev && prev.renamed),
    color, kind, source, trees, pgn: text,
    enabled: prev ? prev.enabled : true, created: prev ? prev.created : Date.now(), updated: Date.now(),
    nGames: games.length, errors,
  };
}
export async function importPGN(text, meta, onProgress) {
  const prev = meta.id ? await db.get('reps', meta.id) : null;
  const rec = makeRep(text, meta, prev, onProgress);
  await db.put('reps', rec);
  return rec;
}
function pick(h) { const o = {}; for (const k of ['Event', 'Site', 'Date', 'White', 'Black', 'WhiteElo', 'BlackElo', 'Result', 'ECO', 'Annotator', 'FEN', 'Side', 'GuessFrom', 'Id']) if (h[k]) o[k] = h[k]; return o; }

// Revisa el paquete entero antes de grabar. Devuelve un resumen para mostrar.
export function checkPack(pack) {
  if (!pack || pack.format !== 'entrenador-paquete') throw new Error('El archivo no es un paquete de contenido de esta app.');
  if (!Array.isArray(pack.reps) || !pack.reps.length) throw new Error('El paquete no trae repertorios.');
  const ids = new Set();
  for (const r of pack.reps) {
    if (!r || !r.id || !r.name || typeof r.pgn !== 'string') throw new Error('El paquete está incompleto (un repertorio sin datos).');
    if (ids.has(r.id)) throw new Error(`El paquete trae «${r.name}» repetido.`);
    ids.add(r.id);
    if ((r.kind || 'rep') === 'rep' && !['w', 'b'].includes(r.color)) throw new Error(`«${r.name}» no dice si es de blancas o negras.`);
  }
  if (pack.content != null && (typeof pack.content !== 'object' || Array.isArray(pack.content))) throw new Error('El contenido del paquete está dañado.');
  return { reps: pack.reps.length, date: pack.date || '', version: pack.version || '' };
}
// Importa el paquete en UNA transacción: si algo falla, queda todo como estaba.
// Los repertorios que trajo un paquete anterior y ya no vienen se quitan (lo importado a mano no se toca).
// Las tarjetas, el registro y las notas no se tocan nunca.
export async function importPack(pack, onStep) {
  checkPack(pack);
  const prevAll = await db.all('reps');
  const prevById = new Map(prevAll.map((r) => [r.id, r]));
  const recs = [];
  for (const r of pack.reps) {
    onStep && onStep(`Leyendo ${r.name}…`);
    await new Promise((res) => setTimeout(res, 0));
    recs.push(makeRep(r.pgn, { id: r.id, name: r.name, color: r.kind === 'games' ? (r.color || null) : r.color, kind: r.kind || 'rep', source: 'paquete' }, prevById.get(r.id)));
  }
  const newIds = new Set(recs.map((r) => r.id));
  const stale = prevAll.filter((r) => r.source === 'paquete' && !newIds.has(r.id));
  const clash = prevAll.filter((r) => r.source !== 'paquete' && newIds.has(r.id));
  if (clash.length) throw new Error(`El paquete pisaría «${clash[0].name}», que importaste a mano. No se cambió nada.`);
  onStep && onStep('Guardando…');
  const now = Date.now();
  await db.atomic(['reps', 'content', 'kv'], (os) => {
    for (const rec of recs) os('reps').put(rec);
    for (const r of stale) os('reps').delete(r.id);
    for (const [k, v] of Object.entries(pack.content || {})) os('content').put({ id: k, data: v, updated: now });
    os('kv').put({ version: pack.version, date: pack.date, reps: recs.length, loaded: now }, 'pack');
  });
  return { n: recs.length, removed: stale.map((r) => r.name) };
}

// ---------- carga y construcción del grafo ----------
export async function loadAll() {
  const [reps, cards, notes, content, kvKeys] = await Promise.all([db.all('reps'), db.all('cards'), db.all('notes'), db.all('content'), db.keys('kv')]);
  S.kv = {};
  for (const k of kvKeys) S.kv[k] = await db.get('kv', k);
  S.reps = reps.sort((a, b) => (a.created || 0) - (b.created || 0));
  S.cards = new Map(cards.map((c) => [c.id, c]));
  S.notes = new Map(notes.map((n) => [n.id, n]));
  const C = Object.fromEntries(content.map((c) => [c.id, c.data]));
  S.pre = C.precalculo || { mine: {}, rival: {}, deviations: [] };
  S.exercises = C.ejercicios || [];
  S.crit = (C.criticos && C.criticos.games) || {};
  build();
  buildIdeas(C.ideas || []);
  S.ready = true;
}

export function build() {
  S.graph = { w: new Map(), b: new Map() };
  S.chapters = []; S.chapterById = new Map(); S.lines = { w: [], b: [] }; S.games = [];
  const seenLines = { w: new Set(), b: new Set() };
  for (const rep of S.reps) {
    if (rep.kind === 'games') { addGames(rep); continue; }
    if (rep.kind !== 'rep' || !rep.enabled) continue;
    const color = rep.color;
    const G = S.graph[color];
    const chs = [];
    rep.trees.forEach((t, idx) => {
      const chId = rep.id + ':' + idx;
      const root = t.root;
      const ch = { id: chId, repId: rep.id, repName: rep.name, color, idx, title: t.title, root, keys: new Set(), nMine: 0 };
      // recorrer el árbol
      const rootTurn = root.fen.split(' ')[1];
      ch.rootTurn = rootTurn;
      const fromStart = root.key === posKey(START_FEN);
      const walk = (node, sans, depth) => {
        const k = node.key;
        let P = G.get(k);
        if (!P) { P = { key: k, fen: node.fen, turn: node.fen.split(' ')[1], moves: new Map(), paths: [], depth, chapters: new Set(), comments: [] }; G.set(k, P); }
        P.depth = Math.min(P.depth, depth);
        P.chapters.add(chId); ch.keys.add(k);
        const ps = sans.join(' ');
        if (fromStart) { if (P.paths.length < 6 && !P.paths.includes(ps)) P.paths.push(ps); }
        else if (!P.froot) P.froot = { fen: root.fen, sans: [...sans] };
        if (!node.children.length && sans.length) {
          const lid = hash(color + '|' + root.fen + '|' + ps);
          if (!seenLines[color].has(lid)) { seenLines[color].add(lid); S.lines[color].push({ id: lid, chapterId: chId, rootFen: root.fen, sans: [...sans] }); }
        }
        node.children.forEach((c, i) => {
          let M = P.moves.get(c.san);
          if (!M) { M = { san: c.san, from: c.from, to: c.to, promo: c.promo, toKey: c.key, main: false, chapters: new Set(), n: 0 }; P.moves.set(c.san, M); }
          if (i === 0) M.main = true;
          M.n++;
          M.chapters.add(chId);
          for (const f of ['comment', 'pre', 'eval']) if (c[f] != null && M[f] == null) M[f] = c[f];
          if (c.comment && M.comment !== c.comment && !(M.extra || []).includes(c.comment)) (M.extra ||= []).push(c.comment);
          if (c.nags && !M.nags) M.nags = c.nags;
          if (c.arrows && !M.arrows) M.arrows = c.arrows;
          if (c.marks && !M.marks) M.marks = c.marks;
          walk(c, [...sans, c.san], depth + 1);
        });
      };
      walk(root, [], 0);
      if (root.comment && !G.get(root.key).rootComment) G.get(root.key).rootComment = root.comment;
      ch.main = mainline(root).map((n) => n.san);
      chs.push(ch);
    });
    // categoría y punto de entrada de cada capítulo
    chs.forEach((ch) => {
      let common = 0;
      for (const o of chs) {
        if (o === ch) continue;
        let i = 0; while (i < ch.main.length && i < o.main.length && ch.main[i] === o.main[i]) i++;
        common = Math.max(common, i);
      }
      ch.entry = ch.main.slice(0, Math.min(ch.main.length, common + 1));
      ch.cat = catOf(ch.color, ch.main.length ? ch.main : (chs.find((x) => x.main.length)?.main || []), ch.root.fen);
      S.chapters.push(ch); S.chapterById.set(ch.id, ch);
    });
  }
  // marcar posiciones propias y tarjetas
  for (const color of ['w', 'b']) {
    for (const P of S.graph[color].values()) {
      P.mine = P.turn === color && P.moves.size > 0;
      if (P.mine) for (const chId of P.chapters) { const ch = S.chapterById.get(chId); if (ch) ch.nMine++; }
    }
  }
  computeImportance();
}

function catOf(color, main, fen) {
  if (fen !== START_FEN) return 'otras';
  const first = main[0];
  if (color === 'w') return first === 'e4' ? 'e4' : first === 'd4' ? 'd4' : 'otras';
  return first === 'e4' ? 'e4' : first === 'd4' ? 'd4' : first === 'c4' ? 'c4' : first === 'Nf3' ? 'nf3' : 'otras';
}

function addGames(rep) {
  rep.trees.forEach((t, i) => {
    const ml = mainline(t.root);
    const h = t.headers || {};
    S.games.push({
      id: rep.id + ':' + i, repId: rep.id, repName: rep.name, title: t.title, info: t.root.comment || '',
      side: h.Side || rep.color || (h.Result === '0-1' ? 'b' : 'w'), rootFen: t.root.fen,
      sans: ml.map((n) => n.san), comments: ml.map((n) => n.comment || ''), pres: ml.map((n) => n.pre || ''),
      guessFrom: +(h.GuessFrom || 0) || null, result: h.Result || t.result, srcId: h.Id || null,
    });
  });
}

// importancia práctica de cada posición propia: probabilidad de llegar según los masters
function computeImportance() {
  for (const color of ['w', 'b']) {
    const G = S.graph[color];
    for (const P of G.values()) {
      if (!P.mine) continue;
      if (!P.paths.length) { P.reach = 0.01; continue; }
      const path = (P.paths[0] || '').split(' ').filter(Boolean);
      let fen = null, reach = 1;
      const c = new Chess();
      for (const san of path) {
        const k = posKey(c.fen());
        const node = G.get(k);
        if (node && node.turn !== color) {
          const r = S.pre.rival[color + '|' + k];
          if (r && r.tot > 20) reach *= Math.max(0.02, (r.f[san] || 0) / r.tot);
          else reach *= 0.5;
        }
        try { c.move(san); } catch (e) { break; }
      }
      P.reach = reach;
      P.imp = Math.min(1, Math.max(0.08, (Math.log10(reach) + 3) / 3));
    }
  }
}

function buildIdeas(list) {
  S.ideas = new Map(); S.ideasList = [];
  for (const it of list) {
    const c = new Chess(it.fen || START_FEN);
    try { for (const s of it.sans) c.move(s); } catch (e) { continue; }
    const k = posKey(c.fen());
    const idea = { ...it, key: k, fenAt: c.fen() };
    S.ideas.set(it.color + '|' + k, idea);
    S.ideasList.push(idea);
  }
}

// ---------- consultas ----------
export const node = (color, key) => S.graph[color].get(key);
export function repMoves(color, key) { const P = node(color, key); return P ? [...P.moves.values()] : []; }
export function sortedMoves(color, key) {
  const P = node(color, key); if (!P) return [];
  const rv = S.pre.rival[color + '|' + key];
  return [...P.moves.values()].sort((a, b) => (b.main - a.main) || ((rv?.f[b.san] || 0) - (rv?.f[a.san] || 0)) || (b.n - a.n));
}
export function freqOf(color, key, san) {
  const r = S.pre.rival[color + '|' + key];
  if (!r || !r.tot) return null;
  return { pct: (r.f[san] || 0) / r.tot, n: r.f[san] || 0, tot: r.tot };
}
export function engineOf(color, key) { return S.pre.mine[color + '|' + key] || null; }
export function evalOfMove(color, key, san) {
  const e = engineOf(color, key); if (!e) return null;
  const x = e.ev.find((v) => v[0] === san); return x ? x[1] : null;
}
export function isValidAlt(color, key, san) { const e = engineOf(color, key); return !!(e && e.ok.includes(san)); }
export function cardId(color, key) { return color + '|' + key; }
export function chapterCards(ch) {
  const out = [];
  for (const k of ch.keys) { const P = node(ch.color, k); if (P && P.mine) out.push(cardId(ch.color, k)); }
  return out;
}
export function mastery(ids) {
  if (!ids.length) return { m: 0, seen: 0, due: 0 };
  let sum = 0, seen = 0, due = 0;
  const now = Date.now();
  for (const id of ids) {
    const c = S.cards.get(id);
    if (c && c.state !== 'new') { seen++; sum += recallNow(c, now); if (dueNow(c, now)) due++; }
  }
  return { m: sum / ids.length, seen, due, cov: seen / ids.length };
}
// cómo llegar a una posición: desde la inicial (si hay camino) o desde la raíz del capítulo-estudio
export function pathOf(P) {
  if (P && P.paths.length) return { rootFen: START_FEN, sans: P.paths[0].split(' ').filter(Boolean), rootTurn: 'w' };
  if (P && P.froot) return { rootFen: P.froot.fen, sans: P.froot.sans, rootTurn: P.froot.fen.split(' ')[1] };
  return { rootFen: START_FEN, sans: [], rootTurn: 'w' };
}

export function ideaFor(color, sans, rootFen = START_FEN) {
  // la idea de la posición actual o de la posición anterior más cercana
  const c = new Chess(rootFen);
  let found = S.ideas.get(color + '|' + posKey(c.fen())) || null, at = 0;
  sans.forEach((s, i) => {
    try { c.move(s); } catch (e) { return; }
    const id = S.ideas.get(color + '|' + posKey(c.fen()));
    if (id) { found = id; at = i + 1; }
  });
  if (!found) return null;
  const exact = at === sans.length;
  const st = exact ? null : structChange(found.fenAt, c.fen());
  return { idea: found, at, exact, stale: !!st, why: st };
}
// ¿La estructura de peones cambió lo suficiente como para que la ficha anterior ya no aplique?
// Se considera que no aplica si hubo cambio de peones (capturas) o si se movieron 3 o más peones.
export function structChange(fenA, fenB) {
  const pawns = (fen) => { const out = new Set(); fen.split(' ')[0].split('/').forEach((row, r) => { let f = 0; for (const ch of row) { if (/\d/.test(ch)) f += +ch; else { if (ch === 'p' || ch === 'P') out.add(ch + f + r); f++; } } }); return out; };
  const a = pawns(fenA), b = pawns(fenB);
  const cnt = (s, ch) => [...s].filter((x) => x[0] === ch).length;
  if (cnt(a, 'P') !== cnt(b, 'P') || cnt(a, 'p') !== cnt(b, 'p')) return 'hubo cambios de peones';
  let diff = 0; for (const x of a) if (!b.has(x)) diff++;
  return diff >= 3 ? 'se movieron varios peones' : null;
}
export function allMineCards(color) {
  const out = [];
  for (const c of color ? [color] : ['w', 'b']) for (const P of S.graph[c].values()) if (P.mine) out.push({ id: cardId(c, P.key), color: c, P });
  return out;
}

// ---------- tarjetas, registro y notas ----------
export async function saveCard(card) { S.cards.set(card.id, card); await db.put('cards', card); }
export async function logAnswer(ev) { await db.put('log', { t: Date.now(), ...ev }); }
export function noteOf(color, key) { return S.notes.get(color + '|' + key) || null; }
export async function setNote(color, key, patch) {
  const id = color + '|' + key;
  const n = { id, color, key, ...(S.notes.get(id) || {}), ...patch, updated: Date.now() };
  if (!n.fav && !n.pending && !n.text) { S.notes.delete(id); await db.del('notes', id); return null; }
  S.notes.set(id, n); await db.put('notes', n); return n;
}
export async function kvSet(k, v) { S.kv[k] = v; await db.put('kv', v, k); }

// ---------- búsqueda ----------
export function search(q) {
  q = q.trim(); if (!q) return [];
  const out = [];
  const low = q.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  // por nombre de capítulo / repertorio
  for (const ch of S.chapters) {
    const t = (ch.repName + ' ' + ch.title).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (t.includes(low)) out.push({ type: 'ch', ch });
  }
  // por FEN
  if (/^[rnbqkpRNBQKP1-8]+(\/[rnbqkpRNBQKP1-8]+){7}/.test(q)) {
    const k = q.split(' ').length >= 4 ? posKey(q) : null;
    for (const color of ['w', 'b']) for (const P of S.graph[color].values()) {
      if ((k && P.key === k) || (!k && P.key.startsWith(q.split(' ')[0]))) out.push({ type: 'pos', color, P });
    }
    return out.slice(0, 40);
  }
  // por jugadas: "e4 c5 Cf3" o "1.e4 c5 2.Cf3"
  const toks = q.replace(/\d+\.(\.\.)?/g, ' ').split(/\s+/).filter(Boolean);
  if (toks.length) {
    const c = new Chess(); const sans = [];
    let ok = true;
    for (let t of toks) {
      t = t.replace(/0-0-0/g, 'O-O-O').replace(/0-0/g, 'O-O');
      const cand = settings.lang === 'es' ? [t.replace(/^[RDTAC]/, (m) => ({ R: 'K', D: 'Q', T: 'R', A: 'B', C: 'N' }[m])), t] : [t];
      let mv = null;
      for (const x of cand) { try { mv = c.move(x, { strict: false }); break; } catch (e) {} }
      if (!mv) { ok = false; break; }
      sans.push(mv.san);
    }
    if (ok) {
      const k = posKey(c.fen());
      for (const color of ['w', 'b']) { const P = S.graph[color].get(k); if (P) out.unshift({ type: 'pos', color, P, sans }); }
      if (!out.some((o) => o.type === 'pos')) out.push({ type: 'free', sans });
    }
  }
  return out.slice(0, 40);
}
