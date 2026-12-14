import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Divider,
  Input,
  Modal,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  CalculatorOutlined,
  CheckCircleOutlined,
  FolderOpenOutlined,
  HistoryOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import usePermission from '../../../hooks/usePermission';
import {
  activateCostFormula,
  createCostFormulaDraft,
  createCostFormulaDraftVersion,
  fetchCategoriesLookup,
  fetchCostFormulaDetail,
  fetchCostFormulaHistory,
  fetchCostFormulas,
  fetchCostFormulaVatMode,
  fetchCostFormulaTemplates,
  previewCostFormula,
  saveCostFormulaVatMode,
  updateCostFormulaDraft,
  type CostFormulaVatMode,
} from './api';
import {
  astToTokens,
  makeToken,
  tokensToAst,
  type FormulaChipInput,
  type FormulaChipToken,
} from './formulaConverter';
import { FORMULA_CANVAS_DROPPABLE_ID, FormulaCanvas } from './FormulaCanvas';
import { FormulaHistoryDrawer } from './FormulaHistoryDrawer';
import { FormulaPalette, type PaletteDragData } from './FormulaPalette';
import { FormulaPreviewPanel } from './FormulaPreviewPanel';
import {
  DEFAULT_PREVIEW_SAMPLE_VALUES,
  SCOPE_LABELS,
  SCOPE_OPTIONS,
  type CategoryOption,
  type CostFormulaDefinitionItem,
  type CostFormulaPreviewResult,
  type CostFormulaScope,
  type CostFormulaTemplate,
  type CostFormulaVariableDefinition,
  type CostFormulaVersionItem,
  type CostFormulaVersionStatus,
  type RoundingMode,
  type ZeroDivisionPolicy,
} from './types';

const { Title, Text } = Typography;

const VERSION_STATUS_TAG: Record<CostFormulaVersionStatus, { color: string; label: string }> = {
  DRAFT: { color: 'gold', label: 'Nháp' },
  ACTIVE: { color: 'green', label: 'Đang áp dụng' },
  ARCHIVED: { color: 'default', label: 'Lưu trữ' },
};

