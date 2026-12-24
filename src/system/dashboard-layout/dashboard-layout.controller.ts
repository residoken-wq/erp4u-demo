import { Controller, Get, Param, ParseIntPipe, Req } from '@nestjs/common';
import { AuthOnly, Perm } from '../../auth/permissions.decorator';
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

  @Perm('SYSTEM', 'update')
  @Get('role/:roleId')
  getForRole(@Param('roleId', ParseIntPipe) roleId: number) {
    return this.service.getForRole(roleId);
  }
}
