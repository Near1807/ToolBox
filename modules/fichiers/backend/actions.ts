// v0.53.0 (ADR 0073): the actions on Thomas's REAL files — rename, move,
// create, send to Windows' Recycle Bin — the first version of « Fichiers »
// that changes his folders. The rules:
// - one click of Thomas, on an element he sees: never in the background,
//   never a proposal applied alone; off by default (« Autoriser les actions
//   sur les fichiers », Réglages › Fichiers: off = every route answers 403);
// - only INSIDE the scanned folders, never on: a scanned folder itself, a
//   hidden one, a recreatable or hidden folder (node_modules, .git…) nor what
//   it holds, a link or a junction (nor a path through one), a system file, a
//   removable disk;
// - never an overwrite (a taken name: « nom (2) » proposed, or nothing done),
//   never a permanent deletion (Windows' Recycle Bin only, or nothing);
// - v0.53.1 (ADR 0074): the check « the name is free » gives the clear
//   message; the move itself (move.ts) refuses to replace anything, even a
//   file created at that very moment by another program;
// - the SAME volume only: a rename or a move is one rename of the system,
//   instant, never half done; another volume is refused (the resilient copy
//   comes with v0.53.1 / v0.54.0);
// - OneDrive: nothing ever downloads a file « en ligne uniquement » (its
//   state read live in its folder's enumeration, the file never opened);
//   taking such a file out of its OneDrive folder is refused;
// - every action in the journal (fichiers__actions) with its « Annuler »; the
//   index (same row, same id: the labels follow) changed in the SAME
//   transaction as the journal, after the change on disk only.
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { HttpError, newId, type ModuleContext } from '@hub/sdk/core';
import { noReplaceMover, type NoReplaceMover } from './move';
import {
  extensionOf,
  OFFICE_EXTS,
  type ActionDto,
  type ActionItemDto,
  type ActionKind,
  type ActionResult,
  type DescribedDto,
  type NewFileExt,
  type UndoResult,
} from '../shared/actions';
import { extOf } from '../shared/kinds';
import { nameRefusal, withNumber } from '../shared/names';
import { nameKey } from '../shared/search';
import { ATTR, isOnlineOnly } from './attributes';
import { isInside, isRemovable } from './places';
import type { RecycleBin } from './recycle';
import type { ScanHandle } from './scanning';

/**
 * Tests: every element the actions checked on disk (lstat of the element
 * itself). A file « en ligne uniquement » is never one of them (its state comes from its folder's
 * enumeration), and no content is ever read here.
 */
export const actionStats: string[] = [];
const stat = (p: string) => {
  actionStats.push(p);
  if (actionStats.length > 1000) actionStats.splice(0, 500);
  return lstat(p, { bigint: true });
};

/** The setting « Autoriser les actions sur les fichiers » (off by default). */
export const ACTIONS_SETTING = 'actions';

/** A row of fichiers__entries, as the actions need it. */
interface Entry {
  id: string;
  root_id: string;
  rel: string;
  parent_rel: string | null;
  name: string;
  is_dir: number;
  size: number;
  mtime_ms: number | null;
  attrs: number | null;
  online_only: number;
  link: number;
  file_id: string | null;
  volume: string | null;
  project: string | null;
  in_project: number;
  set_aside: number;
  deleted_at: string | null;
}

const ENTRY_COLS =
  'id, root_id, rel, parent_rel, name, is_dir, size, mtime_ms, attrs, online_only, link, file_id, volume, project, in_project, set_aside, deleted_at';

/** A row of fichiers__actions (one element of one action). */
interface ActionRow {
  id: string;
  created_at: string;
  group_id: string;
  kind: ActionKind;
  entry_id: string;
  is_dir: number;
  name: string;
  from_root: string | null;
  from_rel: string | null;
  to_root: string | null;
  to_rel: string | null;
  file_id: string | null;
  volume: string | null;
  size: number | null;
  mtime_ms: number | null;
  gone_at: string | null;
  state: 'done' | 'undone' | 'failed';
  reason: string | null;
  undone_at: string | null;
}

interface Root {
  id: string;
  path: string;
  oneDrive: boolean;
  oneDriveRoot: string | null;
}

/** Where an element is: its row, its scanned folder, its path on disk. */
interface Located {
  row: Entry;
  root: Root;
  abs: string;
}

/** What the disk says of an element now (its state checked against the index). */
interface OnDisk {
  onlineOnly: boolean;
  fileId: string | null;
  volume: string | null;
}

export interface FileActionsDeps {
  ctx: ModuleContext;
  scan: ScanHandle;
  bin: RecycleBin;
  /** The volume of a folder (tests: another volume simulated). */
  volumeOf?: (dir: string) => Promise<string>;
  /** v0.53.1 (ADR 0074): the move that never replaces (default: this PC's). */
  mover?: NoReplaceMover;
}

const parentOf = (rel: string): string | null =>
  rel === '' ? null : rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
const join = (parent: string, name: string) => (parent ? `${parent}/${name}` : name);
const range = (rel: string): [string, string] => [`${rel}/`, `${rel}0`];
const absOf = (root: Root, rel: string) =>
  rel ? path.join(root.path, ...rel.split('/')) : root.path;
const sameName = (a: string, b: string) =>
  process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

/** The volume of a folder: its serial number (lstat, nothing read); tests: TOOLBOX_FICHIERS_OTHER_VOLUME. */
export async function nodeVolumeOf(dir: string): Promise<string> {
  const other = process.env.TOOLBOX_FICHIERS_OTHER_VOLUME;
  if (
    other &&
    other
      .split(path.delimiter)
      .filter(Boolean)
      .some((o) => isInside(dir, o))
  )
    return 'autre-volume';
  return String((await lstat(dir, { bigint: true })).dev);
}

/** A place outside the scanned folders, as the history shows it (« Téléchargements › a.pdf »). */
const looseWhere = (abs: string) =>
  `${path.basename(path.dirname(abs)) || path.dirname(abs)} › ${path.basename(abs)}`;

/** Why the system refused: what Thomas can do (nothing was changed). */
function systemMessage(error: unknown, name: string): string {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES')
    return `« ${name} » est ouvert dans un autre programme (ou un fichier qu’il contient), ou Windows en refuse l’accès : ferme ce programme, puis réessaie. Rien n’a été changé.`;
  if (code === 'EXDEV')
    return 'Ce dossier est sur un autre disque : le déplacement entre deux disques arrivera avec le rangement (v0.53.1). Rien n’a été changé.';
  if (code === 'ENOENT')
    return `« ${name} » est introuvable : il a été déplacé ou supprimé depuis le scan. Rien n’a été changé.`;
  if (code === 'EEXIST' || code === 'ENOTEMPTY')
    return `Le nom « ${name} » est déjà pris à cet endroit. Rien n’a été changé.`;
  return `Windows a refusé l’action sur « ${name} » (${code ?? String(error)}). Rien n’a été changé.`;
}

/** The refusal of an action (HTTP 409, its message for the screen). */
const refuse = (message: string): never => {
  throw new HttpError(409, message);
};

export class FileActions {
  private readonly entries: string;
  private readonly actions: string;
  private readonly anchors: string;
  private readonly volumeOf: (dir: string) => Promise<string>;
  /** v0.53.1: every rename / move of the system goes through it (it never replaces). */
  readonly mover: NoReplaceMover;
  private readonly looseListeners: ((f: {
    path: string;
    size: number;
    mtimeMs: number;
  }) => void)[] = [];

  constructor(private readonly d: FileActionsDeps) {
    this.mover = d.mover ?? noReplaceMover();
    this.entries = d.ctx.db.table('entries');
    this.actions = d.ctx.db.table('actions');
    this.anchors = d.ctx.db.table('anchors');
    this.volumeOf = d.volumeOf ?? nodeVolumeOf;
  }

  /** « Autoriser les actions sur les fichiers » (Réglages › Fichiers): off by default. */
  enabled(): boolean {
    return this.d.ctx.settings.get<boolean>(ACTIONS_SETTING) === true;
  }

  /** Every action route starts here: off = 403, whoever calls. */
  requireEnabled(): void {
    if (!this.enabled())
      throw new HttpError(
        403,
        'Les actions sur les fichiers sont désactivées (Réglages › Fichiers › « Autoriser les actions sur les fichiers »).',
      );
  }

  // ---- Where things are, and what is refused ----

  private roots(): Root[] {
    return this.d.scan.roots();
  }

