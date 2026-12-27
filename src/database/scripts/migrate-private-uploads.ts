import 'dotenv/config';
import { privateModuleFolder } from '../../files/private-file-modules';
import { createHash } from 'crypto';
import { Parser } from 'htmlparser2';
import * as fs from 'fs';
import * as path from 'path';
import { resolveContainedFile } from '../../common/storage/resolve-contained-file';
import {
  assertValidTenantSchema,
  DEFAULT_TENANT_CONTEXT,
  quoteSchemaIdentifier,
  TENANT_SCHEMA_REGEX,
  TenantContext,
} from '../../common/tenancy/tenant-context';

export type ColumnKind =
  | 'string'
  | 'simple_json'
  | 'simple_array'
  | 'jsonb'
  | 'simple_json_obj'
  | 'html';

export interface MigrationTarget {
  table: string;
  column: string;
  kind: ColumnKind;
  module: 'finance' | 'sales' | 'production' | 'hr';
}

export const MIGRATION_TARGETS: readonly MigrationTarget[] = [
  // Finance & VAT invoices
  { table: 'transactions', column: 'attachments', kind: 'simple_json', module: 'finance' },
  { table: 'transactions', column: 'vat_invoice_url', kind: 'string', module: 'finance' },
  // Sales deliveries (POD)
  { table: 'sales_deliveries', column: 'attachments', kind: 'simple_json', module: 'sales' },
  // PFO milestones & QC records
  { table: 'pfo_milestones', column: 'evidence_photo_url', kind: 'string', module: 'production' },
  { table: 'pfo_qc_records', column: 'attachment_url', kind: 'string', module: 'production' },
  { table: 'pfo_qc_records', column: 'defects', kind: 'simple_json_obj', module: 'production' },
  // HR candidates
  { table: 'candidates', column: 'cv_url', kind: 'string', module: 'hr' },
  // Sales orders: samples & contracts (erp_* only)
  { table: 'sales_orders', column: 'sample_image_url', kind: 'string', module: 'sales' },
  { table: 'sales_orders', column: 'approved_sample_images', kind: 'simple_array', module: 'sales' },
  { table: 'sales_orders', column: 'contract_variables', kind: 'jsonb', module: 'sales' },
  { table: 'sales_orders', column: 'contract_html', kind: 'html', module: 'sales' },
  // Designs (DesignOrderDetail, UnifiedDesignWorkflow, PrintSample, CustomerLogo)
  { table: 'design_orders', column: 'design_files', kind: 'jsonb', module: 'sales' },
  { table: 'design_orders', column: 'final_design_file', kind: 'string', module: 'sales' },
  { table: 'design_order_items', column: 'finalized_design_file', kind: 'string', module: 'sales' },
  { table: 'print_designs', column: 'tech_pack', kind: 'jsonb', module: 'sales' },
  { table: 'print_designs', column: 'layout_image_url', kind: 'string', module: 'sales' },
  { table: 'print_samples', column: 'result_image_url', kind: 'string', module: 'sales' },
  { table: 'customer_logos', column: 'image_url', kind: 'string', module: 'sales' },
  // Sales and customer comments. Discussion editor images stay public.
  { table: 'sales_comments', column: 'content', kind: 'html', module: 'sales' },
  { table: 'customer_comments', column: 'content', kind: 'html', module: 'sales' },
  // QC defects (if any erp_* files were stored)
  { table: 'qc_defect_items', column: 'image_url', kind: 'simple_json', module: 'production' },
] as const;

export interface DbClient {
  query(sql: string, params?: any[]): Promise<{ rows: any[]; rowCount?: number | null }>;
}

export interface CliOptions {
  tenant?: string;
  apply: boolean;
  deleteSource: boolean;
  batchSize: number;
  uploadsDir: string;
  privateDir: string;
  help: boolean;
}

export type LegacyUrlParseResult =
  | { status: 'eligible'; key: string; targetUrl: string }
  | { status: 'already_private' }
  | { status: 'skip_non_legacy' }
  | { status: 'skip_non_erp'; reason: string }
  | { status: 'skip_cross_tenant'; reason: string }
  | { status: 'skip_invalid'; reason: string };

export interface MissingFileReport {
  tenantId: string;
  table: string;
  column: string;
  rowId: number;
  url: string;
  key: string;
}

export interface SkippedUrlReport {
  tenantId: string;
  table: string;
  column: string;
  rowId: number;
  url: string;
  reason: string;
}

export interface ColumnMigrationStats {
  table: string;
  column: string;
  exists: boolean;
  rowsScanned: number;
  rowsEligible: number;
  filesEligible: number;
  filesAlreadyPrivate: number;
  filesMissing: number;
  skippedNonErp: number;
  skippedCrossTenant: number;
  skippedInvalid: number;
}

