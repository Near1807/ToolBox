// v0.52.4 (ADR 0072): the labels of the real files and folders, kept in
// ToolBox's base — NEVER in the files (no NTFS stream, no hidden file, no
// desktop.ini). A label is tied to its fichiers__entries row; the scan keeps
// the row when Windows' identity (file_id + volume) comes back renamed or
// moved inside a scanned folder. When the row is lost anyway (another scanned
// folder, another disk, a copy then a delete, a OneDrive file « en ligne
// uniquement » renamed), its anchor finds it again — identity, then name +
// size + date, then the content's fingerprint — and only when exactly ONE
// file matches; otherwise the label waits in « Étiquettes en attente » until
// Thomas decides. A label is never lost in silence, never removed without his
// click. Every read of a content goes through contentReadable (content.ts).
import path from 'node:path';
import { HttpError, newId, uuidParam, type ModuleContext } from '@hub/sdk/core';
import type { AgendaService } from '../../agenda/contract';
import { deduce } from '../shared/deduce';
import {
  countCarriers,
  effectiveLabels,
  isFamily,
  cleanValue,
  labelKey,
  openProposals,
  inverseOf,
  type ChainNode,
  type LabelMode,
  type LabelOp,
  type LabelRowLite,
} from '../shared/labels';
import { natureFromRules, type LearnedRule } from '../shared/learn';
import type {
  LabelPendingDto,
  LabelSummaryDto,
  EntryLabelsDto,
  LabelFilesDto,
} from '../shared/scan-types';
import { LABEL_FAMILIES, type LabelDto, type LabelFamily } from '../shared/types';
import type { ContentGuard } from './content';
import { hashFile } from './hash';
import { HIT_COLUMNS, hitOf, visibleClause, type HitRow, type SearchRoot } from './search-names';

/** Every content read by the anchors (tests: the spy — an « en ligne uniquement » file is never there). */
export const fingerprintReads: string[] = [];

/** At most this many same-size files compared by fingerprint for one lost label. */
export const MAX_FINGERPRINT_CANDIDATES = 20;

/** A SQL piece and its parameters. */
export interface Clause {
  sql: string;
  params: unknown[];
}

interface EntryLite {
  id: string;
  root_id: string;
  rel: string;
  name: string;
  ext: string;
  is_dir: number;
  size: number;
  mtime_ms: number | null;
  file_id: string | null;
  volume: string | null;
  online_only: number;
  created_at: string;
  deleted_at: string | null;
}

interface AnchorRow {
  id: string;
  created_at: string;
  entry_id: string;
  root_id: string;
  rel: string;
  name: string;
  is_dir: number;
  size: number;
  mtime_ms: number | null;
  file_id: string | null;
  volume: string | null;
  online_only: number;
  fingerprint: string | null;
  fp_size: number | null;
  fp_mtime: number | null;
  fp_state: string | null;
  /** v0.53.0: « trashed » = its file sent to the Recycle Bin by ToolBox (not looked for). */
  state: 'ok' | 'pending' | 'forgotten' | 'trashed';
  /** Since when the anchor follows its current row (a candidate must be newer). */
  seen_at: string;
  lost_at: string | null;
  candidates: string | null;
}

/** How a label found its file again (the journal, shown on the file). */
export type AttachHow = 'identity' | 'name-size-date' | 'fingerprint' | 'size-date' | 'chosen';

export const HOW_LABEL: Record<AttachHow, string> = {
  identity: 'même fichier pour Windows (déplacé dans un autre dossier scanné)',
  'name-size-date': 'même nom, même taille et même date',
  fingerprint: 'même contenu (empreinte)',
  'size-date': 'même taille et même date (fichier OneDrive en ligne uniquement)',
  chosen: 'rattachée par toi',
};

export interface LabelsDeps {
  ctx: ModuleContext;
  guard: ContentGuard;
  roots: () => SearchRoot[];
  hiddenOf: (rootId: string) => string[];
  /** Tests: a spy on the reads. */
  hash?: (file: string) => Promise<string>;
}

const ENTRY_COLS =
  'id, root_id, rel, name, ext, is_dir, size, mtime_ms, file_id, volume, online_only, created_at, deleted_at';

const subtree = (alias: string, rootId: string, rel: string): Clause =>
  rel === ''
    ? { sql: `${alias}.root_id = ?`, params: [rootId] }
    : {
        sql: `(${alias}.root_id = ? AND (${alias}.rel = ? OR substr(${alias}.rel, 1, ?) = ?))`,
        params: [rootId, rel, rel.length + 1, `${rel}/`],
      };

const isUnder = (a: { root_id: string; rel: string }, b: { root_id: string; rel: string }) =>
  a.root_id === b.root_id && a.rel !== b.rel && (a.rel === '' || b.rel.startsWith(`${a.rel}/`));

