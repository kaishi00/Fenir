// The tables of every database, as steps. Each runs once per database, in order,
// inside a transaction, and the table `steps` says which have run. A step that
// was merged never changes: a new one goes at the end.
export type Step = { name: string; sql: string }

/** server.db */
export const houseSteps: Step[] = [
  { name: "stage-1", sql: `
CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS spaces (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS people (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, space TEXT NOT NULL REFERENCES spaces) STRICT;
CREATE TABLE IF NOT EXISTS members (space TEXT NOT NULL REFERENCES spaces, person TEXT NOT NULL REFERENCES people, PRIMARY KEY (space, person)) STRICT;
CREATE TABLE IF NOT EXISTS keys (fingerprint TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people) STRICT;
CREATE TABLE IF NOT EXISTS codes (fingerprint TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people, expires INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE IF NOT EXISTS runners (
  id TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people, name TEXT NOT NULL, platform TEXT NOT NULL,
  fingerprint TEXT UNIQUE,                    -- none once it is removed
  record TEXT, changes INTEGER,               -- its record as last seen
  seen INTEGER, closed INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS offers (runner TEXT NOT NULL REFERENCES runners, space TEXT NOT NULL REFERENCES spaces, PRIMARY KEY (runner, space)) STRICT;
` },
  // A person without a password can't sign in: the set-up code or reset-password gives them one.
  { name: "sign-in", sql: `
ALTER TABLE people ADD COLUMN password TEXT;
DROP TABLE keys;
CREATE TABLE sessions (
  id TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people, fingerprint TEXT NOT NULL UNIQUE,
  device TEXT NOT NULL, created INTEGER NOT NULL, seen INTEGER NOT NULL
) STRICT;
CREATE TABLE invites (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL, expires INTEGER NOT NULL) STRICT;
CREATE TABLE resets (person TEXT PRIMARY KEY REFERENCES people, fingerprint TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL) STRICT;
` },
]

/** Each space.db */
export const spaceSteps: Step[] = [
  { name: "stage-1", sql: `
CREATE TABLE IF NOT EXISTS commands (
  id TEXT PRIMARY KEY, runner TEXT NOT NULL, person TEXT NOT NULL, created INTEGER NOT NULL,
  command TEXT NOT NULL,                      -- the whole Command, as JSON
  state TEXT NOT NULL DEFAULT 'queued', stop INTEGER NOT NULL DEFAULT 0,
  outcome TEXT, output TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS commands_open ON commands (runner) WHERE state <> 'settled';
CREATE TABLE IF NOT EXISTS sign_ins (provider TEXT PRIMARY KEY, sealed TEXT NOT NULL) STRICT;
` },
]
