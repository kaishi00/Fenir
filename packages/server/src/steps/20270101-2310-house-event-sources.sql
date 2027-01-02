-- Where events come from. `address` and `sealed`, the secret that they are signed with, are sealed. `fingerprint`: finds the address that something was sent to.
CREATE TABLE event_sources (
  id TEXT NOT NULL, person TEXT NOT NULL REFERENCES people, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('github', 'other')), signed INTEGER NOT NULL,
  sealed TEXT NOT NULL, address TEXT NOT NULL, fingerprint TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, PRIMARY KEY (person, id)
) STRICT;
