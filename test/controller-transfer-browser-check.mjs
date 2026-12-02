import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';

const {chromium}=createRequire(import.meta.url)(process.argv[2]);
const chunks=[];
for await(const chunk of process.stdin)chunks.push(chunk);
const {origin,spki,owner,recipient,principal}=JSON.parse(Buffer.concat(chunks));
assert.equal(new URL(origin).protocol,'https:');
assert.equal(new URL(origin).hostname,'127.0.0.1');
const browser=await chromium.launch({executablePath:process.argv[3],headless:true,args:['--ignore-certificate-errors-spki-list='+spki]});
const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
const pane=page=>page.getByRole('region',{name:'人员控制',exact:true});
const response=(page,method,suffix)=>page.waitForResponse(r=>r.request().method()===method&&new URL(r.url()).pathname.endsWith(suffix));
async function login(credentials){
  const context=await browser.newContext({locale:'zh-CN'}),page=await context.newPage();
  page.setDefaultTimeout(8000);
  assert.equal((await page.goto(origin)).status(),200);
  await page.getByLabel('用户名',{exact:true}).fill(credentials.login);
  await page.getByLabel('密码',{exact:true}).fill(credentials.password);
  const read=response(page,'GET','/control');
  await button(page,'登录').click();
  assert.equal((await read).status(),200);
  return page;
}
async function submit(page,prepare,route){
  await button(pane(page),prepare).click();
  await pane(page).locator('[data-control-phase="prepared"]').waitFor();
  const accepted=response(page,'POST',route);
  await button(pane(page),'确认提交').click();
  const result=await accepted;
  assert.equal(result.status(),202,await result.text());
  await pane(page).locator('[data-control-phase="accepted"]').waitFor();
  return result.json();
}
async function effective(page,receipt){
  const deadline=performance.now()+10000;
  while(performance.now()<deadline){
    const read=response(page,'GET','/control-operations/'+receipt.initial_result_ref.id);
    await button(pane(page),'查询原操作').click();
    const result=await read;
    assert.equal(result.status(),200);
    const operation=await result.json();
    if(operation.state==='effective'){
      await pane(page).locator('[data-control-state="effective"]').waitFor();
      return operation;
    }
    assert.equal(operation.state,'pending');await delay(100);
  }
  assert.fail('转交控制操作未在期限内生效');
}
async function refresh(page){
  const read=response(page,'GET','/control');
  await button(page,'刷新').click();
  const result=await read;assert.equal(result.status(),200);
  return result.json();
}
try{
  const from=await login(owner),to=await login(recipient);
  await from.getByLabel('操作原因',{exact:true}).fill('取得模拟器控制权');
  const acquisition=await effective(from,await submit(from,'准备接管','/control/acquire'));
  const original=acquisition.target.holder;
  assert.notEqual(original.principal_id,principal);
  await button(pane(from),'关闭已确认记录').click();
  await pane(from).getByText('控制权转交',{exact:true}).click();
  await from.getByLabel('操作原因',{exact:true}).fill('操作员交接');
  await from.getByLabel('接收人主体标识',{exact:true}).fill(principal);
  const offer=await submit(from,'准备发起邀请','/control/transfers');
  const invitation=offer.initial_result_ref.id;
  const before=await refresh(to);assert.deepEqual(before.holder,original);
  await pane(to).getByText('控制权转交',{exact:true}).click();
  await to.getByLabel('邀请标识',{exact:true}).fill(invitation);
  const offerRead=response(to,'GET','/transfers/'+invitation);
  await button(pane(to),'读取邀请').click();
  const offerView=await (await offerRead).json();
  assert.equal(offerView.state,'offered');assert.equal(offerView.target_principal.principal_id,principal);
  await to.getByLabel('操作原因',{exact:true}).fill('接收模拟器控制权');
  const acceptance=await submit(to,'准备接受邀请','/transfers/'+invitation+'/accept');
  const result=await effective(to,acceptance);
  assert.equal(result.kind,'transfer');assert.equal(result.target.holder.principal_id,principal);
  const after=await refresh(from);
  assert.deepEqual(after.holder,result.target.holder);
  assert.equal(after.pending_change,null);assert.equal(after.gate_state,'protected');
  assert.equal(after.mode,'manual');assert.equal(after.effective_version,result.target.version);
  const reviewed=response(from,'GET','/transfers/'+invitation);
  await button(pane(from),'查询原操作').click();
  const closed=await (await reviewed).json();
  assert.equal(closed.state,'accepted');assert.equal(closed.accepted_operation_id,result.operation_id);
  await button(pane(from),'关闭已确认记录').click();
  await from.getByLabel('操作原因',{exact:true}).fill('检查原持有人权限');
  assert.ok(await button(pane(from),'准备释放').isDisabled());
  process.stdout.write(JSON.stringify({recipient:principal,version:after.effective_version,device:after.device_id}));
}finally{await browser.close();}
