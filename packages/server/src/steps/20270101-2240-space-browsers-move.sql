-- Where a bot's browser is, if it ever moved: 'here' or the session of an app. `epoch` counts the moves, so that an older copy is known for one.
-- `state`: what it held when it was last seen, sealed.
CREATE TABLE browsers (bot TEXT PRIMARY KEY REFERENCES bots ON DELETE CASCADE, epoch INTEGER NOT NULL, holder TEXT NOT NULL, state TEXT) STRICT;
