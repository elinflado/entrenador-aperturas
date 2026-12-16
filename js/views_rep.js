// Repertorio: lista por color y categoría, búsqueda, favoritos/pendientes, y el explorador con tablero.
import { Chess } from './xchess.js';
import { S, CATS, mastery, chapterCards, node, sortedMoves, freqOf, evalOfMove, engineOf, noteOf, setNote, kvSet, search, ideaFor, pathOf } from './store.js';
import { $, $$, esc, fig, figText, lineText, moveLabel, nagText, cpText, settings, sheet, closeSheet, toast, START_FEN, posKey } from './util.js';
import { Board, miniBoard } from './board.js';
import { go } from './main.js';
import { startSession, linesThrough } from './views_train.js';

let listState = { color: 'w', filter: 'todo', q: '' };

export function renderRepList(v) {
  if (S.kv.repColor) listState.color = S.kv.repColor;
  const draw = () => {
    const color = listState.color;
    let body = '';
    if (listState.q) body = searchResults(listState.q);
    else if (listState.filter !== 'todo') body = markedList(color, listState.filter);
    else {
      for (const [cat, label] of CATS[color]) {
        const chs = S.chapters.filter((c) => c.color === color && c.cat === cat);
        body += `<section class="group"><div class="group-head"><h3>${esc(label)}</h3>${chs.length ? `<span class="muted">${chs.length}</span>` : ''}</div>`;
        if (!chs.length) body += `<div class="group-empty">Sin líneas todavía. Importá tu material desde Biblioteca.</div>`;
        let lastRep = null;
        for (const ch of chs) {
          if (ch.repName !== lastRep) { body += `<div class="rep-name">${esc(ch.repName)}</div>`; lastRep = ch.repName; }
          const ids = chapterCards(ch); const m = mastery(ids);
          body += `<button class="row ch" data-ch="${ch.id}">
            <div class="row-main"><div class="row-title">${esc(figText(ch.title))}</div>
            <div class="row-sub mono">${esc(lineText(ch.entry, ch.rootTurn)) || 'Introducción'}</div></div>
            <div class="row-side">${ring(m.m)}${m.due ? `<span class="badge">${m.due}</span>` : ''}</div></button>`;
        }
        body += `</section>`;
      }
    }
    $('#rep-body', v).innerHTML = body;
  };
  v.innerHTML = `
    <header class="bar-title"><h1>Repertorio</h1></header>
    <div class="sticky-tools">
      <div class="seg" role="tablist"><button data-color="w">Blancas</button><button data-color="b">Negras</button></div>
      <label class="searchbox"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/></svg>
        <input id="rep-q" type="search" placeholder="Apertura, jugadas (e4 c5 Cf3) o FEN" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
      <div class="chips"><button data-f="todo">Todo</button><button data-f="fav">Favoritas</button><button data-f="pending">Por profundizar</button><button data-f="nota">Con notas</button></div>
    </div>
    <div id="rep-body"></div>`;
  const syncTools = () => {
    $$('.seg button', v).forEach((b) => b.classList.toggle('on', b.dataset.color === listState.color));
    $$('.chips button', v).forEach((b) => b.classList.toggle('on', b.dataset.f === listState.filter));
  };
  syncTools(); draw();
  $('#rep-q', v).value = listState.q;
  $('#rep-q', v).addEventListener('input', (e) => { listState.q = e.target.value; draw(); });
  v.onclick = (e) => {
    const t = e.target.closest('[data-color],[data-f],[data-ch],[data-pos],[data-free]');
    if (!t) return;
    if (t.dataset.color) { listState.color = t.dataset.color; kvSet('repColor', listState.color); syncTools(); draw(); }
    else if (t.dataset.f) { listState.filter = t.dataset.f; syncTools(); draw(); }
    else if (t.dataset.ch) {
      const ch = S.chapterById.get(t.dataset.ch);
      openExplorer({ color: ch.color, rootFen: ch.root.fen, sans: ch.entry, chapterId: ch.id });
    } else if (t.dataset.pos) {
      const [color, ...rest] = t.dataset.pos.split('|');
      const P = node(color, rest.join('|'));
      const po = pathOf(P);
      const sans = t.dataset.sans != null ? t.dataset.sans.split(' ').filter(Boolean) : po.sans;
      const rootFen = t.dataset.root || (t.dataset.sans != null ? START_FEN : po.rootFen);
      openExplorer({ color, rootFen, sans, chapterId: P ? [...P.chapters][0] : null });
    } else if (t.dataset.free) {
      openExplorer({ color: listState.color, rootFen: START_FEN, sans: t.dataset.free.split(' ').filter(Boolean), chapterId: null });
    }
  };
}

