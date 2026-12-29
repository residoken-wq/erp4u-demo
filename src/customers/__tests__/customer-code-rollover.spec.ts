import { CustomersService } from '../customers.service';

describe('CustomersService — KH-YYMM-XXXX year rollover & >9999 sequence', () => {
  const createService = (existingCodes: string[]) => {
    const customerRepo: any = {
      find: jest.fn().mockResolvedValue(existingCodes.map((code) => ({ code }))),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: 1, ...d })),
    };
    const contactRepo: any = { create: jest.fn((c) => ({ ...c })) };
    const service = new CustomersService(
      customerRepo,
      contactRepo,
      null as any,
      null as any,
      null as any,
      null as any,
    );
    return { service, customerRepo };
  };

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-31T18:00:00Z')); // 01:00 VN 01/01/2027
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('uses Vietnam YYMM (2701) at 2026-12-31T18:00:00Z', async () => {
    const { service } = createService([]);
    const saved = await service.create({ name: 'Khách hàng Demo 01' });
    expect(saved.code).toBe('KH-2701-0001');
  });

  it('orders suffixes numerically past 9999 instead of lexicographically', async () => {
    const { service } = createService(['KH-2701-0001', 'KH-2701-9999', 'KH-2701-10000']);
    const saved = await service.create({ name: 'Khách hàng Demo 02' });
    expect(saved.code).toBe('KH-2701-10001');
  });

  it('ignores manually entered non-numeric suffixes when computing max sequence', async () => {
    const { service } = createService([
      'KH-2701-0042',
      'KH-2701-VIP',
      'KH-2701-99999A',
      'KH-2701-100-X',
    ]);
    const saved = await service.create({ name: 'Khách hàng Demo 03' });
    expect(saved.code).toBe('KH-2701-0043');
  });

  it('starts at 0001 when only non-numeric codes exist for the month', async () => {
    const { service } = createService(['KH-2701-VIP', 'KH-2701-DEMO']);
    const saved = await service.create({ name: 'Khách hàng Demo 04' });
    expect(saved.code).toBe('KH-2701-0001');
  });
});
