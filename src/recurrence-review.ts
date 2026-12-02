import {canonical,fields,hash,identifier,verifyDigest} from './schedule-review-file.ts';
import type {SeamerSite} from './site.ts';

type Ref={id:string;revision:string;digest:string};
type Entry={key:{authority_id:string;schedule_id:string;item_id:string;series_id:string;slot_id:string;original_local_date:string};
 logical_key_digest:string;local_start:string;time_zone:string;steps_digest:string} &
 ({state:'exception'|'gap'}|{state:'scheduled';canonical_zone:string;offset:string;nominal_utc:string;resolution_digest:string});
type Rule={item_id:string;series_id:string;time_zone:string;anchor_date:string;end_date:string|null;pattern:{frequency:'daily'|'weekly'|'monthly'|'yearly'};
 interval:number;steps:object[];slots:{slot_id:string;local_time:string}[];exception_dates:string[]};
type Kind='added'|'changed'|'removed'|'retained';
export type RecurrenceReview={schedule:string;definition:string;base:Ref|null;calendar:Ref;from:string;through:string;rollingDays:number|null;
 coveredThrough:string|null;rules:Rule[];digest:string;rows:{kind:Kind;entry:Entry;before?:Entry;collision:boolean}[]};

const date=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const ref=(v:unknown):v is Ref=>fields(v,'digest,id,revision')&&identifier(v.id)&&typeof v.revision==='string'&&/^[1-9]\d{0,15}$/.test(v.revision)&&hash(v.digest);
function check(ok:unknown):asserts ok{if(!ok)throw new Error('review_file');}
function entry(value:unknown,schedule:string,site:SeamerSite):value is Entry{
 const common='key,local_start,logical_key_digest,state,steps_digest,time_zone';
 if(!fields(value,common)&&!fields(value,'canonical_zone,key,local_start,logical_key_digest,nominal_utc,offset,resolution_digest,state,steps_digest,time_zone'))return false;
 const k=value.key;
 if(!fields(k,'authority_id,item_id,original_local_date,schedule_id,series_id,slot_id')||k.authority_id!==site.service_id||
    k.schedule_id!==schedule||!identifier(k.item_id)||!identifier(k.series_id)||!identifier(k.slot_id)||!date(k.original_local_date)||
    !hash(value.logical_key_digest)||!hash(value.steps_digest)||typeof value.local_start!=='string'||!value.local_start.startsWith(k.original_local_date+'T')||
    typeof value.time_zone!=='string')return false;
 if(value.state==='scheduled')return typeof value.nominal_utc==='string'&&typeof value.offset==='string'&&typeof value.canonical_zone==='string'&&hash(value.resolution_digest);
 return fields(value,common)&&(value.state==='gap'||value.state==='exception');
}
function rule(value:unknown):value is Rule{
 return fields(value,'anchor_date,end_date,exception_dates,interval,item_id,overlap,pattern,series_id,slots,steps,time_zone')&&
  identifier(value.item_id)&&identifier(value.series_id)&&typeof value.time_zone==='string'&&Number.isInteger(value.interval)&&
  date(value.anchor_date)&&(value.end_date===null||date(value.end_date))&&
  !!value.pattern&&typeof value.pattern==='object'&&'frequency' in value.pattern&&typeof value.pattern.frequency==='string'&&['daily','weekly','monthly','yearly'].includes(value.pattern.frequency)&&
  Array.isArray(value.slots)&&value.slots.every(s=>fields(s,'local_time,slot_id')&&identifier(s.slot_id)&&typeof s.local_time==='string')&&
  Array.isArray(value.steps)&&Array.isArray(value.exception_dates)&&value.exception_dates.every(date);
}
export async function parseRecurrence(packet:unknown,site:SeamerSite):Promise<RecurrenceReview>{
 check(fields(packet,'result')&&fields(packet.result,'body,preview_digest')&&hash(packet.result.preview_digest));
 const b=packet.result.body;
 const names='base_version_ref,calendar_profile_ref,changes,collisions,coverage,definition_id,entries,format,previous_entries,rules,schedule_id,scope';
 check(fields(b,names)||fields(b,names.replace('rules,','rolling_cut,rules,')));
 check(b.format==='leafseamer.schedule-recurrence/1'&&identifier(b.schedule_id)&&identifier(b.definition_id)&&
  fields(b.scope,'authority_service_id,database_instance_id')&&b.scope.authority_service_id===site.service_id&&b.scope.database_instance_id===site.database_instance_id);
 const schedule=b.schedule_id,base=b.base_version_ref,calendar=b.calendar_profile_ref,coverage=b.coverage;
 check((base===null||ref(base)&&base.id===schedule)&&ref(calendar)&&
  (fields(coverage,'from_date,through_date')||fields(coverage,'from_date,rolling_days,through_date'))&&date(coverage.from_date)&&date(coverage.through_date)&&coverage.from_date<=coverage.through_date);
 const days=coverage.rolling_days;
 check(days===undefined||typeof days==='number'&&Number.isInteger(days)&&days>=3&&days<=30);
 const cut=b.rolling_cut;
 check(cut===undefined||fields(cut,'activation_ref,covered_through,generation_id,version_ref')&&date(cut.covered_through)&&
  ref(cut.activation_ref)&&ref(cut.version_ref)&&cut.version_ref.id===schedule&&(cut.generation_id===null||identifier(cut.generation_id)));
 check(Array.isArray(b.rules)&&b.rules.length<=32&&b.rules.every(rule)&&Array.isArray(b.entries)&&b.entries.length<=256&&
  Array.isArray(b.previous_entries)&&b.previous_entries.length<=512&&fields(b.changes,'added,changed,removed,retained')&&Array.isArray(b.collisions));
 const index=(items:unknown[])=>{
  const map=new Map<string,Entry>();
  for(const value of items){check(entry(value,schedule,site)&&!map.has(value.logical_key_digest));map.set(value.logical_key_digest,value);}
  return map;
 };
 const current=index(b.entries),previous=index(b.previous_entries),times=new Map<string,string[]>();
 for(const [key,item] of current)if(item.state==='scheduled'){
  const keys=times.get(item.nominal_utc)??[];keys.push(key);times.set(item.nominal_utc,keys);
 }
 const collisions=[...times].filter(([,keys])=>keys.length>1).map(([nominal_utc,logical_keys])=>({nominal_utc,logical_keys}));
 check(canonical(b.collisions)===canonical(collisions));
 const seen=new Set<string>(),rows:RecurrenceReview['rows']=[];
 for(const kind of ['changed','removed','added','retained'] as const){
  const keys=b.changes[kind];check(Array.isArray(keys));
  for(const key of keys){
   check(hash(key)&&!seen.has(key));seen.add(key);
   const now=current.get(key),old=previous.get(key);
   check(Boolean(now)===(kind!=='removed')&&Boolean(old)===(kind==='changed'||kind==='removed'));
   const item=now??old;check(item);
   rows.push({kind,entry:item,before:kind==='changed'?old:undefined,collision:!!now&&now.state==='scheduled'&&(times.get(now.nominal_utc)?.length??0)>1});
  }
 }
 check([...current.keys(),...previous.keys()].every(key=>seen.has(key)));
 await verifyDigest(b,packet.result.preview_digest);
 await Promise.all([...current.values(),...previous.values()].map(item=>verifyDigest(item.key,item.logical_key_digest)));
 return {schedule,definition:b.definition_id,base,calendar,from:coverage.from_date,through:coverage.through_date,rollingDays:days??null,
  coveredThrough:cut&&date(cut.covered_through)?cut.covered_through:null,rules:b.rules,rows,digest:packet.result.preview_digest};
}
