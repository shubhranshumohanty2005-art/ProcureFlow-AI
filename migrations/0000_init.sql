CREATE TABLE `approval_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`name` text NOT NULL,
	`department_id` text,
	`category` text,
	`min_amount_paise` integer DEFAULT 0 NOT NULL,
	`max_amount_paise` integer,
	`approver_role` text NOT NULL,
	`specific_user_id` text,
	`auto_escalate_hours` integer DEFAULT 24 NOT NULL,
	`priority` integer DEFAULT 10 NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_rules_org` ON `approval_rules` (`org_id`);--> statement-breakpoint
CREATE TABLE `approval_steps` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`step_order` integer DEFAULT 1 NOT NULL,
	`approver_id` text NOT NULL,
	`approver_role` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`decision_at` text,
	`comment` text,
	`channel` text DEFAULT 'web' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_approval_steps_entity` ON `approval_steps` (`org_id`,`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `idx_approval_steps_approver` ON `approval_steps` (`org_id`,`approver_id`,`status`);--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`actor_id` text NOT NULL,
	`actor_name` text DEFAULT 'System' NOT NULL,
	`actor_role` text DEFAULT 'system' NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`action` text NOT NULL,
	`from_status` text,
	`to_status` text,
	`summary` text DEFAULT '' NOT NULL,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`ip_address` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_audit_org_created` ON `audit_logs` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_audit_entity` ON `audit_logs` (`org_id`,`entity_type`,`entity_id`);--> statement-breakpoint
CREATE TABLE `budgets` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`department_id` text NOT NULL,
	`fiscal_year` text NOT NULL,
	`period` text DEFAULT 'quarterly' NOT NULL,
	`period_key` text NOT NULL,
	`allocated_paise` integer NOT NULL,
	`committed_paise` integer DEFAULT 0 NOT NULL,
	`spent_paise` integer DEFAULT 0 NOT NULL,
	`alert_threshold_pct` integer DEFAULT 80 NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`department_id`) REFERENCES `departments`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_budgets_org` ON `budgets` (`org_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_budgets_dept_period` ON `budgets` (`org_id`,`department_id`,`period_key`);--> statement-breakpoint
CREATE TABLE `contracts` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`vendor_id` text NOT NULL,
	`title` text NOT NULL,
	`contract_number` text NOT NULL,
	`category` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`renewal_date` text,
	`notice_period_days` integer DEFAULT 30 NOT NULL,
	`value_paise` integer NOT NULL,
	`auto_renew` integer DEFAULT false NOT NULL,
	`file_key` text,
	`extracted_data_json` text,
	`ai_confidence` real,
	`reminder_sent_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendor_id`) REFERENCES `vendors`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_contracts_org` ON `contracts` (`org_id`);--> statement-breakpoint
CREATE INDEX `idx_contracts_end_date` ON `contracts` (`org_id`,`end_date`);--> statement-breakpoint
CREATE TABLE `cron_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`job_name` text NOT NULL,
	`status` text NOT NULL,
	`summary_json` text DEFAULT '{}' NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_cron_started` ON `cron_runs` (`started_at`);--> statement-breakpoint
CREATE TABLE `departments` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`name` text NOT NULL,
	`code` text NOT NULL,
	`head_user_id` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_departments_org` ON `departments` (`org_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_departments_org_code` ON `departments` (`org_id`,`code`);--> statement-breakpoint
CREATE TABLE `dispute_follow_ups` (
	`id` text PRIMARY KEY NOT NULL,
	`case_id` text NOT NULL,
	`actor_id` text NOT NULL,
	`note` text NOT NULL,
	`channel` text DEFAULT 'internal' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`case_id`) REFERENCES `returns_disputes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_followups_case` ON `dispute_follow_ups` (`case_id`);--> statement-breakpoint
CREATE TABLE `email_approval_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`approval_step_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`approver_id` text NOT NULL,
	`expires_at` text NOT NULL,
	`used_at` text,
	`decision` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`approval_step_id`) REFERENCES `approval_steps`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `email_approval_tokens_token_hash_unique` ON `email_approval_tokens` (`token_hash`);--> statement-breakpoint
CREATE INDEX `idx_email_tokens_step` ON `email_approval_tokens` (`approval_step_id`);--> statement-breakpoint
CREATE TABLE `email_otp_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`code_hash` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`max_attempts` integer DEFAULT 5 NOT NULL,
	`expires_at` text NOT NULL,
	`consumed_at` text,
	`ip_address` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_otp_email_created` ON `email_otp_codes` (`email`,`created_at`);--> statement-breakpoint
CREATE TABLE `emission_factors` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`category` text NOT NULL,
	`vendor_id` text,
	`factor_kg_co2_per_inr` real NOT NULL,
	`unit` text DEFAULT 'kg CO2e / INR' NOT NULL,
	`source_note` text DEFAULT 'Rough spend-based proxy' NOT NULL,
	`is_custom` integer DEFAULT false NOT NULL,
	`updated_by` text,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_emission_org` ON `emission_factors` (`org_id`);--> statement-breakpoint
