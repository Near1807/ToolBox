// v0.53.5: Favoris and « Discret » — two marks of Thomas's on a folder or a
// file, kept in ToolBox's base (never in his folders). A favorite is a row of
// `fichiers__favorites` (its place in the « Favoris » row); « Discret » is a
// row of `fichiers__marks` (`kind = 'quiet'`), like « Fin de route ». Both are
// tied to the element's row (a rename or a move by ToolBox keeps it) and get
// the labels' anchor (a move outside ToolBox: found again, or « Introuvable »,
// never removed without a click). Neither changes a file: not behind the
// switch « Autoriser les actions sur les fichiers ».
import path from 'node:path';
import { HttpError, newId, uuidParam, type ModuleContext } from '@hub/sdk/core';
import type { FavoriteDto, QuietDto } from '../shared/scan-types';
import type { LabelStore } from './labels';
import type { ScanHandle } from './scanning';

interface Row {
  id: string;
  entry_id: string;
  position?: number;
  root_id: string;
  rel: string;
  name: string;
  ext: string;
  is_dir: number;
  deleted: string | null;
}

/** What a click answers: what changed, and the other mark taken off (one can't be both). */
export interface MarkAnswer {
  changed: boolean;
  /** Turning it into a favorite took « Discret » off (or the other way round). */
  other: boolean;
}

