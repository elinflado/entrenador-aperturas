// Biblioteca (importar PGN y paquete privado, copias de seguridad, gestionar repertorios) y Ajustes.
import { S, importPGN, importPack, checkPack, loadAll, build, kvSet } from './store.js';
import { db, checkDump } from './db.js';
import { $, $$, esc, sheet, closeSheet, confirmSheet, toast, download, saveFile, settings, saveSetting } from './util.js';
import { go, VERSION } from './main.js';

// Lee un archivo de texto. ChessBase y otros programas de Windows suelen exportar PGN en Windows-1252 (no UTF-8):
// si el archivo no es UTF-8 válido, se lee como Windows-1252 para no romper tildes y eñes.
export function decodeText(buf) {
  let b = new Uint8Array(buf);
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); }
  catch (e) { return new TextDecoder('windows-1252').decode(b); }
}
function readFile(f) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(decodeText(r.result)); r.onerror = () => rej(r.error); r.readAsArrayBuffer(f); }); }
function busy(msg) {
  let b = document.getElementById('busy');
  if (!msg) { b && b.remove(); return; }
  if (!b) { b = document.createElement('div'); b.id = 'busy'; b.innerHTML = '<div class="spinner"></div><p></p>'; document.body.appendChild(b); }
  b.querySelector('p').textContent = msg;
}

export function renderLibrary(v) {
  const reps = S.reps;
  const kindLabel = (r) => r.kind === 'games' ? 'Partidas' : r.color === 'w' ? 'Repertorio · blancas' : 'Repertorio · negras';
  const pack = S.kv.pack;
  v.innerHTML = `
  <header class="bar-title"><h1>Biblioteca</h1></header>
  <section class="group">
    <div class="import-grid">
      <label class="tile"><input type="file" id="f-pgn" accept=".pgn,.txt,application/x-chess-pgn,text/plain" multiple hidden>
        <svg viewBox="0 0 24 24"><path d="M12 15V4M8 8l4-4 4 4M5 15v4h14v-4"/></svg><b>Importar PGN</b><span>Desde Archivos, ChessBase o Lichess</span></label>
      <label class="tile"><input type="file" id="f-pack" accept=".json,application/json" hidden>
        <svg viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg><b>Paquete privado</b><span>${pack ? 'Cargado · ' + esc(pack.date || '') : 'Tu material de estudio'}</span></label>
    </div>
  </section>
  <section class="group">
    <div class="group-head"><h3>Tu material</h3><span class="muted">${reps.length}</span></div>
    ${reps.length ? reps.map((r) => `
      <div class="row rep-row ${r.enabled ? '' : 'disabled'}">
        <div class="row-main"><div class="eyebrow">${kindLabel(r)}${r.source === 'paquete' ? ' · paquete' : ''}</div><div class="row-title">${esc(r.name)}</div>
        <div class="row-sub">${r.nGames} ${r.kind === 'games' ? (r.nGames === 1 ? 'partida' : 'partidas') : (r.nGames === 1 ? 'capítulo' : 'capítulos')}${r.errors && r.errors.length ? ` · <span class="warn-t">${r.errors.length} ${r.errors.length === 1 ? 'aviso' : 'avisos'}</span>` : ''} · ${new Date(r.updated).toLocaleDateString('es-AR')}</div></div>
        ${r.kind === 'rep' ? `<label class="switch"><input type="checkbox" data-en="${r.id}" ${r.enabled ? 'checked' : ''}><i></i></label>` : ''}
        <button class="icon-btn" data-menu="${r.id}" aria-label="Opciones"><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></svg></button>
      </div>`).join('') : `<div class="group-empty">Todavía no importaste nada. El paquete privado trae tus repertorios, ideas, ejercicios y partidas modelo.</div>`}
  </section>
  <section class="group">
    <div class="group-head"><h3>Copia de seguridad</h3></div>
    <button class="row" data-a="backup"><div class="row-main"><div class="row-title">Exportar todo</div><div class="row-sub">Repertorios, estadísticas, notas y ajustes en un archivo</div></div><svg class="chev" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button>
    <label class="row"><input type="file" id="f-restore" accept=".json,application/json" hidden><div class="row-main"><div class="row-title">Restaurar una copia</div><div class="row-sub">Reemplaza los datos de este teléfono</div></div><svg class="chev" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></label>
    <button class="row" data-a="settings"><div class="row-main"><div class="row-title">Ajustes</div><div class="row-sub">Notación, tablero, tiempo objetivo</div></div><svg class="chev" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button>
  </section>`;

  $('#f-pgn', v).addEventListener('change', async (e) => {
    const files = [...e.target.files]; e.target.value = '';
    for (const f of files) await importFlow(f);
    go('biblioteca');
  });
  $('#f-pack', v).addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      busy('Leyendo el paquete…');
      let pack;
      try { pack = JSON.parse(await readFile(f)); } catch (e2) { throw new Error('el archivo no es un paquete válido (¿se descargó completo?)'); }
      const info = checkPack(pack);
      const cur = S.kv.pack;
      busy(null);
      if (cur && cur.date && info.date && info.date < cur.date && !(await confirmSheet('Paquete más viejo', `Este paquete es del ${info.date} y el que tenés cargado es del ${cur.date}. ¿Lo cargás igual?`, 'Cargar igual'))) return;
      busy('Leyendo el paquete…');
      const r = await importPack(pack, (m) => busy(m));
      busy('Armando el repertorio…');
      await loadAll();
      busy(null); toast(`Paquete importado: ${r.n} archivos${r.removed.length ? `, ${r.removed.length} viejos quitados` : ''}. Tus estadísticas y notas se mantienen.`, 4000);
      go('biblioteca');
    } catch (err) { busy(null); toast('No se pudo importar: ' + err.message, 4000); }
  });
  $('#f-restore', v).addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      let data;
      try { data = JSON.parse(await readFile(f)); } catch (e2) { throw new Error('el archivo está dañado o incompleto.'); }
      if (!data || data.format !== 'entrenador-copia') throw new Error('No es una copia de seguridad de esta app.');
      checkDump(data.db);
      if (!(await confirmSheet('Restaurar copia', `Se reemplazan todos los datos de este teléfono por la copia del ${new Date(data.date).toLocaleString('es-AR')}.`, 'Restaurar', true))) return;
      busy('Restaurando…'); await db.restoreAll(data.db); await loadAll(); busy(null); toast('Copia restaurada'); go('inicio');
    } catch (err) { busy(null); toast('No se pudo restaurar: ' + err.message, 4000); }
  });
  v.onclick = async (e) => {
    const t = e.target.closest('[data-a],[data-menu],[data-en]');
    if (!t) return;
    if (t.dataset.en) {
      const r = S.reps.find((x) => x.id === t.dataset.en); r.enabled = t.checked; await db.put('reps', r); build(); toast(r.enabled ? 'Activado' : 'Desactivado: no aparece en el explorador ni en el entrenamiento');
      t.closest('.rep-row').classList.toggle('disabled', !r.enabled); return;
    }
    if (t.dataset.a === 'backup') {
      busy('Preparando la copia…');
      const dump = await db.dumpAll(); busy(null);
      const d = new Date();
      saveFile(`entrenador-copia-${d.toISOString().slice(0, 10)}.json`, JSON.stringify({ format: 'entrenador-copia', version: VERSION, date: d.toISOString(), db: dump }), 'application/json', 'Copia de seguridad lista');
      await kvSet('lastBackup', Date.now());
      return;
    }
    if (t.dataset.a === 'settings') { go('ajustes'); return; }
    if (t.dataset.menu) repMenu(S.reps.find((x) => x.id === t.dataset.menu));
  };
}

