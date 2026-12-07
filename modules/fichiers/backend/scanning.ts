// v0.52.1 (ADR 0070): the scan wired into ToolBox — a background task per
// scanned folder (progress, Annuler, resumed after a restart), the change
// tracking, the daily safety scan, the hidden folders, and the routes the
// page reads (tree, folder, state, problems) or calls (preview, open,
// reveal). READ ONLY: nothing is written in Thomas's folders.
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { HttpError, newId, uuidParam, type ModuleContext } from '@hub/sdk/core';
import { ATTR, FakeOnlineReader, PowerShellReader, type AttributeReader } from './attributes';
import { ContentGuard, openFile, openFolder, openFolderInVsCode, previewUrl } from './content';
import { findVsCode } from './open';
import { oneDriveOf, oneDriveRoots } from './places';
import type {
  EntryDto,
  FolderDto,
  FolderNodeDto,
  HiddenDto,
  ScanStateDto,
} from '../shared/scan-types';
import { groupProblems, type ProblemGroup, type ProblemItem } from '../shared/problems';
import type { LabelDto } from '../shared/types';
import { endsOf, ringsOf, starsOf, type RingsDto } from './rings-data';
import { PROBLEM_LABEL, Scanner, type ProblemKind, type ScanRoot } from './scan';
import { isHiddenName } from './walk';
import { ChangeTracker } from './watch';

export interface ScanInput {
  rootId: string;
  mode: 'full' | 'quick';
  /** One folder only (relative, « / »). */
  start?: string;
}

/** What the search (searching.ts) uses of the scan. */
export interface ScanHandle {
  rootsChanged(added?: string): void;
  /** The single door to the content (content.ts). */
  guard: ContentGuard;
  /** The scanned folders, with their OneDrive state. */
  roots(): (ScanRoot & { oneDriveRoot: string | null })[];
  /** The folders « Ne pas afficher ni scanner » of a scanned folder (relative). */
  hiddenOf(rootId: string): string[];
  /** A scan is running or waiting (the content reading waits for it). */
  scanning(): boolean;
  /** « Mettre le suivi en pause ». */
  paused(): boolean;
  /** Called after a scan or a change seen by the tracking (the index changed). */
  onIndexChanged(listener: () => void): void;
  /**
   * v0.53.0 (ADR 0073): runs `fn` alone — after the change tracking's pending
   * re-reads, before the next ones (an action and the echo it causes never mix).
   */
  exclusive<T>(fn: () => Promise<T>): Promise<T>;
  /** v0.53.0: the index changed by an action (the views, the labels' anchors follow). */
  changed(rootIds: readonly string[]): void;
  /** v0.52.4: the labels of a folder's children (labeling.ts), added to the folder view. */
  decorate(labelsOf: LabelsOfChildren): void;
}

/** The labels of some children of a folder (by id; none: no entry). */
export type LabelsOfChildren = (
  rootId: string,
  parentRel: string,
  ids: readonly string[],
) => Map<string, LabelDto[]>;

export type {
  EntryDto,
  FolderDto,
  FolderNodeDto,
  HiddenDto,
  RootScanDto,
  ScanStateDto,
} from '../shared/scan-types';

interface EntryRow {
  id: string;
  root_id: string;
  rel: string;
  parent_rel: string | null;
  name: string;
  ext: string;
  is_dir: number;
  size: number;
  mtime_ms: number | null;
  attrs: number | null;
  readonly: number;
  online_only: number;
  link: number;
  project: string | null;
  in_project: number;
  set_aside: number;
}

const DAY_MS = 24 * 3_600_000;
const hiddenAttr = (attrs: number | null) =>
  attrs !== null && (attrs & (ATTR.HIDDEN | ATTR.SYSTEM)) !== 0;

