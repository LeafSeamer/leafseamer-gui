import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';

const config=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const {chromium}=createRequire(import.meta.url)(config.playwright);
const browser=await chromium.launch({executablePath:config.browser,headless:true,args:['--ignore-certificate-errors-spki-list='+config.spkis.join(',')]});
try{
 const page=await browser.newPage({locale:'zh-CN',viewport:{width:1440,height:1000}});
 page.setDefaultTimeout(8000);
 const errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 const landing=await page.goto(config.origin);
 assert.equal(landing.status(),200);
 await page.getByLabel('用户名',{exact:true}).fill('role.test');
 await page.getByLabel('密码',{exact:true}).fill('Synthetic-role-password-123');
 await page.getByRole('button',{name:'登录',exact:true}).click();
 await page.getByRole('button',{name:'自动化',exact:true}).click();
 const pane=page.getByRole('region',{name:'运行状态'}),{run_id,execution_id,step_id}=config.query;
 await pane.locator('#run-id').fill(run_id);
 await pane.getByRole('button',{name:'查询运行',exact:true}).click();
 const section=pane.getByRole('region',{name:'查询执行步骤结果'});
 await section.getByLabel('执行标识',{exact:true}).fill(execution_id);
 const read=async(id,status)=>{
  await section.locator('#inspect-step').fill(id);
  const url=config.seamerOrigin+'/api/v1/runs/'+run_id+'/executions/'+execution_id+'/steps/'+encodeURIComponent(id);
  const response=page.waitForResponse(r=>r.url()===url&&r.request().method()==='GET');
  await section.getByRole('button',{name:'查询执行步骤结果'}).click();
  const result=await response;
  assert.equal(result.status(),status);
  assert.equal(await result.request().headerValue('cookie'),null);
  return result.json();
 };
 assert.deepEqual(await read(step_id,200),config.result);
 await section.getByText(config.result.command_ref.object_id,{exact:true}).waitFor();
 const fact=label=>section.locator('.fact').filter({has:page.getByText(label,{exact:true})}).locator('dd');
 assert.equal(await fact('需要人员结算').innerText(),'是');
 assert.equal(await fact('已有结算记录').innerText(),'否');
 await page.setViewportSize({width:390,height:844});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 fs.mkdirSync(config.output,{recursive:true});
 await section.screenshot({path:path.join(config.output,'execution-step.png')});
 await read('absent.'+crypto.randomUUID(),404);
 assert.equal(await section.locator('.facts').count(),0);
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({record_ref:config.result.terminal.record_ref,cleared:true}));
}finally{await browser.close();}
