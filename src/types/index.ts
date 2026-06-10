export enum ParticipantRole {
  DATA_PROVIDER = 'DATA_PROVIDER',
  PLATFORM = 'PLATFORM',
  CHANNEL = 'CHANNEL',
  DATA_PROCESSOR = 'DATA_PROCESSOR',
  OTHER = 'OTHER'
}

export enum SharingStatus {
  PENDING = 'PENDING',
  PREVIEWED = 'PREVIEWED',
  CONFIRMED = 'CONFIRMED',
  SETTLED = 'SETTLED',
  CANCELLED = 'CANCELLED',
  RECALCULATED = 'RECALCULATED'
}

export enum ErrorCode {
  INVALID_AMOUNT = 'INVALID_AMOUNT',
  INVALID_RATIO = 'INVALID_RATIO',
  RATIO_NOT_100 = 'RATIO_NOT_100',
  NEGATIVE_AMOUNT = 'NEGATIVE_AMOUNT',
  ORDER_NOT_FOUND = 'ORDER_NOT_FOUND',
  DUPLICATE_CONFIRM = 'DUPLICATE_CONFIRM',
  INVALID_STATUS = 'INVALID_STATUS',
  PARTICIPANT_NOT_FOUND = 'PARTICIPANT_NOT_FOUND',
  BATCH_NOT_FOUND = 'BATCH_NOT_FOUND',
  CALCULATION_ERROR = 'CALCULATION_ERROR',
  INVALID_PARAMETER = 'INVALID_PARAMETER',
  IDEMPOTENT_BATCH_EXISTS = 'IDEMPOTENT_BATCH_EXISTS',
  NO_DATA = 'NO_DATA',
  SETTLEMENT_NOT_FOUND = 'SETTLEMENT_NOT_FOUND',
  SETTLEMENT_ALREADY_CONFIRMED = 'SETTLEMENT_ALREADY_CONFIRMED',
  SETTLEMENT_ENTRY_NOT_FOUND = 'SETTLEMENT_ENTRY_NOT_FOUND',
  SETTLEMENT_EXISTS_FOR_BATCH = 'SETTLEMENT_EXISTS_FOR_BATCH',
  PAYMENT_PLAN_NOT_FOUND = 'PAYMENT_PLAN_NOT_FOUND',
  INVALID_PAYMENT_STATUS = 'INVALID_PAYMENT_STATUS',
  AMOUNT_MISMATCH = 'AMOUNT_MISMATCH'
}

export enum PaymentStatus {
  PENDING = 'PENDING',
  PAID = 'PAID',
  FAILED = 'FAILED',
  CANCELLED = 'CANCELLED'
}

export interface PaymentPlanItem {
  planId: string;
  settlementId: string;
  participantId: string;
  participantName: string;
  role: ParticipantRole;
  orderIds: string[];
  orderCount: number;
  baseAmount: number;
  totalDeduction: number;
  preTaxAmount: number;
  taxAmount: number;
  afterTaxAmount: number;
  finalAmount: number;
  paidAmount: number;
  unpaidAmount: number;
  paymentStatus: PaymentStatus;
  paymentNo?: string;
  paymentTime?: Date;
  paymentFailReason?: string;
  generatedAt: Date;
  updatedAt: Date;
  operator?: string;
  remarks?: string;
}

export interface PaymentPlan {
  planId: string;
  settlementId: string;
  title: string;
  totalItems: number;
  totalAmount: number;
  totalTax: number;
  totalDeduction: number;
  totalActualPayment: number;
  totalPaid: number;
  totalUnpaid: number;
  items: PaymentPlanItem[];
  generatedAt: Date;
  operator?: string;
  remarks?: string;
}

export interface RegisterPaymentRequest {
  planId: string;
  participantId: string;
  paymentNo: string;
  paymentAmount: number;
  paymentTime?: Date;
  operator?: string;
  remarks?: string;
}

export interface MarkPaymentFailedRequest {
  planId: string;
  participantId: string;
  failReason: string;
  operator?: string;
  remarks?: string;
}

