import { CustomerType } from './customer.entity';

export interface CustomerContactInput {
  full_name: string;
  job_title?: string;
  phone?: string;
  email?: string;
}

export interface CustomerProfileWriteDto {
  code?: string;
  name?: string;
  type?: CustomerType;
  lead_status?: string;
  lead_source?: string;
  potential_value?: number;
  assigned_to_id?: number | null;
  legal_name?: string;
  legal_address?: string;
  legal_representative?: string;
  einvoice_email?: string;
  delivery_addresses?: any[];
  tax_code?: string;
  phone?: string | null;
  email?: string | null;
  facebook?: string;
  website?: string;
  address?: string;
  province?: string;
  district?: string;
  credit_limit?: number;
  created_at?: Date | string;
}

const CUSTOMER_UPDATE_PROFILE_KEYS: (keyof CustomerProfileWriteDto)[] = [
  'name',
  'type',
  'lead_status',
  'lead_source',
  'potential_value',
  'assigned_to_id',
  'legal_name',
  'legal_address',
  'legal_representative',
  'einvoice_email',
  'delivery_addresses',
  'tax_code',
  'phone',
  'email',
  'facebook',
  'website',
  'address',
  'province',
  'district',
  'credit_limit',
  'created_at',
];

export function pickCustomerProfileFields(
  data: Record<string, any> | null | undefined,
  options?: { allowCode?: boolean },
): CustomerProfileWriteDto {
  const picked: CustomerProfileWriteDto = {};
  if (!data || typeof data !== 'object') return picked;
  if (options?.allowCode && data.code !== undefined) {
    picked.code = data.code;
  }
  for (const key of CUSTOMER_UPDATE_PROFILE_KEYS) {
    if (data[key] !== undefined) {
      (picked as Record<string, any>)[key] = data[key];
    }
  }
  return picked;
}

export function pickCustomerContacts(contacts: any): CustomerContactInput[] | undefined {
  if (!Array.isArray(contacts)) return undefined;
  return contacts.map((contact) => {
    const picked: CustomerContactInput = {
      full_name: contact?.full_name,
    };
    if (contact?.job_title !== undefined) picked.job_title = contact.job_title;
    if (contact?.phone !== undefined) picked.phone = contact.phone;
    if (contact?.email !== undefined) picked.email = contact.email;
    return picked;
  });
}

const SAFE_SALES_CUSTOMER_KEYS = [
  'id',
  'code',
  'name',
  'type',
  'lead_status',
  'lead_source',
  'assigned_to_id',
  'parent_id',
  'legal_name',
  'legal_address',
  'legal_representative',
  'einvoice_email',
  'delivery_addresses',
  'tax_code',
  'phone',
  'email',
  'facebook',
  'website',
  'address',
  'province',
  'district',
  'created_at',
  'updated_at',
] as const;

export function toSafeSalesCustomerDto<T extends Record<string, any>>(
  customer: T | null | undefined,
): Record<string, any> | null | undefined {
  if (!customer) return customer;
  const safe: Record<string, any> = {};
  for (const key of SAFE_SALES_CUSTOMER_KEYS) {
    if (customer[key] !== undefined) {
      safe[key] = customer[key];
    }
  }
  if (Array.isArray(customer.contacts)) {
    safe.contacts = customer.contacts.map((c: any) => ({
      ...(c?.id !== undefined ? { id: c.id } : {}),
      full_name: c?.full_name,
      ...(c?.job_title !== undefined ? { job_title: c.job_title } : {}),
      ...(c?.phone !== undefined ? { phone: c.phone } : {}),
      ...(c?.email !== undefined ? { email: c.email } : {}),
    }));
  }
  return safe;
}

const SAFE_PORTAL_CUSTOMER_KEYS = [
  'name',
  'legal_name',
  'legal_address',
  'tax_code',
  'einvoice_email',
  'address',
] as const;

/** Chỉ giữ tên, địa chỉ và thông tin xuất hoá đơn VAT hiển thị trên portal; bỏ SĐT/email xác thực. */
export function toSafePortalCustomerDto<T extends Record<string, any>>(
  customer: T | null | undefined,
): Record<string, any> | null | undefined {
  if (!customer) return customer;
  const safe: Record<string, any> = {};
  for (const key of SAFE_PORTAL_CUSTOMER_KEYS) {
    if (customer[key] !== undefined) {
      safe[key] = customer[key];
    }
  }
  if (Array.isArray(customer.contacts)) {
    safe.contacts = customer.contacts.map((c: any) => ({
      ...(c?.full_name !== undefined ? { full_name: c.full_name } : {}),
    }));
  }
  return safe;
}
