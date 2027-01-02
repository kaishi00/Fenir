-- Bots follow up by themselves from the start, whatever else they notice. One that was turned off stays so.
UPDATE bots SET follows = 1 WHERE follows IS NULL;
