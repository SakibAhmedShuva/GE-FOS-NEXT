import {
  pgTable,
  pgEnum,
  uuid,
  text,
  boolean,
  integer,
  numeric,
  date,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
  customType,
} from 'drizzle-orm/pg-core';
import type {
  DocType,
  DocumentSnapshot,
  PaymentScheduleRow,
  TncClause,
} from '@/types/amoge';

/**
 * Custom Drizzle column type for pgvector `vector(384)`.
 * Serializes number[] <-> '[0.1,0.2,...]'.
 */
export const vector384 = customType<{
  data: number[];
  driverData: string;
}>({
  dataType() {
    return 'vector(384)';
  },
  toDriver(value: number[]): string {
    return `[${value.join(',')}]`;
  },
  fromDriver(value: string): number[] {
    if (!value) return [];
    return value
      .replace(/^\[|\]$/g, '')
      .split(',')
      .filter((s) => s.length > 0)
      .map((s) => Number(s));
  },
});

export const userRoleEnum = pgEnum('user_role', [
  'admin',
  'bd_manager',
  'sales_engineer',
  'accounts',
  'viewer',
]);

export const docTypeEnum = pgEnum('doc_type', [
  'FO',
  'PI',
  'PO',
  'WO',
  'CHALLAN',
  'DN',
]);

export const docStatusEnum = pgEnum('doc_status', [
  'draft',
  'in_review',
  'approved',
  'sent',
  'delivered',
  'cancelled',
]);

export const paymentTermEnum = pgEnum('payment_term', [
  'LC_AT_SIGHT',
  'ADVANCE_TT',
]);

export const catalogSourceEnum = pgEnum('catalog_source', ['foreign', 'local']);

export const catalogCategoryEnum = pgEnum('catalog_category', [
  'FDS',
  'FPS',
  'FD',
  'FC',
  'MISC',
]);

export const pricingRuleEnum = pgEnum('pricing_rule', [
  'standard',
  'half_list_fd',
]);

export const reviewStatusEnum = pgEnum('review_status', [
  'pending',
  'approved',
  'changes_requested',
  'rejected',
]);

export const sharePermissionEnum = pgEnum('share_permission', ['view', 'edit']);

export const companyProfiles = pgTable('company_profiles', {
  id: uuid('id').defaultRandom().primaryKey(),
  legalName: text('legal_name').notNull(),
  shortName: text('short_name').notNull(),
  addressLine: text('address_line').notNull(),
  headerPhone: text('header_phone').notNull(),
  footerPhone: text('footer_phone').notNull(),
  email: text('email').notNull(),
  website: text('website').notNull(),
  logoUrl: text('logo_url'),
  primaryHex: text('primary_hex').notNull().default('#0F4C3A'),
  accentHex: text('accent_hex').notNull().default('#1E824C'),
  defaultFxRate: numeric('default_fx_rate', { precision: 10, scale: 4 })
    .notNull()
    .default('122.0000'),
  defaultCustomsDutyPct: numeric('default_customs_duty_pct', {
    precision: 6,
    scale: 2,
  })
    .notNull()
    .default('35.00'),
  defaultVatPct: numeric('default_vat_pct', { precision: 6, scale: 2 })
    .notNull()
    .default('7.50'),
  defaultAitPct: numeric('default_ait_pct', { precision: 6, scale: 2 })
    .notNull()
    .default('5.00'),
  isDefault: boolean('is_default').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const signatories = pgTable(
  'signatories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull(),
    fullName: text('full_name').notNull(),
    designation: text('designation').notNull(),
    companyLabel: text('company_label').notNull().default('AMO Green Energy Limited'),
    signatureUrl: text('signature_url'),
    defaultDocTypes: jsonb('default_doc_types').$type<DocType[]>().notNull().default([]),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('signatories_code_uidx').on(table.code)]
);

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: userRoleEnum('role').notNull().default('sales_engineer'),
    isActive: boolean('is_active').notNull().default(true),
    mustResetPassword: boolean('must_reset_password').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('users_email_uidx').on(table.email)]
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('sessions_token_hash_uidx').on(table.tokenHash),
    index('sessions_user_id_idx').on(table.userId),
  ]
);

