import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Not, Repository } from 'typeorm';
import { QcTemplateAssignment, QcTemplateTargetType } from './entities/qc-template-assignment.entity';
import { QcTemplateCriterion } from './entities/qc-template-criterion.entity';
import { QcSamplingMethod, QcTemplate } from './entities/qc-template.entity';
import { QualityInspectionCheck } from './entities/quality-inspection-check.entity';
import { CreateQcTemplateAssignmentDto, QcCriterionDto, QcTemplateAssignmentQuery, SaveQcTemplateDto } from './qc.dto';

const USED_CRITERION_MESSAGE = 'Tiêu chí đã có kết quả kiểm — hãy tạo bộ tiêu chí mới';
const CRITERIA_ORDER = { sort_order: 'ASC', id: 'ASC' } as const;

@Injectable()
export class QcTemplatesService {
  constructor(
    @InjectRepository(QcTemplate) private readonly templates: Repository<QcTemplate>,
    @InjectRepository(QcTemplateAssignment) private readonly assignments: Repository<QcTemplateAssignment>,
  ) {}

  async list() {
    const templates = await this.templates.find({ order: { scope: 'ASC', id: 'ASC' } });
    if (!templates.length) return [];
    const criteria = await this.templates.manager.getRepository(QcTemplateCriterion).find({
      where: { template_id: In(templates.map(template => template.id)) },
      order: CRITERIA_ORDER,
    });
    const byTemplate = new Map<number, QcTemplateCriterion[]>();
    for (const criterion of criteria) {
      const list = byTemplate.get(criterion.template_id) ?? [];
      list.push(criterion);
      byTemplate.set(criterion.template_id, list);
    }
    return templates.map(template => ({ ...template, criteria: byTemplate.get(template.id) ?? [] }));
  }

  async detail(id: number) {
    const template = await this.templates.findOneBy({ id });
    if (!template) throw new NotFoundException('Bộ tiêu chí QC không tồn tại');
    return this.withCriteria(template, this.templates.manager);
  }

  create(data: SaveQcTemplateDto) {
    if (!data.code || !data.name || !data.scope || !data.sampling_method) {
      throw new BadRequestException('Cần nhập mã, tên, phạm vi và phương pháp lấy mẫu của bộ tiêu chí QC');
    }
    return this.saveTemplate(data);
  }

  update(id: number, data: SaveQcTemplateDto) {
    return this.saveTemplate(data, id);
  }

  deactivate(id: number) {
    return this.saveTemplate({ is_active: false }, id);
  }

  listAssignments(query: QcTemplateAssignmentQuery) {
    return this.assignments.find({
      where: query.target_key === undefined ? query : { ...query, target_key: query.target_key.trim() },
      order: { id: 'ASC' },
      relations: { template: true },
    });
  }

  async createAssignment(dto: CreateQcTemplateAssignmentDto) {
    const { target_type, template_id, inspection_level_override, note } = dto;
    const target_id = dto.target_id ?? 0;
    const target_key = dto.target_key?.trim() ?? '';
    const supplier_id = dto.supplier_id ?? 0;
    const isItem = target_type === QcTemplateTargetType.MATERIAL || target_type === QcTemplateTargetType.PRODUCT;
    const isMaterialCategory = target_type === QcTemplateTargetType.MATERIAL_CATEGORY;
    if (!target_type ||
        (isMaterialCategory ? target_id !== 0 || !target_key : target_id <= 0 || Boolean(target_key)) ||
        (!isItem && supplier_id !== 0)) {
      throw new BadRequestException('Mã đối tượng, nhóm và nhà cung cấp không phù hợp với loại gán bộ tiêu chí QC');
    }
    if (!await this.templates.existsBy({ id: template_id })) {
      throw new NotFoundException('Bộ tiêu chí QC không tồn tại');
    }
    try {
      return await this.assignments.save(this.assignments.create({
        target_type, target_id, target_key, supplier_id, template_id,
        inspection_level_override: inspection_level_override ?? null,
        note: note ?? null,
      }));
    } catch (error) {
      if (error?.code === '23505' && error?.constraint === 'UQ_qc_template_assignments_target') {
        throw new ConflictException('Đối tượng đã được gán bộ tiêu chí QC với cùng nhà cung cấp');
      }
      throw error;
    }
  }

