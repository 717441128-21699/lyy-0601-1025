import {
  Participant,
  ParticipantConfig,
  ParticipantSharingResult,
  SharingPreviewResult,
  SharingError,
  ErrorCode,
  DeductionItem
} from '../types';

export class SharingCalculator {
  private roundTo(value: number, decimals: number = 2): number {
    return Number(Math.round(Number(value + 'e' + decimals)) + 'e-' + decimals);
  }

  validateAmounts(
    totalAmount: number,
    channelFee: number,
    serviceFee: number
  ): SharingError | null {
    if (totalAmount <= 0) {
      return {
        code: ErrorCode.INVALID_AMOUNT,
        message: '产品金额必须大于0',
        details: { totalAmount }
      };
    }
    if (channelFee < 0) {
      return {
        code: ErrorCode.NEGATIVE_AMOUNT,
        message: '渠道费不能为负数',
        details: { channelFee }
      };
    }
    if (serviceFee < 0) {
      return {
        code: ErrorCode.NEGATIVE_AMOUNT,
        message: '服务费不能为负数',
        details: { serviceFee }
      };
    }
    if (channelFee + serviceFee > totalAmount) {
      return {
        code: ErrorCode.INVALID_AMOUNT,
        message: '渠道费与服务费之和不能超过产品金额',
        details: { totalAmount, channelFee, serviceFee, sum: channelFee + serviceFee }
      };
    }
    return null;
  }

  validateParticipantConfigs(
    configs: ParticipantConfig[],
    participants: Map<string, Participant>
  ): SharingError | null {
    if (!configs || configs.length === 0) {
      return {
        code: ErrorCode.INVALID_PARAMETER,
        message: '参与方配置不能为空',
        details: { configCount: configs?.length || 0 }
      };
    }

    for (const config of configs) {
      if (!participants.has(config.participantId)) {
        return {
          code: ErrorCode.PARTICIPANT_NOT_FOUND,
          message: `参与方 ${config.participantId} 未注册`,
          details: { participantId: config.participantId }
        };
      }
      if (config.ratio < 0) {
        return {
          code: ErrorCode.INVALID_RATIO,
          message: `参与方 ${config.participantId} 的比例不能为负数`,
          details: { participantId: config.participantId, ratio: config.ratio }
        };
      }
      if (config.ratio > 100) {
        return {
          code: ErrorCode.INVALID_RATIO,
          message: `参与方 ${config.participantId} 的比例不能超过100%`,
          details: { participantId: config.participantId, ratio: config.ratio }
        };
      }
    }

    const totalRatio = configs.reduce((sum, c) => sum + c.ratio, 0);
    if (Math.abs(totalRatio - 100) > 0.0001) {
      return {
        code: ErrorCode.RATIO_NOT_100,
        message: `所有参与方比例之和必须等于100%，当前为 ${totalRatio.toFixed(2)}%`,
        details: { totalRatio, expected: 100 }
      };
    }

    return null;
  }

  calculateDeductions(
    participantId: string,
    baseAmount: number,
    config: ParticipantConfig
  ): DeductionItem[] {
    const deductions: DeductionItem[] = [];

    if (config.fixedAmount && config.fixedAmount > 0) {
      deductions.push({
        type: 'FIXED_DEDUCTION',
        name: '固定扣减',
        amount: config.fixedAmount,
        description: '预先约定的固定金额扣减'
      });
    }

    return deductions;
  }

  calculate(
    orderId: string,
    totalAmount: number,
    channelFee: number,
    serviceFee: number,
    participantConfigs: ParticipantConfig[],
    participants: Map<string, Participant>,
    settlementCycle: string
  ): { result?: SharingPreviewResult; error?: SharingError } {
    const amountError = this.validateAmounts(totalAmount, channelFee, serviceFee);
    if (amountError) {
      return { error: amountError };
    }

    const configError = this.validateParticipantConfigs(participantConfigs, participants);
    if (configError) {
      return { error: configError };
    }

    try {
      const distributableAmount = this.roundTo(totalAmount - channelFee - serviceFee);
      const warnings: string[] = [];

      if (distributableAmount === 0) {
        warnings.push('可分配金额为0，所有参与方应收金额均为0');
      }

      const sortedConfigs = [...participantConfigs].sort((a, b) =>
        (b.priority || 0) - (a.priority || 0)
      );

      const participantResults: ParticipantSharingResult[] = [];
      let remainingAmount = distributableAmount;
      let totalTax = 0;
      let totalDeduction = 0;
      let allocatedRatio = 0;

      for (let i = 0; i < sortedConfigs.length; i++) {
        const config = sortedConfigs[i];
        const participant = participants.get(config.participantId)!;
        const isLast = i === sortedConfigs.length - 1;

        let baseAmount: number;
        if (isLast) {
          const remainingRatio = 100 - allocatedRatio;
          if (Math.abs(remainingRatio - config.ratio) > 0.001) {
            warnings.push(
              `参与方 ${participant.name} 因四舍五入调整使用剩余比例 ${remainingRatio.toFixed(4)}%`
            );
          }
          baseAmount = this.roundTo(remainingAmount);
        } else {
          baseAmount = this.roundTo(distributableAmount * (config.ratio / 100));
          allocatedRatio += config.ratio;
        }

        remainingAmount = this.roundTo(remainingAmount - baseAmount);

        const deductions = this.calculateDeductions(participant.id, baseAmount, config);
        const totalDeductionForParticipant = deductions.reduce((sum, d) => sum + d.amount, 0);
        const preTaxAmount = this.roundTo(baseAmount - totalDeductionForParticipant);

        if (preTaxAmount < 0) {
          warnings.push(
            `参与方 ${participant.name} 税前金额为负数，已调整为0`
          );
        }

        const safePreTax = Math.max(0, preTaxAmount);
        const taxAmount = this.roundTo(safePreTax * (participant.taxRate / 100));
        const afterTaxAmount = this.roundTo(safePreTax - taxAmount);

        totalTax = this.roundTo(totalTax + taxAmount);
        totalDeduction = this.roundTo(totalDeduction + totalDeductionForParticipant);

        participantResults.push({
          participantId: participant.id,
          participantName: participant.name,
          role: participant.role,
          baseAmount,
          deductions,
          totalDeduction: totalDeductionForParticipant,
          preTaxAmount: safePreTax,
          taxAmount,
          taxRate: participant.taxRate,
          afterTaxAmount,
          finalAmount: afterTaxAmount,
          ratio: config.ratio,
          remarks: deductions.length > 0 ? '含扣减项' : undefined
        });
      }

      const actualSum = participantResults.reduce((sum, r) => sum + r.finalAmount, 0);
      const expectedSum = distributableAmount - totalTax - totalDeduction;
      if (Math.abs(actualSum - expectedSum) > 0.01) {
        warnings.push(
          `分账结果校验：实际总额 ${actualSum.toFixed(2)} 与预期 ${expectedSum.toFixed(2)} 存在微小差异`
        );
      }

      const result: SharingPreviewResult = {
        orderId,
        totalAmount,
        channelFee,
        serviceFee,
        distributableAmount,
        participantResults,
        totalTax,
        totalDeduction,
        settlementCycle,
        warnings
      };

      return { result };
    } catch (err) {
      return {
        error: {
          code: ErrorCode.CALCULATION_ERROR,
          message: '分账计算过程中发生错误',
          details: { error: err instanceof Error ? err.message : String(err) }
        }
      };
    }
  }
}
