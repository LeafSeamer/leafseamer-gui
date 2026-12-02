import {useDeferredValue,useMemo,useState} from 'react';
import {diagnoseDraft} from './draft-diagnostics.ts';
import type {Copy} from './i18n.ts';
import type {SeamerSite} from './site.ts';
import type {Snapshot} from './session.ts';

type Props={text:string;state:Snapshot;site:SeamerSite;copy:Copy};
function Results({text,site,state,copy}:Props){
 const document=useDeferredValue(text);
 const result=useMemo(()=>diagnoseDraft(document,state,site),[document,site,state.draft,state.draftHistorical,
  state.bindingApproval,state.bindingHistorical,state.bindingPreparation,state.bindingRecovery]);
 if(document!==text)return <p role="status">{copy.diagUpdating}</p>;
 return <div>
  <p className="muted">{copy.diagScope}</p>
  {result.total===0?<p role="status">{copy.diagClear}</p>:<>
   <ul>{result.issues.map(({code,path},i)=><li key={i}><code>{path}</code> — {copy[code]}</li>)}</ul>
   {result.total>result.issues.length&&<p>{copy.diagMore} {result.total-result.issues.length}</p>}
  </>}
 </div>;
}
export function DraftDiagnostics(props:Props){
 const [open,setOpen]=useState(false);
 return <details className="program-structure" onToggle={e=>setOpen(e.currentTarget.open)}>
  <summary>{props.copy.draftDiagnostics}</summary>
  {open&&<Results {...props}/>}
 </details>;
}
