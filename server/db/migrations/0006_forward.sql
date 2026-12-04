CREATE TABLE `notification_forwards` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`conversation_id` bigint unsigned NOT NULL,
	`target_chat_id` varchar(191) NOT NULL,
	`status` enum('sent','failed','skipped') NOT NULL,
	`error` varchar(255),
	`wa_message_id` varchar(191),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `notification_forwards_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `messages` MODIFY COLUMN `source` enum('customer','staff','phone','auto_reply','forward') NOT NULL;--> statement-breakpoint
ALTER TABLE `conversations` ADD `unread_since` datetime(3);--> statement-breakpoint
ALTER TABLE `conversations` ADD `forwarded_at` datetime(3);--> statement-breakpoint
ALTER TABLE `conversations` ADD `forward_mode` enum('default','off') DEFAULT 'default' NOT NULL;--> statement-breakpoint
ALTER TABLE `conversations` ADD `is_internal` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `notification_forwards` ADD CONSTRAINT `notification_forwards_conversation_id_conversations_id_fk` FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `notification_forwards_conversation_idx` ON `notification_forwards` (`conversation_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `conversations_unread_since_idx` ON `conversations` (`unread_since`);