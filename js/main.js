// Arranque, navegación inferior y pantalla de Inicio.
import { S, loadAll, kvSet } from './store.js';
import { persist } from './db.js';
import { $, esc, settings, lineText, toast } from './util.js';
import { miniBoard } from './board.js';
import { renderRepList, renderExplorer } from './views_rep.js';
import { renderTrain, renderSession, startSession, buildUber, pendingCounts } from './views_train.js';
import { renderLibrary, renderSettings } from './views_lib.js';
import { renderProgress, recommendation } from './views_stats.js';
import { Chess } from './xchess.js';

export const VERSION = '1.0.2';
const ICONS = {
  inicio: '<path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z"/>',
  repertorio: '<path d="M6 4h9l3 3v13H6z"/><path d="M9 10h6M9 13.5h6M9 17h4"/>',
  entrenar: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.2"/><circle cx="12" cy="12" r=".9" fill="currentColor"/>',
  biblioteca: '<path d="M5 4v16M9.5 4v16M14 5l4.5 15"/>',
  progreso: '<path d="M4 20h16M7 16v-4M11.5 16V8M16 16v-6"/>',
};
const TABS = [['inicio', 'Inicio'], ['repertorio', 'Repertorio'], ['entrenar', 'Entrenar'], ['biblioteca', 'Biblioteca'], ['progreso', 'Progreso']];
const ROUTES = { inicio: renderHome, repertorio: renderRepList, explorar: renderExplorer, entrenar: renderTrain, sesion: renderSession, biblioteca: renderLibrary, progreso: renderProgress, ajustes: renderSettings };
const TAB_OF = { explorar: 'repertorio', sesion: 'entrenar', ajustes: 'inicio' };

let cleanup = null;
export function go(path) { if (location.hash === '#/' + path) route(); else location.hash = '#/' + path; }
export async function route() {
  const [name, ...rest] = (location.hash.replace(/^#\/?/, '') || 'inicio').split('/');
  const fn = ROUTES[name] || renderHome;
  if (cleanup) { try { cleanup(); } catch (e) {} cleanup = null; }
  const view = $('#view');
  view.scrollTop = 0;
  view.className = 'view v-' + name;
  document.body.dataset.route = name;
  const tab = TAB_OF[name] || name;
  document.querySelectorAll('#tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  cleanup = (await fn(view, rest.map(decodeURIComponent))) || null;
}

function tabbar() {
  const nav = $('#tabbar');
  nav.innerHTML = TABS.map(([k, l]) => `<button data-tab="${k}" aria-label="${l}"><svg viewBox="0 0 24 24">${ICONS[k]}</svg><span>${l}</span></button>`).join('');
  nav.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) go(b.dataset.tab); });
}

