// Entrenamiento: armado de sesiones (Uber y modos A-G, ejercicios, partidas modelo) y el reproductor.
import { Chess } from './xchess.js';
import { S, node, allMineCards, cardId, saveCard, logAnswer, kvSet, isValidAlt, engineOf, sortedMoves, freqOf, ideaFor, mastery, chapterCards, pathOf } from './store.js';
import { $, $$, esc, fig, figText, lineText, settings, sheet, closeSheet, toast, posKey, cpText, fmtSec, median, shuffle, weightedPick, START_FEN, haptic, DAY, vnow, onHide } from './util.js';
import { Board } from './board.js';
import { review, gradeFrom, dueNow, recallNow } from './srs.js';
import { go } from './main.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const target = () => settings.target * 1000;
// Objetivos de tiempo por tipo de pregunta: recordar teoría es rápido; decidir en una posición nueva, no.
const EXTRA = { pos: 3000, dev: 7000 };   // posición sin contexto / desviación del rival: se suma al objetivo de repertorio
const CRIT_MS = 60000;                     // momento crítico de una partida modelo
const MCQ_MS = 30000;                      // pregunta de comprensión
const TIPOS = { memoria: 'Memoria', comprension: 'Comprensión', calculo: 'Cálculo', tiempo: 'Tiempo' };
const BLOCKS = { 1: 'Repaso', 2: 'Decisiones', 3: 'Partida modelo' };

// ---------- índices de líneas ----------
let LI = null, LIsrc = null;
function lineIndex() {
  if (LI && LIsrc === S.lines) return LI;
  LI = new Map(); LIsrc = S.lines;
  for (const color of ['w', 'b']) {
    for (const line of S.lines[color]) {
      const c = new Chess(line.rootFen);
      line.keys = [];
      for (let i = 0; i < line.sans.length; i++) {
        const k = posKey(c.fen());
        line.keys.push(k);
        if (c.turn() === color) {
          const id = cardId(color, k);
          if (!LI.has(id)) LI.set(id, []);
          LI.get(id).push({ line, ply: i });
        }
        try { c.move(line.sans[i]); } catch (e) { break; }
      }
    }
  }
  return LI;
}
export function linesThrough(color, sans, rootFen = START_FEN) {
  lineIndex();
  const pre = sans.join(' ');
  const out = S.lines[color].filter((l) => l.rootFen === rootFen && (l.sans.join(' ') + ' ').startsWith(pre ? pre + ' ' : ''));
  return out.filter((l) => l.sans.length > sans.length).slice(0, 30);
}
const ownPlies = (line, color) => line.sans.map((_, i) => i).filter((i) => (line.rootFen.split(' ')[1] === color ? i % 2 === 0 : i % 2 === 1));

// ---------- estado de tarjetas ----------
function cardsInScope(scope) {
  let all = allMineCards(scope && scope.color !== 'all' ? scope.color : null);
  if (scope && scope.chapters && scope.chapters.length) {
    const set = new Set(scope.chapters);
    all = all.filter((x) => [...x.P.chapters].some((c) => set.has(c)));
  }
  return all;
}
export function pendingCounts(scope) {
  const now = Date.now(); let due = 0, errors = 0, fresh = 0;
  for (const { id } of cardsInScope(scope)) {
    const c = S.cards.get(id);
    if (!c || c.state === 'new') fresh++;
    else {
      if (dueNow(c, now)) due++;
      if (c.lastGrade === 1 && now - c.last < 7 * DAY) errors++;
    }
  }
  return { due, errors, fresh };
}
function priority(x, now) {
  const c = S.cards.get(x.id);
  const over = c ? Math.max(0, (now - c.due) / DAY) + 1 : 1;
  const diff = c ? (c.D || 5) / 10 : 0.5;
  return over * (0.5 + (x.P.imp || 0.3)) * (1 + diff) * (c && c.lastGrade === 1 ? 2 : 1);
}

// Agrupa tarjetas en líneas (cada ítem pregunta desde la primera tarjeta hasta la última de esa línea)
function groupIntoLines(list, budgetSec, mode) {
  const LIx = lineIndex();
  const remaining = new Set(list.map((x) => x.id));
  const items = []; let cost = 0;
  for (const x of list) {
    if (!remaining.has(x.id)) continue;
    const cands = LIx.get(x.id) || [];
    if (!cands.length) { remaining.delete(x.id); continue; }
    let best = null, bestN = -1;
    for (const { line } of cands.slice(0, 40)) {
      const n = ownPlies(line, x.color).filter((i) => remaining.has(cardId(x.color, line.keys[i]))).length;
      if (n > bestN) { bestN = n; best = line; }
    }
    const plies = ownPlies(best, x.color).filter((i) => remaining.has(cardId(x.color, best.keys[i])));
    let askFrom = Math.min(...plies), askTo = Math.max(...plies);
    const after = ownPlies(best, x.color).filter((i) => i > askTo).length;
    if (after <= 2) askTo = best.sans.length - 1;
    plies.forEach((i) => remaining.delete(cardId(x.color, best.keys[i])));
    const asked = ownPlies(best, x.color).filter((i) => i >= askFrom && i <= askTo).length;
    const c = 6 + 9 * asked;
    if (budgetSec != null && cost + c > budgetSec && items.length) break;
    cost += c;
    items.push({ t: 'line', mode, color: x.color, rootFen: best.rootFen, sans: best.sans, askFrom, askTo, chapterId: best.chapterId, lineId: best.id, cost: c });
  }
  return { items, cost };
}
function freshLines(scope, maxItems, budgetSec) {
  const LIx = lineIndex();
  const fresh = cardsInScope(scope).filter((x) => { const c = S.cards.get(x.id); return !c || c.state === 'new'; });
  fresh.sort((a, b) => (a.P.depth - b.P.depth) || ((b.P.imp || 0) - (a.P.imp || 0)));
  const used = new Set(); const items = []; let cost = 0;
  for (const x of fresh) {
    if (used.has(x.id) || items.length >= maxItems) continue;
    const cands = LIx.get(x.id) || []; if (!cands.length) continue;
    const { line, ply } = cands[0];
    const own = ownPlies(line, x.color).filter((i) => i >= ply);
    const news = own.filter((i) => { const c = S.cards.get(cardId(x.color, line.keys[i])); return !c || c.state === 'new'; });
    const take = news.slice(0, 5);
    const to = take.length === news.length ? line.sans.length - 1 : take[take.length - 1];
    const c = 10 + 16 * take.length;
    if (budgetSec != null && cost + c > budgetSec && items.length) break;
    cost += c;
    take.forEach((i) => used.add(cardId(x.color, line.keys[i])));
    items.push({ t: 'learn', color: x.color, rootFen: line.rootFen, sans: line.sans, from: ply, to, chapterId: line.chapterId, lineId: line.id, cost: c });
  }
  return { items, cost };
}

