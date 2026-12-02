// v0.52.0 (Expérimental, ADR 0069): what the retired Coffre left — NEVER
// deleted nor changed by ToolBox on its own.
// - Its folder in ToolBox's data (copies of Thomas's files), renamed
//   « coffre-ancien-<date> » by the core: shown with its size; « Ouvrir le
//   dossier »; « Supprimer définitivement… » sends it to Windows' Recycle Bin,
//   only after a confirmation that says its size.
// - Its folder « ToolBox-Coffre » on an external disk it knew: when that disk
//   is plugged in, « Renommer en ToolBox-Coffre-ancien-<date> », only on a
//   click with confirmation. Found by its identity file (read only); a disk
//   without it (Thomas's new SSD) is never written to; an absent disk is no error.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { HttpError, type ModuleContext } from '@hub/sdk/core';
import { DISK_FOLDER } from './disk-layout';
import { renameHeld } from './hash';
import { findDisk } from './volumes';
import { measure } from './walk';

/** A disk the Coffre knew (fichiers__legacy_disks). */
interface LegacyDiskRow {
  id: string;
  name: string;
  rel_root: string;
  last_root: string | null;
  renamed_to: string | null;
  renamed_at: string | null;
}

/** The old folder in ToolBox's data, as the page shows it. */
export interface LegacyFolderDto {
  path: string;
  name: string;
  /** Its size and number of files; null while it is measured. */
  bytes: number | null;
  files: number | null;
}

/** An old disk plugged in now, whose « ToolBox-Coffre » can be renamed. */
export interface LegacyDiskDto {
  id: string;
  name: string;
  /** Where its « ToolBox-Coffre » folder is now. */
  path: string;
  /** The name it would take. */
  renameTo: string;
}

export interface LegacyDto {
  folders: LegacyFolderDto[];
  disks: LegacyDiskDto[];
  /** Disks renamed already (information). */
  renamed: { name: string; path: string; at: string }[];
}

/** « 2026-12-02 » (local date). */
const day = (date = new Date()) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
};

/** A free name beside `dir` for « <base> » (« (2) », « (3) »… when taken). */
export function freeSibling(dir: string, base: string): string {
  let to = path.join(path.dirname(dir), base);
  for (let n = 2; existsSync(to); n++) to = path.join(path.dirname(dir), `${base} (${n})`);
  return to;
}

export class Legacy {
  private readonly table: string;
  /** The size of each old folder, measured once in the background. */
  private readonly sizes = new Map<string, { bytes: number; files: number } | 'running'>();

  constructor(private readonly ctx: ModuleContext) {
    this.table = ctx.db.table('legacy_disks');
  }

  /** The old folders (they still exist), their size measured in the background. */
  folders(): LegacyFolderDto[] {
    return this.ctx.files.legacyFolders().map((p) => {
      const s = this.sizes.get(p);
      if (!s) {
        this.sizes.set(p, 'running');
        // No time limit (a big copy takes a while): asynchronous, never blocks the API.
        void measure(p, Number.MAX_SAFE_INTEGER).then(
          (m) => this.sizes.set(p, { bytes: m.bytes, files: m.files }),
          () => this.sizes.delete(p),
        );
      }
      const known = s && s !== 'running' ? s : null;
      return {
        path: p,
        name: path.basename(p),
        bytes: known?.bytes ?? null,
        files: known?.files ?? null,
      };
    });
  }

  /** An old folder, refused when it is not one of them. */
  folder(p: unknown): string {
    if (typeof p !== 'string') throw new HttpError(400, 'Dossier manquant');
    const found = this.ctx.files.legacyFolders().find((f) => path.resolve(f) === path.resolve(p));
    if (!found)
      throw new HttpError(404, 'Ce dossier n’est pas (ou plus) un ancien dossier du Coffre');
    return found;
  }

  private rows(): LegacyDiskRow[] {
    return this.ctx.db
      .prepare(`SELECT * FROM ${this.table} ORDER BY name`)
      .all() as LegacyDiskRow[];
  }

  /**
   * The old disks plugged in now, read only: each one's « ToolBox-Coffre »
   * found by its identity file (its last place first, then the same place
   * on every volume). Absent: not listed, no error.
   */
  async disks(): Promise<LegacyDto['disks']> {
    const out: LegacyDiskDto[] = [];
    for (const r of this.rows()) {
      if (r.renamed_at) continue;
      const at = await findDisk(r.id, r.rel_root, r.last_root);
      if (!at || path.basename(at) !== DISK_FOLDER) continue;
      out.push({
        id: r.id,
        name: r.name,
        path: at,
        renameTo: path.basename(freeSibling(at, `${DISK_FOLDER}-ancien-${day()}`)),
      });
    }
    return out;
  }

  renamed(): LegacyDto['renamed'] {
    return this.rows()
      .filter((r) => r.renamed_at && r.renamed_to)
      .map((r) => ({ name: r.name, path: r.renamed_to!, at: r.renamed_at! }));
  }

  /**
   * « Renommer ToolBox-Coffre en ToolBox-Coffre-ancien-<date> », confirmed:
   * found again now (read only), then ONE rename on that disk — nothing else
   * written, nothing deleted.
   */
  async renameDisk(id: string, confirm: boolean): Promise<{ path: string }> {
    if (!confirm) throw new HttpError(400, 'Confirmation nécessaire');
    const row = this.rows().find((r) => r.id === id);
    if (!row) throw new HttpError(404, 'Disque inconnu');
    if (row.renamed_at) throw new HttpError(409, `Déjà renommé (${row.renamed_to})`);
    const at = await findDisk(row.id, row.rel_root, row.last_root);
    if (!at || path.basename(at) !== DISK_FOLDER)
      throw new HttpError(404, `Le disque « ${row.name} » n’est pas branché`);
    const to = freeSibling(at, `${DISK_FOLDER}-ancien-${day()}`);
    await renameHeld(at, to);
    this.ctx.db
      .prepare(`UPDATE ${this.table} SET renamed_to = ?, renamed_at = ? WHERE id = ?`)
      .run(to, new Date().toISOString(), id);
    this.ctx.logger.info(`Ancien disque du Coffre « ${row.name} » : ${at} renommé en ${to}`);
    return { path: to };
  }
}
