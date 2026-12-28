import { BadRequestException, ConflictException, ValidationPipe } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { EntityManager, FindOperator, Repository } from 'typeorm';
import { RBAC_KEY } from '../../auth/permissions.decorator';
import { PackageKey } from '../../common/packages/package.registry';
import { REQUIRES_PACKAGE_KEY } from '../../common/packages/requires-package.decorator';
import type { PurchaseReturnsService } from '../../inventory/purchase-returns.service';
import { planSampling } from '../aql/sampling.service';
import { QcTemplateAssignment, QcTemplateTargetType } from '../entities/qc-template-assignment.entity';
import { QcCriterionCheckType, QcTemplateCriterion } from '../entities/qc-template-criterion.entity';
import { QcSamplingMethod, QcTemplate, QcTemplateScope } from '../entities/qc-template.entity';
import { QcCheckResult, QualityInspectionCheck } from '../entities/quality-inspection-check.entity';
import { QualityInspectionLine } from '../entities/quality-inspection-line.entity';
import { DefectSeverity } from '../qc-defect-item.entity';
import { QcReceiptInspectionsService } from '../qc-receipt-inspections.service';
import { QcTemplateResolver } from '../qc-template-resolver.service';
import { QcTemplateAssignmentsController, QcTemplatesController } from '../qc-templates.controller';
import { QcTemplatesService } from '../qc-templates.service';
import { QCController } from '../qc.controller';
import { ConfirmQcInspectionDto, QcTemplateAssignmentQuery, ResolveQcTemplateDto, SaveQcTemplateDto } from '../qc.dto';
import { QCService } from '../qc.service';
import { QcFinalResult, QCStatus, QualityInspection } from '../quality-inspection.entity';

function memoryRepository<T extends { id: number }>() {
  const rows: T[] = [];
  let nextId = 1;
  const matches = (row: T, where: Partial<T>) => Object.entries(where).every(([key, value]) => {
    if (value instanceof FindOperator) {
      if (value.type === 'in') return value.value.includes(row[key]);
      if (value.type === 'not') return row[key] !== value.value;
      if (value.type === 'like') return row[key].startsWith(value.value.slice(0, -1));
    }
    return row[key] === value;
  });
  const findBy = (where: Partial<T>) => rows.filter(row => matches(row, where)).map(row => ({ ...row }));
  const saveOne = (data: T) => {
    const saved = { ...data, id: data.id ?? nextId++ };
    const index = rows.findIndex(row => row.id === saved.id);
    if (index < 0) rows.push(saved);
    else rows[index] = saved;
    return { ...saved };
  };
  return {
    rows,
    create: jest.fn(data => ({ ...data })),
    save: jest.fn(data => Array.isArray(data) ? data.map(saveOne) : saveOne(data)),
    find: jest.fn(({ where = {} } = {}) => findBy(where)),
    findBy: jest.fn(findBy),
    findOne: jest.fn(({ where }) => findBy(where)[0] ?? null),
    findOneBy: jest.fn(where => findBy(where)[0] ?? null),
    existsBy: jest.fn(where => findBy(where).length > 0),
    update: jest.fn((where, data) => rows.filter(row => matches(row, where)).forEach(row => Object.assign(row, data))),
    delete: jest.fn((ids: number | number[]) => {
      const toDelete = rows.filter(row => [ids].flat().includes(row.id));
      for (const row of toDelete) rows.splice(rows.indexOf(row), 1);
      return { affected: toDelete.length };
    }),
  };
}

function fixtures() {
  const inspections = memoryRepository<QualityInspection>();
  const lines = memoryRepository<QualityInspectionLine>();
  const checks = memoryRepository<QualityInspectionCheck>();
  const templates = memoryRepository<QcTemplate>();
  const criteria = memoryRepository<QcTemplateCriterion>();
  const assignments = memoryRepository<QcTemplateAssignment>();
  const receipt = {
    id: 20, po_id: 25, pfo_id: null, status: 'COMPLETED', purchase_order: { supplier_id: 30 },
    items: [
      { id: 41, quantity: '50.25', material_id: 71, material: { unit: 'm' } },
      { id: 42, quantity: '100.10', material_id: 72, material: { unit: 'kg' } },
      { id: 43, quantity: '100.30', material_id: 73, material: { unit: 'm' } },
    ],
  };
  const receipts = { findOne: jest.fn().mockResolvedValue(receipt), find: jest.fn().mockResolvedValue([receipt]) };
  const repositories = new Map<unknown, unknown>([
    [QualityInspection, inspections], [QualityInspectionLine, lines], [QualityInspectionCheck, checks],
    [QcTemplate, templates], [QcTemplateCriterion, criteria], [QcTemplateAssignment, assignments],
    ['GoodsReceipt', receipts],
  ]);
  const manager = {
    connection: { options: { type: 'postgres' } },
    query: jest.fn(),
    getRepository: jest.fn((target: unknown) => {
      if (!repositories.has(target)) throw new Error(`Unexpected repository: ${String(target)}`);
      return repositories.get(target);
    }),
    transaction: jest.fn((action: (tx: EntityManager) => unknown) => action(manager as unknown as EntityManager)),
  };
  const inspectionRepo = { ...inspections, manager } as unknown as Repository<QualityInspection>;
  const templateRepo = { ...templates, manager } as unknown as Repository<QcTemplate>;
  const assignmentRepo = assignments as unknown as Repository<QcTemplateAssignment>;
  return {
    inspections, lines, checks, templates, criteria, assignments, receipt, receipts, manager,
    inspectionRepo, templatesService: new QcTemplatesService(templateRepo, assignmentRepo),
  };
}