// ---------- preguntas de comprensión (generadas desde las fichas de ideas) ----------
const MCQ_FIELDS = [['plan', '¿Cuál es tu plan en esta posición?'], ['rupturas', '¿Qué ruptura tenés que preparar?'], ['rival', '¿Qué busca el rival?'], ['piezas', '¿Dónde van tus piezas?'], ['cambios', '¿Qué cambio te conviene o tenés que evitar?'], ['errores', '¿Cuál es el error natural que tenés que evitar acá?']];
function mcqs(scope, n) {
  let pool = S.ideasList.filter((i) => !scope || scope.color === 'all' || !scope.color || i.color === scope.color);
  if (scope && scope.chapters && scope.chapters.length) {
    const set = new Set(scope.chapters);
    pool = pool.filter((i) => { const P = node(i.color, i.key); return P && [...P.chapters].some((c) => set.has(c)); });
  }
  const out = [];
  for (const I of shuffle([...pool])) {
    const fields = shuffle(MCQ_FIELDS.filter(([k]) => I.f[k]));
    for (const [k, q] of fields) {
      const others = shuffle(S.ideasList.filter((o) => o !== I && o.color === I.color && o.f[k] && o.tag !== I.tag && o.f[k] !== I.f[k])).slice(0, 3);
      if (others.length < 2) continue;
      const opts = shuffle([{ txt: I.f[k], ok: true }, ...others.map((o) => ({ txt: o.f[k], ok: false, from: o.title }))]);
      out.push({ t: 'mcq', color: I.color, ideaId: I.id, sans: I.sans, rootFen: I.fen || START_FEN, field: k, q, opts, title: I.title, tag: I.tag || '', arrows: (I.arrows && I.arrows[k]) || [] });
      break;
    }
    if (out.length >= n) break;
  }
  return out;
}
function deviations(scope, n) {
  let pool = S.pre.deviations || [];
  if (scope && scope.color && scope.color !== 'all') pool = pool.filter((d) => d.side === scope.color);
  pool = pool.filter((d) => {
    // la posición anterior debe estar en un repertorio activo (y en el alcance)
    const c = new Chess(); try { d.path.forEach((s) => c.move(s)); } catch (e) { return false; }
    const P = node(d.side, posKey(c.fen()));
    if (!P) return false;
    if (scope && scope.chapters && scope.chapters.length) return [...P.chapters].some((x) => scope.chapters.includes(x));
    return true;
  });
  const out = []; const used = new Set();
  while (out.length < n && used.size < pool.length) {
    const d = weightedPick(pool.filter((x) => !used.has(x)), (x) => 1 + x.pct);
    used.add(d);
    out.push({ t: 'dev', color: d.side, rootFen: START_FEN, sans: [...d.path, d.dev], dev: d });
  }
  return out;
}
function randomPositions(scope, n) {
  const now = Date.now();
  const pool = cardsInScope(scope).filter((x) => S.cards.get(x.id) && S.cards.get(x.id).state !== 'new');
  const src = pool.length >= n ? pool : cardsInScope(scope);
  const out = []; const used = new Set();
  while (out.length < n && used.size < src.length) {
    const x = weightedPick(src.filter((y) => !used.has(y.id)), (y) => (1.2 - recallNow(S.cards.get(y.id), now)) * (0.4 + (y.P.imp || 0.3)));
    used.add(x.id);
    out.push(posItem(x.color, x.P));
  }
  return out;
}
function posItem(color, P) {
  const po = pathOf(P);
  return { t: 'pos', color, rootFen: po.rootFen, sans: po.sans, chapterId: [...P.chapters][0] };
}
function errorPositions(scope, n) {
  const list = cardsInScope(scope).map((x) => ({ x, c: S.cards.get(x.id) })).filter(({ c }) => c && (c.lapses > 0 || c.lastGrade <= 2 || slowCard(c)));
  list.sort((a, b) => ((b.c.lastGrade === 1) - (a.c.lastGrade === 1)) || (b.c.last - a.c.last));
  return list.slice(0, n).map(({ x }) => posItem(x.color, x.P));
}
export function slowCard(c) { return c && c.times && c.times.length >= 2 && median(c.times) > target(); }

// ---------- sesiones ----------
export function buildUber(min) {
  if (min >= 30) return buildUber30();
  const budget = min * 60; const now = Date.now();
  const all = cardsInScope(null);
  const due = all.filter((x) => dueNow(S.cards.get(x.id), now)).sort((a, b) => priority(b, now) - priority(a, now));
  const hasDue = due.length > 0;
  const nM = { 5: 0, 10: 1, 15: 2, 30: 3 }[min], nD = { 5: 0, 10: 1, 15: 1, 30: 2 }[min], nE = min >= 30 ? 1 : 0;
  const extra = mcqs(null, nM).length * 25 + nD * 20 + nE * 150;
  const learnShare = hasDue ? 0.3 : 0.75;
  const rev = groupIntoLines(due, Math.max(40, (budget - extra) * (1 - learnShare)), 'uber');
  const fresh = freshLines(null, min <= 5 ? 1 : 6, Math.max(30, budget - extra - rev.cost));
  let left = budget - extra - rev.cost - fresh.cost;
  const errs = left > 30 ? errorPositions(null, Math.floor(left / 14)).filter((it) => !rev.items.some((r) => r.sans.join(' ').startsWith(it.sans.join(' ')))) : [];
  const m = mcqs(null, nM), d = deviations(null, nD);
  const ex = nE ? pickExercises(1) : [];
  // intercalado: repaso, idea, nuevo, repaso, desviación, errores...
  const queues = [rev.items, m, fresh.items, d, errs.slice(0, 6), ex];
  const items = [];
  let guard = 0;
  while (queues.some((q) => q.length) && guard++ < 500) {
    for (const [qi, take] of [[0, 2], [1, 1], [2, 1], [0, 1], [3, 1], [4, 2]]) for (let k = 0; k < take; k++) if (queues[qi].length) items.push(queues[qi].shift());
  }
  items.push(...queues[5]);
  return { title: `Modo Uber · ${min} min`, mode: 'uber', minutes: min, items };
}
// Modo Uber 30: 5 min de repaso + 15 min de decisiones con reloj + 10 min de partida modelo relacionada.
const costOf = (it) => it.cost || { pos: 14, dev: 22, mcq: 25, ex: 150, model: 600, guess: 420 }[it.t] || 20;
export function buildUber30() {
  const now = Date.now();
  const due = cardsInScope(null).filter((x) => dueNow(S.cards.get(x.id), now)).sort((a, b) => priority(b, now) - priority(a, now));
  const revAll = groupIntoLines(due, 300 + 900 * 0.4, 'uber').items;
  const frAll = freshLines(null, 9, null).items;
  const keyOf = (it) => it.color + '|' + it.rootFen + '|' + it.sans.join(' ');
  // Bloque 1 (5 min): lo vencido. Si no alcanza: posiciones ya vistas; si no hay nada visto: líneas nuevas.
  const b1 = []; let c1 = 0;
  while (revAll.length && (c1 + costOf(revAll[0]) <= 300 || !b1.length)) { const it = revAll.shift(); b1.push(it); c1 += costOf(it); }
  if (c1 < 200) {
    for (const it of errorPositions(null, Math.floor((300 - c1) / 14))) { b1.push(it); c1 += 14; }
    if (c1 < 150) {
      const seen = cardsInScope(null).filter((x) => { const c = S.cards.get(x.id); return c && c.state !== 'new'; });
      for (const x of shuffle(seen).slice(0, Math.floor((300 - c1) / 14))) { const it = posItem(x.color, x.P); if (!b1.some((y) => keyOf(y) === keyOf(it))) { b1.push(it); c1 += 14; } }
    }
    while (c1 < 150 && frAll.length) { const it = frAll.shift(); b1.push(it); c1 += costOf(it); }
  }
  const inB1 = new Set(b1.map(keyOf));
  // Bloque 2 (15 min): decisiones con reloj, mezcladas para no repetir el mismo tipo seguido.
  const qRev = revAll, qFresh = frAll.slice(0, revAll.length ? 3 : 5), qErr = errorPositions(null, 8).filter((x) => !inB1.has(keyOf(x)));
  const qDev = deviations(null, 3), qMcq = mcqs(null, 3);
  const b2 = []; let c2 = 0;
  const queues = [qRev, qMcq, qFresh, qDev, qErr];
  let guard = 0;
  while (c2 < 900 && queues.some((q) => q.length) && guard++ < 200) {
    for (const [qi, take] of [[0, 1], [2, 1], [3, 1], [0, 1], [1, 1], [4, 2]]) {
      for (let k = 0; k < take && queues[qi].length && c2 < 900; k++) { const it = queues[qi].shift(); b2.push(it); c2 += costOf(it); }
    }
  }
  // Si faltan decisiones (usuario nuevo: sin vencidas ni errores), completar con ejercicios de tus partidas y, si aún falta, líneas nuevas.
  for (const it of pickExercises(4)) { if (c2 >= 780) break; b2.push(it); c2 += costOf(it); }
  for (const it of frAll) { if (c2 >= 780) break; if (b2.includes(it)) continue; b2.push(it); c2 += costOf(it); }
  // Bloque 3 (10 min): partida modelo de lo que se entrenó hoy (frenada en los momentos críticos).
  const chs = new Set([...b1, ...b2].map((x) => x.chapterId).filter(Boolean));
  const g = relatedGame(chs);
  const b3 = g ? [{ t: 'model', gameId: g.id }] : pickExercises(2);
  const items = [...b1.map((x) => ({ ...x, block: 1 })), ...b2.map((x) => ({ ...x, block: 2 })), ...b3.map((x) => ({ ...x, block: 3 }))];
  return { title: 'Modo Uber · 30 min', mode: 'uber', minutes: 30, blocks: true, items, plan: { b1: c1, b2: c2, game: g ? g.id : null } };
}
// La partida modelo que más comparte posiciones con los capítulos de la sesión (y que hace más que no ves).
export function relatedGame(chs) {
  const done = S.kv.gameDone || {}; const now = Date.now();
  let best = null, bestScore = -1;
  for (const g of S.games) {
    const stops = (S.crit[g.srcId] || []).length;
    const c = new Chess(g.rootFen); let ov = 0;
    for (let i = 0; i < Math.min(30, g.sans.length); i++) {
      try { c.move(g.sans[i]); } catch (e) { break; }
      const P = node(g.side, posKey(c.fen()));
      if (P) { ov += 0.2; if (chs && [...P.chapters].some((x) => chs.has(x))) ov += 1; }
    }
    const age = done[g.id] ? Math.min(30, (now - done[g.id]) / DAY) : 30;
    const score = ov + (stops ? 4 : 0) + age * 0.15 - (/^Secundaria/.test(g.repName) ? 5 : 0);
    if (score > bestScore) { bestScore = score; best = g; }
  }
  return best;
}
function pickExercises(n, set) {
  const pool = S.exercises.filter((e) => !set || e.set === set);
  const done = S.kv.exDone || {};
  return pool.sort((a, b) => (done[a.id] || 0) - (done[b.id] || 0)).slice(0, n).map((ex) => ({ t: 'ex', ex }));
}

