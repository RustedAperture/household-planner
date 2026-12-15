CREATE TABLE `trip_bake` (
	`household_id` text NOT NULL,
	`id` text NOT NULL,
	`trip_id` text NOT NULL,
	`dinner_id` text NOT NULL,
	`baked_at` integer,
	`baked_by` text,
	`foods` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	`removed_at` integer,
	PRIMARY KEY(`household_id`, `id`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`trip_id`) REFERENCES `trip`(`household_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`dinner_id`) REFERENCES `dinner`(`household_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `trip_bake_trip` ON `trip_bake` (`household_id`,`trip_id`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_trip_item_need` (
	`household_id` text NOT NULL,
	`id` text NOT NULL,
	`trip_item_id` text NOT NULL,
	`planned_dinner_id` text NOT NULL,
	`food_key` text NOT NULL,
	`amount` real,
	`unit` text DEFAULT '' NOT NULL,
	PRIMARY KEY(`household_id`, `id`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`trip_item_id`) REFERENCES `trip_item`(`household_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_trip_item_need`("household_id", "id", "trip_item_id", "planned_dinner_id", "food_key", "amount", "unit") SELECT "household_id", "id", "trip_item_id", "planned_dinner_id", "food_key", "amount", "unit" FROM `trip_item_need`;--> statement-breakpoint
DROP TABLE `trip_item_need`;--> statement-breakpoint
ALTER TABLE `__new_trip_item_need` RENAME TO `trip_item_need`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `trip_item_need_once` ON `trip_item_need` (`household_id`,`trip_item_id`,`planned_dinner_id`,`food_key`);