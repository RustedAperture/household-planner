ALTER TABLE `pantry_item` ADD `use_soon_since` integer;--> statement-breakpoint
UPDATE `trip_item` SET `department` = CASE `department` WHEN 'Meat' THEN 'Meat & Fish' WHEN 'Dairy' THEN 'Dairy & Eggs' ELSE 'Groceries' END WHERE `department` IN ('Meat', 'Dairy', 'Pantry');
