import { CostVisible, DEFAULT_COST_KEYS } from '../auth/cost-visibility';
import { AuthOnly } from '../auth/permissions.decorator';
import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TasksService } from './tasks.service';
import { CorePackage } from '../common/packages/requires-package.decorator';

@Controller('tasks')
@CorePackage()
@CostVisible({
  modules: ['PROJECTS', 'FINANCE'],
  // The service also permits writes by PROJECTS:update. Redact these on responses only.
  keys: DEFAULT_COST_KEYS.filter(key => !['estimated_cost', 'actual_cost'].includes(key)),
  redactCostFields(record) {
    delete record.estimated_cost;
    delete record.actual_cost;
    delete record.cost_note;
    delete record.budget;
  },
})
@UseGuards(JwtAuthGuard)
export class TasksController {
  constructor(private readonly s: TasksService) {}

  @AuthOnly()
  @Get()
  findAll(
    @Req() req: any,
    @Query('assignee_id') assigneeId?: string,
    @Query('status_not') statusNot?: string,
    @Query('limit') limit?: string,
    @Query('project_id') projectId?: string,
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('mine') mine?: string,
  ) {
    return this.s.findAll(
      {
        assignee_id: assigneeId ? parseInt(assigneeId, 10) : undefined,
        status_not: statusNot,
        project_id: projectId ? Number(projectId) : undefined,
        status, q, mine,
        limit: limit ? parseInt(limit, 10) : undefined,
      },
      req.user,
    );
  }

  @AuthOnly()
  @Get('timers/running')
  getRunningTimers(@Req() req: any) {
    return this.s.getRunningTimers(req.user);
  }

  @AuthOnly()
  @Get('my-running-timer')
  getMyRunningTimer(@Req() req: any) {
    return this.s.getMyRunningTimer(req.user);
  }

  @AuthOnly()
  @Post()
  create(@Body() b: any, @Req() req: any) {
    return this.s.create(b, req.user);
  }

  @AuthOnly()
  @Put(':id')
  update(@Param('id') id: number, @Body() b: any, @Req() req: any) {
    return this.s.update(+id, b, req.user);
  }

  @AuthOnly()
  @Delete(':id')
  remove(@Param('id') id: number, @Req() req: any) {
    return this.s.remove(+id, req.user);
  }

  @AuthOnly()
  @Post(':id/start-timer')
  startTimer(@Param('id') id: number, @Req() req: any) {
    return this.s.startTimer(+id, req.user);
  }

  @AuthOnly()
  @Post(':id/stop-timer')
  stopTimer(@Param('id') id: number, @Body() body: any, @Req() req: any) {
    return this.s.stopTimer(+id, req.user, body?.description);
  }

  @AuthOnly()
  @Get(':id/logs')
  getLogs(@Param('id') id: number, @Req() req: any) {
    return this.s.getTaskLogs(+id, req.user);
  }
}