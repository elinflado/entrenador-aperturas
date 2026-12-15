// Progreso: dominio, aciertos, tiempos, evolución, posiciones débiles y lentas, y recomendación.
import { S, mastery, chapterCards, allMineCards, node, kvSet, pathOf } from './store.js';
import { db } from './db.js';
import { $, esc, fig, figText, lineText, fmtSec, median, settings, DAY, today0, START_FEN } from './util.js';
import { recallNow, dueNow } from './srs.js';
import { miniBoard } from './board.js';
import { go } from './main.js';
import { slowCard, pendingCounts } from './views_train.js';

function chapterStats(log) {
  const by = new Map();
  for (const e of log) { if (!e.chapterId || e.card == null) continue; const s = by.get(e.chapterId) || { n: 0, ok: 0, t: [] }; s.n++; if (e.ok) s.ok++; s.t.push(e.ms); by.set(e.chapterId, s); }
  return by;
}
function slowList(n = 8) {
  const out = [];
  for (const x of allMineCards()) {
    const c = S.cards.get(x.id);
    if (c && c.state !== 'new' && slowCard(c) && (c.lastGrade || 0) >= 2) out.push({ x, c, med: median(c.times) });
  }
  return out.sort((a, b) => b.med - a.med).slice(0, n);
}
function weakList(n = 8) {
  const now = Date.now(); const out = [];
  for (const x of allMineCards()) {
    const c = S.cards.get(x.id);
    if (!c || c.state === 'new') continue;
    const r = recallNow(c, now);
    out.push({ x, c, score: (c.lapses || 0) * 0.25 + (1 - r) + (c.D || 5) / 20 });
  }
  return out.sort((a, b) => b.score - a.score).filter((o) => o.score > 0.35).slice(0, n);
}

export function recommendation() {
  const pc = pendingCounts();
  const now = Date.now();
  // por capítulo: tarjetas vencidas, débiles y lentas
  const rows = [];
  for (const ch of S.chapters) {
    const ids = chapterCards(ch); if (!ids.length) continue;
    let due = 0, slow = 0, lapses = 0, seen = 0, dueTomorrow = 0;
    for (const id of ids) {
      const c = S.cards.get(id); if (!c || c.state === 'new') continue;
      seen++; if (dueNow(c, now)) due++; if (c.due <= today0() + 2 * DAY) dueTomorrow++;
      if (slowCard(c)) slow++; lapses += c.lapses || 0;
    }
    rows.push({ ch, ids, due, slow, lapses, seen, dueTomorrow, cov: seen / ids.length, score: dueTomorrow * 1 + slow * 1.5 + lapses * 0.5 + (seen < ids.length ? 0.6 : 0) });
  }
  rows.sort((a, b) => b.score - a.score);
  const top = rows.slice(0, 3).filter((r) => r.score > 0);
  if (!rows.some((r) => r.seen > 0)) return { html: `<p>Todavía no entrenaste. Tocá <b>Modo Uber</b>: la primera sesión te enseña las líneas más jugadas por los masters, con su idea, y después te las pregunta.</p>`, rows };
  if (!top.length) return { html: `<p>Todavía no hay datos. Empezá con <b>Modo Uber · 10 min</b>: arranca con líneas nuevas de lo más jugado.</p>`, rows };
  const why = (r) => {
    const parts = [];
    if (r.dueTomorrow) parts.push((r.dueTomorrow === 1 ? '1 posición vence antes de mañana' : `${r.dueTomorrow} posiciones vencen antes de mañana`));
    if (r.slow) parts.push((r.slow === 1 ? `1 la sabés pero tardás más de ${settings.target} s` : `${r.slow} las sabés pero tardás más de ${settings.target} s`));
    if (r.lapses) parts.push((r.lapses === 1 ? '1 error acumulado' : `${r.lapses} errores acumulados`));
    if (r.cov < 1) parts.push(`viste el ${Math.round(r.cov * 100)}% de las posiciones`);
    return parts.join(' · ');
  };
  return {
    html: top.map((r) => `<button class="rec-row" data-chrec="${r.ch.id}"><b>${esc(figText(r.ch.title))}</b><span>${esc(r.ch.repName)} — ${esc(why(r))}</span></button>`).join('') + (pc.due ? '' : ''),
    rows,
  };
}

