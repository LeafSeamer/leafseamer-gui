import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import test from 'node:test';
import {prepareDisplayRequest,readReview} from '../src/display-import-review.ts';

// 与 Seamer 线上 JSON 的键顺序一致，测试摘要和选择序号通过独立序列化生成。
const canonical=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
 Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const digest=v=>'sha256:'+createHash('sha256').update(canonical(v)).digest('hex');
function response(){
 const scope={authority_service_id:randomUUID(),database_instance_id:randomUUID()};
 const ref=()=>({id:randomUUID(),revision:'1',digest:digest({}),scope});
 const body={format:'leafseamer.display-import-diff/1',scope,diff_id:randomUUID(),revision:'1',schedule_id:'schedule',definition_id:randomUUID(),
  source_ref:ref(),snapshot_ref:ref(),base_draft_ref:null,empty_source:false,changes:[
   {kind:'added',source_record_key:'__proto__',logical_item_id:digest('a'),before:null,after:{title:'开场',display_time:null}},
   {kind:'removed',source_record_key:'b',logical_item_id:digest('b'),before:{title:'旧场次',display_time:'09:00'},after:null}]};
 const packet={result:{body,ref:{...ref(),id:body.diff_id,digest:digest(body)}}};
 return {packet,site:{service_id:scope.authority_service_id,database_instance_id:scope.database_instance_id}};
}
const file=v=>new File([canonical(v)],'diff.json');
test('审阅仅接受当前数据库的固定差异，拒绝内容替换、重复键及跨目标引用',async()=>{
 const {packet,site}=response();
 await readReview(file(packet),site);
 await assert.rejects(readReview(file(packet),{...site,database_instance_id:randomUUID()}));
 const duplicate=canonical(packet).replace('"empty_source":false','"empty_source":true,"empty_source":false');
 await assert.rejects(readReview(new File([duplicate],'diff.json'),site));
 packet.result.body.changes[0].after.title='更改';
 await assert.rejects(readReview(file(packet),site));
 packet.result.body.base_draft_ref={...packet.result.ref,id:'other'};
 packet.result.ref.digest=digest(packet.result.body);
 await assert.rejects(readReview(file(packet),site));
});
test('导出的请求固定差异、基准修订和选择顺序，移除需单独确认',async()=>{
 const {packet,site}=response(),review=await readReview(file(packet),site),context=randomUUID(),key=randomUUID();
 const selected=new Set([1,0]);
 assert.throws(()=>prepareDisplayRequest(review,selected,false,context,key));
 assert.throws(()=>prepareDisplayRequest(review,new Set([2]),true,context,key));
 assert.throws(()=>prepareDisplayRequest(review,new Set(),true,context,key));
 const text=prepareDisplayRequest(review,selected,true,context,key);
 assert.equal(text,canonical({operation:'apply-display-import',request:{schedule_id:'schedule',definition_id:review.body.definition_id,
  context:{context_id:context,idempotency_key:key},diff_ref:review.ref,expected_revision:null,selected:[0,1],confirm_removals:true}}));
 assert.equal(JSON.parse(prepareDisplayRequest(review,new Set([0]),true,context,key)).request.confirm_removals,false);
});

test('回退差异绑定两份草稿修订，保留冲突行并只导出明确确认的选择',async()=>{
 const {packet,site}=response(),{body,ref}=packet.result;
 body.format='leafseamer.display-rollback-diff/1';
 delete body.empty_source;
 body.base_draft_ref={...ref,id:body.schedule_id,revision:'4'};
 body.applied_draft_ref={...body.base_draft_ref,revision:'2'};
 function row(change,title){
  return {mode:'display_only',logical_item_id:change.logical_item_id,source_record_key:change.source_record_key,
   source_id:body.source_ref.id,import_id:randomUUID(),title,display_time:null};
 }
 const [conflict,remove]=body.changes;
 Object.assign(conflict,{kind:'conflict',before:row(conflict,'人工编辑'),expected:row(conflict,'导入版本'),after:null});
 remove.before=row(remove,'待移除');
 async function read(){ref.digest=digest(body);return readReview(file(packet),site);}
 const review=await read(),context=randomUUID(),key=randomUUID();
 for(const indexes of [[0],[0,1]])assert.throws(()=>prepareDisplayRequest(review,new Set(indexes),true,context,key));
 assert.throws(()=>prepareDisplayRequest(review,new Set([1]),false,context,key));
 const request=JSON.parse(prepareDisplayRequest(review,new Set([1]),true,context,key));
 assert.equal(request.operation,'apply-display-rollback');
 assert.deepEqual(request.request,{context:{context_id:context,idempotency_key:key},schedule_id:body.schedule_id,
  definition_id:body.definition_id,diff_ref:review.ref,expected_revision:'4',selected:[1],confirm_removals:true});
 const saved=conflict.expected;
 conflict.expected=conflict.before;await assert.rejects(read());
 delete conflict.expected;await assert.rejects(read());
 conflict.expected=saved;
 remove.before.source_id=randomUUID();await assert.rejects(read());remove.before.source_id=body.source_ref.id;
 body.applied_draft_ref.revision='5';await assert.rejects(read());
 body.applied_draft_ref.revision='2';body.applied_draft_ref.id='other';await assert.rejects(read());
});
