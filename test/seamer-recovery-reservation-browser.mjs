import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';

const config=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const {chromium}=createRequire(import.meta.url)(config.playwright);
const browser=await chromium.launch({executablePath:config.browser,headless:true,
 args:['--ignore-certificate-errors-spki-list='+config.spkis.join(',')]});
try{
 const page=await browser.newPage({locale:'zh-CN',viewport:{width:1000,height:840}});
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 const {run_id,execution_id,stepDecision}=config.query;
 const runUrl=config.seamerOrigin+'/api/v1/runs/'+run_id;
 const submissions=[],trace=[];
 page.on('response',r=>{if(r.request().resourceType()==='fetch')trace.push([r.request().method(),new URL(r.url()).pathname,r.status()]);});
 page.on('request',request=>{if(request.url()===runUrl+'/resume')submissions.push(request);});
 const landing=await page.goto(config.origin);assert.equal(landing.status(),200);
 await page.getByLabel('用户名',{exact:true}).fill('role.test');
 await page.getByLabel('密码',{exact:true}).fill('Synthetic-role-password-123');
 await page.getByRole('button',{name:'登录',exact:true}).click();
 await page.getByRole('button',{name:'自动化',exact:true}).click();
 const pane=page.getByRole('region',{name:'运行状态'});
 await pane.locator('#run-id').fill(run_id);
 await pane.getByRole('button',{name:'查询运行',exact:true}).click();
 if(config.query.settlement){
  const panel=pane.getByRole('region',{name:'重新审阅结算'});
  const [read]=await Promise.all([page.waitForResponse(r=>r.url()===runUrl+'/settlement/review'&&r.request().method()==='POST'),
   panel.getByRole('button',{name:'重新审阅结算'}).click()]);
  assert.equal(read.status(),200,await read.text());
  const plan=await read.json();assert.equal(plan.execution_id,execution_id);
  assert.equal(plan.steps.length,1);assert.ok(plan.steps[0].release_digest);
  await panel.getByText(plan.steps[0].release_digest,{exact:true}).waitFor();
  const [saved]=await Promise.all([page.waitForResponse(r=>r.url()===runUrl+'/settlement'&&r.request().method()==='POST'),
   panel.getByRole('button',{name:'仅提交业务状态'}).click()]);
  assert.equal(saved.status(),200,await saved.text());const receipt=await saved.json();
  assert.equal(receipt.execution_id,execution_id);assert.equal(receipt.run_id,run_id);
  assert.ok(await saved.request().headerValue('x-csrf-token'));assert.equal(await saved.request().headerValue('cookie'),null);
  assert.equal(saved.request().postDataJSON().review_digest,plan.review_digest);
  await pane.getByRole('status').filter({hasText:execution_id}).waitFor();
  assert.equal(submissions.length,0);assert.deepEqual(errors,[]);
  console.log(JSON.stringify(receipt));
 }else{
 const review=pane.getByRole('region',{name:'查看恢复计划'});
 const waiting=page.waitForResponse(r=>r.request().method()==='GET'&&r.url().startsWith(runUrl+'/executions/'+execution_id+'/recovery-review?'));
 await review.getByRole('button',{name:'查看恢复计划'}).click();
 const result=await waiting;assert.equal(result.status(),200);const plan=await result.json();
 assert.deepEqual(plan.blockers,[]);assert.equal(plan.steps[0].decision,stepDecision);
 const button=review.getByRole('button',{name:'确认并预留恢复'});
 await button.waitFor({timeout:8000}).catch(err=>{throw new Error('confirmation unavailable '+JSON.stringify(trace),{cause:err});});
 const [response]=await Promise.all([
  page.waitForResponse(r=>r.request().method()==='POST'&&r.url()===runUrl+'/resume',{timeout:12000}),
  button.click()
 ]).catch(err=>{throw new Error('confirmation request missing '+JSON.stringify(trace),{cause:err});});
 const receipt=await response.json();
 assert.equal(response.status(),202,JSON.stringify(receipt));assert.equal(receipt.prior_execution_id,execution_id);
 assert.equal(receipt.run_id,run_id);assert.equal(receipt.state,'reserved');
 const request=response.request();assert.equal(await request.headerValue('cookie'),null);
 assert.ok(await request.headerValue('x-csrf-token'));assert.equal(request.postDataJSON().review_digest,plan.review_digest);
 assert.equal(submissions.filter(r=>r.method()==='POST').length,1);
 const status=pane.getByRole('status').filter({hasText:receipt.operation_id});
 await status.waitFor();fs.mkdirSync(config.output,{recursive:true});await status.screenshot({path:path.join(config.output,'recovery-reservation.png')});
 assert.deepEqual(errors,[]);console.log(JSON.stringify(receipt));
 }
}finally{await browser.close();}
