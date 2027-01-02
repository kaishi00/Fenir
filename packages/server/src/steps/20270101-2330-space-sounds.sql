-- The sound of a recording as models that hear get it: a small copy beside it, `<disk>.mp3`. Only of one that is short enough to go along with its message.
-- Without `seconds` it is still to be made, also after a start.
CREATE TABLE sounds (file TEXT PRIMARY KEY REFERENCES files ON DELETE CASCADE, seconds REAL, size INTEGER) STRICT;
