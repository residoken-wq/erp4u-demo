import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { QcTemplateAssignment, QcTemplateTargetType } from './entities/qc-template-assignment.entity';
import { QcInspectionLevel, QcSamplingMethod, QcTemplate, QcTemplateScope } from './entities/qc-template.entity';

export interface QcTemplateRequest {
  scope: QcTemplateScope;
  materialId?: number;
  productId?: number;
  supplierId?: number;
}

const FALLBACK_TEMPLATE = {
  id: null,
  sampling_method: QcSamplingMethod.AQL,
  inspection_level: 'II',
  aql_critical: 0,
  aql_major: 2.5,
  aql_minor: 4,
  fixed_percent: null,
} as const;

export interface QcTemplateResolution {
  template: QcTemplate | (typeof FALLBACK_TEMPLATE & { scope: QcTemplateScope });
  inspectionLevel: QcInspectionLevel;
  source: 'SUPPLIER_ITEM' | 'ITEM' | 'CATEGORY' | 'SUPPLIER' | 'DEFAULT' | 'FALLBACK';
}

interface AssignmentTarget {
  type: QcTemplateTargetType;
  id?: number;
  key?: string;
}

@Injectable()
export class QcTemplateResolver {
  constructor(
    @InjectRepository(QcTemplateAssignment)
    private readonly assignments: Repository<QcTemplateAssignment>,
  ) {}

  async resolve(
    { scope, materialId, productId, supplierId }: QcTemplateRequest,
    manager?: EntityManager,
  ): Promise<QcTemplateResolution> {
    const assignments = manager?.getRepository(QcTemplateAssignment) ?? this.assignments;
    const items: AssignmentTarget[] = [
      { type: QcTemplateTargetType.MATERIAL, id: materialId },
      { type: QcTemplateTargetType.PRODUCT, id: productId },
    ].filter(item => item.id != null);
    // When both IDs are available, resolve the item matching the inspection scope first within each priority.
    if (scope !== QcTemplateScope.MATERIAL) items.reverse();

    if (supplierId != null) {
      for (const item of items) {
        const match = await this.findAssignment(assignments, item, 'SUPPLIER_ITEM', supplierId);
        if (match) return match;
      }
    }

    for (const item of items) {
      const match = await this.findAssignment(assignments, item, 'ITEM');
      if (match) return match;
    }

    for (const item of items) {
      const category = await this.findCategory(assignments.manager, item);
      if (category) {
        const match = await this.findAssignment(assignments, category, 'CATEGORY');
        if (match) return match;
      }
    }

    if (supplierId != null) {
      const match = await this.findAssignment(assignments, { type: QcTemplateTargetType.SUPPLIER, id: supplierId }, 'SUPPLIER');
      if (match) return match;
    }

    const template = await assignments.manager.getRepository(QcTemplate).findOneBy({
      scope, is_default: true, is_active: true,
    });
    if (template) return { template, inspectionLevel: template.inspection_level, source: 'DEFAULT' };

    return {
      template: { ...FALLBACK_TEMPLATE, scope },
      inspectionLevel: FALLBACK_TEMPLATE.inspection_level,
      source: 'FALLBACK',
    };
  }

  private async findAssignment(
    assignments: Repository<QcTemplateAssignment>,
    target: AssignmentTarget,
    source: QcTemplateResolution['source'],
    supplierId?: number,
  ): Promise<QcTemplateResolution | null> {
    const match = await assignments.findOne({
      where: {
        target_type: target.type,
        target_id: target.id ?? 0,
        target_key: target.key ?? '',
        supplier_id: supplierId ?? 0,
        template: { is_active: true },
      },
      relations: { template: true },
    });

    if (!match) return null;
    return {
      template: match.template,
      inspectionLevel: match.inspection_level_override ?? match.template.inspection_level,
      source,
    };
  }

  private async findCategory(manager: EntityManager, item: AssignmentTarget): Promise<AssignmentTarget | null> {
    if (item.type === QcTemplateTargetType.MATERIAL) {
      const material = await manager.getRepository<{ id: number; category: string | null }>('Material').findOne({
        select: { category: true },
        where: { id: item.id },
      });
      return material?.category ? { type: QcTemplateTargetType.MATERIAL_CATEGORY, key: material.category } : null;
    }

    const product = await manager.getRepository<{ id: number; category_id: number | null }>('Product').findOne({
      select: { category_id: true },
      where: { id: item.id },
    });
    return product?.category_id != null ? { type: QcTemplateTargetType.PRODUCT_CATEGORY, id: product.category_id } : null;
  }
}