const ancestorsOf = (rel: string) => {
  const parts = rel ? rel.split('/') : [];
  return ['', ...parts.map((_, i) => parts.slice(0, i + 1).join('/'))];
};

export class LabelStore {
  private readonly t: {
    entries: string;
    labels: string;
    anchors: string;
    log: string;
    marks: string;
    favorites: string;
  };
  private readonly hash: (file: string) => Promise<string>;
  /** Fingerprints and reattaching, one at a time. */
  private chain: Promise<unknown> = Promise.resolve();
  private closed = false;

  constructor(private readonly d: LabelsDeps) {
    const db = d.ctx.db;
    this.t = {
      entries: db.table('entries'),
      labels: db.table('labels'),
      anchors: db.table('anchors'),
      log: db.table('attach_log'),
      marks: db.table('marks'),
      favorites: db.table('favorites'),
    };
    this.hash = d.hash ?? hashFile;
    d.ctx.onShutdown(() => {
      this.closed = true;
    });
  }

  private get db() {
    return this.d.ctx.db;
  }

  private rootPath(rootId: string): string | null {
    return this.d.roots().find((r) => r.id === rootId)?.path ?? null;
  }

  private absOf(rootId: string, rel: string): string | null {
    const root = this.rootPath(rootId);
    if (root === null) return null;
    return rel ? path.join(root, ...rel.split('/')) : root;
  }

  /** « Cours › Thermo » (the scanned folder's name for itself). */
  private whereOf(rootId: string, rel: string): string {
    if (rel) return rel.split('/').join(' › ');
    const root = this.rootPath(rootId);
    return root ? path.basename(root) || root : '?';
  }

  private entry(id: string): EntryLite | undefined {
    return this.db.prepare(`SELECT ${ENTRY_COLS} FROM ${this.t.entries} WHERE id = ?`).get(id) as
      EntryLite | undefined;
  }

  private rowsOf(entryIds: readonly string[]): Map<string, LabelRowLite[]> {
    const out = new Map<string, LabelRowLite[]>();
    for (let i = 0; i < entryIds.length; i += 500) {
      const ids = entryIds.slice(i, i + 500);
      if (!ids.length) continue;
      const rows = this.db
        .prepare(
          `SELECT entry_id, family, value, mode FROM ${this.t.labels}
           WHERE deleted_at IS NULL AND entry_id IN (${ids.map(() => '?').join(', ')})
           ORDER BY created_at`,
        )
        .all(...ids) as (LabelRowLite & { entry_id: string })[];
      for (const r of rows) {
        const list = out.get(r.entry_id) ?? [];
        list.push({ family: r.family, value: r.value, mode: r.mode });
        out.set(r.entry_id, list);
      }
    }
    return out;
  }

  /** The labels of a folder's ancestors (itself included), as a chain from the top. */
  private chainTo(rootId: string, rel: string): ChainNode[] {
    const rels = ancestorsOf(rel);
    const dirs = this.db
      .prepare(
        `SELECT id, rel FROM ${this.t.entries}
         WHERE root_id = ? AND is_dir = 1 AND deleted_at IS NULL AND rel IN (${rels.map(() => '?').join(', ')})`,
      )
      .all(rootId, ...rels) as { id: string; rel: string }[];
    const byRel = new Map(dirs.map((d) => [d.rel, d.id]));
    const rows = this.rowsOf(dirs.map((d) => d.id));
    return rels.map((r) => ({
      where: this.whereOf(rootId, r),
      labels: rows.get(byRel.get(r) ?? '') ?? [],
    }));
  }

  /** The labels of a folder's children (the folder view): one query for the chain, one for them. */
  labelsOfChildren(
    rootId: string,
    parentRel: string,
    ids: readonly string[],
  ): Map<string, LabelDto[]> {
    const chain = this.chainTo(rootId, parentRel);
    const own = this.rowsOf(ids);
    const out = new Map<string, LabelDto[]>();
    const inherited = chain.some((n) => n.labels.length);
    for (const id of ids) {
      const mine = own.get(id);
      if (!mine && !inherited) continue;
      const labels = effectiveLabels([...chain, { where: '', labels: mine ?? [] }]);
      if (labels.length) out.set(id, labels);
    }
    return out;
  }

