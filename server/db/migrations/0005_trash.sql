ALTER TABLE `messages` MODIFY COLUMN `resolution` enum('staff','auto_import','legacy','ticket');--> statement-breakpoint
ALTER TABLE `tickets` MODIFY COLUMN `status` enum('open','in_progress','testing','resolved','cancelled') NOT NULL DEFAULT 'in_progress';--> statement-breakpoint
ALTER TABLE `conversations` ADD `deleted_at` datetime(3);--> statement-breakpoint
ALTER TABLE `conversations` ADD `deleted_by_user_id` bigint unsigned;--> statement-breakpoint
ALTER TABLE `messages` ADD `deleted_at` datetime(3);--> statement-breakpoint
ALTER TABLE `messages` ADD `deleted_by_user_id` bigint unsigned;--> statement-breakpoint
ALTER TABLE `conversations` ADD CONSTRAINT `conversations_deleted_by_user_id_users_id_fk` FOREIGN KEY (`deleted_by_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `messages` ADD CONSTRAINT `messages_deleted_by_user_id_users_id_fk` FOREIGN KEY (`deleted_by_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `conversations_deleted_idx` ON `conversations` (`deleted_at`);--> statement-breakpoint
CREATE INDEX `messages_conversation_deleted_idx` ON `messages` (`conversation_id`,`deleted_at`);