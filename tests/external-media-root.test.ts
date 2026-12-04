// v0.46.0 (ADR 0054): a module may let the UI show files of a folder the user
// chose outside ToolBox (ctx.files.allowMediaRoot), withdrawn when it goes
// away; and the database's consistent copy to a path a module chose.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { snapshotDatabase } from '../backend/core/backups';
import { createModuleFiles } from '../backend/core/files';
import { createNullHost } from '../backend/core/host';
import { MediaSigner, mediaTokenFromUrl } from '../backend/core/media';

describe('ctx.files.allowMediaRoot', () => {
  it('serves the folder while it is allowed, refuses it after', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'toolbox-ext-'));
    const disk = path.join(root, 'disque');
    mkdirSync(disk);
    const file = path.join(disk, 'cours.pdf');
    writeFileSync(file, '%PDF');
    const extra = new Set<string>();
    const signer = new MediaSigner(() => [path.join(root, 'userData'), ...extra]);
    const files = createModuleFiles({
      moduleId: 'm',
      modulesDataDir: path.join(root, 'userData', 'modules'),
      assetsDir: path.join(root, 'assets'),
      getOutputRoot: () => path.join(root, 'out'),
      host: createNullHost(),
      mediaUrl: (p) => signer.url(p),
      allowMediaRoot: (dir) => {
        extra.add(dir);
        return () => extra.delete(dir);
      },
    });
    expect(() => files.mediaUrl(file)).toThrow(/hors des dossiers autorisés/);
    expect(() => files.allowMediaRoot!('relatif')).toThrow(/absolu/);
    const withdraw = files.allowMediaRoot!(disk);
    const url = files.mediaUrl(file);
    const token = mediaTokenFromUrl(url)!;
    expect(signer.resolve(token)).toBe(path.resolve(file));
    withdraw();
    // Withdrawn (disk unplugged): the same URL no longer opens anything.
    expect(signer.resolve(token)).toBeNull();
  });
});

describe('ctx.files.trashUnderMediaRoot (v0.53.0, ADR 0073)', () => {
  const setup = (recycleBin: boolean) => {
    const root = mkdtempSync(path.join(tmpdir(), 'toolbox-trash-'));
    const disk = path.join(root, 'Documents');
    mkdirSync(path.join(disk, 'Cours'), { recursive: true });
    writeFileSync(path.join(disk, 'Cours', 'a.txt'), 'a');
    writeFileSync(path.join(root, 'ailleurs.txt'), 'b');
    const sent: string[] = [];
    const extra = new Set<string>();
    const files = createModuleFiles({
      moduleId: 'm',
      modulesDataDir: path.join(root, 'userData', 'modules'),
      assetsDir: path.join(root, 'assets'),
      getOutputRoot: () => path.join(root, 'out'),
      host: createNullHost({ recycleBin, trashItem: async (p) => void sent.push(p) }),
      mediaUrl: () => '',
      mediaRoots: () => [...extra],
      allowMediaRoot: (dir) => {
        extra.add(dir);
        return () => extra.delete(dir);
      },
    });
    files.allowMediaRoot!(disk);
    return { root, disk, files, sent };
  };

  it('only strictly under a folder the module registered', async () => {
    const { root, disk, files, sent } = setup(true);
    await files.trashUnderMediaRoot!(path.join(disk, 'Cours', 'a.txt'));
    expect(sent).toEqual([path.join(disk, 'Cours', 'a.txt')]);
    await expect(files.trashUnderMediaRoot!(disk)).rejects.toThrow(/hors des dossiers/);
    await expect(files.trashUnderMediaRoot!(path.join(root, 'ailleurs.txt'))).rejects.toThrow(
      /hors des dossiers/,
    );
    await expect(files.trashUnderMediaRoot!(path.join(disk, '..', 'ailleurs.txt'))).rejects.toThrow(
      /hors des dossiers/,
    );
    expect(sent).toHaveLength(1);
  });

  it('never a permanent deletion: refused without a real Recycle Bin (tests, standalone backend)', async () => {
    const { disk, files, sent } = setup(false);
    await expect(files.trashUnderMediaRoot!(path.join(disk, 'Cours', 'a.txt'))).rejects.toThrow(
      /Pas de Corbeille/,
    );
    expect(sent).toEqual([]);
    expect(existsSync(path.join(disk, 'Cours', 'a.txt'))).toBe(true);
  });
});

describe('ctx.db.snapshotTo', () => {
  it('writes a consistent copy of the database to the path given', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'toolbox-snap-'));
    const db = new Database(path.join(root, 'hub.db'));
    db.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('a'), ('b');");
    const target = path.join(root, 'disque', '_ToolBox', 'Base', 'hub.db');
    snapshotDatabase(db, target);
    const copy = new Database(target, { readonly: true });
    expect(copy.prepare('SELECT v FROM t ORDER BY v').all()).toEqual([{ v: 'a' }, { v: 'b' }]);
    copy.close();
    db.close();
  });
});
