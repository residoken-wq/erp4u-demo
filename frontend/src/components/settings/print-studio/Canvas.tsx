import React, { useState } from 'react';
import { DndContext, DragOverlay, PointerSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { Popconfirm } from 'antd';
import type { BlockType, PrintBlock, PrintColumn, PrintRow, PrintTemplateSchema } from '../../../types/printTemplate';
import { createBlock, type Action } from '../../../utils/print/studio';
import { papers } from '../../../utils/print/renderPrintHtml';
import { sanitizePrintImageUrl } from '../../../utils/portalPrintHtml';
import { API_URL } from '../../../config';
import { names } from './Properties';

export function pageSize(paper:PrintTemplateSchema['paper']) {
  const heights = { A4:297, A4_LANDSCAPE:210, A5:210, A5_LANDSCAPE:148, K80:297, K57:297 };
  return {width:papers[paper][1] + 'mm', height:heights[paper] + 'mm'};
}

type CanvasProps = {
  schema:PrintTemplateSchema; selected?:string; select:(id:string)=>void; dispatch:React.Dispatch<Action>;
};
function PaletteItem({kind,add}:{kind:BlockType; add:()=>void}) {
  const drag = useDraggable({id:'new:'+kind,data:{kind,label:names[kind]}});
  return <button ref={drag.setNodeRef} {...drag.attributes} {...drag.listeners} onClick={add}>⠿ {names[kind]}</button>;
}
function Tile({block, column, selected, select}: Pick<CanvasProps,'selected'|'select'> & {block:PrintBlock;column:string}) {
  const {id,type,props:p} = block;
  const drag = useDraggable({id:'block:'+id,data:{block,label:names[type]}});
  const drop = useDroppable({id:'before:'+id,data:{column,before:id}});
  const url = type === 'image' && typeof p.url === 'string' && /^\/uploads\/(?:[\w-]+\/)*[\w-][\w.-]*$/.test(p.url)
    ? sanitizePrintImageUrl(p.url,{apiUrl:API_URL}) : '';
  return <div ref={drop.setNodeRef} className={drop.isOver ? 'ps-before' : ''}>
    <button ref={drag.setNodeRef} {...drag.attributes} {...drag.listeners} onClick={() => select(id)}
      className="ps-tile" aria-pressed={id === selected} style={{textAlign:p.align as React.CSSProperties['textAlign'],
        opacity:drag.isDragging ? .4 : 1, minHeight:type === 'spacer' ? p.height_mm+'mm' : undefined}}>
      <small>{names[type]}</small>
      {String(p.content ?? p.text ?? '')}
      {type === 'signatures' && (p.labels as string[]).join(' · ')}
      {type === 'divider' && <hr />}
      {url && <img src={url} style={{width:p.width_mm+'mm',maxWidth:'100%'}} alt="Ảnh mẫu" />}
    </button>
  </div>;
}

function Column({col,selected,select}: Pick<CanvasProps,'selected'|'select'> & {col:PrintColumn}) {
  const drop = useDroppable({id:'column:'+col.id,data:{column:col.id}});
  return <div ref={drop.setNodeRef} className="ps-col" style={{gridColumn:'span '+col.span,
    background:drop.isOver ? '#dbeafe' : undefined}}>
    {col.blocks.map(block => <Tile key={block.id} column={col.id} {...{block,selected,select}} />)}
    <small>Thả vào đây</small>
  </div>;
}

function Row({row,index,dispatch,selected,select}: Omit<CanvasProps,'schema'> & {row:PrintRow;index:number}) {
  const data = {row:index,label:'Hàng '+(index+1)};
  const drag = useDraggable({id:'row:'+row.id,data});
  const drop = useDroppable({id:'target:'+row.id,data});
  return <section ref={drop.setNodeRef} style={{outline:drop.isOver ? '2px solid #1677ff' : undefined}}>
    <div className="ps-tools">
      <button ref={drag.setNodeRef} {...drag.attributes} {...drag.listeners}>⠿ Hàng {index+1}</button>
      <select aria-label="Chia cột" value={row.columns.length}
        onChange={e => dispatch({type:'split',row:index,count:Number(e.target.value)})}>
        {[1,2,3,4].map(n => <option key={n} value={n}>{n} cột</option>)}
      </select>
      <button onClick={() => dispatch({type:'sort',row:index,to:index-1})}>↑</button>
      <button onClick={() => dispatch({type:'sort',row:index,to:index+1})}>↓</button>
      <label><input type="checkbox" checked={!!row.keep_together}
        onChange={() => dispatch({type:'keep',row:index})} /> Giữ cùng trang</label>
      <Popconfirm title="Xoá hàng và các khối bên trong?" onConfirm={() => dispatch({type:'removeRow',row:index})}>
        <button>Xoá hàng</button>
      </Popconfirm>
    </div>
    <div style={{display:'grid',gridTemplateColumns:'repeat(12,minmax(0,1fr))'}}>
      {row.columns.map(col => <Column key={col.id} {...{col,selected,select}} />)}
    </div>
  </section>;
}

export function Canvas({schema,selected,select,dispatch}:CanvasProps) {
  const [label,setLabel] = useState('');
  const [zoom,setZoom] = useState(80);
  const sensors = useSensors(useSensor(PointerSensor,{activationConstraint:{distance:5}}));
  const {width,height} = pageSize(schema.paper);
  const m = schema.margin_mm;
  const cols = schema.rows.flatMap(r => r.columns);
  const destination = cols.find(c => c.blocks.some(b => b.id === selected)) ?? cols[cols.length-1];
  function place(block:PrintBlock,column:string,before?:string) {
    dispatch({type:'drop',block,column,before});
    select(block.id);
  }
  return <DndContext sensors={sensors} collisionDetection={args => {
    const hits = pointerWithin(args);
    if (args.active.data.current?.row !== undefined) return hits.filter(h => String(h.id).startsWith('target:'));
    const tiles = hits.filter(h => String(h.id).startsWith('before:'));
    return tiles.length ? tiles : hits.filter(h => String(h.id).startsWith('column:'));
  }} onDragStart={e => setLabel(e.active.data.current?.label)} onDragCancel={() => setLabel('')}
    onDragEnd={({active,over}) => {
      setLabel('');
      const from = active.data.current, to = over?.data.current;
      if (!from || !to) return;
      if (from.row !== undefined) dispatch({type:'sort',row:from.row,to:to.row});
      else place(from.block ?? createBlock(from.kind),to.column,to.before);
    }}>
    <aside>
      <button onClick={() => dispatch({type:'row'})}>+ Thêm hàng</button>
      <label>Thu phóng {zoom}%<input type="range" min={30} max={120} value={zoom} onChange={e => setZoom(Number(e.target.value))} /></label>
      <h4>Khối nội dung</h4>
      <small>Kéo vào cột hoặc bấm để thêm vào cuối cột đang chọn.</small>
      {destination && (Object.keys(names) as BlockType[]).map(kind =>
        <PaletteItem key={kind} kind={kind} add={() => place(createBlock(kind),destination.id)} />)}
    </aside>
    <main>
      <div className="ps-page" style={{width,minHeight:height,zoom:zoom/100,
        padding:[m.top,m.right,m.bottom,m.left].map(v => v+'mm').join(' '),
        fontFamily:schema.font.family === 'mono' ? 'monospace' : schema.font.family === 'sans' ? 'sans-serif' : 'serif',
        fontSize:schema.font.size_pt+'pt',color:schema.primary_color ?? '#0050b3'}}>
        {schema.rows.map((row,index) => <Row key={row.id} {...{row,index,dispatch,selected,select}} />)}
        <button onClick={() => dispatch({type:'row'})}>+ Thêm hàng</button>
      </div>
    </main>
    <DragOverlay>{label && <div className="ps-ghost">{label}</div>}</DragOverlay>
  </DndContext>;
}
