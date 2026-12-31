import { BadRequestException } from '@nestjs/common';

export function parseOrderCodes(raw: unknown, limit: number): string[] | undefined {
    if (raw === undefined) return undefined;
    try {
        if (typeof raw !== 'string') throw new Error();
        const codes = JSON.parse(raw);
        if (!Array.isArray(codes) || !codes.length || codes.length > limit ||
            codes.some(c => typeof c !== 'string' || !c.trim() || c.includes('\0'))) throw new Error();
        return codes;
    } catch {
        throw new BadRequestException('codes không hợp lệ');
    }
}
