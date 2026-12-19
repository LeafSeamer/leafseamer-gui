import test from 'node:test';
import assert from 'node:assert/strict';
import {contractSelection,prepareManualCommand} from '@leafseamer/sdk';
import {canSubmitObsCut,canPrepareObsCut,canConfirmObsScenes} from '../src/obs-actions.ts';
import {digestAutomationValue} from '@leafseamer/sdk/automation-program';
import {createSessionManager,validateSite} from '../src/session.ts';

const site=validateSite({format:'leafseamer.gui.site/1',site_label:'OBS',service_id:'11111111-1111-4111-8111-111111111111',
  database_instance_id:'22222222-2222-4222-8222-222222222222',selection:contractSelection});
const scope={authority_service_id:site.service_id,database_instance_id:site.database_instance_id};
const principal={issuer_id:'issuer',issuer_epoch:'issuer_epoch',principal_id:'person'};
const scene={scene_id:'selected',display_name:'节目',obs_scene_uuid:'11111111-1111-4111-8111-111111111111'};

function fixture(){
  const session={...principal,permissions:['device.read','control.read','device.command','device.recover','command.read','request.create','command.cancel']},device={device_id:'obs_device',device_kind:'obs'};
  const catalog={device_id:device.device_id,device_session_id:'session',collection_ref:'collection',collection_generation:'1',catalog_revision:'1',binding_revision:'2',status:'ready',entries:[scene]};
  const control={device_id:device.device_id,scope,control_epoch:'epoch',effective_version:'1',pending_change:null,gate_state:'protected',mode:'manual',holder:principal,
    record_digest:'protected',in_flight_command_ids:[],unresolved_command_ids:[]};
  const requestContext={...principal,context_id:'context',context_epoch:'2',service_id:site.service_id,audience:site.service_id,selection:contractSelection,operations:['submitCommand']};
  const capability={action_id:'obs.program_scene.set',capability_version:'1.0.0',completion:{supported:['effect_verified']},evidence_timeout_ms:1000};
  const stored=new Map(),storage={getItem:key=>stored.get(key)??null,setItem:(key,value)=>stored.set(key,value),removeItem:key=>stored.delete(key)};
  const data=value=>({status:'200',body:{service_id:site.service_id,data:value}}),posts=[];
  const client={clearLocalState(){},async login(){return {status:'201',body:{data:session}};},async issueToken(){return {status:'201'};},
    async prepareObsCut(id,request){
      assert.equal(id,device.device_id);assert.equal(request.expected_control_digest,control.record_digest);
      assert.equal(request.expected_catalog_digest,await digestAutomationValue(catalog));
      Object.assign(control,{gate_state:'ready',record_digest:'ready'});
      return {status:'200',body:{request_id:request.request_id,catalog_digest:request.expected_catalog_digest,control:structuredClone(control),remaining_ms:4000}};
    },
    async listDevices(){return data({items:[device],next_cursor:null,catalog_revision:'1'});},async getControl(){return {status:'200',body:structuredClone(control)};},
    async getCapabilities(){return data({devices:[{...device,connection_state:'ready',actions:[capability]}]});},async getSceneCatalog(){return data(structuredClone(catalog));},
    async createRequestContext(){return {status:'201',body:{data:requestContext}};},async submitCommand(body){posts.push(body);
      const {identity}=await prepareManualCommand({scope,context:requestContext,body});return {status:'202',body:{identity,decision:'accepted',command_ref:{scope,object_id:'command'}}};},
    async lookupCommandAdmission(){return {status:'200',body:{state:'not_found',adjudication:null}};},
    async getCommand(){return {status:'200',body:{record:{command_id:'command',scope,target:{device_id:device.device_id,action_id:capability.action_id},
      state:{command_id:'command',scope,phase:'finished',resource_status:'clear'}}}};}};
  return {manager:createSessionManager(site,client,storage),client,stored,control,catalog,posts,session};
}
async function read(f,prepare=true){
  await f.manager.login('person','synthetic');await f.manager.readObsScenes();
  if(prepare&&canPrepareObsCut(f.manager.getSnapshot()))await f.manager.prepareObsCut();
}

