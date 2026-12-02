import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {contractSelection as selection,createBrowserSessionClient} from '@leafseamer/sdk';
import {startGuiFixture} from '../../leafseamer-controller/test/gui-browser-fixture.mjs';
import {browserFetch} from '../../leafseamer-controller/test/https-auth-fixture.mjs';
import {commandRecord} from './command-view-fixture.mjs';

// 实际浏览器、HTTPS、人员认证及token；命令和证据响应为显式合成路由。
const root=fileURLToPath(new URL('../',import.meta.url));
if(process.argv.length!==4)throw new Error('browser_check_arguments');
const {chromium}=createRequire(import.meta.url)(path.resolve(process.argv[2]));
const output=path.join(root,'logs/gui-command');fs.mkdirSync(output,{recursive:true});
const fixture=await startGuiFixture(root,{commandPermissions:true});let browser,page;
const errors=[],expectedErrors=[],checks=[],requests=[],commandWrites=[];let expectedStatus=null;
try {
  browser=await chromium.launch({executablePath:path.resolve(process.argv[3]),headless:true,args:['--ignore-certificate-errors-spki-list='+fixture.spki]});
  const context=await browser.newContext({viewport:{width:1440,height:900},locale:'zh-CN'});page=await context.newPage();
  page.on('request',request=>{
    const target=new URL(request.url());
    if(request.method()==='POST'&&target.pathname==='/api/v1/commands')commandWrites.push(target.pathname);
  });
  page.on('requestfailed',request=>errors.push(request.url()+': '+request.failure()?.errorText));
  page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{
    if(m.type()!=='error')return;
    if(expectedStatus && m.text().includes('status of '+expectedStatus) && m.location().url.startsWith(fixture.origin+'/api/v1/commands/')) expectedErrors.push(m.text());
    else errors.push(m.text());
  });
  const scope={authority_service_id:fixture.identity.service_id,database_instance_id:fixture.identity.database_instance_id};
  // 在隔离账户自己的命名空间内构造旧版记录，查原使用真实服务与只读命令权限。
  const setup=createBrowserSessionClient({baseUrl:fixture.origin,fetchImpl:browserFetch(fixture.certificate).fetchImpl});
  assert.equal((await setup.login(fixture.login)).status,'201');
  assert.equal((await setup.issueToken({audience:scope.authority_service_id,requested_scopes:['request.create','command.read']})).status,'201');
  const issued=await setup.createRequestContext({audience:scope.authority_service_id,operations:['lookupCommandAdmission'],ttl_ms:60000,max_unique_requests:1});
  assert.equal(issued.status,'201');
  const namespace=issued.body.data;
  await setup.logout();
  const record=commandRecord(scope);record.evidence_index.total='2';
  const headers={'Content-Type':'application/json','X-LeafSeamer-Contract':selection.contract_id,'X-LeafSeamer-Contract-Digest':selection.contract_digest,'Cache-Control':'no-store'};
  let denyEvidence=false;
  await page.route('**/api/v1/commands/**',async route=>{
    const url=new URL(route.request().url());requests.push({method:route.request().method(),path:url.pathname,query:Object.fromEntries(url.searchParams)});
    if(!url.pathname.startsWith('/api/v1/commands/'+record.command_id)){await route.continue();return;}
    if(url.pathname.endsWith('/evidence')){
      if(denyEvidence){await route.fulfill({status:503,body:''});return;}
      const index=url.searchParams.has('cursor')?1:0,source_ref={id:'synthetic-evidence-'+index,revision:'1',digest:'sha256:'+'b'.repeat(64)};
      const item={scope,command_id:record.command_id,source_ref,kind:'invalidation',view_digest:source_ref.digest,
        body:{invalidation_id:source_ref.id,scope,command_id:record.command_id,subject_ref:record.state_ref,reason_code:'synthetic_invalidation',protection_ref:source_ref}};
      await route.fulfill({status:200,headers,body:JSON.stringify({scope,command_id:record.command_id,...record.evidence_index,offset:String(index),items:[item],next_cursor:index===0?'synthetic_next_page':null,page_digest:source_ref.digest})});
    } else await route.fulfill({status:200,headers,body:JSON.stringify({view:'current',record})});
  });
  const navigation=await page.goto(fixture.origin);assert.equal(navigation.status(),200);
  await page.getByRole('heading',{name:'登录工作台',exact:true}).waitFor();
  fs.writeFileSync(path.join(output,'navigation.json'),JSON.stringify({url:page.url(),headers:await navigation.allHeaders(),html:await page.content()},null,2));
  assert.equal(await page.title(),'LeafSeamer');assert.equal(new URL(page.url()).origin,fixture.origin);
  const initialControl=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname.endsWith('/control'));
  await page.getByLabel('用户名',{exact:true}).fill(fixture.login.login);await page.getByLabel('密码',{exact:true}).fill(fixture.login.password);
  await page.getByRole('button',{name:'登录',exact:true}).click();await page.getByText('保护中',{exact:true}).waitFor();
  const controlResponse=await initialControl,control=await controlResponse.json();
  record.target.device_id=record.policy.device_id=control.device_id;
  const controlRoute=controlResponse.url();
  await page.route(controlRoute, route=>route.fulfill({status:200,headers,body:JSON.stringify({...control,
    in_flight_command_ids:['in_flight_test'],unresolved_command_ids:[record.command_id]})}));
  await page.getByRole('button',{name:'刷新',exact:true}).click();
  await page.getByLabel('在途命令 (1)',{exact:true}).click();
  await page.getByRole('button',{name:'in_flight_test',exact:true}).waitFor();
  await page.getByLabel('未决命令 (1)',{exact:true}).click();
  await page.getByRole('button',{name:record.command_id,exact:true}).click();
  await page.getByRole('heading',{name:'命令详情',exact:true}).waitFor();
  assert.equal(requests.at(-1).path,'/api/v1/commands/'+record.command_id);
  await page.unroute(controlRoute);
  checks.push('从设备控制记录展开在途与未决命令，打开对应设备的命令详情');
  expectedStatus=404;
  await page.getByLabel('命令标识',{exact:true}).fill('missing-command');await page.getByRole('button',{name:'查询',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'未找到该记录。'}).waitFor();expectedStatus=null;
  assert.equal(await page.getByRole('heading',{name:'命令详情',exact:true}).count(),0);checks.push('真实HTTPS命令查询返回404，不展示旧详情');
  await page.getByLabel('命令标识',{exact:true}).fill(record.command_id);await page.getByRole('button',{name:'查询',exact:true}).click();
  await page.getByText('无可信参考时间',{exact:true}).waitFor();await page.getByText('排队中',{exact:true}).waitFor();checks.push('实际认证后SDK校验合成命令；null时间与排队状态如实展示');
  await page.getByText('此修订尚无执行尝试记录。',{exact:true}).waitFor();
  await page.getByRole('button',{name:'读取证据',exact:true}).click();await page.getByText('证据范围 1–1 / 2',{exact:true}).waitFor();
  await page.locator('summary').click();await page.getByText('synthetic_invalidation',{exact:false}).waitFor();
  await page.screenshot({path:path.join(output,'desktop.png'),fullPage:true});
  await page.getByRole('button',{name:'下一页证据',exact:true}).click();await page.getByText('证据范围 2–2 / 2',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'下一页证据',exact:true}).count(),0);
  assert(requests.filter(r=>r.path.endsWith('/evidence')).every(r=>r.query.state_revision==='1'));checks.push('证据明细与固定修订逐页读取');
  await page.getByRole('button',{name:'English',exact:true}).click();await page.getByRole('heading',{name:'Command records',exact:true}).waitFor();
  await page.getByText('No trusted reference time',{exact:true}).waitFor();
  const attemptId='attempt_test',stamp='2026-10-01T10:12:00.000Z';
  record.state.phase='awaiting_evidence';record.state.effect_status='possible';record.state.attempt_ids=[attemptId];
  const exit=(id,time,requests)=>({exit_ref:{...record.state_ref,id},worker_boot_id:'worker_test',
    ipc_session_id:'ipc_test',device_session_id:'session_'+id,clock_domain_id:'clock_test',
    descriptor_digest:record.state_ref.digest,send_started_at:time,protocol_request_ids:requests});
  record.attempts=[{attempt_id:attemptId,ordinal:1,prepared_state_ref:record.state_ref,outcome:'pending',evidence_refs:[],
    packet_refs:[{packet_id:'packet_test',packet_digest:record.state_ref.digest}],
    exits:[exit('first_exit',stamp,['request_one','request_two']),exit('second_exit',null,[])]}];
  await page.getByRole('button',{name:'Look up',exact:true}).click();
  const attempts=page.getByRole('region',{name:'Execution attempts'});
  await attempts.locator('summary').click();
  const first=attempts.locator('section').filter({has:page.getByRole('heading',{name:'Dispatch exit · first_exit',exact:true})});
  await first.getByText(stamp,{exact:true}).waitFor();
  assert.deepEqual(await first.locator('li').allTextContents(),['request_one','request_two']);
  const second=attempts.locator('section').filter({has:page.getByRole('heading',{name:'Dispatch exit · second_exit',exact:true})});
  await second.getByText('No send start time recorded',{exact:true}).waitFor();
  await second.getByText('No protocol request IDs recorded',{exact:true}).waitFor();
  checks.push('同一尝试的两个出口分别呈现协议请求和缺失时间');
  await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'Switch theme',exact:true}).click();
  assert.equal(await page.locator('.app').getAttribute('data-theme'),'dark');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:path.join(output,'mobile.png'),fullPage:true});checks.push('英文、深色和390像素窄屏无横向溢出');
  assert.deepEqual(errors,[]);assert.equal(await page.locator('vite-error-overlay').count(),0);
  expectedStatus=503;denyEvidence=true;await page.getByRole('button',{name:'Read evidence',exact:true}).click();await page.getByRole('heading',{name:'Sign in to your workspace',exact:true}).waitFor();
  assert.equal(await page.getByRole('heading',{name:'Command details',exact:true}).count(),0);checks.push('无效证据响应清理会话和旧命令视图');
  assert(requests.every(r=>r.method==='GET'));
  const signingIn=page.waitForResponse(r=>new URL(r.url()).pathname==='/auth/sessions'&&r.request().method()==='POST');
  await page.getByLabel('Username',{exact:true}).fill(fixture.login.login);
  await page.getByLabel('Password',{exact:true}).fill(fixture.login.password);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  const {data:person}=await (await signingIn).json();
  const {issuer_id,issuer_epoch,principal_id}=person;
  assert.equal(principal_id,namespace.principal_id);
  const identity={key:{target_scope:scope,issuer_id,issuer_epoch,principal_id,request_epoch:namespace.context_epoch,operation_id:'createCommand',
    idempotency_key:crypto.randomUUID()},request_digest:'sha256:'+'b'.repeat(64)};
  const saved={device_id:'offline-obs',identity};
  const key='leafseamer.obs-command.v1:'+JSON.stringify([scope.authority_service_id,scope.database_instance_id,issuer_id,issuer_epoch,principal_id]);
  await page.evaluate(({key,saved})=>sessionStorage.setItem(key,JSON.stringify(saved)),{key,saved});
  await page.getByRole('button',{name:'Current session',exact:true}).click();
  const refreshed=page.waitForResponse(r=>new URL(r.url()).pathname==='/auth/sessions/refresh');
  await page.getByRole('button',{name:'Renew session',exact:true}).click();
  assert.equal((await refreshed).status(),200);
  await page.getByRole('button',{name:'Command records',exact:true}).click();
  const pending=page.getByRole('region',{name:'OBS switch request',exact:true});
  await pending.getByText('Logical ID · offline-obs',{exact:true}).waitFor();
  const lookup=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/commands/lookup');
  await pending.getByRole('button',{name:'Look up switch result',exact:true}).click();
  const result=await lookup;
  assert.equal(result.status(),200);
  assert.deepEqual(result.request().postDataJSON(),identity);
  assert.deepEqual(await result.json(),{state:'not_found',adjudication:null});
  await pending.getByRole('status').filter({hasText:'Its lookup identity is retained.'}).waitFor();
  assert.deepEqual(await page.evaluate(key=>JSON.parse(sessionStorage.getItem(key)),key),saved);
  assert.equal(requests.filter(r=>r.method==='POST').length,1);
  assert.deepEqual(commandWrites,[]);
  await page.screenshot({path:path.join(output,'offline-obs-request.png')});
  checks.push('设备未选中时在命令记录恢复旧版 OBS 请求，按原身份查回真实未找到结果');
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(output,'browser-results.json'),JSON.stringify({origin:fixture.origin,checks,requests,errors,expectedErrors,command_responses:'synthetic_success_and_real_not_found',authentication:'real_https_sqlite',real_device:false},null,2)+'\n');
  console.log(JSON.stringify({checks:checks.length,errors:errors.length,command_responses:'synthetic_success_and_real_not_found'}));
} catch(error) {
  fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({error:String(error.stack),url:page?.url(),errors,html:await page?.content().catch(()=>null)},null,2));
  await page?.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});throw error;
} finally {await browser?.close();await fixture.close();}
