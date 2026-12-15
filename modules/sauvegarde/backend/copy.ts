// v0.54.0 (ADR 0076), from the retired Fichiers' copy.ts (ADR 0055): a copy
// that can never leave a wrong file at a good place. One file at a time: read
// in pieces while computing its fingerprint, written under a TEMPORARY name,
// forced onto the disk, READ BACK and compared; only then is it renamed to its
// place — replacing the old copy of a changed file only after this check.
// A piece that does not move for STALL_MS (a file that hangs, a disk that
// sleeps) gives the file up: it is reported, the backup goes on.
import { createHash } from 'node:crypto';
import { mkdir, open, rename, rm, stat, utimes, type FileHandle } from 'node:fs/promises';
import path from 'node:path';

/** Bytes read or written at once. */
const CHUNK = 1024 * 1024;
/** A read or a write that does not answer within this time: the file is given up (60 s). */
export const STALL_MS = 60_000;

/** Cancelled (« Annuler », ToolBox closing). */
export class Cancelled extends Error {
  constructor() {
    super('Annulée');
    this.name = 'Cancelled';
  }
}

/** Why a file was not copied, in Thomas's words (reported, never forced). */
export class Skip extends Error {
  constructor(
    message: string,
    /** The disk's side failed (write, rename): the caller checks the disk is still there. */
    readonly onDisk = false,
  ) {
    super(message);
    this.name = 'Skip';
  }
}

export interface CopyOptions {
  signal?: AbortSignal;
  /** Bytes copied since the last call. */
  onBytes?: (bytes: number) => void;
  /** Tests: a shorter wait before giving a file up. */
  stallMs?: number;
  /** Tests: a hook before each piece is read (to simulate a file that hangs). */
  beforeRead?: (file: string) => Promise<void> | void;
}

const code = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code ?? '';

