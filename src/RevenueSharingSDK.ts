import {
  Participant,
  ParticipantConfig,
  SharingOrder,
  SharingPreviewResult,
  SharingStatus,
  SharingResponse,
  SharingError,
  RegisterOrderRequest,
  ConfirmRequest,
  CancelRequest,
  BatchSummary,
  ReconciliationSummary,
  ErrorCode,
  BatchConfirmRequest,
  BatchConfirmResult,
  ReconciliationGroupBy,
  DetailedReconciliation,
  FinancialSummary,
  AuditLogEntry,
  CsvExportOptions,
  CsvExportResult,
  CsvExportType,
  SettlementOrder,
  SettlementEntry,
  SettlementEntryQuery,
  GenerateSettlementRequest,
  GenerateSettlementResult,
  ConfirmSettlementRequest,
  RecalculateRequest,
  PaymentPlan,
  PaymentStatus,
  RegisterPaymentRequest,
  MarkPaymentFailedRequest,
  ParticipantSettlementDetail,
  ParticipantSettlementDetailQuery,
  AmountLinkExportResult
} from './types';
import { SharingCalculator } from './engine/SharingCalculator';
import { ParticipantManager } from './managers/ParticipantManager';
import { OrderManager } from './managers/OrderManager';
import { ReconciliationManager } from './managers/ReconciliationManager';
import { AuditLogManager } from './managers/AuditLogManager';
import { SettlementManager } from './managers/SettlementManager';

export interface SDKOptions {
  defaultTaxRate?: number;
  enableValidation?: boolean;
}

export class RevenueSharingSDK {
  private calculator: SharingCalculator;
  private participantManager: ParticipantManager;
  private auditLogManager: AuditLogManager;
  private orderManager: OrderManager;
  private settlementManager: SettlementManager;
  private reconciliationManager: ReconciliationManager;
  private options: SDKOptions;

  constructor(options: SDKOptions = {}) {
    this.options = {
      defaultTaxRate: 6,
      enableValidation: true,
      ...options
    };

    this.calculator = new SharingCalculator();
    this.participantManager = new ParticipantManager();
    this.auditLogManager = new AuditLogManager();
    this.orderManager = new OrderManager(
      this.calculator,
      this.participantManager,
      this.auditLogManager
    );
    this.settlementManager = new SettlementManager(
      this.orderManager,
      this.participantManager,
      this.auditLogManager
    );
    this.reconciliationManager = new ReconciliationManager(
      this.orderManager,
      this.participantManager,
      this.settlementManager
    );
  }

  private success<T>(data: T): SharingResponse<T> {
    return {
      success: true,
      data,
      timestamp: new Date()
    };
  }

  private failure<T>(error: SharingError): SharingResponse<T> {
    return {
      success: false,
      error,
      timestamp: new Date()
    };
  }

  addParticipant(participant: Participant): SharingResponse<Participant> {
    const result = this.participantManager.addParticipant(participant);
    if (result.success) {
      const added = this.participantManager.getParticipant(participant.id);
      return this.success(added!);
    }
    return this.failure(result.error!);
  }

  batchAddParticipants(participants: Participant[]): SharingResponse<Participant[]> {
    const result = this.participantManager.batchAddParticipants(participants);
    if (result.success) {
      return this.success(this.participantManager.getAllParticipants());
    }
    return this.failure({
      code: ErrorCode.INVALID_PARAMETER,
      message: '批量添加参与方失败',
      details: { errors: result.errors }
    });
  }

  updateParticipant(
    id: string,
    updates: Partial<Participant>
  ): SharingResponse<Participant> {
    const result = this.participantManager.updateParticipant(id, updates);
    if (result.success) {
      const updated = this.participantManager.getParticipant(id);
      return this.success(updated!);
    }
    return this.failure(result.error!);
  }

  removeParticipant(id: string): SharingResponse<void> {
    const result = this.participantManager.removeParticipant(id);
    if (result.error) {
      return this.failure(result.error);
    }
    return this.success(undefined as void);
  }

  getParticipant(id: string): SharingResponse<Participant> {
    const participant = this.participantManager.getParticipant(id);
    if (!participant) {
      return this.failure({
        code: ErrorCode.PARTICIPANT_NOT_FOUND,
        message: `参与方 ${id} 不存在`,
        details: { participantId: id }
      });
    }
    return this.success(participant);
  }

  getAllParticipants(): SharingResponse<Participant[]> {
    return this.success(this.participantManager.getAllParticipants());
  }

