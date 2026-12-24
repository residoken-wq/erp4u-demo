import React, { useEffect, useReducer, useRef, useState } from 'react';
import { Alert, Button, Card, Input, Modal, Popconfirm, Select, Space, Table, Tag, message } from 'antd';
import api from '../../../utils/api';
import { API_URL } from '../../../config';
import type { PrintDocType, PrintTemplateSchema } from '../../../types/printTemplate';
import { SYSTEM_TEMPLATES } from '../../../utils/print/system-templates';
import { renderPrintHtml } from '../../../utils/print/renderPrintHtml';
import { cloneSchema, reducer, start, validateDraft, type Draft } from '../../../utils/print/studio';
import { Canvas, pageSize } from './Canvas';
import { Properties } from './Properties';
import './studio.css';

const docs = { QUOTATION:'Báo giá', SALES_INVOICE:'Phiếu bán hàng', POS_RECEIPT:'Biên lai POS' };
type Template = Draft & { id:string; system?:boolean };
type Custom = Draft & { uuid?:string; id?:string; doc_type?:PrintDocType };
const discard = 'Mẫu chưa lưu. Bạn muốn bỏ các thay đổi?';

function Preview({schema,doc,close}:{schema:PrintTemplateSchema; doc:PrintDocType; close:()=>void}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready,setReady] = useState(false);
  const html = renderPrintHtml(schema,{
    doc_type:doc, status:doc, order_code:'TEST-001', order_date:'2026-01-01',
    customer:{ name:'Khách hàng Test 01', phone:'0900000001', address:'Địa chỉ Demo 01' },
    assigned_to:{name:'Nhân viên Demo 01'}, note:'Dữ liệu in thử · demo@example.com',
    items:[{sku:'DEMO-01',product_name_real:'Sản phẩm Demo 01',quantity:2,unit_price:60000,subtotal:120000}],
    subtotal:120000, total_amount:120000, paid_amount:20000,
  },{origin:window.location.origin,apiUrl:API_URL,company_info:{COMPANY_NAME:'Công ty Demo 01',COMPANY_ADDRESS:'Địa chỉ Demo 02'}});
  return <Modal open title={'Xem trước · '+docs[doc]+' · '+schema.paper} width="95vw" onCancel={close}
    footer={<Button type="primary" disabled={!ready} onClick={() => frame.current?.contentWindow?.print()}>In thử</Button>}>
    <div style={{overflow:'auto',maxHeight:'70vh',background:'#eef2f7'}}>
      <iframe title="Bản in thử" ref={frame} sandbox="allow-same-origin allow-modals"
        style={{...pageSize(schema.paper),display:'block',margin:'auto',border:0,background:'white'}}
        srcDoc={html} onLoad={() => setReady(true)} />
    </div>
  </Modal>;
}

function Editor({item,doc,close}: {item:Template;doc:PrintDocType;close:(saved:boolean)=>void}) {
  const [historyState,dispatch] = useReducer(reducer,item,start);
  const {past,present,future} = historyState;
  const {schema,name} = present;
  const [selected,select] = useState<string>();
  const [preview,setPreview] = useState(false);
  const [saving,setSaving] = useState(false);
  const block = schema.rows.flatMap(r => r.columns).flatMap(c => c.blocks).find(b => b.id === selected);
  const dirty = item.system || present !== item;
  const {errors,warnings} = validateDraft(present,doc);
  const canLeave = () => !saving && (!dirty || window.confirm(discard));
  const leave = useRef(canLeave);
  leave.current = canLeave;

  useEffect(() => {
    // Keep Back on the same settings tab until the draft is closed.
    const push = () => window.history.pushState({...window.history.state,printEditor:true},'');
    const timer = window.setTimeout(push,0);
    function back() {
      if (leave.current()) close(false);
      else push();
    }
    window.addEventListener('popstate',back);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('popstate',back);
      if (window.history.state?.printEditor) window.history.back();
    };
  },[]);
  useEffect(() => {
    if (!dirty) return;
    function warn(e:BeforeUnloadEvent) { e.preventDefault(); e.returnValue = ''; }
    window.addEventListener('beforeunload',warn);
    return () => window.removeEventListener('beforeunload',warn);
  },[dirty]);

  async function save() {
    if (validateDraft(present,doc).errors.length || saving) return;
    setSaving(true);
    try {
      const body = {name:name.trim(),doc_type:doc,schema};
      if (item.system) await api.post('/print-templates/custom',body);
      else await api.put(`/print-templates/custom/${item.id}`,body);
      message.success('Đã lưu mẫu in');
      close(true);
    } catch { message.error('Không lưu được mẫu in. Vui lòng thử lại.'); setSaving(false); }
  }
  return <Modal open width="99vw" style={{top:8,paddingBottom:0}} footer={null} maskClosable={false}
    onCancel={() => { if (canLeave()) close(false); }}
    title={<Space wrap style={{paddingRight:32}}>
      {docs[doc]}
      <Input aria-label="Tên mẫu" placeholder="Tên mẫu" value={name} disabled={saving}
        onChange={e => dispatch({type:'name',value:e.target.value})} />
      <Button disabled={!past.length || saving} onClick={() => dispatch({type:'undo'})}>Hoàn tác</Button>
      <Button disabled={!future.length || saving} onClick={() => dispatch({type:'redo'})}>Làm lại</Button>
      <Button disabled={!!errors.length} onClick={() => setPreview(true)}>Xem trước</Button>
      <Button disabled={!!errors.length} loading={saving} type="primary" onClick={save}>Lưu mẫu</Button>
    </Space>}>
    {!!errors.length && <Alert type="error" message={errors.join(' · ')} />}
    {!!warnings.length && <Alert type="warning" message={warnings.join(' · ')} />}
    <div className="ps-layout" style={{pointerEvents:saving ? 'none' : undefined}}>
      <Canvas {...{schema,selected,select,dispatch}} />
      <Properties {...{schema,block,dispatch,doc,warnings}} />
    </div>
    {preview && <Preview {...{schema,doc}} close={() => setPreview(false)} />}
  </Modal>;
}