CREATE TABLE `fraud_alerts` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`alert_type` text NOT NULL,
	`severity` text DEFAULT 'medium' NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`title` text NOT NULL,
	`description` text NOT NULL,
	`evidence_json` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`resolved_by` text,
	`resolved_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_fraud_org_status` ON `fraud_alerts` (`org_id`,`status`);--> statement-breakpoint
CREATE TABLE `goods_receipt_items` (
	`id` text PRIMARY KEY NOT NULL,
	`grn_id` text NOT NULL,
	`po_item_id` text NOT NULL,
	`ordered_qty` integer NOT NULL,
	`received_qty` integer NOT NULL,
	`accepted_qty` integer NOT NULL,
	`rejected_qty` integer DEFAULT 0 NOT NULL,
	`condition` text DEFAULT 'good' NOT NULL,
	`notes` text,
	FOREIGN KEY (`grn_id`) REFERENCES `goods_receipts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_grn_items_grn` ON `goods_receipt_items` (`grn_id`);--> statement-breakpoint
CREATE TABLE `goods_receipts` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`grn_number` text NOT NULL,
	`po_id` text NOT NULL,
	`vendor_id` text NOT NULL,
	`received_by` text NOT NULL,
	`received_date` text NOT NULL,
	`status` text DEFAULT 'confirmed' NOT NULL,
	`delivery_note_number` text,
	`notes` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`po_id`) REFERENCES `purchase_orders`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`vendor_id`) REFERENCES `vendors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_grn_org` ON `goods_receipts` (`org_id`);--> statement-breakpoint
