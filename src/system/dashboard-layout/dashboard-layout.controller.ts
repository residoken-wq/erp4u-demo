import { Controller, Get, Req } from '@nestjs/common';
import { AuthOnly } from '../../auth/permissions.decorator';
import { CorePackage } from '../../common/packages/requires-package.decorator';
import { DashboardLayoutService } from './dashboard-layout.service';

@Controller('system/dashboard-layouts')
@CorePackage()
export class DashboardLayoutController {
  constructor(private readonly service: DashboardLayoutService) {}

  @AuthOnly()
  @Get('me')
  getMine(@Req() req: any) {
    return this.service.getMine(req?.user);
  }
}
