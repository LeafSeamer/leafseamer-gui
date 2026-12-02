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
 'diagState'|'diagDuplicate'|'diagDependency'|'diagResultSchema'|'diagStepPolicy'|'diagCondition'|'diagParameter'|'diagFootprint'|'diagBudget'|'parallelResourceConflict';
type Issue={code:Code;path:string};
type Position=ReturnType<typeof stepPositions>[number];
type Projection=Extract<ApprovedBinding,{kind:'input'}>['value']['projections'][number];

// 记录整组已访问的资源及其父路径，按路径段判断重叠，避免逐对比较所有步骤。
class ResourcePaths{
 private exact=new Set<string>();
 private parents=new Set<string>();
 add(path:string){
  if(this.exact.has(path))return;
  this.exact.add(path);
  for(let i=path.indexOf('/');i>=0;i=path.indexOf('/',i+1))this.parents.add(path.slice(0,i));
 }
 overlaps(path:string){
  if(this.exact.has(path)||this.parents.has(path))return true;
  for(let i=path.indexOf('/');i>=0;i=path.indexOf('/',i+1))if(this.exact.has(path.slice(0,i)))return true;
  return false;
 }
}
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
 const exact=new Map<string,ApprovedBinding>(),projections=new Map<string,Map<string,Projection>>(),slots=new Map<string,Map<string,TypeSpec>>();
 selections.forEach((s,i)=>{
  const binding=approved.get(s.binding_id);
  if(!binding||!sameSelection(binding,s)){report('diagApproval','/selections/'+i);return;}
  exact.set(s.binding_id,binding);
  if(binding.kind==='input')projections.set(s.binding_id,new Map(binding.value.projections.map(p=>[p.pointer,p])));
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
 function resolve(ref:Reference,path:string,consumer?:Position,reads?:Set<string>){
  const source=binding(ref.binding_id,'input',path+'/binding_id');
  if(ref.source==='step_result'&&!consumer)report('diagDependency',path);
  if(source?.kind!=='input')return;
  const projection=projections.get(ref.binding_id)?.get(ref.pointer);
  if(source.value.source!==ref.source||!projection){report('diagProjection',path);return;}
  if(reads)for(const path of projection.reads)reads.add(path);
  if(ref.source==='step_result'&&consumer){
   const id=source.value.producer_step_id;
   if(!id||nodes.get(id)?.step.kind!=='action')report('diagDependency',path);
   else earlier(id,consumer,path);
  }
  return projection.value_type;
 }
 function condition(value:Condition,path:string,consumer?:Position,reads?:Set<string>){
  try{checkConditionTypes(value,(ref,relative)=>resolve(ref,path+relative,consumer,reads));}
  catch{report('diagCondition',path);}
 }
 function trigger(id:string,value:Condition,path:string){
  const source=binding(id,'input',path+'/trigger_binding_id');
  if(source?.kind==='input'&&source.value.source!=='event')report('diagTrigger',path+'/trigger_binding_id');
  condition(value,path+'/condition');
 }
 const parallel=program.kind==='rule'&&program.groups.some(g=>g.mode==='parallel');
 const parallelGroups=new Set<string>();
 const previous=new Map<string,{writes:ResourcePaths;all:ResourcePaths}>();
 const aliases=new Map(state.bindingApproval?.bundle.alias_table?.entries.map(entry=>[entry.logical,entry.physical]));
 function physical(path:string){
  let end=path.length;
  while(end>=0){
   const target=aliases.get(path.slice(0,end));
   if(target!==undefined)return target+path.slice(end);
   if(end===0)break;
   end=path.lastIndexOf('/',end-1);
  }
  return path;
 }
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
  const action=binding(s.action_binding_id,'action',path+'/action_binding_id');
  const reads=parallelGroups.has(n.path)&&action?.kind==='action'?new Set(action.value.footprint.reads):undefined;
  condition(s.guard,path+'/guard',n,reads);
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
    const actual=resolve(p.value,here+'/value',n,reads);
    if(expected&&actual&&!sameType(actual,expected))report('diagParameter',here+'/value');
   }else if(expected&&!literalMatches(p.value.value,expected))report('diagParameter',here+'/value');
  });
  if(reads&&action?.kind==='action'){
   const footprint=action.value.footprint;
   const writes=[...footprint.writes,...footprint.failure_writes,...footprint.resources].map(physical);
   const all=[...writes,...[...reads,...footprint.preconditions,...footprint.target_constraints].map(physical)];
   const group=previous.get(n.path)??{writes:new ResourcePaths(),all:new ResourcePaths()};
   if(writes.some(resource=>group.all.overlaps(resource))||all.some(resource=>group.writes.overlaps(resource)))
    report('parallelResourceConflict',path);
   for(const resource of all)group.all.add(resource);
   for(const resource of writes)group.writes.add(resource);
   previous.set(n.path,group);
  }
 }
 return {issues:[...errors,...pending].slice(0,64),total};
}