export async function startSession(s) {
  const ses = { id: Date.now(), idx: 0, res: { ok: 0, bad: 0, alt: 0, slow: 0, times: [], errors: [], items: 0, tipos: {} }, started: Date.now(), ...s };
  await kvSet('session', ses);
  go('sesion');
}

// ---------- pantalla Entrenar ----------
export function renderTrain(v) {
  const scope = S.kv.trainScope || { color: 'all', chapters: [] };
  const draw = () => {
    const pc = pendingCounts(scope);
    const chNames = scope.chapters.map((id) => S.chapterById.get(id)?.title).filter(Boolean);
    const nDev = (S.pre.deviations || []).filter((d) => scope.color === 'all' || d.side === scope.color).length;
    const nEx = S.exercises.length;
    const sets = [...new Set(S.exercises.map((e) => e.set))];
    v.innerHTML = `
    <header class="bar-title"><h1>Entrenar</h1></header>
    <div class="sticky-tools">
      <div class="seg"><button data-sc="all">Todo</button><button data-sc="w">Blancas</button><button data-sc="b">Negras</button></div>
      <button class="scope-btn" data-a="chapters"><span class="muted">Aperturas</span><b>${chNames.length ? esc(chNames.length === 1 ? chNames[0] : chNames.length + ' elegidas') : 'Todas'}</b><svg class="chev" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button>
    </div>
    <section class="group modes">
      ${mode('B', 'Repetición espaciada', `${pc.due} para repasar hoy`, 'Lo que estás por olvidar, en el momento justo.', pc.due === 0)}
      ${mode('N', 'Aprender líneas nuevas', (pc.fresh === 1 ? '1 posición sin ver' : `${pc.fresh} posiciones sin ver`), 'Te muestro la jugada con su idea y después la repetís.', pc.fresh === 0)}
      ${mode('A', 'Memorización', 'Líneas completas', 'El rival responde y vos reproducís tu repertorio.')}
      ${mode('C', 'Posiciones salteadas', 'Sin contexto previo', 'Te ubica en el medio de una línea: encontrá la continuación.')}
      ${mode('D', 'Desviaciones del rival', (nDev === 1 ? '1 jugada fuera de libro' : `${nDev} jugadas fuera de libro`), 'El rival se aparta con algo natural. Respuesta verificada con Stockfish.', nDev === 0)}
      ${mode('E', 'Comprensión', 'Planes, rupturas y cambios', 'Preguntas sobre la posición, no sobre jugadas.', !S.ideasList.length)}
      ${mode('F', 'Simulación de partida', 'Respuestas según los masters', 'El rival elige como en la práctica: las más jugadas salen más.')}
      ${mode('G', 'Mis errores', (pc.errors === 1 ? '1 error reciente' : `${pc.errors} errores recientes`), 'Posiciones que fallaste o en las que tardaste de más.')}
    </section>
    <section class="group">
      <div class="group-head"><h3>Ejercicios y partidas</h3></div>
      ${sets.map((s) => `<button class="row" data-set="${esc(s)}"><div class="row-main"><div class="row-title">${esc(s)}</div><div class="row-sub">${S.exercises.filter((e) => e.set === s).length} posiciones con tiempo objetivo</div></div><svg class="chev" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button>`).join('') || (nEx ? '' : '')}
      <button class="row" data-a="games"><div class="row-main"><div class="row-title">Partidas modelo · adiviná la jugada</div><div class="row-sub">${S.games.length} partidas por estructura</div></div><svg class="chev" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button>
    </section>`;
    $$('.seg button', v).forEach((b) => b.classList.toggle('on', b.dataset.sc === scope.color));
  };
  const mode = (k, t, sub, desc, off) => `<button class="mode ${off ? 'off' : ''}" data-mode="${k}"><span class="mode-k">${k === 'N' ? '+' : k}</span><div class="row-main"><div class="row-title">${t}</div><div class="row-sub">${sub}</div><div class="mode-desc">${desc}</div></div><svg class="chev" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button>`;
  draw();
  v.onclick = async (e) => {
    const t = e.target.closest('[data-sc],[data-mode],[data-a],[data-set]');
    if (!t) return;
    if (t.dataset.sc) { scope.color = t.dataset.sc; scope.chapters = []; await kvSet('trainScope', scope); draw(); return; }
    if (t.dataset.a === 'chapters') return pickChapters(scope, draw);
    if (t.dataset.a === 'games') return pickGame();
    if (t.dataset.set) { const items = pickExercises(99, t.dataset.set); return startSession({ title: t.dataset.set, mode: 'X', items }); }
    const k = t.dataset.mode; let items = [], title = '';
    const sc = scope.color === 'all' && !scope.chapters.length ? null : scope;
    if (k === 'B') { const now = Date.now(); const due = cardsInScope(sc).filter((x) => dueNow(S.cards.get(x.id), now)).sort((a, b) => priority(b, now) - priority(a, now)); items = groupIntoLines(due, null, 'B').items.slice(0, 40); title = 'Repetición espaciada'; }
    else if (k === 'N') { items = freshLines(sc, 6, null).items; title = 'Líneas nuevas'; }
    else if (k === 'A') { items = memorize(sc); title = 'Memorización'; }
    else if (k === 'C') { items = randomPositions(sc, 15); title = 'Posiciones salteadas'; }
    else if (k === 'D') { items = deviations(sc, 10); title = 'Desviaciones del rival'; }
    else if (k === 'E') { items = mcqs(sc, 8); title = 'Comprensión'; }
    else if (k === 'F') { items = simulations(sc, 4); title = 'Simulación de partida'; }
    else if (k === 'G') { items = errorPositions(sc, 20); title = 'Mis errores'; }
    if (!items.length) { toast(k === 'B' ? 'No tenés nada pendiente: está todo al día.' : k === 'G' ? 'No hay errores registrados todavía.' : 'No hay contenido para este modo con el filtro elegido.'); return; }
    startSession({ title, mode: k, items });
  };
}
function memorize(scope) {
  let lines = [...(scope && scope.color !== 'all' ? S.lines[scope.color] : [...S.lines.w, ...S.lines.b])];
  if (scope && scope.chapters && scope.chapters.length) lines = lines.filter((l) => scope.chapters.includes(l.chapterId));
  lineIndex();
  // primero las líneas con tarjetas menos vistas
  const color = (l) => S.chapterById.get(l.chapterId)?.color;
  const lastSeen = (l) => Math.min(...ownPlies(l, color(l)).map((i) => S.cards.get(cardId(color(l), l.keys[i]))?.last || 0));
  lines.sort((a, b) => lastSeen(a) - lastSeen(b));
  const pick = lines.slice(0, 10);
  pick.sort((a, b) => (a.chapterId < b.chapterId ? -1 : 1));
  let prev = null;
  return pick.map((l) => {
    let common = 0;
    if (prev && prev.rootFen === l.rootFen) while (common < l.sans.length && common < prev.sans.length && l.sans[common] === prev.sans[common]) common++;
    prev = l;
    const c = color(l);
    return { t: 'line', mode: 'A', color: c, rootFen: l.rootFen, sans: l.sans, askFrom: Math.max(0, common - 1), askTo: l.sans.length - 1, chapterId: l.chapterId, lineId: l.id };
  });
}
function simulations(scope, n) {
  const out = [];
  const colors = scope && scope.color && scope.color !== 'all' ? [scope.color] : ['w', 'b'];
  for (let i = 0; i < n; i++) {
    const color = colors[i % colors.length];
    let start = [];
    if (scope && scope.chapters && scope.chapters.length) {
      const ch = S.chapterById.get(scope.chapters[i % scope.chapters.length]);
      if (ch) start = ch.entry.slice(0, Math.max(0, ch.entry.length - 3));
      out.push({ t: 'sim', color: ch ? ch.color : color, rootFen: ch ? ch.root.fen : START_FEN, start });
    } else out.push({ t: 'sim', color, rootFen: START_FEN, start });
  }
  return out;
}
function pickChapters(scope, done) {
  const colors = scope.color === 'all' ? ['w', 'b'] : [scope.color];
  const chs = S.chapters.filter((c) => colors.includes(c.color) && c.nMine > 0);
  const sel = new Set(scope.chapters);
  const s = sheet(`<h3 class="sheet-title">Aperturas a entrenar</h3><div class="list check-list">${chs.map((c) => `<label class="row slim"><input type="checkbox" value="${c.id}" ${sel.has(c.id) ? 'checked' : ''}><div class="row-main"><div class="eyebrow">${esc(c.repName)}</div><div class="row-title">${esc(figText(c.title))}</div></div></label>`).join('')}</div>
    <div class="sheet-actions"><button class="btn ghost" data-x="none">Todas</button><button class="btn primary" data-x="ok">Listo</button></div>`, { cls: 'tall' });
  s.addEventListener('click', async (e) => {
    const x = e.target.closest('[data-x]')?.dataset.x; if (!x) return;
    scope.chapters = x === 'none' ? [] : $$('input:checked', s).map((i) => i.value);
    await kvSet('trainScope', scope); closeSheet(); done();
  });
}
function pickGame() {
  const groups = {};
  for (const g of S.games) (groups[g.repName] ||= []).push(g);
  const s = sheet(`<h3 class="sheet-title">Partidas modelo</h3><p class="sheet-text">Jugás del lado del ganador o del bando de tu repertorio; la app te muestra si coincidiste con la partida y los comentarios.</p>
   <div class="list">${Object.entries(groups).map(([k, gs]) => `<div class="rep-name">${esc(k)}</div>` + gs.map((g) => `<button class="row slim" data-g="${esc(g.id)}"><div class="row-main"><div class="row-title">${esc(g.title)}</div><div class="row-sub">Jugás con ${g.side === 'w' ? 'blancas' : 'negras'}</div></div></button>`).join('')).join('') || '<div class="group-empty">No hay partidas cargadas.</div>'}</div>`, { cls: 'tall' });
  s.addEventListener('click', (e) => { const b = e.target.closest('[data-g]'); if (b) { closeSheet(); startSession({ title: 'Adiviná la jugada', mode: 'M', items: [{ t: 'guess', gameId: b.dataset.g }] }); } });
}

