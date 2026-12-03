// v0.52.2 (ADR 0071): the search wired into ToolBox — by name (at once, in
// the scan's index), in the content (the folders where « Lire aussi le
// contenu » is on: a background task, OFF by default), and the provider of
// Ctrl+K (MODULES.md §5.18). Read only: nothing is written in the scanned
// folders; the text read goes to ToolBox's base.
import { HttpError, uuidParam, type ModuleContext, type SearchResult } from '@hub/sdk/core';
import { kindFamilies } from '../shared/kinds';
import type { SearchFilters } from '../shared/search';
import { ExtractPool } from './extract-pool';
import type { ScanHandle } from './scanning';
import { HIT_COLUMNS, hitOf, searchNames, visibleClause, type HitRow } from './search-names';
import { ContentIndex } from './text-index';

const JOB = 'read-content';

/** The filters of a query string (`kind`, `root`, `from`, `to`, `min`, `max`, `hidden`). */
export function filtersOf(q: Record<string, string | undefined>): SearchFilters {
  const num = (v: string | undefined) =>
    v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined;
  return {
    kind: q.kind && kindFamilies().some((f) => f.family === q.kind) ? q.kind : undefined,
    rootId: q.root || undefined,
    from: q.from || undefined,
    to: q.to || undefined,
    minSize: num(q.min),
    maxSize: num(q.max),
    hidden: q.hidden === '1',
  };
}

/** The page of the search, with a query (and a result to open). */
export const searchRoute = (query: string, open?: { id: string; page?: string }) => {
  const p = new URLSearchParams({ q: query });
  if (open) {
    p.set('open', open.id);
    if (open.page) p.set('page', open.page);
  }
  return `/m/fichiers/chercher?${p.toString()}`;
};

export function registerSearch(ctx: ModuleContext, scan: ScanHandle): ContentIndex {
  const auto = process.env.TOOLBOX_FICHIERS_NO_AUTO !== '1';
  const pool = new ExtractPool();
  ctx.onShutdown(() => pool.stop());
  const index = new ContentIndex({
    ctx,
    guard: scan.guard,
    roots: () => scan.roots(),
    hiddenOf: (id) => scan.hiddenOf(id),
    extract: (file, ext) => pool.run(file, ext),
    scanning: () => scan.scanning(),
    paused: () => scan.paused(),
  });

  // ---- The reading task (one at a time) ----
  let jobId: string | null = null;
  const active = () => {
    const job = jobId ? ctx.jobs.get(jobId) : null;
    return job && (job.status === 'queued' || job.status === 'running') ? job.id : null;
  };
  /** Starts the reading when there is something to read (never while paused). */
  const kick = () => {
    if (scan.paused() || active() || !index.enabledRoots().length) return null;
    if (index.pendingCount() === 0) return null;
    jobId = ctx.jobs.enqueue(JOB, {}, { title: 'Lecture du contenu des fichiers' }).id;
    return jobId;
  };
  ctx.jobs.define<Record<string, never>, unknown>(
    JOB,
    async (job) => {
      jobId = job.id;
      return index.run(job);
    },
    { resumable: true },
  );
  scan.onIndexChanged(() => void kick());
  ctx.settings.onChange((key) => {
    if (key === 'paused' && !scan.paused()) kick();
  });
  if (auto) {
    // A moment after the start (the first scans go first anyway).
    const first = setTimeout(() => kick(), 5000);
    first.unref?.();
    ctx.onShutdown(() => clearTimeout(first));
  }

  // ---- Routes ----
  ctx.routes.get('/search/names', (request) => {
    const q = request.query as Record<string, string | undefined>;
    return searchNames(ctx, scan.roots(), scan.hiddenOf, q.q ?? '', filtersOf(q));
  });
  ctx.routes.get('/search/content', (request) => {
    const q = request.query as Record<string, string | undefined>;
    return index.search(q.q ?? '', filtersOf(q));
  });
  /** One entry, as a result (Ctrl+K opens it on the page): only a visible one. */
  ctx.routes.get('/entries/:id/hit', (request) => {
    const id = uuidParam(request.params);
    const roots = scan.roots();
    const visible = visibleClause(ctx, roots, scan.hiddenOf, true);
    const row = ctx.db
      .prepare(
        `SELECT ${HIT_COLUMNS} FROM ${ctx.db.table('entries')} e WHERE e.id = ? AND ${visible.sql}`,
      )
      .get(id, ...visible.params) as HitRow | undefined;
    if (!row) throw new HttpError(404, 'Fichier introuvable (le scan ne le connaît plus)');
    return hitOf(new Map(roots.map((r) => [r.id, r])), row);
  });
  ctx.routes.get('/content', () =>
    index.status({ jobId: active(), waitingForScan: Boolean(active()) && scan.scanning() }),
  );
  ctx.routes.get('/content/unread', () => index.unread());
  /** « Lire aussi le contenu » on a scanned folder (a click): on starts the reading. */
  ctx.routes.put('/roots/:id/content', (request) => {
    const id = uuidParam(request.params);
    const on = (request.body as { on?: unknown } | undefined)?.on;
    if (typeof on !== 'boolean') throw new HttpError(400, '« on » attendu (vrai ou faux)');
    if (!index.setEnabled(id, on)) throw new HttpError(404, 'Dossier introuvable dans la liste');
    ctx.logger.info(`Lecture du contenu ${on ? 'allumée' : 'éteinte'} pour un dossier scanné`);
    return { jobId: on ? kick() : null };
  });

  // ---- Ctrl+K anywhere (§5.18): names, then content ----
  ctx.search.provide({
    label: 'Fichiers',
    search: (query, limit) => {
      const names = searchNames(ctx, scan.roots(), scan.hiddenOf, query, {}, limit);
      const out: SearchResult[] = names.results.map((h) => ({
        id: h.id,
        title: h.name,
        hint: h.where + (h.onlineOnly ? ' · seulement sur OneDrive' : ''),
        icon: h.dir ? 'folder' : 'file',
        open: searchRoute(query, { id: h.id }),
      }));
      if (out.length < limit) {
        const seen = new Set(out.map((r) => r.id));
        for (const h of index.search(query, {}, limit).results) {
          if (out.length >= limit) break;
          if (seen.has(h.id)) continue;
          const first = h.hits[0];
          out.push({
            id: h.id,
            title: h.name,
            snippet: first?.snippet,
            hint: h.where + (first?.part && h.ext === 'pdf' ? ` · page ${first.part}` : ''),
            icon: 'file',
            open: searchRoute(query, {
              id: h.id,
              page: h.ext === 'pdf' ? first?.part : undefined,
            }),
          });
        }
      }
      return out;
    },
    more: (query) => searchRoute(query),
  });

  return index;
}
