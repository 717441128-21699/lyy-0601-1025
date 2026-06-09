import {
  AuditLogEntry,
  OperationType,
  SharingStatus,
  SharingError,
  ErrorCode
} from '../types';
import { deepClone } from '../utils';

export class AuditLogManager {
  private logs: Map<string, AuditLogEntry[]> = new Map();
  private idempotentBatchResults: Map<string, any> = new Map();

  addLog(
    orderId: string,
    operationType: OperationType,
    previousStatus: SharingStatus,
    newStatus: SharingStatus,
    operator?: string,
    remarks?: string,
    details?: Record<string, unknown>
  ): AuditLogEntry {
    const entry: AuditLogEntry = {
      logId: `LOG_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      orderId,
      operationType,
      operator,
      operationTime: new Date(),
      previousStatus,
      newStatus,
      remarks,
      details
    };

    const orderLogs = this.logs.get(orderId) || [];
    orderLogs.push(entry);
    this.logs.set(orderId, orderLogs);

    return deepClone(entry);
  }

  getLogs(orderId: string): { success: boolean; logs?: AuditLogEntry[]; error?: SharingError } {
    if (!orderId || typeof orderId !== 'string' || orderId.trim() === '') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '订单ID不能为空且必须是字符串',
          details: { orderId, type: typeof orderId }
        }
      };
    }

    const logs = this.logs.get(orderId);
    if (!logs || logs.length === 0) {
      return {
        success: false,
        error: {
          code: ErrorCode.ORDER_NOT_FOUND,
          message: `订单 ${orderId} 不存在或无审计日志`,
          details: { orderId }
        }
      };
    }

    return { success: true, logs: deepClone(logs) };
  }

  getAllLogs(): AuditLogEntry[] {
    const allLogs: AuditLogEntry[] = [];
    for (const logs of this.logs.values()) {
      allLogs.push(...logs);
    }
    return deepClone(allLogs.sort((a, b) => b.operationTime.getTime() - a.operationTime.getTime()));
  }

  getIdempotentResult(key: string): any | null {
    return this.idempotentBatchResults.get(key) || null;
  }

  saveIdempotentResult(key: string, result: any): void {
    this.idempotentBatchResults.set(key, deepClone(result));
  }

  hasIdempotentKey(key: string): boolean {
    return this.idempotentBatchResults.has(key);
  }
}