// ---------- reproductor de sesión ----------
export function renderSession(v) {
  const ses = S.kv.session;
  if (!ses) { go('entrenar'); return; }
  let alive = true;
  const chess = new Chess();
  v.innerHTML = `
  <div class="ses">
    <header class="ses-top">
      <button class="icon-btn" data-a="close" aria-label="Cerrar"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      <div class="ses-prog"><div class="bar"><i id="ses-bar"></i></div><span id="ses-count"></span></div>
      <span class="ses-clock mono" id="ses-clock"></span>
    </header>
    <div class="ses-ctx mono" id="ses-ctx"></div>
    <div class="board-wrap"><div id="ses-board"></div></div>
    <div class="ses-prompt"><div class="prompt-main" id="p-main"></div><div class="prompt-sub" id="p-sub"></div><div class="think"><i id="think"></i></div></div>
    <div class="ses-feedback" id="fb"></div>
    <div class="ses-actions" id="acts"><button data-a="hint">Pista</button><button data-a="skip">Saltear</button></div>
  </div>`;
  const board = new Board($('#ses-board', v), { orientation: 'w', movable: 'none' });
  let pendingMove = null, pendingTap = null, hintLevel = 0, current = null;
  board.onMove = (m) => { if (pendingMove) { const r = pendingMove; pendingMove = null; r(m); } };
  const guard = (x) => { if (!alive) throw new Error('fin'); if (x === '__skip__' || (x && x.san === '__skip__')) throw new Error('skip'); return x; };
  const waitMove = () => new Promise((res) => { pendingMove = res; }).then(guard);
  const waitTap = (html) => new Promise((res) => { setFb(html); pendingTap = res; }).then(guard);
  const setFb = (html, cls = '') => { const f = $('#fb', v); f.className = 'ses-feedback ' + cls; f.innerHTML = html || ''; };
  const prompt = (main, sub = '') => { $('#p-main', v).innerHTML = main; $('#p-sub', v).innerHTML = sub; };
  const ctx = (sans, rootFen) => { $('#ses-ctx', v).textContent = (sans.length > 12 ? '… ' : '') + lineText(sans, rootFen.split(' ')[1], Math.max(0, sans.length - 12)); };
  const check = () => { if (!alive) throw new Error('fin'); };
  let thinkTimer = null;
  const think = (on, tgt = target()) => {
    const el = $('#think', v); clearInterval(thinkTimer);
    if (!on) { el.style.width = '0'; el.className = ''; return; }
    const t0 = vnow();
    thinkTimer = setInterval(() => { const p = (vnow() - t0) / tgt; el.style.width = Math.min(100, p * 100) + '%'; el.className = p > 1 ? 'over' : ''; }, 100);
  };
  // reloj de la sesión (Uber)
  const t0 = vnow() - (ses.elapsed || 0);
  const clock = setInterval(() => {
    if (!ses.minutes) { $('#ses-clock', v).textContent = ''; return; }
    const left = ses.minutes * 60000 - (vnow() - t0);
    $('#ses-clock', v).textContent = (left < 0 ? '+' : '') + `${Math.floor(Math.abs(left) / 60000)}:${String(Math.floor(Math.abs(left) / 1000) % 60).padStart(2, '0')}`;
    $('#ses-clock', v).classList.toggle('over', left < 0);
  }, 500);
  const progress = () => {
    const it = ses.items[Math.min(ses.idx, ses.items.length - 1)];
    if (ses.blocks && it && it.block) {
      const inB = ses.items.filter((x) => x.block === it.block); const pos = ses.items.slice(0, ses.idx + 1).filter((x) => x.block === it.block).length;
      $('#ses-count', v).textContent = `${it.block}. ${BLOCKS[it.block]} · ${Math.min(pos, inB.length)}/${inB.length}`;
    } else $('#ses-count', v).textContent = `${Math.min(ses.idx + 1, ses.items.length)}/${ses.items.length}`;
    $('#ses-bar', v).style.width = (ses.idx / ses.items.length * 100) + '%';
  };
  const persistSes = () => kvSet('session', { ...ses, elapsed: vnow() - t0 });
  const offHide = onHide(() => { if (alive) persistSes(); });

  function setPos(sans, rootFen, animateLast = true) {
    chess.load(rootFen); let last = null, before = rootFen;
    sans.forEach((s, i) => { if (i === sans.length - 1) before = chess.fen(); const m = chess.move(s); last = [m.from, m.to]; });
    if (animateLast && sans.length) { board.set(before, { animate: false }); setTimeout(() => alive && board.set(chess.fen(), { lastMove: last, animate: true }), 60); }
    else board.set(chess.fen(), { lastMove: last, animate: false });
    return last;
  }
  function applyMove(san) { const m = chess.move(san); board.set(chess.fen(), { lastMove: [m.from, m.to], animate: true }); return m; }

  // pregunta una jugada propia. Devuelve {ok, san, ms, grade}
  async function askOwn(color, sansSoFar, rootFen, lineMove, opts = {}) {
    const key = posKey(chess.fen());
    const P = node(color, key);
    const expected = opts.expected || (P && P.mine ? [...P.moves.keys()] : [lineMove]);
    const correct = lineMove || expected[0];
    const fenBefore = chess.fen();
    board.movable = color; hintLevel = 0; current = { correct, fenBefore };
    let hadAlt = false, wrong = false;
    const tgt = target() + (opts.extraMs || 0);
    const tStart = vnow(); think(true, tgt);
    let ms = 0;
    while (true) {
      const m = await waitMove(); check();
      ms = vnow() - tStart;
      if (expected.includes(m.san)) {
        board.flash(m.to, 'ok'); haptic();
        if (lineMove && m.san !== lineMove && !opts.free) {
          chess.load(fenBefore); board.set(fenBefore, { animate: false });
          setFb(`<b>${esc(fig(m.san))}</b> también es de tu repertorio. En esta línea seguimos con <b>${esc(fig(lineMove))}</b>.`, 'info');
          await sleep(900); check();
          applyMove(lineMove);
        } else { chess.move(m.san); board.set(chess.fen(), { lastMove: [m.from, m.to], animate: false }); }
        break;
      }
      if (!hadAlt && (opts.ok ? opts.ok.includes(m.san) : isValidAlt(color, key, m.san))) {
        hadAlt = true; board.flash(m.to, 'warn');
        board.set(fenBefore, { animate: true });
        setFb(`<b>${esc(fig(m.san))}</b> es una jugada válida, pero no es la de tu repertorio. Probá otra vez.`, 'warn');
        continue;
      }
      // error
      wrong = true; board.flash(m.to, 'bad');
      board.set(fenBefore, { animate: true, arrows: [{ from: moveFrom(fenBefore, correct), to: moveTo(fenBefore, correct), c: 'g' }] });
      const M = P && P.moves.get(correct);
      setFb(`<div class="fb-title bad">Era <b>${esc(fig(correct))}</b></div>${M && (M.comment || M.pre) ? `<p>${esc(figText(M.pre || M.comment))}</p>` : ''}<p class="muted">Jugala para seguir.</p>`, 'bad');
      // guiado
      while (true) {
        const g = await waitMove(); check();
        if (g.san === correct) { chess.move(correct); board.set(chess.fen(), { lastMove: [g.from, g.to], animate: false }); break; }
        board.set(fenBefore, { animate: true, arrows: [{ from: moveFrom(fenBefore, correct), to: moveTo(fenBefore, correct), c: 'g' }] });
      }
      break;
    }
    think(false); board.movable = 'none';
    if (hintLevel >= 2) wrong = true;
    const grade = gradeFrom(!wrong, ms, tgt, hadAlt || hintLevel === 1);
    const ok = !wrong;
    ses.res.items++;
    if (ok) ses.res.ok++; else ses.res.bad++;
    if (hadAlt) ses.res.alt++;
    if (ok && ms > tgt) ses.res.slow++;
    const tipo = !ok ? (opts.tipoErr || 'memoria') : ms > tgt ? 'tiempo' : null;
    countTipo(tipo);
    ses.res.times.push(ms);
    if (!ok) ses.res.errors.push({ color, rootFen, sans: [...sansSoFar], san: correct });
    if (!opts.noCard && P && P.mine) {
      const id = cardId(color, key);
      const card = S.cards.get(id) || { id, state: 'new' };
      const isDue = card.state === 'new' || dueNow(card);
      if (!ok || isDue || grade <= 2 || opts.forceCard) {
        const upd = review(card, grade);
        upd.times = [...(card.times || []), ms].slice(-10);
        await saveCard(upd);
      } else {
        card.times = [...(card.times || []), ms].slice(-10);
        await saveCard(card);
      }
    }
    await logAnswer({ card: P ? cardId(color, key) : null, color, chapterId: P ? [...P.chapters][0] : null, mode: ses.mode, ok, ms, grade, alt: hadAlt, tipo, tgt, kind: opts.kind || 'rep' });
    if (ok) setFb(ms > tgt ? `<span class="fb-title slow">Correcta, pero lenta · ${fmtSec(ms)}</span>` : `<span class="fb-title ok">Correcta · ${fmtSec(ms)}</span>`, '');
    return { ok, ms, grade };
  }

  async function runLine(it) {
    const rootTurn = it.rootFen.split(' ')[1];
    const askFrom = it.askFrom || 0, askTo = it.askTo ?? it.sans.length - 1;
    board.flip(it.color);
    setPos(it.sans.slice(0, askFrom), it.rootFen, true);
    const ch = S.chapterById.get(it.chapterId);
    let failedHere = false;
    for (let i = askFrom; i < it.sans.length; i++) {
      check();
      ctx(it.sans.slice(0, i), it.rootFen);
      const mine = (rootTurn === it.color) ? i % 2 === 0 : i % 2 === 1;
      if (!mine || i > askTo) {
        prompt(mine ? 'Final de la línea' : 'Juega el rival', ch ? esc(ch.repName) : '');
        await sleep(i > askTo ? 300 : 520); check();
        applyMove(it.sans[i]);
        continue;
      }
      prompt(`Tu jugada <span class="mono">${moveNo(i, rootTurn)}</span>`, ch ? esc(ch.repName) : '');
      const r = await askOwn(it.color, it.sans.slice(0, i), it.rootFen, it.sans[i], { forceCard: it.t === 'learn' });
      if (!r.ok) {
        failedHere = true;
        if (['uber', 'B', 'G', 'C'].includes(ses.mode) || ses.mode === 'uber') requeue({ t: 'pos', color: it.color, rootFen: it.rootFen, sans: it.sans.slice(0, i), chapterId: it.chapterId });
        await waitContinue(); check();
      } else await sleep(380);
    }
    ctx(it.sans, it.rootFen);
    await endOfLine(it);
  }
  async function runLearn(it) {
    const rootTurn = it.rootFen.split(' ')[1];
    board.flip(it.color);
    setPos(it.sans.slice(0, it.from), it.rootFen, true);
    const ch = S.chapterById.get(it.chapterId);
    // fase 1: mostrar
    for (let i = it.from; i <= it.to; i++) {
      check(); ctx(it.sans.slice(0, i), it.rootFen);
      const mine = (rootTurn === it.color) ? i % 2 === 0 : i % 2 === 1;
      const key = posKey(chess.fen()); const P = node(it.color, key);
      const M = P && P.moves.get(it.sans[i]);
      if (!mine || i < 6) { prompt(mine ? 'Tu jugada' : 'Juega el rival', 'Aprendiendo · ' + esc(ch ? figText(ch.title) : '')); if (!mine) setFb(''); await sleep(mine ? 350 : 600); check(); applyMove(it.sans[i]); continue; }
      prompt(`Nueva: <span class="mono">${moveNo(i, rootTurn)}${esc(fig(it.sans[i]))}</span>`, 'Jugala en el tablero');
      const fenBefore = chess.fen();
      current = { correct: it.sans[i], fenBefore };
      board.set(fenBefore, { animate: false, lastMove: board.lastMove, arrows: [{ from: moveFrom(fenBefore, it.sans[i]), to: moveTo(fenBefore, it.sans[i]), c: 'g' }] });
      const others = P ? [...P.moves.keys()].filter((s) => s !== it.sans[i]) : [];
      const eng = engineOf(it.color, key); const ev = eng && eng.ev.find((x) => x[0] === it.sans[i]);
      setFb(`${M && (M.pre || M.comment) ? `<p>${esc(figText([M.pre, M.comment].filter(Boolean).join(' ')))}</p>` : `<p class="muted">Sin comentario en el repertorio.${ev ? ` Stockfish: ${cpText(it.color === 'w' ? ev[1] : -ev[1])}.` : ''}</p>`}${others.length ? `<p class="muted">También en tu repertorio: ${others.map((s) => esc(fig(s))).join(', ')}</p>` : ''}`, 'learn');
      board.movable = it.color;
      while (true) { const m = await waitMove(); check(); if (m.san === it.sans[i]) { chess.move(m.san); board.set(chess.fen(), { lastMove: [m.from, m.to], animate: false }); break; } board.set(fenBefore, { animate: true, arrows: [{ from: moveFrom(fenBefore, it.sans[i]), to: moveTo(fenBefore, it.sans[i]), c: 'g' }] }); }
      board.movable = 'none';
      await sleep(250);
    }
    // fase 2: repetir sin ayuda
    prompt('Ahora sin ayuda', 'Repetí la secuencia');
    setFb('<p class="muted">Volvemos al comienzo del tramo nuevo.</p>', 'info');
    await sleep(1100); check();
    await runLine({ ...it, t: 'learn', askFrom: it.from, askTo: it.to });
  }
  async function endOfLine(it) {
    const r = ideaFor(it.color, it.sans, it.rootFen);
    const key = posKey(chess.fen()); const last = node(it.color, key);
    const c = new Chess(it.rootFen); it.sans.slice(0, -1).forEach((s) => c.move(s));
    const prevP = node(it.color, posKey(c.fen())); const M = prevP && prevP.moves.get(it.sans[it.sans.length - 1]);
    const chE = S.chapterById.get(it.chapterId);
    prompt('Fin de la línea', chE ? esc(figText(chE.title)) : '');
    await waitTap(`${M && M.comment ? `<p>${esc(figText(M.comment))}</p>` : ''}${r && !r.stale && r.idea.f.despues ? `<p class="idea-mini"><b>Cómo seguir:</b> ${esc(figText(r.idea.f.despues))}</p>` : ''}<button class="btn primary wide" data-a="cont">Continuar</button>`);
  }
  function waitContinue() { return waitTap($('#fb', v).innerHTML + '<button class="btn primary wide" data-a="cont">Continuar</button>'); }
  function requeue(item) { const at = Math.min(ses.items.length, ses.idx + 4); ses.items.splice(at, 0, { ...item, requeued: true }); }

  async function runPos(it) {
    board.flip(it.color);
    const rootTurn = it.rootFen.split(' ')[1];
    setPos(it.sans, it.rootFen, true);
    ctx(it.sans, it.rootFen);
    const ch = S.chapterById.get(it.chapterId);
    const key = posKey(chess.fen()); const P = node(it.color, key);
    if (!P || !P.mine) { return; }
    const lineMove = sortedMoves(it.color, key)[0].san;
    prompt(`${it.requeued ? 'Otra vez: ' : ''}Tu jugada <span class="mono">${moveNo(it.sans.length, rootTurn)}</span>`, ch ? esc(ch.repName) : '');
    const r = await askOwn(it.color, it.sans, it.rootFen, null, { expected: [...P.moves.keys()], extraMs: EXTRA.pos, kind: 'pos' });
    if (ch) setFb(($('#fb', v).innerHTML || '') + `<p class="muted small">${esc(figText(ch.title))}</p>`, $('#fb', v).className.replace('ses-feedback', '').trim());
    if (!r.ok) await waitContinue(); else await sleep(700);
  }
  async function runDev(it) {
    const d = it.dev; board.flip(it.color);
    setPos(it.sans, it.rootFen, true); ctx(it.sans, it.rootFen);
    const rootTurn = it.rootFen.split(' ')[1];
    prompt(`El rival se apartó: <span class="mono">${moveNo(it.sans.length - 1, rootTurn)}${esc(fig(d.dev))}</span>`, `${d.pct}% de los masters (${d.n} partidas). ¿Qué jugás?`);
    const key = posKey(chess.fen());
    const ok = d.trans ? (engineOf(it.color, key)?.ok || []) : (d.ok || []);
    const expected = [...new Set([...(d.ans || []), ...(d.trans ? [] : ok)])];
    const r = await askOwn(it.color, it.sans, it.rootFen, null, { expected, ok: d.trans ? ok : [], noCard: !d.trans, extraMs: EXTRA.dev, tipoErr: 'comprension', kind: 'dev' });
    let h = r.ok ? `<div class="fb-title ok">Bien · ${fmtSec(r.ms)}</div>` : '';
    if (d.trans) h += `<p>Transpone a tu repertorio: ${d.ans.map((s) => esc(fig(s))).join(', ')}.</p>`;
    else h += `<p>Stockfish 18: ${d.ev.map(([s, cp]) => `<b>${esc(fig(s))}</b> ${cpText(it.color === 'w' ? cp : -cp)}`).join(' · ')}</p><p class="muted">Todas las que pierden menos de 4 puntos de probabilidad de ganar cuentan como buenas.</p>`;
    await waitTap(h + '<button class="btn primary wide" data-a="cont">Continuar</button>');
  }
  async function runMcq(it) {
    board.flip(it.color); setPos(it.sans, it.rootFen, false); ctx(it.sans, it.rootFen);
    prompt(esc(it.q), esc(it.tag || 'Comprensión'));
    const t0q = vnow();
    setFb(`<div class="opts">${it.opts.map((o, i) => `<button class="opt" data-o="${i}">${esc(figText(o.txt))}</button>`).join('')}</div>`);
    const i = await new Promise((res) => { pendingTap = (x) => res(x); }); check();
    const o = it.opts[i]; const ms = vnow() - t0q;
    $$('.opt', v).forEach((b, j) => { b.disabled = true; b.classList.add(it.opts[j].ok ? 'right' : j === +i ? 'wrong' : 'dim'); });
    const parsed = it.arrows.map((a) => ({ c: ({ G: 'g', R: 'r', Y: 'y', B: 'b' })[a[0]] || 'g', from: a.slice(1, 3), to: a.slice(3, 5) }));
    board.drawArrows(parsed, []);
    ses.res.items++; if (o.ok) ses.res.ok++; else ses.res.bad++;
    const tipo = !o.ok ? 'comprension' : ms > MCQ_MS ? 'tiempo' : null; countTipo(tipo);
    await logAnswer({ card: null, color: it.color, mode: 'E', ok: o.ok, ms, idea: it.ideaId, field: it.field, tipo, tgt: MCQ_MS, kind: 'mcq' });
    const fb = $('#fb', v);
    fb.insertAdjacentHTML('beforeend', `<div class="fb-title ${o.ok ? 'ok' : 'bad'}">${o.ok ? 'Correcto' : 'No: esa respuesta es de otra estructura'}</div><p class="muted small">${esc(figText(it.title))}</p><button class="btn primary wide" data-a="cont">Continuar</button>`);
    await new Promise((res) => { pendingTap = res; }); check();
  }
  async function runEx(it) {
    const ex = it.ex; const turn = ex.fen.split(' ')[1];
    board.flip(turn); board.set(ex.fen, { animate: false });
    $('#ses-ctx', v).textContent = ex.set;
    prompt(esc(ex.q), `Tiempo objetivo: ${Math.round(ex.target / 60) || 1} min`);
    const t0e = vnow();
    const el = $('#think', v); clearInterval(thinkTimer);
    thinkTimer = setInterval(() => { const p = (vnow() - t0e) / (ex.target * 1000); el.style.width = Math.min(100, p * 100) + '%'; el.className = p > 1 ? 'over' : ''; }, 250);
    board.movable = 'both'; board.onMove = (m) => { const c = new Chess(board.fen); c.move(m.san); board.set(c.fen(), { lastMove: [m.from, m.to] }); };
    await waitTap(`<p class="muted">Pensá como en una partida: podés mover piezas en el tablero. Cuando tengas tu decisión, mirá la solución.</p><button class="btn primary wide" data-a="cont">Ver solución</button>`); check();
    clearInterval(thinkTimer);
    board.onMove = (m) => { if (pendingMove) { const r = pendingMove; pendingMove = null; r(m); } };
    board.movable = 'none'; board.set(ex.fen, { animate: true });
    const ms = vnow() - t0e;
    setFb(`<div class="sol">${safeHtml(figText(ex.sol))}</div><p class="muted">Tardaste ${fmtSec(ms)} (objetivo ${Math.round(ex.target / 60) || 1} min).</p><div class="self"><button data-s="2">La tenía</button><button data-s="1">A medias</button><button data-s="0">No la vi</button></div>`);
    const sc = await new Promise((res) => { pendingTap = res; }); check();
    ses.res.items++; if (+sc === 2) ses.res.ok++; else ses.res.bad++;
    const done = { ...(S.kv.exDone || {}) }; done[ex.id] = Date.now(); await kvSet('exDone', done);
    const tipo = +sc < 2 ? 'calculo' : ms > ex.target * 1000 ? 'tiempo' : null; countTipo(tipo);
    await logAnswer({ card: null, mode: 'X', ok: +sc === 2, ms, ex: ex.id, self: +sc, tipo, tgt: ex.target * 1000, kind: 'ex' });
  }
  async function runSim(it) {
    board.flip(it.color);
    const rootTurn = it.rootFen.split(' ')[1];
    const sans = [...it.start];
    setPos(sans, it.rootFen, true);
    let guard = 0;
    while (guard++ < 80) {
      check(); ctx(sans, it.rootFen);
      const key = posKey(chess.fen()); const P = node(it.color, key);
      if (!P || !P.moves.size) break;
      if (P.turn !== it.color) {
        const ms = [...P.moves.values()];
        const pickM = weightedPick(ms, (m) => { const f = freqOf(it.color, key, m.san); return (f ? Math.max(0.02, f.pct) : 0.15) + (m.main ? 0.05 : 0); });
        prompt('Juega el rival', 'Elige como los masters');
        await sleep(600); check();
        applyMove(pickM.san); sans.push(pickM.san);
        continue;
      }
      prompt(`Tu jugada <span class="mono">${moveNo(sans.length, rootTurn)}</span>`, 'Simulación');
      const r = await askOwn(it.color, sans, it.rootFen, null, { expected: [...P.moves.keys()] });
      sans.splice(0, sans.length, ...chess.history());
      if (!r.ok) { await waitContinue(); check(); } else await sleep(350);
    }
    await endOfLine({ ...it, sans: [...sans] });
  }
  function countTipo(tipo) { if (!tipo) return; ses.res.tipos ||= {}; ses.res.tipos[tipo] = (ses.res.tipos[tipo] || 0) + 1; }
  // Partida modelo frenada en los momentos críticos (Stockfish): decidís como en el torneo, con 1 min de objetivo.
  async function runModel(it) {
    const g = S.games.find((x) => x.id === it.gameId);
    if (!g) return;
    const stops = (S.crit[g.srcId] || []).filter((s) => s.ply < g.sans.length && g.sans[s.ply] === s.san);
    if (!stops.length) return runGuess({ ...it, max: 12 });
    board.flip(g.side);
    const rootTurn = g.rootFen.split(' ')[1];
    let i = Math.max(0, Math.min(g.guessFrom || 16, stops[0].ply - 8));
    setPos(g.sans.slice(0, i), g.rootFen, false); ctx(g.sans.slice(0, i), g.rootFen);
    const tituloG = g.repName.replace(/^Modelo · /, '');
    prompt('Partida modelo', esc(tituloG));
    await waitTap(`<p><b>${esc(g.title)}</b>${g.info ? ' · ' + esc(figText(g.info)) : ''}</p><p class="muted">Jugás con ${g.side === 'w' ? 'blancas' : 'negras'}. La partida avanza sola y se frena en ${stops.length} momentos críticos: decidí como en un torneo (objetivo 1 min por decisión). Vale cualquier jugada buena según Stockfish, no solo la de la partida.</p><button class="btn primary wide" data-a="cont">Empezar</button>`); check();
    let good = 0, same = 0;
    for (let k = 0; k < stops.length; k++) {
      const s = stops[k];
      setFb('');
      while (i < s.ply) {
        check(); ctx(g.sans.slice(0, i), g.rootFen);
        prompt('La partida sigue', esc(tituloG));
        await sleep(s.ply - i > 6 ? 260 : 700); check();
        applyMove(g.sans[i]); i++;
      }
      check(); ctx(g.sans.slice(0, i), g.rootFen);
      prompt(`Momento crítico ${k + 1}/${stops.length} · <span class="mono">${moveNo(i, rootTurn)}</span>`, 'Pensá candidatas antes de mover');
      const fenBefore = chess.fen();
      board.movable = g.side; current = { correct: s.san, fenBefore }; hintLevel = 0;
      think(true, CRIT_MS); const tq = vnow();
      const m = await waitMove(); check(); think(false); board.movable = 'none';
      const ms = vnow() - tq;
      const isSame = m.san === s.san; const ok = (isSame || s.ok.includes(m.san)) && hintLevel < 2;
      if (ok) good++; if (isSame) same++;
      board.flash(m.to, ok ? 'ok' : 'bad');
      board.set(fenBefore, { animate: false });
      await sleep(200); applyMove(s.san); i++;
      const evs = s.ev.map(([san, cp]) => `<b>${esc(fig(san))}</b> ${cpText(g.side === 'w' ? cp : -cp)}`).join(' · ');
      const tipo = !ok ? 'calculo' : ms > CRIT_MS ? 'tiempo' : null; countTipo(tipo);
      ses.res.items++; if (ok) ses.res.ok++; else ses.res.bad++; ses.res.times.push(ms); if (ok && ms > CRIT_MS) ses.res.slow++;
      await logAnswer({ card: null, color: g.side, mode: 'M', ok, ms, game: g.id, ply: s.ply, tipo, tgt: CRIT_MS, kind: 'crit' });
      const head = isSame ? `<div class="fb-title ok">Igual que en la partida · ${fmtSec(ms)}</div>`
        : ok ? `<div class="fb-title ok">Buena: ${esc(fig(m.san))} también sirve · ${fmtSec(ms)}</div><p>En la partida se jugó <b>${esc(fig(s.san))}</b>.</p>`
        : `<div class="fb-title bad">En la partida: <b>${esc(fig(s.san))}</b> (vos: ${esc(fig(m.san))})</div>`;
      await waitTap(`${head}${g.comments[s.ply] ? `<p>${esc(figText(g.comments[s.ply]))}</p>` : ''}<p class="muted">Stockfish 18: ${evs}${ms > CRIT_MS ? ` · tardaste ${fmtSec(ms)}` : ''}</p><button class="btn primary wide" data-a="cont">Seguir</button>`); check();
    }
    const done = { ...(S.kv.gameDone || {}) }; done[g.id] = Date.now(); await kvSet('gameDone', done);
    prompt('Fin de la partida modelo', esc(tituloG));
    await waitTap(`<div class="fb-title">${good} de ${stops.length} decisiones buenas${same ? ` (${same} igual que en la partida)` : ''}.</div><button class="btn primary wide" data-a="cont">Continuar</button>`);
  }
  async function runGuess(it) {
    const g = S.games.find((x) => x.id === it.gameId);
    if (!g) return;
    board.flip(g.side);
    let from = g.guessFrom || guessStart(g);
    setPos(g.sans.slice(0, from), g.rootFen, true);
    let hits = 0, tries = 0;
    const rootTurn = g.rootFen.split(' ')[1];
    setFb(g.info ? `<p>${esc(figText(g.info))}</p>` : '', 'info');
    for (let i = from; i < g.sans.length; i++) {
      check(); ctx(g.sans.slice(0, i), g.rootFen);
      const side = chess.turn();
      if (side !== g.side) { prompt('Juega el rival', esc(g.title)); await sleep(650); check(); applyMove(g.sans[i]); if (g.comments[i]) setFb(`<p>${esc(figText(g.comments[i]))}</p>`, 'info'); continue; }
      prompt(`¿Qué jugó? <span class="mono">${moveNo(i, rootTurn)}</span>`, `${esc(g.title)} · ${hits}/${tries}`);
      if (g.pres && g.pres[i]) setFb(`<p class="fb-title warn">${esc(g.pres[i])}</p>`);
      board.movable = g.side; think(true); const tq = vnow();
      const m = await waitMove(); check(); think(false); board.movable = 'none';
      tries++;
      const fenBefore = chess.fen();
      if (m.san === g.sans[i]) { hits++; board.flash(m.to, 'ok'); chess.move(m.san); board.set(chess.fen(), { lastMove: [m.from, m.to], animate: false }); setFb(`<span class="fb-title ok">Igual que en la partida · ${fmtSec(vnow() - tq)}</span>${g.comments[i] ? `<p>${esc(figText(g.comments[i]))}</p>` : ''}`); await sleep(g.comments[i] ? 1600 : 500); }
      else {
        board.set(fenBefore, { animate: true });
        await sleep(250); applyMove(g.sans[i]);
        await waitTap(`<div class="fb-title warn">En la partida: <b>${esc(fig(g.sans[i]))}</b> (vos: ${esc(fig(m.san))})</div>${g.comments[i] ? `<p>${esc(figText(g.comments[i]))}</p>` : ''}<button class="btn primary wide" data-a="cont">Seguir</button>`); check();
      }
      if (tries >= (it.max || 25)) break;
    }
    ses.res.items += tries; ses.res.ok += hits; ses.res.bad += tries - hits;
    await logAnswer({ card: null, mode: 'M', ok: hits / Math.max(1, tries) >= 0.5, ms: 0, game: g.id, hits, tries });
    prompt('Fin de la partida', esc(g.title));
    await waitTap(`<div class="fb-title">Coincidiste en ${hits} de ${tries} jugadas.</div><button class="btn primary wide" data-a="cont">Continuar</button>`);
  }

  async function loop() {
    try {
      while (alive && ses.idx < ses.items.length) {
        progress(); setFb(''); prompt('', ''); board.drawArrows([], []);
        const it = ses.items[ses.idx];
        $('#acts', v).style.display = ['line', 'learn', 'pos', 'sim', 'dev', 'model'].includes(it.t) ? '' : 'none';
        try {
          if (it.t === 'line') await runLine(it);
          else if (it.t === 'learn') await runLearn(it);
          else if (it.t === 'pos') await runPos(it);
          else if (it.t === 'dev') await runDev(it);
          else if (it.t === 'mcq') await runMcq(it);
          else if (it.t === 'ex') await runEx(it);
          else if (it.t === 'sim') await runSim(it);
          else if (it.t === 'guess') await runGuess(it);
          else if (it.t === 'model') await runModel(it);
        } catch (e) {
          if (e.message === 'skip') { /* saltear */ }
          else if (e.message === 'fin') return;
          else { console.error(e); toast('Ítem con error, se saltea: ' + e.message); }
        }
        if (!alive) return;
        ses.idx++; await persistSes();
      }
      if (alive) summary();
    } catch (e) { if (e.message !== 'fin') console.error(e); }
  }
  function summary() {
    clearInterval(clock); think(false);
    const r = ses.res; const tot = r.ok + r.bad;
    const med = median(r.times);
    kvSet('session', null);
    kvSet('lastSession', { at: Date.now(), title: ses.title, ok: r.ok, bad: r.bad, med });
    const errs = r.errors.slice(0, 12);
    v.innerHTML = `<div class="summary">
      <div class="eyebrow">${esc(ses.title)}</div><h1>Sesión terminada</h1>
      <div class="sum-kpis">
        <div><b>${tot ? Math.round(r.ok / tot * 100) : 0}%</b><span>aciertos</span></div>
        <div><b>${fmtSec(med)}</b><span>tiempo mediano</span></div>
        <div><b>${r.slow}</b><span>correctas lentas</span></div>
      </div>
      <p class="muted">${r.ok} bien, ${r.bad} mal${r.alt ? `, ${r.alt} veces jugaste algo válido fuera de tu repertorio` : ''}. Objetivo: ${settings.target} s por jugada de repertorio, más para posiciones nuevas y 1 min en los momentos críticos.</p>
      ${r.tipos && Object.keys(r.tipos).length ? `<div class="tipos">${Object.entries(TIPOS).filter(([k]) => r.tipos[k]).map(([k, l]) => `<span class="chip"><b>${r.tipos[k]}</b> ${l}</span>`).join('')}</div><p class="muted small">Memoria: no recordaste la jugada. Comprensión: plan o respuesta a una desviación. Cálculo: decisión en una posición nueva. Tiempo: bien, pero más lento que el objetivo.</p>` : ''}
      ${errs.length ? `<div class="group-head"><h3>Para revisar</h3></div><div class="list">${errs.map((e2, i) => `<button class="row slim" data-err="${i}"><div class="row-main"><div class="row-sub mono">${esc(lineText(e2.sans, (e2.rootFen || START_FEN).split(' ')[1], Math.max(0, e2.sans.length - 8)))} → <b>${esc(fig(e2.san))}</b></div></div><svg class="chev" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button>`).join('')}</div>` : ''}
      <div class="sum-actions">${errs.length ? `<button class="btn ghost wide" data-a="again">Repetir los errores</button>` : ''}<button class="btn primary wide" data-a="home">Listo</button></div>
    </div>`;
    v.onclick = (e) => {
      const t = e.target.closest('[data-a],[data-err]'); if (!t) return;
      if (t.dataset.err) { const e2 = errs[+t.dataset.err]; kvSet('explorer', { color: e2.color, rootFen: e2.rootFen || START_FEN, sans: e2.sans, chapterId: null }).then(() => go('explorar')); }
      else if (t.dataset.a === 'again') startSession({ title: 'Repetir errores', mode: 'G', items: errs.map((e2) => ({ t: 'pos', color: e2.color, rootFen: e2.rootFen || START_FEN, sans: e2.sans })) });
      else go('inicio');
    };
  }
  v.onclick = async (e) => {
    const t = e.target.closest('[data-a],[data-o],[data-s]');
    if (!t) return;
    if (t.dataset.o != null && pendingTap) { const r = pendingTap; pendingTap = null; r(t.dataset.o); return; }
    if (t.dataset.s != null && pendingTap) { const r = pendingTap; pendingTap = null; r(t.dataset.s); return; }
    const a = t.dataset.a;
    if (a === 'cont' && pendingTap) { const r = pendingTap; pendingTap = null; r(); return; }
    if (a === 'close') { await persistSes(); go('inicio'); return; }
    if (a === 'hint' && current && pendingMove) {
      hintLevel++;
      const { correct, fenBefore } = current;
      if (hintLevel === 1) { board.flash(moveFrom(fenBefore, correct), 'hint'); setFb('<p class="muted">Pista: la pieza que se mueve. Otra pista muestra la jugada (cuenta como error).</p>'); }
      else board.drawArrows([{ from: moveFrom(fenBefore, correct), to: moveTo(fenBefore, correct), c: 'y' }], []);
      return;
    }
    if (a === 'skip') {
      think(false); board.movable = 'none';
      const r = pendingMove || pendingTap; pendingMove = null; pendingTap = null;
      if (r) r({ san: '__skip__' });
    }
  };
  // gancho para pruebas automáticas (no afecta el uso normal)
  window.__ses = { board, get current() { return current; }, get waiting() { return !!pendingMove; }, get tapping() { return !!pendingTap; } };
  progress();
  loop();
  return () => { alive = false; offHide(); clearInterval(clock); clearInterval(thinkTimer); if (pendingMove) { const r = pendingMove; pendingMove = null; r({ san: '__dead__' }); } if (pendingTap) { const r = pendingTap; pendingTap = null; r(); } };
}

