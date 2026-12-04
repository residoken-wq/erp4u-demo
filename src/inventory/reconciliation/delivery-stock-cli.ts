import { DEFAULT_TENANT_CONTEXT, quoteSchemaIdentifier } from '../../common/tenancy/tenant-context';
import { reconcileDeliveryStock, SHIPPED_STATUSES } from './delivery-stock';
import type { DeliveryDemand, ExportHistory } from './delivery-stock';

interface Options {
  schema: string;
  from: string | null;
  format: string;
}

function parseArguments(args: string[]): Options {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const [flag, value] = [args[index], args[index + 1]];
    if (!['--tenant', '--from', '--format'].includes(flag) ||
        values.has(flag) || !value || value.startsWith('--')) {
      throw new Error('Expected --tenant <schema|id> [--from YYYY-MM-DD] [--format table|csv].');
    }
    values.set(flag, value);
  }
  const tenant = values.get('--tenant');
  if (!tenant) throw new Error('--tenant is required.');
  const schema = quoteSchemaIdentifier(
    tenant === DEFAULT_TENANT_CONTEXT.tenantId ? DEFAULT_TENANT_CONTEXT.schema : tenant,
  );
  const from = values.get('--from') ?? null;
  if (from !== null) {
    const date = new Date(from);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || from.startsWith('0000') ||
        !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== from) {
      throw new Error('--from must be a valid YYYY-MM-DD date.');
    }
  }
  const format = values.get('--format') ?? 'table';
  if (format !== 'table' && format !== 'csv') throw new Error('--format must be table or csv.');
  return { schema, from, format };
}

