import {useMemo,useState} from 'react';
import {parseSelectionContent} from './binding-selection.ts';
import {switchDraftProgram} from './program-switch.ts';
import {StepEditError} from './step-editor.ts';
import type {Snapshot} from './session.ts';
import type {Copy} from './i18n.ts';

type Props={text:string;state:Snapshot;copy:Copy;disabled:boolean;onChange:(text:string)=>void};

export function ProgramSwitch(props:Props){
 const [open,setOpen]=useState(false);
 return open?<SwitchFields {...props} close={()=>setOpen(false)}/>:
  <button type="button" disabled={props.disabled} onClick={()=>setOpen(true)}>{props.copy.switchProgram}</button>;
}

function SwitchFields({text,state,copy,disabled,onChange,close}:Props&{close:()=>void}){
 const [base]=useState(text);
 const source=useMemo(()=>{try{return parseSelectionContent(base).program;}catch{return null;}},[base]);
 const [id,setId]=useState(source?.kind==='state_machine'&&source.transitions.length===1?source.transitions[0].transition_id:'');
 const [keep,setKeep]=useState(true),[preview,setPreview]=useState(''),[error,setError]=useState<StepEditError['code']|null>(null);
 const stale=text!==base;
 const locked=disabled||stale||!!state.bindingRecovery||!!state.bindingPreparation;
 function prepare(apply:boolean){
  if(locked)return;
  try{
   const result=switchDraftProgram(base,state,id,keep);
   if(apply&&result===preview){onChange(result);close();return;}
   setPreview(result);setError(null);
  }catch(e){setPreview('');setError(e instanceof StepEditError?e.code:'stepEditInvalid');}
 }
 return <fieldset className="new-program-fields"><legend>{copy.switchProgram}</legend>
  {source&&<><p>{source.kind==='rule'?copy.switchToMachine:copy.switchToRule}</p>
   {source.kind==='state_machine'&&<><label htmlFor="switch-transition">{copy.switchTransition}</label>
    <select id="switch-transition" disabled={locked} value={id} onChange={e=>{setId(e.target.value);setPreview('');setError(null);}}>
     <option value="">{copy.switchPickTransition}</option>
     {source.transitions.map(t=><option key={t.transition_id} value={t.transition_id}>{t.transition_id} ({t.from_state} → {t.to_state})</option>)}
    </select></>}
   <label htmlFor="switch-steps">{copy.switchSteps}</label>
   <select id="switch-steps" disabled={locked} value={keep?'keep':'reset'} onChange={e=>{setKeep(e.target.value==='keep');setPreview('');setError(null);}}>
    <option value="keep">{copy.switchKeepSteps}</option><option value="reset">{copy.switchResetSteps}</option>
   </select>
   {source.kind==='state_machine'&&<p className="muted">{copy.switchDelayHint}</p>}
   <button type="button" disabled={locked||(source.kind==='state_machine'&&!id)} onClick={()=>prepare(false)}>{copy.previewSwitch}</button>
  </>}
  {preview&&<><label htmlFor="switch-preview">{copy.switchPreview}</label><textarea id="switch-preview" className="draft-code" readOnly rows={10} value={preview}/>
   <button type="button" disabled={locked} onClick={()=>prepare(true)}>{copy.applySwitch}</button></>}
  {(!source||stale||error)&&<p role="alert">{!source?copy.invalid_draft:stale?copy.switchStale:error==='stepEditInvalid'?copy.switchStructure:copy[error!]}</p>}
  <button type="button" onClick={close}>{copy.cancelSwitch}</button>
 </fieldset>;
}
