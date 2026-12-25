import { BadRequestException, ConflictException } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';

export function validateDates(fields: Record<string, unknown>) {
    for (const value of [fields.start_date, fields.due_date, fields.end_date]) {
        if (value == null || (value instanceof Date && Number.isFinite(value.getTime()))) continue;
        if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d(?:T|$)/.test(value)
            || !Number.isFinite(Date.parse(value)) || value.startsWith('0000')
            || new Date(value.slice(0, 10)).toISOString().slice(0, 10) !== value.slice(0, 10)) {
            throw new BadRequestException('Ngày không hợp lệ');
        }
    }
}

export async function validateUsers(manager: EntityManager, values: unknown[]) {
    const ids = [...new Set(values.map(value => {
        const id = Number(value);
        if (!(typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)))
            || !Number.isInteger(id) || id <= 0 || id > 2147483647) {
            throw new BadRequestException('Mã người dùng không hợp lệ');
        }
        return id;
    }))];
    if (ids.length && await manager.getRepository('User').countBy({ id: In(ids) }) !== ids.length) {
        throw new BadRequestException('Người dùng không tồn tại');
    }
    return ids;
}

export async function deleteWithConflict<T>(operation: Promise<T>) {
    try {
        return await operation;
    } catch (error) {
        if (error?.code === '23503' || error?.driverError?.code === '23503') {
            throw new ConflictException('Không thể xoá vì vẫn còn dữ liệu liên kết');
        }
        throw error;
    }
}
