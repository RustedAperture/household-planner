-- Pay periods no longer follow shopping days. The dates go back to the usual ones, and every receipt stays in the period it counts in.
UPDATE `household` SET `second_period_day` = 15 WHERE `second_period_day` = 14;--> statement-breakpoint
UPDATE `pay_period_start` SET `starts_on` = substr(`id`, 1, 7) || '-' || (SELECT printf('%02d', CASE WHEN `pay_period_start`.`id` LIKE '%-1' THEN h.`first_period_day` ELSE h.`second_period_day` END) FROM `household` h WHERE h.`id` = `pay_period_start`.`household_id`);--> statement-breakpoint
UPDATE `receipt` SET `is_period_chosen` = 1 WHERE `status` = 'confirmed' AND `period` <> (
	SELECT CASE
		WHEN CAST(substr(`receipt`.`bought_on`, 9, 2) AS integer) >= h.`second_period_day` THEN substr(`receipt`.`bought_on`, 1, 7) || '-2'
		WHEN CAST(substr(`receipt`.`bought_on`, 9, 2) AS integer) >= h.`first_period_day` THEN substr(`receipt`.`bought_on`, 1, 7) || '-1'
		ELSE strftime('%Y-%m', `receipt`.`bought_on`, 'start of month', '-1 day') || '-2'
	END FROM `household` h WHERE h.`id` = `receipt`.`household_id`
);--> statement-breakpoint
ALTER TABLE `household` DROP COLUMN `is_period_moved_by_trip`;--> statement-breakpoint
ALTER TABLE `pay_period_start` DROP COLUMN `source`;
