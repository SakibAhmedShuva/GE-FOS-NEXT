export type UserRole =
  | 'admin'
  | 'bd_manager'
  | 'sales_engineer'
  | 'accounts'
  | 'viewer';

export type DocType = 'FO' | 'PI' | 'PO' | 'WO' | 'CHALLAN' | 'DN';

export type DocStatus =
  | 'draft'
  | 'in_review'
  | 'approved'
  | 'sent'
  | 'delivered'
  | 'cancelled';

export type SystemCategory = 'FDS' | 'FPS' | 'FD' | 'FC' | 'MISC';

export type PaymentTerm = 'LC_AT_SIGHT' | 'ADVANCE_TT';

export type RoundingMode = 'none' | 'int' | 'half' | 'ten';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  mustResetPassword?: boolean;
}

export interface ClientRecord {
  id: string;
  name: string;
  address: string;
  contactPerson?: string;
  phone?: string;
  email?: string;
}

export interface CompanyProfile {
  id: string;
  legalName: string;
  addressLine: string;
  headerPhone: string;
  footerPhone: string;
  email: string;
  website: string;
  logoUrl?: string | null;
  primaryHex: string;
  accentHex: string;
  defaultFxRate: number;
  defaultCustomsDutyPct: number;
}

export interface Signatory {
  id: string;
  code: string;
  fullName: string;
  designation: string;
  companyLabel: string;
  signatureUrl?: string | null;
  defaultDocTypes: DocType[];
}

export interface TncTemplate {
  id: string;
  docType: DocType;
  sectionTitle: string;
  clauses: string[];
  paymentSchedule: Array<{ milestone: string; percentage: number; note?: string }>;
  isActive: boolean;
  version: number;
}

export interface CoverAsset {
  id: string;
  title: string;
  category: SystemCategory;
  thumbnailUrl: string;
  pdfUrl: string;
  filename: string;
  uploadedAt: string;
}

export interface CatalogItem {
  id: string;
  itemCode: string;
  source: 'foreign' | 'local';
  category: SystemCategory;
  make: string;
  model: string;
  approvals: string;
  hsCode: string;
  origin: string;
  netWeightKg: number | null;
  unit: string;
  descriptionHtml: string;
  descriptionText: string;
  poPrice?: number | null; // Stripped by server for non-admins
  offerPrice: number;
  installPrice: number;
  pricingRule: 'standard' | 'half_list_fd';
  isOutdated?: boolean;
  outdatedReason?: string | null;
  sourceFile?: string | null;
  priceDate?: string | null;
  updatedAt?: string;
}

export interface DocumentItem {
  id: string;
  documentId?: string;
  sectionName: string;
  sortOrder: number;
  catalogItemId?: string | null;
  itemCode: string;
  descriptionHtml: string;
  hsCode: string;
  origin: string;
  netWeightKg: number | null;
  qty: number;
  unit: string;
  poUnitUsd?: number | null; // Admin-only
  foreignUnitUsd: number;
  localUnitBdt: number;
  installUnitBdt: number;
  markupPct: number;
  deliveredQty: number;
  previouslyDeliveredQty?: number;
}

export interface DocumentRecord {
  id: string;
  projectId: string;
  parentDocId?: string | null;
  docType: DocType;
  baseRef: string;
  version: number;
  fullRef: string;
  status: DocStatus;
  issueDate: string; // YYYY-MM-DD
  sentAt?: string | null;
  signatoryId?: string | null;
  coverAssetId?: string | null;
  paymentTerm: PaymentTerm;
  paymentTermOverride?: boolean;
  fxRate: number;
  customsDutyPct: number;
  vatMode: 'auto' | 'manual';
  vatPct: number;
  vatManualAmount: number;
  aitMode: 'auto' | 'manual';
  aitPct: number;
  aitManualAmount: number;
  globalMarkupPct: number;
  roundingMode: RoundingMode;
  grandTotalUsd: number;
  grandTotalBdt: number;
  notes?: string;
  supplierName?: string;
  supplierAddress?: string;
  supplierContact?: string;
  subcontractorName?: string;
  woMilestones?: Array<{ label: string; pct: number; amountBdt: number; dueDate: string }>;
  dnMilestonePct?: number;
  dnBillAmountBdt?: number;
  dnBillNo?: string;
  client?: ClientRecord;
  items: DocumentItem[];
  updatedAt?: string;
}

