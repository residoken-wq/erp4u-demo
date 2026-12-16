import { NAPAS_BANK_BIN, buildVietQRPayload } from './qr/vietqr.ts';
import { qrSvgDataUrl } from './qr/qrEncoder.ts';
import { getVietQRBankCode } from './qr/vietqrBanks.ts';

export { getVietQRBankCode, resolveVietQRBank, VIETQR_UNSUPPORTED_NOTE } from './qr/vietqrBanks.ts';

export interface CompanyBankConfig {
  COMPANY_NAME?: string | null;
  COMPANY_TAX_CODE?: string | null;
  COMPANY_BANK_NAME?: string | null;
  COMPANY_BANK_ACCOUNT?: string | null;
  COMPANY_BANK_HOLDER?: string | null;
  [key: string]: any;
}

export interface CompanyBankInfo {
  hasBankInfo: boolean;
  bankName: string | null;
  bankAccount: string | null;
  bankHolder: string | null;
  bankCode: string | null;
  hasTaxCode: boolean;
  taxCode: string | null;
  companyName: string | null;
  reminderMessage: string;
}

export interface VietQrOptions {
  amount?: number;
  orderCode?: string;
  template?: 'compact' | 'compact2' | 'qr_only' | 'print';
}

const isZeroString = (val: string) => /^0{6,}$/.test(val);
const isSampleHolder = (val: string) => /SAN[\s_]*XUAT[\s_]*MAU/i.test(val);

export function getCompanyBankInfo(config?: CompanyBankConfig | null): CompanyBankInfo {
  const rawAccount = (config?.COMPANY_BANK_ACCOUNT || '').trim();
  const rawBankName = (config?.COMPANY_BANK_NAME || '').trim();
  const rawBankHolder = (config?.COMPANY_BANK_HOLDER || '').trim();
  const rawTaxCode = (config?.COMPANY_TAX_CODE || '').trim();
  const rawCompanyName = (config?.COMPANY_NAME || '').trim();

  const isAccountValid = Boolean(rawAccount && !isZeroString(rawAccount));
  const isHolderValid = Boolean(rawBankHolder && !isSampleHolder(rawBankHolder));
  const isBankConfigured = isAccountValid && (Boolean(rawBankName) || isHolderValid);
  const isTaxConfigured = Boolean(rawTaxCode && !isZeroString(rawTaxCode));

  const bankName = isBankConfigured ? (rawBankName || null) : null;
  const bankAccount = isBankConfigured ? rawAccount : null;
  const bankHolder = isBankConfigured ? (isHolderValid ? rawBankHolder : null) : null;
  const bankCode = isBankConfigured ? getVietQRBankCode(rawBankName) : null;

  return {
    hasBankInfo: isBankConfigured,
    bankName,
    bankAccount,
    bankHolder,
    bankCode,
    hasTaxCode: isTaxConfigured,
    taxCode: isTaxConfigured ? rawTaxCode : null,
    companyName: rawCompanyName || null,
    reminderMessage: 'Chưa cấu hình thông tin ngân hàng',
  };
}

export function roundVietQRAmount(amount: unknown): number {
  const n = Number(amount);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

export function generateVietQRUrl(
  bankConfig: { bankName?: string | null; bankAccount?: string | null; bankHolder?: string | null } | null | undefined,
  options?: VietQrOptions
): string | null {
  if (!bankConfig) return null;

  const rawAccount = (bankConfig.bankAccount || '').trim();
  const rawBankName = (bankConfig.bankName || '').trim();
  const rawBankHolder = (bankConfig.bankHolder || '').trim();

  if (!rawAccount || isZeroString(rawAccount)) {
    return null;
  }
  if (!rawBankName && !rawBankHolder) {
    return null;
  }
  if (rawBankHolder && isSampleHolder(rawBankHolder)) {
    return null;
  }

  const bankCode = getVietQRBankCode(rawBankName);
  if (!bankCode) return null;

  return buildVietQRImageSrc(bankCode, rawAccount, {
    amount: options?.amount,
    addInfo: options?.orderCode,
  });
}

/** Bỏ khoảng trắng, dấu chấm, gạch ngang trong số tài khoản. */
export function normalizeVietQRAccount(raw: unknown): string {
  return String(raw ?? '').replace(/[\s.-]/g, '');
}

/**
 * Ảnh QR VietQR sinh tại chỗ (data URL SVG) theo chuẩn NAPAS/EMVCo — không gọi dịch vụ ngoài.
 * Trả null nếu không có BIN cho mã ngân hàng, số tài khoản không hợp lệ hoặc số tiền vượt giới hạn.
 */
export function buildVietQRImageSrc(
  bankCode: string | null | undefined,
  accountNumber: string | null | undefined,
  options?: { amount?: unknown; addInfo?: string | null },
): string | null {
  const bin = bankCode ? NAPAS_BANK_BIN[String(bankCode).toUpperCase()] : undefined;
  const account = normalizeVietQRAccount(accountNumber);
  if (!bin || !account) return null;
  try {
    const payload = buildVietQRPayload({
      bankBin: bin,
      accountNumber: account,
      amount: roundVietQRAmount(options?.amount),
      purpose: options?.addInfo ?? '',
    });
    return qrSvgDataUrl(payload);
  } catch {
    return null;
  }
}
