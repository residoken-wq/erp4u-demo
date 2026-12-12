import * as bcrypt from 'bcrypt';
import { DEFAULT_SO_PROJECT_TEMPLATE, SystemService } from '../system.service';
import { ActivityLog } from '../entities/activity-log.entity';
import { API_KEY_SCOPES } from '../../auth/api-scopes.decorator';

describe('SystemService', () => {
  const createDeps = (withTenantConfig = false) => {
    const configRepo = {
      findOne: jest.fn(),
      findOneBy: jest.fn(),
      findByIds: jest.fn(),
      find: jest.fn(),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => d),
      upsert: jest.fn(),
      manager: { getRepository: jest.fn() },
    };
    const apiTokenRepo = {
      create: jest.fn((d) => ({ id: 1, ...d })),
      save: jest.fn(async (d) => d),
      find: jest.fn(),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const logRepo = {
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: 10, ...d })),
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
    const emailService = {
      testConnection: jest.fn(),
    };
    const materialsService = {
      hasMaterials: jest.fn(),
    };
    const tenantConfigService = withTenantConfig
      ? {
          get: jest.fn(),
          set: jest.fn(),
          getMany: jest.fn(),
        }
      : undefined;

    const service = new SystemService(
      configRepo as any,
      apiTokenRepo as any,
      logRepo as any,
      templateRepo as any,
      emailTemplateRepo as any,
      emailService as any,
      materialsService as any,
      tenantConfigService as any,
    );

    return {
      service,
      configRepo,
      apiTokenRepo,
      logRepo,
      templateRepo,
      emailTemplateRepo,
      emailService,
      tenantConfigService,
    };
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('getValue and setValue', () => {
    it('reads and writes via configRepo when tenantConfigService is absent', async () => {
      const { service, configRepo } = createDeps(false);
      configRepo.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(null);

      await expect(service.getValue('MISSING_KEY')).resolves.toBeNull();

      await service.setValue('NEW_KEY', 'val1', 'desc1');
      expect(configRepo.create).toHaveBeenCalledWith({
        key: 'NEW_KEY',
        value: 'val1',
        description: 'desc1',
      });
      expect(configRepo.save).toHaveBeenCalled();

      const existing = { key: 'NEW_KEY', value: 'old', description: 'old desc' };
      configRepo.findOne.mockResolvedValueOnce(existing).mockResolvedValueOnce(existing);
      await expect(service.getValue('NEW_KEY')).resolves.toBe('old');
      await service.setValue('NEW_KEY', 'updated');
      expect(existing.value).toBe('updated');
      expect(existing.description).toBe('old desc');
    });

    it('delegates to tenantConfigService when present', async () => {
      const { service, configRepo, tenantConfigService } = createDeps(true);
      tenantConfigService!.get.mockResolvedValueOnce(undefined).mockResolvedValueOnce('abc');
      configRepo.findOne.mockResolvedValueOnce(null);

      await expect(service.getValue('K1')).resolves.toBeNull();
      await expect(service.getValue('K2')).resolves.toBe('abc');

      const created = await service.setValue('K2', 'xyz', 'Desc');
      expect(tenantConfigService!.set).toHaveBeenCalledWith('K2', 'xyz', { description: 'Desc' });
      expect(created).toEqual({ key: 'K2', value: 'xyz', description: 'Desc' });
    });
  });

  describe('SMTP, Company, Seller and EasyInvoice config', () => {
    it('gets and saves SMTP config with and without tenantConfigService and tests connection', async () => {
      const noTenant = createDeps(false);
      noTenant.configRepo.findByIds.mockResolvedValue([{ key: 'SMTP_HOST', value: 'smtp.example.com' }]);
      await expect(noTenant.service.getSmtpConfig()).resolves.toMatchObject({
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '',
      });

      const saveSpy = jest.spyOn(noTenant.service, 'setValue').mockResolvedValue({} as any);
      await expect(
        noTenant.service.saveSmtpConfig({ SMTP_HOST: 'mail.example.com', SMTP_SECURE: true }),
      ).resolves.toEqual({ success: true });
      expect(saveSpy).toHaveBeenCalledWith('SMTP_PORT', '587', 'SMTP Port');
      expect(saveSpy).toHaveBeenCalledWith('SMTP_FROM_NAME', 'ERP4U', 'Sender Name');
      expect(saveSpy).toHaveBeenCalledWith('SMTP_SECURE', 'true', 'Use SSL/TLS');

      noTenant.emailService.testConnection.mockResolvedValue({ ok: true });
      await expect(noTenant.service.testSmtpConnection('demo@example.com')).resolves.toEqual({ ok: true });

      const withTenant = createDeps(true);
      withTenant.tenantConfigService!.getMany.mockResolvedValue({ SMTP_HOST: 't.example.com' });
      await expect(withTenant.service.getSmtpConfig()).resolves.toMatchObject({
        SMTP_HOST: 't.example.com',
        SMTP_USER: '',
      });
    });

    it('gets, saves company config and maps seller info', async () => {
      const { service, configRepo } = createDeps(false);
      configRepo.findByIds.mockResolvedValue([
        { key: 'COMPANY_NAME', value: 'Công ty Demo 01' },
        { key: 'COMPANY_TAX_CODE', value: '0100000001' },
      ]);

      await expect(service.getSellerInfo()).resolves.toMatchObject({
        seller_company_name: 'Công ty Demo 01',
        seller_tax_code: '0100000001',
        seller_address: '',
      });

      const setSpy = jest.spyOn(service, 'setValue').mockResolvedValue({} as any);
      await expect(
        service.saveCompanyConfig({ COMPANY_NAME: 'Công ty Demo 01' }),
      ).resolves.toEqual({ success: true });
      expect(setSpy).toHaveBeenCalledTimes(10);
    });

    it('gets and saves EasyInvoice config with and without tenantConfigService', async () => {
      const noTenant = createDeps(false);
      noTenant.configRepo.findByIds.mockResolvedValue([{ key: 'EASYINVOICE_URL', value: 'https://inv.example.com' }]);
      await expect(noTenant.service.getEasyInvoiceConfig()).resolves.toMatchObject({
        EASYINVOICE_URL: 'https://inv.example.com',
        EASYINVOICE_SERIAL: '',
      });

      const setSpy = jest.spyOn(noTenant.service, 'setValue').mockResolvedValue({} as any);
      await expect(
        noTenant.service.saveEasyInvoiceConfig({ EASYINVOICE_URL: 'https://inv.example.com' }),
      ).resolves.toEqual({ success: true });
      expect(setSpy).toHaveBeenCalledTimes(8);

      const withTenant = createDeps(true);
      withTenant.tenantConfigService!.getMany.mockResolvedValue({ EASYINVOICE_PATTERN: '1C26T' });
      await expect(withTenant.service.getEasyInvoiceConfig()).resolves.toMatchObject({
        EASYINVOICE_PATTERN: '1C26T',
        EASYINVOICE_URL: '',
      });
    });
  });

  describe('Activity logs', () => {
    it('logs action with default System user or explicit manager repository and queries logs', async () => {
      const { service, logRepo } = createDeps(false);
      await service.logAction('SALES', 'CREATE', 'Tạo đơn demo');
      expect(logRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          module: 'SALES',
          username: 'System',
          full_name: 'System',
        }),
      );

      const txLogRepo = {
        create: jest.fn((d) => ({ ...d })),
        save: jest.fn(async (d) => d),
      };
      const manager = { getRepository: jest.fn(() => txLogRepo) };
      await service.logAction('FINANCE', 'PAY', 'Thu tiền', 5, 'user01', '12', { amount: 100 }, null, undefined, manager as any);
      expect(manager.getRepository).toHaveBeenCalledWith(ActivityLog);
      expect(txLogRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ user_id: 5, username: 'user01', full_name: 'user01', entity_id: '12' }),
      );

      logRepo.find.mockResolvedValue([]);
      await service.getLogs(50);
      expect(logRepo.find).toHaveBeenCalledWith(expect.objectContaining({ take: 50 }));

      await service.getActivityLogsForEntity('sales', '42');
      expect(logRepo.find).toHaveBeenCalledWith({
        where: { module: 'SALES', entity_id: '42' },
        order: { timestamp: 'DESC' },
      });
    });
  });

  describe('API tokens', () => {
    it('generates, validates, lists and revokes API tokens', async () => {
      const { service, apiTokenRepo } = createDeps(false);

      const generated = await service.generateApiToken('Demo Bot', [API_KEY_SCOPES.ORDERS_READ]);
      expect(generated.api_key).toHaveLength(64);
      expect(generated.token_hint).toBe(generated.api_key.slice(-4));
      expect(apiTokenRepo.save).toHaveBeenCalledTimes(1);

      const validHash = await bcrypt.hash('secret-demo-token', 4);
      apiTokenRepo.find.mockResolvedValueOnce([
        { id: 7, token_hash: validHash, is_active: true },
      ]);
      apiTokenRepo.update.mockRejectedValueOnce(new Error('non-fatal update err'));
      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      const matched = await service.validateApiToken('secret-demo-token');
      expect(matched).toMatchObject({ id: 7 });
      await new Promise((r) => setTimeout(r, 0));
      expect(errSpy).toHaveBeenCalled();

      apiTokenRepo.find.mockResolvedValueOnce([{ id: 7, token_hash: validHash, is_active: true }]);
      await expect(service.validateApiToken('wrong-token')).resolves.toBeNull();

      apiTokenRepo.find.mockResolvedValueOnce([]);
      await service.listApiTokens();
      expect(apiTokenRepo.find).toHaveBeenLastCalledWith(
        expect.objectContaining({ order: { created_at: 'DESC' } }),
      );

      await expect(service.revokeApiToken(7)).resolves.toEqual({ success: true });
      expect(apiTokenRepo.update).toHaveBeenCalledWith(7, { is_active: false });
    });
  });

  describe('Contract and email templates', () => {
    it('creates, updates, lists and deletes contract and email templates', async () => {
      const { service, templateRepo, emailTemplateRepo } = createDeps(false);

      templateRepo.find.mockResolvedValue([]);
      await service.getTemplates();
      await service.saveTemplate({ name: 'HĐ Demo' });
      expect(templateRepo.create).toHaveBeenCalled();
      expect(templateRepo.save).toHaveBeenCalled();

      templateRepo.findOne.mockResolvedValue({ id: 3, name: 'HĐ Demo Updated' });
      await expect(service.saveTemplate({ id: 3, name: 'HĐ Demo Updated' })).resolves.toEqual({
        id: 3,
        name: 'HĐ Demo Updated',
      });
      await service.deleteTemplate(3);
      expect(templateRepo.delete).toHaveBeenCalledWith(3);

      emailTemplateRepo.find.mockResolvedValue([]);
      await service.getEmailTemplates();
      await service.saveEmailTemplate({ code: 'DEMO_MAIL' });
      expect(emailTemplateRepo.create).toHaveBeenCalled();
      expect(emailTemplateRepo.save).toHaveBeenCalled();

      emailTemplateRepo.findOne.mockResolvedValue({ id: 4, code: 'DEMO_MAIL_2' });
      await expect(service.saveEmailTemplate({ id: 4, code: 'DEMO_MAIL_2' })).resolves.toEqual({
        id: 4,
        code: 'DEMO_MAIL_2',
      });
      await service.deleteEmailTemplate(4);
      expect(emailTemplateRepo.delete).toHaveBeenCalledWith(4);
    });
  });

  describe('Home, About and SO Project templates', () => {
    it('parses getHomeConfig defaults and invalid JSON safely, and saves provided fields', async () => {
      const { service, configRepo } = createDeps(false);
      configRepo.find.mockResolvedValue([
        { key: 'hero_title_1', value: 'Tiêu đề Demo' },
        { key: 'video_enabled', value: 'true' },
        { key: 'cta_enabled', value: 'false' },
        { key: 'products_limit', value: '8' },
        { key: 'topbar_enabled', value: 'true' },
        { key: 'topbar_speed', value: '35' },
        { key: 'widget_360_enabled', value: '0' },
        { key: 'HOME_FEATURES', value: '{invalid-json' },
        { key: 'hero_images', value: '["img1.png"]' },
        { key: 'projects_banners', value: '{bad' },
        { key: 'HOME_USP_ITEMS', value: '[{"title":"Nhanh"}]' },
        { key: 'HOME_MILESTONES', value: '{bad-json' },
        { key: 'IGNORED_KEY', value: 'ignored' },
      ]);

      const home = await service.getHomeConfig();
      expect(home.hero_title_1).toBe('Tiêu đề Demo');
      expect(home.video_enabled).toBe(true);
      expect(home.cta_enabled).toBe(false);
      expect(home.products_limit).toBe(8);
      expect(home.topbar_enabled).toBe(true);
      expect(home.topbar_speed).toBe(35);
      expect(home.widget_360_enabled).toBe(false);
      expect(home.features).toEqual([]);
      expect(home.hero_images).toEqual(['img1.png']);
      expect(home.projects_banners).toEqual([]);
      expect(home.usp_items).toEqual([{ title: 'Nhanh' }]);
      expect(home.milestones).toEqual([]);
      expect(home.HOME_USP_ITEMS).toBeUndefined();

      const setSpy = jest.spyOn(service, 'setValue').mockResolvedValue({} as any);
      jest.spyOn(console, 'log').mockImplementation(() => {});
      await expect(
        service.saveHomeConfig({
          hero_title_1: 'Demo',
          video_enabled: true,
          cta_enabled: false,
          products_limit: 6,
          topbar_enabled: false,
          topbar_speed: 25,
          hero_mask_opacity: 0.5,
          widget_360_enabled: true,
          features: [{ name: 'F1' }],
          hero_images: ['a.png'],
          projects_banners: ['b.png'],
          usp_items: [{ title: 'U1' }],
        }),
      ).resolves.toEqual({ success: true });
      expect(setSpy).toHaveBeenCalledWith('HOME_FEATURES', '[{"name":"F1"}]', 'Home Page Features List');
      expect(setSpy).toHaveBeenCalledWith('HOME_USP_ITEMS', '[{"title":"U1"}]', 'Home Page usp_items');
    });

    it('parses getAboutConfig and saves about fields', async () => {
      const { service, configRepo } = createDeps(false);
      configRepo.find.mockResolvedValue([
        { key: 'ABOUT_hero_title', value: 'Về Demo' },
        { key: 'ABOUT_STATS', value: '[{"label":"KH","value":"100+"}]' },
        { key: 'ABOUT_VALUES', value: 'not-json' },
      ]);

      const about = await service.getAboutConfig();
      expect(about.hero_title).toBe('Về Demo');
      expect(about.story_title).toBe('');
      expect(about.stats).toEqual([{ label: 'KH', value: '100+' }]);
      expect(about.values).toEqual([]);
      expect(about.team_members).toEqual([]);

      const setSpy = jest.spyOn(service, 'setValue').mockResolvedValue({} as any);
      await expect(
        service.saveAboutConfig({ hero_title: 'Về Demo 2', stats: [{ label: 'X' }] }),
      ).resolves.toEqual({ success: true });
      expect(setSpy).toHaveBeenCalledWith('ABOUT_hero_title', 'Về Demo 2', 'About ERP4U Page Config');
      expect(setSpy).toHaveBeenCalledWith('ABOUT_STATS', '[{"label":"X"}]', 'About ERP4U stats');
    });

    it('returns stored or default SO project template and saves template', async () => {
      const { service, configRepo } = createDeps(false);
      configRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.getSOProjectTemplate()).resolves.toEqual(DEFAULT_SO_PROJECT_TEMPLATE);

      configRepo.findOne.mockResolvedValueOnce({ value: '{bad' });
      await expect(service.getSOProjectTemplate()).resolves.toEqual(DEFAULT_SO_PROJECT_TEMPLATE);

      const custom = [{ title: 'Bước 1', department: 'SALES', sort_order: 1, tasks: ['A'] }];
      configRepo.findOne.mockResolvedValueOnce({ value: JSON.stringify(custom) });
      await expect(service.getSOProjectTemplate()).resolves.toEqual(custom);

      const setSpy = jest.spyOn(service, 'setValue').mockResolvedValue({} as any);
      await expect(service.saveSOProjectTemplate(custom)).resolves.toEqual({ success: true });
      expect(setSpy).toHaveBeenCalledWith(
        'SO_PROJECT_TEMPLATE',
        JSON.stringify(custom),
        'Template dự án tự động tạo từ Sales Order',
      );
    });
  });
});
