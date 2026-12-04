// « Fichiers » (v0.52.0, Expérimental, ADR 0069): ToolBox as an interface on
// the REAL folders of the PC, where they are. Nothing is ever moved nor copied
// into ToolBox. v0.52.1 (ADR 0070): the scan, read only (scanning.ts: task,
// change tracking, tree, folder, preview through contentReadable). v0.52.2
// (ADR 0071): the search by name and in the content, Ctrl+K (searching.ts).
// The base:
// - « Dossiers scannés » (Réglages › Fichiers): Documents and Bureau by
//   default (where Windows says they are), add / remove (« Annuler ») /
//   reorder; refused: missing, removable disk, network, already included;
//   OneDrive signalled (nothing downloaded).
// - What the retired Coffre left (legacy.ts): its folder in ToolBox's data
//   and its « ToolBox-Coffre » on an old external disk, never touched without
//   a click and a confirmation.
// - Files sent by Windows (clic droit « Ranger dans ToolBox », « Envoyer
//   vers »): shown with a clear message, nothing done (rangement: v0.53.1).
// The rest of the engine moved from the Coffre (exclusions, git, copy,
// volumes, inner index, downloads…) is not wired yet: README, ADR 0069.
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  defineBackendModule,
  HttpError,
  newId,
  uuidParam,
  type ModuleContext,
} from '@hub/sdk/core';
import { TextProbe } from './content';
import { Legacy, type LegacyDto } from './legacy';
import { MIGRATIONS } from './migrations';
import { registerActions } from './acting';
import { registerLabels } from './labeling';
import { registerScan } from './scanning';
import { registerSearch } from './searching';
import { isInside, isRemovable, oneDriveOf, oneDriveRoots, refusal } from './places';

/** A scanned folder (fichiers__roots). */
interface RootRow {
  id: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  path: string;
  position: number;
  source: string;
  /** v0.52.2: « Lire aussi le contenu » (off by default). */
  read_content: number;
}

/** A scanned folder, as Réglages › Fichiers and the page show it. */
export interface RootDto {
  id: string;
  path: string;
  /** « documents », « desktop » (Windows' folder) or « chosen ». */
  source: string;
  /** Still there on this PC. */
  exists: boolean;
  /** The OneDrive folder that manages it, or null (signalled, never downloaded). */
  oneDrive: string | null;
  /** v0.52.2 (ADR 0071): « Lire aussi le contenu », off by default. */
  readContent: boolean;
}

/** The scanned folders, in order. */
function listRoots(ctx: ModuleContext, table: string): RootRow[] {
  return ctx.db
    .prepare(`SELECT * FROM ${table} WHERE deleted_at IS NULL ORDER BY position, created_at`)
    .all() as RootRow[];
}

/**
 * First start: Documents and Bureau, where Windows says they are (redirected
 * to OneDrive included), when they exist. Once only: a list Thomas emptied
 * stays empty (the removed rows are kept, deleted_at set).
 */
function seedRoots(ctx: ModuleContext, table: string): void {
  const any = ctx.db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get();
  if (any) return;
  const now = new Date().toISOString();
  let position = 0;
  for (const source of ['documents', 'desktop'] as const) {
    const dir = ctx.files.knownFolder(source);
    if (!dir || !existsSync(dir)) continue;
    ctx.db
      .prepare(
        `INSERT INTO ${table} (id, created_at, updated_at, deleted_at, path, position, source) VALUES (?, ?, ?, NULL, ?, ?, ?)`,
      )
      .run(newId(), now, now, path.resolve(dir), position++, source);
  }
}

