import {contractSelection,prepareDraftChange} from '@leafseamer/sdk';
import type {BrowserSessionClient,DraftChangeOperation,Inputs,Results} from '@leafseamer/sdk';
import {validateAutomationModel,digestAutomationValue} from '@leafseamer/sdk/automation-program';
import type {Notice,Session,Site,Snapshot} from './session.ts';
import type {RecoveryStorage} from './control-actions.ts';
import {createDirectedToken} from './directed-token.ts';
export type DraftRecord=Extract<Results['seamer']['getDraft'],{status:'200'}>['body'];
type UpdateOperation='updateDraft'|'updateDefinitionMetadata';
export type DraftConflict=Readonly<{operation:UpdateOperation;base:DraftRecord;current:DraftRecord|null}>;
type RunRecord=Extract<Results['seamer']['getRun'],{status:'200'}>['body'];
export type ActivationSlot=Extract<Results['seamer']['getActivationSlot'],{status:'200'}>['body'];
export type SettlementReceipt=Extract<Results['seamer']['settleRecoveryExecution'],{status:'200'}>['body'];
type SettlementReview=Extract<Results['seamer']['reviewRecoverySettlement'],{status:'200'}>['body'];
export type SettlementRequest=Readonly<{run_id:string;execution_id:string;expected_revision:string;context_id:string;idempotency_key:string}>;
type RecoveryReview=Extract<Results['seamer']['getRecoveryReview'],{status:'200'}>['body'];
export type ResumeReservation=Extract<Results['seamer']['resumeRun'],{status:'202'}>['body'];
export type PendingResume=Readonly<{run_id:string;execution_id:string;expected_revision:string;context_id:string;idempotency_key:string;request_digest:string}>;
type ExecutionStep=Extract<Results['seamer']['getExecutionStep'],{status:'200'}>['body'];
export type RunView=Readonly<{record:RunRecord;readAt:string;source:'query'|'creation';settlement?:{plan:SettlementReview;request:SettlementRequest};stepResult?:ExecutionStep;recoveryReview?:RecoveryReview;canConfirmRecovery?:boolean;verifiedProgramDigest?:string;
 verifiedSteps?:ReturnType<typeof publishedStepGroups>}>;
type Content=Inputs['seamer']['createDefinition']['body']['content'];
type Metadata=Inputs['seamer']['createDefinition']['body']['metadata'];
export type PublishedVersion=Extract<Results['seamer']['publishDefinition'],{status:'201'}>['body'];
export type RunSource=Readonly<Pick<PublishedVersion,'definition_id'|'definition_version'|'artifact_ref'>>;
export type PublicationPreparation=Readonly<{definition_id:string;revision:string;content_digest:string;selection_digest:string}>;
export type PublicationRejection=Extract<Results['seamer']['publishDefinition'],{status:'422'}>['body'] & PublicationPreparation;
export type PublicationHistory=Readonly<{definition_id:string;definition_version:string;artifact:Extract<Results['seamer']['getPublishedArtifact'],{status:'200'}>['body'];program:Extract<Results['seamer']['getCompiledProgram'],{status:'200'}>['body'];read_at:string}>;
export type PublicationProof=Readonly<{ref:PublicationHistory['artifact']['proof_refs'][number];value:Extract<Results['seamer']['getIndependenceProof'],{status:'200'}>['body']}>;
export function publishedStepGroups(program:PublicationHistory['program']['program']){
 type Step=Extract<typeof program,{kind:'rule'}>['groups'][number]['steps'][number];
 const describe=(steps:readonly Step[])=>steps.map(step=>step.kind==='action'?
  {id:step.step_id,kind:step.kind,binding:step.action_binding_id}:{id:step.step_id,kind:step.kind,delayMs:step.delay_ms});
 if(program.kind==='rule')return program.groups.map((group,index)=>({kind:'group' as const,index,mode:group.mode,steps:describe(group.steps)}));
 return program.transitions.flatMap(transition=>(['exit','transition','enter'] as const)
  .filter(phase=>transition[phase].length>0).map(phase=>({kind:'phase' as const,transitionId:transition.transition_id,
   from:transition.from_state,to:transition.to_state,phase,mode:'sequence' as const,steps:describe(transition[phase])})));
}
export type DraftRecovery=Readonly<{format:'leafseamer.gui.draft-request/1'|'leafseamer.gui.draft-request/2'|'leafseamer.gui.draft-request/3';publication?:PublicationPreparation;run?:RunSource;scope:DraftRecord['scope'];actor:Pick<Session,'issuer_id'|'issuer_epoch'|'principal_id'>;
 request_epoch:string;definition_id:string|null;lookup:Inputs['seamer']['lookupAutomationRequest']['body'];request_digest:string}>;
const id=(v:unknown)=>typeof v==='string'&&v.length>0&&v.length<=256&&/^[A-Za-z0-9._:/-]+$/.test(v);
const exact=(v:object,keys:string)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys;
const revision=(value:string)=>/^[1-9][0-9]{0,19}$/.test(value);
const sameArtifact=(a:RunSource['artifact_ref'],b:RunSource['artifact_ref'])=>
 a.kind===b.kind&&a.object_id===b.object_id&&a.revision===b.revision&&a.digest===b.digest&&
 a.scope.authority_service_id===b.scope.authority_service_id&&a.scope.database_instance_id===b.scope.database_instance_id;