async function importFlow(file, existing) {
  const text = await readFile(file);
  const base = file.name.replace(/\.(pgn|txt)$/i, '').replace(/[_-]+/g, ' ');
  const same = existing || S.reps.find((r) => r.name.toLowerCase() === base.toLowerCase());
  const guess = /negr|black|najdorf|india de rey|siciliana|nimzo|eslava|francesa|caro|defensa/i.test(base) && !/blanc|white|anti/i.test(base) ? 'b' : 'w';
  return new Promise((res) => {
    const s = sheet(`<h3 class="sheet-title">Importar «${esc(file.name)}»</h3>
      <label class="field"><span>Nombre</span><input id="imp-name" value="${esc(same ? same.name : base)}"></label>
      <div class="field"><span>Tipo</span><div class="seg" id="imp-kind">
        <button data-k="w" class="${(same ? same.color === 'w' && same.kind === 'rep' : guess === 'w') ? 'on' : ''}">Blancas</button>
        <button data-k="b" class="${(same ? same.color === 'b' && same.kind === 'rep' : guess === 'b') ? 'on' : ''}">Negras</button>
        <button data-k="games" class="${same && same.kind === 'games' ? 'on' : ''}">Partidas</button></div></div>
      <p class="sheet-text">Repertorio: cada partida del PGN es un capítulo y las variantes se exploran y entrenan. Partidas: para «adiviná la jugada».</p>
      ${same ? `<label class="check"><input type="checkbox" id="imp-upd" checked> Actualizar «${esc(same.name)}» (las estadísticas de las posiciones que no cambian se mantienen)</label>` : ''}
      <div class="sheet-actions"><button class="btn ghost" data-x="no">Cancelar</button><button class="btn primary" data-x="ok">Importar</button></div>`);
    s.addEventListener('click', async (e) => {
      const k = e.target.closest('[data-k]');
      if (k) { $$('#imp-kind button', s).forEach((b) => b.classList.toggle('on', b === k)); return; }
      const x = e.target.closest('[data-x]')?.dataset.x; if (!x) return;
      if (x === 'no') { closeSheet(); return res(false); }
      const kind = $('#imp-kind .on', s)?.dataset.k || 'w';
      const name = $('#imp-name', s).value.trim() || base;
      const upd = same && $('#imp-upd', s)?.checked;
      closeSheet();
      try {
        busy('Leyendo el PGN…');
        await new Promise((r) => setTimeout(r, 30));
        const rec = await importPGN(text, { id: upd ? same.id : undefined, name, color: kind === 'games' ? null : kind, kind: kind === 'games' ? 'games' : 'rep' }, (n) => busy(`Leyendo el PGN… ${n} jugadas`));
        await loadAll(); busy(null);
        toast(`${rec.nGames} ${kind === 'games' ? (rec.nGames === 1 ? 'partida importada' : 'partidas importadas') : (rec.nGames === 1 ? 'capítulo importado' : 'capítulos importados')}${rec.errors.length ? ` · ${rec.errors.length} avisos` : ''}`, 3200);
        res(true);
      } catch (err) { busy(null); toast('Error: ' + err.message, 4000); res(false); }
    });
  });
}

