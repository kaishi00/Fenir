-- `ended`: when the server was stopped on purpose after that start. NULL for the last one before this means that it broke down, or lost its power.
-- So `starts` of a message counts only those from now on: how often the server broke down in an answer since that brought something new.
ALTER TABLE starts ADD COLUMN ended INTEGER;
