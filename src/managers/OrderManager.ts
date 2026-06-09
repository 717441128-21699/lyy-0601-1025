import {
  SharingOrder,
  SharingStatus,
  SharingError,
  ErrorCode,
  RegisterOrderRequest,
  SharingPreviewResult,
  ConfirmRequest,
  CancelRequest,
  BatchConfirmRequest,
  BatchConfirmResult,
  BatchConfirmItemResult,
  BatchConfirmCategory,
  ParticipantConfig,
  OperationType,
  AuditLogEntry
} from '../types';
import { SharingCalculator } from '../engine/SharingCalculator';
import { ParticipantManager } from './ParticipantManager';
import { AuditLogManager } from './AuditLogManager';
import { deepClone, validateAmount, validateNumber } from '../utils';

export class OrderManager {
  private orders: Map<string, SharingOrder> = new Map();
  private calculator: SharingCalculator;
  private participantManager: ParticipantManager;
  private auditLogManager: AuditLogManager;

  constructor(
    calculator: SharingCalculator,
    participantManager: ParticipantManager,
    auditLogManager: AuditLogManager
  ) {
    this.calculator = calculator;
    this.participantManager = participantManager;
    this.auditLogManager = auditLogManager;
  }

  private validateRegisterRequest(request: RegisterOrderRequest): SharingError | null {
    if (!request || typeof request !== 'object') {
      return {
        code: ErrorCode.INVALID_PARAMETER,
        message: '订单登记请求不能为空且必须是对象',
        details: { request }
      };
    }

    if (!request.orderId || typeof request.orderId !== 'string' || request.orderId.trim() === '') {
      return {
        code: ErrorCode.INVALID_PARAMETER,
        message: '订单ID不能为空且必须是字符串',
        details: { orderId: request.orderId, type: typeof request.orderId }
      };
    }

    if (!request.productId || typeof request.productId !== 'string' || request.productId.trim() === '') {
      return {
        code: ErrorCode.INVALID_PARAMETER,
        message: '产品ID不能为空且必须是字符串',
        details: { productId: request.productId, type: typeof request.productId }
      };
    }

    if (!request.productName || typeof request.productName !== 'string' || request.productName.trim() === '') {
      return {
        code: ErrorCode.INVALID_PARAMETER,
        message: '产品名称不能为空且必须是字符串',
        details: { productName: request.productName, type: typeof request.productName }
      };
    }

    if (!request.settlementCycle || typeof request.settlementCycle !== 'string' || request.settlementCycle.trim() === '') {
      return {
        code: ErrorCode.INVALID_PARAMETER,
        message: '结算周期不能为空且必须是字符串',
        details: { settlementCycle: request.settlementCycle, type: typeof request.settlementCycle }
      };
    }

    if (request.batchId !== undefined && request.batchId !== null) {
      if (typeof request.batchId !== 'string' || request.batchId.trim() === '') {
        return {
          code: ErrorCode.INVALID_PARAMETER,
          message: '批次号必须是非空字符串',
          details: { batchId: request.batchId, type: typeof request.batchId }
        };
      }
    }

    if (!request.participantConfigs || !Array.isArray(request.participantConfigs)) {
      return {
        code: ErrorCode.INVALID_PARAMETER,
        message: '参与方配置必须是非空数组',
        details: { participantConfigs: request.participantConfigs, type: typeof request.participantConfigs }
      };
    }

    const amountError = this.calculator.validateAmounts(
      request.totalAmount,
      request.channelFee,
      request.serviceFee
    );
    if (amountError) return amountError;

    const configError = this.calculator.validateParticipantConfigs(
      request.participantConfigs,
      this.participantManager.getParticipantsMap()
    );
    if (configError) return configError;

    return null;
  }

  private addAuditLog(
    orderId: string,
    operationType: OperationType,
    previousStatus: SharingStatus,
    newStatus: SharingStatus,
    operator?: string,
    remarks?: string,
    details?: Record<string, unknown>
  ): AuditLogEntry {
    return this.auditLogManager.addLog(
      orderId,
      operationType,
      previousStatus,
      newStatus,
      operator,
      remarks,
      details
    );
  }