  registerOrder(request: RegisterOrderRequest): SharingResponse<SharingOrder> {
    const result = this.orderManager.registerOrder(request);
    if (result.success && result.order) {
      return this.success(result.order);
    }
    return this.failure(result.error!);
  }

  previewSharing(orderId: string): SharingResponse<SharingPreviewResult> {
    const result = this.orderManager.previewSharing(orderId);
    if (result.success && result.result) {
      return this.success(result.result);
    }
    return this.failure(result.error!);
  }

  confirmSharing(request: ConfirmRequest): SharingResponse<SharingOrder> {
    const result = this.orderManager.confirmSharing(request);
    if (result.success && result.order) {
      return this.success(result.order);
    }
    return this.failure(result.error!);
  }

  batchConfirmSharing(request: BatchConfirmRequest): SharingResponse<BatchConfirmResult> {
    const result = this.orderManager.batchConfirmSharing(request);
    if (result.success && result.result) {
      return this.success(result.result);
    }
    return this.failure(result.error!);
  }

  cancelSharing(request: CancelRequest): SharingResponse<SharingOrder> {
    const result = this.orderManager.cancelSharing(request);
    if (result.success && result.order) {
      return this.success(result.order);
    }
    return this.failure(result.error!);
  }

  recalculateSharing(request: RecalculateRequest | string): SharingResponse<SharingPreviewResult> {
    let orderId: string;
    let operator: string | undefined;
    let remark: string | undefined;

    if (typeof request === 'string') {
      orderId = request;
    } else {
      orderId = request.orderId;
      operator = request.operator;
      remark = request.remark;
    }

    const result = this.orderManager.recalculateSharing(orderId, operator, remark);
    if (result.success && result.result) {
      return this.success(result.result);
    }
    return this.failure(result.error!);
  }

  generateSettlement(request: GenerateSettlementRequest): SharingResponse<GenerateSettlementResult> {
    const result = this.settlementManager.generateSettlement(request);
    if (result.success) {
      return this.success(result);
    }
    return this.failure(result.error!);
  }

  confirmSettlement(request: ConfirmSettlementRequest): SharingResponse<SettlementOrder> {
    const result = this.settlementManager.confirmSettlement(request);
    if (result.success && result.settlement) {
      return this.success(result.settlement);
    }
    return this.failure(result.error!);
  }

  cancelSettlement(settlementId: string, operator?: string, cancelReason?: string): SharingResponse<SettlementOrder> {
    const result = this.settlementManager.cancelSettlement(settlementId, operator, cancelReason);
    if (result.success && result.settlement) {
      return this.success(result.settlement);
    }
    return this.failure(result.error!);
  }

  getSettlement(settlementId: string): SharingResponse<SettlementOrder> {
    const result = this.settlementManager.getSettlement(settlementId);
    if (result.success && result.settlement) {
      return this.success(result.settlement);
    }
    return this.failure(result.error!);
  }

  getAllSettlements(): SharingResponse<SettlementOrder[]> {
    return this.success(this.settlementManager.getAllSettlements());
  }

  getSettlementsByBatch(batchId: string): SharingResponse<SettlementOrder[]> {
    return this.success(this.settlementManager.getSettlementsByBatch(batchId));
  }

  getSettlementsByCycle(settlementCycle: string): SharingResponse<SettlementOrder[]> {
    return this.success(this.settlementManager.getSettlementsByCycle(settlementCycle));
  }

  querySettlementEntries(query: SettlementEntryQuery): SharingResponse<SettlementEntry[]> {
    const result = this.settlementManager.querySettlementEntries(query);
    if (result.success && result.entries) {
      return this.success(result.entries);
    }
    return this.failure(result.error!);
  }

  getSettlementEntriesByOrder(orderId: string): SharingResponse<SettlementEntry[]> {
    const result = this.settlementManager.getSettlementEntriesByOrder(orderId);
    if (result.success && result.entries) {
      return this.success(result.entries);
    }
    return this.failure(result.error!);
  }

  getSettlementEntriesByParticipant(participantId: string): SharingResponse<SettlementEntry[]> {
    const result = this.settlementManager.getSettlementEntriesByParticipant(participantId);
    if (result.success && result.entries) {
      return this.success(result.entries);
    }
    return this.failure(result.error!);
  }

  getSettlementEntriesByBatch(batchId: string): SharingResponse<SettlementEntry[]> {
    const result = this.settlementManager.getSettlementEntriesByBatch(batchId);
    if (result.success && result.entries) {
      return this.success(result.entries);
    }
    return this.failure(result.error!);
  }

