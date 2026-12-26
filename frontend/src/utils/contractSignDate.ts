import dayjs from 'dayjs';

/**
 * Ngày ký lưu trong contract_variables dạng DD/MM/YYYY (bản cũ có thể là YYYY-MM-DD).
 * Trả dayjs cho DatePicker; không có giá trị ⇒ hôm nay; chuỗi không đọc được ⇒ undefined (ô trống).
 */
export function parseContractSignDate(value?: string | null): dayjs.Dayjs | undefined {
    if (!value) return dayjs();
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(value).trim());
    const parsed = m ? dayjs(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`) : dayjs(value);
    return parsed.isValid() ? parsed : undefined;
}
