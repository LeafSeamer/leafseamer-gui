import type {FormEvent} from 'react';
import {useEffect,useState} from 'react';
import {canConfirmObsScenes,canDismissObsCut,canPrepareObsCut,canRejectObsCut,canSubmitObsCut} from './obs-actions.ts';
import {commandLabels} from './i18n.ts';
import type {Copy,Language} from './i18n.ts';
import type {SessionManager,Snapshot} from './session.ts';

type Props={manager:SessionManager;state:Snapshot;copy:Copy;language:Language};

export function ObsRequestPane({manager,state,copy,language}:Props){
  const [confirm,setConfirm]=useState<string|null>(null);
  const pending=state.obsCommand;
  if(!pending)return null;
  const record=!state.historicalCommandRevision&&state.command?.command_id===pending.commandId?state.command:null;
  const canReject=canRejectObsCut(state),rejectionId=pending.saved.rejection?.rejection_operation_id;
  return <section className="command-evidence" aria-label={copy.obsRequest}>
    <h3>{copy.obsRequest}</h3>
    <p className="identifier">{copy.logicalId} · {pending.saved.device_id}</p>
    <p role="status">{pending.phase==='accepted'?copy.obsAccepted:pending.phase==='unknown'?copy.obsUnknown:pending.phase==='not_found'?copy.obsNotFound:copy.obsRejected}</p>
    {pending.commandId&&<p className="identifier">{pending.commandId}</p>}
    {record&&<p>{[record.state.phase,record.state.outcome,record.state.resource_status].map(value=>commandLabels[language][value]??value).join(' · ')}</p>}
    <div className="control-buttons">
      {pending.phase!=='rejected'&&<button className="primary" disabled={state.busy||!state.session?.permissions.includes('command.read')} onClick={()=>{setConfirm(null);void manager.lookupObsCut();}}>{copy.obsLookup}</button>}
      {canReject&&confirm!==rejectionId&&<button disabled={state.busy} onClick={()=>setConfirm(rejectionId??null)}>{copy.obsReject}</button>}
      {canDismissObsCut(state)&&<button disabled={state.busy} onClick={()=>void manager.dismissObsCut()}>{copy.obsDismiss}</button>}
    </div>
    {canReject&&confirm===rejectionId&&<div className="control-buttons">
      <p>{copy.obsRejectHint}</p><button className="primary" disabled={state.busy} onClick={()=>{setConfirm(null);void manager.rejectObsCut();}}>{copy.obsConfirmReject}</button>
      <button disabled={state.busy} onClick={()=>setConfirm(null)}>{copy.obsKeepRequest}</button>
    </div>}
  </section>;
}

export function ObsScenePane({manager,state,copy,language,openCommands}:Props&{openCommands:()=>void}){
  const [scene,setScene]=useState('');
  const [reviewed,setReviewed]=useState(false);
  const catalog=state.obsCatalog,canSend=canSubmitObsCut(state),pending=state.obsCommand;
  const canPrepare=canPrepareObsCut(state),deadline=state.obsPreparation?.deadline;
  const [,updateTime]=useState(0);
  useEffect(()=>{
    if(deadline===undefined)return;
    let timer:number;
    function tick(){
      const left=deadline!-performance.now();
      updateTime(t=>t+1);
      if(left>0)timer=window.setTimeout(tick,Math.min(100,left));
    }
    tick();return ()=>window.clearTimeout(timer);
  },[deadline]);
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(canSend&&scene)void manager.submitObsCut(scene);
  }
  return <section className="observation" aria-label={copy.obsScenes}>
    <div className="heading"><h2>{copy.obsScenes}</h2><button className="primary" disabled={state.busy||!state.session?.permissions.includes('device.read')}
      onClick={()=>void manager.readObsScenes()}>{copy.obsRead}</button></div>
    {catalog?.status==='ready'?<form className="command-search" onSubmit={submit}>
      <label htmlFor="obs-scene">{copy.obsTarget}</label>
      <select id="obs-scene" value={scene} disabled={state.busy||(!canPrepare&&!canSend)} required onChange={event=>setScene(event.currentTarget.value)}>
        <option value="">{copy.obsChoose}</option>
        {catalog.entries.map(entry=><option key={entry.scene_id} value={entry.scene_id}>{entry.display_name}</option>)}
      </select>
      <button type="button" disabled={state.busy||!canPrepare} onClick={()=>void manager.prepareObsCut()}>{copy.obsPrepare}</button>
      <button className="primary" disabled={state.busy||!canSend||!scene}>{copy.obsCut}</button>
      {canSend&&<p role="status">{copy.obsReady} <span aria-live="off">{(Math.max(0,deadline!-performance.now())/1000).toFixed(1)} s</span></p>}
      {!canSend&&!pending&&<p className="muted">{deadline!==undefined?copy.obsExpired:canPrepare?copy.obsPrepareHint:copy.obsProtected}</p>}
    </form>:<p className="muted">{catalog?copy.obsUnconfirmed:copy.obsNoCatalog}</p>}
    {!pending&&!canSend&&(!catalog||deadline!==undefined)&&<details className="scene-catalog" open={deadline!==undefined}>
      <summary>{copy.obsRestore}</summary>
      <ol><li>{copy.obsRestoreControl}</li><li>{copy.obsRestoreHost}</li><li>{copy.obsRestoreReview}</li></ol>
      {deadline!==undefined&&<div>
        <p className="muted">{copy.obsRestoreRenew}</p>
        <button type="button" disabled={state.busy||!!state.controlAction} onClick={()=>void manager.refreshSession()}>{copy.renew}</button>
      </div>}
    </details>}
    {catalog&&<details className="scene-catalog" open={catalog.status!=='ready'}>
      <summary>{copy.obsDirectory} ({catalog.entries.length})</summary>
      <dl className="facts">
        <div className="fact"><dt>{copy.obsCollection}</dt><dd><code>{catalog.collection_ref}</code></dd></div>
        <div className="fact"><dt>{copy.obsRevisions}</dt><dd>{catalog.collection_generation} / {catalog.catalog_revision} / {catalog.binding_revision}</dd></div>
      </dl>
      {catalog.entries.map(entry=><section key={entry.scene_id}>
        <h3><bdi>{entry.display_name}</bdi></h3>
        <dl className="facts">
          <div className="fact"><dt>{copy.obsSceneId}</dt><dd><code>{entry.scene_id}</code></dd></div>
          <div className="fact"><dt>OBS UUID</dt><dd><code>{entry.obs_scene_uuid}</code></dd></div>
        </dl>
      </section>)}
      {canConfirmObsScenes(state)&&<div className="actions">
        <label><input type="checkbox" disabled={state.busy} checked={reviewed} onChange={e=>setReviewed(e.currentTarget.checked)}/>{copy.obsReviewed}</label>
        <button type="button" disabled={!reviewed||state.busy} onClick={()=>void manager.confirmObsScenes(catalog)}>{copy.obsConfirm}</button>
        <p className="muted">{copy.obsConfirmHint}</p>
      </div>}
    </details>}
    {pending&&(pending.saved.device_id===state.selected
      ?<ObsRequestPane manager={manager} state={state} copy={copy} language={language}/>
      :<button type="button" onClick={openCommands}>{copy.obsOtherRequest}</button>)}
  </section>;
}
