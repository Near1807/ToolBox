// v0.52.3: the data of the rings map — one folder's subtree read from the
// scan's index, its totals summed on demand, then the arcs of the displayed
// levels (`buildRings`). Read only: SELECT, nothing else.
import path from 'node:path';
import type { ModuleContext } from '@hub/sdk/core';
import {
  buildRings,
  clampDepth,
  type RingNode,
  type RingsBy,
  type RingsDto,
} from '../shared/rings';
import {
  buildBalancedRings,
  NOMINAL_SIZE,
  pruneForLayout,
  ringGeometry,
} from '../shared/rings-balanced';
import { ATTR } from './attributes';
import { isHiddenName } from './walk';

export type { RingsDto } from '../shared/rings';

export interface RingsQuery {
  root: { id: string; path: string };
  rel: string;
  depth: number;
  by: RingsBy;
  showHidden: boolean;
  /** Folders masked by Thomas (« Ne pas afficher ni scanner »), rel in this root. */
  userHidden: readonly string[];
}

const parentOf = (rel: string) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
const hiddenAttr = (attrs: number | null) =>
  attrs !== null && (attrs & (ATTR.HIDDEN | ATTR.SYSTEM)) !== 0;

/**
 * The rings around one folder.
 *
 * Totals are summed at each request from the index — files grouped by folder
 * in SQL (index `(root_id, parent_rel)`, the center's subtree only), then added
 * up the folders in memory — never stored: always exact after a scan or a
 * change seen by the tracking, no column to keep in step, no migration. The
 * visibility rules are the tree's: a masked folder, a recreatable one and a
 * hidden one (name or attribute) are left out with all they contain, unless
 * `showHidden` (masked ones: always left out).
 */
/** The ids of the folders marked « Fin de route » in a scanned folder (v0.52.4). */
export function endsOf(db: ModuleContext['db'], rootId: string): Set<string> {
  const rows = db
    .prepare(
      `SELECT m.entry_id AS id FROM ${db.table('marks')} m JOIN ${db.table('entries')} e ON e.id = m.entry_id
       WHERE m.kind = 'end-of-route' AND m.deleted_at IS NULL AND e.root_id = ? AND e.deleted_at IS NULL`,
    )
    .all(rootId) as { id: string }[];
  return new Set(rows.map((r) => r.id));
}

/** v0.53.5: the favorites (the star) and the « Discret » of a scanned folder, by entry id. */
export function starsOf(
  db: ModuleContext['db'],
  rootId: string,
): { favorites: Set<string>; quiet: Set<string> } {
  const favorites = db
    .prepare(
      `SELECT f.entry_id AS id FROM ${db.table('favorites')} f JOIN ${db.table('entries')} e ON e.id = f.entry_id
       WHERE f.deleted_at IS NULL AND e.root_id = ? AND e.deleted_at IS NULL`,
    )
    .all(rootId) as { id: string }[];
  const quiet = db
    .prepare(
      `SELECT m.entry_id AS id FROM ${db.table('marks')} m JOIN ${db.table('entries')} e ON e.id = m.entry_id
       WHERE m.kind = 'quiet' AND m.deleted_at IS NULL AND e.root_id = ? AND e.deleted_at IS NULL`,
    )
    .all(rootId) as { id: string }[];
  return {
    favorites: new Set(favorites.map((r) => r.id)),
    quiet: new Set(quiet.map((r) => r.id)),
  };
}

