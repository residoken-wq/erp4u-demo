import {
  BadRequestException,
  ConflictException,
  PayloadTooLargeException,
  ValidationPipe,
} from '@nestjs/common';
import { COST_FORMULA_TEMPLATES, getTemplateByCode } from '../cost-formula.catalog';
import { CostFormulaAstNode } from '../cost-formula.types';
import {
  CostFormulaBodyLimitGuard,
  CostFormulasController,
} from '../cost-formulas.controller';
import { CostFormulasService } from '../cost-formulas.service';
import {
  COST_FORMULA_AST_MAX_BYTES,
  COST_FORMULA_BODY_MAX_BYTES,
  CreateCostFormulaDraftDto,
  PreviewCostFormulaDto,
} from '../dto/cost-formula.dto';
import { CostFormulaDefinition } from '../entities/cost-formula-definition.entity';
import { CostFormulaVersion } from '../entities/cost-formula-version.entity';
import { Category } from '../../../categories/category.entity';

describe('CostFormulasService & CostFormulasController', () => {
  const wacTemplate = getTemplateByCode('WAC_EXCL_VAT')!;
  const lastPriceTemplate = getTemplateByCode('LAST_PURCHASE_PRICE')!;
  const bomTemplate = getTemplateByCode('STANDARD_BOM_COST')!;

  function createHarness(options?: {
    definitions?: Partial<CostFormulaDefinition>[];
    versions?: Partial<CostFormulaVersion>[];
    categories?: Partial<Category>[];
    lockedPeriods?: Set<string>;
  }) {
    const definitions: CostFormulaDefinition[] = (options?.definitions ?? []).map(
      (d, idx) =>
        ({
          id: d.id ?? idx + 1,
          code: d.code ?? `F_${idx + 1}`,
          name: d.name ?? `Formula ${idx + 1}`,
          target_scope: d.target_scope ?? 'MATERIAL_PURCHASE',
          category_id: d.category_id ?? null,
          current_version_id: d.current_version_id ?? null,
          is_active: d.is_active ?? true,
          created_at: new Date('2026-12-01T00:00:00Z'),
          updated_at: new Date('2026-12-01T00:00:00Z'),
        }) as CostFormulaDefinition,
    );

    const versions: CostFormulaVersion[] = (options?.versions ?? []).map(
      (v, idx) =>
        ({
          id: v.id ?? idx + 1,
          formula_id: v.formula_id ?? 1,
          version_no: v.version_no ?? 1,
          ast_json: v.ast_json ?? wacTemplate.ast,
          expression_text: v.expression_text ?? 'round(current_cost)',
          rounding_mode: v.rounding_mode ?? 'ROUND_VND',
          zero_div_policy: v.zero_div_policy ?? 'FALLBACK_CURRENT',
          effective_from: v.effective_from ?? null,
          status: v.status ?? 'DRAFT',
          created_by: v.created_by ?? null,
          created_at: new Date('2026-12-01T00:00:00Z'),
        }) as CostFormulaVersion,
    );

    const categories: Category[] = (options?.categories ?? [{ id: 10, code: 'CAT_10', name: 'NPL Nhựa' }]).map(
      (c) => c as Category,
    );

    const lockedPeriods = options?.lockedPeriods ?? new Set<string>();
    let nextDefId = definitions.reduce((m, d) => Math.max(m, d.id), 0) + 1;
    let nextVerId = versions.reduce((m, v) => Math.max(m, v.id), 0) + 1;

    const defRepo = {
      find: jest.fn(async ({ where }: any) => definitions
        .filter(d => d.target_scope === where.target_scope &&
          d.category_id === (where.category_id?.type === 'isNull' ? null : where.category_id))
        .sort((a, b) => a.id - b.id)),
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.id !== undefined) {
          const found = definitions.find((d) => d.id === where.id) ?? null;
          if (!found) return null;
          return {
            ...found,
            current_version:
              versions.find((v) => v.id === found.current_version_id) ?? null,
            versions: versions
              .filter((v) => v.formula_id === found.id)
              .sort((a, b) => b.version_no - a.version_no),
          };
        }
        if (where?.code !== undefined) {
          return definitions.find((d) => d.code === where.code) ?? null;
        }
        return null;
      }),
      create: jest.fn((data: Partial<CostFormulaDefinition>) => ({ ...data })),
      save: jest.fn(async (entity: Partial<CostFormulaDefinition>) => {
        if (!entity.id) {
          const created = {
            ...entity,
            id: nextDefId++,
            created_at: new Date(),
            updated_at: new Date(),
          } as CostFormulaDefinition;
          definitions.push(created);
          return created;
        }
        const idx = definitions.findIndex((d) => d.id === entity.id);
        const updated = { ...definitions[idx], ...entity, updated_at: new Date() } as CostFormulaDefinition;
        definitions[idx] = updated;
        return updated;
      }),
      createQueryBuilder: jest.fn(),
    };

    const verRepo = {
      find: jest.fn(async ({ where }: any) => {
        return versions
          .filter((v) =>
            where?.formula_id !== undefined ? v.formula_id === where.formula_id : true,
          )
          .sort((a, b) => a.id - b.id);
      }),
      findOne: jest.fn(async ({ where, order }: any) => {
        let filtered = versions.filter((v) => {
          if (where?.id !== undefined && v.id !== where.id) return false;
          if (where?.formula_id !== undefined && v.formula_id !== where.formula_id)
            return false;
          if (where?.status !== undefined && v.status !== where.status) return false;
          return true;
        });
        if (order?.version_no === 'DESC') {
          filtered = filtered.sort((a, b) => b.version_no - a.version_no || b.id - a.id);
        }
        return filtered[0] ?? null;
      }),
      create: jest.fn((data: Partial<CostFormulaVersion>) => ({ ...data })),
      save: jest.fn(async (entityOrList: any) => {
        if (Array.isArray(entityOrList)) {
          return Promise.all(entityOrList.map((item) => verRepo.save(item)));
        }
        const entity = entityOrList as Partial<CostFormulaVersion>;
        if (!entity.id) {
          const created = {
            ...entity,
            id: nextVerId++,
            created_at: new Date(),
          } as CostFormulaVersion;
          versions.push(created);
          return created;
        }
        const idx = versions.findIndex((v) => v.id === entity.id);
        const updated = { ...versions[idx], ...entity } as CostFormulaVersion;
        versions[idx] = updated;
        return updated;
      }),
      createQueryBuilder: jest.fn(() => {
        const state: {
          scope?: string;
          isActive?: boolean;
          status?: string;
          atTime?: Date;
          categoryId?: number;
          onlyGlobal?: boolean;
        } = {};
        const qb: any = {
          innerJoinAndSelect: jest.fn(() => qb),
          leftJoin: jest.fn(() => qb),
          where: jest.fn((_sql: string, params: any) => {
            if (params?.scope) state.scope = params.scope;
            return qb;
          }),
          andWhere: jest.fn((sql: string, params?: any) => {
            if (params?.isActive !== undefined) state.isActive = params.isActive;
            if (params?.status !== undefined) state.status = params.status;
            if (params?.atTime !== undefined) state.atTime = new Date(params.atTime);
            if (params?.categoryId !== undefined) state.categoryId = params.categoryId;
            if (sql.includes('d.category_id IS NULL') && !params?.categoryId) {
              state.onlyGlobal = true;
            }
            return qb;
          }),
          addOrderBy: jest.fn(() => qb),
          limit: jest.fn(() => qb),
          getOne: jest.fn(async () => {
            const matched = versions
              .map((v) => ({
                version: v,
                def: definitions.find((d) => d.id === v.formula_id),
              }))
              .filter(({ version, def }) => {
                if (!def) return false;
                if (state.scope && def.target_scope !== state.scope) return false;
                if (state.isActive !== undefined && def.is_active !== state.isActive)
                  return false;
                if (state.status && version.status !== state.status) return false;
                if (!version.effective_from) return false;
                if (state.atTime && new Date(version.effective_from) > state.atTime)
                  return false;
                if (state.onlyGlobal && def.category_id !== null) return false;
                if (
                  state.categoryId !== undefined &&
                  def.category_id !== state.categoryId &&
                  def.category_id !== null
                ) {
                  return false;
                }
                return true;
              })
              .sort((a, b) => {
                if (state.categoryId !== undefined) {
                  const aExact = a.def!.category_id === state.categoryId ? 0 : 1;
                  const bExact = b.def!.category_id === state.categoryId ? 0 : 1;
                  if (aExact !== bExact) return aExact - bExact;
                }
                const timeDiff =
                  new Date(b.version.effective_from!).getTime() -
                  new Date(a.version.effective_from!).getTime();
                if (timeDiff !== 0) return timeDiff;
                if (b.version.version_no !== a.version.version_no) {
                  return b.version.version_no - a.version.version_no;
                }
                return b.version.id - a.version.id;
              });

            if (!matched.length) return null;
            return {
              ...matched[0].version,
              formula: matched[0].def,
            };
          }),
        };
        return qb;
      }),
    };

    const catRepo = {
      findOne: jest.fn(async ({ where }: any) =>
        categories.find((c) => c.id === where?.id) ?? null,
      ),
    };

    const manager = {
      getRepository: jest.fn((entity: any) => {
        if (entity === CostFormulaDefinition) return defRepo;
        if (entity === CostFormulaVersion) return verRepo;
        if (entity === Category) return catRepo;
        return null;
      }),
    };

    const dataSource = {
      transaction: jest.fn(async (cb: any) => cb(manager)),
    } as any;

    const accountingPeriodService = {
      assertPeriodOpenForDate: jest.fn(async (dateStr: string) => {
        const periodKey = dateStr.slice(0, 7);
        if (lockedPeriods.has(periodKey)) {
          throw new BadRequestException(
            `Kỳ kế toán ${periodKey} đã khóa — không thể kích hoạt công thức giá vốn ngày ${dateStr}.`,
          );
        }
        return dateStr;
      }),
    } as any;

    const service = new CostFormulasService(
      defRepo as any,
      verRepo as any,
      catRepo as any,
      dataSource,
      accountingPeriodService,
    );

    return {
      service,
      definitions,
      versions,
      defRepo,
      verRepo,
      accountingPeriodService,
    };
  }

  describe('createDraft & updateDraft (static AST validation)', () => {
    it('validates AST via validateFormula and stores expression_text via formatFormula', async () => {
      const { service, definitions, versions } = createHarness();

      const res = await service.createDraft(
        {
          code: 'WAC_DEFAULT',
          name: 'Bình quân gia quyền mặc định',
          target_scope: 'MATERIAL_PURCHASE',
          category_id: null,
          ast_json: wacTemplate.ast,
        },
        'admin',
      );

      expect(res.definition.code).toBe('WAC_DEFAULT');
      expect(res.version.status).toBe('DRAFT');
      expect(res.version.version_no).toBe(1);
      expect(res.version.effective_from).toBeNull();
      expect(res.version.expression_text).toContain('round(');
      expect(res.version.expression_text).toContain('stock_before');
      expect(res.validation.valid).toBe(true);
      expect(definitions).toHaveLength(1);
      expect(versions).toHaveLength(1);
    });

    it('rejects saving draft with disallowed variable for target_scope', async () => {
      const { service } = createHarness();

      await expect(
        service.createDraft({
          code: 'BAD_SCOPE',
          name: 'Invalid Scope Var',
          target_scope: 'MATERIAL_PURCHASE',
          ast_json: bomTemplate.ast, // uses bom_cost, routing_cost which are disallowed in MATERIAL_PURCHASE
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects duplicate code and non-existent category_id', async () => {
      const { service } = createHarness({
        definitions: [{ id: 1, code: 'DUP_CODE' }],
      });

      await expect(
        service.createDraft({
          code: 'DUP_CODE',
          name: 'Duplicate',
          target_scope: 'MATERIAL_PURCHASE',
          ast_json: wacTemplate.ast,
        }),
      ).rejects.toThrow(ConflictException);

      await expect(
        service.createDraft({
          code: 'NEW_CODE',
          name: 'Missing Category',
          target_scope: 'MATERIAL_PURCHASE',
          category_id: 999,
          ast_json: wacTemplate.ast,
        }),
      ).rejects.toThrow(/Nhóm hàng #999 không tồn tại/);
    });

    it('updates DRAFT version and rejects editing ACTIVE or ARCHIVED versions', async () => {
      const { service } = createHarness({
        definitions: [{ id: 1, code: 'F1', target_scope: 'MATERIAL_PURCHASE', current_version_id: 1 }],
        versions: [
          {
            id: 1,
            formula_id: 1,
            version_no: 1,
            status: 'ACTIVE',
            ast_json: wacTemplate.ast,
            effective_from: new Date('2026-12-01T00:00:00Z'),
          },
          {
            id: 2,
            formula_id: 1,
            version_no: 2,
            status: 'DRAFT',
            ast_json: wacTemplate.ast,
          },
        ],
      });

      const updated = await service.updateDraft(1, {
        name: 'Công thức mới',
        ast_json: lastPriceTemplate.ast,
      });
      expect(updated.definition.name).toBe('Công thức mới');
      expect(updated.version?.id).toBe(2);
      expect(updated.version?.expression_text).toContain('unit_price / conversion_factor');

      await expect(
        service.updateDraft(
          1,
          { ast_json: lastPriceTemplate.ast },
          1, // ACTIVE version id
        ),
      ).rejects.toThrow(/Chỉ được chỉnh sửa phiên bản ở trạng thái nháp/);
    });
  });

  describe('activate (locked transaction, ARCHIVED transition, accounting period guard)', () => {
    it('archives old ACTIVE versions, sets effective_from and updates current_version_id inside locked transaction', async () => {
      const { service, definitions, versions, defRepo, verRepo, accountingPeriodService } =
        createHarness({
          definitions: [
            {
              id: 1,
              code: 'F_MAIN',
              target_scope: 'MATERIAL_PURCHASE',
              current_version_id: 1,
              is_active: true,
            },
          ],
          versions: [
            {
              id: 1,
              formula_id: 1,
              version_no: 1,
              status: 'ACTIVE',
              ast_json: wacTemplate.ast,
              effective_from: new Date('2026-12-01T00:00:00Z'),
            },
            {
              id: 2,
              formula_id: 1,
              version_no: 2,
              status: 'DRAFT',
              ast_json: lastPriceTemplate.ast,
            },
          ],
        });

      const res = await service.activate(1, {
        effective_from: '2026-12-09T09:00:00+07:00',
      });

      expect(accountingPeriodService.assertPeriodOpenForDate).toHaveBeenCalledWith(
        '2026-12-09',
        expect.anything(),
        { contextLabel: 'kích hoạt công thức giá vốn' },
      );
      expect(defRepo.findOne).toHaveBeenCalledWith({ where: { id: 1 } });
      expect(defRepo.find).toHaveBeenCalledWith(expect.objectContaining({
        order: { id: 'ASC' }, lock: { mode: 'pessimistic_write' },
      }));
      expect(defRepo.find.mock.invocationCallOrder[0]).toBeLessThan(verRepo.find.mock.invocationCallOrder[0]);
      expect(verRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
      );
      expect(res.archived_version_ids).toEqual([1]);
      expect(versions.find((v) => v.id === 1)?.status).toBe('ARCHIVED');
      expect(res.activated_version.id).toBe(2);
      expect(res.activated_version.status).toBe('ACTIVE');
      expect(res.activated_version.effective_from).toEqual(
        new Date('2026-12-09T09:00:00+07:00'),
      );
      expect(definitions[0].current_version_id).toBe(2);
    });

    it('locks the same category in ascending order before switching the active formula', async () => {
      const { service, definitions, defRepo } = createHarness({
        definitions: [{ id: 3, category_id: 7, is_active: false }, { id: 1, category_id: 7 }, { id: 2 }],
        versions: [{ id: 3, formula_id: 3, status: 'DRAFT' }],
      });
      await service.activate(3, {});
      expect(defRepo.find).toHaveBeenCalledWith({
        where: { target_scope: 'MATERIAL_PURCHASE', category_id: 7 },
        order: { id: 'ASC' }, lock: { mode: 'pessimistic_write' },
      });
      expect(definitions.filter(d => d.is_active).map(d => d.id)).toEqual([3, 2]);
    });

    it('blocks activation when effective_from falls in a LOCKED accounting period', async () => {
      const { service, versions } = createHarness({
        lockedPeriods: new Set(['2026-11']),
        definitions: [{ id: 1, code: 'F_LOCK', target_scope: 'MATERIAL_PURCHASE' }],
        versions: [
          {
            id: 1,
            formula_id: 1,
            version_no: 1,
            status: 'DRAFT',
            ast_json: wacTemplate.ast,
          },
        ],
      });

      await expect(
        service.activate(1, { effective_from: '2026-11-15T10:00:00+07:00' }),
      ).rejects.toThrow(/2026-11 đã khóa/);

      expect(versions[0].status).toBe('DRAFT');
    });
  });

  describe('resolveEffectiveVersion (by time T, scope, and category priority)', () => {
    it('prefers category-specific formula over global formula when effective_from <= T and falls back to global', async () => {
      const { service } = createHarness({
        definitions: [
          {
            id: 1,
            code: 'GLOBAL_MAT',
            target_scope: 'MATERIAL_PURCHASE',
            category_id: null,
            current_version_id: 1,
            is_active: true,
          },
          {
            id: 2,
            code: 'CAT10_MAT',
            target_scope: 'MATERIAL_PURCHASE',
            category_id: 10,
            current_version_id: 2,
            is_active: true,
          },
        ],
        versions: [
          {
            id: 1,
            formula_id: 1,
            version_no: 1,
            status: 'ACTIVE',
            ast_json: wacTemplate.ast,
            effective_from: new Date('2026-12-01T00:00:00Z'),
          },
          {
            id: 2,
            formula_id: 2,
            version_no: 1,
            status: 'ACTIVE',
            ast_json: lastPriceTemplate.ast,
            effective_from: new Date('2026-12-05T00:00:00Z'),
          },
        ],
      });

      // Before 2026-12-05: category 10 formula is not effective yet -> falls back to global (id=1)
      const beforeCatEffective = await service.resolveEffectiveVersion(
        'MATERIAL_PURCHASE',
        10,
        new Date('2026-12-03T00:00:00Z'),
      );
      expect(beforeCatEffective?.id).toBe(1);

      // On/after 2026-12-05: category 10 override wins (id=2)
      const afterCatEffective = await service.resolveEffectiveVersion(
        'MATERIAL_PURCHASE',
        10,
        new Date('2026-12-06T00:00:00Z'),
      );
      expect(afterCatEffective?.id).toBe(2);

      // Other category (99) without override falls back to global (id=1)
      const otherCategory = await service.resolveEffectiveVersion(
        'MATERIAL_PURCHASE',
        99,
        new Date('2026-12-06T00:00:00Z'),
      );
      expect(otherCategory?.id).toBe(1);

      // Before any formula was effective -> returns null
      const tooEarly = await service.resolveEffectiveVersion(
        'MATERIAL_PURCHASE',
        10,
        new Date('2026-11-30T00:00:00Z'),
      );
      expect(tooEarly).toBeNull();
    });
  });

  describe('preview & templates', () => {
    it('evaluates formula with dummy variables and returns result + intermediate steps', async () => {
      const { service } = createHarness();

      const result = await service.preview({
        target_scope: 'MATERIAL_PURCHASE',
        ast_json: wacTemplate.ast,
        variables: {
          unit_price: 50000,
          receipt_qty: 100,
          stock_before: 50,
          current_cost: 45000,
          shipping_fee_allocated: 200000,
          conversion_factor: 1,
        },
      });

      // (50 * 45000 + 100 * 50000 + 200000) / (50 + 100) = 7450000 / 150 = 49666.666... -> 49667
      expect(result.valid).toBe(true);
      expect(result.result).toBe(49667);
      expect(result.fallback_used).toBe(false);
      expect(result.steps.length).toBeGreaterThan(3);
      expect(result.steps[result.steps.length - 1].value).toBe(49667);
      expect(result.expression_text).toContain('round(');
      expect(result.referenced_variables).toEqual(
        expect.arrayContaining([
          'stock_before',
          'current_cost',
          'receipt_qty',
          'unit_price',
          'conversion_factor',
          'shipping_fee_allocated',
        ]),
      );
    });

    it('returns fallback result when division by zero occurs under FALLBACK_CURRENT and throws under ERROR', async () => {
      const { service } = createHarness();
      const divZeroAst: CostFormulaAstNode = {
        type: 'binary',
        op: '/',
        left: { type: 'var', code: 'unit_price' },
        right: { type: 'var', code: 'receipt_qty' },
      };

      const fallbackRes = await service.preview({
        target_scope: 'MATERIAL_PURCHASE',
        ast_json: divZeroAst,
        variables: {
          unit_price: 50000,
          receipt_qty: 0,
          current_cost: 42000,
        },
        zero_div_policy: 'FALLBACK_CURRENT',
      });
      expect(fallbackRes.fallback_used).toBe(true);
      expect(fallbackRes.result).toBe(42000);
      expect(fallbackRes.steps.some((s) => s.expression === 'fallback(current_cost)')).toBe(true);

      await expect(
        service.preview({
          target_scope: 'MATERIAL_PURCHASE',
          ast_json: divZeroAst,
          variables: {
            unit_price: 50000,
            receipt_qty: 0,
            current_cost: 42000,
          },
          zero_div_policy: 'ERROR',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('returns templates filtered by scope with formatted expression_text', () => {
      const { service } = createHarness();
      const all = service.getTemplates();
      expect(all.templates).toHaveLength(COST_FORMULA_TEMPLATES.length);
      expect(all.templates.every((t) => typeof t.expression_text === 'string' && t.expression_text.length > 0)).toBe(true);

      const prod = service.getTemplates('PRODUCT_PRODUCTION');
      expect(prod.templates).toHaveLength(1);
      expect(prod.templates[0].code).toBe('STANDARD_BOM_COST');
    });
  });

  describe('DTO ValidationPipe & Body Size Guard', () => {
    it('preserves nested AST JSON through ValidationPipe(whitelist + transform) and rejects oversized AST/body', async () => {
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });

      const validDto = await pipe.transform(
        {
          code: 'WAC_TEST',
          name: 'Test WAC',
          target_scope: 'MATERIAL_PURCHASE',
          ast_json: wacTemplate.ast,
        },
        { type: 'body', metatype: CreateCostFormulaDraftDto },
      );

      expect(validDto.ast_json).toEqual(wacTemplate.ast);

      const previewDto = await pipe.transform(
        {
          target_scope: 'MATERIAL_PURCHASE',
          ast_json: wacTemplate.ast,
          variables: {
            unit_price: 50000,
            receipt_qty: 100,
            stock_before: 50,
            current_cost: 45000,
            shipping_fee_allocated: 200000,
            conversion_factor: 1,
          },
        },
        { type: 'body', metatype: PreviewCostFormulaDto },
      );
      expect(previewDto.ast_json).toEqual(wacTemplate.ast);

      // Oversized AST (> 16 KB) rejected by DTO validator
      let deep: CostFormulaAstNode = { type: 'literal', value: 1 };
      for (let i = 0; i < 400; i += 1) {
        deep = { type: 'binary', op: '+', left: deep, right: { type: 'literal', value: 1 } };
      }
      expect(Buffer.byteLength(JSON.stringify(deep), 'utf8')).toBeGreaterThan(
        COST_FORMULA_AST_MAX_BYTES,
      );

      await expect(
        pipe.transform(
          {
            code: 'HUGE_AST',
            name: 'Huge AST',
            target_scope: 'MATERIAL_PURCHASE',
            ast_json: deep,
          },
          { type: 'body', metatype: CreateCostFormulaDraftDto },
        ),
      ).rejects.toThrow(BadRequestException);

      // Oversized HTTP body (> 32 KB) rejected by CostFormulaBodyLimitGuard
      const guard = new CostFormulaBodyLimitGuard();
      const hugeBody = { padding: 'x'.repeat(COST_FORMULA_BODY_MAX_BYTES + 100) };
      const ctx = {
        switchToHttp: () => ({
          getRequest: () => ({
            headers: {},
            body: hugeBody,
          }),
        }),
      } as any;
      expect(() => guard.canActivate(ctx)).toThrow(PayloadTooLargeException);

      // Controller delegates properly
      const { service } = createHarness();
      const controller = new CostFormulasController(service);
      const templates = controller.getTemplates('MATERIAL_PURCHASE');
      expect(templates.templates.length).toBe(3);
    });
  });
});
