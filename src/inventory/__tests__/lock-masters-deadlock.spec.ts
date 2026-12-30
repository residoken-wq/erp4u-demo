import { QueryFailedError } from 'typeorm';
import { lockMastersInOrder } from '../inventory-lock.helper';

describe('lockMastersInOrder', () => {
  const managerThrowing = (error: Error) => ({ getRepository: () => ({ findOne: jest.fn().mockRejectedValue(error) }) }) as any;

  it('ném ra lỗi khoá chéo thay vì để giao dịch đã huỷ chạy tiếp', async () => {
    const error = new QueryFailedError('SELECT', [], Object.assign(new Error('deadlock detected'), { code: '40P01' }) as any);
    await expect(lockMastersInOrder([{ itemType: 'PRODUCT', itemId: 1 }], managerThrowing(error))).rejects.toBe(error);
    await expect(lockMastersInOrder([{ itemType: 'MATERIAL', itemId: 1 }], managerThrowing(error))).rejects.toBe(error);
  });
});
