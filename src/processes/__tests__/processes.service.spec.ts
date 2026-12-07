import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ProcessesService } from '../processes.service';
import { Process } from '../process.entity';

describe('ProcessesService (Unit Tests / TEST-COV6)', () => {
  let module: TestingModule;
  let service: ProcessesService;
  let mockRepo: any;

  beforeEach(async () => {
    mockRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
      save: jest.fn(async (data) => (Array.isArray(data) ? data : { id: 1, ...data })),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      remove: jest.fn(async (entity) => entity),
      count: jest.fn().mockResolvedValue(0),
    };

    module = await Test.createTestingModule({
      providers: [
        ProcessesService,
        { provide: getRepositoryToken(Process), useValue: mockRepo },
      ],
    }).compile();

    service = module.get<ProcessesService>(ProcessesService);
  });

  afterEach(async () => {
    await module.close();
  });

  it('findAll returns processes ordered by id ASC', async () => {
    const list = [{ id: 1, code: 'P_CAT', name: 'Gia công Cắt' }];
    mockRepo.find.mockResolvedValue(list);

    const res = await service.findAll();

    expect(mockRepo.find).toHaveBeenCalledWith({ order: { id: 'ASC' } });
    expect(res).toEqual(list);
  });

  describe('create', () => {
    it('creates a new process when code does not exist', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const payload = { code: 'P_THEU', name: 'Thêu mẫu', unit: 'Cái', standard_cost: 12000 };

      const res = await service.create(payload);

      expect(mockRepo.findOne).toHaveBeenCalledWith({ where: { code: 'P_THEU' } });
      expect(mockRepo.save).toHaveBeenCalledWith(payload);
      expect(res).toEqual({ id: 1, ...payload });
    });

    it('throws BadRequestException when process code already exists', async () => {
      mockRepo.findOne.mockResolvedValue({ id: 2, code: 'P_MAY' });

      await expect(service.create({ code: 'P_MAY', name: 'Trùng mã' })).rejects.toThrow(
        new BadRequestException('Mã công đoạn đã tồn tại'),
      );
      expect(mockRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('throws NotFoundException when process does not exist', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.update(999, { standard_cost: 0 })).rejects.toThrow(
        new NotFoundException('Công đoạn không tồn tại'),
      );
      expect(mockRepo.update).not.toHaveBeenCalled();
    });

    it('updates and returns updated process including 0 standard_cost', async () => {
      const existing = { id: 3, code: 'P_UI', name: 'Ủi', standard_cost: 2000 };
      const updated = { ...existing, standard_cost: 0 };
      mockRepo.findOne.mockResolvedValueOnce(existing).mockResolvedValueOnce(updated);

      const res = await service.update(3, { standard_cost: 0 });

      expect(mockRepo.update).toHaveBeenCalledWith(3, { standard_cost: 0 });
      expect(res).toEqual(updated);
    });
  });

  describe('remove', () => {
    it('throws NotFoundException when process does not exist', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.remove(999)).rejects.toThrow(
        new NotFoundException('Công đoạn không tồn tại'),
      );
      expect(mockRepo.remove).not.toHaveBeenCalled();
    });

    it('removes existing process', async () => {
      const existing = { id: 4, code: 'P_CAT', name: 'Cắt' };
      mockRepo.findOne.mockResolvedValue(existing);

      const res = await service.remove(4);

      expect(mockRepo.remove).toHaveBeenCalledWith(existing);
      expect(res).toEqual(existing);
    });
  });

  describe('seed', () => {
    it('inserts default processes when table is empty', async () => {
      mockRepo.count.mockResolvedValue(0);

      const res = await service.seed();

      expect(mockRepo.save).toHaveBeenCalledWith([
        { code: 'P_CAT', name: 'Gia công Cắt', unit: 'Bàn', standard_cost: 50000 },
        { code: 'P_MAY', name: 'Gia công May', unit: 'Cái', standard_cost: 15000 },
        { code: 'P_UI', name: 'Gia công Ủi/Đóng gói', unit: 'Cái', standard_cost: 2000 },
      ]);
      expect(res).toEqual({ message: 'Seeded' });
    });

    it('skips seeding when processes already exist', async () => {
      mockRepo.count.mockResolvedValue(3);

      const res = await service.seed();

      expect(mockRepo.save).not.toHaveBeenCalled();
      expect(res).toEqual({ message: 'Seeded' });
    });
  });
});
