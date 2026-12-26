import React, { useEffect, useRef, useState } from 'react';
import { Button, Card, Checkbox, Col, Modal, Select, Space, message } from 'antd';
import { PrinterOutlined } from '@ant-design/icons';
import api from '../utils/api';
import { API_URL } from '../config';
import type { PaperSize, PrintDocType } from '../types/printTemplate';
import { fallbackId, SYSTEM_TEMPLATES, type PrintOption } from '../utils/print/system-templates';
import { papers, renderPrintHtml, retailHidden } from '../utils/print/renderPrintHtml';

const labels = { QUOTATION: 'Báo giá', SALES_INVOICE: 'Phiếu bán hàng', POS_RECEIPT: 'Bill POS' };
const context = { apiUrl: API_URL, origin: window.location.origin };

function useTemplates(type: PrintDocType, portal?: { selected?: PrintOption }) {
  const [options, setOptions] = useState(SYSTEM_TEMPLATES);
  const [id, setId] = useState(fallbackId(type) as string);
  const [loading, setLoading] = useState(true);
  const selected = portal?.selected;
  const internal = !portal;
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const params = { doc_type: type };
        const [all, current] = internal ? await Promise.all([
          api.get('/print-templates', { params }), api.get('/print-templates/default', { params }),
        ]) : [{ data: SYSTEM_TEMPLATES }, { data: selected }];
        if (!active) return;
        const list: PrintOption[] = all.data;
        const chosen: PrintOption | undefined = current.data;
        setOptions(chosen && !list.some(t => t.id === chosen.id) ? [...list, chosen] : list);
        setId(chosen?.id || fallbackId(type));
      } catch {
        if (active) message.warning('Không tải được mẫu mặc định. Đang dùng mẫu hệ thống.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [type, selected, internal]);
  const template = options.find(t => t.id === id) || SYSTEM_TEMPLATES[0];
  return { template, setId, loading, options: options.map(t => ({ value: t.id, label: t.name })) };
}

interface Props {
  data: any;
  type: PrintDocType;
  portal?: boolean;
}

export default function QuotationTemplate({ data, type, portal, close }: Props & { close: () => void }) {
  const selected = data.print_defaults?.[type === 'POS_RECEIPT' ? 'pos' : 'document'];
  const { template, options, setId, loading } = useTemplates(type, portal ? { selected } : undefined);
  const [paper, setPaper] = useState<PaperSize>();
  const [retail, setRetail] = useState(false);
  const [company, setCompany] = useState<any>();
  const [loaded, setLoaded] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    if (portal) return;
    let active = true;
    api.get('/system/company/internal').then(res => {
      if (active) setCompany(res.data);
    }).catch(() => {
      if (active) {
        setCompany({});
        message.warning('Không tải được cấu hình công ty. Hãy kiểm tra thông tin trước khi in.');
      }
    });
    return () => { active = false; };
  }, [portal]);
  const schema = { ...template.schema, paper: paper ?? template.paper };
  if (paper && paper !== template.paper && (paper === 'K57' || paper === 'K80')) {
    schema.margin_mm = { top: 2, right: 2, bottom: 2, left: 2 };
  }
  const html = loading || (!portal && !company) ? '' : renderPrintHtml(schema, { ...data, doc_type: type }, {
    ...context, company_info: { ...data.companyConfig, ...data.company_info, ...company },
  }, { hide: retail ? retailHidden : undefined });
  return <Modal open title={'In · ' + labels[type]} width={960} onCancel={close} cancelText="Đóng"
    okText="In ngay" okButtonProps={{ disabled: !html || loaded !== html, icon: <PrinterOutlined /> }}
    onOk={() => frame.current?.contentWindow?.print()}>
    <Space wrap style={{ marginBottom: 12 }}>
      <Select aria-label="Mẫu in" style={{ width: 240 }} loading={loading} disabled={loading} options={options}
        value={template.id} onChange={v => { setId(v); setPaper(undefined); }} />
      <Select aria-label="Khổ giấy" style={{ width: 170 }} value={schema.paper} onChange={setPaper}
        options={Object.keys(papers).map(value => ({ value, label: value.replace('_LANDSCAPE', ' ngang') }))} />
      {portal && type !== 'POS_RECEIPT' && <Checkbox checked={retail} onChange={e => setRetail(e.target.checked)}>
        Khách lẻ rút gọn
      </Checkbox>}
    </Space>
    {html && <iframe title="Xem trước bản in" ref={frame} srcDoc={html} onLoad={() => setLoaded(html)}
      style={{ width: '100%', height: '63vh', border: '1px solid #ddd', background: '#eee' }} />}
  </Modal>;
}

export function PrintButton(props: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <Button icon={<PrinterOutlined />} onClick={() => setOpen(true)}>In {labels[props.type]}</Button>
    {open && <QuotationTemplate {...props} close={() => setOpen(false)} />}
  </>;
}

export function DefaultPrintCard({ type, branding, canUpdateSystem }: { canUpdateSystem: boolean; type: PrintDocType; branding: Record<string,string> }) {
  const { template, options, setId, loading } = useTemplates(type);
  const [saving, setSaving] = useState(false);
  async function save(template_id: string) {
    if (!canUpdateSystem) return;
    setSaving(true);
    try {
      await api.patch('/print-templates/default', { doc_type: type, template_id });
      setId(template_id);
      message.success('Đã lưu mẫu mặc định');
    } catch {
      message.error('Không lưu được mẫu mặc định');
    } finally {
      setSaving(false);
    }
  }
  const html = renderPrintHtml(template.schema, {
    doc_type: type, order_code: 'DEMO-01', order_date: '2026-12-24', customer_name: 'Khách hàng Demo 01',
    company_info: { COMPANY_NAME: 'Công ty Demo' },
    items: [{ product_name_real: 'Sản phẩm Demo', quantity: 2, unit_price: 50000, subtotal: 100000 }],
  }, { ...context, ...branding });
  return <Col xs={24} lg={8}><Card size="small" title={labels[type]}>
    <Select aria-label={'Mẫu mặc định ' + labels[type]} style={{ width: '100%' }} value={template.id}
      options={options} onChange={save} loading={loading || saving} disabled={!canUpdateSystem || loading || saving} />
    <div style={{ height: 270, overflow: 'hidden', marginTop: 12, background: '#eee' }}>
      <iframe title={'Xem trước ' + labels[type]} srcDoc={html}
        style={{ width: '400%', height: 1080, transform: 'scale(.25)', transformOrigin: 'top left', border: 0 }} />
    </div>
  </Card></Col>;
}