  exportSettlementSummary(
    startDate: Date,
    endDate: Date,
    batchId?: string,
    emptyMessage?: string
  ): SharingResponse<{ content: string; settlementCount: number; generatedAt: Date }> {
    const result = this.reconciliationManager.exportSettlementSummary(startDate, endDate, batchId, emptyMessage);
    if (result.success && result.result) {
      return this.success(result.result);
    }
    return this.failure(result.error!);
  }

  getParticipantSettlementDetails(
    query: ParticipantSettlementDetailQuery
  ): SharingResponse<ParticipantSettlementDetail[]> {
    const result = this.settlementManager.getParticipantSettlementDetails(query);
    if (result.success && result.details) {
      return this.success(result.details);
    }
    return this.failure(result.error!);
  }

  generatePaymentPlan(
    settlementId: string,
    operator?: string,
    remarks?: string
  ): SharingResponse<PaymentPlan> {
    const result = this.settlementManager.generatePaymentPlan(settlementId, operator, remarks);
    if (result.success && result.plan) {
      return this.success(result.plan);
    }
    return this.failure(result.error!);
  }

  registerPayment(request: RegisterPaymentRequest): SharingResponse<PaymentPlan> {
    const result = this.settlementManager.registerPayment(request);
    if (result.success && result.plan) {
      return this.success(result.plan);
    }
    return this.failure(result.error!);
  }

  markPaymentFailed(request: MarkPaymentFailedRequest): SharingResponse<PaymentPlan> {
    const result = this.settlementManager.markPaymentFailed(request);
    if (result.success && result.plan) {
      return this.success(result.plan);
    }
    return this.failure(result.error!);
  }

  getPaymentPlan(planId: string): SharingResponse<PaymentPlan> {
    const result = this.settlementManager.getPaymentPlan(planId);
    if (result.success && result.plan) {
      return this.success(result.plan);
    }
    return this.failure(result.error!);
  }

  getPaymentPlansBySettlement(settlementId: string): SharingResponse<PaymentPlan[]> {
    return this.success(this.settlementManager.getPaymentPlansBySettlement(settlementId));
  }

  getPaymentPlansByParticipant(participantId: string): SharingResponse<PaymentPlan[]> {
    return this.success(this.settlementManager.getPaymentPlansByParticipant(participantId));
  }

  getPaymentPlansByStatus(status: PaymentStatus): SharingResponse<PaymentPlan[]> {
    return this.success(this.settlementManager.getPaymentPlansByStatus(status));
  }

  getParticipantUnpaidAmount(participantId: string): SharingResponse<{ unpaidAmount: number; items?: PaymentPlan['items'] }> {
    const result = this.settlementManager.getParticipantUnpaidAmount(participantId);
    if (result.success) {
      return this.success({ unpaidAmount: result.unpaidAmount, items: result.items });
    }
    return this.failure(result.error!);
  }

  getAllPaymentPlans(): SharingResponse<PaymentPlan[]> {
    return this.success(this.settlementManager.getAllPaymentPlans());
  }

  exportAmountLink(
    startDate: Date,
    endDate: Date,
    batchId?: string,
    emptyMessage?: string
  ): SharingResponse<AmountLinkExportResult> {
    const result = this.reconciliationManager.exportAmountLink(startDate, endDate, batchId, emptyMessage);
    if (result.success && result.result) {
      return this.success(result.result);
    }
    return this.failure(result.error!);
  }

  markAsSettled(orderId: string, operator?: string): SharingResponse<SharingOrder> {
    const result = this.orderManager.markAsSettled(orderId, operator);
    if (result.success && result.order) {
      return this.success(result.order);
    }
    return this.failure(result.error!);
  }

  getOrder(orderId: string): SharingResponse<SharingOrder> {
    const order = this.orderManager.getOrder(orderId);
    if (!order) {
      return this.failure({
        code: ErrorCode.ORDER_NOT_FOUND,
        message: `订单 ${orderId} 不存在`,
        details: { orderId }
      });
    }
    return this.success(order);
  }

  getOrderStatus(orderId: string): SharingResponse<SharingStatus> {
    const result = this.orderManager.getOrderStatus(orderId);
    if (result.success && result.status !== undefined) {
      return this.success(result.status);
    }
    return this.failure(result.error!);
  }

  getOrdersByStatus(status: SharingStatus): SharingResponse<SharingOrder[]> {
    return this.success(this.orderManager.getOrdersByStatus(status));
  }