function ring(m) {
  const p = Math.round((m || 0) * 100);
  const r = 9, c = 2 * Math.PI * r;
  return `<span class="ring" title="Dominio ${p}%"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="${r}" class="ring-bg"/><circle cx="12" cy="12" r="${r}" class="ring-fg" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - (m || 0))}"/></svg><i>${p}</i></span>`;
}

function searchResults(q) {
  const res = search(q);
  if (!res.length) return `<div class="group-empty">Sin resultados para «${esc(q)}».</div>`;
  return `<section class="group">` + res.map((r) => {
    if (r.type === 'ch') return `<button class="row ch" data-ch="${r.ch.id}"><div class="row-main"><div class="eyebrow">${esc(r.ch.repName)}</div><div class="row-title">${esc(r.ch.title)}</div><div class="row-sub mono">${esc(lineText(r.ch.entry, r.ch.rootTurn))}</div></div></button>`;
    if (r.type === 'pos') return `<button class="row" data-pos="${r.color}|${esc(r.P.key)}" ${r.sans ? `data-sans="${esc(r.sans.join(' '))}"` : ''}>${miniBoard(r.P.fen, r.color)}<div class="row-main"><div class="eyebrow">${r.color === 'w' ? 'Blancas' : 'Negras'} · en tu repertorio</div><div class="row-sub mono">${esc(r.sans ? lineText(r.sans) : (po => lineText(po.sans, po.rootTurn))(pathOf(r.P)))}</div></div></button>`;
    return `<button class="row" data-free="${esc(r.sans.join(' '))}"><div class="row-main"><div class="eyebrow">Fuera del repertorio</div><div class="row-sub mono">${esc(lineText(r.sans))}</div><div class="row-sub">Abrir en el explorador</div></div></button>`;
  }).join('') + `</section>`;
}

function markedList(color, f) {
  const list = [...S.notes.values()].filter((n) => n.color === color && (f === 'fav' ? n.fav : f === 'pending' ? n.pending : !!n.text)).sort((a, b) => b.updated - a.updated);
  if (!list.length) return `<div class="group-empty">${f === 'fav' ? 'Marcá posiciones con la estrella en el explorador.' : f === 'pending' ? 'Marcá con la bandera las variantes que querés profundizar.' : 'Todavía no escribiste notas.'}</div>`;
  return `<section class="group">` + list.map((n) => {
    const P = node(color, n.key);
    const fen = P ? P.fen : n.key + ' 0 1';
    const po = n.sans ? { sans: n.sans, rootFen: n.rootFen || START_FEN } : pathOf(P);
    const sans = po.sans, rt = po.rootFen.split(' ')[1];
    return `<button class="row" data-pos="${color}|${esc(n.key)}" data-sans="${esc(sans.join(' '))}" data-root="${esc(po.rootFen)}">${miniBoard(fen, color)}<div class="row-main">
      <div class="eyebrow">${n.fav ? '★ ' : ''}${n.pending ? '⚑ por profundizar' : ''}</div>
      <div class="row-sub mono">${esc(lineText(sans, rt, Math.max(0, sans.length - 10)))}</div>
      ${n.text ? `<div class="row-sub note-snip">${esc(n.text)}</div>` : ''}</div></button>`;
  }).join('') + `</section>`;
}

// ---------------- Explorador ----------------
export function openExplorer(st) { kvSet('explorer', { ...st, at: Date.now() }); go('explorar'); }

