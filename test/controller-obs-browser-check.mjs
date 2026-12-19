import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';

const {chromium}=createRequire(import.meta.url)(path.resolve(process.argv[2]));
const input=JSON.parse(await fs.readFile(process.argv[4],'utf8'));
const origin=new URL(input.origin),output=input.artifact_directory;
assert.equal(origin.protocol,'https:');assert.equal(origin.hostname,'127.0.0.1');assert.ok(path.isAbsolute(output));
await fs.mkdir(output,{recursive:true});
async function waitMarker(file,ms=25000){
  const until=performance.now()+ms;
  do{
    try{await fs.access(file);return;}catch(error){if(error.code!=='ENOENT')throw error;}
    await delay(20);
  }while(performance.now()<until);
  throw new Error('OBS browser marker timeout: '+path.basename(file));
}
async function marker(file,body='ready'){
  const temporary=file+'.tmp';await fs.writeFile(temporary,body);await fs.rename(temporary,file);
}
const errors=[],commands=[];let browser,page,expectUnavailable=false;
async function login(){
  await page.getByRole('heading',{name:'登录工作台',exact:true}).waitFor();
  await page.getByLabel('用户名',{exact:true}).fill('role.test');
  await page.getByLabel('密码',{exact:true}).fill('Synthetic-role-password-123');
  await page.getByRole('button',{name:'登录',exact:true}).click();
}
async function rejectLostRequest(pane,send){
  let original;
  await page.route(url=>url.pathname==='/api/v1/commands',async route=>{
    if(route.request().method()!=='POST')return route.continue();
    original=route.request().postDataJSON();await route.abort('failed');
  },{times:1});
  await send.click();await login();
  const reply=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/commands/lookup');
  await pane.getByRole('button',{name:'查询切换结果',exact:true}).click();
  assert.deepEqual(await ((await reply).json()),{state:'not_found',adjudication:null});
  await pane.getByRole('button',{name:'阻止原请求受理',exact:true}).click();
  await pane.getByRole('button',{name:'保留原请求',exact:true}).click();
  assert.equal(await pane.getByRole('button',{name:'确认阻止受理',exact:true}).count(),0);
  await pane.getByRole('button',{name:'阻止原请求受理',exact:true}).click();
  const refusal=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/commands/reject');
  await pane.getByRole('button',{name:'确认阻止受理',exact:true}).click();
  const response=await refusal;assert.equal(response.status(),200);
  const body=await response.json(),{context_id,idempotency_key,correlation_id,...content}=original,posted=response.request().postDataJSON();
  assert.deepEqual(posted.content,content);assert.equal(posted.identity.key.idempotency_key,idempotency_key);
  assert.equal(body.decision,'rejected');assert.equal(body.command_ref,null);assert.deepEqual(body.identity,posted.identity);
  await pane.getByRole('status').filter({hasText:'原请求已被拒绝。'}).waitFor();
  await marker(input.submitted,JSON.stringify({body:original,response:{status:200,body}}));
  await waitMarker(input.settled);
  await pane.screenshot({path:path.join(output,'obs-admission-rejected.png'),timeout:10000});
  await pane.getByRole('button',{name:'关闭已结束的切换记录',exact:true}).click();
  await pane.getByText('原请求已被拒绝。',{exact:true}).waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>Object.keys(sessionStorage).filter(key=>key.startsWith('leafseamer.obs-command.v1:'))),[]);
}
async function changeControl(acquire){
  const pane=page.getByRole('region',{name:'人员控制',exact:true});
  await pane.getByLabel('操作原因',{exact:true}).fill(acquire?'核对当前 OBS 目录':'完成目录核对');
  await pane.getByRole('button',{name:acquire?'准备接管':'准备释放',exact:true}).click();
  await pane.locator('[data-control-phase="prepared"]').waitFor();
  const accepted=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(acquire?'/control/acquire':'/control/release'));
  await pane.getByRole('button',{name:'确认提交',exact:true}).click();
  assert.equal((await accepted).status(),202);
  for(let attempt=0;attempt<20;attempt++){
    const queried=page.waitForResponse(r=>new URL(r.url()).pathname.includes('/control-operations/'));
    await pane.getByRole('button',{name:'查询原操作',exact:true}).click();
    const response=await queried;
    assert.equal(response.status(),200);
    const operation=await response.json();
    if(operation.state==='effective'){
      assert.equal(operation.kind,acquire?'acquire':'release');
      await pane.locator('[data-control-state="effective"]').waitFor();
      await pane.getByRole('button',{name:'关闭已确认记录',exact:true}).click();
      return;
    }
    assert.equal(operation.state,'pending');await delay(100);
  }
  assert.fail('obs_control_not_effective');
}
async function run(){
  browser=await chromium.launch({executablePath:path.resolve(process.argv[3]),headless:true,args:['--ignore-certificate-errors-spki-list='+input.spki]});
  page=await (await browser.newContext({viewport:{width:1440,height:950},locale:'zh-CN'})).newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',event=>{
    if(!['error','warning'].includes(event.type()))return;
    const url=event.location().url, message=event.text();
    if(url.endsWith('/favicon.ico')&&message.includes('404'))return;
    if(expectUnavailable&&url.endsWith('/capabilities')&&message.includes('503'))return;
    if(input.recovery&&url.endsWith('/api/v1/commands')&&message.includes('ERR_FAILED'))return;
    errors.push(message);
  });
  page.on('request',request=>{
    const url=new URL(request.url());assert.equal(url.origin,origin.origin);
    if(url.pathname==='/api/v1/commands'&&request.method()==='POST')commands.push(request);
  });
  assert.equal((await page.goto(origin.href)).status(),200);assert.equal(await page.title(),'LeafSeamer');
  const loginReply=page.waitForResponse(r=>new URL(r.url()).pathname==='/auth/sessions');
  await login();
  const {data:{principal_id,session_id}}=await (await loginReply).json();
  const pane=page.getByRole('region',{name:'OBS 场景',exact:true});await pane.waitFor();
  assert.equal(await page.getByText('服务尚未就绪', {exact:false}).count(),0);
  const read=pane.getByRole('button',{name:'读取场景状态',exact:true}),select=pane.getByLabel('目标场景',{exact:true}),send=pane.getByRole('button',{name:'切换节目场景',exact:true});
  const readStatus=async()=>{const wait=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/scene-catalog'));await read.click();return wait;};
  if(input.installed){
    await changeControl(true);
    await marker(input.acquired);
    await waitMarker(input.started);
  }
  const catalogResponse=await readStatus();assert.equal(catalogResponse.status(),200);
  const {data:catalog}=await catalogResponse.json();
  assert.equal(catalog.status,'unconfirmed');
  await pane.getByText('当前会话的场景目录有待确认。',{exact:true}).waitFor();
  const directory=pane.locator('.scene-catalog').filter({has:page.locator('dl')});
  await directory.getByText(catalog.collection_ref,{exact:true}).waitFor();
  assert.equal(await directory.locator('section').count(),catalog.entries.length);
  for(const entry of catalog.entries){
    const row=directory.locator('section').filter({hasText:entry.scene_id});
    assert.equal(await row.locator('h3').textContent(),entry.display_name);
    await row.getByText(entry.obs_scene_uuid,{exact:true}).waitFor();
  }
  for(const [width,height] of [[1440,1000],[390,844]]){
    await page.setViewportSize({width,height});
    await directory.evaluate(el=>el.scrollIntoView({block:'center'}));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:path.join(output,'obs-catalog-'+width+'.png')});
  }
  await page.setViewportSize({width:1440,height:1000});
  const confirm=pane.getByRole('button',{name:'确认场景目录',exact:true});
  assert.equal(await select.count(),0);assert.ok(await confirm.isDisabled());
  await directory.getByRole('checkbox').check();
  const approval=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/scene-catalog/confirm'));
  await confirm.click();
  const response=await approval;
  assert.equal(response.status(),200);
  const {data:ready}=await response.json(),{request_id}=response.request().postDataJSON();
  assert.deepEqual(ready,{...catalog,status:'ready',binding_revision:'2'});
  if(input.installed&&!input.rebuild&&!input.cut){
    const prepare=pane.getByRole('button',{name:'准备本次切换',exact:true});
    await prepare.waitFor();
    assert.ok(await prepare.isDisabled()&&await send.isDisabled());
    await changeControl(false);
    await pane.getByText('读取当前 OBS 场景目录和控制状态。',{exact:true}).waitFor();
    assert.equal(await select.count(),0);
    assert.equal(await directory.count(),0);
    assert.deepEqual(errors,[]);assert.equal(commands.length,0);
    await marker(input.confirmed,JSON.stringify({ready,actor:{principal_id,session_id,request_id}}));
    console.log(JSON.stringify({browser:'Edge',acquired:true,released:true,commands:0}));
    return;
  }
  await pane.getByText('准备只会开闸。就绪后仍需点击切换节目场景。',{exact:true}).waitFor();
  assert.equal(await confirm.count(),0);
  await marker(input.confirmed,JSON.stringify({ready,actor:{principal_id,session_id,request_id}}));
  assert.equal(await send.isDisabled(),true);assert.equal(commands.length,0);
  const targets=[{display_name:input.scene,scene_id:input.cut?catalog.entries.find(entry=>entry.display_name===input.scene).scene_id:input.scene_id}];
  if(!input.expiry&&!input.recovery&&!input.installed)targets.push(input.original);
  const requests=new Set();
  for(const [index,scene] of targets.entries()){
    const suffix=index===0?'':'.next';
    await waitMarker(input.ready+suffix+'.available');
    assert.equal((await readStatus()).status(),200);
    await select.selectOption({label:scene.display_name});
    const prepare=pane.getByRole('button',{name:'准备本次切换',exact:true});
    assert.ok(await send.isDisabled());
    const preparation=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/scene-catalog/prepare-cut'));
    await prepare.click();
    const preparedResponse=await preparation;
    assert.equal(preparedResponse.status(),200);
    const prepared=await preparedResponse.json();
    assert.equal(prepared.control.gate_state,'ready');
    assert.ok(!requests.has(prepared.request_id));requests.add(prepared.request_id);
    assert.equal(prepared.request_id,preparedResponse.request().postDataJSON().request_id);
    assert.ok(prepared.remaining_ms>0&&prepared.remaining_ms<=5000);
    await pane.getByText('已就绪，剩余',{exact:false}).waitFor();
    assert.ok(await prepare.isDisabled());assert.equal(commands.length,index);
    await marker(input.ready+suffix);
    await waitMarker(input.opened+suffix);
    if(input.expiry){
      await pane.getByText('准备已失效。请先核对控制和连接状态。',{exact:true}).waitFor();
      await pane.getByText('请管理员在受保护的本机管理入口重建 OBS 连接。工作台无法启动设备进程。',{exact:true}).waitFor();
      const gate=page.locator('.device-detail .fact').filter({hasText:'操作闸门'});
      await gate.getByText('尚未读取',{exact:true}).waitFor();
      assert.ok(await send.isDisabled());assert.ok(await prepare.isDisabled());
      assert.equal(commands.length,0);
      await page.screenshot({path:path.join(output,'obs-ready-expired.png')});
    }else if(input.recovery)await rejectLostRequest(pane,send);
    else{
      const responsePromise=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/v1/commands'&&response.request().method()==='POST');
      await send.click();const response=await responsePromise;
      assert.equal(response.status(),202);
      const body=response.request().postDataJSON(),admission=await response.json();
      assert.equal(body.action_id,'obs.program_scene.set');assert.equal(body.origin,'manual');assert.equal(body.parameters.scene_ref.scene_id,scene.scene_id);
      assert.equal(admission.decision,'accepted');assert.equal(commands.length,index+1);
      await marker(input.submitted+suffix,JSON.stringify({body,response:{status:response.status(),body:admission}}));
      if(!input.installed)await waitMarker(input.settled+suffix);
      const commandPath='/api/v1/commands/'+admission.command_ref.object_id;
      let record;
      const until=performance.now()+12000;
      do{
        const readCommand=page.waitForResponse(result=>new URL(result.url()).pathname===commandPath);
        await pane.getByRole('button',{name:'查询切换结果',exact:true}).click();const status=await readCommand;assert.equal(status.status(),200);
        record=(await status.json()).record;
        if(!input.installed||record.state.phase==='finished'&&record.state.resource_status==='clear')break;
        await delay(250);
      }while(performance.now()<until);
      assert.equal(record.state.outcome,'succeeded');assert.equal(record.state.resource_status,'clear');
      await pane.getByText('已结束 · 成功 · 无占用',{exact:true}).waitFor();
      const saved=await page.evaluate(()=>Object.entries(sessionStorage).filter(([key])=>key.startsWith('leafseamer.obs-command.v1:')).map(([,value])=>JSON.parse(value)));
      assert.equal(saved.length,1);assert.deepEqual(Object.keys(saved[0]).sort(),['device_id','identity','rejection']);assert.equal(saved[0].identity.request_digest,admission.identity.request_digest);
      await pane.screenshot({path:path.join(output,'obs-cut-result'+suffix+'.png'),timeout:10000});
      await pane.getByRole('button',{name:'关闭已结束的切换记录',exact:true}).click();
      assert.equal((await readStatus()).status(),200);
      await select.waitFor();assert.equal(await send.isDisabled(),true);assert.equal(commands.length,index+1);
    }
    await marker(input.checked+suffix);
  }
  if(input.installed&&input.cut){
    await changeControl(false);
    assert.deepEqual(errors,[]);assert.equal(commands.length,1);
    console.log(JSON.stringify({browser:'Edge',acquired:true,released:true,commands:1}));
    return;
  }
  if(!input.recovery){
    if(input.rebuild){
      if(input.installed){
        const renewal=page.waitForResponse(r=>new URL(r.url()).pathname==='/auth/sessions/refresh');
        await pane.getByRole('button',{name:'续期会话',exact:true}).click();
        assert.equal((await renewal).status(),200);
        await pane.waitFor({state:'detached'});
        await page.getByRole('button',{name:'刷新',exact:true}).click();
        await changeControl(false);
        await changeControl(true);
        await marker(input.acquired+'.again');
      }
      await waitMarker(input.ready+'.rebuilt');
      const refreshed=await readStatus();
      assert.equal(refreshed.status(),200);
      const replacement=(await refreshed.json()).data;
      assert.equal(replacement.status,'unconfirmed');
      assert.notEqual(replacement.device_session_id,catalog.device_session_id);
      assert.notEqual(replacement.collection_ref,catalog.collection_ref);
      assert.equal(await send.count(),0);
      await directory.getByText(replacement.collection_ref,{exact:true}).waitFor();
      await directory.getByRole('checkbox').check();
      const confirmed=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/scene-catalog/confirm'));
      await confirm.click();assert.equal((await confirmed).status(),200);
      await pane.getByText('准备只会开闸。就绪后仍需点击切换节目场景。',{exact:true}).waitFor();
      assert.equal((await readStatus()).status(),200);
      await select.selectOption({label:input.scene});
      const again=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/scene-catalog/prepare-cut'));
      await pane.getByRole('button',{name:'准备本次切换',exact:true}).click();
      const response=await again;assert.equal(response.status(),200);
      const next=await response.json();
      assert.ok(!requests.has(next.request_id));assert.equal(next.control.gate_state,'ready');
      await pane.getByText('已就绪，剩余',{exact:false}).waitFor();
      assert.equal(commands.length,0);
      await marker(input.checked+'.rebuilt');
      if(input.installed){
        await pane.getByText('准备已失效。请先核对控制和连接状态。',{exact:true}).waitFor();
        await page.getByRole('button',{name:'刷新',exact:true}).click();
        await changeControl(false);
        assert.deepEqual(errors,[]);assert.equal(commands.length,0);
        console.log(JSON.stringify({browser:'Edge',acquired:true,released:true,commands:0,rebuilt:true}));
        return;
      }
    }
    await waitMarker(input.disconnected);
    expectUnavailable=true;
    const unavailable=page.waitForResponse(result=>new URL(result.url()).pathname.endsWith('/capabilities'));
    await read.click();assert.equal((await unavailable).status(),503);
    await pane.getByText('读取当前 OBS 场景目录和控制状态。',{exact:true}).waitFor();assert.equal(await select.count(),0);
    assert.equal(await directory.count(),0);
  }
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.equal(await page.locator('vite-error-overlay').count(),0);
  await page.screenshot({path:path.join(output,input.recovery?'obs-recovery-mobile.png':'obs-disconnected-mobile.png'),fullPage:true,timeout:10000});
  assert.deepEqual(errors,[]);assert.equal(commands.length,input.expiry?0:targets.length);
  const result=input.recovery?{commands:0,rejected:true}:{commands:commands.length,disconnected:503};
  console.log(JSON.stringify({browser:'Edge',command_responses:'real_controller',...result,protected:true}));
}
try{await run();}catch(error){
  await page?.screenshot({path:path.join(output,'obs-browser-failure.png'),fullPage:true,timeout:5000}).catch(()=>{});
  console.error(JSON.stringify({error:String(error.stack),errors,text:await page?.locator('body').innerText({timeout:3000}).catch(()=>null)}));
  process.exitCode=1;
}finally{await browser?.close();}