export interface ParticipantSettlementDetail {
  participantId: string;
  participantName: string;
  role: ParticipantRole;
  settlementId: string;
  settlementStatus: SettlementStatus;
  orderIds: string[];
  orderCount: number;
  baseAmount: number;
  totalDeduction: number;
  preTaxAmount: number;
  taxAmount: number;
  afterTaxAmount: number;
  finalAmount: number;
  isReversed: boolean;
  reversedBy?: string;
  reversedAt?: Date;
  settlementTime?: Date;
  operator?: string;
}

export interface ParticipantSettlementDetailQuery {
  participantId: string;
  orderId?: string;
  batchId?: string;
  settlementId?: string;
  startDate?: Date;
  endDate?: Date;
  includeReversed?: boolean;
}

export interface GenerateSettlementResult {
  success: boolean;
  settlement?: SettlementOrder;
  error?: SharingError;
  isIdempotent: boolean;
  isExisting: boolean;
  existingSettlementStatus?: SettlementStatus;
  message?: string;
}

export interface AmountLinkItem {
  orderId: string;
  productName: string;
  orderAmount: number;
  channelFee: number;
  serviceFee: number;
  distributableAmount: number;
  participantId: string;
  participantName: string;
  preTaxAmount: number;
  taxAmount: number;
  afterTaxAmount: number;
  settlementId?: string;
  settlementStatus?: SettlementStatus;
  settledAmount?: number;
  paymentPlanId?: string;
  paymentStatus?: PaymentStatus;
  paidAmount?: number;
  unpaidAmount?: number;
  paymentNo?: string;
  paymentTime?: Date;
}

export interface AmountLinkSummary {
  totalOrders: number;
  totalOrderAmount: number;
  totalChannelFee: number;
  totalServiceFee: number;
  totalDistributable: number;
  totalPreTax: number;
  totalTax: number;
  totalAfterTax: number;
  totalSettled: number;
  totalUnsettled: number;
  totalPaid: number;
  totalUnpaid: number;
  verification: {
    distributableMatches: boolean;
    settlementMatches: boolean;
    paymentMatches: boolean;
    details: string[];
  };
}

export interface AmountLinkExportResult {
  summary: AmountLinkSummary;
  items: AmountLinkItem[];
  content: string;
  generatedAt: Date;
}

export interface Participant {
  id: string;
  name: string;
  role: ParticipantRole;
  taxRate: number;
  bankAccount?: string;
  contactInfo?: string;
}

export interface ParticipantConfig {
  participantId: string;
  ratio: number;
  fixedAmount?: number;
  priority?: number;
}

export interface DeductionItem {
  type: string;
  name: string;
  amount: number;
  description: string;
}

export interface ParticipantSharingResult {
  participantId: string;
  participantName: string;
  role: ParticipantRole;
  baseAmount: number;
  deductions: DeductionItem[];
  totalDeduction: number;
  preTaxAmount: number;
  taxAmount: number;
  taxRate: number;
  afterTaxAmount: number;
  finalAmount: number;
  ratio: number;
  remarks?: string;
}

export interface SharingPreviewResult {
  orderId: string;
  totalAmount: number;
  channelFee: number;
  serviceFee: number;
  distributableAmount: number;
  participantResults: ParticipantSharingResult[];
  totalTax: number;
  totalDeduction: number;
  settlementCycle: string;
  warnings: string[];
}

export interface SharingOrder {
  orderId: string;
  batchId?: string;
  productId: string;
  productName: string;
  totalAmount: number;
  channelFee: number;
  serviceFee: number;
  distributableAmount: number;
  participantConfigs: ParticipantConfig[];
  settlementCycle: string;
  status: SharingStatus;
  createdAt: Date;
  previewResult?: SharingPreviewResult;
  confirmedAt?: Date;
  settledAt?: Date;
  cancelledAt?: Date;
  remarks?: string;
}

export interface RegisterOrderRequest {
  orderId: string;
  batchId?: string;
  productId: string;
  productName: string;
  totalAmount: number;
  channelFee: number;
  serviceFee: number;
  participantConfigs: ParticipantConfig[];
  settlementCycle: string;
  remarks?: string;
}

