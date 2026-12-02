import {useRef,useState} from 'react';
import type {Language} from './i18n.ts';
import type {SeamerSite} from './site.ts';
import {prepareDisplayRequest,parseDisplayReview,uuid} from './display-import-review.ts';
import type {DisplayValue,Review} from './display-import-review.ts';

import {readPacket,fields} from './schedule-review-file.ts';
import {parseRecurrence,type RecurrenceReview} from './recurrence-review.ts';
import {RecurrenceReviewPane} from './RecurrenceReviewPane.tsx';

const words={
 zh:{rollback:'回退已应用的导入',applied:'要回退的草稿版本',conflict:'冲突，保留当前行',current:'当前草稿',restore:'回退后',original:'回退目标值（此行跳过）',expected:'原导入写入值',absent:'此行不存在',capture:'采集编号',rollbackHint:'使用 Seamer 为当前人员签发的 applyDisplayRollback 上下文。',undo:'导出回退请求',heading:'排期差异审阅',file:'打开 Seamer 差异或重复排期预览文件',site:'当前站点尚未配置 Seamer。',pending:'正在核对差异…',invalid:'文件格式、内容摘要或目标 Seamer 不匹配。请使用 Seamer 的原始响应。',large:'差异文件超过 16 MiB 或为空。',target:'目标排期',definition:'定义',source:'来源',base:'草稿基准版本',first:'首次创建',diff:'差异编号',empty:'此来源返回了完整的空排期。',none:'没有待应用的变更。',old:'原值',next:'新值',title:'标题',time:'展示时间',nil:'未提供',blank:'空字符串',added:'新增',changed:'修改',removed:'移除',previous:'上一页',following:'下一页',chosen:'已选',confirm:'确认移除本次选中的行',context:'应用上下文 ID',hint:'完成选择后，使用 Seamer 为本次人员会话签发的 applyDisplayImport 上下文。',save:'导出应用请求',saved:'请求文件已生成。请通过 Seamer 本机接口提交，若返回 409，请重新取得差异。'},
 en:{rollback:'Roll back an applied import',applied:'Draft revision to roll back',conflict:'Conflict — keep current row',current:'Current draft',restore:'After rollback',original:'Restore target (row skipped)',expected:'Value written by the import',absent:'Row absent',capture:'Import ID',rollbackHint:'Use the applyDisplayRollback context issued by Seamer for this operator session.',undo:'Export rollback request',heading:'Review schedule changes',file:'Open Seamer diff or recurrence preview',site:'No Seamer is configured for this site.',pending:'Checking the diff…',invalid:'The file format, digest or target Seamer does not match. Open the original Seamer response.',large:'The diff file is empty or exceeds 16 MiB.',target:'Schedule',definition:'Definition',source:'Source',base:'Base draft revision',first:'First revision',diff:'Diff ID',empty:'This source returned a complete empty schedule.',none:'No changes to apply.',old:'Previous',next:'New',title:'Title',time:'Display time',nil:'Not supplied',blank:'Empty string',added:'Add',changed:'Change',removed:'Remove',previous:'Previous page',following:'Next page',chosen:'Selected',confirm:'Confirm removal of the selected rows',context:'Apply context ID',hint:'After making your selection, use the applyDisplayImport context issued by Seamer for this operator session.',save:'Export apply request',saved:'Request file generated. Submit it through the local Seamer API. If it returns 409, obtain a fresh diff.'}
} as const;
type Labels=typeof words[Language];
function Values({row,label,copy}:{row:(DisplayValue & {import_id?:string})|null;label:string;copy:Labels}){
 if(!row)return <div className="schedule-values"><strong>{label}</strong><p>{copy.absent}</p></div>;
 return <div className="schedule-values"><strong>{label}</strong><dl>
  <dt>{copy.title}</dt><dd>{row.title||<em>{copy.blank}</em>}</dd>
  <dt>{copy.time}</dt><dd>{row.display_time??<em>{copy.nil}</em>}{row.display_time===''&&<em>{copy.blank}</em>}</dd>{row.import_id&&<><dt>{copy.capture}</dt><dd>{row.import_id}</dd></>}</dl></div>;
}
function SelectChanges({review,copy}:{review:Review;copy:Labels}){
 const [selected,setSelected]=useState<Set<number>>(()=>new Set()),[confirm,setConfirm]=useState(false),[context,setContext]=useState('');
 const [key,setKey]=useState(()=>crypto.randomUUID()),[saved,setSaved]=useState(false),[page,setPage]=useState(0);
 const {body}=review,perPage=40,pages=Math.ceil(body.changes.length/perPage),start=page*perPage;
 const rollback=body.format==='leafseamer.display-rollback-diff/1';
 const removes=[...selected].some(index=>body.changes[index].kind==='removed');
 function edited(){setKey(crypto.randomUUID());setSaved(false);}
 function toggle(index:number){const next=new Set(selected);if(next.has(index))next.delete(index);else next.add(index);setSelected(next);setConfirm(false);edited();}
 function download(){
  const text=prepareDisplayRequest(review,selected,confirm,context,key);
  const url=URL.createObjectURL(new Blob([text],{type:'application/json'})),link=document.createElement('a');
  try{link.href=url;link.download=(rollback?'apply-display-rollback-':'apply-display-import-')+key+'.json';link.click();setSaved(true);}finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
 }
 return <>{rollback&&<h2>{copy.rollback}</h2>}<dl className="facts">{[[copy.target,body.schedule_id],[copy.definition,body.definition_id],[copy.source,body.source_ref.id+' / '+body.source_ref.revision],
  [copy.base,body.base_draft_ref?.revision??copy.first],[copy.diff,body.diff_id],...(rollback?[[copy.applied,body.applied_draft_ref.revision]]:[])].map(([k,v])=><div className="fact" key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
  {!rollback&&body.empty_source&&<p className="notice">{copy.empty}</p>}
  {!body.changes.length?<p>{copy.none}</p>:<>
  <p aria-live="polite">{copy.chosen} {selected.size} / {body.changes.length}</p>
  <ul className="schedule-changes">{body.changes.slice(start,start+perPage).map((row,i)=><li key={row.logical_item_id}>
   <label><input type="checkbox" disabled={row.kind==='conflict'} checked={selected.has(start+i)} onChange={()=>toggle(start+i)}/><strong>{copy[row.kind]}</strong> <span>{row.source_record_key}</span></label>
   <div className="schedule-comparison">{(rollback||row.before)&&<Values row={row.before} label={rollback?copy.current:copy.old} copy={copy}/>}
    {row.kind==='conflict'&&<Values row={row.expected??null} label={copy.expected} copy={copy}/>}
    {(rollback||row.after)&&<Values row={row.after} label={row.kind==='conflict'?copy.original:rollback?copy.restore:copy.next} copy={copy}/>}</div>
  </li>)}</ul>
  {pages>1&&<div className="control-buttons"><button disabled={!page} onClick={()=>setPage(page-1)}>{copy.previous}</button><span>{page+1} / {pages}</span><button disabled={page+1>=pages} onClick={()=>setPage(page+1)}>{copy.following}</button></div>}
  <div className="schedule-export">{removes&&<label><input type="checkbox" checked={confirm} onChange={e=>{setConfirm(e.target.checked);edited();}}/> {copy.confirm}</label>}
   <label>{copy.context}<input autoComplete="off" spellCheck={false} aria-describedby="schedule-context-help" value={context} maxLength={36} onChange={e=>{setContext(e.target.value);edited();}}/></label>
   <p className="muted" id="schedule-context-help">{rollback?copy.rollbackHint:copy.hint}</p>
   <button className="primary" disabled={!selected.size||!uuid(context)||removes&&!confirm} onClick={download}>{rollback?copy.undo:copy.save}</button>
   {saved&&<p role="status">{copy.saved}</p>}
  </div></>}</>;
}
export function ScheduleReviewPane({site,language}:{site:SeamerSite|null;language:Language}){
 const copy=words[language],[review,setReview]=useState<Review|RecurrenceReview|null>(null),[status,setStatus]=useState<'pending'|'invalid'|'large'|null>(null);
 const generation=useRef(0);
 async function open(file?:File){
  const sequence=++generation.current;setReview(null);setStatus(null);
  if(!file||!site)return;
  setStatus('pending');
  try{
   const packet=await readPacket(file);
   const value=fields(packet,'result')&&fields(packet.result,'body,preview_digest')?await parseRecurrence(packet,site):await parseDisplayReview(packet,site);
   if(sequence===generation.current){setReview(value);setStatus(null);}
  }
  catch(error){if(sequence===generation.current)setStatus(error instanceof Error&&error.message==='review_size'?'large':'invalid');}
 }
 return <section className="schedule-review"><div className="heading"><h1>{copy.heading}</h1></div>
  {site?<label className="draft-import">{copy.file}<input type="file" accept="application/json,.json" onChange={e=>void open(e.target.files?.[0])}/></label>:<p>{copy.site}</p>}
  {status&&<p role={status==='pending'?'status':'alert'}>{copy[status]}</p>}
  {review&&('rows' in review?<RecurrenceReviewPane key={review.digest} review={review} language={language}/>:<SelectChanges key={review.ref.digest} review={review} copy={copy}/>)}
 </section>;
}
