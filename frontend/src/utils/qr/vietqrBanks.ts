/**
 * Danh mục ngân hàng VietQR và bộ nhận diện ngân hàng từ tên do người dùng nhập.
 * Đây là nguồn duy nhất cho ánh xạ tên ngân hàng -> mã -> BIN NAPAS.
 *
 * Thứ tự nhận diện:
 *  1. Khớp chính xác mã ngân hàng hoặc BIN (cả chuỗi, hoặc một BIN 6 số trong chuỗi).
 *  2. Khớp chính xác tên ngắn / mã sau khi chuẩn hoá (cả chuỗi).
 *  3. Khớp từ khoá theo ranh giới từ; nếu nhiều từ khoá khớp thì chọn từ khoá dài nhất.
 * Không nhận ra thì trả null (không sinh QR).
 */

export interface VietQRBank {
  /** Mã nội bộ (theo mã VietQR). */
  code: string;
  /** BIN NAPAS 6 số. */
  bin: string;
  /** Tên ngắn hiển thị. */
  shortName: string;
  /** Các mã viết tắt được chấp nhận khi người dùng nhập đúng nguyên mã. */
  codes: string[];
  /** Từ khoá (đã bỏ dấu, chữ thường) để dò theo ranh giới từ. */
  keywords: string[];
}

export const VIETQR_BANKS: VietQRBank[] = [
  { code: 'VCB', bin: '970436', shortName: 'Vietcombank', codes: ['VCB'], keywords: ['vietcombank', 'vcb', 'ngoai thuong'] },
  { code: 'ICB', bin: '970415', shortName: 'VietinBank', codes: ['ICB', 'CTG'], keywords: ['vietinbank', 'ctg', 'cong thuong'] },
  { code: 'BIDV', bin: '970418', shortName: 'BIDV', codes: ['BIDV'], keywords: ['bidv', 'dau tu va phat trien'] },
  { code: 'VBA', bin: '970405', shortName: 'Agribank', codes: ['VBA', 'AGRIBANK'], keywords: ['agribank', 'vba', 'nong nghiep'] },
  { code: 'TCB', bin: '970407', shortName: 'Techcombank', codes: ['TCB'], keywords: ['techcombank', 'tcb', 'ky thuong'] },
  { code: 'MB', bin: '970422', shortName: 'MB', codes: ['MB', 'MBB'], keywords: ['mbbank', 'mb bank', 'mb', 'quan doi'] },
  { code: 'ACB', bin: '970416', shortName: 'ACB', codes: ['ACB'], keywords: ['acb', 'a chau'] },
  { code: 'VPB', bin: '970432', shortName: 'VPBank', codes: ['VPB'], keywords: ['vpbank', 'vpb', 'thinh vuong'] },
  { code: 'TPB', bin: '970423', shortName: 'TPBank', codes: ['TPB'], keywords: ['tpbank', 'tpb', 'tien phong'] },
  { code: 'STB', bin: '970403', shortName: 'Sacombank', codes: ['STB'], keywords: ['sacombank', 'stb', 'sai gon thuong tin'] },
  { code: 'HDB', bin: '970437', shortName: 'HDBank', codes: ['HDB'], keywords: ['hdbank', 'hdb', 'phat trien tp hcm', 'phat trien tphcm', 'phat trien thanh pho ho chi minh'] },
  { code: 'VIB', bin: '970441', shortName: 'VIB', codes: ['VIB'], keywords: ['vib', 'quoc te'] },
  { code: 'SHB', bin: '970443', shortName: 'SHB', codes: ['SHB'], keywords: ['shb', 'sai gon ha noi'] },
  { code: 'EIB', bin: '970431', shortName: 'Eximbank', codes: ['EIB'], keywords: ['eximbank', 'eib', 'xuat nhap khau'] },
  { code: 'MSB', bin: '970426', shortName: 'MSB', codes: ['MSB'], keywords: ['msb', 'hang hai', 'maritime'] },
  { code: 'SEAB', bin: '970440', shortName: 'SeABank', codes: ['SEAB'], keywords: ['seabank', 'seab', 'dong nam a'] },
  { code: 'OCB', bin: '970448', shortName: 'OCB', codes: ['OCB'], keywords: ['ocb', 'phuong dong'] },
  { code: 'LPB', bin: '970449', shortName: 'LPBank', codes: ['LPB'], keywords: ['lpbank', 'lpb', 'lienvietpostbank', 'buu dien lien viet', 'loc phat'] },
  { code: 'NAB', bin: '970428', shortName: 'Nam A Bank', codes: ['NAB'], keywords: ['namabank', 'nam a bank', 'nab', 'nam a'] },
  { code: 'PVCB', bin: '970412', shortName: 'PVcomBank', codes: ['PVCB'], keywords: ['pvcombank', 'pvcb', 'dai chung'] },
  { code: 'BVB', bin: '970438', shortName: 'BaoViet Bank', codes: [], keywords: ['baovietbank', 'baoviet bank', 'bao viet'] },
  { code: 'VCCB', bin: '970454', shortName: 'BVBank', codes: ['VCCB'], keywords: ['bvbank', 'vccb', 'viet capital', 'vietcapital', 'ban viet'] },
  { code: 'ABB', bin: '970425', shortName: 'ABBANK', codes: ['ABB'], keywords: ['abbank', 'abb', 'an binh'] },
  { code: 'BAB', bin: '970409', shortName: 'Bac A Bank', codes: ['BAB'], keywords: ['bacabank', 'bac a bank', 'bab', 'bac a'] },
  { code: 'NCB', bin: '970419', shortName: 'NCB', codes: ['NCB'], keywords: ['ncb', 'quoc dan'] },

  { code: 'KLB', bin: '970452', shortName: 'Kienlongbank', codes: ['KLB'], keywords: ['kienlongbank', 'kienlong bank', 'klb', 'kien long'] },

  { code: 'SCB', bin: '970429', shortName: 'SCB', codes: ['SCB'], keywords: ['scb'] },
  { code: 'SHBVN', bin: '970424', shortName: 'Shinhan Bank', codes: ['SHBVN'], keywords: ['shinhan', 'shinhanbank', 'shbvn'] },
  { code: 'VAB', bin: '970427', shortName: 'VietABank', codes: ['VAB'], keywords: ['vietabank', 'viet a bank', 'vab', 'viet a'] },

  { code: 'SGB', bin: '970400', shortName: 'Saigonbank', codes: ['SGB'], keywords: ['saigonbank', 'sgb', 'sai gon cong thuong'] },

  { code: 'PGB', bin: '970430', shortName: 'PGBank', codes: ['PGB'], keywords: ['pgbank', 'pgb', 'xang dau petrolimex', 'thinh vuong va phat trien'] },

  { code: 'DOB', bin: '970406', shortName: 'DongA Bank', codes: ['DOB'], keywords: ['dongabank', 'donga bank', 'dong a bank', 'dong a'] },

  { code: 'GPB', bin: '970408', shortName: 'GPBank', codes: ['GPB'], keywords: ['gpbank', 'gpb', 'dau khi toan cau'] },

  { code: 'VIETBANK', bin: '970433', shortName: 'VietBank', codes: ['VIETBANK'], keywords: ['vietbank', 'viet nam thuong tin'] },
];

