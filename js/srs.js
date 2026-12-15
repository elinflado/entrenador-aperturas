// Repetición espaciada: FSRS-4.5 (Free Spaced Repetition Scheduler, Ye et al., pesos por defecto).
// Modelo de memoria con dos variables por posición: estabilidad S (días hasta que la probabilidad de
// recordar cae al 90%) y dificultad D (1-10). La nota sale de acierto y TIEMPO de respuesta:
//   1 = error, 2 = acierto lento (> tiempo objetivo) o tras una jugada válida fuera de repertorio,
//   3 = acierto normal, 4 = acierto rápido (< mitad del objetivo).
// Las posiciones que te cuestan bajan su estabilidad y vuelven antes; las lentas también.
const W = [0.4872, 1.4003, 3.7145, 13.8206, 5.1618, 1.2298, 0.8975, 0.031, 1.6474, 0.1367, 1.0461, 2.1072, 0.0793, 0.3246, 1.587, 0.2272, 2.8755];
const DECAY = -0.5, FACTOR = 19 / 81, RETENTION = 0.9, MAX_IVL = 365;
const DAY = 86400000;
const clampD = (d) => Math.min(10, Math.max(1, d));
export const retrievability = (elapsedDays, S) => Math.pow(1 + FACTOR * elapsedDays / S, DECAY);
const intervalDays = (S) => Math.min(MAX_IVL, Math.max(1, Math.round(S / FACTOR * (Math.pow(RETENTION, 1 / DECAY) - 1))));
const D0 = (g) => clampD(W[4] - (g - 3) * W[5]);

export function gradeFrom(ok, ms, targetMs, hadValidAlt) {
  if (!ok) return 1;
  if (hadValidAlt || ms > targetMs) return 2;
  if (ms < targetMs / 2) return 4;
  return 3;
}

// card: {id, state:'new'|'learning'|'review', S, D, due, last, reps, lapses}
export function review(card, g, now = Date.now()) {
  const c = { ...card };
  c.reps = (c.reps || 0) + 1;
  if (!c.S || c.state === 'new') {
    c.S = W[g - 1]; c.D = D0(g);
  } else {
    const el = Math.max(0, (now - (c.last || now)) / DAY);
    const R = retrievability(el, c.S);
    c.D = clampD(W[7] * D0(4) + (1 - W[7]) * (c.D - W[6] * (g - 3)));
    if (g === 1) {
      c.S = Math.min(c.S, W[11] * Math.pow(c.D, -W[12]) * (Math.pow(c.S + 1, W[13]) - 1) * Math.exp(W[14] * (1 - R)));
      c.lapses = (c.lapses || 0) + 1;
    } else {
      const hard = g === 2 ? W[15] : 1, easy = g === 4 ? W[16] : 1;
      c.S = c.S * (Math.exp(W[8]) * (11 - c.D) * Math.pow(c.S, -W[9]) * (Math.exp(W[10] * (1 - R)) - 1) * hard * easy + 1);
    }
  }
  c.last = now;
  if (g === 1) { c.state = 'learning'; c.due = now + 10 * 60000; }       // vuelve a los 10 minutos
  else if (c.state !== 'review' && g === 2) { c.state = 'learning'; c.due = now + 6 * 3600000; }
  else { c.state = 'review'; c.due = now + intervalDays(c.S) * DAY; }
  c.lastGrade = g;
  return c;
}
export function dueNow(card, now = Date.now()) { return card && card.state !== 'new' && card.due <= now; }
// Probabilidad actual de recordar (para estadísticas y "dominio")
export function recallNow(card, now = Date.now()) {
  if (!card || !card.S || card.state === 'new') return 0;
  return retrievability(Math.max(0, (now - card.last) / DAY), card.S);
}
