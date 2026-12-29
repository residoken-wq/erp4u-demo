import {
  CallHandler,
  ExecutionContext,
  Inject,
  Injectable,
  NestInterceptor,
  Optional,
  StreamableFile,
} from '@nestjs/common';
import {
  RESPONSE_PASSTHROUGH_METADATA,
  ROUTE_ARGS_METADATA,
  SSE_METADATA,
} from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { Stream } from 'node:stream';
import { Observable } from 'rxjs';
import { concatMap } from 'rxjs/operators';
import { PermissionCacheService } from '../permission-cache.service';
import {
  ENTITLEMENT_PROVIDER,
  EntitlementProvider,
} from '../../common/packages/entitlement-provider.interface';
import {
  canSeeBooking,
  hasBookingFields,
  stripBookingFields,
} from '../../products/booking-visibility.helper';

function isSseOrRawResponseHandler(handler: unknown, targetClass: unknown): boolean {
  if (!handler || typeof handler !== 'function') return false;
  if (Reflect.getMetadata(SSE_METADATA, handler)) {
    return true;
  }
  if (targetClass && handler.name) {
    const routeArgs = Reflect.getMetadata(ROUTE_ARGS_METADATA, targetClass, handler.name);
    if (
      routeArgs &&
      typeof routeArgs === 'object' &&
      Object.keys(routeArgs).some((key) => key.startsWith(`${RouteParamtypes.RESPONSE}:`)) &&
      !Reflect.getMetadata(RESPONSE_PASSTHROUGH_METADATA, handler)
    ) {
      return true;
    }
  }
  return false;
}

function isSseResponse(res: any): boolean {
  if (!res || typeof res.getHeader !== 'function') return false;
  const contentType = res.getHeader('content-type');
  return typeof contentType === 'string' && contentType.toLowerCase().includes('text/event-stream');
}

function isSkippableResponse(data: unknown, res: any): boolean {
  if (data === null || data === undefined || typeof data !== 'object') {
    return true;
  }
  if (res && (data === res || res.headersSent || isSseResponse(res))) {
    return true;
  }
  if (data instanceof Date || data instanceof RegExp) return true;
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(data)) return true;
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) return true;
  if (data instanceof StreamableFile || data instanceof Stream) return true;
  return false;
}

/**
 * Interceptor toàn cục ẩn các khoá booking thô (`booking_stock`, `approved_booking_stock`,
 * `display_booking_stock`, `display_approved_booking_stock`) ở mọi cấp response khi thiếu
 * `canSeeBooking` (gói PRODUCTION + PRODUCTION:view).
 * Quét nhanh trước: chỉ kiểm quyền và clone khi response thật sự có khoá booking.
 */
@Injectable()
export class BookingVisibilityInterceptor implements NestInterceptor {
  constructor(
    private readonly permCacheService: PermissionCacheService,
    @Optional() @Inject(ENTITLEMENT_PROVIDER) private readonly entitlements?: EntitlementProvider,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const handler = context.getHandler?.();
    const targetClass = context.getClass?.();
    if (isSseOrRawResponseHandler(handler, targetClass)) {
      return next.handle();
    }

    const http = context.switchToHttp();
    const req = http.getRequest?.();
    const res = http.getResponse?.();
    if (isSseResponse(res)) {
      return next.handle();
    }

    return next.handle().pipe(
      concatMap(async (data) => {
        if (isSkippableResponse(data, res) || !hasBookingFields(data)) {
          return data;
        }
        const allowed = await canSeeBooking(req?.user, this.entitlements, this.permCacheService);
        return allowed ? data : stripBookingFields(data);
      }),
    );
  }
}