async function readReconciliation({ schema, from }: Options) {
  const { DATABASE_URL, POSTGRES_URL, DB_HOST, DB_DATABASE, DB_USERNAME, DB_PASSWORD, DB_PORT } = process.env;
  const connectionString = DATABASE_URL || POSTGRES_URL;
  if (!connectionString && !(DB_HOST && DB_DATABASE && DB_USERNAME)) {
    throw new Error('Set DATABASE_URL, POSTGRES_URL, or DB_HOST, DB_DATABASE and DB_USERNAME.');
  }
  // pg is a runtime dependency. Keep entity and app initialization out of the CLI.
  const { Client } = require('pg');
  const client = new Client({
    ...(connectionString ? { connectionString } : {
      host: DB_HOST, database: DB_DATABASE, user: DB_USERNAME,
      password: DB_PASSWORD, port: DB_PORT,
    }),
    connectionTimeoutMillis: 10_000,
    query_timeout: 65_000,
  });

  try {
    await client.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query('SET LOCAL search_path TO pg_catalog');
    await client.query("SET LOCAL statement_timeout TO '60s'");
    // Require real tenant tables in the selected namespace, without public fallback.
    const requiredTables = [
      'sales_deliveries', 'sales_delivery_items', 'sales_orders',
      'products', 'product_components', 'stock_history',
    ];
    const catalog = await client.query(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = $1 AND c.relname = ANY($2::name[]) AND c.relkind IN ('r', 'p')`,
      [schema.slice(1, -1), requiredTables],
    );
    if (catalog.rows.length !== requiredTables.length) {
      throw new Error('Tenant schema is missing or does not contain all reconciliation tables.');
    }

    const candidates = `
      SELECT id, code, order_id, status, delivery_date, shipping_provider,
             shipping_carrier, tracking_code, shipping_status_id, shipping_status_text
      FROM ${schema}.sales_deliveries
      WHERE status = ANY($1::text[]) AND ($2::date IS NULL OR delivery_date >= $2::date)
    `;
    const parameters = [SHIPPED_STATUSES, from];
    const demand: DeliveryDemand[] = (await client.query(`
      WITH candidates AS (${candidates})
      SELECT d.id AS delivery_id, d.code AS delivery_code, o.order_code, d.status,
             to_char(d.delivery_date, 'YYYY-MM-DD') AS delivery_date,
             CASE
               WHEN NULLIF(btrim(d.tracking_code), '') IS NULL THEN 'UNKNOWN'
               WHEN (d.shipping_provider = 'GHTK' OR d.shipping_carrier ILIKE '%GHTK%')
                    AND d.shipping_status_id IN (5, 6) THEN 'GHTK_POSSIBLE'
               WHEN (d.shipping_provider = 'LALAMOVE' OR d.shipping_carrier ILIKE '%LALAMOVE%')
                    AND d.shipping_status_text IN ('PICKED_UP', 'ON_GOING', 'COMPLETED')
                    THEN 'LALAMOVE_POSSIBLE'
               ELSE 'UNKNOWN'
             END AS source_hint,
             CASE WHEN pc.id IS NULL THEN p.id ELSE child.id END AS item_id,
             CASE WHEN child.id IS NULL AND btrim(i.sku) <> '' THEN i.sku ELSE child.sku END AS sku,
             CASE WHEN NULLIF(btrim(i.sku), '') IS NULL THEN NULL
                  WHEN pc.id IS NULL THEN i.quantity
                  WHEN child.id IS NOT NULL THEN round(i.quantity * pc.quantity, 2)
             END AS quantity,
             CASE WHEN pc.id IS NULL THEN p.cost_price ELSE child.cost_price END AS cost_price
      FROM candidates d
      LEFT JOIN ${schema}.sales_orders o ON o.id = d.order_id
      LEFT JOIN ${schema}.sales_delivery_items i ON i.delivery_id = d.id
      LEFT JOIN ${schema}.products p ON p.sku = i.sku AND btrim(i.sku) <> ''
      LEFT JOIN ${schema}.product_components pc ON pc.parent_product_id = p.id
      LEFT JOIN ${schema}.products child ON child.id = pc.child_product_id
      ORDER BY d.delivery_date, d.id, i.id, pc.id
    `, parameters)).rows;
    const history: ExportHistory[] = (await client.query(`
      WITH candidates AS (${candidates})
      SELECT h.reference_code, h.type, h.item_type, h.item_id, SUM(h.quantity) AS quantity
      FROM ${schema}.stock_history h
      JOIN candidates d ON d.code = h.reference_code
      WHERE h.type = 'EXPORT' AND h.item_type = 'PRODUCT'
      GROUP BY h.reference_code, h.type, h.item_type, h.item_id
    `, parameters)).rows;
    await client.query('ROLLBACK');
    return reconcileDeliveryStock(demand, history);
  } finally {
    // Closing also rolls back when any query fails.
    await client.end();
  }
}

const columns = [
  'delivery_id', 'delivery_code', 'order_code', 'status', 'source_hint',
  'delivery_date', 'sku', 'expected_quantity', 'exported_quantity',
  'missing_quantity', 'estimated_missing_cost', 'issue',
] as const;

function csvCell(value: string | number | null) {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  const safe = /^[\s]*[=+\-@]|^[\t\r\n]/.test(value) ? "'" + value : value;
  return '"' + safe.replace(/"/g, '""') + '"';
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const { rows, summary } = await readReconciliation(options);
  if (options.format === 'csv') {
    console.log(columns.join(','));
    for (const row of rows) console.log(columns.map((column) => csvCell(row[column])).join(','));
    console.error(JSON.stringify(summary));
  } else {
    console.table(rows);
    const { by_sku, ...totals } = summary;
    console.table(totals);
    console.table(by_sku);
  }
}

main().catch((error: Error & { code?: string }) => {
  // Avoid echoing driver messages that may include connection details.
  const safeMessages = [
    'Expected --tenant', '--tenant is required.', '--from must be', '--format must be',
    'Set DATABASE_URL', 'Tenant schema is missing',
  ];
  const message = safeMessages.some((prefix) => error.message.startsWith(prefix))
    ? error.message
    : error.message.startsWith('Invalid tenant schema') ? 'Invalid tenant schema.'
    : 'Delivery stock reconciliation failed. Verify database access and schema compatibility.';
  console.error(message);
  process.exitCode = 1;
});
