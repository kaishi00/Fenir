-- How large sound or a video can be at first is no longer 500 MB: nothing stops a file but the disk, until the owner says
-- otherwise. That number was saved also where the owner never chose it. In the setting, null is "no limit".
UPDATE settings SET value = 'null' WHERE name = 'largest' AND value = '500000000';
