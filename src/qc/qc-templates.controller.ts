import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query, UsePipes, ValidationPipe } from '@nestjs/common';
import { Perm } from '../auth/permissions.decorator';
import { PackageKey } from '../common/packages/package.registry';
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { planReceiptSampling } from './aql/receipt-sampling';
import { QcTemplateResolver } from './qc-template-resolver.service';
import { QcTemplatesService } from './qc-templates.service';
import { CreateQcTemplateAssignmentDto, QcTemplateAssignmentQuery, ResolveQcTemplateDto, SamplingPlanPreviewQuery, SaveQcTemplateDto } from './qc.dto';

@Controller('qc/templates')
@RequiresPackage(PackageKey.PRODUCTION)
@UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
export class QcTemplatesController {
  constructor(private readonly templates: QcTemplatesService, private readonly resolver: QcTemplateResolver) {}

  @Perm('PRODUCTION', 'view')
  @Get()
  list() {
    return this.templates.list();
  }

  @Perm('PRODUCTION', 'view')
  @Get('resolve')
  resolve(@Query() query: ResolveQcTemplateDto) {
    return this.resolver.resolve({
      scope: query.scope,
      materialId: query.material_id,
      productId: query.product_id,
      supplierId: query.supplier_id,
    });
  }

  @Perm('PRODUCTION', 'view')
  @Get('plan-preview')
  planPreview(@Query() query: SamplingPlanPreviewQuery) {
    return planReceiptSampling(query);
  }

  @Perm('PRODUCTION', 'view')
  @Get(':id')
  detail(@Param('id', ParseIntPipe) id: number) {
    return this.templates.detail(id);
  }

  @Perm('PRODUCTION', 'update')
  @Post()
  create(@Body() data: SaveQcTemplateDto) {
    return this.templates.create(data);
  }

  @Perm('PRODUCTION', 'update')
  @Put(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() data: SaveQcTemplateDto) {
    return this.templates.update(id, data);
  }

  @Perm('PRODUCTION', 'update')
  @Delete(':id')
  deactivate(@Param('id', ParseIntPipe) id: number) {
    return this.templates.deactivate(id);
  }
}

@Controller('qc/template-assignments')
@RequiresPackage(PackageKey.PRODUCTION)
@UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
export class QcTemplateAssignmentsController {
  constructor(private readonly templates: QcTemplatesService) {}

  @Perm('PRODUCTION', 'view')
  @Get()
  list(@Query() query: QcTemplateAssignmentQuery) {
    return this.templates.listAssignments(query);
  }

  @Perm('PRODUCTION', 'update')
  @Post()
  create(@Body() data: CreateQcTemplateAssignmentDto) {
    return this.templates.createAssignment(data);
  }

  @Perm('PRODUCTION', 'update')
  @Delete(':id')
  delete(@Param('id', ParseIntPipe) id: number) {
    return this.templates.deleteAssignment(id);
  }
}
