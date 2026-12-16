// Métricas de aprendizaje a partir del registro de respuestas (función pura: se puede verificar aparte).
// Ninguna métrica se muestra si hay menos de MIN_N datos: "sin datos" no es "mal rendimiento".
export const MIN_N = 5;
const DAYMS = 86400000;
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const rate = (ok, n) => (n >= MIN_N ? ok / n : null);
const dayOf = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

// log: [{t, card, ok, ms, tgt?, tipo?, kind?, mode, chapterId?}] · opts: {targetMs, now, chapterOf(id)->{repName}, tagOf(cardId)->string}
export function computeMetrics(log, opts = {}) {
  const now = opts.now || Date.now();
  const targetMs = opts.targetMs || 8000;
  const L = [...log].sort((a, b) => a.t - b.t);
  const rep = L.filter((e) => e.card != null && (e.kind == null || e.kind === 'rep' || e.kind === 'pos'));
  // 1) Retención a ~7 y ~21 días: respuestas a una posición cuya respuesta anterior fue hace 5-9 / 16-26 días.
  const lastByCard = new Map();
  const ret = { d7: { n: 0, ok: 0 }, d21: { n: 0, ok: 0 } };
  for (const e of rep) {
    const prev = lastByCard.get(e.card);
    if (prev != null) {
      const gap = (e.t - prev) / DAYMS;
      if (gap >= 5 && gap <= 9) { ret.d7.n++; if (e.ok) ret.d7.ok++; }
      else if (gap >= 16 && gap <= 26) { ret.d21.n++; if (e.ok) ret.d21.ok++; }
    }
    lastByCard.set(e.card, e.t);
  }
  // 2) Acierto al primer intento: la primera respuesta del día a cada posición (sin contar los reintentos).
  const firstOfDay = new Set(); let ft = { n: 0, ok: 0 };
  for (const e of rep) { const k = e.card + '|' + dayOf(e.t); if (firstOfDay.has(k)) continue; firstOfDay.add(k); ft.n++; if (e.ok) ft.ok++; }
  // 3) Correctas pero lentas (sobre las correctas, con el objetivo que tenía cada respuesta).
  const okRep = rep.filter((e) => e.ok);
  const slowN = okRep.filter((e) => e.ms > (e.tgt || targetMs)).length;
  // 4) Tiempo hasta decidir en una posición nueva (desviaciones, momentos críticos, ejercicios).
  const nuevas = L.filter((e) => ['dev', 'crit', 'ex'].includes(e.kind) && e.ms > 0);
  // 5) Comprensión: preguntas de planes y respuestas a desviaciones.
  const comp = L.filter((e) => e.kind === 'mcq' || e.kind === 'dev');
  const devs = L.filter((e) => e.kind === 'dev');
  // 6) Errores recurrentes por apertura, estructura y tipo (últimos 30 días).
  const since = now - 30 * DAYMS;
  const errs = L.filter((e) => e.t >= since && e.tipo);
  const count = (arr, f) => { const m = new Map(); for (const e of arr) { const k = f(e); if (!k) continue; m.set(k, (m.get(k) || 0) + 1); } return [...m.entries()].sort((a, b) => b[1] - a[1]); };
  const byTipo = count(errs, (e) => e.tipo);
  const byRep = count(errs, (e) => (opts.chapterOf && e.chapterId ? (opts.chapterOf(e.chapterId) || {}).repName : null));
  const byTag = count(errs, (e) => (opts.tagOf && e.card ? opts.tagOf(e.card) : null));
  // posiciones con 2+ errores en 30 días = error recurrente
  const recurrent = count(errs.filter((e) => e.card && e.tipo !== 'tiempo'), (e) => e.card).filter(([, n]) => n >= 2);
  // días activos en los últimos 30
  const activeDays = new Set(L.filter((e) => e.t >= since).map((e) => dayOf(e.t))).size;
  return {
    n: L.length, activeDays,
    ret7: { ...ret.d7, rate: rate(ret.d7.ok, ret.d7.n) }, ret21: { ...ret.d21, rate: rate(ret.d21.ok, ret.d21.n) },
    firstTry: { ...ft, rate: rate(ft.ok, ft.n) },
    slow: { n: okRep.length, slow: slowN, rate: rate(slowN, okRep.length) },
    newDecision: { n: nuevas.length, med: nuevas.length >= MIN_N ? med(nuevas.map((e) => e.ms)) : null },
    comprehension: { n: comp.length, ok: comp.filter((e) => e.ok).length, rate: rate(comp.filter((e) => e.ok).length, comp.length) },
    deviations: { n: devs.length, ok: devs.filter((e) => e.ok).length, rate: rate(devs.filter((e) => e.ok).length, devs.length) },
    errors: { n: errs.length, byTipo, byRep, byTag, recurrent },
  };
}