  registerOrder(
    request: RegisterOrderRequest
  ): { success: boolean; order?: SharingOrder; error?: SharingError } {
    const validationError = this.validateRegisterRequest(request);
    if (validationError) {
      return { success: false, error: validationError };
    }

    if (this.orders.has(request.orderId)) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: `订单 ${request.orderId} 已存在，请勿重复登记`,
          details: { orderId: request.orderId }
        }
      };
    }

    const distributableAmount = request.totalAmount - request.channelFee - request.serviceFee;

    const order: SharingOrder = {
      orderId: request.orderId,
      batchId: request.batchId,
      productId: request.productId,
      productName: request.productName,
      totalAmount: request.totalAmount,
      channelFee: request.channelFee,
      serviceFee: request.serviceFee,
      distributableAmount,
      participantConfigs: deepClone(request.participantConfigs),
      settlementCycle: request.settlementCycle,
      status: SharingStatus.PENDING,
      createdAt: new Date(),
      remarks: request.remarks
    };

    this.orders.set(request.orderId, order);

    this.addAuditLog(
      request.orderId,
      OperationType.REGISTER,
      SharingStatus.PENDING,
      SharingStatus.PENDING,
      undefined,
      request.remarks,
      {
        totalAmount: request.totalAmount,
        productName: request.productName
      }
    );

    return { success: true, order: deepClone(order) };
  }

  previewSharing(
    orderId: string
  ): { success: boolean; result?: SharingPreviewResult; error?: SharingError } {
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

    const order = this.orders.get(orderId);
    if (!order) {
      return {
        success: false,
        error: {
          code: ErrorCode.ORDER_NOT_FOUND,
          message: `订单 ${orderId} 不存在`,
          details: { orderId }
        }
      };
    }

    const previousStatus = order.status;

    const { result, error } = this.calculator.calculate(
      order.orderId,
      order.totalAmount,
      order.channelFee,
      order.serviceFee,
      order.participantConfigs,
      this.participantManager.getParticipantsMap(),
      order.settlementCycle
    );

    if (error) {
      return { success: false, error };
    }

    order.previewResult = deepClone(result!);
    order.status = SharingStatus.PREVIEWED;

    this.addAuditLog(
      orderId,
      OperationType.PREVIEW,
      previousStatus,
      SharingStatus.PREVIEWED,
      undefined,
      undefined,
      {
        distributableAmount: result!.distributableAmount,
        totalTax: result!.totalTax
      }
    );

    return { success: true, result: deepClone(result!) };
  }

  private doConfirm(order: SharingOrder, operator?: string, confirmRemark?: string): BatchConfirmItemResult {
    if (order.status === SharingStatus.CONFIRMED || order.status === SharingStatus.SETTLED) {
      const error = {
        code: ErrorCode.DUPLICATE_CONFIRM,
        message: `订单 ${order.orderId} 已确认/已结算，请勿重复操作`,
        details: { orderId: order.orderId, currentStatus: order.status }
      };
      return {
        orderId: order.orderId,
        success: false,
        finalStatus: order.status,
        category: BatchConfirmCategory.DUPLICATE,
        errorMessage: error.message,
        error,
        confirmedAt: order.confirmedAt
      };
    }

    if (order.status === SharingStatus.CANCELLED) {
      const error = {
        code: ErrorCode.INVALID_STATUS,
        message: `订单 ${order.orderId} 已取消，无法确认`,
        details: { orderId: order.orderId, currentStatus: order.status }
      };
      return {
        orderId: order.orderId,
        success: false,
        finalStatus: order.status,
        category: BatchConfirmCategory.CANCELLED,
        errorMessage: error.message,
        error
      };
    }

    const previousStatus = order.status;

    if (!order.previewResult) {
      const previewResult = this.previewSharing(order.orderId);
      if (!previewResult.success || !previewResult.result) {
        return {
          orderId: order.orderId,
          success: false,
          finalStatus: order.status,
          category: BatchConfirmCategory.FAILED,
          errorMessage: previewResult.error?.message || '预览失败',
          error: previewResult.error
        };
      }
    }

    order.status = SharingStatus.CONFIRMED;
    order.confirmedAt = new Date();
    if (confirmRemark) {
      order.remarks = order.remarks
        ? `${order.remarks}; ${confirmRemark}`
        : confirmRemark;
    }

    this.addAuditLog(
      order.orderId,
      OperationType.CONFIRM,
      previousStatus,
      SharingStatus.CONFIRMED,
      operator,
      confirmRemark
    );

    return {
      orderId: order.orderId,
      success: true,
      finalStatus: order.status,
      category: BatchConfirmCategory.SUCCESS,
      confirmedAt: order.confirmedAt
    };
  }

  confirmSharing(
    request: ConfirmRequest
  ): { success: boolean; order?: SharingOrder; error?: SharingError } {
    if (!request || typeof request !== 'object') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '确认请求不能为空且必须是对象',
          details: { request }
        }
      };
    }

    if (!request.orderId || typeof request.orderId !== 'string' || request.orderId.trim() === '') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '订单ID不能为空且必须是字符串',
          details: { orderId: request.orderId, type: typeof request.orderId }
        }
      };
    }

    const order = this.orders.get(request.orderId);
    if (!order) {
      return {
        success: false,
        error: {
          code: ErrorCode.ORDER_NOT_FOUND,
          message: `订单 ${request.orderId} 不存在`,
          details: { orderId: request.orderId }
        }
      };
    }

    const result = this.doConfirm(order, request.operator, request.confirmRemark);
    if (result.success) {
      return { success: true, order: deepClone(order) };
    }
    return { success: false, error: result.error };
  }

  batchConfirmSharing(
    request: BatchConfirmRequest
  ): { success: boolean; result?: BatchConfirmResult; error?: SharingError } {
    if (!request || typeof request !== 'object') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '批量确认请求不能为空且必须是对象',
          details: { request }
        }
      };
    }

    if (request.idempotentKey && typeof request.idempotentKey === 'string' && request.idempotentKey.trim() !== '') {
      const existingResult = this.auditLogManager.getIdempotentResult(request.idempotentKey);
      if (existingResult) {
        const resultWithFlag: BatchConfirmResult = {
          ...existingResult,
          idempotentKey: request.idempotentKey,
          isIdempotent: true
        };
        return { success: true, result: deepClone(resultWithFlag) };
      }
    }

    let orderIdsToConfirm: string[] = [];

    if (request.orderIds && Array.isArray(request.orderIds)) {
      if (request.orderIds.length === 0) {
        return {
          success: false,
          error: {
            code: ErrorCode.INVALID_PARAMETER,
            message: '订单ID列表不能为空',
            details: { orderIds: request.orderIds }
          }
        };
      }
      orderIdsToConfirm = [...request.orderIds];
    } else if (request.batchId && typeof request.batchId === 'string' && request.batchId.trim() !== '') {
      const orders = this.getOrdersByBatch(request.batchId);
      if (orders.length === 0) {
        return {
          success: false,
          error: {
            code: ErrorCode.BATCH_NOT_FOUND,
            message: `批次 ${request.batchId} 不存在或无订单`,
            details: { batchId: request.batchId }
          }
        };
      }
      orderIdsToConfirm = orders.map(o => o.orderId);
    } else {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '必须指定 orderIds 或 batchId',
          details: { request }
        }
      };
    }

    const items: BatchConfirmItemResult[] = [];
    const groupedResults: Record<BatchConfirmCategory, BatchConfirmItemResult[]> = {
      [BatchConfirmCategory.SUCCESS]: [],
      [BatchConfirmCategory.DUPLICATE]: [],
      [BatchConfirmCategory.CANCELLED]: [],
      [BatchConfirmCategory.FAILED]: [],
      [BatchConfirmCategory.NOT_FOUND]: []
    };

    let successCount = 0;
    let failedCount = 0;

    for (const orderId of orderIdsToConfirm) {
      const order = this.orders.get(orderId);
      
      if (!order) {
        const item: BatchConfirmItemResult = {
          orderId,
          success: false,
          finalStatus: 'NOT_FOUND',
          category: BatchConfirmCategory.NOT_FOUND,
          errorMessage: `订单 ${orderId} 不存在`
        };
        items.push(item);
        groupedResults[BatchConfirmCategory.NOT_FOUND].push(item);
        failedCount++;
        continue;
      }

      const result = this.doConfirm(order, request.operator, request.confirmRemark);
      items.push(result);
      groupedResults[result.category].push(result);

      if (result.success) {
        successCount++;
      } else {
        failedCount++;
      }
    }

    const batchResult: BatchConfirmResult = {
      batchId: request.batchId,
      idempotentKey: request.idempotentKey,
      isIdempotent: false,
      totalCount: orderIdsToConfirm.length,
      successCount,
      failedCount,
      items,
      groupedResults,
      operator: request.operator,
      completedAt: new Date()
    };

    if (request.idempotentKey && typeof request.idempotentKey === 'string' && request.idempotentKey.trim() !== '') {
      this.auditLogManager.saveIdempotentResult(request.idempotentKey, batchResult);
    }

    return { success: true, result: deepClone(batchResult) };
  }

  cancelSharing(
    request: CancelRequest
  ): { success: boolean; order?: SharingOrder; error?: SharingError } {
    if (!request || typeof request !== 'object') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '取消请求不能为空且必须是对象',
          details: { request }
        }
      };
    }

    if (!request.orderId || typeof request.orderId !== 'string' || request.orderId.trim() === '') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '订单ID不能为空且必须是字符串',
          details: { orderId: request.orderId, type: typeof request.orderId }
        }
      };
    }

    if (!request.cancelReason || typeof request.cancelReason !== 'string' || request.cancelReason.trim() === '') {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '取消原因不能为空且必须是字符串',
          details: { cancelReason: request.cancelReason, type: typeof request.cancelReason }
        }
      };
    }

    const order = this.orders.get(request.orderId);
    if (!order) {
      return {
        success: false,
        error: {
          code: ErrorCode.ORDER_NOT_FOUND,
          message: `订单 ${request.orderId} 不存在`,
          details: { orderId: request.orderId }
        }
      };
    }

    if (order.status === SharingStatus.SETTLED) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_STATUS,
          message: `订单 ${request.orderId} 已完成结算，无法取消`,
          details: { orderId: request.orderId, currentStatus: order.status }
        }
      };
    }

    if (order.status === SharingStatus.CANCELLED) {
      return {
        success: false,
        error: {
          code: ErrorCode.DUPLICATE_CONFIRM,
          message: `订单 ${request.orderId} 已取消，请勿重复操作`,
          details: { orderId: request.orderId, currentStatus: order.status }
        }
      };
    }

    const previousStatus = order.status;
    order.status = SharingStatus.CANCELLED;
    order.cancelledAt = new Date();
    order.remarks = order.remarks
      ? `${order.remarks}; 取消原因: ${request.cancelReason}`
      : `取消原因: ${request.cancelReason}`;

    this.addAuditLog(
      request.orderId,
      OperationType.CANCEL,
      previousStatus,
      SharingStatus.CANCELLED,
      request.operator,
      request.cancelReason
    );

    return { success: true, order: deepClone(order) };
  }

  recalculateSharing(
    orderId: string,
    operator?: string,
    remark?: string
  ): { success: boolean; result?: SharingPreviewResult; error?: SharingError } {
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

    const order = this.orders.get(orderId);
    if (!order) {
      return {
        success: false,
        error: {
          code: ErrorCode.ORDER_NOT_FOUND,
          message: `订单 ${orderId} 不存在`,
          details: { orderId }
        }
      };
    }

    if (order.status === SharingStatus.SETTLED) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_STATUS,
          message: `订单 ${orderId} 已完成结算，无法重算`,
          details: { orderId, currentStatus: order.status }
        }
      };
    }

    const previousStatus = order.status;

    const { result, error } = this.calculator.calculate(
      order.orderId,
      order.totalAmount,
      order.channelFee,
      order.serviceFee,
      order.participantConfigs,
      this.participantManager.getParticipantsMap(),
      order.settlementCycle
    );

    if (error) {
      return { success: false, error };
    }

    order.previewResult = deepClone(result!);
    order.status = SharingStatus.RECALCULATED;

    this.addAuditLog(
      orderId,
      OperationType.RECALCULATE,
      previousStatus,
      SharingStatus.RECALCULATED,
      operator,
      remark,
      {
        distributableAmount: result!.distributableAmount,
        totalTax: result!.totalTax
      }
    );

    return { success: true, result: deepClone(result!) };
  }

  markAsSettled(orderId: string, operator?: string): { success: boolean; order?: SharingOrder; error?: SharingError } {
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

    const order = this.orders.get(orderId);
    if (!order) {
      return {
        success: false,
        error: {
          code: ErrorCode.ORDER_NOT_FOUND,
          message: `订单 ${orderId} 不存在`,
          details: { orderId }
        }
      };
    }

    if (order.status !== SharingStatus.CONFIRMED) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_STATUS,
          message: `只有已确认的订单才能标记为已结算，当前状态: ${order.status}`,
          details: { orderId, currentStatus: order.status }
        }
      };
    }

    const previousStatus = order.status;
    order.status = SharingStatus.SETTLED;
    order.settledAt = new Date();

    this.addAuditLog(
      orderId,
      OperationType.SETTLE,
      previousStatus,
      SharingStatus.SETTLED,
      operator
    );

    return { success: true, order: deepClone(order) };
  }

  getOrder(orderId: string): SharingOrder | undefined {
    const order = this.orders.get(orderId);
    return order ? deepClone(order) : undefined;
  }

  getOrderStatus(orderId: string): { success: boolean; status?: SharingStatus; error?: SharingError } {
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

    const order = this.orders.get(orderId);
    if (!order) {
      return {
        success: false,
        error: {
          code: ErrorCode.ORDER_NOT_FOUND,
          message: `订单 ${orderId} 不存在`,
          details: { orderId }
        }
      };
    }

    return { success: true, status: order.status };
  }

  getOrdersByStatus(status: SharingStatus): SharingOrder[] {
    return Array.from(this.orders.values())
      .filter((o) => o.status === status)
      .map(o => deepClone(o));
  }

  getOrdersByBatch(batchId: string): SharingOrder[] {
    return Array.from(this.orders.values())
      .filter((o) => o.batchId === batchId)
      .map(o => deepClone(o));
  }

  getAllOrders(): SharingOrder[] {
    return Array.from(this.orders.values()).map(o => deepClone(o));
  }

  updateOrderParticipantConfigs(
    orderId: string,
    participantConfigs: ParticipantConfig[],
    operator?: string
  ): { success: boolean; order?: SharingOrder; error?: SharingError } {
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

    if (!participantConfigs || !Array.isArray(participantConfigs)) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: '参与方配置必须是非空数组',
          details: { participantConfigs, type: typeof participantConfigs }
        }
      };
    }

    const order = this.orders.get(orderId);
    if (!order) {
      return {
        success: false,
        error: {
          code: ErrorCode.ORDER_NOT_FOUND,
          message: `订单 ${orderId} 不存在`,
          details: { orderId }
        }
      };
    }

    if (order.status === SharingStatus.CONFIRMED || order.status === SharingStatus.SETTLED) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_STATUS,
          message: `已确认或已结算的订单无法修改参与方配置，当前状态: ${order.status}`,
          details: { orderId, currentStatus: order.status }
        }
      };
    }

    const configError = this.calculator.validateParticipantConfigs(
      participantConfigs,
      this.participantManager.getParticipantsMap()
    );
    if (configError) {
      return { success: false, error: configError };
    }

    const previousStatus = order.status;
    const oldConfigs = JSON.stringify(order.participantConfigs);
    order.participantConfigs = deepClone(participantConfigs);
    order.previewResult = undefined;
    order.status = SharingStatus.PENDING;

    this.addAuditLog(
      orderId,
      OperationType.UPDATE_CONFIG,
      previousStatus,
      SharingStatus.PENDING,
      operator,
      '更新参与方配置',
      {
        oldConfigs: JSON.parse(oldConfigs),
        newConfigs: participantConfigs
      }
    );

    return { success: true, order: deepClone(order) };
  }

  getAuditLogs(orderId: string): { success: boolean; logs?: AuditLogEntry[]; error?: SharingError } {
    return this.auditLogManager.getLogs(orderId);
  }

  getAllAuditLogs(): AuditLogEntry[] {
    return this.auditLogManager.getAllLogs();
  }
}
