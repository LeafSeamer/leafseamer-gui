import {approvedBindings,parseSelectionContent,sameSelection,SelectionEditError} from './binding-selection.ts';
import type {ApprovedBinding,DraftContent} from './binding-selection.ts';
import {literalMatches,parameterPointer,sameType} from './action-editor.ts';
import type {TypeSpec} from './action-editor.ts';
import {checkConditionTypes} from './condition-editor.ts';
import type {Condition,Reference} from './condition-editor.ts';
import {stepPositions} from './step-editor.ts';
import type {Snapshot} from './session.ts';
import type {SeamerSite} from './site.ts';

type Code='diagDocument'|'diagPolicy'|'diagSelection'|'diagApproval'|'diagTrigger'|'diagProjection'|
 'diagState'|'diagDuplicate'|'diagDependency'|'diagResultSchema'|'diagStepPolicy'|'diagCondition'|'diagParameter'|'diagFootprint'|'diagBudget';
type Issue={code:Code;path:string};
type Position=ReturnType<typeof stepPositions>[number];
export function diagnoseDraft(text:string,state:Snapshot,site:SeamerSite){
 const errors:Issue[]=[],pending:Issue[]=[];
 let total=0;
 function report(code:Code,path:string){
  total++;
  const list=code==='diagApproval'?pending:errors;
  if(list.length<64)list.push({code,path});
 }
 let content:DraftContent;
 try{content=parseSelectionContent(text);}
 catch(error){report('diagDocument',error instanceof SelectionEditError&&error.path?error.path:'/');return {issues:errors,total};}
 const {policy_ref,program,selections}=content;
 if(policy_ref.scope.authority_service_id!==site.service_id||policy_ref.scope.database_instance_id!==site.database_instance_id)
  report('diagPolicy','/policy_ref/scope');
 const selected=new Map(selections.map(s=>[s.binding_id,s]));
 const approved=new Map(approvedBindings(state).map(b=>[b.binding_id,b]));
 const exact=new Map<string,ApprovedBinding>(),projections=new Map<string,Map<string,TypeSpec>>(),slots=new Map<string,Map<string,TypeSpec>>();
 selections.forEach((s,i)=>{
  const binding=approved.get(s.binding_id);
  if(!binding||!sameSelection(binding,s)){report('diagApproval','/selections/'+i);return;}
  exact.set(s.binding_id,binding);
  if(binding.kind==='input')projections.set(s.binding_id,new Map(binding.value.projections.map(p=>[p.pointer,p.value_type])));
  else{
   slots.set(s.binding_id,new Map(binding.value.parameter_slots.map(p=>[p.pointer,p.value_type])));
   if(!binding.value.footprint.complete)report('diagFootprint','/selections/'+i);
  }
 });
 function binding(id:string,kind:'input'|'action',path:string){
  if(selected.get(id)?.kind!==kind){report('diagSelection',path);return;}
  return exact.get(id);
 }
 const positions=stepPositions(content),nodes=new Map<string,Position>();
 if(positions.length>4096)report('diagBudget','/program');
 for(const n of positions){
  if(nodes.has(n.step.step_id))report('diagDuplicate',n.path+'/'+n.index+'/step_id');
  else nodes.set(n.step.step_id,n);
 }
 selections.forEach((s,i)=>{
  const source=exact.get(s.binding_id);
  if(source?.kind!=='input'||source.value.source!=='step_result')return;
  const producer=nodes.get(source.value.producer_step_id??'')?.step;
  if(producer?.kind!=='action'){report('diagDependency','/selections/'+i);return;}
  const action=exact.get(producer.action_binding_id);
  if(action?.kind!=='action')return;
  const input=source.value.schema_ref,result=action.value.result_schema_ref;
  if(input.id!==result.id||input.revision!==result.revision||input.digest!==result.digest)
   report('diagResultSchema','/selections/'+i);
 });
 function earlier(id:string,consumer:Position|undefined,path:string){
  const producer=nodes.get(id);
  if(!consumer||!producer||producer.branch!==consumer.branch||producer.rank>=consumer.rank)report('diagDependency',path);
 }
 function resolve(ref:Reference,path:string,consumer?:Position){
  const source=binding(ref.binding_id,'input',path+'/binding_id');
  if(ref.source==='step_result'&&!consumer)report('diagDependency',path);
  if(source?.kind!=='input')return;
  const type=projections.get(ref.binding_id)?.get(ref.pointer);
  if(source.value.source!==ref.source||!type){report('diagProjection',path);return;}
  if(ref.source==='step_result'&&consumer){
   const id=source.value.producer_step_id;
   if(!id||nodes.get(id)?.step.kind!=='action')report('diagDependency',path);
   else earlier(id,consumer,path);
  }
  return type;
 }
 function condition(value:Condition,path:string,consumer?:Position){
  try{checkConditionTypes(value,(ref,relative)=>resolve(ref,path+relative,consumer));}
  catch{report('diagCondition',path);}
 }
 function trigger(id:string,value:Condition,path:string){
  const source=binding(id,'input',path+'/trigger_binding_id');
  if(source?.kind==='input'&&source.value.source!=='event')report('diagTrigger',path+'/trigger_binding_id');
  condition(value,path+'/condition');
 }
 const parallel=program.kind==='rule'&&program.groups.some(g=>g.mode==='parallel');
 const parallelGroups=new Set<string>();
 if(program.kind==='rule'){
  trigger(program.trigger_binding_id,program.condition,'/program');
  program.groups.forEach((g,i)=>{if(g.mode==='parallel')parallelGroups.add('/program/groups/'+i+'/steps');});
 }else{
  const states=new Set(program.states),ids=new Set<string>();
  if(!states.has(program.initial_state))report('diagState','/program/initial_state');
  program.transitions.forEach((t,i)=>{
   const path='/program/transitions/'+i;
   if(ids.has(t.transition_id))report('diagDuplicate',path+'/transition_id');
   ids.add(t.transition_id);
   for(const field of ['from_state','to_state'] as const)if(!states.has(t[field]))report('diagState',path+'/'+field);
   trigger(t.trigger_binding_id,t.condition,path);
  });
 }
 for(const n of positions){
  const s=n.step,path=n.path+'/'+n.index;
  if((program.kind==='state_machine'||parallelGroups.has(n.path))&&!s.required)report('diagStepPolicy',path+'/required');
  if((program.kind==='state_machine'||parallel||s.required)&&s.failure_policy!=='stop')report('diagStepPolicy',path+'/failure_policy');
  s.depends_on.forEach((id,i)=>earlier(id,n,path+'/depends_on/'+i));
  if(s.kind!=='action')continue;
  binding(s.action_binding_id,'action',path+'/action_binding_id');
  condition(s.guard,path+'/guard',n);
  const parameters=slots.get(s.action_binding_id),targets=new Set(s.parameter_bindings.map(p=>p.target_pointer)),seen=new Set<string>();
  s.parameter_bindings.forEach((p,i)=>{
   const here=path+'/parameter_bindings/'+i,target=p.target_pointer;
   try{
    parameterPointer(target);
    let overlap=seen.has(target);
    for(let separator=target.indexOf('/');!overlap&&separator>=0;separator=target.indexOf('/',separator+1))
     overlap=targets.has(target.slice(0,separator));
    if(overlap)report('diagParameter',here+'/target_pointer');
    seen.add(target);
   }catch{report('diagParameter',here+'/target_pointer');}
   const expected=parameters?.get(target);
   if(parameters&&!expected)report('diagParameter',here+'/target_pointer');
   if(p.value.kind==='ref'){
    const actual=resolve(p.value,here+'/value',n);
    if(expected&&actual&&!sameType(actual,expected))report('diagParameter',here+'/value');
   }else if(expected&&!literalMatches(p.value.value,expected))report('diagParameter',here+'/value');
  });
 }
 return {issues:[...errors,...pending].slice(0,64),total};
}
