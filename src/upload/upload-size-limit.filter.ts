import { ArgumentsHost, Catch, ExceptionFilter, PayloadTooLargeException } from '@nestjs/common';
import { Response } from 'express';

@Catch(PayloadTooLargeException)
export class UploadSizeLimitFilter implements ExceptionFilter<PayloadTooLargeException> {
  catch(exception: PayloadTooLargeException, host: ArgumentsHost) {
    const statusCode = exception.getStatus();
    host.switchToHttp().getResponse<Response>().status(statusCode).json({
      statusCode,
      message: 'Tệp tải lên vượt quá kích thước tối đa cho phép.',
      error: 'Payload Too Large',
    });
  }
}
