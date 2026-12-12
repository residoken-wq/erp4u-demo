import { DataSource } from 'typeorm';
import { ENTITIES } from '../entities';
import { CreatePosShiftsAndMovements1795318700000 } from '../migrations/1795318700000-CreatePosShiftsAndMovements';
import { AddPosShiftIdToSalesOrdersAndTransactions1795318710000 } from '../migrations/1795318710000-AddPosShiftIdToSalesOrdersAndTransactions';
import { POS_SHIFT_LOCK_NAMESPACE } from '../../common/advisory-lock-keys';

describe('POS Shift Entities & Migrations (1795318700000 & 1795318710000)', () => {
  it('registers PosShift, PosShiftCashMovement and pos_shift_id metadata without tenant_id', async () => {
    expect(POS_SHIFT_LOCK_NAMESPACE).toBe(5);

    const ds = new DataSource({
      type: 'postgres',
      entities: ENTITIES,
    });
    await (ds as any).buildMetadatas();

    const posShiftsMeta = ds.getMetadata('pos_shifts');
    expect(posShiftsMeta.columns.some((c) => c.databaseName === 'tenant_id')).toBe(false);
    expect(posShiftsMeta.columns.map((c) => c.databaseName)).toEqual(
      expect.arrayContaining([
        'id',
        'shift_code',
        'register_code',
        'cashier_id',
        'cash_account_id',
        'business_date',
        'status',
        'opening_cash',
        'cash_in_total',
        'cash_out_total',
        'expected_cash',
        'actual_cash',
        'difference_amount',
        'denominations',
        'opening_note',
        'closing_note',
        'opened_at',
        'closed_at',
        'closed_by_id',
        'close_request_key',
        'difference_transaction_id',
        'created_at',
        'updated_at',
      ]),
    );
    expect(
      posShiftsMeta.indices.filter((i) => i.isUnique && i.where).map((i) => i.name),
    ).toEqual(
      expect.arrayContaining([
        'UQ_pos_shifts_open_cashier',
        'UQ_pos_shifts_open_register',
        'UQ_pos_shifts_close_request_key',
      ]),
    );

    const movementsMeta = ds.getMetadata('pos_shift_cash_movements');
    expect(movementsMeta.columns.some((c) => c.databaseName === 'tenant_id')).toBe(false);
    expect(movementsMeta.columns.map((c) => c.databaseName)).toEqual(
      expect.arrayContaining([
        'id',
        'pos_shift_id',
        'type',
        'amount',
        'reason',
        'created_by_id',
        'request_key',
        'transaction_id',
        'created_at',
      ]),
    );
    expect(
      movementsMeta.indices.filter((i) => i.isUnique && i.where).map((i) => i.name),
    ).toContain('UQ_pos_shift_movements_request_key');

    const salesOrdersMeta = ds.getMetadata('sales_orders');
    const soShiftCol = salesOrdersMeta.columns.find((c) => c.databaseName === 'pos_shift_id');
    expect(soShiftCol).toBeDefined();
    expect(soShiftCol?.isNullable).toBe(true);
    expect(salesOrdersMeta.foreignKeys.find((fk) => fk.name === 'FK_sales_orders_pos_shift')?.onDelete).toBe('RESTRICT');

    const transactionsMeta = ds.getMetadata('transactions');
    const txShiftCol = transactionsMeta.columns.find((c) => c.databaseName === 'pos_shift_id');
    expect(txShiftCol).toBeDefined();
    expect(txShiftCol?.isNullable).toBe(true);
    expect(transactionsMeta.foreignKeys.find((fk) => fk.name === 'FK_transactions_pos_shift')?.onDelete).toBe('SET NULL');
  });

  it('creates pos_shifts and pos_shift_cash_movements with partial unique indexes and CHECK constraints, and reverts cleanly', async () => {
    const migration = new CreatePosShiftsAndMovements1795318700000();
    const upQueries: string[] = [];
    const downQueries: string[] = [];

    await migration.up({
      query: async (sql: string) => {
        upQueries.push(sql.trim());
        return [];
      },
    } as any);

    const createShiftsSql = upQueries.find((q) => q.includes('CREATE TABLE IF NOT EXISTS "pos_shifts"'));
    expect(createShiftsSql).toBeDefined();
    expect(createShiftsSql).toContain('CONSTRAINT "UQ_pos_shifts_shift_code" UNIQUE ("shift_code")');
    expect(createShiftsSql).toContain(`CONSTRAINT "CHK_pos_shifts_status" CHECK ("status" IN ('OPEN', 'CLOSED'))`);
    expect(createShiftsSql).toContain(`CONSTRAINT "CHK_pos_shifts_opening_cash" CHECK ("opening_cash" >= 0)`);
    expect(createShiftsSql).toContain(`CONSTRAINT "CHK_pos_shifts_actual_cash" CHECK ("actual_cash" IS NULL OR "actual_cash" >= 0)`);
    expect(createShiftsSql).toContain(`FOREIGN KEY ("cashier_id") REFERENCES "users"("id") ON DELETE RESTRICT`);
    expect(createShiftsSql).toContain(`FOREIGN KEY ("cash_account_id") REFERENCES "cash_accounts"("id") ON DELETE RESTRICT`);

    expect(upQueries).toContainEqual(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_pos_shifts_open_cashier" ON "pos_shifts" ("cashier_id") WHERE "status" = 'OPEN'`,
    );
    expect(upQueries).toContainEqual(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_pos_shifts_open_register" ON "pos_shifts" ("register_code") WHERE "status" = 'OPEN'`,
    );
    expect(upQueries).toContainEqual(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_pos_shifts_close_request_key" ON "pos_shifts" ("close_request_key") WHERE "close_request_key" IS NOT NULL`,
    );
    expect(upQueries).toContainEqual(
      `CREATE INDEX IF NOT EXISTS "IDX_pos_shifts_business_date" ON "pos_shifts" ("business_date", "status")`,
    );
    expect(upQueries).toContainEqual(
      `CREATE INDEX IF NOT EXISTS "IDX_pos_shifts_cashier_id" ON "pos_shifts" ("cashier_id", "opened_at")`,
    );

    const createMovementsSql = upQueries.find((q) => q.includes('CREATE TABLE IF NOT EXISTS "pos_shift_cash_movements"'));
    expect(createMovementsSql).toBeDefined();
    expect(createMovementsSql).toContain(`CONSTRAINT "CHK_pos_shift_movements_type" CHECK ("type" IN ('CASH_IN', 'CASH_OUT'))`);
    expect(createMovementsSql).toContain(`CONSTRAINT "CHK_pos_shift_movements_amount" CHECK ("amount" > 0)`);
    expect(createMovementsSql).toContain(`FOREIGN KEY ("pos_shift_id") REFERENCES "pos_shifts"("id") ON DELETE CASCADE`);

    expect(upQueries).toContainEqual(
      `CREATE INDEX IF NOT EXISTS "IDX_pos_shift_movements_shift_id" ON "pos_shift_cash_movements" ("pos_shift_id", "created_at")`,
    );
    expect(upQueries).toContainEqual(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_pos_shift_movements_request_key" ON "pos_shift_cash_movements" ("pos_shift_id", "request_key") WHERE "request_key" IS NOT NULL`,
    );

    await migration.down({
      query: async (sql: string) => {
        downQueries.push(sql.trim());
        return [];
      },
    } as any);

    expect(downQueries).toEqual([
      'DROP INDEX IF EXISTS "UQ_pos_shift_movements_request_key"',
      'DROP INDEX IF EXISTS "IDX_pos_shift_movements_shift_id"',
      'DROP TABLE IF EXISTS "pos_shift_cash_movements"',
      'DROP INDEX IF EXISTS "IDX_pos_shifts_cashier_id"',
      'DROP INDEX IF EXISTS "IDX_pos_shifts_business_date"',
      'DROP INDEX IF EXISTS "UQ_pos_shifts_close_request_key"',
      'DROP INDEX IF EXISTS "UQ_pos_shifts_open_register"',
      'DROP INDEX IF EXISTS "UQ_pos_shifts_open_cashier"',
      'DROP TABLE IF EXISTS "pos_shifts"',
    ]);
  });

  it('adds pos_shift_id nullable column, index and FK to sales_orders and transactions, and reverts cleanly', async () => {
    const migration = new AddPosShiftIdToSalesOrdersAndTransactions1795318710000();
    const upQueries: string[] = [];
    const downQueries: string[] = [];

    await migration.up({
      query: async (sql: string) => {
        upQueries.push(sql.trim());
        return [];
      },
    } as any);

    expect(upQueries.some((q) => q.includes('ALTER TABLE "sales_orders" ADD COLUMN IF NOT EXISTS "pos_shift_id" integer'))).toBe(true);
    expect(upQueries.some((q) => q.includes('CREATE INDEX IF NOT EXISTS "IDX_sales_orders_pos_shift_id" ON "sales_orders" ("pos_shift_id")'))).toBe(true);
    expect(upQueries.some((q) => q.includes('FK_sales_orders_pos_shift') && q.includes('REFERENCES "pos_shifts"("id") ON DELETE RESTRICT'))).toBe(true);

    expect(upQueries.some((q) => q.includes('ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "pos_shift_id" integer'))).toBe(true);
    expect(upQueries.some((q) => q.includes('CREATE INDEX IF NOT EXISTS "IDX_transactions_pos_shift_id" ON "transactions" ("pos_shift_id")'))).toBe(true);
    expect(upQueries.some((q) => q.includes('FK_transactions_pos_shift') && q.includes('REFERENCES "pos_shifts"("id") ON DELETE SET NULL'))).toBe(true);

    await migration.down({
      query: async (sql: string) => {
        downQueries.push(sql.trim());
        return [];
      },
    } as any);

    expect(downQueries).toEqual([
      'ALTER TABLE "transactions" DROP CONSTRAINT IF EXISTS "FK_transactions_pos_shift"',
      'DROP INDEX IF EXISTS "IDX_transactions_pos_shift_id"',
      'ALTER TABLE "transactions" DROP COLUMN IF EXISTS "pos_shift_id"',
      'ALTER TABLE "sales_orders" DROP CONSTRAINT IF EXISTS "FK_sales_orders_pos_shift"',
      'DROP INDEX IF EXISTS "IDX_sales_orders_pos_shift_id"',
      'ALTER TABLE "sales_orders" DROP COLUMN IF EXISTS "pos_shift_id"',
    ]);
  });
});
