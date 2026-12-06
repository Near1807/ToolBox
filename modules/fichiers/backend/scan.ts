// v0.52.1 (ADR 0070): the scan of a scanned folder — READ ONLY. It reads
// names, sizes, dates, attributes and the Windows identity of every entry,
// never a content: no hash, no file opened for reading, nothing written,
// renamed or created in the folders (no cache, no hidden file). Everything it
// learns goes to ToolBox's base.
//
// - Never follows a link or a junction (lstat; listed as a problem): no loop,
//   no escape out of the folder.
// - Recreatable and hidden folders (node_modules, .git, build in a project…)
//   are recorded but never entered (walk.ts rules), before any counting.
// - Inside OneDrive the entries come from the directory enumeration with their
//   attributes (attributes.ts); a file « en ligne uniquement » is never even
//   lstat'ed: its size and date are those the enumeration gives.
// - A folder that does not answer in time is a problem, never a frozen scan.
// - Incremental: a folder whose date has not changed is not listed again
//   (« quick » mode; on NTFS a folder's date changes when an entry is added,
//   removed or renamed in it — not when a file's content changes: the daily
//   « full » scan and the change tracking cover that). A vanished entry gets
//   `deleted_at`, never forgotten at once. Its row follows a rename or a move
//   (same Windows identity: volume + file number).
// - Writes go to the base in short transactions (a few hundred rows), the
//   server answering between them.
import { lstat, readdir } from 'node:fs/promises';
import type { BigIntStats } from 'node:fs';
import path from 'node:path';
import { newId, type ModuleContext } from '@hub/sdk/core';
import { extOf } from '../shared/kinds';
import { nameKey } from '../shared/search';
import { isCompatJunction, isOnlineOnly, type AttributeReader } from './attributes';
import { isHiddenName, isIgnoredFile, projectMarker } from './walk';

/** The file system calls the scan makes (injected by the tests: a spy). */
export interface ScanFs {
  lstat(p: string): Promise<BigIntStats>;
  readdir(p: string): Promise<string[]>;
}

export const nodeScanFs: ScanFs = {
  lstat: (p) => lstat(p, { bigint: true }),
  readdir: (p) => readdir(p),
};

/**
 * v0.53.2: at most this many of the scan's calls are in Node's pool of
 * threads at once — counted until each call really comes back, even after
 * its timeout. A folder that never answers (OneDrive offline, a sleeping
 * disk) can keep at most these threads; the others stay free for the rest of
 * ToolBox (the page, the API). The pool has 16 threads in ToolBox (4 at least).
 */
export const POOL_SHARE = 3;

/**
 * The same calls, never more than `limit` at once in the pool. A call waits
 * for a free place at most `waitMs`; past that it fails as « ne répond pas »
 * (ETIMEDOUT: the folder becomes a problem, the scan goes on).
 */
export function gatedScanFs(
  inner: ScanFs,
  limit = POOL_SHARE,
  waitMs = DEFAULT_DIR_TIMEOUT_MS,
): ScanFs & { inFlight(): number } {
  let running = 0;
  const waiting: (() => void)[] = [];
  const acquire = () =>
    new Promise<void>((resolve, reject) => {
      if (running < limit) {
        running++;
        return resolve();
      }
      const go = () => {
        clearTimeout(timer);
        running++;
        resolve();
      };
      const timer = setTimeout(() => {
        const i = waiting.indexOf(go);
        if (i >= 0) waiting.splice(i, 1);
        const e = new Error('le dossier n’a pas répondu à temps') as NodeJS.ErrnoException;
        e.code = 'ETIMEDOUT';
        reject(e);
      }, waitMs);
      waiting.push(go);
    });
  const release = () => {
    running--;
    waiting.shift()?.();
  };
  const gated =
    <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      await acquire();
      try {
        return await call(...args);
      } finally {
        release();
      }
    };
  return {
    lstat: gated((p: string) => inner.lstat(p)),
    readdir: gated((p: string) => inner.readdir(p)),
    inFlight: () => running,
  };
}

