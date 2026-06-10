import {
  SettlementOrder,
  SettlementStatus,
  SettlementEntry,
  SettlementEntryType,
  SettlementEntryQuery,
  GenerateSettlementRequest,
  GenerateSettlementResult,
  ConfirmSettlementRequest,
  SharingOrder,
  SharingStatus,
  SharingError,
  ErrorCode,
  ParticipantRole,
  SettlementOrderParticipantItem,
  SettlementOrderOrderItem,
  OperationType,
  PaymentStatus,
  PaymentPlan,
  PaymentPlanItem,
  RegisterPaymentRequest,
  MarkPaymentFailedRequest,
  ParticipantSettlementDetail,
  ParticipantSettlementDetailQuery
} from '../types';
import { OrderManager } from './OrderManager';
import { ParticipantManager } from './ParticipantManager';
import { AuditLogManager } from './AuditLogManager';
import { deepClone } from '../utils';

export class SettlementManager {
  private settlements: Map<string, SettlementOrder> = new Map();
  private settlementEntries: Map<string, SettlementEntry[]> = new Map();
  private participantEntries: Map<string, SettlementEntry[]> = new Map();
  private paymentPlans: Map<string, PaymentPlan> = new Map();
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

  private findExistingSettlement(batchId?: string, settlementCycle?: string): SettlementOrder | null {
    for (const settlement of this.settlements.values()) {
      if (batchId && settlement.batchId === batchId) {
        return settlement;
      }
      if (settlementCycle && settlement.settlementCycle === settlementCycle) {
        return settlement;
      }
    }
    return null;
  }