  async deleteAssignment(id: number) {
    const result = await this.assignments.delete(id);
    if (result.affected !== 1) throw new NotFoundException('Gán bộ tiêu chí QC không tồn tại');
    return { success: true };
  }

  private async saveTemplate(data: SaveQcTemplateDto, id?: number) {
    try {
      return await this.templates.manager.transaction(async manager => {
        const templates = manager.getRepository(QcTemplate);
        // Serialize default changes even when a scope has no default row to lock.
        await manager.query('LOCK TABLE "qc_templates" IN SHARE ROW EXCLUSIVE MODE');
        const template = id === undefined
          ? templates.create({
            is_active: true, is_default: false, inspection_level: 'II',
            aql_critical: 0, aql_major: 2.5, aql_minor: 4,
          })
          : await templates.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
        if (!template) throw new NotFoundException('Bộ tiêu chí QC không tồn tại');

        const { criteria, ...fields } = data;
        Object.assign(template, fields);
        if (fields.code !== undefined) template.code = fields.code.trim();
        if (fields.name !== undefined) template.name = fields.name.trim();
        if (template.sampling_method === QcSamplingMethod.FIXED_PERCENT) {
          if (template.fixed_percent == null) {
            throw new BadRequestException('Cần nhập tỷ lệ lấy mẫu từ 0 đến 100 cho phương pháp phần trăm cố định');
          }
        } else {
          template.fixed_percent = null;
        }
        if (!template.is_active) template.is_default = false;
        if (template.is_default) {
          await templates.update({
            scope: template.scope,
            is_default: true,
            ...(id === undefined ? {} : { id: Not(id) }),
          }, { is_default: false });
        }
        const saved = await templates.save(template);
        if (criteria !== undefined) await this.replaceCriteria(manager, saved.id, criteria);
        return this.withCriteria(saved, manager);
      });
    } catch (error) {
      if (error?.code === '23505') throw new ConflictException('Mã bộ tiêu chí QC đã tồn tại');
      throw error;
    }
  }

  private async withCriteria(template: QcTemplate, manager: EntityManager) {
    const criteria = await manager.getRepository(QcTemplateCriterion).find({
      where: { template_id: template.id },
      order: CRITERIA_ORDER,
    });
    return { ...template, criteria };
  }

  private async replaceCriteria(manager: EntityManager, templateId: number, input: QcCriterionDto[]) {
    const repo = manager.getRepository(QcTemplateCriterion);
    const existing = await repo.findBy({ template_id: templateId });
    const byId = new Map(existing.map(criterion => [criterion.id, criterion]));
    const retained = new Map<number, QcTemplateCriterion>();
    const replacements = input.map((criterion, index) => {
      const { id } = criterion;
      const previous = byId.get(id);
      if (id !== undefined && (!previous || retained.has(id))) {
        throw new BadRequestException('Mã tiêu chí trùng hoặc không thuộc bộ tiêu chí QC');
      }
      const next = repo.create({
        id,
        template_id: templateId,
        name: criterion.name.trim(),
        check_type: criterion.check_type,
        default_severity: criterion.default_severity,
        spec: criterion.spec ?? null,
        tolerance: criterion.tolerance ?? null,
        is_required: criterion.is_required ?? previous?.is_required ?? true,
        sort_order: criterion.sort_order ?? index,
      });
      if (id !== undefined) retained.set(id, next);
      return next;
    });

    if (existing.length) {
      const checks = await manager.getRepository(QualityInspectionCheck).find({
        select: { criterion_id: true },
        where: { criterion_id: In(existing.map(criterion => criterion.id)) },
      });
      const used = new Set(checks.map(check => check.criterion_id));
      const removed: number[] = [];
      for (const previous of existing) {
        const next = retained.get(previous.id);
        if (used.has(previous.id) && (
          !next || next.check_type !== previous.check_type ||
          next.default_severity !== previous.default_severity || next.is_required !== previous.is_required
        )) {
          throw new BadRequestException(USED_CRITERION_MESSAGE);
        }
        if (!next) removed.push(previous.id);
      }
      if (removed.length) await repo.delete(removed);
    }
    if (replacements.length) await repo.save(replacements);
  }
}
