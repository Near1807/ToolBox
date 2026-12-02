// v0.52.0 (ADR 0069): the tables of « Fichiers ». PC only: the paths are those
// of THIS PC, never synchronised (UUID and dates kept all the same, §6 bis).
import type { Migration, MigrationDatabase } from '@hub/sdk/core';
import { SYNC_COLUMNS } from '@hub/sdk/core';

/**
 * The disks the retired Coffre knew (« ToolBox-Coffre » on an external disk):
 * read ONCE from its table before the core removes it (ADR 0069, the only
 * reading of another module's table, documented), to propose renaming that
 * folder when such a disk is plugged in. Never anything written on a disk
 * from here.
 */
function keepLegacyDisks(db: MigrationDatabase): void {
  const exists = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'coffre__disks'")
    .get();
  if (!exists) return;
  db.prepare(
    `INSERT INTO ${db.table('legacy_disks')} (id, name, rel_root, last_root)
     SELECT id, name, rel_root, last_root FROM coffre__disks WHERE deleted_at IS NULL`,
  ).run();
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    description:
      'v0.52.0 : dossiers scannés (Réglages › Fichiers) et anciens disques du Coffre à proposer de renommer (ADR 0069)',
    up: (db) => {
      db.exec(`
        CREATE TABLE ${db.table('roots')} (
          ${SYNC_COLUMNS},
          path TEXT NOT NULL,
          position INTEGER NOT NULL,
          source TEXT NOT NULL DEFAULT 'chosen'
        );
        CREATE TABLE ${db.table('legacy_disks')} (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          rel_root TEXT NOT NULL,
          last_root TEXT,
          renamed_to TEXT,
          renamed_at TEXT
        );
      `);
      keepLegacyDisks(db);
    },
  },
];
