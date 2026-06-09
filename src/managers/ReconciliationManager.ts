import {
  BatchSummary,
  ReconciliationSummary,
  SharingOrder,
  SharingStatus,
  SharingError,
  ErrorCode,
  Participant,
  ReconciliationGroupBy,
  ReconciliationGroupKey,
  ReconciliationGroupItem,
  DetailedReconciliation,
  FinancialSummary
} from '../types';
import { OrderManager } from './OrderManager';
import { ParticipantManager } from './ParticipantManager';
import { deepClone, formatCurrency, generateSummaryLine } from '../utils';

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

  private validateDateRange(startDate: Date, endDate: Date): SharingError | null {
    if (!(startDate instanceof Date) || Number.isNaN(startDate.getTime())) {
      return {
        code: ErrorCode.INVALID_PARAMETER,
        message: '开始日期必须是有效的Date对象',
        details: { startDate }
      };
    }

    if (!(endDate instanceof Date) || Number.isNaN(endDate.getTime())) {
      return {
        code: ErrorCode.INVALID_PARAMETER,
        message: '结束日期必须是有效的Date对象',
        details: { endDate }
      };
    }

    if (startDate > endDate) {
      return {
        code: ErrorCode.INVALID_PARAMETER,
        message: `开始日期(${startDate.toLocaleDateString()})不能晚于结束日期(${endDate.toLocaleDateString()})`,
        details: { startDate, endDate }
      };
    }

    return null;
  }

  private getGroupKey(order: SharingOrder, groupBy: ReconciliationGroupBy): ReconciliationGroupKey {
    const key: ReconciliationGroupKey = {};

    switch (groupBy) {
      case ReconciliationGroupBy.PARTICIPANT:
        key.participantId = 'ALL';
        key.participantName = '全部参与方';
        break;
      case ReconciliationGroupBy.ROLE:
        key.role = 'ALL' as any;
        break;
      case ReconciliationGroupBy.SETTLEMENT_CYCLE:
        key.settlementCycle = order.settlementCycle || '未指定';
        break;
      case ReconciliationGroupBy.BATCH:
        key.batchId = order.batchId || '未分批次';
        break;
      case ReconciliationGroupBy.STATUS:
        key.status = order.status;
        break;
    }

    return key;
  }

  private getGroupName(key: ReconciliationGroupKey): string {
    if (key.participantName) return key.participantName;
    if (key.role) return `角色: ${key.role}`;
    if (key.settlementCycle) return `结算周期: ${key.settlementCycle}`;
    if (key.batchId) return `批次: ${key.batchId}`;
    if (key.status) return `状态: ${key.status}`;
    return '其他';
  }

  getBatchSummary(
    batchId: string
  ): { success: boolean; summary?: BatchSummary; error?: SharingError } {
    if (!batchId || typeof batchId !== 'string' || batchId.trim() === '') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '批次号不能为空且必须是字符串',
          details: { batchId, type: typeof batchId }
        }
      };
    }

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

    return { success: true, summary: deepClone(summary) };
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

    return deepClone(summaries);
  }

  getReconciliationSummary(
    startDate: Date,
    endDate: Date,
    batchId?: string
  ): { success: boolean; summary?: ReconciliationSummary; error?: SharingError } {
    const dateError = this.validateDateRange(startDate, endDate);
    if (dateError) {
      return { success: false, error: dateError };
    }

    if (batchId !== undefined && batchId !== null) {
      if (typeof batchId !== 'string' || batchId.trim() === '') {
        return {
          success: false,
          error: {
            code: ErrorCode.INVALID_PARAMETER,
            message: '批次号必须是非空字符串',
            details: { batchId, type: typeof batchId }
          }
        };
      }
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
          details: {
            startDate: startDate.toLocaleDateString(),
            endDate: endDate.toLocaleDateString(),
            batchId
          }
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

    return { success: true, summary: deepClone(summary) };
  }

  getDetailedReconciliation(
    startDate: Date,
    endDate: Date,
    groupBy: ReconciliationGroupBy = ReconciliationGroupBy.PARTICIPANT,
    batchId?: string
  ): { success: boolean; result?: DetailedReconciliation; error?: SharingError } {
    const summaryResult = this.getReconciliationSummary(startDate, endDate, batchId);
    if (!summaryResult.success || !summaryResult.summary) {
      return { success: false, error: summaryResult.error };
    }

    const summary = summaryResult.summary;
    const orders = this.orderManager
      .getAllOrders()
      .filter((o) => o.createdAt >= startDate && o.createdAt <= endDate)
      .filter((o) => !batchId || o.batchId === batchId);

    const groupMap = new Map<string, ReconciliationGroupItem>();

    for (const order of orders) {
      if (groupBy === ReconciliationGroupBy.PARTICIPANT && order.previewResult) {
        for (const result of order.previewResult.participantResults) {
          const participant = this.participantManager.getParticipant(result.participantId);
          const groupKey = result.participantId;

          let group = groupMap.get(groupKey);
          if (!group) {
            group = {
              groupKey: {
                participantId: result.participantId,
                participantName: result.participantName
              },
              groupName: result.participantName,
              orderCount: 0,
              totalAmount: 0,
              totalChannelFee: 0,
              totalServiceFee: 0,
              totalDistributable: 0,
              totalPreTax: 0,
              totalTax: 0,
              totalAfterTax: 0,
              totalDeduction: 0,
              orders: []
            };
            groupMap.set(groupKey, group);
          }

          group.orderCount += 1;
          group.totalAmount = this.roundTo(group.totalAmount + order.totalAmount * (result.ratio / 100));
          group.totalChannelFee = this.roundTo(group.totalChannelFee + order.channelFee * (result.ratio / 100));
          group.totalServiceFee = this.roundTo(group.totalServiceFee + order.serviceFee * (result.ratio / 100));
          group.totalDistributable = this.roundTo(group.totalDistributable + order.distributableAmount * (result.ratio / 100));
          group.totalPreTax = this.roundTo(group.totalPreTax + result.preTaxAmount);
          group.totalTax = this.roundTo(group.totalTax + result.taxAmount);
          group.totalAfterTax = this.roundTo(group.totalAfterTax + result.afterTaxAmount);
          group.totalDeduction = this.roundTo(group.totalDeduction + result.totalDeduction);

          group.orders.push({
            orderId: order.orderId,
            orderAmount: this.roundTo(order.totalAmount * (result.ratio / 100)),
            preTaxAmount: result.preTaxAmount,
            taxAmount: result.taxAmount,
            afterTaxAmount: result.afterTaxAmount,
            status: order.status,
            productName: order.productName
          });
        }
      } else {
        const key = this.getGroupKey(order, groupBy);
        const keyStr = JSON.stringify(key);

        let group = groupMap.get(keyStr);
        if (!group) {
          group = {
            groupKey: key,
            groupName: this.getGroupName(key),
            orderCount: 0,
            totalAmount: 0,
            totalChannelFee: 0,
            totalServiceFee: 0,
            totalDistributable: 0,
            totalPreTax: 0,
            totalTax: 0,
            totalAfterTax: 0,
            totalDeduction: 0,
            orders: []
          };
          groupMap.set(keyStr, group);
        }

        group.orderCount += 1;
        group.totalAmount = this.roundTo(group.totalAmount + order.totalAmount);
        group.totalChannelFee = this.roundTo(group.totalChannelFee + order.channelFee);
        group.totalServiceFee = this.roundTo(group.totalServiceFee + order.serviceFee);
        group.totalDistributable = this.roundTo(group.totalDistributable + order.distributableAmount);

        if (order.previewResult) {
          group.totalPreTax = this.roundTo(group.totalPreTax + order.previewResult.participantResults.reduce((s, r) => s + r.preTaxAmount, 0));
          group.totalTax = this.roundTo(group.totalTax + order.previewResult.totalTax);
          group.totalAfterTax = this.roundTo(group.totalAfterTax + order.previewResult.participantResults.reduce((s, r) => s + r.afterTaxAmount, 0));
          group.totalDeduction = this.roundTo(group.totalDeduction + order.previewResult.totalDeduction);
        }

        group.orders.push({
          orderId: order.orderId,
          orderAmount: order.totalAmount,
          preTaxAmount: order.previewResult?.participantResults.reduce((s, r) => s + r.preTaxAmount, 0) || 0,
          taxAmount: order.previewResult?.totalTax || 0,
          afterTaxAmount: order.previewResult?.participantResults.reduce((s, r) => s + r.afterTaxAmount, 0) || 0,
          status: order.status,
          productName: order.productName
        });
      }
    }

    const groups = Array.from(groupMap.values());

    const verificationDetails: string[] = [];
    let amountMatches = true;
    let taxMatches = true;

    const groupsTotalAfterTax = groups.reduce((s, g) => s + g.totalAfterTax, 0);
    const groupsTotalDeduction = groups.reduce((s, g) => s + g.totalDeduction, 0);
    const expectedAfterTax = summary.totalDistributable - groupsTotalDeduction - summary.totalTax;
    if (Math.abs(groupsTotalAfterTax - expectedAfterTax) > 0.01) {
      amountMatches = false;
      verificationDetails.push(
        `分组税后合计(${groupsTotalAfterTax.toFixed(2)})与预期税后合计(${expectedAfterTax.toFixed(2)})差异 ${(groupsTotalAfterTax - expectedAfterTax).toFixed(2)}`
      );
    } else {
      verificationDetails.push('分组税后合计与预期税后合计一致');
    }

    const groupsTotalTax = groups.reduce((s, g) => s + g.totalTax, 0);
    if (Math.abs(groupsTotalTax - summary.totalTax) > 0.01) {
      taxMatches = false;
      verificationDetails.push(
        `分组税额合计(${groupsTotalTax.toFixed(2)})与汇总税额(${summary.totalTax.toFixed(2)})差异 ${(groupsTotalTax - summary.totalTax).toFixed(2)}`
      );
    } else {
      verificationDetails.push('分组税额合计与汇总税额一致');
    }

    const financialSummaryText = this.generateFinancialSummaryText(summary, groups, groupBy);

    const result: DetailedReconciliation = {
      summary,
      groupBy,
      groups,
      financialSummaryText,
      verification: {
        amountMatches,
        taxMatches,
        details: verificationDetails
      }
    };

    return { success: true, result: deepClone(result) };
  }

  private generateFinancialSummaryText(
    summary: ReconciliationSummary,
    groups: ReconciliationGroupItem[],
    groupBy: ReconciliationGroupBy
  ): string {
    const lines: string[] = [];
    const width = 50;

    lines.push('='.repeat(width));
    lines.push('数据要素收益分账 - 财务对账摘要');
    lines.push('='.repeat(width));
    lines.push('');
    lines.push(`统计周期: ${summary.startDate.toLocaleDateString()} ~ ${summary.endDate.toLocaleDateString()}`);
    lines.push(`生成时间: ${new Date().toLocaleString()}`);
    lines.push(`分组方式: ${groupBy}`);
    lines.push('');
    lines.push('-'.repeat(width));
    lines.push('一、汇总信息');
    lines.push('-'.repeat(width));
    lines.push(generateSummaryLine('订单总数', summary.totalOrders, width));
    lines.push(generateSummaryLine('产品金额合计', summary.totalAmount, width));
    lines.push(generateSummaryLine('渠道费合计', summary.totalChannelFee, width));
    lines.push(generateSummaryLine('服务费合计', summary.totalServiceFee, width));
    lines.push(generateSummaryLine('可分配金额合计', summary.totalDistributable, width));
    lines.push(generateSummaryLine('税额合计', summary.totalTax, width));
    lines.push('');

    lines.push('-'.repeat(width));
    lines.push(`二、${this.getGroupByLabel(groupBy)}分组明细`);
    lines.push('-'.repeat(width));

    for (const group of groups) {
      lines.push('');
      lines.push(`【${group.groupName}】`);
      lines.push('  ' + generateSummaryLine('订单数', group.orderCount, width - 2));
      lines.push('  ' + generateSummaryLine('税前金额', group.totalPreTax, width - 2));
      lines.push('  ' + generateSummaryLine('税额', group.totalTax, width - 2));
      lines.push('  ' + generateSummaryLine('税后金额', group.totalAfterTax, width - 2));
      if (group.totalDeduction > 0) {
        lines.push('  ' + generateSummaryLine('扣减项合计', group.totalDeduction, width - 2));
      }
    }

    lines.push('');
    lines.push('-'.repeat(width));
    lines.push('三、参与方明细');
    lines.push('-'.repeat(width));

    for (const pb of summary.participantBreakdown) {
      lines.push('');
      lines.push(`【${pb.participantName}】(${pb.participantId})`);
      lines.push('  ' + generateSummaryLine('订单数', pb.orderCount, width - 2));
      lines.push('  ' + generateSummaryLine('税前合计', pb.totalPreTax, width - 2));
      lines.push('  ' + generateSummaryLine('税额合计', pb.totalTax, width - 2));
      lines.push('  ' + generateSummaryLine('税后合计', pb.totalAfterTax, width - 2));
    }

    lines.push('');
    lines.push('-'.repeat(width));
    lines.push('四、状态统计');
    lines.push('-'.repeat(width));

    for (const [status, count] of Object.entries(summary.statusSummary)) {
      if (count > 0) {
        lines.push(generateSummaryLine(status, count, width));
      }
    }

    lines.push('');
    lines.push('='.repeat(width));
    lines.push('对账完成');
    lines.push('='.repeat(width));

    return lines.join('\n');
  }

  private getGroupByLabel(groupBy: ReconciliationGroupBy): string {
    const labels: Record<ReconciliationGroupBy, string> = {
      [ReconciliationGroupBy.PARTICIPANT]: '按参与方',
      [ReconciliationGroupBy.ROLE]: '按角色',
      [ReconciliationGroupBy.SETTLEMENT_CYCLE]: '按结算周期',
      [ReconciliationGroupBy.BATCH]: '按批次',
      [ReconciliationGroupBy.STATUS]: '按状态'
    };
    return labels[groupBy];
  }

  generateFinancialSummary(
    summary: ReconciliationSummary,
    title: string = '数据要素收益分账对账'
  ): FinancialSummary {
    const period = `${summary.startDate.toLocaleDateString()} 至 ${summary.endDate.toLocaleDateString()}`;

    const lines: FinancialSummary['lines'] = [
      { label: '产品金额合计', amount: summary.totalAmount },
      { label: '减：渠道费合计', amount: summary.totalChannelFee, indent: 2 },
      { label: '减：服务费合计', amount: summary.totalServiceFee, indent: 2 },
      { label: '可分配金额合计', amount: summary.totalDistributable },
      { label: '减：税额合计', amount: summary.totalTax, indent: 2 },
      { label: '实付金额合计', amount: summary.totalDistributable - summary.totalTax }
    ];

    for (const pb of summary.participantBreakdown) {
      lines.push({ label: '', amount: 0 });
      lines.push({ label: `【${pb.participantName}】`, amount: 0 });
      lines.push({ label: '税前金额', amount: pb.totalPreTax, indent: 2 });
      lines.push({ label: '税额', amount: pb.totalTax, indent: 2 });
      lines.push({ label: '税后应付', amount: pb.totalAfterTax, indent: 2 });
    }

    const footer: string[] = [
      `订单总数: ${summary.totalOrders}`,
      `生成时间: ${new Date().toLocaleString()}`
    ];

    return {
      title,
      period,
      lines,
      totalLine: { label: '实付金额合计', amount: summary.totalDistributable - summary.totalTax },
      footer
    };
  }

  getBatchOrderList(batchId: string): {
    success: boolean;
    orders?: SharingOrder[];
    error?: SharingError;
  } {
    if (!batchId || typeof batchId !== 'string' || batchId.trim() === '') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '批次号不能为空且必须是字符串',
          details: { batchId, type: typeof batchId }
        }
      };
    }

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

    return { success: true, orders: deepClone(orders) };
  }
}
