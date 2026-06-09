import { Participant, SharingError, ErrorCode, ParticipantRole } from '../types';
import { validateTaxRate, validateNumber, deepClone } from '../utils';

export class ParticipantManager {
  private participants: Map<string, Participant> = new Map();

  addParticipant(participant: Participant): { success: boolean; error?: SharingError } {
    if (!participant || typeof participant !== 'object') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '参与方配置不能为空且必须是对象',
          details: { participant }
        }
      };
    }

    if (!participant.id || typeof participant.id !== 'string' || participant.id.trim() === '') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '参与方ID不能为空且必须是字符串',
          details: { participantId: participant.id, type: typeof participant.id }
        }
      };
    }

    if (!participant.name || typeof participant.name !== 'string' || participant.name.trim() === '') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '参与方名称不能为空且必须是字符串',
          details: { name: participant.name, type: typeof participant.name }
        }
      };
    }

    const taxRateError = validateTaxRate(participant.taxRate, `参与方「${participant.name}」的税率`);
    if (taxRateError) {
      return { success: false, error: taxRateError };
    }

    if (!participant.role || !Object.values(ParticipantRole).includes(participant.role)) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: `参与方「${participant.name}」的角色无效: ${participant.role}`,
          details: { role: participant.role, validRoles: Object.values(ParticipantRole) }
        }
      };
    }

    if (participant.bankAccount !== undefined && participant.bankAccount !== null) {
      if (typeof participant.bankAccount !== 'string') {
        return {
          success: false,
          error: {
            code: ErrorCode.INVALID_PARAMETER,
            message: `参与方「${participant.name}」的银行账号必须是字符串`,
            details: { name: participant.name, bankAccountType: typeof participant.bankAccount }
          }
        };
      }
    }

    if (this.participants.has(participant.id)) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: `参与方ID ${participant.id} 已存在，请勿重复添加`,
          details: { participantId: participant.id, name: participant.name }
        }
      };
    }

    this.participants.set(participant.id, deepClone(participant));
    return { success: true };
  }

  updateParticipant(
    id: string,
    updates: Partial<Participant>
  ): { success: boolean; error?: SharingError } {
    if (!id || typeof id !== 'string' || id.trim() === '') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '参与方ID不能为空且必须是字符串',
          details: { id, type: typeof id }
        }
      };
    }

    if (!updates || typeof updates !== 'object') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '更新内容不能为空且必须是对象',
          details: { updates }
        }
      };
    }

    const existing = this.participants.get(id);
    if (!existing) {
      return {
        success: false,
        error: {
          code: ErrorCode.PARTICIPANT_NOT_FOUND,
          message: `参与方 ${id} 不存在，无法更新`,
          details: { participantId: id }
        }
      };
    }

    if (updates.taxRate !== undefined && updates.taxRate !== null) {
      const taxRateError = validateTaxRate(updates.taxRate, `参与方「${existing.name}」的税率`);
      if (taxRateError) {
        return { success: false, error: taxRateError };
      }
    }

    if (updates.role !== undefined && updates.role !== null) {
      if (!Object.values(ParticipantRole).includes(updates.role)) {
        return {
          success: false,
          error: {
            code: ErrorCode.INVALID_PARAMETER,
            message: `参与方「${existing.name}」的角色无效: ${updates.role}`,
            details: { role: updates.role, validRoles: Object.values(ParticipantRole) }
          }
        };
      }
    }

    if (updates.name !== undefined && updates.name !== null) {
      if (typeof updates.name !== 'string' || updates.name.trim() === '') {
        return {
          success: false,
          error: {
            code: ErrorCode.INVALID_PARAMETER,
            message: '参与方名称不能为空且必须是字符串',
            details: { name: updates.name }
          }
        };
      }
    }

    if (updates.id !== undefined && updates.id !== id) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '不允许修改参与方ID',
          details: { originalId: id, newId: updates.id }
        }
      };
    }

    this.participants.set(id, deepClone({ ...existing, ...updates }));
    return { success: true };
  }

  removeParticipant(id: string): { success: boolean; error?: SharingError } {
    if (!id || typeof id !== 'string' || id.trim() === '') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '参与方ID不能为空且必须是字符串',
          details: { id, type: typeof id }
        }
      };
    }

    if (!this.participants.has(id)) {
      return {
        success: false,
        error: {
          code: ErrorCode.PARTICIPANT_NOT_FOUND,
          message: `参与方 ${id} 不存在，无法删除`,
          details: { participantId: id }
        }
      };
    }

    this.participants.delete(id);
    return { success: true };
  }

  getParticipant(id: string): Participant | undefined {
    const participant = this.participants.get(id);
    return participant ? deepClone(participant) : undefined;
  }

  getAllParticipants(): Participant[] {
    return Array.from(this.participants.values()).map(p => deepClone(p));
  }

  getParticipantsMap(): Map<string, Participant> {
    const clonedMap = new Map<string, Participant>();
    this.participants.forEach((value, key) => {
      clonedMap.set(key, deepClone(value));
    });
    return clonedMap;
  }

  hasParticipant(id: string): boolean {
    return this.participants.has(id);
  }

  batchAddParticipants(
    participants: Participant[]
  ): { success: boolean; errors?: SharingError[] } {
    const errors: SharingError[] = [];

    for (const participant of participants) {
      const result = this.addParticipant(participant);
      if (!result.success && result.error) {
        errors.push(result.error);
      }
    }

    return {
      success: errors.length === 0,
      errors: errors.length > 0 ? errors : undefined
    };
  }
}
