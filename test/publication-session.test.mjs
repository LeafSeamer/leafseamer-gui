import test from 'node:test';
import assert from 'node:assert/strict';
import {contractSelection as selection,prepareDraftChange} from '@leafseamer/sdk';
import {digestAutomationValue as hash} from '@leafseamer/sdk/automation-program';
import {createSessionManager,validateSite} from '../src/session.ts';
import {publishedStepGroups,runSource} from '../src/draft-actions.ts';
const uuid=n=>`${n.repeat(8)}-${n.repeat(4)}-4${n.repeat(3)}-8${n.repeat(3)}-${n.repeat(12)}`;
const site=validateSite({format:'leafseamer.gui.site/2',site_label:'测试',service_id:uuid('1'),database_instance_id:uuid('2'),selection,seamer:{service_label:'Seamer',service_id:uuid('3'),database_instance_id:uuid('4'),base_url:'https://seamer.invalid'}});
const scope={authority_service_id:site.seamer.service_id,database_instance_id:site.seamer.database_instance_id};
async function fixture(){
 const ref={id:'fixture',revision:'1',digest:await hash({})},program={kind:'rule',trigger_binding_id:'trigger',condition:{kind:'literal',value:true},groups:[{mode:'sequence',steps:[{kind:'delay',step_id:'wait',required:true,depends_on:[],failure_policy:'stop',delay_ms:0,max_lateness_ms:100}]}]};
 const content={program,selections:[],policy_ref:{kind:'policy',scope,object_id:'policy',revision:'1',digest:ref.digest}};
 const draft={scope,definition_id:'definition',revision:'2',metadata_revision:'1',content,content_digest:await hash(content),selection_digest:await hash([]),metadata:{name:'发布测试',description:'',layout:{}}};
 const compiled={dsl_version:'automation-program/0.1.0-draft.1',compiler_version:'test-compiler',definition_id:'definition',definition_version:'3',policy_ref:ref,program,input_bindings:[],action_bindings:[],alias_table:{ref:{...ref,digest:await hash([])},entries:[]},graph_digest:ref.digest};
 const artifact={artifact_version:'automation-program/0.1.0-draft.1',artifact_id:'artifact',program_digest:await hash(compiled),bindings_digest:await hash({input_bindings:[],action_bindings:[],alias_table:compiled.alias_table}),proof_refs:[],publisher_ref:ref,review_ref:ref};artifact.manifest_digest=await hash(artifact);
 const version={scope,definition_id:'definition',definition_version:'3',source_draft_revision:'2',artifact_ref:{kind:'artifact',scope,object_id:'artifact',revision:'1',digest:artifact.manifest_digest},program_digest:artifact.program_digest,bindings_digest:artifact.bindings_digest,published_by:'person'};
 const run={scope,run_id:uuid('5'),definition_id:version.definition_id,definition_version:version.definition_version,
  artifact_ref:version.artifact_ref,revision:'1',arm_generation:'0',lifecycle:'disarmed',dispatch_eligible:false,
  active_execution_id:null,active_operation_id:null,last_execution_id:null,pause_latches:[],business_state:null,last_receive_seq:'1'};
 const session={issuer_id:'issuer',issuer_epoch:'epoch',principal_id:'person',permissions:[]},data=new Map(),calls=[];
 let saved,context,lose=false,revision='2';
 const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
 const remote={async issueToken(scopes){calls.push(['token',scopes]);return {status:'201'};},async getDraft(){return {status:'200',body:structuredClone(draft)};},
  async createRequestContext(body){calls.push(['context']);context={context_id:'context',service_id:site.seamer.service_id,audience:site.seamer.service_id,issuer_id:'issuer',issuer_epoch:'epoch',principal_id:'person',context_epoch:'epoch',selection,operations:body.operations};return {status:'201',body:{service_id:site.seamer.service_id,data:context}};},
  async publishDefinition(definition_id,body){calls.push(['publish',body]);const prepared=await prepareDraftChange({scope,context,operation:'publishDefinition',definition_id,body});saved={operation_id:'publishDefinition',request_digest:prepared.request_digest,result:{kind:'PublishedVersion',value:{...version,source_draft_revision:revision}}};if(lose)throw new Error('response_loss');return {status:'201',body:saved.result.value};},
  async createRun(body){
   calls.push(['createRun',body]);
   const prepared=await prepareDraftChange({scope,context,operation:'createRun',definition_id:body.definition_id,body});
   saved={operation_id:'createRun',request_digest:prepared.request_digest,result:{kind:'RunRecord',value:structuredClone(run)}};
   if(lose)throw new Error('response_loss');
   return {status:'201',body:saved.result.value};
  },
  async getRun(runId){calls.push(['getRun',runId]);return {status:'200',body:structuredClone(run)};},
  async lookupAutomationRequest(){calls.push(['lookup']);return {status:'200',body:saved};},async getPublishedArtifact(){calls.push(['artifact']);return {status:'200',body:structuredClone(artifact)};},async getCompiledProgram(){calls.push(['program']);return {status:'200',body:structuredClone(compiled)};}};
 const client={createDraftClient:()=>remote,clearLocalState(){},async login(){return {status:'201',body:{data:session}};},async refresh(){return {status:'200',body:{data:session}};}};
 const manager=createSessionManager(site,client,storage);await manager.login('person','synthetic-password');await manager.readDraft('definition');
 return {manager,remote,calls,data,storage,version,draft,artifact,compiled,run,client,saved:()=>saved,lose:()=>{lose=true;},wrongRevision:()=>{revision='1';}};
}
test('已发布步骤保留并行分组、转换身份和阶段顺序',()=>{
 const action={kind:'action',step_id:'switch',action_binding_id:'scene'};
 const delay={kind:'delay',step_id:'wait',delay_ms:15};
 assert.deepEqual(publishedStepGroups({kind:'rule',groups:[{mode:'parallel',steps:[action,delay]}]}),
  [{kind:'group',index:0,mode:'parallel',steps:[{kind:'action',id:'switch',binding:'scene'},{kind:'delay',id:'wait',delayMs:15}]}]);
 const branch={transition_id:'show',from_state:'idle',to_state:'live',exit:[delay],transition:[],enter:[action]};
 const groups=publishedStepGroups({kind:'state_machine',transitions:[branch,{...branch,transition_id:'return',exit:[],enter:[]}]});
 assert.deepEqual(groups.map(g=>[g.transitionId,g.from,g.to,g.phase,g.steps[0].id]),[
  ['show','idle','live','exit','wait'],['show','idle','live','enter','switch']]);
});
test('恢复查看绑定暂停执行和原制品，拒绝矛盾的停止决定并清除失效结果',async()=>{
 const f=await fixture();
 Object.assign(f.run,{lifecycle:'paused',active_execution_id:'prior'});
 await f.manager.readRun(f.run.run_id);
 const view={review_digest:f.artifact.program_digest,run_id:f.run.run_id,execution_ref:{...f.run.artifact_ref,kind:'execution',object_id:'prior'},run_revision:f.run.revision,
  arm_generation:f.run.arm_generation,slot_revision:'3',artifact_ref:f.run.artifact_ref,mode:'blocked',blockers:['step_stopped'],
  steps:[{step_id:'first',decision:'stop',reason:'effect_unresolved',previous_command_ref:null,parameters_digest:f.artifact.program_digest,evidence_digests:[]}]};
 f.remote.issueToken=async scopes=>scopes.includes('run.resume')?{status:'403'}:{status:'201'};
 for(const patch of [null,{run_revision:'9'},{execution_ref:{...view.execution_ref,object_id:'other'}},
  {artifact_ref:{...view.artifact_ref,revision:'2'}},{mode:'execute'},{blockers:['protection']},{steps:[{...view.steps[0],reason:'previous_success'}]}]){
  f.remote.getRecoveryReview=async(run,execution,revision)=>{
   assert.deepEqual([run,execution,revision],[view.run_id,'prior',view.run_revision]);return {status:'200',body:{...view,...patch}};
  };
  await f.manager.readRecoveryReview();
  assert.deepEqual(f.manager.getSnapshot().runView.recoveryReview,patch?undefined:view);
 }
 f.remote.getRecoveryReview=async()=>({status:'403'});await f.manager.readRecoveryReview();
 assert.equal(f.manager.getSnapshot().notice,'forbidden');assert.equal(f.manager.getSnapshot().runView.recoveryReview,undefined);
});
test('人工确认只发送一次，重新登录后按原上下文查回预留',async()=>{
 const f=await fixture(),{run,manager,remote}=f;
 Object.assign(run,{lifecycle:'paused',active_execution_id:'prior'});
 const tokens=[];
 remote.issueToken=async scopes=>{tokens.push(scopes);return {status:'201',body:{data:{expires_in:60}}};};
 const plan={run_id:run.run_id,execution_ref:{...run.artifact_ref,kind:'execution',object_id:'prior'},run_revision:run.revision,
  slot_revision:'3',arm_generation:run.arm_generation,artifact_ref:run.artifact_ref,mode:'execute',blockers:[],
  review_digest:f.artifact.program_digest,steps:[{step_id:'first',decision:'execute_new',reason:'no_previous_write'}]};
 remote.getRecoveryReview=async()=>({status:'200',body:plan});
 let sends=0,receipt,expected;
 remote.resumeRun=async(id,body)=>{
  sends++;assert.equal(body.review_digest,plan.review_digest);assert.equal(body.execution_id,'prior');
  expected=body.context;
  const request_digest=await hash({operation:'resumeRun',run_id:id,expected_revision:body.expected_revision,
   execution_id:body.execution_id,review_digest:body.review_digest,context_id:expected.context_id});
  receipt={run_id:id,operation_id:'reservation',prior_execution_id:'prior',new_execution_id:'reserved-execution',
   context_id:expected.context_id,committed_run_revision:'2',committed_slot_revision:'4',request_digest,state:'reserved'};
  throw new Error('reply lost');
 };
 await manager.readRun(run.run_id);await manager.readRecoveryReview();
 const submit=remote.resumeRun;
 remote.resumeRun=async()=>({status:'409'});
 await manager.confirmReviewedRecovery();
 assert.equal(manager.getSnapshot().notice,'recovery_review_stale');
 assert.equal(manager.getSnapshot().pendingResume,null);
 assert.equal(manager.getSnapshot().runView.recoveryReview,undefined);
 remote.resumeRun=submit;
 await manager.readRecoveryReview();
 const issued=tokens.length;await manager.confirmReviewedRecovery();
 assert.equal(sends,1);assert.equal(tokens.length,issued);assert.equal(manager.getSnapshot().session,null);assert.ok([...f.data.keys()].some(key=>key.startsWith('leafseamer.resume.v1:')));
 await manager.confirmReviewedRecovery();assert.equal(sends,1);
 const reloaded=createSessionManager(site,f.client,f.storage);await reloaded.login('person','synthetic-password');
 assert.equal(reloaded.getSnapshot().pendingResume.idempotency_key,expected.idempotency_key);
 remote.lookupReviewedRecovery=async(id,body)=>{assert.deepEqual(body,expected);assert.equal(id,run.run_id);return {status:'200',body:{result:receipt}};};
 await reloaded.lookupReviewedRecovery();assert.equal(reloaded.getSnapshot().pendingResume,null);
 assert.deepEqual(reloaded.getSnapshot().reservation,receipt);assert.equal(sends,1);
});
test('仅结算回包丢失后按原上下文查回业务状态',async()=>{
 const f=await fixture(),{run,manager,remote}=f;
 Object.assign(run,{lifecycle:'paused',active_execution_id:'recovery',active_operation_id:'operation',
  business_state:{state_id:'idle',revision:'1'}});
 const evidence=f.artifact.program_digest,plan={run_id:run.run_id,execution_id:'recovery',run_revision:run.revision,
  review_digest:evidence,business_state_before:run.business_state,business_state_after:{state_id:'live',revision:'2'},
  steps:[{step_id:'change',decision:'execute_new',evidence_digest:evidence,release_digest:evidence}]};
 remote.reviewRecoverySettlement=async(id,input)=>{
  assert.equal(id,run.run_id);assert.equal(input.execution_id,'recovery');assert.equal(input.context_id,'context');
  return {status:'200',body:plan};
 };
 let sent=null;
 remote.settleRecoveryExecution=async(id,body)=>{
  assert.equal(id,run.run_id);assert.equal(sent,null);assert.equal(body.review_digest,evidence);
  sent=body;
  throw Error('reply lost');
 };
 await manager.readRun(run.run_id);await manager.readSettlement();
 assert.equal(manager.getSnapshot().runView.settlement.plan.steps[0].release_digest,evidence);
 await manager.confirmSettlement();
 assert.equal(manager.getSnapshot().session,null);
 await manager.confirmSettlement();
 assert.deepEqual(Object.keys([...f.data.values()].map(JSON.parse).at(-1)).sort(),
  ['context_id','execution_id','expected_revision','idempotency_key','run_id']);
 const receipt={run_id:run.run_id,execution_id:'recovery',run_revision:'2',business_state:plan.business_state_after,commit_digest:evidence};
 remote.lookupRecoverySettlement=async(id,context)=>{
  assert.equal(id,run.run_id);assert.deepEqual(context,sent.context);
  return {status:'200',body:{result:receipt}};
 };
 const reloaded=createSessionManager(site,f.client,f.storage);await reloaded.login('person','synthetic-password');
 assert.equal(reloaded.getSnapshot().pendingSettlement.idempotency_key,sent.context.idempotency_key);
 await reloaded.lookupSettlement();
 assert.equal(reloaded.getSnapshot().pendingSettlement,null);
 assert.deepEqual(reloaded.getSnapshot().settlementReceipt,receipt);
});
test('执行结果绑定运行、步骤和服务实例，失败时清除原结果',async()=>{
 const f=await fixture();
 await f.manager.readRun(f.run.run_id);
 const ref={kind:'execution',scope:f.run.scope,object_id:'execution',revision:'1',digest:f.artifact.program_digest};
 const result={run_id:f.run.run_id,step_id:'step',execution_ref:ref,completion_recorded:false,reconciliation_required:null,
  protection:null,recovery_decision:null,submission_state:null,command_ref:null,terminal:null};
 for(const patch of [null,{run_id:'other'},{step_id:'other'},{execution_ref:{...ref,object_id:'other'}},
  {execution_ref:{...ref,scope:{...ref.scope,database_instance_id:'other'}}}]){
  f.remote.getExecutionStep=async(run,execution,step)=>{
   assert.deepEqual([run,execution,step],[f.run.run_id,'execution','step']);
   return {status:'200',body:{...result,...patch}};
  };
  await f.manager.readExecutionStep('execution','step');
  const state=f.manager.getSnapshot();
  assert.deepEqual(state.runView.stepResult,patch?undefined:result);
  assert.equal(state.notice,patch?'incompatible':null);
 }
 f.remote.getExecutionStep=async()=>({status:'403'});
 await f.manager.readExecutionStep('execution','step');
 assert.equal(f.manager.getSnapshot().runView.stepResult,undefined);
 assert.equal(f.manager.getSnapshot().notice,'forbidden');
});
test('从运行核验固定发布原件，不改变用于新建运行的发布选择',async()=>{
 const f=await fixture();
 await f.manager.readRun(f.run.run_id);
 await f.manager.verifyRunPublication();
 let state=f.manager.getSnapshot();
 assert.equal(state.runView.verifiedProgramDigest,f.artifact.program_digest);
 assert.deepEqual(state.runView.verifiedSteps,[{kind:'group',index:0,mode:'sequence',steps:[{kind:'delay',id:'wait',delayMs:0}]}]);
 assert.equal(state.publicationHistory,null);
 assert.equal(state.publishedVersion,null);
 f.remote.issueToken=async scopes=>({status:scopes.includes('definition.read')?'403':'201'});
 await f.manager.verifyRunPublication();
 state=f.manager.getSnapshot();
 assert.equal(state.runView.verifiedProgramDigest,undefined);
 assert.equal(state.runView.verifiedSteps,undefined);
 assert.equal(f.calls.filter(call=>call[0]==='artifact').length,1);
 f.remote.issueToken=async()=>({status:'201'});
 for(const patch of [{object_id:'different'},{revision:'2'},{digest:'sha256:'+'0'.repeat(64)},{scope:{...f.run.scope,database_instance_id:'other'}}]){
  f.remote.getRun=async()=>({status:'200',body:{...f.run,artifact_ref:{...f.run.artifact_ref,...patch}}});
  await f.manager.readRun(f.run.run_id);
  await f.manager.verifyRunPublication();
  state=f.manager.getSnapshot();
  assert.equal(state.notice,'incompatible');
  assert.equal(state.runView?.verifiedProgramDigest,undefined);
  assert.equal(state.runView?.verifiedSteps,undefined);
  assert.equal(state.publicationHistory,null);
 }
 assert.equal(f.calls.some(call=>call[0]==='createRun'),false);
});