test('准备和切换分离，准备响应超时、持有人变化、缺少恢复权限均不能写入',async()=>{
 for(const mode of ['ready','expired','changed','denied']){
  const f=fixture();let requests=0;
  if(mode==='denied')f.session.permissions=f.session.permissions.filter(p=>p!=='device.recover');
  const prepare=f.client.prepareObsCut;
  f.client.prepareObsCut=async(...args)=>{
   requests++;
   const response=await prepare(...args);
   if(mode==='expired'){response.body.remaining_ms=1;await new Promise(resolve=>setTimeout(resolve,15));}
   if(mode==='changed')response.body.control.holder={...principal,principal_id:'other'};
   return response;
  };
  await read(f,false);assert.equal(canSubmitObsCut(f.manager.getSnapshot()),false);
  await f.manager.prepareObsCut();
  assert.equal(requests,mode==='denied'?0:1);
  assert.equal(canSubmitObsCut(f.manager.getSnapshot()),mode==='ready');
  if(mode==='ready')f.control.record_digest='later';
  await f.manager.submitObsCut(scene.scene_id);assert.deepEqual(f.posts,[]);
 }
});

test('确认只提交已核对的目录，复读变化、权限缺失和回复丢失时不自动再投',async()=>{
 for(const mode of ['confirmed','denied','changed','lost','mismatch']){
  const f=fixture(),submitted=[];
  Object.assign(f.catalog,{status:'unconfirmed',binding_revision:'1'});
  if(mode!=='denied')f.session.permissions.push('extension.manage');
  f.client.confirmSceneCatalog=async(device,body)=>{
   submitted.push({device,body});
   if(mode==='lost')throw Error('disconnected');
   const data={...f.catalog,status:'ready',binding_revision:'2'};
   if(mode==='mismatch')data.device_session_id='another';
   return {status:'200',body:{service_id:site.service_id,data}};
  };
  await read(f);
  const before=f.manager.getSnapshot();
  assert.equal(canConfirmObsScenes(before),mode!=='denied');
  if(mode==='changed')f.catalog.entries=[{...scene,display_name:'更名'}];
  await f.manager.confirmObsScenes(before.obsCatalog);
  const after=f.manager.getSnapshot();
  assert.equal(submitted.length,['changed','denied'].includes(mode)?0:1);
  if(submitted.length){
   assert.equal(submitted[0].device,f.catalog.device_id);
   assert.equal(submitted[0].body.expected_catalog_digest,await digestAutomationValue(before.obsCatalog));
  }
  if(mode==='confirmed')assert.equal(after.obsCatalog.status,'ready');
  if(['lost','changed','mismatch'].includes(mode))assert.equal(after.obsCatalog,null);
  assert.equal(canSubmitObsCut(after),false);assert.deepEqual(f.posts,[]);
 }
});

test('确认后复读已有控制状态，不向无控制读取权限的目录管理员索取控制范围',async()=>{
 for(const hasControl of [true,false]){
  const f=fixture(),scopes=[];
  f.session.permissions=['device.read','extension.manage',...(hasControl?['control.read']:[])];
  Object.assign(f.catalog,{status:'unconfirmed',binding_revision:'1'});
  f.client.issueToken=async({requested_scopes})=>{
   scopes.push(requested_scopes);
   return {status:'201',body:{data:{expires_in:60}}};
  };
  f.client.confirmSceneCatalog=async()=>({status:'200',body:{service_id:site.service_id,data:{...f.catalog,status:'ready',binding_revision:'2'}}});
  await read(f,false);
  const before=f.manager.getSnapshot();
  await f.manager.confirmObsScenes(before.obsCatalog);
  const after=f.manager.getSnapshot();
  assert.equal(after.obsCatalog.status,'ready');
  assert.equal(!!after.control,hasControl);
  assert.deepEqual(scopes.at(-1),['device.read','extension.manage',...(hasControl?['control.read']:[])]);
  const issued=scopes.length;
  await f.manager.readObsScenes();
  assert.equal(scopes.length,issued);
 }
});

test('手动 Cut 使用确认目录、当前控制版本及原请求身份，结算后才能关闭记录',async()=>{
  const f=fixture();await read(f);assert.equal(canSubmitObsCut(f.manager.getSnapshot()),true);
  await f.manager.submitObsCut(scene.scene_id);
  assert.equal(f.posts.length,1);
  assert.deepEqual(f.posts[0].parameters,{scene_ref:{collection_ref:'collection',collection_generation:'1',catalog_revision:'1',binding_revision:'2',scene_id:scene.scene_id}});
  assert.equal(f.manager.getSnapshot().obsCatalog,null);assert.equal(f.manager.getSnapshot().obsCommand.phase,'accepted');
  await f.manager.dismissObsCut();assert.equal(f.stored.size,1);
  const finished=(await f.client.getCommand()).body.record;
  f.client.getCommandRevision=async()=>({status:'200',body:{view:'historical',record:{...finished,revision:'5'}}});
  await f.manager.readCommandRevision('command','5');
  assert.equal(f.manager.getSnapshot().historicalCommandRevision,'5');
  await f.manager.dismissObsCut();assert.equal(f.stored.size,1);
  await f.manager.lookupObsCut();assert.equal(f.manager.getSnapshot().command.state.resource_status,'clear');
  await f.manager.dismissObsCut();assert.equal(f.stored.size,0);
});

