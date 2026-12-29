import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { APP_GUARD } from '@nestjs/core';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { RbacController } from './rbac.controller';
import { UsersModule } from '../users/users.module';
import { PassportModule } from '@nestjs/passport';
import { JwtModule } from '@nestjs/jwt';
import { JwtStrategy } from './jwt.strategy';
import { PermissionsGuard } from './permissions.guard';
import { RbacGuard } from './rbac.guard';
import { RbacModeService } from './rbac-mode.service';
import { RbacAccessLogService } from './rbac-access-log.service';
import { PermissionCacheService } from './permission-cache.service';
import { RbacSeedService } from './rbac-seed.service';
import { DefaultGroupsSeedService } from './default-groups-seed.service';
import { GroupPermission } from '../users/entities/group-permission.entity';
import { User } from '../users/entities/user.entity';
import { UserGroup } from '../users/entities/user-group.entity';
import { SystemConfig } from '../system/system-config.entity';
import { RbacAccessLog } from './entities/rbac-access-log.entity';
import { ActivityLog } from '../system/entities/activity-log.entity';
import { getJwtSecret } from '../common/security/secrets';
import { getAuthSessionTtlSeconds } from '../common/security/session-ttl.util';
import { CostVisibilityInterceptor } from './cost-visibility';
import { BookingVisibilityInterceptor } from './booking-visibility';
import { PasswordResetController } from './password-reset.controller';
import { PasswordResetService } from './password-reset.service';
import { EmailService } from '../common/services/email.service';
import { DemoModeService } from '../common/services/demo-mode.service';

@Module({
  imports: [
    forwardRef(() => UsersModule),
    PassportModule,
    JwtModule.registerAsync({
      useFactory: () => ({
        secret: getJwtSecret(),
        signOptions: { expiresIn: getAuthSessionTtlSeconds() }, // Đọc AUTH_SESSION_TTL, mặc định 1 ngày
      }),
    }),
    TypeOrmModule.forFeature([
      GroupPermission,
      User,
      UserGroup,
      SystemConfig,
      RbacAccessLog,
      ActivityLog,
    ]),
  ],
  providers: [
    AuthService,
    PasswordResetService,
    EmailService,
    DemoModeService,
    JwtStrategy,
    PermissionsGuard,
    RbacModeService,
    PermissionCacheService,
    RbacAccessLogService,
    RbacSeedService,
    DefaultGroupsSeedService,
    CostVisibilityInterceptor,
    BookingVisibilityInterceptor,
    {
      provide: APP_GUARD,
      useClass: RbacGuard,
    },
  ],
  controllers: [AuthController, PasswordResetController, RbacController],
  exports: [
    AuthService,
    JwtStrategy,
    PassportModule,
    JwtModule,
    PermissionsGuard,
    RbacModeService,
    PermissionCacheService,
    RbacAccessLogService,
    RbacSeedService,
    DefaultGroupsSeedService,
    CostVisibilityInterceptor,
    BookingVisibilityInterceptor,
    TypeOrmModule,
  ],
})
export class AuthModule {}
