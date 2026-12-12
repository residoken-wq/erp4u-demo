import type { INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';

export function stopBackgroundJobs(app: INestApplication): void {
  const scheduler = app.get(SchedulerRegistry);

  for (const job of scheduler.getCronJobs().values()) {
    job.stop();
  }
  for (const name of scheduler.getIntervals()) {
    scheduler.deleteInterval(name);
  }
  for (const name of scheduler.getTimeouts()) {
    scheduler.deleteTimeout(name);
  }
}
