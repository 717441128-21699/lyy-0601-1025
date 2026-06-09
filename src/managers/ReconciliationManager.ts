import {
  BatchSummary,
  ReconciliationSummary,
  SharingOrder,
  SharingStatus,
  SharingError,
  ErrorCode,
  Participant
} from '../types';
import { OrderManager } from './OrderManager';
import { ParticipantManager } from './ParticipantManager';

export class ReconciliationManager {
  private orderManager: OrderManager;
  private participantManager: ParticipantManager;

  constructor(orderManager: OrderManager, participantManager: ParticipantManager) {
    this.orderManager = orderManager;
    this.participantManager = participantManager;
  }

  private roundTo(value: number, decimals: number = 2): number {
    return Number(Math.round(Number(value + 'e' + decimals)) + 'e-' + decimals);
  }

  getBatchSummary(
    batchId: string
  ): { success: boolean; summary?: BatchSummary; error?: SharingError } {
    const orders = this.orderManager.getOrdersByBatch(batchId);

    if (orders.length === 0) {
      return {
        success: false,
        error: {
          code: ErrorCode.BATCH_NOT_FOUND,
          message: `批次 ${batchId} 不存在或无订单`,
          details: { batchId }
        }
      };
    }

    const participantMap = new Map<
      string,
      { participant: Participant; totalAmount: number; orderCount: number }
    >();

    let totalAmount = 0;
    let totalChannelFee = 0;
    let totalServiceFee = 0;
    let totalDistributableAmount = 0;
    let totalTax = 0;
    let earliestDate = orders[0].createdAt;

    for (const order of orders) {
      totalAmount = this.roundTo(totalAmount + order.totalAmount);
      totalChannelFee = this.roundTo(totalChannelFee + order.channelFee);
      totalServiceFee = this.roundTo(totalServiceFee + order.serviceFee);
      totalDistributableAmount = this.roundTo(totalDistributableAmount + order.distributableAmount);

      if (order.previewResult) {
        totalTax = this.roundTo(totalTax + order.previewResult.totalTax);

        for (const result of order.previewResult.participantResults) {
          const participant = this.participantManager.getParticipant(result.participantId);
          if (participant) {
            const existing = participantMap.get(result.participantId);
            if (existing) {
              existing.totalAmount = this.roundTo(existing.totalAmount + result.finalAmount);
              existing.orderCount += 1;
            } else {
              participantMap.set(result.participantId, {
                participant,
                totalAmount: result.finalAmount,
                orderCount: 1
              });
            }
          }
        }
      }

      if (order.createdAt < earliestDate) {
        earliestDate = order.createdAt;
      }
    }

    const statusSet = new Set(orders.map((o) => o.status));
    let status = 'PARTIAL';
    if (statusSet.size === 1) {
      status = statusSet.values().next().value || 'UNKNOWN';
    } else if (orders.every((o) => o.status === SharingStatus.SETTLED)) {
      status = 'ALL_SETTLED';
    }

    const participantSummaries = Array.from(participantMap.values()).map((item) => ({
      participantId: item.participant.id,
      participantName: item.participant.name,
      totalAmount: this.roundTo(item.totalAmount),
      orderCount: item.orderCount
    }));

    const summary: BatchSummary = {
      batchId,
      orderCount: orders.length,
      totalAmount,
      totalChannelFee,
      totalServiceFee,
      totalDistributableAmount,
      totalTax: this.roundTo(totalTax),
      participantSummaries,
      status,
      createdAt: earliestDate
    };

    return { success: true, summary };
  }

  getAllBatchSummaries(): BatchSummary[] {
    const orders = this.orderManager.getAllOrders();
    const batchIds = new Set(orders.filter((o) => o.batchId).map((o) => o.batchId!));

    const summaries: BatchSummary[] = [];
    for (const batchId of batchIds) {
      const result = this.getBatchSummary(batchId);
      if (result.success && result.summary) {
        summaries.push(result.summary);
      }
    }

    return summaries;
  }