/** What a source file's error means for Thomas. */
export function sourceProblem(error: unknown): string {
  switch (code(error)) {
    case 'EBUSY':
    case 'EPERM':
    case 'EACCES':
      return 'Verrouillé ou accès refusé (ouvert dans un autre programme ?) : non copié';
    case 'ENOENT':
      return 'Disparu du PC depuis la vérification : non copié';
    case 'EIO':
      return 'Illisible (erreur du disque du PC) : non copié';
    default:
      return `Illisible : ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** What a disk-side error means for Thomas. */
export function diskProblem(error: unknown): string {
  switch (code(error)) {
    case 'ENOSPC':
      return 'Plus de place sur le disque : non copié';
    case 'EFBIG':
      return 'Fichier trop gros pour ce disque (format FAT32 : 4 Go au plus) : non copié';
    case 'ENAMETOOLONG':
      return 'Chemin trop long pour ce disque : non copié';
    case 'EBUSY':
    case 'EPERM':
    case 'EACCES':
      return 'Copie sur le disque verrouillée ou refusée (ancienne copie ouverte ?) : non remplacée';
    default:
      return `Écriture sur le disque impossible : ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** A filesystem call that must answer within `ms`, else the file is given up. */
async function timely<T>(call: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      call,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Skip(`${what} n’avance plus depuis ${Math.round(ms / 1000)} s : sauté`, false),
            ),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const check = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new Cancelled();
};

/** Closes a handle without waiting for a call that hangs. */
const closeLater = (fh: FileHandle | null) => {
  if (fh) void fh.close().catch(() => undefined);
};

/** sha256 of a file, read in pieces, cancellable, given up when it hangs. */
async function hashOf(file: string, options: CopyOptions): Promise<string> {
  const ms = options.stallMs ?? STALL_MS;
  const hash = createHash('sha256');
  const fh = await timely(open(file, 'r'), ms, 'La relecture');
  try {
    const buf = Buffer.allocUnsafe(CHUNK);
    for (;;) {
      check(options.signal);
      const { bytesRead } = await timely(fh.read(buf, 0, CHUNK, null), ms, 'La relecture');
      if (!bytesRead) break;
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    closeLater(fh);
  }
  return hash.digest('hex');
}

/**
 * Copies `source` to `target` on the disk, through `temp` (a free name in the
 * disk's temporary folder). Returns the fingerprint and size of what was put
 * in place. Throws Skip (reported, the backup goes on) or Cancelled; on any
 * failure the temporary file is removed and `target` is left as it was.
 */
export async function copyFile(
  source: string,
  temp: string,
  target: string,
  options: CopyOptions = {},
): Promise<{ sha256: string; size: number; mtimeMs: number }> {
  const ms = options.stallMs ?? STALL_MS;
  const hash = createHash('sha256');
  let size = 0;
  let input: FileHandle | null = null;
  let output: FileHandle | null = null;
  try {
    check(options.signal);
    let before;
    try {
      before = await timely(stat(source), ms, 'Le fichier');
      input = await timely(open(source, 'r'), ms, 'Le fichier');
    } catch (error) {
      if (error instanceof Skip) throw error;
      throw new Skip(sourceProblem(error));
    }
    try {
      output = await timely(open(temp, 'wx'), ms, 'Le disque');
    } catch (error) {
      if (error instanceof Skip) throw new Skip(error.message, true);
      throw new Skip(diskProblem(error), true);
    }
    const buf = Buffer.allocUnsafe(CHUNK);
    for (;;) {
      check(options.signal);
      let bytesRead: number;
      try {
        const fh = input;
        ({ bytesRead } = await timely(
          (async () => {
            await options.beforeRead?.(source);
            return fh.read(buf, 0, CHUNK, null);
          })(),
          ms,
          'Le fichier',
        ));
      } catch (error) {
        if (error instanceof Skip) throw error;
        throw new Skip(sourceProblem(error));
      }
      if (!bytesRead) break;
      const piece = buf.subarray(0, bytesRead);
      hash.update(piece);
      try {
        let written = 0;
        while (written < bytesRead)
          written += (
            await timely(output.write(piece, written, bytesRead - written), ms, 'Le disque')
          ).bytesWritten;
      } catch (error) {
        if (error instanceof Skip) throw new Skip(error.message, true);
        throw new Skip(diskProblem(error), true);
      }
      size += bytesRead;
      options.onBytes?.(bytesRead);
    }
    try {
      // On the medium before it is read back (a power cut cannot leave half of it in place).
      await timely(output.sync(), ms, 'Le disque');
      await timely(output.close(), ms, 'Le disque');
      output = null;
    } catch (error) {
      if (error instanceof Skip) throw new Skip(error.message, true);
      throw new Skip(diskProblem(error), true);
    }
    await timely(input.close(), ms, 'Le fichier');
    input = null;
    // Changed while it was read: what was read may be half old, half new.
    const after = await timely(stat(source), ms, 'Le fichier').catch(() => null);
    if (!after || after.size !== before.size || after.mtimeMs !== before.mtimeMs)
      throw new Skip('Modifié pendant la copie : non copié (relance la sauvegarde)');
    const sha256 = hash.digest('hex');
    let again: string;
    try {
      again = await hashOf(temp, options);
    } catch (error) {
      if (error instanceof Skip || error instanceof Cancelled) throw error;
      throw new Skip(diskProblem(error), true);
    }
    if (again !== sha256)
      throw new Skip('Copie relue différente du fichier : rien n’est mis en place', true);
    try {
      // The date of the PC's file, so that the Explorer shows the real one.
      await timely(utimes(temp, before.atime, before.mtime), ms, 'Le disque');
      await timely(mkdir(path.dirname(target), { recursive: true }), ms, 'Le disque');
      // Only now: the old copy of a changed file is replaced by the checked one.
      await timely(rename(temp, target), ms, 'Le disque');
    } catch (error) {
      if (error instanceof Skip) throw new Skip(error.message, true);
      throw new Skip(diskProblem(error), true);
    }
    return { sha256, size, mtimeMs: before.mtimeMs };
  } catch (error) {
    closeLater(input);
    closeLater(output);
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}
