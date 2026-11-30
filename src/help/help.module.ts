import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HelpArticleFeedbackDaily } from './entities/help-article-feedback-daily.entity';
import { HelpController } from './help.controller';
import { HelpService } from './help.service';
import { AuthModule } from '../auth/auth.module';
import { RateLimitModule } from '../common/security/rate-limit/rate-limit.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([HelpArticleFeedbackDaily]),
    forwardRef(() => AuthModule),
    RateLimitModule,
  ],
  controllers: [HelpController],
  providers: [HelpService],
  exports: [HelpService],
})
export class HelpModule {}
