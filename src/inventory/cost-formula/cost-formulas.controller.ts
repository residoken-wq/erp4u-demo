import {
  Body,
  CanActivate,
  ExecutionContext,
  Get,
  Injectable,
  Param,
  ParseIntPipe,
  Patch,
  PayloadTooLargeException,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
  UsePipes,
  ValidationPipe,
  Controller,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import {
  AnyPerm,
  Perm,
  RequireAnyPermission,
  RequirePermission,
} from '../../auth/permissions.decorator';
import { PermissionsGuard } from '../../auth/permissions.guard';
import { PackageKey } from '../../common/packages/package.registry';
import { RequiresPackage } from '../../common/packages/requires-package.decorator';
import { CostFormulaScope } from './cost-formula.types';
import { CostFormulasService } from './cost-formulas.service';
import {
  ActivateCostFormulaDto,
  COST_FORMULA_BODY_MAX_BYTES,
  CreateCostFormulaDraftDto,
  CreateDraftVersionDto,
  ListCostFormulasQueryDto,
  PreviewCostFormulaDto,
  UpdateCostFormulaDraftDto,
} from './dto/cost-formula.dto';

@Injectable()
export class CostFormulaBodyLimitGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const contentLengthHeader = req?.headers?.['content-length'];
    if (contentLengthHeader !== undefined) {
      const contentLength = Number(contentLengthHeader);
      if (
        Number.isFinite(contentLength) &&
        contentLength > COST_FORMULA_BODY_MAX_BYTES
      ) {
        throw new PayloadTooLargeException(
          `Kích thước body vượt quá giới hạn ${COST_FORMULA_BODY_MAX_BYTES} bytes.`,
        );
      }
    }
    if (req?.body !== undefined && req.body !== null) {
      const serialized = JSON.stringify(req.body);
      if (Buffer.byteLength(serialized, 'utf8') > COST_FORMULA_BODY_MAX_BYTES) {
        throw new PayloadTooLargeException(
          `Kích thước body vượt quá giới hạn ${COST_FORMULA_BODY_MAX_BYTES} bytes.`,
        );
      }
    }
    return true;
  }
}

@Controller('settings/cost-formulas')
@RequiresPackage(PackageKey.INVENTORY)
@UseGuards(JwtAuthGuard, PermissionsGuard, CostFormulaBodyLimitGuard)
@UsePipes(
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  }),
)
export class CostFormulasController {
  constructor(private readonly costFormulasService: CostFormulasService) {}

  @Perm('COST_FORMULA', 'view')
  @RequirePermission('COST_FORMULA', 'can_view')
  @Get('templates')
  getTemplates(@Query('scope') scope?: CostFormulaScope) {
    return this.costFormulasService.getTemplates(scope);
  }

  @AnyPerm(
    ['COST_FORMULA', 'view'],
    ['COST_FORMULA', 'create'],
    ['COST_FORMULA', 'update'],
  )
  @RequireAnyPermission(
    ['COST_FORMULA', 'can_view'],
    ['COST_FORMULA', 'can_create'],
    ['COST_FORMULA', 'can_update'],
  )
  @Post('preview')
  preview(@Body() dto: PreviewCostFormulaDto) {
    return this.costFormulasService.preview(dto);
  }

  @Perm('COST_FORMULA', 'view')
  @RequirePermission('COST_FORMULA', 'can_view')
  @Get()
  list(@Query() query: ListCostFormulasQueryDto) {
    return this.costFormulasService.list(query);
  }

  @Perm('COST_FORMULA', 'view')
  @RequirePermission('COST_FORMULA', 'can_view')
  @Get(':id/history')
  getHistory(@Param('id', ParseIntPipe) id: number) {
    return this.costFormulasService.getHistory(id);
  }

  @Perm('COST_FORMULA', 'view')
  @RequirePermission('COST_FORMULA', 'can_view')
  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.costFormulasService.findOne(id);
  }

  @Perm('COST_FORMULA', 'create')
  @RequirePermission('COST_FORMULA', 'can_create')
  @Post()
  createDraft(@Body() dto: CreateCostFormulaDraftDto, @Req() req: any) {
    const actor = req?.user?.username || req?.user?.full_name || null;
    return this.costFormulasService.createDraft(dto, actor);
  }

  @AnyPerm(['COST_FORMULA', 'create'], ['COST_FORMULA', 'update'])
  @RequireAnyPermission(
    ['COST_FORMULA', 'can_create'],
    ['COST_FORMULA', 'can_update'],
  )
  @Post(':id/drafts')
  createDraftVersion(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateDraftVersionDto,
    @Req() req: any,
  ) {
    const actor = req?.user?.username || req?.user?.full_name || null;
    return this.costFormulasService.createDraftVersion(id, dto, actor);
  }

  @Perm('COST_FORMULA', 'update')
  @RequirePermission('COST_FORMULA', 'can_update')
  @Patch(':id')
  updateDraftPatch(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateCostFormulaDraftDto,
  ) {
    return this.costFormulasService.updateDraft(id, dto);
  }

  @Perm('COST_FORMULA', 'update')
  @RequirePermission('COST_FORMULA', 'can_update')
  @Put(':id')
  updateDraftPut(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateCostFormulaDraftDto,
  ) {
    return this.costFormulasService.updateDraft(id, dto);
  }

  @Perm('COST_FORMULA', 'update')
  @RequirePermission('COST_FORMULA', 'can_update')
  @Patch(':id/versions/:versionId')
  updateDraftVersion(
    @Param('id', ParseIntPipe) id: number,
    @Param('versionId', ParseIntPipe) versionId: number,
    @Body() dto: UpdateCostFormulaDraftDto,
  ) {
    return this.costFormulasService.updateDraft(id, dto, versionId);
  }

  @Perm('COST_FORMULA', 'update')
  @RequirePermission('COST_FORMULA', 'can_update')
  @Post(':id/activate')
  activate(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ActivateCostFormulaDto,
  ) {
    return this.costFormulasService.activate(id, dto);
  }
}
