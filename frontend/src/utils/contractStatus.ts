import dayjs from 'dayjs';

interface ContractData {
    contract_html?: string | null;
    contract_variables?: Record<string, unknown> | null;
    contract_status?: string | null;
}

export interface ContractRevision {
    version_number: number;
    created_at: string;
    data_snapshot?: ContractData | null;
}

export function hasSavedContract(order?: ContractData | null) {
    return Boolean(order?.contract_html?.trim() || Object.keys(order?.contract_variables ?? {}).length);
}

export function contractStatus(order?: ContractData | null, revisions: ContractRevision[] = []) {
    const html = order?.contract_html;
    if (!hasSavedContract(order)) {
        return 'Chưa có hợp đồng';
    }
    if (order?.contract_status === 'DRAFT') return 'Bản nháp (chưa tạo phiên bản)';

    // Lịch sử là của cả đơn. Chỉ lấy bản có cùng HTML và đã được phát hành.
    const match = html?.trim() && revisions
        .filter(r => r.data_snapshot?.contract_status === 'OFFICIAL'
            && r.data_snapshot.contract_html === html
            && Number.isInteger(r.version_number) && r.version_number > 0)
        .sort((a, b) => b.version_number - a.version_number)[0];
    if (match) {
        const saved = match.created_at && dayjs(match.created_at);
        return `Lưu cùng phiên bản đơn ${match.version_number}` + (saved && saved.isValid()
            ? ` · ${saved.format('HH:mm DD/MM/YYYY')}` : '');
    }
    return order?.contract_status === 'OFFICIAL'
        ? 'Đã phát hành (chưa có thông tin phiên bản)'
        : 'Bản nháp (chưa tạo phiên bản)';
}
