CREATE TABLE `sauce_batch` (
	`household_id` text NOT NULL,
	`id` text NOT NULL,
	`sauce_id` text NOT NULL,
	`foods` text NOT NULL,
	`makes` integer NOT NULL,
	`made_at` integer NOT NULL,
	`made_by` text NOT NULL,
	`removed_at` integer,
	PRIMARY KEY(`household_id`, `id`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`sauce_id`) REFERENCES `dinner`(`household_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `dinner` ADD `makes` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `dinner` ADD `sauce_ids` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `planned_dinner` ADD `sauce_ids` text;--> statement-breakpoint
ALTER TABLE `planned_dinner` ADD `plan_note` text DEFAULT '' NOT NULL;