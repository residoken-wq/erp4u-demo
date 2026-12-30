import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Modal,
  Radio,
  Row,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  CalculatorOutlined,
  DeleteOutlined,
  DownOutlined,
  ExclamationCircleOutlined,
  EyeOutlined,
  LockOutlined,
  PlusOutlined,
  RightOutlined,
  SaveOutlined,
  ToolOutlined,
} from '@ant-design/icons';
import usePermission from '../../../hooks/usePermission';
import {
  activateCostFormula,
  createCostFormulaDraft,
  createCostFormulaDraftVersion,
  fetchCategoriesLookup,
  fetchCostFormulaDetail,
  fetchCostFormulas,
  fetchCostFormulaTemplates,
  fetchCostFormulaVatMode,
  previewCostFormula,
  saveCostFormulaVatMode,
  updateCostFormulaDraft,
  type CostFormulaVatMode,
} from './api';
import { CostAdvancedPanel } from './CostAdvancedPanel';
import {
  COST_SCOPE_META,
  COST_SCOPE_ORDER,
  buildCostExampleText,
  computeCostMethodChanges,
  detectCostMethod,
  evaluateCostAstForExample,
  findDefinitionsForSlot,
  formatCategoryOptionLabel,
  formatChoiceLabel,
  generateCostFormulaCode,
  getPresetMeta,
  getPresetsForScope,
  listActiveCategoryOverrides,
  pickEffectiveFormula,
  type CostMethodChangeItem,
  type CostMethodChoice,
  type CostMethodPresetCode,
  type DetectedScopeMethod,
} from './costMethodHelper';
import type {
  CategoryOption,
  CostFormulaDefinitionItem,
  CostFormulaScope,
  CostFormulaTemplate,
  CostFormulaVariableDefinition,
} from './types';

const { Title, Text } = Typography;

interface SaveReportState {
  type: 'error' | 'warning';
  succeeded: string[];
  failed: Array<{ label: string; reason: string }>;
}

interface OverrideConfirmState {
  mode: 'APPLY' | 'REMOVE';
  scope: CostFormulaScope;
  categoryId: number;
  categoryName: string;
  presetCode?: CostMethodPresetCode;
  fromLabel: string;
  toLabel: string;
}

