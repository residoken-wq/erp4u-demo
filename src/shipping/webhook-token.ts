import { BadRequestException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';

export function validateWebhookToken(value: unknown): string | undefined {
    if (value === undefined) return undefined;

    const token = typeof value === 'string' ? value.trim() : '';
    if (token.length < 24 || token.length > 128) {
        throw new BadRequestException('webhookToken must be a string of 24 to 128 characters after trimming');
    }
    return token;
}

export function webhookTokenMatches(expected: string | undefined, supplied: unknown): boolean {
    if (!expected || typeof supplied !== 'string' || !supplied) return false;

    const expectedHash = createHash('sha256').update(expected).digest();
    const suppliedHash = createHash('sha256').update(supplied).digest();
    return timingSafeEqual(expectedHash, suppliedHash);
}
