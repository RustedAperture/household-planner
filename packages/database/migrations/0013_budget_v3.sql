CREATE TABLE `agent_budget_grant` (
	`household_id` text NOT NULL,
	`id` text NOT NULL,
	`user_id` text NOT NULL,
	`client_id` text NOT NULL,
	`granted_by` text NOT NULL,
	`granted_at` integer NOT NULL,
	`removed_at` integer,
	PRIMARY KEY(`household_id`, `id`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `agent_budget_grant_client` ON `agent_budget_grant` (`user_id`,`client_id`);--> statement-breakpoint
CREATE TABLE `budget_month` (
	`household_id` text NOT NULL,
	`id` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`advance_card_id` text,
	`charging_card_id` text,
	`split` text NOT NULL,
	`debt_split` text NOT NULL,
	`overage_reduction_cents` integer DEFAULT 0 NOT NULL,
	`investment_cents` integer DEFAULT 0 NOT NULL,
	`goal_cents` integer,
	`low_cents` integer,
	`openings` text NOT NULL,
	`started_at` integer NOT NULL,
	`started_by` text NOT NULL,
	PRIMARY KEY(`household_id`, `id`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`advance_card_id`) REFERENCES `payment_card`(`household_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`charging_card_id`) REFERENCES `payment_card`(`household_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `budget_row` (
	`household_id` text NOT NULL,
	`id` text NOT NULL,
	`month` text NOT NULL,
	`half` integer NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`day` integer NOT NULL,
	`cents` integer NOT NULL,
	`increase_cents` integer DEFAULT 0 NOT NULL,
	`is_reviewed_monthly` integer DEFAULT false NOT NULL,
	`is_to_review` integer DEFAULT false NOT NULL,
	`position` integer NOT NULL,
	`removed_at` integer,
	PRIMARY KEY(`household_id`, `id`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`month`) REFERENCES `budget_month`(`household_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `budget_row_month` ON `budget_row` (`household_id`,`month`);--> statement-breakpoint
CREATE TABLE `lender` (
	`household_id` text NOT NULL,
	`id` text NOT NULL,
	`name` text NOT NULL,
	`position` integer NOT NULL,
	`removed_at` integer,
	PRIMARY KEY(`household_id`, `id`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `budget_category` ADD `role` text;--> statement-breakpoint
ALTER TABLE `payment_card` ADD `kind` text;--> statement-breakpoint
ALTER TABLE `payment_card` ADD `lender_id` text;--> statement-breakpoint
ALTER TABLE `receipt` ADD `is_method_checked` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `store` ADD `is_home_charger` integer DEFAULT false NOT NULL;