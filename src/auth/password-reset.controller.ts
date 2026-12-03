import { Body, Controller, Get, Header, HttpCode, Post, Req } from '@nestjs/common';
import { CorePackage } from '../common/packages/requires-package.decorator';
import { PasswordResetService } from './password-reset.service';
import { Public } from './public.decorator';

@Controller('auth')
@CorePackage()
export class PasswordResetController {
  constructor(private readonly passwordReset: PasswordResetService) {}

  @Public()
  @Get('password-reset-availability')
  @Header('Cache-Control', 'no-store')
  availability() {
    return this.passwordReset.availability();
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(200)
  forgot(@Body('email') email: unknown, @Req() req: unknown) {
    return this.passwordReset.requestReset(email, req);
  }

  @Public()
  @Post('reset-password')
  @HttpCode(200)
  reset(@Body('token') token: unknown, @Body('password') password: unknown, @Req() req: unknown) {
    return this.passwordReset.reset(token, password, req);
  }
}
