ALTER TABLE `conversations` ADD `progress_count` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `conversations` ADD `testing_count` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `messages` ADD `work_status` enum('in_progress','testing');--> statement-breakpoint
ALTER TABLE `messages` ADD `work_status_at` datetime(3);--> statement-breakpoint
ALTER TABLE `messages` ADD `work_status_by_user_id` bigint unsigned;--> statement-breakpoint
ALTER TABLE `messages` ADD CONSTRAINT `messages_work_status_by_user_id_users_id_fk` FOREIGN KEY (`work_status_by_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;