import type { ProblemKind } from '../shared/scan-types';

export type { ProblemKind };

export const PROBLEM_LABEL: Record<ProblemKind, string> = {
  'long-path': 'Chemin trop long',
  name: 'Nom refusé',
  access: 'Accès refusé',
  link: 'Lien ou jonction',
  timeout: 'Dossier qui ne répond pas',
  error: 'Erreur de lecture',
};

/** A scanned folder as the scan needs it. */
export interface ScanRoot {
  id: string;
  path: string;
  /** Inside OneDrive: entries listed with their attributes (never opened). */
  oneDrive: boolean;
}

export interface ScanOptions {
  /** « quick »: a folder whose date did not change is not listed again. */
  mode: 'full' | 'quick';
  /** The scan's id: on a resume, folders it already listed are not listed again. */
  scanId: string;
  /** Only this folder (relative, « / »), « » = the whole root. */
  start?: string;
  /** false: this folder only (the change tracking), its new sub-folders told back. */
  recursive?: boolean;
  signal?: AbortSignal;
  onDir?: (done: number, total: number | null, rel: string) => void;
  onProblem?: (rel: string, reason: string) => void;
}

export interface ScanResult {
  missing: boolean;
  dirs: number;
  listed: number;
  skipped: number;
  problems: number;
  /** recursive: false — sub-folders never listed yet (to scan in a task). */
  newDirs: string[];
  cancelled: boolean;
}

interface Listed {
  name: string;
  dir: boolean;
  link: boolean;
  size: number;
  mtimeMs: number | null;
  attrs: number | null;
  onlineOnly: boolean;
  fileId: string | null;
  volume: string | null;
  readonly: boolean;
  /** The entry could not be read (it stays as it was in the base). */
  error?: { kind: ProblemKind; reason: string };
}

interface EntryRow {
  id: string;
  rel: string;
  name: string;
  is_dir: number;
  size: number;
  mtime_ms: number | null;
  attrs: number | null;
  readonly: number;
  online_only: number;
  link: number;
  file_id: string | null;
  volume: string | null;
  in_project: number;
  set_aside: number;
  deleted_at: string | null;
  listed_scan: string | null;
  project: string | null;
}

const COLS =
  'id, rel, name, is_dir, size, mtime_ms, attrs, readonly, online_only, link, file_id, volume, in_project, set_aside, deleted_at, listed_scan, project';

/** Folder listings longer than this many rows are written in several transactions. */
const BATCH = 500;
/** lstat calls asked at once (in the pool: POOL_SHARE at most, gatedScanFs). */
const PARALLEL = 16;
/** Windows' historical limit (MAX_PATH): beyond it, many programs cannot open a file. */
export const MAX_PATH = 260;

export const DEFAULT_DIR_TIMEOUT_MS = 15_000;

const RESERVED_NAME = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