export const clients = pgTable(
  'clients',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    normalizedName: text('normalized_name').notNull(),
    address: text('address').notNull().default(''),
    contactPerson: text('contact_person'),
    phone: text('phone'),
    email: text('email'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('clients_normalized_name_uidx').on(table.normalizedName),
    index('clients_name_idx').on(table.name),
  ]
);

export const catalogItems = pgTable(
  'catalog_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    itemCode: text('item_code').notNull(),
    source: catalogSourceEnum('source').notNull().default('foreign'),
    category: catalogCategoryEnum('category').notNull().default('FDS'),
    make: text('make'),
    model: text('model'),
    approvals: text('approvals'),
    hsCode: text('hs_code'),
    origin: text('origin'),
    netWeightKg: numeric('net_weight_kg', { precision: 10, scale: 3 }),
    unit: text('unit').notNull().default('Nos'),
    descriptionHtml: text('description_html').notNull(),
    descriptionText: text('description_text').notNull(),
    poPrice: numeric('po_price', { precision: 14, scale: 2 }),
    offerPrice: numeric('offer_price', { precision: 14, scale: 2 }),
    installPrice: numeric('install_price', { precision: 14, scale: 2 }),
    pricingRule: pricingRuleEnum('pricing_rule').notNull().default('standard'),
    isOutdated: boolean('is_outdated').notNull().default(false),
    outdatedReason: text('outdated_reason'),
    sourceFile: text('source_file'),
    priceDate: text('price_date'),
    embedding: vector384('embedding'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('catalog_items_item_code_uidx').on(table.itemCode),
    index('catalog_items_source_category_idx').on(table.source, table.category),
    index('catalog_items_hs_code_idx').on(table.hsCode),
    index('catalog_items_model_idx').on(table.model),
    index('catalog_items_is_outdated_idx').on(table.isOutdated),
  ]
);

export const tncTemplates = pgTable(
  'tnc_templates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    docType: docTypeEnum('doc_type').notNull(),
    code: text('code').notNull(),
    sectionTitle: text('section_title').notNull(),
    clausesJson: jsonb('clauses_json').$type<TncClause[]>().notNull().default([]),
    paymentScheduleJson: jsonb('payment_schedule_json')
      .$type<PaymentScheduleRow[]>()
      .notNull()
      .default([]),
    isActive: boolean('is_active').notNull().default(true),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('tnc_templates_code_uidx').on(table.code)]
);

export const coverAssets = pgTable(
  'cover_assets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    title: text('title').notNull(),
    category: catalogCategoryEnum('category').notNull().default('FDS'),
    filename: text('filename').notNull(),
    storageKey: text('storage_key').notNull(),
    mimeType: text('mime_type').notNull().default('application/pdf'),
    thumbnailUrl: text('thumbnail_url'),
    isActive: boolean('is_active').notNull().default(true),
    uploadedById: uuid('uploaded_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('cover_assets_storage_key_uidx').on(table.storageKey),
    index('cover_assets_category_idx').on(table.category),
  ]
);

export const projects = pgTable(
  'projects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectCode: text('project_code').notNull(),
    title: text('title').notNull(),
    siteAddress: text('site_address'),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id, { onDelete: 'restrict' }),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    categories: jsonb('categories').$type<string[]>().notNull().default([]),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('projects_project_code_uidx').on(table.projectCode),
    index('projects_client_id_idx').on(table.clientId),
    index('projects_owner_id_idx').on(table.ownerId),
  ]
);

