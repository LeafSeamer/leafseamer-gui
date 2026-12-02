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
   [copy.commandReason,show(result.terminal?.reason_code??null)],[copy.stepProtection,result.protection??copy.none],
   [copy.stepCompleted,flag(result.completion_recorded)],[copy.stepReconcile,flag(result.reconciliation_required)],
   [copy.stepRecovery,result.recovery_decision??copy.none]
  ].map(([label,value])=><div className="fact" key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
 </section>;
}

export function RunPane({manager,state,copy}:{manager:SessionManager;state:Snapshot;copy:Copy}){
 const [runId,setRunId]=useState(()=>state.runView?.record.run_id??'');
 const [definitionId,setDefinitionId]=useState(()=>state.activationSlot?.definition_id??state.draft?.definition_id??'');
 const slot=state.activationSlot;
 const view=state.runView;
 const record=view?.record;
 return <section className="publication-pane" aria-labelledby="run-heading">
  <h2 id="run-heading">{copy.runStatus}</h2>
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
   <ExecutionStepResult key={record.run_id} manager={manager} state={state} copy={copy}/>
   <p className="muted">{view.source==='creation'?copy.runCreationReceipt:copy.lastRead} <time dateTime={view.readAt}>{new Date(view.readAt).toLocaleString()}</time></p>
   <button disabled={state.busy} onClick={()=>{setRunId(record.run_id);void manager.readRun(record.run_id);}}>{copy.readCurrentRun}</button>
  </div>}
 </section>;
}
