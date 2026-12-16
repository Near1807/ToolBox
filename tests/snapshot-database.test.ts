// The database's consistent copy (SQLite's own backup), used by the core's
// automatic backups and by the export.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { snapshotDatabase } from '../backend/core/backups';

describe('snapshotDatabase', () => {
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
