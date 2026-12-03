import { BadRequestException } from '@nestjs/common';
import { SalesService } from './sales.service';
import { User } from '../users/entities/user.entity';

describe('Sales target validation', () => {
    const input = { user_id: 4, year: 2026, month: 12, target_revenue: 0, target_leads: 0, target_activities: 0 };

    it.each([
        { year: 999 },
        { month: 13 },
        { month: 1.5 },
        { user_id: 0 },
        { target_revenue: -1 },
        { target_revenue: Infinity },
        { target_leads: 1.5 },
        { target_activities: -1 },
    ])('rejects invalid fields %j before persisting', async fields => {
        const transaction = jest.fn();
        const service = { targetRepo: { manager: { transaction } } };
        await expect(SalesService.prototype.upsertTarget.call(service, { ...input, ...fields }))
            .rejects.toBeInstanceOf(BadRequestException);
        expect(transaction).not.toHaveBeenCalled();
    });

    it('saves zero to the existing target for the same employee and period', async () => {
        const existing = { id: 22, target_revenue: 50 };
        const targets = { findOne: jest.fn().mockResolvedValue(existing), save: jest.fn(value => value) };
        const users = { findOne: jest.fn().mockResolvedValue({ id: 4 }) };
        const manager = { getRepository: entity => entity === User ? users : targets };
        const service = { targetRepo: { manager: { transaction: callback => callback(manager) } } };
        await expect(SalesService.prototype.upsertTarget.call(service, input))
            .resolves.toEqual({ id: 22, target_revenue: 0, target_leads: 0, target_activities: 0 });
        expect(targets.findOne).toHaveBeenCalledWith({
            where: { user_id: 4, year: 2026, month: 12 }, order: { id: 'DESC' },
        });
    });
});
