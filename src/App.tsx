import {useEffect, useState, useSyncExternalStore} from 'react';
import type {FormEvent, ReactNode} from 'react';
import type {SessionManager, Site, Snapshot} from './session.ts';
import {translations} from './i18n.ts';
import type {Language, Copy} from './i18n.ts';
import {CommandPane} from './CommandPane.tsx';
import {ControlPane} from './ControlPane.tsx';
import {CapabilityPane} from './CapabilityPane.tsx';
import {ObsScenePane} from './ObsScenePane.tsx';
import {DraftPane} from './DraftPane.tsx';
import {StatusProjectionPane} from './StatusProjectionPane.tsx';
import {emptyStatusProjection} from './status-subscription.ts';
import {ScheduleReviewPane} from './ScheduleReviewPane.tsx';

type Tab = 'devices' | 'commands' | 'automation' | 'schedules' | 'session';
function Icon({name}: {name: Tab | 'alert'}) {
  const paths = {devices: 'M3 4h18v13H3z M8 21h8 M12 17v4', automation: 'M12 3v6 M5 15v-4h14v4 M5 15a3 3 0 1 0 0 6a3 3 0 1 0 0-6 M19 15a3 3 0 1 0 0 6a3 3 0 1 0 0-6 M12 3a2 2 0 1 0 0 4a2 2 0 1 0 0-4',
    schedules:'M3 5h18v16H3z M3 10h18 M7 3v4 M17 3v4 M7 14h3 M14 14h3',commands: 'M5 3h14v18H5z M8 8h8 M8 12h8 M8 16h5', session: 'M3 4h18v14h-9l-5 4v-4H3z', alert: 'M12 7v6 M12 17h.01 M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20'};
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>;
}
function preference(key: string, fallback: string) { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } }
function savePreference(key: string, value: string) { try { localStorage.setItem(key, value); } catch { /* 非敏感偏好存储不可用不阻断工作台。 */ } }
function Rows({rows}: {rows: [string, ReactNode][]}) {
  return <dl className="facts">{rows.map(([label, value]) => <div className="fact" key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
function LoginPane({manager, state, copy, reason}: {manager: SessionManager | null; state: Snapshot; copy: Copy; reason: string | null}) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const form = event.currentTarget, data = new FormData(form);
    const login = String(data.get('login') ?? ''), password = String(data.get('password') ?? ''); form.reset();
    void manager?.login(login, password);
  };
  return <section className="login-pane"><h1>{copy.loginTitle}</h1><p className="muted">{copy.loginHint}</p>
    {reason && <p role="alert" className="warning">{reason}</p>}
    <form onSubmit={submit}>
      <label htmlFor="login">{copy.username}</label><input id="login" name="login" autoComplete="username" required maxLength={128} disabled={!manager || state.busy}/>
      <label htmlFor="password">{copy.password}</label><input id="password" name="password" type="password" autoComplete="current-password" required maxLength={4096} disabled={!manager || state.busy}/>
      <button className="primary" disabled={!manager || state.busy}>{state.busy ? copy.signingIn : copy.login}</button>
    </form>
  </section>;
}
function DevicePane({manager, state, copy, language, openCommands}: {manager: SessionManager; state: Snapshot; copy: Copy; language: Language; openCommands:()=>void}) {
  const device = state.devices.find(d => d.device_id === state.selected), control = state.control;
  const connected=state.capabilities?.devices.find(d=>d.device_id===state.selected);
  function commandList(ids: readonly string[] | undefined, label: string) {
    if (!control || !ids) return copy.unknown;
    if (!ids.length) return 0;
    return <details><summary aria-label={label + ' (' + ids.length + ')'}>{ids.length}</summary>
      <ul className="identifier">{ids.map(id => <li key={id}>
        {state.session?.permissions.includes('command.read')
          ? <button disabled={state.busy} onClick={() => {openCommands(); void manager.readCommand(id, control.device_id);}}>{id}</button>
          : <code>{id}</code>}
      </li>)}</ul></details>;
  }
  return <><div className="heading"><h1>{copy.devices}</h1><button className="primary" onClick={() => void manager.refreshDevices()} disabled={state.busy}>{state.busy ? copy.busy : copy.refresh}</button></div>
    {device?.device_kind!=='obs'&&<div className="warning"><Icon name="alert"/><span>{copy.notice}</span></div>}
    <ControlPane key={JSON.stringify([state.session?.session_id,state.selected])} manager={manager} state={state} copy={copy}/>
    <div className="device-layout"><section className="device-list" aria-label={copy.list}><h2>{copy.list}</h2>
      {state.devices.length === 0 && <p className="muted">{state.busy ? copy.busy : state.catalogRevision === null ? copy.unread : copy.empty}</p>}
      {state.devices.map(item => <button key={item.device_id} aria-pressed={state.selected === item.device_id} className={`device-row ${state.selected === item.device_id ? 'selected' : ''}`} disabled={state.busy}
        onClick={() => void manager.selectDevice(item.device_id)}><span><strong>{item.display_name}</strong><small>{item.device_kind}</small></span><span>{item.device_id===connected?.device_id?copy[connected.connection_state]:copy.unknown}</span></button>)}
    </section><section className="device-detail" aria-label={device?.display_name ?? copy.choose}>
      {device ? <><h2>{device.display_name}</h2><p className="muted identifier">{copy.logicalId}：{device.device_id}</p>
        <Rows rows={[[copy.connection, connected?copy[connected.connection_state]:copy.unknown], [copy.mode, control ? copy[control.mode] : copy.unknown],
          [copy.holder, control ? control.holder ? `${control.holder.issuer_id} / ${control.holder.issuer_epoch} / ${control.holder.principal_id}` : copy.none : copy.unknown],
          [copy.gate, control ? copy[control.gate_state] : copy.unknown], [copy.version, control?.effective_version ?? copy.unknown],
          [copy.inFlight, commandList(control?.in_flight_command_ids, copy.inFlight)], [copy.unresolved, commandList(control?.unresolved_command_ids, copy.unresolved)]]}/>
        {device.device_kind==='obs'?<ObsScenePane key={JSON.stringify([device.device_id,state.obsCatalog?.device_session_id,state.obsCatalog?.collection_ref,state.obsCatalog?.catalog_revision,state.obsCatalog?.binding_revision])}
          manager={manager} state={state} copy={copy} language={language} openCommands={openCommands}/>:null}
        <CapabilityPane manager={manager} state={state} copy={copy} language={language}/>
        {device.device_kind!=='obs'&&<section className="observation"><h2>{copy.observation}</h2><p className="muted">{copy.noObservation}</p></section>}
        <footer className="detail-footer"><p>{copy.readOnly}</p>{state.lastRead && <small>{copy.lastRead}：{new Date(state.lastRead).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US', {timeZoneName: 'short'})} · {copy.catalog} {state.catalogRevision}</small>}</footer>
      </> : <p className="muted empty-detail">{copy.choose}</p>}
    </section></div>
    {state.session?.permissions.includes('status.read') && state.session.permissions.includes('request.create') &&
      <StatusProjectionPane key={state.session.session_id} manager={manager} projection={state.statusProjection} language={language}/>}
    </>;
}
function SessionPane({manager, state, copy}: {manager: SessionManager; state: Snapshot; copy: Copy}) {
  const session = state.session!;
  return <><div className="heading"><h1>{copy.session}</h1><button className="primary" disabled={state.busy} onClick={() => void manager.refreshSession()}>{copy.renew}</button></div>
    <p className="muted">{copy.renewHint}</p><Rows rows={[[copy.principal, session.principal_id], [copy.issuer, session.issuer_id], [copy.issuerEpoch, session.issuer_epoch],
      [copy.sessionId, session.session_id], [copy.authRevision, session.authorization_revision], [copy.expires, session.validity.not_after],
      [copy.permissions, <ul className="permission-list">{session.permissions.map(p => <li key={p}>{p}</li>)}</ul>]]}/></>;
}
const fallback: Snapshot = Object.freeze({bindingCandidate:null,bindingApproval:null,bindingPreparation:null,bindingRecovery:null,bindingHistorical:false,capabilities:null,capabilitiesReadAt:null,obsPreparation:null,obsCatalog:null,obsCommand:null,statusProjection:emptyStatusProjection,draft:null,draftRecovery:null,draftConflict:null,draftHistorical:false,publicationPreparation:null,publicationRejection:null,publishedVersion:null,publicationHistory:null,publicationProof:null,activationSlot:null,runView:null,pendingSettlement:null,settlementReceipt:null,settlementMissing:false,pendingResume:null,reservation:null,resumeNotFound:false,busy: false, session: null, loginLabel: '', devices: [], selected: null, control: null, controlAction: null, controlOffer:null, command: null, historicalCommandRevision: null, evidence: null, lastRead: null, catalogRevision: null, notice: null});
const noopSubscribe = () => () => {}, fallbackSnapshot = () => fallback;
export default function App({site, manager}: {site: Site | null; manager: SessionManager | null}) {
  const state = useSyncExternalStore(manager?.subscribe ?? noopSubscribe, manager?.getSnapshot ?? fallbackSnapshot);
  const [tab, setTab] = useState<Tab>('devices');
  const [language, setLanguage] = useState<Language>(() => preference('leafseamer.language', 'zh') === 'en' ? 'en' : 'zh');
  const [theme, setTheme] = useState(() => preference('leafseamer.theme', 'light') === 'dark' ? 'dark' : 'light');
  const copy = translations[language];
  useEffect(() => { document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en'; }, [language]);
  const changeLanguage = (value: Language) => { setLanguage(value); savePreference('leafseamer.language', value); document.documentElement.lang = value === 'zh' ? 'zh-CN' : 'en'; };
  const changeTheme = () => { const value = theme === 'light' ? 'dark' : 'light'; setTheme(value); savePreference('leafseamer.theme', value); };
  return <div className="app" data-theme={theme}><aside className="rail"><div className="wordmark">LeafSeamer</div>
    <nav aria-label="LeafSeamer">{(['devices','commands','automation','schedules','session'] as const).map(id => <button key={id} className={tab === id ? 'active' : ''} aria-current={tab === id ? 'page' : undefined}
      onClick={() => setTab(id)}><Icon name={id}/><span>{copy[id]}</span></button>)}</nav>
    <div className="preferences"><div role="group" aria-label={copy.language}><button onClick={() => changeLanguage('zh')} aria-pressed={language === 'zh'}>简体中文</button><span>/</span><button onClick={() => changeLanguage('en')} aria-pressed={language === 'en'}>English</button></div>
      <button onClick={changeTheme} aria-label={copy.theme}>{theme === 'light' ? copy.light : copy.dark}</button></div>
  </aside><div className="workspace"><header className="topbar"><span className="site">{site?.site_label ?? 'LeafSeamer'}</span><span className="top-status">{state.session ? copy.lastKnown : copy.signedOut}</span>
    <div className="account">{state.session && <><span>{state.loginLabel}</span><button onClick={() => void manager?.logout()} disabled={state.busy}>{copy.logout}</button></>}</div></header>
    <main>{state.notice && <p role="alert" className="notice">{copy[state.notice]}</p>}
      {!state.session || !manager ? <LoginPane manager={manager} state={state} copy={copy} reason={!site?.service_id ? copy.config : location.protocol !== 'https:' ? copy.secure : null}/> :
        tab === 'devices' ? <DevicePane manager={manager} state={state} copy={copy} language={language} openCommands={()=>setTab('commands')}/> :
        tab === 'commands' ? <CommandPane manager={manager} state={state} copy={copy} language={language}/> :
        tab === 'schedules' ? <ScheduleReviewPane key={state.session.session_id} site={site?.seamer??null} language={language}/> :
        tab === 'session' ? <SessionPane manager={manager} state={state} copy={copy}/> :
        <DraftPane site={site!} manager={manager} state={state} copy={copy}/>}
    </main>
  </div></div>;
}