  generateSettlement(
    request: GenerateSettlementRequest
  ): GenerateSettlementResult {
    if (!request || typeof request !== 'object') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '结算单生成请求不能为空且必须是对象',
          details: { request }
        },
        isIdempotent: false,
        isExisting: false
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
        isIdempotent: false,
        isExisting: false
      };
    }

    if (request.idempotentKey && typeof request.idempotentKey === 'string' && request.idempotentKey.trim() !== '') {
      const existingResult = this.auditLogManager.getIdempotentResult(request.idempotentKey);
      if (existingResult && existingResult.settlementId) {
        const existing = this.settlements.get(existingResult.settlementId);
        if (existing) {
          return {
            success: true,
            settlement: deepClone(existing),
            isIdempotent: true,
            isExisting: true,
            existingSettlementStatus: existing.status,
            message: `幂等命中，复用已有结算单 ${existing.settlementId}，当前状态：${existing.status}`
          };
        }
      }
    }

    const existingSettlement = this.findExistingSettlement(request.batchId, request.settlementCycle);
    if (existingSettlement) {
      let message = `该${request.batchId ? '批次' : '结算周期'}已存在结算单 ${existingSettlement.settlementId}，状态：${existingSettlement.status}`;
      
      if (existingSettlement.status === SettlementStatus.CONFIRMED) {
        message += '，已确认的结算单不会被覆盖';
      } else if (existingSettlement.status === SettlementStatus.CANCELLED) {
        message += '，已撤销的结算单不会被覆盖';
      } else {
        message += '，复用待结算单';
      }

      return {
        success: true,
        settlement: deepClone(existingSettlement),
        isIdempotent: false,
        isExisting: true,
        existingSettlementStatus: existingSettlement.status,
        message
      };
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
        isIdempotent: false,
        isExisting: false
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

    return {
      success: true,
      settlement: deepClone(settlement),
      isIdempotent: false,
      isExisting: false,
      message: `成功生成新结算单 ${settlementId}`
    };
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

        for (const pb of orderItem.participantBreakdown) {
          const participantItem = settlement.participantItems.find(p => p.participantId === pb.participantId);
          const deductionForParticipant = participantItem
            ? this.roundTo(participantItem.totalDeduction * (pb.preTaxAmount / participantItem.preTaxAmount))
            : 0;

          this.addParticipantEntry(
            settlement.settlementId,
            orderItem.orderId,
            pb.participantId,
            settlement.batchId,
            SettlementEntryType.SETTLE,
            pb.afterTaxAmount,
            pb.taxAmount,
            deductionForParticipant,
            previousStatus,
            SharingStatus.SETTLED,
            request.operator,
            request.confirmRemark
          );
        }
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

      const participantIds = new Set(
        settlement.participantItems.map(p => p.participantId)
      );
      for (const participantId of participantIds) {
        const pEntries = this.participantEntries.get(participantId) || [];
        for (const entry of pEntries) {
          if (entry.settlementId === settlementId && entry.orderId === orderItem.orderId && !entry.reversedBy) {
            entry.reversedBy = operator;
            entry.reversedAt = new Date();
          }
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

  private addParticipantEntry(
    settlementId: string,
    orderId: string,
    participantId: string,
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
      entryId: this.generateId('PENT'),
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

    const entries = this.participantEntries.get(participantId) || [];
    entries.push(entry);
    this.participantEntries.set(participantId, entries);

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

  getParticipantSettlementDetails(
    query: ParticipantSettlementDetailQuery
  ): { success: boolean; details?: ParticipantSettlementDetail[]; error?: SharingError } {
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

    if (!query.participantId || typeof query.participantId !== 'string' || query.participantId.trim() === '') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '参与方ID不能为空且必须是字符串',
          details: { participantId: query.participantId }
        }
      };
    }

    let entries = this.participantEntries.get(query.participantId) || [];

    if (query.orderId) {
      entries = entries.filter(e => e.orderId === query.orderId);
    }

    if (query.batchId) {
      entries = entries.filter(e => e.batchId === query.batchId);
    }

    if (query.settlementId) {
      entries = entries.filter(e => e.settlementId === query.settlementId);
    }

    if (query.startDate) {
      entries = entries.filter(e => e.operationTime >= query.startDate!);
    }

    if (query.endDate) {
      entries = entries.filter(e => e.operationTime <= query.endDate!);
    }

    if (query.includeReversed === false) {
      entries = entries.filter(e => !e.reversedBy);
    }

    const detailMap = new Map<string, ParticipantSettlementDetail>();

    for (const entry of entries) {
      if (!entry.settlementId) continue;

      const settlement = this.settlements.get(entry.settlementId);
      if (!settlement) continue;

      const participantItem = settlement.participantItems.find(p => p.participantId === query.participantId);
      if (!participantItem) continue;

      const key = `${entry.settlementId}_${query.participantId}`;
      const existing = detailMap.get(key);

      if (existing) {
        existing.orderIds.push(entry.orderId);
        existing.orderCount += 1;
        existing.baseAmount = this.roundTo(existing.baseAmount + participantItem.baseAmount / participantItem.orderCount);
        existing.totalDeduction = this.roundTo(existing.totalDeduction + entry.deductionAmount);
        existing.preTaxAmount = this.roundTo(existing.preTaxAmount + (entry.amount + entry.taxAmount));
        existing.taxAmount = this.roundTo(existing.taxAmount + entry.taxAmount);
        existing.afterTaxAmount = this.roundTo(existing.afterTaxAmount + entry.amount);
        existing.finalAmount = this.roundTo(existing.finalAmount + entry.amount);
        if (entry.reversedBy && !existing.isReversed) {
          existing.isReversed = true;
          existing.reversedBy = entry.reversedBy;
          existing.reversedAt = entry.reversedAt;
        }
      } else {
        const participant = this.participantManager.getParticipant(query.participantId);
        detailMap.set(key, {
          participantId: query.participantId,
          participantName: participantItem.participantName,
          role: participant?.role || ParticipantRole.OTHER,
          settlementId: entry.settlementId,
          settlementStatus: settlement.status,
          orderIds: [entry.orderId],
          orderCount: 1,
          baseAmount: this.roundTo(participantItem.baseAmount / participantItem.orderCount),
          totalDeduction: this.roundTo(entry.deductionAmount),
          preTaxAmount: this.roundTo(entry.amount + entry.taxAmount),
          taxAmount: this.roundTo(entry.taxAmount),
          afterTaxAmount: this.roundTo(entry.amount),
          finalAmount: this.roundTo(entry.amount),
          isReversed: !!entry.reversedBy,
          reversedBy: entry.reversedBy,
          reversedAt: entry.reversedAt,
          settlementTime: settlement.confirmedAt,
          operator: entry.operator
        });
      }
    }

    const details = Array.from(detailMap.values());

    if (query.orderId) {
      const settlement = this.settlements.values().next().value;
      if (settlement) {
        const participantItem = settlement.participantItems.find(p => p.participantId === query.participantId);
        const orderItem = settlement.orderItems.find(o => o.orderId === query.orderId);
        if (participantItem && orderItem) {
          const pb = orderItem.participantBreakdown.find(p => p.participantId === query.participantId);
          if (pb) {
            const lastEntry = entries[entries.length - 1];
            details.push({
              participantId: query.participantId,
              participantName: participantItem.participantName,
              role: participantItem.role,
              settlementId: settlement.settlementId,
              settlementStatus: settlement.status,
              orderIds: [query.orderId],
              orderCount: 1,
              baseAmount: this.roundTo(participantItem.baseAmount * (pb.preTaxAmount / participantItem.preTaxAmount)),
              totalDeduction: lastEntry?.deductionAmount || 0,
              preTaxAmount: pb.preTaxAmount,
              taxAmount: pb.taxAmount,
              afterTaxAmount: pb.afterTaxAmount,
              finalAmount: pb.afterTaxAmount,
              isReversed: !!lastEntry?.reversedBy,
              reversedBy: lastEntry?.reversedBy,
              reversedAt: lastEntry?.reversedAt,
              settlementTime: settlement.confirmedAt,
              operator: lastEntry?.operator
            });
          }
        }
      }
    }

    return { success: true, details: deepClone(details) };
  }

  generatePaymentPlan(
    settlementId: string,
    operator?: string,
    remarks?: string
  ): { success: boolean; plan?: PaymentPlan; error?: SharingError } {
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

    if (settlement.status !== SettlementStatus.CONFIRMED) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_STATUS,
          message: `结算单 ${settlementId} 状态为 ${settlement.status}，需为已确认状态才能生成付款计划`,
          details: { settlementId, status: settlement.status }
        }
      };
    }

    const existingPlan = Array.from(this.paymentPlans.values()).find(p => p.settlementId === settlementId);
    if (existingPlan) {
      return { success: true, plan: deepClone(existingPlan) };
    }

    const planId = this.generateId('PP');
    const items: PaymentPlanItem[] = [];
    let totalAmount = 0;
    let totalTax = 0;
    let totalDeduction = 0;
    let totalActualPayment = 0;

    for (const pItem of settlement.participantItems) {
      const item: PaymentPlanItem = {
        planId,
        settlementId,
        participantId: pItem.participantId,
        participantName: pItem.participantName,
        role: pItem.role,
        orderIds: [...pItem.orderIds],
        orderCount: pItem.orderCount,
        baseAmount: this.roundTo(pItem.baseAmount),
        totalDeduction: this.roundTo(pItem.totalDeduction),
        preTaxAmount: this.roundTo(pItem.preTaxAmount),
        taxAmount: this.roundTo(pItem.taxAmount),
        afterTaxAmount: this.roundTo(pItem.afterTaxAmount),
        finalAmount: this.roundTo(pItem.finalAmount),
        paidAmount: 0,
        unpaidAmount: this.roundTo(pItem.finalAmount),
        paymentStatus: PaymentStatus.PENDING,
        generatedAt: new Date(),
        updatedAt: new Date(),
        operator,
        remarks
      };

      items.push(item);
      totalAmount = this.roundTo(totalAmount + pItem.baseAmount);
      totalTax = this.roundTo(totalTax + pItem.taxAmount);
      totalDeduction = this.roundTo(totalDeduction + pItem.totalDeduction);
      totalActualPayment = this.roundTo(totalActualPayment + pItem.finalAmount);
    }

    const plan: PaymentPlan = {
      planId,
      settlementId,
      title: `付款计划-${settlement.title}`,
      totalItems: items.length,
      totalAmount,
      totalTax,
      totalDeduction,
      totalActualPayment,
      totalPaid: 0,
      totalUnpaid: totalActualPayment,
      items,
      generatedAt: new Date(),
      operator,
      remarks
    };

    this.paymentPlans.set(planId, plan);

    return { success: true, plan: deepClone(plan) };
  }

  registerPayment(
    request: RegisterPaymentRequest
  ): { success: boolean; plan?: PaymentPlan; error?: SharingError } {
    if (!request || typeof request !== 'object') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '付款登记请求不能为空且必须是对象',
          details: { request }
        }
      };
    }

    const { planId, participantId, paymentNo, paymentAmount, paymentTime, operator, remarks } = request;

    if (!planId || typeof planId !== 'string' || planId.trim() === '') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '付款计划ID不能为空且必须是字符串',
          details: { planId }
        }
      };
    }

    const plan = this.paymentPlans.get(planId);
    if (!plan) {
      return {
        success: false,
        error: {
          code: ErrorCode.PAYMENT_PLAN_NOT_FOUND,
          message: `付款计划 ${planId} 不存在`,
          details: { planId }
        }
      };
    }

    const item = plan.items.find(i => i.participantId === participantId);
    if (!item) {
      return {
        success: false,
        error: {
          code: ErrorCode.PARTICIPANT_NOT_FOUND,
          message: `付款计划 ${planId} 中不存在参与方 ${participantId}`,
          details: { planId, participantId }
        }
      };
    }

    if (item.paymentStatus === PaymentStatus.CANCELLED) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PAYMENT_STATUS,
          message: `参与方 ${participantId} 的付款计划已取消，无法登记付款`,
          details: { planId, participantId }
        }
      };
    }

    if (paymentAmount > item.unpaidAmount + 0.01) {
      return {
        success: false,
        error: {
          code: ErrorCode.AMOUNT_MISMATCH,
          message: `付款金额 ¥${paymentAmount.toFixed(2)} 超过未付金额 ¥${item.unpaidAmount.toFixed(2)}`,
          details: { planId, participantId, paymentAmount, unpaidAmount: item.unpaidAmount }
        }
      };
    }

    item.paidAmount = this.roundTo(item.paidAmount + paymentAmount);
    item.unpaidAmount = this.roundTo(item.finalAmount - item.paidAmount);
    item.paymentNo = paymentNo;
    item.paymentTime = paymentTime || new Date();
    item.updatedAt = new Date();
    item.operator = operator;
    if (remarks) {
      item.remarks = item.remarks ? `${item.remarks}; ${remarks}` : remarks;
    }

    if (Math.abs(item.unpaidAmount) < 0.01) {
      item.paymentStatus = PaymentStatus.PAID;
    } else {
      item.paymentStatus = PaymentStatus.PENDING;
    }

    plan.totalPaid = this.roundTo(plan.items.reduce((s, i) => s + i.paidAmount, 0));
    plan.totalUnpaid = this.roundTo(plan.items.reduce((s, i) => s + i.unpaidAmount, 0));

    return { success: true, plan: deepClone(plan) };
  }

  markPaymentFailed(
    request: MarkPaymentFailedRequest
  ): { success: boolean; plan?: PaymentPlan; error?: SharingError } {
    if (!request || typeof request !== 'object') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '付款失败登记请求不能为空且必须是对象',
          details: { request }
        }
      };
    }

    const { planId, participantId, failReason, operator, remarks } = request;

    if (!planId || typeof planId !== 'string' || planId.trim() === '') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '付款计划ID不能为空且必须是字符串',
          details: { planId }
        }
      };
    }

    const plan = this.paymentPlans.get(planId);
    if (!plan) {
      return {
        success: false,
        error: {
          code: ErrorCode.PAYMENT_PLAN_NOT_FOUND,
          message: `付款计划 ${planId} 不存在`,
          details: { planId }
        }
      };
    }

    const item = plan.items.find(i => i.participantId === participantId);
    if (!item) {
      return {
        success: false,
        error: {
          code: ErrorCode.PARTICIPANT_NOT_FOUND,
          message: `付款计划 ${planId} 中不存在参与方 ${participantId}`,
          details: { planId, participantId }
        }
      };
    }

    if (item.paymentStatus === PaymentStatus.PAID) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PAYMENT_STATUS,
          message: `参与方 ${participantId} 已完成付款，无法标记为失败`,
          details: { planId, participantId }
        }
      };
    }

    item.paymentStatus = PaymentStatus.FAILED;
    item.paymentFailReason = failReason;
    item.updatedAt = new Date();
    item.operator = operator;
    if (remarks) {
      item.remarks = item.remarks ? `${item.remarks}; ${remarks}` : remarks;
    }

    return { success: true, plan: deepClone(plan) };
  }

  getPaymentPlan(planId: string): { success: boolean; plan?: PaymentPlan; error?: SharingError } {
    if (!planId || typeof planId !== 'string' || planId.trim() === '') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '付款计划ID不能为空且必须是字符串',
          details: { planId }
        }
      };
    }

    const plan = this.paymentPlans.get(planId);
    if (!plan) {
      return {
        success: false,
        error: {
          code: ErrorCode.PAYMENT_PLAN_NOT_FOUND,
          message: `付款计划 ${planId} 不存在`,
          details: { planId }
        }
      };
    }

    return { success: true, plan: deepClone(plan) };
  }

  getPaymentPlansBySettlement(settlementId: string): PaymentPlan[] {
    return Array.from(this.paymentPlans.values())
      .filter(p => p.settlementId === settlementId)
      .map(p => deepClone(p));
  }

  getPaymentPlansByParticipant(participantId: string): PaymentPlan[] {
    return Array.from(this.paymentPlans.values())
      .filter(p => p.items.some(i => i.participantId === participantId))
      .map(p => {
        const cloned = deepClone(p);
        cloned.items = cloned.items.filter(i => i.participantId === participantId);
        cloned.totalItems = cloned.items.length;
        cloned.totalAmount = cloned.items.reduce((s, i) => s + i.baseAmount, 0);
        cloned.totalTax = cloned.items.reduce((s, i) => s + i.taxAmount, 0);
        cloned.totalDeduction = cloned.items.reduce((s, i) => s + i.totalDeduction, 0);
        cloned.totalActualPayment = cloned.items.reduce((s, i) => s + i.finalAmount, 0);
        cloned.totalPaid = cloned.items.reduce((s, i) => s + i.paidAmount, 0);
        cloned.totalUnpaid = cloned.items.reduce((s, i) => s + i.unpaidAmount, 0);
        return cloned;
      });
  }

  getPaymentPlansByStatus(status: PaymentStatus): PaymentPlan[] {
    return Array.from(this.paymentPlans.values())
      .filter(p => p.items.some(i => i.paymentStatus === status))
      .map(p => {
        const cloned = deepClone(p);
        cloned.items = cloned.items.filter(i => i.paymentStatus === status);
        cloned.totalItems = cloned.items.length;
        cloned.totalAmount = cloned.items.reduce((s, i) => s + i.baseAmount, 0);
        cloned.totalTax = cloned.items.reduce((s, i) => s + i.taxAmount, 0);
        cloned.totalDeduction = cloned.items.reduce((s, i) => s + i.totalDeduction, 0);
        cloned.totalActualPayment = cloned.items.reduce((s, i) => s + i.finalAmount, 0);
        cloned.totalPaid = cloned.items.reduce((s, i) => s + i.paidAmount, 0);
        cloned.totalUnpaid = cloned.items.reduce((s, i) => s + i.unpaidAmount, 0);
        return cloned;
      });
  }

  getParticipantUnpaidAmount(participantId: string): { success: boolean; unpaidAmount: number; items?: PaymentPlanItem[]; error?: SharingError } {
    if (!participantId || typeof participantId !== 'string' || participantId.trim() === '') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '参与方ID不能为空且必须是字符串',
          details: { participantId }
        },
        unpaidAmount: 0
      };
    }

    const items: PaymentPlanItem[] = [];
    let totalUnpaid = 0;

    for (const plan of this.paymentPlans.values()) {
      for (const item of plan.items) {
        if (item.participantId === participantId && item.unpaidAmount > 0.01 && item.paymentStatus !== PaymentStatus.CANCELLED) {
          items.push(deepClone(item));
          totalUnpaid = this.roundTo(totalUnpaid + item.unpaidAmount);
        }
      }
    }

    return { success: true, unpaidAmount: totalUnpaid, items };
  }

  getAllPaymentPlans(): PaymentPlan[] {
    return Array.from(this.paymentPlans.values()).map(p => deepClone(p));
  }

  getAllSettlementEntries(): SettlementEntry[] {
    return Array.from(this.settlementEntries.values()).flat().map(e => deepClone(e));
  }

  getAllParticipantEntries(): SettlementEntry[] {
    return Array.from(this.participantEntries.values()).flat().map(e => deepClone(e));
  }
}