test('明确编译拒绝只关联当前草稿，普通 422 及来源不可用保留查原',async()=>{
 const item={code:'parallel_resource_conflict',definition_path:'/program/groups/0/steps/0',related_paths:[],budget:null};
 for(const [status,code,diagnostics,confirmed] of [
  ['422','PROGRAM_COMPILE_REJECTED',[item],true],['422','INVALID_REQUEST',[item],false],
  ['422','PROGRAM_COMPILE_REJECTED',[],false],['503','WORKER_NOT_READY',[],false]]){
  const f=await fixture();let calls=0;
  f.remote.publishDefinition=async()=>{calls++;return {status,body:{code,correlation_id:'request',diagnostics}};};
  await f.manager.preparePublication();await f.manager.confirmPublication();
  const state=f.manager.getSnapshot();assert.equal(!!state.draftRecovery,!confirmed);assert.equal(f.data.size,confirmed?0:1);
  assert.equal(state.publishedVersion,null);assert.equal(calls,1);
  if(confirmed){
   assert.equal(state.publicationRejection.content_digest,f.draft.content_digest);assert.deepEqual(state.publicationRejection.diagnostics,[item]);
   f.manager.newDraft();assert.equal(f.manager.getSnapshot().publicationRejection,null);
  }else assert.equal(state.publicationRejection,null);
 }
});
test('发布准备与取消不签发凭据；确认使用固定修订和发布权限，不假定连续版本',async()=>{
 const f=await fixture(),before=f.calls.length;await f.manager.preparePublication();assert.equal(f.calls.length,before);f.manager.cancelPublication();assert.equal(f.manager.getSnapshot().publicationPreparation,null);
 await f.manager.preparePublication();await f.manager.confirmPublication();const state=f.manager.getSnapshot();assert.equal(state.notice,null);assert.deepEqual(state.publishedVersion,f.version);assert.equal(state.draftRecovery,null);assert.equal(f.data.size,0);
 const body=f.calls.find(call=>call[0]==='publish')[1];assert.equal(body.expected_draft_revision,'2');assert.equal(body.expected_content_digest,f.draft.content_digest);assert.equal(body.expected_selection_digest,f.draft.selection_digest);
 assert.deepEqual(f.calls.filter(call=>call[0]==='token').at(-1)[1],['definition.publish','definition.read','request.create','request.read']);
 await f.manager.readPublication('definition','3');assert.equal(f.manager.getSnapshot().publicationHistory.artifact.manifest_digest,f.artifact.manifest_digest);
});
test('发布响应丢失后重新登录只查原，保存的查原身份不包含令牌、CSRF和程序正文',async()=>{
 const f=await fixture();f.lose();await f.manager.preparePublication();await f.manager.confirmPublication();assert.equal(f.manager.getSnapshot().session,null);assert.equal(f.data.size,1);
 const raw=[...f.data.values()][0];for(const key of ['access_token','csrf','program','parameter_schema'])assert.equal(raw.includes(key),false);
 await f.manager.login('person','synthetic-password');assert.equal(f.manager.getSnapshot().draftRecovery.lookup.operation_id,'publishDefinition');await f.manager.confirmPublication();assert.equal(f.calls.filter(call=>call[0]==='publish').length,1);
 await f.manager.lookupDraftRequest();assert.deepEqual(f.manager.getSnapshot().publishedVersion,f.version);assert.equal(f.manager.getSnapshot().draft,null);assert.equal(f.data.size,0);
});
test('错误修订、错摘要或无原记录都保留发布查原身份',async()=>{
 const f=await fixture();f.wrongRevision();await f.manager.preparePublication();await f.manager.confirmPublication();assert.equal(f.manager.getSnapshot().notice,'incompatible');assert.ok(f.manager.getSnapshot().draftRecovery);
 for(const response of [{status:'404'},{status:'200',body:{...f.saved(),request_digest:'sha256:'+'0'.repeat(64)}}, {status:'200',body:f.saved()}]){f.remote.lookupAutomationRequest=async()=>response;await f.manager.lookupDraftRequest();assert.ok(f.manager.getSnapshot().draftRecovery);assert.equal(f.manager.getSnapshot().publishedVersion,null);}
});
test('无法保存发布查原身份不发送，重新读取草稿或续期撤销准备',async()=>{
 const f=await fixture();await f.manager.preparePublication();await f.manager.readDraft('definition');assert.equal(f.manager.getSnapshot().publicationPreparation,null);
 await f.manager.preparePublication();await f.manager.refreshSession();assert.equal(f.manager.getSnapshot().publicationPreparation,null);
 await f.manager.readDraft('definition');await f.manager.preparePublication();f.storage.setItem=()=>{throw new Error('storage');};await f.manager.confirmPublication();assert.equal(f.manager.getSnapshot().notice,'recovery_unavailable');assert.equal(f.calls.filter(call=>call[0]==='publish').length,0);
});
test('历史程序或产物错配清除旧视图，读取不调用发布',async()=>{
 const f=await fixture();await f.manager.readPublication('definition','3');assert.ok(f.manager.getSnapshot().publicationHistory);
 f.remote.getCompiledProgram=async()=>({status:'200',body:{...f.compiled,definition_version:'4'}});await f.manager.readPublication('definition','3');assert.equal(f.manager.getSnapshot().publicationHistory,null);assert.equal(f.manager.getSnapshot().notice,'incompatible');
 f.remote.getCompiledProgram=async()=>({status:'200',body:{...f.compiled,compiler_version:'changed'}});await f.manager.readPublication('definition','3');assert.equal(f.manager.getSnapshot().publicationHistory,null);assert.equal(f.calls.filter(call=>call[0]==='publish').length,0);
});
test('发布权或上下文被拒绝时不创建查原记录、不发送发布',async()=>{
 for(const method of ['issueToken','createRequestContext']){
  const f=await fixture();f.remote[method]=async()=>({status:'403'});await f.manager.preparePublication();await f.manager.confirmPublication();
  assert.equal(f.manager.getSnapshot().notice,'forbidden');assert.equal(f.calls.filter(call=>call[0]==='publish').length,0);assert.equal(f.data.size,0);
 }
});
test('发布成功后清理查原身份失败，保留已确认结果且不声称未发送',async()=>{
 const f=await fixture(),remove=f.storage.removeItem;f.storage.removeItem=()=>{throw new Error('storage');};await f.manager.preparePublication();await f.manager.confirmPublication();
 assert.equal(f.manager.getSnapshot().notice,'recovery_cleanup');assert.deepEqual(f.manager.getSnapshot().publishedVersion,f.version);assert.ok(f.manager.getSnapshot().draftRecovery);
 f.storage.removeItem=remove;await f.manager.lookupDraftRequest();assert.equal(f.manager.getSnapshot().draftRecovery,null);assert.equal(f.calls.filter(call=>call[0]==='publish').length,1);
});
test('固定发布版本创建未布防运行，权限和读取结果各自独立',async()=>{
 const f=await fixture();
 await f.manager.readPublication('definition','3');
 const selected=runSource(f.manager.getSnapshot(),site);
 await f.manager.createRun({...selected,definition_version:'4'});
 assert.equal(f.manager.getSnapshot().notice,'stale');
 assert.equal(f.calls.some(([method])=>method==='createRun'),false);
 await f.manager.createRun(selected);
 const [,body]=f.calls.find(([method])=>method==='createRun');
 assert.equal(body.definition_id,f.version.definition_id);
 assert.equal(body.definition_version,f.version.definition_version);
 assert.deepEqual(body.expected_artifact_ref,f.version.artifact_ref);
 assert.deepEqual(f.calls.filter(([method])=>method==='token').at(-1)[1],['run.manage','request.create']);
 assert.deepEqual(f.manager.getSnapshot().runView.record,f.run);
 assert.equal(f.manager.getSnapshot().runView.source,'creation');
 assert.equal(f.data.size,0);
 await f.manager.readRun(f.run.run_id);
 assert.equal(f.manager.getSnapshot().runView.source,'query');
 assert.deepEqual(f.calls.filter(([method])=>method==='token').at(-1)[1],['run.read']);
});
test('重载后只用查原权限找回运行，错配回执保留原请求',async()=>{
 const f=await fixture();
 await f.manager.readPublication('definition','3');
 const selected=runSource(f.manager.getSnapshot(),site);
 f.lose();
 await f.manager.createRun(selected);
 assert.equal(f.manager.getSnapshot().session,null);
 assert.equal(f.data.size,1);
 const raw=[...f.data.values()][0];
 for(const key of ['access_token','csrf','program','expected_artifact_ref','synthetic-password'])assert.equal(raw.includes(key),false);
 assert.deepEqual(JSON.parse(raw).run,selected);
 const reloaded=createSessionManager(site,f.client,f.storage);
 await reloaded.login('person','synthetic-password');
 assert.equal(reloaded.getSnapshot().draftRecovery.lookup.operation_id,'createRun');
 const valid=f.saved();
 f.remote.lookupAutomationRequest=async()=>({status:'200',body:{...valid,result:{kind:'RunRecord',value:{...f.run,definition_version:'4'}}}});
 await reloaded.lookupDraftRequest();
 assert.equal(reloaded.getSnapshot().notice,'incompatible');
 assert.equal(reloaded.getSnapshot().runView,null);
 assert.equal(f.data.size,1);
 f.remote.lookupAutomationRequest=async()=>({status:'200',body:valid});
 await reloaded.lookupDraftRequest();
 assert.deepEqual(reloaded.getSnapshot().runView.record,f.run);
 assert.equal(reloaded.getSnapshot().runView.source,'creation');
 assert.deepEqual(f.calls.filter(([method])=>method==='token').at(-1)[1],['request.read','run.read']);
 assert.equal(f.calls.filter(([method])=>method==='createRun').length,1);
 assert.equal(f.data.size,0);
});
