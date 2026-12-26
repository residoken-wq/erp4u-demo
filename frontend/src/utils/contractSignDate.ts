import dayjs from 'dayjs';

/**
 * Ngày ký lưu trong contract_variables dạng DD/MM/YYYY (bản cũ có thể là YYYY-MM-DD).
 * Chỉ mặc định hôm nay khi chưa khởi tạo. Chuỗi rỗng là ngày đã xoá.
 */
export function parseContractSignDate(value?: string | null): dayjs.Dayjs | undefined {
    if (value == null) return dayjs();
    if (value === '') return undefined;
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(value).trim());
    const parsed = m ? dayjs(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`) : dayjs(value);
    return parsed.isValid() ? parsed : undefined;
}

export function serializeContractSignDate(value?: dayjs.Dayjs | null): string {
    return value?.format('DD/MM/YYYY') ?? '';
}
