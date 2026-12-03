// v0.52.2 (ADR 0071): finding a file by its name, everywhere and at once — in
// the scan's index only (fichiers__entries.name_key: the name without accents
// nor capitals), never on the disk. Read only.
import path from 'node:path';
import type { ModuleContext } from '@hub/sdk/core';
import { kindFamilies } from '../shared/kinds';
import {
  queryWords,
  type NameHitDto,
  type NameSearchDto,
  type SearchFilters,
} from '../shared/search';
import { ATTR } from './attributes';

/** A scanned folder, as the search sees it. */
export interface SearchRoot {
  id: string;
  path: string;
}

/** The columns a hit is built from. */
export interface HitRow {
  id: string;
  root_id: string;
  rel: string;
  parent_rel: string | null;
  name: string;
  ext: string;
  is_dir: number;
  size: number;
  mtime_ms: number | null;
  online_only: number;
}

export const HIT_COLUMNS =
  'e.id, e.root_id, e.rel, e.parent_rel, e.name, e.ext, e.is_dir, e.size, e.mtime_ms, e.online_only';

const HIDDEN_BITS = ATTR.HIDDEN | ATTR.SYSTEM;

/**
 * The SQL that keeps only what the screen may show of `fichiers__entries` (as
 * `e`): live (no `deleted_at`), not a link, in a scanned folder, never under
 * a folder « Ne pas afficher ni scanner ». Without `showHidden`, neither the
 * recreatable and hidden folders (`set_aside`), the files whose name starts
 * with a dot, the entries with Windows' « caché » or « système » attribute,
 * nor what lies under such a folder.
 */
export function visibleClause(
  ctx: ModuleContext,
  roots: readonly SearchRoot[],
  hiddenOf: (rootId: string) => string[],
  showHidden: boolean,
): { sql: string; params: unknown[] } {
  if (!roots.length) return { sql: '0', params: [] };
  const entries = ctx.db.table('entries');
  // « +e.root_id »: no index for the scanned folder. With one or two folders,
  // the index would mean a random lookup per row (4 times slower on 50 000
  // entries than reading the table in order, measured).
  const parts = [
    'e.deleted_at IS NULL',
    'e.link = 0',
    `+e.root_id IN (${roots.map(() => '?').join(', ')})`,
  ];
  const params: unknown[] = roots.map((r) => r.id);
  const under = (rootId: string, rel: string) => {
    parts.push('NOT (e.root_id = ? AND (e.rel = ? OR substr(e.rel, 1, ?) = ?))');
    params.push(rootId, rel, rel.length + 1, `${rel}/`);
  };
  for (const r of roots) for (const h of hiddenOf(r.id)) under(r.id, h);
  if (!showHidden) {
    parts.push(
      'e.set_aside = 0',
      `(e.attrs IS NULL OR (e.attrs & ${HIDDEN_BITS}) = 0)`,
      "NOT (e.is_dir = 0 AND substr(e.name, 1, 1) = '.')",
    );
    // What lies under a folder Windows hides (a dot folder is set aside: never scanned under).
    const concealed = ctx.db
      .prepare(
        `SELECT root_id, rel FROM ${entries}
         WHERE is_dir = 1 AND deleted_at IS NULL AND rel <> '' AND attrs IS NOT NULL AND (attrs & ${HIDDEN_BITS}) <> 0`,
      )
      .all() as { root_id: string; rel: string }[];
    const live = new Set(roots.map((r) => r.id));
    for (const c of concealed) if (live.has(c.root_id)) under(c.root_id, c.rel);
  }
  return { sql: parts.join(' AND '), params };
}

