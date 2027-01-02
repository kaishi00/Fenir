-- Where a bot's browser is, if it ever moved: 'here' or the session of an app. `epoch` counts the moves, so that an older copy is known for one.
-- `copy`: which of its copies is the newest, if there is one. Each is all that it held then, in sealed pieces.
CREATE TABLE browsers (bot TEXT PRIMARY KEY REFERENCES bots ON DELETE CASCADE, epoch INTEGER NOT NULL, holder TEXT NOT NULL, copy TEXT) STRICT;
CREATE TABLE browser_copies (bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE, copy TEXT NOT NULL, nr INTEGER NOT NULL, size INTEGER NOT NULL, piece TEXT NOT NULL, PRIMARY KEY (bot, copy, nr)) STRICT;
