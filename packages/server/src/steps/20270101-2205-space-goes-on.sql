-- `starts`: how often the server started again in an answer since that brought something new. `began` is there from its beginning now, so that it can go on after any stop.
ALTER TABLE messages ADD COLUMN starts INTEGER NOT NULL DEFAULT 0;
