CREATE TABLE `receipt_reading` (
	`household_id` text NOT NULL,
	`id` text NOT NULL,
	`added_on` text NOT NULL,
	`status` text DEFAULT 'waiting' NOT NULL,
	`tries` integer DEFAULT 0 NOT NULL,
	`printed` text,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`removed_at` integer,
	PRIMARY KEY(`household_id`, `id`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`id`) REFERENCES `photo`(`household_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `receipt_reading_status` ON `receipt_reading` (`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `store_alias` (
	`household_id` text NOT NULL,
	`id` text NOT NULL,
	`printed` text NOT NULL,
	`store_id` text NOT NULL,
	`removed_at` integer,
	PRIMARY KEY(`household_id`, `id`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`store_id`) REFERENCES `store`(`household_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `store_alias_printed` ON `store_alias` (`household_id`,`printed`) WHERE removed_at is null;--> statement-breakpoint
ALTER TABLE `photo` ADD `taken_on` text;--> statement-breakpoint
ALTER TABLE `receipt` ADD `is_read` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `receipt` ADD `printed_subtotal_cents` integer;--> statement-breakpoint
ALTER TABLE `receipt` ADD `is_tax_accepted` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `receipt` ADD `is_category_chosen` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `receipt_line` ADD `name_from` text;