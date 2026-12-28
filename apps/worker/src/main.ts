/**
 * Entrypoint do worker. Console permitido aqui até o logger pino existir
 * (ADR-0004). BullMQ será adicionado em tarefa própria.
 */
import { boot } from './index.js';

console.log(`[worker] ${boot()}`);
