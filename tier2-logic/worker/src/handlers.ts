/**
 * Job handler modules. Each module calls `registerHandler(queue, fn)` when imported. Both entries import
 * this file: `migrate.ts` so it can create every queue as the owner role, `worker.ts` so it can consume them.
 * Add one import line per handler module (JOB-03 onward).
 */
import './jobs/excel';
import './jobs/solver';
import './jobs/ai';
import './jobs/generate';
import './jobs/ask';
import './jobs/inventory';
import './warm/register';

export {};
