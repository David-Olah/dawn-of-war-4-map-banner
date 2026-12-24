CREATE TABLE rounds (
  id TEXT PRIMARY KEY,
  finished_at INTEGER NOT NULL,
  data TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX rounds_finished_at ON rounds (finished_at DESC, id DESC);
