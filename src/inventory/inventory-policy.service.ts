import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable, Optional } from '@nestjs/common';
import { SystemService } from '../system/system.service';

export const ALLOW_NEGATIVE_STOCK_KEY = 'ALLOW_NEGATIVE_STOCK';

const negativeStockOverrideStorage = new AsyncLocalStorage<boolean>();

export function runWithNegativeStockOverride<T>(
  allowNegative: boolean,
  fn: () => Promise<T>,
): Promise<T> {
  return negativeStockOverrideStorage.run(allowNegative, fn);
}

export function getNegativeStockOverride(): boolean | undefined {
  return negativeStockOverrideStorage.getStore();
}

export async function readAllowNegativeStock(
  systemService?: Pick<SystemService, 'getValue'> | null,
): Promise<boolean> {
  if (!systemService || typeof systemService.getValue !== 'function') {
    return false;
  }
  try {
    const val = await systemService.getValue(ALLOW_NEGATIVE_STOCK_KEY);
    return val === 'true';
  } catch {
    return false;
  }
}

@Injectable()
export class InventoryPolicyService {
  constructor(@Optional() private readonly systemService?: SystemService) {}

  async allowNegativeStock(): Promise<boolean> {
    return readAllowNegativeStock(this.systemService);
  }
}
