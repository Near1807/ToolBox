// v0.52.2 (ADR 0071): « Lire aussi le contenu » — the text of the files of the
// scanned folders where Thomas turned it on (OFF by default, folder by
// folder), read in the background by the existing worker (extract-pool.ts:
// one file at a time, a maximum time each), kept in ToolBox's base only
// (FTS5 `fichiers__text`), never next to the files.
//
// Every read goes through contentReadable() JUST BEFORE the file is opened
// (not when it was put in the list): a file « en ligne uniquement » is never
// read, even if it became so meanwhile. Waits while a scan runs, stops while
// « Mettre le suivi en pause » is on. Read only: nothing is written in the
// scanned folders.
//
// The text is an index rebuilt from the files (like the scan's problems): a
// file read again REPLACES its own rows (deleted by their rowids, then
// written), in one transaction — ADR 0071 says why this respects
// MODULES.md §6.
import path from 'node:path';
import { SEARCH_MARK_CLOSE, SEARCH_MARK_OPEN, type ModuleContext } from '@hub/sdk/core';
import {
  queryWords,
  type ContentHitDto,
  type ContentSearchDto,
  type ContentStateDto,
  type ReadStatus,
  type SearchFilters,
  type UnreadDto,
  READ_STATUS_LABEL,
} from '../shared/search';
import type { ContentGuard } from './content';
import { readableExts, type Extracted } from './extract';
import {
  filterClause,
  HIT_COLUMNS,
  hitOf,
  visibleClause,
  type HitRow,
  type SearchRoot,
} from './search-names';

/**
 * Heavier files are not read: 50 Mo is a 2 000-page PDF of text, or a
 * course's slides full of images whose text is a few kilobytes — reading
 * more would hold the worker (and the disk) for minutes for little text. The
 * extractor has its own, tighter limits (20 Mo for a text file, zip bombs).
 */
export const MAX_READ_BYTES = 50 * 1024 * 1024;

/** Reads one file's text (the worker pool; the tests give a fake one). */
export type Extractor = (file: string, ext: string) => Promise<Extracted>;

interface Deps {
  ctx: ModuleContext;
  guard: ContentGuard;
  roots: () => SearchRoot[];
  hiddenOf: (rootId: string) => string[];
  extract: Extractor;
  /** A scan is running: the reading waits. */
  scanning: () => boolean;
  /** « Mettre le suivi en pause »: the reading stops. */
  paused: () => boolean;
}

interface StateRow {
  entry_id: string;
  size: number;
  mtime_ms: number | null;
  status: ReadStatus;
  reason: string | null;
  row_from: number | null;
  row_to: number | null;
}

type PendingRow = HitRow & { attrs: number | null };

/** « électri thermo » → `"electri"* AND "thermo"*` (each word, its beginning). */
export function ftsQuery(query: string): string | null {
  const words = queryWords(query)
    .flatMap((w) => w.split(/[^\p{L}\p{N}]+/u))
    .filter(Boolean)
    .slice(0, 12);
  if (!words.length) return null;
  return words.map((w) => `"${w.replace(/"/g, '')}"*`).join(' AND ');
}

/** The status a reading gives (a PDF with a password says so in its error). */
export function statusOf(r: Extracted): { status: ReadStatus; reason: string | null } {
  if (r.status === 'ok') return { status: r.parts.length ? 'ok' : 'notext', reason: null };
  if (r.status === 'error' && /password/i.test(r.error ?? ''))
    return { status: 'password', reason: 'protégé par mot de passe' };
  return { status: r.status, reason: r.error ?? null };
}

export class ContentIndex {
  /** Every file handed to the reader (tests: the spy proving what was read). */
  readonly reads: string[] = [];
  /** Pause between two files (low priority); the tests set it to 0. */
  pauseMs = Number(process.env.TOOLBOX_FICHIERS_READ_PAUSE_MS ?? 25);
  private readonly entries: string;
  private readonly text: string;
  private readonly state: string;
  private readonly rootsTable: string;
  private readonly exts = readableExts();
  /** A file « trop long » is read again once per start (after this moment). */
  private readonly startedAt = new Date().toISOString();

