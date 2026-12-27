import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  DbClient,
  formatMigrationReport,
  MIGRATION_TARGETS,
  migratePrivateUploads,
  parseLegacyUploadUrl,
  parseMigrationArgs,
} from '../scripts/migrate-private-uploads';

type RowRecord = { id: number; [key: string]: any };
type SchemaTables = Record<string, RowRecord[]>;

class InMemoryMigrationDb implements DbClient {
  public updateQueries: Array<{ sql: string; params: any[] }> = [];
  public beginCount = 0;
  public commitCount = 0;
  public rollbackCount = 0;
  public failOnUpdateTable: string | null = null;
  private activeTxBackup: Map<string, SchemaTables> | null = null;

  constructor(private schemas: Record<string, SchemaTables>) {}

  private cloneSchemas(): Map<string, SchemaTables> {
    const out = new Map<string, SchemaTables>();
    for (const [schemaName, tables] of Object.entries(this.schemas)) {
      const clonedTables: SchemaTables = {};
      for (const [tableName, rows] of Object.entries(tables)) {
        clonedTables[tableName] = rows.map((r) => JSON.parse(JSON.stringify(r)));
      }
      out.set(schemaName, clonedTables);
    }
    return out;
  }

  getRow(schema: string, table: string, id: number): RowRecord | undefined {
    return this.schemas[schema]?.[table]?.find((r) => r.id === id);
  }

  async query(sql: string, params: any[] = []): Promise<{ rows: any[]; rowCount?: number }> {
    const trimmed = sql.trim();

    if (trimmed === 'BEGIN') {
      this.beginCount++;
      this.activeTxBackup = this.cloneSchemas();
      return { rows: [], rowCount: 0 };
    }
    if (trimmed === 'COMMIT') {
      this.commitCount++;
      this.activeTxBackup = null;
      return { rows: [], rowCount: 0 };
    }
    if (trimmed === 'ROLLBACK') {
      this.rollbackCount++;
      if (this.activeTxBackup) {
        const restored: Record<string, SchemaTables> = {};
        for (const [k, v] of this.activeTxBackup.entries()) {
          restored[k] = v;
        }
        this.schemas = restored;
        this.activeTxBackup = null;
      }
      return { rows: [], rowCount: 0 };
    }
    if (trimmed.startsWith('SET LOCAL search_path')) {
      return { rows: [], rowCount: 0 };
    }

    // Tenant schema check
    if (trimmed.startsWith('SELECT nspname FROM pg_namespace WHERE nspname = $1')) {
      const schemaName = params[0];
      return {
        rows: this.schemas[schemaName] ? [{ nspname: schemaName }] : [],
      };
    }

    // Tenant discovery
    if (trimmed.includes('FROM pg_class c') && trimmed.includes("c.relname = 'sales_orders'")) {
      const names = Object.keys(this.schemas)
        .filter((s) => Boolean(this.schemas[s]?.sales_orders))
        .sort((a, b) => {
          if (a === 'public') return -1;
          if (b === 'public') return 1;
          return a.localeCompare(b);
        });
      return { rows: names.map((schema_name) => ({ schema_name })) };
    }

    // Existing columns discovery
    if (trimmed.includes('FROM pg_attribute a') && trimmed.includes('a.attname AS column_name')) {
      const schemaName = params[0];
      const tables = this.schemas[schemaName] ?? {};
      const rows: Array<{ table_name: string; column_name: string }> = [];
      for (const target of MIGRATION_TARGETS) {
        if (tables[target.table]) {
          rows.push({ table_name: target.table, column_name: target.column });
        }
      }
      return { rows };
    }

    // Batch SELECT
    const selectMatch = trimmed.match(
      /^SELECT id, "([^"]+)" AS val\s+FROM "([^"]+)"\."([^"]+)"\s+WHERE id > \$1 AND "([^"]+)" IS NOT NULL\s+ORDER BY id ASC\s+LIMIT \$2$/,
    );
    if (selectMatch) {
      const [, col, schema, table] = selectMatch;
      const lastId = Number(params[0]);
      const limit = Number(params[1]);
      const tableRows = (this.schemas[schema]?.[table] ?? [])
        .filter((r) => r.id > lastId && r[col] !== null && r[col] !== undefined)
        .sort((a, b) => a.id - b.id)
        .slice(0, limit)
        .map((r) => ({ id: r.id, val: r[col] }));
      return { rows: tableRows };
    }

    // UPDATE
    const updateMatch = trimmed.match(
      /^UPDATE "([^"]+)"\."([^"]+)" SET "([^"]+)" = \$1(?:::jsonb)? WHERE id = \$2$/,
    );
    if (updateMatch) {
      const [, schema, table, col] = updateMatch;
      if (this.failOnUpdateTable === table) {
        throw new Error(`Simulated DB failure on ${table}`);
      }
      this.updateQueries.push({ sql: trimmed, params: [...params] });
      const row = this.schemas[schema]?.[table]?.find((r) => r.id === Number(params[1]));
      if (!row) return { rows: [], rowCount: 0 };
      const rawVal = params[0];
      row[col] = trimmed.includes('$1::jsonb') && typeof rawVal === 'string' ? JSON.parse(rawVal) : rawVal;
      return { rows: [], rowCount: 1 };
    }

    throw new Error(`Unexpected SQL in test: ${trimmed}`);
  }
}