export function renderExplorer(v) {
  const st0 = S.kv.explorer;
  if (!st0) { v.innerHTML = `<div class="empty"><p>Elegí una apertura en Repertorio.</p><button class="btn primary" data-go>Ir a Repertorio</button></div>`; v.onclick = () => go('repertorio'); return; }
  const st = { color: st0.color, rootFen: st0.rootFen || START_FEN, sans: [...st0.sans], chapterId: st0.chapterId, fwd: [] };
  v.innerHTML = `
  <header class="ex-top">
    <button class="icon-btn" data-a="back" aria-label="Volver"><svg viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></svg></button>
    <div class="ex-title"><div class="eyebrow" id="ex-rep"></div><div class="ex-name" id="ex-name"></div></div>
    <button class="icon-btn" data-a="flip" aria-label="Girar tablero"><svg viewBox="0 0 24 24"><path d="M7 4v13l-3-3M17 20V7l3 3"/></svg></button>
  </header>
  <div class="board-wrap"><div id="ex-board"></div></div>
  <div class="moves-strip" id="ex-strip"></div>
  <div class="ex-panel" id="ex-panel"></div>
  <div class="navpad">
    <button data-a="start" aria-label="Inicio"><svg viewBox="0 0 24 24"><path d="M6 5v14M18 6l-8 6 8 6z"/></svg></button>
    <button data-a="prev" aria-label="Atrás"><svg viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></svg></button>
    <button data-a="ideas" class="ideas-btn" aria-label="Ideas"><svg viewBox="0 0 24 24"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/></svg><span>Ideas</span></button>
    <button data-a="next" aria-label="Adelante"><svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg></button>
    <button data-a="end" aria-label="Fin de la línea"><svg viewBox="0 0 24 24"><path d="M18 5v14M6 6l8 6-8 6z"/></svg></button>
  </div>`;
  const board = new Board($('#ex-board', v), { orientation: st.color, movable: 'both', onMove: (m) => play(m.san, true) });
  const chess = new Chess(st.rootFen);

  function position() {
    chess.load(st.rootFen); let last = null, lastSan = null;
    const valid = [];
    for (const s of st.sans) { try { const m = chess.move(s); last = [m.from, m.to]; lastSan = m.san; valid.push(m.san); } catch (e) { break; } }
    st.sans = valid;
    return { fen: chess.fen(), last };
  }
  function save() { kvSet('explorer', { color: st.color, rootFen: st.rootFen, sans: st.sans, chapterId: st.chapterId, at: Date.now() }); }
  function play(san, user) {
    st.sans.push(san);
    if (user) {
      if (st.fwd.length && st.fwd[0] === san) st.fwd.shift(); else st.fwd = [];
    }
    render(true);
  }
  function render(animate = false, arrowsOverride = null) {
    const { fen, last } = position();
    const key = posKey(fen);
    const P = node(st.color, key);
    // movimiento que llevó acá (para comentario/flechas)
    let inMove = null;
    if (st.sans.length) {
      const c = new Chess(st.rootFen); st.sans.slice(0, -1).forEach((s) => c.move(s));
      const prevP = node(st.color, posKey(c.fen()));
      inMove = prevP ? prevP.moves.get(st.sans[st.sans.length - 1]) : null;
    }
    // ¿en repertorio? (toda la línea desde la raíz)
    const inRep = !!P;
    const arrows = arrowsOverride || [...(inMove?.arrows || [])];
    const marks = arrowsOverride ? [] : [...(inMove?.marks || [])];
    if (!arrowsOverride && P) {
      // flecha suave para la jugada propia del repertorio
      if (P.mine) sortedMoves(st.color, key).forEach((m, i) => arrows.push({ from: m.from, to: m.to, c: i === 0 ? 'g' : 'b' }));
    }
    board.set(fen, { lastMove: last, animate, arrows, marks });
    // título
    const ch = S.chapterById.get(st.chapterId) || (P ? S.chapterById.get([...P.chapters][0]) : null);
    $('#ex-rep', v).textContent = ch ? ch.repName : (st.color === 'w' ? 'Blancas' : 'Negras');
    $('#ex-name', v).textContent = ch ? figText(ch.title) : 'Análisis libre';
    // tira de jugadas
    const rootTurn = st.rootFen.split(' ')[1];
    $('#ex-strip', v).innerHTML = st.sans.map((s, i) => `<button data-ply="${i}" class="${i === st.sans.length - 1 ? 'cur' : ''}">${esc(moveLabel(i, s, rootTurn))}</button>`).join('') || `<span class="muted">Posición inicial</span>`;
    const strip = $('#ex-strip', v); strip.scrollLeft = strip.scrollWidth;
    // panel
    const note = noteOf(st.color, key);
    const idea = ideaFor(st.color, st.sans, st.rootFen);
    $('.ideas-btn', v).classList.toggle('has', !!(idea && !idea.stale));
    $('.ideas-btn', v).classList.toggle('exact', !!(idea && idea.exact));
    let h = '';
    const chips = [];
    if (!inRep) chips.push(`<span class="chip warn">Fuera del repertorio</span>`);
    else chips.push(P.mine ? `<span class="chip mine">Tu jugada</span>` : P.moves.size ? `<span class="chip">Juega el rival</span>` : `<span class="chip">Fin de la línea</span>`);
    if (P && P.paths.length > 1) chips.push(`<button class="chip info" data-a="trans">Transposición · ${P.paths.length} caminos</button>`);
    if (inMove?.eval != null) chips.push(`<span class="chip">${cpText(inMove.eval)}</span>`);
    if (inMove?.nags) chips.push(`<span class="chip">${esc(nagText(inMove.nags))}</span>`);
    h += `<div class="chips-row">${chips.join('')}</div>`;
    const com = [inMove?.pre, inMove?.comment, ...(inMove?.extra || [])].filter(Boolean);
    if (!st.sans.length && P?.rootComment) com.push(P.rootComment);
    if (com.length) h += `<div class="comment">${com.map((c) => `<p>${esc(figText(c))}</p>`).join('')}</div>`;
    if (note?.text) h += `<div class="my-note"><span>Tu nota</span>${esc(note.text)}</div>`;
    // continuaciones
    if (P && P.moves.size) {
      const ms = sortedMoves(st.color, key);
      const eng = P.mine ? engineOf(st.color, key) : null;
      h += `<div class="conts">`;
      for (const m of ms) {
        let side = '';
        if (P.mine) {
          const ev = evalOfMove(st.color, key, m.san);
          side = ev != null ? `<span class="ev">${cpText(st.color === 'w' ? ev : -ev)}</span>` : '';
        } else {
          const f = freqOf(st.color, key, m.san);
          side = f ? `<span class="freq"><i style="width:${Math.max(3, Math.round(f.pct * 100))}%"></i></span><span class="ev">${Math.round(f.pct * 100)}%</span>` : '';
        }
        const tag = P.mine ? (m.main ? 'Repertorio' : 'Alternativa') : (m.main ? 'Principal' : 'Secundaria');
        const chNames = [...m.chapters].map((id) => S.chapterById.get(id)).filter(Boolean);
        const sub = chNames.length > 1 ? `${chNames.length} capítulos` : chNames[0] ? chNames[0].title : '';
        h += `<button class="cont ${m.main ? 'main' : ''}" data-san="${esc(m.san)}"><b class="mv">${esc(fig(m.san))}${esc(nagText(m.nags))}</b>
          <span class="cont-mid"><span class="tag ${P.mine ? 'mine' : ''}">${tag}</span><span class="cont-sub">${esc(figText(sub))}</span></span>${side}</button>`;
      }
      h += `</div>`;
      if (eng && eng.ok.some((s) => !P.moves.has(s))) {
        h += `<div class="alt-note">Otras jugadas buenas según Stockfish: ${eng.ok.filter((s) => !P.moves.has(s)).map((s) => esc(fig(s))).join(', ')}</div>`;
      }
    } else if (!inRep) {
      h += `<div class="alt-note">Esta posición no está en tu repertorio. Podés seguir moviendo libremente o volver.</div><button class="btn ghost wide" data-a="backrep">Volver a la última posición del repertorio</button>`;
    } else {
      h += `<div class="alt-note">Fin de la preparación. ${idea && !idea.stale ? 'Mirá las Ideas para saber cómo seguir.' : ''}</div>`;
    }
    // acciones
    h += `<div class="actions">
      <button data-a="fav" class="${note?.fav ? 'on' : ''}"><svg viewBox="0 0 24 24"><path d="m12 4 2.5 5.1 5.5.8-4 3.9.9 5.5L12 16.7l-4.9 2.6.9-5.5-4-3.9 5.5-.8z"/></svg><span>Favorita</span></button>
      <button data-a="pend" class="${note?.pending ? 'on' : ''}"><svg viewBox="0 0 24 24"><path d="M6 21V4M6 4h11l-2 4 2 4H6"/></svg><span>Profundizar</span></button>
      <button data-a="note" class="${note?.text ? 'on' : ''}"><svg viewBox="0 0 24 24"><path d="M5 19h4L19 9l-4-4L5 15z"/></svg><span>Nota</span></button>
      <button data-a="train"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/></svg><span>Entrenar</span></button>
    </div>`;
    $('#ex-panel', v).innerHTML = h;
    save();
  }
  function lastRepIndex() {
    const c = new Chess(st.rootFen); let last = 0;
    for (let i = 0; i < st.sans.length; i++) { c.move(st.sans[i]); if (node(st.color, posKey(c.fen()))) last = i + 1; else break; }
    return last;
  }
  function showIdeas() {
    const r = ideaFor(st.color, st.sans, st.rootFen);
    if (!r) {
      sheet(`<h3 class="sheet-title">Ideas</h3><p class="sheet-text">Todavía no hay una ficha de ideas para esta línea. Los comentarios de cada jugada están en el panel, y podés escribir tu propia nota con el lápiz.</p>`);
      return;
    }
    const I = r.idea;
    const Q = [['porque', '¿Por qué se juega esto?'], ['plan', '¿Cuál es mi plan?'], ['rival', '¿Cuál es el plan del rival?'], ['amenaza', '¿Qué amenaza hay?'], ['rupturas', '¿Qué rupturas preparo?'], ['cambios', '¿Qué piezas cambio?'], ['piezas', '¿Dónde van mis piezas?'], ['errores', 'Errores naturales'], ['desvio', '¿Y si el rival juega otra cosa?'], ['memorizar', '¿Hasta dónde memorizar?'], ['despues', '¿Cómo sigo cuando termina la teoría?']];
    const where = r.exact ? 'Esta posición' : `Desde ${lineText(st.sans.slice(0, r.at), st.rootFen.split(' ')[1]).split(' ').slice(-1)[0] || 'el inicio'}`;
    const s = sheet(`<div class="ideas-head"><div class="eyebrow">${esc(where)}</div><h3 class="sheet-title">${esc(figText(I.title))}</h3>${r.stale ? `<p class="warn-t small">Ojo: esta ficha es de una posición anterior y desde ahí ${esc(r.why)}. Puede que ya no aplique a esta posición.</p>` : ''}${!r.exact ? `<button class="btn ghost sm" data-go-idea="1">Ir a la posición</button>` : ''}</div>
      <div class="qa">${Q.filter(([k]) => I.f[k]).map(([k, q]) => `<details data-k="${k}"><summary>${q}${I.arrows && I.arrows[k] ? '<i class="has-arrows"></i>' : ''}</summary><p>${esc(figText(I.f[k]))}</p></details>`).join('')}</div>`, { cls: 'ideas-sheet' });
    s.addEventListener('toggle', (e) => {
      const d = e.target; if (!(d instanceof HTMLDetailsElement)) return;
      if (d.open) {
        s.querySelectorAll('details[open]').forEach((o) => { if (o !== d) o.open = false; });
        const arr = (I.arrows && I.arrows[d.dataset.k]) || [];
        const parsed = arr.map((a) => ({ c: ({ G: 'g', R: 'r', Y: 'y', B: 'b' })[a[0]] || 'g', from: a.slice(1, 3), to: a.slice(3, 5) })).filter((a) => a.to.length === 2);
        if (!r.exact) { st.sans = st.sans.slice(0, r.at); }
        render(false, parsed);
      }
    }, true);
    s.addEventListener('click', (e) => { if (e.target.closest('[data-go-idea]')) { st.sans = st.sans.slice(0, r.at); closeSheet(); render(true); } });
  }
  v.onclick = async (e) => {
    const t = e.target.closest('[data-a],[data-san],[data-ply]');
    if (!t) return;
    const { fen } = position(); const key = posKey(fen);
    if (t.dataset.san) { play(t.dataset.san, true); return; }
    if (t.dataset.ply) { const i = +t.dataset.ply; st.fwd = st.sans.slice(i + 1).concat(st.fwd); st.sans = st.sans.slice(0, i + 1); render(true); return; }
    const a = t.dataset.a;
    if (a === 'back') { history.length > 1 ? history.back() : go('repertorio'); }
    else if (a === 'flip') board.flip();
    else if (a === 'prev') { if (st.sans.length) { st.fwd.unshift(st.sans.pop()); render(true); } }
    else if (a === 'start') { st.fwd = st.sans.concat(st.fwd); st.sans = []; render(true); }
    else if (a === 'next') {
      if (st.fwd.length) { play(st.fwd.shift(), false); return; }
      const ms = sortedMoves(st.color, key); if (ms.length) play(ms[0].san, false);
    } else if (a === 'end') {
      let guard = 0;
      while (guard++ < 200) {
        if (st.fwd.length) { st.sans.push(st.fwd.shift()); continue; }
        const { fen: f2 } = position(); const ms = sortedMoves(st.color, posKey(f2));
        if (!ms.length) break; st.sans.push(ms[0].san);
      }
      render(true);
    } else if (a === 'backrep') { st.sans = st.sans.slice(0, lastRepIndex()); st.fwd = []; render(true); }
    else if (a === 'ideas') showIdeas();
    else if (a === 'trans') {
      const P = node(st.color, key);
      const s = sheet(`<h3 class="sheet-title">Transposición</h3><p class="sheet-text">A esta posición se llega por ${P.paths.length} caminos de tu repertorio. Es la misma tarjeta de entrenamiento: lo que aprendés en uno vale para todos.</p>
        <div class="list">${P.paths.map((p) => `<button class="row slim" data-path="${esc(p)}"><div class="row-main"><div class="row-sub mono">${esc(lineText(p.split(' ').filter(Boolean)))}</div></div></button>`).join('')}</div>`);
      s.addEventListener('click', (ev) => { const b = ev.target.closest('[data-path]'); if (b) { st.rootFen = START_FEN; st.sans = b.dataset.path.split(' ').filter(Boolean); st.fwd = []; closeSheet(); render(true); } });
    } else if (a === 'fav' || a === 'pend') {
      const n = noteOf(st.color, key) || {};
      await setNote(st.color, key, a === 'fav' ? { fav: !n.fav, sans: [...st.sans], rootFen: st.rootFen } : { pending: !n.pending, sans: [...st.sans], rootFen: st.rootFen });
      toast(a === 'fav' ? (!n.fav ? 'Agregada a favoritas' : 'Quitada de favoritas') : (!n.pending ? 'Marcada para profundizar' : 'Marca quitada'));
      render(false);
    } else if (a === 'note') {
      const n = noteOf(st.color, key) || {};
      const s = sheet(`<h3 class="sheet-title">Nota personal</h3><textarea id="note-txt" rows="5" placeholder="Qué querés recordar de esta posición">${esc(n.text || '')}</textarea>
        <div class="sheet-actions"><button class="btn ghost" data-x="cancel">Cancelar</button><button class="btn primary" data-x="save">Guardar</button></div>`);
      setTimeout(() => s.querySelector('textarea').focus(), 250);
      s.addEventListener('click', async (ev) => {
        const x = ev.target.closest('[data-x]')?.dataset.x; if (!x) return;
        if (x === 'save') { await setNote(st.color, key, { text: s.querySelector('textarea').value.trim(), sans: [...st.sans], rootFen: st.rootFen }); toast('Nota guardada'); }
        closeSheet(); render(false);
      });
    } else if (a === 'train') {
      const lines = linesThrough(st.color, st.sans, st.rootFen);
      if (!lines.length) { toast('No hay líneas de repertorio desde esta posición.'); return; }
      await startSession({ title: 'Memorización desde esta posición', mode: 'A', items: lines.map((l) => ({ t: 'line', color: st.color, rootFen: l.rootFen, sans: l.sans, askFrom: st.sans.length, chapterId: l.chapterId, lineId: l.id })) });
    }
  };
  render(false);
}
