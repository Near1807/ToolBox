// v0.53.2: a witness of Node's pool of threads (libuv: file reads, stat,
// fingerprints, DNS). When all its threads wait on something that does not
// answer (a stuck folder, a sleeping disk), the event loop still turns — logs
// and scheduled tasks go on — but everything that reads a file waits. The
// v0.53.1 black window looked like this. This witness puts it in the log:
// a tiny stat() every 30 s; not back after 5 s = « saturé », with how long.
import { stat } from 'node:fs/promises';
import type { ModuleLogger } from '@hub/sdk/core';

/** A stat() of `dir` slower than this means the pool is full of stuck calls. */
export const POOL_STUCK_MS = 5000;
const EVERY_MS = 30_000;

/**
 * Starts the witness (returns its stop). One probe at a time: while one is
 * stuck, no other is sent (it would only queue behind it).
 */
export function watchPool(dir: string, logger: ModuleLogger, everyMs = EVERY_MS): () => void {
  let pending = false;
  let stopped = false;
  const probe = () => {
    if (pending || stopped) return;
    pending = true;
    const t0 = Date.now();
    let warned = false;
    const alarm = setTimeout(() => {
      warned = true;
      logger.warn(
        `Pool de fichiers de Node saturé : une simple lecture attend depuis ${POOL_STUCK_MS / 1000} s (un dossier ou un disque ne répond pas)`,
      );
    }, POOL_STUCK_MS);
    alarm.unref?.();
    void stat(dir)
      .catch(() => undefined)
      .finally(() => {
        clearTimeout(alarm);
        pending = false;
        if (warned && !stopped)
          logger.info(
            `Pool de fichiers de Node : répond de nouveau après ${Math.round((Date.now() - t0) / 1000)} s`,
          );
      });
  };
  probe();
  const timer = setInterval(probe, everyMs);
  timer.unref?.();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
