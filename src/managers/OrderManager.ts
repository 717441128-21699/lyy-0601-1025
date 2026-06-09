import {
  SharingOrder,
  SharingStatus,
  SharingError,
  ErrorCode,
  RegisterOrderRequest,
  SharingPreviewResult,
  ConfirmRequest,
  CancelRequest
} from '../types';
import { SharingCalculator } from '../engine/SharingCalculator';
import { ParticipantManager } from './ParticipantManager';

export class OrderManager {
  private orders: Map<string, SharingOrder> = new Map();
  private calculator: SharingCalculator;
  private participantManager: ParticipantManager;

  constructor(calculator: SharingCalculator, participantManager: ParticipantManager) {
    this.calculator = calculator;
    this.participantManager = participantManager;
  }

  registerOrder(
    request: RegisterOrderRequest
  ): { success: boolean; order?: SharingOrder; error?: SharingError } {
    if (this.orders.has(request.orderId)) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_PARAMETER,
          message: `订单 ${request.orderId} 已存在`,
          details: { orderId: request.orderId }
        }
      };
    }

    const amountError = this.calculator.validateAmounts(
      request.totalAmount,
      request.channelFee,
      request.serviceFee
    );
    if (amountError) {
      return { success: false, error: amountError };
    }

    const configError = this.calculator.validateParticipantConfigs(
      request.participantConfigs,
      this.participantManager.getParticipantsMap()
    );
    if (configError) {
      return { success: false, error: configError };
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
      participantConfigs: request.participantConfigs,
      settlementCycle: request.settlementCycle,
      status: SharingStatus.PENDING,
      createdAt: new Date(),
      remarks: request.remarks
    };

    this.orders.set(request.orderId, order);
    return { success: true, order };
  }

  previewSharing(
    orderId: string
  ): { success: boolean; result?: SharingPreviewResult; error?: SharingError } {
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

    order.previewResult = result;
    order.status = SharingStatus.PREVIEWED;

    return { success: true, result };
  }

  confirmSharing(
    request: ConfirmRequest
  ): { success: boolean; order?: SharingOrder; error?: SharingError } {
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

    if (order.status === SharingStatus.CONFIRMED || order.status === SharingStatus.SETTLED) {
      return {
        success: false,
        error: {
          code: ErrorCode.DUPLICATE_CONFIRM,
          message: `订单 ${request.orderId} 已确认，请勿重复操作`,
          details: { orderId: request.orderId, currentStatus: order.status }
        }
      };
    }

    if (order.status === SharingStatus.CANCELLED) {
      return {
        success: false,
        error: {
          code: ErrorCode.INVALID_STATUS,
          message: `订单 ${request.orderId} 已取消，无法确认`,
          details: { orderId: request.orderId, currentStatus: order.status }
        }
      };
    }

    if (!order.previewResult) {
      const previewResult = this.previewSharing(request.orderId);
      if (!previewResult.success || !previewResult.result) {
        return { success: false, error: previewResult.error };
      }
    }

    order.status = SharingStatus.CONFIRMED;
    order.confirmedAt = new Date();
    if (request.confirmRemark) {
      order.remarks = order.remarks
        ? `${order.remarks}; ${request.confirmRemark}`
        : request.confirmRemark;
    }

    return { success: true, order };
  }

  cancelSharing(
    request: CancelRequest
  ): { success: boolean; order?: SharingOrder; error?: SharingError } {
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

    order.status = SharingStatus.CANCELLED;
    order.cancelledAt = new Date();
    order.remarks = order.remarks
      ? `${order.remarks}; 取消原因: ${request.cancelReason}`
      : `取消原因: ${request.cancelReason}`;

    return { success: true, order };
  }

  recalculateSharing(
    orderId: string
  ): { success: boolean; result?: SharingPreviewResult; error?: SharingError } {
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

    order.previewResult = result;
    order.status = SharingStatus.RECALCULATED;

    return { success: true, result };
  }

  markAsSettled(orderId: string): { success: boolean; order?: SharingOrder; error?: SharingError } {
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
          message: `只有已确认的订单才能标记为已结算`,
          details: { orderId, currentStatus: order.status }
        }
      };
    }

    order.status = SharingStatus.SETTLED;
    order.settledAt = new Date();

    return { success: true, order };
  }

  getOrder(orderId: string): SharingOrder | undefined {
    return this.orders.get(orderId);
  }

  getOrderStatus(orderId: string): { success: boolean; status?: SharingStatus; error?: SharingError } {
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
    return Array.from(this.orders.values()).filter((o) => o.status === status);
  }

  getOrdersByBatch(batchId: string): SharingOrder[] {
    return Array.from(this.orders.values()).filter((o) => o.batchId === batchId);
  }

  getAllOrders(): SharingOrder[] {
    return Array.from(this.orders.values());
  }

  updateOrderParticipantConfigs(
    orderId: string,
    participantConfigs: typeof this.calculator extends SharingCalculator
      ? Parameters<typeof this.calculator['validateParticipantConfigs']>[0]
      : never
  ): { success: boolean; order?: SharingOrder; error?: SharingError } {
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
          message: `已确认或已结算的订单无法修改参与方配置`,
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

    order.participantConfigs = participantConfigs;
    order.previewResult = undefined;
    order.status = SharingStatus.PENDING;

    return { success: true, order };
  }
}
