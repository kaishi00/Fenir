-- Commands run as long as they need.
-- `began`: when its computer first said that it runs. Null for one from before this.
-- `late`: when the person was told that it takes long.
ALTER TABLE commands ADD COLUMN began INTEGER;
ALTER TABLE commands ADD COLUMN late INTEGER;
