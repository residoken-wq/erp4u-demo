import {
  applyDecorators,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { SalesOwnerScopeService } from './sales-owner-scope.service';

const scopeTargets = Symbol();

const resources = {
  customer: { table: 'customers' },
  order: { table: 'sales_orders' },
  comment: { table: 'sales_comments', orderKey: 'order_id' },
  delivery: { table: 'sales_deliveries', orderKey: 'order_id' },
  return: { table: 'sales_returns', orderKey: 'sales_order_id' },
} as const;

interface ScopeTarget {
  resource: keyof typeof resources;
  param: string;
  lookup?: 'code' | 'idOrCode';
  reassign?: boolean;
}

@Injectable()
export class SalesOwnerScopeGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly scope: SalesOwnerScopeService,
    @InjectDataSource() private readonly data: DataSource,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = this.reflector.get<ScopeTarget[]>(scopeTargets, context.getHandler());
    const request = context.switchToHttp().getRequest();
    const predicate = await this.scope.predicate(request.user, 'owner');
    if (!predicate) return true;

    for (const { resource, param, lookup, reassign } of targets) {
      const value = request.params[param];
      const byCode = lookup === 'code' || (lookup === 'idOrCode' && Number.isNaN(Number(value)));
      const id = Number(value);
      const invalidId = !Number.isInteger(id) || id <= 0 || id > 2147483647 ||
        (lookup !== 'idOrCode' && !/^\d+$/.test(value));
      if (typeof value !== 'string' || (!byCode && invalidId)) {
        throw new NotFoundException();
      }

      const target = resources[resource];
      const query = this.data.createQueryBuilder().select('owner.assigned_to_id', 'assigned_to_id');
      if ('orderKey' in target) {
        query.from(target.table, 'child')
          .innerJoin('sales_orders', 'owner', `owner.id = child.${target.orderKey}`)
          .where('child.id = :value', { value: id });
      } else {
        query.from(target.table, 'owner')
          .where(byCode ? 'owner.order_code = :value' : 'owner.id = :value', {
            value: byCode ? value : id,
          });
      }

      const record = await query.andWhere(predicate.sql, predicate.parameters).getRawOne();
      if (!record) throw new NotFoundException();
      const requestedOwner = request.body?.assigned_to_id;
      if (reassign && requestedOwner !== undefined &&
          (requestedOwner === null || Number(requestedOwner) !== record.assigned_to_id)) {
        throw new ForbiddenException();
      }
    }
    return true;
  }
}

export const RequireSalesOwnerScope = (...targets: ScopeTarget[]) =>
  applyDecorators(SetMetadata(scopeTargets, targets), UseGuards(SalesOwnerScopeGuard));
