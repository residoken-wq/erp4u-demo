import { Column, Entity, PrimaryColumn } from 'typeorm';
import type { CustomerOpeningBalance } from './customer-opening-balance.entity';
import type { OpeningAction, OpeningOperation } from './customer-opening-balances.service';

@Entity('customer_opening_requests')
export class CustomerOpeningRequest {
  @PrimaryColumn({ type: 'int', primaryKeyConstraintName: 'PK_customer_opening_requests' })
  customer_id: number;

  @PrimaryColumn({ type: 'varchar', length: 100, primaryKeyConstraintName: 'PK_customer_opening_requests' })
  request_key: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  fingerprint: string | null;

  @Column({ type: 'varchar', length: 10 })
  action: OpeningAction;

  @Column({ type: 'varchar', length: 6, nullable: true })
  operation: OpeningOperation | null;

  @Column({ type: 'jsonb' })
  result: CustomerOpeningBalance;
}
