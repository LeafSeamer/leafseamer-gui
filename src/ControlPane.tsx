import {useState} from 'react';
import type {FormEvent} from 'react';
import type {SessionManager, Snapshot} from './session.ts';
import type {Copy} from './i18n.ts';
import {samePrincipal,type TransferOffer} from './control-actions.ts';

const principalText=(person:TransferOffer['from_principal'])=>[person.issuer_id,person.issuer_epoch,person.principal_id].join(' / ');
function OfferDetails({offer,copy}:{offer:TransferOffer;copy:Copy}){
  return <dl className="facts">
    <div className="fact"><dt>{copy.transferId}</dt><dd>{offer.transfer_id}</dd></div>
    <div className="fact"><dt>{copy.transferFrom}</dt><dd>{principalText(offer.from_principal)}</dd></div>
    <div className="fact"><dt>{copy.transferTo}</dt><dd>{principalText(offer.target_principal)}</dd></div>
    <div className="fact"><dt>{copy.transferStatus}</dt><dd>{copy[`offer_${offer.state}`]}</dd></div>
    <div className="fact"><dt>{copy.controlReason}</dt><dd>{offer.reason}</dd></div>
  </dl>;
}

export function ControlPane({manager, state, copy}: {manager: SessionManager; state: Snapshot; copy: Copy}) {
  const [reason, setReason] = useState(''), [force, setForce] = useState(false);
  const [target,setTarget]=useState(''),[ttl,setTtl]=useState('60'),[offerId,setOfferId]=useState('');
  const offer=state.controlOffer?.device_id===state.selected?state.controlOffer:null;
  const reviewed=offer&&(!offerId||offerId===offer.transfer_id)?offer:null;
  const pending = state.controlAction, control = state.control, permissions = state.session?.permissions ?? [];
  const owner = samePrincipal(control?.holder ?? null, state.session), common = !!control && !control.pending_change && !state.busy &&
    permissions.includes('control.read') && permissions.includes('request.create');
  const acquire = common && !owner && permissions.includes('control.acquire') && (control.mode !== 'manual' || force && permissions.includes('control.emergency'));
  const release = common && owner && control.mode === 'manual' && permissions.includes('control.release');
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    if (button?.value === 'acquireControl' && acquire) void manager.prepareControl('acquireControl', reason, force);
    if (button?.value === 'releaseControl' && release) void manager.prepareControl('releaseControl', reason);
  };
  return <section className="control-pane" aria-label={copy.controlActions}><h2>{copy.controlActions}</h2><p className="muted">{copy.controlHint}</p>
    {pending ? <article aria-live="polite">
      <p><strong>{copy[pending.request.operation]}</strong> · <span className="identifier">{pending.request.device_id}</span></p>
      <p data-control-phase={pending.phase}>{pending.phase === 'prepared' ? copy.controlPrepared : pending.phase === 'unknown' ? copy.controlUnknown : pending.phase === 'not_found' ? copy.controlNotFound : pending.receipt?.result_kind === 'transfer_offer' ? copy.offerRecorded : copy.controlAccepted}</p>
      {pending.prepared && <><dl className="facts"><div className="fact"><dt>{copy.controlReason}</dt><dd>{pending.prepared.body.reason}</dd></div>
        {'expected_control' in pending.prepared.body&&<div className="fact"><dt>{copy.version}</dt><dd>{pending.prepared.body.expected_control.epoch} / {pending.prepared.body.expected_control.version}</dd></div>}
        {pending.prepared.operation==='offerTransfer'&&<>
          <div className="fact"><dt>{copy.transferTo}</dt><dd>{principalText(pending.prepared.body.target_principal)}</dd></div>
          <div className="fact"><dt>{copy.transferTtl}</dt><dd>{pending.prepared.body.offer_ttl_ms/1000}</dd></div>
        </>}</dl>
        {pending.prepared.operation === 'acquireControl' && pending.prepared.body.force && <p className="warning">{copy.emergencyConfirm}</p>}
        <div className="control-buttons"><button className="primary" disabled={state.busy} onClick={() => void manager.confirmControl()}>{copy.confirmControl}</button>
          <button disabled={state.busy} onClick={() => manager.dismissControl()}>{copy.cancelPreparation}</button></div></>}
      {pending.receipt && <p className="identifier">{pending.receipt.result_kind==='transfer_offer'?copy.transferId:copy.controlOperationId}：{pending.receipt.initial_result_ref.id}</p>}
      {pending.offer&&<OfferDetails offer={pending.offer} copy={copy}/>}
      {pending.operation && <><p data-control-state={pending.operation.state}><strong>{copy['control_' + pending.operation.state as keyof Copy]}</strong></p>
        {pending.operation.failure_code && <p className="identifier">{copy.commandReason}：{pending.operation.failure_code}</p>}
        <p className="muted">{copy.controlHistory}</p></>}
      {pending.phase !== 'prepared' && <div className="control-buttons"><button className="primary" disabled={state.busy || !permissions.includes('control.read')} onClick={() => void manager.lookupControl()}>{copy.lookupControl}</button>
        {(pending.receipt?.result_kind==='transfer_offer'&&pending.offer||['effective', 'rejected'].includes(pending.operation?.state ?? '')) && <button disabled={state.busy} onClick={() => manager.dismissControl()}>{copy.closeControlRecord}</button>}</div>}
    </article> : <><form onSubmit={submit}>
      <label htmlFor="control-reason">{copy.controlReason}</label><input id="control-reason" value={reason} onChange={e => setReason(e.target.value)} maxLength={1024} required disabled={state.busy}/>
      {permissions.includes('control.emergency') && <label className="control-force"><input type="checkbox" checked={force} onChange={e => setForce(e.target.checked)} disabled={state.busy}/>{copy.emergencyControl}</label>}
      <div className="control-buttons"><button className="primary" value="acquireControl" disabled={!acquire || !reason.trim()}>{copy.acquireControl}</button>
        <button className="secondary" value="releaseControl" disabled={!release || !reason.trim()}>{copy.releaseControl}</button></div>
    </form>
    {control&&permissions.includes('control.read')&&<details><summary>{copy.controlTransfer}</summary>
      {owner&&permissions.includes('control.transfer')&&<form onSubmit={event=>{event.preventDefault();void manager.prepareTransfer('offerTransfer',reason,target,Number(ttl)*1000);}}>
        <label htmlFor="transfer-target">{copy.targetPersonId}</label><input id="transfer-target" value={target} onChange={e=>setTarget(e.target.value)} required maxLength={256}/>
        <label htmlFor="transfer-ttl">{copy.transferTtl}</label><input id="transfer-ttl" type="number" min={1} max={86400} value={ttl} onChange={e=>setTtl(e.target.value)} required/>
        <button disabled={!common||!reason.trim()||!target.trim()}>{copy.offerTransfer}</button>
      </form>}
      <form onSubmit={event=>{event.preventDefault();void manager.readTransfer(offerId);}}>
        <label htmlFor="transfer-id">{copy.transferId}</label><input id="transfer-id" value={offerId} onChange={e=>setOfferId(e.target.value)} required maxLength={256}/>
        <button disabled={state.busy||!offerId.trim()}>{copy.readTransfer}</button>
      </form>
      {reviewed&&<><OfferDetails offer={reviewed} copy={copy}/>{reviewed.state==='offered'&&<div className="control-buttons">
        {samePrincipal(reviewed.target_principal,state.session)&&permissions.includes('control.accept')&&
          <button disabled={!common||!reason.trim()} onClick={()=>void manager.prepareTransfer('acceptTransfer',reason)}>{copy.acceptTransfer}</button>}
        {samePrincipal(reviewed.from_principal,state.session)&&permissions.includes('control.transfer')&&
          <button disabled={state.busy||!permissions.includes('request.create')||!reason.trim()} onClick={()=>void manager.prepareTransfer('cancelTransfer',reason)}>{copy.cancelTransfer}</button>}
      </div>}</>}
    </details>}</>}
  </section>;
}