const criterion = {
  name: 'Ngoại quan mẫu', check_type: QcCriterionCheckType.VISUAL, default_severity: DefectSeverity.MINOR,
};

describe('QC templates API', () => {
  const templateBody = {
    code: 'QC-DEMO-1', name: 'Bộ kiểm mẫu', scope: QcTemplateScope.MATERIAL,
    sampling_method: QcSamplingMethod.AQL, is_default: true, criteria: [criterion],
  };

  it('supplies AQL defaults and switches the scope default when another template is selected', async () => {
    const { templatesService } = fixtures();
    const first = await templatesService.create(templateBody);
    const second = await templatesService.create({ ...templateBody, code: 'QC-DEMO-2' });
    expect(first).toMatchObject({ aql_critical: 0, aql_major: 2.5, aql_minor: 4, criteria: [criterion] });
    await expect(templatesService.list()).resolves.toMatchObject([
      { id: first.id, is_default: false }, { id: second.id, is_default: true },
    ]);
    await expect(templatesService.deactivate(second.id)).resolves.toMatchObject({ is_active: false, is_default: false });
  });

  it('edits descriptive fields on used criteria, replaces unused criteria, and rejects removal of a used criterion', async () => {
    const { templatesService, checks } = fixtures();
    const template = await templatesService.create({
      ...templateBody, criteria: [criterion, { ...criterion, name: 'Tiêu chí cũ' }],
    });
    const [used, unused] = template.criteria;
    await checks.save({ criterion_id: used.id });
    const edited = await templatesService.update(template.id, {
      criteria: [{ ...criterion, id: used.id, name: 'Tên mới', spec: 'Quy cách mẫu', tolerance: '1 mm', sort_order: 2 }, criterion],
    });
    expect(edited.criteria).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: used.id, name: 'Tên mới', spec: 'Quy cách mẫu', tolerance: '1 mm', sort_order: 2 }),
    ]));
    expect(edited.criteria.map(item => item.id)).not.toContain(unused.id);
    await expect(templatesService.update(template.id, { criteria: [criterion] }))
      .rejects.toThrow('Tiêu chí đã có kết quả kiểm — hãy tạo bộ tiêu chí mới');
  });

  it('validates sampling fields and requires a percentage for a fixed sampling template', async () => {
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    const metadata = { type: 'body' as const, metatype: SaveQcTemplateDto };
    await expect(pipe.transform({ ...templateBody, aql_major: 3 }, metadata)).rejects.toBeInstanceOf(BadRequestException);
    await expect(pipe.transform({ ...templateBody, inspection_level: 'IV' }, metadata)).rejects.toBeInstanceOf(BadRequestException);
    await expect(pipe.transform({ ...templateBody, fixed_percent: 101 }, metadata)).rejects.toBeInstanceOf(BadRequestException);
    const { templatesService } = fixtures();
    await expect(templatesService.create({ ...templateBody, sampling_method: QcSamplingMethod.FIXED_PERCENT }))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('filters assignments by validated template id and keeps the unfiltered list', async () => {
    const { templatesService, assignments } = fixtures();
    const pipe = new ValidationPipe({ transform: true, whitelist: true });
    const metadata = { type: 'query' as const, metatype: QcTemplateAssignmentQuery };
    const query = await pipe.transform({ template_id: '2', target_key: ' demo ' }, metadata);
    await expect(pipe.transform({ template_id: '0' }, metadata)).rejects.toBeInstanceOf(BadRequestException);
    const rows = [{ id: 1, template_id: 1, target_key: 'demo' }, { id: 2, template_id: 2, target_key: 'demo' }];
    await assignments.save(rows);
    expect(await templatesService.listAssignments(query)).toEqual([rows[1]]);
    expect(await templatesService.listAssignments({})).toEqual(rows);
  });

  it('stores assignment sentinels, lists by target, and translates a unique-key failure', async () => {
    const { templatesService, assignments } = fixtures();
    const template = await templatesService.create(templateBody);
    const assignment = { target_type: QcTemplateTargetType.MATERIAL_CATEGORY, target_key: '  Nhóm demo  ', template_id: template.id };
    const saved = await templatesService.createAssignment(assignment);
    expect(saved).toMatchObject({ target_id: 0, target_key: 'Nhóm demo', supplier_id: 0 });
    const listed = await templatesService.listAssignments({ target_type: assignment.target_type, target_key: ' Nhóm demo ' });
    expect(listed).toEqual([saved]);
    assignments.save.mockImplementationOnce(() => {
      throw Object.assign(new Error('duplicate target'), { code: '23505', constraint: 'UQ_qc_template_assignments_target' });
    });
    await expect(templatesService.createAssignment(assignment)).rejects.toBeInstanceOf(ConflictException);
    await expect(templatesService.deleteAssignment(saved.id)).resolves.toEqual({ success: true });
  });

  it('forwards the validated resolve query to the existing priority resolver', async () => {
    const { templatesService } = fixtures();
    const resolver = { resolve: jest.fn() };
    const controller = new QcTemplatesController(templatesService, resolver as unknown as QcTemplateResolver);
    const query = await new ValidationPipe({ transform: true }).transform({
      scope: QcTemplateScope.MATERIAL, material_id: '71', supplier_id: '30',
    }, { type: 'query', metatype: ResolveQcTemplateDto });
    await controller.resolve(query);
    expect(resolver.resolve).toHaveBeenCalledWith({
      scope: QcTemplateScope.MATERIAL, materialId: 71, productId: undefined, supplierId: 30,
    });
  });

  it.each([
    [QcTemplatesController, { list: 'view', resolve: 'view', detail: 'view', create: 'update', update: 'update', deactivate: 'update' }],
    [QcTemplateAssignmentsController, { list: 'view', create: 'update', delete: 'update' }],
    [QCController, { createFromReceipt: 'create', saveResults: 'create', confirm: 'update', createReturnDraft: 'update' }],
  ] as const)('requires the production package and permission for new routes on %p', (controller, routes) => {
    expect(Reflect.getMetadata(REQUIRES_PACKAGE_KEY, controller)).toBe(PackageKey.PRODUCTION);
    for (const [method, action] of Object.entries(routes)) {
      expect(Reflect.hasMetadata(PATH_METADATA, controller.prototype[method])).toBe(true);
      expect(Reflect.getMetadata(RBAC_KEY, controller.prototype[method]))
        .toEqual({ tier: 'PERM', any: [{ module: 'PRODUCTION', action }] });
    }
  });
});

