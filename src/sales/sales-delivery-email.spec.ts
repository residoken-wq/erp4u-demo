import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import * as nodemailer from 'nodemailer';
import { PERMISSION_KEY, RBAC_KEY } from '../auth/permissions.decorator';
import { SalesController } from './sales.controller';
import { SalesService } from './sales.service';
import { TenantContext } from '../common/tenancy/tenant-context';

jest.mock('nodemailer', () => ({
  createTransport: jest.fn(),
}));

describe('SalesController & SalesService delivery email', () => {
  const mockCreateTransport = nodemailer.createTransport as jest.Mock;
  let mockSendMail: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSendMail = jest.fn().mockResolvedValue({ messageId: 'mock-msg-id' });
    mockCreateTransport.mockReturnValue({
      sendMail: mockSendMail,
    });
  });

  it('requires SALES:update metadata on POST /sales/delivery/:deliveryId/email and delegates to service', async () => {
    const reflector = new Reflector();
    const handler = SalesController.prototype.sendDeliveryEmail;

    expect(reflector.get(RBAC_KEY, handler)).toEqual({
      tier: 'PERM',
      any: [{ module: 'SALES', action: 'update' }],
    });
    expect(reflector.get(PERMISSION_KEY, handler)).toEqual({
      moduleCode: 'SALES',
      action: 'can_update',
    });

    const mockSalesService = {
      sendDeliveryEmail: jest.fn().mockResolvedValue({ id: 42, email_sent: true }),
    } as unknown as SalesService;
    const controller = new SalesController(mockSalesService);

    const res = await controller.sendDeliveryEmail(42);
    expect(mockSalesService.sendDeliveryEmail).toHaveBeenCalledWith(42);
    expect(res).toEqual({ id: 42, email_sent: true });
  });

  it('sends delivery email via mocked nodemailer and marks delivery email_sent=true without real SMTP', async () => {
    const delivery = {
      id: 77,
      code: 'PXK-DEMO-01',
      delivery_date: '2026-12-01',
      contact_name: 'Khách hàng Demo 01',
      contact_phone: '0900000001',
      delivery_address: '123 Demo Street',
      items: [{ sku: 'SKU-DEMO-01', quantity: 5 }],
      sales_order: {
        order_code: 'SO-DEMO-01',
        uuid: 'demo-uuid-01',
        customer_name: 'Khách hàng Demo 01',
        customer: { name: 'Khách hàng Demo 01', email: 'demo01@example.com' },
      },
    };
    const deliveryRepo = {
      findOne: jest.fn().mockResolvedValue(delivery),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const systemService = {
      getSmtpConfig: jest.fn().mockResolvedValue({
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '587',
        SMTP_SECURE: 'false',
        SMTP_USER: 'noreply@example.com',
        SMTP_PASS: 'demo-pass',
        SMTP_FROM_NAME: 'ERP4U Demo',
        SMTP_FROM_EMAIL: 'noreply@example.com',
      }),
    };
    const service = Object.assign(Object.create(SalesService.prototype), {
      deliveryRepo,
      systemService,
    }) as SalesService;

    const result = await service.sendDeliveryEmail(77);

    expect(deliveryRepo.findOne).toHaveBeenCalledWith({
      where: { id: 77 },
      relations: ['items', 'sales_order', 'sales_order.customer'],
    });
    expect(mockCreateTransport).toHaveBeenCalledWith({
      host: 'smtp.example.com',
      port: 587,
      secure: false,
      auth: { user: 'noreply@example.com', pass: 'demo-pass' },
    });
    expect(mockSendMail).toHaveBeenCalledTimes(1);
    expect(mockSendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'demo01@example.com',
        subject: '[ERP4U] Thông Báo Giao Hàng - PXK-DEMO-01',
      }),
    );
    expect(deliveryRepo.update).toHaveBeenCalledWith(77, { email_sent: true });
    expect(result).toEqual({ ...delivery, email_sent: true });
  });

  it('only includes a tracking link for the tenant with a configured public URL', async () => {
    const service = Object.assign(Object.create(SalesService.prototype), {
      deliveryRepo: { findOne: async () => ({
        id: 91, code: 'PXK-DEMO-91', items: [{ sku: 'SKU-DEMO', quantity: 1 }],
        sales_order: { uuid: 'demo-91', customer: { email: 'demo@example.com' } },
      }) },
      tenantConfig: { get: (name: string) =>
        name === 'PUBLIC_APP_URL' && TenantContext.current().tenantId === 'demo_a'
          ? 'https://a.example.com/' : undefined },
    }) as SalesService;
    const preview = (tenantId: string) => TenantContext.run(
      { tenantId, schema: tenantId }, () => service.previewDeliveryEmail(91),
    );
    const [a, b] = await Promise.all([preview('demo_a'), preview('demo_b')]);
    expect(a.html).toContain('href="https://a.example.com/portal/quote/demo-91"');
    expect(b.html).toContain('SKU-DEMO');
    expect(b.html).not.toMatch(/href=|theo dõi tiến độ|Xem Đơn Hàng Online/);
  });

  it('throws NotFoundException when delivery does not exist', async () => {
    const deliveryRepo = { findOne: jest.fn().mockResolvedValue(null) };
    const systemService = { getSmtpConfig: jest.fn() };
    const service = Object.assign(Object.create(SalesService.prototype), {
      deliveryRepo,
      systemService,
    }) as SalesService;

    await expect(service.sendDeliveryEmail(999)).rejects.toThrow(NotFoundException);
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  it('throws when SMTP configuration is missing', async () => {
    const deliveryRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 88,
        sales_order: { customer: { email: 'demo01@example.com' } },
      }),
      update: jest.fn(),
    };
    const systemService = {
      getSmtpConfig: jest.fn().mockResolvedValue({}),
    };
    const service = Object.assign(Object.create(SalesService.prototype), {
      deliveryRepo,
      systemService,
    }) as SalesService;

    await expect(service.sendDeliveryEmail(88)).rejects.toThrow('Chưa cấu hình SMTP gửi email');
    expect(mockSendMail).not.toHaveBeenCalled();
    expect(deliveryRepo.update).not.toHaveBeenCalled();
  });

  it('rejects a delivery with no customer email before configuring SMTP', async () => {
    const deliveryRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 89,
        sales_order: { customer: { email: ' ' } },
      }),
      update: jest.fn(),
    };
    const systemService = { getSmtpConfig: jest.fn() };
    const service = Object.assign(Object.create(SalesService.prototype), {
      deliveryRepo,
      systemService,
    }) as SalesService;

    await expect(service.sendDeliveryEmail(89)).rejects.toMatchObject({
      constructor: BadRequestException,
      message: 'Khách hàng chưa có email',
    });
    expect(systemService.getSmtpConfig).not.toHaveBeenCalled();
    expect(mockCreateTransport).not.toHaveBeenCalled();
    expect(mockSendMail).not.toHaveBeenCalled();
    expect(deliveryRepo.update).not.toHaveBeenCalled();
  });

  it('reports SMTP recipient rejection without exposing recipient data or marking the delivery sent', async () => {
    const recipient = 'demo01@example.com';
    const smtpResponse = `550 Recipient rejected: ${recipient}`;
    mockSendMail.mockRejectedValue(Object.assign(new Error(smtpResponse), {
      code: 'EENVELOPE',
      response: smtpResponse,
    }));
    const deliveryRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 90,
        code: 'PXK-DEMO-02',
        delivery_date: '2026-12-01',
        items: [],
        sales_order: { uuid: 'demo-uuid-02', customer: { email: recipient } },
      }),
      update: jest.fn(),
    };
    const systemService = {
      getSmtpConfig: jest.fn().mockResolvedValue({
        SMTP_HOST: 'smtp.example.com',
        SMTP_USER: 'noreply@example.com',
      }),
    };
    const logger = { warn: jest.fn() };
    const service = Object.assign(Object.create(SalesService.prototype), {
      deliveryRepo,
      systemService,
      logger,
    }) as SalesService;

    await expect(service.sendDeliveryEmail(90)).rejects.toMatchObject({
      message: 'Không thể gửi email thông báo giao hàng',
      status: 500,
    });
    expect(mockSendMail).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls).toEqual([
      ['Gửi email giao hàng thất bại cho phiếu PXK-DEMO-02 (EENVELOPE)'],
    ]);
    expect(deliveryRepo.update).not.toHaveBeenCalled();
  });

  it('exposes a SALES:update preview route that only renders content and never sends', async () => {
    const reflector = new Reflector();
    const handler = SalesController.prototype.previewDeliveryEmail;
    expect(reflector.get(PERMISSION_KEY, handler)).toEqual({ moduleCode: 'SALES', action: 'can_update' });

    const deliveryRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 91,
        code: 'PXK-DEMO-03',
        delivery_date: '2026-12-01',
        contact_name: '<b>Khách Test 01</b>',
        contact_phone: '0900000000',
        delivery_address: 'Địa chỉ Test 01',
        email_sent: false,
        items: [{ sku: 'SKU-DEMO-03', quantity: 2 }],
        sales_order: { order_code: 'SO-DEMO-03', uuid: 'demo-uuid-03', customer: { name: 'Khách Test 01', email: 'test01@example.com' } },
      }),
      update: jest.fn(),
    };
    const systemService = { getSmtpConfig: jest.fn() };
    const service = Object.assign(Object.create(SalesService.prototype), {
      deliveryRepo,
      systemService,
    }) as SalesService;

    const preview = await service.previewDeliveryEmail(91);
    expect(preview).toMatchObject({
      delivery_id: 91,
      delivery_code: 'PXK-DEMO-03',
      to: 'test01@example.com',
      subject: '[ERP4U] Thông Báo Giao Hàng - PXK-DEMO-03',
      email_sent: false,
    });
    expect(preview.html).toContain('SKU-DEMO-03');
    expect(preview.html).toContain('&lt;b&gt;Khách Test 01&lt;/b&gt;');
    expect(systemService.getSmtpConfig).not.toHaveBeenCalled();
    expect(mockCreateTransport).not.toHaveBeenCalled();
    expect(mockSendMail).not.toHaveBeenCalled();
    expect(deliveryRepo.update).not.toHaveBeenCalled();
  });

  it('uses tenant COMPANY_NAME in subject and footer, escapes HTML, strips newlines, and falls back to ERP4U when blank', async () => {
    const baseDelivery = {
      id: 92,
      code: 'PXK-DEMO-92',
      delivery_date: '2026-12-01',
      items: [{ sku: 'SKU-DEMO-92', quantity: 1 }],
      sales_order: { uuid: 'demo-uuid-92', customer: { name: 'Khách hàng Demo 01', email: 'demo01@example.com' } },
    };
    const deliveryRepo = { findOne: jest.fn().mockResolvedValue(baseDelivery) };

    const withBrand = Object.assign(Object.create(SalesService.prototype), {
      deliveryRepo,
      systemService: { getCompanyConfig: jest.fn().mockResolvedValue({ COMPANY_NAME: 'Công ty Demo 01' }) },
    }) as SalesService;
    const branded = await withBrand.previewDeliveryEmail(92);
    expect(branded.subject).toBe('[Công ty Demo 01] Thông Báo Giao Hàng - PXK-DEMO-92');
    expect(branded.html).toContain('Cảm ơn quý khách đã tin tưởng Công ty Demo 01.');

    const withBlank = Object.assign(Object.create(SalesService.prototype), {
      deliveryRepo,
      systemService: { getCompanyConfig: jest.fn().mockResolvedValue({ COMPANY_NAME: '   ' }) },
    }) as SalesService;
    const fallback = await withBlank.previewDeliveryEmail(92);
    expect(fallback.subject).toBe('[ERP4U] Thông Báo Giao Hàng - PXK-DEMO-92');
    expect(fallback.html).toContain('Cảm ơn quý khách đã tin tưởng ERP4U.');

    const withUnsafe = Object.assign(Object.create(SalesService.prototype), {
      deliveryRepo,
      systemService: { getCompanyConfig: jest.fn().mockResolvedValue({ COMPANY_NAME: 'Công ty <b>Demo</b>\r\n01' }) },
    }) as SalesService;
    const escaped = await withUnsafe.previewDeliveryEmail(92);
    expect(escaped.subject).toBe('[Công ty <b>Demo</b> 01] Thông Báo Giao Hàng - PXK-DEMO-92');
    expect(escaped.subject).not.toMatch(/[\r\n]/);
    expect(escaped.html).toContain('Cảm ơn quý khách đã tin tưởng Công ty &lt;b&gt;Demo&lt;/b&gt; 01.');
    expect(escaped.html).not.toContain('<b>Demo</b>');
  });
});
