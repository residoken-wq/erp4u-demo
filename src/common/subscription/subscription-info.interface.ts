export const SUBSCRIPTION_INFO_PROVIDER = 'SUBSCRIPTION_INFO_PROVIDER';

export interface SubscriptionInfo {
  plan_id: string;
  plan_name: string;
  status: 'active' | 'trialing' | 'past_due' | 'suspended' | string;
  trial_ends_at: string | null;        // ISO
  current_period_end: string | null;   // ISO
  support_contact?: { email?: string; phone?: string; url?: string } | null;
}

/** Hoá đơn do nền tảng phát hành; chỉ gồm trường an toàn cho khách xem (không có ghi chú/nội bộ). */
export interface TenantInvoiceSummary {
  id: string;
  number: string;
  status: 'open' | 'paid' | 'void' | string;
  amount: number;
  currency: string;
  issued_at: string | null;            // ISO
  due_at: string | null;               // ISO
  paid_at: string | null;              // ISO
  payment_instructions?: string | null;
}

export interface SubscriptionInfoProvider {
  getCurrent(): Promise<SubscriptionInfo | null>;
  /** Tuỳ chọn: bản core không có hoá đơn. */
  listInvoices?(): Promise<TenantInvoiceSummary[]>;
}