function moveNo(ply, rootTurn) {
  const off = rootTurn === 'w' ? 0 : 1;
  const n = Math.floor((ply + off) / 2) + 1;
  return (ply + off) % 2 === 0 ? `${n}.` : `${n}…`;
}
function moveFrom(fen, san) { try { return new Chess(fen).move(san).from; } catch (e) { return 'a1'; } }
function moveTo(fen, san) { try { return new Chess(fen).move(san).to; } catch (e) { return 'a1'; } }
function replaySans(rootFen, chess) { return chess.history(); }
function guessStart(g) {
  // empezar donde la partida sale de los repertorios (entre la jugada 8 y la 14)
  const c = new Chess(g.rootFen);
  for (let i = 0; i < g.sans.length; i++) {
    const k = posKey(c.fen());
    if (i >= 16 && !node('w', k) && !node('b', k)) return i % 2 === (g.side === 'w' ? 0 : 1) ? i : i - 1;
    if (i >= 28) return i % 2 === (g.side === 'w' ? 0 : 1) ? i : i - 1;
    try { c.move(g.sans[i]); } catch (e) { return 0; }
  }
  return Math.min(16, g.sans.length - 1);
}
function safeHtml(s) { return esc(s).replace(/&lt;(\/?)(b|i|br|strong|em)\s*\/?&gt;/g, '<$1$2>'); }