export interface TenantMigrationReport {
  tenantId: string;
  schema: string;
  apply: boolean;
  deleteSource: boolean;
  columns: ColumnMigrationStats[];
  missingFiles: MissingFileReport[];
  skippedUrls: SkippedUrlReport[];
  sourceFilesDeleted: number;
  retainedSources: string[];
  totals: {
    rowsScanned: number;
    rowsEligible: number;
    filesEligible: number;
    filesAlreadyPrivate: number;
    filesMissing: number;
    skippedNonErp: number;
    skippedCrossTenant: number;
    skippedInvalid: number;
  };
}

export interface MigrationRunReport {
  apply: boolean;
  deleteSource: boolean;
  batchSize: number;
  uploadsDir: string;
  privateDir: string;
  tenants: TenantMigrationReport[];
}

const RESERVED_SEGMENTS = new Set(['.', '..', '_originals', '_b2b']);
const DEFAULT_BATCH_SIZE = 100;

export function parseMigrationArgs(argv: string[], cwd: string = process.cwd()): CliOptions {
  const opts: CliOptions = {
    apply: false,
    deleteSource: false,
    batchSize: DEFAULT_BATCH_SIZE,
    uploadsDir: path.join(cwd, 'uploads'),
    privateDir: path.join(cwd, 'private'),
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
      continue;
    }
    if (arg === '--apply') {
      opts.apply = true;
      continue;
    }
    if (arg === '--dry-run') {
      opts.apply = false;
      continue;
    }
    if (arg === '--delete-source') {
      opts.deleteSource = true;
      continue;
    }
    if (arg === '--tenant' || arg === '--schema') {
      const val = argv[++i];
      if (!val || val.startsWith('--')) {
        throw new Error(`${arg} requires a tenant ID or schema name.`);
      }
      opts.tenant = val.trim();
      continue;
    }
    if (arg === '--batch-size') {
      const raw = argv[++i];
      const parsed = Number(raw);
      if (!raw || !Number.isInteger(parsed) || parsed <= 0) {
        throw new Error('--batch-size must be a positive integer.');
      }
      opts.batchSize = parsed;
      continue;
    }
    if (arg === '--uploads-dir') {
      const val = argv[++i];
      if (!val || val.startsWith('--')) {
        throw new Error('--uploads-dir requires a directory path.');
      }
      opts.uploadsDir = path.resolve(cwd, val);
      continue;
    }
    if (arg === '--private-dir') {
      const val = argv[++i];
      if (!val || val.startsWith('--')) {
        throw new Error('--private-dir requires a directory path.');
      }
      opts.privateDir = path.resolve(cwd, val);
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  return opts;
}

export function resolveTenantContext(rawTenant: string): TenantContext {
  const trimmed = rawTenant.trim();
  if (
    trimmed === DEFAULT_TENANT_CONTEXT.tenantId ||
    trimmed === DEFAULT_TENANT_CONTEXT.schema
  ) {
    return DEFAULT_TENANT_CONTEXT;
  }
  assertValidTenantSchema(trimmed);
  return { tenantId: trimmed, schema: trimmed };
}

/**
 * Parses and validates a legacy `/uploads/[<tenant>/]erp_...` URL for the given tenant.
 */
export function parseLegacyUploadUrl(
  rawUrl: unknown,
  tenantId: string,
  module: MigrationTarget['module'],
): LegacyUrlParseResult {
  if (typeof rawUrl !== 'string') {
    return { status: 'skip_non_legacy' };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { status: 'skip_non_legacy' };
  }
  if (trimmed.startsWith('/api/files/')) {
    return { status: 'already_private' };
  }
  if (!trimmed.startsWith('/uploads/')) {
    return { status: 'skip_non_legacy' };
  }

  const rest = trimmed.slice('/uploads/'.length);
  const lowerRest = rest.toLowerCase();
  if (
    !rest ||
    rest.includes('\0') ||
    rest.includes('\\') ||
    rest.includes('..') ||
    lowerRest.includes('%2e') ||
    lowerRest.includes('%5c') ||
    lowerRest.includes('%00')
  ) {
    return { status: 'skip_invalid', reason: 'invalid_path' };
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    return { status: 'skip_invalid', reason: 'invalid_encoding' };
  }

  if (
    !decoded ||
    decoded.includes('\0') ||
    decoded.includes('\\') ||
    decoded.includes('..') ||
    decoded.startsWith('/') ||
    decoded.endsWith('/') ||
    /[\x00-\x1f\x7f<>:"|?*]/.test(decoded)
  ) {
    return { status: 'skip_invalid', reason: 'invalid_characters' };
  }

  const segments = decoded.split('/');
  if (
    segments.some(
      (seg) => !seg || RESERVED_SEGMENTS.has(seg.toLowerCase()),
    )
  ) {
    return { status: 'skip_invalid', reason: 'reserved_segment' };
  }

  if (tenantId === DEFAULT_TENANT_CONTEXT.tenantId) {
    if (segments.length !== 1) {
      return { status: 'skip_cross_tenant', reason: 'cross_tenant_or_nested' };
    }
    const filename = segments[0];
    if (!/^erp_/i.test(filename)) {
      return { status: 'skip_non_erp', reason: 'not_erp_prefix' };
    }
    const key = privateModuleFolder(module) + '/' + filename;
    return {
      status: 'eligible',
      key,
      targetUrl: '/api/files/' + key,
    };
  }

  if (segments.length === 1) {
    return { status: 'skip_cross_tenant', reason: 'missing_tenant_prefix' };
  }
  if (segments.length !== 2 || segments[0] !== tenantId) {
    return { status: 'skip_cross_tenant', reason: 'cross_tenant' };
  }

  const filename = segments[1];
  if (!/^erp_/i.test(filename)) {
    return { status: 'skip_non_erp', reason: 'not_erp_prefix' };
  }

  const key = tenantId + '/' + privateModuleFolder(module) + '/' + filename;
  return {
    status: 'eligible',
    key,
    targetUrl: `/api/files/${key}`,
  };
}

function resolveSafeTargetPath(baseDir: string, key: string): string {
  const absBase = path.resolve(baseDir);
  const target = path.resolve(absBase, ...key.split('/'));
  const prefix = absBase.endsWith(path.sep) ? absBase : `${absBase}${path.sep}`;
  if (!target.startsWith(prefix)) {
    throw new Error(`Target path escapes base directory for key "${key}"`);
  }
  return target;
}

async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

class DestinationConflict extends Error {}

async function resolveAndCopyFile(
  key: string,
  tenantId: string,
  uploadsDir: string,
  privateDir: string,
  apply: boolean,
): Promise<{ status: 'ok'; srcPath: string } | { status: 'missing' }> {
  const tenantSubdir =
    tenantId === DEFAULT_TENANT_CONTEXT.tenantId ? undefined : tenantId;
  const filename = path.posix.basename(key);

  const contained = await resolveContainedFile(uploadsDir, filename, tenantSubdir);
  if (!contained) {
    return { status: 'missing' };
  }

  const dstPath = resolveSafeTargetPath(privateDir, key);
  let exists = true;
  try {
    if (!(await fs.promises.lstat(dstPath)).isFile()) throw new DestinationConflict();
  } catch (err: any) {
    if (err?.code !== 'ENOENT') throw err;
    exists = false;
  }

  if (!exists && apply) {
    await fs.promises.mkdir(path.dirname(dstPath), { recursive: true });
    const tmpPath = dstPath + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2);
    try {
      await fs.promises.copyFile(contained.path, tmpPath, fs.constants.COPYFILE_EXCL);
      // Publish atomically without replacing a destination created during the copy.
      try {
        await fs.promises.link(tmpPath, dstPath);
      } catch (err: any) {
        if (err?.code !== 'EEXIST') throw err;
      }
    } finally {
      await fs.promises.rm(tmpPath, { force: true });
    }
  }
  if (exists || apply) {
    if (!(await fs.promises.lstat(dstPath)).isFile() ||
        (await sha256(contained.path)) !== (await sha256(dstPath))) {
      throw new DestinationConflict();
    }
  }

  return { status: 'ok', srcPath: contained.path };
}

interface RowProcessContext {
  module: MigrationTarget['module'];
  tenantId: string;
  table: string;
  column: string;
  rowId: number;
  apply: boolean;
  uploadsDir: string;
  privateDir: string;
  stats: ColumnMigrationStats;
  missingFiles: MissingFileReport[];
  skippedUrls: SkippedUrlReport[];
  migratedSrcPaths: Set<string>;
}

async function processCandidateUrl(
  rawUrl: string,
  ctx: RowProcessContext,
): Promise<{ changed: boolean; value: string }> {
  const parsed = parseLegacyUploadUrl(rawUrl, ctx.tenantId, ctx.module);

  if (parsed.status === 'already_private') {
    ctx.stats.filesAlreadyPrivate++;
    return { changed: false, value: rawUrl };
  }
  if (parsed.status === 'skip_non_legacy') {
    return { changed: false, value: rawUrl };
  }
  if (parsed.status === 'skip_non_erp') {
    ctx.stats.skippedNonErp++;
    ctx.skippedUrls.push({
      tenantId: ctx.tenantId,
      table: ctx.table,
      column: ctx.column,
      rowId: ctx.rowId,
      url: rawUrl,
      reason: parsed.reason,
    });
    return { changed: false, value: rawUrl };
  }
  if (parsed.status === 'skip_cross_tenant') {
    ctx.stats.skippedCrossTenant++;
    ctx.skippedUrls.push({
      tenantId: ctx.tenantId,
      table: ctx.table,
      column: ctx.column,
      rowId: ctx.rowId,
      url: rawUrl,
      reason: parsed.reason,
    });
    return { changed: false, value: rawUrl };
  }
  if (parsed.status === 'skip_invalid') {
    ctx.stats.skippedInvalid++;
    ctx.skippedUrls.push({
      tenantId: ctx.tenantId,
      table: ctx.table,
      column: ctx.column,
      rowId: ctx.rowId,
      url: rawUrl,
      reason: parsed.reason,
    });
    return { changed: false, value: rawUrl };
  }

  const copyRes = await resolveAndCopyFile(
    parsed.key,
    ctx.tenantId,
    ctx.uploadsDir,
    ctx.privateDir,
    ctx.apply,
  ).catch((err) => {
    if (err instanceof DestinationConflict) err.message = rawUrl;
    throw err;
  });
  if (copyRes.status === 'missing') {
    ctx.stats.filesMissing++;
    ctx.missingFiles.push({
      tenantId: ctx.tenantId,
      table: ctx.table,
      column: ctx.column,
      rowId: ctx.rowId,
      url: rawUrl,
      key: parsed.key,
    });
    return { changed: false, value: rawUrl };
  }

  ctx.stats.filesEligible++;
  ctx.migratedSrcPaths.add(copyRes.srcPath);
  return { changed: true, value: parsed.targetUrl };
}

async function walkJsonValue(
  val: any,
  ctx: RowProcessContext,
): Promise<{ changed: boolean; value: any }> {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (val === trimmed && !/\s/.test(val) && (val.startsWith('/uploads/') || val.startsWith('/api/files/'))) {
      return processCandidateUrl(val, ctx);
    }
    return { changed: false, value: val };
  }
  if (Array.isArray(val)) {
    let anyChanged = false;
    const nextArr: any[] = [];
    for (const item of val) {
      const res = await walkJsonValue(item, ctx);
      if (res.changed) anyChanged = true;
      nextArr.push(res.value);
    }
    return { changed: anyChanged, value: anyChanged ? nextArr : val };
  }
  if (val && typeof val === 'object') {
    let anyChanged = false;
    const nextObj: Record<string, any> = {};
    for (const key of Object.keys(val)) {
      const res = await walkJsonValue(val[key], ctx);
      if (res.changed) anyChanged = true;
      nextObj[key] = res.value;
    }
    return { changed: anyChanged, value: anyChanged ? nextObj : val };
  }
  return { changed: false, value: val };
}