  private row(id: string): Entry | undefined {
    return this.d.ctx.db
      .prepare(`SELECT ${ENTRY_COLS} FROM ${this.entries} WHERE id = ? AND deleted_at IS NULL`)
      .get(id) as Entry | undefined;
  }

  private locate(id: string): Located {
    const row = this.row(id);
    const root = row && this.roots().find((r) => r.id === row.root_id);
    if (!row || !root) refuse('Élément introuvable : le scan ne le connaît plus.');
    return { row: row!, root: root!, abs: absOf(root!, row!.rel) };
  }

  /** A destination folder: an element (a folder) or a scanned folder itself. */
  private locateFolder(target: { entryId?: unknown; rootId?: unknown }): Located {
    if (typeof target.rootId === 'string') {
      const root = this.roots().find((r) => r.id === target.rootId);
      const row = root
        ? (this.d.ctx.db
            .prepare(
              `SELECT ${ENTRY_COLS} FROM ${this.entries} WHERE root_id = ? AND rel = '' AND deleted_at IS NULL`,
            )
            .get(root.id) as Entry | undefined)
        : undefined;
      if (!root || !row) refuse('Dossier scanné introuvable.');
      return { row: row!, root: root!, abs: root!.path };
    }
    if (typeof target.entryId !== 'string') throw new HttpError(400, 'Dossier d’arrivée manquant');
    const at = this.locate(target.entryId);
    if (!at.row.is_dir) refuse('L’arrivée doit être un dossier.');
    return at;
  }

  /** The rows above an element, up to its scanned folder (its own row excluded). */
  private ancestors(rootId: string, rel: string): Entry[] {
    const rels: string[] = [''];
    const parts = rel.split('/');
    for (let i = 1; i < parts.length; i++) rels.push(parts.slice(0, i).join('/'));
    if (rel === '') return [];
    return this.d.ctx.db
      .prepare(
        `SELECT ${ENTRY_COLS} FROM ${this.entries} WHERE root_id = ? AND rel IN (${rels.map(() => '?').join(',')}) AND deleted_at IS NULL`,
      )
      .all(rootId, ...rels) as Entry[];
  }

  /** Why ToolBox never touches this place (an element, or a folder of arrival), or null. */
  private forbidden(at: Located, asTarget = false): string | null {
    const { row, root } = at;
    if (row.rel === '' && !asTarget)
      return 'C’est un dossier scanné lui-même : ToolBox ne le renomme, ne le déplace ni ne le met à la Corbeille (retire-le de la liste dans Réglages › Fichiers).';
    if (row.link) return 'Lien ou jonction : ToolBox n’y touche jamais.';
    if (this.d.scan.hiddenOf(root.id).some((h) => row.rel === h || row.rel.startsWith(`${h}/`)))
      return 'Ce dossier est masqué (« Ne pas afficher ni scanner ») : aucune action.';
    const chain = [...this.ancestors(root.id, row.rel), row];
    if (row.rel.split('/').some((p) => p.toLowerCase() === '.git'))
      return 'C’est dans « .git » (Git) : ToolBox n’y touche jamais.';
    if (chain.some((e) => e.set_aside || e.link))
      return 'Dossier recréable ou caché (node_modules, .git…) : aucune action, ni sur ce qu’il contient.';
    if (row.attrs !== null && (row.attrs & ATTR.SYSTEM) !== 0)
      return 'Fichier ou dossier système de Windows : aucune action.';
    return null;
  }

  /** The disk where the scanned folder is: never a removable disk (the backup SSD). */
  private async notRemovable(root: Root): Promise<void> {
    if ((await isRemovable(root.path)) === true)
      refuse(
        'Ce dossier est sur un disque amovible : ToolBox n’y fait aucune action (c’est peut-être le disque de sauvegarde).',
      );
  }

  /**
   * The folder holding the element, as the system resolves it: no link nor
   * junction on the way (the real path = the scanned folder + its path).
   */
  private async noLinkOnTheWay(root: Root, dirAbs: string, rel: string): Promise<void> {
    let real: string;
    let realRoot: string;
    try {
      [real, realRoot] = await Promise.all([realpath(dirAbs), realpath(root.path)]);
    } catch {
      return refuse('Dossier introuvable : il a été déplacé ou supprimé depuis le scan.');
    }
    const got = path.relative(realRoot, real).split(path.sep).join('/');
    const want = rel;
    if (!sameName(got, want) || got.startsWith('..'))
      refuse('Ce chemin passe par un lien ou une jonction : ToolBox n’y fait aucune action.');
  }

  /**
   * Is the element on disk the one of the index? Its identity (or, unknown,
   * its size and date); in OneDrive, its state read LIVE in its folder's
   * enumeration — a file « en ligne uniquement » is never opened.
   */
  private async onDisk(at: Located): Promise<OnDisk> {
    const { row, abs } = at;
    const live = await this.d.scan.guard.liveEntry(abs).catch(() => null);
    if (live === null)
      refuse(`« ${row.name} » est introuvable : il a été déplacé ou supprimé depuis le scan.`);
    if (live && live.dir !== Boolean(row.is_dir))
      refuse(`« ${row.name} » a changé depuis le scan.`);
    if (live && !live.dir && isOnlineOnly(live.attrs)) {
      // Never lstat'ed (ADR 0070 §5): its size and date from the enumeration.
      if (live.size !== row.size || Math.abs(live.mtimeMs - (row.mtime_ms ?? 0)) > 2000)
        refuse(`« ${row.name} » a changé depuis le scan : rescanne d’abord.`);
      return { onlineOnly: true, fileId: row.file_id, volume: row.volume };
    }
    let st;
    try {
      st = await stat(abs);
    } catch {
      return refuse(
        `« ${row.name} » est introuvable : il a été déplacé ou supprimé depuis le scan.`,
      );
    }
    if (st.isSymbolicLink()) refuse('Lien ou jonction : ToolBox n’y touche jamais.');
    if (st.isDirectory() !== Boolean(row.is_dir))
      refuse(`« ${row.name} » a changé depuis le scan.`);
    const fileId = String(st.ino);
    const volume = String(st.dev);
    if (row.file_id && row.volume) {
      if (row.file_id !== fileId || row.volume !== volume)
        refuse(`« ${row.name} » n’est plus le même élément que celui du scan : rescanne d’abord.`);
    } else if (!row.is_dir && Number(st.size) !== row.size)
      refuse(`« ${row.name} » a changé depuis le scan : rescanne d’abord.`);
    return { onlineOnly: false, fileId, volume };
  }

  /** Is `name` free in this folder? (Windows: case ignored; the element itself excepted.) */
  private async free(dirAbs: string, name: string, self?: OnDisk): Promise<boolean> {
    try {
      const st = await lstat(path.join(dirAbs, name), { bigint: true });
      // The same element (a change of capitals only, on Windows).
      return Boolean(
        self?.fileId && String(st.ino) === self.fileId && String(st.dev) === self.volume,
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        // OneDrive: an entry « en ligne uniquement » may not answer lstat the same way.
        const live = await this.d.scan.guard
          .liveEntry(path.join(dirAbs, name))
          .catch(() => undefined);
        return !live;
      }
      return false;
    }
  }

  /** A folder holds an element « en ligne uniquement » (from the index). */
  private holdsOnlineOnly(row: Entry): boolean {
    if (!row.is_dir) return row.online_only === 1;
    const [lo, hi] = range(row.rel);
    return Boolean(
      this.d.ctx.db
        .prepare(
          `SELECT 1 FROM ${this.entries} WHERE root_id = ? AND rel >= ? AND rel < ? AND online_only = 1 AND deleted_at IS NULL LIMIT 1`,
        )
        .get(row.root_id, lo, hi),
    );
  }

  private filesUnder(row: Entry): number {
    if (!row.is_dir) return 1;
    const [lo, hi] = range(row.rel);
    return (
      this.d.ctx.db
        .prepare(
          `SELECT COUNT(*) AS n FROM ${this.entries} WHERE root_id = ? AND rel >= ? AND rel < ? AND is_dir = 0 AND link = 0 AND deleted_at IS NULL`,
        )
        .get(row.root_id, lo, hi) as { n: number }
    ).n;
  }

  /** « Documents › Cours › a.pdf ». */
  private where(rootId: string, rel: string | null): string | null {
    if (rel === null) return null;
    const root = this.roots().find((r) => r.id === rootId);
    const top = root ? path.basename(root.path) || root.path : '(dossier retiré)';
    return [top, ...(rel ? rel.split('/') : [])].join(' › ');
  }

