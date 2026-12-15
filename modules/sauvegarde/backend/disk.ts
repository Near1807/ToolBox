// v0.54.0 (ADR 0076), from the retired Fichiers' volumes.ts and
// disk-layout.ts: the backup's disk, recognised by an IDENTITY file inside its
// folder « Sauvegarde ToolBox » — never by its drive letter (E: today, F:
// tomorrow). Every probe is asynchronous and bounded in time: a sleeping or
// unplugged drive never freezes ToolBox. ToolBox writes on the disk ONLY
// inside « Sauvegarde ToolBox » (the rest of the disk, D:\ToolBox included, is
// never read for writing nor touched).
import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, rm, stat, statfs, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { newId } from '@hub/sdk/core';
import { BACKUP_FOLDER } from '../shared/types';

/** The identity file, at the root of « Sauvegarde ToolBox » (hidden on Windows). */
export const IDENTITY_FILE = 'ToolBox-identite.json';
/** Copies in progress (temporary names), inside « Sauvegarde ToolBox » (hidden on Windows). */
export const TEMP_FOLDER = '.toolbox-en-cours';

export interface DiskIdentity {
  format: 'toolbox-sauvegarde';
  version: 1;
  id: string;
  name: string;
  createdAt: string;
}

/** An identity read from a file, or null when it is not one. */
export function parseIdentity(text: string): DiskIdentity | null {
  try {
    const v = JSON.parse(text) as Partial<DiskIdentity>;
    if (v.format !== 'toolbox-sauvegarde' || typeof v.id !== 'string' || !v.id) return null;
    return {
      format: 'toolbox-sauvegarde',
      version: 1,
      id: v.id,
      name: typeof v.name === 'string' && v.name ? v.name : 'Disque de sauvegarde',
      createdAt: typeof v.createdAt === 'string' ? v.createdAt : '',
    };
  } catch {
    return null;
  }
}

/** A filesystem call that gives up after `ms` (null on error or timeout). */
export async function answers<T>(call: () => Promise<T>, ms = 1500): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      call(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The backup folder of a volume root (« E:\Sauvegarde ToolBox »). */
export const folderOf = (root: string) => path.join(root, BACKUP_FOLDER);

/**
 * The roots of the mounted volumes. Windows: the drive letters D: to Z: that
 * answer, the system's drive apart. Elsewhere: /media/<user>/*,
 * /run/media/<user>/*, /mnt/*. `TOOLBOX_SAUVEGARDE_VOLUMES` (paths separated
 * by path.delimiter) replaces the list: the tests simulate disks with folders.
 */
export async function volumeRoots(): Promise<string[]> {
  const forced = process.env.TOOLBOX_SAUVEGARDE_VOLUMES;
  if (forced !== undefined) return forced.split(path.delimiter).filter(Boolean);
  if (process.platform === 'win32') {
    const system = (process.env.SystemDrive ?? 'C:').slice(0, 1).toUpperCase();
    const letters = 'DEFGHIJKLMNOPQRSTUVWXYZ'
      .split('')
      .filter((l) => l !== system)
      .map((l) => `${l}:\\`);
    const found = await Promise.all(
      letters.map(async (root) => ((await answers(() => stat(root))) ? root : null)),
    );
    return found.filter((r): r is string => r !== null);
  }
  const out: string[] = [];
  for (const base of ['/media', '/run/media', '/mnt']) {
    const level = async (dir: string, depth: number) => {
      const names = (await answers(() => readdir(dir))) ?? [];
      for (const n of names) {
        const full = path.join(dir, n);
        if (depth === 0) out.push(full);
        else await level(full, depth - 1);
      }
    };
    await level(base, base === '/mnt' ? 0 : 1);
  }
  return out;
}

/** The identity of a volume's « Sauvegarde ToolBox », or null (absent, unreadable, not one). */
export async function readIdentity(root: string): Promise<DiskIdentity | null> {
  const text = await answers(() => readFile(path.join(folderOf(root), IDENTITY_FILE), 'utf8'));
  return text === null ? null : parseIdentity(text);
}

/** Where the disk of identity `id` is plugged now: its last place first, then every volume. */
export async function findDisk(id: string, lastRoot: string | null): Promise<string | null> {
  if (lastRoot && (await readIdentity(lastRoot))?.id === id) return lastRoot;
  for (const root of await volumeRoots()) {
    if (root === lastRoot) continue;
    if ((await readIdentity(root))?.id === id) return root;
  }
  return null;
}

/** Free and total bytes of the volume holding `dir` (null when unknown). */
export async function spaceOf(dir: string): Promise<{ free: number; total: number } | null> {
  const s = await answers(() => statfs(dir));
  return s ? { free: s.bavail * s.bsize, total: s.blocks * s.bsize } : null;
}

/** A command's output (null on error or after `ms`). Never a shell. */
function run(file: string, args: string[], ms = 5000): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: ms }, (error, stdout) =>
      resolve(error ? null : String(stdout)),
    );
  });
}

/** The volume's name as Windows shows it (« Samsung T7 »), or « » (unknown, not Windows). */
export async function volumeLabel(root: string): Promise<string> {
  const letter = /^([a-zA-Z]):/.exec(root)?.[1];
  if (process.platform !== 'win32' || !letter) return path.basename(root) || root;
  const out = await run('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `(Get-Volume -DriveLetter ${letter.toUpperCase()} -ErrorAction SilentlyContinue).FileSystemLabel`,
  ]);
  return (out ?? '').trim();
}

/** Hides a file or folder in the Explorer (Windows only; nothing elsewhere). */
async function hide(target: string): Promise<void> {
  if (process.platform === 'win32') await run('attrib.exe', ['+h', target]);
}

/**
 * Makes `root` the backup's disk: creates « Sauvegarde ToolBox » and its
 * identity file — nothing else on the disk is touched. A folder that already
 * has an identity of ToolBox is taken as it is (the same disk chosen again);
 * a « Sauvegarde ToolBox » that is not ToolBox's is refused.
 */
export async function prepareDisk(root: string, name: string): Promise<DiskIdentity> {
  const folder = folderOf(root);
  const known = await readIdentity(root);
  if (known) return known;
  const there = await answers(() => stat(folder), 5000);
  if (there)
    throw new Error(
      `« ${folder} » existe déjà et n’a pas été créé par ToolBox : rien n’est touché. Renomme-le ou choisis un autre disque.`,
    );
  const identity: DiskIdentity = {
    format: 'toolbox-sauvegarde',
    version: 1,
    id: newId(),
    name: name.trim() || 'Disque de sauvegarde',
    createdAt: new Date().toISOString(),
  };
  await mkdir(folder);
  const file = path.join(folder, IDENTITY_FILE);
  await writeFile(file, `${JSON.stringify(identity, null, 2)}\n`, { flag: 'wx' });
  await hide(file);
  return identity;
}

/**
 * The folder of the copies in progress, emptied: what a stopped backup left
 * there (temporary copies, never at a final place) goes. Only ToolBox's own
 * temporary folder: nothing else of the disk is ever removed.
 */
export async function freshTempFolder(folder: string): Promise<string> {
  const temp = path.join(folder, TEMP_FOLDER);
  await rm(temp, { recursive: true, force: true });
  await mkdir(temp, { recursive: true });
  await hide(temp);
  return temp;
}

/** The identity is still readable: the disk is still there. */
export async function stillThere(root: string, id: string): Promise<boolean> {
  return (await readIdentity(root))?.id === id;
}
