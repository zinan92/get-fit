CREATE TABLE `wb_activity_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`member_id` text,
	`actor_type` text NOT NULL,
	`action` text NOT NULL,
	`summary` text NOT NULL,
	`payload_json` text DEFAULT '{}' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE `wb_checkins` (
	`id` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`local_date` text NOT NULL,
	`item_key` text NOT NULL,
	`item_type` text DEFAULT 'exercise' NOT NULL,
	`completed` integer DEFAULT 1 NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `wb_members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `wb_checkins_member_date_item_idx` ON `wb_checkins` (`member_id`,`local_date`,`item_key`);--> statement-breakpoint
CREATE TABLE `wb_feedback` (
	`id` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`local_date` text NOT NULL,
	`pain_level` text DEFAULT 'none' NOT NULL,
	`energy_level` text DEFAULT 'normal' NOT NULL,
	`hunger_level` text DEFAULT 'normal' NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `wb_members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `wb_feedback_member_date_idx` ON `wb_feedback` (`member_id`,`local_date`);--> statement-breakpoint
CREATE TABLE `wb_meal_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`local_date` text NOT NULL,
	`meal_type` text DEFAULT 'lunch' NOT NULL,
	`meal_time` text DEFAULT '' NOT NULL,
	`photo_key` text,
	`status` text DEFAULT 'calculated' NOT NULL,
	`items_json` text DEFAULT '[]' NOT NULL,
	`total_kcal` integer DEFAULT 0 NOT NULL,
	`protein_g` real DEFAULT 0 NOT NULL,
	`carbs_g` real DEFAULT 0 NOT NULL,
	`fat_g` real DEFAULT 0 NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`coach_feedback` text DEFAULT '' NOT NULL,
	`logged_by` text DEFAULT 'agent' NOT NULL,
	`calculated_by` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `wb_members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `wb_members` (
	`id` text PRIMARY KEY NOT NULL,
	`access_token` text NOT NULL,
	`pin_hash` text,
	`display_name` text NOT NULL,
	`avatar_text` text DEFAULT 'M' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`goal` text DEFAULT '减脂塑形' NOT NULL,
	`height_cm` real,
	`weight_kg` real,
	`target_kcal` integer DEFAULT 1700 NOT NULL,
	`target_protein_g` integer DEFAULT 110 NOT NULL,
	`target_carbs_g` integer DEFAULT 170 NOT NULL,
	`target_fat_g` integer DEFAULT 55 NOT NULL,
	`sessions_per_week` integer DEFAULT 3 NOT NULL,
	`injury_notes` text DEFAULT '' NOT NULL,
	`allergy_notes` text DEFAULT '' NOT NULL,
	`coach_notes` text DEFAULT '' NOT NULL,
	`updated_by` text DEFAULT 'coach' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `wb_members_access_token_idx` ON `wb_members` (`access_token`);--> statement-breakpoint
CREATE TABLE `wb_reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`period_type` text DEFAULT 'weekly' NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`title` text DEFAULT '阶段复盘' NOT NULL,
	`summary` text NOT NULL,
	`highlights_json` text DEFAULT '[]' NOT NULL,
	`next_adjustments` text DEFAULT '' NOT NULL,
	`author_type` text DEFAULT 'agent' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `wb_members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `wb_training_days` (
	`id` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`local_date` text NOT NULL,
	`title` text NOT NULL,
	`day_type` text DEFAULT 'training' NOT NULL,
	`exercises_json` text DEFAULT '[]' NOT NULL,
	`planned_meals_json` text DEFAULT '[]' NOT NULL,
	`daily_kcal_target` integer,
	`coach_tip` text DEFAULT '' NOT NULL,
	`source_ref` text DEFAULT '' NOT NULL,
	`updated_by` text DEFAULT 'agent' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `wb_members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `wb_training_days_member_date_idx` ON `wb_training_days` (`member_id`,`local_date`);