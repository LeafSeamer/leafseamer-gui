import {prepareControlChange} from '@leafseamer/sdk';
import type {BrowserSessionClient, ControlChangeOperation, ControlTransferOperation, PreparedControlChange, Results} from '@leafseamer/sdk';
import type {Control, Notice, Session, Site, Snapshot} from './session.ts';

type Identity = PreparedControlChange['identity'];
type Receipt = Extract<Results['controller']['acquireControl'], {status: '202'}>['body'];
type Operation = Extract<Results['controller']['getControlOperation'], {status: '200'}>['body'];
export type TransferOffer = Extract<Results['controller']['getTransfer'], {status:'200'}>['body'];
type WriteOperation = ControlChangeOperation | ControlTransferOperation;
type Prepared = PreparedControlChange<WriteOperation>;
type Saved = Readonly<{format: 'leafseamer.gui.control-request/1'|'leafseamer.gui.control-request/2'; operation: WriteOperation; device_id: string; identity: Identity; transfer_id?:string}>;
export type ControlActionState = Readonly<{request: Saved; phase: 'prepared' | 'unknown' | 'accepted' | 'not_found';
  prepared: Prepared | null; receipt: Receipt | null; operation: Operation | null; offer?: TransferOffer}>;
export type RecoveryStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export function browserRecoveryStorage(): RecoveryStorage | null { try { return globalThis.sessionStorage ?? null; } catch { return null; } }
type Principal = Pick<Session, 'issuer_id' | 'issuer_epoch' | 'principal_id'>;
export const samePrincipal = (a: Principal | null, b: Principal | null) => !!a && !!b &&
  a.issuer_id === b.issuer_id && a.issuer_epoch === b.issuer_epoch && a.principal_id === b.principal_id;
const sameIdentity = (a: Identity, b: Identity) => a.request_digest === b.request_digest && samePrincipal(a.key, b.key) &&
  a.key.operation_id === b.key.operation_id && a.key.request_epoch === b.key.request_epoch && a.key.idempotency_key === b.key.idempotency_key &&
  a.key.target_scope.authority_service_id === b.key.target_scope.authority_service_id && a.key.target_scope.database_instance_id === b.key.target_scope.database_instance_id;

