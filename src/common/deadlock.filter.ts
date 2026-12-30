import { ArgumentsHost, Catch, HttpStatus } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { Response } from 'express';
import { QueryFailedError } from 'typeorm';

export const DEADLOCK_MESSAGE =
  'Có người khác vừa thao tác trên cùng chứng từ. Dữ liệu chưa bị thay đổi, vui lòng thử lại.';

/** Postgres 40P01: hai giao dịch chờ khoá của nhau, DB đã hoàn tác toàn bộ giao dịch này. */
export function isDeadlockError(error: any): boolean {
  return error instanceof QueryFailedError
    && ((error as any).code ?? (error as any).driverError?.code) === '40P01';
}

/** Đổi lỗi khoá chéo từ 500 thành 409 kèm lời nhắc thử lại; lỗi truy vấn khác giữ cách xử lý mặc định. */
@Catch(QueryFailedError)
export class DeadlockExceptionFilter extends BaseExceptionFilter {
  catch(exception: QueryFailedError, host: ArgumentsHost) {
    if (host.getType() !== 'http' || !isDeadlockError(exception)) {
      super.catch(exception, host);
      return;
    }
    host.switchToHttp().getResponse<Response>().status(HttpStatus.CONFLICT).json({
      statusCode: HttpStatus.CONFLICT,
      code: 'CONCURRENT_UPDATE',
      message: DEADLOCK_MESSAGE,
    });
  }
}
