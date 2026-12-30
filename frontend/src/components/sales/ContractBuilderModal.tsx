import { vnCalendarDay, formatVnDate } from '../../utils/dateUtils';
import { isPrivateFileUrl, normalizeSignedUrlsForStorage } from '../../utils/privateFile';
import usePermission from '../../hooks/usePermission';
import React, { useEffect, useState, useMemo } from 'react';
import SignedHtml, { signHtml } from '../common/SignedHtml';
import { Grid, Switch, Tag, Tooltip, Modal, Form, Select, Button, Checkbox, Row, Col, Input, DatePicker, Divider, Card, AutoComplete, message, Spin, Alert } from 'antd';
import { PrinterOutlined, ReloadOutlined, SaveOutlined, FileSyncOutlined, EyeOutlined, SyncOutlined } from '@ant-design/icons';
import { contractStatus, type ContractRevision } from '../../utils/contractStatus';
import {
    getPortalSaveConfirmContent,
    getPortalSwitchConfirmContent,
    nextPortalConfirmedOnToggle,
    shouldPromptPortalSave,
    type PortalConfirmAction,
    type PortalContractState,
} from '../../utils/contractPortalConfirm';
import {
    contractTemplateState,
    hasUnsavedContractEdits,
    shouldBumpRevisionSeq,
    shouldLateLoadContractTemplate,
    shouldResetContractForm,
    waitWithTimeout,
} from '../../utils/contractSaveState';
import { formatVndAmount } from '../../utils/manufacturerPriceHelper';
import dayjs from 'dayjs';
import { parseContractSignDate, serializeContractSignDate } from '../../utils/contractSignDate';
import AttachmentUpload from '../common/AttachmentUpload';
import api from '../../utils/api';
import { numberToWords } from '../../utils/numberToWords';
import { resolveOrderDisplayTotals } from '../../utils/orderMoneyDisplay';
import { escapeHtml, fillContractTemplate, textToHtml, buildContractPrintDocument, resolveContractCode, placeItemsTable } from '../../utils/contractRender';
import { sanitizePrintImageUrl } from '../../utils/portalPrintHtml';

const formatImgUrl = (url?: string) => {
    if (!url) return '';
    try {
        if (url.startsWith('[') || url.startsWith('{')) {
            const parsed = JSON.parse(url);
            if (Array.isArray(parsed) && parsed.length > 0) {
                url = parsed[0];
            }
        }
    } catch(e) {}
    if (!url) return '';
    // Handle Google Drive URLs - use thumbnail endpoint (uc?export=view is deprecated/blocked)
    if (/^https?:\/\//i.test(url) && url.includes('drive.google.com')) {
        let id = '';
        // Format: /file/d/FILE_ID/...
        const fileMatch = url.match(/\/d\/([a-zA-Z0-9_-]+)/);
        if (fileMatch && fileMatch[1]) {
            id = fileMatch[1];
        }
        // Format: ?id=FILE_ID
        if (!id) {
            const idMatch = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
            if (idMatch && idMatch[1]) id = idMatch[1];
        }
        if (id) {
            return `https://drive.google.com/thumbnail?id=${id}&sz=w1000`;
        }
    }
    if (isPrivateFileUrl(url)) return url;
    return sanitizePrintImageUrl(url, { origin: window.location.origin, uploadsMode: 'origin' });
};

interface Props {
    open: boolean;
    onCancel: () => void;
    onSuccess?: () => void | Promise<unknown>; // Added for reload
    initialData: any; // Order Data
    templates: Array<{ id: number; name: string; has_items_table: boolean; has_text_content: boolean }>;
}

const SELLER_KEYS = [
    'seller_company_name', 'seller_address', 'seller_phone', 'seller_email', 'seller_website',
    'seller_tax_code', 'seller_representative',
    'seller_bank_name', 'seller_bank_account', 'seller_bank_holder'
];

const TEXT_CONTENT_KEYS = ['text_content_1', 'text_content_2', 'text_content_3', 'text_content_4', 'text_content_5'];

const BUILT_IN_VARS = [
    'customer_name', 'customer_address', 'customer_tax_code', 'customer_representative', 'customer_position',
    'customer_legal_name', 'legal_name',
    'customer_legal_address', 'legal_address',
    'customer_legal_representative', 'legal_representative',
    'customer_einvoice_email', 'einvoice_email',
    'order_code', 'contract_code', 'order_date', 'total_amount_text', 'sign_date', 'items_table',
    ...SELLER_KEYS,
    ...TEXT_CONTENT_KEYS
];

function TemplatePicker({ templates, value, onChange, hasContent, loadTemplate, disabled }: {
    disabled: boolean;
    loadTemplate: (id: number) => Promise<boolean>;
    templates: Props['templates'];
    value?: number;
    onChange?: (id: number) => void;
    hasContent: boolean;
}) {
    const select = async (id: number) => {
        if (await loadTemplate(id)) onChange?.(id);
    };
    return <Select
        disabled={disabled}
        value={value}
        placeholder="Chọn mẫu hợp đồng"
        notFoundContent="Chưa có mẫu hợp đồng nào. Hãy nhờ quản trị viên tạo mẫu hợp đồng trước."
        optionLabelProp="label"
        virtual={false}
        options={templates.map(t => ({
            value: t.id, label: t.name,
            description: [
                t.has_items_table ? 'Bảng sản phẩm trong mẫu' : 'Bảng sản phẩm ở phụ lục',
                t.has_text_content && 'có phần tự soạn',
            ].filter(Boolean).join(', '),
        }))}
        optionRender={({ data }) => <div style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
            <strong>{data.label}</strong>
            <div style={{ fontSize: 12, color: '#595959' }}>{data.description}</div>
        </div>}
        onChange={id => {
            if (!hasContent) return select(id);
            Modal.confirm({
                title: 'Đổi mẫu hợp đồng?',
                content: 'Nội dung sẽ được tạo lại theo mẫu mới. Các chỉnh sửa tay có thể bị mất.',
                okText: 'Đổi mẫu', cancelText: 'Giữ mẫu hiện tại',
                onOk: () => select(id),
            });
        }}
    />;
}