/** Mã BIN NAPAS theo mã ngân hàng. */
export const NAPAS_BANK_BIN: Record<string, string> = Object.fromEntries(
  VIETQR_BANKS.map(b => [b.code, b.bin]),
);

/** Chuẩn hoá: bỏ dấu, chữ thường, chỉ giữ chữ/số, các cụm cách nhau một khoảng trắng. */
export function normalizeBankText(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const byCode = new Map(VIETQR_BANKS.map(b => [b.code, b]));
const byBin = new Map(VIETQR_BANKS.map(b => [b.bin, b]));

export function resolveVietQRBank(bankName: string | undefined | null): VietQRBank | null {
  const text = normalizeBankText(bankName);
  if (!text) return null;

  // 1. Mã hoặc BIN chính xác
  const upper = text.replace(/\s+/g, '').toUpperCase();
  const exactCode = VIETQR_BANKS.find(b => b.code === upper || b.codes.includes(upper));
  if (exactCode) return exactCode;
  const binToken = text.split(' ').find(t => byBin.has(t));
  if (binToken) return byBin.get(binToken) || null;

  // 2. Tên ngắn chính xác
  const exactName = VIETQR_BANKS.find(b => normalizeBankText(b.shortName) === text);
  if (exactName) return exactName;

  // 3. Từ khoá theo ranh giới từ, ưu tiên từ khoá dài nhất
  const padded = ` ${text} `;
  let best: VietQRBank | null = null;
  let bestLen = 0;
  for (const b of VIETQR_BANKS) {
    for (const k of b.keywords) {
      if (k.length > bestLen && padded.includes(` ${k} `)) {
        best = b;
        bestLen = k.length;
      }
    }
  }
  return best;
}

/** Mã ngân hàng VietQR từ tên ngân hàng; null nếu trống hoặc không nhận ra. */
export function getVietQRBankCode(bankName: string | undefined | null): string | null {
  return resolveVietQRBank(bankName)?.code ?? null;
}

export function getVietQRBankByCode(code: string | null | undefined): VietQRBank | null {
  return code ? byCode.get(String(code).toUpperCase()) || null : null;
}

/** Thông báo khi có thông tin chuyển khoản nhưng không tạo được QR. */
export const VIETQR_UNSUPPORTED_NOTE = 'Ngân hàng này chưa hỗ trợ tạo QR — vui lòng chuyển khoản theo thông tin';
