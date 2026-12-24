import React, { useRef, useState } from 'react';
import { Button, Upload, message } from 'antd';
import type { BlockType, PrintBlock, PrintDocType, PrintTemplateSchema } from '../../../types/printTemplate';
import { PRINT_VARIABLES } from '../../../utils/print/variables';
import { insertVariable, type Action } from '../../../utils/print/studio';
import api from '../../../utils/api';
import { IMAGE_UPLOAD_MAX_BYTES, IMAGE_UPLOAD_MAX_MB } from '../../../utils/uploadLimits';

export const names: Record<BlockType,string> = {
  logo: 'Logo', company_info: 'Doanh nghiệp', customer_info: 'Khách hàng', doc_title: 'Tiêu đề',
  doc_meta: 'Số và ngày', items_table: 'Bảng hàng', totals: 'Tổng tiền', vietqr: 'VietQR',
  notes: 'Ghi chú', signatures: 'Chữ ký', text: 'Văn bản', image: 'Hình ảnh',
  divider: 'Đường kẻ', spacer: 'Khoảng trống',
};
const headers = { stt:'STT', image:'Ảnh', sku:'SKU', name:'Tên hàng', unit:'Đơn vị', qty:'Số lượng',
  unit_price:'Đơn giá', discount:'Giảm giá', amount:'Thành tiền', note:'Mô tả' };
const totals = { subtotal:'Tạm tính', discount:'Giảm giá', vat:'Thuế', shipping:'Vận chuyển',
  total:'Tổng cộng', paid:'Đã trả', remaining:'Còn lại', total_in_words:'Bằng chữ' };
const sizes = { A4:'A4', A4_LANDSCAPE:'A4 ngang', A5:'A5', A5_LANDSCAPE:'A5 ngang', K80:'K80', K57:'K57' };
const margins = { top:'Trên', right:'Phải', bottom:'Dưới', left:'Trái' };

type FieldProps = { doc: PrintDocType; warnings: string[] };
function VariableField({doc, warnings, value, change}: FieldProps & {value:string; change:(v:string)=>void}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const [caret, setCaret] = useState<number>();
  return <>
    <div className="ps-text">
      <div aria-hidden ref={mirror}>{value.split(/(\{\{[^{}]+\}\})/g).map((s,i) =>
        warnings.includes('Biến không xác định: ' + s) ? <u key={i}>{s}</u> : s)}{'\n'}</div>
      <textarea ref={input} value={value} placeholder="Gõ {{ hoặc / để chèn biến"
        onScroll={e => { if (mirror.current) mirror.current.scrollTop = e.currentTarget.scrollTop; }}
        onBlur={() => setCaret(undefined)} onKeyDown={e => {
          if (e.key === 'Escape' && caret !== undefined) { e.stopPropagation(); setCaret(undefined); }
        }}
        onSelect={e => {
          const {value, selectionStart, selectionEnd} = e.currentTarget;
          setCaret(selectionStart === selectionEnd && /(\{\{|\/)$/.test(value.slice(0,selectionStart)) ? selectionStart : undefined);
        }}
        onChange={e => change(e.target.value)} />
    </div>
    {caret !== undefined && <div className="ps-variables">
      {PRINT_VARIABLES[doc].map(v => <button key={v.key} onMouseDown={e => e.preventDefault()} onClick={() => {
        const result = insertVariable(value, caret, v.key);
        change(result.value);
        setCaret(undefined);
        requestAnimationFrame(() => input.current?.setSelectionRange(result.caret, result.caret));
      }}>{v.label}<small>{v.example}</small></button>)}
    </div>}
  </>;
}

function OrderedList({options, list, change}: {
  options:Record<string,string>; list:string[]; change:(next:string[])=>void;
}) {
  const move = (i:number, by:number) => {
    const next = [...list];
    next.splice(i + by, 0, ...next.splice(i,1));
    change(next);
  };
  return <>{[...list, ...Object.keys(options).filter(k => !list.includes(k))].map((k,i) =>
    <div className="ps-line" key={k}>
      <label><input type="checkbox" checked={list.includes(k)} onChange={e =>
        change(e.target.checked ? [...list,k] : list.filter(x => x !== k))} /> {options[k]}</label>
      {i < list.length && <>
        <button disabled={!i} onClick={() => move(i,-1)}>↑</button>
        <button disabled={i === list.length-1} onClick={() => move(i,1)}>↓</button>
      </>}
    </div>)}</>;
}

function ImagePicker({change}: {change:(url:string)=>void}) {
  const [busy,setBusy] = useState(false);
  async function upload(file:File) {
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type) || file.size > IMAGE_UPLOAD_MAX_BYTES)
      return message.error('Chọn ảnh PNG, JPEG, GIF hoặc WebP tối đa ' + IMAGE_UPLOAD_MAX_MB + ' MB');
    const body = new FormData();
    body.append('file',file);
    body.append('source','erp');
    body.append('module','SYSTEM');
    setBusy(true);
    try {
      const {data} = await api.post('/upload/image',body,{ headers:{'Content-Type':'multipart/form-data'} });
      const url = data?.url ?? data?.data?.url;
      if (typeof url !== 'string' || !/^\/uploads\/(?:[\w-]+\/)*[\w-][\w.-]*$/.test(url)) throw Error();
      change(url);
    } catch { message.error('Không thể tải ảnh lên'); }
    finally { setBusy(false); }
  }
  return <Upload accept="image/png,image/jpeg,image/webp,image/gif" disabled={busy} showUploadList={false}
    beforeUpload={file => { void upload(file); return false; }}><Button loading={busy}>Tải ảnh lên</Button></Upload>;
}

