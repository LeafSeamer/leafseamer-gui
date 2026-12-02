import test from 'node:test';
import assert from 'node:assert/strict';
import {contractSelection,projectionContentDigest} from '@leafseamer/sdk';
import {createSessionManager,validateSite} from '../src/session.ts';

async function fixture({loseCreate=false,loseClose=false,transportFailure=false,retryAction='query_original'}={}){
  const site=validateSite({format:'leafseamer.gui.site/1',site_label:'LeafSeamer',
    service_id:'11111111-1111-4111-8111-111111111111',database_instance_id:'22222222-2222-4222-8222-222222222222',
    selection:contractSelection});
  const session={issuer_id:'issuer',issuer_epoch:'epoch',principal_id:'principal',session_id:'session',
    permissions:['status.read','request.create']};
  const ref={authority_service_id:site.service_id,database_instance_id:site.database_instance_id,
    entity_epoch:'epoch',entity_id:'scope',revision:'1',content_digest:'1'.repeat(64)};
  const scope={scope_id:'scope',scope_revision:'1',projection_profile_ref:{...ref,entity_kind:'projection_profile'},
    collections:[{entity_kind:'sources',selector_ref:{...ref,entity_kind:'selector'},relation_policy:'authorized_reference',history_policy:'current'}]};
  const scopeDigest=(await projectionContentDigest(scope)).digest;
  const requested=Promise.withResolvers(), delivered=Promise.withResolvers();
  const calls=[];
  let view,original;
  const client={clearLocalState(){},async login(){return {status:'201',body:{data:session}};},
    async refresh(){return {status:'200',body:{data:structuredClone(session)}};},
    async issueToken(){return {status:'201',body:{data:{expires_in:60}}};},
    async createRequestContext(){return {status:'201',body:{data:{context_id:'context'}}};},
    async createSubscription(request){
      calls.push(original?'replay':'create');
      if(original){
        assert.deepEqual(request,original);
        return {status:'200',body:view};
      }
      original=structuredClone(request);
      const {issuer_id,issuer_epoch,principal_id,session_id}=session;
      view={scope,selection:contractSelection,purpose:'status_projection',state:'building',revision:'1',
        owner:{kind:'human',issuer_id,issuer_epoch,principal_id,session_id,client_instance_id:request.client_instance_id},
        binding:{subscription_id:'original',publisher_service_id:site.service_id,
          publisher_database_instance_id:site.database_instance_id,scope_digest:scopeDigest}};
      requested.resolve();
      await delivered.promise;
      if(transportFailure)throw new Error('network_failure');
      if(loseCreate)return {status:'503',body:{retry_action:retryAction}};
      return {status:'202',body:view};
    },
    async getSubscription(id){calls.push(['read',id]);return {status:'200',body:view};},
    async closeSubscription(id,revision){calls.push(['close',id,revision]);view={...view,revision:'2',state:'closed'};
      if(loseClose)return {status:'503'};
      return {status:'200',body:view};}};
  const manager=createSessionManager(site,client,null);
  await manager.login('operator','test-only');
  return {manager,scope,calls,requested,delivered};
}
test('创建响应在停止后到达时，按原订阅和修订关闭', async ()=>{
  const {manager,scope,calls,requested,delivered}=await fixture();
  const start=manager.startStatusProjection(JSON.stringify(scope));
  await requested.promise;
  const stop=manager.stopStatusProjection();
  assert.equal(manager.getSnapshot().statusProjection.phase,'stopping');
  delivered.resolve();
  await Promise.all([start,stop]);
  assert.deepEqual(calls,['create',['read','original'],['close','original','1']]);
  assert.deepEqual(manager.getSnapshot().statusProjection,{phase:'idle',records:[]});
});

test('上下文有效而创建与关闭返回不可用，原请求和已关闭记录可恢复',async()=>{
  const {manager,scope,calls,requested,delivered}=await fixture({loseCreate:true,loseClose:true});
  const start=manager.startStatusProjection(JSON.stringify(scope));
  await requested.promise;
  const stop=manager.stopStatusProjection();
  delivered.resolve();
  await Promise.all([start,stop]);
  assert.deepEqual(manager.getSnapshot().statusProjection,{phase:'close_pending',records:[],canStop:true});
  await manager.refreshSession();
  await manager.startStatusProjection(JSON.stringify({...scope,scope_id:'other'}));
  assert.deepEqual(manager.getSnapshot().statusProjection,{phase:'close_pending',records:[],canStop:true});
  await manager.stopStatusProjection();
  assert.deepEqual(calls,['create','replay',['read','original'],['close','original','1'],['read','original']]);
  assert.deepEqual(manager.getSnapshot().statusProjection,{phase:'idle',records:[]});
});

test('订阅传输异常清理会话与来源视图，保留服务端结果未知提示',async()=>{
  const {manager,scope,calls,requested,delivered}=await fixture({transportFailure:true});
  const start=manager.startStatusProjection(JSON.stringify(scope));
  await requested.promise;delivered.resolve();await start;
  const state=manager.getSnapshot();
  assert.equal(state.session,null);assert.equal(state.notice,'subscription_unconfirmed');
  assert.deepEqual(state.statusProjection,{phase:'idle',records:[]});assert.deepEqual(calls,['create']);
});

test('创建结果未知且服务端禁止重试时保留提示，停止和切换范围均不重发',async()=>{
  const {manager,scope,calls,requested,delivered}=await fixture({loseCreate:true,retryAction:'do_not_retry'});
  const start=manager.startStatusProjection(JSON.stringify(scope));
  await requested.promise;delivered.resolve();await start;
  assert.equal(manager.getSnapshot().statusProjection.phase,'create_unknown');
  await manager.stopStatusProjection();
  await manager.startStatusProjection(JSON.stringify({...scope,scope_id:'other'}));
  assert.deepEqual(manager.getSnapshot().statusProjection,{phase:'create_unknown',records:[]});
  assert.deepEqual(calls,['create']);
});
