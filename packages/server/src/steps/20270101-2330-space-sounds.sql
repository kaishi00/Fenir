-- The sound of a recording as models that hear get it: a small copy beside it, `<disk>.mp3`. Only of one that is short enough to go along with its message.
CREATE TABLE sounds (file TEXT PRIMARY KEY REFERENCES files ON DELETE CASCADE, seconds REAL NOT NULL, size INTEGER NOT NULL) STRICT;