function repMenu(r) {
  const s = sheet(`<h3 class="sheet-title">${esc(r.name)}</h3>
    <div class="list">
      <button class="row slim" data-m="rename"><div class="row-main"><div class="row-title">Renombrar</div></div></button>
      ${r.kind === 'rep' ? `<button class="row slim" data-m="color"><div class="row-main"><div class="row-title">Cambiar a ${r.color === 'w' ? 'negras' : 'blancas'}</div></div></button>` : ''}
      <label class="row slim"><input type="file" id="f-upd" accept=".pgn,.txt" hidden><div class="row-main"><div class="row-title">Actualizar con un PGN nuevo</div><div class="row-sub">Mantiene las estadísticas de lo que no cambió</div></div></label>
      <button class="row slim" data-m="export"><div class="row-main"><div class="row-title">Exportar PGN</div></div></button>
      ${r.errors && r.errors.length ? `<button class="row slim" data-m="errors"><div class="row-main"><div class="row-title">Ver avisos de lectura (${r.errors.length})</div></div></button>` : ''}
      <button class="row slim danger-t" data-m="delete"><div class="row-main"><div class="row-title">Eliminar</div></div></button>
    </div>`);
  s.querySelector('#f-upd').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return; closeSheet();
    await importFlow(f, r); go('biblioteca');
  });
  s.addEventListener('click', async (e) => {
    const m = e.target.closest('[data-m]')?.dataset.m; if (!m) return;
    if (m === 'rename') {
      closeSheet();
      const s2 = sheet(`<h3 class="sheet-title">Renombrar</h3><label class="field"><input id="rn" value="${esc(r.name)}"></label><div class="sheet-actions"><button class="btn ghost" data-x="no">Cancelar</button><button class="btn primary" data-x="ok">Guardar</button></div>`);
      s2.addEventListener('click', async (ev) => { const x = ev.target.closest('[data-x]')?.dataset.x; if (!x) return; if (x === 'ok') { r.name = $('#rn', s2).value.trim() || r.name; r.renamed = true; await db.put('reps', r); await loadAll(); } closeSheet(); go('biblioteca'); });
    } else if (m === 'color') { r.color = r.color === 'w' ? 'b' : 'w'; await db.put('reps', r); await loadAll(); closeSheet(); go('biblioteca'); }
    else if (m === 'export') { closeSheet(); setTimeout(() => saveFile(r.name.replace(/[^\w\- áéíóúñ]/gi, '') + '.pgn', r.pgn, 'application/x-chess-pgn', 'PGN listo'), 350); }
    else if (m === 'errors') { closeSheet(); sheet(`<h3 class="sheet-title">Avisos de lectura</h3><p class="sheet-text">Las jugadas ilegales o nulas cortan esa variante; el resto se importó.</p><div class="mono small">${r.errors.slice(0, 80).map(esc).join('<br>')}</div>`); }
    else if (m === 'delete') {
      closeSheet();
      if (await confirmSheet('Eliminar', `Se borra «${r.name}» de este teléfono. Las estadísticas de sus posiciones quedan guardadas por si lo volvés a importar.`, 'Eliminar', true)) {
        await db.del('reps', r.id); await loadAll(); toast('Eliminado'); go('biblioteca');
      }
    }
  });
}

