import {
  SettlementOrder,
  SettlementStatus,
  SettlementEntry,
  SettlementEntryType,
  SettlementEntryQuery,
  GenerateSettlementRequest,
  ConfirmSettlementRequest,
  SharingOrder,
  SharingStatus,
  SharingError,
  ErrorCode,
  ParticipantRole,
  SettlementOrderParticipantItem,
  SettlementOrderOrderItem,
  OperationType
} from '../types';
import { OrderManager } from './OrderManager';
import { ParticipantManager } from './ParticipantManager';
import { AuditLogManager } from './AuditLogManager';
import { deepClone } from '../utils';

export class SettlementManager {
  private settlements: Map<string, SettlementOrder> = new Map();
  private settlementEntries: Map<string, SettlementEntry[]> = new Map();
  private orderManager: OrderManager;
  private participantManager: ParticipantManager;
  private auditLogManager: AuditLogManager;

  constructor(
    orderManager: OrderManager,
    participantManager: ParticipantManager,
    auditLogManager: AuditLogManager
  ) {
    this.orderManager = orderManager;
    this.participantManager = participantManager;
    this.auditLogManager = auditLogManager;
  }

  private roundTo(value: number, decimals: number = 2): number {
    return Number(Math.round(Number(value + 'e' + decimals)) + 'e-' + decimals);
  }