export function ringsOf(db: ModuleContext['db'], q: RingsQuery): RingsDto {
  const entries = db.table('entries');
  const { root, rel } = q;
  const depth = clampDepth(q.depth);
  // The center's subtree: rel = X, or X/… (« 0 » follows « / »).
  const lo = `${rel}/`;
  const hi = `${rel}0`;
  const inTree = rel === '' ? '1' : '(rel = ? OR (rel >= ? AND rel < ?))';
  const parentInTree =
    rel === '' ? '1' : '(parent_rel = ? OR (parent_rel >= ? AND parent_rel < ?))';
  const bounds = rel === '' ? [] : [rel, lo, hi];
  // The whole scanned folder: one read of the table in order (« +root_id » keeps
  // SQLite off the index, whose row-by-row reads are slower here — measured);
  // a sub-folder: the index's range on parent_rel.
  const rootIs = rel === '' ? '+root_id = ?' : 'root_id = ?';
  const dirs = db
    .prepare(
      `SELECT id, rel, name, project, attrs, in_project, set_aside FROM ${entries}
       WHERE ${rootIs} AND is_dir = 1 AND deleted_at IS NULL AND link = 0 AND ${inTree}`,
    )
    .all(root.id, ...bounds) as {
    id: string;
    rel: string;
    name: string;
    project: string | null;
    attrs: number | null;
    in_project: number;
    set_aside: number;
  }[];
  const hiddenFiles = q.showHidden
    ? ''
    : `AND name NOT LIKE '.%' AND (attrs IS NULL OR (attrs & ${ATTR.HIDDEN | ATTR.SYSTEM}) = 0)`;
  const files = db
    .prepare(
      `SELECT parent_rel AS p, COUNT(*) AS n, SUM(size) AS b FROM ${entries}
       WHERE ${rootIs} AND is_dir = 0 AND deleted_at IS NULL AND link = 0 ${hiddenFiles}
         AND ${parentInTree}
       GROUP BY parent_rel`,
    )
    .all(root.id, ...bounds) as { p: string; n: number; b: number | null }[];

  const masked = (r: string) => q.userHidden.some((h) => r === h || r.startsWith(`${h}/`));
  // Visible folders, parents first (a folder under a hidden one is hidden with it).
  dirs.sort((a, b) => a.rel.length - b.rel.length);
  const visible = new Map<string, boolean>();
  const self = dirs.find((d) => d.rel === rel);
  visible.set(rel, true);
  for (const d of dirs) {
    if (d.rel === rel) continue;
    const ok =
      !masked(d.rel) &&
      (q.showHidden ||
        (d.set_aside === 0 && !hiddenAttr(d.attrs) && !isHiddenName(d.name, d.in_project === 1)));
    visible.set(d.rel, ok && visible.get(parentOf(d.rel)) === true);
  }

  // Totals: each folder's own files, added to it and every ancestor up to the center.
  const own = new Map<string, { n: number; b: number }>();
  const total = new Map<string, { n: number; b: number }>();
  for (const f of files) {
    if (visible.get(f.p) !== true) continue;
    const b = f.b ?? 0;
    own.set(f.p, { n: f.n, b });
    for (let r = f.p; ; r = parentOf(r)) {
      const t = total.get(r);
      if (t) {
        t.n += f.n;
        t.b += b;
      } else total.set(r, { n: f.n, b });
      if (r === rel || r === '') break;
    }
  }

  // The nodes of the displayed levels (a project is never split).
  const levelOf = (r: string) =>
    r === rel ? 0 : r.slice(rel ? rel.length + 1 : 0).split('/').length;
  // v0.52.4: the folders marked « Fin de route » (never split, like a project).
  const ends = endsOf(db, root.id);
  const node = (d: { id: string | null; rel: string; name: string; project: string | null }) => ({
    id: d.id,
    rel: d.rel,
    name: d.name,
    files: own.get(d.rel)?.n ?? 0,
    bytes: own.get(d.rel)?.b ?? 0,
    totalFiles: total.get(d.rel)?.n ?? 0,
    totalBytes: total.get(d.rel)?.b ?? 0,
    project: d.project,
    endOfRoute: d.id !== null && ends.has(d.id),
    children: [] as RingNode[],
  });
  const rootName = path.basename(root.path) || root.path;
  const center: RingNode = node({
    id: self?.id ?? null,
    rel,
    name: rel === '' ? rootName : (self?.name ?? rel.split('/').pop()!),
    project: self?.project ?? null,
  });
  const byRel = new Map<string, RingNode>([[rel, center]]);
  for (const d of dirs) {
    if (d.rel === rel || visible.get(d.rel) !== true || levelOf(d.rel) > depth) continue;
    const parent = byRel.get(parentOf(d.rel));
    // Its parent is shown and split (not a project other than the center).
    if (!parent || (parent !== center && (parent.project || parent.endOfRoute))) continue;
    const n = node(d);
    parent.children.push(n);
    byRel.set(d.rel, n);
  }

  // v0.53.5: the favorites (never grouped, and neither is the way to one, even
  // inside a project or deeper than the rings drawn) and « Discret » (no arc;
  // `showHidden` shows them like the others). Their files stay in the totals.
  const stars = starsOf(db, root.id);
  const relOfId = new Map(dirs.map((d) => [d.id, d.rel]));
  for (const id of stars.favorites) {
    const favRel = relOfId.get(id);
    if (favRel === undefined || favRel === rel || visible.get(favRel) === false) continue;
    if (rel && !favRel.startsWith(`${rel}/`)) continue;
    const own = byRel.get(favRel);
    if (own) own.favorite = true;
    // Every folder drawn on the way (not the center); when the favorite itself
    // is not drawn (deeper, inside a project), the deepest of them keeps the way.
    for (let r = parentOf(favRel); r !== rel; r = parentOf(r)) {
      const up = byRel.get(r);
      if (up) up.holdsFavorite = true;
      if (r === '') break;
    }
  }
  if (!q.showHidden)
    for (const id of stars.quiet) {
      const r = relOfId.get(id);
      const n = r === undefined || r === rel ? undefined : byRel.get(r);
      if (n) n.quiet = true;
    }

  // v0.53.5: « Équilibré » sends the drawable tree only (never the 50 000 folders of an archive).
  const tree = q.by === 'balanced' ? pruneForLayout(center, depth) : center;
  const parts = rel ? rel.split('/') : [];
  const crumbs = [{ rel: '', name: rootName }];
  parts.forEach((name, i) => crumbs.push({ rel: parts.slice(0, i + 1).join('/'), name }));
  return {
    rootId: root.id,
    rel,
    name: center.name,
    files: center.totalFiles,
    ownFiles: center.files,
    bytes: center.totalBytes,
    project: center.project,
    parentRel: rel === '' ? null : parentOf(rel),
    crumbs,
    depth,
    by: q.by,
    arcs:
      q.by === 'balanced'
        ? buildBalancedRings(tree, ringGeometry(NOMINAL_SIZE, depth))
        : buildRings(center, { depth, by: q.by }),
    ...(q.by === 'balanced' ? { tree } : {}),
    exists: rel === '' || Boolean(self),
  };
}