describe('QC receipt inspections API', () => {
  const request = { goods_receipt_id: 20, scope: QcTemplateScope.MATERIAL, client_request_id: 'demo-20' };
  const counts = { defects_critical: 0, defects_major: 0, defects_minor: 0 };

  function setup() {
    const data = fixtures();
    data.criteria.save({ ...criterion, template_id: 21, is_required: true });
    const methods = [QcSamplingMethod.AQL, QcSamplingMethod.FULL_100, QcSamplingMethod.FIXED_PERCENT];
    const resolver = {
      resolve: jest.fn(({ materialId }) => ({
        template: {
          id: materialId - 50, sampling_method: methods[materialId - 71], aql_critical: '0',
          aql_major: '2.5', aql_minor: '4', fixed_percent: materialId === 73 ? '12.50' : null,
        },
        inspectionLevel: 'II',
      })),
    };
    const purchaseReturns = { createDraft: jest.fn().mockResolvedValue({ id: 101 }) };
    const service = new QcReceiptInspectionsService(
      data.inspectionRepo, resolver as unknown as QcTemplateResolver, purchaseReturns as unknown as PurchaseReturnsService,
    );
    return { ...data, resolver, service, purchaseReturns };
  }

  async function fillResults(service: QcReceiptInspectionsService) {
    const inspection = await service.createFromReceipt(request);
    const [first, second, third] = inspection.lines;
    await service.saveResults(inspection.id, first.id, { ...counts, checks: [{ criterion_id: 1, result: QcCheckResult.PASS }] });
    await service.saveResults(inspection.id, third.id, { ...counts, checks: [] });
    return service.saveResults(inspection.id, second.id, { ...counts, defects_critical: 1, checks: [] });
  }

  it.each([QcFinalResult.REJECT, QcFinalResult.CONDITIONAL_ACCEPT, QcFinalResult.SORTING])(
    'requests the same vendor return draft with only the rejected receipt quantities for %s',
    async result => {
      const { service, lines, purchaseReturns } = setup();
      const inspection = await fillResults(service);
      await expect(service.createReturnDraft(inspection.id)).rejects.toBeInstanceOf(BadRequestException);

      const rejectedLine = inspection.lines[1];
      await service.confirm(inspection.id, {
        result,
        override_reason: 'Kết quả kiểm tra mẫu',
        lines: inspection.lines.map(line => ({
          line_id: line.id,
          accepted_qty: line.id === rejectedLine.id ? 98.85 : line.lot_qty,
          rejected_qty: line.id === rejectedLine.id ? 1.25 : 0,
        })),
      }, 77);
      // PostgreSQL returns numeric columns as strings.
      lines.update({ id: rejectedLine.id }, { rejected_qty: '1.250' });

      const actor = { username: 'qc-demo' };
      await expect(service.createReturnDraft(inspection.id, actor)).resolves.toEqual({ purchase_return_id: 101 });
      await expect(service.createReturnDraft(inspection.id, actor)).resolves.toEqual({ purchase_return_id: 101 });
      const draftRequest = {
        client_request_id: `qc-return-${inspection.id}`,
        return_type: 'VENDOR_RETURN',
        po_id: 25,
        goods_receipt_id: 20,
        supplier_id: 30,
        reason: `Loại sau QC ${inspection.code}`,
        items: [{ goods_receipt_item_id: 42, quantity: 1.25 }],
      };
      expect(purchaseReturns.createDraft.mock.calls).toEqual([[draftRequest, actor], [draftRequest, actor]]);
    },
  );

  it.each([
    [QcFinalResult.ACCEPT, 1],
    [QcFinalResult.REJECT, 0],
  ])(
    'refuses a return for %s with %s rejected units per line',
    async (result, rejected_qty) => {
      const { service, purchaseReturns } = setup();
      const inspection = await fillResults(service);
      await service.confirm(inspection.id, {
        result,
        override_reason: 'Kết quả kiểm tra mẫu',
        lines: inspection.lines.map(line => ({
          line_id: line.id, accepted_qty: line.lot_qty - rejected_qty, rejected_qty,
        })),
      }, 77);
      await expect(service.createReturnDraft(inspection.id)).rejects.toBeInstanceOf(BadRequestException);
      expect(purchaseReturns.createDraft).not.toHaveBeenCalled();
    },
  );

  it('stores the received quantities, all three sample plans, and the largest plan on the header', async () => {
    const { service, resolver } = setup();
    const inspection = await service.createFromReceipt(request);
    const [first, second, third] = inspection.lines;
    const aql = planSampling({ lotQty: 51, level: 'II', aql: { critical: 0, major: 2.5, minor: 4 } });
    expect(first).toMatchObject({ lot_qty: 50.25, uom: 'm', sample_size: aql.sampleSize });
    expect(second).toMatchObject({ lot_qty: 100.1, uom: 'kg', sample_size: 101 });
    expect(third).toMatchObject({ lot_qty: 100.3, sample_size: 13 });
    expect(inspection).toMatchObject({
      template_id: 22, sampling_method: QcSamplingMethod.FULL_100, sample_size: 101, inspection_level: 'II',
      aql_critical: 0, aql_major: 2.5, aql_minor: 4, code_letter: null,
      sampling_plan: { scope: QcTemplateScope.MATERIAL, lines: {
        [first.id]: { ...aql, goods_receipt_item_id: 41 },
        [second.id]: { fullInspection: true, sampleSize: 101 },
        [third.id]: { fixed_percent: 12.5, sampleSize: 13 },
      } },
    });
    expect(resolver.resolve).toHaveBeenCalledWith(expect.objectContaining({ materialId: 71, supplierId: 30 }), expect.anything());
  });

  it('replays a matching client request and rejects key reuse or a second request for the receipt', async () => {
    const { service, receipts, inspections, manager } = setup();
    const first = await service.createFromReceipt(request);
    await expect(service.createFromReceipt(request)).resolves.toEqual(first);
    await expect(service.createFromReceipt({ ...request, scope: QcTemplateScope.PRODUCT })).rejects.toBeInstanceOf(ConflictException);
    await expect(service.createFromReceipt({ ...request, client_request_id: 'another-demo' })).rejects.toBeInstanceOf(ConflictException);
    expect(receipts.findOne).toHaveBeenCalledTimes(1);
    expect(inspections.rows).toHaveLength(1);
    expect(manager.query.mock.calls).toEqual(expect.arrayContaining([
      [expect.stringContaining('pg_advisory_xact_lock'), [15, 'request:demo-20']],
      [expect.stringContaining('pg_advisory_xact_lock'), [15, 'receipt:20']],
    ]));
  });

  it('rejects missing and foreign checks, stores measurement details and updates line suggestions', async () => {
    const { service } = setup();
    const inspection = await service.createFromReceipt(request);
    const first = inspection.lines[0];
    await expect(service.saveResults(inspection.id, first.id, { ...counts, checks: [] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.saveResults(inspection.id, first.id, {
      ...counts, checks: [{ criterion_id: 2, result: QcCheckResult.PASS }],
    })).rejects.toBeInstanceOf(BadRequestException);
    const result = await service.saveResults(inspection.id, first.id, {
      ...counts, defects_critical: 1,
      checks: [{ criterion_id: 1, result: QcCheckResult.FAIL, measured_value: '12 mm', note: 'Dữ liệu mẫu' }],
    });
    expect(result).toMatchObject({
      suggested_result: 'REJECT',
      suggested_reason: expect.stringContaining('Lỗi nghiêm trọng'),
      status: QCStatus.IN_PROGRESS,
    });
    expect(result.final_result).toBeFalsy();
    expect(result.confirmed_at).toBeFalsy();
    expect(result.lines[0]).toMatchObject({
      suggested_result: 'REJECT', checks: [{ criterion_id: 1, result: 'FAIL', measured_value: '12 mm', note: 'Dữ liệu mẫu' }],
    });
    const edited = await service.saveResults(inspection.id, first.id, { ...counts, checks: [
      { criterion_id: 1, result: QcCheckResult.PASS },
    ] });
    expect(edited.lines[0]).toMatchObject({ suggested_result: 'ACCEPT', checks: [{ result: 'PASS' }] });
    expect(edited.lines[0].checks).toHaveLength(1);
  });

  it('requires reasons and valid quantity splits, records the confirmer and locks both workflows', async () => {
    const { service, inspectionRepo } = setup();
    const inspection = await fillResults(service);
    const lines = inspection.lines.map(line => ({ line_id: line.id, accepted_qty: 0, rejected_qty: line.lot_qty }));
    lines[1].accepted_qty = 0.1;
    lines[1].rejected_qty = 100;
    const confirmation: ConfirmQcInspectionDto = { result: QcFinalResult.SORTING, lines };
    await expect(service.confirm(inspection.id, confirmation, 77)).rejects.toThrow('Cần nhập lý do');
    await expect(service.confirm(inspection.id, { ...confirmation, result: QcFinalResult.CONDITIONAL_ACCEPT, override_reason: ' ' }, 77))
      .rejects.toThrow('Cần nhập lý do');
    await expect(service.confirm(inspection.id, {
      ...confirmation, override_reason: 'Kiểm lại mẫu', lines: [{ ...lines[0], rejected_qty: 0 }, ...lines.slice(1)],
    }, 77)).rejects.toThrow('phải bằng số lượng thực nhập');

    const confirmed = await service.confirm(inspection.id, { ...confirmation, override_reason: ' Kiểm lại mẫu ' }, 77);
    expect(confirmed).toMatchObject({
      final_result: QcFinalResult.SORTING, confirmed_by: 77, confirmed_at: expect.any(Date),
      status: QCStatus.FAILED, suggested_result: 'REJECT', override_reason: 'Kiểm lại mẫu',
      note: expect.stringContaining('REJECT → SORTING'),
      lines: lines.map(line => ({ id: line.line_id, accepted_qty: line.accepted_qty, rejected_qty: line.rejected_qty })),
    });
    await expect(service.saveResults(inspection.id, lines[0].line_id, { ...counts, checks: [] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.confirm(inspection.id, confirmation, 77)).rejects.toBeInstanceOf(BadRequestException);
    const legacy = new QCService(inspectionRepo);
    await expect(legacy.startInspection(inspection.id)).rejects.toBeInstanceOf(BadRequestException);
    await expect(legacy.completeInspection(inspection.id, {})).rejects.toBeInstanceOf(BadRequestException);
    await expect(legacy.addDefect(inspection.id, {})).rejects.toBeInstanceOf(BadRequestException);
    await expect(legacy.removeDefect(inspection.id, 1)).rejects.toBeInstanceOf(BadRequestException);
    await expect(legacy.deleteInspection(inspection.id)).rejects.toBeInstanceOf(BadRequestException);
  });
});
