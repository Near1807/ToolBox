// v0.52.0 (moved from library.ts, ADR 0069): the helpers of a
// real folder of the PC that the scan and the backup share — a relative path
// with « / », a file's fingerprint, a rename that waits for Windows a moment.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { rename } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

/** A relative path, always with « / » (the same on Windows and elsewhere). */
export const toRel = (p: string) => p.split(path.sep).join('/');

/** sha256 of a file, read as a stream (any size). */
export async function hashFile(file: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

/**
 * A file or folder renamed or moved. On Windows a folder whose file is open
 * for a moment (an antivirus, the indexer) refuses (EPERM / EBUSY / EACCES):
 * tried again for up to 3 s before failing.
 */
export async function renameHeld(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (attempt >= 30 || !['EPERM', 'EBUSY', 'EACCES'].includes(code)) throw error;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}