type Props = FieldProps & { schema: PrintTemplateSchema; block?: PrintBlock; dispatch: React.Dispatch<Action> };
function BlockFields({block, doc, warnings, dispatch}: Omit<Props,'schema'> & {block:PrintBlock}) {
  const {id,type,props:p} = block;
  const patch = (patch:PrintBlock['props']) => dispatch({type:'props', id, patch});
  const labels = p.labels as string[];
  const field = type === 'text' ? 'content' : 'text';
  return <>
    <div className="ps-line"><strong>{names[type]}</strong>
      <Button danger size="small" onClick={() => dispatch({type:'remove',id})}>Xoá khối</Button></div>
    <label>Căn lề<select value={String(p.align ?? 'left')} onChange={e => patch({align:e.target.value})}>
      <option value="left">Trái</option><option value="center">Giữa</option><option value="right">Phải</option>
    </select></label>
    {(type === 'text' || type === 'doc_title') &&
      <VariableField doc={doc} warnings={warnings} value={String(p[field] ?? '')} change={v => patch({[field]:v})} />}
    {type === 'items_table' && <>
      <label><input type="checkbox" checked={p.show_header_every_page !== false}
        onChange={e => patch({show_header_every_page:e.target.checked})} /> Lặp tiêu đề mỗi trang</label>
      <OrderedList options={headers} list={p.columns as string[]} change={columns => patch({columns})} />
    </>}
    {type === 'totals' && <OrderedList options={totals} list={p.lines as string[]} change={lines => patch({lines})} />}
    {type === 'signatures' && <>
      {labels.map((label,i) => <div key={i}>
        <VariableField doc={doc} warnings={warnings} value={label}
          change={v => patch({labels:labels.map((s,j) => i === j ? v : s)})} />
        {labels.length > 1 && <button onClick={() => patch({labels:labels.filter((_,j) => j !== i)})}>Xoá nhãn</button>}
      </div>)}
      {labels.length < 3 && <button onClick={() => patch({labels:[...labels,'Người ký']})}>+ Nhãn chữ ký</button>}
    </>}
    {type === 'image' && <>
      <ImagePicker change={url => patch({url})} />
      <label>Rộng (mm)<input type="number" min={1} max={297} value={Number(p.width_mm)}
        onChange={e => patch({width_mm:Number(e.target.value)})} /></label>
    </>}
    {type === 'spacer' && <label>Cao (mm)<input type="number" min={0} max={297} value={Number(p.height_mm)}
      onChange={e => patch({height_mm:Number(e.target.value)})} /></label>}
  </>;
}

export function Properties({schema,block,dispatch,doc,warnings}:Props) {
  const set = (patch:Partial<PrintTemplateSchema>) => dispatch({type:'design',patch});
  return <aside>
    {block && <BlockFields key={block.id} {...{block,dispatch,doc,warnings}} />}
    <h4>Thiết lập mẫu</h4>
    <label>Khổ giấy<select value={schema.paper} onChange={e => set({paper:e.target.value as PrintTemplateSchema['paper']})}>
      {Object.entries(sizes).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
    </select></label>
    {schema.paper.startsWith('K') && <small>Khi in, các cột xếp dọc.</small>}
    <div>Lề (mm)</div>
    <div className="ps-grid">{(Object.keys(margins) as (keyof typeof margins)[]).map(k =>
      <label key={k}>{margins[k]}<input type="number" min={0} max={30} value={schema.margin_mm[k]}
        onChange={e => set({margin_mm:{...schema.margin_mm,[k]:Number(e.target.value)}})} /></label>)}</div>
    <label>Phông chữ<select value={schema.font.family}
      onChange={e => set({font:{...schema.font,family:e.target.value as typeof schema.font.family}})}>
      <option value="sans">Không chân</option><option value="serif">Có chân</option><option value="mono">Đơn cách</option>
    </select></label>
    <label>Cỡ chữ (pt)<input type="number" min={7} max={16} value={schema.font.size_pt}
      onChange={e => set({font:{...schema.font,size_pt:Number(e.target.value)}})} /></label>
    <label>Màu chính <input type="color" value={schema.primary_color ?? '#0050b3'}
      onChange={e => set({primary_color:e.target.value})} /></label>
  </aside>;
}