// ---------------- Ajustes ----------------
export async function renderSettings(v) {
  let est = null;
  try { est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null; } catch (e) {}
  let persisted = null;
  try { persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : null; } catch (e) {}
  if (document.body.dataset.route !== 'ajustes') return; // el usuario ya se fue a otra pantalla
  const opt = (k, val, label) => `<button data-set="${k}" data-val="${val}" class="${String(settings[k]) === String(val) ? 'on' : ''}">${label}</button>`;
  v.innerHTML = `
  <header class="ex-top"><button class="icon-btn" data-a="back" aria-label="Volver"><svg viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></svg></button><div class="ex-title"><div class="ex-name">Ajustes</div></div><span></span></header>
  <section class="group">
    <div class="field"><span>Notación</span><div class="seg">${opt('lang', 'es', 'Española (C, A, T, D, R)')}${opt('lang', 'en', 'Inglesa (N, B, R, Q, K)')}</div></div>
    <div class="field"><span>Tablero</span><div class="themes">${['grafito', 'arena', 'verde', 'nogal'].map((t) => `<button data-set="theme" data-val="${t}" class="theme-sw theme-${t} ${settings.theme === t ? 'on' : ''}"><i></i><i></i><span>${t[0].toUpperCase() + t.slice(1)}</span></button>`).join('')}</div></div>
    <div class="field"><span>Tiempo objetivo por jugada de repertorio</span><div class="seg">${[5, 8, 10, 15].map((s) => opt('target', s, s + ' s')).join('')}</div>
      <p class="hint">Una respuesta correcta pero más lenta que esto cuenta como «difícil» y vuelve antes. Es el entrenamiento contra el apuro de tiempo.</p></div>
    <div class="field row-inline"><span>Coordenadas en el tablero</span><label class="switch"><input type="checkbox" data-tog="coords" ${settings.coords ? 'checked' : ''}><i></i></label></div>
    <div class="field row-inline"><span>Sonido de las jugadas</span><label class="switch"><input type="checkbox" data-tog="sound" ${settings.sound ? 'checked' : ''}><i></i></label></div>
  </section>
  <section class="group">
    <div class="group-head"><h3>Datos</h3></div>
    <p class="hint">Todo se guarda en este teléfono (IndexedDB)${est ? ` · ${(est.usage / 1048576).toFixed(1).replace('.', ',')} MB usados` : ''}${persisted === true ? ' · almacenamiento protegido' : ''}. Nada se sube a internet. Exportá una copia de vez en cuando desde Biblioteca${S.kv.lastBackup ? ` (última: ${new Date(S.kv.lastBackup).toLocaleDateString('es-AR')})` : ''}.</p>
    <button class="btn danger wide" data-a="wipe">Borrar todos los datos de este teléfono</button>
  </section>
  <section class="group about">
    <div class="group-head"><h3>Acerca de</h3></div>
    <p class="hint">Versión ${VERSION}. Repetición espaciada FSRS-4.5. Piezas «cburnett» de Colin M. L. Burnett (GPLv2+), las mismas de Lichess. Lógica de ajedrez: chess.js (BSD-2).</p>
  </section>`;
  v.onclick = async (e) => {
    const t = e.target.closest('[data-set],[data-a],[data-tog]');
    if (!t) return;
    if (t.dataset.tog) { saveSetting(t.dataset.tog, t.checked); return; }
    if (t.dataset.set) {
      const k = t.dataset.set; let val = t.dataset.val; if (k === 'target') val = +val;
      saveSetting(k, val); renderSettings(v); return;
    }
    if (t.dataset.a === 'back') { history.length > 1 ? history.back() : go('inicio'); }
    if (t.dataset.a === 'wipe') {
      if (await confirmSheet('Borrar todo', 'Se eliminan repertorios, estadísticas, notas y ajustes de este teléfono. No se puede deshacer: exportá una copia antes si la querés.', 'Borrar todo', true)) {
        await db.wipe();
        await loadAll(); toast('Datos borrados'); go('inicio');
      }
    }
  };
}
