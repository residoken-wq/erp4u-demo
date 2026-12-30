import { Global, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { DeadlockExceptionFilter } from './deadlock.filter';
import { DemoModeService } from './services/demo-mode.service';

@Global()
@Module({
  providers: [DemoModeService, { provide: APP_FILTER, useClass: DeadlockExceptionFilter }],
  exports: [DemoModeService],
})
export class CommonModule {}
