CREATE TABLE `usual` (
	`household_id` text NOT NULL,
	`id` text NOT NULL,
	`area` text NOT NULL,
	`name` text NOT NULL,
	`food_key` text NOT NULL,
	`kinds` text NOT NULL,
	`photo_id` text,
	`removed_at` integer,
	PRIMARY KEY(`household_id`, `id`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`photo_id`) REFERENCES `photo`(`household_id`,`id`) ON UPDATE no action ON DELETE no action
);
