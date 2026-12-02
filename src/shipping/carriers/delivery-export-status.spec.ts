import { Logger } from '@nestjs/common';
import { In } from 'typeorm';
import { GhtkService } from './ghtk.service';
import { LalamoveService } from './lalamove.service';

describe('Carrier webhooks and warehouse export', () => {
  function mockDeliveryRepo(status: string) {
    return {
      findOne: jest.fn().mockResolvedValue({ id: 12, status }),
      save: jest.fn(),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
  }

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it.each(['DRAFT', 'PENDING_EXPORT'])('keeps Lalamove delivery %s before warehouse confirmation', async status => {
    const repo = mockDeliveryRepo(status);
    const service = new LalamoveService({} as any, repo as any, {} as any, {} as any);

    await service.handleWebhook({ data: { orderId: 'DEMO', status: 'COMPLETED', priceBreakdown: { total: '100' } } });

    expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ shipping_status_text: 'COMPLETED' }));
    expect(repo.save.mock.calls[0][0]).not.toHaveProperty('status');
    expect(repo.update).not.toHaveBeenCalled();
    expect(Logger.prototype.warn).toHaveBeenCalledWith(expect.stringContaining('before warehouse export'));
  });

  it('sets COMPLETED after warehouse confirmation', async () => {
    const repo = mockDeliveryRepo('SHIPPED');
    const service = new LalamoveService({} as any, repo as any, {} as any, {} as any);

    await service.handleWebhook({ data: { orderId: 'DEMO', status: 'COMPLETED', priceBreakdown: { total: '100' } } });

    expect(repo.update).toHaveBeenCalledWith(
      { id: 12, status: In(['SHIPPED', 'DELIVERING', 'DELIVERED']) },
      { status: 'COMPLETED' },
    );
  });

  it('logs GHTK pickup before warehouse confirmation and preserves the pending status', async () => {
    const repo = mockDeliveryRepo('PENDING_EXPORT');
    const service = new GhtkService({} as any, repo as any, {} as any, {} as any);

    await service.handleWebhook({ label_id: 'DEMO', status_id: 3 });

    expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ shipping_status_id: 3 }));
    expect(repo.save.mock.calls[0][0]).not.toHaveProperty('status');
    expect(repo.update).not.toHaveBeenCalled();
    expect(Logger.prototype.warn).toHaveBeenCalledWith(expect.stringContaining('before warehouse export'));
  });
});