export function PrintStudio() {
  const [doc,setDoc] = useState<PrintDocType>('QUOTATION');
  const [custom,setCustom] = useState<Template[]>([]);
  const [current,setCurrent] = useState('');
  const [editing,setEditing] = useState<Template>();
  const [revision,reload] = useReducer(n => n+1,0);
  const [busy,setBusy] = useState(false);
  const [failed,setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    const params = {doc_type:doc};
    setBusy(true);
    setFailed(false);
    setCustom([]);
    setCurrent('');
    Promise.all([api.get('/print-templates/custom',{params}),api.get('/print-templates/default',{params})])
      .then(([list,chosen]) => {
        if (!active) return;
        const rows:Custom[] = list.data?.data ?? list.data;
        setCustom(rows.filter(t => !t.doc_type || t.doc_type === doc).map(t => ({
          name:t.name,schema:t.schema,id:t.uuid ?? t.id ?? '',
        })).filter(t => typeof t.id === 'string' && !!t.id));
        setCurrent(chosen.data.id);
      }).catch(() => { if (active) setFailed(true); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  },[doc,revision]);

  async function update(id:string,remove=false) {
    setBusy(true);
    try {
      if (remove) await api.delete(`/print-templates/custom/${id}`);
      else await api.patch('/print-templates/default',{doc_type:doc,template_id:id});
      message.success(remove ? 'Đã xoá mẫu' : 'Đã đặt mẫu mặc định');
      reload();
    } catch { message.error('Không cập nhật được mẫu in'); setBusy(false); }
  }
  return <Card title="Thiết kế mẫu in" extra={<Select value={doc} onChange={setDoc} disabled={busy}
    options={Object.entries(docs).map(([value,label]) => ({value,label}))} style={{width:170}} />}>
    {failed && <Alert type="error" message="Không tải được mẫu tuỳ biến hoặc mẫu mặc định."
      action={<Button onClick={reload}>Thử lại</Button>} />}
    <Table<Template> rowKey="id" loading={busy} pagination={false} scroll={{x:640}}
      dataSource={[...SYSTEM_TEMPLATES.map(t => ({...t,system:true})), ...custom]}
      columns={[
        {title:'Tên mẫu',render:(_,t) => <Space wrap>{t.name}{t.id === current && <Tag color="green">Mặc định</Tag>}</Space>},
        {title:'Nguồn',render:(_,t) => t.system ? 'Hệ thống' : 'Tuỳ biến'},
        {title:'Khổ',render:(_,t) => t.schema.paper},
        {title:'Thao tác',render:(_,t) => <Space wrap>
          <Button onClick={() => setEditing(t.system ? {...t,schema:cloneSchema(t.schema),name:t.name+' (bản sao)'} : t)}>
            {t.system ? 'Nhân bản để sửa' : 'Sửa'}</Button>
          {current !== t.id && <Button onClick={() => update(t.id)}>Đặt mặc định</Button>}
          {!t.system && <Popconfirm title="Xoá mẫu in này?" onConfirm={() => update(t.id,true)}>
            <Button danger>Xoá</Button></Popconfirm>}
        </Space>},
      ]} />
    {editing && <Editor item={editing} doc={doc} close={saved => { setEditing(undefined); if (saved) reload(); }} />}
  </Card>;
}