describe('migrate-private-uploads', () => {
  let tmpRoot: string;
  let uploadsDir: string;
  let privateDir: string;

  beforeEach(async () => {
    tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'erp4u-mig-'));
    uploadsDir = path.join(tmpRoot, 'uploads');
    privateDir = path.join(tmpRoot, 'private');
    await fs.promises.mkdir(uploadsDir, { recursive: true });
    await fs.promises.mkdir(path.join(uploadsDir, 'tenant_a'), { recursive: true });
    await fs.promises.mkdir(path.join(uploadsDir, 'tenant_b'), { recursive: true });
    await fs.promises.mkdir(privateDir, { recursive: true });
  });

  afterEach(async () => {
    await fs.promises.rm(tmpRoot, { recursive: true, force: true });
  });

  async function writeUpload(relPath: string, content: string): Promise<string> {
    const full = path.join(uploadsDir, ...relPath.split('/'));
    await fs.promises.mkdir(path.dirname(full), { recursive: true });
    await fs.promises.writeFile(full, content, 'utf8');
    return full;
  }

  it('parseLegacyUploadUrl enforces tenant scope, erp_ prefix, and rejects traversal', () => {
    expect(parseLegacyUploadUrl('/uploads/erp_doc.pdf', 'default', 'finance')).toEqual({
      status: 'eligible',
      key: 'm.finance/erp_doc.pdf',
      targetUrl: '/api/files/m.finance/erp_doc.pdf',
    });
    expect(parseLegacyUploadUrl('/uploads/tenant_a/erp_doc.pdf', 'tenant_a', 'finance')).toEqual({
      status: 'eligible',
      key: 'tenant_a/m.finance/erp_doc.pdf',
      targetUrl: '/api/files/tenant_a/m.finance/erp_doc.pdf',
    });

    // Cross-tenant
    expect(parseLegacyUploadUrl('/uploads/tenant_a/erp_doc.pdf', 'default', 'finance').status).toBe('skip_cross_tenant');
    expect(parseLegacyUploadUrl('/uploads/tenant_b/erp_doc.pdf', 'tenant_a', 'finance').status).toBe('skip_cross_tenant');
    expect(parseLegacyUploadUrl('/uploads/erp_doc.pdf', 'tenant_a', 'finance').status).toBe('skip_cross_tenant');

    // Non-erp
    expect(parseLegacyUploadUrl('/uploads/img_pub.png', 'default', 'finance').status).toBe('skip_non_erp');
    expect(parseLegacyUploadUrl('/uploads/tenant_a/sample.png', 'tenant_a', 'finance').status).toBe('skip_non_erp');

    // Already private / external / invalid
    expect(parseLegacyUploadUrl('/api/files/m.finance/erp_doc.pdf', 'default', 'finance').status).toBe('already_private');
    expect(parseLegacyUploadUrl('https://example.com/a.pdf', 'default', 'finance').status).toBe('skip_non_legacy');
    expect(parseLegacyUploadUrl('/uploads/../secret.pdf', 'default', 'finance').status).toBe('skip_invalid');
    expect(parseLegacyUploadUrl('/uploads/_originals/erp_doc.pdf', 'default', 'finance').status).toBe('skip_invalid');
  });

  it('parseMigrationArgs defaults to dry-run and parses flags', () => {
    const def = parseMigrationArgs([], tmpRoot);
    expect(def.apply).toBe(false);
    expect(def.deleteSource).toBe(false);
    expect(def.batchSize).toBe(100);

    const parsed = parseMigrationArgs(
      ['--apply', '--delete-source', '--tenant', 'tenant_a', '--batch-size', '25'],
      tmpRoot,
    );
    expect(parsed.apply).toBe(true);
    expect(parsed.deleteSource).toBe(true);
    expect(parsed.tenant).toBe('tenant_a');
    expect(parsed.batchSize).toBe(25);
  });

  it('dry-run reports counts per table-column without writing files or modifying DB', async () => {
    await writeUpload('erp_tx1.pdf', 'tx-pdf-bytes');
    await writeUpload('erp_vat1.png', 'vat-png-bytes');
    await writeUpload('erp_sample1.png', 'sample-bytes');
    await writeUpload('public_sample.png', 'public-bytes');

    const db = new InMemoryMigrationDb({
      public: {
        transactions: [
          { id: 1, attachments: JSON.stringify(['/uploads/erp_tx1.pdf']), vat_invoice_url: '/uploads/erp_vat1.png' },
        ],
        sales_orders: [
          {
            id: 10,
            sample_image_url: '/uploads/erp_sample1.png',
            approved_sample_images: '/uploads/erp_sample1.png,/uploads/public_sample.png',
          },
        ],
      },
    });

    const report = await migratePrivateUploads(db, {
      tenant: 'default',
      apply: false,
      deleteSource: true, // must still NOT delete in dry-run
      batchSize: 100,
      uploadsDir,
      privateDir,
    });

    expect(report.apply).toBe(false);
    expect(report.deleteSource).toBe(false);
    expect(db.updateQueries).toHaveLength(0);
    expect(db.beginCount).toBe(0);
    expect(fs.existsSync(path.join(privateDir, 'm.finance', 'erp_tx1.pdf'))).toBe(false);
    expect(fs.existsSync(path.join(uploadsDir, 'erp_tx1.pdf'))).toBe(true);
    expect(db.getRow('public', 'transactions', 1)?.vat_invoice_url).toBe('/uploads/erp_vat1.png');

    const t = report.tenants[0].totals;
    expect(t.rowsEligible).toBe(4);
    expect(t.filesEligible).toBe(4);
    expect(t.skippedNonErp).toBe(1);
    expect(report.tenants[0].sourceFilesDeleted).toBe(0);

    const formatted = formatMigrationReport(report).join('\n');
    expect(formatted).toContain('DRY-RUN (no writes)');
    expect(formatted).toContain('transactions.attachments');
    expect(formatted).toContain('sales_orders.approved_sample_images');
  });

  it('apply copies files with size verification, updates DB URLs across all target tables in batched transactions, and is idempotent', async () => {
    await writeUpload('tenant_a/erp_tx.pdf', 'tx-pdf-a');
    await writeUpload('tenant_a/erp_vat.pdf', 'vat-pdf-a');
    await writeUpload('tenant_a/erp_pod.jpg', 'pod-jpg-a');
    await writeUpload('tenant_a/erp_ms.jpg', 'ms-jpg-a');
    await writeUpload('tenant_a/erp_qc.pdf', 'qc-pdf-a');
    await writeUpload('tenant_a/erp_cv.pdf', 'cv-pdf-a');
    await writeUpload('tenant_a/erp_sample.png', 'sample-png-a');
    await writeUpload('tenant_a/img_public.png', 'public-keep');
    await writeUpload('tenant_a/erp_appendix.pdf', 'appendix-pdf-a');
    await writeUpload('tenant_a/erp_design_1.png', 'design-1');
    await writeUpload('tenant_a/erp_design_final.ai', 'design-final');
    await writeUpload('tenant_a/erp_face.png', 'face-png');
    await writeUpload('tenant_a/erp_logo.png', 'logo-png');
    await writeUpload('tenant_a/erp_layout.png', 'layout-png');
    await writeUpload('tenant_a/erp_print_sample.png', 'print-sample');
    await writeUpload('tenant_a/erp_comment_img.jpg', 'comment-img');
    await writeUpload('tenant_a/erp_disc_img.jpg', 'disc-img');

    const db = new InMemoryMigrationDb({
      tenant_a: {
        transactions: [
          {
            id: 1,
            attachments: JSON.stringify(['/uploads/tenant_a/erp_tx.pdf']),
            vat_invoice_url: '/uploads/tenant_a/erp_vat.pdf',
          },
          {
            id: 2,
            attachments: JSON.stringify(['/uploads/tenant_a/erp_tx.pdf']),
            vat_invoice_url: null,
          },
          {
            id: 3,
            attachments: JSON.stringify(['/uploads/tenant_a/erp_vat.pdf']),
            vat_invoice_url: null,
          },
        ],
        sales_deliveries: [
          { id: 1, attachments: JSON.stringify(['/uploads/tenant_a/erp_pod.jpg']) },
        ],
        pfo_milestones: [
          { id: 1, evidence_photo_url: '/uploads/tenant_a/erp_ms.jpg' },
        ],
        pfo_qc_records: [
          { id: 1, attachment_url: '/uploads/tenant_a/erp_qc.pdf', defects: null },
        ],
        candidates: [
          { id: 1, cv_url: '/uploads/tenant_a/erp_cv.pdf' },
        ],
        sales_orders: [
          {
            id: 1,
            sample_image_url: '/uploads/tenant_a/erp_sample.png',
            approved_sample_images: '/uploads/tenant_a/erp_sample.png,/uploads/tenant_a/img_public.png',
            contract_variables: { appendixImages: ['/uploads/tenant_a/erp_appendix.pdf'], sign_date: '01/01/2026' },
            contract_html: '<p><img src="/uploads/tenant_a/erp_appendix.pdf"></p>',
          },
        ],
        design_orders: [
          {
            id: 1,
            design_files: [{ url: '/uploads/tenant_a/erp_design_1.png', name: 'd1.png' }],
            final_design_file: '/uploads/tenant_a/erp_design_final.ai',
          },
        ],
        design_order_items: [
          { id: 1, finalized_design_file: '/uploads/tenant_a/erp_face.png' },
        ],
        print_designs: [
          {
            id: 1,
            tech_pack: { faces: [{ id: 'f1', logoUrl: '/uploads/tenant_a/erp_logo.png' }] },
            layout_image_url: '/uploads/tenant_a/erp_layout.png',
          },
        ],
        print_samples: [
          { id: 1, result_image_url: '/uploads/tenant_a/erp_print_sample.png' },
        ],
        customer_logos: [
          { id: 1, image_url: '/uploads/tenant_a/erp_logo.png' },
        ],
        sales_comments: [
          { id: 1, content: '<p>Xem ảnh: <img src="/uploads/tenant_a/erp_comment_img.jpg"></p>' },
        ],
        customer_comments: [
          { id: 1, content: '<p><img src="/uploads/tenant_a/erp_comment_img.jpg"></p>' },
        ],
        discussions: [
          { id: 1, content: '<p><img src="/uploads/tenant_a/erp_disc_img.jpg"></p>' },
        ],
        discussion_comments: [
          { id: 1, content: '<p><img src="/uploads/tenant_a/erp_disc_img.jpg"></p>' },
        ],
      },
    });

    const run1 = await migratePrivateUploads(db, {
      tenant: 'tenant_a',
      apply: true,
      deleteSource: false,
      batchSize: 2,
      uploadsDir,
      privateDir,
    });

    // Batched transactions committed (transactions.attachments had 3 rows with batchSize=2 -> 2 tx)
    expect(db.commitCount).toBeGreaterThan(1);
    expect(db.rollbackCount).toBe(0);
    expect(run1.tenants[0].sourceFilesDeleted).toBe(0);

    // Source files kept by default
    expect(fs.existsSync(path.join(uploadsDir, 'tenant_a', 'erp_tx.pdf'))).toBe(true);
    // Private files created with identical content & size
    expect(fs.readFileSync(path.join(privateDir, 'tenant_a', 'm.finance', 'erp_tx.pdf'), 'utf8')).toBe('tx-pdf-a');
    expect(fs.readFileSync(path.join(privateDir, 'tenant_a', 'm.sales', 'erp_comment_img.jpg'), 'utf8')).toBe('comment-img');
    expect(fs.existsSync(path.join(privateDir, 'tenant_a', 'm.sales', 'img_public.png'))).toBe(false);

    // Verify DB updates
    expect(JSON.parse(db.getRow('tenant_a', 'transactions', 1)!.attachments)).toEqual([
      '/api/files/tenant_a/m.finance/erp_tx.pdf',
    ]);
    expect(db.getRow('tenant_a', 'transactions', 1)!.vat_invoice_url).toBe(
      '/api/files/tenant_a/m.finance/erp_vat.pdf',
    );
    expect(JSON.parse(db.getRow('tenant_a', 'sales_deliveries', 1)!.attachments)).toEqual([
      '/api/files/tenant_a/m.sales/erp_pod.jpg',
    ]);
    expect(db.getRow('tenant_a', 'pfo_milestones', 1)!.evidence_photo_url).toBe(
      '/api/files/tenant_a/m.production/erp_ms.jpg',
    );
    expect(db.getRow('tenant_a', 'pfo_qc_records', 1)!.attachment_url).toBe(
      '/api/files/tenant_a/m.production/erp_qc.pdf',
    );
    expect(db.getRow('tenant_a', 'candidates', 1)!.cv_url).toBe(
      '/api/files/tenant_a/m.hr/erp_cv.pdf',
    );
    expect(db.getRow('tenant_a', 'sales_orders', 1)!.sample_image_url).toBe(
      '/api/files/tenant_a/m.sales/erp_sample.png',
    );
    expect(db.getRow('tenant_a', 'sales_orders', 1)!.approved_sample_images).toBe(
      '/api/files/tenant_a/m.sales/erp_sample.png,/uploads/tenant_a/img_public.png',
    );
    expect(db.getRow('tenant_a', 'sales_orders', 1)!.contract_variables).toEqual({
      appendixImages: ['/api/files/tenant_a/m.sales/erp_appendix.pdf'],
      sign_date: '01/01/2026',
    });
    expect(db.getRow('tenant_a', 'sales_orders', 1)!.contract_html).toBe(
      '<p><img src="/api/files/tenant_a/m.sales/erp_appendix.pdf"></p>',
    );
    expect(db.getRow('tenant_a', 'design_orders', 1)!.design_files).toEqual([
      { url: '/api/files/tenant_a/m.sales/erp_design_1.png', name: 'd1.png' },
    ]);
    expect(db.getRow('tenant_a', 'design_orders', 1)!.final_design_file).toBe(
      '/api/files/tenant_a/m.sales/erp_design_final.ai',
    );
    expect(db.getRow('tenant_a', 'design_order_items', 1)!.finalized_design_file).toBe(
      '/api/files/tenant_a/m.sales/erp_face.png',
    );
    expect(db.getRow('tenant_a', 'print_designs', 1)!.tech_pack).toEqual({
      faces: [{ id: 'f1', logoUrl: '/api/files/tenant_a/m.sales/erp_logo.png' }],
    });
    expect(db.getRow('tenant_a', 'print_designs', 1)!.layout_image_url).toBe(
      '/api/files/tenant_a/m.sales/erp_layout.png',
    );
    expect(db.getRow('tenant_a', 'print_samples', 1)!.result_image_url).toBe(
      '/api/files/tenant_a/m.sales/erp_print_sample.png',
    );
    expect(db.getRow('tenant_a', 'customer_logos', 1)!.image_url).toBe(
      '/api/files/tenant_a/m.sales/erp_logo.png',
    );
    expect(db.getRow('tenant_a', 'sales_comments', 1)!.content).toBe(
      '<p>Xem ảnh: <img src="/api/files/tenant_a/m.sales/erp_comment_img.jpg"></p>',
    );
    expect(db.getRow('tenant_a', 'customer_comments', 1)!.content).toBe(
      '<p><img src="/api/files/tenant_a/m.sales/erp_comment_img.jpg"></p>',
    );
    expect(db.getRow('tenant_a', 'discussions', 1)!.content).toBe(
      '<p><img src="/uploads/tenant_a/erp_disc_img.jpg"></p>',
    );
    expect(db.getRow('tenant_a', 'discussion_comments', 1)!.content).toBe(
      '<p><img src="/uploads/tenant_a/erp_disc_img.jpg"></p>',
    );

    // Run 2 (Idempotency)
    const updatesBeforeRun2 = db.updateQueries.length;
    const run2 = await migratePrivateUploads(db, {
      tenant: 'tenant_a',
      apply: true,
      deleteSource: false,
      batchSize: 2,
      uploadsDir,
      privateDir,
    });

    expect(db.updateQueries.length).toBe(updatesBeforeRun2);
    expect(run2.tenants[0].totals.rowsEligible).toBe(0);
    expect(run2.tenants[0].totals.filesEligible).toBe(0);
    expect(run2.tenants[0].totals.filesAlreadyPrivate).toBeGreaterThan(0);
  });

  it('skips and reports cross-tenant URLs and non-erp URLs without modifying DB or files', async () => {
    await writeUpload('tenant_b/erp_other.pdf', 'other-tenant-secret');
    await writeUpload('erp_default.pdf', 'default-secret');
    await writeUpload('tenant_a/photo_public.png', 'public-photo');

    const db = new InMemoryMigrationDb({
      tenant_a: {
        transactions: [
          {
            id: 1,
            attachments: JSON.stringify([
              '/uploads/tenant_b/erp_other.pdf',
              '/uploads/erp_default.pdf',
              '/uploads/tenant_a/photo_public.png',
            ]),
            vat_invoice_url: '/uploads/tenant_b/erp_other.pdf',
          },
        ],
        sales_orders: [],
      },
      public: {
        candidates: [
          { id: 1, cv_url: '/uploads/tenant_a/erp_other.pdf' },
        ],
        sales_orders: [],
      },
    });

    // Discover all tenants automatically when --tenant is omitted
    const report = await migratePrivateUploads(db, {
      apply: true,
      deleteSource: false,
      batchSize: 50,
      uploadsDir,
      privateDir,
    });

    expect(report.tenants.map((t) => t.tenantId)).toEqual(['default', 'tenant_a']);
    expect(db.updateQueries).toHaveLength(0);

    const tenantAReport = report.tenants.find((t) => t.tenantId === 'tenant_a')!;
    expect(tenantAReport.totals.skippedCrossTenant).toBe(3);
    expect(tenantAReport.totals.skippedNonErp).toBe(1);
    expect(fs.existsSync(path.join(privateDir, 'tenant_b', 'm.finance', 'erp_other.pdf'))).toBe(false);
    expect(fs.existsSync(path.join(privateDir, 'm.finance', 'erp_default.pdf'))).toBe(false);

    const defaultReport = report.tenants.find((t) => t.tenantId === 'default')!;
    expect(defaultReport.totals.skippedCrossTenant).toBe(1);
  });

  it('reports missing files on disk and does NOT modify DB', async () => {
    await writeUpload('erp_present.pdf', 'present-bytes');

    const db = new InMemoryMigrationDb({
      public: {
        transactions: [
          {
            id: 1,
            attachments: JSON.stringify(['/uploads/erp_present.pdf', '/uploads/erp_missing.pdf']),
            vat_invoice_url: '/uploads/erp_missing_vat.pdf',
          },
        ],
        sales_orders: [],
      },
    });

    const report = await migratePrivateUploads(db, {
      tenant: 'default',
      apply: true,
      deleteSource: false,
      batchSize: 100,
      uploadsDir,
      privateDir,
    });

    const t = report.tenants[0];
    expect(t.totals.filesMissing).toBe(2);
    expect(t.missingFiles).toHaveLength(2);
    expect(t.missingFiles.map((m) => m.url)).toEqual([
      '/uploads/erp_missing.pdf',
      '/uploads/erp_missing_vat.pdf',
    ]);

    // Single-URL missing column is untouched
    expect(db.getRow('public', 'transactions', 1)!.vat_invoice_url).toBe(
      '/uploads/erp_missing_vat.pdf',
    );
    // In mixed array, present file migrated and missing file URL preserved
    expect(JSON.parse(db.getRow('public', 'transactions', 1)!.attachments)).toEqual([
      '/api/files/m.finance/erp_present.pdf',
      '/uploads/erp_missing.pdf',
    ]);
  });

  it('deletes source files only with --apply --delete-source after DB commit, and rolls back safely on DB error', async () => {
    const srcOk = await writeUpload('erp_del_ok.pdf', 'delete-me');
    const srcFail = await writeUpload('erp_fail.pdf', 'keep-me');

    const dbOk = new InMemoryMigrationDb({
      public: {
        candidates: [{ id: 1, cv_url: '/uploads/erp_del_ok.pdf' }],
        sales_orders: [],
      },
    });

    const okReport = await migratePrivateUploads(dbOk, {
      tenant: 'default',
      apply: true,
      deleteSource: true,
      batchSize: 100,
      uploadsDir,
      privateDir,
    });

    expect(okReport.tenants[0].sourceFilesDeleted).toBe(1);
    expect(fs.existsSync(srcOk)).toBe(false);
    expect(fs.readFileSync(path.join(privateDir, 'm.hr', 'erp_del_ok.pdf'), 'utf8')).toBe('delete-me');

    const dbFail = new InMemoryMigrationDb({
      public: {
        candidates: [{ id: 1, cv_url: '/uploads/erp_fail.pdf' }],
        sales_orders: [],
      },
    });
    dbFail.failOnUpdateTable = 'candidates';

    await expect(
      migratePrivateUploads(dbFail, {
        tenant: 'default',
        apply: true,
        deleteSource: true,
        batchSize: 100,
        uploadsDir,
        privateDir,
      }),
    ).rejects.toThrow('Simulated DB failure on candidates');

    expect(dbFail.rollbackCount).toBe(1);
    expect(fs.existsSync(srcFail)).toBe(true);
    expect(dbFail.getRow('public', 'candidates', 1)!.cv_url).toBe('/uploads/erp_fail.pdf');
  });
});
