import type { ReactNode } from 'react';

/** Chữ hiển thị của một lựa chọn; nội dung có thể là chuỗi, mảng hoặc phần tử lồng nhau. */
export function optionText(node: ReactNode): string {
    if (node === null || node === undefined || typeof node === 'boolean') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(optionText).join('');
    const props = (node as { props?: { children?: ReactNode } }).props;
    return props ? optionText(props.children) : '';
}

/** filterOption cho Select: ưu tiên `searchText` khai trên Option, sau đó tới chữ hiển thị. */
export function matchOption(input: string, option?: { searchText?: string; children?: ReactNode }): boolean {
    const text = option?.searchText ?? optionText(option?.children);
    return text.toLowerCase().includes(input.trim().toLowerCase());
}