// ---------------- Inicio ----------------
async function renderHome(v) {
  const hasContent = S.chapters.length > 0;
  const d = new Date();
  const fecha = d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
  const fechaTxt = fecha.charAt(0).toUpperCase() + fecha.slice(1);
  const pc = pendingCounts();
  const resume = S.kv.session && S.kv.session.idx < S.kv.session.items.length ? S.kv.session : null;
  const ex = S.kv.explorer;
  let cont = '';
  if (ex && S.graph[ex.color]) {
    const c = new Chess(ex.rootFen);
    let last = null;
    try { for (const s of ex.sans) { const m = c.move(s); last = [m.from, m.to]; } } catch (e) {}
    const ch = S.chapterById.get(ex.chapterId);
    cont = `<button class="row resume" data-go="explorar">
      ${miniBoard(c.fen(), ex.color, last)}
      <div class="row-main"><div class="eyebrow">Seguir estudiando</div><div class="row-title">${esc(ch ? ch.title : 'Explorador')}</div>
      <div class="row-sub mono">${esc(lineText(ex.sans, (ex.rootFen || '').split(' ')[1] || 'w', Math.max(0, ex.sans.length - 8))) || 'Posición inicial'}</div></div>
      <svg class="chev" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button>`;
  }
  const rec = hasContent ? recommendation() : null;
  v.innerHTML = `
  <header class="hero">
    <div class="hero-top"><div><div class="eyebrow">${esc(fechaTxt)}</div><h1>Hoy</h1></div>
      <button class="icon-btn" data-go="ajustes" aria-label="Ajustes"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M5.6 18.4l1.6-1.6M16.8 7.2l1.6-1.6"/></svg></button></div>
  </header>
  ${hasContent ? `
  <section class="block">
    <div class="block-head"><h2>Modo Uber</h2><span class="muted">Un toque y empezás</span></div>
    <div class="uber">
      ${[5, 10, 15, 30].map((m) => `<button class="uber-btn ${m === (S.kv.lastUber || 15) ? 'last' : ''}" data-uber="${m}"><b>${m}</b><span>min</span></button>`).join('')}
    </div>
    ${resume ? `<button class="row slim" data-resume="1"><div class="row-main"><div class="row-title">Retomar sesión interrumpida</div><div class="row-sub">${esc(resume.title)} · quedan ${resume.items.length - resume.idx}</div></div><svg class="chev" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button>` : ''}
  </section>
  <section class="block stats-line">
    <div><b>${pc.due}</b><span>para repasar</span></div>
    <div><b>${pc.errors}</b><span>errores recientes</span></div>
    <div><b>${pc.fresh}</b><span>posiciones nuevas</span></div>
  </section>
  ${cont ? `<section class="block">${cont}</section>` : ''}
  ${rec ? `<section class="block"><div class="block-head"><h2>Qué conviene estudiar</h2></div><div class="rec">${rec.html}</div></section>` : ''}
  ` : `
  <section class="empty">
    <div class="empty-mark"><svg viewBox="0 0 24 24"><path d="M6 4h9l3 3v13H6z"/><path d="M9 10h6M9 13.5h6M9 17h4"/></svg></div>
    <h2>Cargá tu material</h2>
    <p>Tu repertorio y tus ejercicios se guardan solo en este teléfono. Importá el paquete privado o cualquier PGN desde Archivos.</p>
    <button class="btn primary wide" data-go="biblioteca">Ir a Biblioteca</button>
  </section>`}
  `;
  v.onclick = async (e) => {
    const t = e.target.closest('[data-go],[data-uber],[data-resume],[data-chrec]');
    if (!t) return;
    if (t.dataset.chrec) { const ch = S.chapterById.get(t.dataset.chrec); if (ch) { await kvSet('explorer', { color: ch.color, rootFen: ch.root.fen, sans: ch.entry, chapterId: ch.id }); go('explorar'); } return; }
    if (t.dataset.go) go(t.dataset.go);
    else if (t.dataset.uber) {
      const s = buildUber(+t.dataset.uber); kvSet('lastUber', +t.dataset.uber);
      if (!s.items.length) { toast('No hay nada para entrenar todavía.'); return; }
      await startSession(s);
    } else if (t.dataset.resume) go('sesion');
  };
}

// ---------------- arranque ----------------
async function boot() {
  tabbar();
  document.documentElement.dataset.theme = 'dark';
  try { await loadAll(); } catch (e) { console.error(e); toast('Error al leer los datos locales: ' + e.message, 5000); }
  persist();
  window.addEventListener('hashchange', route);
  await route();
  $('#splash')?.classList.add('gone');
  setTimeout(() => $('#splash')?.remove(), 500);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').then((reg) => {
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        nw && nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) showUpdate(nw);
        });
      });
      if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting);
    }).catch(() => {});
    // recargar solo cuando una versión NUEVA toma el control (no en la primera instalación)
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloading) { reloading = true; location.reload(); } });
  }
}
function showUpdate(worker) {
  const b = document.createElement('button');
  b.className = 'update-pill'; b.textContent = 'Nueva versión disponible · Actualizar';
  b.onclick = () => worker.postMessage('skipWaiting');
  document.body.appendChild(b);
}
window.__app = { S, go, VERSION };
boot();
