import { DynamicModule, Module, Provider, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HelpArticleFeedbackDaily } from './entities/help-article-feedback-daily.entity';
import { HelpController } from './help.controller';
import { HelpService } from './help.service';
import { AuthModule } from '../auth/auth.module';
import { RateLimitModule } from '../common/security/rate-limit/rate-limit.module';
import {
  HELP_CONTENT_PROVIDER,
  HelpContentProvider,
} from './help-content-provider.interface';
import {
  normalizeProviderOverride,
  ProviderOverride,
} from '../common/utils/provider-override.util';

export interface HelpModuleOptions {
  helpContentProvider?: ProviderOverride<HelpContentProvider>;
}

const DEFAULT_HELP_CONTENT_PROVIDER: Provider = {
  provide: HELP_CONTENT_PROVIDER,
  useValue: null,
};

@Module({
  imports: [
    TypeOrmModule.forFeature([HelpArticleFeedbackDaily]),
    forwardRef(() => AuthModule),
    RateLimitModule,
  ],
  controllers: [HelpController],
  providers: [HelpService, DEFAULT_HELP_CONTENT_PROVIDER],
  exports: [HelpService, HELP_CONTENT_PROVIDER],
})
export class HelpModule {
  static forRoot(options: HelpModuleOptions = {}): DynamicModule {
    const helpContentProvider: Provider = options.helpContentProvider
      ? normalizeProviderOverride(
          HELP_CONTENT_PROVIDER,
          options.helpContentProvider,
        )
      : DEFAULT_HELP_CONTENT_PROVIDER;

    return {
      module: HelpModule,
      imports: [
        TypeOrmModule.forFeature([HelpArticleFeedbackDaily]),
        forwardRef(() => AuthModule),
        RateLimitModule,
      ],
      controllers: [HelpController],
      providers: [HelpService, helpContentProvider],
      exports: [HelpService, HELP_CONTENT_PROVIDER],
    };
  }
}
