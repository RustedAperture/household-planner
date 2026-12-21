ALTER TABLE `database_info` ADD `recipe_planning_moved_at` integer;--> statement-breakpoint
ALTER TABLE `planned_dinner` ADD `main_recipe_id` text;--> statement-breakpoint
ALTER TABLE `recipe` ADD `category` text;--> statement-breakpoint
ALTER TABLE `recipe` ADD `preferred_item_id` text;