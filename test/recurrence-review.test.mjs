import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import test from 'node:test';
import {parseRecurrence} from '../src/recurrence-review.ts';

const digest=v=>'sha256:'+createHash('sha256').update(JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?
 Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x)).digest('hex');
function comparison(){
 const site={service_id:randomUUID(),database_instance_id:randomUUID()},schedule_id='news';
 function entry(slot){
  const key={authority_id:site.service_id,schedule_id,item_id:'broadcast',series_id:'editions',slot_id:slot,original_local_date:'2027-03-01'};
  return {key,logical_key_digest:digest(key),steps_digest:digest(['opening']),time_zone:'Etc/UTC',canonical_zone:'Etc/UTC',state:'scheduled',
   local_start:'2027-03-01T12:00:00.000',nominal_utc:'2027-03-01T12:00:00.000Z',offset:'+00:00',resolution_digest:digest(slot)};
 }
 const added=entry('evening'),updated=entry('midday'),removed=entry('night');
 const old={...updated,local_start:'2027-03-01T11:00:00.000',nominal_utc:'2027-03-01T11:00:00.000Z'};
 const ref=id=>({id,revision:'1',digest:digest(id)});
 const body={format:'leafseamer.schedule-recurrence/1',scope:{authority_service_id:site.service_id,database_instance_id:site.database_instance_id},
  schedule_id,definition_id:'definition',base_version_ref:ref(schedule_id),calendar_profile_ref:ref('calendar.iana-2026f'),
  coverage:{from_date:'2027-03-01',through_date:'2027-03-05',rolling_days:3},rolling_cut:{activation_ref:ref('activation'),version_ref:ref(schedule_id),generation_id:null,covered_through:'2027-03-04'},
  rules:[{anchor_date:'2027-03-01',end_date:null,exception_dates:[],interval:1,item_id:'broadcast',overlap:'later',pattern:{frequency:'daily'},series_id:'editions',
   slots:[added,updated].map(e=>({slot_id:e.key.slot_id,local_time:'12:00:00.000'})),steps:[],time_zone:'Etc/UTC'}],entries:[added,updated],previous_entries:[old,removed],
  changes:{added:[added.logical_key_digest],removed:[removed.logical_key_digest],changed:[updated.logical_key_digest],retained:[]},
  collisions:[{nominal_utc:added.nominal_utc,logical_keys:[added.logical_key_digest,updated.logical_key_digest]}]};
 return {site,body,packet:()=>({result:{body,preview_digest:digest(body)}})};
}
test('一份预览保留改时前后、移除时段、UTC 冲突与滚动覆盖末日',async()=>{
 const {site,packet}=comparison(),view=await parseRecurrence(packet(),site);
 assert.equal(view.coveredThrough,'2027-03-04');assert.equal(view.rollingDays,3);
 assert.deepEqual(view.rows.map(r=>[r.kind,r.entry.key.slot_id,r.collision]),[['changed','midday',true],['removed','night',false],['added','evening',true]]);
 assert.equal(view.rows[0].before.nominal_utc,'2027-03-01T11:00:00.000Z');
});
test('拒绝跨库预览、丢失的历史行、不一致的冲突列表、重复或错绑定的场次',async()=>{
 const {site,packet}=comparison();await assert.rejects(parseRecurrence(packet(),{...site,database_instance_id:randomUUID()}));
 for(const change of [b=>b.previous_entries.pop(),b=>b.collisions.pop(),b=>b.changes.retained.push(b.changes.added[0]),b=>{b.entries[0].key.slot_id='swapped';}]){
  const value=comparison();change(value.body);await assert.rejects(parseRecurrence(value.packet(),value.site));
 }
});
