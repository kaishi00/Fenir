-- Commands run as long as they need.
-- `began`: since when it runs, as its computer says. For one that ran already, when it was asked for.
-- `late`: when the person was told that it takes long.
ALTER TABLE commands ADD COLUMN began INTEGER;
ALTER TABLE commands ADD COLUMN late INTEGER;
UPDATE commands SET began = created WHERE state = 'running';
