import { Participant, SharingError, ErrorCode, ParticipantRole } from '../types';

export class ParticipantManager {
  private participants: Map<string, Participant> = new Map();

  addParticipant(participant: Participant): { success: boolean; error?: SharingError } {
    if (!participant.id || !participant.name) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '参与方ID和名称不能为空',
          details: { participantId: participant.id, name: participant.name }
        }
      };
    }

    if (participant.taxRate < 0 || participant.taxRate > 100) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '税率必须在0-100之间',
          details: { taxRate: participant.taxRate }
        }
      };
    }

    if (!Object.values(ParticipantRole).includes(participant.role)) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: `无效的参与方角色: ${participant.role}`,
          details: { role: participant.role, validRoles: Object.values(ParticipantRole) }
        }
      };
    }

    if (this.participants.has(participant.id)) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: `参与方ID ${participant.id} 已存在`,
          details: { participantId: participant.id }
        }
      };
    }

    this.participants.set(participant.id, { ...participant });
    return { success: true };
  }

  updateParticipant(
    id: string,
    updates: Partial<Participant>
  ): { success: boolean; error?: SharingError } {
    const existing = this.participants.get(id);
    if (!existing) {
      return {
        success: false,
        error: {
          code: ErrorCode.PARTICIPANT_NOT_FOUND,
          message: `参与方 ${id} 不存在`,
          details: { participantId: id }
        }
      };
    }

    if (updates.taxRate !== undefined && (updates.taxRate < 0 || updates.taxRate > 100)) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '税率必须在0-100之间',
          details: { taxRate: updates.taxRate }
        }
      };
    }

    if (updates.role !== undefined && !Object.values(ParticipantRole).includes(updates.role)) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: `无效的参与方角色: ${updates.role}`,
          details: { role: updates.role, validRoles: Object.values(ParticipantRole) }
        }
      };
    }

    this.participants.set(id, { ...existing, ...updates });
    return { success: true };
  }

  removeParticipant(id: string): { success: boolean; error?: SharingError } {
    if (!this.participants.has(id)) {
      return {
        success: false,
        error: {
          code: ErrorCode.PARTICIPANT_NOT_FOUND,
          message: `参与方 ${id} 不存在`,
          details: { participantId: id }
        }
      };
    }

    this.participants.delete(id);
    return { success: true };
  }

  getParticipant(id: string): Participant | undefined {
    return this.participants.get(id);
  }

  getAllParticipants(): Participant[] {
    return Array.from(this.participants.values());
  }

  getParticipantsMap(): Map<string, Participant> {
    return new Map(this.participants);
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