export interface ConfirmRequest {
  orderId: string;
  operator?: string;
  confirmRemark?: string;
}

export interface CancelRequest {
  orderId: string;
  operator?: string;
  cancelReason: string;
}

export interface SharingError {
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

export interface SharingResponse<T> {
  success: boolean;
  data?: T;
  error?: SharingError;
  timestamp: Date;
}

export interface BatchSummary {
  batchId: string;
  orderCount: number;
  totalAmount: number;
  totalChannelFee: number;
  totalServiceFee: number;
  totalDistributableAmount: number;
  totalTax: number;
  participantSummaries: {
    participantId: string;
    participantName: string;
    totalAmount: number;
    orderCount: number;
  }[];
  status: string;
  createdAt: Date;
}

export interface ReconciliationSummary {
  batchId?: string;
  startDate: Date;
  endDate: Date;
  totalOrders: number;
  totalAmount: number;
  totalChannelFee: number;
  totalServiceFee: number;
  totalDistributable: number;
  totalTax: number;
  participantBreakdown: {
    participantId: string;
    participantName: string;
    totalPreTax: number;
    totalTax: number;
    totalAfterTax: number;
    orderCount: number;
  }[];
  statusSummary: Record<SharingStatus, number>;
  generatedAt: Date;
}

export enum BatchConfirmCategory {
  SUCCESS = 'SUCCESS',
  DUPLICATE = 'DUPLICATE',
  CANCELLED = 'CANCELLED',
  FAILED = 'FAILED',
  NOT_FOUND = 'NOT_FOUND'
}

export enum ReconciliationGroupBy {
  PARTICIPANT = 'PARTICIPANT',
  ROLE = 'ROLE',
  SETTLEMENT_CYCLE = 'SETTLEMENT_CYCLE',
  BATCH = 'BATCH',
  STATUS = 'STATUS'
}

export interface ReconciliationGroupKey {
  participantId?: string;
  participantName?: string;
  role?: ParticipantRole;
  settlementCycle?: string;
  batchId?: string;
  status?: SharingStatus;
}

export interface ReconciliationGroupItem {
  groupKey: ReconciliationGroupKey;
  groupName: string;
  orderCount: number;
  totalAmount: number;
  totalChannelFee: number;
  totalServiceFee: number;
  totalDistributable: number;
  totalPreTax: number;
  totalTax: number;
  totalAfterTax: number;
  totalDeduction: number;
  orders: {
    orderId: string;
    orderAmount: number;
    preTaxAmount: number;
    taxAmount: number;
    afterTaxAmount: number;
    status: SharingStatus;
    productName: string;
  }[];
}

export interface DetailedReconciliation {
  summary: ReconciliationSummary;
  groupBy: ReconciliationGroupBy;
  groups: ReconciliationGroupItem[];
  financialSummaryText: string;
  verification: {
    amountMatches: boolean;
    taxMatches: boolean;
    details: string[];
  };
}

export interface FinancialSummary {
  title: string;
  period: string;
  lines: {
    label: string;
    amount: number;
    indent?: number;
  }[];
  totalLine: {
    label: string;
    amount: number;
  };
  footer?: string[];
}

export enum OperationType {
  REGISTER = 'REGISTER',
  PREVIEW = 'PREVIEW',
  CONFIRM = 'CONFIRM',
  CANCEL = 'CANCEL',
  RECALCULATE = 'RECALCULATE',
  SETTLE = 'SETTLE',
  UPDATE_CONFIG = 'UPDATE_CONFIG'
}

export interface AuditLogEntry {
  logId: string;
  orderId: string;
  operationType: OperationType;
  operator?: string;
  operationTime: Date;
  previousStatus: SharingStatus;
  newStatus: SharingStatus;
  remarks?: string;
  details?: Record<string, unknown>;
}

export interface AuditLogQueryResult {
  orderId: string;
  logs: AuditLogEntry[];
}

export interface BatchConfirmRequest {
  orderIds?: string[];
  batchId?: string;
  idempotentKey?: string;
  operator?: string;
  confirmRemark?: string;
}

export interface BatchConfirmItemResult {
  orderId: string;
  success: boolean;
  finalStatus: SharingStatus | 'NOT_FOUND';
  category: BatchConfirmCategory;
  errorMessage?: string;
  error?: SharingError;
  confirmedAt?: Date;
}

export interface BatchConfirmResult {
  batchId?: string;
  idempotentKey?: string;
  isIdempotent: boolean;
  totalCount: number;
  successCount: number;
  failedCount: number;
  items: BatchConfirmItemResult[];
  groupedResults: Record<BatchConfirmCategory, BatchConfirmItemResult[]>;
  operator?: string;
  completedAt: Date;
}

export enum CsvExportType {
  ORDER_LEVEL = 'ORDER_LEVEL',
  PARTICIPANT_LEVEL = 'PARTICIPANT_LEVEL',
  SETTLEMENT_LEVEL = 'SETTLEMENT_LEVEL'
}

export enum SettlementStatus {
  DRAFT = 'DRAFT',
  PENDING = 'PENDING',
  CONFIRMED = 'CONFIRMED',
  CANCELLED = 'CANCELLED'
}

export enum SettlementEntryType {
  CONFIRM = 'CONFIRM',
  CANCEL = 'CANCEL',
  RECALCULATE = 'RECALCULATE',
  SETTLE = 'SETTLE'
}

export interface SettlementOrderParticipantItem {
  participantId: string;
  participantName: string;
  role: ParticipantRole;
  baseAmount: number;
  totalDeduction: number;
  preTaxAmount: number;
  taxAmount: number;
  taxRate: number;
  afterTaxAmount: number;
  finalAmount: number;
  orderCount: number;
  orderIds: string[];
}

export interface SettlementOrderOrderItem {
  orderId: string;
  productId: string;
  productName: string;
  orderAmount: number;
  channelFee: number;
  serviceFee: number;
  distributableAmount: number;
  taxAmount: number;
  totalDeduction: number;
  actualPayment: number;
  status: SharingStatus;
  participantBreakdown: {
    participantId: string;
    participantName: string;
    preTaxAmount: number;
    taxAmount: number;
    afterTaxAmount: number;
  }[];
}

export interface SettlementOrder {
  settlementId: string;
  batchId?: string;
  settlementCycle?: string;
  title: string;
  status: SettlementStatus;
  totalOrders: number;
  totalAmount: number;
  totalChannelFee: number;
  totalServiceFee: number;
  totalDistributable: number;
  totalDeduction: number;
  totalTax: number;
  totalActualPayment: number;
  participantItems: SettlementOrderParticipantItem[];
  orderItems: SettlementOrderOrderItem[];
  generatedAt: Date;
  confirmedAt?: Date;
  cancelledAt?: Date;
  operator?: string;
  remarks?: string;
}

export interface SettlementEntry {
  entryId: string;
  settlementId?: string;
  orderId: string;
  participantId?: string;
  batchId?: string;
  entryType: SettlementEntryType;
  amount: number;
  taxAmount: number;
  deductionAmount: number;
  previousStatus: SharingStatus;
  newStatus: SharingStatus;
  operator?: string;
  operationTime: Date;
  remarks?: string;
  reversedBy?: string;
  reversedAt?: Date;
}

export interface SettlementEntryQuery {
  orderId?: string;
  participantId?: string;
  batchId?: string;
  settlementId?: string;
  entryType?: SettlementEntryType;
  startDate?: Date;
  endDate?: Date;
}

export interface GenerateSettlementRequest {
  settlementId?: string;
  batchId?: string;
  settlementCycle?: string;
  title?: string;
  idempotentKey?: string;
  operator?: string;
  remarks?: string;
}

export interface ConfirmSettlementRequest {
  settlementId: string;
  operator?: string;
  confirmRemark?: string;
}

export interface RecalculateRequest {
  orderId: string;
  operator?: string;
  remark?: string;
}

export interface CsvExportOptions {
  type: CsvExportType;
  includeHeader?: boolean;
  delimiter?: string;
  emptyMessage?: string;
}

export interface CsvExportResult {
  content: string;
  rowCount: number;
  type: CsvExportType;
  generatedAt: Date;
}
