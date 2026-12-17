-- The migrator runs this in one transaction with foreign keys on, where PRAGMA foreign_keys does nothing.
-- So only child tables are rebuilt, and sauce and baking rows are deleted once nothing points at them.
CREATE TABLE `recipe` (
	`household_id` text NOT NULL,
	`id` text NOT NULL,
	`name` text NOT NULL,
	`servings` real DEFAULT 2 NOT NULL,
	`source` text DEFAULT '' NOT NULL,
	`source_url` text DEFAULT '' NOT NULL,
	`is_own` integer DEFAULT false NOT NULL,
	`recipe` text NOT NULL,
	`original` text,
	`note` text DEFAULT '' NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	`photo_id` text,
	`created_at` integer NOT NULL,
	`removed_at` integer,
	PRIMARY KEY(`household_id`, `id`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`photo_id`) REFERENCES `photo`(`household_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `dinner` ADD `recipes` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `planned_dinner` ADD `recipes` text;--> statement-breakpoint
ALTER TABLE `planned_dinner` ADD `day_changes` text;--> statement-breakpoint
ALTER TABLE `planned_dinner` ADD `ratings` text;--> statement-breakpoint
ALTER TABLE `pantry_item` ADD `recipe_id` text;--> statement-breakpoint
ALTER TABLE `database_info` ADD `recipes_moved_at` integer;--> statement-breakpoint
-- A sauce made enough for `makes` dinners at the servings most of its dinners have, so its batch still covers as many.
CREATE TEMP TABLE `recipe_move_servings` AS
WITH `uses` AS (
	SELECT s.household_id, s.id AS sauce_id, d.servings, count(DISTINCT d.id) AS dinners
	FROM `dinner` s
	JOIN `dinner` d ON d.household_id = s.household_id AND d.removed_at IS NULL
	JOIN json_each(d.sauce_ids) j ON j.value = s.id
	WHERE s.type = 'Sauce'
	GROUP BY s.household_id, s.id, d.servings
)
SELECT s.household_id, s.id AS sauce_id, coalesce((
	SELECT u.servings FROM `uses` u
	WHERE u.household_id = s.household_id AND u.sauce_id = s.id
	ORDER BY u.dinners DESC, u.servings ASC
	LIMIT 1
), 2) AS servings
FROM `dinner` s
WHERE s.type = 'Sauce';
--> statement-breakpoint
INSERT INTO `recipe` (household_id, id, name, servings, source, source_url, is_own, recipe, original, note, tags, photo_id, created_at, removed_at)
SELECT d.household_id, d.id, d.name,
	CASE WHEN d.type = 'Sauce' THEN d.makes * m.servings ELSE d.servings END,
	d.source, d.source_url, d.is_own, d.recipe,
	CASE WHEN d.type = 'Sauce' AND d.original IS NOT NULL THEN json_set(d.original, '$.servings', d.makes * m.servings) ELSE d.original END,
	CASE WHEN d.type IN ('Sauce', 'Baking') THEN d.note ELSE '' END,
	CASE d.type WHEN 'Sauce' THEN '["Sauce"]' WHEN 'Baking' THEN '["Baking"]' ELSE '[]' END,
	d.photo_id, d.created_at, d.removed_at
FROM `dinner` d
LEFT JOIN `recipe_move_servings` m ON m.household_id = d.household_id AND m.sauce_id = d.id
WHERE d.type <> 'Easy';
--> statement-breakpoint
-- One row per entry of each new recipe list, for dinners and for days with their own sauces. Main sorts first.
CREATE TEMP TABLE `recipe_move_entries` AS
WITH `holders` AS (
	SELECT 'dinner' AS holder, household_id, id AS holder_id, CASE WHEN type <> 'Easy' THEN id END AS main_id, sauce_ids
	FROM `dinner`
	WHERE type NOT IN ('Sauce', 'Baking')
	UNION ALL
	SELECT 'day', p.household_id, p.id, CASE WHEN d.type <> 'Easy' THEN d.id END, p.sauce_ids
	FROM `planned_dinner` p
	LEFT JOIN `dinner` d ON d.household_id = p.household_id AND d.id = p.dinner_id
	WHERE p.sauce_ids IS NOT NULL
),
`sauces` AS (
	SELECT h.holder, h.household_id, h.holder_id, CAST(j.key AS INTEGER) AS position, s.id AS recipe_id, s.name
	FROM `holders` h
	JOIN json_each(h.sauce_ids) j
	JOIN `dinner` s ON s.household_id = h.household_id AND s.id = j.value AND s.type = 'Sauce'
)
SELECT holder, household_id, holder_id, -1 AS position, main_id AS recipe_id, 'Main' AS label
FROM `holders`
WHERE main_id IS NOT NULL
UNION ALL
SELECT holder, household_id, holder_id, position, recipe_id,
	CASE WHEN count(*) OVER (PARTITION BY holder, household_id, holder_id) >= 2 THEN name ELSE 'Sauce' END
FROM `sauces`;
--> statement-breakpoint
UPDATE `dinner` SET recipes = (
	SELECT json_group_array(json_object('recipeId', e.recipe_id, 'label', e.label) ORDER BY e.position)
	FROM `recipe_move_entries` e
	WHERE e.holder = 'dinner' AND e.household_id = dinner.household_id AND e.holder_id = dinner.id
);
--> statement-breakpoint
UPDATE `planned_dinner` SET recipes = (
	SELECT json_group_array(json_object('recipeId', e.recipe_id, 'label', e.label) ORDER BY e.position)
	FROM `recipe_move_entries` e
	WHERE e.holder = 'day' AND e.household_id = planned_dinner.household_id AND e.holder_id = planned_dinner.id
)
WHERE sauce_ids IS NOT NULL;
--> statement-breakpoint
UPDATE `planned_dinner` SET day_changes = json_object(dinner_id, json(day_change))
WHERE day_change IS NOT NULL AND dinner_id IS NOT NULL;
--> statement-breakpoint
UPDATE `planned_dinner` SET ratings = json_object(dinner_id, rating), rating = NULL
WHERE rating IS NOT NULL AND EXISTS (
	SELECT 1 FROM `dinner` d
	WHERE d.household_id = planned_dinner.household_id AND d.id = planned_dinner.dinner_id AND d.type <> 'Easy'
);
--> statement-breakpoint
CREATE TABLE `recipe_batch` (
	`household_id` text NOT NULL,
	`id` text NOT NULL,
	`recipe_id` text NOT NULL,
	`foods` text NOT NULL,
	`servings` real NOT NULL,
	`made_at` integer NOT NULL,
	`made_by` text NOT NULL,
	`removed_at` integer,
	PRIMARY KEY(`household_id`, `id`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`recipe_id`) REFERENCES `recipe`(`household_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `recipe_batch` (household_id, id, recipe_id, foods, servings, made_at, made_by, removed_at)
SELECT b.household_id, b.id, b.sauce_id, b.foods,
	b.makes * (SELECT m.servings FROM `recipe_move_servings` m WHERE m.household_id = b.household_id AND m.sauce_id = b.sauce_id),
	b.made_at, b.made_by, b.removed_at
FROM `sauce_batch` b;
--> statement-breakpoint
DROP TABLE `sauce_batch`;--> statement-breakpoint
CREATE TABLE `__new_trip_bake` (
	`household_id` text NOT NULL,
	`id` text NOT NULL,
	`trip_id` text NOT NULL,
	`recipe_id` text NOT NULL,
	`baked_at` integer,
	`baked_by` text,
	`foods` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	`removed_at` integer,
	PRIMARY KEY(`household_id`, `id`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`trip_id`) REFERENCES `trip`(`household_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`recipe_id`) REFERENCES `recipe`(`household_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_trip_bake`("household_id", "id", "trip_id", "recipe_id", "baked_at", "baked_by", "foods", "created_at", "removed_at") SELECT "household_id", "id", "trip_id", "dinner_id", "baked_at", "baked_by", "foods", "created_at", "removed_at" FROM `trip_bake`;--> statement-breakpoint
DROP TABLE `trip_bake`;--> statement-breakpoint
ALTER TABLE `__new_trip_bake` RENAME TO `trip_bake`;--> statement-breakpoint
CREATE INDEX `trip_bake_trip` ON `trip_bake` (`household_id`,`trip_id`);--> statement-breakpoint
-- A sauce's batch at home is the item its "made" movement went to: from a batch, or a fresh sauce that made several dinners.
CREATE TEMP TABLE `recipe_move_batch_items` AS
SELECT i.household_id, i.id AS item_id, s.sauce_id, s.servings
FROM `pantry_item` i
JOIN `recipe_move_servings` s ON s.household_id = i.household_id AND s.sauce_id = (
	SELECT b.recipe_id
	FROM `pantry_movement` m
	JOIN `recipe_batch` b ON b.household_id = m.household_id AND m.id = 'batch:' || b.id || ':made'
	WHERE m.household_id = i.household_id AND m.pantry_item_id = i.id
	UNION ALL
	SELECT d.id
	FROM `pantry_movement` m
	JOIN `dinner` d ON d.household_id = m.household_id AND d.type = 'Sauce'
	WHERE m.household_id = i.household_id AND m.pantry_item_id = i.id
		AND m.id LIKE 'cook:%' AND substr(m.id, -length(':made:' || d.id)) = ':made:' || d.id
	LIMIT 1
);
--> statement-breakpoint
UPDATE `pantry_item` SET
	recipe_id = (SELECT t.sauce_id FROM `recipe_move_batch_items` t WHERE t.household_id = pantry_item.household_id AND t.item_id = pantry_item.id),
	dinners_left = dinners_left * (SELECT t.servings FROM `recipe_move_batch_items` t WHERE t.household_id = pantry_item.household_id AND t.item_id = pantry_item.id)
WHERE EXISTS (SELECT 1 FROM `recipe_move_batch_items` t WHERE t.household_id = pantry_item.household_id AND t.item_id = pantry_item.id);
--> statement-breakpoint
UPDATE `pantry_movement` SET
	amount = amount * (SELECT t.servings FROM `recipe_move_batch_items` t WHERE t.household_id = pantry_movement.household_id AND t.item_id = pantry_movement.pantry_item_id)
WHERE EXISTS (SELECT 1 FROM `recipe_move_batch_items` t WHERE t.household_id = pantry_movement.household_id AND t.item_id = pantry_movement.pantry_item_id);
--> statement-breakpoint
DELETE FROM `dinner` WHERE type IN ('Sauce', 'Baking');--> statement-breakpoint
ALTER TABLE `dinner` DROP COLUMN `makes`;--> statement-breakpoint
ALTER TABLE `dinner` DROP COLUMN `sauce_ids`;--> statement-breakpoint
ALTER TABLE `dinner` DROP COLUMN `source`;--> statement-breakpoint
ALTER TABLE `dinner` DROP COLUMN `source_url`;--> statement-breakpoint
ALTER TABLE `dinner` DROP COLUMN `is_own`;--> statement-breakpoint
ALTER TABLE `dinner` DROP COLUMN `recipe`;--> statement-breakpoint
ALTER TABLE `dinner` DROP COLUMN `original`;--> statement-breakpoint
ALTER TABLE `planned_dinner` DROP COLUMN `day_change`;--> statement-breakpoint
ALTER TABLE `planned_dinner` DROP COLUMN `sauce_ids`;--> statement-breakpoint
UPDATE `database_info` SET recipes_moved_at = CAST(unixepoch('subsec') * 1000 AS INTEGER);--> statement-breakpoint
DROP TABLE `recipe_move_servings`;--> statement-breakpoint
DROP TABLE `recipe_move_entries`;--> statement-breakpoint
DROP TABLE `recipe_move_batch_items`;