  constructor(private readonly d: Deps) {
    this.entries = d.ctx.db.table('entries');
    this.text = d.ctx.db.table('text');
    this.state = d.ctx.db.table('text_state');
    this.rootsTable = d.ctx.db.table('roots');
  }

  /** The scanned folders where « Lire aussi le contenu » is on. */
  enabledRoots(): SearchRoot[] {
    const on = new Set(
      (
        this.d.ctx.db
          .prepare(
            `SELECT id FROM ${this.rootsTable} WHERE deleted_at IS NULL AND read_content = 1`,
          )
          .all() as { id: string }[]
      ).map((r) => r.id),
    );
    return this.d.roots().filter((r) => on.has(r.id));
  }

  /** Turns the reading of a scanned folder on or off (a click in Réglages or on the page). */
  setEnabled(rootId: string, on: boolean): boolean {
    const r = this.d.ctx.db
      .prepare(
        `UPDATE ${this.rootsTable} SET read_content = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`,
      )
      .run(on ? 1 : 0, new Date().toISOString(), rootId);
    return r.changes > 0;
  }

  /** The files to read: readable, visible, in a folder turned on, whose state is not theirs. */
  private pendingSql(): { sql: string; params: unknown[] } | null {
    const roots = this.enabledRoots();
    if (!roots.length) return null;
    const visible = visibleClause(this.d.ctx, roots, this.d.hiddenOf, false);
    return {
      sql: `FROM ${this.entries} e LEFT JOIN ${this.state} s ON s.entry_id = e.id
            WHERE e.is_dir = 0 AND e.ext IN (${this.exts.map(() => '?').join(', ')})
              AND ${visible.sql}
              AND (s.entry_id IS NULL OR s.size <> e.size OR s.mtime_ms IS NOT e.mtime_ms
                   OR (s.status = 'online-only' AND e.online_only = 0)
                   OR (s.status = 'toolong' AND s.read_at < ?))`,
      params: [...this.exts, ...visible.params, this.startedAt],
    };
  }

  /** The next files to read, most recently modified first. */
  pending(limit = 20): PendingRow[] {
    const p = this.pendingSql();
    if (!p) return [];
    return this.d.ctx.db
      .prepare(`SELECT ${HIT_COLUMNS}, e.attrs ${p.sql} ORDER BY e.mtime_ms DESC LIMIT ?`)
      .all(...p.params, limit) as PendingRow[];
  }

  pendingCount(): number {
    const p = this.pendingSql();
    if (!p) return 0;
    return (
      this.d.ctx.db.prepare(`SELECT COUNT(*) AS n ${p.sql}`).get(...p.params) as { n: number }
    ).n;
  }

  /** Writes a file's state, its text replacing the one it had (one transaction). */
  private write(
    e: PendingRow,
    status: ReadStatus,
    reason: string | null,
    parts: Extracted['parts'],
  ) {
    const db = this.d.ctx.db;
    db.transaction(() => {
      const old = db
        .prepare(`SELECT row_from, row_to FROM ${this.state} WHERE entry_id = ?`)
        .get(e.id) as Pick<StateRow, 'row_from' | 'row_to'> | undefined;
      if (old?.row_from != null && old.row_to != null)
        db.prepare(`DELETE FROM ${this.text} WHERE rowid BETWEEN ? AND ?`).run(
          old.row_from,
          old.row_to,
        );
      let from: number | null = null;
      let to: number | null = null;
      if (parts.length) {
        const max = (
          db.prepare(`SELECT MAX(rowid) AS m FROM ${this.text}`).get() as { m: number | null }
        ).m;
        from = (max ?? 0) + 1;
        const insert = db.prepare(
          `INSERT INTO ${this.text} (rowid, entry_id, part, body) VALUES (?, ?, ?, ?)`,
        );
        parts.forEach((p, i) => insert.run(from! + i, e.id, p.part, p.text));
        to = from + parts.length - 1;
      }
      db.prepare(
        `INSERT INTO ${this.state} (entry_id, root_id, size, mtime_ms, status, reason, parts, row_from, row_to, read_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(entry_id) DO UPDATE SET root_id = excluded.root_id, size = excluded.size,
           mtime_ms = excluded.mtime_ms, status = excluded.status, reason = excluded.reason,
           parts = excluded.parts, row_from = excluded.row_from, row_to = excluded.row_to,
           read_at = excluded.read_at`,
      ).run(
        e.id,
        e.root_id,
        e.size,
        e.mtime_ms,
        status,
        reason,
        parts.length,
        from,
        to,
        new Date().toISOString(),
      );
    });
  }

