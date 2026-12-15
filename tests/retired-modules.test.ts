// v0.52.0 (ADR 0069): a module ToolBox no longer ships leaves the base cleanly
// — a backup first, its tables and its rows in the core's tables in ONE
// transaction, the backup back on any failure — and its folders are renamed,
// never deleted; its successor is shown them and only it can send them to the
// Recycle Bin. Run on a REAL v0.51 base filled by the Coffre (fixture built
// with the v0.51 code: deposits, a disk, an update, a task and an idea).
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { ModuleContext } from '@hub/sdk/backend';
import { Hub, type HubOptions } from '../backend/core/hub';
import { createNullHost } from '../backend/core/host';
import {
  dayStamp,
  leftoverRows,
  leftoverTables,
  readNote,
  RETIRED_MODULES,
} from '../backend/core/retired-modules';
import { fakeModule } from './helpers/fake-modules';

const FIXTURE = path.resolve(import.meta.dirname, 'fixtures/coffre-v0.51/hub.db');

/** Every table (schema and rows, in order): equal dumps = an identical base. */
function dump(file: string): string {
  const db = new Database(file, { readonly: true });
  try {
    const objects = db
      .prepare(
        "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as { type: string; name: string; sql: string | null }[];
    const rows = objects
      .filter((o) => o.type === 'table' && !/VIRTUAL/i.test(o.sql ?? ''))
      .map((o) => [
        o.name,
        db
          .prepare(`SELECT * FROM "${o.name}"`)
          .all()
          .map((r) => JSON.stringify(r))
          .sort(),
      ]);
    return JSON.stringify({ objects, rows });
  } finally {
    db.close();
  }
}

/** A v0.51 data folder: the base, more core rows naming the Coffre, its folders. */
function v051World(): string {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'toolbox-retired-'));
  copyFileSync(FIXTURE, path.join(dataDir, 'hub.db'));
  const db = new Database(path.join(dataDir, 'hub.db'));
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO core__settings (scope, key, value, encrypted, updated_at) VALUES ('coffre', 'watchDownloads', 'false', 0, ?), ('todo', 'keep', '1', 0, ?)",
  ).run(now, now);
  db.prepare(
    "INSERT INTO core__module_state (module_id, enabled, disabled_reason, updated_at) VALUES ('coffre', 1, NULL, ?)",
  ).run(now);
  db.prepare(
    "INSERT INTO core__schedules (module_id, name, last_success_at) VALUES ('coffre', 'downloads', ?)",
  ).run(now);
  db.prepare(
    "INSERT INTO core__outputs (module_id, ref, subject, label, file_path, created_at) VALUES ('coffre', 'r', 'coffre:x', 'Export', '/x/export.zip', ?)",
  ).run(now);
  db.close();
  // Its folders: the copies (userData/coffre) and its data (userData/modules/coffre).
  mkdirSync(path.join(dataDir, 'coffre', 'Cours', 'Thermo'), { recursive: true });
  writeFileSync(path.join(dataDir, 'coffre', 'Cours', 'Thermo', 'cours.txt'), 'garde-moi');
  mkdirSync(path.join(dataDir, 'modules', 'coffre'), { recursive: true });
  writeFileSync(path.join(dataDir, 'modules', 'coffre', 'state.json'), '{}');
  return dataDir;
}

const start = (dataDir: string, more: Partial<HubOptions> = {}) =>
  Hub.create({
    dataDir,
    host: createNullHost(),
    appVersion: '0.52.0-test',
    modules: [],
    assetsRoot: dataDir,
    ...more,
  });

const backups = (dataDir: string) =>
  readdirSync(path.join(dataDir, 'backups')).filter((f) => f.includes('avant-retrait-coffre'));