/** Why Windows refuses this name (a file made elsewhere: a Mac, a Linux, a zip), or null. */
export function nameProblem(name: string): string | null {
  // eslint-disable-next-line no-control-regex
  if (/[<>:"|?*\\\x00-\x1f]/.test(name)) return 'caractère interdit par Windows';
  if (/[. ]$/.test(name)) return 'se termine par un point ou une espace';
  if (RESERVED_NAME.test(name)) return 'nom réservé par Windows';
  return null;
}

const parentOf = (rel: string): string | null =>
  rel === '' ? null : rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
const join = (rel: string, name: string) => (rel ? `${rel}/${name}` : name);
/** [lo, hi) of the descendants of `rel` in the (root_id, rel) index. */
const range = (rel: string): [string, string] =>
  rel === '' ? ['', '\uffff'] : [`${rel}/`, `${rel}0`];

function classify(error: unknown): { kind: ProblemKind; reason: string } {
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === 'EACCES' || code === 'EPERM')
    return { kind: 'access', reason: 'accès refusé par Windows' };
  if (code === 'ENAMETOOLONG')
    return { kind: 'long-path', reason: 'chemin trop long pour être lu' };
  if (code === 'ETIMEDOUT')
    return { kind: 'timeout', reason: 'le dossier n’a pas répondu à temps' };
  return { kind: 'error', reason: (error as Error)?.message ?? String(error) };
}

function timeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const e = new Error('le dossier n’a pas répondu à temps') as NodeJS.ErrnoException;
      e.code = 'ETIMEDOUT';
      reject(e);
    }, ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (t: T) => Promise<R>) {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const yieldToServer = () => new Promise<void>((resolve) => setImmediate(resolve));

function fromStat(name: string, st: BigIntStats, attrs: number | null): Listed {
  return {
    name,
    dir: st.isDirectory(),
    link: st.isSymbolicLink(),
    size: st.isFile() ? Number(st.size) : 0,
    mtimeMs: Number(st.mtimeMs),
    attrs,
    onlineOnly: false,
    fileId: st.ino.toString(),
    volume: st.dev.toString(),
    readonly: (Number(st.mode) & 0o200) === 0,
  };
}

export class Scanner {
  private readonly fs: ScanFs;
  private readonly dirTimeoutMs: number;
  private readonly entries: string;
  private readonly problems: string;
  private readonly attributes: () => AttributeReader | null;

  constructor(
    private readonly db: ModuleContext['db'],
    options: {
      fs?: ScanFs;
      /** The reader of attributes for OneDrive folders (null: none here, e.g. not Windows). */
      attributes?: () => AttributeReader | null;
      dirTimeoutMs?: number;
    } = {},
  ) {
    this.fs = gatedScanFs(options.fs ?? nodeScanFs, POOL_SHARE, options.dirTimeoutMs);
    this.attributes = options.attributes ?? (() => null);
    this.dirTimeoutMs = options.dirTimeoutMs ?? DEFAULT_DIR_TIMEOUT_MS;
    this.entries = db.table('entries');
    this.problems = db.table('problems');
  }

  /** Folders hidden by Thomas (« Ne pas afficher ni scanner ») in this root. */
  hiddenOf(rootId: string): string[] {
    return (
      this.db
        .prepare(
          `SELECT rel FROM ${this.db.table('hidden')} WHERE root_id = ? AND deleted_at IS NULL`,
        )
        .all(rootId) as { rel: string }[]
    ).map((r) => r.rel);
  }

  /** Lists a folder: its entries with their size, date, identity — no content read. */
  private async list(abs: string, oneDrive: boolean): Promise<Listed[]> {
    const reader = oneDrive ? this.attributes() : null;
    const stat = async (name: string, attrs: number | null): Promise<Listed> => {
      try {
        // v0.53.2: a file that never answers is a problem, it never holds the scan.
        const st = await timeout(this.fs.lstat(path.join(abs, name)), this.dirTimeoutMs);
        return fromStat(name, st, attrs);
      } catch (error) {
        return {
          name,
          dir: false,
          link: false,
          size: 0,
          mtimeMs: null,
          attrs,
          onlineOnly: false,
          fileId: null,
          volume: null,
          readonly: false,
          error: classify(error),
        };
      }
    };
    if (reader) {
      const items = await reader.list(abs, this.dirTimeoutMs);
      return mapLimit(items, PARALLEL, async (it) => {
        // « En ligne uniquement »: never touched — what the enumeration said is all we know.
        if (isOnlineOnly(it.attrs))
          return {
            name: it.name,
            dir: it.dir,
            link: false,
            size: it.dir ? 0 : it.size,
            mtimeMs: it.mtimeMs,
            attrs: it.attrs,
            onlineOnly: !it.dir,
            fileId: null,
            volume: null,
            readonly: (it.attrs & 1) !== 0,
          };
        // Its content is on this PC: lstat (no data read) tells a link and the identity.
        return stat(it.name, it.attrs);
      });
    }
    const names = await timeout(this.fs.readdir(abs), this.dirTimeoutMs);
    const listed = await mapLimit(names, PARALLEL, (name) => stat(name, null));
    // v0.52.3: a link here (rare: Windows' compatibility junctions of the
    // profile, « Ma musique »…)? Its attributes from the folder's enumeration
    // (nothing opened), to tell Windows' own junctions from the others.
    if (listed.some((l) => l.link)) {
      const attrs = await this.attributesOf(abs);
      for (const l of listed) if (l.link && attrs.has(l.name)) l.attrs = attrs.get(l.name)!;
    }
    return listed;
  }

  /** The attributes of a folder's entries, by name (empty when none can be read). */
  private async attributesOf(abs: string): Promise<Map<string, number>> {
    const reader = this.attributes();
    if (!reader) return new Map();
    try {
      const items = await reader.list(abs, this.dirTimeoutMs);
      return new Map(items.map((it) => [it.name, it.attrs]));
    } catch {
      return new Map();
    }
  }

  private row(rootId: string, rel: string): EntryRow | undefined {
    return this.db
      .prepare(`SELECT ${COLS} FROM ${this.entries} WHERE root_id = ? AND rel = ?`)
      .get(rootId, rel) as EntryRow | undefined;
  }

  private childDirs(rootId: string, rel: string): EntryRow[] {
    return this.db
      .prepare(
        `SELECT ${COLS} FROM ${this.entries} WHERE root_id = ? AND parent_rel = ? AND is_dir = 1 AND deleted_at IS NULL`,
      )
      .all(rootId, rel) as EntryRow[];
  }

  /** Marks an entry (and, a folder, everything under it) gone: kept, with deleted_at. */
  private markGone(rootId: string, row: EntryRow, now: string): void {
    this.db
      .prepare(
        `UPDATE ${this.entries} SET deleted_at = ?, updated_at = ? WHERE root_id = ? AND rel = ? AND deleted_at IS NULL`,
      )
      .run(now, now, rootId, row.rel);
    if (row.is_dir) {
      const [lo, hi] = range(row.rel);
      this.db
        .prepare(
          `UPDATE ${this.entries} SET deleted_at = ?, updated_at = ? WHERE root_id = ? AND rel >= ? AND rel < ? AND deleted_at IS NULL`,
        )
        .run(now, now, rootId, lo, hi);
    }
  }

  /** The row moves to its new path (rename or move: same identity), its descendants with it. */
  private move(rootId: string, row: EntryRow, rel: string, now: string): void {
    this.db
      .prepare(
        `UPDATE ${this.entries} SET rel = ?, parent_rel = ?, name = ?, name_key = ?, ext = ?, deleted_at = NULL, updated_at = ? WHERE id = ?`,
      )
      .run(
        rel,
        parentOf(rel),
        path.posix.basename(rel),
        nameKey(path.posix.basename(rel)),
        extOf(path.posix.basename(rel)),
        now,
        row.id,
      );
    if (row.is_dir) {
      const [lo, hi] = range(row.rel);
      const n = row.rel.length;
      this.db
        .prepare(
          `UPDATE ${this.entries} SET rel = ? || substr(rel, ?), parent_rel = ? || substr(parent_rel, ?), updated_at = ?
           WHERE root_id = ? AND rel >= ? AND rel < ?`,
        )
        .run(rel, n + 1, rel, n + 1, now, rootId, lo, hi);
    }
  }

  private problem(
    rootId: string,
    rel: string,
    kind: ProblemKind,
    reason: string,
    now: string,
    options: ScanOptions,
    count: { problems: number },
  ): void {
    this.db
      .prepare(
        `INSERT INTO ${this.problems} (id, root_id, rel, parent_rel, kind, reason, at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(newId(), rootId, rel, parentOf(rel), kind, reason, now);
    count.problems++;
    options.onProblem?.(rel || '.', `${PROBLEM_LABEL[kind]} : ${reason}`);
  }

  private clearProblems(rootId: string, rel: string): void {
    this.db
      .prepare(`DELETE FROM ${this.problems} WHERE root_id = ? AND (rel = ? OR parent_rel = ?)`)
      .run(rootId, rel, rel);
  }

  /**
   * Scans `root` (or one of its folders). Resumable: run again with the same
   * scanId, the folders already listed are not listed again; the rows are
   * keyed by their path (never twice).
   */
  async scan(root: ScanRoot, options: ScanOptions): Promise<ScanResult> {
    const result: ScanResult = {
      missing: false,
      dirs: 0,
      listed: 0,
      skipped: 0,
      problems: 0,
      newDirs: [],
      cancelled: false,
    };
    const start = options.start ?? '';
    const recursive = options.recursive ?? true;
    const now = () => new Date().toISOString();

    // The scanned folder itself: missing (renamed, disk unplugged) = « introuvable », data kept.
    try {
      const st = await timeout(this.fs.lstat(root.path), this.dirTimeoutMs);
      if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('pas un dossier');
    } catch {
      result.missing = true;
      return result;
    }
    if (!this.row(root.id, '')) {
      const t = now();
      this.db
        .prepare(
          `INSERT INTO ${this.entries} (id, created_at, updated_at, root_id, rel, parent_rel, name, name_key, is_dir) VALUES (?, ?, ?, ?, '', NULL, ?, ?, 1)`,
        )
        .run(
          newId(),
          t,
          t,
          root.id,
          path.basename(root.path) || root.path,
          nameKey(path.basename(root.path) || root.path),
        );
    }

    const hidden = this.hiddenOf(root.id);
    const isHidden = (rel: string) => hidden.some((h) => rel === h || rel.startsWith(`${h}/`));
    const [lo, hi] = range(start);
    const known = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS n FROM ${this.entries} WHERE root_id = ? AND is_dir = 1 AND deleted_at IS NULL AND set_aside = 0 AND link = 0 AND (rel = ? OR (rel >= ? AND rel < ?))`,
        )
        .get(root.id, start, lo, hi) as { n: number }
    ).n;
    const total = recursive ? (known > 1 ? known : null) : 1;

    const startRow = this.row(root.id, start);
    const stack: { rel: string; inProject: boolean }[] = [
      { rel: start, inProject: startRow?.in_project === 1 },
    ];
    while (stack.length) {
      if (options.signal?.aborted) {
        result.cancelled = true;
        break;
      }
      const { rel, inProject } = stack.pop()!;
      if (isHidden(rel)) continue;
      const abs = rel ? path.join(root.path, ...rel.split('/')) : root.path;
      const row = this.row(root.id, rel);
      result.dirs++;
      options.onDir?.(result.dirs, total, rel || path.basename(root.path));

      const descendKnown = () => {
        if (!recursive) return;
        for (const c of this.childDirs(root.id, rel))
          if (!c.set_aside && !c.link) stack.push({ rel: c.rel, inProject: c.in_project === 1 });
      };

      // Resumed: this scan already listed it.
      if (row?.listed_scan === options.scanId) {
        result.skipped++;
        descendKnown();
        continue;
      }

      let dirMtime: number | null = null;
      try {
        const st = await timeout(this.fs.lstat(abs), this.dirTimeoutMs);
        // Not (or no longer) a folder: its parent's listing tells what it is.
        if (st.isSymbolicLink() || !st.isDirectory()) continue;
        dirMtime = Number(st.mtimeMs);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          if (row && rel !== '') this.markGone(root.id, row, now());
          continue;
        }
      }

      // Quick: the folder's date has not changed — its entries neither (NTFS).
      if (
        options.mode === 'quick' &&
        row?.listed_scan &&
        dirMtime !== null &&
        row.mtime_ms === dirMtime
      ) {
        result.skipped++;
        descendKnown();
        continue;
      }

      let listed: Listed[];
      try {
        listed = await this.list(abs, root.oneDrive);
      } catch (error) {
        const p = classify(error);
        this.db.transaction(() => {
          this.db
            .prepare(`DELETE FROM ${this.problems} WHERE root_id = ? AND rel = ?`)
            .run(root.id, rel);
          this.problem(root.id, rel, p.kind, p.reason, now(), options, result);
        });
        // Its entries stay as they were (never marked gone on a read error).
        descendKnown();
        continue;
      }
      result.listed++;
      const marker = projectMarker(listed.filter((l) => !l.error));
      const childInProject = inProject || marker !== null;
      const kept = listed.filter((l) => l.error || l.dir || l.link || !isIgnoredFile(l.name));
      const present = new Set(listed.map((l) => l.name));

      const existing = new Map(
        (
          this.db
            .prepare(`SELECT ${COLS} FROM ${this.entries} WHERE root_id = ? AND parent_rel = ?`)
            .all(root.id, rel) as EntryRow[]
        ).map((r) => [r.name, r]),
      );

      // A new name with a known identity: the same file renamed or moved (its row follows).
      const moves = new Map<string, EntryRow>();
      for (const l of kept) {
        if (l.error || !l.fileId || existing.has(l.name)) continue;
        const twins = this.db
          .prepare(
            `SELECT ${COLS} FROM ${this.entries} WHERE root_id = ? AND volume = ? AND file_id = ? AND rel != ?`,
          )
          .all(root.id, l.volume, l.fileId, join(rel, l.name)) as EntryRow[];
        for (const twin of twins) {
          if (twin.is_dir !== (l.dir ? 1 : 0)) continue;
          if (twin.rel !== '' && (twin.deleted_at || !(await this.exists(root, twin.rel)))) {
            moves.set(l.name, twin);
            break;
          }
        }
      }

      const t = now();
      // 1. Gone (kept with deleted_at), problems of this folder renewed.
      this.db.transaction(() => {
        this.clearProblems(root.id, rel);
        for (const r of existing.values())
          if (!r.deleted_at && !present.has(r.name)) this.markGone(root.id, r, t);
        for (const [name, twin] of moves) {
          // Moved from elsewhere: its old place is gone (descendants follow it).
          this.move(root.id, twin, join(rel, name), t);
        }
      });

      // 2. The entries, a few hundred per transaction.
      const subDirs: { rel: string; inProject: boolean }[] = [];
      for (let i = 0; i < kept.length; i += BATCH) {
        const chunk = kept.slice(i, i + BATCH);
        this.db.transaction(() => {
          for (const l of chunk) {
            const childRel = join(rel, l.name);
            const absChild = path.join(abs, l.name);
            if (l.error) {
              this.problem(root.id, childRel, l.error.kind, l.error.reason, t, options, result);
              continue;
            }
            // Windows' compatibility junctions (« Ma musique », « Application
            // Data »…): normal, never followed, not a problem (v0.52.3).
            if (l.link && !isCompatJunction(l.attrs))
              this.problem(
                root.id,
                childRel,
                'link',
                'lien symbolique ou jonction : jamais suivi',
                t,
                options,
                result,
              );
            const bad = nameProblem(l.name);
            if (bad) this.problem(root.id, childRel, 'name', bad, t, options, result);
            if (absChild.length > MAX_PATH)
              this.problem(
                root.id,
                childRel,
                'long-path',
                `${absChild.length} caractères (plus de ${MAX_PATH}) : certains programmes ne pourront pas l’ouvrir`,
                t,
                options,
                result,
              );
            const setAside = l.dir && !l.link && isHiddenName(l.name, childInProject);
            const moved = moves.get(l.name);
            this.upsert(
              root.id,
              rel,
              l,
              moved ? this.row(root.id, childRel) : existing.get(l.name),
              {
                inProject: childInProject,
                setAside,
              },
              t,
            );
            if (l.dir && !l.link && !setAside && !isHidden(childRel)) {
              subDirs.push({ rel: childRel, inProject: childInProject });
              if (!recursive) {
                const r = this.row(root.id, childRel);
                if (!r?.listed_scan) result.newDirs.push(childRel);
              }
            }
          }
        });
        if (i + BATCH < kept.length) await yieldToServer();
      }

      // 3. The folder itself: listed by this scan (a resume skips it), its date, project or not.
      this.db
        .prepare(
          `UPDATE ${this.entries} SET mtime_ms = ?, listed_scan = ?, project = ?, deleted_at = NULL, updated_at = ? WHERE root_id = ? AND rel = ?`,
        )
        .run(dirMtime, options.scanId, marker, t, root.id, rel);
      if (recursive) for (const d of subDirs.reverse()) stack.push(d);
      await yieldToServer();
    }
    this.attributes()?.close();
    return result;
  }

  private async exists(root: ScanRoot, rel: string): Promise<boolean> {
    try {
      await this.fs.lstat(path.join(root.path, ...rel.split('/')));
      return true;
    } catch {
      return false;
    }
  }

  private upsert(
    rootId: string,
    parentRel: string,
    l: Listed,
    row: EntryRow | undefined,
    more: { inProject: boolean; setAside: boolean },
    now: string,
  ): void {
    const rel = join(parentRel, l.name);
    const values = {
      is_dir: l.dir ? 1 : 0,
      size: l.size,
      mtime_ms: l.dir ? (row?.mtime_ms ?? null) : l.mtimeMs,
      attrs: l.attrs,
      readonly: l.readonly ? 1 : 0,
      online_only: l.onlineOnly ? 1 : 0,
      link: l.link ? 1 : 0,
      // Online only: the identity is not read (it would need the file): kept as it was.
      file_id: l.fileId ?? row?.file_id ?? null,
      volume: l.volume ?? row?.volume ?? null,
      in_project: more.inProject ? 1 : 0,
      set_aside: more.setAside ? 1 : 0,
    };
    if (row) {
      const same =
        !row.deleted_at &&
        row.rel === rel &&
        (Object.keys(values) as (keyof typeof values)[]).every((k) => row[k] === values[k]);
      if (same) return;
      this.db
        .prepare(
          `UPDATE ${this.entries} SET rel = ?, parent_rel = ?, name = ?, name_key = ?, ext = ?, is_dir = ?, size = ?, mtime_ms = ?, attrs = ?, readonly = ?, online_only = ?, link = ?, file_id = ?, volume = ?, in_project = ?, set_aside = ?, deleted_at = NULL, updated_at = ? WHERE id = ?`,
        )
        .run(
          rel,
          parentRel,
          l.name,
          nameKey(l.name),
          l.dir ? '' : extOf(l.name),
          values.is_dir,
          values.size,
          values.mtime_ms,
          values.attrs,
          values.readonly,
          values.online_only,
          values.link,
          values.file_id,
          values.volume,
          values.in_project,
          values.set_aside,
          now,
          row.id,
        );
      return;
    }
    this.db
      .prepare(
        `INSERT INTO ${this.entries} (id, created_at, updated_at, root_id, rel, parent_rel, name, name_key, ext, is_dir, size, mtime_ms, attrs, readonly, online_only, link, file_id, volume, in_project, set_aside)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newId(),
        now,
        now,
        rootId,
        rel,
        parentRel,
        l.name,
        nameKey(l.name),
        l.dir ? '' : extOf(l.name),
        values.is_dir,
        values.size,
        values.mtime_ms,
        values.attrs,
        values.readonly,
        values.online_only,
        values.link,
        values.file_id,
        values.volume,
        values.in_project,
        values.set_aside,
      );
  }
}
