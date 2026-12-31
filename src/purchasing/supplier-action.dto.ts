import { isUUID } from 'class-validator';
import { BadRequestException } from '@nestjs/common';

interface ItemProgress {
    item_id: number;
    completed_qty: number;
}

export type SupplierAction = { note?: string } & (
    | { action: 'CONFIRM' }
    | { action: 'REJECT'; reason?: string }
    | { action: 'MARK_COMPLETED'; photos?: string[] }
    | { action: 'UPDATE_PROGRESS'; client_request_id?: string; items?: ItemProgress[]; completed_qty?: number; photos?: string[] }
    | { action: 'SUBMIT_QC'; client_request_id?: string; item_id?: number; inspected_quantity: number; passed_quantity: number; defect_quantity: number }
);

function invalid(): never {
    throw new BadRequestException('Dữ liệu thao tác không hợp lệ');
}

function fields(value: unknown, allowed: string[]): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        Object.keys(value).some(key => !allowed.includes(key))) invalid();
    return value as Record<string, unknown>;
}

function optionalText(value: unknown, max: number): string | undefined {
    if (value == null) return;
    if (typeof value !== 'string' || value.length > max) invalid();
    return value;
}

function requestId(value: unknown): string | undefined {
    if (value === undefined) return;
    if (typeof value !== 'string' || !isUUID(value)) invalid();
    return value;
}

function quantity(value: unknown, min: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > 1e9) invalid();
    return value;
}

function itemId(value: unknown): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 2147483647) invalid();
    return value;
}

function photos(value: unknown): string[] | undefined {
    if (value == null) return;
    if (!Array.isArray(value) || value.length > 20 ||
        value.some(photo => typeof photo !== 'string' || !photo.trim() || photo.length > 4096)) invalid();
    return value;
}

export function parseSupplierAction(body: unknown): SupplierAction {
    const action = (body as { action?: unknown } | null)?.action;
    const common = ['action', 'note'];
    switch (action) {
        case 'CONFIRM': {
            const data = fields(body, common);
            return { action, note: optionalText(data.note, 4000) };
        }
        case 'REJECT': {
            const data = fields(body, [...common, 'reason']);
            return { action, note: optionalText(data.note, 4000), reason: optionalText(data.reason, 4000) };
        }
        case 'MARK_COMPLETED': {
            const data = fields(body, [...common, 'photos']);
            return { action, note: optionalText(data.note, 4000), photos: photos(data.photos) };
        }
        case 'UPDATE_PROGRESS': {
            const data = fields(body, [...common, 'client_request_id', 'photos', 'items', 'completed_qty']);
            const base = { action, client_request_id: requestId(data.client_request_id), note: optionalText(data.note, 4000), photos: photos(data.photos) } as const;
            if (data.items === undefined) return { ...base, completed_qty: quantity(data.completed_qty, Number.MIN_VALUE) };
            if (data.completed_qty !== undefined || !Array.isArray(data.items) ||
                !data.items.length || data.items.length > 100) invalid();
            const items = data.items.map(value => {
                const item = fields(value, ['item_id', 'completed_qty']);
                return { item_id: itemId(item.item_id), completed_qty: quantity(item.completed_qty, Number.MIN_VALUE) };
            });
            if (new Set(items.map(item => item.item_id)).size !== items.length) invalid();
            return { ...base, items };
        }
        case 'SUBMIT_QC': {
            const data = fields(body, [...common, 'client_request_id', 'item_id', 'inspected_quantity', 'passed_quantity', 'defect_quantity']);
            const inspected = quantity(data.inspected_quantity, 1);
            const passed = quantity(data.passed_quantity, 0);
            const defects = quantity(data.defect_quantity ?? 0, 0);
            if (passed > inspected || defects > inspected - passed + Number.EPSILON * inspected) invalid();
            return {
                action, client_request_id: requestId(data.client_request_id), note: optionalText(data.note, 4000),
                item_id: data.item_id === undefined ? undefined : itemId(data.item_id),
                inspected_quantity: inspected, passed_quantity: passed, defect_quantity: defects,
            };
        }
        default:
            return invalid();
    }
}
