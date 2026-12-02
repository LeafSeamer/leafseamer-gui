import type {SeamerSite} from './site.ts';

type Scope = {authority_service_id:string; database_instance_id:string};
type Ref = {scope:Scope; id:string; revision:string; digest:string};
export type DisplayValue = {title:string; display_time:string|null};
type Change = {kind:'added'|'changed'|'removed'; source_record_key:string; logical_item_id:string; before:DisplayValue|null; after:DisplayValue|null};
type Diff = {format:'leafseamer.display-import-diff/1'; scope:Scope; diff_id:string; revision:'1'; schedule_id:string;
 definition_id:string; source_ref:Ref; snapshot_ref:Ref; base_draft_ref:Ref|null; empty_source:boolean; changes:Change[]};
export type Review = {ref:Ref; body:Diff};
export const uuid=(v:unknown):v is string=>typeof v==='string'&&v.length===36&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const hash=(v:unknown):v is string=>typeof v==='string'&&v.length===71&&/^sha256:[0-9a-f]{64}$/.test(v);
const identifier=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$(?![\s\S])/.test(v);
const fields=(v:unknown,names:string):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===names;
const value=(v:unknown):v is DisplayValue=>fields(v,'display_time,title')&&typeof v.title==='string'&&(v.display_time===null||typeof v.display_time==='string');
function change(v:unknown):v is Change {
 return fields(v,'after,before,kind,logical_item_id,source_record_key')&&hash(v.logical_item_id)&&typeof v.source_record_key==='string'&&v.source_record_key.length>0&&
  (v.kind==='added'&&v.before===null&&value(v.after)||v.kind==='changed'&&value(v.before)&&value(v.after)||v.kind==='removed'&&value(v.before)&&v.after===null);
}
// 已校验的排期正文只含 JSON 数据；对象键按 UTF-16 次序，数组顺序就是服务端选择序号。
function canonical(v:unknown):string {
 if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
 if(v!==null&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical((v as Record<string,unknown>)[k])).join(',')+'}';
 return JSON.stringify(v);
}
export async function readReview(file:File,site:SeamerSite):Promise<Review>{
 if(file.size<1||file.size>16*1024*1024)throw new Error('review_size');
 const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()),packet:unknown=JSON.parse(text);
 const invalid=():never=>{throw new Error('review_file');};
 const scope=(v:unknown):v is Scope=>fields(v,'authority_service_id,database_instance_id')&&v.authority_service_id===site.service_id&&v.database_instance_id===site.database_instance_id;
 const ref=(v:unknown):v is Ref=>fields(v,'digest,id,revision,scope')&&scope(v.scope)&&identifier(v.id)&&typeof v.revision==='string'&&/^[1-9][0-9]{0,14}$(?![\s\S])/.test(v.revision)&&hash(v.digest);
 if(!fields(packet,'result')||!fields(packet.result,'body,ref')||!ref(packet.result.ref))return invalid();
 const r=packet.result.ref,b=packet.result.body;
 if(!fields(b,'base_draft_ref,changes,definition_id,diff_id,empty_source,format,revision,schedule_id,scope,snapshot_ref,source_ref')||
  b.format!=='leafseamer.display-import-diff/1'||b.revision!=='1'||r.revision!=='1'||!uuid(b.diff_id)||b.diff_id!==r.id||!scope(b.scope)||
  !identifier(b.schedule_id)||!identifier(b.definition_id)||!ref(b.source_ref)||!ref(b.snapshot_ref)||!uuid(b.source_ref.id)||!uuid(b.snapshot_ref.id)||
  b.snapshot_ref.revision!=='1'||!(b.base_draft_ref===null||ref(b.base_draft_ref)&&b.base_draft_ref.id===b.schedule_id)||
  typeof b.empty_source!=='boolean'||!Array.isArray(b.changes)||b.changes.length>20000||!b.changes.every(change))return invalid();
 const rows=b.changes;
 if(new Set(rows.map(row=>row.source_record_key)).size!==rows.length||new Set(rows.map(row=>row.logical_item_id)).size!==rows.length||
  b.empty_source&&rows.some(row=>row.kind!=='removed'))return invalid();
 const body=canonical(b);
 if(canonical(packet)!==text.trim())return invalid();
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body));
 if('sha256:'+Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')!==r.digest)return invalid();
 return {body:b as Diff,ref:r};
}
export function prepareDisplayRequest(review:Review,selected:ReadonlySet<number>,confirm:boolean,context:string,key:string){
 const indexes=[...selected].sort((a,b)=>a-b),b=review.body;
 if(!indexes.length||!uuid(context)||!uuid(key)||indexes.some(i=>!Number.isInteger(i)||i<0||i>=b.changes.length))throw new Error('review_selection');
 const removes=indexes.some(i=>b.changes[i].kind==='removed');
 if(removes&&!confirm)throw new Error('review_confirmation');
 return canonical({operation:'apply-display-import',request:{schedule_id:b.schedule_id,definition_id:b.definition_id,diff_ref:review.ref,
  expected_revision:b.base_draft_ref?.revision??null,selected:indexes,confirm_removals:removes,context:{context_id:context,idempotency_key:key}}});
}
