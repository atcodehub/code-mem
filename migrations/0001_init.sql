-- code-mem D1 schema

CREATE TABLE IF NOT EXISTS memories (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  project     TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'task',
  title       TEXT NOT NULL,
  content     TEXT NOT NULL,
  files       TEXT,               -- JSON array of file paths
  status      TEXT,               -- done | in_progress | blocked
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_memories_project ON memories(project, id DESC);

-- Full-text search index kept in sync by triggers
CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
  title, content, files,
  content='memories', content_rowid='id'
);

CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
  INSERT INTO memories_fts(rowid, title, content, files)
  VALUES (new.id, new.title, new.content, new.files);
END;

CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, title, content, files)
  VALUES ('delete', old.id, old.title, old.content, old.files);
END;

CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, title, content, files)
  VALUES ('delete', old.id, old.title, old.content, old.files);
  INSERT INTO memories_fts(rowid, title, content, files)
  VALUES (new.id, new.title, new.content, new.files);
END;
