import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, IsNull, Repository } from 'typeorm';
import { Category } from '../../categories/category.entity';
import { AccountingPeriodService } from '../../finance/accounting-periods.service';
import { SystemService } from '../../system/system.service';
import {
  evaluateReceiptCost,
  getCostFormulaUnitPrice,
  getCostFormulaVatMode,
  NegativeStockAdjustment,
} from './cost-formula-apply.helper';
import {
  COST_FORMULA_SCOPES,
  COST_FORMULA_TEMPLATES,
  COST_FORMULA_VARIABLES,
  getVariablesForScope,
} from './cost-formula.catalog';
import {
  evaluateFormula,
  formatFormula,
} from './cost-formula.evaluator';
import {
  CostFormulaAstNode,
  CostFormulaDryRunCaseResult,
  CostFormulaEvaluationError,
  CostFormulaScope,
  CostFormulaValidationResult,
  RoundingMode,
  ZeroDivisionPolicy,
} from './cost-formula.types';
import { validateFormula } from './cost-formula.validator';
import {
  ActivateCostFormulaDto,
  CreateCostFormulaDraftDto,
  CreateDraftVersionDto,
  ListCostFormulasQueryDto,
  PreviewCostFormulaDto,
  UpdateCostFormulaDraftDto,
} from './dto/cost-formula.dto';
import { CostFormulaDefinition } from './entities/cost-formula-definition.entity';
import { CostFormulaVersion } from './entities/cost-formula-version.entity';

export interface CostFormulaPreviewStep {
  step: number;
  node_type: 'unary' | 'binary' | 'call';
  expression: string;
  value: number;
}

export interface CostFormulaPreviewResult {
  valid: boolean;
  expression_text: string;
  result: number;
  negative_stock_adjustment?: NegativeStockAdjustment;
  fallback_used: boolean;
  warnings: string[];
  referenced_variables: string[];
  steps: CostFormulaPreviewStep[];
  dry_run_results: CostFormulaDryRunCaseResult[];
}

