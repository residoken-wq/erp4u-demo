import {
  CallHandler,
  Controller,
  ExecutionContext,
  Get,
  Post,
  Res,
  Sse,
  StreamableFile,
} from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PassThrough } from 'node:stream';
import { firstValueFrom, of } from 'rxjs';
import { PermissionCacheService } from '../../permission-cache.service';
import {
  ENTITLEMENT_PROVIDER,
  EntitlementProvider,
} from '../../../common/packages/entitlement-provider.interface';
import { PackageKey } from '../../../common/packages/package.registry';
import { BOOKING_FIELDS } from '../../../products/booking-visibility.helper';
import { BookingVisibilityInterceptor } from '../booking-visibility.interceptor';
import { Erp4uCoreModule } from '../../../erp4u-core.module';
import { createMockDataSourceFactory } from '../../../__tests__/erp4u-core.module.spec';

describe('BookingVisibilityInterceptor', () => {
  const isEnabled = jest.fn<Promise<boolean>, [PackageKey]>();
  const hasAny = jest.fn<Promise<boolean>, [number, Array<{ module: string; action: string }>]>();
  const entitlements = { isEnabled } as unknown as EntitlementProvider;
  const permCache = { hasAny } as unknown as PermissionCacheService;
  const interceptor = new BookingVisibilityInterceptor(permCache, entitlements);

  const makeReq = (groupId: number | undefined = 5, method = 'POST') => ({
    method,
    user: groupId === undefined ? {} : { id: 1, groupId },
  });

  const makeContext = (
    req: Record<string, any> = makeReq(),
    opts: { type?: string; handler?: any; targetClass?: any; res?: any } = {},
  ) =>
    ({
      getType: () => opts.type ?? 'http',
      getHandler: () => opts.handler,
      getClass: () => opts.targetClass,
      switchToHttp: () => ({
        getRequest: () => req,
        getResponse: () => opts.res,
      }),
    }) as unknown as ExecutionContext;

  const run = (
    data: unknown,
    req: Record<string, any> = makeReq(),
    opts?: { type?: string; handler?: any; targetClass?: any; res?: any },
  ) => {
    const next: CallHandler = { handle: () => of(data) };
    return firstValueFrom(interceptor.intercept(makeContext(req, opts), next));
  };

  const sampleProduct = () => ({
    id: 10,
    sku: 'SP-DEMO-01',
    name: 'Sản phẩm Demo 01',
    quantity_in_stock: 20,
    available_stock: 12,
    booking_stock: 8,
    approved_booking_stock: 5,
    display_booking_stock: 8,
    display_approved_booking_stock: 5,
  });

  beforeEach(() => {
    isEnabled.mockReset().mockResolvedValue(false);
    hasAny.mockReset().mockResolvedValue(false);
  });

  it('keeps booking fields and does not clone when PRODUCTION package and PRODUCTION:view are granted', async () => {
    isEnabled.mockResolvedValue(true);
    hasAny.mockResolvedValue(true);
    const payload = { id: 1, product: sampleProduct() };

    const result: any = await run(payload, makeReq(7, 'POST'));

    expect(result).toBe(payload);
    expect(isEnabled).toHaveBeenCalledWith(PackageKey.PRODUCTION);
    expect(hasAny).toHaveBeenCalledWith(7, [{ module: 'PRODUCTION', action: 'view' }]);
    expect(result.product).toMatchObject({
      available_stock: 12,
      booking_stock: 8,
      approved_booking_stock: 5,
      display_booking_stock: 8,
      display_approved_booking_stock: 5,
    });
  });

  it.each([
    [false, true],
    [true, false],
    [false, false],
  ])(
    'strips all BOOKING_FIELDS across deep objects and arrays while keeping available_stock (pkg=%s, perm=%s)',
    async (pkg, perm) => {
      isEnabled.mockResolvedValue(pkg);
      hasAny.mockResolvedValue(perm);
      const payload = {
        id: 100,
        code: 'PO-01',
        items: [
          {
            id: 1,
            product: sampleProduct(),
            nested: {
              deep: {
                children: [sampleProduct()],
              },
            },
          },
        ],
        summary: {
          available_stock: 99,
          display_booking_stock: 3,
          display_approved_booking_stock: 2,
        },
      };

      const result: any = await run(payload, makeReq(7, 'PUT'));

      expect(result).not.toBe(payload);
      expect(result.items[0].product.available_stock).toBe(12);
      expect(result.items[0].nested.deep.children[0].available_stock).toBe(12);
      expect(result.summary).toEqual({ available_stock: 99 });

      const serialized = JSON.stringify(result);
      for (const key of BOOKING_FIELDS) {
        expect(serialized).not.toContain(`"${key}"`);
      }
    },
  );

  it('strips booking fields from top-level arrays and cyclic graphs without querying permissions when user/groupId is missing', async () => {
    const a: any = sampleProduct();
    const b: any = sampleProduct();
    a.related = b;
    b.related = a;

    const result: any = await run([a, b], { method: 'GET' });

    expect(isEnabled).not.toHaveBeenCalled();
    expect(hasAny).not.toHaveBeenCalled();
    expect(Array.isArray(result)).toBe(true);
    expect(result[0].available_stock).toBe(12);
    for (const key of BOOKING_FIELDS) {
      expect(result[0]).not.toHaveProperty(key);
      expect(result[1]).not.toHaveProperty(key);
    }
    expect(result[0].related).toBe(result[1]);
    expect(result[1].related).toBe(result[0]);
  });

  it('does not query entitlements/permissions or clone when response has no booking keys (including public whitelisted payloads)', async () => {
    const payloads = [
      { id: 1, order_code: 'BG-01', items: [{ sku: 'SP-01', qty: 2, available_stock: 10 }] },
      [{ id: 1, name: 'Khách hàng Demo 01' }],
      null,
      undefined,
      0,
      false,
      'ok',
    ];

    for (const payload of payloads) {
      const result = await run(payload, makeReq(7, 'GET'));
      expect(result).toBe(payload);
    }

    expect(isEnabled).not.toHaveBeenCalled();
    expect(hasAny).not.toHaveBeenCalled();
  });

  it('skips StreamableFile, Buffer, Stream, Date, RegExp, @Res(), SSE, and non-HTTP contexts without permission checks', async () => {
    class SampleController {
      @Get('raw')
      raw(@Res() res: any) {
        return res;
      }

      @Sse('events')
      events() {
        return of({ data: sampleProduct() });
      }
    }

    const binaryPayloads = [
      Buffer.from('hello'),
      new StreamableFile(Buffer.from('file')),
      new PassThrough(),
      new Date(),
      /abc/,
    ];
    for (const payload of binaryPayloads) {
      const res = await run(payload);
      expect(res).toBe(payload);
    }

    // Object containing a StreamableFile/Buffer leaf should not crash or strip the binary leaf
    const wrappedBinary = { file: new StreamableFile(Buffer.from('pdf')), buf: Buffer.from('ok') };
    expect(await run(wrappedBinary)).toBe(wrappedBinary);

    // @Res() handler without passthrough: true
    const rawRes = { headersSent: false, statusCode: 200 };
    expect(
      await run(rawRes, makeReq(7, 'GET'), {
        handler: SampleController.prototype.raw,
        targetClass: SampleController,
        res: rawRes,
      }),
    ).toBe(rawRes);

    // @Sse() handler
    const ssePayload = { data: sampleProduct() };
    expect(
      await run(ssePayload, makeReq(7, 'GET'), {
        handler: SampleController.prototype.events,
        targetClass: SampleController,
      }),
    ).toBe(ssePayload);

    // SSE by response content-type header
    const sseRes = { getHeader: (name: string) => (name === 'content-type' ? 'text/event-stream; charset=utf-8' : undefined) };
    expect(await run(ssePayload, makeReq(7, 'GET'), { res: sseRes })).toBe(ssePayload);

    // Non-HTTP context
    const rpcPayload = sampleProduct();
    expect(await run(rpcPayload, makeReq(7, 'GET'), { type: 'rpc' })).toBe(rpcPayload);

    expect(isEnabled).not.toHaveBeenCalled();
    expect(hasAny).not.toHaveBeenCalled();
  });

  it('does not mutate cached objects when stripping for unauthorized users so privileged calls still see full booking fields', async () => {
    const cachedProduct = sampleProduct();
    const cachedHierarchy = { items: [cachedProduct], total: 1 };

    // 1. Unauthorized call strips cloned response without touching cached objects
    isEnabled.mockResolvedValue(false);
    hasAny.mockResolvedValue(false);
    const unpriv: any = await run(cachedHierarchy, makeReq(2, 'GET'));

    expect(unpriv.items[0]).not.toHaveProperty('booking_stock');
    expect(unpriv.items[0]).not.toHaveProperty('approved_booking_stock');
    expect(unpriv.items[0].available_stock).toBe(12);
    expect(cachedProduct.booking_stock).toBe(8);
    expect(cachedProduct.approved_booking_stock).toBe(5);

    // 2. Subsequent privileged call receives the intact cached booking fields
    isEnabled.mockResolvedValue(true);
    hasAny.mockResolvedValue(true);
    const priv: any = await run(cachedHierarchy, makeReq(1, 'GET'));
    expect(priv.items[0]).toMatchObject({
      booking_stock: 8,
      approved_booking_stock: 5,
      display_booking_stock: 8,
      display_approved_booking_stock: 5,
      available_stock: 12,
    });
  });

  describe('Global DI registration in Erp4uCoreModule', () => {
    jest.setTimeout(30_000);

    it('registers BookingVisibilityInterceptor as APP_INTERCEPTOR and resolves its dependencies via DI', async () => {
      const fakeEntitlementProvider: EntitlementProvider = {
        isEnabled: jest.fn(async () => false),
        getLimits: jest.fn(async () => ({})),
        list: jest.fn(async () => []),
      };

      const dynamicModule = Erp4uCoreModule.forRoot({
        entitlementProvider: fakeEntitlementProvider,
        dataSourceFactory: createMockDataSourceFactory(),
      });

      const appInterceptorBindings = (dynamicModule.providers ?? []).filter(
        (p: any) => p && typeof p === 'object' && p.provide === APP_INTERCEPTOR,
      );
      expect(appInterceptorBindings.some((p: any) => p.useClass === BookingVisibilityInterceptor)).toBe(true);

      const moduleRef = await Test.createTestingModule({
        imports: [dynamicModule],
      }).compile();

      try {
        const resolved = moduleRef.get(BookingVisibilityInterceptor, { strict: false });
        expect(resolved).toBeInstanceOf(BookingVisibilityInterceptor);
        expect((resolved as any).entitlements).toBe(fakeEntitlementProvider);
        expect((resolved as any).permCacheService).toBeInstanceOf(PermissionCacheService);
      } finally {
        await moduleRef.close();
      }
    });

    it('applies BookingVisibilityInterceptor globally across NestJS HTTP pipeline when bound to APP_INTERCEPTOR', async () => {
      @Controller('test-booking-di')
      class DummyController {
        @Post('write')
        write() {
          return {
            id: 1,
            items: [{ id: 2, product: sampleProduct() }],
          };
        }
      }

      const moduleRef = await Test.createTestingModule({
        controllers: [DummyController],
        providers: [
          {
            provide: PermissionCacheService,
            useValue: { hasAny: jest.fn().mockResolvedValue(false) },
          },
          {
            provide: ENTITLEMENT_PROVIDER,
            useValue: { isEnabled: jest.fn().mockResolvedValue(true) },
          },
          {
            provide: APP_INTERCEPTOR,
            useClass: BookingVisibilityInterceptor,
          },
        ],
      }).compile();

      const app = moduleRef.createNestApplication();
      app.use((req: any, _res: any, next: () => void) => {
        req.user = { id: 1, groupId: 9 };
        next();
      });
      await app.init();

      try {
        const server = await app.listen(0, '127.0.0.1');
        const addr = server.address() as { port: number };
        const resp = await fetch(`http://127.0.0.1:${addr.port}/test-booking-di/write`, {
          method: 'POST',
        });
        const json = await resp.json();
        expect(json.items[0].product.available_stock).toBe(12);
        for (const key of BOOKING_FIELDS) {
          expect(json.items[0].product).not.toHaveProperty(key);
        }
      } finally {
        await app.close();
      }
    });
  });
});
