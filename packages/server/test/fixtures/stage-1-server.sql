-- server.db as stage 1 made it (cc034b9). Never change it: folders like this exist.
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