  /** An element's labels, its proposals, and how it was found again (if it was). */
  entryLabels(id: string): EntryLabelsDto {
    const e = this.entry(id);
    if (!e || e.deleted_at)
      throw new HttpError(404, 'Fichier introuvable (le scan ne le connaît plus)');
    const parentRel = e.rel.includes('/') ? e.rel.slice(0, e.rel.lastIndexOf('/')) : '';
    const chain = e.rel === '' ? [] : this.chainTo(e.root_id, parentRel);
    const own = this.rowsOf([id]).get(id) ?? [];
    const labels = effectiveLabels([...chain, { where: '', labels: own }]);
    const proposals = openProposals(this.guesses(e), labels, own);
    const last = this.db
      .prepare(
        `SELECT at, old_path, how FROM ${this.t.log} WHERE to_entry = ? ORDER BY at DESC LIMIT 1`,
      )
      .get(id) as { at: string; old_path: string; how: AttachHow } | undefined;
    return {
      labels,
      proposals,
      refused: own
        .filter((l) => l.mode === 'refuse')
        .map((l) => ({ family: l.family, value: l.value })),
      attached: last ? { at: last.at, oldPath: last.old_path, how: HOW_LABEL[last.how] } : null,
    };
  }

  /**
   * What ToolBox proposes for an element (nothing written): its extension,
   * its date, a course of the Agenda in its name (its prof when the course has
   * one), and the nature Thomas gave the same extension in the same folder
   * (learned, twice at least). No clue: nothing, never at random.
   */
  private guesses(e: EntryLite): LabelDto[] {
    let courses: ReturnType<AgendaService['courses']>;
    try {
      courses = this.d.ctx.services.optional<AgendaService>('agenda')?.courses() ?? [];
    } catch {
      courses = [];
    }
    const { labels } = deduce({
      name: e.name,
      isDirectory: e.is_dir === 1,
      fileDate: e.mtime_ms === null ? null : new Date(e.mtime_ms).toISOString(),
      provenance: null,
      folders: [],
      courses,
      sites: [],
    });
    if (e.is_dir || !e.ext) return labels;
    // Learned: the nature of this extension among its neighbours (Thomas's own labels).
    const parentRel = e.rel.includes('/') ? e.rel.slice(0, e.rel.lastIndexOf('/')) : '';
    const rows = this.db
      .prepare(
        `SELECT l.value FROM ${this.t.labels} l JOIN ${this.t.entries} e ON e.id = l.entry_id
         WHERE e.root_id = ? AND e.parent_rel = ? AND e.ext = ? AND e.id <> ? AND e.deleted_at IS NULL
           AND l.family = 'nature' AND l.mode = 'set' AND l.deleted_at IS NULL`,
      )
      .all(e.root_id, parentRel, e.ext, e.id) as { value: string }[];
    const counts = new Map<string, number>();
    for (const r of rows) counts.set(r.value, (counts.get(r.value) ?? 0) + 1);
    const rules: LearnedRule[] = [...counts].map(([value, hits]) => ({
      id: value,
      kind: 'ext',
      key: `here:${e.ext}`,
      value,
      hits,
      misses: rows.length - hits,
    }));
    const learned = natureFromRules(rules, 'here', e.ext, () => this.whereOf(e.root_id, parentRel));
    if (!learned) return labels;
    return [
      ...labels.filter((l) => l.family !== 'nature'),
      { family: 'nature', value: learned.nature, origin: 'guessed', reason: learned.reason },
    ];
  }