export function runSource(state:Snapshot,site:Site):RunSource|null{
 const history=state.publicationHistory,target=site.seamer;
 if(history&&target)return {definition_id:history.definition_id,definition_version:history.definition_version,
  artifact_ref:{kind:'artifact',scope:{authority_service_id:target.service_id,database_instance_id:target.database_instance_id},
   object_id:history.artifact.artifact_id,revision:'1',digest:history.artifact.manifest_digest}};
 const published=state.publishedVersion;
 return published?{definition_id:published.definition_id,definition_version:published.definition_version,artifact_ref:published.artifact_ref}:null;
}
export function createDraftActions({site,client,storage,state,publish,action,accept,fail}:{site:Site;client:BrowserSessionClient;storage:RecoveryStorage|null;state:()=>Snapshot;
 publish:(patch:Partial<Snapshot>)=>void;action:(run:(alive:()=>void)=>Promise<void>)=>Promise<void>;accept:(status:string,expected:string)=>void;fail:(code:Notice)=>never}){
 const target=site.seamer,remote=target?client.createDraftClient({baseUrl:target.base_url,audience:target.service_id}):null;
 let corrupt=false;
 const scope=target?{authority_service_id:target.service_id,database_instance_id:target.database_instance_id}:null;
 const sameScope=(value:DraftRecord['scope'])=>!!scope&&value.authority_service_id===scope.authority_service_id&&value.database_instance_id===scope.database_instance_id;
 const actor=(s:Session)=>({issuer_id:s.issuer_id,issuer_epoch:s.issuer_epoch,principal_id:s.principal_id});
 const sameActor=(a:DraftRecovery['actor'],s:Session)=>a.issuer_id===s.issuer_id&&a.issuer_epoch===s.issuer_epoch&&a.principal_id===s.principal_id;
 const key=(s:Session)=>'leafseamer.draft-request.v1:'+JSON.stringify([scope?.authority_service_id,scope?.database_instance_id,s.issuer_id,s.issuer_epoch,s.principal_id]);
 const ready=()=>{if(!target||!remote||!state().session)return fail('unavailable');return remote;};
 const directedToken=createDirectedToken({ready,session:()=>state().session,accept});
 const resumeKey=(session:Session)=>'leafseamer.resume.v1:'+key(session);
 let resumeCorrupt=false;
 function persistResume(value:PendingResume|null){
  const slot=resumeKey(state().session!);
  try{
   if(!storage)throw new Error('storage');
   const raw=value?JSON.stringify(value):null;
   if(raw===null)storage.removeItem(slot);else storage.setItem(slot,raw);
   if(storage.getItem(slot)!==raw)throw new Error('storage');
  }catch{return fail(value?'recovery_unavailable':'recovery_cleanup');}
  publish({pendingResume:value,resumeNotFound:false});
 }
 function restoreResume(session:Session){
  resumeCorrupt=false;publish({pendingResume:null,reservation:null,resumeNotFound:false});
  try{
   const raw=storage?.getItem(resumeKey(session));if(!raw)return;
   if(raw.length>4096)throw new Error('size');
   const v=JSON.parse(raw) as PendingResume;
   if(!exact(v,'context_id,execution_id,expected_revision,idempotency_key,request_digest,run_id')||
    ![v.context_id,v.execution_id,v.idempotency_key,v.run_id].every(id)||!revision(v.expected_revision)||
    !/^sha256:[0-9a-f]{64}$/.test(v.request_digest))throw new Error('shape');
   publish({pendingResume:v});
  }catch{resumeCorrupt=true;publish({notice:'recovery_unavailable'});}
 }
 function adoptReservation(v:ResumeReservation,pending:PendingResume){
  if(v.state!=='reserved'||v.run_id!==pending.run_id||v.prior_execution_id!==pending.execution_id||
   v.context_id!==pending.context_id||v.request_digest!==pending.request_digest||v.new_execution_id===v.prior_execution_id||
   BigInt(v.committed_run_revision)!==BigInt(pending.expected_revision)+1n)return fail('incompatible');
  persistResume(null);publish({reservation:v,runView:null,activationSlot:null});
 }
 const settlementKey=(session:Session)=>'leafseamer.settlement.v1:'+key(session);
 function rememberSettlement(value:SettlementRequest|null){
  const slot=settlementKey(state().session!),raw=value===null?null:JSON.stringify(value);
  try{
   if(!storage)throw Error('storage');
   if(raw===null)storage.removeItem(slot);else storage.setItem(slot,raw);
   if(storage.getItem(slot)!==raw)throw Error('storage');
  }catch{return fail(value?'recovery_unavailable':'recovery_cleanup');}
  publish({pendingSettlement:value,settlementMissing:false});
 }
 function restoreSettlement(session:Session){
  publish({pendingSettlement:null,settlementReceipt:null,settlementMissing:false});
  try{
   const raw=storage?.getItem(settlementKey(session));if(!raw)return;
   if(raw.length>4096)throw Error('size');
   const v=JSON.parse(raw) as SettlementRequest;
   if(!exact(v,'context_id,execution_id,expected_revision,idempotency_key,run_id')||
    ![v.run_id,v.execution_id,v.context_id,v.idempotency_key].every(id)||!revision(v.expected_revision))throw Error('shape');
   publish({pendingSettlement:v});
  }catch{resumeCorrupt=true;publish({notice:'recovery_unavailable'});}
 }
 function adoptSettlement(receipt:SettlementReceipt,pending:SettlementRequest){
  if(receipt.run_id!==pending.run_id||receipt.execution_id!==pending.execution_id||
   BigInt(receipt.run_revision)!==BigInt(pending.expected_revision)+1n)return fail('incompatible');
  rememberSettlement(null);publish({settlementReceipt:receipt,runView:null});
 }
 function restore(session:Session){
  directedToken.reset();corrupt=false;if(!target)return;restoreResume(session);restoreSettlement(session);
  try{
   const raw=storage?.getItem(key(session));if(!raw)return;if(raw.length>8192)throw new Error('shape');const v=JSON.parse(raw) as DraftRecovery;
   const keys={
    'leafseamer.gui.draft-request/1':'actor,definition_id,format,lookup,request_digest,request_epoch,scope',
    'leafseamer.gui.draft-request/2':'actor,definition_id,format,lookup,publication,request_digest,request_epoch,scope',
    'leafseamer.gui.draft-request/3':'actor,definition_id,format,lookup,request_digest,request_epoch,run,scope',
   } as const;
   if(!Object.hasOwn(keys,v.format)||!exact(v,keys[v.format])||!exact(v.scope,'authority_service_id,database_instance_id')||!sameScope(v.scope)||
    !exact(v.actor,'issuer_epoch,issuer_id,principal_id')||!sameActor(v.actor,session)||!id(v.request_epoch)||!exact(v.lookup,'context_id,idempotency_key,operation_id')||
    !Object.values(v.lookup).every(id)||!['createDefinition','updateDraft','updateDefinitionMetadata','publishDefinition','createRun'].includes(v.lookup.operation_id)||
    (v.lookup.operation_id==='createDefinition'?v.definition_id!==null:!id(v.definition_id))||!/^sha256:[0-9a-f]{64}$/.test(v.request_digest))throw new Error('shape');
   if(v.lookup.operation_id==='publishDefinition'){
    const p=v.publication;if(v.format!=='leafseamer.gui.draft-request/2'||!p||!exact(p,'content_digest,definition_id,revision,selection_digest')||p.definition_id!==v.definition_id||!/^[1-9][0-9]{0,19}$/.test(p.revision)||![p.content_digest,p.selection_digest].every(value=>/^sha256:[0-9a-f]{64}$/.test(value)))throw new Error('shape');
   }else if(v.lookup.operation_id==='createRun'){
    const r=v.run;
    if(v.format!=='leafseamer.gui.draft-request/3'||!r||!exact(r,'artifact_ref,definition_id,definition_version')||r.definition_id!==v.definition_id||!revision(r.definition_version)||
     !exact(r.artifact_ref,'digest,kind,object_id,revision,scope')||r.artifact_ref.kind!=='artifact'||!id(r.artifact_ref.object_id)||!revision(r.artifact_ref.revision)||
     !/^sha256:[0-9a-f]{64}$/.test(r.artifact_ref.digest)||!exact(r.artifact_ref.scope,'authority_service_id,database_instance_id')||!sameScope(r.artifact_ref.scope))throw new Error('shape');
   }else if(v.format!=='leafseamer.gui.draft-request/1')throw new Error('shape');
   publish({draftRecovery:v});
  }catch{corrupt=true;publish({notice:'recovery_unavailable'});}
 }
 function save(value:DraftRecovery){
  const s=state().session!;try{if(!storage)throw new Error('storage');const text=JSON.stringify(value);storage.setItem(key(s),text);if(storage.getItem(key(s))!==text)throw new Error('storage');}
  catch{fail('recovery_unavailable');}publish({draftRecovery:value});
 }
 function finish(){try{if(!storage)throw new Error('storage');storage.removeItem(key(state().session!));if(storage.getItem(key(state().session!))!==null)throw new Error('storage');}catch{fail('recovery_cleanup');}publish({draftRecovery:null});}
 const token=directedToken.ensure;
 async function writeContext(operations:string[],alive:()=>void){
  const response=await ready().createRequestContext({operations,ttl_ms:60000,max_unique_requests:1});
  alive();accept(response.status,'201');if(response.status!=='201')return fail('incompatible');
  const context=response.body.data,session=state().session!;
  if(response.body.service_id!==target!.service_id||context.service_id!==target!.service_id||context.audience!==target!.service_id||!sameActor(context,session)||
   context.selection.contract_id!==contractSelection.contract_id||context.selection.contract_digest!==contractSelection.contract_digest)fail('incompatible');
  return {context,session};
 }
 function record(value:DraftRecord,expected:string|null){if(!sameScope(value.scope)||expected!==null&&value.definition_id!==expected)fail('incompatible');return value;}
 function adoptRunCreation(value:RunRecord,expected:RunSource){
  if(!sameScope(value.scope)||value.definition_id!==expected.definition_id||value.definition_version!==expected.definition_version||
   !sameArtifact(value.artifact_ref,expected.artifact_ref)||value.lifecycle!=='disarmed'||value.dispatch_eligible||value.revision!=='1'||
   value.arm_generation!=='0'||value.active_execution_id!==null||value.active_operation_id!==null||value.last_execution_id!==null||
   value.pause_latches.length!==0)fail('incompatible');
  publish({runView:{record:value,source:'creation',readAt:new Date().toISOString()}});
 }
 function parse(text:string):Content{try{if(new TextEncoder().encode(text).length>4194304)throw new Error('size');const v=JSON.parse(text);validateAutomationModel('LifecycleDraftContent',v);return v;}catch{return fail('invalid_draft');}}
 async function write(operation:Exclude<DraftChangeOperation,'publishDefinition'|'createRun'>,text:string|null,metadata:Metadata|null,alive:()=>void,base?:DraftRecord){
  if(corrupt)fail('recovery_unavailable');if(state().draftRecovery)fail('draft_pending');
  if(state().draftConflict)fail('stale');
  publish({publicationPreparation:null,publishedVersion:null,publicationHistory:null,publicationProof:null});
  const draft=state().draft;if(operation!=='createDefinition'&&(!draft||state().draftHistorical))fail('stale');
  if(base&&draft&&operation!=='createDefinition'){
   record(base,draft.definition_id);
   const field=operation==='updateDraft'?'revision':'metadata_revision';
   if(base[field]!==draft[field]){publish({draftConflict:{operation,base,current:draft}});return;}
  }
  const content=text===null?null:parse(text);
  try{if(metadata)validateAutomationModel('LifecycleDefinitionMetadata',metadata);}catch{fail('invalid_draft');}
  await token(['definition.edit','definition.read','request.create','request.read'],alive);
  const {context,session:s}=await writeContext([operation,'getDraft'],alive);
  const requestContext={context_id:context.context_id,idempotency_key:crypto.randomUUID()};
  const prepared=await prepareDraftChange(operation==='createDefinition'?{operation,definition_id:null,scope:scope!,context,body:{context:requestContext,content:content!,metadata:metadata!}}:
   operation==='updateDraft'?{operation,definition_id:draft!.definition_id,scope:scope!,context,body:{context:requestContext,expected_draft_revision:draft!.revision,content:content!}}:
   {operation,definition_id:draft!.definition_id,scope:scope!,context,body:{context:requestContext,expected_metadata_revision:draft!.metadata_revision,metadata:metadata!}});alive();
  if(prepared.operation==='publishDefinition'||prepared.operation==='createRun')return fail('incompatible');
  save({format:'leafseamer.gui.draft-request/1',scope:scope!,actor:actor(s),request_epoch:context.context_epoch,definition_id:prepared.definition_id,lookup:prepared.lookup,request_digest:prepared.request_digest});
  const result=prepared.operation==='createDefinition'?await ready().createDefinition(prepared.body):prepared.operation==='updateDraft'?await ready().updateDraft(prepared.definition_id,prepared.body):await ready().updateDefinitionMetadata(prepared.definition_id,prepared.body);
  alive();
  if(result.status==='409'&&result.body.code==='REVISION_CONFLICT'&&operation!=='createDefinition'&&draft){
   finish();publish({draftConflict:{operation,base:base??draft,current:null}});return;
  }
  if(result.status==='429'&&result.body.code==='CAPACITY_EXCEEDED'){
   finish();return fail('capacity');
  }
  accept(result.status,operation==='createDefinition'?'201':'200');if(result.status!=='200'&&result.status!=='201')return;
  const value=record(result.body,prepared.definition_id);
  if(operation==='createDefinition'?(value.revision!=='1'||value.metadata_revision!=='1'):operation==='updateDraft'?BigInt(value.revision)!==BigInt(draft!.revision)+1n:BigInt(value.metadata_revision)!==BigInt(draft!.metadata_revision)+1n)fail('incompatible');
  publish({draft:value,draftHistorical:false});finish();
 }
 function published(value:PublishedVersion,definition:string,revision?:string){
  if(!sameScope(value.scope)||value.definition_id!==definition||!sameScope(value.artifact_ref.scope)||value.artifact_ref.kind!=='artifact'||revision!==undefined&&value.source_draft_revision!==revision)fail('incompatible');return value;
 }
 async function loadPublication(definition:string,version:string,alive:()=>void){
   await token(['definition.read'],alive);
   const artifactResponse=await ready().getPublishedArtifact(definition,version);
   alive();accept(artifactResponse.status,'200');
   if(artifactResponse.status!=='200')return;
   const programResponse=await ready().getCompiledProgram(definition,version);
   alive();accept(programResponse.status,'200');
   if(programResponse.status!=='200')return;
   const artifact=artifactResponse.body,program=programResponse.body;
   if(program.definition_id!==definition||program.definition_version!==version)fail('incompatible');
   const {manifest_digest,...manifest}=artifact;
   const bindings={input_bindings:program.input_bindings,action_bindings:program.action_bindings,alias_table:program.alias_table};
   const [manifestHash,programHash,bindingsHash]=await Promise.all([manifest,program,bindings].map(value=>digestAutomationValue(value)));
   alive();
   if(manifestHash!==manifest_digest||programHash!==artifact.program_digest||bindingsHash!==artifact.bindings_digest)fail('incompatible');
   const expected=state().publishedVersion;
   if(expected&&expected.definition_id===definition&&expected.definition_version===version&&
      (expected.artifact_ref.object_id!==artifact.artifact_id||expected.artifact_ref.digest!==manifest_digest||
       expected.program_digest!==programHash||expected.bindings_digest!==bindingsHash))fail('incompatible');
   return {definition_id:definition,definition_version:version,artifact,program,read_at:new Date().toISOString()};
 }
 async function readSlot(definitionId:string, alive:()=>void) {
  const response=await ready().getActivationSlot(definitionId);
  alive();accept(response.status,'200');
  if(response.status!=='200')return;
  const slot=response.body;
  if(!sameScope(slot.scope)||slot.definition_id!==definitionId||
     (slot.active_run_id===null)!==(slot.definition_version===null))return fail('incompatible');
  return slot;
 }
 return {restore,api:{
  readSettlement(){return action(async alive=>{
   const view=state().runView,record=view?.record;
   if(resumeCorrupt||state().pendingSettlement||!view||record?.lifecycle!=='paused'||!record.active_execution_id||!record.active_operation_id)return fail('stale');
   const {settlement:previous,...current}=view;publish({runView:current,settlementReceipt:null});
   await token(['request.create','run.read','run.resume'],alive);
   const {context}=await writeContext(['settleRecoveryExecution'],alive);
   const query={execution_id:record.active_execution_id,expected_revision:record.revision,context_id:context.context_id};
   const result=await ready().reviewRecoverySettlement(record.run_id,query);alive();accept(result.status,'200');
   if(result.status!=='200')return;
   const plan=result.body;
   if(state().runView!==current||plan.run_id!==record.run_id||plan.execution_id!==query.execution_id||plan.run_revision!==query.expected_revision||
    plan.business_state_before?.state_id!==record.business_state?.state_id||plan.business_state_before?.revision!==record.business_state?.revision||
    new Set(plan.steps.map(step=>step.step_id)).size!==plan.steps.length)return fail('incompatible');
   publish({runView:{...current,settlement:{plan,request:{...query,run_id:record.run_id,idempotency_key:crypto.randomUUID()}}}});
  });},
  confirmSettlement(){return action(async alive=>{
   const view=state().runView,review=view?.settlement;
   if(!view||!review||state().pendingSettlement||resumeCorrupt)return fail('stale');
   const {plan,request}=review,{execution_id,expected_revision,context_id,idempotency_key}=request;
   rememberSettlement(request);
   const {settlement:previous,...current}=view;publish({runView:current});
   const result=await ready().settleRecoveryExecution(request.run_id,{execution_id,expected_revision,context:{context_id,idempotency_key},review_digest:plan.review_digest});
   alive();
   if(result.status==='409'){rememberSettlement(null);return fail('recovery_review_stale');}
   accept(result.status,'200');
   if(result.status==='200')adoptSettlement(result.body,request);
  });},
  lookupSettlement(){return action(async alive=>{
   const pending=state().pendingSettlement;if(!pending)return fail('stale');
   await token(['run.read','request.read'],alive);
   const {context_id,idempotency_key}=pending;
   const response=await ready().lookupRecoverySettlement(pending.run_id,{context_id,idempotency_key});
   alive();accept(response.status,'200');
   if(response.status==='200'){
    if(response.body.result)adoptSettlement(response.body.result,pending);else publish({settlementMissing:true});
   }
  });},
  dismissMissingSettlement(){if(!state().busy&&state().pendingSettlement&&state().settlementMissing){rememberSettlement(null);publish({runView:null});}},
  confirmReviewedRecovery(){return action(async alive=>{
   if(resumeCorrupt||state().pendingResume)return fail('recovery_unavailable');
   const view=state().runView,plan=view?.recoveryReview;
   if(!view?.canConfirmRecovery||!plan||plan.mode==='blocked'||plan.blockers.length||view.record.active_operation_id||view.record.active_execution_id!==plan.execution_ref.object_id)return fail('stale');
   await token(['run.read','run.resume','request.create'],alive);
   const {context}=await writeContext(['resumeRun'],alive);
   if(!context.operations.includes('resumeRun')||state().runView!==view)return fail('stale');
   const body={context:{context_id:context.context_id,idempotency_key:crypto.randomUUID()},execution_id:plan.execution_ref.object_id,
    expected_revision:plan.run_revision,review_digest:plan.review_digest};
   const request_digest=await digestAutomationValue({operation:'resumeRun',run_id:plan.run_id,context_id:context.context_id,
    expected_revision:body.expected_revision,execution_id:body.execution_id,review_digest:body.review_digest});alive();
   const pending={run_id:plan.run_id,execution_id:body.execution_id,expected_revision:body.expected_revision,...body.context,request_digest};
   persistResume(pending);
   const {recoveryReview:previous,...record}=view;publish({runView:record,reservation:null});
   const response=await ready().resumeRun(plan.run_id,body);alive();
   if(response.status==='409'){persistResume(null);return fail('recovery_review_stale');}
   accept(response.status,'202');
   if(response.status==='202')adoptReservation(response.body,pending);
  });},
  lookupReviewedRecovery(){return action(async alive=>{
   const pending=state().pendingResume;if(!pending)return fail('stale');
   await token(['run.read','request.read'],alive);
   const {context_id,idempotency_key}=pending;
   const result=await ready().lookupReviewedRecovery(pending.run_id,{context_id,idempotency_key});alive();accept(result.status,'200');
   if(result.status!=='200')return;
   if(result.body.result)adoptReservation(result.body.result,pending);
   else publish({resumeNotFound:true});
  });},
  dismissMissingReservation(){if(!state().busy&&state().pendingResume&&state().resumeNotFound){
   persistResume(null);publish({runView:null,reservation:null,activationSlot:null});
  }},
  readRecoveryReview(){return action(async alive=>{
   const current=state().runView;
   if(!current)return fail('stale');
   const {recoveryReview:previous,stepResult:previousStep,...view}=current;
   publish({runView:view,activationSlot:state().activationSlot});
   const run=view.record,execution=run.active_execution_id;
   if(run.lifecycle!=='paused'||!execution||run.active_operation_id)return fail('stale');
   const canConfirm=await token(['run.read','run.resume','request.create'],alive,true);
   if(!canConfirm)await token(['run.read'],alive);
   const response=await ready().getRecoveryReview(run.run_id,execution,run.revision);alive();accept(response.status,'200');
   if(response.status!=='200')return;
   const plan=response.body;
   if(state().runView!==view)return fail('stale');
   const consistentSteps=plan.steps.every(step=>{
    if(step.decision==='retain_success')return step.reason==='previous_success';
    if(step.decision==='execute_new')return step.reason==='no_previous_write';
    return step.reason==='effect_unresolved'||step.reason==='scheduled_occurrence_not_replayed';
   });
   if(plan.run_id!==run.run_id||plan.run_revision!==run.revision||plan.arm_generation!==run.arm_generation||
    plan.execution_ref.object_id!==execution||!sameScope(plan.execution_ref.scope)||!sameArtifact(plan.artifact_ref,run.artifact_ref)||
    (plan.mode==='blocked')!==(plan.blockers.length>0)||plan.steps.some(step=>step.decision==='stop')!==plan.blockers.includes('step_stopped')||
    !consistentSteps||plan.mode!=='blocked'&&(plan.mode==='execute')!==plan.steps.some(step=>step.decision==='execute_new')||
    new Set(plan.steps.map(step=>step.step_id)).size!==plan.steps.length)return fail('incompatible');
   publish({runView:{...view,recoveryReview:plan,canConfirmRecovery:canConfirm},activationSlot:state().activationSlot});
  });},
  readExecutionStep(executionId:string,stepId:string){return action(async alive=>{
   const current=state().runView;
   if(!current)return fail('stale');
   const {stepResult:previous,recoveryReview:previousReview,...view}=current;
   publish({runView:view,activationSlot:state().activationSlot});
   try{validateAutomationModel('LifecycleId',executionId);validateAutomationModel('LifecycleId',stepId);}catch{return fail('invalid_execution_step');}
   await token(['run.read'],alive);
   const runId=view.record.run_id;
   const response=await ready().getExecutionStep(runId,executionId,stepId);alive();accept(response.status,'200');
   if(response.status!=='200')return;
   const step=response.body,command=step.command_ref,terminal=step.terminal?.record_ref;
   if(state().runView!==view)return fail('stale');
   if(step.run_id!==runId||step.step_id!==stepId||step.execution_ref.object_id!==executionId||!sameScope(step.execution_ref.scope)||
    terminal&&(!command||terminal.object_id!==command.object_id||terminal.scope.authority_service_id!==command.scope.authority_service_id||
    terminal.scope.database_instance_id!==command.scope.database_instance_id||BigInt(terminal.revision)<BigInt(command.revision)))return fail('incompatible');
   publish({runView:{...view,stepResult:step},activationSlot:state().activationSlot});
  });},
  readActiveRun(definitionId:string){return action(async alive=>{
   publish({activationSlot:null,runView:null});
   if(!id(definitionId))return fail('invalid_definition_id');
   await token(['run.read'],alive);
   const slot=await readSlot(definitionId,alive);
   if(!slot)return;
   if(slot.active_run_id===null){publish({activationSlot:slot});return;}
   const result=await ready().getRun(slot.active_run_id);
   alive();accept(result.status,'200');
   if(result.status!=='200')return;
   const run=result.body;
   if(!sameScope(run.scope)||run.run_id!==slot.active_run_id||run.definition_id!==definitionId||
      run.definition_version!==slot.definition_version)return fail('incompatible');
   const latest=await readSlot(definitionId,alive);
   if(!latest)return;
   if(latest.revision!==slot.revision||latest.active_run_id!==slot.active_run_id||
      latest.definition_version!==slot.definition_version)return fail('stale');
   publish({activationSlot:latest,runView:{record:run,source:'query',readAt:new Date().toISOString()}});
  });},
  readRun(runId:string){return action(async alive=>{
   publish({runView:null});
   if(!id(runId))fail('invalid_run');
   await token(['run.read'],alive);
   const response=await ready().getRun(runId);alive();accept(response.status,'200');
   if(response.status!=='200')return;
   const record=response.body;
   if(record.run_id!==runId||!sameScope(record.scope))fail('incompatible');
   publish({runView:{record,source:'query',readAt:new Date().toISOString()}});
  });},
  createRun(selected:RunSource){return action(async alive=>{
   if(corrupt)fail('recovery_unavailable');if(state().draftRecovery)fail('draft_pending');
   const expected=runSource(state(),site);
   if(!expected||selected.definition_id!==expected.definition_id||selected.definition_version!==expected.definition_version||
    !sameArtifact(selected.artifact_ref,expected.artifact_ref))return fail('stale');
   publish({runView:null});
   await token(['run.manage','request.create'],alive);
   const {context,session}=await writeContext(['createRun'],alive);
   const prepared=await prepareDraftChange({operation:'createRun',definition_id:expected.definition_id,scope:scope!,context,
    body:{context:{context_id:context.context_id,idempotency_key:crypto.randomUUID()},definition_id:expected.definition_id,
     definition_version:expected.definition_version,expected_artifact_ref:expected.artifact_ref}});
   alive();
   if(prepared.operation!=='createRun')return fail('incompatible');
   save({format:'leafseamer.gui.draft-request/3',scope:scope!,actor:actor(session),request_epoch:context.context_epoch,
    definition_id:expected.definition_id,lookup:prepared.lookup,request_digest:prepared.request_digest,run:expected});
   const response=await ready().createRun(prepared.body);
   alive();accept(response.status,'201');
   if(response.status==='201'){adoptRunCreation(response.body,expected);finish();}
  });},
  readDraft(definition:string){return action(async alive=>{if(!id(definition))fail('invalid_draft');if(state().draftConflict)fail('stale');publish({draft:null,draftHistorical:false,publicationPreparation:null,publishedVersion:null,publicationHistory:null,publicationProof:null});await token(['definition.read'],alive);const response=await ready().getDraft(definition);alive();accept(response.status,'200');if(response.status==='200')publish({draft:record(response.body,definition)});});},
  newDraft(){if(!state().busy&&!state().draftRecovery&&!state().draftConflict)publish({draft:null,draftHistorical:false,publicationPreparation:null,publishedVersion:null,publicationHistory:null,publicationProof:null,notice:null});},
  createDraft(text:string,name:string,description:string){return action(alive=>write('createDefinition',text,{name,description,layout:{}},alive));},
  saveDraft(text:string,base?:DraftRecord){return action(alive=>write('updateDraft',text,null,alive,base));},
  renameDraft(name:string,description:string,base?:DraftRecord){return action(alive=>write('updateDefinitionMetadata',null,{name,description,layout:base?.metadata.layout??state().draft?.metadata.layout??{}},alive,base));},
  readDraftConflict(){return action(async alive=>{
   const conflict=state().draftConflict;if(!conflict||state().draftRecovery)return fail('stale');
   await token(['definition.read'],alive);
   const result=await ready().getDraft(conflict.base.definition_id);alive();accept(result.status,'200');if(result.status!=='200')return;
   const current=record(result.body,conflict.base.definition_id),known=conflict.current??state().draft??conflict.base;
   if(BigInt(current.revision)<BigInt(known.revision)||BigInt(current.metadata_revision)<BigInt(known.metadata_revision)||
    current.revision===known.revision&&(current.content_digest!==known.content_digest||current.selection_digest!==known.selection_digest))return fail('incompatible');
   if(current.metadata_revision===known.metadata_revision){
    const [received,expected]=await Promise.all([digestAutomationValue(current.metadata),digestAutomationValue(known.metadata)]);alive();
    if(received!==expected)return fail('incompatible');
   }
   publish({draftConflict:{...conflict,current}});
  });},
  adoptDraftConflict(){
   const {draft,draftConflict,busy,draftRecovery,draftHistorical}=state();
   const current=draftConflict?.current;
   if(busy||draftRecovery||draftHistorical||!current||current.definition_id!==draft?.definition_id)return null;
   publish({draft:current,draftConflict:null,notice:null});return current;
  },
  preparePublication(){return action(async()=>{
   if(corrupt)fail('recovery_unavailable');if(state().draftRecovery)fail('draft_pending');const draft=state().draft;if(!draft||state().draftHistorical||state().draftConflict||state().publicationRejection)return fail('stale');
   publish({publicationPreparation:{definition_id:draft.definition_id,revision:draft.revision,content_digest:draft.content_digest,selection_digest:draft.selection_digest},publishedVersion:null,publicationHistory:null,publicationProof:null});
  });},
  cancelPublication(){if(!state().busy)publish({publicationPreparation:null});},
  confirmPublication(){return action(async alive=>{
   if(corrupt)fail('recovery_unavailable');if(state().draftRecovery)fail('draft_pending');
   const selected=state().publicationPreparation,draft=state().draft;
   if(!selected||!draft||state().draftHistorical||selected.definition_id!==draft.definition_id||selected.revision!==draft.revision||selected.content_digest!==draft.content_digest||selected.selection_digest!==draft.selection_digest)return fail('stale');
   await token(['definition.publish','definition.read','request.create','request.read'],alive);
   const {context,session:s}=await writeContext(['publishDefinition','getDraft'],alive);
   const prepared=await prepareDraftChange({operation:'publishDefinition',definition_id:selected.definition_id,scope:scope!,context,body:{context:{context_id:context.context_id,idempotency_key:crypto.randomUUID()},expected_draft_revision:selected.revision,expected_content_digest:selected.content_digest,expected_selection_digest:selected.selection_digest}});alive();if(prepared.operation!=='publishDefinition')return fail('incompatible');
   save({format:'leafseamer.gui.draft-request/2',scope:scope!,actor:actor(s),request_epoch:context.context_epoch,definition_id:selected.definition_id,lookup:prepared.lookup,request_digest:prepared.request_digest,publication:selected});publish({publicationPreparation:null});
   const result=await ready().publishDefinition(selected.definition_id,prepared.body);alive();
   if(result.status==='422'&&result.body.code==='PROGRAM_COMPILE_REJECTED'&&result.body.diagnostics.length){
    publish({publicationRejection:{...selected,...result.body}});finish();return;
   }
   accept(result.status,'201');if(result.status!=='201')return;
   const value=published(result.body,selected.definition_id,selected.revision);if(value.published_by!==s.principal_id)fail('incompatible');publish({publishedVersion:value});finish();
  });},
  readPublication(definition:string,version:string){return action(async alive=>{
   publish({publicationHistory:null,publicationProof:null});if(!id(definition)||!/^[1-9][0-9]{0,19}$/.test(version))fail('invalid_draft');
   const history=await loadPublication(definition,version,alive);
   if(history)publish({publicationHistory:history});
  });},
  verifyRunPublication(){return action(async alive=>{
   const current=state();
   if(!current.runView)return fail('stale');
   const {record,source,readAt}=current.runView;
   const view={record,source,readAt};
   publish({runView:view,activationSlot:current.activationSlot});
   const history=await loadPublication(record.definition_id,record.definition_version,alive);
   if(!history)return;
   if(state().runView!==view)return fail('stale');
   const ref=record.artifact_ref;
   if(!sameScope(ref.scope)||ref.kind!=='artifact'||ref.revision!=='1'||
      ref.object_id!==history.artifact.artifact_id||ref.digest!==history.artifact.manifest_digest)return fail('incompatible');
   publish({runView:{...view,verifiedProgramDigest:history.artifact.program_digest,verifiedSteps:publishedStepGroups(history.program.program)},activationSlot:current.activationSlot});
  });},
  readPublicationProof(proofId:string){return action(async alive=>{
   publish({publicationProof:null});const history=state().publicationHistory,ref=history?.artifact.proof_refs.find(value=>value.id===proofId);if(!history||!ref)return fail('stale');
   await token(['definition.read'],alive);const response=await ready().getIndependenceProof(history.definition_id,ref.id,ref.revision);alive();accept(response.status,'200');if(response.status!=='200')return;
   const proof=response.body,hash=await digestAutomationValue(proof);alive();
   if(hash!==ref.digest||proof.program_digest!==history.artifact.program_digest||proof.bindings_digest!==history.artifact.bindings_digest||proof.graph_digest!==history.program.graph_digest||state().publicationHistory!==history)fail('incompatible');publish({publicationProof:{ref,value:proof}});
  });},
  lookupDraftRequest(){return action(async alive=>{
   const saved=state().draftRecovery;if(!saved)return fail('draft_pending');
   await token(['request.read',saved.lookup.operation_id==='createRun'?'run.read':'definition.read'],alive);
   const result=await ready().lookupAutomationRequest(saved.lookup);alive();if(result.status==='404')fail('draft_not_found');accept(result.status,'200');if(result.status!=='200')return;
   if(result.body.operation_id!==saved.lookup.operation_id||result.body.request_digest!==saved.request_digest)return fail('incompatible');
   if(saved.lookup.operation_id==='createRun'){
    if(result.body.result.kind!=='RunRecord'||!saved.run)return fail('incompatible');
    adoptRunCreation(result.body.result.value,saved.run);
   }else if(saved.lookup.operation_id==='publishDefinition'){
    if(result.body.result.kind!=='PublishedVersion'||!saved.definition_id||!saved.publication)return fail('incompatible');const value=published(result.body.result.value,saved.definition_id,saved.publication.revision);if(value.published_by!==saved.actor.principal_id)fail('incompatible');
    publish({draft:null,draftHistorical:false,publicationPreparation:null,publishedVersion:value,publicationHistory:null,publicationProof:null});
   }else{if(result.body.result.kind!=='DraftRecord')return fail('incompatible');publish({draft:record(result.body.result.value,saved.definition_id),draftHistorical:true,publicationPreparation:null,publishedVersion:null,publicationHistory:null,publicationProof:null});}finish();
  });}
 }};
}
