import { Body, Controller, Get, Patch, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { AuthOnly, Perm } from '../auth/permissions.decorator';
import { CorePackage } from '../common/packages/requires-package.decorator';
import { PrintDocType } from '../common/print-template/schema';
import { PrintTemplatesService } from './print-templates.service';

@Controller('print-templates')
@CorePackage()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class PrintTemplatesController {
  constructor(private readonly service: PrintTemplatesService) {}

  @Get()
  @AuthOnly()
  list(@Query('doc_type') type: PrintDocType) {
    return this.service.list(type);
  }

  @Get('default')
  @AuthOnly()
  getDefault(@Query('doc_type') type: PrintDocType) {
    return this.service.getDefault(type);
  }

  @Patch('default')
  @Perm('SYSTEM', 'update')
  setDefault(@Body('doc_type') type: PrintDocType, @Body('template_id') id: string) {
    return this.service.setDefault(type, id);
  }
}