describe('modules retirés (socle, ADR 0069)', () => {
  it('le Coffre est bien dans la liste, avec son successeur', () => {
    expect(RETIRED_MODULES).toContainEqual(
      expect.objectContaining({ id: 'coffre', successor: 'fichiers' }),
    );
  });

  it('base v0.51 remplie : tables et lignes du socle parties, autres modules intacts, sauvegarde présente, dossiers renommés', async () => {
    const dataDir = v051World();
    const file = path.join(dataDir, 'hub.db');
    const peek = new Database(file, { readonly: true });
    const todoBefore = JSON.stringify(peek.prepare('SELECT * FROM todo__tasks').all());
    const ideasBefore = JSON.stringify(peek.prepare('SELECT * FROM ideas__ideas').all());
    expect(leftoverTables(peek, 'coffre').length).toBeGreaterThan(10);
    expect(leftoverRows(peek, 'coffre')).toBeGreaterThan(5);
    peek.close();

    const hub = await start(dataDir);
    await hub.stop();

    const db = new Database(file, { readonly: true });
    expect(leftoverTables(db, 'coffre')).toEqual([]);
    expect(leftoverRows(db, 'coffre')).toBe(0);
    expect(JSON.stringify(db.prepare('SELECT * FROM todo__tasks').all())).toBe(todoBefore);
    expect(JSON.stringify(db.prepare('SELECT * FROM ideas__ideas').all())).toBe(ideasBefore);
    expect(
      db.prepare("SELECT value FROM core__settings WHERE scope = 'todo' AND key = 'keep'").get(),
    ).toEqual({ value: '1' });
    const versions = db
      .prepare(
        "SELECT scope, MAX(version) AS v FROM core__migrations WHERE scope IN ('todo', 'ideas') GROUP BY scope",
      )
      .all();
    expect(versions).toEqual([
      { scope: 'ideas', v: 3 },
      { scope: 'todo', v: 6 },
    ]);
    const note = readNote(db, 'coffre');
    db.close();

    // The backup, taken before, still has the Coffre.
    const [backup] = backups(dataDir);
    expect(backup).toBeDefined();
    const saved = new Database(path.join(dataDir, 'backups', backup!), { readonly: true });
    expect(leftoverTables(saved, 'coffre').length).toBeGreaterThan(10);
    saved.close();

    // The folders: renamed, never deleted, the files inside unchanged.
    const day = dayStamp();
    const kept = path.join(dataDir, `coffre-ancien-${day}`);
    expect(existsSync(path.join(dataDir, 'coffre'))).toBe(false);
    expect(readFileSync(path.join(kept, 'Cours', 'Thermo', 'cours.txt'), 'utf8')).toBe('garde-moi');
    expect(existsSync(path.join(dataDir, 'modules', `coffre-ancien-${day}`, 'state.json'))).toBe(
      true,
    );
    expect(note).toMatchObject({
      id: 'coffre',
      successor: 'fichiers',
      retiredAt: expect.any(String),
    });
    expect(note!.folders).toContain(kept);
    expect(note!.tables).toContain('coffre__items');

    // A second start: nothing more to do, no new backup.
    const again = await start(dataDir);
    await again.stop();
    expect(backups(dataDir)).toHaveLength(1);
    expect(existsSync(kept)).toBe(true);
  });

  it('un échec au milieu : la base revient identique, rien n’est renommé ; le démarrage suivant réussit', async () => {
    const dataDir = v051World();
    const file = path.join(dataDir, 'hub.db');
    // The base as a start leaves it when there is nothing to retire.
    const plain = await start(dataDir, { retiredModules: [] });
    await plain.stop();
    const before = dump(file);

    const steps: string[] = [];
    const failing = await start(dataDir, {
      retireStep: (_id, step) => {
        steps.push(step);
        if (step === 'core__settings') throw new Error('panne simulée');
      },
    });
    await failing.stop();
    expect(steps).toEqual([
      'virtual',
      'tables',
      'core__migrations',
      'core__module_state',
      'core__settings',
    ]);
    expect(dump(file)).toBe(before);
    expect(backups(dataDir)).toHaveLength(1);
    expect(existsSync(path.join(dataDir, 'coffre', 'Cours', 'Thermo', 'cours.txt'))).toBe(true);

    const fine = await start(dataDir);
    await fine.stop();
    const db = new Database(file, { readonly: true });
    expect(leftoverTables(db, 'coffre')).toEqual([]);
    db.close();
    expect(existsSync(path.join(dataDir, 'coffre'))).toBe(false);
  });

  it('le successeur lit une fois les anciennes tables (sa migration d’abord), voit les dossiers et seul lui peut les envoyer à la Corbeille', async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), 'toolbox-retired-'));
    const db = new Database(path.join(dataDir, 'hub.db'));
    db.exec(
      "CREATE TABLE old__things (id TEXT, name TEXT); INSERT INTO old__things VALUES ('1', 'gardé')",
    );
    db.close();
    mkdirSync(path.join(dataDir, 'old'));
    writeFileSync(path.join(dataDir, 'old', 'a.txt'), 'a');
    const trashed: string[] = [];
    let files: ModuleContext['files'] | null = null;
    let otherFiles: ModuleContext['files'] | null = null;
    const hub = await start(dataDir, {
      host: createNullHost({ trashItem: async (p) => void trashed.push(p) }),
      retiredModules: [{ id: 'old', since: '0.52.0', successor: 'succ', reason: 'test' }],
      modules: [
        fakeModule('succ', {
          backend: {
            migrations: [
              {
                version: 1,
                description: 'reprend',
                up: (m) => {
                  m.exec(`CREATE TABLE ${m.table('kept')} (id TEXT, name TEXT)`);
                  m.prepare(
                    `INSERT INTO ${m.table('kept')} SELECT id, name FROM old__things`,
                  ).run();
                },
              },
            ],
            register: (ctx) => void (files = ctx.files),
          },
        }),
        fakeModule('other', { backend: { register: (ctx) => void (otherFiles = ctx.files) } }),
      ],
    });
    const kept = path.join(dataDir, `old-ancien-${dayStamp()}`);
    expect(files!.legacyFolders()).toEqual([kept]);
    expect(otherFiles!.legacyFolders()).toEqual([]);
    await expect(otherFiles!.trash(kept)).rejects.toThrow();
    await expect(files!.trash(path.join(dataDir, 'hub.db'))).rejects.toThrow();
    await files!.trash(kept);
    expect(trashed).toEqual([kept]);
    await hub.stop();
    const after = new Database(path.join(dataDir, 'hub.db'), { readonly: true });
    expect(after.prepare('SELECT * FROM succ__kept').all()).toEqual([{ id: '1', name: 'gardé' }]);
    expect(leftoverTables(after, 'old')).toEqual([]);
    after.close();
  });

  it('le successeur dont la migration échoue : les anciennes données attendent', async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), 'toolbox-retired-'));
    const db = new Database(path.join(dataDir, 'hub.db'));
    db.exec("CREATE TABLE old__things (id TEXT); INSERT INTO old__things VALUES ('1')");
    db.close();
    const hub = await start(dataDir, {
      retiredModules: [{ id: 'old', since: '0.52.0', successor: 'succ', reason: 'test' }],
      modules: [
        fakeModule('succ', {
          backend: {
            migrations: [
              {
                version: 1,
                description: 'casse',
                up: () => {
                  throw new Error('panne');
                },
              },
            ],
          },
        }),
      ],
    });
    await hub.stop();
    const after = new Database(path.join(dataDir, 'hub.db'), { readonly: true });
    expect(leftoverTables(after, 'old')).toEqual(['old__things']);
    after.close();
  });
});