export function registerFavorites(ctx: ModuleContext, scan: ScanHandle, labels: LabelStore): void {
  const entries = ctx.db.table('entries');
  const favorites = ctx.db.table('favorites');
  const marks = ctx.db.table('marks');

  const entryOf = (id: string) => {
    const row = ctx.db
      .prepare(`SELECT id, rel, is_dir FROM ${entries} WHERE id = ? AND deleted_at IS NULL`)
      .get(id) as { id: string; rel: string; is_dir: number } | undefined;
    if (!row) throw new HttpError(404, 'Élément introuvable (le scan ne le connaît plus)');
    return row;
  };
  const bodyOf = (body: unknown) => {
    const b = (body ?? {}) as { entryId?: unknown; on?: unknown };
    if (typeof b.on !== 'boolean') throw new HttpError(400, '« on » attendu (vrai ou faux)');
    return { id: uuidParam({ id: b.entryId }), on: b.on };
  };
  const now = () => new Date().toISOString();
  const liveFavorite = (entryId: string) =>
    ctx.db
      .prepare(`SELECT id FROM ${favorites} WHERE entry_id = ? AND deleted_at IS NULL`)
      .get(entryId) as { id: string } | undefined;
  const liveQuiet = (entryId: string) =>
    ctx.db
      .prepare(
        `SELECT id FROM ${marks} WHERE entry_id = ? AND kind = 'quiet' AND deleted_at IS NULL`,
      )
      .get(entryId) as { id: string } | undefined;
  const drop = (table: string, id: string, at: string) =>
    ctx.db
      .prepare(`UPDATE ${table} SET deleted_at = ?, updated_at = ? WHERE id = ?`)
      .run(at, at, id);

  /** Puts a favorite on (back where it was when it is an « Annuler »), or takes it off. */
  const setFavorite = (entryId: string, on: boolean): MarkAnswer => {
    const at = now();
    let answer: MarkAnswer = { changed: false, other: false };
    ctx.db.transaction(() => {
      const current = liveFavorite(entryId);
      if (!on) {
        if (current) drop(favorites, current.id, at);
        answer = { changed: Boolean(current), other: false };
        return;
      }
      if (current) return;
      const quiet = liveQuiet(entryId);
      if (quiet) drop(marks, quiet.id, at);
      // The same element starred again (« Annuler » of a « Retirer »): its old place.
      const old = ctx.db
        .prepare(
          `SELECT id FROM ${favorites} WHERE entry_id = ? AND deleted_at IS NOT NULL ORDER BY updated_at DESC`,
        )
        .get(entryId) as { id: string } | undefined;
      if (old)
        ctx.db
          .prepare(`UPDATE ${favorites} SET deleted_at = NULL, updated_at = ? WHERE id = ?`)
          .run(at, old.id);
      else {
        const last = ctx.db
          .prepare(`SELECT MAX(position) AS p FROM ${favorites} WHERE deleted_at IS NULL`)
          .get() as { p: number | null };
        ctx.db
          .prepare(
            `INSERT INTO ${favorites} (id, created_at, updated_at, entry_id, position) VALUES (?, ?, ?, ?, ?)`,
          )
          .run(newId(), at, at, entryId, (last.p ?? -1) + 1);
      }
      labels.keep(entryId, at);
      answer = { changed: true, other: Boolean(quiet) };
    });
    return answer;
  };

  const setQuiet = (entryId: string, on: boolean): MarkAnswer => {
    const at = now();
    let answer: MarkAnswer = { changed: false, other: false };
    ctx.db.transaction(() => {
      const current = liveQuiet(entryId);
      if (!on) {
        if (current) drop(marks, current.id, at);
        answer = { changed: Boolean(current), other: false };
        return;
      }
      if (current) return;
      const fav = liveFavorite(entryId);
      if (fav) drop(favorites, fav.id, at);
      ctx.db
        .prepare(
          `INSERT INTO ${marks} (id, created_at, updated_at, entry_id, kind) VALUES (?, ?, ?, ?, 'quiet')`,
        )
        .run(newId(), at, at, entryId);
      labels.keep(entryId, at);
      answer = { changed: true, other: Boolean(fav) };
    });
    return answer;
  };

  const rootsById = () => new Map(scan.roots().map((r) => [r.id, r]));
  const where = (roots: ReturnType<typeof rootsById>, r: Row) => {
    const root = roots.get(r.root_id);
    if (!root) return null;
    return r.rel ? path.join(root.path, ...r.rel.split('/')) : root.path;
  };
  const nameOf = (roots: ReturnType<typeof rootsById>, r: Row) =>
    r.rel ? r.name : path.basename(roots.get(r.root_id)?.path ?? '') || r.name;

  /** The favorites in their order; one whose element is gone says « Introuvable ». */
  const favoriteList = (): FavoriteDto[] => {
    const roots = rootsById();
    const rows = ctx.db
      .prepare(
        `SELECT f.id, f.entry_id, f.position, e.root_id, e.rel, e.name, e.ext, e.is_dir, e.deleted_at AS deleted
         FROM ${favorites} f JOIN ${entries} e ON e.id = f.entry_id
         WHERE f.deleted_at IS NULL ORDER BY f.position, f.created_at`,
      )
      .all() as Row[];
    return rows.map((r) => {
      const p = where(roots, r);
      const missing = r.deleted !== null || p === null;
      return {
        id: r.id,
        entryId: r.entry_id,
        name: nameOf(roots, r),
        dir: r.is_dir === 1,
        ext: r.ext,
        rootId: r.root_id,
        rel: r.rel,
        path: p ?? r.rel,
        missing,
      };
    });
  };

  const quietList = (): QuietDto[] => {
    const roots = rootsById();
    const rows = ctx.db
      .prepare(
        `SELECT m.id, m.entry_id, e.root_id, e.rel, e.name, e.ext, e.is_dir, e.deleted_at AS deleted
         FROM ${marks} m JOIN ${entries} e ON e.id = m.entry_id
         WHERE m.kind = 'quiet' AND m.deleted_at IS NULL ORDER BY e.rel`,
      )
      .all() as Row[];
    return rows.map((r) => {
      const p = where(roots, r);
      return {
        id: r.id,
        entryId: r.entry_id,
        name: nameOf(roots, r),
        dir: r.is_dir === 1,
        path: p ?? r.rel,
        missing: r.deleted !== null || p === null,
      };
    });
  };

  ctx.routes.get('/favorites', () => favoriteList());
  /** The star (a click): `{ entryId, on }`; « Annuler » sends the opposite. */
  ctx.routes.post('/favorites', (request) => {
    const { id, on } = bodyOf(request.body);
    if (on) entryOf(id);
    return { ...setFavorite(id, on), favorites: favoriteList() };
  });
  /** « Retirer » (Réglages, or a favorite « Introuvable »): by the favorite's own id. */
  ctx.routes.delete('/favorites/:id', (request) => {
    const id = uuidParam(request.params);
    const at = now();
    const r = ctx.db
      .prepare(
        `UPDATE ${favorites} SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`,
      )
      .run(at, at, id);
    if (r.changes === 0) throw new HttpError(404, 'Favori introuvable');
    return { favorites: favoriteList() };
  });
  /** « Annuler » of a « Retirer »: back at its place, even for an element « Introuvable ». */
  ctx.routes.post('/favorites/:id/restore', (request) => {
    const row = ctx.db
      .prepare(`SELECT entry_id FROM ${favorites} WHERE id = ?`)
      .get(uuidParam(request.params)) as { entry_id: string } | undefined;
    if (!row) throw new HttpError(404, 'Favori introuvable');
    // Its latest row comes back (its place), and « Discret » goes if it was put meanwhile.
    setFavorite(row.entry_id, true);
    return { favorites: favoriteList() };
  });
  /** Monter / Descendre: the new order (every favorite's id, once). */
  ctx.routes.post('/favorites/order', (request) => {
    const ids = (request.body as { ids?: unknown } | undefined)?.ids;
    const listed = favoriteList().map((f) => f.id);
    if (
      !Array.isArray(ids) ||
      ids.length !== listed.length ||
      new Set(ids).size !== ids.length ||
      !ids.every((i) => typeof i === 'string' && listed.includes(i))
    )
      throw new HttpError(400, 'Ordre invalide : la liste a changé, recharge la page');
    const at = now();
    const set = ctx.db.prepare(`UPDATE ${favorites} SET position = ?, updated_at = ? WHERE id = ?`);
    ctx.db.transaction(() => (ids as string[]).forEach((i, n) => set.run(n, at, i)));
    return { favorites: favoriteList() };
  });

  ctx.routes.get('/quiet', () => quietList());
  /** « Mettre en discret » / « Ne plus mettre en discret » (a click; « Annuler »). */
  ctx.routes.post('/marks/quiet', (request) => {
    const { id, on } = bodyOf(request.body);
    if (on && entryOf(id).rel === '')
      throw new HttpError(
        400,
        'Un dossier scanné se retire de la liste, il ne se met pas en discret',
      );
    return setQuiet(id, on);
  });
  /** « Retirer » from Réglages › Fichiers › Discrets: by the mark's id. */
  ctx.routes.delete('/marks/quiet/:id', (request) => {
    const id = uuidParam(request.params);
    const at = now();
    const r = ctx.db
      .prepare(
        `UPDATE ${marks} SET deleted_at = ?, updated_at = ? WHERE id = ? AND kind = 'quiet' AND deleted_at IS NULL`,
      )
      .run(at, at, id);
    if (r.changes === 0) throw new HttpError(404, 'Élément discret introuvable');
    return { quiet: quietList() };
  });
  ctx.routes.post('/marks/quiet/:id/restore', (request) => {
    const row = ctx.db
      .prepare(`SELECT entry_id FROM ${marks} WHERE id = ? AND kind = 'quiet'`)
      .get(uuidParam(request.params)) as { entry_id: string } | undefined;
    if (!row) throw new HttpError(404, 'Élément discret introuvable');
    setQuiet(row.entry_id, true);
    return { quiet: quietList() };
  });
}
