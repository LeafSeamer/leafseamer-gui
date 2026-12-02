import {useState} from 'react';
import {validateAutomationModel} from '@leafseamer/sdk/automation-program';
import type {DraftContent} from './binding-selection.ts';
import type {Copy} from './i18n.ts';
import type {SeamerSite} from './site.ts';

export function NewProgramForm({site,copy,disabled,text,onChange}:{
 site:SeamerSite;copy:Copy;disabled:boolean;text:string;onChange:(value:string)=>void;
}){
 const [kind,setKind]=useState<DraftContent['program']['kind']>('rule');
 const [policy,setPolicy]=useState(''),[revision,setRevision]=useState('1'),[digest,setDigest]=useState('');
 const [trigger,setTrigger]=useState(''),[initial,setInitial]=useState('idle'),[destination,setDestination]=useState('active');
 const [generated,setGenerated]=useState(''),[invalid,setInvalid]=useState(false);
 if(text.trim()&&text!==generated)return null;
 function prepare(){
  const condition={kind:'literal',value:true} as const;
  const program:DraftContent['program']=kind==='rule'
   ?{kind,trigger_binding_id:trigger,condition,groups:[{mode:'sequence',steps:[{kind:'delay',step_id:'delay',depends_on:[],
      required:true,failure_policy:'stop',delay_ms:0,max_lateness_ms:100}]}]}
   :{kind,states:[...new Set([initial,destination])],initial_state:initial,transitions:[{transition_id:'start',
      from_state:initial,to_state:destination,priority:0,trigger_binding_id:trigger,condition,exit:[],transition:[],enter:[]}]};
  const content:DraftContent={program,selections:[],policy_ref:{kind:'policy',
   scope:{authority_service_id:site.service_id,database_instance_id:site.database_instance_id},
   object_id:policy,revision,digest}};
  try{validateAutomationModel('LifecycleDraftContent',content);}
  catch{setInvalid(true);return;}
  const formatted=JSON.stringify(content,null,2);
  setInvalid(false);setGenerated(formatted);onChange(formatted);
 }
 return <form onSubmit={event=>{event.preventDefault();prepare();}}>
  <fieldset className="new-program-fields" disabled={disabled}><legend>{copy.newProgram}</legend>
   <label htmlFor="new-program-kind">{copy.programType}</label><select id="new-program-kind" value={kind} onChange={e=>setKind(e.target.value as typeof kind)}>
    <option value="rule">{copy.ruleType}</option><option value="state_machine">{copy.machineType}</option>
   </select>
   <label htmlFor="new-policy-id">{copy.policyId}</label><input id="new-policy-id" required value={policy} onChange={e=>setPolicy(e.target.value)}/>
   <label htmlFor="new-policy-revision">{copy.policyRevision}</label><input id="new-policy-revision" required pattern="[1-9][0-9]{0,19}" value={revision} onChange={e=>setRevision(e.target.value)}/>
   <label htmlFor="new-policy-digest">{copy.policyDigest}</label><input id="new-policy-digest" required placeholder="sha256:…" pattern="sha256:[0-9a-f]{64}" value={digest} onChange={e=>setDigest(e.target.value)}/>
   <label htmlFor="new-trigger-id">{copy.newTriggerId}</label><input id="new-trigger-id" required value={trigger} onChange={e=>setTrigger(e.target.value)}/>
   {kind==='state_machine'&&<>
    <label htmlFor="new-initial-state">{copy.initialState}</label><input id="new-initial-state" required value={initial} onChange={e=>setInitial(e.target.value)}/>
    <label htmlFor="new-target-state">{copy.newTargetState}</label><input id="new-target-state" required value={destination} onChange={e=>setDestination(e.target.value)}/>
   </>}
   <p className="muted">{kind==='rule'?copy.newRuleHint:copy.newMachineHint}</p>
   <button>{copy.fillProgram}</button>
   {invalid&&<p role="alert">{copy.invalid_draft}</p>}
  </fieldset>
 </form>;
}
