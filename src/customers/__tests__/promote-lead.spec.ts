import { promoteLeadToCustomer } from '../promote-lead';
import { Customer } from '../customer.entity';

describe('promoteLeadToCustomer', () => {
  function setup() {
    const qb: any = {
      update: jest.fn().mockReturnThis(), set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(), execute: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const repo = { createQueryBuilder: jest.fn(() => qb), findOne: jest.fn(), save: jest.fn() };
    const manager: any = { getRepository: jest.fn(() => repo) };
    return { qb, repo, manager };
  }

  it.each([null, undefined, 0, -3, Number.NaN])('không ghi gì khi customerId là %p', async id => {
    const { manager, qb } = setup();
    await promoteLeadToCustomer(manager, id as any);
    expect(qb.execute).not.toHaveBeenCalled();
  });

  it('chạy một câu UPDATE có điều kiện type = LEAD, giữ lead_status đang có', async () => {
    const { manager, qb, repo } = setup();
    await promoteLeadToCustomer(manager, 7);
    expect(manager.getRepository).toHaveBeenCalledWith(Customer);
    expect(qb.where).toHaveBeenCalledWith('id = :id AND type = :lead', { id: 7, lead: 'LEAD' });
    const set = qb.set.mock.calls[0][0];
    expect(set.type).toBe('CUSTOMER');
    expect(set.lead_status()).toBe(`COALESCE(lead_status, 'NEW')`);
    expect(qb.execute).toHaveBeenCalledTimes(1);
    expect(repo.findOne).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
  });
});
