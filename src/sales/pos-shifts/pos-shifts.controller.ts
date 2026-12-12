import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { Perm, RequirePermission } from '../../auth/permissions.decorator';
import { PermissionsGuard } from '../../auth/permissions.guard';
import { PackageKey } from '../../common/packages/package.registry';
import { RequiresPackage } from '../../common/packages/requires-package.decorator';
import {
  AddPosShiftCashMovementDto,
  ClosePosShiftDto,
  ListPosShiftsQueryDto,
  OpenPosShiftDto,
} from './dto/pos-shift.dto';
import { PosShiftsService } from './pos-shifts.service';

@Controller('sales/pos/shifts')
@RequiresPackage(PackageKey.SALES)
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class PosShiftsController {
  constructor(private readonly posShiftsService: PosShiftsService) {}

  @Perm('POS_SHIFT', 'view')
  @RequirePermission('POS_SHIFT', 'can_view')
  @Get('current')
  getCurrentShift(@Req() req: any) {
    return this.posShiftsService.getCurrentShift(req.user);
  }

  @Perm('POS_SHIFT', 'create')
  @RequirePermission('POS_SHIFT', 'can_create')
  @Post('open')
  openShift(@Body() dto: OpenPosShiftDto, @Req() req: any) {
    return this.posShiftsService.openShift(dto, req.user);
  }

  @Perm('POS_SHIFT', 'view')
  @RequirePermission('POS_SHIFT', 'can_view')
  @Get()
  listShifts(@Query() query: ListPosShiftsQueryDto, @Req() req: any) {
    return this.posShiftsService.listShifts(query, req.user);
  }

  @Perm('POS_SHIFT', 'view')
  @RequirePermission('POS_SHIFT', 'can_view')
  @Get(':id/summary')
  getSummary(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.posShiftsService.getSummary(id, req.user);
  }

  @Perm('POS_SHIFT', 'create')
  @RequirePermission('POS_SHIFT', 'can_create')
  @Post(':id/cash-movements')
  addCashMovement(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AddPosShiftCashMovementDto,
    @Req() req: any,
  ) {
    return this.posShiftsService.addCashMovement(id, dto, req.user);
  }

  @Perm('POS_SHIFT', 'update')
  @RequirePermission('POS_SHIFT', 'can_update')
  @Post(':id/close')
  closeShift(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ClosePosShiftDto,
    @Req() req: any,
  ) {
    return this.posShiftsService.closeShift(id, dto, req.user);
  }
}