/** The attribute reader of this PC: PowerShell on Windows; tests: a fake one. */
function attributeReader(): AttributeReader | null {
  const fake = process.env.TOOLBOX_FICHIERS_FAKE_ONLINE;
  const compat = process.env.TOOLBOX_FICHIERS_FAKE_COMPAT;
  if (fake || compat)
    // Read again at each listing: a test may turn a file « en ligne uniquement » meanwhile.
    return new FakeOnlineReader(
      {
        test: (name: string) =>
          new RegExp(process.env.TOOLBOX_FICHIERS_FAKE_ONLINE ?? '^$^').test(name),
      } as RegExp,
      {
        readdir: (dir) => readdir(dir, { withFileTypes: true }),
      },
      compat ? new RegExp(compat) : undefined,
    );
  return process.platform === 'win32' ? new PowerShellReader() : null;
}

export function registerScan(
  ctx: ModuleContext,
  liveRoots: () => { id: string; path: string }[],
): ScanHandle {
  const entries = ctx.db.table('entries');
  const problems = ctx.db.table('problems');
  const scans = ctx.db.table('scans');
  const hiddenTable = ctx.db.table('hidden');
  const auto = process.env.TOOLBOX_FICHIERS_NO_AUTO !== '1';

  let oneDrive: string[] = [];
  const refreshOneDrive = async () => {
    // Tests: OneDrive's places answering late (PowerShell on a busy PC).
    const delay = Number(process.env.TOOLBOX_FICHIERS_ONEDRIVE_DELAY_MS) || 0;
    if (delay) await new Promise((r) => setTimeout(r, delay));
    oneDrive = await oneDriveRoots().catch(() => []);
  };
  const scanRoots = (): (ScanRoot & { oneDriveRoot: string | null })[] =>
    liveRoots().map((r) => {
      const od = oneDriveOf(r.path, oneDrive);
      return { id: r.id, path: r.path, oneDrive: od !== null, oneDriveRoot: od };
    });

  // One reader for the scans (closed after each one), one for the previews.
  let scanReader: AttributeReader | null = null;
  let guardReader: AttributeReader | null = null;
  const dirTimeoutMs = Number(process.env.TOOLBOX_FICHIERS_DIR_TIMEOUT_MS) || undefined;
  const scanner = new Scanner(ctx.db, {
    attributes: () => (scanReader ??= attributeReader()),
    dirTimeoutMs,
  });
  const hiddenOf = (rootId: string) => scanner.hiddenOf(rootId);
  const guard = new ContentGuard({
    roots: scanRoots,
    hidden: hiddenOf,
    attributes: () => (guardReader ??= attributeReader()),
  });
  ctx.onShutdown(() => {
    scanReader?.close();
    guardReader?.close();
  });

  const paused = () => ctx.settings.get<boolean>('paused') === true;
  const changedListeners: (() => void)[] = [];
  let labelsOf: LabelsOfChildren | null = null;
  let closed = false;
  ctx.onShutdown(() => {
    closed = true;
  });
  const indexChanged = () => {
    if (closed) return;
    for (const l of changedListeners) {
      try {
        l();
      } catch (error) {
        ctx.logger.warn(`Après un scan : ${String(error)}`);
      }
    }
  };

  // ---- The scan task ----
  const running = new Map<string, string>();
  const activeJob = (rootId: string): string | null => {
    const id = running.get(rootId);
    if (!id) return null;
    const job = ctx.jobs.get(id);
    return job && (job.status === 'queued' || job.status === 'running') ? id : null;
  };
  /** A scan of one folder only (tracking, « Annuler » of a hidden folder) counts too. */
  const anyScanJob = () =>
    ctx.jobs
      .list()
      .some((j) => j.type === 'scan' && (j.status === 'queued' || j.status === 'running'));
  const enqueue = (input: ScanInput): string | null => {
    const root = scanRoots().find((r) => r.id === input.rootId);
    if (!root) return null;
    const current = activeJob(input.rootId);
    if (current && !input.start) return current;
    const job = ctx.jobs.enqueue<ScanInput>('scan', input, {
      title: input.start
        ? `Scan de « ${input.start.split('/').pop()} »`
        : `Scan de « ${path.basename(root.path) || root.path} »`,
    });
    if (!input.start) running.set(input.rootId, job.id);
    return job.id;
  };

  ctx.jobs.define<ScanInput, unknown>(
    'scan',
    async (job) => {
      await refreshOneDrive();
      const root = scanRoots().find((r) => r.id === job.input.rootId);
      if (!root) return { skipped: 'dossier retiré de la liste' };
      const state = job.state as { scanId?: string } | null;
      const scanId = state?.scanId ?? newId();
      job.checkpoint({ scanId });
      try {
        const result = await scanner.scan(root, {
          mode: job.input.mode,
          start: job.input.start,
          scanId,
          signal: job.signal,
          onDir: (done, total, rel) =>
            job.step(done, total !== null && total >= done ? total : null, {
              unit: 'dossiers',
              current: rel,
            }),
          onProblem: (item, reason) => job.problem(item, reason),
        });
        if (!job.input.start) {
          const now = new Date().toISOString();
          const done = !result.cancelled && !result.missing;
          ctx.db
            .prepare(
              `INSERT INTO ${scans} (root_id, last_scan_at, last_full_at, last_scan_id, missing, error, updated_at)
               VALUES (?, ?, ?, ?, ?, NULL, ?)
               ON CONFLICT(root_id) DO UPDATE SET
                 last_scan_at = COALESCE(excluded.last_scan_at, last_scan_at),
                 last_full_at = COALESCE(excluded.last_full_at, last_full_at),
                 last_scan_id = COALESCE(excluded.last_scan_id, last_scan_id),
                 missing = excluded.missing, updated_at = excluded.updated_at`,
            )
            .run(
              root.id,
              done ? now : null,
              done && job.input.mode === 'full' ? now : null,
              done ? scanId : null,
              result.missing ? 1 : 0,
              now,
            );
        }
        if (result.missing)
          job.problem(
            root.path,
            'Dossier introuvable (renommé, disque débranché ?) : ses données sont gardées',
          );
        return result;
      } finally {
        scanReader?.close();
        scanReader = null;
        // After this job's own end (its status), so `scanning()` is false for the last one.
        setImmediate(indexChanged);
      }
    },
    { resumable: true },
  );

  // ---- Change tracking (fs.watch) and safety scans ----
  let refreshing: Promise<unknown> = Promise.resolve();
  const tracker = new ChangeTracker({
    onDirs: (rootId, rels) => {
      refreshing = refreshing.then(async () => {
        const root = scanRoots().find((r) => r.id === rootId);
        if (!root) return;
        for (const rel of rels) {
          const r = await scanner
            .scan(root, { mode: 'full', start: rel, recursive: false, scanId: newId() })
            .catch((e: unknown) => {
              ctx.logger.warn(`Suivi : « ${rel} » non relu (${String(e)})`);
              return null;
            });
          for (const d of r?.newDirs ?? []) enqueue({ rootId, mode: 'full', start: d });
        }
        ctx.events.emit('changed', { rootId });
        indexChanged();
      });
    },
    onLost: (rootId, reason) => {
      ctx.logger.info(`Suivi : ${reason}, nouveau scan rapide`);
      enqueue({ rootId, mode: 'quick' });
    },
    warn: (m) => ctx.logger.warn(m),
    debounceMs: Number(process.env.TOOLBOX_FICHIERS_DEBOUNCE_MS) || undefined,
  });
  ctx.onShutdown(() => tracker.close());

  const lastOf = (rootId: string) =>
    ctx.db.prepare(`SELECT * FROM ${scans} WHERE root_id = ?`).get(rootId) as
      { last_scan_at: string | null; last_full_at: string | null; missing: number } | undefined;

  /** The daily safety scan (full), and at a start a quick one when the last is recent. */
  const safety = (atStart: boolean) => {
    if (paused()) return;
    for (const r of scanRoots()) {
      const last = lastOf(r.id);
      const full = last?.last_full_at ? Date.parse(last.last_full_at) : 0;
      if (Date.now() - full > DAY_MS) enqueue({ rootId: r.id, mode: 'full' });
      else if (atStart) enqueue({ rootId: r.id, mode: 'quick' });
    }
  };
  // The previews' URLs (signed one file at a time, after contentReadable) need the folders allowed.
  const allowed = new Map<string, { path: string; withdraw: () => void }>();
  const allowPreviews = () => {
    const live = scanRoots();
    for (const [id, a] of allowed)
      if (!live.some((r) => r.id === id && r.path === a.path)) {
        a.withdraw();
        allowed.delete(id);
      }
    for (const r of live)
      if (!allowed.has(r.id) && ctx.files.allowMediaRoot)
        allowed.set(r.id, {
          path: r.path,
          // v0.52.2 (ADR 0071): contentReadable again on EVERY request of a preview's
          // URL (a video's Range requests included): a file that became « en ligne
          // uniquement » after its URL was signed is never served (never downloaded).
          withdraw: ctx.files.allowMediaRoot(r.path, {
            check: async (file) => (await guard.contentReadable(file)).ok,
          }),
        });
  };
  allowPreviews();
  const follow = () => tracker.sync(scanRoots(), paused() || !auto);

  if (auto) {
    // v0.53.2: once the server answers (the page first), never during the loading.
    ctx.onStarted(() =>
      refreshOneDrive().then(() => {
        follow();
        safety(true);
      }),
    );
    ctx.scheduler.schedule('safety-scan', { everyMinutes: 60 }, async () => {
      await refreshOneDrive();
      safety(false);
    });
  }
  ctx.settings.onChange((key) => {
    if (key !== 'paused') return;
    follow();
    if (!paused()) safety(true);
  });

  // ---- Routes ----
  const rowOf = (id: string): EntryRow & { rootPath: string; oneDrive: boolean } => {
    const row = ctx.db
      .prepare(`SELECT * FROM ${entries} WHERE id = ? AND deleted_at IS NULL`)
      .get(id) as EntryRow | undefined;
    const root = row && scanRoots().find((r) => r.id === row.root_id);
    if (!row || !root) throw new HttpError(404, 'Fichier introuvable (le scan ne le connaît plus)');
    return { ...row, rootPath: root.path, oneDrive: root.oneDrive };
  };
  const absOf = (rootPath: string, rel: string) =>
    rel ? path.join(rootPath, ...rel.split('/')) : rootPath;

  ctx.routes.get('/scan', (): ScanStateDto => {
    const counts = new Map(
      (
        ctx.db
          .prepare(
            `SELECT root_id, SUM(is_dir = 0) AS files, SUM(is_dir = 1) AS dirs, SUM(CASE WHEN is_dir = 0 THEN size ELSE 0 END) AS bytes
             FROM ${entries} WHERE deleted_at IS NULL GROUP BY root_id`,
          )
          .all() as { root_id: string; files: number; dirs: number; bytes: number }[]
      ).map((c) => [c.root_id, c]),
    );
    const probs = new Map(
      (
        ctx.db.prepare(`SELECT root_id, COUNT(*) AS n FROM ${problems} GROUP BY root_id`).all() as {
          root_id: string;
          n: number;
        }[]
      ).map((p) => [p.root_id, p.n]),
    );
    return {
      paused: paused(),
      watching: tracker.watching,
      roots: scanRoots().map((r) => {
        const last = lastOf(r.id);
        const c = counts.get(r.id);
        return {
          id: r.id,
          path: r.path,
          name: path.basename(r.path) || r.path,
          missing: last?.missing === 1,
          oneDrive: r.oneDriveRoot,
          lastScanAt: last?.last_scan_at ?? null,
          lastFullAt: last?.last_full_at ?? null,
          files: c?.files ?? 0,
          dirs: Math.max(0, (c?.dirs ?? 0) - 1),
          bytes: c?.bytes ?? 0,
          problems: probs.get(r.id) ?? 0,
          jobId: activeJob(r.id),
        };
      }),
    };
  });

  /** « Scanner maintenant » (a click): every folder, or one. */
  ctx.routes.post('/scan', async (request) => {
    await refreshOneDrive();
    const rootId = (request.body as { rootId?: unknown } | undefined)?.rootId;
    const targets = scanRoots().filter((r) => rootId === undefined || r.id === rootId);
    if (!targets.length) throw new HttpError(404, 'Dossier introuvable dans la liste');
    return { jobIds: targets.map((r) => enqueue({ rootId: r.id, mode: 'full' })) };
  });

  /** The problems, sorted by kind then by folder (v0.52.3). */
  ctx.routes.get('/problems', (): ProblemGroup[] => {
    const byId = new Map(scanRoots().map((r) => [r.id, r]));
    const rows = ctx.db
      .prepare(`SELECT id, root_id, rel, parent_rel, kind, reason, at FROM ${problems}`)
      .all() as {
      id: string;
      root_id: string;
      rel: string;
      parent_rel: string | null;
      kind: ProblemKind;
      reason: string;
      at: string;
    }[];
    const items: ProblemItem[] = [];
    for (const p of rows) {
      const root = byId.get(p.root_id);
      if (!root) continue;
      const parent = p.parent_rel ?? p.rel.split('/').slice(0, -1).join('/');
      items.push({
        id: p.id,
        path: absOf(root.path, p.rel),
        folder: absOf(root.path, parent),
        root: root.path,
        kind: p.kind,
        label: PROBLEM_LABEL[p.kind] ?? p.kind,
        reason: p.reason,
        at: p.at,
      });
    }
    return groupProblems(items);
  });

  /**
   * v0.53.4: the tree loaded on demand — never the whole list of folders (51 000
   * folders took 1.5 s of the engine at each reading, read again every 3 s
   * while a task ran: every click waited). Answers each scanned folder, its
   * sub-folders, those of the folders open in the tree (`open`: entry ids,
   * comma-separated) and those of every folder from the top down to the one
   * shown (`reveal`: `<rootId>/<rel>`); each with `hasKids`. No totals (the
   * map has its own). Not listed: inside a project, under a « Fin de route »,
   * set aside, masked, hidden (name or attribute) unless `hidden=1`.
   */
  ctx.routes.get('/tree', (request) => {
    const q = request.query as { hidden?: string; open?: string; reveal?: string };
    const showHidden = q.hidden === '1';
    const openIds = new Set((q.open ?? '').split(',').filter(Boolean).slice(0, 2000));
    const reveal = q.reveal ? /^([^/]+)\/?(.*)$/.exec(q.reveal) : null;
    const out: FolderNodeDto[] = [];
    const rootRow = ctx.db.prepare(
      `SELECT id, rel, name, project FROM ${entries}
       WHERE root_id = ? AND rel = '' AND is_dir = 1 AND deleted_at IS NULL`,
    );
    const kidsOf = ctx.db.prepare(
      `SELECT e.id, e.rel, e.name, e.project, e.attrs, e.set_aside,
         EXISTS (SELECT 1 FROM ${entries} c WHERE c.root_id = e.root_id AND c.parent_rel = e.rel
           AND c.is_dir = 1 AND c.deleted_at IS NULL AND c.link = 0 AND c.in_project = 0
           AND (? OR c.set_aside = 0)) AS kids
       FROM ${entries} e
       WHERE e.root_id = ? AND e.parent_rel = ? AND e.is_dir = 1 AND e.deleted_at IS NULL
         AND e.link = 0 AND e.in_project = 0 AND e.rel <> ''`,
    );
    const relOfId = ctx.db.prepare(
      `SELECT root_id, rel FROM ${entries} WHERE id = ? AND is_dir = 1 AND deleted_at IS NULL`,
    );
    const opened = new Map<string, Set<string>>();
    const want = (rootId: string, rel: string) => {
      const set = opened.get(rootId) ?? new Set<string>();
      set.add(rel);
      opened.set(rootId, set);
    };
    for (const id of openIds) {
      const row = relOfId.get(id) as { root_id: string; rel: string } | undefined;
      if (row) want(row.root_id, row.rel);
    }
    if (reveal) {
      const parts = (reveal[2] ?? '').split('/').filter(Boolean);
      for (let k = 0; k <= parts.length; k++) want(reveal[1]!, parts.slice(0, k).join('/'));
    }
    for (const root of scanRoots()) {
      const top = rootRow.get(root.id) as
        { id: string; rel: string; name: string; project: string | null } | undefined;
      if (!top) continue;
      const hidden = hiddenOf(root.id);
      const isUserHidden = (rel: string) =>
        hidden.some((h) => rel === h || rel.startsWith(`${h}/`));
      const ends = endsOf(ctx.db, root.id);
      const stars = starsOf(ctx.db, root.id);
      out.push({
        id: top.id,
        rootId: root.id,
        parentId: null,
        name: path.basename(root.path) || root.path,
        rel: '',
        project: top.project,
        hiddenName: false,
        userHidden: false,
        endOfRoute: ends.has(top.id),
        hasKids: true,
        favorite: stars.favorites.has(top.id),
        quiet: false,
      });
      const ids = new Map<string, string>([['', top.id]]);
      const rels = [...new Set(['', ...(opened.get(root.id) ?? [])])].sort(
        (a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b),
      );
      for (const rel of rels) {
        const parentId = ids.get(rel);
        // Only under a folder listed here (its parents open), never under a « Fin de route ».
        if (!parentId || (rel !== '' && ends.has(parentId))) continue;
        const kids = kidsOf.all(showHidden ? 1 : 0, root.id, rel) as {
          id: string;
          rel: string;
          name: string;
          project: string | null;
          attrs: number | null;
          set_aside: number;
          kids: number;
        }[];
        for (const d of kids) {
          const userHidden = isUserHidden(d.rel);
          const hiddenName = isHiddenName(d.name, false) || hiddenAttr(d.attrs);
          if (!showHidden && (userHidden || hiddenName || d.set_aside)) continue;
          const endOfRoute = ends.has(d.id);
          ids.set(d.rel, d.id);
          out.push({
            id: d.id,
            rootId: root.id,
            parentId,
            name: d.name,
            rel: d.rel,
            project: d.project,
            hiddenName,
            userHidden,
            endOfRoute,
            hasKids: d.kids === 1 && !endOfRoute,
            favorite: stars.favorites.has(d.id),
            quiet: stars.quiet.has(d.id),
          });
        }
      }
    }
    return out;
  });

  /** The rings map around one folder: the displayed levels only, totals summed (v0.52.3). */
  ctx.routes.get('/rings', (request): RingsDto => {
    const q = request.query as {
      root?: string;
      rel?: string;
      depth?: string;
      by?: string;
      hidden?: string;
    };
    const root = scanRoots().find((r) => r.id === q.root);
    if (!root) throw new HttpError(404, 'Dossier scanné introuvable');
    const rel = (q.rel ?? '').split('/').filter(Boolean).join('/');
    if (rel.split('/').includes('..')) throw new HttpError(400, 'Chemin invalide');
    return ringsOf(ctx.db, {
      root,
      rel,
      depth: Number(q.depth) || 3,
      by: q.by === 'size' ? 'size' : q.by === 'count' ? 'count' : 'balanced',
      showHidden: q.hidden === '1',
      userHidden: hiddenOf(root.id),
    });
  });

  /** One folder's entries (sub-folders and files), for the folder view. */
  ctx.routes.get('/folder', (request): FolderDto => {
    const q = request.query as { root?: string; rel?: string; hidden?: string };
    const root = scanRoots().find((r) => r.id === q.root);
    if (!root) throw new HttpError(404, 'Dossier scanné introuvable');
    const rel = (q.rel ?? '').split('/').filter(Boolean).join('/');
    if (rel.split('/').includes('..')) throw new HttpError(400, 'Chemin invalide');
    const showHidden = q.hidden === '1';
    const hidden = hiddenOf(root.id);
    const isUserHidden = (r: string) => hidden.some((h) => r === h || r.startsWith(`${h}/`));
    const self = ctx.db
      .prepare(`SELECT * FROM ${entries} WHERE root_id = ? AND rel = ? AND deleted_at IS NULL`)
      .get(root.id, rel) as EntryRow | undefined;
    const rows = ctx.db
      .prepare(
        `SELECT * FROM ${entries} WHERE root_id = ? AND parent_rel = ? AND deleted_at IS NULL`,
      )
      .all(root.id, rel) as EntryRow[];
    const crumbs = [{ rel: '', name: path.basename(root.path) || root.path }];
    const parts = rel ? rel.split('/') : [];
    parts.forEach((name, i) => crumbs.push({ rel: parts.slice(0, i + 1).join('/'), name }));
    const list: EntryDto[] = [];
    const ends = endsOf(ctx.db, root.id);
    const stars = starsOf(ctx.db, root.id);
    for (const r of rows) {
      const userHidden = isUserHidden(r.rel);
      const hidden =
        hiddenAttr(r.attrs) ||
        (r.is_dir === 1 && isHiddenName(r.name, r.in_project === 1)) ||
        (r.is_dir === 0 && r.name.startsWith('.'));
      if (!showHidden && (userHidden || hidden)) continue;
      list.push({
        id: r.id,
        name: r.name,
        ext: r.ext,
        dir: r.is_dir === 1,
        size: r.size,
        mtime: r.mtime_ms === null ? null : new Date(r.mtime_ms).toISOString(),
        onlineOnly: r.online_only === 1,
        link: r.link === 1,
        project: r.project,
        setAside: r.set_aside === 1,
        hidden,
        userHidden,
        readonly: r.readonly === 1,
        labels: [],
        endOfRoute: ends.has(r.id),
        favorite: stars.favorites.has(r.id),
        quiet: stars.quiet.has(r.id),
      });
    }
    if (labelsOf && list.length) {
      const labels = labelsOf(
        root.id,
        rel,
        list.map((e) => e.id),
      );
      for (const e of list) e.labels = labels.get(e.id) ?? [];
    }
    return {
      rootId: root.id,
      rootPath: root.path,
      rel,
      path: absOf(root.path, rel),
      crumbs,
      exists: Boolean(self),
      userHidden: isUserHidden(rel),
      setAside: self?.set_aside === 1,
      entries: list,
      self: self
        ? {
            id: self.id,
            project: self.project,
            endOfRoute: ends.has(self.id),
            inProject: self.in_project === 1,
          }
        : null,
    };
  });

  /** A preview's URL — only through contentReadable (never for a file « en ligne uniquement »). */
  ctx.routes.get('/entries/:id/preview', async (request) => {
    const row = rowOf(uuidParam(request.params));
    if (row.is_dir) throw new HttpError(400, 'Un dossier n’a pas d’aperçu');
    return previewUrl(ctx, guard, absOf(row.rootPath, row.rel));
  });

  ctx.routes.get('/tools', () => ({ vscode: findVsCode() !== null }));

  /** « Ouvrir » (open-rules.ts decides on the screen; the same rules are enforced here). */
  ctx.routes.post('/entries/:id/open', async (request) => {
    const row = rowOf(uuidParam(request.params));
    const body = (request.body ?? {}) as {
      runnable?: unknown;
      download?: unknown;
      vscode?: unknown;
    };
    const abs = absOf(row.rootPath, row.rel);
    if (row.is_dir) {
      if (body.vscode === true) return openFolderInVsCode(ctx, abs, row.oneDrive, findVsCode());
      return openFolder(ctx, abs);
    }
    return openFile(ctx, guard, abs, {
      runnable: body.runnable === true,
      download: body.download === true,
      vscode: findVsCode(),
    });
  });

  /** « Afficher dans l'Explorateur »: the file selected, nothing read. */
  ctx.routes.post('/entries/:id/reveal', (request) => {
    const row = rowOf(uuidParam(request.params));
    ctx.files.reveal(absOf(row.rootPath, row.rel));
    return { ok: true };
  });

  // ---- « Ne pas afficher ni scanner » ----
  const hiddenList = (): HiddenDto[] => {
    const byId = new Map(scanRoots().map((r) => [r.id, r]));
    return (
      ctx.db
        .prepare(
          `SELECT id, root_id, rel FROM ${hiddenTable} WHERE deleted_at IS NULL ORDER BY rel`,
        )
        .all() as { id: string; root_id: string; rel: string }[]
    )
      .filter((h) => byId.has(h.root_id))
      .map((h) => ({
        id: h.id,
        rootId: h.root_id,
        rel: h.rel,
        path: absOf(byId.get(h.root_id)!.path, h.rel),
      }));
  };
  ctx.routes.get('/hidden', () => hiddenList());
  ctx.routes.post('/hidden', (request) => {
    const body = (request.body ?? {}) as { rootId?: unknown; rel?: unknown };
    const root = scanRoots().find((r) => r.id === body.rootId);
    const rel = typeof body.rel === 'string' ? body.rel.split('/').filter(Boolean).join('/') : '';
    if (!root) throw new HttpError(404, 'Dossier scanné introuvable');
    if (!rel)
      throw new HttpError(400, 'Un dossier scanné se retire de la liste, il ne se masque pas');
    const now = new Date().toISOString();
    const existing = ctx.db
      .prepare(`SELECT id FROM ${hiddenTable} WHERE root_id = ? AND rel = ?`)
      .get(root.id, rel) as { id: string } | undefined;
    const id = existing?.id ?? newId();
    if (existing)
      ctx.db
        .prepare(`UPDATE ${hiddenTable} SET deleted_at = NULL, updated_at = ? WHERE id = ?`)
        .run(now, id);
    else
      ctx.db
        .prepare(
          `INSERT INTO ${hiddenTable} (id, created_at, updated_at, root_id, rel) VALUES (?, ?, ?, ?, ?)`,
        )
        .run(id, now, now, root.id, rel);
    return { id, hidden: hiddenList() };
  });
  /** Shown and scanned again (« Annuler », or Réglages): its folder is scanned. */
  ctx.routes.delete('/hidden/:id', (request) => {
    const id = uuidParam(request.params);
    const row = ctx.db.prepare(`SELECT root_id, rel FROM ${hiddenTable} WHERE id = ?`).get(id) as
      { root_id: string; rel: string } | undefined;
    if (!row) throw new HttpError(404, 'Introuvable');
    const now = new Date().toISOString();
    ctx.db
      .prepare(`UPDATE ${hiddenTable} SET deleted_at = ?, updated_at = ? WHERE id = ?`)
      .run(now, now, id);
    if (!paused()) enqueue({ rootId: row.root_id, mode: 'full', start: row.rel });
    return { hidden: hiddenList() };
  });

  return {
    guard,
    roots: scanRoots,
    hiddenOf,
    scanning: anyScanJob,
    paused,
    onIndexChanged: (l) => changedListeners.push(l),
    decorate: (fn) => {
      labelsOf = fn;
    },
    exclusive: <T>(fn: () => Promise<T>): Promise<T> => {
      const run = refreshing.then(fn);
      refreshing = run.catch(() => undefined);
      return run;
    },
    changed: (rootIds) => {
      for (const rootId of new Set(rootIds)) ctx.events.emit('changed', { rootId });
      indexChanged();
    },
    rootsChanged: (added) => {
      allowPreviews();
      // v0.53.2: queued at once (the job reads OneDrive's places itself before
      // scanning), so a scan of the added folder is never left waiting on PowerShell.
      if (added && !paused()) enqueue({ rootId: added, mode: 'full' });
      void refreshOneDrive().then(() => {
        // v0.52.3: ToolBox may have closed meanwhile (OneDrive's places read by PowerShell).
        if (closed) return;
        if (auto) follow();
      });
    },
  };
}
