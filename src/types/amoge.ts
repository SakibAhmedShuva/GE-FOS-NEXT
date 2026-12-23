/**
 * Shared TypeScript contracts for AMOGE Commercial Operations Platform.
 * Imported across Track 1 (Backend/API), Track 2 (UI/BOQ Workbench), and Track 3 (PDF/Excel Engines).
 */

export type UserRole = 'admin' | 'bd_manager' | 'sales_engineer' | 'accounts' | 'viewer';

export type DocType = 'FO' | 'PI' | 'PO' | 'WO' | 'CHALLAN' | 'DN';

export type DocStatus =
  | 'draft'
  | 'in_review'
  | 'approved'
  | 'sent'
  | 'delivered'
  | 'cancelled';

export type PaymentTerm = 'LC_AT_SIGHT' | 'ADVANCE_TT';

export type RoundingMode = 'whole' | 'half' | 'ten';

export type CatalogSource = 'foreign' | 'local';

export type CatalogCategory = 'FDS' | 'FPS' | 'FD' | 'FC' | 'MISC';

export type PricingRule = 'standard' | 'half_list_fd';

export type ReviewStatus = 'pending' | 'approved' | 'changes_requested' | 'rejected';

export type SharePermission = 'view' | 'edit';

export interface SafeUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  mustResetPassword: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CompanyProfileDTO {
  id: string;
  legalName: string;
  shortName: string;
  addressLine: string;
  headerPhone: string;
  footerPhone: string;
  email: string;
  website: string;
  logoUrl: string | null;
  primaryHex: string;
  accentHex: string;
  defaultFxRate: number;
  defaultCustomsDutyPct: number;
  defaultVatPct: number;
  defaultAitPct: number;
  isDefault: boolean;
  updatedAt: string;
}

export interface SignatoryDTO {
  id: string;
  code: string;
  fullName: string;
  designation: string;
  companyLabel: string;
  signatureUrl: string | null;
  defaultDocTypes: DocType[];
  isActive: boolean;
}

export interface TncClause {
  label: string;
  body: string;
}

export interface PaymentScheduleRow {
  milestone: string;
  percentage: number;
  description: string;
}

export interface TncTemplateDTO {
  id: string;
  docType: DocType;
  code: string;
  sectionTitle: string;
  clauses: TncClause[];
  paymentSchedule: PaymentScheduleRow[];
  isActive: boolean;
  version: number;
}

