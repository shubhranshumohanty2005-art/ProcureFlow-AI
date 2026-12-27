import {
  sqliteTable,
  text,
  integer,
  real,
  index,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

// ============================================================
// 1. MULTI-TENANT AUTH, USERS, MEMBERSHIPS & AUDIT
// ============================================================

export const organizations = sqliteTable('organizations', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  currency: text('currency').notNull().default('INR'),
  gstin: text('gstin'),
  address: text('address'),
  settingsJson: text('settings_json').notNull().default('{}'),
  plan: text('plan').notNull().default('free'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    firebaseUid: text('firebase_uid').unique(),
    email: text('email').notNull().unique(),
    emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
    name: text('name').notNull(),
    avatarUrl: text('avatar_url'),
    phone: text('phone'),
    telegramChatId: text('telegram_chat_id'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('idx_users_email').on(t.email)],
);

export const departments = sqliteTable(
  'departments',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    code: text('code').notNull(),
    headUserId: text('head_user_id'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('idx_departments_org').on(t.orgId),
    uniqueIndex('uq_departments_org_code').on(t.orgId, t.code),
  ],
);

export const orgMemberships = sqliteTable(
  'org_memberships',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(), // admin | employee | manager | finance | warehouse | vendor
    departmentId: text('department_id').references(() => departments.id),
    vendorId: text('vendor_id'),
    status: text('status').notNull().default('active'), // active | invited | disabled
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_membership_org_user').on(t.orgId, t.userId),
    index('idx_memberships_user').on(t.userId),
    index('idx_memberships_org').on(t.orgId),
  ],
);

export const invites = sqliteTable(
  'invites',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: text('role').notNull(),
    departmentId: text('department_id'),
    vendorId: text('vendor_id'),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: text('expires_at').notNull(),
    acceptedAt: text('accepted_at'),
    invitedBy: text('invited_by').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_invites_org').on(t.orgId), index('idx_invites_email').on(t.email)],
);

export const emailOtpCodes = sqliteTable(
  'email_otp_codes',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    expiresAt: text('expires_at').notNull(),
    consumedAt: text('consumed_at'),
    ipAddress: text('ip_address'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_otp_email_created').on(t.email, t.createdAt)],
);

export const rateLimits = sqliteTable('rate_limits', {
  key: text('key').primaryKey(),
  count: integer('count').notNull().default(0),
  windowStart: integer('window_start').notNull(),
  expiresAt: integer('expires_at').notNull(),
});

export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    actorId: text('actor_id').notNull(),
    actorName: text('actor_name').notNull().default('System'),
    actorRole: text('actor_role').notNull().default('system'),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    action: text('action').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status'),
    summary: text('summary').notNull().default(''),
    metadataJson: text('metadata_json').notNull().default('{}'),
    ipAddress: text('ip_address'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('idx_audit_org_created').on(t.orgId, t.createdAt),
    index('idx_audit_entity').on(t.orgId, t.entityType, t.entityId),
  ],
);

// ============================================================
// 2. BUDGETS & APPROVAL RULES
// ============================================================

export const budgets = sqliteTable(
  'budgets',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    departmentId: text('department_id')
      .notNull()
      .references(() => departments.id, { onDelete: 'cascade' }),
    fiscalYear: text('fiscal_year').notNull(),
    period: text('period').notNull().default('quarterly'), // annual | quarterly | monthly
    periodKey: text('period_key').notNull(), // e.g. FY26-Q3
    allocatedPaise: integer('allocated_paise').notNull(),
    committedPaise: integer('committed_paise').notNull().default(0),
    spentPaise: integer('spent_paise').notNull().default(0),
    alertThresholdPct: integer('alert_threshold_pct').notNull().default(80),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    index('idx_budgets_org').on(t.orgId),
    uniqueIndex('uq_budgets_dept_period').on(t.orgId, t.departmentId, t.periodKey),
  ],
);

