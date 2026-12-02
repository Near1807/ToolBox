// v0.52.0 (Expérimental, ADR 0069): the folders « Fichiers » scans (Réglages ›
// Fichiers) — where they are, whether they may be scanned: a folder of THIS
// PC (never a removable disk: Thomas's external SSD is the backup's, not the
// scan's), not inside another one already listed, not containing one. And
// whether OneDrive manages it (its files may be « en ligne uniquement »: the
// scan and the backup must never download them). READ ONLY: nothing here
// writes, nothing is downloaded.
import { execFile } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

/** Same path on Windows whatever the case (C:\Users = c:\users). */
const norm = (p: string) => {
  const r = path.resolve(p).replace(/[\\/]+$/, '') || path.resolve(p);
  return process.platform === 'win32' ? r.toLowerCase() : r;
};

/** `inner` is `outer` or inside it. */
export function isInside(inner: string, outer: string): boolean {
  const a = norm(inner);
  const b = norm(outer);
  return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
}

/** A command's output (null on error or after `ms`). Never a shell. */
function run(file: string, args: string[], ms = 5000): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: ms }, (error, stdout) =>
      resolve(error ? null : String(stdout)),
    );
  });
}

/** Kept per drive letter for the session (a drive does not change bus). */
const removableCache = new Map<string, boolean | null>();

/**
 * Is `dir` on a removable disk (a USB key, an external disk, a memory card)?
 * Windows: the disk's bus (USB, SD, MMC, 1394) or a volume Windows calls
 * removable, asked to PowerShell (read only, 5 s at most); C: never. Elsewhere:
 * under /media, /run/media or /mnt. `TOOLBOX_FICHIERS_REMOVABLE` (paths
 * separated by path.delimiter) replaces the answer (tests). Null: unknown.
 */
export async function isRemovable(dir: string): Promise<boolean | null> {
  const forced = process.env.TOOLBOX_FICHIERS_REMOVABLE;
  if (forced !== undefined)
    return forced
      .split(path.delimiter)
      .filter(Boolean)
      .some((r) => isInside(dir, r));
  if (process.platform !== 'win32')
    return ['/media', '/run/media', '/mnt'].some((r) => isInside(dir, r));
  const letter = /^([a-zA-Z]):/.exec(path.resolve(dir))?.[1]?.toUpperCase();
  if (!letter) return null;
  if (`${letter}:` === (process.env.SystemDrive ?? 'C:').toUpperCase()) return false;
  if (removableCache.has(letter)) return removableCache.get(letter)!;
  const out = await run('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `$v = Get-Volume -DriveLetter ${letter} -ErrorAction SilentlyContinue; ` +
      `$d = Get-Partition -DriveLetter ${letter} -ErrorAction SilentlyContinue | Get-Disk -ErrorAction SilentlyContinue; ` +
      `"$($v.DriveType)|$($d.BusType)"`,
  ]);
  let answer: boolean | null = null;
  if (out !== null) {
    const [type = '', bus = ''] = out.trim().split('|');
    answer =
      /removable/i.test(type) || ['usb', 'sd', 'mmc', '1394'].includes(bus.trim().toLowerCase());
  }
  removableCache.set(letter, answer);
  return answer;
}

/**
 * The OneDrive folders of this PC: the environment's (OneDrive,
 * OneDriveConsumer, OneDriveCommercial) and, on Windows, each account's
 * folder in the registry (read only).
 */
export async function oneDriveRoots(): Promise<string[]> {
  const roots = new Set<string>();
  for (const key of ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial']) {
    const v = process.env[key];
    if (v && path.isAbsolute(v)) roots.add(path.resolve(v));
  }
  if (process.platform === 'win32' && !process.env.TOOLBOX_FICHIERS_NO_REGISTRY) {
    const out = await run('reg.exe', [
      'query',
      'HKCU\\Software\\Microsoft\\OneDrive\\Accounts',
      '/s',
      '/v',
      'UserFolder',
    ]);
    for (const m of (out ?? '').matchAll(/UserFolder\s+REG_\w+\s+(.+)\r?$/gm))
      if (path.isAbsolute(m[1]!.trim())) roots.add(path.resolve(m[1]!.trim()));
  }
  return [...roots];
}

/** The OneDrive folder `dir` is in (or contains), or null. */
export function oneDriveOf(dir: string, roots: readonly string[]): string | null {
  return roots.find((r) => isInside(dir, r) || isInside(r, dir)) ?? null;
}

/**
 * Why `dir` cannot be added to `listed` (the folders already scanned), or
 * null when it can. In this order: network, not absolute, not there, not a folder, on
 * a removable disk, already listed, inside one listed, containing one listed.
 */
export async function refusal(
  dir: string,
  listed: readonly string[],
  removable: (dir: string) => Promise<boolean | null> = isRemovable,
): Promise<string | null> {
  if (/^[\\/]{2}/.test(dir))
    return `« ${dir} » est un dossier réseau : seuls les dossiers de ce PC sont scannés`;
  if (!path.isAbsolute(dir)) return 'Chemin incomplet : choisis le dossier avec « Ajouter… »';
  if (!existsSync(dir)) return `« ${dir} » n’existe pas (ou plus) sur ce PC`;
  if (!statSync(dir).isDirectory()) return `« ${dir} » n’est pas un dossier`;
  if (await removable(dir))
    return `« ${dir} » est sur un disque amovible (clé USB, disque externe) : il n’est pas scanné. Le disque externe servira à la sauvegarde.`;
  for (const l of listed) {
    if (norm(l) === norm(dir)) return `« ${dir} » est déjà dans la liste`;
    if (isInside(dir, l)) return `« ${dir} » est déjà inclus dans « ${l} »`;
    if (isInside(l, dir))
      return `« ${dir} » contient déjà « ${l} » : retire d’abord « ${l} » de la liste`;
  }
  return null;
}
