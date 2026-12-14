import { FindOneOptions, FindOperator, FindOptionsWhere, Repository } from 'typeorm';
import { QcTemplateAssignment, QcTemplateTargetType as TargetType } from '../entities/qc-template-assignment.entity';
import { QcSamplingMethod, QcTemplate, QcTemplateScope } from '../entities/qc-template.entity';
import { QcTemplateResolver } from '../qc-template-resolver.service';

describe('QcTemplateResolver', () => {
  const request = { scope: QcTemplateScope.MATERIAL, materialId: 12, supplierId: 34 };
  const materialCategory = 'Nhóm vật tư Demo';
  let resolver: QcTemplateResolver;
  let assignments: QcTemplateAssignment[];
  let templates: QcTemplate[];
  let materialRepo: { findOne: jest.Mock };
  let productRepo: { findOne: jest.Mock };

  function template(id: number, values: Partial<QcTemplate> = {}): QcTemplate {
    return Object.assign(new QcTemplate(), {
      id, scope: QcTemplateScope.MATERIAL, is_active: true, is_default: false,
      sampling_method: QcSamplingMethod.AQL, inspection_level: 'I',
    }, values);
  }

  function assign(
    targetType: TargetType,
    assignedTemplate: QcTemplate,
    values: Partial<QcTemplateAssignment> = {},
  ) {
    assignments.push(Object.assign(new QcTemplateAssignment(), {
      target_type: targetType,
      target_id: 0,
      target_key: '',
      supplier_id: 0,
      inspection_level_override: null,
      template: assignedTemplate,
    }, values));
  }

  beforeEach(() => {
    assignments = [];
    templates = [];
    materialRepo = { findOne: jest.fn().mockResolvedValue({ category: materialCategory }) };
    productRepo = { findOne: jest.fn().mockResolvedValue({ category_id: 56, category: 'Tên nhóm cũ' }) };
    const templateRepo = {
      findOneBy: jest.fn((where: FindOptionsWhere<QcTemplate>) => templates.find(row =>
        row.scope === where.scope && row.is_default === where.is_default && row.is_active === where.is_active,
      ) ?? null),
    };
    const assignmentRepo = {
      findOne: jest.fn(({ where, relations }: FindOneOptions<QcTemplateAssignment>) => {
        expect(relations).toEqual({ template: true });
        const filters = where as FindOptionsWhere<QcTemplateAssignment>;
        const templateFilter = filters.template as FindOptionsWhere<QcTemplate>;
        return assignments.find(row =>
          row.target_type === filters.target_type &&
          (['target_id', 'target_key', 'supplier_id'] as const).every(key => {
            const filter = filters[key];
            return filter instanceof FindOperator ? filter.type === 'isNull' && row[key] === null : row[key] === filter;
          }) &&
          row.template.is_active === templateFilter.is_active,
        ) ?? null;
      }),
      manager: {
        getRepository: jest.fn(target => {
          if (target === 'Material') return materialRepo;
          if (target === 'Product') return productRepo;
          if (target === QcTemplate) return templateRepo;
          throw new Error(`Unexpected repository: ${target}`);
        }),
      },
    };
    resolver = new QcTemplateResolver(assignmentRepo as unknown as Repository<QcTemplateAssignment>);
  });

  it('prefers the supplier and item pair and returns its level override', async () => {
    const pair = template(1);
    assign(TargetType.MATERIAL, template(2), { target_id: 12 });
    assign(TargetType.MATERIAL, pair, { target_id: 12, supplier_id: 34, inspection_level_override: 'S-3' });

    await expect(resolver.resolve(request)).resolves.toEqual({ template: pair, inspectionLevel: 'S-3', source: 'SUPPLIER_ITEM' });
    expect(materialRepo.findOne).not.toHaveBeenCalled();
  });

  it('prefers the item over the category and skips inactive or unrelated supplier assignments', async () => {
    const item = template(1);
    assign(TargetType.MATERIAL, template(2, { is_active: false }), { target_id: 12, supplier_id: 34 });
    assign(TargetType.MATERIAL, template(3), { target_id: 12, supplier_id: 99 });
    assign(TargetType.MATERIAL_CATEGORY, template(4), { target_key: materialCategory });
    assign(TargetType.MATERIAL, item, { target_id: 12 });

    await expect(resolver.resolve(request)).resolves.toEqual({ template: item, inspectionLevel: 'I', source: 'ITEM' });
    expect(materialRepo.findOne).not.toHaveBeenCalled();
  });

  it('resolves the material category by its string key before the supplier', async () => {
    const category = template(1);
    assign(TargetType.MATERIAL, template(2, { is_active: false }), { target_id: 12 });
    assign(TargetType.SUPPLIER, template(3), { target_id: 34 });
    assign(TargetType.MATERIAL_CATEGORY, category, { target_key: materialCategory });

    await expect(resolver.resolve(request)).resolves.toEqual({ template: category, inspectionLevel: 'I', source: 'CATEGORY' });
    expect(materialRepo.findOne).toHaveBeenCalledWith({ select: { category: true }, where: { id: 12 } });
  });

  it('resolves the product category using category_id and applies the assignment override', async () => {
    const category = template(1, { scope: QcTemplateScope.PRODUCT });
    assign(TargetType.PRODUCT_CATEGORY, category, { target_id: 56, inspection_level_override: 'III' });

    await expect(resolver.resolve({ scope: QcTemplateScope.PRODUCT, productId: 78 })).resolves.toEqual({
      template: category, inspectionLevel: 'III', source: 'CATEGORY',
    });
    expect(productRepo.findOne).toHaveBeenCalledWith({ select: { category_id: true }, where: { id: 78 } });
  });

  it('uses the supplier before the scope default when the item has no applicable category', async () => {
    const supplier = template(1);
    materialRepo.findOne.mockResolvedValueOnce(null);
    assign(TargetType.SUPPLIER, supplier, { target_id: 34 });
    templates.push(template(2, { is_default: true }));

    await expect(resolver.resolve(request)).resolves.toEqual({ template: supplier, inspectionLevel: 'I', source: 'SUPPLIER' });
  });

  it('uses only the requested scope default after skipping inactive category and supplier templates', async () => {
    const scopeDefault = template(1, { is_default: true });
    assign(TargetType.MATERIAL_CATEGORY, template(2, { is_active: false }), { target_key: materialCategory });
    assign(TargetType.SUPPLIER, template(3, { is_active: false }), { target_id: 34 });
    templates.push(template(4, { is_default: true, scope: QcTemplateScope.PRODUCT }), scopeDefault);

    await expect(resolver.resolve(request)).resolves.toEqual({ template: scopeDefault, inspectionLevel: 'I', source: 'DEFAULT' });
  });

  it('returns the AQL fallback when the scope default is inactive', async () => {
    templates.push(template(1, { is_default: true, is_active: false }));

    await expect(resolver.resolve({ scope: request.scope })).resolves.toEqual({
      source: 'FALLBACK',
      inspectionLevel: 'II',
      template: {
        id: null, scope: request.scope, sampling_method: QcSamplingMethod.AQL, inspection_level: 'II',
        aql_critical: 0, aql_major: 2.5, aql_minor: 4, fixed_percent: null,
      },
    });
  });

  it('prefers a supplier and item pair over any standalone item when both item IDs are provided', async () => {
    const pair = template(1);
    assign(TargetType.MATERIAL, pair, { target_id: 12, supplier_id: 34 });
    assign(TargetType.PRODUCT, template(2), { target_id: 78 });

    await expect(resolver.resolve({ ...request, scope: QcTemplateScope.OUTSOURCING, productId: 78 }))
      .resolves.toMatchObject({ template: pair, source: 'SUPPLIER_ITEM' });
  });

  it('prefers the product in outsourcing when both items have assignments of the same priority', async () => {
    const product = template(1, { scope: QcTemplateScope.OUTSOURCING });
    assign(TargetType.MATERIAL, template(2), { target_id: 12 });
    assign(TargetType.PRODUCT, product, { target_id: 78 });

    await expect(resolver.resolve({ ...request, scope: QcTemplateScope.OUTSOURCING, productId: 78 }))
      .resolves.toMatchObject({ template: product, source: 'ITEM' });
  });
});