CREATE INDEX `idx_grn_po` ON `goods_receipts` (`po_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_grn_org_number` ON `goods_receipts` (`org_id`,`grn_number`);--> statement-breakpoint
CREATE TABLE `inventory_items` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`sku` text NOT NULL,
	`name` text NOT NULL,
	`category` text NOT NULL,
	`unit` text DEFAULT 'units' NOT NULL,
	`current_stock` integer DEFAULT 0 NOT NULL,
	`reorder_point` integer DEFAULT 10 NOT NULL,
	`reorder_qty` integer DEFAULT 25 NOT NULL,
	`unit_cost_paise` integer DEFAULT 0 NOT NULL,
	`department_id` text,
	`warehouse_location` text,
	`preferred_vendor_id` text,
	`spare_stock_flag` integer DEFAULT false NOT NULL,
	`last_restocked_at` text,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_inventory_org` ON `inventory_items` (`org_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_inventory_org_sku` ON `inventory_items` (`org_id`,`sku`);--> statement-breakpoint
CREATE TABLE `invites` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`department_id` text,
	`vendor_id` text,
	`token_hash` text NOT NULL,
	`expires_at` text NOT NULL,
	`accepted_at` text,
	`invited_by` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invites_token_hash_unique` ON `invites` (`token_hash`);--> statement-breakpoint
CREATE INDEX `idx_invites_org` ON `invites` (`org_id`);--> statement-breakpoint
CREATE INDEX `idx_invites_email` ON `invites` (`email`);--> statement-breakpoint
CREATE TABLE `invoice_line_items` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text NOT NULL,
	`po_item_id` text,
	`description` text NOT NULL,
	`sku` text,
	`quantity` integer NOT NULL,
	`unit_price_paise` integer NOT NULL,
	`tax_rate_bps` integer DEFAULT 1800 NOT NULL,
	`total_paise` integer NOT NULL,
	`matched_qty` integer,
	`matched_unit_price_paise` integer,
	`variance_paise` integer DEFAULT 0 NOT NULL,
	`match_flag` text DEFAULT 'ok' NOT NULL,
	`confidence` real DEFAULT 0.9 NOT NULL,
	FOREIGN KEY (`invoice_id`) REFERENCES `invoices`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_inv_lines_inv` ON `invoice_line_items` (`invoice_id`);--> statement-breakpoint
CREATE TABLE `invoices` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`invoice_number` text NOT NULL,
	`po_id` text,
	`grn_id` text,
	`vendor_id` text NOT NULL,
	`department_id` text NOT NULL,
	`status` text DEFAULT 'uploaded' NOT NULL,
	`invoice_date` text NOT NULL,
	`due_date` text NOT NULL,
	`early_pay_due_date` text,
	`early_pay_discount_paise` integer DEFAULT 0 NOT NULL,
	`subtotal_paise` integer NOT NULL,
	`tax_paise` integer NOT NULL,
	`total_paise` integer NOT NULL,
	`file_key` text,
	`file_name` text,
	`file_mime_type` text,
	`ocr_text` text,
	`extracted_bank_account` text,
	`extracted_bank_ifsc` text,
	`ai_extracted_json` text,
	`ai_confidence_json` text,
	`overall_confidence` real DEFAULT 0 NOT NULL,
	`match_status` text DEFAULT 'pending' NOT NULL,
	`match_summary_json` text,
	`fraud_score` integer DEFAULT 0 NOT NULL,
	`fraud_flags_json` text DEFAULT '[]' NOT NULL,
	`duplicate_of_invoice_id` text,
	`price_anomaly_flag` integer DEFAULT false NOT NULL,
	`bank_details_changed_flag` integer DEFAULT false NOT NULL,
	`paid_at` text,
	`payment_ref` text,
	`reviewed_by` text,
	`reviewed_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendor_id`) REFERENCES `vendors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_invoices_org_status` ON `invoices` (`org_id`,`status`);--> statement-breakpoint
CREATE INDEX `idx_invoices_org_vendor_num` ON `invoices` (`org_id`,`vendor_id`,`invoice_number`);--> statement-breakpoint
CREATE INDEX `idx_invoices_due_date` ON `invoices` (`org_id`,`due_date`);--> statement-breakpoint
CREATE TABLE `negotiation_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`quote_id` text NOT NULL,
	`vendor_id` text NOT NULL,
	`created_by` text NOT NULL,
	`tone` text DEFAULT 'collaborative' NOT NULL,
	`target_price_paise` integer NOT NULL,
	`current_price_paise` integer NOT NULL,
	`subject` text NOT NULL,
	`body` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`ai_generated` integer DEFAULT true NOT NULL,
	`sent_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`quote_id`) REFERENCES `vendor_quotes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendor_id`) REFERENCES `vendors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_negotiation_org` ON `negotiation_drafts` (`org_id`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`type` text NOT NULL,
	`severity` text DEFAULT 'info' NOT NULL,
	`title` text NOT NULL,
	`message` text NOT NULL,
	`link` text,
	`entity_type` text,
	`entity_id` text,
	`read_at` text,
	`channels_sent_json` text DEFAULT '["in_app"]' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_notif_user_created` ON `notifications` (`org_id`,`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `org_memberships` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`department_id` text,
	`vendor_id` text,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`department_id`) REFERENCES `departments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_membership_org_user` ON `org_memberships` (`org_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `idx_memberships_user` ON `org_memberships` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_memberships_org` ON `org_memberships` (`org_id`);--> statement-breakpoint
CREATE TABLE `organizations` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`currency` text DEFAULT 'INR' NOT NULL,
	`gstin` text,
	`address` text,
	`settings_json` text DEFAULT '{}' NOT NULL,
	`plan` text DEFAULT 'free' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `organizations_slug_unique` ON `organizations` (`slug`);--> statement-breakpoint
CREATE TABLE `purchase_order_items` (
	`id` text PRIMARY KEY NOT NULL,
	`po_id` text NOT NULL,
	`pr_item_id` text,
	`inventory_item_id` text,
	`item_name` text NOT NULL,
	`sku` text,
	`quantity` integer NOT NULL,
	`received_quantity` integer DEFAULT 0 NOT NULL,
	`unit` text DEFAULT 'units' NOT NULL,
	`unit_price_paise` integer NOT NULL,
	`tax_rate_bps` integer DEFAULT 1800 NOT NULL,
	`total_paise` integer NOT NULL,
	FOREIGN KEY (`po_id`) REFERENCES `purchase_orders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_po_items_po` ON `purchase_order_items` (`po_id`);--> statement-breakpoint
CREATE TABLE `purchase_orders` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`po_number` text NOT NULL,
	`pr_id` text,
	`quote_id` text,
	`vendor_id` text NOT NULL,
	`department_id` text NOT NULL,
	`buyer_id` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`subtotal_paise` integer NOT NULL,
	`tax_paise` integer NOT NULL,
	`total_paise` integer NOT NULL,
	`currency` text DEFAULT 'INR' NOT NULL,
	`expected_delivery_date` text,
	`delivery_address` text,
	`payment_terms_days` integer DEFAULT 30 NOT NULL,
	`early_pay_discount_pct` real DEFAULT 0 NOT NULL,
	`early_pay_days` integer DEFAULT 0 NOT NULL,
	`notes` text,
	`issued_at` text,
	`acknowledged_at` text,
	`split_order_flag` integer DEFAULT false NOT NULL,
	`split_order_group_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendor_id`) REFERENCES `vendors`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`department_id`) REFERENCES `departments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_po_org_status` ON `purchase_orders` (`org_id`,`status`);--> statement-breakpoint
CREATE INDEX `idx_po_vendor` ON `purchase_orders` (`org_id`,`vendor_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_po_org_number` ON `purchase_orders` (`org_id`,`po_number`);--> statement-breakpoint
CREATE TABLE `purchase_request_items` (
	`id` text PRIMARY KEY NOT NULL,
	`pr_id` text NOT NULL,
	`item_name` text NOT NULL,
	`sku` text,
	`description` text,
	`category` text NOT NULL,
	`quantity` integer NOT NULL,
	`unit` text DEFAULT 'units' NOT NULL,
	`estimated_unit_price_paise` integer NOT NULL,
	`estimated_total_paise` integer NOT NULL,
	`inventory_item_id` text,
	FOREIGN KEY (`pr_id`) REFERENCES `purchase_requests`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_pr_items_pr` ON `purchase_request_items` (`pr_id`);--> statement-breakpoint
CREATE TABLE `purchase_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`pr_number` text NOT NULL,
	`requester_id` text NOT NULL,
	`department_id` text NOT NULL,
	`category` text NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`justification` text,
	`priority` text DEFAULT 'medium' NOT NULL,
	`estimated_total_paise` integer NOT NULL,
	`needed_by_date` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`source` text DEFAULT 'web' NOT NULL,
	`duplicate_warning_json` text,
	`ai_extraction_json` text,
	`current_approver_id` text,
	`submitted_at` text,
	`approved_at` text,
	`rejected_at` text,
	`rejection_reason` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`requester_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`department_id`) REFERENCES `departments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_pr_org_status` ON `purchase_requests` (`org_id`,`status`);--> statement-breakpoint
CREATE INDEX `idx_pr_requester` ON `purchase_requests` (`org_id`,`requester_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_pr_org_number` ON `purchase_requests` (`org_id`,`pr_number`);--> statement-breakpoint
CREATE TABLE `rate_limits` (
	`key` text PRIMARY KEY NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	`window_start` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `returns_disputes` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`case_number` text NOT NULL,
	`type` text NOT NULL,
	`invoice_id` text,
	`po_id` text,
	`grn_id` text,
	`vendor_id` text NOT NULL,
	`opened_by` text NOT NULL,
	`assigned_to` text,
	`status` text DEFAULT 'open' NOT NULL,
	`amount_paise` integer NOT NULL,
	`credit_note_number` text,
	`credit_issued_paise` integer DEFAULT 0 NOT NULL,
	`reason` text NOT NULL,
	`next_follow_up_at` text,
	`follow_up_count` integer DEFAULT 0 NOT NULL,
	`resolution_notes` text,
	`resolved_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendor_id`) REFERENCES `vendors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_disputes_org_status` ON `returns_disputes` (`org_id`,`status`);--> statement-breakpoint
CREATE TABLE `spend_chat_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`query_key` text,
	`chart_json` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_chat_org_user` ON `spend_chat_messages` (`org_id`,`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `telegram_subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`chat_id` text,
	`username` text,
	`link_code` text,
	`link_code_expires_at` text,
	`is_verified` integer DEFAULT false NOT NULL,
	`notify_approvals` integer DEFAULT true NOT NULL,
	`notify_deliveries` integer DEFAULT true NOT NULL,
	`notify_alerts` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `telegram_subscriptions_link_code_unique` ON `telegram_subscriptions` (`link_code`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_tg_org_user` ON `telegram_subscriptions` (`org_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`firebase_uid` text,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`name` text NOT NULL,
	`avatar_url` text,
	`phone` text,
	`telegram_chat_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_firebase_uid_unique` ON `users` (`firebase_uid`);--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);--> statement-breakpoint
CREATE INDEX `idx_users_email` ON `users` (`email`);--> statement-breakpoint
CREATE TABLE `vendor_bank_changes` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`vendor_id` text NOT NULL,
	`old_account_masked` text,
	`new_account_masked` text NOT NULL,
	`new_ifsc` text NOT NULL,
	`changed_by` text NOT NULL,
	`verified_by` text,
	`verified_at` text,
	`flagged_fraud` integer DEFAULT true NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendor_id`) REFERENCES `vendors`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_bank_changes_vendor` ON `vendor_bank_changes` (`org_id`,`vendor_id`);--> statement-breakpoint
CREATE TABLE `vendor_quote_items` (
	`id` text PRIMARY KEY NOT NULL,
	`quote_id` text NOT NULL,
	`pr_item_id` text,
	`item_name` text NOT NULL,
	`quantity` integer NOT NULL,
	`unit_price_paise` integer NOT NULL,
	`tax_rate_bps` integer DEFAULT 1800 NOT NULL,
	`total_paise` integer NOT NULL,
	FOREIGN KEY (`quote_id`) REFERENCES `vendor_quotes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_quote_items_quote` ON `vendor_quote_items` (`quote_id`);--> statement-breakpoint
CREATE TABLE `vendor_quotes` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`pr_id` text NOT NULL,
	`vendor_id` text NOT NULL,
	`quote_number` text NOT NULL,
	`status` text DEFAULT 'submitted' NOT NULL,
	`subtotal_paise` integer NOT NULL,
	`tax_paise` integer NOT NULL,
	`total_paise` integer NOT NULL,
	`valid_until` text,
	`delivery_days` integer DEFAULT 7 NOT NULL,
	`payment_terms_days` integer DEFAULT 30 NOT NULL,
	`notes` text,
	`file_key` text,
	`price_anomaly_score` real DEFAULT 0 NOT NULL,
	`price_anomaly_reason` text,
	`is_recommended` integer DEFAULT false NOT NULL,
	`recommendation_score` real DEFAULT 0 NOT NULL,
	`recommendation_reason` text,
	`submitted_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`pr_id`) REFERENCES `purchase_requests`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendor_id`) REFERENCES `vendors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_quotes_org_pr` ON `vendor_quotes` (`org_id`,`pr_id`);--> statement-breakpoint
CREATE INDEX `idx_quotes_vendor` ON `vendor_quotes` (`vendor_id`);--> statement-breakpoint
CREATE TABLE `vendors` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`contact_name` text NOT NULL,
	`email` text NOT NULL,
	`phone` text,
	`gstin` text,
	`pan` text,
	`category` text NOT NULL,
	`address` text,
	`bank_account_holder` text,
	`bank_account_number` text,
	`bank_ifsc` text,
	`bank_name` text,
	`bank_verified` integer DEFAULT false NOT NULL,
	`previous_bank_hash` text,
	`bank_changed_at` text,
	`payment_terms_days` integer DEFAULT 30 NOT NULL,
	`early_pay_discount_pct` real DEFAULT 0 NOT NULL,
	`early_pay_days` integer DEFAULT 0 NOT NULL,
	`quality_score` integer DEFAULT 80 NOT NULL,
	`delivery_score` integer DEFAULT 80 NOT NULL,
	`price_score` integer DEFAULT 80 NOT NULL,
	`risk_score` integer DEFAULT 20 NOT NULL,
	`risk_level` text DEFAULT 'low' NOT NULL,
	`on_time_rate_pct` real DEFAULT 92 NOT NULL,
	`invoice_error_rate_pct` real DEFAULT 2 NOT NULL,
	`avg_lead_days` integer DEFAULT 7 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`portal_user_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_vendors_org` ON `vendors` (`org_id`);--> statement-breakpoint
CREATE INDEX `idx_vendors_org_cat` ON `vendors` (`org_id`,`category`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_vendors_org_code` ON `vendors` (`org_id`,`code`);