  /** The changes of the labels (a click); answers the changes that undo them (« Annuler »). */
  apply(ops: readonly LabelOp[]): LabelOp[] {
    const undo: LabelOp[] = [];
    const now = new Date().toISOString();
    const touched = new Set<string>();
    this.db.transaction(() => {
      for (const o of ops) {
        const e = this.entry(o.entryId);
        if (!e || e.deleted_at)
          throw new HttpError(404, 'Fichier introuvable (le scan ne le connaît plus)');
        const mode: LabelMode = o.op.endsWith('exclude')
          ? 'exclude'
          : o.op.endsWith('refuse')
            ? 'refuse'
            : 'set';
        const on = !o.op.startsWith('un');
        const current = (
          this.db
            .prepare(
              `SELECT id, value FROM ${this.t.labels} WHERE entry_id = ? AND family = ? AND mode = ? AND deleted_at IS NULL`,
            )
            .all(o.entryId, o.family, mode) as { id: string; value: string }[]
        ).filter((r) => labelKey({ family: o.family, value: r.value }) === labelKey(o));
        if (on && !current.length) {
          this.db
            .prepare(
              `INSERT INTO ${this.t.labels} (id, created_at, updated_at, entry_id, family, value, mode) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(newId(), now, now, o.entryId, o.family, o.value, mode);
          undo.unshift(inverseOf(o));
          touched.add(o.entryId);
        } else if (!on && current.length) {
          for (const r of current)
            this.db
              .prepare(`UPDATE ${this.t.labels} SET deleted_at = ?, updated_at = ? WHERE id = ?`)
              .run(now, now, r.id);
          undo.unshift(inverseOf({ ...o, value: current[0]!.value }));
          touched.add(o.entryId);
        }
      }
      for (const id of touched) this.anchor(id, now);
    });
    if (touched.size) this.later(() => this.fingerprints());
    return undo;
  }

  /**
   * v0.53.5: a favorite or a « Discret » gets the same anchor as a label (what
   * finds it again after a move outside ToolBox). Called inside the caller's
   * transaction; the fingerprint follows in the background.
   */
  keep(entryId: string, now: string): void {
    this.anchor(entryId, now);
    this.later(() => this.fingerprints());
  }

  /** Something of Thomas's is kept on this element: a label, a favorite, a mark. */
  private holds(entryId: string): boolean {
    return Boolean(
      this.db
        .prepare(
          `SELECT 1 FROM ${this.t.labels} WHERE entry_id = ? AND mode = 'set' AND deleted_at IS NULL
           UNION ALL SELECT 1 FROM ${this.t.favorites} WHERE entry_id = ? AND deleted_at IS NULL
           UNION ALL SELECT 1 FROM ${this.t.marks} WHERE entry_id = ? AND deleted_at IS NULL LIMIT 1`,
        )
        .get(entryId, entryId, entryId),
    );
  }

  /** An element with labels gets its anchor (what finds it again); kept as long as it has some. */
  private anchor(entryId: string, now: string): void {
    const e = this.entry(entryId);
    if (!e) return;
    const exists = this.db
      .prepare(`SELECT id FROM ${this.t.anchors} WHERE entry_id = ?`)
      .get(entryId);
    if (exists) return;
    this.db
      .prepare(
        `INSERT INTO ${this.t.anchors} (id, created_at, updated_at, entry_id, root_id, rel, name, is_dir, size, mtime_ms, file_id, volume, online_only, state, seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ok', ?)`,
      )
      .run(
        newId(),
        now,
        now,
        e.id,
        e.root_id,
        e.rel,
        e.name,
        e.is_dir,
        e.is_dir ? this.filesUnder(e.root_id, e.rel) : e.size,
        e.mtime_ms,
        e.file_id,
        e.volume,
        e.online_only,
        now,
      );
  }

  private filesUnder(rootId: string, rel: string): number {
    const c = subtree('e', rootId, rel);
    return (
      this.db
        .prepare(
          `SELECT COUNT(*) AS n FROM ${this.t.entries} e WHERE ${c.sql} AND e.is_dir = 0 AND e.link = 0 AND e.deleted_at IS NULL`,
        )
        .get(...c.params) as { n: number }
    ).n;
  }

  /** Runs after what is queued (one at a time); errors are logged, never thrown. */
  private later(task: () => Promise<unknown> | unknown): Promise<unknown> {
    this.chain = this.chain
      .then(() => (this.closed ? null : task()))
      .catch((error: unknown) => this.d.ctx.logger.warn(`Étiquettes : ${String(error)}`));
    return this.chain;
  }

  /** Waits for the fingerprints and the reattaching queued (routes, tests). */
  settled(): Promise<unknown> {
    return this.later(() => null);
  }

  /** The fingerprint of a file, through contentReadable (null: not readable, with why). */
  private async fingerprint(
    rootId: string,
    rel: string,
  ): Promise<{ sha: string } | { refused: string }> {
    const abs = this.absOf(rootId, rel);
    if (!abs) return { refused: 'outside' };
    const check = await this.d.guard.contentReadable(abs);
    if (!check.ok) return { refused: check.reason };
    fingerprintReads.push(abs);
    if (fingerprintReads.length > 1000) fingerprintReads.splice(0, 500);
    return { sha: await this.hash(abs) };
  }

  /** The labelled files' fingerprints, computed when missing or out of date. */
  private async fingerprints(): Promise<void> {
    const due = this.db
      .prepare(
        `SELECT a.id, e.root_id, e.rel, e.size, e.mtime_ms, e.online_only FROM ${this.t.anchors} a
         JOIN ${this.t.entries} e ON e.id = a.entry_id
         WHERE a.deleted_at IS NULL AND a.state = 'ok' AND a.is_dir = 0 AND e.deleted_at IS NULL
           AND (a.fp_size IS NULL OR a.fp_size <> e.size OR a.fp_mtime IS NOT e.mtime_ms)`,
      )
      .all() as {
      id: string;
      root_id: string;
      rel: string;
      size: number;
      mtime_ms: number | null;
      online_only: number;
    }[];
    for (const a of due) {
      if (this.closed) return;
      const r = await this.fingerprint(a.root_id, a.rel).catch((e: unknown) => ({
        refused: String(e),
      }));
      this.db
        .prepare(
          `UPDATE ${this.t.anchors} SET fingerprint = ?, fp_size = ?, fp_mtime = ?, fp_state = ?, updated_at = ? WHERE id = ?`,
        )
        .run(
          'sha' in r ? r.sha : null,
          a.size,
          a.mtime_ms,
          'sha' in r ? 'done' : r.refused,
          new Date().toISOString(),
          a.id,
        );
    }
  }

  /** After a scan or a change seen by the tracking: the anchors follow, the lost ones are looked for. */
  reconcile(): Promise<unknown> {
    return this.later(async () => {
      await this.follow();
      await this.fingerprints();
    });
  }

  private async follow(): Promise<void> {
    const anchors = this.db
      .prepare(`SELECT * FROM ${this.t.anchors} WHERE deleted_at IS NULL AND state <> 'forgotten'`)
      .all() as AnchorRow[];
    if (!anchors.length) return;
    const live = new Set(this.d.roots().map((r) => r.id));
    const now = new Date().toISOString();
    const lost: AnchorRow[] = [];
    for (const a of anchors) {
      const e = this.entry(a.entry_id);
      if (e && !e.deleted_at && live.has(e.root_id)) {
        // Alive (renamed or moved by its identity: the row followed): its anchor follows.
        this.db
          .prepare(
            `UPDATE ${this.t.anchors} SET root_id = ?, rel = ?, name = ?, size = ?, mtime_ms = ?, file_id = COALESCE(?, file_id),
               volume = COALESCE(?, volume), online_only = ?, state = 'ok', lost_at = NULL, candidates = NULL, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            e.root_id,
            e.rel,
            e.name,
            e.is_dir ? this.filesUnder(e.root_id, e.rel) : e.size,
            e.mtime_ms,
            e.file_id,
            e.volume,
            e.online_only,
            now,
            a.id,
          );
      } else if (a.state !== 'trashed') lost.push(a);
      // v0.53.0 (ADR 0073): sent to the Recycle Bin by ToolBox (a click): not lost, kept as it
      // was; back to « ok » when the file comes back (Annuler, or restored from the Recycle Bin).
    }
    if (!lost.length) return;
    const anchored = new Set(
      (
        this.db
          .prepare(
            `SELECT entry_id FROM ${this.t.anchors} WHERE deleted_at IS NULL AND state <> 'forgotten'`,
          )
          .all() as { entry_id: string }[]
      ).map((r) => r.entry_id),
    );
    const free = (rows: EntryLite[]) =>
      rows.filter((r) => !anchored.has(r.id) && live.has(r.root_id) && r.rel !== '');
    const found = new Map<string, { anchor: AnchorRow; to: EntryLite; how: AttachHow }>();
    const pending = new Map<string, string[]>();
    const taken = new Map<string, number>();

    for (const a of lost) {
      const candidates = new Set<string>();
      const newer = (rows: EntryLite[]) => free(rows).filter((r) => r.created_at > a.seen_at);
      // 1. The same identity for Windows, in another scanned folder — and, since a
      // deleted file's number can be given to a new one, the same size and date
      // (a file) or the same name (a folder).
      if (a.file_id && a.volume) {
        const same = free(
          this.db
            .prepare(
              `SELECT ${ENTRY_COLS} FROM ${this.t.entries} WHERE volume = ? AND file_id = ? AND is_dir = ? AND deleted_at IS NULL AND id <> ?`,
            )
            .all(a.volume, a.file_id, a.is_dir, a.entry_id) as EntryLite[],
        ).filter((r) =>
          a.is_dir ? r.name === a.name : r.size === a.size && r.mtime_ms === a.mtime_ms,
        );
        if (same.length === 1) {
          found.set(a.id, { anchor: a, to: same[0]!, how: 'identity' });
          continue;
        }
      }
      // 2. Same name, size and date, appeared since (another disk, a copy then a delete).
      const byName = newer(
        this.db
          .prepare(
            `SELECT ${ENTRY_COLS} FROM ${this.t.entries} WHERE name = ? AND is_dir = ? AND deleted_at IS NULL AND link = 0 ${a.is_dir ? '' : 'AND size = ? AND mtime_ms IS ?'}`,
          )
          .all(a.name, a.is_dir, ...(a.is_dir ? [] : [a.size, a.mtime_ms])) as EntryLite[],
      ).filter((r) => !a.is_dir || this.filesUnder(r.root_id, r.rel) === a.size);
      for (const r of byName) candidates.add(r.id);
      if (byName.length === 1) {
        found.set(a.id, { anchor: a, to: byName[0]!, how: 'name-size-date' });
        taken.set(byName[0]!.id, (taken.get(byName[0]!.id) ?? 0) + 1);
        continue;
      }
      if (!a.is_dir && byName.length === 0) {
        const sameSize = newer(
          this.db
            .prepare(
              `SELECT ${ENTRY_COLS} FROM ${this.t.entries} WHERE size = ? AND is_dir = 0 AND deleted_at IS NULL AND link = 0`,
            )
            .all(a.size) as EntryLite[],
        );
        if (a.fingerprint) {
          // 3. The same content (its fingerprint, read through contentReadable).
          const matches: EntryLite[] = [];
          for (const r of sameSize.slice(0, MAX_FINGERPRINT_CANDIDATES)) {
            if (this.closed) return;
            const fp = await this.fingerprint(r.root_id, r.rel).catch(() => null);
            if (fp && 'sha' in fp && fp.sha === a.fingerprint) matches.push(r);
          }
          for (const r of matches) candidates.add(r.id);
          if (matches.length === 1) {
            found.set(a.id, { anchor: a, to: matches[0]!, how: 'fingerprint' });
            taken.set(matches[0]!.id, (taken.get(matches[0]!.id) ?? 0) + 1);
            continue;
          }
        } else {
          // 4. No fingerprint (« en ligne uniquement »: never read): same size, date and extension.
          const ext = a.name.includes('.')
            ? a.name.slice(a.name.lastIndexOf('.') + 1).toLowerCase()
            : '';
          const same = sameSize.filter((r) => r.mtime_ms === a.mtime_ms && r.ext === ext);
          for (const r of same) candidates.add(r.id);
          if (same.length === 1) {
            found.set(a.id, { anchor: a, to: same[0]!, how: 'size-date' });
            taken.set(same[0]!.id, (taken.get(same[0]!.id) ?? 0) + 1);
            continue;
          }
        }
      }
      pending.set(a.id, [...candidates]);
    }
    // A file two lost labels both point to: neither is reattached automatically.
    for (const [id, f] of found)
      if (f.how !== 'identity' && (taken.get(f.to.id) ?? 0) > 1) {
        found.delete(id);
        pending.set(id, [f.to.id]);
      }
    this.db.transaction(() => {
      for (const f of found.values()) this.attachTo(f.anchor, f.to, f.how, now);
      for (const a of lost) {
        const c = pending.get(a.id);
        if (!c) continue;
        this.db
          .prepare(
            `UPDATE ${this.t.anchors} SET state = 'pending', lost_at = COALESCE(lost_at, ?), candidates = ?, updated_at = ? WHERE id = ?`,
          )
          .run(now, JSON.stringify(c), now, a.id);
      }
    });
    if (found.size)
      this.d.ctx.logger.info(`Étiquettes : ${found.size} rattachée(s) après un déplacement`);
  }

  /** The labels (and the marks, the favorites) move to the file found again; recorded in the journal. */
  private attachTo(a: AnchorRow, to: EntryLite, how: AttachHow, now: string): void {
    for (const table of [this.t.labels, this.t.marks, this.t.favorites])
      this.db
        .prepare(`UPDATE ${table} SET entry_id = ?, updated_at = ? WHERE entry_id = ?`)
        .run(to.id, now, a.entry_id);
    this.db
      .prepare(
        `UPDATE ${this.t.anchors} SET entry_id = ?, root_id = ?, rel = ?, name = ?, size = ?, mtime_ms = ?, file_id = ?, volume = ?,
           online_only = ?, state = 'ok', lost_at = NULL, candidates = NULL, seen_at = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        to.id,
        to.root_id,
        to.rel,
        to.name,
        to.is_dir ? this.filesUnder(to.root_id, to.rel) : to.size,
        to.mtime_ms,
        to.file_id,
        to.volume,
        to.online_only,
        now,
        now,
        a.id,
      );
    this.db
      .prepare(
        `INSERT INTO ${this.t.log} (id, at, anchor_id, from_entry, to_entry, old_path, new_path, how) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newId(),
        now,
        a.id,
        a.entry_id,
        to.id,
        this.absOf(a.root_id, a.rel) ?? a.rel,
        this.absOf(to.root_id, to.rel) ?? to.rel,
        how,
      );
  }

  /** « Étiquettes en attente »: lost files, with their old path and their candidates. */
  pending(): LabelPendingDto[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM ${this.t.anchors} WHERE deleted_at IS NULL AND state = 'pending' ORDER BY lost_at DESC`,
      )
      .all() as AnchorRow[];
    const roots = new Map(this.d.roots().map((r) => [r.id, r]));
    // v0.53.5: an anchor that keeps nothing any more (favorite taken off) is not waiting.
    return rows
      .filter((a) => this.holds(a.entry_id))
      .map((a) => {
        const labels = (this.rowsOf([a.entry_id]).get(a.entry_id) ?? []).filter(
          (l) => l.mode === 'set',
        );
        const ids = a.candidates ? (JSON.parse(a.candidates) as string[]) : [];
        const candidates = ids
          .map((id) => this.entry(id))
          .filter((e): e is EntryLite => Boolean(e && !e.deleted_at && roots.has(e.root_id)))
          .map((e) => ({
            ...hitOf(roots, e as unknown as HitRow),
            path: this.absOf(e.root_id, e.rel) ?? e.rel,
          }));
        return {
          id: a.id,
          oldPath: this.absOf(a.root_id, a.rel) ?? a.rel,
          name: a.name,
          dir: a.is_dir === 1,
          lostAt: a.lost_at ?? a.seen_at,
          labels: labels.map((l) => ({ family: l.family, value: l.value })),
          candidates,
        };
      });
  }

  /** « Rattacher à… » (Thomas's click): to a candidate or any file of the scan. */
  attach(anchorId: string, entryId: string): void {
    const a = this.db
      .prepare(
        `SELECT * FROM ${this.t.anchors} WHERE id = ? AND deleted_at IS NULL AND state = 'pending'`,
      )
      .get(anchorId) as AnchorRow | undefined;
    if (!a) throw new HttpError(404, 'Étiquette en attente introuvable');
    const to = this.entry(entryId);
    if (!to || to.deleted_at)
      throw new HttpError(404, 'Fichier introuvable (le scan ne le connaît plus)');
    if (to.is_dir !== a.is_dir)
      throw new HttpError(400, a.is_dir ? 'Choisis un dossier' : 'Choisis un fichier');
    const other = this.db
      .prepare(
        `SELECT id FROM ${this.t.anchors} WHERE entry_id = ? AND deleted_at IS NULL AND state <> 'forgotten'`,
      )
      .get(entryId);
    if (other) throw new HttpError(409, 'Ce fichier a déjà ses propres étiquettes');
    const now = new Date().toISOString();
    this.db.transaction(() => this.attachTo(a, to, 'chosen', now));
    this.later(() => this.fingerprints());
  }

  /** « Oublier » (Thomas's click, after a confirmation): its labels are deleted (logically). */
  forget(anchorId: string): void {
    const a = this.db
      .prepare(
        `SELECT * FROM ${this.t.anchors} WHERE id = ? AND deleted_at IS NULL AND state = 'pending'`,
      )
      .get(anchorId) as AnchorRow | undefined;
    if (!a) throw new HttpError(404, 'Étiquette en attente introuvable');
    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE ${this.t.labels} SET deleted_at = ?, updated_at = ? WHERE entry_id = ? AND deleted_at IS NULL`,
        )
        .run(now, now, a.entry_id);
      // v0.53.5: its favorite and its marks go with it (the same click, the same confirmation).
      for (const table of [this.t.favorites, this.t.marks])
        this.db
          .prepare(
            `UPDATE ${table} SET deleted_at = ?, updated_at = ? WHERE entry_id = ? AND deleted_at IS NULL`,
          )
          .run(now, now, a.entry_id);
      this.db
        .prepare(`UPDATE ${this.t.anchors} SET state = 'forgotten', updated_at = ? WHERE id = ?`)
        .run(now, a.id);
    });
  }

  // ---- Seeing by label ----

  /** The rows of one label (sets and exclusions) on live elements. */
  private nodesOf(family: LabelFamily, value: string) {
    const rows = this.db
      .prepare(
        `SELECT l.value, l.mode, e.root_id, e.rel, e.is_dir FROM ${this.t.labels} l JOIN ${this.t.entries} e ON e.id = l.entry_id
         WHERE l.family = ? AND l.mode IN ('set', 'exclude') AND l.deleted_at IS NULL AND e.deleted_at IS NULL`,
      )
      .all(family) as {
      value: string;
      mode: 'set' | 'exclude';
      root_id: string;
      rel: string;
      is_dir: number;
    }[];
    const key = labelKey({ family, value });
    const live = new Set(this.d.roots().map((r) => r.id));
    return rows.filter((r) => live.has(r.root_id) && labelKey({ family, value: r.value }) === key);
  }

  /**
   * The SQL keeping the entries (`e`) that carry a label: under one of its
   * « set » rows and not under the nearest rows below it (each counts for
   * itself). Exact, whatever the nesting.
   */
  labelClause(family: LabelFamily, value: string): Clause {
    const nodes = this.nodesOf(family, value);
    const terms: string[] = [];
    const params: unknown[] = [];
    for (const n of nodes) {
      if (n.mode !== 'set') continue;
      const own = subtree('e', n.root_id, n.rel);
      const below = nodes.filter(
        (d) => isUnder(n, d) && !nodes.some((m) => isUnder(n, m) && isUnder(m, d)),
      );
      const parts = [own.sql];
      params.push(...own.params);
      for (const d of below) {
        const c = subtree('e', d.root_id, d.rel);
        parts.push(`NOT ${c.sql}`);
        params.push(...c.params);
      }
      terms.push(`(${parts.join(' AND ')})`);
    }
    return { sql: terms.length ? `(${terms.join(' OR ')})` : '0', params };
  }

  /** The filters « family:value » (AND between families, OR inside one). */
  selectionClause(selection: readonly string[]): Clause | null {
    const byFamily = new Map<LabelFamily, string[]>();
    for (const s of selection) {
      const i = s.indexOf(':');
      const family = s.slice(0, i);
      const value = cleanValue(s.slice(i + 1));
      if (i < 0 || !isFamily(family) || !value) continue;
      byFamily.set(family, [...(byFamily.get(family) ?? []), value]);
    }
    if (!byFamily.size) return null;
    const parts: string[] = [];
    const params: unknown[] = [];
    for (const [family, values] of byFamily) {
      const ors = values.map((v) => this.labelClause(family, v));
      parts.push(`(${ors.map((c) => c.sql).join(' OR ')})`);
      for (const c of ors) params.push(...c.params);
    }
    return { sql: parts.join(' AND '), params };
  }

  /** The « Étiquettes » page: each family and its values, with the files that carry them. */
  summary(): LabelSummaryDto {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT l.family, l.value FROM ${this.t.labels} l JOIN ${this.t.entries} e ON e.id = l.entry_id
         WHERE l.mode = 'set' AND l.deleted_at IS NULL AND e.deleted_at IS NULL`,
      )
      .all() as { family: LabelFamily; value: string }[];
    const seen = new Map<string, { family: LabelFamily; value: string }>();
    for (const r of rows) if (!seen.has(labelKey(r))) seen.set(labelKey(r), r);
    const families = LABEL_FAMILIES.map((family) => ({
      family,
      values: [...seen.values()]
        .filter((v) => v.family === family)
        .map((v) => {
          const nodes = this.nodesOf(family, v.value);
          const count = countCarriers(
            nodes.map((n) => ({ rootId: n.root_id, rel: n.rel, mode: n.mode })),
            (i) => (nodes[i]!.is_dir ? this.filesUnder(nodes[i]!.root_id, nodes[i]!.rel) : 1),
          );
          return {
            value: v.value,
            count,
            folders: nodes.filter((n) => n.mode === 'set' && n.is_dir).length,
          };
        })
        .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, 'fr')),
    })).filter((f) => f.values.length);
    const pending = (
      this.db
        .prepare(
          `SELECT entry_id FROM ${this.t.anchors} WHERE deleted_at IS NULL AND state = 'pending'`,
        )
        .all() as { entry_id: string }[]
    ).filter((a) => this.holds(a.entry_id)).length;
    return { families, pending };
  }

  /** The files carrying the labels chosen (all scanned folders), a page at a time. */
  files(selection: readonly string[], offset: number, limit = 200): LabelFilesDto {
    const clause = this.selectionClause(selection);
    if (!clause) return { total: 0, files: [] };
    const roots = this.d.roots();
    const visible = visibleClause(this.d.ctx, roots, this.d.hiddenOf, false);
    const where = `e.is_dir = 0 AND ${visible.sql} AND ${clause.sql}`;
    const total = (
      this.db
        .prepare(`SELECT COUNT(*) AS n FROM ${this.t.entries} e WHERE ${where}`)
        .get(...visible.params, ...clause.params) as { n: number }
    ).n;
    const rows = this.db
      .prepare(
        `SELECT ${HIT_COLUMNS} FROM ${this.t.entries} e WHERE ${where} ORDER BY e.mtime_ms DESC LIMIT ? OFFSET ?`,
      )
      .all(...visible.params, ...clause.params, limit, Math.max(0, offset)) as HitRow[];
    const byId = new Map(roots.map((r) => [r.id, r]));
    return { total, files: rows.map((r) => hitOf(byId, r)) };
  }

  /** The values already used (the editor proposes them as Thomas types). */
  values(): { family: LabelFamily; value: string }[] {
    const rows = this.db
      .prepare(
        `SELECT family, value FROM ${this.t.labels} WHERE mode = 'set' AND deleted_at IS NULL GROUP BY family, value ORDER BY family, value`,
      )
      .all() as { family: LabelFamily; value: string }[];
    const seen = new Set<string>();
    return rows.filter((r) => (seen.has(labelKey(r)) ? false : (seen.add(labelKey(r)), true)));
  }
}

/** The changes a request sends, checked one by one. */
export function opsOf(body: unknown): LabelOp[] {
  const list = (body as { ops?: unknown } | undefined)?.ops;
  if (!Array.isArray(list) || !list.length || list.length > 5000)
    throw new HttpError(400, 'Liste de changements attendue');
  const ops = ['set', 'unset', 'exclude', 'unexclude', 'refuse', 'unrefuse'];
  return list.map((o: unknown) => {
    const x = (o ?? {}) as Record<string, unknown>;
    const value = cleanValue(x.value);
    if (!isFamily(x.family) || !value || typeof x.op !== 'string' || !ops.includes(x.op))
      throw new HttpError(400, 'Changement d’étiquette invalide');
    return {
      entryId: uuidParam({ id: x.entryId }),
      family: x.family,
      value,
      op: x.op as LabelOp['op'],
    };
  });
}