function toVietnamDateOnly(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

@Injectable()
export class CostFormulasService {
  constructor(
    @InjectRepository(CostFormulaDefinition)
    private readonly definitionRepo: Repository<CostFormulaDefinition>,
    @InjectRepository(CostFormulaVersion)
    private readonly versionRepo: Repository<CostFormulaVersion>,
    @InjectRepository(Category)
    private readonly categoryRepo: Repository<Category>,
    private readonly dataSource: DataSource,
    @Inject(forwardRef(() => AccountingPeriodService))
    private readonly accountingPeriodService: AccountingPeriodService,
    @Optional() private readonly systemService?: SystemService,
  ) {}

  private validateAndFormatAst(
    ast: CostFormulaAstNode,
    scope: CostFormulaScope,
  ): { validation: CostFormulaValidationResult; expressionText: string } {
    const validation = validateFormula(ast, scope);
    if (!validation.valid) {
      const firstMsg = validation.errors[0]?.message || 'Công thức không hợp lệ.';
      throw new BadRequestException({
        message: firstMsg,
        errors: validation.errors,
        warnings: validation.warnings,
      });
    }
    const expressionText = formatFormula(ast);
    return { validation, expressionText };
  }

  private async ensureCategoryExists(
    categoryId: number | null | undefined,
    manager?: EntityManager,
  ): Promise<void> {
    if (categoryId == null) {
      return;
    }
    const repo = manager ? manager.getRepository(Category) : this.categoryRepo;
    const category = await repo.findOne({ where: { id: categoryId } });
    if (!category) {
      throw new NotFoundException(`Nhóm hàng #${categoryId} không tồn tại.`);
    }
  }

  async list(query?: ListCostFormulasQueryDto): Promise<CostFormulaDefinition[]> {
    const qb = this.definitionRepo
      .createQueryBuilder('d')
      .leftJoinAndSelect('d.current_version', 'cv')
      .leftJoinAndSelect('d.category', 'cat');

    if (query?.target_scope) {
      qb.andWhere('d.target_scope = :scope', { scope: query.target_scope });
    }
    if (query?.category_id !== undefined) {
      qb.andWhere('d.category_id = :categoryId', { categoryId: query.category_id });
    }
    if (query?.is_active !== undefined) {
      qb.andWhere('d.is_active = :isActive', {
        isActive: query.is_active === 'true',
      });
    }

    qb.orderBy('d.target_scope', 'ASC')
      .addOrderBy('d.category_id', 'ASC', 'NULLS FIRST')
      .addOrderBy('d.id', 'ASC');

    return qb.getMany();
  }

  async findOne(id: number): Promise<CostFormulaDefinition> {
    const definition = await this.definitionRepo.findOne({
      where: { id },
      relations: ['current_version', 'category', 'versions'],
      order: {
        versions: {
          version_no: 'DESC',
          id: 'DESC',
        },
      },
    });
    if (!definition) {
      throw new NotFoundException(`Công thức giá vốn #${id} không tồn tại.`);
    }
    return definition;
  }

  async getHistory(id: number): Promise<{
    formula: CostFormulaDefinition;
    versions: CostFormulaVersion[];
  }> {
    const formula = await this.definitionRepo.findOne({
      where: { id },
      relations: ['current_version', 'category'],
    });
    if (!formula) {
      throw new NotFoundException(`Công thức giá vốn #${id} không tồn tại.`);
    }
    const versions = await this.versionRepo.find({
      where: { formula_id: id },
      order: { version_no: 'DESC', id: 'DESC' },
    });
    return { formula, versions };
  }

  getTemplates(scope?: CostFormulaScope) {
    if (scope && !COST_FORMULA_SCOPES.includes(scope)) {
      throw new BadRequestException(`Ngữ cảnh '${String(scope)}' không hợp lệ.`);
    }
    const templates = (
      scope
        ? COST_FORMULA_TEMPLATES.filter((t) => t.scope === scope)
        : COST_FORMULA_TEMPLATES
    ).map((t) => ({
      ...t,
      expression_text: formatFormula(t.ast),
    }));

    const variables = scope
      ? getVariablesForScope(scope)
      : COST_FORMULA_VARIABLES;

    return {
      scopes: COST_FORMULA_SCOPES,
      variables,
      templates,
    };
  }

  async createDraft(
    dto: CreateCostFormulaDraftDto,
    actor?: string | null,
  ): Promise<{
    definition: CostFormulaDefinition;
    version: CostFormulaVersion;
    validation: CostFormulaValidationResult;
  }> {
    const code = dto.code.trim();
    const name = dto.name.trim();
    if (!code || !name) {
      throw new BadRequestException('Mã và tên công thức không được để trống.');
    }

    const { validation, expressionText } = this.validateAndFormatAst(
      dto.ast_json,
      dto.target_scope,
    );

    return this.dataSource.transaction(async (manager) => {
      const defRepo = manager.getRepository(CostFormulaDefinition);
      const verRepo = manager.getRepository(CostFormulaVersion);

      const existing = await defRepo.findOne({ where: { code } });
      if (existing) {
        throw new ConflictException(`Mã công thức '${code}' đã tồn tại.`);
      }

      await this.ensureCategoryExists(dto.category_id, manager);

      const definition = await defRepo.save(
        defRepo.create({
          code,
          name,
          target_scope: dto.target_scope,
          category_id: dto.category_id ?? null,
          current_version_id: null,
          is_active: dto.is_active ?? true,
        }),
      );

      const version = await verRepo.save(
        verRepo.create({
          formula_id: definition.id,
          version_no: 1,
          ast_json: dto.ast_json,
          expression_text: expressionText,
          rounding_mode: dto.rounding_mode ?? 'ROUND_VND',
          zero_div_policy: dto.zero_div_policy ?? 'FALLBACK_CURRENT',
          effective_from: null,
          status: 'DRAFT',
          created_by: actor ?? null,
        }),
      );

      return { definition, version, validation };
    });
  }

  async createDraftVersion(
    formulaId: number,
    dto: CreateDraftVersionDto,
    actor?: string | null,
  ): Promise<{
    definition: CostFormulaDefinition;
    version: CostFormulaVersion;
    validation: CostFormulaValidationResult;
  }> {
    return this.dataSource.transaction(async (manager) => {
      const defRepo = manager.getRepository(CostFormulaDefinition);
      const verRepo = manager.getRepository(CostFormulaVersion);

      const definition = await defRepo.findOne({
        where: { id: formulaId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!definition) {
        throw new NotFoundException(`Công thức giá vốn #${formulaId} không tồn tại.`);
      }

      const { validation, expressionText } = this.validateAndFormatAst(
        dto.ast_json,
        definition.target_scope,
      );

      const existingVersions = await verRepo.find({
        where: { formula_id: formulaId },
        order: { version_no: 'DESC', id: 'DESC' },
        lock: { mode: 'pessimistic_write' },
      });
      const maxVersionNo = existingVersions[0]?.version_no ?? 0;

      const version = await verRepo.save(
        verRepo.create({
          formula_id: definition.id,
          version_no: maxVersionNo + 1,
          ast_json: dto.ast_json,
          expression_text: expressionText,
          rounding_mode: dto.rounding_mode ?? 'ROUND_VND',
          zero_div_policy: dto.zero_div_policy ?? 'FALLBACK_CURRENT',
          effective_from: null,
          status: 'DRAFT',
          created_by: actor ?? null,
        }),
      );

      return { definition, version, validation };
    });
  }

  async updateDraft(
    formulaId: number,
    dto: UpdateCostFormulaDraftDto,
    explicitVersionId?: number,
  ): Promise<{
    definition: CostFormulaDefinition;
    version: CostFormulaVersion | null;
    validation: CostFormulaValidationResult | null;
  }> {
    return this.dataSource.transaction(async (manager) => {
      const defRepo = manager.getRepository(CostFormulaDefinition);
      const verRepo = manager.getRepository(CostFormulaVersion);

      const definition = await defRepo.findOne({
        where: { id: formulaId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!definition) {
        throw new NotFoundException(`Công thức giá vốn #${formulaId} không tồn tại.`);
      }

      if (dto.category_id !== undefined) {
        await this.ensureCategoryExists(dto.category_id, manager);
        definition.category_id = dto.category_id;
      }
      if (dto.name !== undefined) {
        const trimmedName = dto.name.trim();
        if (!trimmedName) {
          throw new BadRequestException('Tên công thức không được để trống.');
        }
        definition.name = trimmedName;
      }
      if (dto.is_active !== undefined) {
        definition.is_active = dto.is_active;
      }

      const targetVersionId = explicitVersionId ?? dto.version_id;
      const wantsVersionEdit =
        targetVersionId !== undefined ||
        dto.ast_json !== undefined ||
        dto.rounding_mode !== undefined ||
        dto.zero_div_policy !== undefined;

      let targetVersion: CostFormulaVersion | null = null;
      let validation: CostFormulaValidationResult | null = null;

      if (wantsVersionEdit) {
        if (targetVersionId !== undefined) {
          targetVersion = await verRepo.findOne({
            where: { id: targetVersionId, formula_id: formulaId },
            lock: { mode: 'pessimistic_write' },
          });
          if (!targetVersion) {
            throw new NotFoundException(
              `Phiên bản #${targetVersionId} của công thức #${formulaId} không tồn tại.`,
            );
          }
        } else {
          targetVersion = await verRepo.findOne({
            where: { formula_id: formulaId, status: 'DRAFT' },
            order: { version_no: 'DESC', id: 'DESC' },
            lock: { mode: 'pessimistic_write' },
          });
          if (!targetVersion) {
            throw new BadRequestException(
              'Công thức chưa có phiên bản nháp (DRAFT) để cập nhật; hãy tạo phiên bản nháp mới.',
            );
          }
        }

        if (targetVersion.status !== 'DRAFT') {
          throw new BadRequestException(
            'Chỉ được chỉnh sửa phiên bản ở trạng thái nháp (DRAFT).',
          );
        }

        if (dto.ast_json !== undefined) {
          const validated = this.validateAndFormatAst(
            dto.ast_json,
            definition.target_scope,
          );
          validation = validated.validation;
          targetVersion.ast_json = dto.ast_json;
          targetVersion.expression_text = validated.expressionText;
        }
        if (dto.rounding_mode !== undefined) {
          targetVersion.rounding_mode = dto.rounding_mode;
        }
        if (dto.zero_div_policy !== undefined) {
          targetVersion.zero_div_policy = dto.zero_div_policy;
        }

        targetVersion = await verRepo.save(targetVersion);
      }

      const savedDefinition = await defRepo.save(definition);
      return {
        definition: savedDefinition,
        version: targetVersion,
        validation,
      };
    });
  }

  async activate(
    formulaId: number,
    dto: ActivateCostFormulaDto,
  ): Promise<{
    definition: CostFormulaDefinition;
    activated_version: CostFormulaVersion;
    archived_version_ids: number[];
  }> {
    const effectiveDate = dto.effective_from
      ? new Date(dto.effective_from)
      : new Date();
    if (Number.isNaN(effectiveDate.getTime())) {
      throw new BadRequestException('Thời điểm hiệu lực effective_from không hợp lệ.');
    }

    return this.dataSource.transaction(async (manager) => {
      const defRepo = manager.getRepository(CostFormulaDefinition);
      const verRepo = manager.getRepository(CostFormulaVersion);

      const scope = await defRepo.findOne({ where: { id: formulaId } });
      if (!scope) {
        throw new NotFoundException(`Công thức giá vốn #${formulaId} không tồn tại.`);
      }
      // Khoá cả công thức chưa hoạt động để các lần kích hoạt cùng nhóm tuần tự.
      const group = await defRepo.find({
        where: { target_scope: scope.target_scope, category_id: scope.category_id ?? IsNull() },
        order: { id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      const definition = group.find(d => d.id === formulaId);
      if (!definition) throw new ConflictException('Nhóm công thức vừa thay đổi. Vui lòng thử lại.');

      const periodDate = toVietnamDateOnly(effectiveDate);
      await this.accountingPeriodService.assertPeriodOpenForDate(
        periodDate,
        manager,
        { contextLabel: 'kích hoạt công thức giá vốn' },
      );

      const versions = await verRepo.find({
        where: { formula_id: formulaId },
        order: { id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });

      const target =
        dto.version_id !== undefined
          ? versions.find((v) => v.id === dto.version_id)
          : [...versions]
              .filter((v) => v.status === 'DRAFT')
              .sort((a, b) => b.version_no - a.version_no || b.id - a.id)[0];

      if (!target) {
        throw new NotFoundException(
          dto.version_id !== undefined
            ? `Phiên bản #${dto.version_id} của công thức #${formulaId} không tồn tại.`
            : `Công thức #${formulaId} không có phiên bản nháp (DRAFT) để kích hoạt.`,
        );
      }

      if (target.status === 'ACTIVE') {
        throw new BadRequestException('Phiên bản này đang ở trạng thái ACTIVE.');
      }
      if (target.status === 'ARCHIVED') {
        throw new BadRequestException(
          'Không thể kích hoạt lại phiên bản đã lưu trữ (ARCHIVED); hãy tạo bản nháp mới.',
        );
      }

      const { expressionText } = this.validateAndFormatAst(
        target.ast_json,
        definition.target_scope,
      );

      const activeVersions = versions.filter(
        (v) => v.status === 'ACTIVE' && v.id !== target.id,
      );
      const archivedVersionIds: number[] = [];
      for (const prev of activeVersions) {
        prev.status = 'ARCHIVED';
        archivedVersionIds.push(prev.id);
      }
      if (activeVersions.length > 0) {
        await verRepo.save(activeVersions);
      }

      target.status = 'ACTIVE';
      target.effective_from = effectiveDate;
      target.expression_text = expressionText;
      const activatedVersion = await verRepo.save(target);

      for (const other of group) {
        if (other.id !== formulaId && other.is_active) {
          other.is_active = false;
          await defRepo.save(other);
        }
      }
      definition.current_version_id = activatedVersion.id;
      definition.is_active = true;
      const savedDefinition = await defRepo.save(definition);

      return {
        definition: savedDefinition,
        activated_version: activatedVersion,
        archived_version_ids: archivedVersionIds,
      };
    });
  }

  async resolveCategoryIdForItem(
    item: { category_id?: number | null; category?: string | null } | null | undefined,
    manager?: EntityManager,
  ): Promise<number | null> {
    if (!item) {
      return null;
    }
    if (item.category_id != null && Number.isFinite(Number(item.category_id))) {
      return Number(item.category_id);
    }
    const rawCat = typeof item.category === 'string' ? item.category.trim() : '';
    if (!rawCat) {
      return null;
    }
    try {
      const repo = manager ? manager.getRepository(Category) : this.categoryRepo;
      if (!repo || typeof repo.findOne !== 'function') {
        return null;
      }
      const matched = await repo.findOne({
        where: [{ code: rawCat }, { name: rawCat }],
      });
      return matched?.id ?? null;
    } catch {
      return null;
    }
  }

  async resolveEffectiveVersion(
    scope: CostFormulaScope,
    categoryId?: number | null,
    atTime: Date = new Date(),
    manager?: EntityManager,
  ): Promise<CostFormulaVersion | null> {
    const repo = manager
      ? manager.getRepository(CostFormulaVersion)
      : this.versionRepo;

    const qb = repo
      .createQueryBuilder('v')
      .innerJoinAndSelect('v.formula', 'd')
      .leftJoin(CostFormulaVersion, 'prev', 'prev.id = v.supersedes_version_id')
      .where('d.target_scope = :scope', { scope })
      .andWhere('d.is_active = :isActive', { isActive: true })
      .andWhere('v.status = :status', { status: 'ACTIVE' })
      .andWhere('v.effective_from IS NOT NULL')
      .andWhere('v.effective_from <= :atTime', { atTime });

    if (categoryId != null) {
      qb.andWhere('(d.category_id = :categoryId OR d.category_id IS NULL)', {
        categoryId,
      });
      qb.addOrderBy(
        'CASE WHEN d.category_id = :categoryId THEN 0 ELSE 1 END',
        'ASC',
      );
    } else {
      qb.andWhere('d.category_id IS NULL');
    }

    qb.addOrderBy('COALESCE(prev.effective_from, v.effective_from)', 'DESC')
      .addOrderBy('COALESCE(prev.version_no, v.version_no)', 'DESC')
      .addOrderBy('COALESCE(prev.id, v.id)', 'DESC')
      .limit(1);

    return qb.getOne();
  }

  async preview(dto: PreviewCostFormulaDto): Promise<CostFormulaPreviewResult> {
    const ast = dto.ast_json;
    const { validation, expressionText } = this.validateAndFormatAst(
      ast,
      dto.target_scope,
    );

    const roundingMode: RoundingMode = dto.rounding_mode ?? 'ROUND_VND';
    const zeroDivPolicy: ZeroDivisionPolicy =
      dto.zero_div_policy ?? 'FALLBACK_CURRENT';

    const variables = { ...dto.variables };
    if (dto.target_scope !== 'PRODUCT_PRODUCTION' && Number.isFinite(variables.unit_price)) {
      const vatMode = await getCostFormulaVatMode(this.systemService);
      variables.unit_price = getCostFormulaUnitPrice(
        ast, variables.unit_price, variables.vat_rate ?? 0, vatMode,
      );
    }

    let detailed;
    try {
      detailed = evaluateReceiptCost(ast, variables, {
        context: dto.target_scope,
        rounding_mode: roundingMode,
        zero_div_policy: zeroDivPolicy,
      });
    } catch (err) {
      if (err instanceof CostFormulaEvaluationError) {
        throw new BadRequestException({
          message: err.message,
          code: err.code,
          errors: [{ path: 'root', code: err.code, message: err.message }],
          warnings: validation.warnings,
        });
      }
      throw err;
    }

    const adjustment = detailed.negativeStockAdjustment;
    const steps: CostFormulaPreviewStep[] = adjustment
      ? [
          {
            step: 1,
            node_type: 'binary',
            expression: '(receipt_unit_cost - current_cost) × covered_quantity',
            value: adjustment.amount,
          },
          {
            step: 2,
            node_type: 'call',
            expression: adjustment.remaining_quantity > 0 ? 'round(receipt_unit_cost)' : 'current_cost',
            value: detailed.value,
          },
        ]
      : this.buildEvaluationSteps(ast, variables, dto.target_scope, detailed.fallbackUsed, detailed.value);

    return {
      valid: true,
      expression_text: expressionText,
      result: detailed.value,
      ...(adjustment ? { negative_stock_adjustment: adjustment } : {}),
      fallback_used: detailed.fallbackUsed,
      warnings: [...validation.warnings, ...detailed.warnings],
      referenced_variables: validation.referencedVariables,
      steps,
      dry_run_results: validation.dryRunResults,
    };
  }

  private buildEvaluationSteps(
    ast: CostFormulaAstNode,
    vars: Record<string, number>,
    scope: CostFormulaScope,
    fallbackUsed: boolean,
    finalResult: number,
  ): CostFormulaPreviewStep[] {
    const steps: CostFormulaPreviewStep[] = [];
    const evalSubtree = (node: CostFormulaAstNode): void => {
      if (node.type === 'literal' || node.type === 'var') {
        return;
      }

      if (node.type === 'unary') {
        evalSubtree(node.arg);
      } else if (node.type === 'binary') {
        evalSubtree(node.left);
        evalSubtree(node.right);
      } else if (node.type === 'call') {
        for (const arg of node.args) {
          evalSubtree(arg);
        }
      }

      try {
        const subVal = evaluateFormula(node, vars, {
          context: scope,
          rounding_mode: 'NONE',
          zero_div_policy: 'ERROR',
        });
        steps.push({
          step: steps.length + 1,
          node_type: node.type,
          expression: formatFormula(node),
          value: subVal,
        });
      } catch {
        // Intermediate sub-expression may divide by zero or go negative before abs/max; ignore if fallback handled it
      }
    };

    evalSubtree(ast);

    if (fallbackUsed) {
      steps.push({
        step: steps.length + 1,
        node_type: 'call',
        expression: 'fallback(current_cost)',
        value: finalResult,
      });
    }

    return steps;
  }
}
