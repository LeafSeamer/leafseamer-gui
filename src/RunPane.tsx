import {useState} from 'react';
import type {Copy} from './i18n.ts';
import type {SessionManager,Snapshot} from './session.ts';
import {commandLabels,translations} from './i18n.ts';

const lifecycleLabels={
 disarmed:'runDisarmed',armed:'runArmed',running:'runRunning',paused:'runPaused',completed:'runCompleted',
} as const;

function ExecutionStepResult({manager,state,copy}:{manager:SessionManager;state:Snapshot;copy:Copy}){
 const view=state.runView!;
 const [execution,setExecution]=useState(view.record.active_execution_id??view.record.last_execution_id??'');
 const [step,setStep]=useState('');
 const result=view.stepResult;
 const labels=copy===translations.zh?commandLabels.zh:commandLabels.en;
 const show=(value:string|null)=>value===null?copy.noStepEvidence:labels[value]??value;
 const flag=(value:boolean|null)=>value===null?copy.noStepEvidence:value?copy.stepYes:copy.stepNo;
 return <section aria-label={copy.readStepResult}>
  <form className="command-search execution-step-query" onSubmit={event=>{event.preventDefault();void manager.readExecutionStep(execution.trim(),step.trim());}}>
   <label>{copy.stepExecution}<input id="inspect-execution" required maxLength={128} value={execution} onChange={event=>setExecution(event.target.value)}/></label>
   <label>{copy.inspectStepId}<input id="inspect-step" list="published-step-ids" required maxLength={128} value={step} onChange={event=>setStep(event.target.value)}/></label>
   <datalist id="published-step-ids">{view.verifiedSteps?.flatMap(group=>group.steps.map(item=><option key={item.id} value={item.id}/>))}</datalist>
   <button disabled={state.busy||!execution.trim()||!step.trim()}>{copy.readStepResult}</button>
  </form>
  {result&&<dl className="facts" aria-live="polite">{[
   [copy.stepExecution,result.execution_ref.object_id],[copy.inspectStepId,result.step_id],[copy.stepSubmission,result.submission_state==='accepted'?copy.stepAccepted:show(result.submission_state)],
   [copy.commandId,result.command_ref?.object_id??copy.noStepEvidence],[copy.commandOutcome,show(result.terminal?.outcome??null)],
   [copy.commandEffect,show(result.terminal?.effect_status??null)],[copy.commandResources,show(result.terminal?.resource_status??null)],
   [copy.stepTerminalRevision,result.terminal?.record_ref.revision??copy.noStepEvidence],[copy.stepTerminalDigest,result.terminal?.record_ref.digest??copy.noStepEvidence],
   [copy.commandReason,show(result.terminal?.reason_code??null)],[copy.stepProtection,result.protection==='recovery_start_window_closed'?copy.recoveryWindowClosed:result.protection??copy.none],
   [copy.stepCompleted,flag(result.completion_recorded)],[copy.stepReconcile,flag(result.reconciliation_required)],
   [copy.stepRecovery,result.recovery_decision??copy.none]
  ].map(([label,value])=><div className="fact" key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
 </section>;
}

const settlementLabels={
 zh:{review:'重新审阅结算',confirm:'仅提交业务状态',hint:'请在原恢复窗口结束后重新登录，再核对每个步骤的成功与释放证据。',from:'当前业务状态',to:'结算后业务状态',effect:'成功证据',release:'释放证据',lookup:'查询结算回执',complete:'业务状态已结算',empty:'无业务状态'},
 en:{review:'Review settlement',confirm:'Commit business state only',hint:'Sign in again after the recovery window closes, then review each step and its release evidence.',from:'Current business state',to:'Business state after settlement',effect:'Success evidence',release:'Release evidence',lookup:'Look up settlement receipt',complete:'Business state committed',empty:'No business state'}
};
const reviewLabels={
 zh:{confirm:'确认并预留恢复',pending:'确认请求已记录，需查询受理结果',lookup:'查询恢复回执',missing:'尚未查到该请求',dismiss:'结束本次查询并重新审阅',reserved:'已预留恢复，新执行尚待单独核准',title:'查看恢复计划',blocked:'恢复受阻',execute:'计划包含新执行',reconcile_commit:'仅需结算',retain_success:'保留成功结果',execute_new:'需新执行',stop:'停止',
  previous_success:'已有成功证据',no_previous_write:'已有证据表明尚未写入',effect_unresolved:'先前效果尚未核清',scheduled_occurrence_not_replayed:'定时场次不能重放',
  protection:'目标保护尚未核实',resources:'资源状态尚未核实',target_coverage:'保护范围未覆盖全部目标',publication:'固定发布版本未通过核验',
  pause_latches:'仍有暂停原因待处理',source_continuity:'来源连续性尚未核实',step_stopped:'有步骤必须停止',basis:'参数摘要与完成证据',parameters:'参数摘要',evidence:'完成证据摘要'},
 en:{confirm:'Confirm and reserve recovery',pending:'Confirmation recorded. Check the reservation receipt.',lookup:'Look up recovery receipt',missing:'Request not found yet',dismiss:'Close lookup and review again',reserved:'Recovery reserved. Starting the new execution requires separate approval.',title:'Review recovery plan',blocked:'Recovery blocked',execute:'Plan includes new execution',reconcile_commit:'Reconciliation only',retain_success:'Retain prior success',execute_new:'Execute anew',stop:'Stop',
  previous_success:'Prior success verified',no_previous_write:'No prior write verified',effect_unresolved:'Prior effect unresolved',scheduled_occurrence_not_replayed:'Scheduled occurrence cannot be replayed',
  protection:'Target protection unverified',resources:'Resource state unverified',target_coverage:'Incomplete target coverage',publication:'Publication unverified',
  pause_latches:'Pause conditions remain',source_continuity:'Source continuity unverified',step_stopped:'One or more steps must stop',basis:'Parameters and completion evidence',parameters:'Parameter digest',evidence:'Completion evidence digests'}
};
function RecoveryReview({manager,state,copy}:{manager:SessionManager;state:Snapshot;copy:Copy}){
 const words=copy===translations.zh?reviewLabels.zh:reviewLabels.en;
 const plan=state.runView?.recoveryReview;
 return <section aria-label={words.title}>
  <button disabled={state.busy} onClick={()=>void manager.readRecoveryReview()}>{words.title}</button>
  {plan&&<div aria-live="polite">
   <h3>{words[plan.mode]}</h3>
   {plan.blockers.length>0&&<ul>{plan.blockers.map(item=><li key={item}>{words[item]}</li>)}</ul>}
   <p>{copy.runRevision} {plan.run_revision} · {copy.slotRevision} {plan.slot_revision} · {copy.armGeneration} {plan.arm_generation}</p>
   <ol>{plan.steps.map(step=><li key={step.step_id}><code>{step.step_id}</code> · <strong>{words[step.decision]}</strong> · <span>{words[step.reason]}</span>
    <details className="identifier"><summary>{words.basis}</summary>
     {step.previous_command_ref&&<p>{copy.commandId} · <code>{step.previous_command_ref.object_id}</code></p>}
     <p>{words.parameters} · <code>{step.parameters_digest}</code></p>
     {step.evidence_digests.length>0&&<p>{words.evidence} · {step.evidence_digests.join(', ')}</p>}
    </details></li>)}</ol>
   {plan.mode!=='blocked'&&state.runView?.canConfirmRecovery&&<button disabled={state.busy||!!state.pendingResume} onClick={()=>void manager.confirmReviewedRecovery()}>{words.confirm}</button>}
  </div>}
 </section>;
}

export function RunPane({manager,state,copy}:{manager:SessionManager;state:Snapshot;copy:Copy}){
 const [runId,setRunId]=useState(()=>state.runView?.record.run_id??'');
 const [definitionId,setDefinitionId]=useState(()=>state.activationSlot?.definition_id??state.draft?.definition_id??'');
 const words=copy===translations.zh?reviewLabels.zh:reviewLabels.en;
 const slot=state.activationSlot;
 const view=state.runView;
 const record=view?.record;
 return <section className="publication-pane" aria-labelledby="run-heading">
  <h2 id="run-heading">{copy.runStatus}</h2>
  {state.settlementReceipt&&<p role="status">{settlementLabels[copy===translations.zh?'zh':'en'].complete} · <code>{state.settlementReceipt.execution_id}</code> · {copy.runRevision} {state.settlementReceipt.run_revision}</p>}
  {state.pendingSettlement&&<div><button disabled={state.busy} onClick={()=>void manager.lookupSettlement()}>{settlementLabels[copy===translations.zh?'zh':'en'].lookup}</button>
   {state.settlementMissing&&<><p>{words.missing}</p><button disabled={state.busy} onClick={()=>manager.dismissMissingSettlement()}>{words.dismiss}</button></>}</div>}
  {state.pendingResume&&<div aria-live="polite"><p>{words.pending} · <code>{state.pendingResume.run_id}</code></p>
   <button disabled={state.busy} onClick={()=>void manager.lookupReviewedRecovery()}>{words.lookup}</button>
   {state.resumeNotFound&&<><p>{words.missing}</p><button disabled={state.busy} onClick={()=>manager.dismissMissingReservation()}>{words.dismiss}</button></>}
  </div>}
  {state.reservation&&<p role="status">{words.reserved} · <code>{state.reservation.operation_id}</code> · <code>{state.reservation.new_execution_id}</code></p>}
  <form className="command-search" onSubmit={event=>{
   event.preventDefault();
   void manager.readRun(runId.trim());
  }}>
   <label htmlFor="run-id">{copy.runId}</label>
   <input id="run-id" value={runId} onChange={event=>setRunId(event.target.value)} required maxLength={256}/>
   <button className="primary" disabled={state.busy||!runId.trim()}>{copy.readRun}</button>
  </form>
  <form className="command-search" onSubmit={event=>{
   event.preventDefault();
   void manager.readActiveRun(definitionId.trim());
  }}>
   <label htmlFor="run-definition-id">{copy.definitionId}</label>
   <input id="run-definition-id" value={definitionId} onChange={event=>setDefinitionId(event.target.value)} required maxLength={256}/>
   <button className="primary" disabled={state.busy||!definitionId.trim()}>{copy.activeRunQuery}</button>
  </form>
  {slot&&<div aria-live="polite">
   {slot.active_run_id===null&&<p>{copy.slotVacant}</p>}
   <dl className="facts">
    {slot.active_run_id===null&&<div className="fact"><dt>{copy.definitionId}</dt><dd>{slot.definition_id}</dd></div>}
    <div className="fact"><dt>{copy.slotRevision}</dt><dd>{slot.revision}</dd></div>
   </dl>
  </div>}
  {record&&view&&<div aria-live="polite">
   <dl className="facts">
    <div className="fact"><dt>{copy.runId}</dt><dd>{record.run_id}</dd></div>
    <div className="fact"><dt>{copy.runLifecycle}</dt><dd>{copy[lifecycleLabels[record.lifecycle]]}</dd></div>
    <div className="fact"><dt>{copy.dispatchEligibility}</dt><dd>{record.dispatch_eligible?copy.dispatchEligible:copy.dispatchIneligible}</dd></div>
    <div className="fact"><dt>{copy.definitionId}</dt><dd>{record.definition_id}</dd></div>
    <div className="fact"><dt>{copy.publicationVersion}</dt><dd>{record.definition_version}</dd></div>
    <div className="fact"><dt>{copy.runRevision}</dt><dd>{record.revision}</dd></div>
    <div className="fact"><dt>{copy.lastReceiveSequence}</dt><dd>{record.last_receive_seq}</dd></div>
    {record.business_state&&<>
     <div className="fact"><dt>{copy.runBusinessState}</dt><dd>{record.business_state.state_id}</dd></div>
     <div className="fact"><dt>{copy.runBusinessRevision}</dt><dd>{record.business_state.revision}</dd></div>
    </>}
    <div className="fact"><dt>{copy.armGeneration}</dt><dd>{record.arm_generation}</dd></div>
    <div className="fact"><dt>{copy.activeOperation}</dt><dd>{record.active_operation_id??copy.none}</dd></div>
    <div className="fact"><dt>{copy.activeExecution}</dt><dd>{record.active_execution_id??copy.none}</dd></div>
    <div className="fact"><dt>{copy.lastExecution}</dt><dd>{record.last_execution_id??copy.none}</dd></div>
    <div className="fact"><dt>{copy.pauseLatches}</dt><dd>{record.pause_latches.length}</dd></div>
   </dl>
   {record.pause_latches.length>0&&<details><summary>{copy.pauseLatchIds}</summary>
    <ul className="identifier">{record.pause_latches.map(id=><li key={id}><code>{id}</code></li>)}</ul>
   </details>}
   <div className="actions"><button className="primary" disabled={state.busy} onClick={()=>void manager.verifyRunPublication()}>{copy.verifyRunPublication}</button></div>
   {view.verifiedProgramDigest&&<dl className="facts">
    <div className="fact"><dt>{copy.verifiedRunProgram}</dt><dd>{view.verifiedProgramDigest}</dd></div>
   </dl>}
   {view.verifiedSteps&&<details className="run-program-steps" key={view.verifiedProgramDigest}>
    <summary>{copy.runPublishedSteps}</summary>
    {view.verifiedSteps.length===0&&<p>{copy.runNoSteps}</p>}
    {view.verifiedSteps.map(group=>{
     const List=group.mode==='parallel'?'ul':'ol';
     const label=group.kind==='group'?copy.ruleGroup+' '+(group.index+1):
      group.transitionId+' ('+group.from+' → '+group.to+') · '+copy[({exit:'phaseExit',transition:'phaseTransition',enter:'phaseEnter'} as const)[group.phase]];
     return <div key={group.kind==='group'?group.index:JSON.stringify([group.transitionId,group.phase])}>
      <h3>{label} · {group.mode==='parallel'?copy.stepsParallel:copy.stepsSequence}</h3>
      <List>{group.steps.map(step=><li key={step.id}><code>{step.id}</code> · {step.kind==='action'?
       <>{copy.stepActionBinding} <code>{step.binding}</code></>:<>{copy.delayStep} {step.delayMs} ms</>}</li>)}</List>
     </div>;
    })}
   </details>}
   {record.lifecycle==='paused'&&record.active_execution_id&&!record.active_operation_id&&<RecoveryReview manager={manager} state={state} copy={copy}/>}
   {record.lifecycle==='paused'&&record.active_execution_id&&record.active_operation_id&&!state.pendingSettlement&&
    <SettlementReview manager={manager} state={state} copy={copy}/>}
   <ExecutionStepResult key={record.run_id} manager={manager} state={state} copy={copy}/>
   <p className="muted">{view.source==='creation'?copy.runCreationReceipt:copy.lastRead} <time dateTime={view.readAt}>{new Date(view.readAt).toLocaleString()}</time></p>
   <button disabled={state.busy} onClick={()=>{setRunId(record.run_id);void manager.readRun(record.run_id);}}>{copy.readCurrentRun}</button>
  </div>}
 </section>;
}

function SettlementReview({manager,state,copy}:{manager:SessionManager;state:Snapshot;copy:Copy}){
 const words=settlementLabels[copy===translations.zh?'zh':'en'],plan=state.runView?.settlement?.plan;
 const label=(business:{state_id:string;revision:string}|null)=>business?`${business.state_id} · ${copy.runBusinessRevision} ${business.revision}`:words.empty;
 return <section aria-label={words.review}><p>{words.hint}</p>
  <button disabled={state.busy} onClick={()=>void manager.readSettlement()}>{words.review}</button>
  {plan&&<div aria-live="polite"><p>{words.from} · {label(plan.business_state_before)}</p><p>{words.to} · {label(plan.business_state_after)}</p>
   <ol>{plan.steps.map(step=><li key={step.step_id}><code>{step.step_id}</code>
    <p>{words.effect} · <code>{step.evidence_digest}</code></p>
    {step.release_digest&&<p>{words.release} · <code>{step.release_digest}</code></p>}</li>)}</ol>
   <button disabled={state.busy} onClick={()=>void manager.confirmSettlement()}>{words.confirm}</button></div>}
 </section>;
}