  getOrdersByBatch(batchId: string): SharingResponse<SharingOrder[]> {
    const orders = this.orderManager.getOrdersByBatch(batchId);
    if (orders.length === 0) {
      return this.failure({
        code: ErrorCode.BATCH_NOT_FOUND,
        message: `批次 ${batchId} 不存在或无订单`,
        details: { batchId }
      });
    }
    return this.success(orders);
  }

  getAllOrders(): SharingResponse<SharingOrder[]> {
    return this.success(this.orderManager.getAllOrders());
  }

  updateOrderParticipantConfigs(
    orderId: string,
    participantConfigs: ParticipantConfig[],
    operator?: string
  ): SharingResponse<SharingOrder> {
    const result = this.orderManager.updateOrderParticipantConfigs(
      orderId,
      participantConfigs,
      operator
    );
    if (result.success && result.order) {
      return this.success(result.order);
    }
    return this.failure(result.error!);
  }

  getAuditLogs(orderId: string): SharingResponse<AuditLogEntry[]> {
    const result = this.orderManager.getAuditLogs(orderId);
    if (result.success && result.logs) {
      return this.success(result.logs);
    }
    return this.failure(result.error!);
  }

  getAllAuditLogs(): SharingResponse<AuditLogEntry[]> {
    return this.success(this.orderManager.getAllAuditLogs());
  }

  getBatchSummary(batchId: string): SharingResponse<BatchSummary> {
    const result = this.reconciliationManager.getBatchSummary(batchId);
    if (result.success && result.summary) {
      return this.success(result.summary);
    }
    return this.failure(result.error!);
  }

  getAllBatchSummaries(): SharingResponse<BatchSummary[]> {
    return this.success(this.reconciliationManager.getAllBatchSummaries());
  }

  getReconciliationSummary(
    startDate: Date,
    endDate: Date,
    batchId?: string
  ): SharingResponse<ReconciliationSummary> {
    const result = this.reconciliationManager.getReconciliationSummary(
      startDate,
      endDate,
      batchId
    );
    if (result.success && result.summary) {
      return this.success(result.summary);
    }
    return this.failure(result.error!);
  }

  getDetailedReconciliation(
    startDate: Date,
    endDate: Date,
    groupBy: ReconciliationGroupBy = ReconciliationGroupBy.PARTICIPANT,
    batchId?: string
  ): SharingResponse<DetailedReconciliation> {
    const result = this.reconciliationManager.getDetailedReconciliation(
      startDate,
      endDate,
      groupBy,
      batchId
    );
    if (result.success && result.result) {
      return this.success(result.result);
    }
    return this.failure(result.error!);
  }

  generateFinancialSummary(
    summary: ReconciliationSummary,
    title?: string
  ): SharingResponse<FinancialSummary> {
    const result = this.reconciliationManager.generateFinancialSummary(summary, title);
    return this.success(result);
  }

  exportToCsv(
    startDate: Date,
    endDate: Date,
    options: CsvExportOptions,
    batchId?: string
  ): SharingResponse<CsvExportResult> {
    const result = this.reconciliationManager.exportToCsv(
      startDate,
      endDate,
      options,
      batchId
    );
    if (result.success && result.result) {
      return this.success(result.result);
    }
    return this.failure(result.error!);
  }

  calculateSharing(
    totalAmount: number,
    channelFee: number,
    serviceFee: number,
    participantConfigs: ParticipantConfig[],
    settlementCycle: string
  ): SharingResponse<SharingPreviewResult> {
    const { result, error } = this.calculator.calculate(
      'temp_' + Date.now(),
      totalAmount,
      channelFee,
      serviceFee,
      participantConfigs,
      this.participantManager.getParticipantsMap(),
      settlementCycle
    );

    if (error) {
      return this.failure(error);
    }

    return this.success(result!);
  }

  validateAmounts(
    totalAmount: number,
    channelFee: number,
    serviceFee: number
  ): SharingResponse<boolean> {
    const error = this.calculator.validateAmounts(totalAmount, channelFee, serviceFee);
    if (error) {
      return this.failure(error);
    }
    return this.success(true);
  }

  validateParticipantConfigs(configs: ParticipantConfig[]): SharingResponse<boolean> {
    const error = this.calculator.validateParticipantConfigs(
      configs,
      this.participantManager.getParticipantsMap()
    );
    if (error) {
      return this.failure(error);
    }
    return this.success(true);
  }
}