test('过期目录和保护态不能创建发送资格，断连撤下旧场景',async()=>{
  const f=fixture();await read(f);f.catalog.device_session_id='changed';
  await f.manager.submitObsCut(scene.scene_id);assert.equal(f.manager.getSnapshot().notice,'stale');assert.equal(f.posts.length,0);
  f.control.gate_state='protected';await f.manager.readObsScenes();assert.equal(canSubmitObsCut(f.manager.getSnapshot()),false);
  await f.manager.submitObsCut(scene.scene_id);assert.equal(f.posts.length,0);
  f.client.getSceneCatalog=async()=>({status:'503'});await f.manager.readObsScenes();assert.equal(f.manager.getSnapshot().obsCatalog,null);
});

test('发送结果未知时重登录只查原身份，查无原件仍禁止再次发送',async()=>{
  const f=fixture();await read(f);let sent=0;
  f.client.submitCommand=async()=>{sent++;throw new Error('connection');};
  await f.manager.submitObsCut(scene.scene_id);assert.equal(f.manager.getSnapshot().session,null);assert.equal(f.stored.size,1);
  await read(f);assert.equal(f.manager.getSnapshot().obsCommand.phase,'unknown');
  await f.manager.lookupObsCut();assert.equal(f.manager.getSnapshot().obsCommand.phase,'not_found');
  await f.manager.submitObsCut(scene.scene_id);assert.equal(sent,1);assert.equal(f.stored.size,1);
});

test('显式阻止受理保留原正文、查原身份及拒绝操作 ID，返回原受理时不清除占用',async()=>{
  for(const decision of ['rejected','accepted']){
    const f=fixture();await read(f);const attempted=[];
    f.client.submitCommand=async body=>{attempted.push(body);throw new Error('connection');};
    await f.manager.submitObsCut(scene.scene_id);await read(f);
    const saved=JSON.parse([...f.stored.values()][0]),{context_id,idempotency_key,correlation_id,...content}=attempted[0],calls=[];
    assert.deepEqual(saved.rejection.content,content);
    f.client.rejectCommandAdmission=async body=>{
      calls.push(body);
      if(calls.length===1)throw new Error('rejection_response_lost');
      return {status:'200',body:{identity:body.identity,decision,command_ref:decision==='accepted'?{object_id:'command',scope}:null}};
    };
    await f.manager.rejectObsCut();assert.equal(calls.length,0);
    await f.manager.lookupObsCut();await f.manager.rejectObsCut();assert.equal(f.stored.size,1);
    await read(f);await f.manager.lookupObsCut();await f.manager.rejectObsCut();
    assert.deepEqual(calls,[{identity:saved.identity,...saved.rejection},{identity:saved.identity,...saved.rejection}]);
    assert.equal(f.manager.getSnapshot().obsCommand.phase,decision);assert.equal(attempted.length,1);
    await f.manager.dismissObsCut();assert.equal(f.stored.size,decision==='accepted'?1:0);
  }
});

test('旧查原身份或缺少取消权限时保留原记录，禁止构造拒绝请求',async()=>{
  for(const legacy of [true,false]){
    const f=fixture();await read(f);
    f.client.submitCommand=async()=>{throw new Error('connection');};
    await f.manager.submitObsCut(scene.scene_id);
    if(legacy){const [key,text]=[...f.stored][0],{rejection,...saved}=JSON.parse(text);f.stored.set(key,JSON.stringify(saved));}
    else f.session.permissions=f.session.permissions.filter(scope=>scope!=='command.cancel');
    let calls=0;f.client.rejectCommandAdmission=async()=>{calls++;};
    await read(f);await f.manager.lookupObsCut();await f.manager.rejectObsCut();
    assert.equal(calls,0);assert.equal(f.stored.size,1);assert.equal(f.manager.getSnapshot().obsCommand.phase,'not_found');
  }
});