export const documents = pgTable(
  'documents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    parentDocId: uuid('parent_doc_id'),
    docType: docTypeEnum('doc_type').notNull(),
    baseRef: text('base_ref').notNull(),
    version: integer('version').notNull().default(1),
    fullRef: text('full_ref').notNull(),
    title: text('title').notNull(),
    status: docStatusEnum('status').notNull().default('draft'),
    issueDate: date('issue_date').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    signatoryId: uuid('signatory_id').references(() => signatories.id, {
      onDelete: 'set null',
    }),
    coverAssetId: uuid('cover_asset_id').references(() => coverAssets.id, {
      onDelete: 'set null',
    }),
    paymentTerm: paymentTermEnum('payment_term').notNull().default('ADVANCE_TT'),
    fxRate: numeric('fx_rate', { precision: 10, scale: 4 }).notNull().default('122.0000'),
    customsDutyPct: numeric('customs_duty_pct', { precision: 6, scale: 2 })
      .notNull()
      .default('35.00'),
    vatPct: numeric('vat_pct', { precision: 6, scale: 2 }).notNull().default('7.50'),
    vatManual: boolean('vat_manual').notNull().default(false),
    aitPct: numeric('ait_pct', { precision: 6, scale: 2 }).notNull().default('5.00'),
    aitManual: boolean('ait_manual').notNull().default(false),
    notes: text('notes'),
    grandTotalUsd: numeric('grand_total_usd', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    grandTotalBdt: numeric('grand_total_bdt', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    snapshotJson: jsonb('snapshot_json').$type<Record<string, unknown> | null>(),
    createdById: uuid('created_by_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('documents_full_ref_uidx').on(table.fullRef),
    index('documents_project_id_idx').on(table.projectId),
    index('documents_doc_type_status_idx').on(table.docType, table.status),
    index('documents_parent_doc_id_idx').on(table.parentDocId),
  ]
);

export const documentItems = pgTable(
  'document_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    sectionName: text('section_name').notNull().default('Section 1: Primary Material Details'),
    sortOrder: integer('sort_order').notNull().default(0),
    catalogItemId: uuid('catalog_item_id').references(() => catalogItems.id, {
      onDelete: 'set null',
    }),
    itemCode: text('item_code'),
    descriptionHtml: text('description_html').notNull(),
    hsCode: text('hs_code'),
    origin: text('origin'),
    netWeightKg: numeric('net_weight_kg', { precision: 10, scale: 3 }),
    qty: numeric('qty', { precision: 12, scale: 3 }).notNull().default('1.000'),
    unit: text('unit').notNull().default('Nos'),
    poUnitUsd: numeric('po_unit_usd', { precision: 14, scale: 2 }),
    foreignUnitUsd: numeric('foreign_unit_usd', { precision: 14, scale: 2 }),
    localUnitBdt: numeric('local_unit_bdt', { precision: 14, scale: 2 }),
    installUnitBdt: numeric('install_unit_bdt', { precision: 14, scale: 2 }),
    deliveredQty: numeric('delivered_qty', { precision: 12, scale: 3 })
      .notNull()
      .default('0.000'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('document_items_document_id_idx').on(table.documentId),
    index('document_items_catalog_item_id_idx').on(table.catalogItemId),
  ]
);

export const documentShares = pgTable(
  'document_shares',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    sharedWithUserId: uuid('shared_with_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    permission: sharePermissionEnum('permission').notNull().default('view'),
    sharedById: uuid('shared_by_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('document_shares_doc_user_uidx').on(
      table.documentId,
      table.sharedWithUserId
    ),
  ]
);

export const reviewRequests = pgTable(
  'review_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    requestedById: uuid('requested_by_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    reviewerId: uuid('reviewer_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    status: reviewStatusEnum('status').notNull().default('pending'),
    requestNote: text('request_note'),
    decisionNote: text('decision_note'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('review_requests_document_id_idx').on(table.documentId),
    index('review_requests_status_idx').on(table.status),
  ]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: text('actor_email'),
    actorRole: text('actor_role'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('audit_logs_entity_idx').on(table.entityType, table.entityId),
    index('audit_logs_created_at_idx').on(table.createdAt),
  ]
);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    linkUrl: text('link_url'),
    isRead: boolean('is_read').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('notifications_user_read_idx').on(table.userId, table.isRead),
    index('notifications_created_at_idx').on(table.createdAt),
  ]
);

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    senderId: uuid('sender_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    recipientEmail: text('recipient_email').notNull(), // email or "all" for admin broadcast
    body: text('body').notNull(),
    attachmentName: text('attachment_name'),
    attachmentKey: text('attachment_key'),
    attachmentMime: text('attachment_mime'),
    attachmentSizeBytes: integer('attachment_size_bytes'),
    isRead: boolean('is_read').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('chat_messages_sender_recipient_idx').on(
      table.senderId,
      table.recipientEmail
    ),
    index('chat_messages_created_at_idx').on(table.createdAt),
  ]
);
