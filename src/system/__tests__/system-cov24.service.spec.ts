import { BadRequestException } from '@nestjs/common';
import { SystemService } from '../system.service';

describe('SystemService (TEST-COV24 edge & fallback branches)', () => {
  const createService = () => {
    const configRepo = {
      findOne: jest.fn(),
      findOneBy: jest.fn(),
      findByIds: jest.fn(),
      find: jest.fn(),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => d),
      upsert: jest.fn(),
      manager: {
        getRepository: jest.fn(),
        createQueryBuilder: () => ({
          from: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          getExists: async () => false,
        }),
      },
    };
    const apiTokenRepo = {
      create: jest.fn((d) => ({ id: 1, ...d })),
      save: jest.fn(async (d) => d),
      find: jest.fn(),
      update: jest.fn(),
    };
    const logRepo = {
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => d),
      find: jest.fn(),
    };
    const templateRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => d),
      update: jest.fn(),
      delete: jest.fn(),
    };
    const emailTemplateRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => d),
      update: jest.fn(),
      delete: jest.fn(),
    };
    const emailService = { testConnection: jest.fn() };
    const materialsService = { hasMaterials: jest.fn().mockResolvedValue(true) };

    const service = new SystemService(
      configRepo as any,
      apiTokenRepo as any,
      logRepo as any,
      templateRepo as any,
      emailTemplateRepo as any,
      emailService as any,
      materialsService as any,
    );

    return { service, configRepo };
  };

  it('returns null confirmation when stored checklist confirmation has invalid shape', async () => {
    const { service, configRepo } = createService();
    configRepo.manager.getRepository.mockReturnValue({
      exists: jest.fn().mockResolvedValue(true),
    });
    configRepo.findOne.mockImplementation(async ({ where }: { where: { key: string } }) => {
      if (where?.key === 'COMPANY_NAME') return { key: where.key, value: 'Công ty Demo 01' };
      if (where?.key === 'COMPANY_ADDRESS') return { key: where.key, value: '123 Đường Demo, Quận 1' };
      return null;
    });
    configRepo.findOneBy.mockImplementation(async ({ key }: { key: string }) => {
      if (key.startsWith('SETUP_CHECKLIST_')) {
        return { key, value: JSON.stringify({ done: 'yes', updatedAt: 123 }) };
      }
      return null;
    });

    const checklist = await service.getSetupChecklist();
    expect(checklist.company).toBe(true);
    expect(checklist.catalog).toBe(true);
    expect(Object.values(checklist.confirmations).every((v) => v === null)).toBe(true);
  });

  it('rejects invalid setup step or non-boolean confirmation value', async () => {
    const { service } = createService();

    await expect(service.saveSetupConfirmation('unknown_step', true, 1)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.saveSetupConfirmation('users', 'true', 1)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('defaults missing or malformed hero_images and projects_banners to empty arrays in getHomeConfig', async () => {
    const { service, configRepo } = createService();

    configRepo.find.mockResolvedValueOnce([]);
    const emptyConfig = await service.getHomeConfig();
    expect(emptyConfig.hero_images).toEqual([]);
    expect(emptyConfig.projects_banners).toEqual([]);

    configRepo.find.mockResolvedValueOnce([
      { key: 'hero_images', value: '{bad-json' },
      { key: 'projects_banners', value: '' },
    ]);
    const malformedConfig = await service.getHomeConfig();
    expect(malformedConfig.hero_images).toEqual([]);
    expect(malformedConfig.projects_banners).toEqual([]);
  });
});
