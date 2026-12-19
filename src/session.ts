import {createBrowserSessionClient, contractSelection, SessionClientError} from '@leafseamer/sdk';
import type {BrowserSessionClient, Results} from '@leafseamer/sdk';
import {browserRecoveryStorage, createControlActions} from './control-actions.ts';
import type {ControlActionState, TransferOffer, RecoveryStorage} from './control-actions.ts';
import {createBindingActions} from './binding-actions.ts';
import type {BindingCandidate,BindingApproval,BindingPreparation,BindingRecovery} from './binding-actions.ts';
import {createDraftActions} from './draft-actions.ts';
import type {ActivationSlot, RunView, PendingResume, ResumeReservation, SettlementRequest, SettlementReceipt} from './draft-actions.ts';
import type {DraftConflict,DraftRecord,DraftRecovery,PublishedVersion,PublicationPreparation,PublicationRejection,PublicationHistory,PublicationProof} from './draft-actions.ts';
import {createObsActions} from './obs-actions.ts';
import type {ObsCommand,SceneCatalog} from './obs-actions.ts';
import {createStatusSubscription, emptyStatusProjection} from './status-subscription.ts';
import type {StatusProjection} from './status-subscription.ts';

export type Session = Extract<Results['controller']['login'], {status: '201'}>['body']['data'];
export type Device = Extract<Results['controller']['listDevices'], {status: '200'}>['body']['data']['items'][number];
export type Capabilities = Extract<Results['controller']['getCapabilities'], {status:'200'}>['body']['data'];
export type Control = Extract<Results['controller']['getControl'], {status: '200'}>['body'];
export type Command = Extract<Results['controller']['getCommand'], {status: '200'}>['body']['record'];
export type EvidencePage = Extract<Results['controller']['getCommandEvidence'], {status: '200'}>['body'];
import type {Site} from './site.ts';
export {validateSite} from './site.ts';
export type {Site} from './site.ts';
export type Notice = 'recovery_review_stale' | 'binding_pending' | 'binding_not_found' | 'invalid_binding' | 'recovery_cleanup' | 'invalid_draft' | 'draft_pending' | 'draft_not_found' | 'unauthorized' | 'forbidden' | 'unavailable' | 'incompatible' | 'network' | 'stale' | 'capacity' | 'not_found' | 'expired_view' | 'invalid_command' | 'invalid_revision' | 'invalid_definition_id' | 'invalid_run' | 'invalid_execution_step' | 'invalid_control' | 'recovery_unavailable' | 'logout_pending' | 'logout_unconfirmed' | 'subscription_unconfirmed' | 'local_cleared';
export type Snapshot = Readonly<{busy: boolean; session: Session | null; loginLabel: string; devices: readonly Device[]; selected: string | null;
  obsCatalog:SceneCatalog|null;obsPreparation:Readonly<{deadline:number;controlDigest:string}>|null;obsCommand:ObsCommand|null;statusProjection:StatusProjection;
  bindingCandidate:BindingCandidate|null;bindingApproval:BindingApproval|null;bindingPreparation:BindingPreparation|null;bindingRecovery:BindingRecovery|null;bindingHistorical:boolean;capabilities:Capabilities|null;capabilitiesReadAt:string|null;draft:DraftRecord|null;draftRecovery:DraftRecovery|null;draftConflict:DraftConflict|null;draftHistorical:boolean;publicationPreparation:PublicationPreparation|null;publicationRejection:PublicationRejection|null;publishedVersion:PublishedVersion|null;publicationHistory:PublicationHistory|null;publicationProof:PublicationProof|null;activationSlot:ActivationSlot|null;runView:RunView|null;pendingSettlement:SettlementRequest|null;settlementReceipt:SettlementReceipt|null;settlementMissing:boolean;pendingResume:PendingResume|null;reservation:ResumeReservation|null;resumeNotFound:boolean;control: Control | null; controlAction: ControlActionState | null; controlOffer: TransferOffer | null; command: Command | null; historicalCommandRevision: string | null; evidence: EvidencePage | null; catalogRevision: string | null; lastRead: string | null; notice: Notice | null}>;