// 持久层只保存查原身份，没有请求正文、凭据或恢复发送队列。
export function createControlActions({site, client, storage, state, publish, action, token, accept, fail}: {
  site: Site; client: BrowserSessionClient; storage: RecoveryStorage | null; state: () => Snapshot;
  publish: (value: Partial<Snapshot>) => void; action: (run: (alive: () => void) => Promise<void>) => Promise<void>;
  token: (scopes: string[], alive: () => void) => Promise<void>; accept: (status: string, expected: string) => void; fail: (code: Notice) => never;
}) {
  const key = `leafseamer.control-request.v1:${site.service_id}:${site.database_instance_id}`;
  const sameScope = (scope: Control['scope']) => scope.authority_service_id === site.service_id && scope.database_instance_id === site.database_instance_id;
  const permissions={acquireControl:'control.acquire',releaseControl:'control.release',offerTransfer:'control.transfer',cancelTransfer:'control.transfer',acceptTransfer:'control.accept'};
  const scopes = (operation: WriteOperation, force = false) => ['control.read', 'request.create', permissions[operation], ...(force ? ['control.emergency'] : [])];
  function requirePermissions(required: string[]) { if (!state().session || required.some(p => !state().session!.permissions.includes(p))) fail('forbidden'); }
  function save(value: Saved) {
    try { if (!storage) throw new Error('storage'); storage.setItem(key, JSON.stringify(value)); if (storage.getItem(key) !== JSON.stringify(value)) throw new Error('storage'); }
    catch { fail('recovery_unavailable'); }
  }
  function reset(preserve = false) { if (!preserve) try { storage?.removeItem(key); } catch { /* 清凭据不能被偏好存储故障阻断。 */ } }
  function restore(session: Session) {
    try {
      const text = storage?.getItem(key); if (!text) return;
      if (text.length > 8192) throw new Error('shape');
      const saved = JSON.parse(text) as Saved, k = saved.identity?.key;
      const hasOfferId=saved.operation==='acceptTransfer'||saved.operation==='cancelTransfer';
      if (Object.keys(saved).sort().join(',') !== (hasOfferId?'device_id,format,identity,operation,transfer_id':'device_id,format,identity,operation') ||
          saved.format !== (hasOfferId?'leafseamer.gui.control-request/2':'leafseamer.gui.control-request/1') ||
          hasOfferId&&(typeof saved.transfer_id!=='string'||!/^[A-Za-z0-9._:/-]{1,256}$/.test(saved.transfer_id)) ||
          !Object.hasOwn(permissions,saved.operation) || typeof saved.device_id !== 'string' || !/^[A-Za-z0-9._:/-]{1,256}$/.test(saved.device_id) ||
          !k || k.operation_id !== saved.operation || !sameScope(k.target_scope) || Object.keys(k.target_scope).sort().join(',') !== 'authority_service_id,database_instance_id' || !samePrincipal(k, session) ||
          Object.keys(saved.identity).sort().join(',') !== 'key,request_digest' || Object.keys(k).sort().join(',') !== 'idempotency_key,issuer_epoch,issuer_id,operation_id,principal_id,request_epoch,target_scope' ||
          ![k.issuer_id,k.issuer_epoch,k.principal_id,k.request_epoch,k.idempotency_key].every(v => typeof v === 'string' && v.length > 0 && v.length <= 256) ||
          !/^sha256:[0-9a-f]{64}$/.test(saved.identity.request_digest)) throw new Error('shape');
      publish({controlAction: {request: saved, phase: 'unknown', prepared: null, receipt: null, operation: null}});
    } catch { reset(); }
  }
  function receipt(value: Receipt, saved: Saved) {
    const offerReceipt=saved.operation==='offerTransfer'||saved.operation==='cancelTransfer';
    if (value.result_kind !== (offerReceipt?'transfer_offer':'control_operation') || !sameIdentity(value.identity, saved.identity) ||
        saved.operation==='cancelTransfer'&&value.initial_result_ref.id!==saved.transfer_id) fail('incompatible');
    return value;
  }
  async function readCurrent(device: string, alive: () => void) {
    publish({selected: device, control: null});
    const result = await client.getControl(device); alive(); accept(result.status, '200');
    if (result.status !== '200') return;
    if (result.body.device_id !== device || !sameScope(result.body.scope)) fail('incompatible');
    publish({control: result.body}); return result.body;
  }
  async function readOffer(device:string, id:string, alive:()=>void) {
    const result=await client.getTransfer(device,id);alive();accept(result.status,'200');
    if(result.status!=='200')return fail('incompatible');
    if(result.body.device_id!==device||result.body.transfer_id!==id||!sameScope(result.body.scope))return fail('incompatible');
    return result.body;
  }
  async function writeContext(operation:WriteOperation,alive:()=>void){
    const response=await client.createRequestContext({audience:site.service_id!,operations:[operation],ttl_ms:60000,max_unique_requests:1});
    alive();accept(response.status,'201');
    if(response.status!=='201'||!samePrincipal(response.body.data,state().session))return fail('incompatible');
    return response.body.data;
  }
  function stage(prepared:Prepared,offer?:TransferOffer){
    const invitation=prepared.transfer_id?{format:'leafseamer.gui.control-request/2' as const,transfer_id:prepared.transfer_id}:{format:'leafseamer.gui.control-request/1' as const};
    publish({controlAction:{request:{...invitation,operation:prepared.operation,device_id:prepared.device_id,identity:prepared.identity},
      phase:'prepared',prepared,receipt:null,operation:null,offer}});
  }
  function submit(prepared:Prepared){
    switch(prepared.operation){
      case 'offerTransfer':return client.offerTransfer(prepared.device_id,prepared.body);
      case 'acceptTransfer':return client.acceptTransfer(prepared.device_id,prepared.transfer_id,prepared.body);
      case 'cancelTransfer':return client.cancelTransfer(prepared.device_id,prepared.transfer_id,prepared.body);
      case 'acquireControl':return client.acquireControl(prepared.device_id,prepared.body);
      case 'releaseControl':return client.releaseControl(prepared.device_id,prepared.body);
    }
  }
  return {
    reset, restore,
    api: {
      prepareControl(operation: ControlChangeOperation, reason: string, force = false) { return action(async alive => {
        if (state().controlAction || !state().selected || !reason.trim() || reason.length > 1024) fail('invalid_control');
        const required = scopes(operation, force); requirePermissions(required); await token(required, alive);
        const device = state().selected!, control = await readCurrent(device, alive); if (!control) return;
        if (control.pending_change || (operation === 'releaseControl' ? control.mode !== 'manual' || !samePrincipal(control.holder, state().session) :
            samePrincipal(control.holder, state().session) || control.mode === 'manual' && !force)) fail('stale');
        const context=await writeContext(operation,alive);
        const body = {context_id: context.context_id, idempotency_key: crypto.randomUUID(), expected_control: {epoch: control.control_epoch, version: control.effective_version}, reason};
        const common = {device_id: device, scope: control.scope, context};
        const prepared = await prepareControlChange(operation === 'acquireControl' ? {...common, operation, body: {...body, force}} : {...common, operation, body}); alive();
        stage(prepared);
      }); },
      readTransfer(id:string){return action(async alive=>{
        const device=state().selected;publish({controlOffer:null});
        if(!device||state().controlAction||!id.trim())return fail('invalid_control');
        requirePermissions(['control.read']);await token(['control.read'],alive);
        const offer=await readOffer(device,id,alive);publish({controlOffer:offer});
      });},
      prepareTransfer(operation:ControlTransferOperation,reason:string,targetId='',ttlMs=0){return action(async alive=>{
        const {session,selected:device,controlOffer:reviewed}=state();
        if(!session||!device||state().controlAction||!reason.trim()||reason.length>1024)return fail('invalid_control');
        const required=scopes(operation);requirePermissions(required);await token(required,alive);
        const control=await readCurrent(device,alive);if(!control)return;
        const expected_control={epoch:control.control_epoch,version:control.effective_version};
        let offer:TransferOffer|undefined;
        if(operation==='offerTransfer'){
          if(!/^[A-Za-z0-9._:/-]{1,256}$/.test(targetId)||targetId===session.principal_id||!Number.isInteger(ttlMs)||ttlMs<1||ttlMs>86400000)return fail('invalid_control');
          if(!samePrincipal(control.holder,session)||control.mode!=='manual'||control.pending_change)return fail('stale');
        }else{
          if(!reviewed||reviewed.device_id!==device)return fail('stale');
          publish({controlOffer:null});offer=await readOffer(device,reviewed.transfer_id,alive);publish({controlOffer:offer});
          if(offer.state!=='offered'||offer.revision!==reviewed.revision||offer.offer_digest!==reviewed.offer_digest)return fail('stale');
          if(operation==='cancelTransfer'?!samePrincipal(offer.from_principal,session):
            !samePrincipal(offer.target_principal,session)||!samePrincipal(offer.from_principal,control.holder)||control.mode!=='manual'||control.pending_change||
            offer.expected_control.epoch!==expected_control.epoch||offer.expected_control.version!==expected_control.version)return fail('stale');
        }
        const context=await writeContext(operation,alive),common={device_id:device,scope:control.scope,context};
        const body={context_id:context.context_id,idempotency_key:crypto.randomUUID(),reason};
        const prepared=operation==='offerTransfer'?await prepareControlChange({...common,operation,body:{...body,expected_control,offer_ttl_ms:ttlMs,
          target_principal:{issuer_id:session.issuer_id,issuer_epoch:session.issuer_epoch,principal_id:targetId}}}):
          operation==='acceptTransfer'?await prepareControlChange({...common,operation,transfer_id:offer!.transfer_id,body:{...body,expected_control}}):
          await prepareControlChange({...common,operation,transfer_id:offer!.transfer_id,body:{...body,expected_offer:{id:offer!.transfer_id,revision:offer!.revision,digest:offer!.offer_digest}}});
        alive();stage(prepared,offer);
      });},
      confirmControl() { return action(async alive => {
        const pending = state().controlAction, prepared = pending?.prepared;
        if (!pending || pending.phase !== 'prepared' || !prepared || prepared.device_id!==state().selected || !samePrincipal(pending.request.identity.key, state().session)) return fail('stale');
        const required = scopes(prepared.operation, prepared.operation === 'acquireControl' && prepared.body.force === true); requirePermissions(required);
        // 请求上下文绑定准备时的原令牌；确认不能换令牌或重新签发上下文。
        save(pending.request);
        // 先封存查原身份并销毁本页发送资格；并发点击、异常或重载都不能重发。
        // 变更控制权会退役当前设备的旧出口。即使响应丢失，也不能沿用其目录或开闸资格。
        const changesOwner=['acquireControl','releaseControl','acceptTransfer'].includes(prepared.operation);
        publish({controlOffer:null,controlAction: {...pending, phase: 'unknown', prepared: null,offer:undefined},
          ...(changesOwner&&{capabilities:null,capabilitiesReadAt:null,obsCatalog:null,obsPreparation:null})});
        const response = await submit(prepared); alive();
        if (response.status !== '202' && response.status !== '200') { accept(response.status, '202'); return; }
        publish({controlAction: {...pending, phase: 'accepted', prepared: null, receipt: receipt(response.body, pending.request), operation: null,offer:undefined}});
      }); },
      lookupControl() { return action(async alive => {
        const pending = state().controlAction;
        if (!pending || pending.phase === 'prepared' || !samePrincipal(pending.request.identity.key, state().session)) return fail('stale');
        requirePermissions(['control.read']); await token(['control.read'], alive);
        let found = pending.receipt;
        publish({controlAction: {...pending, operation: null,offer:undefined},controlOffer:null});
        if (!found) {
          const response = await client.lookupControlRequest(pending.request.identity); alive(); accept(response.status, '200'); if (response.status !== '200') return;
          if (response.body.status === 'not_found') { if (response.body.receipt !== null) fail('incompatible'); publish({controlAction: {...pending, phase: 'not_found', operation: null, offer: undefined}}); return; }
          if (!response.body.receipt) return fail('incompatible'); found = receipt(response.body.receipt, pending.request);
        }
        publish({controlAction: {...pending, phase: 'accepted', receipt: found, operation: null,offer:undefined}});
        if(found.result_kind==='transfer_offer'){
          const offer=await readOffer(pending.request.device_id,found.initial_result_ref.id,alive);
          if(!samePrincipal(offer.from_principal,pending.request.identity.key)||BigInt(offer.revision)<BigInt(found.initial_result_ref.revision)||
            offer.revision===found.initial_result_ref.revision&&offer.offer_digest!==found.initial_result_ref.digest||
            pending.request.operation==='cancelTransfer'&&offer.state!=='cancelled')return fail('incompatible');
          publish({controlAction:{...pending,phase:'accepted',receipt:found,operation:null,offer},controlOffer:offer});return;
        }
        const response = await client.getControlOperation(found.initial_result_ref.id); alive(); accept(response.status, '200'); if (response.status !== '200') return;
        const operation = response.body;
        if (operation.operation_id !== found.initial_result_ref.id || operation.device_id !== pending.request.device_id || !sameScope(operation.scope) ||
            !sameIdentity(operation.identity, pending.request.identity) || !samePrincipal(operation.requester, pending.request.identity.key) ||
            operation.kind !== (pending.request.operation === 'acquireControl' ? 'acquire' : pending.request.operation==='acceptTransfer'?'transfer':'release') || BigInt(operation.revision) < BigInt(found.initial_result_ref.revision) ||
            operation.revision === found.initial_result_ref.revision && operation.operation_digest !== found.initial_result_ref.digest) fail('incompatible');
        if(pending.request.operation==='acceptTransfer'){
          const offer=await readOffer(pending.request.device_id,pending.request.transfer_id!,alive);
          if(offer.state!=='accepted'||offer.accepted_operation_id!==operation.operation_id||
              !samePrincipal(offer.target_principal,pending.request.identity.key)||!samePrincipal(operation.target.holder,offer.target_principal))return fail('incompatible');
        }
        publish({controlAction: {...pending, phase: 'accepted', receipt: found, operation,offer:undefined}});
        await readCurrent(pending.request.device_id, alive);
      }); },
      dismissControl() { if (state().busy) return; const pending = state().controlAction;
        if (!pending || pending.phase === 'prepared' || pending.receipt?.result_kind==='transfer_offer'&&pending.offer?.transfer_id===pending.receipt.initial_result_ref.id || ['effective', 'rejected'].includes(pending.operation?.state ?? '')) { reset(); publish({controlAction: null}); }
      },
    },
  };
}