export const approvalRules = sqliteTable(
  'approval_rules',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    departmentId: text('department_id'),
    category: text('category'),
    minAmountPaise: integer('min_amount_paise').notNull().default(0),
    maxAmountPaise: integer('max_amount_paise'),
    approverRole: text('approver_role').notNull(),
    specificUserId: text('specific_user_id'),
    autoEscalateHours: integer('auto_escalate_hours').notNull().default(24),
    priority: integer('priority').notNull().default(10),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_rules_org').on(t.orgId)],
);

// ============================================================
// 3. VENDORS, BANK CHANGES & CONTRACTS
// ============================================================

export const vendors = sqliteTable(
  'vendors',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    contactName: text('contact_name').notNull(),
    email: text('email').notNull(),
    phone: text('phone'),
    gstin: text('gstin'),
    pan: text('pan'),
    category: text('category').notNull(),
    address: text('address'),
    bankAccountHolder: text('bank_account_holder'),
    bankAccountNumber: text('bank_account_number'),
    bankIfsc: text('bank_ifsc'),
    bankName: text('bank_name'),
    bankVerified: integer('bank_verified', { mode: 'boolean' }).notNull().default(false),
    previousBankHash: text('previous_bank_hash'),
    bankChangedAt: text('bank_changed_at'),
    paymentTermsDays: integer('payment_terms_days').notNull().default(30),
    earlyPayDiscountPct: real('early_pay_discount_pct').notNull().default(0),
    earlyPayDays: integer('early_pay_days').notNull().default(0),
    qualityScore: integer('quality_score').notNull().default(80), // 0-100
    deliveryScore: integer('delivery_score').notNull().default(80), // 0-100
    priceScore: integer('price_score').notNull().default(80), // 0-100
    riskScore: integer('risk_score').notNull().default(20), // 0-100 (higher = riskier)
    riskLevel: text('risk_level').notNull().default('low'), // low | medium | high | critical
    onTimeRatePct: real('on_time_rate_pct').notNull().default(92),
    invoiceErrorRatePct: real('invoice_error_rate_pct').notNull().default(2),
    avgLeadDays: integer('avg_lead_days').notNull().default(7),
    status: text('status').notNull().default('active'), // pending | active | suspended | archived
    portalUserId: text('portal_user_id'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    index('idx_vendors_org').on(t.orgId),
    index('idx_vendors_org_cat').on(t.orgId, t.category),
    uniqueIndex('uq_vendors_org_code').on(t.orgId, t.code),
  ],
);

