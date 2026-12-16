// v0.54.0 (ADR 0076): the files of an element of the list, as they are now —
// name, size, date — WITHOUT opening any of them (a folder's listing and lstat
// only). In OneDrive, a file « en ligne uniquement » is known by its folder's
// enumeration (attributes.ts) and never read: reading it would download it.
// Links and junctions are never followed (no loop, nothing outside the list).
import { lstat, opendir } from 'node:fs/promises';
import path from 'node:path';
import { isOnlineOnly, type AttributeReader } from './attributes';
import { isInside } from './places';

/** A folder that does not answer within this time is skipped and reported (30 s). */
export const DIR_TIMEOUT_MS = 30_000;

/** A file of an element: `rel` with « / » from the element ('' for a file element). */
export interface WalkedFile {
  rel: string;
  abs: string;
  size: number;
  mtimeMs: number;
}

export interface Walked {
  files: WalkedFile[];
  /** What cannot be taken, with why (reported). */
  skipped: { rel: string; reason: string }[];
  /** `node_modules` folders left out (recreatable, very heavy): counted, not reported one by one. */
  ignoredNodeModules: number;
}

/** Folder names never copied: dependencies that `npm install` recreates. */
export const IGNORED_DIR = 'node_modules';

export const ONLINE_ONLY =
  'Seulement sur OneDrive (« en ligne uniquement ») : non copié, pour ne rien télécharger';

export interface WalkContext {
  /** The OneDrive folders of this PC. */
  oneDrive: readonly string[];
  /** The attribute reader (Windows), or null: then OneDrive's files are skipped. */
  attributes: () => AttributeReader | null;
  signal?: AbortSignal;
  dirTimeoutMs?: number;
}

/** A call that must answer within `ms`. */
async function within<T>(call: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      call,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const relOf = (parts: readonly string[]) => parts.join('/');

/**
 * The attributes of a folder's entries when it is in OneDrive (null outside
 * OneDrive). Throws when they cannot be read: the folder's files are then
 * skipped (« état inconnu »), never read blindly.
 */
async function oneDriveAttrs(
  dir: string,
  ctx: WalkContext,
  ms: number,
): Promise<Map<string, number> | null> {
  const inOneDrive = ctx.oneDrive.some((r) => isInside(dir, r));
  const reader = ctx.attributes();
  if (!inOneDrive && !(reader && process.env.TOOLBOX_SAUVEGARDE_FAKE_ONLINE)) return null;
  if (!reader) throw new Error('état OneDrive illisible');
  return reader.list(dir, ms);
}

/** The files of an element (a file or a folder), read only. */
export async function walkItem(
  target: string,
  kind: 'file' | 'folder',
  ctx: WalkContext,
): Promise<Walked> {
  const ms = ctx.dirTimeoutMs ?? DIR_TIMEOUT_MS;
  const out: Walked = { files: [], skipped: [], ignoredNodeModules: 0 };
  if (kind === 'file') {
    try {
      const attrs = await oneDriveAttrs(path.dirname(target), ctx, ms).catch(
        () => 'unknown' as const,
      );
      if (attrs === 'unknown') {
        out.skipped.push({ rel: '', reason: 'Dans OneDrive, état illisible : non copié' });
        return out;
      }
      const a = attrs?.get(path.basename(target));
      if (a !== undefined && isOnlineOnly(a)) {
        out.skipped.push({ rel: '', reason: ONLINE_ONLY });
        return out;
      }
      const st = await within(lstat(target), ms, 'Ne répond pas');
      if (st.isFile()) out.files.push({ rel: '', abs: target, size: st.size, mtimeMs: st.mtimeMs });
      else out.skipped.push({ rel: '', reason: 'Ce n’est plus un fichier' });
    } catch (error) {
      out.skipped.push({ rel: '', reason: `Illisible : ${(error as Error).message}` });
    }
    return out;
  }
  const stack: string[][] = [[]];
  while (stack.length) {
    if (ctx.signal?.aborted) break;
    const parts = stack.pop()!;
    const dir = path.join(target, ...parts);
    let names: { name: string; dir: boolean; link: boolean }[];
    try {
      names = await within(
        (async () => {
          const list: { name: string; dir: boolean; link: boolean }[] = [];
          for await (const e of await opendir(dir))
            list.push({ name: e.name, dir: e.isDirectory(), link: e.isSymbolicLink() });
          return list;
        })(),
        ms,
        `Dossier qui ne répond pas depuis ${Math.round(ms / 1000)} s`,
      );
    } catch (error) {
      out.skipped.push({
        rel: relOf(parts),
        reason: `Dossier illisible : ${(error as Error).message}`,
      });
      continue;
    }
    let attrs: Map<string, number> | null = null;
    let attrsFailed = false;
    try {
      attrs = await oneDriveAttrs(dir, ctx, ms);
    } catch {
      attrsFailed = true;
    }
    names.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of names) {
      const rel = [...parts, e.name];
      if (e.link) continue; // never followed (Windows' compatibility junctions included)
      if (e.dir) {
        if (e.name === IGNORED_DIR) out.ignoredNodeModules++;
        else stack.push(rel);
        continue;
      }
      if (attrsFailed) {
        out.skipped.push({ rel: relOf(rel), reason: 'Dans OneDrive, état illisible : non copié' });
        continue;
      }
      const a = attrs?.get(e.name);
      if (a !== undefined && isOnlineOnly(a)) {
        out.skipped.push({ rel: relOf(rel), reason: ONLINE_ONLY });
        continue;
      }
      try {
        const st = await within(lstat(path.join(dir, e.name)), ms, 'Ne répond pas');
        if (st.isFile())
          out.files.push({
            rel: relOf(rel),
            abs: path.join(dir, e.name),
            size: st.size,
            mtimeMs: st.mtimeMs,
          });
      } catch (error) {
        out.skipped.push({ rel: relOf(rel), reason: `Illisible : ${(error as Error).message}` });
      }
    }
  }
  out.files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return out;
}