async function transformHtmlValue(
  html: string,
  ctx: RowProcessContext,
): Promise<{ changed: boolean; value: string }> {
  const matches: Array<{ start: number; end: number; url: string; quoted: boolean }> = [];
  let tag = '';
  let codeDepth = 0;
  const parser = new Parser({
    onopentagname(name) {
      tag = name;
      if (name === 'code') codeDepth++;
    },
    onclosetag(name) {
      if (name === 'code') codeDepth--;
    },
    onattribute(name, url, quote) {
      if (codeDepth || !url || !((tag === 'img' && name === 'src') ||
          (tag === 'a' && name === 'href'))) return;
      // Locate only this parser-confirmed attribute, preserving original markup.
      const offset = parser.startIndex;
      const attr = html.slice(offset, parser.endIndex + 1);
      const prefix = /^[^\s=]+\s*=\s*["']?/.exec(attr);
      if (!prefix) return;
      const start = offset + prefix[0].length;
      const end = quote ? html.indexOf(quote, start) : start + /^[^\s>]*/.exec(html.slice(start))![0].length;
      if (end > start) matches.push({ start, end, url, quoted: !!quote });
    },
  });
  parser.end(html);

  let cursor = 0;
  let output = '';
  for (const match of matches) {
    const res = await processCandidateUrl(match.url, ctx);
    if (!res.changed) continue;
    const value = res.value.replace(/&/g, '&amp;').replace(/'/g, '&#39;');
    output += html.slice(cursor, match.start) +
      (!match.quoted && /[\s=`]/.test(value) ? '"' + value + '"' : value);
    cursor = match.end;
  }
  return { changed: cursor > 0, value: output + html.slice(cursor) };
}

async function transformRowColumnValue(
  rawValue: any,
  kind: ColumnKind,
  ctx: RowProcessContext,
): Promise<{ changed: boolean; serializedValue: any }> {
  if (rawValue === null || rawValue === undefined) {
    return { changed: false, serializedValue: rawValue };
  }

  if (kind === 'string') {
    if (typeof rawValue !== 'string' || !rawValue.trim()) {
      return { changed: false, serializedValue: rawValue };
    }
    const res = await processCandidateUrl(rawValue, ctx);
    return { changed: res.changed, serializedValue: res.value };
  }

  if (kind === 'simple_array') {
    const rawStr = Array.isArray(rawValue) ? rawValue.join(',') : String(rawValue);
    if (!rawStr.trim()) {
      return { changed: false, serializedValue: rawValue };
    }
    const parts = rawStr.split(',');
    let anyChanged = false;
    const nextParts: string[] = [];
    for (const part of parts) {
      const res = await processCandidateUrl(part, ctx);
      if (res.changed) anyChanged = true;
      nextParts.push(res.changed ? res.value : part);
    }
    return {
      changed: anyChanged,
      serializedValue: anyChanged ? nextParts.join(',') : rawValue,
    };
  }

  if (kind === 'simple_json') {
    if (Array.isArray(rawValue)) {
      const res = await walkJsonValue(rawValue, ctx);
      return {
        changed: res.changed,
        serializedValue: res.changed ? JSON.stringify(res.value) : rawValue,
      };
    }
    if (typeof rawValue === 'string') {
      const trimmed = rawValue.trim();
      if (!trimmed) return { changed: false, serializedValue: rawValue };
      if (trimmed.startsWith('[') || trimmed.startsWith('{') || trimmed.startsWith('"')) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          return { changed: false, serializedValue: rawValue };
        }
        const res = await walkJsonValue(parsed, ctx);
        return {
          changed: res.changed,
          serializedValue: res.changed ? JSON.stringify(res.value) : rawValue,
        };
      }
      const res = await walkJsonValue(rawValue, ctx);
      return { changed: res.changed, serializedValue: res.value };
    }
    return { changed: false, serializedValue: rawValue };
  }

  if (kind === 'simple_json_obj') {
    let parsed = rawValue;
    if (typeof rawValue === 'string') {
      const trimmed = rawValue.trim();
      if (!trimmed) return { changed: false, serializedValue: rawValue };
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        return { changed: false, serializedValue: rawValue };
      }
    }
    const res = await walkJsonValue(parsed, ctx);
    return {
      changed: res.changed,
      serializedValue: res.changed ? JSON.stringify(res.value) : rawValue,
    };
  }

  if (kind === 'jsonb') {
    // The pg driver already decodes JSONB, including top-level string values.
    const res = await walkJsonValue(rawValue, ctx);
    return {
      changed: res.changed,
      serializedValue: res.changed ? JSON.stringify(res.value) : rawValue,
    };
  }

  if (kind === 'html') {
    if (typeof rawValue !== 'string' || !rawValue.trim()) {
      return { changed: false, serializedValue: rawValue };
    }
    const res = await transformHtmlValue(rawValue, ctx);
    return { changed: res.changed, serializedValue: res.value };
  }

  return { changed: false, serializedValue: rawValue };
}

export async function discoverTenantContexts(
  client: DbClient,
  requestedTenant?: string,
): Promise<TenantContext[]> {
  if (requestedTenant) {
    const ctx = resolveTenantContext(requestedTenant);
    const res = await client.query(
      `SELECT nspname FROM pg_namespace WHERE nspname = $1`,
      [ctx.schema],
    );
    if (!res.rows || res.rows.length === 0) {
      throw new Error(`Tenant schema "${ctx.schema}" does not exist.`);
    }
    return [ctx];
  }

  const res = await client.query(`
    SELECT DISTINCT n.nspname AS schema_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p')
      AND c.relname = 'sales_orders'
      AND n.nspname NOT LIKE 'pg_%'
      AND n.nspname <> 'information_schema'
    ORDER BY CASE WHEN n.nspname = 'public' THEN 0 ELSE 1 END, n.nspname
  `);

  const contexts: TenantContext[] = [];
  for (const row of res.rows) {
    const schemaName = String(row.schema_name || '');
    if (!TENANT_SCHEMA_REGEX.test(schemaName)) continue;
    contexts.push(
      schemaName === DEFAULT_TENANT_CONTEXT.schema
        ? DEFAULT_TENANT_CONTEXT
        : { tenantId: schemaName, schema: schemaName },
    );
  }
  return contexts;
}

async function loadExistingColumns(
  client: DbClient,
  schema: string,
): Promise<Set<string>> {
  const res = await client.query(
    `SELECT c.relname AS table_name, a.attname AS column_name
     FROM pg_attribute a
     JOIN pg_class c ON c.oid = a.attrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1
       AND c.relkind IN ('r', 'p')
       AND a.attnum > 0
       AND NOT a.attisdropped`,
    [schema],
  );
  const set = new Set<string>();
  for (const row of res.rows) {
    set.add(`${row.table_name}.${row.column_name}`);
  }
  return set;
}

export async function migrateTenantUploads(
  client: DbClient,
  tenant: TenantContext,
  options: {
    apply: boolean;
    deleteSource: boolean;
    batchSize: number;
    uploadsDir: string;
    privateDir: string;
  },
  pendingCleanup?: Set<string>,
): Promise<TenantMigrationReport> {
  const quotedSchema = quoteSchemaIdentifier(tenant.schema);
  const existingColumns = await loadExistingColumns(client, tenant.schema);

  const columns: ColumnMigrationStats[] = [];
  const missingFiles: MissingFileReport[] = [];
  const skippedUrls: SkippedUrlReport[] = [];
  const candidateDeletePaths = new Set<string>();

  for (const target of MIGRATION_TARGETS) {
    const stats: ColumnMigrationStats = {
      table: target.table,
      column: target.column,
      exists: existingColumns.has(`${target.table}.${target.column}`),
      rowsScanned: 0,
      rowsEligible: 0,
      filesEligible: 0,
      filesAlreadyPrivate: 0,
      filesMissing: 0,
      skippedNonErp: 0,
      skippedCrossTenant: 0,
      skippedInvalid: 0,
    };

    if (!stats.exists) {
      columns.push(stats);
      continue;
    }

    const quotedTable = `"${target.table}"`;
    const quotedColumn = `"${target.column}"`;
    let lastId = 0;

    while (true) {
      const batchRes = await client.query(
        `SELECT id, ${quotedColumn} AS val
         FROM ${quotedSchema}.${quotedTable}
         WHERE id > $1 AND ${quotedColumn} IS NOT NULL
         ORDER BY id ASC
         LIMIT $2`,
        [lastId, options.batchSize],
      );

      if (!batchRes.rows || batchRes.rows.length === 0) {
        break;
      }

      const prepare = async (rowId: number, old: any) => {
        const paths = new Set<string>();
        const attempt = { ...stats, filesEligible: 0, filesAlreadyPrivate: 0, filesMissing: 0,
          skippedNonErp: 0, skippedCrossTenant: 0, skippedInvalid: 0 };
        const missing: MissingFileReport[] = [];
        const skipped: SkippedUrlReport[] = [];
        const location = { tenantId: tenant.tenantId, table: target.table, column: target.column, rowId };
        try {
          const result = await transformRowColumnValue(old, target.kind, {
            ...location, module: target.module, apply: options.apply,
            uploadsDir: options.uploadsDir, privateDir: options.privateDir,
            stats: attempt, missingFiles: missing, skippedUrls: skipped, migratedSrcPaths: paths,
          });
          const record = () => {
            if (result.changed) stats.rowsEligible++;
            for (const field of ['filesEligible', 'filesAlreadyPrivate', 'filesMissing',
              'skippedNonErp', 'skippedCrossTenant', 'skippedInvalid'] as const) {
              stats[field] += attempt[field];
            }
            missingFiles.push(...missing);
            skippedUrls.push(...skipped);
          };
          if (options.apply && result.changed) {
            return { id: rowId, old, value: result.serializedValue, paths, record };
          }
          record();
        } catch (err) {
          if (!(err instanceof DestinationConflict)) throw err;
          skippedUrls.push({ ...location, url: err.message, reason: 'destination_content_conflict' });
        }
        return null;
      };

      const updates = [];
      for (const row of batchRes.rows) {
        lastId = Number(row.id);
        stats.rowsScanned++;
        const update = await prepare(lastId, row.val);
        if (update) updates.push(update);
      }

      if (updates.length) {
        const cast = target.kind === 'jsonb' ? '::jsonb' : '';
        const table = quotedSchema + '.' + quotedTable;
        await client.query('BEGIN');
        try {
          await client.query(`SET LOCAL search_path TO ${quotedSchema}, pg_catalog`);
          for (const initial of updates) {
            let upd = initial;
            for (let retries = 0; upd; retries++) {
              const result = await client.query(
                `UPDATE ${table} SET ${quotedColumn} = $1${cast} WHERE id = $2 AND ${quotedColumn} IS NOT DISTINCT FROM $3${cast}`,
                [upd.value, upd.id, cast ? JSON.stringify(upd.old) : upd.old],
              );
              if (result.rowCount === 1) {
                upd.record();
                for (const src of upd.paths) candidateDeletePaths.add(src);
                break;
              }
              if (retries === 3) {
                skippedUrls.push({ tenantId: tenant.tenantId, table: target.table,
                  column: target.column, rowId: upd.id, url: '', reason: 'concurrent_update' });
                break;
              }
              const latest = await client.query(
                `SELECT ${quotedColumn} AS val FROM ${table} WHERE id = $1`, [upd.id],
              );
              if (!latest.rows.length) break;
              upd = await prepare(upd.id, latest.rows[0].val);
            }
          }
          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK').catch(() => {});
          throw err;
        }
      }

      if (batchRes.rows.length < options.batchSize) {
        break;
      }
    }

    columns.push(stats);
  }

  const totals = columns.reduce(
    (acc, col) => {
      acc.rowsScanned += col.rowsScanned;
      acc.rowsEligible += col.rowsEligible;
      acc.filesEligible += col.filesEligible;
      acc.filesAlreadyPrivate += col.filesAlreadyPrivate;
      acc.filesMissing += col.filesMissing;
      acc.skippedNonErp += col.skippedNonErp;
      acc.skippedCrossTenant += col.skippedCrossTenant;
      acc.skippedInvalid += col.skippedInvalid;
      return acc;
    },
    {
      rowsScanned: 0,
      rowsEligible: 0,
      filesEligible: 0,
      filesAlreadyPrivate: 0,
      filesMissing: 0,
      skippedNonErp: 0,
      skippedCrossTenant: 0,
      skippedInvalid: 0,
    },
  );

  const report: TenantMigrationReport = {
    tenantId: tenant.tenantId,
    schema: tenant.schema,
    apply: options.apply,
    deleteSource: options.apply && options.deleteSource,
    columns,
    missingFiles,
    skippedUrls,
    sourceFilesDeleted: 0,
    retainedSources: [],
    totals,
  };
  if (options.apply && options.deleteSource) {
    if (pendingCleanup) {
      for (const src of candidateDeletePaths) pendingCleanup.add(src);
    } else {
      await cleanupSources(client, options, [report], [candidateDeletePaths]);
    }
  }
  return report;
}

function collectReferences(value: unknown, kind: ColumnKind, refs: Set<string>) {
  if (value == null) return;
  if (typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      collectReferences(key, 'string', refs);
      collectReferences(item, 'string', refs);
    }
    return;
  }
  if (typeof value !== 'string') return;
  if (kind === 'simple_json' || kind === 'simple_json_obj') {
    try {
      collectReferences(JSON.parse(value), 'string', refs);
      return;
    } catch {
      // Legacy plain strings and malformed JSON still need a conservative scan.
    }
  }
  if (kind === 'html') {
    let text = '';
    const parser = new Parser({
      onattribute: (_, url) => collectReferences(url, 'string', refs),
      ontext: chunk => { text += chunk; },
    });
    parser.end(value);
    collectReferences(text, 'string', refs);
  }
  // Inspect every occurrence, including URLs embedded in text or skipped markup.
  for (const suffix of value.replace(/\\\//g, '/').split(/\/uploads\//i).slice(1)) {
    const raw = suffix.split(/["<>?#\r\n]/, 1)[0];
    const decoded = raw.replace(/(?:%[a-f0-9]{2})+/gi, encoded => {
      try { return decodeURIComponent(encoded); } catch { return encoded; }
    });
    for (const name of new Set([raw, decoded])) {
      // Include punctuation boundaries as well as the full name (spaces are legal).
      for (const boundary of name.matchAll(/[\s,;:!.'\x60)\]}>]|$/g)) {
        refs.add(path.posix.normalize('/' + name.slice(0, boundary.index)).toLowerCase());
      }
    }
  }
}

async function cleanupSources(
  client: DbClient,
  options: Pick<CliOptions, 'uploadsDir' | 'batchSize'>,
  reports: TenantMigrationReport[],
  candidates: Set<string>[],
) {
  if (!candidates.some(paths => paths.size)) return;
  const root = await fs.promises.realpath(options.uploadsDir);
  const refs = new Set<string>();
  // Finish every scan before unlinking anything, including cross-tenant references.
  for (const report of reports) {
    const schema = quoteSchemaIdentifier(report.schema);
    const columns = await loadExistingColumns(client, report.schema);
    for (const { table, column, kind } of MIGRATION_TARGETS) {
      if (!columns.has(table + '.' + column)) continue;
      let lastId = 0;
      while (true) {
        const { rows } = await client.query(
          `SELECT id, "${column}" AS val FROM ${schema}."${table}"
           WHERE id > $1 AND "${column}" IS NOT NULL ORDER BY id ASC LIMIT $2`,
          [lastId, options.batchSize],
        );
        for (const row of rows) {
          lastId = Number(row.id);
          collectReferences(row.val, kind, refs);
        }
        if (rows.length < options.batchSize) break;
      }
    }
  }
  for (const [index, paths] of candidates.entries()) {
    for (const src of paths) {
      const relative = path.relative(root, src).split(path.sep).join('/');
      if (refs.has('/' + relative.toLowerCase())) {
        reports[index].retainedSources.push('/uploads/' + relative);
        continue;
      }
      for (const folder of ['', '_originals', '_b2b']) {
        const name = path.posix.join(path.posix.dirname(relative), folder, path.posix.basename(relative));
        const file = await resolveContainedFile(root, name);
        if (!file) continue;
        if (refs.has('/' + name.toLowerCase())) {
          reports[index].retainedSources.push('/uploads/' + name);
          continue;
        }
        try {
          await fs.promises.unlink(file.path);
          reports[index].sourceFilesDeleted++;
        } catch (err: any) {
          if (err?.code !== 'ENOENT') throw err;
        }
      }
    }
  }
}

export async function migratePrivateUploads(
  client: DbClient,
  options: Omit<CliOptions, 'help'>,
): Promise<MigrationRunReport> {
  const tenants = await discoverTenantContexts(client, options.tenant);
  const reports: TenantMigrationReport[] = [];
  const candidates: Set<string>[] = [];

  for (const tenant of tenants) {
    const paths = new Set<string>();
    candidates.push(paths);
    const report = await migrateTenantUploads(client, tenant, {
      apply: options.apply,
      deleteSource: options.deleteSource,
      batchSize: options.batchSize,
      uploadsDir: options.uploadsDir,
      privateDir: options.privateDir,
    }, paths);
    reports.push(report);
  }
  if (options.apply && options.deleteSource) {
    await cleanupSources(client, options, reports, candidates);
  }

  return {
    apply: options.apply,
    deleteSource: options.apply && options.deleteSource,
    batchSize: options.batchSize,
    uploadsDir: options.uploadsDir,
    privateDir: options.privateDir,
    tenants: reports,
  };
}

export function formatMigrationReport(report: MigrationRunReport): string[] {
  const lines: string[] = [];
  const modeLabel = report.apply ? 'APPLY' : 'DRY-RUN (no writes)';
  lines.push('====================================================');
  lines.push(
    `[uploads:migrate-private] Mode=${modeLabel}, DeleteSource=${report.deleteSource ? 'YES' : 'NO'}, BatchSize=${report.batchSize}`,
  );
  lines.push(`UploadsDir: ${report.uploadsDir}`);
  lines.push(`PrivateDir: ${report.privateDir}`);
  lines.push('====================================================');

  for (const tenant of report.tenants) {
    lines.push(`Tenant=${tenant.tenantId} (schema=${tenant.schema})`);
    for (const col of tenant.columns) {
      if (!col.exists) {
        lines.push(`  - ${col.table}.${col.column}: [table/column not present]`);
        continue;
      }
      if (
        col.rowsScanned === 0 &&
        col.rowsEligible === 0 &&
        col.filesMissing === 0 &&
        col.skippedCrossTenant === 0 &&
        col.skippedNonErp === 0
      ) {
        continue;
      }
      const actionVerb = tenant.apply ? 'migrated' : 'to_migrate';
      lines.push(
        `  - ${col.table}.${col.column}: scanned=${col.rowsScanned}, rows_${actionVerb}=${col.rowsEligible}, files_${actionVerb}=${col.filesEligible}, already_private=${col.filesAlreadyPrivate}, missing=${col.filesMissing}, skip_non_erp=${col.skippedNonErp}, skip_cross_tenant=${col.skippedCrossTenant}, skip_invalid=${col.skippedInvalid}`,
      );
    }
    const t = tenant.totals;
    lines.push(
      `  TOTAL (${tenant.tenantId}): rows=${t.rowsEligible}/${t.rowsScanned}, files=${t.filesEligible}, already_private=${t.filesAlreadyPrivate}, missing=${t.filesMissing}, skip_non_erp=${t.skippedNonErp}, skip_cross_tenant=${t.skippedCrossTenant}, skip_invalid=${t.skippedInvalid}, deleted_sources=${tenant.sourceFilesDeleted}`,
    );

    for (const src of tenant.retainedSources) lines.push('  Retained source (still referenced): ' + src);
    if (tenant.missingFiles.length > 0) {
      lines.push(`  Missing files (${tenant.missingFiles.length}):`);
      for (const m of tenant.missingFiles.slice(0, 50)) {
        lines.push(`    * [${m.table}.${m.column}#${m.rowId}] ${m.url}`);
      }
      if (tenant.missingFiles.length > 50) {
        lines.push(`    ... and ${tenant.missingFiles.length - 50} more`);
      }
    }

    if (tenant.skippedUrls.length > 0) {
      lines.push(`  Skipped URLs (${tenant.skippedUrls.length}):`);
      for (const s of tenant.skippedUrls.slice(0, 50)) {
        lines.push(`    * [${s.table}.${s.column}#${s.rowId}] (${s.reason}) ${s.url}`);
      }
      if (tenant.skippedUrls.length > 50) {
        lines.push(`    ... and ${tenant.skippedUrls.length - 50} more`);
      }
    }
  }

  lines.push('====================================================');
  return lines;
}

function printHelp() {
  console.log(`Usage: npm run uploads:migrate-private -- [options]

Options:
  --dry-run             Default mode. Scan and report without modifying files or DB.
  --apply               Copy eligible erp_* files to private/ and update DB URLs.
  --delete-source       Delete old files in uploads/ after DB commit (only with --apply).
  --tenant <id|schema>  Migrate only a specific tenant/schema (default: all discovered).
  --batch-size <n>      Rows per DB transaction batch (default: 100).
  --uploads-dir <path>  Override uploads directory (default: ./uploads).
  --private-dir <path>  Override private directory (default: ./private).
  --help, -h            Show this help message.`);
}

async function main() {
  const options = parseMigrationArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  const { DATABASE_URL, POSTGRES_URL, DB_HOST, DB_DATABASE, DB_USERNAME, DB_PASSWORD, DB_PORT } =
    process.env;
  const connectionString = DATABASE_URL || POSTGRES_URL;
  if (!connectionString && !(DB_HOST && DB_DATABASE && DB_USERNAME)) {
    throw new Error('Set DATABASE_URL, POSTGRES_URL, or DB_HOST, DB_DATABASE and DB_USERNAME.');
  }

  const { Client } = require('pg');
  const client = new Client({
    ...(connectionString
      ? { connectionString }
      : {
          host: DB_HOST,
          database: DB_DATABASE,
          user: DB_USERNAME,
          password: DB_PASSWORD,
          port: DB_PORT ? Number(DB_PORT) : 5432,
        }),
    connectionTimeoutMillis: 10_000,
    query_timeout: 65_000,
  });

  await client.connect();
  try {
    const report = await migratePrivateUploads(client, options);
    for (const line of formatMigrationReport(report)) {
      console.log(line);
    }
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[uploads:migrate-private] ERROR: ${message}`);
    process.exitCode = 1;
  });
}