export const CostFormulaSettingsTab: React.FC = () => {
  const { canView, canCreate, canUpdate } = usePermission('COST_FORMULA');
  const { canUpdate: canUpdateSystem } = usePermission('SYSTEM');
  const canPreview = canView || canCreate || canUpdate;

  const [vatMode, setVatMode] = useState<CostFormulaVatMode | null>(null);
  const [loadingVatMode, setLoadingVatMode] = useState(true);
  const [savingVatMode, setSavingVatMode] = useState(false);

  useEffect(() => {
    if (!canView) return;
    let active = true;
    fetchCostFormulaVatMode()
      .then((mode) => { if (active) setVatMode(mode); })
      .catch(() => { if (active) message.error('Không tải được cài đặt VAT cho giá vốn'); })
      .finally(() => { if (active) setLoadingVatMode(false); });
    return () => { active = false; };
  }, [canView]);

  const handleSaveVatMode = async (checked: boolean) => {
    const mode = checked ? 'INCLUDE' : 'EXCLUDE';
    setSavingVatMode(true);
    try {
      await saveCostFormulaVatMode(mode);
      setVatMode(mode);
      if (canPreview && parseResult.valid && parseResult.ast) {
        await handleRunPreview();
      }
      message.success('Đã lưu cài đặt VAT cho giá vốn');
    } catch {
      message.error('Không lưu được cài đặt VAT cho giá vốn');
    } finally {
      setSavingVatMode(false);
    }
  };

  // Filters & catalog data
  const [filterScope, setFilterScope] = useState<CostFormulaScope>('MATERIAL_PURCHASE');
  const [filterCategoryId, setFilterCategoryId] = useState<number | null>(null);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [allVariables, setAllVariables] = useState<CostFormulaVariableDefinition[]>([]);
  const [allTemplates, setAllTemplates] = useState<CostFormulaTemplate[]>([]);

  // List state
  const [formulas, setFormulas] = useState<CostFormulaDefinitionItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);

  // Selected formula & version in builder
  const [selectedFormula, setSelectedFormula] = useState<CostFormulaDefinitionItem | null>(null);
  const [editingVersion, setEditingVersion] = useState<CostFormulaVersionItem | null>(null);
  const [formulaCode, setFormulaCode] = useState<string>('WAC_DEFAULT');
  const [formulaName, setFormulaName] = useState<string>('Công thức giá vốn mặc định');
  const [targetScope, setTargetScope] = useState<CostFormulaScope>('MATERIAL_PURCHASE');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [isActive, setIsActive] = useState<boolean>(true);
  const [roundingMode, setRoundingMode] = useState<RoundingMode>('ROUND_VND');
  const [zeroDivPolicy, setZeroDivPolicy] = useState<ZeroDivisionPolicy>('FALLBACK_CURRENT');
  const [tokens, setTokens] = useState<FormulaChipToken[]>([]);
  const [selectedTemplateCode, setSelectedTemplateCode] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);

  // Drag overlay state
  const [activeDragLabel, setActiveDragLabel] = useState<string | null>(null);

  // Preview state
  const [sampleItemName, setSampleItemName] = useState<string>('NVL Demo 01');
  const [sampleValues, setSampleValues] = useState<Record<string, number>>(() => ({
    ...DEFAULT_PREVIEW_SAMPLE_VALUES,
  }));
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewResult, setPreviewResult] = useState<CostFormulaPreviewResult | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Activate modal state
  const [activateModalOpen, setActivateModalOpen] = useState(false);
  const [activateEffectiveFrom, setActivateEffectiveFrom] = useState<Dayjs | null>(() => dayjs());
  const [activating, setActivating] = useState(false);

  // History drawer state
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyFormula, setHistoryFormula] = useState<CostFormulaDefinitionItem | null>(null);
  const [historyVersions, setHistoryVersions] = useState<CostFormulaVersionItem[]>([]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const scopedVariables = useMemo(
    () => allVariables.filter((v) => v.scopes.includes(targetScope)),
    [allVariables, targetScope],
  );

  const scopedTemplates = useMemo(
    () => allTemplates.filter((t) => t.scope === targetScope),
    [allTemplates, targetScope],
  );

  const varLabels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const v of allVariables) {
      map[v.code] = v.label;
    }
    return map;
  }, [allVariables]);

  const allowedVarCodes = useMemo(
    () => new Set(scopedVariables.map((v) => v.code)),
    [scopedVariables],
  );

  const parseResult = useMemo(
    () =>
      tokensToAst(tokens, {
        allowedVariables: allowedVarCodes.size > 0 ? allowedVarCodes : undefined,
        varLabels,
      }),
    [tokens, allowedVarCodes, varLabels],
  );

  const loadCatalogAndCategories = useCallback(async () => {
    try {
      const [catList, tplRes] = await Promise.all([
        fetchCategoriesLookup().catch(() => []),
        canView ? fetchCostFormulaTemplates().catch(() => null) : Promise.resolve(null),
      ]);
      setCategories(
        [...catList].sort((a, b) => (a.name || '').localeCompare(b.name || '')),
      );
      if (tplRes) {
        setAllVariables(tplRes.variables || []);
        setAllTemplates(tplRes.templates || []);
        // Seed builder with the first matching template if currently empty
        setTokens((prev) => {
          if (prev.length > 0) return prev;
          const first = (tplRes.templates || []).find((t) => t.scope === targetScope);
          if (first) {
            setSelectedTemplateCode(first.code);
            return astToTokens(first.ast);
          }
          return prev;
        });
      }
    } catch {
      // handled per-request
    }
  }, [canView, targetScope]);

  const loadFormulasList = useCallback(async () => {
    if (!canView) return;
    setLoadingList(true);
    try {
      const list = await fetchCostFormulas({
        target_scope: filterScope,
        category_id: filterCategoryId ?? undefined,
      });
      setFormulas(list);
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Không thể tải danh sách công thức giá vốn.');
    } finally {
      setLoadingList(false);
    }
  }, [canView, filterScope, filterCategoryId]);

  useEffect(() => {
    loadCatalogAndCategories();
  }, [loadCatalogAndCategories]);

  useEffect(() => {
    loadFormulasList();
  }, [loadFormulasList]);

  const handleSelectFormula = async (formula: CostFormulaDefinitionItem, preferActive = false) => {
    try {
      const detail = await fetchCostFormulaDetail(formula.id);
      const versions = detail.versions || [];
      const draftVer = versions.find((v) => v.status === 'DRAFT');
      const chosen = (preferActive ? detail.current_version : draftVer)
        || draftVer || detail.current_version || versions[0] || null;

      setSelectedFormula(detail);
      setEditingVersion(chosen);
      setFormulaCode(detail.code);
      setFormulaName(detail.name);
      setTargetScope(detail.target_scope);
      setCategoryId(detail.category_id ?? null);
      setIsActive(detail.is_active);
      setPreviewResult(null);
      setPreviewError(null);

      if (chosen) {
        setRoundingMode(chosen.rounding_mode);
        setZeroDivPolicy(chosen.zero_div_policy);
        setTokens(astToTokens(chosen.ast_json));
      } else {
        setTokens([]);
      }
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Không thể tải chi tiết công thức.');
    }
  };

  const handleNewFormula = () => {
    setSelectedFormula(null);
    setEditingVersion(null);
    setFormulaCode('');
    setFormulaName('');
    setTargetScope(filterScope);
    setCategoryId(filterCategoryId);
    setIsActive(true);
    setRoundingMode('ROUND_VND');
    setZeroDivPolicy('FALLBACK_CURRENT');
    setPreviewResult(null);
    setPreviewError(null);
    const defaultTpl = allTemplates.find((t) => t.scope === filterScope);
    if (defaultTpl) {
      setSelectedTemplateCode(defaultTpl.code);
      setTokens(astToTokens(defaultTpl.ast));
    } else {
      setSelectedTemplateCode(undefined);
      setTokens([]);
    }
  };

  const handleApplyTemplate = (code: string) => {
    setSelectedTemplateCode(code);
    const tpl = allTemplates.find((t) => t.code === code);
    if (!tpl) return;
    setTokens(astToTokens(tpl.ast));
    setPreviewResult(null);
    setPreviewError(null);
    if (!selectedFormula && !formulaName.trim()) {
      setFormulaName(tpl.name);
    }
    message.success(`Đã nạp mẫu "${tpl.name}" vào trình lắp.`);
  };

  const handleInsertToken = useCallback((input: FormulaChipInput, atIndex?: number) => {
    const newTok = makeToken(input);
    setTokens((prev) => {
      if (atIndex === undefined || atIndex < 0 || atIndex >= prev.length) {
        return [...prev, newTok];
      }
      const next = [...prev];
      next.splice(atIndex, 0, newTok);
      return next;
    });
    setPreviewResult(null);
  }, []);

  const handleRemoveToken = useCallback((id: string) => {
    setTokens((prev) => prev.filter((t) => t.id !== id));
    setPreviewResult(null);
  }, []);

  const handleMoveToken = useCallback((index: number, delta: -1 | 1) => {
    setTokens((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      return arrayMove(prev, index, target);
    });
    setPreviewResult(null);
  }, []);

  const handleUpdateNumberToken = useCallback((id: string, value: number) => {
    setTokens((prev) =>
      prev.map((t) => (t.id === id && t.kind === 'number' ? { ...t, value } : t)),
    );
    setPreviewResult(null);
  }, []);

  const handleDragStart = (event: DragStartEvent) => {
    const data = event.active.data.current as
      | PaletteDragData
      | { source: 'canvas'; token: FormulaChipToken }
      | undefined;
    if (data?.source === 'palette') {
      setActiveDragLabel(data.label);
    } else if (data?.source === 'canvas') {
      const tok = data.token;
      if (tok.kind === 'var') setActiveDragLabel(varLabels[tok.code] || tok.code);
      else if (tok.kind === 'number') setActiveDragLabel(String(tok.value));
      else if (tok.kind === 'fn') setActiveDragLabel(`${tok.fn}(`);
      else if (tok.kind === 'op') setActiveDragLabel(tok.op);
      else if (tok.kind === 'paren') setActiveDragLabel(tok.value);
      else setActiveDragLabel(',');
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDragLabel(null);
    const { active, over } = event;
    if (!over) return;

    const activeData = active.data.current as PaletteDragData | { source: 'canvas' } | undefined;
    if (activeData?.source === 'palette') {
      if (over.id === FORMULA_CANVAS_DROPPABLE_ID) {
        handleInsertToken(activeData.tokenInput);
        return;
      }
      const overIdx = tokens.findIndex((t) => t.id === over.id);
      handleInsertToken(activeData.tokenInput, overIdx >= 0 ? overIdx : undefined);
      return;
    }

    if (active.id !== over.id) {
      const oldIndex = tokens.findIndex((t) => t.id === active.id);
      const newIndex = tokens.findIndex((t) => t.id === over.id);
      if (oldIndex !== -1 && newIndex !== -1) {
        setTokens((prev) => arrayMove(prev, oldIndex, newIndex));
        setPreviewResult(null);
      }
    }
  };

  const handleRunPreview = async () => {
    if (!parseResult.valid || !parseResult.ast) {
      message.warning('Vui lòng hoàn thiện công thức hợp lệ trước khi xem trước.');
      return;
    }
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const scopedInputVars: Record<string, number> = {};
      for (const v of scopedVariables) {
        scopedInputVars[v.code] = sampleValues[v.code] ?? 0;
      }
      const res = await previewCostFormula({
        target_scope: targetScope,
        ast_json: parseResult.ast,
        variables: scopedInputVars,
        rounding_mode: roundingMode,
        zero_div_policy: zeroDivPolicy,
      });
      setPreviewResult(res);
    } catch (err: any) {
      const msg = err?.response?.data?.message || 'Không thể chạy xem trước công thức.';
      setPreviewError(msg);
      setPreviewResult(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!parseResult.valid || !parseResult.ast) {
      message.error('Công thức còn lỗi cú pháp, chưa thể lưu.');
      return;
    }

    setSaving(true);
    try {
      if (!selectedFormula) {
        if (!canCreate) {
          message.error('Bạn không có quyền tạo công thức mới.');
          return;
        }
        const trimmedCode = formulaCode.trim();
        const trimmedName = formulaName.trim();
        if (!trimmedCode || !trimmedName) {
          message.warning('Vui lòng nhập đầy đủ Mã công thức và Tên công thức.');
          return;
        }
        const created = await createCostFormulaDraft({
          code: trimmedCode,
          name: trimmedName,
          target_scope: targetScope,
          category_id: categoryId,
          ast_json: parseResult.ast,
          rounding_mode: roundingMode,
          zero_div_policy: zeroDivPolicy,
          is_active: isActive,
        });
        message.success('Đã tạo công thức nháp mới (v1).');
        await loadFormulasList();
        await handleSelectFormula(created.definition);
        return;
      }

      if (editingVersion?.status === 'DRAFT') {
        if (!canUpdate) {
          message.error('Bạn không có quyền cập nhật phiên bản nháp.');
          return;
        }
        await updateCostFormulaDraft(
          selectedFormula.id,
          {
            name: formulaName.trim() || selectedFormula.name,
            category_id: categoryId,
            is_active: isActive,
            ast_json: parseResult.ast,
            rounding_mode: roundingMode,
            zero_div_policy: zeroDivPolicy,
          },
          editingVersion.id,
        );
        message.success(`Đã lưu phiên bản nháp v${editingVersion.version_no}.`);
        await loadFormulasList();
        await handleSelectFormula(selectedFormula);
        return;
      }

      if (!canCreate && !canUpdate) {
        message.error('Bạn không có quyền tạo phiên bản nháp mới.');
        return;
      }
      const createdVer = await createCostFormulaDraftVersion(selectedFormula.id, {
        ast_json: parseResult.ast,
        rounding_mode: roundingMode,
        zero_div_policy: zeroDivPolicy,
      });
      message.success(
        `Đã tạo phiên bản nháp mới v${createdVer.version?.version_no ?? ''}.`,
      );
      await loadFormulasList();
      await handleSelectFormula(selectedFormula);
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Lỗi khi lưu công thức giá vốn.');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenActivateModal = () => {
    if (!selectedFormula || editingVersion?.status !== 'DRAFT') {
      message.warning('Chỉ có thể kích hoạt phiên bản ở trạng thái Nháp (DRAFT).');
      return;
    }
    if (!parseResult.valid || !parseResult.ast) {
      message.error('Công thức hiện tại có lỗi cú pháp. Hãy sửa hợp lệ trước khi kích hoạt.');
      return;
    }
    setActivateEffectiveFrom(dayjs());
    setActivateModalOpen(true);
  };

  const handleConfirmActivate = async () => {
    if (!selectedFormula || editingVersion?.status !== 'DRAFT' || !parseResult.ast) return;
    setActivating(true);
    try {
      // Save latest draft edits before activating so activated formula matches the canvas
      await updateCostFormulaDraft(
        selectedFormula.id,
        {
          name: formulaName.trim() || selectedFormula.name,
          category_id: categoryId,
          is_active: isActive,
          ast_json: parseResult.ast,
          rounding_mode: roundingMode,
          zero_div_policy: zeroDivPolicy,
        },
        editingVersion.id,
      );
      const res = await activateCostFormula(selectedFormula.id, {
        version_id: editingVersion.id,
        effective_from: activateEffectiveFrom
          ? activateEffectiveFrom.toISOString()
          : undefined,
      });
      message.success(
        `Đã kích hoạt phiên bản v${res.activated_version.version_no}.`,
      );
      setActivateModalOpen(false);
      await loadFormulasList();
      await handleSelectFormula(selectedFormula);
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Không thể kích hoạt công thức.');
    } finally {
      setActivating(false);
    }
  };

  const handleOpenHistory = async (formula: CostFormulaDefinitionItem) => {
    if (!canView) return;
    setHistoryFormula(formula);
    setHistoryOpen(true);
    setHistoryLoading(true);
    try {
      const res = await fetchCostFormulaHistory(formula.id);
      setHistoryFormula(res.formula);
      setHistoryVersions(res.versions || []);
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Không thể tải lịch sử phiên bản.');
    } finally {
      setHistoryLoading(false);
    }
  };

  const canEditCanvas = selectedFormula
    ? editingVersion?.status === 'DRAFT'
      ? canUpdate
      : canCreate || canUpdate
    : canCreate;

  const activeCategoryLabel = (catId: number | null | undefined) => {
    if (catId == null) return 'Mặc định toàn hệ thống';
    const found = categories.find((c) => c.id === catId);
    return found ? found.name : `Nhóm hàng #${catId}`;
  };

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: 12,
          marginBottom: 16,
        }}
      >
        <div>
          <Title level={4} style={{ margin: 0 }}>
            <Space>
              <CalculatorOutlined />
              <span>Công thức tính giá vốn (Kéo – Thả)</span>
            </Space>
          </Title>
          <Text type="secondary" style={{ fontSize: 13 }}>
            Thiết lập công thức tính giá vốn theo ngữ cảnh nhập kho hoặc theo nhóm hàng. Phiên bản mới chỉ áp dụng từ ngày hiệu lực và không tính lại quá khứ.
          </Text>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={loadFormulasList} disabled={!canView}>
            Làm mới
          </Button>
          {canCreate && (
            <Button type="primary" icon={<PlusOutlined />} onClick={handleNewFormula}>
              Tạo công thức mới
            </Button>
          )}
        </Space>
      </div>

      {!canView && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="Bạn chưa có quyền xem danh sách công thức giá vốn (COST_FORMULA:view)."
          description="Liên hệ quản trị viên để được cấp quyền xem hoặc chỉnh sửa công thức giá vốn."
        />
      )}

      {canView && (
        <Card size="small" title="VAT trong đơn giá nhập" style={{ marginBottom: 16 }}>
          <Space direction="vertical">
            <Space>
              <Switch
                aria-label="Tính VAT vào đơn giá nhập"
                checked={vatMode === 'INCLUDE'}
                disabled={!canUpdateSystem || vatMode === null || previewLoading}
                loading={loadingVatMode || savingVatMode}
                onChange={handleSaveVatMode}
              />
              <Text>
                {loadingVatMode ? 'Đang tải cài đặt VAT' : vatMode === null
                  ? 'Không tải được cài đặt VAT'
                  : vatMode === 'INCLUDE' ? 'Gồm VAT' : 'Chưa VAT'}
              </Text>
            </Space>
            <Text type="secondary">
              Áp dụng khi ghi nhận phiếu nhập. Công thức dùng biến vat_rate nhận đơn giá chưa VAT và tự tính thuế.
              Khi xem trước, nhập đơn giá mẫu theo cách công thức sẽ sử dụng.
            </Text>
          </Space>
        </Card>
      )}

      {/* Bộ lọc & Danh sách công thức */}
      {canView && (
        <Card
          size="small"
          title="Danh sách công thức theo ngữ cảnh & nhóm hàng"
          style={{ marginBottom: 16 }}
          extra={
            <Space wrap>
              <Select
                aria-label="Lọc ngữ cảnh"
                style={{ width: 220 }}
                value={filterScope}
                onChange={(val) => setFilterScope(val)}
                options={SCOPE_OPTIONS}
              />
              <Select
                aria-label="Lọc nhóm hàng"
                allowClear
                placeholder="Tất cả nhóm hàng"
                style={{ width: 220 }}
                value={filterCategoryId ?? undefined}
                onChange={(val) => setFilterCategoryId(val ?? null)}
                options={categories.map((c) => ({
                  value: c.id,
                  label: c.code ? `${c.code} - ${c.name}` : c.name,
                }))}
              />
            </Space>
          }
        >
          <Table
            size="small"
            loading={loadingList}
            rowKey="id"
            pagination={{ pageSize: 5 }}
            dataSource={formulas}
            rowClassName={(record) =>
              selectedFormula?.id === record.id ? 'ant-table-row-selected' : ''
            }
            columns={[
              {
                title: 'Mã',
                dataIndex: 'code',
                width: 150,
                render: (code: string) => <strong>{code}</strong>,
              },
              {
                title: 'Tên công thức',
                dataIndex: 'name',
              },
              {
                title: 'Ngữ cảnh',
                dataIndex: 'target_scope',
                width: 190,
                render: (scope: CostFormulaScope) => (
                  <Tag color="geekblue">{SCOPE_LABELS[scope] || scope}</Tag>
                ),
              },
              {
                title: 'Nhóm hàng',
                dataIndex: 'category_id',
                width: 180,
                render: (catId: number | null, row) =>
                  row.category?.name || activeCategoryLabel(catId),
              },
              {
                title: 'Phiên bản đang chạy',
                width: 170,
                render: (_, row) =>
                  row.current_version ? (
                    <Space size={4}>
                      <Tag color="green">
                        v{row.current_version.version_no} · Đang áp dụng
                      </Tag>
                    </Space>
                  ) : (
                    <Tag color="gold">Chưa kích hoạt (Nháp)</Tag>
                  ),
              },
              {
                title: 'Ngày hiệu lực',
                width: 150,
                render: (_, row) =>
                  row.current_version?.effective_from
                    ? dayjs(row.current_version.effective_from).format('DD/MM/YYYY HH:mm')
                    : '-',
              },
              {
                title: 'Thao tác',
                width: 200,
                render: (_, row) => (
                  <Space size={4}>
                    <Button
                      size="small"
                      icon={<FolderOpenOutlined />}
                      onClick={() => handleSelectFormula(row, true)}
                    >
                      Mở
                    </Button>
                    <Button
                      size="small"
                      icon={<HistoryOutlined />}
                      onClick={() => handleOpenHistory(row)}
                    >
                      Lịch sử
                    </Button>
                  </Space>
                ),
              },
            ]}
          />
        </Card>
      )}

      {/* Khu vực thiết kế & thông tin công thức */}
      <Card
        size="small"
        style={{ marginBottom: 16 }}
        title={
          <Space wrap>
            <span>
              {selectedFormula
                ? `Chỉnh sửa: ${selectedFormula.name} (${selectedFormula.code})`
                : 'Soạn công thức mới'}
            </span>
            {editingVersion && (
              <Tag color={VERSION_STATUS_TAG[editingVersion.status]?.color}>
                v{editingVersion.version_no} ·{' '}
                {VERSION_STATUS_TAG[editingVersion.status]?.label}
              </Tag>
            )}
          </Space>
        }
        extra={
          <Space wrap>
            <Select
              aria-label="Chọn mẫu dựng sẵn"
              placeholder="Chọn mẫu dựng sẵn..."
              style={{ width: 280 }}
              value={selectedTemplateCode}
              disabled={!canEditCanvas || scopedTemplates.length === 0}
              onChange={handleApplyTemplate}
              options={scopedTemplates.map((t) => ({
                value: t.code,
                label: t.name,
              }))}
            />
            {selectedFormula && canView && (
              <Button
                icon={<HistoryOutlined />}
                onClick={() => handleOpenHistory(selectedFormula)}
              >
                Lịch sử
              </Button>
            )}
            <Button
              type="primary"
              icon={<SaveOutlined />}
              loading={saving}
              disabled={!canEditCanvas || !parseResult.valid}
              onClick={handleSaveDraft}
            >
              {!selectedFormula
                ? 'Lưu công thức nháp'
                : editingVersion?.status === 'DRAFT'
                  ? 'Lưu nháp'
                  : 'Tạo bản nháp mới'}
            </Button>
            {selectedFormula && editingVersion?.status === 'DRAFT' && (
              <Tooltip
                title={
                  canUpdate
                    ? 'Kích hoạt phiên bản nháp này để áp dụng cho các chứng từ mới'
                    : 'Cần quyền COST_FORMULA:update để kích hoạt'
                }
              >
                <Button
                  type="primary"
                  style={{ background: '#389e0d', borderColor: '#389e0d' }}
                  icon={<CheckCircleOutlined />}
                  disabled={!canUpdate || !parseResult.valid}
                  onClick={handleOpenActivateModal}
                >
                  Kích hoạt
                </Button>
              </Tooltip>
            )}
          </Space>
        }
      >
        <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
          <Col xs={24} sm={12} md={6}>
            <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>
              Mã công thức
            </Text>
            <Input
              aria-label="Mã công thức"
              value={formulaCode}
              disabled={Boolean(selectedFormula) || !canCreate}
              onChange={(e) => setFormulaCode(e.target.value)}
              placeholder="VD: WAC_DEFAULT"
            />
          </Col>
          <Col xs={24} sm={12} md={6}>
            <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>
              Tên công thức
            </Text>
            <Input
              aria-label="Tên công thức"
              value={formulaName}
              disabled={!canEditCanvas}
              onChange={(e) => setFormulaName(e.target.value)}
              placeholder="VD: Bình quân gia quyền mặc định"
            />
          </Col>
          <Col xs={24} sm={12} md={6}>
            <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>
              Ngữ cảnh áp dụng
            </Text>
            <Select
              aria-label="Ngữ cảnh áp dụng"
              style={{ width: '100%' }}
              value={targetScope}
              disabled={Boolean(selectedFormula)}
              onChange={(val) => {
                setTargetScope(val);
                setPreviewResult(null);
              }}
              options={SCOPE_OPTIONS}
            />
          </Col>
          <Col xs={24} sm={12} md={6}>
            <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>
              Nhóm hàng (tuỳ chọn)
            </Text>
            <Select
              aria-label="Nhóm hàng áp dụng"
              allowClear
              placeholder="Mặc định toàn hệ thống"
              style={{ width: '100%' }}
              value={categoryId ?? undefined}
              disabled={!canEditCanvas}
              onChange={(val) => setCategoryId(val ?? null)}
              options={categories.map((c) => ({
                value: c.id,
                label: c.code ? `${c.code} - ${c.name}` : c.name,
              }))}
            />
          </Col>
        </Row>

        <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Space size={8}>
            <Text style={{ fontSize: 12 }}>Trạng thái công thức:</Text>
            <Switch
              checked={isActive}
              disabled={!canEditCanvas}
              onChange={setIsActive}
              checkedChildren="Bật"
              unCheckedChildren="Tắt"
            />
          </Space>
          {selectedFormula && editingVersion && editingVersion.status !== 'DRAFT' && (
            <Text type="secondary" style={{ fontSize: 12 }}>
              Phiên bản đang xem ở trạng thái {VERSION_STATUS_TAG[editingVersion.status]?.label}. Chỉnh sửa rồi bấm "Tạo bản nháp mới" để tạo phiên bản kế tiếp.
            </Text>
          )}
        </div>

        <Divider style={{ margin: '10px 0 14px' }} />

        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
        >
          <Row gutter={[16, 16]}>
            <Col xs={24} lg={9}>
              <FormulaPalette
                variables={scopedVariables}
                onInsertToken={(input) => handleInsertToken(input)}
                disabled={!canEditCanvas}
              />
            </Col>
            <Col xs={24} lg={15}>
              <FormulaCanvas
                tokens={tokens}
                varLabels={varLabels}
                parseResult={parseResult}
                disabled={!canEditCanvas}
                onRemoveToken={handleRemoveToken}
                onMoveToken={handleMoveToken}
                onUpdateNumberToken={handleUpdateNumberToken}
                onClearTokens={() => {
                  setTokens([]);
                  setPreviewResult(null);
                }}
              />
            </Col>
          </Row>
          <DragOverlay>
            {activeDragLabel ? (
              <Tag color="blue" style={{ padding: '4px 10px', fontSize: 13, boxShadow: '0 4px 12px rgba(0,0,0,0.15)' }}>
                {activeDragLabel}
              </Tag>
            ) : null}
          </DragOverlay>
        </DndContext>
      </Card>

      {/* Xem trước */}
      <FormulaPreviewPanel
        variables={scopedVariables}
        referencedVariables={parseResult.referencedVariables}
        sampleItemName={sampleItemName}
        onSampleItemNameChange={setSampleItemName}
        sampleValues={sampleValues}
        onSampleValueChange={(code, val) =>
          setSampleValues((prev) => ({ ...prev, [code]: val }))
        }
        roundingMode={roundingMode}
        onRoundingModeChange={setRoundingMode}
        zeroDivPolicy={zeroDivPolicy}
        onZeroDivPolicyChange={setZeroDivPolicy}
        canRunPreview={!savingVatMode && parseResult.valid && Boolean(parseResult.ast)}
        canPreviewPermission={canPreview}
        previewLoading={previewLoading}
        previewResult={previewResult}
        previewError={previewError}
        onRunPreview={handleRunPreview}
      />

      {/* Modal xác nhận kích hoạt */}
      <Modal
        open={activateModalOpen}
        title={
          <Space>
            <WarningOutlined style={{ color: '#faad14' }} />
            <span>Xác nhận kích hoạt công thức giá vốn</span>
          </Space>
        }
        okText="Xác nhận kích hoạt"
        cancelText="Huỷ"
        confirmLoading={activating}
        onOk={handleConfirmActivate}
        onCancel={() => setActivateModalOpen(false)}
      >
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="Lưu ý hiệu lực áp dụng"
          description="Phiên bản công thức chỉ áp dụng cho chứng từ từ ngày hiệu lực, không tính lại quá khứ."
        />
        <div style={{ marginBottom: 12 }}>
          <Text strong>Công thức: </Text>
          <Text>
            {formulaName} ({formulaCode}) — Phiên bản v{editingVersion?.version_no}
          </Text>
        </div>
        <div>
          <Text strong style={{ display: 'block', marginBottom: 6 }}>
            Thời điểm bắt đầu hiệu lực (effective_from):
          </Text>
          <DatePicker
            showTime
            style={{ width: '100%' }}
            format="DD/MM/YYYY HH:mm"
            value={activateEffectiveFrom}
            onChange={setActivateEffectiveFrom}
          />
        </div>
      </Modal>

      {/* Drawer lịch sử phiên bản */}
      <FormulaHistoryDrawer
        open={historyOpen}
        loading={historyLoading}
        formula={historyFormula}
        versions={historyVersions}
        onClose={() => setHistoryOpen(false)}
        onLoadVersionAst={(ver) => {
          setEditingVersion(ver);
          setRoundingMode(ver.rounding_mode);
          setZeroDivPolicy(ver.zero_div_policy);
          setTokens(astToTokens(ver.ast_json));
          setPreviewResult(null);
          message.info(`Đã nạp công thức từ phiên bản v${ver.version_no}.`);
        }}
      />
    </div>
  );
};

export default CostFormulaSettingsTab;