  /**
   * Reads one file: too heavy → « trop gros » without opening it; then
   * contentReadable() right before the reading (a file that became « en ligne
   * uniquement » since it was listed is never read); then the worker.
   */
  async readOne(e: PendingRow): Promise<ReadStatus> {
    const root = this.d.roots().find((r) => r.id === e.root_id);
    if (!root) return 'error';
    const abs = path.join(root.path, ...e.rel.split('/'));
    if (e.size > MAX_READ_BYTES) {
      this.write(e, 'toobig', `plus de ${MAX_READ_BYTES / 1024 / 1024} Mo`, []);
      return 'toobig';
    }
    const check = await this.d.guard.contentReadable(abs);
    if (!check.ok) {
      const status: ReadStatus = check.reason === 'online-only' ? 'online-only' : 'error';
      this.write(e, status, check.message, []);
      return status;
    }
    this.reads.push(abs);
    const r = await this.d.extract(abs, e.ext);
    const { status, reason } = statusOf(r);
    this.write(e, status, reason, status === 'ok' ? r.parts : []);
    return status;
  }

  /**
   * The task's work: the files left, most recent first, one at a time, until
   * none is left. Waits while a scan runs; stops when paused or cancelled.
   */
  async run(job: {
    signal: AbortSignal;
    step: (
      done: number,
      total: number | null,
      options?: { unit?: string; current?: string },
    ) => void;
    problem: (item: string, reason: string) => void;
  }): Promise<{ read: number; stopped: 'paused' | 'cancelled' | null }> {
    let done = 0;
    const seen = new Set<string>();
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, ms);
        job.signal.addEventListener('abort', () => {
          clearTimeout(t);
          resolve();
        });
      });
    for (;;) {
      if (job.signal.aborted) return { read: done, stopped: 'cancelled' };
      if (this.d.paused()) return { read: done, stopped: 'paused' };
      if (this.d.scanning()) {
        job.step(done, null, { unit: 'fichiers', current: 'En attente de la fin du scan' });
        await sleep(1000);
        continue;
      }
      const batch = this.pending(20).filter((e) => !seen.has(e.id));
      if (!batch.length) return { read: done, stopped: null };
      const total = done + this.pendingCount();
      for (const e of batch) {
        if (job.signal.aborted || this.d.paused() || this.d.scanning()) break;
        seen.add(e.id);
        job.step(done, Math.max(total, done), { unit: 'fichiers', current: e.name });
        const status = await this.readOne(e);
        if (status !== 'ok' && status !== 'notext') {
          const root = this.d.roots().find((r) => r.id === e.root_id);
          if (root)
            job.problem(
              path.join(root.path, ...e.rel.split('/')),
              READ_STATUS_LABEL[status] ?? status,
            );
        }
        done++;
        if (this.pauseMs > 0) await sleep(this.pauseMs);
      }
    }
  }

  /** « X fichiers lus sur Y », per scanned folder. */
  status(extra: { jobId: string | null; waitingForScan: boolean }): ContentStateDto {
    const db = this.d.ctx.db;
    const on = new Set(this.enabledRoots().map((r) => r.id));
    return {
      paused: this.d.paused(),
      waitingForScan: extra.waitingForScan,
      jobId: extra.jobId,
      roots: this.d.roots().map((root) => {
        const visible = visibleClause(this.d.ctx, [root], this.d.hiddenOf, false);
        const base = `FROM ${this.entries} e LEFT JOIN ${this.state} s ON s.entry_id = e.id
          AND s.size = e.size AND s.mtime_ms IS e.mtime_ms
          WHERE e.is_dir = 0 AND e.ext IN (${this.exts.map(() => '?').join(', ')}) AND ${visible.sql}`;
        const c = db
          .prepare(
            `SELECT COUNT(*) AS total, COUNT(s.entry_id) AS done,
                    SUM(s.status = 'ok') AS withText,
                    SUM(s.status IS NOT NULL AND s.status NOT IN ('ok', 'notext')) AS unread ${base}`,
          )
          .get(...this.exts, ...visible.params) as {
          total: number;
          done: number;
          withText: number | null;
          unread: number | null;
        };
        return {
          id: root.id,
          name: path.basename(root.path) || root.path,
          enabled: on.has(root.id),
          total: c.total,
          done: c.done,
          withText: c.withText ?? 0,
          unread: c.unread ?? 0,
        };
      }),
    };
  }

  /** The files not read, with their reason (the current state of each). */
  unread(limit = 1000): UnreadDto[] {
    const roots = this.d.roots();
    const visible = visibleClause(this.d.ctx, roots, this.d.hiddenOf, false);
    const byId = new Map(roots.map((r) => [r.id, r]));
    return (
      this.d.ctx.db
        .prepare(
          `SELECT e.id, e.root_id, e.rel, s.status, s.reason, s.read_at
           FROM ${this.state} s JOIN ${this.entries} e ON e.id = s.entry_id
             AND s.size = e.size AND s.mtime_ms IS e.mtime_ms
           WHERE s.status NOT IN ('ok', 'notext') AND ${visible.sql}
           ORDER BY s.read_at DESC LIMIT ?`,
        )
        .all(...visible.params, limit) as {
        id: string;
        root_id: string;
        rel: string;
        status: ReadStatus;
        reason: string | null;
        read_at: string;
      }[]
    ).map((r) => ({
      id: r.id,
      path: path.join(byId.get(r.root_id)!.path, ...r.rel.split('/')),
      status: r.status,
      label: READ_STATUS_LABEL[r.status] ?? r.status,
      reason: r.reason,
      at: r.read_at,
    }));
  }

  /**
   * The files whose text holds every word (the beginning of each), grouped by
   * file, the most relevant first; only a text that is still the file's own
   * (same size and date), in a folder turned on, visible, not gone.
   */
  search(query: string, filters: SearchFilters = {}, limit = 100): ContentSearchDto {
    const t0 = performance.now();
    const roots = this.enabledRoots();
    const fts = ftsQuery(query);
    if (!fts || !roots.length) return { query, results: [], ms: 0, enabled: roots.length > 0 };
    const visible = visibleClause(this.d.ctx, roots, this.d.hiddenOf, filters.hidden === true);
    const filter = filterClause(filters);
    const rows = this.d.ctx.db
      .prepare(
        `SELECT ${HIT_COLUMNS}, ${this.text}.part AS part,
                snippet(${this.text}, 2, ?, ?, '…', 14) AS snippet, ${this.text}.rank AS rank
         FROM ${this.text}
         JOIN ${this.state} s ON s.entry_id = ${this.text}.entry_id
         JOIN ${this.entries} e ON e.id = ${this.text}.entry_id AND s.size = e.size AND s.mtime_ms IS e.mtime_ms
         WHERE ${this.text} MATCH ? AND s.status = 'ok' AND ${visible.sql} AND ${filter.sql}
         ORDER BY ${this.text}.rank LIMIT 2000`,
      )
      .all(
        SEARCH_MARK_OPEN,
        SEARCH_MARK_CLOSE,
        fts,
        ...visible.params,
        ...filter.params,
      ) as (HitRow & {
      part: string;
      snippet: string;
      rank: number;
    })[];
    const byId = new Map(roots.map((r) => [r.id, r]));
    const groups = new Map<string, ContentHitDto>();
    for (const r of rows) {
      let g = groups.get(r.id);
      if (!g) {
        if (groups.size >= limit) continue;
        g = { ...hitOf(byId, r), hits: [], partCount: 0 };
        groups.set(r.id, g);
      }
      g.partCount++;
      if (g.hits.length < 5) g.hits.push({ part: r.part, snippet: r.snippet });
    }
    // A PDF's pages in their order, after the most relevant one.
    for (const g of groups.values()) {
      const [first, ...rest] = g.hits;
      rest.sort((a, b) => (Number(a.part) || 0) - (Number(b.part) || 0));
      g.hits = first ? [first, ...rest] : [];
    }
    return {
      query,
      results: [...groups.values()],
      ms: Math.round(performance.now() - t0),
      enabled: true,
    };
  }
}
