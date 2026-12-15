// chess.js con tolerancia: acepta posiciones de estudio sin reyes (estructuras de peones)
import { Chess as Base } from './chess.js';
export * from './chess.js';
export class Chess extends Base {
  load(fen, opts = {}) {
    try { return super.load(fen, opts); }
    catch (e) { if (opts.skipValidation) throw e; return super.load(fen, { ...opts, skipValidation: true }); }
  }
}
