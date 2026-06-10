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
  FinancialSummary,
  CsvExportOptions,
  CsvExportResult,
  CsvExportType,
  ParticipantRole,
  SettlementOrder,
  SettlementStatus,
  AmountLinkExportResult,
  AmountLinkItem,
  AmountLinkSummary,
  PaymentStatus
} from '../types';
import { OrderManager } from './OrderManager';
import { ParticipantManager } from './ParticipantManager';
import { SettlementManager } from './SettlementManager';
import { deepClone, formatCurrency, generateSummaryLine } from '../utils';

export class ReconciliationManager {
  private orderManager: OrderManager;
  private participantManager: ParticipantManager;
  private settlementManager: SettlementManager;

  constructor(
    orderManager: OrderManager,
    participantManager: ParticipantManager,
    settlementManager: SettlementManager
  ) {
    this.orderManager = orderManager;
    this.participantManager = participantManager;
    this.settlementManager = settlementManager;
  }

  private roundTo(value: number, decimals: number = 2): number {
    return Number(Math.round(Number(value + 'e' + decimals)) + 'e-' + decimals);
  }

  private formatCsvValue(value: string | number | undefined | null): string {
    if (value === undefined || value === null) return '';
    const str = String(value);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  private formatAmountCsv(value: number): string {
    return this.roundTo(value).toFixed(2);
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

  private calculateTotalDeduction(orders: SharingOrder[]): number {
    let total = 0;
    for (const order of orders) {
      if (order.previewResult) {
        total += order.previewResult.totalDeduction;
      }
    }
    return this.roundTo(total);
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
          code: ErrorCode.NO_DATA,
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
      } else if (groupBy === ReconciliationGroupBy.ROLE && order.previewResult) {
        for (const result of order.previewResult.participantResults) {
          const participant = this.participantManager.getParticipant(result.participantId);
          const role = participant?.role || ParticipantRole.OTHER;
          const groupKey = role;

          let group = groupMap.get(groupKey);
          if (!group) {
            group = {
              groupKey: { role },
              groupName: `角色: ${role}`,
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
    const totalDeduction = groups.reduce((s, g) => s + g.totalDeduction, 0);

    const verificationDetails: string[] = [];
    let amountMatches = true;
    let taxMatches = true;

    const groupsTotalAfterTax = groups.reduce((s, g) => s + g.totalAfterTax, 0);
    const expectedAfterTax = summary.totalDistributable - totalDeduction - summary.totalTax;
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

    const participantAfterTaxTotal = summary.participantBreakdown.reduce((s, p) => s + p.totalAfterTax, 0);
    if (Math.abs(groupsTotalAfterTax - participantAfterTaxTotal) > 0.01) {
      verificationDetails.push(
        `分组税后合计(${groupsTotalAfterTax.toFixed(2)})与参与方税后应付合计(${participantAfterTaxTotal.toFixed(2)})差异 ${(groupsTotalAfterTax - participantAfterTaxTotal).toFixed(2)}`
      );
    } else {
      verificationDetails.push('分组税后合计与参与方税后应付合计一致');
    }

    const financialSummaryText = this.generateFinancialSummaryText(summary, groups, groupBy, totalDeduction);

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
    groupBy: ReconciliationGroupBy,
    totalDeduction: number
  ): string {
    const lines: string[] = [];
    const width = 55;
    const actualPayment = summary.totalDistributable - totalDeduction - summary.totalTax;
    const participantAfterTaxTotal = summary.participantBreakdown.reduce((s, p) => s + p.totalAfterTax, 0);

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
    lines.push(generateSummaryLine('减：渠道费合计', summary.totalChannelFee, width));
    lines.push(generateSummaryLine('减：服务费合计', summary.totalServiceFee, width));
    lines.push(generateSummaryLine('可分配金额合计', summary.totalDistributable, width));
    if (totalDeduction > 0) {
      lines.push(generateSummaryLine('减：固定扣减合计', totalDeduction, width));
    }
    lines.push(generateSummaryLine('减：税额合计', summary.totalTax, width));
    lines.push('='.repeat(width));
    lines.push(generateSummaryLine('实付金额合计', actualPayment, width));
    lines.push('='.repeat(width));
    lines.push(generateSummaryLine('参与方税后应付合计', participantAfterTaxTotal, width));
    lines.push(generateSummaryLine('差异', actualPayment - participantAfterTaxTotal, width));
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
      lines.push('  ' + generateSummaryLine('税后应付', pb.totalAfterTax, width - 2));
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
    title: string = '数据要素收益分账对账',
    orders?: SharingOrder[]
  ): FinancialSummary {
    const period = `${summary.startDate.toLocaleDateString()} 至 ${summary.endDate.toLocaleDateString()}`;
    let relevantOrders = orders || this.orderManager.getAllOrders().filter(
      o => o.createdAt >= summary.startDate && o.createdAt <= summary.endDate
    );
    if (summary.batchId) {
      relevantOrders = relevantOrders.filter(o => o.batchId === summary.batchId);
    }
    const totalDeduction = this.calculateTotalDeduction(relevantOrders);
    const actualPayment = summary.totalDistributable - totalDeduction - summary.totalTax;
    const participantAfterTaxTotal = summary.participantBreakdown.reduce((s, p) => s + p.totalAfterTax, 0);

    const lines: FinancialSummary['lines'] = [
      { label: '产品金额合计', amount: summary.totalAmount },
      { label: '减：渠道费合计', amount: summary.totalChannelFee, indent: 2 },
      { label: '减：服务费合计', amount: summary.totalServiceFee, indent: 2 },
      { label: '可分配金额合计', amount: summary.totalDistributable }
    ];

    if (totalDeduction > 0) {
      lines.push({ label: '减：固定扣减合计', amount: totalDeduction, indent: 2 });
    }

    lines.push({ label: '减：税额合计', amount: summary.totalTax, indent: 2 });
    lines.push({ label: '实付金额合计', amount: actualPayment });
    lines.push({ label: '其中：参与方税后应付合计', amount: participantAfterTaxTotal, indent: 2 });
    lines.push({ label: '差异', amount: actualPayment - participantAfterTaxTotal, indent: 2 });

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
      totalLine: { label: '实付金额合计', amount: actualPayment },
      footer
    };
  }

  exportToCsv(
    startDate: Date,
    endDate: Date,
    options: CsvExportOptions,
    batchId?: string
  ): { success: boolean; result?: CsvExportResult; error?: SharingError } {
    const dateError = this.validateDateRange(startDate, endDate);
    if (dateError) {
      return { success: false, error: dateError };
    }

    const opt: Required<CsvExportOptions> = {
      type: options.type,
      includeHeader: options.includeHeader !== false,
      delimiter: options.delimiter || ',',
      emptyMessage: options.emptyMessage || '指定条件下无数据'
    };

    if (opt.type === CsvExportType.SETTLEMENT_LEVEL) {
      return this.exportSettlementToCsv(startDate, endDate, opt, batchId);
    }

    const orders = this.orderManager
      .getAllOrders()
      .filter((o) => o.createdAt >= startDate && o.createdAt <= endDate)
      .filter((o) => !batchId || o.batchId === batchId);

    if (orders.length === 0) {
      return {
        success: true,
        result: {
          content: opt.emptyMessage,
          rowCount: 0,
          type: opt.type,
          generatedAt: new Date()
        }
      };
    }

    let content = '';
    let rowCount = 0;

    if (opt.type === CsvExportType.ORDER_LEVEL) {
      const headers = [
        '订单号',
        '批次号',
        '产品ID',
        '产品名称',
        '订单金额',
        '渠道费',
        '服务费',
        '可分配金额',
        '税额',
        '扣减合计',
        '实付金额',
        '结算周期',
        '订单状态',
        '创建时间',
        '确认时间',
        '结算时间',
        '备注'
      ];

      if (opt.includeHeader) {
        content += headers.map(h => this.formatCsvValue(h)).join(opt.delimiter) + '\n';
      }

      for (const order of orders) {
        const totalDeduction = order.previewResult?.totalDeduction || 0;
        const totalTax = order.previewResult?.totalTax || 0;
        const actualPayment = order.distributableAmount - totalDeduction - totalTax;

        const row = [
          order.orderId,
          order.batchId || '',
          order.productId,
          order.productName,
          this.formatAmountCsv(order.totalAmount),
          this.formatAmountCsv(order.channelFee),
          this.formatAmountCsv(order.serviceFee),
          this.formatAmountCsv(order.distributableAmount),
          this.formatAmountCsv(totalTax),
          this.formatAmountCsv(totalDeduction),
          this.formatAmountCsv(actualPayment),
          order.settlementCycle,
          order.status,
          order.createdAt.toISOString(),
          order.confirmedAt?.toISOString() || '',
          order.settledAt?.toISOString() || '',
          order.remarks || ''
        ];

        content += row.map(v => this.formatCsvValue(v)).join(opt.delimiter) + '\n';
        rowCount++;
      }
    } else {
      const headers = [
        '订单号',
        '产品名称',
        '参与方ID',
        '参与方名称',
        '参与方角色',
        '分配比例',
        '基础金额',
        '扣减项合计',
        '税前金额',
        '税率',
        '税额',
        '税后金额',
        '最终应付',
        '订单状态',
        '备注'
      ];

      if (opt.includeHeader) {
        content += headers.map(h => this.formatCsvValue(h)).join(opt.delimiter) + '\n';
      }

      for (const order of orders) {
        if (!order.previewResult) {
          continue;
        }

        for (const result of order.previewResult.participantResults) {
          const participant = this.participantManager.getParticipant(result.participantId);
          const row = [
            order.orderId,
            order.productName,
            result.participantId,
            result.participantName,
            participant?.role || '',
            `${result.ratio}%`,
            this.formatAmountCsv(result.baseAmount),
            this.formatAmountCsv(result.totalDeduction),
            this.formatAmountCsv(result.preTaxAmount),
            `${result.taxRate}%`,
            this.formatAmountCsv(result.taxAmount),
            this.formatAmountCsv(result.afterTaxAmount),
            this.formatAmountCsv(result.finalAmount),
            order.status,
            result.remarks || ''
          ];

          content += row.map(v => this.formatCsvValue(v)).join(opt.delimiter) + '\n';
          rowCount++;
        }
      }

      if (rowCount === 0) {
        content = opt.emptyMessage;
      }
    }

    return {
      success: true,
      result: {
        content,
        rowCount,
        type: opt.type,
        generatedAt: new Date()
      }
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

  private exportSettlementToCsv(
    startDate: Date,
    endDate: Date,
    options: Required<CsvExportOptions>,
    batchId?: string
  ): { success: boolean; result?: CsvExportResult; error?: SharingError } {
    let settlements = this.settlementManager.getAllSettlements()
      .filter(s => s.generatedAt >= startDate && s.generatedAt <= endDate);

    if (batchId) {
      settlements = settlements.filter(s => s.batchId === batchId);
    }

    if (settlements.length === 0) {
      return {
        success: true,
        result: {
          content: options.emptyMessage || '指定时间段内无结算单数据，请检查查询条件',
          rowCount: 0,
          type: CsvExportType.SETTLEMENT_LEVEL,
          generatedAt: new Date()
        }
      };
    }

    const settledSettlements = settlements.filter(s => s.status === SettlementStatus.CONFIRMED);
    const pendingSettlements = settlements.filter(s => s.status === SettlementStatus.PENDING || s.status === SettlementStatus.DRAFT);
    const cancelledSettlements = settlements.filter(s => s.status === SettlementStatus.CANCELLED);

    let content = '';
    let rowCount = 0;

    const headers = [
      '结算单ID',
      '批次号',
      '结算周期',
      '标题',
      '状态',
      '订单数',
      '产品金额合计',
      '渠道费合计',
      '服务费合计',
      '可分配金额',
      '固定扣减合计',
      '税额合计',
      '实付金额合计',
      '生成时间',
      '确认时间',
      '操作人',
      '备注'
    ];

    if (options.includeHeader) {
      content += headers.map(h => this.formatCsvValue(h)).join(options.delimiter) + '\n';
    }

    const addSettlementRows = (list: SettlementOrder[]) => {
      for (const s of list) {
        const row = [
          s.settlementId,
          s.batchId || '',
          s.settlementCycle || '',
          s.title,
          s.status,
          s.totalOrders,
          this.formatAmountCsv(s.totalAmount),
          this.formatAmountCsv(s.totalChannelFee),
          this.formatAmountCsv(s.totalServiceFee),
          this.formatAmountCsv(s.totalDistributable),
          this.formatAmountCsv(s.totalDeduction),
          this.formatAmountCsv(s.totalTax),
          this.formatAmountCsv(s.totalActualPayment),
          s.generatedAt.toISOString(),
          s.confirmedAt?.toISOString() || '',
          s.operator || '',
          s.remarks || ''
        ];
        content += row.map(v => this.formatCsvValue(v)).join(options.delimiter) + '\n';
        rowCount++;
      }
    };

    if (settledSettlements.length > 0) {
      content += `\n===== 已结算 =====\n`;
      addSettlementRows(settledSettlements);
    }

    if (pendingSettlements.length > 0) {
      content += `\n===== 待结算 =====\n`;
      addSettlementRows(pendingSettlements);
    }

    if (cancelledSettlements.length > 0) {
      content += `\n===== 已撤销 =====\n`;
      addSettlementRows(cancelledSettlements);
    }

    return {
      success: true,
      result: {
        content,
        rowCount,
        type: CsvExportType.SETTLEMENT_LEVEL,
        generatedAt: new Date()
      }
    };
  }

  exportSettlementSummary(
    startDate: Date,
    endDate: Date,
    batchId?: string,
    emptyMessage?: string
  ): { success: boolean; result?: { content: string; settlementCount: number; generatedAt: Date }; error?: SharingError } {
    const dateError = this.validateDateRange(startDate, endDate);
    if (dateError) {
      return { success: false, error: dateError };
    }

    let settlements = this.settlementManager.getAllSettlements()
      .filter(s => s.generatedAt >= startDate && s.generatedAt <= endDate);

    if (batchId) {
      settlements = settlements.filter(s => s.batchId === batchId);
    }

    if (settlements.length === 0) {
      return {
        success: true,
        result: {
          content: emptyMessage || '指定时间段内无结算单数据，请检查查询条件',
          settlementCount: 0,
          generatedAt: new Date()
        }
      };
    }

    const settledSettlements = settlements.filter(s => s.status === SettlementStatus.CONFIRMED);
    const pendingSettlements = settlements.filter(s => s.status === SettlementStatus.PENDING || s.status === SettlementStatus.DRAFT);
    const cancelledSettlements = settlements.filter(s => s.status === SettlementStatus.CANCELLED);

    const lines: string[] = [];
    const width = 65;

    lines.push('='.repeat(width));
    lines.push('数据要素收益分账 - 结算单对账汇总');
    lines.push('='.repeat(width));
    lines.push('');
    lines.push(`统计周期: ${startDate.toLocaleDateString()} ~ ${endDate.toLocaleDateString()}`);
    lines.push(`生成时间: ${new Date().toLocaleString()}`);
    lines.push(`结算单总数: ${settlements.length}`);
    lines.push(`  - 已结算: ${settledSettlements.length} 笔`);
    lines.push(`  - 待结算: ${pendingSettlements.length} 笔`);
    lines.push(`  - 已撤销: ${cancelledSettlements.length} 笔`);
    lines.push('');

    const addSettlementSection = (title: string, list: SettlementOrder[], statusLabel: string) => {
      if (list.length === 0) return;

      lines.push('-'.repeat(width));
      lines.push(`【${title}】共 ${list.length} 笔`);
      lines.push('-'.repeat(width));
      lines.push('');

      for (const s of list) {
        lines.push(`结算单: ${s.settlementId}`);
        lines.push(`  标题: ${s.title}`);
        lines.push(`  状态: ${statusLabel}`);
        lines.push(`  批次: ${s.batchId || '无'}`);
        lines.push(`  结算周期: ${s.settlementCycle || '无'}`);
        lines.push(`  订单数: ${s.totalOrders} 笔`);
        lines.push(generateSummaryLine('  产品金额', s.totalAmount, width));
        lines.push(generateSummaryLine('  渠道费', s.totalChannelFee, width));
        lines.push(generateSummaryLine('  服务费', s.totalServiceFee, width));
        lines.push(generateSummaryLine('  可分配金额', s.totalDistributable, width));
        lines.push(generateSummaryLine('  固定扣减', s.totalDeduction, width));
        lines.push(generateSummaryLine('  税额', s.totalTax, width));
        lines.push('  ' + '='.repeat(width - 2));
        lines.push(generateSummaryLine('  实付金额', s.totalActualPayment, width));
        lines.push('');

        lines.push(`  参与方明细 (${s.participantItems.length} 方):`);
        for (const p of s.participantItems) {
          lines.push(`    [${p.role}] ${p.participantName} (${p.participantId}):`);
          lines.push(generateSummaryLine('      税前金额', p.preTaxAmount, width - 6));
          lines.push(generateSummaryLine('      税额', p.taxAmount, width - 6));
          lines.push(generateSummaryLine('      税后应付', p.afterTaxAmount, width - 6));
          lines.push(`      订单: ${p.orderIds.join(', ')}`);
          lines.push('');
        }

        lines.push(`  操作信息:`);
        lines.push(`    生成时间: ${s.generatedAt.toLocaleString()}`);
        if (s.confirmedAt) {
          lines.push(`    确认时间: ${s.confirmedAt.toLocaleString()}`);
        }
        if (s.cancelledAt) {
          lines.push(`    撤销时间: ${s.cancelledAt.toLocaleString()}`);
        }
        if (s.operator) {
          lines.push(`    操作人: ${s.operator}`);
        }
        if (s.remarks) {
          lines.push(`    备注: ${s.remarks}`);
        }
        lines.push('');
      }
    };

    addSettlementSection('已结算', settledSettlements, '已结算');
    addSettlementSection('待结算', pendingSettlements, '待结算');
    addSettlementSection('已撤销', cancelledSettlements, '已撤销');

    lines.push('='.repeat(width));
    lines.push('汇总完成');
    lines.push('='.repeat(width));

    return {
      success: true,
      result: {
        content: lines.join('\n'),
        settlementCount: settlements.length,
        generatedAt: new Date()
      }
    };
  }

  exportAmountLink(
    startDate: Date,
    endDate: Date,
    batchId?: string,
    emptyMessage?: string
  ): { success: boolean; result?: AmountLinkExportResult; error?: SharingError } {
    const dateError = this.validateDateRange(startDate, endDate);
    if (dateError) {
      return { success: false, error: dateError };
    }

    const orders = this.orderManager
      .getAllOrders()
      .filter(o => o.createdAt >= startDate && o.createdAt <= endDate)
      .filter(o => !batchId || o.batchId === batchId);

    if (orders.length === 0) {
      return {
        success: true,
        result: {
          summary: {
            totalOrders: 0,
            totalOrderAmount: 0,
            totalChannelFee: 0,
            totalServiceFee: 0,
            totalDistributable: 0,
            totalPreTax: 0,
            totalTax: 0,
            totalAfterTax: 0,
            totalSettled: 0,
            totalUnsettled: 0,
            totalPaid: 0,
            totalUnpaid: 0,
            verification: {
              distributableMatches: true,
              settlementMatches: true,
              paymentMatches: true,
              details: ['无订单数据']
            }
          },
          items: [],
          content: emptyMessage || '指定时间段内无金额链路数据，请检查查询条件',
          generatedAt: new Date()
        }
      };
    }

    const items: AmountLinkItem[] = [];
    const verificationDetails: string[] = [];

    let totalOrderAmount = 0;
    let totalChannelFee = 0;
    let totalServiceFee = 0;
    let totalDistributable = 0;
    let totalPreTax = 0;
    let totalTax = 0;
    let totalAfterTax = 0;
    let totalSettled = 0;
    let totalUnsettled = 0;
    let totalPaid = 0;
    let totalUnpaid = 0;

    const settlements = this.settlementManager.getAllSettlements();
    const paymentPlans = this.settlementManager.getAllPaymentPlans();

    for (const order of orders) {
      totalOrderAmount = this.roundTo(totalOrderAmount + order.totalAmount);
      totalChannelFee = this.roundTo(totalChannelFee + order.channelFee);
      totalServiceFee = this.roundTo(totalServiceFee + order.serviceFee);
      totalDistributable = this.roundTo(totalDistributable + order.distributableAmount);

      const orderSettlement = settlements.find(s => s.orderItems.some(oi => oi.orderId === order.orderId));
      const orderPaymentPlan = paymentPlans.find(p => p.settlementId === orderSettlement?.settlementId);

      if (order.previewResult) {
        for (const result of order.previewResult.participantResults) {
          totalPreTax = this.roundTo(totalPreTax + result.preTaxAmount);
          totalTax = this.roundTo(totalTax + result.taxAmount);
          totalAfterTax = this.roundTo(totalAfterTax + result.afterTaxAmount);

          let settlementId: string | undefined;
          let settlementStatus: SettlementStatus | undefined;
          let settledAmount: number | undefined;
          let paymentPlanId: string | undefined;
          let paymentStatus: PaymentStatus | undefined;
          let paidAmount: number | undefined;
          let unpaidAmount: number | undefined;
          let paymentNo: string | undefined;
          let paymentTime: Date | undefined;

          if (orderSettlement) {
            settlementId = orderSettlement.settlementId;
            settlementStatus = orderSettlement.status;
            const participantItem = orderSettlement.participantItems.find(p => p.participantId === result.participantId);
            if (participantItem && order.status === SharingStatus.SETTLED) {
              settledAmount = this.roundTo(participantItem.finalAmount / participantItem.orderCount);
              totalSettled = this.roundTo(totalSettled + settledAmount);
            } else {
              totalUnsettled = this.roundTo(totalUnsettled + result.finalAmount);
            }
          } else {
            totalUnsettled = this.roundTo(totalUnsettled + result.finalAmount);
          }

          if (orderPaymentPlan) {
            paymentPlanId = orderPaymentPlan.planId;
            const paymentItem = orderPaymentPlan.items.find(i => i.participantId === result.participantId);
            if (paymentItem) {
              paymentStatus = paymentItem.paymentStatus;
              paidAmount = this.roundTo(paymentItem.paidAmount / paymentItem.orderCount);
              unpaidAmount = this.roundTo(paymentItem.unpaidAmount / paymentItem.orderCount);
              paymentNo = paymentItem.paymentNo;
              paymentTime = paymentItem.paymentTime;
              totalPaid = this.roundTo(totalPaid + paidAmount);
              totalUnpaid = this.roundTo(totalUnpaid + unpaidAmount);
            }
          }

          items.push({
            orderId: order.orderId,
            productName: order.productName,
            orderAmount: this.roundTo(order.totalAmount),
            channelFee: this.roundTo(order.channelFee),
            serviceFee: this.roundTo(order.serviceFee),
            distributableAmount: this.roundTo(order.distributableAmount),
            participantId: result.participantId,
            participantName: result.participantName,
            preTaxAmount: this.roundTo(result.preTaxAmount),
            taxAmount: this.roundTo(result.taxAmount),
            afterTaxAmount: this.roundTo(result.afterTaxAmount),
            settlementId,
            settlementStatus,
            settledAmount,
            paymentPlanId,
            paymentStatus,
            paidAmount,
            unpaidAmount,
            paymentNo,
            paymentTime
          });
        }
      }
    }

    const distributableMatches = Math.abs(totalDistributable - (totalPreTax)) < 0.01;
    if (distributableMatches) {
      verificationDetails.push('分账可分配金额与参与方税前金额合计一致');
    } else {
      verificationDetails.push(`分账可分配金额(${totalDistributable.toFixed(2)})与参与方税前金额合计(${totalPreTax.toFixed(2)})差异 ${(totalDistributable - totalPreTax).toFixed(2)}`);
    }

    const settlementMatches = Math.abs((totalSettled + totalUnsettled) - totalAfterTax) < 0.01;
    if (settlementMatches) {
      verificationDetails.push('参与方税后金额与结算金额合计一致');
    } else {
      verificationDetails.push(`参与方税后金额(${totalAfterTax.toFixed(2)})与结算金额合计(${(totalSettled + totalUnsettled).toFixed(2)})差异 ${(totalAfterTax - totalSettled - totalUnsettled).toFixed(2)}`);
    }

    const paymentMatches = Math.abs((totalPaid + totalUnpaid) - totalSettled) < 0.01;
    if (paymentMatches) {
      verificationDetails.push('结算金额与付款金额合计一致');
    } else {
      verificationDetails.push(`结算金额(${totalSettled.toFixed(2)})与付款金额合计(${(totalPaid + totalUnpaid).toFixed(2)})差异 ${(totalSettled - totalPaid - totalUnpaid).toFixed(2)}`);
    }

    const summary: AmountLinkSummary = {
      totalOrders: orders.length,
      totalOrderAmount,
      totalChannelFee,
      totalServiceFee,
      totalDistributable,
      totalPreTax,
      totalTax,
      totalAfterTax,
      totalSettled,
      totalUnsettled,
      totalPaid,
      totalUnpaid,
      verification: {
        distributableMatches,
        settlementMatches,
        paymentMatches,
        details: verificationDetails
      }
    };

    const content = this.generateAmountLinkText(summary, items);

    return {
      success: true,
      result: {
        summary,
        items: deepClone(items),
        content,
        generatedAt: new Date()
      }
    };
  }

  private generateAmountLinkText(summary: AmountLinkSummary, items: AmountLinkItem[]): string {
    const lines: string[] = [];
    const width = 80;

    lines.push('='.repeat(width));
    lines.push('数据要素收益分账 - 金额链路对账');
    lines.push('='.repeat(width));
    lines.push('');
    lines.push(`生成时间: ${new Date().toLocaleString()}`);
    lines.push(`订单总数: ${summary.totalOrders} 笔`);
    lines.push('');

    lines.push('-'.repeat(width));
    lines.push('一、金额汇总');
    lines.push('-'.repeat(width));
    lines.push(generateSummaryLine('产品金额合计', summary.totalOrderAmount, width));
    lines.push(generateSummaryLine('减：渠道费合计', summary.totalChannelFee, width));
    lines.push(generateSummaryLine('减：服务费合计', summary.totalServiceFee, width));
    lines.push(generateSummaryLine('可分配金额合计', summary.totalDistributable, width));
    lines.push(generateSummaryLine('参与方税前金额合计', summary.totalPreTax, width));
    lines.push(generateSummaryLine('减：税额合计', summary.totalTax, width));
    lines.push(generateSummaryLine('参与方税后金额合计', summary.totalAfterTax, width));
    lines.push('');
    lines.push(generateSummaryLine('已结算金额', summary.totalSettled, width));
    lines.push(generateSummaryLine('待结算金额', summary.totalUnsettled, width));
    lines.push('');
    lines.push(generateSummaryLine('已付款金额', summary.totalPaid, width));
    lines.push(generateSummaryLine('待付款金额', summary.totalUnpaid, width));
    lines.push('');

    lines.push('-'.repeat(width));
    lines.push('二、金额一致性校验');
    lines.push('-'.repeat(width));
    for (const detail of summary.verification.details) {
      const status = detail.includes('一致') ? '✅' : '⚠️';
      lines.push(`${status} ${detail}`);
    }
    lines.push('');

    lines.push('-'.repeat(width));
    lines.push('三、明细列表');
    lines.push('-'.repeat(width));
    lines.push('');

    for (const item of items) {
      lines.push(`订单: ${item.orderId} - ${item.productName}`);
      lines.push(`  参与方: ${item.participantName} (${item.participantId})`);
      lines.push('  ' + '-'.repeat(width - 2));
      lines.push(generateSummaryLine('    订单金额', item.orderAmount, width - 4));
      lines.push(generateSummaryLine('    渠道费', item.channelFee, width - 4));
      lines.push(generateSummaryLine('    服务费', item.serviceFee, width - 4));
      lines.push(generateSummaryLine('    可分配金额', item.distributableAmount, width - 4));
      lines.push('  ' + '-'.repeat(width - 2));
      lines.push(generateSummaryLine('    税前金额', item.preTaxAmount, width - 4));
      lines.push(generateSummaryLine('    税额', item.taxAmount, width - 4));
      lines.push(generateSummaryLine('    税后金额', item.afterTaxAmount, width - 4));
      lines.push('  ' + '-'.repeat(width - 2));
      lines.push(`    结算状态: ${item.settlementStatus || '未结算'}`);
      if (item.settlementId) {
        lines.push(`    结算单ID: ${item.settlementId}`);
      }
      if (item.settledAmount !== undefined) {
        lines.push(generateSummaryLine('    已结算金额', item.settledAmount, width - 4));
      }
      if (item.paymentPlanId) {
        lines.push(`    付款计划ID: ${item.paymentPlanId}`);
        lines.push(`    付款状态: ${item.paymentStatus || PaymentStatus.PENDING}`);
        if (item.paidAmount !== undefined) {
          lines.push(generateSummaryLine('    已付款金额', item.paidAmount, width - 4));
        }
        if (item.unpaidAmount !== undefined) {
          lines.push(generateSummaryLine('    待付款金额', item.unpaidAmount, width - 4));
        }
        if (item.paymentNo) {
          lines.push(`    付款单号: ${item.paymentNo}`);
        }
        if (item.paymentTime) {
          lines.push(`    付款时间: ${item.paymentTime.toLocaleString()}`);
        }
      }
      lines.push('');
    }

    lines.push('='.repeat(width));
    lines.push('金额链路对账完成');
    lines.push('='.repeat(width));

    return lines.join('\n');
  }
}
