import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';

const config=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
for(const name of ['playwright','browser','output'])assert.ok(path.isAbsolute(config[name]),name);
const {chromium}=createRequire(import.meta.url)(config.playwright);
const browser=await chromium.launch({executablePath:config.browser,headless:true,
 args:['--ignore-certificate-errors-spki-list='+config.spkis.join(',')]});
fs.mkdirSync(config.output,{recursive:true});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000},locale:'zh-CN'});
 const errors=[];
 const createUrl=config.seamerOrigin+'/api/v1/runs';
 const createPosts=[];
 let dropResponse=false;
 page.on('request',request=>{
  if(request.method()==='POST'&&request.url()===createUrl)createPosts.push(request.postDataJSON());
 });
 page.on('pageerror',error=>errors.push(error.message));
 page.on('console',message=>{
  const url=message.location().url;
  if(['error','warning'].includes(message.type())&&!url.endsWith('/favicon.ico')&&
   !(dropResponse&&url===createUrl&&/ERR_FAILED|Failed to fetch/.test(message.text())))errors.push(message.text());
 });
 async function login(){
  await page.getByRole('heading',{name:'登录工作台',exact:true}).waitFor();
  await page.getByLabel('用户名',{exact:true}).fill('role.test');
  await page.getByLabel('密码',{exact:true}).fill('Synthetic-role-password-123');
  await page.getByRole('button',{name:'登录',exact:true}).click();
  await page.getByRole('button',{name:'退出登录',exact:true}).waitFor();
  await page.getByRole('button',{name:'自动化',exact:true}).click();
 }
 const landing=await page.goto(config.origin);
 assert.equal(landing.status(),200);
 assert.equal(new URL(page.url()).origin,config.origin);
 assert.match(await page.title(),/LeafSeamer/);
 assert.equal(await page.locator('vite-error-overlay').count(),0);
 await login();
 const region=page.getByRole('region',{name:'运行状态'});
 await region.locator('#run-definition-id').fill(config.run.definition_id);
 const slotRead=page.waitForResponse(response=>response.request().method()==='GET'&&
  response.url()===config.seamerOrigin+'/api/v1/definitions/'+config.run.definition_id+'/activation-slot');
 await region.getByRole('button',{name:'按定义查询当前运行',exact:true}).click();
 const slotResponse=await slotRead;
 assert.equal(slotResponse.status(),200);
 const slot=await slotResponse.json();
 assert.equal(slot.definition_id,config.run.definition_id);
 assert.equal(slot.active_run_id,null);
 assert.equal(await slotResponse.request().headerValue('cookie'),null);
 await region.getByText('当前没有运行占用此定义。',{exact:true}).waitFor();
 await region.getByText(slot.definition_id,{exact:true}).waitFor();
 await page.setViewportSize({width:390,height:844});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await region.screenshot({path:path.join(config.output,'activation-slot-mobile.png')});
 await page.setViewportSize({width:1440,height:1000});
 await region.getByLabel('运行标识').fill(config.run.run_id);
 const matching=page.waitForResponse(response=>response.request().method()==='GET'&&
  response.url()===config.seamerOrigin+'/api/v1/runs/'+config.run.run_id);
 await region.getByRole('button',{name:'查询运行'}).click();
 const response=await matching;
 assert.equal(response.status(),200);
 assert.deepEqual(await response.json(),config.run);
 assert.equal(await response.request().headerValue('cookie'),null);
 await region.getByText('未布防',{exact:true}).waitFor();
 await region.getByText('不具备',{exact:true}).waitFor();
 await region.getByText(config.run.definition_id,{exact:true}).waitFor();
 const sequence=(section,label)=>section.locator('div.fact').filter({has:page.getByText(label,{exact:true})}).locator('dd');
 assert.equal(await sequence(region,'最近接收序号').innerText(),config.run.last_receive_seq);
 const versionUrl=config.seamerOrigin+'/api/v1/definitions/'+config.run.definition_id+'/versions/'+config.run.definition_version;
 const artifactRead=page.waitForResponse(result=>result.url()===versionUrl+'/artifact'&&result.request().method()==='GET');
 const programRead=page.waitForResponse(result=>result.url()===versionUrl+'/program'&&result.request().method()==='GET');
 await region.getByRole('button',{name:'核验此运行的发布版本'}).click();
 const artifactResponse=await artifactRead;
 assert.equal(artifactResponse.status(),200);
 const programResponse=await programRead;
 assert.equal(programResponse.status(),200);
 const {program}=await programResponse.json();
 const artifact=await artifactResponse.json();
 assert.equal(artifact.manifest_digest,config.run.artifact_ref.digest);
 await region.getByText(artifact.program_digest,{exact:true}).waitFor();
 const steps=region.locator('details').filter({has:page.getByText('查看此版本定义的步骤',{exact:true})});
 await steps.locator('summary').click();
 const definedSteps=program.kind==='rule'?program.groups.flatMap(group=>group.steps):
  program.transitions.flatMap(t=>[...t.exit,...t.transition,...t.enter]);
 assert.ok(definedSteps.length>0);
 assert.deepEqual(await steps.locator('li > code:first-child').allTextContents(),definedSteps.map(step=>step.step_id));
 await page.setViewportSize({width:390,height:844});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await steps.screenshot({path:path.join(config.output,'run-program-steps-mobile.png')});
 await page.setViewportSize({width:1440,height:1000});
 await region.screenshot({path:path.join(config.output,'verified-run-publication.png')});
 assert.equal(await page.getByRole('button',{name:'从此版本创建未布防运行'}).count(),0);

 const programUrl=versionUrl+'/program';
 await page.route(programUrl,async route=>{
  const original=await route.fetch();
  const compiled=await original.json();
  compiled.graph_digest='sha256:'+('0'.repeat(64)===compiled.graph_digest.slice(7)?'1':'0').repeat(64);
  const body=JSON.stringify(compiled);
  await route.fulfill({status:200,headers:{...original.headers(),'content-length':String(Buffer.byteLength(body))},body});
 });
 try{
  await region.getByRole('button',{name:'核验此运行的发布版本'}).click();
  await page.getByText('响应或服务身份不兼容，已停止本次读取。',{exact:true}).waitFor();
  assert.equal(await steps.count(),0);
  assert.equal(await region.getByText(artifact.program_digest,{exact:true}).count(),0);
 }finally{await page.unroute(programUrl);}

 // Display coverage for a paused state machine in addition to the live disarmed run above.
 const runUrl=config.seamerOrigin+'/api/v1/runs/'+config.run.run_id;
 const holdId='hold.'+'a'.repeat(90);
 await page.route(runUrl,async route=>{
  const original=await route.fetch();
  assert.equal(original.status(),200);
  const body=JSON.stringify({...await original.json(),lifecycle:'paused',active_operation_id:'operation.fixture',
   last_receive_seq:'9007199254740993',business_state:{state_id:'scene.wait',revision:'3'},pause_latches:[holdId,'decision.fixture']});
  await route.fulfill({status:200,headers:{...original.headers(),'content-length':String(Buffer.byteLength(body))},body});
 });
 try{
  await region.locator('#run-id').fill('another-run');
  await region.getByRole('button',{name:'读取当前运行',exact:true}).click();
  await region.getByText('scene.wait',{exact:true}).waitFor({timeout:7000}).catch(async error=>{
   throw new Error('Paused view: '+JSON.stringify({notice:await page.getByRole('alert').allTextContents(),errors}),{cause:error});
  });
  await region.getByText('operation.fixture',{exact:true}).waitFor();
  assert.equal(await steps.count(),0);
  assert.equal(await region.locator('#run-id').inputValue(),config.run.run_id);
  assert.equal(await sequence(region,'最近接收序号').innerText(),'9007199254740993');
  assert.equal(await region.getByText(artifact.program_digest,{exact:true}).count(),0);
  await region.getByText('查看暂停锁存标识',{exact:true}).press('Enter');
  await region.getByText(holdId,{exact:true}).waitFor();
  await region.getByText('decision.fixture',{exact:true}).waitFor();
  await page.getByRole('button',{name:'English',exact:true}).click();
  await page.setViewportSize({width:390,height:844});
  const paused=page.getByRole('region',{name:'Run status'});
  await paused.getByText('View pause latch IDs',{exact:true}).waitFor();
  assert.equal(await sequence(paused,'Last receive sequence').innerText(),'9007199254740993');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await paused.screenshot({path:path.join(config.output,'paused-run-mobile.png')});
  await page.getByRole('button',{name:'简体中文',exact:true}).click();
  await page.setViewportSize({width:1440,height:1000});
 }finally{await page.unroute(runUrl);}

 await page.locator('#publication-definition').fill(config.run.definition_id);
 await page.locator('#publication-version').fill(config.run.definition_version);
 await page.getByRole('button',{name:'读取发布版本',exact:true}).click();
 const create=page.getByRole('button',{name:'从此版本创建未布防运行',exact:true});
 const posted=page.waitForResponse(result=>result.request().method()==='POST'&&result.url()===createUrl);
 await create.click();
 const creation=await posted;
 assert.equal(creation.status(),201);
 const created=await creation.json();
 assert.notEqual(created.run_id,config.run.run_id);
 assert.equal(created.definition_id,config.run.definition_id);
 assert.equal(created.definition_version,config.run.definition_version);
 assert.deepEqual(created.artifact_ref,config.run.artifact_ref);
 assert.equal(created.lifecycle,'disarmed');
 assert.equal(created.dispatch_eligible,false);
 assert.equal(await creation.request().headerValue('cookie'),null);
 await page.getByRole('link',{name:created.run_id,exact:true}).waitFor();
 await region.getByText('创建回执',{exact:false}).waitFor();
 await page.screenshot({path:path.join(config.output,'run-desktop.png')});

 const readCreated=page.waitForResponse(result=>result.request().method()==='GET'&&result.url()===createUrl+'/'+created.run_id);
 await region.getByRole('button',{name:'读取当前运行',exact:true}).click();
 const current=await readCreated;
 assert.equal(current.status(),200);
 assert.deepEqual(await current.json(),created);
 await region.getByText(created.run_id,{exact:true}).waitFor();

 let lost;
 await page.route(createUrl,async route=>{
  if(route.request().method()!=='POST'){await route.continue();return;}
  const committed=await route.fetch().catch(()=>{throw new Error('转发测试 POST 到 Seamer HTTPS 入口失败');});
  assert.equal(committed.status(),201);
  lost=await committed.json();
  dropResponse=true;
  await route.abort('failed');
 });
 await create.click();
 await page.getByRole('heading',{name:'登录工作台',exact:true}).waitFor();
 assert.ok(lost);
 assert.notEqual(lost.run_id,created.run_id);
 await page.unroute(createUrl);
 await page.reload();
 await login();
 const lookupUrl=config.seamerOrigin+'/api/v1/automation-requests/lookup';
 const lookedUp=page.waitForResponse(result=>result.request().method()==='POST'&&result.url()===lookupUrl);
 await page.getByRole('button',{name:'查询原请求',exact:true}).click();
 const recovered=await lookedUp;
 assert.equal(recovered.status(),200);
 assert.deepEqual(recovered.request().postDataJSON(),{...createPosts[1].context,operation_id:'createRun'});
 assert.deepEqual((await recovered.json()).result,{kind:'RunRecord',value:lost});
 await region.getByText(lost.run_id,{exact:true}).waitFor();
 await region.getByText('创建回执',{exact:false}).waitFor();
 assert.equal(createPosts.length,2);
 assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).filter(key=>key.startsWith('leafseamer.draft-request.v1:')).length),0);

 await page.getByRole('button',{name:'English',exact:true}).click();
 await page.setViewportSize({width:390,height:844});
 const english=page.getByRole('region',{name:'Run status'});
 await english.getByText('Disarmed',{exact:true}).waitFor();
 assert.equal(await sequence(english,'Last receive sequence').innerText(),lost.last_receive_seq);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await english.screenshot({path:path.join(config.output,'run-mobile.png')});
 await page.getByRole('button',{name:'Sign out',exact:true}).click();
 await page.getByRole('heading',{name:'Sign in to your workspace',exact:true}).waitFor();
 assert.equal(await english.count(),0);
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({browser:'Edge',https:true,viewports:[1440,390],authoritative_run_read:true,created_and_recovered:true,cleared_after_logout:true}));
}finally{await browser.close();}