const empty = (): Snapshot => Object.freeze({busy: false, session: null, loginLabel: '', devices: Object.freeze([]), selected: null,
  obsPreparation:null,obsCatalog:null,obsCommand:null,statusProjection:emptyStatusProjection,
  bindingCandidate:null,bindingApproval:null,bindingPreparation:null,bindingRecovery:null,bindingHistorical:false,capabilities:null,capabilitiesReadAt:null,draft:null,draftRecovery:null,draftConflict:null,draftHistorical:false,publicationPreparation:null,publicationRejection:null,publishedVersion:null,publicationHistory:null,publicationProof:null,activationSlot:null,runView:null,pendingSettlement:null,settlementReceipt:null,settlementMissing:false,pendingResume:null,reservation:null,resumeNotFound:false,control: null, controlAction: null, controlOffer:null, command: null, historicalCommandRevision: null, evidence: null, catalogRevision: null, lastRead: null, notice: null});
class Rejected extends Error { code: Notice; constructor(code: Notice) { super(code); this.code = code; } }
function accept(status: string, expected: string): void {
  if (status === expected) return;
  throw new Rejected(status === '401' ? 'unauthorized' : status === '403' ? 'forbidden' : status === '404' ? 'not_found' : status === '410' ? 'expired_view' : status === '409' ? 'stale' : status === '429' ? 'capacity' :
    ['400','406','415','422'].includes(status) ? 'incompatible' : 'unavailable');
}
// 生命周期独立于React；组件重挂载不发请求，所有操作只由显式用户事件调用。
export function createSessionManager(site: Site, client: BrowserSessionClient = createBrowserSessionClient({baseUrl: globalThis.location.origin,maxResponseBytes:8388608}), recoveryStorage: RecoveryStorage | null = browserRecoveryStorage()) {
  if (!site.service_id || !site.database_instance_id) throw new Error('site_configuration');
  const audience = site.service_id, database = site.database_instance_id;
  let current = empty(), generation = 0, tokenScopes: readonly string[] = [], tokenExpires = 0;
  const listeners = new Set<() => void>();
  const evidenceCursors = new Set<string>(), evidenceIds = new Set<string>();
  const resetEvidence = () => { evidenceCursors.clear(); evidenceIds.clear(); };
  const sameScope = (scope: Command['scope']) => scope.authority_service_id === audience && scope.database_instance_id === database;
  const sameRef = (a: Command['state_ref'], b: Command['state_ref']) => a.id === b.id && a.revision === b.revision && a.digest === b.digest;
  const publish = (patch: Partial<Snapshot>) => {
    if ('command' in patch && !('historicalCommandRevision' in patch)) patch = {...patch,historicalCommandRevision:null};
    if ('runView' in patch && !('activationSlot' in patch)) patch = {...patch,activationSlot:null};
    if (Object.hasOwn(patch, 'selected') && patch.selected !== current.selected) {
      patch = {...patch, controlOffer: null};
      if (current.controlAction?.phase === 'prepared') patch = {...patch, controlAction: null};
    }
    if (Object.hasOwn(patch,'draft')) {
      const previous=current.draft, next=patch.draft;
      if (previous?.definition_id!==next?.definition_id) patch={bindingCandidate:null,bindingPreparation:null,draftConflict:null,...patch};
      if (previous?.definition_id!==next?.definition_id||previous?.revision!==next?.revision||previous?.content_digest!==next?.content_digest)
        patch={...patch,publicationRejection:null};
    }
    current=Object.freeze({...current,...patch});
    for (const fn of listeners) fn();
  };
  const clearLocal = (notice: Notice | null = 'local_cleared', preserveRecovery = false) => { generation++; tokenScopes = []; tokenExpires = 0; resetEvidence(); controlActions.reset(preserveRecovery); obsActions.reset(preserveRecovery||current.obsCommand!==null); statusSubscription.reset(); client.clearLocalState(); current = empty(); publish({notice}); };
  async function action(run: (alive: () => void) => Promise<void>) {
    if (current.busy) return;
    const version = generation, alive = () => { if (version !== generation) throw new Error('session_generation'); };
    publish({busy: true, notice: null});
    try { await run(alive); }
    catch (error) {
      if (version !== generation) return;
      if (error instanceof Rejected && error.code !== 'unauthorized') publish({notice: error.code});
      else clearLocal(error instanceof Rejected || error instanceof SessionClientError && error.code === 'session_credentials_missing' ? 'unauthorized' : 'network', true);
    } finally { if (version === generation) publish({busy: false}); }
  }
  async function token(scopes: string[], alive: () => void) {
    if (performance.now() < tokenExpires && scopes.every(scope => tokenScopes.includes(scope))) return;
    // 其它显式操作换令牌时撤销未提交草稿；已发送的查原身份仍保留。
    if (current.controlAction?.phase === 'prepared') publish({controlAction: null});
    tokenScopes = []; tokenExpires = 0; const started = performance.now();
    const response = await client.issueToken({audience, requested_scopes: scopes}); alive(); accept(response.status, '201');
    if (response.status === '201' && Number.isSafeInteger(response.body?.data.expires_in) && response.body.data.expires_in > 0) {
      tokenScopes = [...scopes]; tokenExpires = started + response.body.data.expires_in * 1000;
    }
  }
  async function statusHttp<T extends {status:string}>(signal:AbortSignal, request:()=>Promise<T>) {
    const version = generation, after = performance.now()+4000;
    const alive = () => {
      signal.throwIfAborted();
      if (version !== generation || !current.session) throw new Error('session_generation');
    };
    while (current.busy && performance.now() < after) {
      alive();
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    alive();
    if (current.busy) throw new Error('status_session_busy');
    publish({busy:true});
    try {
      await token(['status.read','request.create'],alive);
      const result = await request();
      if (version !== generation || !current.session) throw new Error('session_generation');
      if (result.status === '401') clearLocal('unauthorized',true);
      return result;
    } catch (error) {
      if (version === generation && error !== signal.reason) {
        if (error instanceof Rejected) {
          if (error.code === 'unauthorized') clearLocal('unauthorized',true);
        } else clearLocal('subscription_unconfirmed',true);
      }
      throw error;
    } finally { if (version === generation) publish({busy:false}); }
  }
  async function readControl(id: string, alive: () => void) {
    publish({selected: id, control: null}); await token(['control.read'], alive);
    const response = await client.getControl(id); alive(); accept(response.status, '200');
    if (response.status !== '200') return;
    if (response.body.device_id !== id || response.body.scope.authority_service_id !== audience || response.body.scope.database_instance_id !== database) throw new Rejected('incompatible');
    publish({control: response.body});
  }
  async function readDevices(alive: () => void) {
    const selected = current.selected;
    publish({devices: Object.freeze([]), selected: null, control: null, capabilities:null,capabilitiesReadAt:null,obsPreparation:null,obsCatalog:null,lastRead: null, catalogRevision: null});
    await token(['device.read'], alive);
    const all: Device[] = [], seen = new Set<string>(), cursors = new Set<string>();
    let cursor: string | undefined, revision: string | null = null;
    for (let page = 0; page < 64; page++) {
      const response = await client.listDevices(cursor); alive(); accept(response.status, '200');
      if (response.status !== '200') return;
      const value = response.body.data;
      if (revision !== null && revision !== value.catalog_revision) throw new Rejected('stale'); revision = value.catalog_revision;
      for (const device of value.items) { if (seen.has(device.device_id) || all.length >= 4096) throw new Rejected('stale'); seen.add(device.device_id); all.push(device); }
      if (value.next_cursor === null) {
        const id = all.find(d => d.device_id === selected)?.device_id ?? all[0]?.device_id ?? null;
        publish({devices: Object.freeze(all), catalogRevision: revision, selected: id, lastRead: new Date().toISOString()});
        if (id && current.session?.permissions.includes('control.read')) await readControl(id, alive);
        return;
      }
      if (cursors.has(value.next_cursor)) throw new Rejected('stale'); cursors.add(value.next_cursor); cursor = value.next_cursor;
    }
    throw new Rejected('stale');
  }
  const controlActions = createControlActions({site, client, storage: recoveryStorage, state: () => current, publish, action, token, accept,
    fail(code): never { throw new Rejected(code); }});
  const draftActions=createDraftActions({site,client,storage:recoveryStorage,state:()=>current,publish,action,accept,fail(code):never{throw new Rejected(code);}});
  const bindingActions=createBindingActions({site,client,storage:recoveryStorage,state:()=>current,publish,action,accept,fail(code):never{throw new Rejected(code);}});
  const obsActions=createObsActions({site,client,storage:recoveryStorage,state:()=>current,publish,action,token,accept,clearEvidence:resetEvidence,
    fail(code):never{throw new Rejected(code);}});
  const statusSubscription=createStatusSubscription({site,client,session:()=>current.session,http:statusHttp,
    publish:statusProjection=>publish({statusProjection})});
  function readCommand(id: string, revision: string | null, expectedDevice?: string) {
    return action(async alive => {
      resetEvidence();
      publish({command: null, evidence: null});
      if (!/^[A-Za-z0-9._:/-]{1,256}$/.test(id)) throw new Rejected('invalid_command');
      if (revision !== null && !/^[1-9][0-9]{0,19}$(?![\s\S])/.test(revision)) throw new Rejected('invalid_revision');
      if (!current.session?.permissions.includes('command.read')) throw new Rejected('forbidden');
      await token(['command.read'], alive);
      const response = revision === null ? await client.getCommand(id) : await client.getCommandRevision(id, revision);
      alive(); accept(response.status, '200');
      if (response.status !== '200') return;
      const {record, view} = response.body;
      if (record.command_id !== id || !sameScope(record.scope) || record.state.command_id !== id || !sameScope(record.state.scope))
        throw new Rejected('incompatible');
      if (revision !== null && (view !== 'historical' || record.revision !== revision)) throw new Rejected('incompatible');
      if (expectedDevice !== undefined && record.target.device_id !== expectedDevice) throw new Rejected('incompatible');
      publish({command: record, historicalCommandRevision: revision});
    });
  }
  return Object.freeze({
    ...bindingActions.api,
    ...draftActions.api,
    ...controlActions.api,
    ...obsActions.api,
    getSnapshot: () => current,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    clearLocal,
    startStatusProjection:statusSubscription.start,
    resumeStatusProjection:statusSubscription.resume,
    stopStatusProjection:statusSubscription.stop,
    leavePage: () => clearLocal('local_cleared', true),
    login(login: string, password: string) { return action(async alive => {
      statusSubscription.reset();
      tokenScopes = []; tokenExpires = 0;
      publish({...empty(), busy: true});
      const response = await client.login({login, password}); alive(); accept(response.status, '201');
      if (response.status !== '201') return;
      publish({session: response.body.data, loginLabel: login});
      controlActions.restore(response.body.data);draftActions.restore(response.body.data);bindingActions.restore(response.body.data);
      obsActions.restore(response.body.data);
      if (response.body.data.permissions.includes('device.read')) await readDevices(alive);
      else if(!site.seamer)publish({notice: 'forbidden'});
    }); },
    refreshDevices: () => action(readDevices),
    readCapabilities() { return action(async alive=>{
      publish({capabilities:null,capabilitiesReadAt:null});
      const id=current.selected,device=current.devices.find(value=>value.device_id===id);
      if(!id||!device)throw new Rejected('stale');
      if(!current.session?.permissions.includes('device.read'))throw new Rejected('forbidden');
      await token(['device.read'],alive);
      const response=await client.getCapabilities(id);alive();accept(response.status,'200');
      if(response.status!=='200')return;
      const catalog=response.body.data;
      if(response.body.service_id!==audience||catalog.devices.length!==1||catalog.devices[0].device_id!==id||catalog.devices[0].device_kind!==device.device_kind)throw new Rejected('incompatible');
      publish({capabilities:catalog,capabilitiesReadAt:new Date().toISOString()});
    }); },
    readCommand(id: string, expectedDevice?: string) { return readCommand(id, null, expectedDevice); },
    readCommandRevision(id: string, revision: string) { return readCommand(id, revision); },
    readEvidence(next = false) { return action(async alive => {
      const command = current.command, previous = current.evidence;
      publish({evidence: null});
      if (!command || next && (!previous || previous.next_cursor === null)) throw new Rejected('stale');
      if (!current.session?.permissions.includes('command.evidence.read')) throw new Rejected('forbidden');
      if (!next) resetEvidence();
      const cursor = next ? previous!.next_cursor! : undefined;
      if (cursor && (evidenceCursors.has(cursor) || evidenceCursors.size >= 64)) throw new Rejected('stale');
      await token(['command.evidence.read'], alive);
      const response = await client.getCommandEvidence(command.command_id, {state_revision: command.state.revision, limit: 32, ...(cursor ? {cursor} : {})});
      alive(); accept(response.status, '200'); if (response.status !== '200') return;
      const page = response.body, index = command.evidence_index;
      const offset = next ? BigInt(previous!.offset) + BigInt(previous!.items.length) : 0n;
      if (!sameScope(page.scope) || page.command_id !== command.command_id || !sameRef(page.snapshot_ref, index.snapshot_ref) ||
          !sameRef(page.state_ref, index.state_ref) || page.total !== index.total || BigInt(page.offset) !== offset ||
          offset + BigInt(page.items.length) > BigInt(page.total) ||
          (page.next_cursor === null) !== (offset + BigInt(page.items.length) === BigInt(page.total)) ||
          page.next_cursor !== null && (!page.items.length || page.next_cursor === cursor || evidenceCursors.has(page.next_cursor))) throw new Rejected('stale');
      const ids = new Set<string>();
      for (const item of page.items) {
        const key = JSON.stringify([item.kind, item.source_ref.id, item.source_ref.revision]);
        if (!sameScope(item.scope) || item.command_id !== command.command_id || ids.has(key) || evidenceIds.has(key)) throw new Rejected('incompatible');
        ids.add(key);
      }
      if (cursor) evidenceCursors.add(cursor);
      for (const key of ids) evidenceIds.add(key);
      publish({evidence: page});
    }); },
    selectDevice(id: string) { return action(async alive => { if (!current.devices.some(d => d.device_id === id)) throw new Rejected('stale'); publish({selected:id,control:null,capabilities:null,capabilitiesReadAt:null,obsPreparation:null,obsCatalog:null}); if(current.session?.permissions.includes('control.read'))await readControl(id, alive); }); },
    refreshSession() { return action(async alive => {
      statusSubscription.suspend();
      tokenScopes = []; tokenExpires = 0;
      const response = await client.refresh(crypto.randomUUID()); alive(); accept(response.status, '200');
      if (response.status === '200') { resetEvidence(); publish({bindingCandidate:null,bindingApproval:null,bindingPreparation:null,bindingRecovery:null,bindingHistorical:false,capabilities:null,capabilitiesReadAt:null,obsPreparation:null,obsCatalog:null,obsCommand:null,draft:null,draftHistorical:false,publicationPreparation:null,publicationRejection:null,publishedVersion:null,publicationHistory:null,publicationProof:null,activationSlot:null,runView:null,session: response.body.data, devices: Object.freeze([]), selected: null, control: null, controlAction: null, controlOffer:null, command: null, evidence: null, catalogRevision: null, lastRead: null}); statusSubscription.refreshed(response.body.data); controlActions.restore(response.body.data);draftActions.restore(response.body.data);bindingActions.restore(response.body.data);obsActions.restore(response.body.data); }
    }); },
    logout() { return action(async alive => {
      let notice: Notice = 'logout_unconfirmed';
      try { const response = await client.logout(); alive(); if (response.status === '202') notice = 'logout_pending'; }
      finally { if (current.session) clearLocal(notice); }
    }); },
  });
}
export type SessionManager = ReturnType<typeof createSessionManager>;