  getReconciliationSummary(
    startDate: Date,
    endDate: Date,
    batchId?: string
  ): { success: boolean; summary?: ReconciliationSummary; error?: SharingError } {
    if (startDate > endDate) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '开始日期不能晚于结束日期',
          details: { startDate, endDate }
        }
      };
    }

    let orders = this.orderManager
      .getAllOrders()
      .filter((o) => o.createdAt >= startDate && o.createdAt <= endDate);

    if (batchId) {
      orders = orders.filter((o) => o.batchId === batchId);
    }

    if (orders.length === 0) {
      return {
        success: false,
        error: {
          code: ErrorCode.BATCH_NOT_FOUND,
          message: '指定条件下无订单数据',
          details: { startDate, endDate, batchId }
        }
      };
    }

    const participantBreakdownMap = new Map<
      string,
      {
        participant: Participant;
        totalPreTax: number;
        totalTax: number;
        totalAfterTax: number;
        orderCount: number;
      }
    >();

    const statusSummary: Record<SharingStatus, number> = {
      [SharingStatus.PENDING]: 0,
      [SharingStatus.PREVIEWED]: 0,
      [SharingStatus.CONFIRMED]: 0,
      [SharingStatus.SETTLED]: 0,
      [SharingStatus.CANCELLED]: 0,
      [SharingStatus.RECALCULATED]: 0
    };

    let totalAmount = 0;
    let totalChannelFee = 0;
    let totalServiceFee = 0;
    let totalDistributable = 0;
    let totalTax = 0;

    for (const order of orders) {
      totalAmount = this.roundTo(totalAmount + order.totalAmount);
      totalChannelFee = this.roundTo(totalChannelFee + order.channelFee);
      totalServiceFee = this.roundTo(totalServiceFee + order.serviceFee);
      totalDistributable = this.roundTo(totalDistributable + order.distributableAmount);

      statusSummary[order.status] = (statusSummary[order.status] || 0) + 1;

      if (order.previewResult) {
        totalTax = this.roundTo(totalTax + order.previewResult.totalTax);

        for (const result of order.previewResult.participantResults) {
          const participant = this.participantManager.getParticipant(result.participantId);
          if (participant) {
            const existing = participantBreakdownMap.get(result.participantId);
            if (existing) {
              existing.totalPreTax = this.roundTo(existing.totalPreTax + result.preTaxAmount);
              existing.totalTax = this.roundTo(existing.totalTax + result.taxAmount);
              existing.totalAfterTax = this.roundTo(existing.totalAfterTax + result.afterTaxAmount);
              existing.orderCount += 1;
            } else {
              participantBreakdownMap.set(result.participantId, {
                participant,
                totalPreTax: result.preTaxAmount,
                totalTax: result.taxAmount,
                totalAfterTax: result.afterTaxAmount,
                orderCount: 1
              });
            }
          }
        }
      }
    }

    const participantBreakdown = Array.from(participantBreakdownMap.values()).map((item) => ({
      participantId: item.participant.id,
      participantName: item.participant.name,
      totalPreTax: this.roundTo(item.totalPreTax),
      totalTax: this.roundTo(item.totalTax),
      totalAfterTax: this.roundTo(item.totalAfterTax),
      orderCount: item.orderCount
    }));

    const summary: ReconciliationSummary = {
      batchId,
      startDate,
      endDate,
      totalOrders: orders.length,
      totalAmount: this.roundTo(totalAmount),
      totalChannelFee: this.roundTo(totalChannelFee),
      totalServiceFee: this.roundTo(totalServiceFee),
      totalDistributable: this.roundTo(totalDistributable),
      totalTax: this.roundTo(totalTax),
      participantBreakdown,
      statusSummary,
      generatedAt: new Date()
    };

    return { success: true, summary };
  }

  getBatchOrderList(batchId: string): {
    success: boolean;
    orders?: SharingOrder[];
    error?: SharingError;
  } {
    const orders = this.orderManager.getOrdersByBatch(batchId);

    if (orders.length === 0) {
      return {
        success: false,
        error: {
          code: ErrorCode.BATCH_NOT_FOUND,
          message: `批次 ${batchId} 不存在或无订单`,
          details: { batchId }
        }
      };
    }

    return { success: true, orders };
  }
}
