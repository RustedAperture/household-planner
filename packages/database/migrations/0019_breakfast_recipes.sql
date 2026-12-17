ALTER TABLE `database_info` ADD `breakfasts_moved_at` integer;--> statement-breakpoint
ALTER TABLE `usual` ADD `recipes` text;--> statement-breakpoint
-- One row per new breakfast: each kind, or the breakfast itself when it has none. The first keeps the item's id.
-- SQLite has no uuid function, so ids here are version 4 uuids built from random bytes.
CREATE TEMP TABLE `breakfast_move` AS
SELECT u.household_id, u.id AS usual_id, CAST(k.key AS INTEGER) AS position,
	json_extract(k.value, '$.name') AS name, json_extract(k.value, '$.foods') AS foods,
	CASE WHEN k.key = 0 THEN u.id ELSE lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + abs(random()) % 4, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))) END AS breakfast_id,
	lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + abs(random()) % 4, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))) AS recipe_id
FROM `usual` u
JOIN json_each(u.kinds) k
WHERE u.area = 'Breakfast'
UNION ALL
SELECT household_id, id, 0, name, json_array(name), id,
	lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + abs(random()) % 4, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))
FROM `usual`
WHERE area = 'Breakfast' AND json_array_length(kinds) = 0;
--> statement-breakpoint
INSERT INTO `recipe` (household_id, id, name, servings, source, source_url, is_own, recipe, original, note, tags, photo_id, created_at, removed_at)
SELECT m.household_id, m.recipe_id, m.name, 2, '', '', false,
	json_object(
		'ingredients', json((
			SELECT json_group_array(json_object('id', lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + abs(random()) % 4, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))), 'food', f.value, 'amount', NULL, 'unit', '') ORDER BY f.key)
			FROM json_each(m.foods) f
		)),
		'steps', json_array()
	),
	NULL, '', '["Breakfast"]', NULL, CAST(unixepoch('subsec') * 1000 AS INTEGER), u.removed_at
FROM `breakfast_move` m
JOIN `usual` u ON u.household_id = m.household_id AND u.id = m.usual_id;
--> statement-breakpoint
UPDATE `usual` SET
	name = (SELECT m.name FROM `breakfast_move` m WHERE m.household_id = usual.household_id AND m.usual_id = usual.id AND m.position = 0),
	recipes = (
		SELECT json_array(json_object('recipeId', m.recipe_id, 'label', 'Main'))
		FROM `breakfast_move` m
		WHERE m.household_id = usual.household_id AND m.usual_id = usual.id AND m.position = 0
	),
	kinds = '[]'
WHERE area = 'Breakfast';
--> statement-breakpoint
-- After the update above, so these rows are not matched by it. A removed breakfast's kinds stay removed with it.
INSERT INTO `usual` (household_id, id, area, name, food_key, kinds, recipes, photo_id, removed_at)
SELECT m.household_id, m.breakfast_id, u.area, m.name, u.food_key, '[]',
	json_array(json_object('recipeId', m.recipe_id, 'label', 'Main')), NULL, u.removed_at
FROM `breakfast_move` m
JOIN `usual` u ON u.household_id = m.household_id AND u.id = m.usual_id
WHERE m.position > 0;
--> statement-breakpoint
DROP TABLE `breakfast_move`;--> statement-breakpoint
UPDATE `database_info` SET breakfasts_moved_at = CAST(unixepoch('subsec') * 1000 AS INTEGER);