// v0.54.0 (ADR 0076): « Fichiers » abandoned by Thomas, retired by the same
// mechanism, with the real list (no successor). The base: its REAL v0.53.5
// schema (tests/fixtures/fichiers-v0.53.5-schema.sql, full-text index included).
describe('retrait de « Fichiers » (v0.54.0, ADR 0076)', () => {
  const SCHEMA = path.resolve(import.meta.dirname, 'fixtures/fichiers-v0.53.5-schema.sql');

  it('est dans la liste, sans successeur', () => {
    const entry = RETIRED_MODULES.find((r) => r.id === 'fichiers');
    expect(entry).toMatchObject({ since: '0.54.0' });
    expect(entry?.successor).toBeUndefined();
  });

  it('base v0.53.5 : sauvegarde, tables et lignes parties, dossiers renommés intacts, ancien Coffre et autres données intacts', async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), 'toolbox-retired-fichiers-'));
    const first = await start(dataDir, { modules: [fakeModule('todo')] });
    await first.stop();

    const file = path.join(dataDir, 'hub.db');
    const db = new Database(file);
    db.exec(readFileSync(SCHEMA, 'utf8'));
    const now = new Date().toISOString();
    const migration = db.prepare(
      "INSERT INTO core__migrations (scope, version, description, applied_at) VALUES ('fichiers', ?, 'x', ?)",
    );
    for (let v = 1; v <= 7; v++) migration.run(v, now);
    db.prepare(
      "INSERT INTO core__settings (scope, key, value, encrypted, updated_at) VALUES ('fichiers', 'actionsEnabled', 'true', 0, ?), ('todo', 'keep', '1', 0, ?)",
    ).run(now, now);
    db.prepare("INSERT INTO fichiers__text (entry_id, part, body) VALUES ('e1', '1', 'mot')").run();
    expect(leftoverTables(db, 'fichiers').length).toBeGreaterThan(15);
    db.close();
    // Its folders (and the Coffre's, renamed in v0.52.0): Thomas's files inside.
    mkdirSync(path.join(dataDir, 'fichiers'), { recursive: true });
    writeFileSync(path.join(dataDir, 'fichiers', 'note.txt'), 'garde-moi');
    mkdirSync(path.join(dataDir, 'modules', 'fichiers'), { recursive: true });
    writeFileSync(path.join(dataDir, 'modules', 'fichiers', 'state.json'), '{}');
    const coffre = path.join(dataDir, 'coffre-ancien-2026-11-20', 'Cours', 'cours.txt');
    mkdirSync(path.dirname(coffre), { recursive: true });
    writeFileSync(coffre, 'garde-moi aussi');

    const hub = await start(dataDir, { modules: [fakeModule('todo')] });
    await hub.stop();

    const after = new Database(file, { readonly: true });
    expect(leftoverTables(after, 'fichiers')).toEqual([]);
    expect(leftoverRows(after, 'fichiers')).toBe(0);
    expect(
      after.prepare("SELECT value FROM core__settings WHERE scope = 'todo' AND key = 'keep'").get(),
    ).toEqual({ value: '1' });
    const note = readNote(after, 'fichiers');
    after.close();
    expect(note).toMatchObject({ id: 'fichiers', successor: null, retiredAt: expect.any(String) });

    const saved = readdirSync(path.join(dataDir, 'backups')).filter((f) =>
      f.includes('avant-retrait-fichiers'),
    );
    expect(saved).toHaveLength(1);
    const backup = new Database(path.join(dataDir, 'backups', saved[0]!), { readonly: true });
    expect(leftoverTables(backup, 'fichiers').length).toBeGreaterThan(15);
    backup.close();

    const day = dayStamp();
    expect(existsSync(path.join(dataDir, 'fichiers'))).toBe(false);
    expect(readFileSync(path.join(dataDir, `fichiers-ancien-${day}`, 'note.txt'), 'utf8')).toBe(
      'garde-moi',
    );
    expect(existsSync(path.join(dataDir, 'modules', `fichiers-ancien-${day}`, 'state.json'))).toBe(
      true,
    );
    expect(readFileSync(coffre, 'utf8')).toBe('garde-moi aussi');
  });
});
