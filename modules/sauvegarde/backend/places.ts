// v0.54.0, from the retired Fichiers' places.ts: where an element of the list
// is — inside another one, in OneDrive. READ ONLY.
import { execFile } from 'node:child_process';
import path from 'node:path';

/** Same path on Windows whatever the case (C:\Users = c:\users). */
export const norm = (p: string) => {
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
  if (process.platform === 'win32') {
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

/**
 * Why `target` cannot join the list (`listed`: the elements already in it), or
 * null. Refused: not absolute, a network path, already there, inside an
 * element, containing one (each file is saved once, in one place).
 */
export function refusal(target: string, listed: readonly string[]): string | null {
  if (!path.isAbsolute(target)) return 'Chemin incomplet : choisis avec « Ajouter… »';
  if (/^[\\/]{2}/.test(target))
    return `« ${target} » est sur le réseau : seuls les fichiers de ce PC sont sauvegardés`;
  for (const l of listed) {
    if (norm(l) === norm(target)) return `« ${target} » est déjà dans la liste`;
    if (isInside(target, l)) return `« ${target} » est déjà sauvegardé avec « ${l} »`;
    if (isInside(l, target))
      return `« ${target} » contient « ${l} », déjà dans la liste : retire d’abord « ${l} »`;
  }
  return null;
}