function PortalSwitch({ value, onChange, html, order }: {
    value?: boolean;
    onChange?: (visible: boolean) => void;
    html: string;
    order?: PortalContractState | null;
}) {
    const [confirming, setConfirming] = useState(false);
    const [showPreview, setShowPreview] = useState(false);
    const content = getPortalSwitchConfirmContent(order);
    return <>
        <Switch checked={!!value} aria-label="Cho khách xem hợp đồng trên Portal"
            onChange={checked => {
                if (!checked) return onChange?.(false);
                setShowPreview(false);
                setConfirming(true);
            }} /> Cho khách xem hợp đồng trên Portal
        <Modal open={confirming} title={content.title}
            width={showPreview ? 840 : 480} okText={content.okText} cancelText={content.cancelText}
            onCancel={() => setConfirming(false)}
            onOk={() => { onChange?.(true); setConfirming(false); }}>
            <p>{content.description}</p>
            <Button icon={<EyeOutlined />} onClick={() => setShowPreview(!showPreview)}>
                {showPreview ? 'Ẩn xem trước' : 'Xem trước'}
            </Button>
            {showPreview && <SignedHtml profile="rich" html={html}
                style={{ maxHeight: '55vh', overflow: 'auto', padding: 16, overflowWrap: 'anywhere' }} />}
        </Modal>
    </>;
}

function confirmPortalSave(publishNow: boolean, order?: PortalContractState | null) {
    const content = getPortalSaveConfirmContent(publishNow, order);
    return new Promise<boolean | null>(resolve => {
        const dialog = Modal.confirm({
            // Bản nháp không hiện trên portal; khách chỉ thấy khi phát hành phiên bản (Lưu & tạo phiên bản).
            title: content.title,
            content: content.description,
            width: 580,
            okText: content.okText,
            cancelText: content.cancelText,
            onOk: () => resolve(true),
            onCancel: () => resolve(null),
            footer: (_, { OkBtn, CancelBtn }) => (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
                    <CancelBtn />
                    <Button onClick={() => { resolve(false); dialog.destroy(); }}>
                        {content.turnOffText}
                    </Button>
                    <OkBtn />
                </div>
            ),
        });
    });
}

// Mỗi lần mở hoặc đổi đơn có form và state riêng.
const ContractBuilderModal: React.FC<Props> = props =>
    props.open && props.initialData ? <ContractEditor key={props.initialData.id} {...props} /> : null;

