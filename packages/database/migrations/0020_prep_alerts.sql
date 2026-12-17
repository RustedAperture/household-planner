CREATE TABLE `prep_alert` (
	`household_id` text NOT NULL,
	`day` text NOT NULL,
	`recipe_id` text NOT NULL,
	`send_at` integer NOT NULL,
	`sent_at` integer NOT NULL,
	PRIMARY KEY(`household_id`, `day`, `recipe_id`, `send_at`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `push_phone` (
	`household_id` text NOT NULL,
	`id` text NOT NULL,
	`member_id` text NOT NULL,
	`endpoint` text NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`household_id`, `id`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`member_id`) REFERENCES `member`(`household_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `push_phone_endpoint` ON `push_phone` (`endpoint`);--> statement-breakpoint
ALTER TABLE `database_info` ADD `prep_checked_at` integer;--> statement-breakpoint
ALTER TABLE `household` ADD `dinner_time` integer DEFAULT 1080 NOT NULL;--> statement-breakpoint
ALTER TABLE `recipe` ADD `prep_ahead` text;