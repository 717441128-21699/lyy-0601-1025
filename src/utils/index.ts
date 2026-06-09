import { SharingError, ErrorCode } from '../types';

export function deepClone<T>(obj: T): T {
  if (obj === null || obj === undefined) {
    return obj;
  }

  if (obj instanceof Date) {
    return new Date(obj.getTime()) as T;
  }

  if (obj instanceof Map) {
    const map = new Map();
    obj.forEach((value, key) => {
      map.set(key, deepClone(value));
    });
    return map as T;
  }

  if (obj instanceof Set) {
    const set = new Set();
    obj.forEach((value) => {
      set.add(deepClone(value));
    });
    return set as T;
  }

  if (Array.isArray(obj)) {
    return obj.map((item) => deepClone(item)) as T;
  }

  if (typeof obj === 'object') {
    const cloned = {} as Record<string, unknown>;
    for (const key in obj) {
      if (Object.prototype.hasOwnProperty.call(obj, key)) {
        cloned[key] = deepClone((obj as Record<string, unknown>)[key]);
      }
    }
    return cloned as T;
  }

  return obj;
}

export function freeze<T>(obj: T): Readonly<T> {
  if (typeof obj !== 'object' || obj === null) {
    return obj;
  }

  Object.freeze(obj);

  if (Array.isArray(obj)) {
    obj.forEach((item) => freeze(item));
  } else {
    for (const key in obj) {
      if (Object.prototype.hasOwnProperty.call(obj, key)) {
        freeze((obj as Record<string, unknown>)[key]);
      }
    }
  }

  return obj;
}

export interface ValidationOptions {
  fieldName: string;
  min?: number;
  max?: number;
  allowNegative?: boolean;
  requirePositive?: boolean;
  maxDecimals?: number;
}

export function validateNumber(
  value: unknown,
  options: ValidationOptions
): SharingError | null {
  const { fieldName, min, max, allowNegative = false, requirePositive = false, maxDecimals } = options;

  if (value === null || value === undefined) {
    return {
      code: ErrorCode.INVALID_PARAMETER,
      message: `${fieldName}不能为空`,
      details: { fieldName, value }
    };
  }

  if (typeof value !== 'number') {
    return {
      code: ErrorCode.INVALID_PARAMETER,
      message: `${fieldName}必须是数字类型`,
      details: { fieldName, value, type: typeof value }
    };
  }

  if (Number.isNaN(value)) {
    return {
      code: ErrorCode.INVALID_AMOUNT,
      message: `${fieldName}不能是NaN`,
      details: { fieldName, value }
    };
  }

  if (!Number.isFinite(value)) {
    return {
      code: ErrorCode.INVALID_AMOUNT,
      message: `${fieldName}不能是Infinity或-Infinity`,
      details: { fieldName, value }
    };
  }

  if (!allowNegative && value < 0) {
    return {
      code: ErrorCode.NEGATIVE_AMOUNT,
      message: `${fieldName}不能为负数`,
      details: { fieldName, value }
    };
  }

  if (requirePositive && value <= 0) {
    return {
      code: ErrorCode.INVALID_AMOUNT,
      message: `${fieldName}必须大于0`,
      details: { fieldName, value }
    };
  }

  if (min !== undefined && value < min) {
    return {
      code: ErrorCode.INVALID_AMOUNT,
      message: `${fieldName}不能小于${min}`,
      details: { fieldName, value, min }
    };
  }

  if (max !== undefined && value > max) {
    return {
      code: ErrorCode.INVALID_AMOUNT,
      message: `${fieldName}不能大于${max}`,
      details: { fieldName, value, max }
    };
  }

  if (maxDecimals !== undefined) {
    const decimalStr = String(value).split('.')[1];
    if (decimalStr && decimalStr.length > maxDecimals) {
      return {
        code: ErrorCode.INVALID_AMOUNT,
        message: `${fieldName}小数位数不能超过${maxDecimals}位`,
        details: { fieldName, value, actualDecimals: decimalStr.length, maxDecimals }
      };
    }
  }

  return null;
}

export function validateRatio(
  value: unknown,
  fieldName: string = '比例'
): SharingError | null {
  const numError = validateNumber(value, {
    fieldName,
    min: 0,
    max: 100,
    maxDecimals: 4
  });

  if (numError) {
    return numError;
  }

  return null;
}

export function validateAmount(
  value: unknown,
  fieldName: string,
  requirePositive: boolean = true
): SharingError | null {
  return validateNumber(value, {
    fieldName,
    requirePositive,
    maxDecimals: 2
  });
}

export function validateTaxRate(
  value: unknown,
  fieldName: string = '税率'
): SharingError | null {
  return validateNumber(value, {
    fieldName,
    min: 0,
    max: 100,
    maxDecimals: 2
  });
}

export function formatCurrency(value: number): string {
  return `¥${value.toFixed(2)}`;
}

export function formatAmount(value: number): string {
  return value.toFixed(2);
}

export function generateSummaryLine(
  label: string,
  value: number,
  width: number = 40
): string {
  const valueStr = formatCurrency(value);
  const padding = width - label.length - valueStr.length;
  return `${label}${' '.repeat(Math.max(0, padding))}${valueStr}`;
}
