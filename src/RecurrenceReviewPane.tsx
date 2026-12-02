import {useState} from 'react';
import type {Language} from './i18n.ts';
import type {RecurrenceReview} from './recurrence-review.ts';

const words={
 zh:{heading:'重复排期预览',schedule:'排期',definition:'定义',base:'基准版本',first:'首次发布',calendar:'日历',coverage:'预览区间',rolling:'自动延展天数',
  cut:'已审阅的覆盖末日',rules:'重复规则',rows:'场次',added:'新增',changed:'修改',removed:'移除',retained:'保留',exception:'例外日期',gap:'本地时间不存在',
  collision:'同一 UTC 有多个时段',before:'变更前',after:'变更后',steps:'步骤摘要',previous:'上一页',next:'下一页',empty:'区间内没有场次变更或保留项。',
  daily:'日',weekly:'周',monthly:'月',yearly:'年',interval:'间隔',slots:'本地时段',original:'完整规则'},
 en:{heading:'Recurring schedule preview',schedule:'Schedule',definition:'Definition',base:'Base revision',first:'First publication',calendar:'Calendar',coverage:'Preview dates',
  rolling:'Rolling days',cut:'Reviewed coverage through',rules:'Recurrence rules',rows:'Occurrences',added:'Added',changed:'Changed',removed:'Removed',retained:'Retained',
  exception:'Exception date',gap:'Local time does not exist',collision:'Multiple slots at the same UTC time',before:'Before',after:'After',steps:'Step digest',
  previous:'Previous',next:'Next',empty:'No occurrences in this comparison.',daily:'day(s)',weekly:'week(s)',monthly:'month(s)',yearly:'year(s)',interval:'Interval',slots:'Local slots',original:'Full rule'}
};
type Labels=typeof words.zh;
type Entry=RecurrenceReview['rows'][number]['entry'];
function Timing({entry,copy,showSteps}:{entry:Entry;copy:Labels;showSteps:boolean}){
 return <div><p>{entry.local_start} · {entry.time_zone}</p>
  <p>{entry.state==='scheduled'?<><time dateTime={entry.nominal_utc}>{entry.nominal_utc}</time> ({entry.offset})</>:copy[entry.state]}</p>
  {showSteps&&<p>{copy.steps} <code>{entry.steps_digest}</code></p>}</div>;
}
export function RecurrenceReviewPane({review,language}:{review:RecurrenceReview;language:Language}){
 const copy=words[language],[page,setPage]=useState(0),size=32,pages=Math.ceil(review.rows.length/size);
 const facts=[[copy.schedule,review.schedule],[copy.definition,review.definition],[copy.base,review.base?.revision??copy.first],
  [copy.calendar,review.calendar.id],[copy.coverage,review.from+' – '+review.through]];
 if(review.rollingDays!==null)facts.push([copy.rolling,String(review.rollingDays)]);
 if(review.coveredThrough)facts.push([copy.cut,review.coveredThrough]);
 return <><h2>{copy.heading}</h2><dl className="facts">{facts.map(([label,value])=><div className="fact" key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  {review.rules.length>0&&<><h3>{copy.rules}</h3>{review.rules.map(rule=><details key={rule.series_id}><summary>{rule.item_id} · {rule.series_id} · {rule.time_zone}</summary>
   <p>{copy.interval} · {rule.interval} {copy[rule.pattern.frequency]} · {rule.anchor_date}{rule.end_date&&' – '+rule.end_date}</p>
   <p>{copy.slots} · {rule.slots.map(s=>s.slot_id+' '+s.local_time).join(' / ')}</p>
   {rule.exception_dates.length>0&&<p>{copy.exception} · {rule.exception_dates.join(', ')}</p>}
   <details><summary>{copy.original}</summary><pre className="recurrence-rule">{JSON.stringify(rule,null,2)}</pre></details></details>)}</>}
  <h3>{copy.rows} ({review.rows.length})</h3>
  {review.rows.length===0?<p>{copy.empty}</p>:<ul className="schedule-changes">{review.rows.slice(page*size,(page+1)*size).map(({kind,entry,before,collision})=>
   <li key={entry.logical_key_digest}><strong>{copy[kind]}</strong> · {entry.key.item_id} / {entry.key.series_id} / {entry.key.slot_id}
    {collision&&<p className="notice">{copy.collision}</p>}
    <div className="schedule-comparison">{before&&<div><strong>{copy.before}</strong><Timing entry={before} copy={copy} showSteps={before.steps_digest!==entry.steps_digest}/></div>}
     <div>{before&&<strong>{copy.after}</strong>}<Timing entry={entry} copy={copy} showSteps={!!before&&before.steps_digest!==entry.steps_digest}/></div></div>
   </li>)}</ul>}
  {pages>1&&<div className="control-buttons"><button disabled={page===0} onClick={()=>setPage(page-1)}>{copy.previous}</button>
   <span>{page+1} / {pages}</span><button disabled={page+1>=pages} onClick={()=>setPage(page+1)}>{copy.next}</button></div>}</>;
}
