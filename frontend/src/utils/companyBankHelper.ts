import { NAPAS_BANK_BIN, buildVietQRPayload } from './qr/vietqr.ts';
import { qrSvgDataUrl } from './qr/qrEncoder.ts';
const BANK_MAP = [
  { code: 'ACB', keywords: ['acb', 'á châu', 'a chau'] },
  { code: 'VCB', keywords: ['vietcombank', 'vcb', 'ngoại thương', 'ngoai thuong'] },
  { code: 'TCB', keywords: ['techcombank', 'tcb', 'kỹ thương', 'ky thuong'] },
  { code: 'MB', keywords: ['mbbank', 'mb bank', 'mb', 'quân đội', 'quan doi'] },
  { code: 'ICB', keywords: ['vietinbank', 'ctg', 'công thương', 'cong thuong'] },
  { code: 'BIDV', keywords: ['bidv', 'đầu tư và phát triển', 'dau tu va phat trien'] },
  { code: 'VPB', keywords: ['vpbank', 'vpb', 'thịnh vượng', 'thinh vuong'] },
  { code: 'TPB', keywords: ['tpbank', 'tpb', 'tiên phong', 'tien phong'] },
  { code: 'STB', keywords: ['sacombank', 'stb', 'sài gòn thương tín', 'sai gon thuong tin'] },
  { code: 'HDB', keywords: ['hdbank', 'hdb', 'phát triển tp.hcm', 'phat trien tphcm'] },
  { code: 'VIB', keywords: ['vib', 'quốc tế', 'quoc te'] },
  { code: 'SHB', keywords: ['shb', 'sài gòn - hà nội', 'sai gon ha noi'] },
  { code: 'MSB', keywords: ['msb', 'hàng hải', 'hang hai', 'maritime'] },
  { code: 'LPB', keywords: ['lpbank', 'lpb', 'lienvietpostbank', 'bưu điện liên việt', 'buu dien lien viet'] },
  { code: 'OCB', keywords: ['ocb', 'phương đông', 'phuong dong'] },
  { code: 'BVB', keywords: ['bvbank', 'bvb', 'bản việt', 'ban viet'] },
  { code: 'NAB', keywords: ['namabank', 'nab', 'nam á', 'nam a'] },
  { code: 'BAB', keywords: ['bacabank', 'bab', 'bắc á', 'bac a'] },
  { code: 'ABB', keywords: ['abbank', 'abb', 'an bình', 'an binh'] },
  { code: 'SEAB', keywords: ['seabank', 'seab', 'đông nam á', 'dong nam a'] },
  { code: 'SGB', keywords: ['saigonbank', 'sgb', 'sài gòn công thương', 'sai gon cong thuong'] },
  { code: 'PVCB', keywords: ['pvcombank', 'pvcb', 'đại chúng', 'dai chung'] },
  { code: 'VAB', keywords: ['vietabank', 'vab', 'việt á', 'viet a'] },
  { code: 'VBA', keywords: ['agribank', 'vba', 'nông nghiệp', 'nong nghiep'] }
];

export const getVietQRBankCode = (bankName: string | undefined | null): string => {
  if (!bankName) return 'ACB';

  const lower = bankName.toLowerCase();
  for (const b of BANK_MAP) {
    if (b.keywords.some(k => lower.includes(k))) return b.code;
  }

  const parts = bankName.split('-');
  const cleanParts = parts.map(p => p.trim());
  const upperCode = cleanParts.find(p => !p.includes(' ') && /^[A-Z0-9]+$/.test(p));
  if (upperCode) return upperCode;

  const singleWord = cleanParts.find(p => !p.includes(' '));
  if (singleWord) return singleWord;

  const words = bankName.split(' ');
  const upperWord = words.find(w => /^[A-Z0-9]{2,}$/.test(w));
  if (upperWord) return upperWord;

  return cleanParts[0] || 'ACB';
};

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

/**
 * Ảnh QR VietQR sinh tại chỗ (data URL SVG) theo chuẩn NAPAS/EMVCo — không gọi dịch vụ ngoài.
 * Trả null nếu không có BIN cho mã ngân hàng hoặc số tài khoản không hợp lệ.
 */
export function buildVietQRImageSrc(
  bankCode: string | null | undefined,
  accountNumber: string | null | undefined,
  options?: { amount?: unknown; addInfo?: string | null },
): string | null {
  const bin = bankCode ? NAPAS_BANK_BIN[String(bankCode).toUpperCase()] : undefined;
  const account = String(accountNumber || '').replace(/\s+/g, '');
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
