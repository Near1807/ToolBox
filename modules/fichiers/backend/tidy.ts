// v0.53.1 (ADR 0074): « À ranger » — the downloads (DownloadWatcher, OFF by
// default) and the files sent by Windows (clic droit « Ranger dans ToolBox »,
// « Envoyer vers », ctx.ui.receiveFiles) in ONE tidying window:
// - a proposed folder for each, with its reason (shared/tidy.ts): nothing is
//   written by a proposal; no clue, no proposal;
// - « Ranger », « Ranger dans… », « Pour tous » (all or nothing): an action of
//   actions.ts (switch « Autoriser les actions sur les fichiers », journal,
//   « Annuler » back to where it came from), only on Thomas's click;
// - the labels he accepts set on the file put away;
// - each tidying teaches (shared/learn.ts: confirmed or corrected);
// - a duplicate (same fingerprint in the proposed folder) is said, and
//   « Mettre ce téléchargement à la Corbeille » offered: a click, never alone.
// Every content read (fingerprint, Windows' mark) goes through content.ts.
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  HttpError,
  newId,
  uuidParam,
  type FileProvenance,
  type ModuleContext,
} from '@hub/sdk/core';
import type { AgendaService } from '../../agenda/contract';
import type { FolderRef } from '../shared/deduce';
import { lessonsOf, type LearnedRule, type RuleKind } from '../shared/learn';
import { addOps, type LabelOp } from '../shared/labels';
import {
  siteOf,
  tidyProposal,
  type TidyItemDto,
  type TidyListDto,
  type TidyOrder,
  type TidyStateDto,
} from '../shared/tidy';
import type { LabelFamily } from '../shared/types';
import { nodeVolumeOf, type FileActions } from './actions';
import type { LabelStore } from './labels';
import { DownloadWatcher, NOTIFY_SETTING } from './downloads';
import { isInside, isRemovable } from './places';
import type { ScanHandle } from './scanning';

/** A batch of files sent by Windows (kept 24 h, in memory: nothing written). */
interface Batch {
  at: number;
  paths: string[];
}

const DAY_MS = 24 * 3_600_000;