export interface ProjectSummary {
  id: string;
  projectCode: string;
  title: string;
  clientId: string;
  clientName: string;
  siteAddress?: string;
  ownerId: string;
  ownerName: string;
  categories: SystemCategory[];
  status: 'active' | 'won' | 'on_hold' | 'closed';
  latestOfferRef?: string;
  latestOfferValueUsd?: number;
  latestOfferValueBdt?: number;
  documentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectDetail extends ProjectSummary {
  client?: ClientRecord;
  documents: DocumentRecord[];
  shares?: Array<{ userId: string; name: string; email: string; access: 'view' | 'edit' }>;
}

export interface ReviewRequest {
  id: string;
  documentId: string;
  documentRef: string;
  docType: DocType;
  projectTitle: string;
  requesterName: string;
  requesterEmail: string;
  status: 'pending' | 'approved' | 'changes_requested';
  comment?: string;
  reviewerComment?: string;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationItem {
  id: string;
  type: 'chat' | 'review' | 'approval' | 'system';
  title: string;
  body: string;
  link?: string;
  read: boolean;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderEmail: string;
  recipient: string; // email or 'all'
  body: string;
  attachmentUrl?: string | null;
  attachmentName?: string | null;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorName: string;
  actorEmail: string;
  actorRole: UserRole;
  action: string;
  entityType: string;
  entityRef: string;
  details: string;
  ipAddress?: string;
  createdAt: string;
}

export interface CopilotParsedLine {
  id: string;
  rawText: string;
  description: string;
  model: string;
  qty: number;
  unit: string;
  extractedUnitPrice: number;
  hsCode: string;
  origin: string;
  confidence: 'high' | 'medium' | 'low';
  confidenceScore: number;
  matchedCatalogItemId?: string | null;
  matchedItemCode?: string | null;
  matchedOfferPrice?: number | null;
  selected: boolean;
}

export interface QaIssue {
  id: string;
  severity: 'error' | 'warning';
  code: string;
  message: string;
  rowIndex?: number;
  itemCode?: string;
}

export const SYSTEM_CATEGORIES: SystemCategory[] = ['FDS', 'FPS', 'FD', 'FC', 'MISC'];

export const ORIGIN_OPTIONS = ['UAE', 'UK', 'USA', 'Germany', 'Italy', 'China', 'Local (Bangladesh)'];

export const HS_CODE_SUGGESTIONS: Array<{ code: string; label: string }> = [
  { code: '8531.10.00', label: 'Smoke / Heat Detector / Burglar or Fire Alarm' },
  { code: '8531.80.00', label: 'FACP / Fire Alarm Control Panel / Dual Loop Card' },
  { code: '8541.29.00', label: 'Monitor / Control / Interface Module' },
  { code: '8512.30.00', label: 'Horn Strobe / Sounder / Beacon' },
  { code: '7308.30.00', label: 'Fire Rated Steel Doors & Frames' },
  { code: '8301.40.00', label: 'Fire Door Locks / Panic Bar / Hardware' },
  { code: '6306.90.00', label: 'Automatic Fire / Smoke Curtain' },
  { code: '8424.10.00', label: 'Fire Extinguishers / Suppression Cylinders' },
  { code: '8481.80.90', label: 'Fire Hydrant / Deluge / Alarm Check Valve' },
  { code: '8544.49.00', label: 'Fire Resistant Cable' },
];
