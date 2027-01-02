-- `ended`: when the server was stopped on purpose after that start. NULL for the last one before this means that it broke down, or lost its power.
-- So `starts` of a message counts only those from now on: how often the server broke down in an answer since that brought something new.
ALTER TABLE starts ADD COLUMN ended INTEGER;
-- Nobody knows how those before this ended, so they count as stopped on purpose.
UPDATE starts SET ended = 0;
UPDATE messages SET starts = 0 WHERE starts > 0;
-- A task that was stopped for good after two of them goes on now.
UPDATE tasks SET state = 'queued', why = NULL, held = 0 WHERE state = 'waiting' AND why = 'stopped-twice';