  private generateId(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).substr(2, 9).toUpperCase()}`;
  }

  generateSettlement(
    request: GenerateSettlementRequest
  ): { success: boolean; settlement?: SettlementOrder; error?: SharingError; isIdempotent: boolean } {
    if (!request || typeof request !== 'object') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '结算单生成请求不能为空且必须是对象',
          details: { request }
        },
        isIdempotent: false
      };
    }

    if (!request.batchId && !request.settlementCycle) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '必须指定 batchId 或 settlementCycle',
          details: { request }
        },
        isIdempotent: false
      };
    }

    if (request.idempotentKey && typeof request.idempotentKey === 'string' && request.idempotentKey.trim() !== '') {
      const existingResult = this.auditLogManager.getIdempotentResult(request.idempotentKey);
      if (existingResult && existingResult.settlementId) {
        const existing = this.settlements.get(existingResult.settlementId);
        if (existing) {
          return { success: true, settlement: deepClone(existing), isIdempotent: true };
        }
      }
    }

    let orders: SharingOrder[] = [];
    if (request.batchId) {
      orders = this.orderManager.getOrdersByBatch(request.batchId);
    } else if (request.settlementCycle) {
      orders = this.orderManager.getAllOrders().filter(o => o.settlementCycle === request.settlementCycle);
    }

    if (orders.length === 0) {
      return {
        success: false,
        error: {
          code: ErrorCode.NO_DATA,
          message: '指定条件下无订单数据，无法生成结算单',
          details: { batchId: request.batchId, settlementCycle: request.settlementCycle }
        },
        isIdempotent: false
      };
    }

    const settlementId = request.settlementId || this.generateId('SET');
    const participantMap = new Map<string, SettlementOrderParticipantItem>();
    const orderItems: SettlementOrderOrderItem[] = [];

    let totalAmount = 0;
    let totalChannelFee = 0;
    let totalServiceFee = 0;
    let totalDistributable = 0;
    let totalDeduction = 0;
    let totalTax = 0;
    let totalActualPayment = 0;

    for (const order of orders) {
      const orderDeduction = order.previewResult?.totalDeduction || 0;
      const orderTax = order.previewResult?.totalTax || 0;
      const orderActualPayment = order.distributableAmount - orderDeduction - orderTax;

      totalAmount = this.roundTo(totalAmount + order.totalAmount);
      totalChannelFee = this.roundTo(totalChannelFee + order.channelFee);
      totalServiceFee = this.roundTo(totalServiceFee + order.serviceFee);
      totalDistributable = this.roundTo(totalDistributable + order.distributableAmount);
      totalDeduction = this.roundTo(totalDeduction + orderDeduction);
      totalTax = this.roundTo(totalTax + orderTax);
      totalActualPayment = this.roundTo(totalActualPayment + orderActualPayment);

      const participantBreakdown: SettlementOrderOrderItem['participantBreakdown'] = [];

      if (order.previewResult) {
        for (const result of order.previewResult.participantResults) {
          const participant = this.participantManager.getParticipant(result.participantId);
          const role = participant?.role || ParticipantRole.OTHER;

          participantBreakdown.push({
            participantId: result.participantId,
            participantName: result.participantName,
            preTaxAmount: this.roundTo(result.preTaxAmount),
            taxAmount: this.roundTo(result.taxAmount),
            afterTaxAmount: this.roundTo(result.afterTaxAmount)
          });

          const existing = participantMap.get(result.participantId);
          if (existing) {
            existing.baseAmount = this.roundTo(existing.baseAmount + result.baseAmount);
            existing.totalDeduction = this.roundTo(existing.totalDeduction + result.totalDeduction);
            existing.preTaxAmount = this.roundTo(existing.preTaxAmount + result.preTaxAmount);
            existing.taxAmount = this.roundTo(existing.taxAmount + result.taxAmount);
            existing.afterTaxAmount = this.roundTo(existing.afterTaxAmount + result.afterTaxAmount);
            existing.finalAmount = this.roundTo(existing.finalAmount + result.finalAmount);
            existing.orderCount += 1;
            existing.orderIds.push(order.orderId);
          } else {
            participantMap.set(result.participantId, {
              participantId: result.participantId,
              participantName: result.participantName,
              role,
              baseAmount: this.roundTo(result.baseAmount),
              totalDeduction: this.roundTo(result.totalDeduction),
              preTaxAmount: this.roundTo(result.preTaxAmount),
              taxAmount: this.roundTo(result.taxAmount),
              taxRate: result.taxRate,
              afterTaxAmount: this.roundTo(result.afterTaxAmount),
              finalAmount: this.roundTo(result.finalAmount),
              orderCount: 1,
              orderIds: [order.orderId]
            });
          }
        }
      }

      orderItems.push({
        orderId: order.orderId,
        productId: order.productId,
        productName: order.productName,
        orderAmount: this.roundTo(order.totalAmount),
        channelFee: this.roundTo(order.channelFee),
        serviceFee: this.roundTo(order.serviceFee),
        distributableAmount: this.roundTo(order.distributableAmount),
        taxAmount: this.roundTo(orderTax),
        totalDeduction: this.roundTo(orderDeduction),
        actualPayment: this.roundTo(orderActualPayment),
        status: order.status,
        participantBreakdown
      });
    }

    const participantItems = Array.from(participantMap.values());

    const settlement: SettlementOrder = {
      settlementId,
      batchId: request.batchId,
      settlementCycle: request.settlementCycle,
      title: request.title || `结算单-${request.batchId || request.settlementCycle}`,
      status: SettlementStatus.PENDING,
      totalOrders: orders.length,
      totalAmount,
      totalChannelFee,
      totalServiceFee,
      totalDistributable,
      totalDeduction,
      totalTax,
      totalActualPayment,
      participantItems,
      orderItems,
      generatedAt: new Date(),
      operator: request.operator,
      remarks: request.remarks
    };

    this.settlements.set(settlementId, settlement);

    if (request.idempotentKey && typeof request.idempotentKey === 'string' && request.idempotentKey.trim() !== '') {
      this.auditLogManager.saveIdempotentResult(request.idempotentKey, { settlementId });
    }

    return { success: true, settlement: deepClone(settlement), isIdempotent: false };
  }

  confirmSettlement(
    request: ConfirmSettlementRequest
  ): { success: boolean; settlement?: SettlementOrder; error?: SharingError } {
    if (!request || typeof request !== 'object') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '结算单确认请求不能为空且必须是对象',
          details: { request }
        }
      };
    }

    if (!request.settlementId || typeof request.settlementId !== 'string' || request.settlementId.trim() === '') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '结算单ID不能为空且必须是字符串',
          details: { settlementId: request.settlementId }
        }
      };
    }

    const settlement = this.settlements.get(request.settlementId);
    if (!settlement) {
      return {
        success: false,
        error: {
          code: ErrorCode.SETTLEMENT_NOT_FOUND,
          message: `结算单 ${request.settlementId} 不存在`,
          details: { settlementId: request.settlementId }
        }
      };
    }

    if (settlement.status === SettlementStatus.CONFIRMED) {
      return {
        success: false,
        error: {
          code: ErrorCode.SETTLEMENT_ALREADY_CONFIRMED,
          message: `结算单 ${request.settlementId} 已确认，请勿重复操作`,
          details: { settlementId: request.settlementId }
        }
      };
    }

    if (settlement.status === SettlementStatus.CANCELLED) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_STATUS,
          message: `结算单 ${request.settlementId} 已取消，无法确认`,
          details: { settlementId: request.settlementId }
        }
      };
    }

    settlement.status = SettlementStatus.CONFIRMED;
    settlement.confirmedAt = new Date();
    settlement.operator = request.operator;
    if (request.confirmRemark) {
      settlement.remarks = settlement.remarks
        ? `${settlement.remarks}; ${request.confirmRemark}`
        : request.confirmRemark;
    }

    for (const orderItem of settlement.orderItems) {
      const order = this.orderManager.getOrder(orderItem.orderId);
      if (order && order.status === SharingStatus.CONFIRMED) {
        const previousStatus = order.status;
        this.orderManager.markAsSettled(orderItem.orderId, request.operator);

        this.addSettlementEntry(
          settlement.settlementId,
          orderItem.orderId,
          undefined,
          settlement.batchId,
          SettlementEntryType.SETTLE,
          orderItem.actualPayment,
          orderItem.taxAmount,
          orderItem.totalDeduction,
          previousStatus,
          SharingStatus.SETTLED,
          request.operator,
          request.confirmRemark
        );
      }
    }

    return { success: true, settlement: deepClone(settlement) };
  }

  cancelSettlement(
    settlementId: string,
    operator?: string,
    cancelReason?: string
  ): { success: boolean; settlement?: SettlementOrder; error?: SharingError } {
    if (!settlementId || typeof settlementId !== 'string' || settlementId.trim() === '') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '结算单ID不能为空且必须是字符串',
          details: { settlementId }
        }
      };
    }

    const settlement = this.settlements.get(settlementId);
    if (!settlement) {
      return {
        success: false,
        error: {
          code: ErrorCode.SETTLEMENT_NOT_FOUND,
          message: `结算单 ${settlementId} 不存在`,
          details: { settlementId }
        }
      };
    }

    if (settlement.status === SettlementStatus.CANCELLED) {
      return {
        success: false,
        error: {
          code: ErrorCode.DUPLICATE_CONFIRM,
          message: `结算单 ${settlementId} 已取消，请勿重复操作`,
          details: { settlementId }
        }
      };
    }

    settlement.status = SettlementStatus.CANCELLED;
    settlement.cancelledAt = new Date();

    for (const orderItem of settlement.orderItems) {
      const entries = this.settlementEntries.get(orderItem.orderId) || [];
      for (const entry of entries) {
        if (entry.settlementId === settlementId && !entry.reversedBy) {
          entry.reversedBy = operator;
          entry.reversedAt = new Date();
        }
      }
    }

    return { success: true, settlement: deepClone(settlement) };
  }

  getSettlement(settlementId: string): { success: boolean; settlement?: SettlementOrder; error?: SharingError } {
    if (!settlementId || typeof settlementId !== 'string' || settlementId.trim() === '') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '结算单ID不能为空且必须是字符串',
          details: { settlementId }
        }
      };
    }

    const settlement = this.settlements.get(settlementId);
    if (!settlement) {
      return {
        success: false,
        error: {
          code: ErrorCode.SETTLEMENT_NOT_FOUND,
          message: `结算单 ${settlementId} 不存在`,
          details: { settlementId }
        }
      };
    }

    return { success: true, settlement: deepClone(settlement) };
  }

  getAllSettlements(): SettlementOrder[] {
    return Array.from(this.settlements.values()).map(s => deepClone(s));
  }

  getSettlementsByBatch(batchId: string): SettlementOrder[] {
    return Array.from(this.settlements.values())
      .filter(s => s.batchId === batchId)
      .map(s => deepClone(s));
  }

  getSettlementsByCycle(settlementCycle: string): SettlementOrder[] {
    return Array.from(this.settlements.values())
      .filter(s => s.settlementCycle === settlementCycle)
      .map(s => deepClone(s));
  }

  private addSettlementEntry(
    settlementId: string,
    orderId: string,
    participantId: string | undefined,
    batchId: string | undefined,
    entryType: SettlementEntryType,
    amount: number,
    taxAmount: number,
    deductionAmount: number,
    previousStatus: SharingStatus,
    newStatus: SharingStatus,
    operator?: string,
    remarks?: string
  ): SettlementEntry {
    const entry: SettlementEntry = {
      entryId: this.generateId('ENT'),
      settlementId,
      orderId,
      participantId,
      batchId,
      entryType,
      amount: this.roundTo(amount),
      taxAmount: this.roundTo(taxAmount),
      deductionAmount: this.roundTo(deductionAmount),
      previousStatus,
      newStatus,
      operator,
      operationTime: new Date(),
      remarks
    };

    const entries = this.settlementEntries.get(orderId) || [];
    entries.push(entry);
    this.settlementEntries.set(orderId, entries);

    return entry;
  }

  recordEntry(
    orderId: string,
    entryType: SettlementEntryType,
    amount: number,
    taxAmount: number,
    deductionAmount: number,
    previousStatus: SharingStatus,
    newStatus: SharingStatus,
    participantId?: string,
    batchId?: string,
    settlementId?: string,
    operator?: string,
    remarks?: string
  ): SettlementEntry {
    return this.addSettlementEntry(
      settlementId || '',
      orderId,
      participantId,
      batchId,
      entryType,
      amount,
      taxAmount,
      deductionAmount,
      previousStatus,
      newStatus,
      operator,
      remarks
    );
  }

  querySettlementEntries(query: SettlementEntryQuery): { success: boolean; entries?: SettlementEntry[]; error?: SharingError } {
    if (!query || typeof query !== 'object') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '查询条件不能为空且必须是对象',
          details: { query }
        }
      };
    }

    let entries: SettlementEntry[] = [];

    if (query.orderId) {
      entries = this.settlementEntries.get(query.orderId) || [];
    } else {
      entries = Array.from(this.settlementEntries.values()).flat();
    }

    if (query.participantId) {
      entries = entries.filter(e => e.participantId === query.participantId);
    }

    if (query.batchId) {
      entries = entries.filter(e => e.batchId === query.batchId);
    }

    if (query.settlementId) {
      entries = entries.filter(e => e.settlementId === query.settlementId);
    }

    if (query.entryType) {
      entries = entries.filter(e => e.entryType === query.entryType);
    }

    if (query.startDate) {
      entries = entries.filter(e => e.operationTime >= query.startDate!);
    }

    if (query.endDate) {
      entries = entries.filter(e => e.operationTime <= query.endDate!);
    }

    return { success: true, entries: deepClone(entries) };
  }

  getSettlementEntriesByOrder(orderId: string): { success: boolean; entries?: SettlementEntry[]; error?: SharingError } {
    return this.querySettlementEntries({ orderId });
  }

  getSettlementEntriesByParticipant(participantId: string): { success: boolean; entries?: SettlementEntry[]; error?: SharingError } {
    return this.querySettlementEntries({ participantId });
  }

  getSettlementEntriesByBatch(batchId: string): { success: boolean; entries?: SettlementEntry[]; error?: SharingError } {
    return this.querySettlementEntries({ batchId });
  }
}
