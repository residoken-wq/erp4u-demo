// Use the same bank channel for account selection and receipt approval.
export function isPosTransfer(method?: string | null): boolean {
  return /TRANSFER|BANK|QR|CHUYEN/i.test(method ?? '');
}
