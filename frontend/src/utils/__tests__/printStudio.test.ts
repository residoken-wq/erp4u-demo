import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createBlock, insertVariable, reducer, start, validateDraft } from '../print/studio.ts';
import { SYSTEM_TEMPLATES } from '../print/system-templates.ts';

const initial = () => reducer(start({name:'Demo',schema:{...SYSTEM_TEMPLATES[0].schema,rows:[]}}),{type:'row'});
test('split, move across rows and columns, merge without loss and delete', () => {
  let state = initial();
  const block = createBlock('text');
  const rows = () => state.present.schema.rows;
  state = reducer(state,{type:'drop',block,column:rows()[0].columns[0].id});
  state = reducer(state,{type:'row'});
  for (const count of [2,3,4]) {
    state = reducer(state,{type:'split',row:1,count});
    assert.equal(rows()[1].columns.length,count);
    assert.equal(rows()[1].columns.reduce((n,c) => n+c.span,0),12);
  }
  state = reducer(state,{type:'drop',block,column:rows()[1].columns[3].id});
  assert.equal(rows()[0].columns[0].blocks.length,0);
  state = reducer(state,{type:'split',row:1,count:1});
  state = reducer(state,{type:'sort',row:1,to:0});
  const column = rows()[0].columns[0].id;
  const other = createBlock('divider');
  state = reducer(state,{type:'drop',column,block:other,before:block.id});
  assert.deepEqual(rows()[0].columns[0].blocks,[other,block]);
  state = reducer(state,{type:'remove',id:block.id});
  assert.deepEqual(rows()[0].columns[0].blocks,[other]);
});
test('undo and redo 25 steps, clear redo on edit', () => {
  let state = initial();
  for (let i=0;i<25;i++) state = reducer(state,{type:'name',value:String(i)});
  for (let i=0;i<25;i++) state = reducer(state,{type:'undo'});
  assert.equal(state.present.name,'Demo');
  for (let i=0;i<25;i++) state = reducer(state,{type:'redo'});
  assert.equal(state.present.name,'24');
  assert.equal(reducer(reducer(state,{type:'undo'}),{type:'row'}).future.length,0);
});
test('shortcuts preserve text around caret', () => {
  for (const trigger of ['/','{{']) {
    const result = insertVariable('A'+trigger+'B',1+trigger.length,'customer.name');
    assert.equal(result.value,'A{{customer.name}}B');
    assert.equal(result.caret,result.value.length-1);
  }
});
test('save validation rejects markup, external images and invalid limits, warns by document type', () => {
  const draft = initial().present;
  const check = () => validateDraft(draft,'POS_RECEIPT');
  const block = createBlock('text');
  draft.schema.rows[0].columns[0].blocks.push(block);
  block.props.content = '{{customer.tax_code}}';
  assert.equal(check().warnings.length,1);
  assert.deepEqual(validateDraft(draft,'QUOTATION'),{errors:[],warnings:[]});
  for (const content of ['<b>Demo</b>','x'.repeat(2001)]) {
    block.props.content = content;
    assert.ok(check().errors.length);
  }
  const photo = createBlock('image');
  draft.schema.rows[0].columns[0].blocks = [photo];
  for (const url of ['https://example.com/demo.png','/uploads/../demo.png']) {
    photo.props.url = url;
    assert.ok(check().errors.length);
  }
  photo.props.url = '/uploads/demo.png';
  assert.deepEqual(check().errors,[]);
  draft.schema.margin_mm = {...draft.schema.margin_mm,left:31};
  assert.ok(check().errors.length);
});
test('frontend validator matches core', () => {
  const read = (path:string) => readFileSync(new URL(path,import.meta.url),'utf8').replace(/\r/g,'').trim();
  assert.equal(read('../print/validate.ts').replace('../../types/printTemplate','./schema').replace('./variables.ts','./variables')
    .replace('(label: unknown) =>','label =>'),
    read('../../../../src/common/print-template/validate.ts'));
});