export interface ClientDTO {
  id: string;
  name: string;
  address: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CatalogItemDTO {
  id: string;
  itemCode: string;
  source: CatalogSource;
  category: CatalogCategory;
  make: string | null;
  model: string | null;
  approvals: string | null;
  hsCode: string | null;
  origin: string | null;
  netWeightKg: number | null;
  unit: string;
  descriptionHtml: string;
  descriptionText: string;
  /** Admin-only: stripped from non-admin API responses */
  poPrice?: number | null;
  offerPrice: number | null;
  installPrice: number | null;
  pricingRule: PricingRule;
  isActive: boolean;
  relevanceScore?: number;
}

export interface DocumentItemDTO {
  id?: string;
  documentId?: string;
  sectionName: string;
  sortOrder: number;
  catalogItemId?: string | null;
  itemCode?: string | null;
  descriptionHtml: string;
  hsCode?: string | null;
  origin?: string | null;
  netWeightKg?: number | null;
  qty: number;
  unit: string;
  /** Admin-only: stripped from non-admin API responses */
  poUnitUsd?: number | null;
  foreignUnitUsd: number | null;
  localUnitBdt: number | null;
  installUnitBdt: number | null;
  deliveredQty: number;
  /** Computed client-safe margin field (admin-only) */
  marginPct?: number | null;
}

export interface DocumentSnapshot {
  company: Pick<
    CompanyProfileDTO,
    'legalName' | 'shortName' | 'addressLine' | 'headerPhone' | 'footerPhone' | 'email' | 'website' | 'logoUrl' | 'primaryHex' | 'accentHex'
  >;
  signatory: Pick<SignatoryDTO, 'code' | 'fullName' | 'designation' | 'companyLabel' | 'signatureUrl'> | null;
  client: Pick<ClientDTO, 'id' | 'name' | 'address' | 'contactPerson' | 'phone' | 'email'>;
  tncClauses: TncClause[];
  paymentSchedule: PaymentScheduleRow[];
  issueDateFormatted: string;
  amountInWordsUsd: string;
  amountInWordsBdt: string;
  frozenAt: string;
  frozenByUserId: string;
}

export interface DocumentDTO {
  id: string;
  projectId: string;
  parentDocId: string | null;
  docType: DocType;
  baseRef: string;
  version: number;
  fullRef: string;
  title: string;
  status: DocStatus;
  issueDate: string;
  sentAt: string | null;
  signatoryId: string | null;
  coverAssetId: string | null;
  paymentTerm: PaymentTerm;
  fxRate: number;
  customsDutyPct: number;
  vatPct: number;
  vatManual: boolean;
  aitPct: number;
  aitManual: boolean;
  notes: string | null;
  grandTotalUsd: number;
  grandTotalBdt: number;
  snapshotJson: DocumentSnapshot | null;
  items?: DocumentItemDTO[];
  createdById: string;
  updatedAt: string;
  createdAt: string;
}

export interface ProjectDTO {
  id: string;
  projectCode: string;
  title: string;
  siteAddress: string | null;
  clientId: string;
  client?: ClientDTO;
  ownerId: string;
  ownerName?: string;
  categories: CatalogCategory[];
  status: string;
  documentCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface CoverAssetDTO {
  id: string;
  title: string;
  category: CatalogCategory;
  filename: string;
  storageKey: string;
  mimeType: string;
  thumbnailUrl: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface ReviewRequestDTO {
  id: string;
  documentId: string;
  documentRef?: string;
  documentTitle?: string;
  requestedById: string;
  requestedByName?: string;
  reviewerId: string | null;
  reviewerName?: string | null;
  status: ReviewStatus;
  requestNote: string | null;
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationDTO {
  id: string;
  userId: string;
  type: string;
  title: string;
  body: string;
  linkUrl: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface ChatMessageDTO {
  id: string;
  senderId: string;
  senderName?: string;
  senderEmail?: string;
  recipientEmail: string; // email address or "all" for admin broadcast
  body: string;
  attachmentName: string | null;
  attachmentKey: string | null;
  attachmentMime: string | null;
  attachmentSizeBytes: number | null;
  isRead: boolean;
  createdAt: string;
}

export interface AuditLogDTO {
  id: string;
  actorId: string | null;
  actorEmail: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface FireDoorBundleInput {
  listPriceUsd: number;
  rating: 'UL-120' | 'UL-180';
  leafType: 'single' | 'double';
  widthMm: number;
  heightMm: number;
  qty: number;
  model?: string;
  brand?: string;
  origin?: string;
  vpUnitPriceUsd?: number;
  emdhUnitPriceUsd?: number;
}

export interface FireDoorBundleResult {
  fireRatingLabel: '2-Hour' | '3-Hour';
  supplyUnitPriceUsd: number;
  vpCountPerDoor: number;
  emdhCountPerDoor: number;
  totalVpQty: number;
  totalEmdhQty: number;
  items: DocumentItemDTO[];
  totalSupplyUsd: number;
}

export type QAIssueSeverity = 'error' | 'warning';

export interface QAIssue {
  code: string;
  severity: QAIssueSeverity;
  message: string;
  itemIndex?: number;
  field?: string;
}

export interface QAReport {
  ok: boolean;
  errorCount: number;
  warningCount: number;
  issues: QAIssue[];
  recommendedPaymentTerm: PaymentTerm;
  checkedAt: string;
}

export interface CopilotParsedItem {
  rawDescription: string;
  model: string | null;
  qty: number;
  unit: string;
  unitPrice: number | null;
  hsCode: string | null;
  matchedCatalogItem: CatalogItemDTO | null;
  confidence: number; // 0..100
  confidenceBand: 'high' | 'medium' | 'low';
}

export interface ApiResponse<T> {
  data?: T;
  error?: string;
  details?: unknown;
}