export function registerTidy(
  ctx: ModuleContext,
  scan: ScanHandle,
  actions: FileActions,
  labels: LabelStore,
): DownloadWatcher {
  const watcher = new DownloadWatcher(ctx, scan.guard);
  const entries = ctx.db.table('entries');
  const rulesTable = ctx.db.table('rules');
  const batches = new Map<string, Batch>();

  // The Downloads folder allowed (its duplicates to the Recycle Bin, on a click) while followed.
  let withdraw: (() => void) | null = null;
  let allowedDir: string | null = null;
  const allowDownloads = () => {
    const dir = watcher.enabled() ? watcher.folder() : null;
    if (dir === allowedDir) return;
    withdraw?.();
    withdraw = null;
    allowedDir = dir;
    if (dir && ctx.files.allowMediaRoot)
      withdraw = ctx.files.allowMediaRoot(dir, {
        check: async (file) => (await scan.guard.looseReadable(file)).ok,
      });
  };
  allowDownloads();
  // v0.53.2: following the downloads starts once the server answers.
  ctx.onStarted(() => watcher.start());
  ctx.onShutdown(async () => {
    withdraw?.();
    await watcher.stop();
  });

  // A file put back by « Annuler »: in Téléchargements, it is proposed again.
  actions.onLooseBack((f) => {
    const dir = watcher.folder();
    if (watcher.enabled() && dir && path.dirname(path.resolve(f.path)) === dir)
      watcher.back(f.path, f.size, f.mtimeMs, null);
  });

  // ---- What the proposals need (read from the base; nothing written) ----

  /** The folders of the scanned folders (none hidden, recreatable, linked, nor inside a project). */
  const folders = (): FolderRef[] => {
    const roots = scan.roots();
    const top = new Map(roots.map((r) => [r.id, path.basename(r.path) || r.path]));
    const rows = ctx.db
      .prepare(
        `SELECT id, root_id, rel FROM ${entries} WHERE is_dir = 1 AND deleted_at IS NULL AND link = 0 AND set_aside = 0 AND in_project = 0 AND substr(rel, 1, 1) <> char(0) LIMIT 50000`,
      )
      .all() as { id: string; root_id: string; rel: string }[];
    const out: FolderRef[] = [];
    for (const r of rows) {
      const t = top.get(r.root_id);
      if (!t) continue;
      if (scan.hiddenOf(r.root_id).some((h) => r.rel === h || r.rel.startsWith(`${h}/`))) continue;
      out.push({ id: r.id, path: [t, ...(r.rel ? r.rel.split('/') : [])] });
    }
    return out;
  };

  const rules = (): LearnedRule[] =>
    ctx.db
      .prepare(
        `SELECT id, kind, key, value, hits, misses FROM ${rulesTable} WHERE deleted_at IS NULL`,
      )
      .all() as LearnedRule[];

  const courses = () => {
    try {
      return ctx.services.optional<AgendaService>('agenda')?.courses() ?? [];
    } catch {
      return [];
    }
  };

  // Fingerprints and marks, kept while the file is the same (size and date).
  const memo = new Map<string, { stamp: string; sha: string | null; site: unknown }>();
  const stampOf = (size: number, mtime: number) => `${size}:${Math.round(mtime)}`;

  /** The element of a folder and its path on disk (null: unknown or gone). */
  const folderAbs = (entryId: string): { rootId: string; rel: string; abs: string } | null => {
    const row = ctx.db
      .prepare(
        `SELECT root_id, rel FROM ${entries} WHERE id = ? AND is_dir = 1 AND deleted_at IS NULL`,
      )
      .get(entryId) as { root_id: string; rel: string } | undefined;
    const root = row && scan.roots().find((r) => r.id === row.root_id);
    if (!row || !root) return null;
    return {
      rootId: row.root_id,
      rel: row.rel,
      abs: row.rel ? path.join(root.path, ...row.rel.split('/')) : root.path,
    };
  };

  /** An identical file (same fingerprint) in the proposed folder; contents read through contentReadable. */
  const duplicateIn = async (
    folderId: string,
    size: number,
    sha: string | null,
    where: string[],
  ): Promise<TidyItemDto['duplicate']> => {
    if (!sha) return null;
    const f = folderAbs(folderId);
    if (!f) return null;
    const same = ctx.db
      .prepare(
        `SELECT name, size, mtime_ms FROM ${entries} WHERE root_id = ? AND parent_rel = ? AND is_dir = 0 AND size = ? AND online_only = 0 AND deleted_at IS NULL LIMIT 5`,
      )
      .all(f.rootId, f.rel, size) as { name: string; size: number; mtime_ms: number | null }[];
    for (const s of same) {
      const abs = path.join(f.abs, s.name);
      const key = `scanned:${abs}`;
      const stamp = stampOf(s.size, s.mtime_ms ?? 0);
      let hit = memo.get(key);
      if (hit?.stamp !== stamp) {
        hit = { stamp, sha: await scan.guard.fingerprintScanned(abs), site: null };
        memo.set(key, hit);
      }
      if (hit.sha === sha) return { name: s.name, where: where.join(' › ') };
    }
    return null;
  };

  /** Why nothing can be done with a file sent by Windows (null: it can be put away). */
  const refusalOf = async (abs: string, rootVolumes: Set<string>): Promise<string | null> => {
    let st;
    try {
      st = statSync(abs);
    } catch {
      return 'Introuvable : il a été déplacé ou supprimé.';
    }
    if (!st.isFile())
      return 'Ce n’est pas un fichier : seuls les fichiers se rangent ici (un dossier : « Déplacer vers… » une fois dans un dossier scanné).';
    if (scan.roots().some((r) => isInside(abs, r.path)))
      return 'Déjà dans un dossier scanné : ouvre-le dans Fichiers et utilise « Déplacer vers… ».';
    if ((await isRemovable(path.dirname(abs))) === true)
      return 'Sur un disque amovible : ToolBox n’y fait aucune action. Rien n’a été fait.';
    const volume = await nodeVolumeOf(path.dirname(abs)).catch(() => null);
    if (volume && rootVolumes.size && !rootVolumes.has(volume))
      return 'Sur un autre disque que tes dossiers scannés : ranger d’un disque à l’autre demande une copie vérifiée, qui arrivera avec la version 0.54.0. Rien n’a été fait.';
    return null;
  };

  /** The item as the screen shows it: proposal, labels, duplicate (nothing written). */
  const itemOf = async (
    abs: string,
    known: { sha: string | null } | null,
    ctxt: {
      folders: FolderRef[];
      rules: LearnedRule[];
      courses: ReturnType<typeof courses>;
      downloads: string | null;
      rootVolumes: Set<string>;
      loose: boolean;
    },
  ): Promise<TidyItemDto> => {
    const name = path.basename(abs);
    let size = 0;
    let mtime = 0;
    try {
      const st = statSync(abs);
      size = st.size;
      mtime = st.mtimeMs;
    } catch {
      // Refused below.
    }
    const refusal = ctxt.loose ? await refusalOf(abs, ctxt.rootVolumes) : null;
    const stamp = stampOf(size, mtime);
    let m = memo.get(abs);
    if (!refusal && m?.stamp !== stamp) {
      m = {
        stamp,
        sha: known?.sha ?? (await scan.guard.fingerprintLoose(abs)),
        site: await scan.guard.provenanceLoose(abs, (f) => ctx.files.provenance(f)),
      };
      memo.set(abs, m);
    }
    const provenance = (m?.site ?? null) as FileProvenance | null;
    const proposal = refusal
      ? { folder: null, labels: [], site: null }
      : tidyProposal({
          name,
          provenance,
          fileDate: mtime ? new Date(mtime).toISOString() : null,
          folders: ctxt.folders,
          courses: ctxt.courses,
          rules: ctxt.rules,
        });
    const duplicate = proposal.folder
      ? await duplicateIn(proposal.folder.entryId, size, m?.sha ?? null, proposal.folder.path)
      : null;
    return {
      path: abs,
      name,
      size,
      modifiedAt: new Date(mtime || 0).toISOString(),
      site: proposal.site,
      folder: proposal.folder,
      labels: proposal.labels,
      duplicate,
      canTrash: Boolean(
        !refusal && ctxt.downloads && path.dirname(abs) === ctxt.downloads && watcher.enabled(),
      ),
      refusal,
    };
  };

  const batchOf = (id: string | null): Batch | null => {
    if (!id) return null;
    const b = batches.get(id);
    if (!b) throw new HttpError(404, 'Ces fichiers ne sont plus en attente (plus de 24 h).');
    return b;
  };

  /** The paths a request may name: the pending downloads, or those of its batch. */
  const allowedPaths = (batch: string | null): Set<string> => {
    const b = batchOf(batch);
    if (b) return new Set(b.paths);
    return new Set(watcher.pending().map((r) => r.path));
  };

  const list = async (batch: string | null): Promise<TidyListDto> => {
    const b = batchOf(batch);
    if (!b) await watcher.poll();
    const rootVolumes = new Set<string>();
    for (const r of scan.roots())
      if (existsSync(r.path)) rootVolumes.add(await nodeVolumeOf(r.path).catch(() => ''));
    const c = {
      folders: folders(),
      rules: rules(),
      courses: courses(),
      downloads: watcher.enabled() ? watcher.folder() : null,
      rootVolumes,
      loose: Boolean(b),
    };
    const items: TidyItemDto[] = [];
    if (b) for (const p of b.paths) items.push(await itemOf(p, null, c));
    else for (const r of watcher.pending()) items.push(await itemOf(r.path, { sha: r.sha256 }, c));
    return {
      watching: watcher.enabled(),
      actions: actions.enabled(),
      folder: watcher.folder(),
      waiting: b ? 0 : watcher.waiting(),
      items,
      batch: b ? batch : null,
    };
  };

  /** Each tidying teaches: the rule of Thomas's choice confirmed, the others of that key corrected. */
  const learn = (order: TidyOrder, site: string | null) => {
    const ext = order.path.includes('.')
      ? order.path.slice(order.path.lastIndexOf('.') + 1).toLowerCase()
      : '';
    const nature = order.labels.find((l) => l.family === 'nature')?.value ?? null;
    const now = new Date().toISOString();
    for (const l of lessonsOf({
      name: path.basename(order.path),
      site,
      ext,
      folderId: order.target.entryId,
      nature,
    })) {
      ctx.db
        .prepare(
          `UPDATE ${rulesTable} SET misses = misses + 1, updated_at = ? WHERE kind = ? AND key = ? AND value <> ? AND deleted_at IS NULL`,
        )
        .run(now, l.kind, l.key, l.value);
      ctx.db
        .prepare(
          `INSERT INTO ${rulesTable} (id, created_at, updated_at, deleted_at, kind, key, value, hits, misses)
           VALUES (?, ?, ?, NULL, ?, ?, ?, 1, 0)
           ON CONFLICT (kind, key, value) DO UPDATE SET hits = hits + 1, updated_at = excluded.updated_at`,
        )
        .run(newId(), now, now, l.kind satisfies RuleKind, l.key, l.value);
    }
  };

  const ordersOf = (body: unknown): TidyOrder[] => {
    const raw = (body as { items?: unknown } | undefined)?.items;
    if (!Array.isArray(raw) || !raw.length || raw.length > 500)
      throw new HttpError(400, 'Fichiers à ranger attendus (500 au plus)');
    return raw.map((x) => {
      const o = x as Partial<TidyOrder>;
      const entryId = uuidParam({ id: o.target?.entryId });
      if (typeof o.path !== 'string') throw new HttpError(400, 'Chemin attendu');
      const labels = Array.isArray(o.labels)
        ? o.labels
            .filter(
              (l): l is { family: LabelFamily; value: string } =>
                typeof l?.family === 'string' &&
                typeof l?.value === 'string' &&
                l.value.trim() !== '',
            )
            .slice(0, 20)
        : [];
      return { path: path.resolve(o.path), target: { entryId }, labels };
    });
  };

  // ---- Routes ----

  ctx.routes.get('/tidy/state', (): TidyStateDto => ({
    watching: watcher.enabled(),
    notify: ctx.settings.get<boolean>(NOTIFY_SETTING) === true,
    actions: actions.enabled(),
    folder: watcher.folder(),
    count: watcher.pending().length,
  }));

  /** Réglages › Fichiers: « Proposer de ranger mes téléchargements » (a click). */
  ctx.routes.post('/tidy/watch', (request) => {
    const on = (request.body as { on?: unknown } | undefined)?.on;
    if (typeof on !== 'boolean') throw new HttpError(400, '« on » attendu (vrai ou faux)');
    watcher.setEnabled(on);
    allowDownloads();
    ctx.logger.info(
      on
        ? 'Fichiers : proposer de ranger les téléchargements ALLUMÉ (clic de Thomas)'
        : 'Fichiers : proposer de ranger les téléchargements éteint',
    );
    return { watching: watcher.enabled() };
  });
  ctx.routes.post('/tidy/notify', (request) => {
    const on = (request.body as { on?: unknown } | undefined)?.on;
    if (typeof on !== 'boolean') throw new HttpError(400, '« on » attendu (vrai ou faux)');
    ctx.settings.set(NOTIFY_SETTING, on);
    return { notify: on };
  });

  ctx.routes.get('/tidy/items', (request) => {
    const batch = (request.query as { batch?: string }).batch;
    return list(batch ? uuidParam({ id: batch }) : null);
  });

  /** « Ranger », « Ranger dans… », « Pour tous »: all or nothing, on Thomas's click. */
  ctx.routes.post('/tidy/ranger', async (request) => {
    const body = (request.body ?? {}) as { batch?: unknown; numbered?: unknown };
    actions.requireEnabled();
    const batch = typeof body.batch === 'string' ? uuidParam({ id: body.batch }) : null;
    const orders = ordersOf(request.body);
    const allowed = allowedPaths(batch);
    for (const o of orders)
      if (!allowed.has(o.path))
        throw new HttpError(409, `« ${path.basename(o.path)} » n’est plus dans « À ranger ».`);
    const sites = new Map(
      orders.map((o) => [
        o.path,
        siteOf((memo.get(o.path)?.site ?? null) as FileProvenance | null),
      ]),
    );
    const result = await actions.tidyIn({
      items: orders.map((o) => ({ from: o.path, target: o.target })),
      numbered: body.numbered === true,
    });
    if (!result.ok) return result;
    // The labels accepted, on the files put away (Thomas's choice).
    const ops: LabelOp[] = [];
    orders.forEach((o, i) => {
      for (const l of o.labels) ops.push(...addOps(result.entryIds[i]!, l));
    });
    let labelError: string | null = null;
    if (ops.length)
      try {
        labels.apply(ops);
      } catch (error) {
        labelError = error instanceof Error ? error.message : String(error);
      }
    ctx.db.transaction(() => {
      for (const o of orders) learn(o, sites.get(o.path) ?? null);
    });
    watcher.ranged(orders.map((o) => o.path));
    const b = batchOf(batch);
    if (b) b.paths = b.paths.filter((p) => !orders.some((o) => o.path === p));
    return labelError
      ? { ...result, note: `Rangé, mais les étiquettes n’ont pas pu être posées : ${labelError}` }
      : result;
  });

  /** « Ignorer »: it leaves the list, nothing is done to the file. */
  ctx.routes.post('/tidy/ignore', (request) => {
    const body = (request.body ?? {}) as { paths?: unknown; batch?: unknown };
    const paths = Array.isArray(body.paths)
      ? body.paths.filter((p): p is string => typeof p === 'string').map((p) => path.resolve(p))
      : [];
    const batch = typeof body.batch === 'string' ? uuidParam({ id: body.batch }) : null;
    const b = batchOf(batch);
    if (b) b.paths = b.paths.filter((p) => !paths.includes(p));
    else watcher.ignore(paths);
    return { ok: true };
  });

  /** « Mettre ce téléchargement à la Corbeille » (a duplicate, after a click), with « Annuler ». */
  ctx.routes.post('/tidy/trash', async (request) => {
    const p = (request.body as { path?: unknown } | undefined)?.path;
    if (typeof p !== 'string') throw new HttpError(400, 'Chemin attendu');
    const abs = path.resolve(p);
    const dir = watcher.enabled() ? watcher.folder() : null;
    if (!dir || path.dirname(abs) !== dir || !allowedPaths(null).has(abs))
      throw new HttpError(409, 'Seul un téléchargement de « À ranger » se met à la Corbeille ici.');
    const r = await actions.trashLoose(abs);
    if (r.ok) watcher.ranged([abs]);
    return r;
  });

  // ---- Files sent by Windows: the same window, for that batch ----
  ctx.ui.receiveFiles((paths) => {
    const now = Date.now();
    for (const [k, b] of batches) if (now - b.at > DAY_MS) batches.delete(k);
    const id = newId();
    batches.set(id, { at: now, paths: paths.map((p) => path.resolve(p)) });
    return `/m/fichiers/a-ranger?batch=${id}`;
  });

  return watcher;
}