export async function renderProgress(v) {
  v.innerHTML = `<header class="bar-title"><h1>Progreso</h1></header><div class="loading">Calculando…</div>`;
  const log = await db.all('log');
  if (document.body.dataset.route !== 'progreso') return; // se cambió de pantalla mientras cargaba
  const now = Date.now();
  const week = log.filter((e) => now - e.t < 7 * DAY && e.card != null);
  const acc7 = week.length ? week.filter((e) => e.ok).length / week.length : null;
  const med7 = median(week.filter((e) => e.ok).map((e) => e.ms));
  const all = allMineCards();
  const seen = all.filter((x) => S.cards.get(x.id) && S.cards.get(x.id).state !== 'new').length;
  const mAll = mastery(all.map((x) => x.id));
  const pc = pendingCounts();
  // evolución semanal (8 semanas)
  const weeks = [];
  for (let i = 7; i >= 0; i--) {
    const end = today0() + DAY - i * 7 * DAY, start = end - 7 * DAY;
    const es = log.filter((e) => e.t >= start && e.t < end && e.card != null);
    weeks.push({ start, n: es.length, acc: es.length ? es.filter((e) => e.ok).length / es.length : null, med: median(es.filter((e) => e.ok).map((e) => e.ms)) });
  }
  // meses (6)
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); d.setMonth(d.getMonth() - i);
    const e2 = new Date(d); e2.setMonth(e2.getMonth() + 1);
    const es = log.filter((e) => e.t >= d.getTime() && e.t < e2.getTime() && e.card != null);
    months.push({ label: d.toLocaleDateString('es-AR', { month: 'short' }), n: es.length, acc: es.length ? es.filter((e) => e.ok).length / es.length : null, med: median(es.filter((e) => e.ok).map((e) => e.ms)) });
  }
  const cs = chapterStats(log);
  const rec = recommendation();
  const slow = slowList(), weak = weakList();
  const maxN = Math.max(1, ...weeks.map((w) => w.n));
  const tgt = settings.target * 1000;
  const posRow = ({ x, c }, extra) => {
    const po = pathOf(x.P), sans = po.sans;
    return `<button class="row" data-pos="${x.color}|${esc(x.P.key)}">${miniBoard(x.P.fen, x.color)}<div class="row-main"><div class="row-sub mono">${esc(lineText(sans, po.rootTurn, Math.max(0, sans.length - 8)))}</div><div class="row-sub">${extra}</div></div></button>`;
  };
  const byColor = (color) => {
    const ids = all.filter((x) => x.color === color).map((x) => x.id);
    const m = mastery(ids);
    return { n: ids.length, ...m };
  };
  const W = byColor('w'), B = byColor('b');
  v.innerHTML = `
  <header class="bar-title"><h1>Progreso</h1></header>
  <section class="kpis">
    <div><b>${Math.round(mAll.m * 100)}%</b><span>dominio</span></div>
    <div><b>${acc7 == null ? '—' : Math.round(acc7 * 100) + '%'}</b><span>aciertos 7 días</span></div>
    <div class="${med7 && med7 > tgt ? 'warn-t' : ''}"><b>${fmtSec(med7)}</b><span>tiempo mediano</span></div>
    <div><b>${pc.due}</b><span>vencidas hoy</span></div>
  </section>
  <section class="group">
    <div class="group-head"><h3>Qué estudiar mañana</h3></div>
    <div class="rec">${rec.html}</div>
  </section>
  <section class="group">
    <div class="group-head"><h3>Cobertura</h3><span class="muted">${seen} de ${all.length} posiciones vistas</span></div>
    <div class="cover"><div><span>Blancas</span><div class="meter"><i style="width:${Math.round((W.cov || 0) * 100)}%"></i></div><b>${Math.round((W.cov || 0) * 100)}%</b></div>
    <div><span>Negras</span><div class="meter"><i style="width:${Math.round((B.cov || 0) * 100)}%"></i></div><b>${Math.round((B.cov || 0) * 100)}%</b></div></div>
  </section>
  <section class="group">
    <div class="group-head"><h3>Evolución semanal</h3><span class="muted">respuestas · tiempo mediano</span></div>
    <div class="weeks">${weeks.map((w) => `<div class="wk"><div class="wk-bar"><i style="height:${Math.round(w.n / maxN * 100)}%" class="${w.med && w.med > tgt ? 'slow' : ''}"></i></div><b>${w.acc == null ? '' : Math.round(w.acc * 100) + '%'}</b><span>${w.med ? fmtSec(w.med) : ''}</span><em>${new Date(w.start).toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric' })}</em></div>`).join('')}</div>
    <table class="tbl months"><tr><th>Mes</th><th>Respuestas</th><th>Aciertos</th><th>Mediana</th></tr>${months.map((m) => `<tr><td>${m.label}</td><td>${m.n}</td><td>${m.acc == null ? '—' : Math.round(m.acc * 100) + '%'}</td><td>${fmtSec(m.med)}</td></tr>`).join('')}</table>
  </section>
  <section class="group">
    <div class="group-head"><h3>Las sabés, pero lento</h3><span class="muted">más de ${settings.target} s</span></div>
    ${slow.length ? slow.map((o) => posRow(o, `Mediana ${fmtSec(o.med)} en ${o.c.times.length} respuestas`)).join('') : `<div class="group-empty">Nada por ahora. Acá aparecen las posiciones correctas pero lentas: son las que en una partida te comen el reloj.</div>`}
  </section>
  <section class="group">
    <div class="group-head"><h3>Más débiles</h3></div>
    ${weak.length ? weak.map((o) => posRow(o, `${o.c.lapses || 0} errores · recuerdo ${Math.round(recallNow(o.c, now) * 100)}%`)).join('') : `<div class="group-empty">Sin posiciones débiles registradas.</div>`}
  </section>
  <section class="group">
    <div class="group-head"><h3>Por apertura</h3></div>
    <table class="tbl"><tr><th>Capítulo</th><th>Dominio</th><th>Aciertos</th><th>Tiempo</th></tr>
    ${S.chapters.filter((c) => c.nMine).map((ch) => { const m = mastery(chapterCards(ch)); const s = cs.get(ch.id); const md = s ? median(s.t) : null; return `<tr data-chrec="${ch.id}"><td><span class="tbl-rep">${esc(ch.repName)}</span>${esc(figText(ch.title))}</td><td>${Math.round(m.m * 100)}%</td><td>${s ? Math.round(s.ok / s.n * 100) + '%' : '—'}</td><td class="${md && md > tgt ? 'warn-t' : ''}">${fmtSec(md)}</td></tr>`; }).join('')}
    </table>
  </section>`;
  v.onclick = (e) => {
    const t = e.target.closest('[data-pos],[data-chrec]'); if (!t) return;
    if (t.dataset.chrec) { const ch = S.chapterById.get(t.dataset.chrec); kvSet('explorer', { color: ch.color, rootFen: ch.root.fen, sans: ch.entry, chapterId: ch.id }).then(() => go('explorar')); return; }
    const [color, ...k] = t.dataset.pos.split('|'); const P = node(color, k.join('|'));
    kvSet('explorer', { color, rootFen: pathOf(P).rootFen, sans: pathOf(P).sans, chapterId: [...P.chapters][0] }).then(() => go('explorar'));
  };
}