  /** In a Git project: what to say (never a git command). */
  private gitNote(rootId: string, rel: string): string | null {
    const chain = this.ancestors(rootId, rel);
    for (const p of chain)
      if (
        p.project !== null &&
        this.d.ctx.db
          .prepare(
            `SELECT 1 FROM ${this.entries} WHERE root_id = ? AND parent_rel = ? AND name = '.git' AND deleted_at IS NULL`,
          )
          .get(rootId, p.rel)
      )
        return 'Projet Git : le changement apparaîtra dans « git status » (ToolBox ne lance aucune commande git).';
    return null;
  }

  private ready(): void {
    if (this.d.scan.scanning())
      refuse(
        'Un scan est en cours : les actions attendent sa fin pour que l’index reste juste. Réessaie dans un instant.',
      );
  }

  /** What the confirmations name (count of files of a folder, from the index). */
  describe(ids: readonly string[]): DescribedDto[] {
    return ids.map((id) => {
      const { row } = this.locate(id);
      return {
        id,
        name: row.name,
        isDir: Boolean(row.is_dir),
        files: this.filesUnder(row),
        where: this.where(row.root_id, row.rel) ?? '',
      };
    });
  }

  // ---- The index, changed with the journal ----

  /**
   * A row (and, a folder, its rows below) to its new place — same id: its
   * labels, marks and anchors follow. A stale row (deleted) at the arrival is
   * put aside first (kept, never deleted: its labels « en attente » keep it).
   */
  private moveRows(row: Entry, toRoot: string, toRel: string, now: string): void {
    const db = this.d.ctx.db;
    const stale = db
      .prepare(
        `SELECT id FROM ${this.entries} WHERE root_id = ? AND (rel = ? OR (rel >= ? AND rel < ?)) AND id <> ?`,
      )
      .all(toRoot, toRel, ...range(toRel), row.id) as { id: string }[];
    for (const s of stale)
      db.prepare(
        `UPDATE ${this.entries} SET rel = ?, parent_rel = ?, deleted_at = COALESCE(deleted_at, ?), updated_at = ? WHERE id = ?`,
      ).run(`\u0000${s.id}`, '\u0000', now, now, s.id);
    const name = path.posix.basename(toRel);
    const parentRel = parentOf(toRel);
    const parent = db
      .prepare(
        `SELECT project, in_project FROM ${this.entries} WHERE root_id = ? AND rel = ? AND deleted_at IS NULL`,
      )
      .get(toRoot, parentRel ?? '') as { project: string | null; in_project: number } | undefined;
    const inProject = parent ? (parent.project !== null || parent.in_project ? 1 : 0) : 0;
    db.prepare(
      `UPDATE ${this.entries} SET root_id = ?, rel = ?, parent_rel = ?, name = ?, name_key = ?, ext = ?, in_project = ?, updated_at = ? WHERE id = ?`,
    ).run(
      toRoot,
      toRel,
      parentRel,
      name,
      nameKey(name),
      row.is_dir ? '' : extOf(name),
      inProject,
      now,
      row.id,
    );
    if (row.is_dir) {
      const [lo, hi] = range(row.rel);
      const n = row.rel.length;
      db.prepare(
        `UPDATE ${this.entries} SET root_id = ?, rel = ? || substr(rel, ?), parent_rel = ? || substr(parent_rel, ?), updated_at = ?
         WHERE root_id = ? AND rel >= ? AND rel < ?`,
      ).run(toRoot, toRel, n + 1, toRel, n + 1, now, row.root_id, lo, hi);
      // In a project or not: from its new place (a project inside keeps its own).
      const below = db
        .prepare(
          `SELECT id, rel FROM ${this.entries} WHERE root_id = ? AND rel >= ? AND rel < ? AND deleted_at IS NULL`,
        )
        .all(toRoot, ...range(toRel)) as { id: string; rel: string }[];
      const projects = new Set(
        (
          db
            .prepare(
              `SELECT rel FROM ${this.entries} WHERE root_id = ? AND (rel = ? OR (rel >= ? AND rel < ?)) AND project IS NOT NULL AND deleted_at IS NULL`,
            )
            .all(toRoot, toRel, ...range(toRel)) as { rel: string }[]
        ).map((p) => p.rel),
      );
      for (const b of below) {
        let inside = inProject === 1;
        for (
          let p = parentOf(b.rel);
          !inside && p !== null && p.length >= toRel.length;
          p = parentOf(p)
        )
          inside = projects.has(p);
        db.prepare(`UPDATE ${this.entries} SET in_project = ? WHERE id = ?`).run(
          inside ? 1 : 0,
          b.id,
        );
      }
    }
    // The anchors (labels kept on this file) follow at once: no « en attente », no reattachment.
    const moved = [row.id];
    if (row.is_dir)
      moved.push(
        ...(
          db
            .prepare(`SELECT id FROM ${this.entries} WHERE root_id = ? AND rel >= ? AND rel < ?`)
            .all(toRoot, ...range(toRel)) as { id: string }[]
        ).map((r) => r.id),
      );
    const anchorOf = db.prepare(
      `UPDATE ${this.anchors} SET root_id = e.root_id, rel = e.rel, name = e.name, updated_at = ?
       FROM (SELECT root_id, rel, name FROM ${this.entries} WHERE id = ?) AS e WHERE entry_id = ?`,
    );
    for (const id of moved) anchorOf.run(now, id, id);
  }

