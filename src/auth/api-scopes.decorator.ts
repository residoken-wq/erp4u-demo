import { SetMetadata } from '@nestjs/common';

export const API_KEY_SCOPES = {
  FULL_ACCESS: 'full_access',
  ORDERS_READ: 'orders:read',
  INVENTORY_READ: 'inventory:read',
  MRP_READ: 'mrp:read',
  CUSTOMERS_READ: 'customers:read',
} as const;

export const API_SCOPES_KEY = 'apiScopes';
export const ApiScopes = (...scopes: string[]) => SetMetadata(API_SCOPES_KEY, scopes);
