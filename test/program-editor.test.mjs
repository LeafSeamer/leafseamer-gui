import test from 'node:test';
import assert from 'node:assert/strict';
import {editProgram,applyProgramPreview} from '../src/program-editor.ts';
import {switchDraftProgram} from '../src/program-switch.ts';
import {diagnoseDraft} from '../src/draft-diagnostics.ts';
import {conditionSources} from '../src/condition-editor.ts';
import {source,ref,step,delay,input,reference,action,digest} from '../../leafseamer/test/automation-program-fixture.mjs';
import {compileProgram} from '../../leafseamer/dist/automation-compiler.mjs';

function fixture(){
 const model=source(),scope={authority_service_id:'seamer',database_instance_id:'db'},bindings=[...model.input_bindings.map(value=>({kind:'input',binding_id:value.binding_id,content_ref:ref,value})),...model.action_bindings.map(value=>({kind:'action',binding_id:value.binding_id,content_ref:ref,value}))];
 const content={program:model.program,policy_ref:{kind:'policy',scope,object_id:'policy',revision:'1',digest:ref.digest},selections:bindings.map(({kind,binding_id,content_ref})=>({kind,binding_id,content_ref}))};
 const state={busy:false,draft:{definition_id:'definition',scope},bindingApproval:{scope,definition_id:'definition',state:'approved',purpose:'definition_compile',bundle:{bindings}},draftHistorical:false,bindingHistorical:false,bindingRecovery:null,bindingPreparation:null,draftRecovery:null};
 return {model,content,state,text:()=>JSON.stringify(content),edit(edit,text=JSON.stringify(content)){return editProgram(text,state,edit);}};
}
const transition=(id,extra={})=>({transition_id:id,from_state:'idle',to_state:'running',priority:0,trigger_binding_id:'trigger',condition:{kind:'literal',value:true},exit:[],transition:[],enter:[],...extra});
const machine=f=>{f.content.program={kind:'state_machine',states:['idle','running'],initial_state:'idle',transitions:[transition('start',{exit:[step('first')],enter:[step('second')]})]};return f;};
const site={service_id:'seamer',database_instance_id:'db'};
test('并行资源诊断与编译器一致，覆盖别名、父子路径及表达式读取',()=>{
 const f=fixture(),group=f.model.program.groups[0],second=action('reader');
 const aliases=[{logical:'logical',physical:'device'}];
 f.model.alias_table={ref:{...ref,digest:digest(aliases)},entries:aliases};
 f.state.bindingApproval.bundle.alias_table=f.model.alias_table;
 f.model.action_bindings.push(second);
 const selection={kind:'action',binding_id:second.binding_id,content_ref:ref};
 f.state.bindingApproval.bundle.bindings.push({...selection,value:second});f.content.selections.push(selection);
 const writer=f.model.action_bindings[0].footprint,reader=second.footprint;
 group.mode='parallel';group.steps[1].action_binding_id=second.binding_id;
 function check(conflict){
  const result=diagnoseDraft(f.text(),f.state,site);
  assert.deepEqual(result.issues,conflict?[{code:'parallelResourceConflict',path:'/program/groups/0/steps/1'}]:[]);
  if(conflict)assert.throws(()=>compileProgram(f.model),{code:'parallel_resource_conflict'});
  else compileProgram(f.model);
 }
 writer.failure_writes=['logical/channel'];reader.preconditions=['device/channel/left'];check(true);
 reader.preconditions=['device/channel2'];check(false);
 f.model.input_bindings[0].projections[0].reads=['device'];
 group.steps[1].guard={kind:'exists',value:reference()};check(true);
 group.steps[1].guard={kind:'literal',value:true};
 group.steps[1].parameter_bindings=[{target_pointer:'/value',value:reference()}];check(true);
 group.steps[1].parameter_bindings=[];writer.failure_writes=[];writer.reads=['logical/channel'];
 reader.resources=['device'];check(true);reader.resources=[];reader.reads=['device'];check(false);
 reader.resources=['device'];group.mode='sequence';check(false);
 group.mode='parallel';
 assert.ok(diagnoseDraft(f.text(),{...f.state,bindingHistorical:true},site).issues.every(issue=>issue.code==='diagApproval'));
});
test('草稿诊断定位字段及步骤结果依赖，修正后编译同一程序',()=>{
 const f=machine(fixture()),p=f.content.program,t=p.transitions[0];
 const diagnose=()=>diagnoseDraft(f.text(),f.state,site);
 assert.equal(diagnose().total,0);
 t.to_state='missing';t.exit[0].depends_on=['second'];t.condition={kind:'exists',value:reference('unknown')};
 const issues=diagnose().issues;
 assert.deepEqual(issues,[
  {code:'diagState',path:'/program/transitions/0/to_state'},
  {code:'diagSelection',path:'/program/transitions/0/condition/value/binding_id'},
  {code:'diagDependency',path:'/program/transitions/0/exit/0/depends_on/0'}]);
 assert.throws(()=>compileProgram({...f.model,program:p}));
 t.to_state='running';t.exit[0].depends_on=[];t.condition={kind:'exists',value:reference()};
 addInput(f,input('result','step_result','second'));
 t.exit[0].guard={kind:'exists',value:reference('result','step_result')};
 assert.deepEqual(diagnose().issues,[{code:'diagDependency',path:'/program/transitions/0/exit/0/guard/value'}]);
 f.model.input_bindings.at(-1).producer_step_id='first';t.enter[0].guard=t.exit[0].guard;t.exit[0].guard={kind:'literal',value:true};
 assert.equal(diagnose().total,0);compileProgram({...f.model,program:p});
 f.model.input_bindings.at(-1).schema_ref={...ref,revision:'2'};
 assert.deepEqual(diagnose().issues,[{code:'diagResultSchema',path:'/selections/2'}]);
 assert.throws(()=>compileProgram({...f.model,program:p}),{code:'result_schema'});
});
test('草稿诊断区分选择缺失、批准待核及已知参数类型错误',()=>{
 const f=fixture(),p=f.content.program,first=p.groups[0].steps[0];
 first.parameter_bindings=[{target_pointer:'/value',value:{kind:'literal',value:2}}];
 assert.deepEqual(diagnoseDraft(f.text(),f.state,site).issues,[{code:'diagParameter',path:'/program/groups/0/steps/0/parameter_bindings/0/value'}]);
 assert.throws(()=>compileProgram(f.model));
 const pending=diagnoseDraft(f.text(),{...f.state,bindingHistorical:true},site);
 assert.deepEqual(pending.issues.map(issue=>issue.code),['diagApproval','diagApproval']);
 first.parameter_bindings[0].value.value=true;
 assert.equal(diagnoseDraft(f.text(),f.state,site).total,0);compileProgram(f.model);
 f.content.selections=[];assert.equal(diagnoseDraft(f.text(),f.state,site).issues[0].code,'diagSelection');
 assert.equal(diagnoseDraft('{',f.state,site).issues[0].code,'diagDocument');
});
test('诊断区分 JSON Pointer 的父子路径和相似名称，限制展示数量并保留总数',()=>{
 const f=fixture(),action=f.model.action_bindings[0],s=f.content.program.groups[0].steps[0];
 for(const pointer of ['/values','/value/key'])action.parameter_slots.push({...action.parameter_slots[0],pointer});
 const parameter=target_pointer=>({target_pointer,value:{kind:'literal',value:true}});
 s.parameter_bindings=['/value','/values'].map(parameter);
 assert.equal(diagnoseDraft(f.text(),f.state,site).total,0);
 s.parameter_bindings.unshift(parameter('/value/key'));
 assert.deepEqual(diagnoseDraft(f.text(),f.state,site).issues,[{code:'diagParameter',path:'/program/groups/0/steps/0/parameter_bindings/0/target_pointer'}]);
 f.content.selections.push(f.content.selections[0]);
 assert.deepEqual(diagnoseDraft(f.text(),f.state,site).issues,[{code:'diagDocument',path:'/selections/2/binding_id'}]);
 f.content.selections=[];f.content.program.groups=Array.from({length:8},(_,g)=>({mode:'sequence',
  steps:Array.from({length:10},(_,i)=>step('s'+g+'_'+i))}));
 const result=diagnoseDraft(f.text(),f.state,site);
 assert.equal(result.issues.length,64);assert.equal(result.total,81);
});
test('程序类型双向切换复用原触发器、条件和依赖，保留策略与选择，并经编译器检查',()=>{
 const f=fixture(),rule=f.content.program;
 rule.groups=[{mode:'sequence',steps:[delay('wait')]},{mode:'sequence',steps:[{...step('after'),depends_on:['wait']}]}];
 const converted=JSON.parse(switchDraftProgram(f.text(),f.state,'',true)),t=converted.program.transitions[0];
 assert.deepEqual(t.transition,rule.groups.flatMap(group=>group.steps));
 assert.deepEqual(t.condition,rule.condition);assert.equal(t.trigger_binding_id,rule.trigger_binding_id);
 assert.deepEqual(converted.policy_ref,f.content.policy_ref);assert.deepEqual(converted.selections,f.content.selections);
 compileProgram({...f.model,program:converted.program});
 const back=JSON.parse(switchDraftProgram(JSON.stringify(converted),f.state,t.transition_id,true));
 assert.deepEqual(back.program.groups[0].steps,t.transition);compileProgram({...f.model,program:back.program});
});
test('类型切换拒绝隐式串行化并行组与升级可选步骤，只有明确清除才移除步骤',()=>{
 const f=fixture(),p=f.content.program;
 for(const group of [{mode:'parallel',steps:[step('left'),step('right')]},
  {mode:'sequence',steps:[{...step('optional'),required:false,failure_policy:'continue_if_independent'}]}]){
  p.groups=[group];const text=f.text();
  assert.throws(()=>switchDraftProgram(text,f.state,'',true),{code:'stepEditInvalid'});
  assert.deepEqual(JSON.parse(switchDraftProgram(text,f.state,'',false)).program.transitions[0].transition,[]);
  assert.equal(f.text(),text);
 }
});
test('多转换状态机仅映射明确选中的转换，拒绝历史、冲突、恢复中的草稿',()=>{
 const f=machine(fixture()),p=f.content.program;p.transitions.push(transition('other'));
 assert.throws(()=>switchDraftProgram(f.text(),f.state,'',true),{code:'stepEditInvalid'});
 const result=JSON.parse(switchDraftProgram(f.text(),f.state,'start',true));
 assert.deepEqual(result.program.groups.map(g=>g.steps.map(s=>s.step_id)),[['first'],['second']]);
 const empty=JSON.parse(switchDraftProgram(f.text(),f.state,'other',true));assert.equal(empty.program.groups[0].steps[0].delay_ms,0);
 for(const field of ['draftHistorical','draftConflict','draftRecovery','bindingPreparation','bindingRecovery','busy']){
  assert.throws(()=>switchDraftProgram(f.text(),{...f.state,[field]:true},'start',true),{code:'stepEditStale'});
 }
 p.transitions.push({...transition('start'),priority:1});
 assert.throws(()=>switchDraftProgram(f.text(),f.state,'start',true),{code:'stepEditInvalid'});
});
function addInput(f,value,selected=true){
 const selection={kind:'input',binding_id:value.binding_id,content_ref:ref};
 f.state.bindingApproval.bundle.bindings.push({...selection,value});
 f.model.input_bindings.push(value);
 if(selected)f.content.selections.push(selection);
}
const exists=(id,source='event')=>({kind:'exists',value:reference(id,source)});
test('复合规则与转换条件进入同一草稿预览，保留其它字段且通过实际编译器',()=>{
 const condition={kind:'all',items:[exists('trigger'),{kind:'not',item:{kind:'any',items:[
  {kind:'is_null',value:reference()},
  {kind:'compare',operator:'eq',value_type:{kind:'boolean',unit:null},left:reference(),right:{kind:'literal',value:false}},
 ]}}]};
 for(const f of [fixture(),machine(fixture())]){
  const before=f.text(),rule=f.content.program.kind==='rule';
  const edit=rule?{kind:'rule-condition',condition}:{kind:'transition-condition',id:'start',condition};
  const preview=f.edit(edit),result=JSON.parse(preview);
  const expected=structuredClone(f.content);
  if(rule)expected.program.condition=condition;else expected.program.transitions[0].condition=condition;
  assert.deepEqual(result,expected);
  compileProgram({...f.model,program:result.program});
  assert.equal(applyProgramPreview(before,preview,f.state),preview);
  assert.throws(()=>applyProgramPreview(before,preview,{...f.state,bindingHistorical:true}),{code:'stepEditSource'});
  assert.equal(f.text(),before);
 }
});
test('条件引用在预览和应用时核对精确批准、投影类型、单位与表达式边界',()=>{
 const f=fixture();
 const meter=input('meter','observation');
 meter.projections[0].value_type={kind:'binary64',unit:'dB'};
 addInput(f,meter,false);
 const condition={kind:'compare',operator:'gte',value_type:{kind:'binary64',unit:'dB'},left:reference('meter','observation'),right:{kind:'literal',value:-20}};
 const edit={kind:'rule-condition',condition};
 assert.throws(()=>f.edit(edit),{code:'stepEditSource'});
 f.content.selections.push({kind:'input',binding_id:'meter',content_ref:ref});
 const original=f.text(),preview=f.edit(edit);
 compileProgram({...f.model,program:JSON.parse(preview).program});
 for(const bad of [{...condition,value_type:{...condition.value_type,unit:'ms'}},
  {...condition,right:{kind:'literal',value:'-20'}},
  {...condition,operator:'lt',value_type:{kind:'boolean',unit:null},left:reference(),right:{kind:'literal',value:true}},
  Array.from({length:17}).reduce(item=>({kind:'not',item}),{kind:'literal',value:true}),
  {kind:'all',items:Array.from({length:256},()=>({kind:'literal',value:true}))}]){
  assert.throws(()=>f.edit({...edit,condition:bad}),{code:'stepEditCondition'});
 }
 assert.throws(()=>f.edit({...edit,condition:{...condition,left:{...condition.left,pointer:'/unknown'}}}),{code:'stepEditSource'});
 const wrongRef={...f.state,bindingApproval:structuredClone(f.state.bindingApproval)};
 wrongRef.bindingApproval.bundle.bindings.at(-1).content_ref={...ref,revision:'2'};
 assert.throws(()=>applyProgramPreview(original,preview,wrongRef),{code:'stepEditSource'});
});
test('动作条件允许同分支早期结果，拒绝同并行组、反向与跨转换结果',()=>{
 const f=fixture();addInput(f,input('result','step_result','first'));
 const guard=exists('result','step_result'),target={kind:'step-guard',step_id:'second'};
 assert.deepEqual(conditionSources(f.content,f.state,target).map(item=>item.ref.binding_id),['trigger','result']);
 const preview=f.edit({...target,condition:guard});
 const expected=structuredClone(f.content);expected.program.groups[0].steps[1].guard=guard;
 assert.deepEqual(JSON.parse(preview),expected);
 compileProgram({...f.model,program:expected.program});
 assert.equal(applyProgramPreview(f.text(),preview,f.state),preview);
 assert.throws(()=>f.edit({kind:'rule-condition',condition:guard}),{code:'stepEditDependency'});
 assert.throws(()=>f.edit({...target,step_id:'first',condition:guard}),{code:'stepEditDependency'});
 f.content.program.groups[0].mode='parallel';
 assert.throws(()=>f.edit({...target,condition:guard}),{code:'stepEditDependency'});
 const m=machine(f);m.content.program.transitions[0].enter=[];
 m.content.program.transitions.push(transition('return',{transition:[step('second')]}));
 assert.throws(()=>m.edit({...target,condition:guard}),{code:'stepEditDependency'});
 const retained=fixture();retained.content.program.condition=exists('old');
 assert.doesNotThrow(()=>retained.edit({kind:'delay',step_id:'wait',delay_ms:1,max_lateness_ms:1},
  JSON.stringify({...retained.content,program:{...retained.content.program,groups:[{mode:'sequence',steps:[delay('wait')]}]}})));
});
test('规则触发器只采用当前批准且精确选择的事件，修改保留原条件和步骤',()=>{
 const f=fixture(),alternate=input('alternate'),selection={kind:'input',binding_id:alternate.binding_id,content_ref:ref};
 f.state.bindingApproval.bundle.bindings.push({...selection,value:alternate});
 const change={kind:'rule-trigger',trigger_binding_id:alternate.binding_id};
 assert.throws(()=>f.edit(change),{code:'stepEditSource'});
 f.content.selections.push(selection);
 const original=f.text(),preview=f.edit(change),updated=JSON.parse(preview);
 assert.deepEqual(updated,{...f.content,program:{...f.content.program,trigger_binding_id:'alternate'}});
 compileProgram({...f.model,input_bindings:[...f.model.input_bindings,alternate],program:updated.program});
 assert.equal(f.text(),original);
 assert.equal(applyProgramPreview(original,preview,f.state),preview);
 assert.throws(()=>applyProgramPreview(original,preview,{...f.state,bindingHistorical:true}),{code:'stepEditSource'});
 alternate.source='observation';assert.throws(()=>f.edit(change),{code:'stepEditSource'});
 assert.throws(()=>machine(f).edit(change),{code:'stepEditInvalid'});
});
test('规则组新增、模式、重排、删除与跨组移动保持文档并由实际编译器接纳',()=>{
 const f=fixture(),original=f.text();let text=f.edit({kind:'group-add',mode:'parallel',step:delay('wait')});
 text=f.edit({kind:'relocate',step_id:'second',container:'/program/groups/1/steps',index:0},text);
 assert.deepEqual(JSON.parse(text).program.groups.map(g=>g.steps.map(s=>s.step_id)),[['first'],['second','wait']]);
 text=f.edit({kind:'group-mode',index:1,mode:'sequence'},text);text=f.edit({kind:'group-move',index:1,direction:-1},text);compileProgram({...f.model,program:JSON.parse(text).program});
 text=f.edit({kind:'group-remove',index:1},text);const result=JSON.parse(text);assert.deepEqual(result.program.groups[0].steps.map(s=>s.step_id),['second','wait']);assert.deepEqual(result.selections,f.content.selections);assert.deepEqual(result.policy_ref,f.content.policy_ref);assert.equal(f.text(),original);assert.equal(applyProgramPreview(original,text,f.state),text);
});
test('组变化不得破坏显式或结果依赖，迁出最后步骤、重复ID与容量均拒绝',()=>{
 const f=fixture();f.content.program.groups[0].steps[1].depends_on=['first'];assert.throws(()=>f.edit({kind:'group-mode',index:0,mode:'parallel'}),{code:'stepEditDependency'});
 let text=f.edit({kind:'group-add',mode:'sequence',step:delay('wait')});text=f.edit({kind:'relocate',step_id:'second',container:'/program/groups/1/steps',index:0},text);
 assert.throws(()=>f.edit({kind:'group-move',index:0,direction:1},text),{code:'stepEditDependency'});assert.throws(()=>f.edit({kind:'group-remove',index:0},text),{code:'stepEditDependency'});assert.throws(()=>f.edit({kind:'relocate',step_id:'first',container:'/program/groups/1/steps',index:0},text),{code:'stepEditInvalid'});
 assert.throws(()=>f.edit({kind:'group-add',mode:'sequence',step:delay('first')}),{code:'stepEditInvalid'});
 f.content.program.groups[0].steps[1].depends_on=[];const binding={kind:'input',binding_id:'result',content_ref:ref,value:input('result','step_result','first')};f.state.bindingApproval.bundle.bindings.push(binding);f.content.selections.push({kind:'input',binding_id:'result',content_ref:ref});f.content.program.groups[0].steps[1].guard={kind:'exists',value:reference('result','step_result')};
 assert.throws(()=>f.edit({kind:'group-mode',index:0,mode:'parallel'}),{code:'stepEditDependency'});
 f.content.program.groups=Array.from({length:64},(_,i)=>({mode:'sequence',steps:[delay('wait'+i)]}));assert.throws(()=>f.edit({kind:'group-add',mode:'sequence',step:delay('overflow')}),{code:'stepEditInvalid'});
});
test('状态、初始状态、转换端点与优先级编辑保留条件阶段并拒绝悬空引用',()=>{
 const f=machine(fixture()),original=f.text();let text=f.edit({kind:'state-add',name:'ready'});text=f.edit({kind:'state-initial',name:'ready'},text);
 text=f.edit({kind:'transition-configure',id:'start',from_state:'ready',to_state:'running',priority:7,trigger_binding_id:'trigger'},text);let result=JSON.parse(text);assert.deepEqual(result.program.transitions[0],{...f.content.program.transitions[0],from_state:'ready',priority:7});
 text=f.edit({kind:'state-remove',name:'idle'},text);text=f.edit({kind:'transition-add',transition:transition('return',{from_state:'running',to_state:'ready'})},text);compileProgram({...f.model,program:JSON.parse(text).program});
 text=f.edit({kind:'transition-remove',id:'start'},text);assert.equal(JSON.parse(text).program.transitions.length,1);assert.equal(f.text(),original);
 for(const edit of [{kind:'state-remove',name:'ready'},{kind:'state-remove',name:'running'},{kind:'state-initial',name:'missing'},{kind:'transition-remove',id:'return'},{kind:'state-add',name:'ready'},{kind:'transition-configure',id:'return',from_state:'missing',to_state:'ready',priority:0,trigger_binding_id:'trigger'}])assert.throws(()=>f.edit(edit,text),{code:'stepEditInvalid'});
 assert.throws(()=>f.edit({kind:'transition-add',transition:transition('start')}),{code:'stepEditInvalid'});
});
test('跨阶段移动和延迟编辑保留依赖，只接受同分支更早的生产者',()=>{
 const f=machine(fixture());f.content.program.transitions[0].enter[0].depends_on=['first'];let text=f.edit({kind:'relocate',step_id:'first',container:'/program/transitions/0/transition',index:0});
 assert.deepEqual(JSON.parse(text).program.transitions[0].exit,[]);compileProgram({...f.model,program:JSON.parse(text).program});
 assert.throws(()=>f.edit({kind:'relocate',step_id:'first',container:'/program/transitions/0/enter',index:1},text),{code:'stepEditDependency'});
 text=f.edit({kind:'transition-add',transition:transition('other')},text);assert.throws(()=>f.edit({kind:'relocate',step_id:'first',container:'/program/transitions/1/enter',index:0},text),{code:'stepEditDependency'});
 f.content.program.transitions[0].transition=[delay('wait')];text=f.edit({kind:'delay',step_id:'wait',delay_ms:350,max_lateness_ms:10});assert.deepEqual(JSON.parse(text).program.transitions[0].transition[0],{...delay('wait'),delay_ms:350,max_lateness_ms:10});
 for(const [delay_ms,max_lateness_ms] of [[1.5,100],[0,0],[86400001,1]])assert.throws(()=>f.edit({kind:'delay',step_id:'wait',delay_ms,max_lateness_ms}),{code:'stepEditInvalid'});
 assert.throws(()=>f.edit({kind:'delay',step_id:'first',delay_ms:0,max_lateness_ms:1}),{code:'stepEditInvalid'});
});
test('新事件采用在预览和确认时都核验批准，观察输入不能冒充事件',()=>{
 const f=machine(fixture()),text=f.edit({kind:'transition-add',transition:transition('new')});assert.throws(()=>applyProgramPreview(f.text(),text,{...f.state,bindingHistorical:true}),{code:'stepEditSource'});
 f.state.bindingApproval.bundle.bindings[0].value.source='observation';assert.throws(()=>f.edit({kind:'transition-add',transition:transition('new')}),{code:'stepEditSource'});
 assert.doesNotThrow(()=>f.edit({kind:'transition-configure',id:'start',from_state:'running',to_state:'idle',priority:1,trigger_binding_id:'trigger'}));
 assert.throws(()=>f.edit({kind:'transition-configure',id:'start',from_state:'running',to_state:'idle',priority:1,trigger_binding_id:'unverified'}),{code:'stepEditSource'});
 for(const patch of [{busy:true},{draftHistorical:true},{draftRecovery:{}},{bindingPreparation:{}},{bindingRecovery:{}}])assert.throws(()=>editProgram(f.text(),{...f.state,...patch},{kind:'state-add',name:'new'}),{code:'stepEditStale'});
});
