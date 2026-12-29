// Storage of the répartitions: ONE JSON file per répartition, named after
// its id, in the module's data folder (included in « Exporter une
// sauvegarde »). Safe writing: a temporary file, then a rename that puts it
// in place in one step — an interrupted write leaves the old file whole.
// Deleted ones go to the « supprimees » folder (recoverable), never erased.
import { newId, type ModuleFiles } from '@hub/sdk/core';
import { fileJson, readRepartition } from '../shared/format';
import type { Definition, RepartitionFile, Tracking } from '../shared/types';

/** The deleted répartitions' folder, inside the data folder. */
export const DELETED_FOLDER = 'supprimees';
const ID = /^[A-Za-z0-9_.-]{1,64}$/;

/** The part of ctx.files the store needs (a fake one in the tests). */
export type StoreFiles = Pick<
  ModuleFiles,
  'dataDir' | 'dataPath' | 'readFile' | 'fileSize' | 'writeFile' | 'removeFile' | 'list' | 'rename'
>;

/** A file of the folder that could not be read: listed with its reason, never touched. */
export interface BrokenFile {
  fichier: string;
  raison: string;
}

export class RepartitionStore {
  constructor(private readonly files: StoreFiles) {}

  private pathOf(id: string, folder?: string) {
    if (!ID.test(id)) throw new Error('Identifiant de répartition invalide');
    return folder ? this.files.dataPath(folder, `${id}.json`) : this.files.dataPath(`${id}.json`);
  }

  /** Every répartition of the folder, and the files that could not be read. */
  all(folder?: string): { items: RepartitionFile[]; broken: BrokenFile[] } {
    const dir = folder ? this.files.dataPath(folder) : this.files.dataDir;
    const items: RepartitionFile[] = [];
    const broken: BrokenFile[] = [];
    for (const name of this.files.list(dir)) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -5);
      try {
        items.push(this.read(id, folder));
      } catch (error) {
        broken.push({ fichier: name, raison: (error as Error).message });
      }
    }
    return { items, broken };
  }

  /** Reads one répartition (checked like « Rouvrir un fichier »). */
  read(id: string, folder?: string): RepartitionFile {
    const path = this.pathOf(id, folder);
    if (this.files.fileSize(path) === null) throw new Error('Répartition introuvable');
    const text = new TextDecoder().decode(this.files.readFile(path));
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('Fichier illisible (pas du JSON valide)');
    }
    const result = readRepartition(data, { file: true });
    if (!result.ok)
      throw new Error(`Fichier non valide : ${result.erreurs.slice(0, 3).join(' ; ')}`);
    if (!result.suivi) throw new Error('Fichier non valide : « suivi » manque');
    return {
      format: 'toolbox-repartition',
      version: 1,
      ...result.definition,
      id,
      suivi: result.suivi,
    };
  }

  exists(id: string, folder?: string): boolean {
    return this.files.fileSize(this.pathOf(id, folder)) !== null;
  }

  /** Writes a répartition safely: a temporary file, then renamed over the old one. */
  write(file: RepartitionFile): void {
    const path = this.pathOf(file.id);
    const temporary = `${path}.tmp-${newId().slice(0, 8)}`;
    try {
      this.files.writeFile(temporary, `${JSON.stringify(fileJson(file), null, 2)}\n`);
      this.files.rename(temporary, path, { replace: true });
    } catch (error) {
      // The old file is still whole; only the temporary one may be left.
      try {
        if (this.files.fileSize(temporary) !== null) this.files.removeFile(temporary);
      } catch {
        /* nothing more to do */
      }
      throw error;
    }
  }

  /** A NEW répartition (never replaces one): a new id when `id` is taken or absent. */
  create(definition: Definition, tracking: Tracking, id?: string): RepartitionFile {
    let chosen =
      id && ID.test(id) && !this.exists(id) && !this.exists(id, DELETED_FOLDER) ? id : newId();
    while (this.exists(chosen)) chosen = newId();
    const file: RepartitionFile = {
      format: 'toolbox-repartition',
      version: 1,
      ...definition,
      postes: definition.postes.map((p) => ({ ...p, id: p.id || newId() })),
      id: chosen,
      suivi: tracking,
    };
    this.write(file);
    return file;
  }

  /** Deleting = moving to « supprimees » (recoverable from the page). */
  remove(id: string): void {
    if (!this.exists(id)) throw new Error('Répartition introuvable');
    if (this.exists(id, DELETED_FOLDER))
      this.files.rename(
        this.pathOf(id, DELETED_FOLDER),
        this.pathOf(`${id}.${Date.now()}`, DELETED_FOLDER),
      );
    this.files.rename(this.pathOf(id), this.pathOf(id, DELETED_FOLDER));
  }

  /** Brings a deleted répartition back (refused when its id is in use again). */
  restore(id: string): void {
    if (!this.exists(id, DELETED_FOLDER)) throw new Error('Répartition supprimée introuvable');
    if (this.exists(id)) throw new Error('Une répartition porte déjà cet identifiant');
    this.files.rename(this.pathOf(id, DELETED_FOLDER), this.pathOf(id));
  }
}
