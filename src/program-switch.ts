import {validateAutomationModel} from '@leafseamer/sdk/automation-program';
import {parseSelectionContent} from './binding-selection.ts';
import type {DraftContent} from './binding-selection.ts';
import {checkStepStructure,StepEditError} from './step-editor.ts';
import type {Snapshot} from './session.ts';

export function initialRuleGroup():Extract<DraftContent['program'],{kind:'rule'}>['groups'][number]{
 return {mode:'sequence',steps:[{kind:'delay',step_id:'delay',depends_on:[],required:true,failure_policy:'stop',delay_ms:0,max_lateness_ms:100}]};
}

export function switchDraftProgram(text:string,state:Snapshot,transitionId:string,keepSteps:boolean):string{
 if(!state.draft||state.busy||state.draftHistorical||state.draftRecovery||state.draftConflict||state.bindingPreparation||state.bindingRecovery)
  throw new StepEditError('stepEditStale');
 const content=parseSelectionContent(text),source=content.program;
 let program:DraftContent['program'];
 if(source.kind==='rule'){
  const steps=keepSteps?source.groups.flatMap(group=>group.steps):[];
  if(keepSteps&&(source.groups.some(group=>group.mode==='parallel'&&group.steps.length>1)||
   steps.some(step=>!step.required||step.failure_policy!=='stop')))throw new StepEditError('stepEditInvalid');
  program={kind:'state_machine',states:['active'],initial_state:'active',transitions:[{transition_id:'on_event',
   from_state:'active',to_state:'active',priority:0,trigger_binding_id:source.trigger_binding_id,
   condition:source.condition,exit:[],transition:steps,enter:[]}]};
 }else{
  const matches=source.transitions.filter(item=>item.transition_id===transitionId);
  if(matches.length!==1)throw new StepEditError('stepEditInvalid');
  const [selected]=matches;
  const phases=keepSteps?[selected.exit,selected.transition,selected.enter].filter(steps=>steps.length>0):[];
  program={kind:'rule',trigger_binding_id:selected.trigger_binding_id,condition:selected.condition,
   groups:phases.length?phases.map(steps=>({mode:'sequence',steps})):[initialRuleGroup()]};
 }
 const next={...content,program};
 validateAutomationModel('LifecycleDraftContent',next);
 checkStepStructure(next,state);
 const formatted=JSON.stringify(next,null,2);
 if(new TextEncoder().encode(formatted).length<=4194304)return formatted;
 const compact=JSON.stringify(next);
 parseSelectionContent(compact);
 return compact;
}
