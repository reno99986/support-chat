ALTER TABLE `conversations` ADD `open_count` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `conversations` ADD `last_resolved_at` datetime(3);--> statement-breakpoint
ALTER TABLE `conversations` ADD `last_resolved_by_user_id` bigint unsigned;--> statement-breakpoint
ALTER TABLE `messages` ADD `resolved_at` datetime(3);--> statement-breakpoint
ALTER TABLE `messages` ADD `resolved_by_user_id` bigint unsigned;--> statement-breakpoint
ALTER TABLE `messages` ADD `resolution` enum('staff','auto_import','legacy');--> statement-breakpoint
ALTER TABLE `messages` ADD `imported` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `conversations` ADD CONSTRAINT `conversations_last_resolved_by_user_id_users_id_fk` FOREIGN KEY (`last_resolved_by_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `messages` ADD CONSTRAINT `messages_resolved_by_user_id_users_id_fk` FOREIGN KEY (`resolved_by_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `messages_conversation_resolved_idx` ON `messages` (`conversation_id`,`resolved_at`);--> statement-breakpoint
-- Backfill (SPEC-UPDATE-01 §B.5): percakapan yang sudah resolved → semua pesan masuknya selesai (legacy).
UPDATE `messages` m JOIN `conversations` c ON c.`id` = m.`conversation_id`
SET m.`resolved_at` = c.`updated_at`, m.`resolution` = 'legacy'
WHERE m.`direction` = 'in' AND m.`is_revoked` = 0 AND m.`resolved_at` IS NULL AND c.`status` = 'resolved';--> statement-breakpoint
-- Percakapan open → pesan masuk sampai pesan keluar terakhir dianggap sudah ditangani (legacy).
UPDATE `messages` m
JOIN (SELECT `conversation_id`, MAX(`wa_timestamp`) AS `last_out` FROM `messages` WHERE `direction` = 'out' GROUP BY `conversation_id`) o
  ON o.`conversation_id` = m.`conversation_id`
SET m.`resolved_at` = o.`last_out`, m.`resolution` = 'legacy'
WHERE m.`direction` = 'in' AND m.`is_revoked` = 0 AND m.`resolved_at` IS NULL AND m.`wa_timestamp` <= o.`last_out`;--> statement-breakpoint
UPDATE `conversations` c SET
  c.`open_count` = (SELECT COUNT(*) FROM `messages` m WHERE m.`conversation_id` = c.`id` AND m.`direction` = 'in' AND m.`is_revoked` = 0 AND m.`resolved_at` IS NULL),
  c.`status` = IF(c.`open_count` > 0, 'open', 'resolved'),
  c.`last_resolved_at` = (SELECT MAX(m.`resolved_at`) FROM `messages` m WHERE m.`conversation_id` = c.`id`);
