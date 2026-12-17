-- Schema of the retired module « Fichiers » at v0.53.5 (migrations [{"version":1},{"version":2},{"version":3},{"version":4},{"version":5},{"version":6},{"version":7}]), for the retirement test.
CREATE TABLE fichiers__roots (
          id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
          path TEXT NOT NULL,
          position INTEGER NOT NULL,
          source TEXT NOT NULL DEFAULT 'chosen'
        , read_content INTEGER NOT NULL DEFAULT 0);
CREATE TABLE fichiers__legacy_disks (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          rel_root TEXT NOT NULL,
          last_root TEXT,
          renamed_to TEXT,
          renamed_at TEXT
        );
CREATE TABLE fichiers__entries (
        id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
        root_id TEXT NOT NULL,
        rel TEXT NOT NULL,
        parent_rel TEXT,
        name TEXT NOT NULL,
        ext TEXT NOT NULL DEFAULT '',
        is_dir INTEGER NOT NULL,
        size INTEGER NOT NULL DEFAULT 0,
        mtime_ms INTEGER,
        attrs INTEGER,
        readonly INTEGER NOT NULL DEFAULT 0,
        online_only INTEGER NOT NULL DEFAULT 0,
        link INTEGER NOT NULL DEFAULT 0,
        file_id TEXT,
        volume TEXT,
        project TEXT,
        in_project INTEGER NOT NULL DEFAULT 0,
        set_aside INTEGER NOT NULL DEFAULT 0,
        listed_scan TEXT
      , name_key TEXT NOT NULL DEFAULT '');
CREATE UNIQUE INDEX fichiers__entries_path ON fichiers__entries (root_id, rel);
CREATE INDEX fichiers__entries_parent ON fichiers__entries (root_id, parent_rel);
CREATE INDEX fichiers__entries_identity ON fichiers__entries (root_id, volume, file_id);
CREATE TABLE fichiers__problems (
        id TEXT PRIMARY KEY,
        root_id TEXT NOT NULL,
        rel TEXT NOT NULL,
        parent_rel TEXT,
        kind TEXT NOT NULL,
        reason TEXT NOT NULL,
        at TEXT NOT NULL
      );
CREATE INDEX fichiers__problems_root ON fichiers__problems (root_id, parent_rel);
CREATE TABLE fichiers__scans (
        root_id TEXT PRIMARY KEY,
        last_scan_at TEXT,
        last_full_at TEXT,
        last_scan_id TEXT,
        missing INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        updated_at TEXT NOT NULL
      );
CREATE TABLE fichiers__hidden (
        id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
        root_id TEXT NOT NULL,
        rel TEXT NOT NULL
      );
CREATE VIRTUAL TABLE fichiers__text USING fts5(
          entry_id UNINDEXED,
          part UNINDEXED,
          body,
          tokenize = 'unicode61 remove_diacritics 2'
        );
CREATE TABLE fichiers__labels (
        id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
        entry_id TEXT NOT NULL,
        family TEXT NOT NULL,
        value TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT 'set'
      );
CREATE INDEX fichiers__labels_entry ON fichiers__labels (entry_id);
CREATE INDEX fichiers__labels_value ON fichiers__labels (family, value);
CREATE TABLE fichiers__anchors (
        id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
        entry_id TEXT NOT NULL,
        root_id TEXT NOT NULL,
        rel TEXT NOT NULL,
        name TEXT NOT NULL,
        is_dir INTEGER NOT NULL,
        size INTEGER NOT NULL DEFAULT 0,
        mtime_ms INTEGER,
        file_id TEXT,
        volume TEXT,
        online_only INTEGER NOT NULL DEFAULT 0,
        fingerprint TEXT,
        fp_size INTEGER,
        fp_mtime INTEGER,
        fp_state TEXT,
        state TEXT NOT NULL DEFAULT 'ok',
        seen_at TEXT NOT NULL,
        lost_at TEXT,
        candidates TEXT
      );
CREATE UNIQUE INDEX fichiers__anchors_entry ON fichiers__anchors (entry_id);
CREATE TABLE fichiers__attach_log (
        id TEXT PRIMARY KEY,
        at TEXT NOT NULL,
        anchor_id TEXT NOT NULL,
        from_entry TEXT NOT NULL,
        to_entry TEXT NOT NULL,
        old_path TEXT NOT NULL,
        new_path TEXT NOT NULL,
        how TEXT NOT NULL
      );
CREATE INDEX fichiers__attach_log_to ON fichiers__attach_log (to_entry);
CREATE TABLE fichiers__marks (
        id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
        entry_id TEXT NOT NULL,
        kind TEXT NOT NULL
      );
CREATE INDEX fichiers__marks_entry ON fichiers__marks (entry_id);
CREATE TABLE fichiers__actions (
        id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
        group_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        entry_id TEXT NOT NULL,
        is_dir INTEGER NOT NULL,
        name TEXT NOT NULL,
        from_root TEXT,
        from_rel TEXT,
        to_root TEXT,
        to_rel TEXT,
        file_id TEXT,
        volume TEXT,
        size INTEGER,
        mtime_ms INTEGER,
        gone_at TEXT,
        state TEXT NOT NULL,
        reason TEXT,
        undone_at TEXT
      );
CREATE INDEX fichiers__actions_group ON fichiers__actions (group_id);
CREATE INDEX fichiers__actions_created ON fichiers__actions (created_at);
CREATE TABLE fichiers__downloads (
        path TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        size INTEGER NOT NULL,
        mtime_ms INTEGER NOT NULL,
        status TEXT NOT NULL,
        stable_since INTEGER NOT NULL,
        sha256 TEXT,
        changed_at TEXT NOT NULL
      );
CREATE TABLE fichiers__rules (
        id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
        kind TEXT NOT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        hits INTEGER NOT NULL DEFAULT 0,
        misses INTEGER NOT NULL DEFAULT 0
      );
CREATE UNIQUE INDEX fichiers__rules_key ON fichiers__rules (kind, key, value);
CREATE TABLE fichiers__favorites (
        id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
        entry_id TEXT NOT NULL,
        position REAL NOT NULL
      );
CREATE INDEX fichiers__favorites_entry ON fichiers__favorites (entry_id);
