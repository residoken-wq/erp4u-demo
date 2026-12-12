import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IS_PUBLIC_KEY } from './public.decorator';
import { ApiKeyGuard } from './api-key.guard';
import { RBAC_KEY, RbacRule, PERMISSION_KEY } from './permissions.decorator';
import { PermAction } from './permission-catalog';
import { RbacModeService, RbacMode } from './rbac-mode.service';
import { RbacAccessLogService } from './rbac-access-log.service';
import { PermissionCacheService } from './permission-cache.service';
import { JwtStrategy } from './jwt.strategy';

@Injectable()
export class RbacGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly rbacModeService: RbacModeService,
    private readonly accessLog: RbacAccessLogService,
    private readonly permCacheService: PermissionCacheService,
    private readonly jwtStrategy: JwtStrategy,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    let mode: RbacMode = 'SHADOW';
    let isAuthenticated = false;
    try {
      // 1. Check Public
      const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
        context.getHandler(),
        context.getClass(),
      ]);
      if (isPublic) {
        return true;
      }

      // 2. Check ApiKeyGuard
      const guards = [
        ...(this.reflector.get<any[]>('__guards__', context.getHandler()) || []),
        ...(this.reflector.get<any[]>('__guards__', context.getClass()) || []),
      ];
      const hasApiKeyGuard = guards.some(
        (g) => g === ApiKeyGuard || g?.name === 'ApiKeyGuard' || (typeof g === 'function' && g.name === 'ApiKeyGuard'),
      );
      if (hasApiKeyGuard) {
        return true;
      }

      // 3. Read rules (new or legacy)
      let rule = this.reflector.getAllAndOverride<RbacRule>(RBAC_KEY, [
        context.getHandler(),
        context.getClass(),
      ]);
      const legacy = this.reflector.getAllAndOverride<{ moduleCode: string; action: string }>(
        PERMISSION_KEY,
        [context.getHandler(), context.getClass()],
      );

      if (!rule && legacy) {
        const action = legacy.action.replace('can_', '') as PermAction;
        rule = {
          tier: 'PERM',
          any: [{ module: legacy.moduleCode, action }],
        };
      }

      const classified = !!rule;
      if (!rule) {
        rule = { tier: 'AUTH' };
      }

      // 4. Verify token
      const req = context.switchToHttp().getRequest();
      const user = await this.verifyBearer(req);
      isAuthenticated = !!user;
      if (user && !req.user) {
        req.user = user;
      }

      mode = await this.rbacModeService.get();

      // 5. Decision
      let decision: 'ALLOW' | 'DENY_NO_AUTH' | 'DENY_NO_PERM' | 'ALLOW_SELF' = 'ALLOW';
      let failedModule = '';
      let failedAction = '';

      if (!user) {
        decision = 'DENY_NO_AUTH';
      } else if (rule.tier === 'PERM') {
        const hasPerm = await this.permCacheService.hasAny(user.groupId, rule.any);
        if (!hasPerm) {
          decision = 'DENY_NO_PERM';
          if (rule.any && rule.any.length > 0) {
            failedModule = rule.any[0].module;
            failedAction = rule.any[0].action;
          }
        }
      } else if (rule.tier === 'AUTH' && rule.selfOr) {
        const hasPerm = await this.permCacheService.hasAny(user.groupId, [rule.selfOr]);
        if (!hasPerm) {
          decision = 'ALLOW_SELF';
          req.rbacSelfOnly = true;
        } else {
          req.rbacSelfOnly = false;
        }
      }

      // 6. Record log if not ALLOW or unclassified
      let logDecision: string | null = null;
      if (decision === 'ALLOW_SELF') {
        logDecision = 'ALLOW_SELF';
      } else if (decision !== 'ALLOW') {
        logDecision = decision;
      } else if (!classified) {
        logDecision = 'UNCLASSIFIED';
      }

      if (logDecision) {
        let requiredStr: string | null = null;
        if (rule.tier === 'PERM') {
          requiredStr = rule.any.map((r) => `${r.module}:${r.action}`).join(' | ');
        } else if (rule.selfOr) {
          requiredStr = `selfOr(${rule.selfOr.module}:${rule.selfOr.action})`;
        } else {
          requiredStr = 'AUTH';
        }

        const route = this.getRoutePattern(req);
        const userAgent = req.headers['user-agent'] || null;
        const ip = req.ip || req.connection?.remoteAddress || null;

        this.accessLog
          .record({
            mode,
            decision: logDecision,
            method: req.method,
            route,
            required: requiredStr,
            user_id: user?.id || null,
            username: user?.username || null,
            group_id: user?.groupId || null,
            ip,
            user_agent: userAgent,
          })
          .catch(() => {});
      }

      // 7. Require authentication in both modes. SHADOW logs missing permissions.
      if (decision === 'DENY_NO_AUTH') {
        throw new UnauthorizedException('Yêu cầu xác thực tài khoản');
      }
      if (mode === 'ENFORCE' && decision === 'DENY_NO_PERM') {
        throw new ForbiddenException(
          `Bạn không có quyền "${failedAction}" trong module "${failedModule}".`,
        );
      }

      return true;
    } catch (err) {
      if (err instanceof UnauthorizedException || err instanceof ForbiddenException || err instanceof ServiceUnavailableException) {
        throw err;
      }
      if (mode === 'SHADOW') {
        if (!isAuthenticated) {
          console.error('[RbacGuard] Internal error in SHADOW mode (authentication required):', err);
          throw new UnauthorizedException('Yêu cầu xác thực tài khoản');
        }
        console.error('[RbacGuard] Internal error in SHADOW mode (allowing):', err);
        return true;
      }
      // Fail closed in ENFORCE mode
      console.error('[RbacGuard] Internal error in ENFORCE mode (fail closed):', err);
      throw new ForbiddenException(
        'Lỗi phân quyền hệ thống. Truy cập bị chặn để đảm bảo an toàn.',
      );
    }
  }

  private async verifyBearer(req: any) {
    const authHeader = req.headers['authorization'] || req.headers['Authorization'];
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7).trim();
    if (!token) return null;

    let payload: any;
    try {
      payload = this.jwtService.verify(token);
    } catch {
      return null;
    }

    try {
      const user = await this.jwtStrategy.validate(payload);
      return { ...user, group_id: user.groupId };
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      throw new ServiceUnavailableException('Không thể xác thực tài khoản');
    }
  }

  private getRoutePattern(req: any): string {
    const baseUrl = req.baseUrl || '';
    const routePath = req.route?.path || '';
    let full = baseUrl + routePath;
    if (!full) {
      full = req.originalUrl?.split('?')[0] || req.url || '';
    }
    full = full.replace(/\/+/g, '/');
    if (full.length > 1 && full.endsWith('/')) {
      full = full.slice(0, -1);
    }
    return full;
  }
}
