ALTER TABLE `receipt` ADD `is_card_chosen` integer DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE `receipt` SET `is_card_chosen` = true;
