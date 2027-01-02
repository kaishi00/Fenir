-- What a bot's tools gave it, to be found by words again. `result_words` has a text of its own, as `message_words` does: what a model may read of it, in
-- pieces. `result_places`: whose each piece is. Only memory/ puts them there and takes them out, a little at a time, from what waits in `results_to_index`
-- and `results_to_unindex`. What its memory gave isn't in there, since that is found by itself, and neither is what happened in tasks.
CREATE TABLE result_places (nr INTEGER PRIMARY KEY, message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, part INTEGER NOT NULL) STRICT;
CREATE INDEX result_places_of ON result_places (message, part);
CREATE VIRTUAL TABLE result_words USING fts5(text, tokenize='porter unicode61 remove_diacritics 2');
INSERT INTO result_words (result_words, rank) VALUES ('secure-delete', 1);
CREATE TABLE results_to_index (nr INTEGER PRIMARY KEY, message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, part INTEGER NOT NULL, UNIQUE (message, part)) STRICT;
CREATE TABLE results_to_unindex (nr INTEGER PRIMARY KEY) STRICT;
CREATE TRIGGER result_out AFTER DELETE ON result_places BEGIN INSERT INTO results_to_unindex (nr) VALUES (OLD.nr); END;
CREATE VIEW results_found (message, part) AS SELECT p.message, p.nr FROM parts p JOIN messages m ON m.id = p.message JOIN chats c ON c.id = m.chat
  WHERE p.call IS NOT NULL AND p.result IS NOT NULL AND p.name NOT IN ('search_memory', 'remember', 'suggest_change') AND c.kind <> 'task';
INSERT INTO results_to_index (message, part) SELECT f.message, f.part FROM results_found f JOIN messages m ON m.id = f.message ORDER BY m.created, f.part;
CREATE TRIGGER result_came AFTER INSERT ON parts WHEN NEW.result IS NOT NULL BEGIN
  INSERT INTO results_to_index (message, part) SELECT message, part FROM results_found WHERE message = NEW.message AND part = NEW.nr;
END;
CREATE TRIGGER result_changed AFTER UPDATE OF input, result ON parts WHEN OLD.input IS NOT NEW.input OR OLD.result IS NOT NEW.result BEGIN
  DELETE FROM result_places WHERE message = OLD.message AND part = OLD.nr;
  DELETE FROM results_to_index WHERE message = OLD.message AND part = OLD.nr;
  INSERT INTO results_to_index (message, part) SELECT message, part FROM results_found WHERE message = NEW.message AND part = NEW.nr;
END;
CREATE TRIGGER result_gone AFTER DELETE ON parts BEGIN
  DELETE FROM result_places WHERE message = OLD.message AND part = OLD.nr;
  DELETE FROM results_to_index WHERE message = OLD.message AND part = OLD.nr;
END;