  private journal(
    groupId: string,
    kind: ActionKind,
    row: Pick<Entry, 'id' | 'is_dir' | 'name'>,
    from: { root: string; rel: string } | null,
    to: { root: string; rel: string } | null,
    disk: {
      fileId: string | null;
      volume: string | null;
      size: number | null;
      mtime: number | null;
    },
    now: string,
    extra: { goneAt?: string; state?: 'done' | 'failed'; reason?: string } = {},
  ): void {
    this.d.ctx.db
      .prepare(
        `INSERT INTO ${this.actions} (id, created_at, updated_at, group_id, kind, entry_id, is_dir, name, from_root, from_rel, to_root, to_rel, file_id, volume, size, mtime_ms, gone_at, state, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newId(),
        now,
        now,
        groupId,
        kind,
        row.id,
        row.is_dir,
        row.name,
        from?.root || null,
        from?.rel ?? null,
        to?.root ?? null,
        to?.rel ?? null,
        disk.fileId,
        disk.volume,
        disk.size,
        disk.mtime,
        extra.goneAt ?? null,
        extra.state ?? 'done',
        extra.reason ?? null,
      );
  }

  /** A failure is written too (nothing changed on disk nor in the index). */
  private failed(kind: ActionKind, rows: Entry[], reason: string): void {
    const now = new Date().toISOString();
    const groupId = newId();
    this.d.ctx.db.transaction(() => {
      for (const r of rows)
        this.journal(
          groupId,
          kind,
          r,
          { root: r.root_id, rel: r.rel },
          null,
          { fileId: r.file_id, volume: r.volume, size: r.size, mtime: r.mtime_ms },
          now,
          { state: 'failed', reason },
        );
    });
  }

  // ---- Rename ----

  /** Renames an element (one rename of the system). The extension changes only when confirmed. */
  rename(body: {
    entryId?: unknown;
    name?: unknown;
    confirmExtension?: unknown;
  }): Promise<ActionResult> {
    this.requireEnabled();
    if (typeof body.entryId !== 'string' || typeof body.name !== 'string')
      throw new HttpError(400, 'Élément et nouveau nom attendus');
    const name = body.name.normalize('NFC');
    const why = nameRefusal(name);
    if (why) throw new HttpError(400, why);
    const entryId = body.entryId;
    return this.d.scan.exclusive(async () => {
      this.ready();
      const at = this.locate(entryId);
      const f = this.forbidden(at);
      if (f) refuse(f);
      if (name === at.row.name) refuse('C’est déjà son nom.');
      if (
        !at.row.is_dir &&
        extensionOf(name) !== extensionOf(at.row.name) &&
        body.confirmExtension !== true
      )
        return {
          ok: false,
          extensionChange: { from: extensionOf(at.row.name), to: extensionOf(name) },
          message: `L’extension change (« .${extensionOf(at.row.name) || '—'} » devient « .${extensionOf(name) || '—'} ») : le fichier pourrait ne plus s’ouvrir avec le même programme.`,
        };
      await this.notRemovable(at.root);
      const dirAbs = path.dirname(at.abs);
      await this.noLinkOnTheWay(at.root, dirAbs, at.row.parent_rel ?? '');
      const disk = await this.onDisk(at);
      if (!(await this.free(dirAbs, name, disk)))
        return {
          ok: false,
          conflict: [{ name, suggestion: await this.suggestion(dirAbs, name) }],
          message: `Le nom « ${name} » est déjà pris dans ce dossier.`,
        };
      const to = path.join(dirAbs, name);
      try {
        await this.mover.move(at.abs, to);
      } catch (error) {
        const message = systemMessage(error, at.row.name);
        this.failed('rename', [at.row], message);
        refuse(message);
      }
      const now = new Date().toISOString();
      const groupId = newId();
      const toRel = join(at.row.parent_rel ?? '', name);
      this.d.ctx.db.transaction(() => {
        this.journal(
          groupId,
          'rename',
          at.row,
          { root: at.root.id, rel: at.row.rel },
          { root: at.root.id, rel: toRel },
          { fileId: disk.fileId, volume: disk.volume, size: at.row.size, mtime: at.row.mtime_ms },
          now,
        );
        this.moveRows(at.row, at.root.id, toRel, now);
      });
      this.d.ctx.logger.info(
        `Fichiers : « ${at.row.name} » renommé en « ${name} » (clic de Thomas)`,
      );
      this.d.scan.changed([at.root.id]);
      return {
        ok: true,
        groupId,
        summary: `« ${at.row.name} » renommé en « ${name} »`,
        entryIds: [at.row.id],
        note: this.gitNote(at.root.id, toRel),
      };
    });
  }

  /** The first free « nom (2) », « nom (3) »… in this folder. */
  private async suggestion(
    dirAbs: string,
    name: string,
    also: ReadonlySet<string> = new Set(),
  ): Promise<string> {
    for (let n = 2; n < 1000; n++) {
      const candidate = withNumber(name, n);
      if (![...also].some((x) => sameName(x, candidate)) && (await this.free(dirAbs, candidate)))
        return candidate;
    }
    return refuse(`Aucun nom libre pour « ${name} » dans ce dossier.`);
  }

  /** « Nouveau dossier (2) » (a folder: its name has no extension). */
  private async folderSuggestion(dirAbs: string, name: string): Promise<string> {
    for (let n = 2; n < 1000; n++)
      if (await this.free(dirAbs, `${name} (${n})`)) return `${name} (${n})`;
    return refuse(`Aucun nom libre pour « ${name} » dans ce dossier.`);
  }

  // ---- Move ----

  /**
   * Moves elements into a folder (one rename of the system each, the same
   * volume only). Several: all or nothing — a failure puts back those already
   * moved. `numbered`: a taken name becomes « nom (2) ».
   */
  move(body: {
    entryIds?: unknown;
    target?: { entryId?: unknown; rootId?: unknown };
    numbered?: unknown;
  }): Promise<ActionResult> {
    this.requireEnabled();
    const ids = Array.isArray(body.entryIds)
      ? [...new Set(body.entryIds.filter((x): x is string => typeof x === 'string'))]
      : [];
    if (!ids.length || ids.length > 500)
      throw new HttpError(400, 'Éléments à déplacer attendus (500 au plus)');
    return this.d.scan.exclusive(async () => {
      this.ready();
      const target = this.locateFolder(body.target ?? {});
      const tf = this.forbidden(target, true);
      if (tf) refuse(tf);
      await this.notRemovable(target.root);
      await this.noLinkOnTheWay(target.root, target.abs, target.row.rel);
      const targetVolume = await this.volumeOf(target.abs).catch(() =>
        refuse('Dossier d’arrivée introuvable.'),
      );
      const items: { at: Located; disk: OnDisk; name: string }[] = [];
      const conflicts: { name: string; suggestion: string }[] = [];
      const names = new Set<string>();
      for (const id of ids) {
        const at = this.locate(id);
        const f = this.forbidden(at);
        if (f) refuse(`« ${at.row.name} » : ${f}`);
        if (at.root.id === target.root.id && at.row.parent_rel === target.row.rel)
          refuse(`« ${at.row.name} » est déjà dans ce dossier.`);
        if (
          at.row.is_dir &&
          at.root.id === target.root.id &&
          (target.row.rel === at.row.rel || target.row.rel.startsWith(`${at.row.rel}/`))
        )
          refuse(`« ${at.row.name} » ne peut pas aller dans lui-même.`);
        await this.notRemovable(at.root);
        await this.noLinkOnTheWay(at.root, path.dirname(at.abs), at.row.parent_rel ?? '');
        const disk = await this.onDisk(at);
        const volume = await this.volumeOf(path.dirname(at.abs));
        if (volume !== targetVolume)
          refuse(
            `« ${at.row.name} » est sur un autre disque que le dossier d’arrivée : le déplacement entre deux disques (une copie vérifiée) arrivera avec le rangement (v0.53.1). Rien n’a été changé.`,
          );
        // OneDrive: an element « en ligne uniquement » taken out of its OneDrive folder would be downloaded.
        const fromOd = at.root.oneDriveRoot;
        if (
          fromOd !== target.root.oneDriveRoot &&
          (disk.onlineOnly || this.holdsOnlineOnly(at.row))
        )
          refuse(
            `« ${at.row.name} » ${at.row.is_dir ? 'contient des fichiers' : 'est'} « en ligne uniquement » : le sortir de OneDrive obligerait Windows à le télécharger. Rends-le disponible sur ce PC dans l’Explorateur (« Toujours conserver sur cet appareil »), puis réessaie.`,
          );
        let name = at.row.name;
        const taken = async (n: string) =>
          [...names].some((x) => sameName(x, n)) || !(await this.free(target.abs, n));
        if (await taken(name)) {
          if (body.numbered !== true) {
            conflicts.push({ name, suggestion: await this.suggestion(target.abs, name, names) });
            names.add(name);
            items.push({ at, disk, name });
            continue;
          }
          name = await this.suggestion(target.abs, name, names);
        }
        names.add(name);
        items.push({ at, disk, name });
      }
      if (conflicts.length)
        return {
          ok: false,
          conflict: conflicts,
          message:
            conflicts.length === 1
              ? `« ${conflicts[0]!.name} » existe déjà dans ce dossier.`
              : `${conflicts.length} noms existent déjà dans ce dossier.`,
        };
      // On disk: one rename each; a failure puts back the ones done (all or nothing).
      const done: { from: string; to: string }[] = [];
      for (const it of items) {
        const to = path.join(target.abs, it.name);
        try {
          await this.mover.move(it.at.abs, to);
          done.push({ from: it.at.abs, to });
        } catch (error) {
          const message = systemMessage(error, it.at.row.name);
          const back = await this.putBack(done);
          const full = back
            ? `${message}${done.length ? ` Les ${done.length} élément(s) déjà déplacé(s) ont été remis à leur place.` : ''}`
            : `${message} ATTENTION : ${done.length} élément(s) déjà déplacé(s) n’ont pas pu être remis ; voir Historique des actions.`;
          if (!back) {
            // The ones moved and not put back: the index and the journal say where they are.
            const now = new Date().toISOString();
            const groupId = newId();
            this.d.ctx.db.transaction(() => {
              for (const it2 of items.slice(0, done.length)) {
                const toRel = join(target.row.rel, it2.name);
                this.journal(
                  groupId,
                  'move',
                  it2.at.row,
                  { root: it2.at.root.id, rel: it2.at.row.rel },
                  { root: target.root.id, rel: toRel },
                  {
                    fileId: it2.disk.fileId,
                    volume: it2.disk.volume,
                    size: it2.at.row.size,
                    mtime: it2.at.row.mtime_ms,
                  },
                  now,
                );
                this.moveRows(it2.at.row, target.root.id, toRel, now);
              }
            });
          }
          this.failed('move', [it.at.row], full);
          refuse(full);
        }
      }
      const now = new Date().toISOString();
      const groupId = newId();
      this.d.ctx.db.transaction(() => {
        for (const it of items) {
          const toRel = join(target.row.rel, it.name);
          this.journal(
            groupId,
            'move',
            { ...it.at.row, name: it.at.row.name },
            { root: it.at.root.id, rel: it.at.row.rel },
            { root: target.root.id, rel: toRel },
            {
              fileId: it.disk.fileId,
              volume: it.disk.volume,
              size: it.at.row.size,
              mtime: it.at.row.mtime_ms,
            },
            now,
          );
          this.moveRows(it.at.row, target.root.id, toRel, now);
        }
      });
      const dest = this.where(target.root.id, target.row.rel);
      this.d.ctx.logger.info(
        `Fichiers : ${items.length} élément(s) déplacé(s) vers ${dest} (clic de Thomas)`,
      );
      this.d.scan.changed([target.root.id, ...items.map((i) => i.at.root.id)]);
      return {
        ok: true,
        groupId,
        summary:
          items.length === 1
            ? `« ${items[0]!.at.row.name} » déplacé dans ${dest}`
            : `${items.length} éléments déplacés dans ${dest}`,
        entryIds: items.map((i) => i.at.row.id),
        note:
          items.map((i) => this.gitNote(i.at.root.id, i.at.row.rel)).find(Boolean) ??
          this.gitNote(target.root.id, join(target.row.rel, 'x')),
      };
    });
  }

  /** Puts back the elements already moved (reverse order); false when one could not be. */
  private async putBack(done: readonly { from: string; to: string }[]): Promise<boolean> {
    let all = true;
    for (const d of [...done].reverse())
      try {
        await this.mover.move(d.to, d.from);
      } catch {
        all = false;
      }
    return all;
  }

  // ---- Create ----

  /**
   * Creates a folder, or a file of the extension chosen (empty; an Office
   * document: a valid empty one shipped with ToolBox, never 0 byte), with a
   * free name (« Nouveau dossier (2) »). Never replaces anything.
   */
  create(body: {
    target?: { entryId?: unknown; rootId?: unknown };
    kind?: unknown;
    ext?: unknown;
    isNewExt: (v: unknown) => v is NewFileExt;
  }): Promise<ActionResult> {
    this.requireEnabled();
    const folder = body.kind === 'folder';
    if (!folder && !(body.kind === 'file' && body.isNewExt(body.ext)))
      throw new HttpError(400, 'Dossier, ou fichier d’une extension proposée, attendu');
    const ext = folder ? null : (body.ext as NewFileExt);
    return this.d.scan.exclusive(async () => {
      this.ready();
      const target = this.locateFolder(body.target ?? {});
      const tf = this.forbidden(target, true);
      if (tf) refuse(tf);
      await this.notRemovable(target.root);
      await this.noLinkOnTheWay(target.root, target.abs, target.row.rel);
      const base = folder ? 'Nouveau dossier' : `Nouveau document.${ext}`;
      const name = (await this.free(target.abs, base))
        ? base
        : folder
          ? await this.folderSuggestion(target.abs, base)
          : await this.suggestion(target.abs, base);
      const abs = path.join(target.abs, name);
      try {
        if (folder) await mkdir(abs);
        else if ((OFFICE_EXTS as readonly string[]).includes(ext!))
          await copyFile(
            this.d.ctx.files.assetPath('modeles', `vide.${ext}`),
            abs,
            constants.COPYFILE_EXCL,
          );
        else await writeFile(abs, '', { flag: 'wx' });
      } catch (error) {
        refuse(systemMessage(error, name));
      }
      const st = await lstat(abs, { bigint: true });
      const now = new Date().toISOString();
      const id = newId();
      const rel = join(target.row.rel, name);
      const inProject = target.row.project !== null || target.row.in_project ? 1 : 0;
      const groupId = newId();
      this.d.ctx.db.transaction(() => {
        // A stale row at this path (deleted earlier): put aside, kept.
        this.d.ctx.db
          .prepare(
            `UPDATE ${this.entries} SET rel = char(0) || id, parent_rel = char(0), deleted_at = COALESCE(deleted_at, ?), updated_at = ? WHERE root_id = ? AND (rel = ? OR (rel >= ? AND rel < ?))`,
          )
          .run(now, now, target.root.id, rel, ...range(rel));
        this.d.ctx.db
          .prepare(
            `INSERT INTO ${this.entries} (id, created_at, updated_at, root_id, rel, parent_rel, name, name_key, ext, is_dir, size, mtime_ms, attrs, readonly, online_only, link, file_id, volume, in_project, set_aside, listed_scan)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, 0, 0, ?, ?, ?, 0, ?)`,
          )
          .run(
            id,
            now,
            now,
            target.root.id,
            rel,
            target.row.rel,
            name,
            nameKey(name),
            folder ? '' : extOf(name),
            folder ? 1 : 0,
            folder ? 0 : Number(st.size),
            folder ? null : Math.trunc(Number(st.mtimeMs)),
            String(st.ino),
            String(st.dev),
            inProject,
            folder ? 'action' : null,
          );
        this.journal(
          groupId,
          'create',
          { id, is_dir: folder ? 1 : 0, name },
          null,
          { root: target.root.id, rel },
          {
            fileId: String(st.ino),
            volume: String(st.dev),
            size: Number(st.size),
            mtime: Math.trunc(Number(st.mtimeMs)),
          },
          now,
        );
      });
      this.d.ctx.logger.info(`Fichiers : « ${name} » créé (clic de Thomas)`);
      this.d.scan.changed([target.root.id]);
      return {
        ok: true,
        groupId,
        summary: `« ${name} » créé dans ${this.where(target.root.id, target.row.rel)}`,
        entryIds: [id],
        note: null,
      };
    });
  }

  // ---- Tidy (v0.53.1, ADR 0074): a file from OUTSIDE the scanned folders put into one ----

  /**
   * « Ranger »: files from outside the scanned folders (a download, a file
   * sent by Windows) moved into scanned folders — one rename of the system
   * each, the same volume only, never replacing (move.ts). All or nothing: a
   * failure puts back those already moved. `numbered`: a taken name becomes
   * « nom (2) ». The caller (tidy.ts) checked each source is one Thomas sees
   * in « À ranger ».
   */
  tidyIn(body: {
    items: readonly { from: string; target: { entryId?: unknown; rootId?: unknown } }[];
    numbered?: boolean;
  }): Promise<ActionResult> {
    this.requireEnabled();
    if (!body.items.length || body.items.length > 500)
      throw new HttpError(400, 'Fichiers à ranger attendus (500 au plus)');
    return this.d.scan.exclusive(async () => {
      this.ready();
      const plan: {
        from: string;
        target: Located;
        name: string;
        fileId: string;
        volume: string;
        size: number;
        mtime: number;
      }[] = [];
      const conflicts: { name: string; suggestion: string }[] = [];
      const names = new Map<string, Set<string>>();
      for (const it of body.items) {
        const from = path.resolve(it.from);
        const original = path.basename(from);
        const target = this.locateFolder(it.target);
        const tf = this.forbidden(target, true);
        if (tf) refuse(tf);
        await this.notRemovable(target.root);
        await this.noLinkOnTheWay(target.root, target.abs, target.row.rel);
        const inRoot = this.roots().find((r) => isInside(from, r.path));
        if (inRoot)
          refuse(
            `« ${original} » est déjà dans un dossier scanné : ouvre-le dans Fichiers et utilise « Déplacer vers… ».`,
          );
        if ((await isRemovable(path.dirname(from))) === true)
          refuse(
            `« ${original} » est sur un disque amovible : ToolBox n’y fait aucune action. Rien n’a été changé.`,
          );
        let st;
        try {
          st = await stat(from);
        } catch {
          return refuse(`« ${original} » est introuvable : il a été déplacé ou supprimé.`);
        }
        if (st.isSymbolicLink()) refuse('Lien ou raccourci : ToolBox n’y touche jamais.');
        if (!st.isFile())
          refuse(
            `« ${original} » n’est pas un fichier : seuls les fichiers se rangent ici (un dossier : « Déplacer vers… » une fois dans un dossier scanné).`,
          );
        const [fromVolume, toVolume] = await Promise.all([
          this.volumeOf(path.dirname(from)),
          this.volumeOf(target.abs),
        ]);
        if (fromVolume !== toVolume)
          refuse(
            `« ${original} » est sur un autre disque que « ${this.where(target.root.id, target.row.rel)} » : ranger d’un disque à l’autre demande une copie vérifiée, qui arrivera avec la version 0.54.0. Rien n’a été changé.`,
          );
        const key = target.abs.toLowerCase();
        const here = names.get(key) ?? new Set<string>();
        names.set(key, here);
        let name = original;
        const taken = async (n: string) =>
          [...here].some((x) => sameName(x, n)) || !(await this.free(target.abs, n));
        if (await taken(name)) {
          if (!body.numbered) {
            conflicts.push({
              name,
              suggestion: await this.suggestion(target.abs, name, here),
            });
            here.add(name);
            continue;
          }
          name = await this.suggestion(target.abs, name, here);
        }
        here.add(name);
        plan.push({
          from,
          target,
          name,
          fileId: String(st.ino),
          volume: String(st.dev),
          size: Number(st.size),
          mtime: Math.trunc(Number(st.mtimeMs)),
        });
      }
      if (conflicts.length)
        return {
          ok: false,
          conflict: conflicts,
          message:
            conflicts.length === 1
              ? `« ${conflicts[0]!.name} » existe déjà dans ce dossier.`
              : `${conflicts.length} noms existent déjà dans leur dossier.`,
        };
      const done: { from: string; to: string }[] = [];
      for (const p of plan) {
        const to = path.join(p.target.abs, p.name);
        try {
          await this.mover.move(p.from, to);
          done.push({ from: p.from, to });
        } catch (error) {
          const message = systemMessage(error, path.basename(p.from));
          const back = await this.putBack(done);
          refuse(
            back
              ? `${message}${done.length ? ` Les ${done.length} fichier(s) déjà rangé(s) ont été remis à leur place.` : ''}`
              : `${message} ATTENTION : ${done.length} fichier(s) déjà rangé(s) n’ont pas pu être remis ; ils sont dans leur dossier d’arrivée (le prochain scan les verra).`,
          );
        }
      }
      const now = new Date().toISOString();
      const groupId = newId();
      const ids: string[] = [];
      this.d.ctx.db.transaction(() => {
        for (const p of plan) {
          const id = newId();
          ids.push(id);
          const rel = join(p.target.row.rel, p.name);
          const inProject = p.target.row.project !== null || p.target.row.in_project ? 1 : 0;
          // A stale row at this path (deleted earlier): put aside, kept.
          this.d.ctx.db
            .prepare(
              `UPDATE ${this.entries} SET rel = char(0) || id, parent_rel = char(0), deleted_at = COALESCE(deleted_at, ?), updated_at = ? WHERE root_id = ? AND rel = ?`,
            )
            .run(now, now, p.target.root.id, rel);
          this.d.ctx.db
            .prepare(
              `INSERT INTO ${this.entries} (id, created_at, updated_at, root_id, rel, parent_rel, name, name_key, ext, is_dir, size, mtime_ms, attrs, readonly, online_only, link, file_id, volume, in_project, set_aside, listed_scan)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL, 0, 0, 0, ?, ?, ?, 0, NULL)`,
            )
            .run(
              id,
              now,
              now,
              p.target.root.id,
              rel,
              p.target.row.rel,
              p.name,
              nameKey(p.name),
              extOf(p.name),
              p.size,
              p.mtime,
              p.fileId,
              p.volume,
              inProject,
            );
          this.journal(
            groupId,
            'tidy',
            { id, is_dir: 0, name: path.basename(p.from) },
            { root: '', rel: p.from },
            { root: p.target.root.id, rel },
            { fileId: p.fileId, volume: p.volume, size: p.size, mtime: p.mtime },
            now,
          );
        }
      });
      const dests = [...new Set(plan.map((p) => this.where(p.target.root.id, p.target.row.rel)))];
      this.d.ctx.logger.info(
        `Fichiers : ${plan.length} fichier(s) rangé(s) dans ${dests.join(', ')} (clic de Thomas)`,
      );
      this.d.scan.changed(plan.map((p) => p.target.root.id));
      return {
        ok: true,
        groupId,
        summary:
          plan.length === 1
            ? `« ${plan[0]!.name} » rangé dans ${dests[0]}`
            : `${plan.length} fichiers rangés${dests.length === 1 ? ` dans ${dests[0]}` : ''}`,
        entryIds: ids,
        note: null,
      };
    });
  }

  /**
   * « Annuler » a tidying: each file back where it came from (Téléchargements),
   * under its original name. That name taken there: refused with the reason,
   * or « nom (2) » when Thomas confirmed (`numbered`). The labels set when it
   * was put away leave with it (it is no longer in a scanned folder).
   */
  private async undoTidy(g: ActionRow[], numbered: boolean): Promise<UndoResult> {
    const plan: { r: ActionRow; at: Located; disk: OnDisk; back: string }[] = [];
    const conflicts: { name: string; suggestion: string }[] = [];
    for (const r of g) {
      const cur = await this.current(r);
      if (typeof cur === 'string') return { ok: false, message: `Annuler impossible : ${cur}` };
      const original = r.from_rel!;
      const parent = path.dirname(original);
      const parentOk = await lstat(parent).then(
        (s) => s.isDirectory(),
        () => false,
      );
      if (!parentOk)
        return {
          ok: false,
          message: `Annuler impossible : le dossier « ${parent} » n’existe plus.`,
        };
      let back = original;
      if (!(await this.free(parent, path.basename(original), cur.disk))) {
        const suggestion = await this.suggestion(parent, path.basename(original));
        if (!numbered) {
          conflicts.push({ name: path.basename(original), suggestion });
          continue;
        }
        back = path.join(parent, suggestion);
      }
      plan.push({ r, at: cur.at, disk: cur.disk, back });
    }
    if (conflicts.length)
      return {
        ok: false,
        conflict: conflicts,
        message: `Annuler impossible pour l’instant : « ${conflicts[0]!.name} » existe déjà dans ${path.basename(path.dirname(g[0]!.from_rel!))}. Rien n’a été changé.`,
      };
    const done: { from: string; to: string }[] = [];
    for (const p of [...plan].reverse()) {
      try {
        await this.mover.move(p.at.abs, p.back);
        done.push({ from: p.at.abs, to: p.back });
      } catch (error) {
        const back = await this.putBack(done);
        return {
          ok: false,
          message: `Annuler impossible : ${systemMessage(error, p.r.name)}${back ? '' : ' (certains fichiers n’ont pas pu être remis : voir l’Explorateur)'}`,
        };
      }
    }
    const now = new Date().toISOString();
    const labels = this.d.ctx.db.table('labels');
    this.d.ctx.db.transaction(() => {
      for (const p of plan) {
        this.d.ctx.db
          .prepare(`UPDATE ${this.entries} SET deleted_at = ?, updated_at = ? WHERE id = ?`)
          .run(now, now, p.at.row.id);
        this.d.ctx.db
          .prepare(
            `UPDATE ${labels} SET deleted_at = ?, updated_at = ? WHERE entry_id = ? AND deleted_at IS NULL`,
          )
          .run(now, now, p.at.row.id);
        this.d.ctx.db
          .prepare(
            `UPDATE ${this.anchors} SET deleted_at = ?, updated_at = ? WHERE entry_id = ? AND deleted_at IS NULL`,
          )
          .run(now, now, p.at.row.id);
      }
      this.markUndone(g, now);
    });
    for (const p of plan)
      for (const l of this.looseListeners)
        l({ path: p.back, size: p.at.row.size, mtimeMs: p.at.row.mtime_ms ?? 0 });
    this.d.scan.changed(plan.map((p) => p.at.root.id));
    return {
      ok: true,
      summary:
        plan.length === 1
          ? `« ${path.basename(plan[0]!.back)} » remis dans ${path.basename(path.dirname(plan[0]!.back))}`
          : `${plan.length} fichiers remis à leur place`,
    };
  }

  /** Called when a file leaves the scanned folders back to where it came from (« Annuler »). */
  onLooseBack(listener: (f: { path: string; size: number; mtimeMs: number }) => void): void {
    this.looseListeners.push(listener);
  }

  /**
   * A download identical to a file already put away (same fingerprint, said
   * on the screen): to WINDOWS' Recycle Bin, on Thomas's click, with its
   * « Annuler ». Only a file of a folder this module allowed (Téléchargements).
   */
  async trashLoose(file: string): Promise<ActionResult> {
    this.requireEnabled();
    const trashIt = this.d.ctx.files.trashUnderMediaRoot;
    if (!trashIt) refuse('Pas de Corbeille de Windows ici : rien n’est supprimé.');
    const abs = path.resolve(file);
    let st;
    try {
      st = await stat(abs);
    } catch {
      return refuse(`« ${path.basename(abs)} » est introuvable.`);
    }
    if (!st.isFile()) refuse('Seul un fichier se met à la Corbeille ici.');
    try {
      await trashIt!(abs);
    } catch (error) {
      refuse(
        `La Corbeille de Windows a refusé « ${path.basename(abs)} » (${error instanceof Error ? error.message : String(error)}). Rien n’a été supprimé.`,
      );
    }
    const now = new Date().toISOString();
    const groupId = newId();
    this.journal(
      groupId,
      'trash',
      { id: newId(), is_dir: 0, name: path.basename(abs) },
      { root: '', rel: abs },
      null,
      {
        fileId: String(st.ino),
        volume: String(st.dev),
        size: Number(st.size),
        mtime: Math.trunc(Number(st.mtimeMs)),
      },
      now,
      { goneAt: now },
    );
    this.d.ctx.logger.info(
      `Fichiers : « ${path.basename(abs)} » mis à la Corbeille (doublon, clic de Thomas)`,
    );
    return {
      ok: true,
      groupId,
      summary: `« ${path.basename(abs)} » mis à la Corbeille de Windows`,
      entryIds: [],
      note: null,
    };
  }

  // ---- Recycle Bin ----

  /**
   * Sends elements to WINDOWS' Recycle Bin (never a permanent deletion: when
   * the Recycle Bin refuses, nothing is done and the reason is said). One by
   * one: a refusal stops there; those already sent stay in the Recycle Bin and
   * in the journal (their « Annuler »).
   */
  trash(body: { entryIds?: unknown }): Promise<ActionResult> {
    this.requireEnabled();
    const ids = Array.isArray(body.entryIds)
      ? [...new Set(body.entryIds.filter((x): x is string => typeof x === 'string'))]
      : [];
    if (!ids.length || ids.length > 500)
      throw new HttpError(400, 'Éléments attendus (500 au plus)');
    return this.d.scan.exclusive(async () => {
      this.ready();
      return this.trashNow(ids);
    });
  }

  private async trashNow(ids: readonly string[]): Promise<ActionResult> {
    const trashIt = this.d.ctx.files.trashUnderMediaRoot;
    if (!trashIt) refuse('Pas de Corbeille de Windows ici : rien n’est supprimé.');
    {
      const items: { at: Located; disk: OnDisk }[] = [];
      for (const id of ids) {
        const at = this.locate(id);
        const f = this.forbidden(at);
        if (f) refuse(`« ${at.row.name} » : ${f}`);
        await this.notRemovable(at.root);
        await this.noLinkOnTheWay(at.root, path.dirname(at.abs), at.row.parent_rel ?? '');
        items.push({ at, disk: await this.onDisk(at) });
      }
      const groupId = newId();
      const sent: typeof items = [];
      let stop: string | null = null;
      for (const it of items) {
        try {
          await trashIt!(it.at.abs);
        } catch (error) {
          stop = `La Corbeille de Windows a refusé « ${it.at.row.name} » (${error instanceof Error ? error.message : String(error)}) : il n’a PAS été supprimé. S’il est ouvert dans un programme, ferme-le ; s’il est trop gros pour la Corbeille, fais-le dans l’Explorateur.`;
          break;
        }
        // Gone from its place, really (the Recycle Bin took it).
        const live = await this.d.scan.guard.liveEntry(it.at.abs).catch(() => undefined);
        const still =
          live === undefined
            ? await stat(it.at.abs).then(
                () => true,
                () => false,
              )
            : live !== null;
        if (still) {
          stop = `« ${it.at.row.name} » est toujours à sa place : la Corbeille ne l’a pas pris.`;
          break;
        }
        sent.push(it);
      }
      if (sent.length) {
        const now = new Date().toISOString();
        this.d.ctx.db.transaction(() => {
          for (const it of sent) {
            const { row } = it.at;
            this.journal(
              groupId,
              'trash',
              row,
              { root: it.at.root.id, rel: row.rel },
              null,
              {
                fileId: it.disk.fileId,
                volume: it.disk.volume,
                size: row.size,
                mtime: row.mtime_ms,
              },
              now,
              { goneAt: now },
            );
            const gone = [row.id];
            this.d.ctx.db
              .prepare(`UPDATE ${this.entries} SET deleted_at = ?, updated_at = ? WHERE id = ?`)
              .run(now, now, row.id);
            if (row.is_dir) {
              const [lo, hi] = range(row.rel);
              gone.push(
                ...(
                  this.d.ctx.db
                    .prepare(
                      `SELECT id FROM ${this.entries} WHERE root_id = ? AND rel >= ? AND rel < ? AND deleted_at IS NULL`,
                    )
                    .all(row.root_id, lo, hi) as { id: string }[]
                ).map((r) => r.id),
              );
              this.d.ctx.db
                .prepare(
                  `UPDATE ${this.entries} SET deleted_at = ?, updated_at = ? WHERE root_id = ? AND rel >= ? AND rel < ? AND deleted_at IS NULL`,
                )
                .run(now, now, row.root_id, lo, hi);
            }
            // Its labels are kept as they are, not looked for (« trashed »), back with « Annuler ».
            const mark = this.d.ctx.db.prepare(
              `UPDATE ${this.anchors} SET state = 'trashed', updated_at = ? WHERE entry_id = ? AND deleted_at IS NULL AND state <> 'forgotten'`,
            );
            for (const id of gone) mark.run(now, id);
          }
        });
        this.d.ctx.logger.info(
          `Fichiers : ${sent.length} élément(s) mis à la Corbeille de Windows (clic de Thomas)`,
        );
        this.d.scan.changed(sent.map((s) => s.at.root.id));
      }
      if (stop) {
        if (!sent.length) this.failed('trash', [items[0]!.at.row], stop);
        refuse(
          sent.length ? `${sent.length} élément(s) mis à la Corbeille, puis arrêt : ${stop}` : stop,
        );
      }
      return {
        ok: true,
        groupId,
        summary:
          sent.length === 1
            ? `« ${sent[0]!.at.row.name} » mis à la Corbeille`
            : `${sent.length} éléments mis à la Corbeille`,
        entryIds: sent.map((s) => s.at.row.id),
        note: null,
      };
    }
  }

  // ---- History and « Annuler » ----

  /** The last actions (newest first), each with its elements. */
  history(limit = 50): ActionDto[] {
    const rows = this.d.ctx.db
      .prepare(
        `SELECT * FROM ${this.actions} WHERE group_id IN (SELECT group_id FROM ${this.actions} WHERE deleted_at IS NULL GROUP BY group_id ORDER BY MAX(created_at) DESC LIMIT ?) ORDER BY created_at DESC`,
      )
      .all(Math.min(Math.max(limit, 1), 200)) as ActionRow[];
    const groups = new Map<string, ActionRow[]>();
    for (const r of rows) groups.set(r.group_id, [...(groups.get(r.group_id) ?? []), r]);
    return [...groups.values()].map((g) => this.dto(g));
  }

  private dto(g: ActionRow[]): ActionDto {
    const first = g[0]!;
    const items: ActionItemDto[] = g.map((r) => ({
      entryId: r.entry_id,
      name: r.name,
      isDir: Boolean(r.is_dir),
      from:
        r.from_rel === null
          ? null
          : r.from_root
            ? this.where(r.from_root, r.from_rel)
            : looseWhere(r.from_rel),
      to: r.to_root && r.to_rel !== null ? this.where(r.to_root, r.to_rel) : null,
    }));
    const n = g.length;
    const one = items[0]!;
    const summary =
      first.kind === 'rename'
        ? `« ${one.name} » renommé en « ${path.posix.basename(first.to_rel ?? '')} »`
        : first.kind === 'move'
          ? n === 1
            ? `« ${one.name} » déplacé`
            : `${n} éléments déplacés`
          : first.kind === 'create'
            ? `« ${one.name} » créé`
            : first.kind === 'tidy'
              ? n === 1
                ? `« ${one.name} » rangé`
                : `${n} fichiers rangés`
              : n === 1
                ? `« ${one.name} » mis à la Corbeille`
                : `${n} éléments mis à la Corbeille`;
    return {
      groupId: first.group_id,
      kind: first.kind,
      at: first.created_at,
      state: g.every((r) => r.state === 'undone')
        ? 'undone'
        : g.some((r) => r.state === 'failed')
          ? 'failed'
          : 'done',
      reason: g.find((r) => r.reason)?.reason ?? null,
      undoneAt: first.undone_at,
      items,
      summary,
    };
  }

  /**
   * « Annuler » an action, whole (an action of several elements is undone in
   * one block): only when each element is still there, the same one (its
   * identity, or its size and date), and its old place is free; otherwise
   * refused with the reason, nothing changed.
   */
  undo(groupId: string, numbered = false): Promise<UndoResult> {
    this.requireEnabled();
    return this.d.scan.exclusive(async () => {
      this.ready();
      const g = this.d.ctx.db
        .prepare(
          `SELECT * FROM ${this.actions} WHERE group_id = ? AND deleted_at IS NULL ORDER BY created_at`,
        )
        .all(groupId) as ActionRow[];
      if (!g.length) throw new HttpError(404, 'Action introuvable');
      if (g.every((r) => r.state === 'undone')) return { ok: false, message: 'Déjà annulée.' };
      if (g.some((r) => r.state === 'failed'))
        return { ok: false, message: 'Cette action a échoué : rien n’avait été changé.' };
      const kind = g[0]!.kind;
      if (kind === 'trash') return this.undoTrash(g);
      if (kind === 'create') return this.undoCreate(g);
      if (kind === 'tidy') return this.undoTidy(g, numbered);
      return this.undoMoves(g);
    });
  }

  private markUndone(g: readonly ActionRow[], now: string): void {
    const set = this.d.ctx.db.prepare(
      `UPDATE ${this.actions} SET state = 'undone', undone_at = ?, updated_at = ? WHERE id = ?`,
    );
    for (const r of g) set.run(now, now, r.id);
  }

  /** The element of an action, where it should be now — the same one, checked on disk. */
  private async current(r: ActionRow): Promise<{ at: Located; disk: OnDisk } | string> {
    const row = this.row(r.entry_id);
    const root = row && this.roots().find((x) => x.id === row.root_id);
    if (!row || !root || row.root_id !== r.to_root || row.rel !== r.to_rel)
      return `« ${r.name} » n’est plus là où l’action l’avait mis.`;
    const at = { row, root, abs: absOf(root, row.rel) };
    try {
      const disk = await this.onDisk(at);
      if (
        r.file_id &&
        r.volume &&
        disk.fileId &&
        (disk.fileId !== r.file_id || disk.volume !== r.volume)
      )
        return `« ${r.name} » n’est plus le même élément.`;
      return { at, disk };
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  private async undoMoves(g: ActionRow[]): Promise<UndoResult> {
    const plan: { r: ActionRow; at: Located; disk: OnDisk; back: string; root: Root }[] = [];
    for (const r of g) {
      const cur = await this.current(r);
      if (typeof cur === 'string') return { ok: false, message: `Annuler impossible : ${cur}` };
      const root = this.roots().find((x) => x.id === r.from_root);
      if (!root)
        return {
          ok: false,
          message: 'Annuler impossible : son ancien dossier scanné n’est plus dans la liste.',
        };
      const back = absOf(root, r.from_rel!);
      const parent = path.dirname(back);
      const parentOk = await lstat(parent).then(
        (s) => s.isDirectory(),
        () => false,
      );
      if (!parentOk)
        return {
          ok: false,
          message: `Annuler impossible : l’ancien dossier de « ${r.name} » n’existe plus.`,
        };
      if (!(await this.free(parent, path.basename(back), cur.disk)))
        return {
          ok: false,
          message: `Annuler impossible : « ${path.basename(back)} » existe déjà à son ancienne place.`,
        };
      plan.push({ r, at: cur.at, disk: cur.disk, back, root });
    }
    const done: { from: string; to: string }[] = [];
    for (const p of [...plan].reverse()) {
      try {
        await this.mover.move(p.at.abs, p.back);
        done.push({ from: p.at.abs, to: p.back });
      } catch (error) {
        const back = await this.putBack(done);
        return {
          ok: false,
          message: `Annuler impossible : ${systemMessage(error, p.r.name)}${back ? '' : ' (certains éléments n’ont pas pu être remis : voir l’Explorateur)'}`,
        };
      }
    }
    const now = new Date().toISOString();
    this.d.ctx.db.transaction(() => {
      for (const p of plan) this.moveRows(p.at.row, p.root.id, p.r.from_rel!, now);
      this.markUndone(g, now);
    });
    this.d.scan.changed(plan.flatMap((p) => [p.root.id, p.at.root.id]));
    return {
      ok: true,
      summary: g[0]!.kind === 'rename' ? `Renommage annulé` : `Déplacement annulé`,
    };
  }

  /** Undoing a creation sends the element to the Recycle Bin (never a deletion). */
  private async undoCreate(g: ActionRow[]): Promise<UndoResult> {
    const r = g[0]!;
    const cur = await this.current(r);
    if (typeof cur === 'string') return { ok: false, message: `Annuler impossible : ${cur}` };
    try {
      await this.trashNow([cur.at.row.id]);
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
    this.markUndone(g, new Date().toISOString());
    return { ok: true, summary: `« ${r.name} » mis à la Corbeille (création annulée)` };
  }

  /** Back from Windows' Recycle Bin, by Windows; else the Recycle Bin is opened (by a click). */
  private async undoTrash(g: ActionRow[]): Promise<UndoResult> {
    const since = new Date(Date.parse(g[0]!.gone_at ?? g[0]!.created_at) - 120_000);
    const restored: ActionRow[] = [];
    for (const r of g) {
      if (r.state === 'undone') continue;
      const root = this.roots().find((x) => x.id === r.from_root);
      if (!root && r.from_root)
        return {
          ok: false,
          message: 'Annuler impossible : son dossier scanné n’est plus dans la liste.',
        };
      // v0.53.1: a download sent to the Recycle Bin (outside the scanned folders): its own path.
      const target = root ? absOf(root, r.from_rel!) : r.from_rel!;
      const outcome = await this.d.bin.restore(target, since);
      if (outcome === 'taken')
        return {
          ok: false,
          message: `Annuler impossible : « ${r.name} » existe déjà à son ancienne place.`,
        };
      if (outcome !== 'restored') {
        this.reviveRows(restored);
        return {
          ok: false,
          openBin: true,
          message:
            outcome === 'not-found'
              ? `« ${r.name} » n’est plus dans la Corbeille de Windows (vidée, ou restauré à la main ?).`
              : `Windows n’a pas remis « ${r.name} » automatiquement. Ouvre la Corbeille, clic droit sur « ${r.name} », puis « Restaurer ».`,
        };
      }
      restored.push(r);
    }
    this.reviveRows(restored);
    return {
      ok: true,
      summary:
        g.length === 1
          ? `« ${g[0]!.name} » remis à sa place`
          : `${g.length} éléments remis à leur place`,
    };
  }

  /** The rows sent to the Recycle Bin by these actions come back (same id: labels kept). */
  private reviveRows(rows: readonly ActionRow[]): void {
    if (!rows.length) return;
    const now = new Date().toISOString();
    this.d.ctx.db.transaction(() => {
      for (const r of rows) {
        if (!r.from_root) continue; // A download: no row of the index.
        const ids = (
          this.d.ctx.db
            .prepare(
              `SELECT id FROM ${this.entries} WHERE root_id = ? AND (id = ? OR (rel >= ? AND rel < ?)) AND deleted_at = ?`,
            )
            .all(r.from_root, r.entry_id, ...range(r.from_rel!), r.gone_at) as { id: string }[]
        ).map((x) => x.id);
        const revive = this.d.ctx.db.prepare(
          `UPDATE ${this.entries} SET deleted_at = NULL, updated_at = ? WHERE id = ? AND substr(rel, 1, 1) <> char(0)`,
        );
        const anchor = this.d.ctx.db.prepare(
          `UPDATE ${this.anchors} SET state = 'ok', updated_at = ? WHERE entry_id = ? AND state = 'trashed'`,
        );
        for (const id of ids) {
          revive.run(now, id);
          anchor.run(now, id);
        }
      }
      this.markUndone(rows, now);
    });
    for (const r of rows)
      if (!r.from_root)
        for (const l of this.looseListeners)
          l({ path: r.from_rel!, size: r.size ?? 0, mtimeMs: r.mtime_ms ?? 0 });
    this.d.scan.changed(rows.flatMap((r) => (r.from_root ? [r.from_root] : [])));
  }

  /** Opens Windows' Recycle Bin (« Annuler » of a Recycle Bin that Windows did not do). */
  openBin(): boolean {
    this.requireEnabled();
    return this.d.bin.open();
  }
}