export const CostFormulaSettingsTab: React.FC = () => {
  const { canView, canCreate, canUpdate } = usePermission('COST_FORMULA');
  const { canUpdate: canUpdateSystem } = usePermission('SYSTEM');
  const hasReadAccess = canView || canCreate || canUpdate;
  const canPreview = hasReadAccess;
  const isViewOnlyFormula = !canCreate && !canUpdate;

  const [loading, setLoading] = useState(false);
  const [formulas, setFormulas] = useState<CostFormulaDefinitionItem[]>([]);
  const [allVariables, setAllVariables] = useState<CostFormulaVariableDefinition[]>([]);
  const [allTemplates, setAllTemplates] = useState<CostFormulaTemplate[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [savedVatMode, setSavedVatMode] = useState<CostFormulaVatMode | null>(null);
  const [draftVatMode, setDraftVatMode] = useState<CostFormulaVatMode | null>(null);
  const [vatLoadError, setVatLoadError] = useState(false);

  const [draftChoices, setDraftChoices] = useState<Record<CostFormulaScope, CostMethodChoice>>({
    MATERIAL_PURCHASE: 'KEEP_CURRENT',
    PRODUCT_OUTSOURCING: 'KEEP_CURRENT',
    PRODUCT_PRODUCTION: 'KEEP_CURRENT',
  });
  const [expandedScopes, setExpandedScopes] = useState<Record<CostFormulaScope, boolean>>({
    MATERIAL_PURCHASE: true,
    PRODUCT_OUTSOURCING: false,
    PRODUCT_PRODUCTION: false,
  });

  // Giá trị ví dụ tính từ API preview, khóa theo `${scope}:${presetCode}:${vatMode}`
  const [apiPreviewValues, setApiPreviewValues] = useState<Record<string, number>>({});

  // Hộp xác nhận lưu thay đổi chung
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveReport, setSaveReport] = useState<SaveReportState | null>(null);

  // Phần cách tính riêng theo nhóm hàng
  const [overridesOpen, setOverridesOpen] = useState(false);
  const [overrideScope, setOverrideScope] = useState<CostFormulaScope>('MATERIAL_PURCHASE');
  const [overrideCategoryId, setOverrideCategoryId] = useState<number | null>(null);
  const [overridePreset, setOverridePreset] = useState<CostMethodPresetCode>('WAC_EXCL_VAT');
  const [overrideConfirm, setOverrideConfirm] = useState<OverrideConfirmState | null>(null);
  const [savingOverride, setSavingOverride] = useState(false);

  // Phần Nâng cao (mặc định đóng)
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [focusFormula, setFocusFormula] = useState<CostFormulaDefinitionItem | null>(null);
  const [focusRequestId, setFocusRequestId] = useState(0);

  const loadAllData = useCallback(async () => {
    if (!hasReadAccess) return;
    setLoading(true);
    setVatLoadError(false);
    try {
      const [formulaList, tplRes, catList, vatModeRes] = await Promise.all([
        fetchCostFormulas(),
        fetchCostFormulaTemplates(),
        fetchCategoriesLookup().catch(() => []),
        fetchCostFormulaVatMode().catch(() => null),
      ]);

      const templates = tplRes?.templates || [];
      setFormulas(formulaList);
      setAllVariables(tplRes?.variables || []);
      setAllTemplates(templates);
      setCategories(
        [...catList].sort((a, b) => (a.name || '').localeCompare(b.name || '', 'vi')),
      );

      if (vatModeRes) {
        setSavedVatMode(vatModeRes);
        setDraftVatMode(vatModeRes);
      } else {
        setVatLoadError(true);
      }

      const nextChoices: Record<CostFormulaScope, CostMethodChoice> = {
        MATERIAL_PURCHASE: 'KEEP_CURRENT',
        PRODUCT_OUTSOURCING: 'KEEP_CURRENT',
        PRODUCT_PRODUCTION: 'KEEP_CURRENT',
      };
      for (const scope of COST_SCOPE_ORDER) {
        const active = pickEffectiveFormula(formulaList, scope, null);
        nextChoices[scope] = detectCostMethod(active, templates, scope).choice;
      }
      setDraftChoices(nextChoices);
    } catch (err: any) {
      message.error(
        err?.response?.data?.message || 'Không thể tải cấu hình cách tính giá vốn.',
      );
    } finally {
      setLoading(false);
    }
  }, [hasReadAccess]);

  useEffect(() => {
    loadAllData();
  }, [loadAllData]);

  const detectedByScope = useMemo<Record<CostFormulaScope, DetectedScopeMethod>>(() => {
    const result = {} as Record<CostFormulaScope, DetectedScopeMethod>;
    for (const scope of COST_SCOPE_ORDER) {
      const active = pickEffectiveFormula(formulas, scope, null);
      result[scope] = detectCostMethod(active, allTemplates, scope);
    }
    return result;
  }, [formulas, allTemplates]);

  // Gọi API preview để lấy số ví dụ thật từ hệ thống cho các mục đang mở
  useEffect(() => {
    if (!canPreview || allTemplates.length === 0 || savedVatMode === null) return;
    let active = true;

    const loadPreviews = async () => {
      const tasks: Array<Promise<void>> = [];
      for (const scope of COST_SCOPE_ORDER) {
        if (!expandedScopes[scope]) continue;
        for (const preset of getPresetsForScope(scope)) {
          const cacheKey = `${scope}:${preset.code}:${savedVatMode}`;
          if (apiPreviewValues[cacheKey] !== undefined) continue;
          const tpl = allTemplates.find((t) => t.code === preset.code);
          if (!tpl) continue;
          tasks.push(
            previewCostFormula({
              target_scope: scope,
              ast_json: tpl.ast,
              variables: preset.sampleVars,
              rounding_mode: 'ROUND_VND',
              zero_div_policy: 'FALLBACK_CURRENT',
            })
              .then((res) => {
                if (active && typeof res?.result === 'number' && Number.isFinite(res.result)) {
                  setApiPreviewValues((prev) => ({ ...prev, [cacheKey]: res.result }));
                }
              })
              .catch(() => {
                // Giữ fallback tính từ AST nếu gọi preview thất bại
              }),
          );
        }
      }
      if (tasks.length > 0) {
        await Promise.all(tasks);
      }
    };

    loadPreviews();
    return () => {
      active = false;
    };
  }, [canPreview, allTemplates, expandedScopes, savedVatMode, apiPreviewValues]);

  const activeOverrides = useMemo(
    () => listActiveCategoryOverrides(formulas, allTemplates),
    [formulas, allTemplates],
  );

  const overrideScopePresets = useMemo(
    () => getPresetsForScope(overrideScope),
    [overrideScope],
  );

  useEffect(() => {
    if (!overrideScopePresets.some((p) => p.code === overridePreset)) {
      if (overrideScopePresets[0]) {
        setOverridePreset(overrideScopePresets[0].code);
      }
    }
  }, [overrideScopePresets, overridePreset]);

  const canModifySlot = useCallback(
    (scope: CostFormulaScope, categoryId: number | null): boolean => {
      const existing = findDefinitionsForSlot(formulas, scope, categoryId);
      if (existing.length > 0) return canUpdate;
      return canCreate && canUpdate;
    },
    [formulas, canCreate, canUpdate],
  );

  const changes = useMemo(
    () =>
      computeCostMethodChanges({
        detectedByScope,
        draftChoices,
        savedVatMode,
        draftVatMode,
      }),
    [detectedByScope, draftChoices, savedVatMode, draftVatMode],
  );

  const canSavePendingChanges = useMemo(() => {
    if (changes.length === 0) return false;
    return changes.every((change) => {
      if (change.kind === 'VAT') return canUpdateSystem;
      if (!change.scope) return false;
      if (change.targetChoice === 'KEEP_CURRENT') return canUpdate;
      return canModifySlot(change.scope, null);
    });
  }, [changes, canUpdateSystem, canUpdate, canModifySlot]);

  const getExampleValue = useCallback(
    (scope: CostFormulaScope, presetCode: CostMethodPresetCode): number | null => {
      const effectiveVat = draftVatMode ?? savedVatMode ?? 'EXCLUDE';
      if (savedVatMode !== null && effectiveVat === savedVatMode) {
        const cached = apiPreviewValues[`${scope}:${presetCode}:${savedVatMode}`];
        if (cached !== undefined) return cached;
      }
      const tpl = allTemplates.find((t) => t.code === presetCode);
      const preset = getPresetMeta(presetCode);
      if (!tpl || !preset) return null;
      return evaluateCostAstForExample(tpl.ast, preset.sampleVars, scope, effectiveVat);
    },
    [apiPreviewValues, allTemplates, draftVatMode, savedVatMode],
  );

  const applySlotPreset = async (
    scope: CostFormulaScope,
    categoryId: number | null,
    presetCode: CostMethodPresetCode,
    snapshotFormulas: readonly CostFormulaDefinitionItem[],
  ) => {
    const tpl = allTemplates.find((t) => t.code === presetCode);
    const presetMeta = getPresetMeta(presetCode);
    if (!tpl || !presetMeta) {
      throw new Error('Không tìm thấy mẫu công thức tương ứng.');
    }

    const slotDefs = findDefinitionsForSlot(snapshotFormulas, scope, categoryId);
    const activeDef = pickEffectiveFormula(snapshotFormulas, scope, categoryId);
    const targetDef = activeDef ?? slotDefs[0] ?? null;
    const nowIso = new Date().toISOString();

    if (targetDef) {
      const otherActiveDefs = slotDefs.filter((d) => d.id !== targetDef.id && d.is_active);
      for (const other of otherActiveDefs) {
        await updateCostFormulaDraft(other.id, { is_active: false });
      }

      const detail = await fetchCostFormulaDetail(targetDef.id);
      const draftVer = (detail.versions || []).find((v) => v.status === 'DRAFT');
      let versionId: number;
      if (draftVer) {
        await updateCostFormulaDraft(
          targetDef.id,
          {
            name: presetMeta.label,
            is_active: true,
            ast_json: tpl.ast,
            rounding_mode: 'ROUND_VND',
            zero_div_policy: 'FALLBACK_CURRENT',
          },
          draftVer.id,
        );
        versionId = draftVer.id;
      } else {
        const createdVer = await createCostFormulaDraftVersion(targetDef.id, {
          ast_json: tpl.ast,
          rounding_mode: 'ROUND_VND',
          zero_div_policy: 'FALLBACK_CURRENT',
        });
        if (!createdVer.version?.id) {
          throw new Error('Không tạo được phiên bản nháp mới.');
        }
        versionId = createdVer.version.id;
        await updateCostFormulaDraft(targetDef.id, {
          name: presetMeta.label,
          is_active: true,
        });
      }

      await activateCostFormula(targetDef.id, {
        version_id: versionId,
        effective_from: nowIso,
      });
      return;
    }

    const existingCodes = new Set(snapshotFormulas.map((f) => f.code));
    const autoCode = generateCostFormulaCode(scope, presetCode, categoryId, existingCodes);
    const created = await createCostFormulaDraft({
      code: autoCode,
      name: presetMeta.label,
      target_scope: scope,
      category_id: categoryId,
      ast_json: tpl.ast,
      rounding_mode: 'ROUND_VND',
      zero_div_policy: 'FALLBACK_CURRENT',
      is_active: true,
    });
    if (!created.version?.id) {
      throw new Error('Không tạo được phiên bản nháp mới.');
    }
    await activateCostFormula(created.definition.id, {
      version_id: created.version.id,
      effective_from: nowIso,
    });
  };

  const deactivateSlot = async (
    scope: CostFormulaScope,
    categoryId: number | null,
    snapshotFormulas: readonly CostFormulaDefinitionItem[],
  ) => {
    const activeDefs = findDefinitionsForSlot(snapshotFormulas, scope, categoryId).filter(
      (d) => d.is_active,
    );
    for (const def of activeDefs) {
      await updateCostFormulaDraft(def.id, { is_active: false });
    }
  };

  const handleConfirmSave = async () => {
    if (changes.length === 0) return;
    setSaving(true);
    setSaveReport(null);

    const succeeded: string[] = [];
    const failed: Array<{ label: string; reason: string }> = [];
    const snapshotFormulas = [...formulas];

    for (const change of changes) {
      try {
        if (change.kind === 'VAT' && change.targetVatMode) {
          await saveCostFormulaVatMode(change.targetVatMode);
          succeeded.push(`${change.label}: ${change.toLabel}`);
        } else if (change.kind === 'SCOPE' && change.scope) {
          if (change.targetChoice === 'KEEP_CURRENT') {
            await deactivateSlot(change.scope, null, snapshotFormulas);
          } else if (change.targetChoice) {
            await applySlotPreset(change.scope, null, change.targetChoice, snapshotFormulas);
          }
          succeeded.push(`${change.label}: ${change.toLabel}`);
        }
      } catch (err: any) {
        const reason =
          err?.response?.data?.message ||
          (err instanceof Error ? err.message : 'Lỗi không xác định');
        failed.push({ label: change.label, reason });
      }
    }

    setConfirmOpen(false);
    await loadAllData();
    setSaving(false);

    if (failed.length > 0) {
      setSaveReport({
        type: succeeded.length > 0 ? 'warning' : 'error',
        succeeded,
        failed,
      });
    } else {
      message.success('Đã lưu và áp dụng cách tính giá vốn cho phiếu nhập từ bây giờ.');
    }
  };

  const handleOpenApplyOverride = () => {
    if (!overrideCategoryId) {
      message.warning('Vui lòng chọn nhóm hàng cần áp dụng cách tính riêng.');
      return;
    }
    const category = categories.find((c) => c.id === overrideCategoryId);
    const categoryName = category ? category.name : `Nhóm hàng #${overrideCategoryId}`;
    const existing = pickEffectiveFormula(formulas, overrideScope, overrideCategoryId);
    const fromLabel = existing
      ? detectCostMethod(existing, allTemplates, overrideScope).label
      : `Dùng cách chung (${detectedByScope[overrideScope].label})`;
    const toLabel = formatChoiceLabel(overridePreset, overrideScope);

    setOverrideConfirm({
      mode: 'APPLY',
      scope: overrideScope,
      categoryId: overrideCategoryId,
      categoryName,
      presetCode: overridePreset,
      fromLabel,
      toLabel,
    });
  };

  const handleOpenRemoveOverride = (item: {
    scope: CostFormulaScope;
    categoryId: number;
    categoryName: string;
    detected: DetectedScopeMethod;
  }) => {
    setOverrideConfirm({
      mode: 'REMOVE',
      scope: item.scope,
      categoryId: item.categoryId,
      categoryName: item.categoryName,
      fromLabel: item.detected.label,
      toLabel: `Dùng lại cách chung (${detectedByScope[item.scope].label})`,
    });
  };

  const handleConfirmOverride = async () => {
    if (!overrideConfirm) return;
    setSavingOverride(true);
    try {
      if (overrideConfirm.mode === 'APPLY' && overrideConfirm.presetCode) {
        await applySlotPreset(
          overrideConfirm.scope,
          overrideConfirm.categoryId,
          overrideConfirm.presetCode,
          formulas,
        );
        message.success(`Đã áp dụng cách tính riêng cho nhóm "${overrideConfirm.categoryName}".`);
        setOverrideCategoryId(null);
      } else {
        await deactivateSlot(overrideConfirm.scope, overrideConfirm.categoryId, formulas);
        message.success(`Đã bỏ cách tính riêng của nhóm "${overrideConfirm.categoryName}".`);
      }
      setOverrideConfirm(null);
      await loadAllData();
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Không thể cập nhật cách tính riêng cho nhóm hàng.');
      await loadAllData();
    } finally {
      setSavingOverride(false);
    }
  };

  const handleViewInAdvanced = (formula: CostFormulaDefinitionItem) => {
    setAdvancedOpen(true);
    setFocusFormula(formula);
    setFocusRequestId((prev) => prev + 1);
  };

  if (!hasReadAccess) {
    return (
      <Alert
        type="info"
        showIcon
        message="Bạn chưa được cấp quyền xem cài đặt cách tính giá vốn."
        description="Liên hệ quản trị viên để được cấp quyền xem hoặc chỉnh sửa mục này."
      />
    );
  }

  return (
    <div style={{ maxWidth: 920 }}>
      <div style={{ marginBottom: 16 }}>
        <Title level={4} style={{ margin: 0 }}>
          <Space>
            <CalculatorOutlined />
            <span>Cách tính giá vốn</span>
          </Space>
        </Title>
        <Text type="secondary" style={{ fontSize: 13 }}>
          Chọn cách hệ thống tính lại giá vốn mỗi khi nhập kho. Thay đổi chỉ áp dụng cho phiếu mới.
        </Text>
      </div>

      {isViewOnlyFormula && (
        <Alert
          type="info"
          showIcon
          icon={<LockOutlined />}
          style={{ marginBottom: 16 }}
          message="Bạn chỉ có quyền xem. Mọi ô chọn cách tính giá vốn đang được khoá để tránh thay đổi nhầm."
        />
      )}

      {saveReport && (
        <Alert
          type={saveReport.type}
          showIcon
          closable
          onClose={() => setSaveReport(null)}
          style={{ marginBottom: 16 }}
          message={
            saveReport.succeeded.length > 0
              ? 'Lưu chưa hoàn tất — một số mục đã lưu, một số mục chưa lưu'
              : 'Không thể lưu thay đổi'
          }
          description={
            <Space direction="vertical" size={4} style={{ width: '100%' }}>
              {saveReport.succeeded.length > 0 && (
                <div>
                  <Text strong>Đã lưu thành công: </Text>
                  <Text>{saveReport.succeeded.join('; ')}</Text>
                </div>
              )}
              {saveReport.failed.length > 0 && (
                <div>
                  <Text strong type="danger">Chưa lưu được: </Text>
                  <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                    {saveReport.failed.map((item) => (
                      <li key={item.label}>
                        <strong>{item.label}</strong>: {item.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <Text type="secondary">Đã tải lại dữ liệu thật mới nhất từ hệ thống.</Text>
            </Space>
          }
        />
      )}

      <Spin spinning={loading}>
        {/* 3 loại hàng */}
        <Space direction="vertical" size={12} style={{ width: '100%', marginBottom: 16 }}>
          {COST_SCOPE_ORDER.map((scope) => {
            const meta = COST_SCOPE_META[scope];
            const detected = detectedByScope[scope];
            const draftChoice = draftChoices[scope];
            const isExpanded = expandedScopes[scope];
            const presets = getPresetsForScope(scope);
            const slotEditable =
              !isViewOnlyFormula &&
              (canUpdate && (canCreate || findDefinitionsForSlot(formulas, scope, null).length > 0));
            const isDirtyScope = draftChoice !== detected.choice;

            return (
              <Card
                key={scope}
                size="small"
                style={{
                  borderColor: isDirtyScope ? '#1677ff' : undefined,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 8,
                  }}
                >
                  <div style={{ minWidth: 0, flex: '1 1 200px' }}>
                    <Text strong style={{ fontSize: 15 }}>
                      {meta.label}
                    </Text>
                    {!isExpanded && (
                      <div style={{ marginTop: 4 }}>
                        <Space wrap size={6}>
                          <Text>
                            {isDirtyScope
                              ? `${detected.label} -> ${formatChoiceLabel(draftChoice, scope)}`
                              : detected.label}
                          </Text>
                          {detected.choice === 'CUSTOM' && detected.formula && (
                            <Button
                              size="small"
                              type="link"
                              icon={<EyeOutlined />}
                              style={{ padding: 0, height: 'auto' }}
                              onClick={() => handleViewInAdvanced(detected.formula!)}
                            >
                              Xem trong Nâng cao
                            </Button>
                          )}
                        </Space>
                      </div>
                    )}
                  </div>

                  <Button
                    size="small"
                    aria-expanded={isExpanded}
                    aria-label={
                      isExpanded
                        ? `Thu gọn ${meta.label}`
                        : `Đổi cách tính ${meta.label}`
                    }
                    onClick={() =>
                      setExpandedScopes((prev) => ({
                        ...prev,
                        [scope]: !prev[scope],
                      }))
                    }
                  >
                    {isExpanded ? 'Thu gọn' : 'Đổi'}
                  </Button>
                </div>

                {isExpanded && (
                  <div style={{ marginTop: 12 }}>
                    <Text type="secondary" style={{ display: 'block', fontSize: 12, marginBottom: 10 }}>
                      {meta.description}
                    </Text>

                    {!slotEditable && !isViewOnlyFormula && (
                      <Alert
                        type="info"
                        showIcon
                        style={{ marginBottom: 10 }}
                        message="Bạn chưa có quyền tạo mới cách tính cho loại hàng chưa cài công thức này."
                      />
                    )}

                    <Radio.Group
                      aria-label={`Cách tính cho ${meta.label}`}
                      value={draftChoice}
                      disabled={!slotEditable}
                      onChange={(e) =>
                        setDraftChoices((prev) => ({
                          ...prev,
                          [scope]: e.target.value as CostMethodChoice,
                        }))
                      }
                      style={{ width: '100%' }}
                    >
                      <Space direction="vertical" size={10} style={{ width: '100%' }}>
                        {detected.choice === 'CUSTOM' && detected.formula && (
                          <div
                            style={{
                              padding: '8px 12px',
                              borderRadius: 6,
                              background: '#fffbe6',
                              border: '1px solid #ffe58f',
                            }}
                          >
                            <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
                              <Radio value="CUSTOM">
                                <Space wrap size={6}>
                                  <Text strong>{detected.label}</Text>
                                  <Tag color="green">Đang dùng</Tag>
                                </Space>
                              </Radio>
                              <Button
                                size="small"
                                icon={<EyeOutlined />}
                                onClick={() => handleViewInAdvanced(detected.formula!)}
                              >
                                Xem trong Nâng cao
                              </Button>
                            </Space>
                            <Text type="secondary" style={{ display: 'block', fontSize: 12, marginLeft: 24, marginTop: 2 }}>
                              Công thức tự soạn sẽ không bị ghi đè trừ khi bạn chọn một cách khác ở dưới và bấm Lưu.
                            </Text>
                          </div>
                        )}

                        {presets.map((preset) => {
                          const exampleVal = getExampleValue(scope, preset.code);
                          const exampleText = buildCostExampleText(
                            preset.code,
                            exampleVal,
                            preset.sampleVars,
                            draftVatMode ?? savedVatMode ?? 'EXCLUDE',
                          );
                          const isCurrent = detected.choice === preset.code;

                          return (
                            <div key={preset.code} style={{ padding: '4px 0' }}>
                              <Radio value={preset.code}>
                                <Space wrap size={6}>
                                  <Text strong>{preset.label}</Text>
                                  {isCurrent && <Tag color="green">Đang dùng</Tag>}
                                </Space>
                              </Radio>
                              <div style={{ marginLeft: 24, marginTop: 2 }}>
                                <Text type="secondary" style={{ display: 'block', fontSize: 12 }}>
                                  {exampleText}
                                </Text>
                              </div>
                            </div>
                          );
                        })}

                        <div style={{ padding: '4px 0' }}>
                          <Radio value="KEEP_CURRENT">
                            <Space wrap size={6}>
                              <Text strong>{meta.noFormulaLabel}</Text>
                              {detected.choice === 'KEEP_CURRENT' && (
                                <Tag color="blue">Đang dùng</Tag>
                              )}
                            </Space>
                          </Radio>
                          <div style={{ marginLeft: 24, marginTop: 2 }}>
                            <Text type="secondary" style={{ display: 'block', fontSize: 12 }}>
                              {meta.noFormulaDescription}
                            </Text>
                          </div>
                        </div>
                      </Space>
                    </Radio.Group>
                  </div>
                )}
              </Card>
            );
          })}
        </Space>

        {/* Giá vốn có gồm VAT? */}
        <Card size="small" style={{ marginBottom: 16 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <div>
              <Text strong>Giá vốn có gồm VAT?</Text>
              {vatLoadError && (
                <Text type="danger" style={{ display: 'block', fontSize: 12 }}>
                  Không tải được tuỳ chọn VAT hiện tại.
                </Text>
              )}
              {!canUpdateSystem && (
                <Text type="secondary" style={{ display: 'block', fontSize: 12 }}>
                  Cần quyền cập nhật cài đặt hệ thống để đổi tuỳ chọn VAT.
                </Text>
              )}
            </div>
            <Radio.Group
              aria-label="Giá vốn có gồm VAT?"
              value={draftVatMode}
              disabled={!canUpdateSystem || savedVatMode === null || saving}
              onChange={(e) => setDraftVatMode(e.target.value as CostFormulaVatMode)}
            >
              <Radio value="EXCLUDE">Không</Radio>
              <Radio value="INCLUDE">Có</Radio>
            </Radio.Group>
          </div>
        </Card>

        {/* + Cách tính riêng cho một nhóm hàng */}
        <Card size="small" style={{ marginBottom: 12 }}>
          <Button
            type="text"
            icon={overridesOpen ? <DownOutlined /> : <PlusOutlined />}
            aria-expanded={overridesOpen}
            onClick={() => setOverridesOpen((prev) => !prev)}
            style={{ padding: 0, fontWeight: 600, height: 'auto', whiteSpace: 'normal', textAlign: 'left' }}
          >
            <Space wrap size={6}>
              <span>Cách tính riêng cho một nhóm hàng</span>
              {activeOverrides.length > 0 && (
                <Tag color="blue">{activeOverrides.length} đang bật</Tag>
              )}
            </Space>
          </Button>

          {overridesOpen && (
            <div style={{ marginTop: 12 }}>
              {activeOverrides.length > 0 ? (
                <Space direction="vertical" size={8} style={{ width: '100%', marginBottom: 14 }}>
                  {activeOverrides.map((item) => (
                    <div
                      key={`${item.scope}-${item.categoryId}`}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 8,
                        padding: '8px 10px',
                        borderRadius: 6,
                        background: '#fafafa',
                        border: '1px solid #f0f0f0',
                      }}
                    >
                      <div style={{ minWidth: 0, flex: '1 1 200px' }}>
                        <div>
                          <Text strong>{item.categoryName}</Text>{' '}
                          <Tag>{COST_SCOPE_META[item.scope].label}</Tag>
                        </div>
                        <div style={{ marginTop: 2 }}>
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            {item.detected.label}
                          </Text>
                          {item.detected.choice === 'CUSTOM' && (
                            <Button
                              size="small"
                              type="link"
                              icon={<EyeOutlined />}
                              style={{ padding: '0 6px', height: 'auto' }}
                              onClick={() => handleViewInAdvanced(item.formula)}
                            >
                              Xem trong Nâng cao
                            </Button>
                          )}
                        </div>
                      </div>
                      <Button
                        size="small"
                        danger
                        icon={<DeleteOutlined />}
                        disabled={!canUpdate || savingOverride}
                        onClick={() => handleOpenRemoveOverride(item)}
                      >
                        Bỏ (dùng lại cách chung)
                      </Button>
                    </div>
                  ))}
                </Space>
              ) : (
                <Text type="secondary" style={{ display: 'block', fontSize: 12, marginBottom: 12 }}>
                  Chưa có nhóm hàng nào dùng cách tính riêng. Tất cả đang theo cách chung ở trên.
                </Text>
              )}

              <Row gutter={[8, 8]} align="bottom">
                <Col xs={24} sm={8}>
                  <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>
                    Loại hàng
                  </Text>
                  <Select
                    aria-label="Loại hàng áp dụng cách tính riêng"
                    style={{ width: '100%' }}
                    value={overrideScope}
                    disabled={isViewOnlyFormula}
                    onChange={(val) => setOverrideScope(val)}
                    options={COST_SCOPE_ORDER.map((s) => ({
                      value: s,
                      label: COST_SCOPE_META[s].label,
                    }))}
                  />
                </Col>
                <Col xs={24} sm={8}>
                  <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>
                    Nhóm hàng
                  </Text>
                  <Select
                    aria-label="Nhóm hàng áp dụng cách tính riêng"
                    showSearch
                    optionFilterProp="label"
                    placeholder="Chọn nhóm hàng..."
                    style={{ width: '100%' }}
                    value={overrideCategoryId ?? undefined}
                    disabled={isViewOnlyFormula}
                    onChange={(val) => setOverrideCategoryId(val ?? null)}
                    options={categories.map((c) => ({
                      value: c.id,
                      label: formatCategoryOptionLabel(c),
                    }))}
                  />
                </Col>
                <Col xs={24} sm={8}>
                  <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>
                    Cách tính
                  </Text>
                  <Select
                    aria-label="Cách tính riêng cho nhóm hàng"
                    style={{ width: '100%' }}
                    value={overridePreset}
                    disabled={isViewOnlyFormula}
                    onChange={(val) => setOverridePreset(val)}
                    options={overrideScopePresets.map((p) => ({
                      value: p.code,
                      label: p.label,
                    }))}
                  />
                </Col>
                <Col xs={24}>
                  <Button
                    type="default"
                    icon={<PlusOutlined />}
                    disabled={
                      !overrideCategoryId ||
                      !canModifySlot(overrideScope, overrideCategoryId) ||
                      savingOverride
                    }
                    onClick={handleOpenApplyOverride}
                  >
                    Áp dụng cho nhóm hàng này
                  </Button>
                </Col>
              </Row>
            </div>
          )}
        </Card>

        {/* > Nâng cao: tự viết công thức, lịch sử */}
        <Card size="small" style={{ marginBottom: 16 }}>
          <Button
            type="text"
            icon={advancedOpen ? <DownOutlined /> : <RightOutlined />}
            aria-expanded={advancedOpen}
            onClick={() => setAdvancedOpen((prev) => !prev)}
            style={{ padding: 0, fontWeight: 600, height: 'auto', whiteSpace: 'normal', textAlign: 'left' }}
          >
            <Space size={6}>
              <ToolOutlined />
              <span>Nâng cao: tự viết công thức, lịch sử</span>
            </Space>
          </Button>

          {advancedOpen && (
            <div style={{ marginTop: 16 }}>
              <CostAdvancedPanel
                canView={canView}
                canCreate={canCreate}
                canUpdate={canUpdate}
                canPreview={canPreview}
                categories={categories}
                allVariables={allVariables}
                allTemplates={allTemplates}
                focusFormula={focusFormula}
                focusRequestId={focusRequestId}
                onDataChanged={loadAllData}
              />
            </div>
          )}
        </Card>

        {/* Nút Lưu chính */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <Button
            type="primary"
            size="large"
            icon={<SaveOutlined />}
            loading={saving}
            disabled={!canSavePendingChanges || saving || loading}
            onClick={() => setConfirmOpen(true)}
            style={{ maxWidth: '100%', whiteSpace: 'normal', height: 'auto', paddingBlock: 8 }}
          >
            Lưu, áp dụng cho phiếu nhập từ bây giờ
          </Button>
          {changes.length > 0 && (
            <Button
              size="large"
              disabled={saving}
              onClick={() => {
                setDraftChoices({
                  MATERIAL_PURCHASE: detectedByScope.MATERIAL_PURCHASE.choice,
                  PRODUCT_OUTSOURCING: detectedByScope.PRODUCT_OUTSOURCING.choice,
                  PRODUCT_PRODUCTION: detectedByScope.PRODUCT_PRODUCTION.choice,
                });
                setDraftVatMode(savedVatMode);
              }}
            >
              Huỷ thay đổi
            </Button>
          )}
        </div>
      </Spin>

      {/* Modal xác nhận lưu thay đổi chung */}
      <Modal
        open={confirmOpen}
        title={
          <Space>
            <ExclamationCircleOutlined style={{ color: '#faad14' }} />
            <span>Xác nhận thay đổi cách tính giá vốn</span>
          </Space>
        }
        okText="Xác nhận lưu & áp dụng"
        cancelText="Huỷ"
        confirmLoading={saving}
        onOk={handleConfirmSave}
        onCancel={() => setConfirmOpen(false)}
      >
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="Chỉ áp dụng cho phiếu mới, không tính lại phiếu cũ."
        />
        <Text strong style={{ display: 'block', marginBottom: 8 }}>
          Tóm tắt thay đổi:
        </Text>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {changes.map((item) => (
            <li key={item.key} style={{ marginBottom: 6 }}>
              <strong>{item.label}:</strong> {item.fromLabel} → <strong>{item.toLabel}</strong>
            </li>
          ))}
        </ul>
      </Modal>

      {/* Modal xác nhận thay đổi cách tính riêng cho nhóm hàng */}
      <Modal
        open={Boolean(overrideConfirm)}
        title={
          <Space>
            <ExclamationCircleOutlined style={{ color: '#faad14' }} />
            <span>
              {overrideConfirm?.mode === 'REMOVE'
                ? 'Bỏ cách tính riêng cho nhóm hàng'
                : 'Xác nhận cách tính riêng cho nhóm hàng'}
            </span>
          </Space>
        }
        okText="Xác nhận"
        cancelText="Huỷ"
        confirmLoading={savingOverride}
        onOk={handleConfirmOverride}
        onCancel={() => setOverrideConfirm(null)}
      >
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="Chỉ áp dụng cho phiếu mới, không tính lại phiếu cũ."
        />
        {overrideConfirm && (
          <div>
            <div style={{ marginBottom: 6 }}>
              <strong>Loại hàng:</strong> {COST_SCOPE_META[overrideConfirm.scope].label}
            </div>
            <div style={{ marginBottom: 6 }}>
              <strong>Nhóm hàng:</strong> {overrideConfirm.categoryName}
            </div>
            <div>
              <strong>Thay đổi:</strong> {overrideConfirm.fromLabel} →{' '}
              <strong>{overrideConfirm.toLabel}</strong>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default CostFormulaSettingsTab;
