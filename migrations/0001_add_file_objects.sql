CREATE TABLE `file_objects` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`storage_key` text NOT NULL,
	`backend` text DEFAULT 'kv' NOT NULL,
	`original_name` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`sha256` text NOT NULL,
	`entity_type` text DEFAULT 'general' NOT NULL,
	`entity_id` text,
	`uploaded_by` text NOT NULL,
	`allowed_roles_json` text DEFAULT '["admin","finance","manager"]' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `file_objects_storage_key_unique` ON `file_objects` (`storage_key`);--> statement-breakpoint
CREATE INDEX `idx_file_objects_org` ON `file_objects` (`org_id`);--> statement-breakpoint
CREATE INDEX `idx_file_objects_entity` ON `file_objects` (`org_id`,`entity_type`,`entity_id`);