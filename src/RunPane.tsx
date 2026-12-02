import {useState} from 'react';
import type {Copy} from './i18n.ts';
import type {SessionManager,Snapshot} from './session.ts';

const lifecycleLabels={
 disarmed:'runDisarmed',armed:'runArmed',running:'runRunning',paused:'runPaused',completed:'runCompleted',
} as const;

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
   <p className="muted">{view.source==='creation'?copy.runCreationReceipt:copy.lastRead} <time dateTime={view.readAt}>{new Date(view.readAt).toLocaleString()}</time></p>
   <button disabled={state.busy} onClick={()=>{setRunId(record.run_id);void manager.readRun(record.run_id);}}>{copy.readCurrentRun}</button>
  </div>}
 </section>;
}