/** The SQL of the filters (type, folder, date, size). */
export function filterClause(
  filters: SearchFilters & { labelClause?: { sql: string; params: unknown[] } },
): { sql: string; params: unknown[] } {
  const parts: string[] = [];
  const params: unknown[] = [];
  // v0.52.4: the labels chosen (labels.ts writes this SQL: AND between families, OR inside one).
  if (filters.labelClause) {
    parts.push(filters.labelClause.sql);
    params.push(...filters.labelClause.params);
  }
  if (filters.kind) {
    const exts = kindFamilies().find((f) => f.family === filters.kind)?.exts ?? [];
    parts.push(`e.is_dir = 0 AND e.ext IN (${exts.map(() => '?').join(', ') || "''"})`);
    params.push(...exts);
  }
  if (filters.rootId) {
    parts.push('e.root_id = ?');
    params.push(filters.rootId);
  }
  const day = (d: string | undefined) =>
    d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00`).getTime() : null;
  const from = day(filters.from);
  const to = day(filters.to);
  if (from !== null && Number.isFinite(from)) {
    parts.push('e.mtime_ms >= ?');
    params.push(from);
  }
  if (to !== null && Number.isFinite(to)) {
    parts.push('e.mtime_ms < ?');
    params.push(to + 24 * 3_600_000);
  }
  if (typeof filters.minSize === 'number' && filters.minSize > 0) {
    parts.push('e.is_dir = 0 AND e.size >= ?');
    params.push(filters.minSize);
  }
  if (typeof filters.maxSize === 'number' && filters.maxSize >= 0) {
    parts.push('e.is_dir = 0 AND e.size <= ?');
    params.push(filters.maxSize);
  }
  return { sql: parts.length ? parts.join(' AND ') : '1', params };
}

/** « Documents › Cours › Thermo »: where an entry is (its scanned folder's name first). */
export function whereOf(root: SearchRoot, parentRel: string | null): string {
  const rootName = path.basename(root.path) || root.path;
  return [rootName, ...(parentRel ? parentRel.split('/') : [])].join(' › ');
}

export function hitOf(roots: Map<string, SearchRoot>, r: HitRow): NameHitDto {
  return {
    id: r.id,
    rootId: r.root_id,
    parentRel: r.parent_rel ?? '',
    rel: r.rel,
    name: r.name,
    ext: r.ext,
    dir: r.is_dir === 1,
    size: r.size,
    mtime: r.mtime_ms === null ? null : new Date(r.mtime_ms).toISOString(),
    onlineOnly: r.online_only === 1,
    where: whereOf(roots.get(r.root_id)!, r.parent_rel),
  };
}

/** At most this many names in one answer. */
export const MAX_NAME_RESULTS = 200;

/**
 * The entries whose name holds EVERY word of the query, anywhere in the name
 * (« thermo » finds « Synthèse_Thermodynamique.pdf »), without accents nor
 * capitals. Names that begin with the first word first, then the most recent.
 */
export function searchNames(
  ctx: ModuleContext,
  roots: readonly SearchRoot[],
  hiddenOf: (rootId: string) => string[],
  query: string,
  filters: SearchFilters & { labelClause?: { sql: string; params: unknown[] } } = {},
  limit = MAX_NAME_RESULTS,
): NameSearchDto {
  const t0 = performance.now();
  const words = queryWords(query);
  // v0.52.4: a label chosen alone lists what carries it (no word needed).
  if (!words.length && !filters.labelClause) return { query, results: [], more: false, ms: 0 };
  const visible = visibleClause(ctx, roots, hiddenOf, filters.hidden === true);
  const filter = filterClause(filters);
  const rows = ctx.db
    .prepare(
      `SELECT ${HIT_COLUMNS} FROM ${ctx.db.table('entries')} e
       WHERE e.rel <> '' ${words.map(() => 'AND instr(e.name_key, ?) > 0').join(' ')}
         AND ${visible.sql} AND ${filter.sql}
       ORDER BY instr(e.name_key, ?) = 1 DESC, e.mtime_ms DESC
       LIMIT ?`,
    )
    .all(...words, ...visible.params, ...filter.params, words[0] ?? '', limit + 1) as HitRow[];
  const byId = new Map(roots.map((r) => [r.id, r]));
  return {
    query,
    results: rows.slice(0, limit).map((r) => hitOf(byId, r)),
    more: rows.length > limit,
    ms: Math.round(performance.now() - t0),
  };
}
