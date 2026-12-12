export const INVENTORY_CSV_MAX_BYTES = 5 * 1024 * 1024;
export const INVENTORY_CSV_SIZE_ERROR = 'Tệp CSV không được vượt quá 5 MB.';

const INVENTORY_CSV_MAX_DATA_ROWS = 5_000;

export function assertInventoryCsvRowLimit(dataRows: number): void {
  if (dataRows > INVENTORY_CSV_MAX_DATA_ROWS) {
    throw new Error('Tệp CSV không được vượt quá 5.000 dòng dữ liệu.');
  }
}
