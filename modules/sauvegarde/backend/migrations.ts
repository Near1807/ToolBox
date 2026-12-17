// v0.54.0 (ADR 0076): the data of « Sauvegarde », PC only (paths of this PC,
// never synchronised). UUIDs, dates, soft deletion: an element removed from
// the list keeps its row (its folder name on each disk stays reserved, so two
// different folders never share one), nothing is ever erased.
import type { Migration } from '@hub/sdk/core';

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    description: 'list, disks, folder names on each disk, copies made',
    up: `
      CREATE TABLE sauvegarde__items (
        id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
        path TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('file', 'folder'))
      );
      CREATE TABLE sauvegarde__disks (
        id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
        name TEXT NOT NULL,
        last_root TEXT
      );
      CREATE TABLE sauvegarde__targets (
        item_id TEXT NOT NULL,
        disk_id TEXT NOT NULL,
        slot TEXT NOT NULL,
        slot_key TEXT NOT NULL,
        last_backup_at TEXT,
        PRIMARY KEY (item_id, disk_id)
      );
      CREATE UNIQUE INDEX sauvegarde__targets_slot ON sauvegarde__targets (disk_id, slot_key);
      CREATE TABLE sauvegarde__copies (
        disk_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        rel TEXT NOT NULL,
        size INTEGER NOT NULL,
        mtime_ms INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        copied_at TEXT NOT NULL,
        PRIMARY KEY (disk_id, item_id, rel)
      );
    `,
  },
];
