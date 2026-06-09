import {
  Participant,
  ParticipantConfig,
  ParticipantSharingResult,
  SharingPreviewResult,
  SharingError,
  ErrorCode,
  DeductionItem
} from '../types';
import { validateAmount, validateRatio, validateNumber, deepClone } from '../utils';

export class SharingCalculator {
  private roundTo(value: number, decimals: number = 2): number {
    return Number(Math.round(Number(value + 'e' + decimals)) + 'e-' + decimals);
  }

  validateAmounts(
    totalAmount: number,
    channelFee: number,
    serviceFee: number
  ): SharingError | null {
    const totalAmountError = validateAmount(totalAmount, '产品金额', true);
    if (totalAmountError) return totalAmountError;

    const channelFeeError = validateAmount(channelFee, '渠道费', false);
    if (channelFeeError) return channelFeeError;

    const serviceFeeError = validateAmount(serviceFee, '服务费', false);
    if (serviceFeeError) return serviceFeeError;

    const totalDeduction = channelFee + serviceFee;
    if (totalDeduction > totalAmount) {
      return {
        code: ErrorCode.INVALID_AMOUNT,
        message: `渠道费(${channelFee.toFixed(2)})与服务费(${serviceFee.toFixed(2)})之和(${totalDeduction.toFixed(2)})不能超过产品金额(${totalAmount.toFixed(2)})`,
        details: { totalAmount, channelFee, serviceFee, totalDeduction }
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
        message: '参与方配置不能为空，请至少配置一个参与方',
        details: { configCount: configs?.length || 0 }
      };
    }

    for (let i = 0; i < configs.length; i++) {
      const config = configs[i];
      const participantName = participants.get(config.participantId)?.name || config.participantId;

      if (!participants.has(config.participantId)) {
        return {
          code: ErrorCode.PARTICIPANT_NOT_FOUND,
          message: `第${i + 1}个参与方「${participantName}」未注册，请先添加参与方配置`,
          details: { participantId: config.participantId, index: i }
        };
      }

      if (!config.participantId || config.participantId.trim() === '') {
        return {
          code: ErrorCode.INVALID_PARAMETER,
          message: `第${i + 1}个参与方ID不能为空`,
          details: { index: i }
        };
      }

      const ratioError = validateRatio(config.ratio, `参与方「${participantName}」的比例`);
      if (ratioError) return ratioError;

      if (config.fixedAmount !== undefined && config.fixedAmount !== null) {
        const fixedAmountError = validateAmount(config.fixedAmount, `参与方「${participantName}」的固定扣减金额`, false);
        if (fixedAmountError) return fixedAmountError;
      }

      if (config.priority !== undefined && config.priority !== null) {
        const priorityError = validateNumber(config.priority, {
          fieldName: `参与方「${participantName}」的优先级`,
          min: 0,
          maxDecimals: 0
        });
        if (priorityError) return priorityError;
      }
    }

    const participantIds = configs.map(c => c.participantId);
    const duplicateIds = participantIds.filter((id, index) => participantIds.indexOf(id) !== index);
    if (duplicateIds.length > 0) {
      const id = duplicateIds[0];
      const name = participants.get(id)?.name || id;
      return {
        code: ErrorCode.INVALID_PARAMETER,
        message: `参与方配置存在重复:「${name}」(${id})，每个参与方只能配置一次`,
        details: { duplicateIds }
      };
    }

    const totalRatio = configs.reduce((sum, c) => sum + c.ratio, 0);
    if (Math.abs(totalRatio - 100) > 0.0001) {
      return {
        code: ErrorCode.RATIO_NOT_100,
        message: `所有参与方比例之和必须等于100%，当前合计为 ${totalRatio.toFixed(4)}%，差额 ${(100 - totalRatio).toFixed(4)}%`,
        details: {
          totalRatio,
          expected: 100,
          diff: 100 - totalRatio,
          breakdown: configs.map(c => ({
            participantId: c.participantId,
            name: participants.get(c.participantId)?.name,
            ratio: c.ratio
          }))
        }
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
    if (!orderId || orderId.trim() === '') {
      return {
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '订单ID不能为空',
          details: { orderId }
        }
      };
    }

    if (!settlementCycle || settlementCycle.trim() === '') {
      return {
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '结算周期不能为空',
          details: { settlementCycle }
        }
      };
    }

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

      return { result: deepClone(result) };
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
