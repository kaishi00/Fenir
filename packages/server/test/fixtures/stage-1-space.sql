-- A space.db as stage 1 made it (cc034b9). Never change it: folders like this exist.
CREATE TABLE IF NOT EXISTS commands (
  id TEXT PRIMARY KEY, runner TEXT NOT NULL, person TEXT NOT NULL, created INTEGER NOT NULL,
  command TEXT NOT NULL,                      -- the whole Command, as JSON
  state TEXT NOT NULL DEFAULT 'queued', stop INTEGER NOT NULL DEFAULT 0,
  outcome TEXT, output TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS commands_open ON commands (runner) WHERE state <> 'settled';
CREATE TABLE IF NOT EXISTS sign_ins (provider TEXT PRIMARY KEY, sealed TEXT NOT NULL) STRICT;