export const vendorBankChanges = sqliteTable(
  'vendor_bank_changes',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    vendorId: text('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'cascade' }),
    oldAccountMasked: text('old_account_masked'),
    newAccountMasked: text('new_account_masked').notNull(),
    newIfsc: text('new_ifsc').notNull(),
    changedBy: text('changed_by').notNull(),
    verifiedBy: text('verified_by'),
    verifiedAt: text('verified_at'),
    flaggedFraud: integer('flagged_fraud', { mode: 'boolean' }).notNull().default(true),
    status: text('status').notNull().default('pending'), // pending | verified | rejected
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_bank_changes_vendor').on(t.orgId, t.vendorId)],
);

export const contracts = sqliteTable(
  'contracts',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    vendorId: text('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    contractNumber: text('contract_number').notNull(),
    category: text('category').notNull(),
    status: text('status').notNull().default('active'),
    startDate: text('start_date').notNull(),
    endDate: text('end_date').notNull(),
    renewalDate: text('renewal_date'),
    noticePeriodDays: integer('notice_period_days').notNull().default(30),
    valuePaise: integer('value_paise').notNull(),
    autoRenew: integer('auto_renew', { mode: 'boolean' }).notNull().default(false),
    fileKey: text('file_key'),
    extractedDataJson: text('extracted_data_json'),
    aiConfidence: real('ai_confidence'),
    reminderSentAt: text('reminder_sent_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    index('idx_contracts_org').on(t.orgId),
    index('idx_contracts_end_date').on(t.orgId, t.endDate),
  ],
);

// ============================================================
// 4. PURCHASE REQUESTS, APPROVALS, QUOTES & POs
// ============================================================

export const purchaseRequests = sqliteTable(
  'purchase_requests',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    prNumber: text('pr_number').notNull(),
    requesterId: text('requester_id')
      .notNull()
      .references(() => users.id),
    departmentId: text('department_id')
      .notNull()
      .references(() => departments.id),
    category: text('category').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    justification: text('justification'),
    priority: text('priority').notNull().default('medium'),
    estimatedTotalPaise: integer('estimated_total_paise').notNull(),
    neededByDate: text('needed_by_date'),
    status: text('status').notNull().default('draft'),
    source: text('source').notNull().default('web'), // web | voice | text | reorder_alert
    duplicateWarningJson: text('duplicate_warning_json'),
    aiExtractionJson: text('ai_extraction_json'),
    currentApproverId: text('current_approver_id'),
    submittedAt: text('submitted_at'),
    approvedAt: text('approved_at'),
    rejectedAt: text('rejected_at'),
    rejectionReason: text('rejection_reason'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    index('idx_pr_org_status').on(t.orgId, t.status),
    index('idx_pr_requester').on(t.orgId, t.requesterId),
    uniqueIndex('uq_pr_org_number').on(t.orgId, t.prNumber),
  ],
);

export const purchaseRequestItems = sqliteTable(
  'purchase_request_items',
  {
    id: text('id').primaryKey(),
    prId: text('pr_id')
      .notNull()
      .references(() => purchaseRequests.id, { onDelete: 'cascade' }),
    itemName: text('item_name').notNull(),
    sku: text('sku'),
    description: text('description'),
    category: text('category').notNull(),
    quantity: integer('quantity').notNull(),
    unit: text('unit').notNull().default('units'),
    estimatedUnitPricePaise: integer('estimated_unit_price_paise').notNull(),
    estimatedTotalPaise: integer('estimated_total_paise').notNull(),
    inventoryItemId: text('inventory_item_id'),
  },
  (t) => [index('idx_pr_items_pr').on(t.prId)],
);

export const approvalSteps = sqliteTable(
  'approval_steps',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    entityType: text('entity_type').notNull(), // purchase_request | purchase_order | invoice | dispute
    entityId: text('entity_id').notNull(),
    stepOrder: integer('step_order').notNull().default(1),
    approverId: text('approver_id').notNull(),
    approverRole: text('approver_role').notNull(),
    status: text('status').notNull().default('pending'), // pending | approved | rejected | escalated | skipped
    decisionAt: text('decision_at'),
    comment: text('comment'),
    channel: text('channel').notNull().default('web'), // web | email | telegram
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('idx_approval_steps_entity').on(t.orgId, t.entityType, t.entityId),
    index('idx_approval_steps_approver').on(t.orgId, t.approverId, t.status),
  ],
);

export const emailApprovalTokens = sqliteTable(
  'email_approval_tokens',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    approvalStepId: text('approval_step_id')
      .notNull()
      .references(() => approvalSteps.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    approverId: text('approver_id').notNull(),
    expiresAt: text('expires_at').notNull(),
    usedAt: text('used_at'),
    decision: text('decision'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_email_tokens_step').on(t.approvalStepId)],
);

export const vendorQuotes = sqliteTable(
  'vendor_quotes',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    prId: text('pr_id')
      .notNull()
      .references(() => purchaseRequests.id, { onDelete: 'cascade' }),
    vendorId: text('vendor_id')
      .notNull()
      .references(() => vendors.id),
    quoteNumber: text('quote_number').notNull(),
    status: text('status').notNull().default('submitted'), // requested | submitted | selected | rejected | expired
    subtotalPaise: integer('subtotal_paise').notNull(),
    taxPaise: integer('tax_paise').notNull(),
    totalPaise: integer('total_paise').notNull(),
    validUntil: text('valid_until'),
    deliveryDays: integer('delivery_days').notNull().default(7),
    paymentTermsDays: integer('payment_terms_days').notNull().default(30),
    notes: text('notes'),
    fileKey: text('file_key'),
    priceAnomalyScore: real('price_anomaly_score').notNull().default(0),
    priceAnomalyReason: text('price_anomaly_reason'),
    isRecommended: integer('is_recommended', { mode: 'boolean' }).notNull().default(false),
    recommendationScore: real('recommendation_score').notNull().default(0),
    recommendationReason: text('recommendation_reason'),
    submittedAt: text('submitted_at').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_quotes_org_pr').on(t.orgId, t.prId), index('idx_quotes_vendor').on(t.vendorId)],
);

export const vendorQuoteItems = sqliteTable(
  'vendor_quote_items',
  {
    id: text('id').primaryKey(),
    quoteId: text('quote_id')
      .notNull()
      .references(() => vendorQuotes.id, { onDelete: 'cascade' }),
    prItemId: text('pr_item_id'),
    itemName: text('item_name').notNull(),
    quantity: integer('quantity').notNull(),
    unitPricePaise: integer('unit_price_paise').notNull(),
    taxRateBps: integer('tax_rate_bps').notNull().default(1800),
    totalPaise: integer('total_paise').notNull(),
  },
  (t) => [index('idx_quote_items_quote').on(t.quoteId)],
);

export const negotiationDrafts = sqliteTable(
  'negotiation_drafts',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    quoteId: text('quote_id')
      .notNull()
      .references(() => vendorQuotes.id, { onDelete: 'cascade' }),
    vendorId: text('vendor_id')
      .notNull()
      .references(() => vendors.id),
    createdBy: text('created_by').notNull(),
    tone: text('tone').notNull().default('collaborative'),
    targetPricePaise: integer('target_price_paise').notNull(),
    currentPricePaise: integer('current_price_paise').notNull(),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    status: text('status').notNull().default('draft'), // draft | approved | sent | archived
    aiGenerated: integer('ai_generated', { mode: 'boolean' }).notNull().default(true),
    sentAt: text('sent_at'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_negotiation_org').on(t.orgId)],
);

export const purchaseOrders = sqliteTable(
  'purchase_orders',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    poNumber: text('po_number').notNull(),
    prId: text('pr_id'),
    quoteId: text('quote_id'),
    vendorId: text('vendor_id')
      .notNull()
      .references(() => vendors.id),
    departmentId: text('department_id')
      .notNull()
      .references(() => departments.id),
    buyerId: text('buyer_id').notNull(),
    status: text('status').notNull().default('draft'),
    subtotalPaise: integer('subtotal_paise').notNull(),
    taxPaise: integer('tax_paise').notNull(),
    totalPaise: integer('total_paise').notNull(),
    currency: text('currency').notNull().default('INR'),
    expectedDeliveryDate: text('expected_delivery_date'),
    deliveryAddress: text('delivery_address'),
    paymentTermsDays: integer('payment_terms_days').notNull().default(30),
    earlyPayDiscountPct: real('early_pay_discount_pct').notNull().default(0),
    earlyPayDays: integer('early_pay_days').notNull().default(0),
    notes: text('notes'),
    issuedAt: text('issued_at'),
    acknowledgedAt: text('acknowledged_at'),
    splitOrderFlag: integer('split_order_flag', { mode: 'boolean' }).notNull().default(false),
    splitOrderGroupId: text('split_order_group_id'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    index('idx_po_org_status').on(t.orgId, t.status),
    index('idx_po_vendor').on(t.orgId, t.vendorId),
    uniqueIndex('uq_po_org_number').on(t.orgId, t.poNumber),
  ],
);

export const purchaseOrderItems = sqliteTable(
  'purchase_order_items',
  {
    id: text('id').primaryKey(),
    poId: text('po_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    prItemId: text('pr_item_id'),
    inventoryItemId: text('inventory_item_id'),
    itemName: text('item_name').notNull(),
    sku: text('sku'),
    quantity: integer('quantity').notNull(),
    receivedQuantity: integer('received_quantity').notNull().default(0),
    unit: text('unit').notNull().default('units'),
    unitPricePaise: integer('unit_price_paise').notNull(),
    taxRateBps: integer('tax_rate_bps').notNull().default(1800),
    totalPaise: integer('total_paise').notNull(),
  },
  (t) => [index('idx_po_items_po').on(t.poId)],
);

// ============================================================
// 5. WAREHOUSE, INVENTORY & GOODS RECEIPTS
// ============================================================

export const inventoryItems = sqliteTable(
  'inventory_items',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    sku: text('sku').notNull(),
    name: text('name').notNull(),
    category: text('category').notNull(),
    unit: text('unit').notNull().default('units'),
    currentStock: integer('current_stock').notNull().default(0),
    reorderPoint: integer('reorder_point').notNull().default(10),
    reorderQty: integer('reorder_qty').notNull().default(25),
    unitCostPaise: integer('unit_cost_paise').notNull().default(0),
    departmentId: text('department_id'),
    warehouseLocation: text('warehouse_location'),
    preferredVendorId: text('preferred_vendor_id'),
    spareStockFlag: integer('spare_stock_flag', { mode: 'boolean' }).notNull().default(false),
    lastRestockedAt: text('last_restocked_at'),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    index('idx_inventory_org').on(t.orgId),
    uniqueIndex('uq_inventory_org_sku').on(t.orgId, t.sku),
  ],
);

export const goodsReceipts = sqliteTable(
  'goods_receipts',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    grnNumber: text('grn_number').notNull(),
    poId: text('po_id')
      .notNull()
      .references(() => purchaseOrders.id),
    vendorId: text('vendor_id')
      .notNull()
      .references(() => vendors.id),
    receivedBy: text('received_by').notNull(),
    receivedDate: text('received_date').notNull(),
    status: text('status').notNull().default('confirmed'), // draft | confirmed | partial | discrepancy
    deliveryNoteNumber: text('delivery_note_number'),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('idx_grn_org').on(t.orgId),
    index('idx_grn_po').on(t.poId),
    uniqueIndex('uq_grn_org_number').on(t.orgId, t.grnNumber),
  ],
);

export const goodsReceiptItems = sqliteTable(
  'goods_receipt_items',
  {
    id: text('id').primaryKey(),
    grnId: text('grn_id')
      .notNull()
      .references(() => goodsReceipts.id, { onDelete: 'cascade' }),
    poItemId: text('po_item_id').notNull(),
    orderedQty: integer('ordered_qty').notNull(),
    receivedQty: integer('received_qty').notNull(),
    acceptedQty: integer('accepted_qty').notNull(),
    rejectedQty: integer('rejected_qty').notNull().default(0),
    condition: text('condition').notNull().default('good'), // good | damaged | missing | wrong_item
    notes: text('notes'),
  },
  (t) => [index('idx_grn_items_grn').on(t.grnId)],
);

// ============================================================
// 6. INVOICES, 3-WAY MATCH, FRAUD & DISPUTES
// ============================================================

export const invoices = sqliteTable(
  'invoices',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    invoiceNumber: text('invoice_number').notNull(),
    poId: text('po_id'),
    grnId: text('grn_id'),
    vendorId: text('vendor_id')
      .notNull()
      .references(() => vendors.id),
    departmentId: text('department_id').notNull(),
    status: text('status').notNull().default('uploaded'),
    invoiceDate: text('invoice_date').notNull(),
    dueDate: text('due_date').notNull(),
    earlyPayDueDate: text('early_pay_due_date'),
    earlyPayDiscountPaise: integer('early_pay_discount_paise').notNull().default(0),
    subtotalPaise: integer('subtotal_paise').notNull(),
    taxPaise: integer('tax_paise').notNull(),
    totalPaise: integer('total_paise').notNull(),
    fileKey: text('file_key'),
    fileName: text('file_name'),
    fileMimeType: text('file_mime_type'),
    ocrText: text('ocr_text'),
    extractedBankAccount: text('extracted_bank_account'),
    extractedBankIfsc: text('extracted_bank_ifsc'),
    aiExtractedJson: text('ai_extracted_json'),
    aiConfidenceJson: text('ai_confidence_json'),
    overallConfidence: real('overall_confidence').notNull().default(0),
    matchStatus: text('match_status').notNull().default('pending'),
    matchSummaryJson: text('match_summary_json'),
    fraudScore: integer('fraud_score').notNull().default(0),
    fraudFlagsJson: text('fraud_flags_json').notNull().default('[]'),
    duplicateOfInvoiceId: text('duplicate_of_invoice_id'),
    priceAnomalyFlag: integer('price_anomaly_flag', { mode: 'boolean' }).notNull().default(false),
    bankDetailsChangedFlag: integer('bank_details_changed_flag', { mode: 'boolean' })
      .notNull()
      .default(false),
    paidAt: text('paid_at'),
    paymentRef: text('payment_ref'),
    reviewedBy: text('reviewed_by'),
    reviewedAt: text('reviewed_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    index('idx_invoices_org_status').on(t.orgId, t.status),
    index('idx_invoices_org_vendor_num').on(t.orgId, t.vendorId, t.invoiceNumber),
    index('idx_invoices_due_date').on(t.orgId, t.dueDate),
  ],
);

export const invoiceLineItems = sqliteTable(
  'invoice_line_items',
  {
    id: text('id').primaryKey(),
    invoiceId: text('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'cascade' }),
    poItemId: text('po_item_id'),
    description: text('description').notNull(),
    sku: text('sku'),
    quantity: integer('quantity').notNull(),
    unitPricePaise: integer('unit_price_paise').notNull(),
    taxRateBps: integer('tax_rate_bps').notNull().default(1800),
    totalPaise: integer('total_paise').notNull(),
    matchedQty: integer('matched_qty'),
    matchedUnitPricePaise: integer('matched_unit_price_paise'),
    variancePaise: integer('variance_paise').notNull().default(0),
    matchFlag: text('match_flag').notNull().default('ok'), // ok | qty_mismatch | price_mismatch | extra_item
    confidence: real('confidence').notNull().default(0.9),
  },
  (t) => [index('idx_inv_lines_inv').on(t.invoiceId)],
);

export const fraudAlerts = sqliteTable(
  'fraud_alerts',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    alertType: text('alert_type').notNull(),
    severity: text('severity').notNull().default('medium'),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull(),
    evidenceJson: text('evidence_json').notNull().default('{}'),
    status: text('status').notNull().default('open'), // open | investigating | resolved | false_positive
    resolvedBy: text('resolved_by'),
    resolvedAt: text('resolved_at'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_fraud_org_status').on(t.orgId, t.status)],
);

export const returnsDisputes = sqliteTable(
  'returns_disputes',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    caseNumber: text('case_number').notNull(),
    type: text('type').notNull(), // return | dispute | shortage | damage | overcharge
    invoiceId: text('invoice_id'),
    poId: text('po_id'),
    grnId: text('grn_id'),
    vendorId: text('vendor_id')
      .notNull()
      .references(() => vendors.id),
    openedBy: text('opened_by').notNull(),
    assignedTo: text('assigned_to'),
    status: text('status').notNull().default('open'),
    amountPaise: integer('amount_paise').notNull(),
    creditNoteNumber: text('credit_note_number'),
    creditIssuedPaise: integer('credit_issued_paise').notNull().default(0),
    reason: text('reason').notNull(),
    nextFollowUpAt: text('next_follow_up_at'),
    followUpCount: integer('follow_up_count').notNull().default(0),
    resolutionNotes: text('resolution_notes'),
    resolvedAt: text('resolved_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('idx_disputes_org_status').on(t.orgId, t.status)],
);

export const disputeFollowUps = sqliteTable(
  'dispute_follow_ups',
  {
    id: text('id').primaryKey(),
    caseId: text('case_id')
      .notNull()
      .references(() => returnsDisputes.id, { onDelete: 'cascade' }),
    actorId: text('actor_id').notNull(),
    note: text('note').notNull(),
    channel: text('channel').notNull().default('internal'), // internal | email | telegram
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_followups_case').on(t.caseId)],
);

// ============================================================
// 7. FINANCE, CARBON, CHANNELS & OPERATIONS
// ============================================================

export const emissionFactors = sqliteTable(
  'emission_factors',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    category: text('category').notNull(),
    vendorId: text('vendor_id'),
    factorKgCo2PerInr: real('factor_kg_co2_per_inr').notNull(),
    unit: text('unit').notNull().default('kg CO2e / INR'),
    sourceNote: text('source_note').notNull().default('Rough spend-based proxy'),
    isCustom: integer('is_custom', { mode: 'boolean' }).notNull().default(false),
    updatedBy: text('updated_by'),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('idx_emission_org').on(t.orgId)],
);

export const notifications = sqliteTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    type: text('type').notNull(),
    severity: text('severity').notNull().default('info'), // info | success | warning | error
    title: text('title').notNull(),
    message: text('message').notNull(),
    link: text('link'),
    entityType: text('entity_type'),
    entityId: text('entity_id'),
    readAt: text('read_at'),
    channelsSentJson: text('channels_sent_json').notNull().default('["in_app"]'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_notif_user_created').on(t.orgId, t.userId, t.createdAt)],
);

export const telegramSubscriptions = sqliteTable(
  'telegram_subscriptions',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    chatId: text('chat_id'),
    username: text('username'),
    linkCode: text('link_code').unique(),
    linkCodeExpiresAt: text('link_code_expires_at'),
    isVerified: integer('is_verified', { mode: 'boolean' }).notNull().default(false),
    notifyApprovals: integer('notify_approvals', { mode: 'boolean' }).notNull().default(true),
    notifyDeliveries: integer('notify_deliveries', { mode: 'boolean' }).notNull().default(true),
    notifyAlerts: integer('notify_alerts', { mode: 'boolean' }).notNull().default(true),
    createdAt: text('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_tg_org_user').on(t.orgId, t.userId)],
);

export const spendChatMessages = sqliteTable(
  'spend_chat_messages',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    role: text('role').notNull(), // user | assistant
    content: text('content').notNull(),
    queryKey: text('query_key'),
    chartJson: text('chart_json'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_chat_org_user').on(t.orgId, t.userId, t.createdAt)],
);

export const cronRuns = sqliteTable(
  'cron_runs',
  {
    id: text('id').primaryKey(),
    jobName: text('job_name').notNull(),
    status: text('status').notNull(), // success | failed
    summaryJson: text('summary_json').notNull().default('{}'),
    startedAt: text('started_at').notNull(),
    finishedAt: text('finished_at').notNull(),
  },
  (t) => [index('idx_cron_started').on(t.startedAt)],
);

// ============================================================
// 8. PRIVATE FILE STORAGE METADATA (Cloudflare KV backend)
// ============================================================

export const fileObjects = sqliteTable(
  'file_objects',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    storageKey: text('storage_key').notNull().unique(),
    backend: text('backend').notNull().default('kv'), // kv | memory
    originalName: text('original_name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    entityType: text('entity_type').notNull().default('general'), // invoice | contract | quote | receipt | general
    entityId: text('entity_id'),
    uploadedBy: text('uploaded_by').notNull(),
    allowedRolesJson: text('allowed_roles_json')
      .notNull()
      .default('["admin","finance","manager"]'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('idx_file_objects_org').on(t.orgId),
    index('idx_file_objects_entity').on(t.orgId, t.entityType, t.entityId),
  ],
);