const ContractEditor: React.FC<Props> = ({ open, onCancel, onSuccess, initialData, templates }) => {
    const [form] = Form.useForm();
    const screens = Grid.useBreakpoint();
    const isMobile = !screens.md;
    const [appendixImages, setAppendixImages] = useState<string[]>([]);
    const [previewHtml, setPreviewHtml] = useState('');
    const [customVariables, setCustomVariables] = useState<string[]>([]);
    const [saving, setSaving] = useState(false);
    const [uploading, setUploading] = useState(false);
    const active = React.useRef(false);
    const selectedTemplate = React.useRef<{ id: number; content: string } | null>(null);
    const loadingTemplateIdRef = React.useRef<number | null>(null);
    const templateRequest = React.useRef(0);
    const [loadingTemplate, setLoadingTemplate] = useState(false);
    const [initialTemplate, setInitialTemplate] = useState<{ id: number; content: string } | null>(null);
    const loadTemplate = async (id: number) => {
        const request = ++templateRequest.current;
        loadingTemplateIdRef.current = id;
        setLoadingTemplate(true);
        try {
            const { data } = await api.get(`/system/templates/${id}`);
            if (!active.current || request !== templateRequest.current) return false;
            if (data?.id !== id || typeof data.content !== 'string' || !data.content.trim()) {
                throw new Error('Invalid contract template');
            }
            selectedTemplate.current = data;
            return true;
        } catch {
            if (active.current && request === templateRequest.current) {
                message.error('Không tải được nội dung mẫu hợp đồng. Vui lòng chọn lại mẫu.');
            }
            return false;
        } finally {
            if (active.current && request === templateRequest.current) {
                loadingTemplateIdRef.current = null;
                setLoadingTemplate(false);
            }
        }
    };
    const startInitialTemplateLoad = (id: number) => {
        const pending = loadTemplate(id);
        const request = templateRequest.current;
        pending.then(ok => {
            if (!active.current || request !== templateRequest.current) return;
            if (ok) setInitialTemplate(selectedTemplate.current);
            else form.setFieldValue('template_id', undefined);
        });
    };
    React.useLayoutEffect(() => {
        active.current = true;
        return () => { active.current = false; };
    }, []);
    const saveLock = React.useRef(false);
    const editSeq = React.useRef<number>(0);
    const lastSavedSeq = React.useRef<number>(0);
    const initializedOrderId = React.useRef<string | number | null>(null);
    const initializedDataRef = React.useRef<any>(null);
    const latestVersionRef = React.useRef(initialData?.version);
    latestVersionRef.current = initialData?.version;
    const pendingRevisionCheckRef = React.useRef<{ versionBeforeSave: unknown } | null>(null);
    const [postSaveCheckTick, setPostSaveCheckTick] = useState(0);
    const portalConfirmedAction = React.useRef<PortalConfirmAction | null>(null);
    const [revisionSeq, setRevisionSeq] = useState(0);
    const [revisions, setRevisions] = useState<ContractRevision[]>([]);
    useEffect(() => {
        const pending = pendingRevisionCheckRef.current;
        if (!pending) return;
        pendingRevisionCheckRef.current = null;
        if (shouldBumpRevisionSeq({
            createVersion: true,
            versionBeforeSave: pending.versionBeforeSave as number | string | null | undefined,
            versionAfterReload: initialData?.version,
        })) {
            setRevisionSeq(seq => seq + 1);
        }
    }, [postSaveCheckTick, initialData?.version]);
    useEffect(() => {
        setRevisions([]);
        if (!open || !initialData?.id || !initialData.contract_html || initialData.contract_status === 'DRAFT') return;
        const controller = new AbortController();
        api.get(`/sales/${initialData.id}/revisions`, { signal: controller.signal })
            .then(({ data }) => {
                if (!controller.signal.aborted && Array.isArray(data)) setRevisions(data);
            })
            .catch(() => { /* Giữ trạng thái từ đơn nếu không tải được lịch sử. */ });
        return () => controller.abort();
    }, [open, initialData?.id, initialData?.contract_html, initialData?.contract_status, initialData?.version, revisionSeq]);
    const status = useMemo(() => contractStatus(initialData, revisions), [initialData, revisions]);
    const [autoFillValues, setAutoFillValues] = useState<boolean>(true);
    const [sellerInfo, setSellerInfo] = useState<Record<string, string>>({});
    const [sellerLoading, setSellerLoading] = useState(false);

    // Detect which text_content vars are used in current template
    const [activeTextContentVars, setActiveTextContentVars] = useState<string[]>([]);
    const [isUsingSavedHtml, setIsUsingSavedHtml] = useState(false);
    const [previewPending, setPreviewPending] = useState(false);
    const watchedTemplateId = Form.useWatch('template_id', form);
    const formTemplateId = initializedOrderId.current === initialData?.id ? watchedTemplateId : initialData?.contract_template_id;
    // Cho chọn mẫu thay thế nếu danh sách đã về nhưng thiếu ID đã lưu.
    const missingTemplate = templates.length > 0 && !templates.some(t => t.id === formTemplateId);
    const templateState = contractTemplateState(
        formTemplateId,
        selectedTemplate.current?.id,
        loadingTemplate,
        previewPending,
        missingTemplate,
    );
    const fieldsDisabled = saving || templateState.waiting;
    const isStale = Boolean(initialData?.contract_stale);

    // Fetch seller info on mount
    useEffect(() => {
        if (open) {
            let active = true;
            setSellerLoading(true);
            api.get('/system/seller-info')
                .then(res => {
                    if (!active) return;
                    const data = res.data || {};
                    setSellerInfo(data);
                    // Auto-fill seller fields in form
                    const sellerFormValues: any = {};
                    SELLER_KEYS.forEach(k => {
                        if (data[k]) sellerFormValues[k] = data[k];
                    });
                    form.setFieldsValue(sellerFormValues);
                })
                .catch(() => {
                    if (active) message.warning('Không tải được thông tin bên bán. Vui lòng kiểm tra hợp đồng.');
                })
                .finally(() => { if (active) setSellerLoading(false); });
            return () => { active = false; };
        }
    }, [open]);

    // Initial Setup
    useEffect(() => {
        if (open && initialData) {
            const sameOrder = initializedOrderId.current === initialData.id;
            const sameInitialData = sameOrder && initializedDataRef.current === initialData;
            const shouldReset = !sameInitialData && shouldResetContractForm({
                initializedOrderId: initializedOrderId.current,
                nextOrderId: initialData.id,
                dirtySinceSave: hasUnsavedContractEdits(editSeq.current, lastSavedSeq.current),
            });
            if (!shouldReset) {
                if (selectedTemplate.current != null || loadingTemplateIdRef.current != null) return;
                let formTemplateId = form.getFieldValue('template_id');
                if (
                    formTemplateId == null &&
                    sameInitialData &&
                    !hasUnsavedContractEdits(editSeq.current, lastSavedSeq.current) &&
                    templates.length > 0
                ) {
                    formTemplateId = templates[0].id;
                    form.setFieldValue('template_id', formTemplateId);
                }
                if (
                    typeof formTemplateId === 'number' &&
                    shouldLateLoadContractTemplate({
                        initializedOrderId: initializedOrderId.current,
                        nextOrderId: initialData.id,
                        selectedTemplateId: null,
                        loadingTemplateId: null,
                        formTemplateId,
                        templates,
                    })
                ) {
                    startInitialTemplateLoad(formTemplateId);
                }
                return;
            }
            initializedOrderId.current = initialData.id;
            initializedDataRef.current = initialData;
            lastSavedSeq.current = editSeq.current;

            // Restore saved appendix images or from items
            let restoredImages: string[] = [];
            if (initialData.contract_variables?.appendixImages) {
                 restoredImages = initialData.contract_variables.appendixImages;
            } else {
                 const itemImages = initialData.items?.map((i: any) => i.image_url || i.product?.image_url).filter(Boolean) || [];
                 restoredImages = [...new Set(itemImages)] as string[];
            }
            setAppendixImages(restoredImages);

            const initialVars = initialData.contract_variables || {};
            
            portalConfirmedAction.current = null;
            form.resetFields();
            const templateId = initialData.contract_template_id || (templates.length > 0 ? templates[0].id : undefined);
            form.setFieldsValue({
                template_id: templateId,
                include_product_list: initialVars.include_product_list !== false,
                is_contract_visible: initialVars.is_contract_visible !== false,
                ...initialVars,
                // Đặt sau ...initialVars: sign_date đã lưu là chuỗi DD/MM/YYYY, DatePicker cần dayjs.
                sign_date: parseContractSignDate(initialVars.sign_date),
            });

            setPreviewPending(false);
            setPreviewHtml(initialData.contract_html || '');
            setIsUsingSavedHtml(!!initialData.contract_html);
            templateRequest.current += 1;
            loadingTemplateIdRef.current = null;
            selectedTemplate.current = null;
            setInitialTemplate(null);
            setLoadingTemplate(false);
            setCustomVariables([]);
            setActiveTextContentVars([]);
            const id = form.getFieldValue('template_id');
            if (typeof id === 'number' && templates.some(t => t.id === id)) {
                startInitialTemplateLoad(id);
            }
        }
    }, [open, initialData, templates]);

    const extractVarsFromTemplate = (content: string) => {
        const matches = content.matchAll(/\{\{([^}]+)\}\}/g);
        const templateVars = new Set(Array.from(matches, match => match[1].trim()));
        const extractedVars = [...templateVars].filter(key => !BUILT_IN_VARS.includes(key));
        setCustomVariables(prev =>
            prev.length === extractedVars.length && prev.every((v, i) => v === extractedVars[i])
                ? prev : extractedVars);
        setActiveTextContentVars(TEXT_CONTENT_KEYS.filter(key => templateVars.has(key)));
        return extractedVars;
    };

    const suggestions = useMemo(() => {
        if (!initialData?.customer) return [];
        const c = initialData.customer;
        const opts: {value: string, label: string}[] = [];
        if (c.name) opts.push({ value: c.name, label: `Tên: ${c.name}` });
        if (c.legal_name) opts.push({ value: c.legal_name, label: `Pháp nhân: ${c.legal_name}` });
        if (c.phone) opts.push({ value: c.phone, label: `SĐT: ${c.phone}` });
        if (c.email) opts.push({ value: c.email, label: `Email: ${c.email}` });
        if (c.tax_code) opts.push({ value: c.tax_code, label: `MST: ${c.tax_code}` });
        if (c.address) opts.push({ value: c.address, label: `Địa chỉ: ${c.address}` });
        if (c.legal_address) opts.push({ value: c.legal_address, label: `ĐC Pháp nhân: ${c.legal_address}` });
        if (c.legal_representative) opts.push({ value: c.legal_representative, label: `Đại diện: ${c.legal_representative}` });
        
        // Add contacts
        c.contacts?.forEach((contact: any) => {
            if (contact.name) opts.push({ value: contact.name, label: `Liên hệ: ${contact.name}` });
            if (contact.phone) opts.push({ value: contact.phone, label: `SĐT LH: ${contact.phone}` });
            if (contact.email) opts.push({ value: contact.email, label: `Email LH: ${contact.email}` });
        });
        
        return opts;
    }, [initialData]);

    // Build seller suggestions from actual data
    const erp4uSuggestions = useMemo(() => {
        const opts: {value: string, label: string}[] = [];
        if (sellerInfo.seller_company_name) opts.push({ value: sellerInfo.seller_company_name, label: `Pháp nhân: ${sellerInfo.seller_company_name}` });
        if (sellerInfo.seller_tax_code) opts.push({ value: sellerInfo.seller_tax_code, label: `MST: ${sellerInfo.seller_tax_code}` });
        if (sellerInfo.seller_address) opts.push({ value: sellerInfo.seller_address, label: `Địa chỉ: ${sellerInfo.seller_address}` });
        if (sellerInfo.seller_phone) opts.push({ value: sellerInfo.seller_phone, label: `Hotline: ${sellerInfo.seller_phone}` });
        if (sellerInfo.seller_email) opts.push({ value: sellerInfo.seller_email, label: `Email: ${sellerInfo.seller_email}` });
        if (sellerInfo.seller_website) opts.push({ value: sellerInfo.seller_website, label: `Website: ${sellerInfo.seller_website}` });
        if (sellerInfo.seller_representative) opts.push({ value: sellerInfo.seller_representative, label: `Đại diện: ${sellerInfo.seller_representative}` });
        if (sellerInfo.seller_bank_name) opts.push({ value: sellerInfo.seller_bank_name, label: `Ngân hàng: ${sellerInfo.seller_bank_name}` });
        if (sellerInfo.seller_bank_account) opts.push({ value: sellerInfo.seller_bank_account, label: `STK: ${sellerInfo.seller_bank_account}` });
        if (sellerInfo.seller_bank_holder) opts.push({ value: sellerInfo.seller_bank_holder, label: `Chủ TK: ${sellerInfo.seller_bank_holder}` });
        return opts;
    }, [sellerInfo]);

    const customerVars = useMemo(() => customVariables.filter(v => ['buyer', 'customer', 'khach_hang', 'ben_mua', 'dai_dien', 'sdt', 'email', 'mst', 'address', 'dia_chi'].some(k => v.toLowerCase().includes(k))), [customVariables]);
    const erp4uVars = useMemo(() => customVariables.filter(v => ['seller', 'erp4u', 'ben_ban', 'nhan_vien'].some(k => v.toLowerCase().includes(k))), [customVariables]);
    const orderVars = useMemo(() => customVariables.filter(v => ['total', 'subtotal', 'vat', 'tien', 'gia_tri', 'word', 'discount', 'giam_gia', 'chi_phi'].some(k => v.toLowerCase().includes(k))), [customVariables]);
    const otherVars = useMemo(() => customVariables.filter(v => !customerVars.includes(v) && !erp4uVars.includes(v) && !orderVars.includes(v)), [customVariables, customerVars, erp4uVars, orderVars]);

    const applyOrderTotals = () => {
        const totals = resolveOrderDisplayTotals(initialData);

        const updates: any = {};
        orderVars.forEach(v => {
            const vl = v.toLowerCase();
            if (vl.includes('subtotal') || vl.includes('sub_total') || vl.includes('tien_hang')) updates[v] = formatVndAmount(totals.itemsSubtotal);
            else if (vl.includes('vat') || vl.includes('thue')) updates[v] = formatVndAmount(totals.vatAmount);
            else if (vl.includes('word') || vl.includes('bang_chu') || vl.includes('chu')) updates[v] = numberToWords(totals.totalAmount);
            else if (vl.includes('total') || vl.includes('tong_cong')) updates[v] = formatVndAmount(totals.totalAmount);
        });
        if (Object.keys(updates).length > 0) {
            form.setFieldsValue(updates);
            if (!isUsingSavedHtml) {
                handleGeneratePreview();
            }
        }
    };

    useEffect(() => {
        if (autoFillValues && orderVars.length > 0 && !hasUnsavedContractEdits(editSeq.current, lastSavedSeq.current)) {
            applyOrderTotals();
        }
    }, [autoFillValues, orderVars, initialData, form, isUsingSavedHtml]);

    useEffect(() => {
        if (!initialTemplate || initialTemplate !== selectedTemplate.current) return;
        if (isUsingSavedHtml && !templateState.regenerate) extractVarsFromTemplate(initialTemplate.content);
        else handleGeneratePreview();
    }, [initialTemplate]);

    useEffect(() => {
        if (open && initialData && !isUsingSavedHtml && Object.keys(sellerInfo).length) {
            handleGeneratePreview();
        }
    }, [sellerInfo]);

    const handleGeneratePreview = (images = appendixImages) => {
        if (!active.current) return;
        // Khi mẫu vừa về, các trường tùy chỉnh có thể chưa được render.
        const values = previewPending ? form.getFieldsValue(true) : form.getFieldsValue();
        const template = selectedTemplate.current;
        if (!template || template.id !== values.template_id) {
            // Hợp đồng cũ không gắn mẫu: biến không sinh lại HTML, giữ cách lưu như trước.
            if (values.template_id != null) setPreviewPending(true);
            return;
        }

        let content = template.content;

        const extractedVars = extractVarsFromTemplate(content);

        const data: any = {
            customer_name: initialData.customer?.name || '...',
            customer_address: initialData.customer?.address || '...',
            customer_tax_code: initialData.customer?.tax_code || '...',
            customer_representative: initialData.customer?.representative_name || initialData.customer?.legal_representative || '...',
            customer_position: initialData.customer?.representative_position || 'Giám Đốc',

            // Customer Legal Entity Info
            customer_legal_name: initialData.customer?.legal_name || '...',
            legal_name: initialData.customer?.legal_name || '...',
            customer_legal_address: initialData.customer?.legal_address || '...',
            legal_address: initialData.customer?.legal_address || '...',
            customer_legal_representative: initialData.customer?.legal_representative || '...',
            legal_representative: initialData.customer?.legal_representative || '...',
            customer_einvoice_email: initialData.customer?.einvoice_email || '...',
            einvoice_email: initialData.customer?.einvoice_email || '...',

            order_code: initialData.order_code || '...',
            contract_code: resolveContractCode(initialData, vnCalendarDay().format('YYYY')),
            order_date: formatVnDate(initialData.order_date),
            total_amount_text: formatVndAmount(resolveOrderDisplayTotals(initialData).totalAmount) + ' đ',

            // Seller info from settings
            ...sellerInfo,

            // Custom fields that might be in the form (placeholder)
            ...values,
            sign_date: values.sign_date ? dayjs(values.sign_date).format('DD/MM/YYYY') : '...'
        };

        // Convert text_content newlines to <br/> for HTML rendering
        TEXT_CONTENT_KEYS.forEach(key => {
            if (data[key] && typeof data[key] === 'string') {
                data[key] = textToHtml(data[key]);
            }
        });

        // 2. Replace Placeholders (giá trị được thoát HTML)
        content = fillContractTemplate(content, data, TEXT_CONTENT_KEYS);
        
        // Ensure unknown variables are not completely hidden or left as {{code}}, maybe leave them so user sees they are missing?
        // We leave them so the user knows they need to fill them, or we can replace them with a red span.
        const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        extractedVars.forEach(key => {
             if (!data[key]) {
                  const regex = new RegExp(`\\{\\{${escapeRegex(key)}\\}\\}`, 'g');
                  content = content.replace(regex, () => `<span style="color:red; background: #ffe6e6; border-bottom: 1px dotted red;"> [Điền: ${escapeHtml(key)}] </span>`);
             }
        });

        // Also mark unfilled text_content vars
        TEXT_CONTENT_KEYS.forEach(key => {
            if (!values[key]) {
                const regex = new RegExp(`\\{\\{${escapeRegex(key)}\\}\\}`, 'g');
                content = content.replace(regex, () => `<span style="color:purple; background: #f3e8ff; border-bottom: 1px dotted purple;"> [Soạn: ${escapeHtml(key)}] </span>`);
            }
        });

        // 3. Generate Appendix
        let productAppendixHtml = '';
        let imagesAppendixHtml = '';
        let productTableHtml = '';
        let productInlineHtml = '';

        // Product List
        if (values.include_product_list) {
            const totals = resolveOrderDisplayTotals(initialData);
            const { itemsSubtotal: subtotal, discountAmount: discountValue, vatAmount: vat, shippingFee, totalAmount } = totals;

            let tfootHtml = `
                             <tr>
                                <td colspan="5" style="text-align:right; padding: 8px;">Cộng tiền hàng:</td>
                                <td style="text-align:right; padding: 8px;">${formatVndAmount(subtotal)}</td>
                            </tr>
            `;
            if (discountValue > 0) {
                tfootHtml += `
                             <tr>
                                <td colspan="5" style="text-align:right; padding: 8px;">Chiết khấu:</td>
                                <td style="text-align:right; padding: 8px;">-${formatVndAmount(discountValue)}</td>
                            </tr>
                `;
            }
            if (vat > 0) {
                tfootHtml += `
                             <tr>
                                <td colspan="5" style="text-align:right; padding: 8px;">Thuế GTGT (${escapeHtml(initialData.vat_rate || 0)}%):</td>
                                <td style="text-align:right; padding: 8px;">${formatVndAmount(vat)}</td>
                            </tr>
                `;
            }
            if (shippingFee > 0) {
                tfootHtml += `
                             <tr>
                                <td colspan="5" style="text-align:right; padding: 8px;">Phí vận chuyển:</td>
                                <td style="text-align:right; padding: 8px;">${formatVndAmount(shippingFee)}</td>
                            </tr>
                `;
            }
            tfootHtml += `
                             <tr>
                                <td colspan="5" style="text-align:right; padding: 8px; font-weight:bold">Tổng cộng:</td>
                                <td style="text-align:right; padding: 8px; font-weight:bold">${formatVndAmount(totalAmount)}</td>
                            </tr>
            `;

            productTableHtml = `
                    <table border="1" style="width:100%; border-collapse:collapse; margin-top: 20px;">
                        <thead>
                            <tr style="background:#f5f5f5">
                                <th style="padding: 8px;">STT</th>
                                <th style="padding: 8px;">Hình ảnh</th>
                                <th style="padding: 8px;">Tên sản phẩm / SKU</th>
                                <th style="padding: 8px;">Số lượng</th>
                                <th style="padding: 8px;">Đơn giá</th>
                                <th style="padding: 8px;">Thành tiền</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${initialData.items?.map((item: any, index: number) => {
                                const imgSrc = formatImgUrl(item.image_url || item.product?.image_url);
                                return `
                                <tr>
                                    <td style="text-align:center; padding: 8px;">${index + 1}</td>
                                    <td style="text-align:center; padding: 8px;">
                                        ${imgSrc ? `<img src="${escapeHtml(imgSrc)}" style="width: 50px; height: 50px; object-fit: cover;" />` : ''}
                                    </td>
                                    <td style="padding: 8px;">
                                        <div><b>${escapeHtml(item.sku || 'SP')}</b></div>
                                        <div style="font-size: 12px; color: #666;">${escapeHtml(item.product?.name || '')}</div>
                                    </td>
                                    <td style="text-align:center; padding: 8px;">${escapeHtml(item.quantity)}</td>
                                    <td style="text-align:right; padding: 8px;">${formatVndAmount(Number(item.unit_price || 0))}</td>
                                    <td style="text-align:right; padding: 8px;">${formatVndAmount(Math.round(Number(item.quantity || 0) * Number(item.unit_price || 0)))}</td>
                                </tr>
                            `;
                            }).join('')}
                        </tbody>
                        <tfoot>
                            ${tfootHtml}
                        </tfoot>
                    </table>
            `;
            productInlineHtml = `<div style="margin: 12px 0;">${productTableHtml}</div>`;
            productAppendixHtml = `
                <div style="page-break-before: always;">
                    <h3 style="text-align: center; text-transform: uppercase; margin-top: 30px;">Phụ Lục 01: Danh Sách Sản Phẩm</h3>
                    ${productTableHtml}
                </div>
            `;
        }

        // Images Appendix
        if (images.length > 0) {
            imagesAppendixHtml = `
                <div style="page-break-before: always;">
                    <h3 style="text-align: center; text-transform: uppercase; margin-top: 30px;">Phụ Lục 02: Hình Ảnh Tham Khảo</h3>
                    <div style="display: flex; flex-wrap: wrap; gap: 20px; justify-content: center; margin-top: 20px;">
                        ${images.map(img => {
                            const matchingItems = initialData.items?.filter((i: any) => (i.image_url || i.product?.image_url) === img) || [];
                            let captionHtml = '';
                            if (matchingItems.length > 0) {
                                // Find first item that has vat_content or name to avoid duplication if same image is used
                                const item = matchingItems[0];
                                const vatContent = item.vat_content || item.product?.vat_content || '';
                                const productName = item.product?.name || item.sku || '';
                                
                                let captionText = '';
                                if (vatContent && productName) {
                                    captionText = `${vatContent} - ${productName}`;
                                } else if (vatContent) {
                                    captionText = vatContent;
                                } else if (productName) {
                                    captionText = productName;
                                }
                                
                                if (captionText) {
                                    captionHtml = `<div style="margin-top: 8px; font-size: 14px; font-weight: 500; color: #333;">${escapeHtml(captionText)}</div>`;
                                }
                            }
                            
                            const imgSrc = formatImgUrl(img);
                            if (!imgSrc && !captionHtml) return '';
                            return `
                                <div style="text-align: center; border: 1px solid #ddd; padding: 10px; border-radius: 8px; max-width: 320px;">
                                    ${imgSrc ? `<img src="${escapeHtml(imgSrc)}" style="max-width: 300px; max-height: 300px; object-fit: contain;" />` : ''}
                                    ${captionHtml}
                                </div>
                            `;
                        }).join('')}
                    </div>
                </div>
            `;
        }

        // {{items_table}}: chèn bảng sản phẩm đúng vị trí placeholder; không có placeholder thì nối phụ lục sản phẩm ở cuối.
        // Phụ lục hình ảnh luôn nằm sau cùng.
        content = placeItemsTable(content, productInlineHtml, productAppendixHtml) + imagesAppendixHtml;

        setIsUsingSavedHtml(false);
        setPreviewHtml(content);
        setPreviewPending(false);
    };

    const finalHtmlToSave = previewHtml.replace(/<span style="color:red; background: #ffe6e6; border-bottom: 1px dotted red;"> \[Điền: [^\]]+\] <\/span>/g, '...')
        .replace(/<span style="color:purple; background: #f3e8ff; border-bottom: 1px dotted purple;"> \[Soạn: [^\]]+\] <\/span>/g, '...');

    const { canCreate, canUpdate } = usePermission('SALES');
    const handleSave = async (createVersion: boolean = false) => {
        if (!active.current || templateState.saveBlocked || uploading || saveLock.current || !canUpdate || (createVersion && !canCreate)) return;
        saveLock.current = true;
        try {
            if (isStale && isUsingSavedHtml) {
                const proceed = await new Promise<boolean>((resolve) => Modal.confirm({
                    title: 'Hợp đồng đang lệch với đơn',
                    content: 'Nội dung hợp đồng đã lưu chưa phản ánh các thay đổi mới của đơn. Bấm "Tạo lại hợp đồng" để cập nhật trước khi lưu, hoặc chọn lưu nguyên bản cũ.',
                    okText: 'Vẫn lưu bản cũ',
                    cancelText: 'Quay lại',
                    onOk: () => resolve(true),
                    onCancel: () => resolve(false),
                }));
                if (!active.current || !proceed) return;
            }
            setSaving(true);
            const savedSeq = editSeq.current;
            const values = form.getFieldsValue();
            
            if (!previewHtml.trim() || !selectedTemplate.current || selectedTemplate.current.id !== values.template_id) {
                message.error("Vui lòng chọn mẫu hợp đồng");
                return;
            }
            let visible = values.is_contract_visible;
            if (shouldPromptPortalSave({
                visible,
                confirmedAction: portalConfirmedAction.current,
                publishNow: createVersion,
                order: initialData,
            })) {
                const choice = await confirmPortalSave(createVersion, initialData);
                if (!active.current || choice === null) return;
                visible = choice;
                portalConfirmedAction.current = createVersion ? 'publish' : 'draft'; // đã chọn cho hành động lưu này: lần thử lại cùng hành động không hỏi lại
                form.setFieldValue('is_contract_visible', visible);
            }
            const sign_date = serializeContractSignDate(values.sign_date);

            const versionBeforeSave = latestVersionRef.current;

            // Một lệnh duy nhất: server lưu hợp đồng và (nếu cần) tạo version trong cùng giao dịch.
            await api.put(`/sales/${initialData.id}/contract`, {
                contract_template_id: values.template_id,
                contract_html: normalizeSignedUrlsForStorage(finalHtmlToSave),
                contract_variables: { ...values, is_contract_visible: visible, sign_date, appendixImages: appendixImages.map(url => normalizeSignedUrlsForStorage(url)) },
                create_version: createVersion,
            }, { timeout: 60000 });
            if (!active.current) return;
            lastSavedSeq.current = savedSeq;
            message.success(createVersion ? "Đã lưu hợp đồng và tạo phiên bản mới!" : "Đã lưu bản nháp hợp đồng thành công!");

            const r = await waitWithTimeout(Promise.resolve().then(() => onSuccess?.()), 15000);
            if (!active.current) return;
            if (r === 'timeout' || r === 'error') {
                message.warning('Đã lưu hợp đồng nhưng chưa tải lại được đơn. Đóng và mở lại hợp đồng để xem bản mới nhất.');
            }
            if (createVersion) {
                pendingRevisionCheckRef.current = { versionBeforeSave };
                setPostSaveCheckTick(tick => tick + 1);
            }
        } catch(e) {
            if (!active.current) return;
            const code = (e as { code?: string })?.code;
            message.error(code === 'ECONNABORTED' || code === 'ETIMEDOUT'
                ? 'Lưu quá thời gian, vui lòng thử lại' : 'Lỗi khi lưu hợp đồng');
        } finally {
            saveLock.current = false;
            if (active.current) setSaving(false);
        }
    };

    const handlePrint = async () => {
        const printWindow = window.open('', '_blank');
        if (printWindow) {
            let printable: string;
            try {
                printable = await signHtml(previewHtml, true);
            } catch {
                printWindow.close();
                message.error('Không tải được tệp trong hợp đồng.');
                return;
            }
            if (printWindow.closed) return;
            printWindow.document.write(buildContractPrintDocument(`In Hợp Đồng - ${initialData.order_code || ''}`, printable, `
                            @page { 
                                size: A4 portrait; 
                                margin: 10mm 12mm 10mm 12mm; 
                            }
                            * { box-sizing: border-box; }
                            body { 
                                font-family: 'Times New Roman', serif; 
                                font-size: 12pt; 
                                line-height: 1.5; 
                                padding: 10mm 12mm;
                                margin: 0;
                                -webkit-print-color-adjust: exact !important;
                                print-color-adjust: exact !important;
                            }
                            table { border-collapse: collapse; width: 100%; page-break-inside: avoid; }
                            tr, td { page-break-inside: avoid; }
                            th, td { border: 1px solid #000; padding: 5px; }
                            /* Prevent signatures and other blocks from breaking */
                            .keep-together { page-break-inside: avoid; }
                            @media print {
                                body { padding: 0 !important; }
                                .no-print { display: none; }
                            }
                        `));
            printWindow.document.close();
            // Wait for images to load?
            setTimeout(() => {
                printWindow.print();
            }, 1000);
        }
    };

    const handleResetImages = () => {
        if (saving) return;
        editSeq.current += 1;
        const itemImages = initialData.items?.filter((i: any) => i.image_url).map((i: any) => i.image_url) || [];
        const images = [...new Set(itemImages)] as string[];
        setAppendixImages(images);
        handleGeneratePreview(images);
    }

    return (
        <Modal
            title={<div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, paddingRight: 28 }}>
                Soạn Thảo Hợp Đồng <Tag color={initialData?.contract_status === 'OFFICIAL' ? 'green' : 'blue'}>{status}</Tag>
            </div>}
            open={open}
            closable={!saving}
            onCancel={() => { if (!saving) onCancel(); }}
            width={isMobile ? '100vw' : 1200}
            style={isMobile ? { top: 0, maxWidth: '100vw', margin: 0, paddingBottom: 0 } : { top: 20 }}
            footer={[
                 <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, width: '100%' }} key="footer-group">
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        {canUpdate && <Button type="primary" icon={<SaveOutlined />} onClick={() => handleSave(false)} loading={saving} disabled={uploading || templateState.saveBlocked}>
                            Lưu bản nháp
                        </Button>}
                        {canUpdate && canCreate && <Tooltip title="Tạo bản lưu trữ không thể chỉnh sửa.">
                            <Button icon={<FileSyncOutlined />} onClick={() => handleSave(true)} disabled={saving || uploading || templateState.saveBlocked}>
                                Lưu &amp; tạo phiên bản
                            </Button>
                        </Tooltip>}
                    </div>
                    <div>
                        <Button key="cancel" disabled={saving} onClick={onCancel}>Đóng</Button>
                        <Button key="print" icon={<PrinterOutlined />} disabled={!previewHtml.trim()} onClick={handlePrint} size="middle" style={{ marginLeft: 8 }}>
                            In Hợp Đồng
                        </Button>
                    </div>
                 </div>
            ]}
        >
            {templateState.waiting && <Alert type="info" message="Đang tải mẫu hợp đồng..." />}
            {isStale && isUsingSavedHtml && (
                <Alert
                    type="warning"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message="Hợp đồng lệch với đơn"
                    description="Đơn đã được sửa (sản phẩm, số lượng, giá, VAT hoặc chiết khấu) sau khi lưu hợp đồng."
                    action={<Button size="small" type="primary" icon={<SyncOutlined />} disabled={fieldsDisabled} onClick={() => { editSeq.current += 1; handleGeneratePreview(); }}>Tạo lại hợp đồng</Button>}
                />
            )}
            <Row gutter={isMobile ? 0 : 24} style={isMobile ? undefined : { height: '70vh' }}>
                <Col xs={24} md={7} style={isMobile ? { marginBottom: 12 } : { borderRight: '1px solid #f0f0f0', height: '100%', overflowY: 'auto', overflowWrap: 'anywhere', paddingRight: 10 }}>
                    <Form form={form} layout="vertical" disabled={fieldsDisabled} onValuesChange={changed => {
                        editSeq.current += 1;
                        if ('is_contract_visible' in changed) portalConfirmedAction.current = nextPortalConfirmedOnToggle();
                        else handleGeneratePreview();
                    }}>
                        <Card title="Thông Tin Chung" size="small" bordered={false}>
                            <Form.Item name="template_id" label="Mẫu Hợp Đồng">
                                <TemplatePicker disabled={saving || loadingTemplate || (templateState.waiting && !missingTemplate)} templates={templates} loadTemplate={loadTemplate} hasContent={!!form.getFieldValue('template_id') || status !== 'Chưa có hợp đồng'} />
                            </Form.Item>
                            <Form.Item name="sign_date" label="Ngày Ký (Hiển thị)">
                                <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} placeholder="Chọn ngày ký" />
                            </Form.Item>
                            <Form.Item name="is_contract_visible" style={{ marginBottom: 0 }}>
                                <PortalSwitch html={finalHtmlToSave} order={initialData} />
                            </Form.Item>
                        </Card>

                        {/* Text Content Section - only show if template uses text_content vars */}
                        {activeTextContentVars.length > 0 && (
                            <>
                                <Divider style={{ margin: '12px 0' }} />
                                <Card title="Nội Dung Tự Soạn" size="small" bordered={true} style={{ marginBottom: 10, borderColor: '#d3adf7' }} headStyle={{ background: '#f9f0ff', fontSize: 13 }}>
                                    <div style={{ marginBottom: 8, fontSize: 12, color: '#888' }}>
                                        <i>Nhập nội dung văn bản dài. Hỗ trợ xuống dòng.</i>
                                    </div>
                                    {activeTextContentVars.map((v, idx) => (
                                        <Form.Item key={v} name={v} label={<span style={{ fontWeight: 500, fontFamily: 'monospace', fontSize: 12 }}>{`{{${v}}}`} — <span style={{ fontFamily: 'inherit', color: '#666' }}>Nội dung {idx + 1}</span></span>} style={{ marginBottom: 12 }}>
                                            <Input.TextArea rows={3} placeholder={`Nhập nội dung tự soạn ${idx + 1}...`} />
                                        </Form.Item>
                                    ))}
                                </Card>
                            </>
                        )}

                        {customVariables.length > 0 && (
                            <>
                                <Divider style={{ margin: '12px 0' }} />
                                <div style={{ fontWeight: 'bold', color: '#272F72', marginBottom: 10, fontSize: 15 }}>Thông Tin Điền Thêm</div>
                                <div style={{ marginBottom: 12, fontSize: 13, color: '#666' }}>
                                    <i>Các biến tùy chỉnh từ mẫu ({customVariables.length} biến):</i>
                                </div>
                                
                                {customerVars.length > 0 && (
                                    <Card title="Thông Tin Khách Hàng (Bên Mua)" size="small" bordered={true} style={{ marginBottom: 10, borderColor: '#d9d9d9' }} headStyle={{ background: '#fafafa', fontSize: 13 }}>
                                        {customerVars.map(v => (
                                            <Form.Item key={v} name={v} label={<span style={{ fontWeight: 500, fontFamily: 'monospace', fontSize: 12 }}>{`{${v}}`}</span>} style={{ marginBottom: 12 }}>
                                                <AutoComplete
                                                    options={suggestions}
                                                    placeholder={`Tìm thông tin KH...`}
                                                    filterOption={(inputValue: string, option: any) =>
                                                        String(option!.label).toUpperCase().indexOf(inputValue.toUpperCase()) !== -1 ||
                                                        String(option!.value).toUpperCase().indexOf(inputValue.toUpperCase()) !== -1
                                                    }
                                                    allowClear
                                                />
                                            </Form.Item>
                                        ))}
                                    </Card>
                                )}

                                {erp4uVars.length > 0 && (
                                    <Card title="Thông tin bên bán" size="small" bordered={true} style={{ marginBottom: 10, borderColor: '#d9d9d9' }} headStyle={{ background: '#fafafa', fontSize: 13 }}>
                                        {erp4uVars.map(v => (
                                            <Form.Item key={v} name={v} label={<span style={{ fontWeight: 500, fontFamily: 'monospace', fontSize: 12 }}>{`{${v}}`}</span>} style={{ marginBottom: 12 }}>
                                                <AutoComplete
                                                    options={erp4uSuggestions}
                                                    placeholder="Tìm thông tin bên bán..."
                                                    filterOption={(inputValue: string, option: any) =>
                                                        String(option!.label).toUpperCase().indexOf(inputValue.toUpperCase()) !== -1 ||
                                                        String(option!.value).toUpperCase().indexOf(inputValue.toUpperCase()) !== -1
                                                    }
                                                    allowClear
                                                />
                                            </Form.Item>
                                        ))}
                                    </Card>
                                )}

                                {orderVars.length > 0 && (
                                    <Card title={<div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <span>Giá Trị Đơn Hàng</span>
                                    </div>} size="small" bordered={true} style={{ marginBottom: 10, borderColor: '#d9d9d9' }} headStyle={{ background: '#fafafa', fontSize: 13 }}>
                                        <div style={{ marginBottom: 10 }}>
                                            <Checkbox checked={autoFillValues} onChange={(e) => {
                                                editSeq.current += 1;
                                                setAutoFillValues(e.target.checked);
                                                if (e.target.checked) applyOrderTotals();
                                            }}>
                                                Tự động lấy tiền từ hệ thống (SO)
                                            </Checkbox>
                                        </div>
                                        {orderVars.map(v => (
                                            <Form.Item key={v} name={v} label={<span style={{ fontWeight: 500, fontFamily: 'monospace', fontSize: 12 }}>{`{${v}}`}</span>} style={{ marginBottom: 12 }}>
                                                <Input disabled={fieldsDisabled || (autoFillValues && ['subtotal', 'sub_total', 'vat', 'total', 'word'].some(k => v.toLowerCase().includes(k)))} placeholder={`Tự nhập giá trị...`} />
                                            </Form.Item>
                                        ))}
                                    </Card>
                                )}

                                {otherVars.length > 0 && (
                                    <Card title="Thông Tin Khác" size="small" bordered={true} style={{ marginBottom: 10, borderColor: '#d9d9d9' }} headStyle={{ background: '#fafafa', fontSize: 13 }}>
                                        {otherVars.map(v => (
                                            <Form.Item key={v} name={v} label={<span style={{ fontWeight: 500, fontFamily: 'monospace', fontSize: 12 }}>{`{${v}}`}</span>} style={{ marginBottom: 12 }}>
                                                 <Input placeholder={`Nhập nội dung cho {${v}}`} />
                                            </Form.Item>
                                        ))}
                                    </Card>
                                )}
                            </>
                        )}

                        <Divider style={{ margin: '12px 0' }} />

                        <Card title="Nội Dung Phụ Lục" size="small" bordered={false}>
                            <Form.Item name="include_product_list" valuePropName="checked">
                                <Checkbox>Bao gồm Danh Sách Sản Phẩm</Checkbox>
                            </Form.Item>

                            <Divider style={{ margin: '12px 0' }} />

                            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                                <span style={{ fontWeight: 500 }}>Hình Ảnh Phụ Lục:</span>
                                <Button size="small" icon={<ReloadOutlined />} onClick={handleResetImages}>Đặt lại</Button>
                            </div>

                            <AttachmentUpload module="SALES"
                                value={appendixImages}
                                isCurrent={() => active.current}
                                onUploadingChange={setUploading}
                                onChange={(newUrls) => {
                                    editSeq.current += 1;
                                    setAppendixImages(newUrls);
                                    handleGeneratePreview(newUrls);
                                }}
                                maxFiles={20}
                                title=""
                                allowUpload={!fieldsDisabled}
                                allowDelete={!fieldsDisabled}
                            />

                            <div style={{ marginTop: 8, fontSize: 12, color: '#888' }}>
                                (Hệ thống sẽ tự động ghép các hình ảnh vào cuối hợp đồng)
                            </div>
                        </Card>
                    </Form>
                </Col>
                <Col xs={24} md={17} style={isMobile ? { overflow: 'auto', background: '#e8e8e8', padding: '10px 4px' } : { height: '100%', overflow: 'auto', background: '#e8e8e8', padding: '16px' }}>
                    {isUsingSavedHtml && (
                        <div style={{ marginBottom: 15, padding: '12px 16px', background: '#e6f4ff', border: '1px solid #91caff', borderRadius: 6, display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between', alignItems: 'center' }}>
                            <div>
                                <div style={{ color: '#0958d9', fontWeight: 500, fontSize: 14 }}>Đang hiển thị bản Hợp đồng đã lưu</div>
                                <div style={{ color: '#555', fontSize: 12, marginTop: 4 }}>
                                    Mẫu hợp đồng có thể đã được thay đổi. Nhấn cập nhật để áp dụng mẫu mới nhất (không mất dữ liệu đã nhập).
                                </div>
                            </div>
                            <Button type="primary" icon={<SyncOutlined />} disabled={fieldsDisabled} onClick={() => { editSeq.current += 1; handleGeneratePreview(); }}>
                                Cập nhật từ Mẫu
                            </Button>
                        </div>
                    )}
                    {(saving || sellerLoading || loadingTemplate) && <Spin spinning style={{position: 'absolute', top: '50%', left: '50%', zIndex: 10}}/>}
                    {!templateState.waiting && !previewHtml && <p>Vui lòng chọn mẫu hợp đồng</p>}
                    <SignedHtml
                        profile="rich"
                        html={previewHtml}
                        style={{
                            background: 'white',
                            width: '100%', maxWidth: '210mm', aspectRatio: '210 / 297', minHeight: 'min-content',
                            margin: '0 auto', overflowWrap: 'anywhere', overflow: 'auto',
                            padding: isMobile ? '16px 12px' : '5% 4%',
                            boxShadow: '0 2px 10px rgba(0,0,0,0.15)',
                            opacity: saving ? 0.6 : 1
                        }}
                    />
                </Col>
            </Row>
        </Modal>
    );
};

export default ContractBuilderModal;