export default defineBackendModule({
  migrations: MIGRATIONS,

  register(ctx) {
    const roots = ctx.db.table('roots');
    seedRoots(ctx, roots);
    const legacy = new Legacy(ctx);
    const scan = registerScan(ctx, () => listRoots(ctx, roots));
    const labels = registerLabels(ctx, scan);
    // v0.53.0 (ADR 0073): rename, move, create, Recycle Bin — off by default.
    registerActions(ctx, scan);
    registerSearch(ctx, scan, {
      clause: (selection) => labels.selectionClause(selection),
      values: () => labels.values(),
    });

    /** The list with its state (exists, OneDrive), read only. */
    const rootsDto = async (): Promise<RootDto[]> => {
      const od = await oneDriveRoots();
      return listRoots(ctx, roots).map((r) => ({
        id: r.id,
        path: r.path,
        source: r.source,
        exists: existsSync(r.path),
        oneDrive: oneDriveOf(r.path, od),
        readContent: r.read_content === 1,
      }));
    };

    ctx.routes.get('/roots', () => rootsDto());

    /** Adds a folder (chosen with the folder picker), or says why not. */
    ctx.routes.post('/roots', async (request) => {
      const dir = (request.body as { path?: unknown } | undefined)?.path;
      if (typeof dir !== 'string' || dir.trim() === '')
        throw new HttpError(400, 'Dossier manquant');
      const listed = listRoots(ctx, roots).map((r) => r.path);
      const why = await refusal(dir.trim(), listed, isRemovable);
      if (why) throw new HttpError(409, why);
      const now = new Date().toISOString();
      const position = listed.length
        ? (
            ctx.db
              .prepare(`SELECT MAX(position) AS p FROM ${roots} WHERE deleted_at IS NULL`)
              .get() as { p: number }
          ).p + 1
        : 0;
      const id = newId();
      ctx.db
        .prepare(
          `INSERT INTO ${roots} (id, created_at, updated_at, deleted_at, path, position, source) VALUES (?, ?, ?, NULL, ?, ?, 'chosen')`,
        )
        .run(id, now, now, path.resolve(dir.trim()), position);
      ctx.logger.info(`Dossier scanné ajouté : ${dir}`);
      scan.rootsChanged(id);
      return { id, roots: await rootsDto() };
    });

    /** Removes a folder from the list (nothing on disk): « Annuler » puts it back. */
    ctx.routes.delete('/roots/:id', async (request) => {
      const id = uuidParam(request.params);
      const now = new Date().toISOString();
      const r = ctx.db
        .prepare(
          `UPDATE ${roots} SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`,
        )
        .run(now, now, id);
      if (r.changes === 0) throw new HttpError(404, 'Dossier introuvable dans la liste');
      scan.rootsChanged();
      return { roots: await rootsDto() };
    });

    /** « Annuler »: the folder comes back where it was, unless it now clashes. */
    ctx.routes.post('/roots/:id/restore', async (request) => {
      const id = uuidParam(request.params);
      const row = ctx.db.prepare(`SELECT * FROM ${roots} WHERE id = ?`).get(id) as
        RootRow | undefined;
      if (!row) throw new HttpError(404, 'Dossier introuvable');
      if (row.deleted_at) {
        const listed = listRoots(ctx, roots).map((r) => r.path);
        const clash = listed.find((l) => isInside(row.path, l) || isInside(l, row.path));
        if (clash)
          throw new HttpError(409, `« ${row.path} » recouvre « ${clash} », déjà dans la liste`);
        const now = new Date().toISOString();
        ctx.db
          .prepare(`UPDATE ${roots} SET deleted_at = NULL, updated_at = ? WHERE id = ?`)
          .run(now, id);
        scan.rootsChanged(id);
      }
      return { roots: await rootsDto() };
    });

    /** New order (every listed id, once). */
    ctx.routes.post('/roots/order', async (request) => {
      const ids = (request.body as { ids?: unknown } | undefined)?.ids;
      const listed = listRoots(ctx, roots).map((r) => r.id);
      if (
        !Array.isArray(ids) ||
        ids.length !== listed.length ||
        new Set(ids).size !== ids.length ||
        !ids.every((i) => typeof i === 'string' && listed.includes(i))
      )
        throw new HttpError(400, 'Ordre invalide : la liste a changé, recharge la page');
      const now = new Date().toISOString();
      const set = ctx.db.prepare(`UPDATE ${roots} SET position = ?, updated_at = ? WHERE id = ?`);
      ctx.db.transaction(() => (ids as string[]).forEach((i, n) => set.run(n, now, i)));
      return { roots: await rootsDto() };
    });

    // ---- What the retired Coffre left (legacy.ts) ----
    ctx.routes.get('/legacy', async (): Promise<LegacyDto> => ({
      folders: legacy.folders(),
      disks: await legacy.disks(),
      renamed: legacy.renamed(),
    }));
    ctx.routes.post('/legacy/folders/open', async (request) => {
      const dir = legacy.folder((request.body as { path?: unknown } | undefined)?.path);
      await ctx.files.open(dir);
      return { ok: true };
    });
    /** « Supprimer définitivement… »: to Windows' Recycle Bin, after the confirmation. */
    ctx.routes.post('/legacy/folders/trash', async (request) => {
      const body = (request.body ?? {}) as { path?: unknown; confirm?: unknown };
      const dir = legacy.folder(body.path);
      if (body.confirm !== true) throw new HttpError(400, 'Confirmation nécessaire');
      await ctx.files.trash(dir);
      ctx.logger.info(`Ancien dossier du Coffre envoyé à la Corbeille : ${dir}`);
      return { ok: true };
    });
    ctx.routes.post('/legacy/disks/:id/rename', async (request) => {
      const { id } = request.params as { id: string };
      const confirm = (request.body as { confirm?: unknown } | undefined)?.confirm === true;
      return legacy.renameDisk(id, confirm);
    });

    // ---- Text reading (moved from the Coffre), checked by the packaged app's
    // smoke test (pdf.js and the worker outside the asar): content.ts.
    const probe = new TextProbe();
    ctx.routes.post('/probe/text', (request) =>
      probe.run((request.body as { path?: unknown } | undefined)?.path),
    );
    ctx.onShutdown(() => probe.stop());

    // ---- Files sent by Windows: shown, nothing done (rangement: v0.53.1) ----
    const received = new Map<string, { at: number; paths: string[] }>();
    ctx.ui.receiveFiles((paths) => {
      const now = Date.now();
      for (const [k, b] of received) if (now - b.at > 24 * 3_600_000) received.delete(k);
      const id = newId();
      received.set(id, { at: now, paths });
      return `/m/fichiers/recus/${id}`;
    });
    ctx.routes.get('/received/:id', (request) => {
      const id = uuidParam(request.params);
      const batch = received.get(id);
      if (!batch) throw new HttpError(404, 'Ces fichiers ne sont plus en attente');
      return { id, paths: batch.paths, missing: batch.paths.filter((p) => !existsSync(p)).length };
    });
  },
});
