// v0.52.4 (ADR 0072): the labels and the « Fin de route » wired into ToolBox —
// the routes the page calls, the anchors followed after each scan or change
// seen by the tracking. Nothing here writes in Thomas's folders: the labels
// and the marks live in ToolBox's base.
import { HttpError, newId, uuidParam, type ModuleContext } from '@hub/sdk/core';
import type { InsideDto } from '../shared/scan-types';
import { insideOf } from './inside';
import { LabelStore, opsOf } from './labels';
import type { ScanHandle } from './scanning';

/** The repeated query parameter « l=famille:valeur » (one or several). */
export const selectionOf = (v: unknown): string[] =>
  (Array.isArray(v) ? v : v === undefined ? [] : [v])
    .filter((x): x is string => typeof x === 'string')
    .slice(0, 40);

export function registerLabels(ctx: ModuleContext, scan: ScanHandle): LabelStore {
  const entries = ctx.db.table('entries');
  const marks = ctx.db.table('marks');
  const store = new LabelStore({
    ctx,
    guard: scan.guard,
    roots: () => scan.roots(),
    hiddenOf: (id) => scan.hiddenOf(id),
  });
  scan.onIndexChanged(() => void store.reconcile());
  scan.decorate((rootId, parentRel, ids) => store.labelsOfChildren(rootId, parentRel, ids));

  ctx.routes.get('/labels/entry/:id', (request) => store.entryLabels(uuidParam(request.params)));
  /** A click: add, remove, take off an inherited one, refuse a proposal; answers what undoes it. */
  ctx.routes.post('/labels/apply', (request) => ({ undo: store.apply(opsOf(request.body)) }));
  ctx.routes.get('/labels/values', () => store.values());
  ctx.routes.get('/labels/summary', async () => {
    await store.settled();
    return store.summary();
  });
  ctx.routes.get('/labels/files', (request) => {
    const q = request.query as { l?: unknown; offset?: string };
    return store.files(selectionOf(q.l), Number(q.offset) || 0);
  });
  ctx.routes.get('/labels/pending', async () => {
    await store.settled();
    return store.pending();
  });
  /** « Rattacher à… » (a click on a candidate, or on a file Thomas picked). */
  ctx.routes.post('/labels/pending/:id/attach', (request) => {
    const entryId = uuidParam({ id: (request.body as { entryId?: unknown } | undefined)?.entryId });
    store.attach(uuidParam(request.params), entryId);
    return { ok: true };
  });
  /** « Oublier » (a click, after a confirmation on the screen). */
  ctx.routes.post('/labels/pending/:id/forget', (request) => {
    store.forget(uuidParam(request.params));
    ctx.logger.info('Étiquettes en attente : une oubliée (clic de Thomas)');
    return { ok: true };
  });

  // ---- « Fin de route » (a folder: its sub-folders leave the tree and the map) ----
  ctx.routes.post('/marks/end-of-route', (request) => {
    const body = (request.body ?? {}) as { entryId?: unknown; on?: unknown };
    const id = uuidParam({ id: body.entryId });
    if (typeof body.on !== 'boolean') throw new HttpError(400, '« on » attendu (vrai ou faux)');
    const row = ctx.db
      .prepare(`SELECT is_dir FROM ${entries} WHERE id = ? AND deleted_at IS NULL`)
      .get(id) as { is_dir: number } | undefined;
    if (!row) throw new HttpError(404, 'Dossier introuvable (le scan ne le connaît plus)');
    if (!row.is_dir) throw new HttpError(400, 'Seul un dossier peut être une fin de route');
    const now = new Date().toISOString();
    const current = ctx.db
      .prepare(
        `SELECT id FROM ${marks} WHERE entry_id = ? AND kind = 'end-of-route' AND deleted_at IS NULL`,
      )
      .get(id) as { id: string } | undefined;
    if (body.on && !current)
      ctx.db
        .prepare(
          `INSERT INTO ${marks} (id, created_at, updated_at, entry_id, kind) VALUES (?, ?, ?, ?, 'end-of-route')`,
        )
        .run(newId(), now, now, id);
    if (!body.on && current)
      ctx.db
        .prepare(`UPDATE ${marks} SET deleted_at = ?, updated_at = ? WHERE id = ?`)
        .run(now, now, current.id);
    return { changed: body.on ? !current : Boolean(current) };
  });

  /** The view of a project or a « Fin de route »: inner tree, README, Git read only. */
  ctx.routes.get('/inside/:id', async (request): Promise<InsideDto> => {
    const id = uuidParam(request.params);
    const row = ctx.db
      .prepare(
        `SELECT root_id, rel, is_dir, project FROM ${entries} WHERE id = ? AND deleted_at IS NULL`,
      )
      .get(id) as
      { root_id: string; rel: string; is_dir: number; project: string | null } | undefined;
    const root = row && scan.roots().find((r) => r.id === row.root_id);
    if (!row || !root || !row.is_dir)
      throw new HttpError(404, 'Dossier introuvable (le scan ne le connaît plus)');
    return insideOf(ctx, scan.guard, {
      rootId: root.id,
      rootPath: root.path,
      rel: row.rel,
      project: row.project !== null,
    });
  });

  if (process.env.TOOLBOX_FICHIERS_NO_AUTO !== '1') void store.reconcile();
  return store;
}
