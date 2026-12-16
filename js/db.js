// Persistencia local (IndexedDB). Todo lo privado vive acá, en el teléfono.
const NAME = 'entrenador-ajedrez';
const VERSION = 1;
const STORES = {
  kv: null,              // ajustes, estado de la última sesión, etc.
  reps: 'id',            // repertorios / colecciones importadas (PGN crudo + metadatos)
  content: 'id',         // contenido extra del paquete: ideas, precálculo, ejercicios, preguntas
  cards: 'id',           // estado de repetición espaciada por posición
  log: 'id',             // registro de respuestas (estadísticas)
  notes: 'id',           // favoritos, pendientes y notas personales por posición
};
let dbp = null;
export function openDB() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(NAME, VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const [s, kp] of Object.entries(STORES)) {
        if (!db.objectStoreNames.contains(s)) {
          const os = kp ? db.createObjectStore(s, { keyPath: kp, autoIncrement: s === 'log' }) : db.createObjectStore(s);
          if (s === 'log') os.createIndex('t', 't');
        }
      }
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
function tx(store, mode, fn) {
  return openDB().then((db) => new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const os = t.objectStore(store);
    let out;
    Promise.resolve(fn(os)).then((v) => { out = v; });
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  }));
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
// Varias tablas en UNA transacción: o se graba todo, o no se graba nada (si algo falla, IndexedDB deshace).
function atomic(stores, fn) {
  return openDB().then((db) => new Promise((res, rej) => {
    const t = db.transaction(stores, 'readwrite');
    const os = (s) => t.objectStore(s);
    try { fn(os); } catch (e) { try { t.abort(); } catch (e2) {} rej(e); return; }
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error || new Error('error de escritura'));
    t.onabort = () => rej(t.error || new Error('escritura cancelada'));
  }));
}
// Revisa que una copia tenga la forma esperada antes de tocar nada.
export function checkDump(data) {
  if (!data || typeof data !== 'object') throw new Error('La copia está vacía o dañada.');
  const known = Object.keys(STORES).filter((s) => s in data);
  if (!known.length) throw new Error('La copia no tiene datos de esta app.');
  for (const s of known) {
    if (s === 'kv') { if (!data.kv || typeof data.kv !== 'object' || Array.isArray(data.kv)) throw new Error('Copia dañada (ajustes).'); continue; }
    if (!Array.isArray(data[s])) throw new Error(`Copia dañada (${s}).`);
    if (s !== 'log' && data[s].some((x) => !x || typeof x !== 'object' || x.id == null)) throw new Error(`Copia dañada (${s} sin identificador).`);
  }
  return known;
}

export const db = {
  get: (s, k) => tx(s, 'readonly', (os) => req(os.get(k))),
  all: (s) => tx(s, 'readonly', (os) => req(os.getAll())),
  put: (s, v, k) => tx(s, 'readwrite', (os) => req(k !== undefined ? os.put(v, k) : os.put(v))),
  putMany: (s, arr) => tx(s, 'readwrite', (os) => { arr.forEach((v) => os.put(v)); }),
  del: (s, k) => tx(s, 'readwrite', (os) => req(os.delete(k))),
  clear: (s) => tx(s, 'readwrite', (os) => req(os.clear())),
  keys: (s) => tx(s, 'readonly', (os) => req(os.getAllKeys())),
  async dumpAll() {
    const out = {};
    for (const s of Object.keys(STORES)) {
      if (s === 'kv') {
        const keys = await db.keys('kv'); out.kv = {};
        for (const k of keys) out.kv[k] = await db.get('kv', k);
      } else out[s] = await db.all(s);
    }
    return out;
  },
  async restoreAll(data) {
    const stores = checkDump(data);
    await atomic(stores, (os) => {
      for (const s of stores) {
        os(s).clear();
        if (s === 'kv') { for (const [k, v] of Object.entries(data.kv)) os('kv').put(v, k); }
        else for (const v of data[s]) os(s).put(v);
      }
    });
  },
  async wipe() { await atomic(Object.keys(STORES), (os) => { for (const s of Object.keys(STORES)) os(s).clear(); }); },
  atomic,
};
export async function persist() {
  try { if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch (e) {}
  return false;
}
