import { Fragment, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { BindingEffect, useNamesAfterEdit } from '../bindings/BindingEffect';
import { editRecords } from '../../../core/editRecords';
import { connectionsOf } from '../../../core/connections';
import { availability } from '../../../core/eligibility';
import { messageById, realizationsOf } from '../../../core/lookup';
import { signalNames } from '../../lib/signalNames';
import { Receives } from '../installed/Receives';
import { Closest } from '../installed/Closest';
import { Why } from '../installed/Why';
import { differsText, isMismatch } from '../../../core/expected/compare';
import { verdictOn } from '../../../core/expected/source';
import { LOST } from '../../../core/instances/findings';
import { publishOutput, setValue } from '../../../core/instances/installations';
import { addressTitle, inputsFor, neededOf, sentOf, setInput, setRedundancy, setStrapped, shownOf, sourceLabel, sourcesFor, takenSources, type Needed, type Sent, type Shown } from '../../../core/instances/installed';
import { inTurn } from '../../../core/instances/sharedEdit';
import { changeSource, subscribe, unsubscribe } from '../../../core/instances/subscriptions';
import type { InstalledDevice, Transmission } from '../../../core/instances/types';
import { describedTransmission, sentFigure } from '../../../core/origin';
import { frameName } from '../../../core/frames';
import { configurable, definitionRevision, deviceName, deviceOf, effectiveFrame, interfaceRevision, messageLabel, messageOf, notAccepted } from '../../../core/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import { rateOn } from '../../../core/rateOn';
import { Go, useCameFrom } from '../../lib/router';
import type { Target } from '../../../core/places';
import { arrivalAt, sourceText } from '../../../core/routeCause';
import { busScreen, list, plural } from '../../../core/routing';
import { leaving } from '../../lib/openEdits';
import type { Project } from '../../../core/model/types';
import { Panel } from '../ui';
import { useArrival } from '../useArrival';
import { Problems } from './Revisions';
import { InstallationValues } from './InstallationValues';
import { UpgradeReview } from './UpgradeReview';
import { SourcedValue } from './SourcedValue';
import { Unsent } from '../installed/Unsent';
import { SendButton } from '../between/SendButton';
import './installation.css';
import { useChanged, useUnapplied } from '../Unapplied';
import { unusedBuses } from '../../../core/receives';
import { newUnavailable } from '../../../core/subscribeGuard';
import { Editing } from '../readOnly/Editing';
import { useDone } from '../useDone';
import { Name, Names } from '../Name';

export type Run = (edit: Parameters<InstanceView['run']>[0], said: string) => boolean;

/** One installed LRU that has an interface: which revision, what it sends, and what it needs. `project` is what the design comes to, for wiring and deliveries. */
export function Installation({ view, project, device, target, apart }: { view: InstanceView; project: Project; /** InstalledDevice.id */ device: string; /** What a link to the LRU was about. */ target?: Target; /** What it shares with others and the way out, for this panel. */ apart?: ReactNode }) {
  const { design } = view;
  const [upgrading, setUpgrading] = useState(false);
  const [labelling, setLabelling] = useState(false);
  const [failed, setFailed] = useState<string[]>([]);
  const [said, setSaid] = useDone();
  const line = useRef<HTMLParagraphElement>(null);
  const [names, watchNames] = useNamesAfterEdit(project);
  const x = deviceOf(design, device);
  const own = interfaceRevision(design, x?.interfaceRevision);
  if (!x || x.interfaceRevision === undefined) return null;
  const name = deviceName(design, device);
  const owner = design.interfaces.find((i) => i.revisions.some((r) => r.id === own?.id));

  const tell = (text: string) => { setSaid(text); setFailed([]); line.current?.focus(); };
  const run: Run = (edit, text) => {
    watchNames();
    const done = view.run(edit);
    if (done.problems.length) { setSaid(''); setFailed(done.problems); return false; }
    tell(text);
    return true;
  };

  return (
    <>
      <Panel
        title="This installation"
        actions={owner && owner.revisions.length > 1 && <button type="button" className="btn" aria-expanded={upgrading} onClick={() => setUpgrading(!upgrading)}>Upgrade LRUs</button>}
      >
        <div className="stack">
          <p ref={line} tabIndex={-1} aria-live="polite" className={said ? 'ok' : 'sr-only'}>{said}</p>
          {!own && <p className="error">{name} has the description revision {x.interfaceRevision}, which does not exist.</p>}
          {own?.state === 'working' && <p className="secondary">{own.label} is a working revision. An edit of it changes every LRU that uses it.</p>}
          <div className="row">
            <span>{x.redundancy ? <>Redundancy group {x.redundancy.group}, channel {x.redundancy.channel}</> : <span className="muted">In no redundancy group</span>}</span>
            <Editing><button type="button" className="btn" aria-expanded={labelling} onClick={() => leaving(() => setLabelling(!labelling), 'group')}>{x.redundancy ? 'Change group' : 'Set group'}</button></Editing>
          </div>
          {labelling && <GroupForm key={name} device={x} onCancel={() => setLabelling(false)} onSet={(to) => { if (run((d) => setRedundancy(d, device, to), 'Group changed.')) setLabelling(false); }} />}
          {names}
          <Problems title="Nothing was changed" problems={failed} />
          {apart}
          {upgrading && owner && <UpgradeReview view={view} interfaceId={owner.id} devices={[device]} onCancel={() => setUpgrading(false)} onDone={(text) => { setUpgrading(false); tell(text); }} />}
        </div>
      </Panel>
      <Sends view={view} project={project} device={device} run={run} target={target} />
      <Receives view={view} project={project} device={device} />
    </>
  );
}

/** The ID of the source, where every unit has its own. */
function Strapped({ value, label, onSet }: { value: string; label: string; onSet: (text: string) => void }) {
  const [text, setText] = useState(value);
  return (
    <Editing><form className="row" onSubmit={(e) => { e.preventDefault(); onSet(text.trim()); }}>
      <label className="field"><span>ID this unit is strapped to</span><input className="mono" size={8} placeholder="Not stated" value={text} aria-label={`ID this unit is strapped to, for ${label}`} onChange={(e) => setText(e.target.value)} /></label>
      {text.trim() !== value && <button type="submit" className="btn">Set</button>}
    </form></Editing>
  );
}

function GroupForm({ device, onSet, onCancel }: { device: InstalledDevice; onSet: (x: InstalledDevice['redundancy']) => void; onCancel: () => void }) {
  const [group, setGroup] = useState(device.redundancy?.group ?? '');
  const [channel, setChannel] = useState(device.redundancy?.channel ?? '');
  useUnapplied('group', 'Redundancy group', useChanged([group, channel]));
  const go = (e: FormEvent) => { e.preventDefault(); onSet({ group, channel }); };
  return (
    <form className="callout stack" aria-label="Redundancy group" onSubmit={go} onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) onCancel(); }}>
      <Editing><div className="row">
        <label className="field"><span>Group</span><input autoFocus type="text" autoComplete="off" placeholder="ADC" value={group} onChange={(e) => setGroup(e.target.value)} /></label>
        <label className="field"><span>Channel</span><input type="text" autoComplete="off" placeholder="L" value={channel} onChange={(e) => setChannel(e.target.value)} /></label>
      </div></Editing>
      <p className="muted">Labels for people. They sort and name LRUs, and connect nothing. Leave both empty to take it out of its group.</p>
      <div className="row"><Editing><button type="submit" className="btn primary">Set</button></Editing><button type="button" className="btn" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}

interface PartProps { view: InstanceView; project: Project; device: string; run: Run }

/** Where a message goes: over this transmission, or over none at all. */
function Receivers({ project, messageId, transmission }: { project: Project; messageId: string; transmission?: Transmission }) {
  const { routes } = connectionsOf(project, messageId);
  const reached = routes.filter((r) => r.paths.some((p) => p.realization.id === transmission?.id)).map((r) => r.receiver);
  const missed = routes.filter((r) => !r.paths.length).map((r) => r.receiver);
  if (!routes.length) return <span className="muted">Nobody</span>;
  return <>{list(reached)}{missed.length > 0 && <div className="error">Not reached: {list(missed)}</div>}{!reached.length && !missed.length && <span className="muted">Nobody on this bus</span>}</>;
}

function Sends({ view, project, device, run, target }: PartProps & { target?: Target }) {
  const arrival = useArrival<HTMLDivElement>(target, target?.show === 'published');
  const { design } = view;
  const rows = sentOf(design, device);
  const busOf = (r: Transmission | undefined) => design.buses.find((b) => b.id === r?.bus);
  const id = addressTitle(rows.flatMap((r) => (r.transmission ? [busOf(r.transmission)] : [])));
  const free = rows.filter((r) => !r.message).map((r) => r.output!);
  const ports = deviceOf(design, device)!.ports;
  /** The message whose values are set for this LRU alone. */
  const [setting, setSetting] = useState<string>();
  return (
    <div id="lru-sends" tabIndex={-1} className="jumped"><Panel title="Sends">
      <SendButton view={view} device={device} way="send" />
      <Unsent view={view} device={device} run={run} />
      <div ref={arrival} tabIndex={-1} className="scroll-x">
        <table className="t" aria-label="Sends" style={{ minWidth: 640 }}>
          <thead><tr><th scope="col">Message</th><th scope="col">Packing</th><th scope="col">Port</th><th scope="col">Bus</th><th scope="col">{id}</th><th scope="col">Rate</th><th scope="col">Received by</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={7} className="muted">Its description says nothing that it sends.</td></tr>}
            {rows.map(({ message: m, output, transmission: r }: Sent, i) => {
              if (!m) {
                const what = definitionRevision(design, output!.definition)?.name ?? output!.definition;
                return (
                  <tr key={output!.id}>
                    <th scope="row">{what}</th>
                    <td colSpan={6}><div className="row"><span className={output!.required ? 'error' : 'muted'}>{output!.required ? 'Required, and not sent' : 'Optional, not sent'}</span>
                      <Editing><button type="button" className="btn" aria-label={`Send ${what}`} onClick={() => run((d, newId) => publishOutput(d, device, output!.id, newId), `Sends ${what}. It is on no bus yet.`)}>Send</button></Editing></div></td>
                  </tr>
                );
              }
              const what = definitionRevision(design, m.definition);
              const again = i > 0 && rows[i - 1].message === m;
              const bus = busOf(r);
              const from = r?.port === undefined ? undefined : ports.find((p) => p.id === r.port)?.name ?? r.port;
              const wired = bus ? ports.filter((p) => p.bus === bus.id).map((p) => p.name) : [];
              return (
                <Fragment key={r?.id ?? m.id}>
                <tr>
                  <th scope="row">
                    {again ? <span className="sr-only">{what?.name}</span> : <><Go to="messages" param={m.id}>{what?.name ?? m.id}</Go> <span className="muted">{what?.label}</span></>}
                    <div className="mono muted">{r?.id ?? m.id}</div>
                    {r && !again && configurable(design, m).some((c) => c !== 'layout') && <Editing><button type="button" className="btn inst-small" aria-label={`Set values of ${what?.name}`} aria-expanded={setting === m.id} onClick={() => leaving(() => setSetting(setting === m.id ? undefined : m.id), 'installation')}>Set values</button></Editing>}
                    {!output && !again && (
                      <div className="row"><span className="error">Its description does not send this</span>
                        {free.filter((o) => o.definition === m.definition || design.definitions.some((x) => [o.definition, m.definition].every((y) => x.revisions.some((z) => z.id === y)))).map((o) => (
                          <Editing key={o.id}><button type="button" className="btn" title={o.id} onClick={() => run((d, newId) => publishOutput(d, device, o.id, newId, m.id), `${what?.name} is now the message ${o.id} of the description.`)}>Make it the message {definitionRevision(design, o.definition)?.name} {definitionRevision(design, o.definition)?.label}</button></Editing>
                        ))}
                      </div>
                    )}
                  </th>
                  {r ? (
                    <>
                      <td><Packing view={view} transmission={r} /></td>
                      <td>{from ?? (wired.length ? list(wired) : <span className="error">Unconnected</span>)}{from !== undefined && !wired.includes(from) && <div className="error">Not wired to this bus</div>}</td>
                      <td>{bus ? <Go to={busScreen(project, bus.name)} param={bus.name} className="whole">{bus.name}</Go> : <span className="error">{r.bus} (does not exist)</span>}</td>
                      <td><Value view={view} transmission={r} setting="address" run={run} /></td>
                      <td>{r.frames.length ? <Value view={view} transmission={r} setting="rate" run={run} /> : bus ? rateOn(project, m.id, bus.name) : ''}</td>
                    </>
                  ) : <td colSpan={5} className="warn">On no bus yet. <Go to="messages" param={m.id}>Put it on one</Go></td>}
                  <td><Receivers project={project} messageId={m.id} transmission={r} /></td>
                </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {setting !== undefined && rows.some((x) => x.message?.id === setting) && <div style={{ marginTop: 12 }}><InstallationValues key={setting} view={view} messageId={setting} onClose={() => setSetting(undefined)} /></div>}
    </Panel></div>
  );
}

/** The frames or words that the message is sent in, as its description packs them. */
function Packing({ view: { design }, transmission: r }: { view: InstanceView; transmission: Transmission }) {
  const m = messageOf(design, r.messageId);
  const encoding = m && definitionRevision(design, m.definition)?.encodings.find((e) => e.id === r.encodingId);
  if (!encoding) return <span className="muted">Not stated</span>;
  const word = design.buses.find((b) => b.id === r.bus)?.protocol === 'ARINC 429' ? 'word' : 'frame';
  return <>{encoding.name && <div>{encoding.name}</div>}<div className="muted">{plural(r.frames.length, word)}</div></>;
}

/** A value with where it is from. One that is set here can be taken back. Where an LRU has several, each says which frames it is of. */
function Value({ view, transmission: r, setting, run }: { view: InstanceView; transmission: Transmission; setting: 'address' | 'rate'; run: Run }) {
  const { design } = view;
  const m = messageOf(design, r.messageId);
  const from = m && definitionRevision(design, m.definition);
  const specified = describedTransmission(design, r);
  const allowed = configurable(design, m).includes(setting);
  const values = shownOf(design, r, setting === 'address' ? 'address' : 'rateHz');
  if (!values.length) return <span className="muted">None</span>;
  const bus = design.buses.find((b) => b.id === r.bus);
  const frameOf = (id: string) => r.frames.find((f) => f.id === id)!;
  const named = (id: string) => { const whole = effectiveFrame(design, r, frameOf(id)); return (whole && frameName(bus, whole)) || id; };
  /** Addresses that are not set here stand in one line, as they tell their frames apart by themselves. */
  const together = setting === 'address' ? values.filter((v) => v.from !== 'installation' && v.value !== undefined) : [];
  const figureOf = (v: Shown) => sentFigure(design, r, frameOf(v.frames[0]), setting, bus);
  return (
    <>
      {[...new Set(together.map((v) => figureOf(v).origin))].map((origin) => {
        const same = together.filter((v) => figureOf(v).origin === origin);
        return <div key={origin}><SourcedValue figure={{ ...figureOf(same[0]), text: same.map((v) => v.value).join(', ') }} mono /></div>;
      })}
      {values.filter((v) => !together.includes(v)).map((v) => {
        const figure = figureOf(v);
        return (
          <div key={v.frames[0]}>
            {/* The addresses of several frames are told apart by themselves. A rate is not. */}
            {setting === 'rate' && values.length > 1 && <div className="muted">For {list(v.frames.map(named))}</div>}
            {/* The address is shown as stored: frames that are told apart by their label only are one row here. */}
            <SourcedValue figure={setting === 'address' ? { ...figure, text: v.value } : figure} mono={setting === 'address'} refused={v.from === 'installation' && !allowed} />{' '}
            {v.from === 'installation' && v.inherited !== undefined && (
              <Editing><button
                type="button" className="btn inst-small" aria-label={`Use ${specified ? 'specified' : 'shared'} ${v.inherited} for ${v.frames.join(', ')}`}
                onClick={() => run(inTurn(v.frames.map((f) => (y) => setValue(y, f, setting, undefined))), `${v.inherited} again, from ${from?.name} ${from?.label}.`)}
              >Use {specified ? 'specified' : 'shared'} {v.inherited}</button></Editing>
            )}
          </div>
        );
      })}
    </>
  );
}

/** Which need the messages are listed for, and how one is chosen. */
interface Choosing { chosen?: string; onChoose?: (input: string) => void }

/** Each need of the description with its source, as Receives shows it. */
export function NeedsTable({ view, project, device, run, chosen, onChoose }: PartProps & Choosing) {
  const rows = neededOf(view.design, device);
  return (
    <>
      <div className="rcv-table">
        <table className="t" role="table" aria-label="Needs">
          <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Need</th><th scope="col" role="columnheader">Source</th><th scope="col" role="columnheader">State</th><th scope="col" role="columnheader"><span className="sr-only">Change</span></th></tr></thead>
          <tbody role="rowgroup">
            {rows.length === 0 && <tr role="row"><td role="cell" colSpan={4} className="muted">Its description has no needs.</td></tr>}
            {rows.map((x) => <NeedRow key={x.input?.id ?? x.sources[0].id} view={view} project={project} device={device} run={run} need={x} chosen={chosen} onChoose={onChoose} />)}
          </tbody>
        </table>
      </div>
    </>
  );
}

function NeedRow({ view, project, device, run, need: { input, sources }, chosen, onChoose }: PartProps & Choosing & { need: Needed }) {
  const { design } = view;
  const uid = useId();
  /** The subscription that gets another source, or '' for an input that has none. */
  const [choosing, setChoosing] = useState<string>();
  const [picked, setPicked] = useState('');
  const button = useRef<HTMLButtonElement>(null);
  // Back from a link under "Show differences", which is closed again, the keyboard is on the button of the need.
  const row = `need:${input?.id}`;
  const [from] = useCameFrom();
  useEffect(() => { if (from === row) button.current?.focus({ preventScroll: true }); }, []);
  const name = deviceName(design, device);
  const own = interfaceRevision(design, deviceOf(design, device)?.interfaceRevision);
  const owner = own && design.interfaces.find((i) => i.revisions.some((r) => r.id === own.id));
  const label = input?.name ?? 'No need';
  const strap = deviceOf(design, device)?.strapped?.find((x) => x.input === input?.id)?.address ?? '';
  // Each row has a form of its own.
  const key = `source${uid}`;
  useUnapplied(key, `Source of ${label}`, choosing !== undefined && picked !== '');
  // Asked of the edit itself, as the store asks it: it is this input that has to take the message.
  const barredBy = (messageId: string) => newUnavailable(project, editRecords(project, (d) => (choosing ? changeSource(d, choosing, messageId) : subscribe(d, { messageId, device, input: input!.id }))).project)[0]?.why;
  const options = input && choosing !== undefined ? sourcesFor(design, device, input.id, choosing || undefined).map((m) => ({ m, arrival: arrivalAt(project, m.id, name, input), barred: barredBy(m.id) })) : [];
  const taken = input && choosing !== undefined && !options.length ? takenSources(design, device, input.id, choosing || undefined) : [];
  const barred = options.filter((x) => x.barred !== undefined);
  const near = options.filter((x) => x.barred === undefined && x.arrival.by.length);
  const far = options.filter((x) => x.barred === undefined && !x.arrival.by.length);
  const missed = far.find((x) => x.m.id === picked)?.arrival;
  const option = ({ m, arrival }: (typeof options)[number]) => <option key={m.id} value={m.id}>{sourceText(sourceLabel(design, m), arrival)}</option>;
  const start = (id: string) => leaving(() => { setPicked(''); setChoosing(choosing === id ? undefined : id); }, key);
  const stop = () => { setChoosing(undefined); button.current?.focus(); };
  const assign = () => {
    const m = messageOf(design, picked);
    if (!m || !input) return;
    if (run((d) => (choosing ? changeSource(d, choosing, m.id) : subscribe(d, { messageId: m.id, device, input: input.id })), `${label} now reads ${messageLabel(design, m)}.`)) setChoosing(undefined);
  };
  const accepts = input?.accepts.map((id) => { const r = definitionRevision(design, id); return r ? `${r.name} ${r.label}` : id; });
  const ports = input?.ports.map((id) => design.deviceTypes?.find((t) => t.id === deviceOf(design, device)?.typeId)?.ports.find((p) => p.id === id)?.id ?? id);
  const first = (
    <th scope="row" role="rowheader" rowSpan={Math.max(1, sources.length) + (choosing === undefined ? 0 : 1)}>
      {input ? <><Name of={input.name} /> <span className={input.required ? undefined : 'muted'}>{input.required ? 'required' : 'optional'}</span></> : <span className="error">Its description has no need for this</span>}
      {ports && ports.length > 0 && <div className="muted">Arrives at {ports.join(' or ')}</div>}
      {(accepts || (input && onChoose)) && (
        <div className="muted">
          {accepts && <>Accepts {accepts.length ? <Names of={accepts} /> : 'nothing'} </>}
          {input && onChoose && <button type="button" className="jump" aria-pressed={chosen === input.id} aria-label={`Show messages for ${input.name}`} onClick={() => onChoose(input.id)}>{chosen === input.id ? 'Show all messages' : 'Show messages'}</button>}
        </div>
      )}
      {input?.configurable?.includes('address') && <Strapped key={strap} value={strap} label={input.name} onSet={(text) => run((d) => setStrapped(d, device, input.id, text), text ? `${label} is strapped to ${text}.` : `${label} has no strapped ID stated.`)} />}
    </th>
  );
  return (
    <>
      {sources.length === 0 && (
        <tr role="row">
          {first}
          <td role="cell" data-label="Source">{input?.required ? <span className="error">No source yet</span> : <span className="muted">Not used</span>}</td>
          <td role="cell" data-label="State">{input?.required ? <><span className="badge warn">Unresolved</span><div className="muted">Choose a source with Assign.</div></> : <span className="muted">No source</span>}</td>
          <td role="cell"><Editing><button ref={button} type="button" className="btn" aria-label={`Assign ${label}`} aria-expanded={choosing === ''} onClick={() => start('')}>Assign</button></Editing></td>
        </tr>
      )}
      {sources.map((s, i) => {
        const m = messageOf(design, s.messageId);
        const source = m ? messageLabel(design, m) : s.messageId;
        const buses = [...new Set(connectionsOf(project, s.messageId).routes.find((r) => r.receiver === name)?.paths.map((p) => p.bus) ?? [])];
        // Path by path, so that one that works does not hide one that does not.
        const sent = realizationsOf(project, s.messageId);
        const paths = sent.length ? sent : [undefined];
        const failed = paths.flatMap((r) => { const { reasons } = availability(project, name, s.messageId, r?.id); return reasons.length ? [{ r, reasons }] : []; });
        // A bus that the LRU has no port on is no fault while another path works.
        const unused = unusedBuses(project, name, s.messageId);
        const broken = failed.filter(({ r }) => !r || !unused.includes(r.bus));
        // It arrives, and is not what the need expects: that is the state, and not that it is delivered.
        const verdict = m && input ? verdictOn(design, input, deviceOf(design, device), m.id) : undefined;
        const other = verdict ? [...new Set(verdict.paths.filter((x) => !x.compared.equal).map((x) => differsText(x.compared)).filter(Boolean))] : [];
        const refused = !!verdict && !verdict.accepted;
        const differs = !verdict?.paths.length || verdict.paths.some((x) => x.compared.rows.some(isMismatch));
        return (
          <tr key={s.id} role="row" data-place={`need ${s.id}`}>
            {i === 0 && first}
            <td role="cell" data-label="Source">
              {m ? <Go to="messages" param={m.id}><Name of={source} /></Go> : <span className="error">{source} (does not exist)</span>}
              {m && <span className="muted"> {definitionRevision(design, m.definition)?.label}</span>}
              {(messageById(project, s.messageId)?.signalIds.length ?? 0) > 0 && <div className="muted">{signalNames(project, messageById(project, s.messageId)!.signalIds)}</div>}
              {m && input && refused && <div className="error">This need does not accept {notAccepted(design, input, m)}</div>}
              {i > 0 && <div className="error">A need takes one source</div>}
            </td>
            <td role="cell" data-label="State">
              <div>{buses.length && (refused || other.length) ? <span className={refused || verdict!.paths.some((x) => x.compared.rows.some((y) => !y.same && LOST.has(y.field))) ? 'error' : 'warn'}>Arrives on <Names of={buses} />, but {differs ? 'not as expected' : 'it is not known whether as expected'}{refused ? '' : `: ${other.join(' ')}`}</span> : buses.length ? <span className="ok">Delivered on <Names of={buses} /></span> : m ? <Go to="topology" param={m.id} target={{ receiver: name }} aria-label={`${source} is not delivered: show on Topology`}><span className="error">Not delivered</span></Go> : <span className="error">Not delivered</span>}</div>
              {unused.map((bus) => <div key={bus} className="muted">Not used here: {name} is not on {bus}</div>)}
              {broken.map(({ r, reasons }) => (
                <div key={r?.id ?? ''} className="warn">{r && buses.includes(r.bus) && reasons.every((x) => x.kind === 'revision') ? '' : `Unavailable${r ? ` on ${r.bus}` : ''}:`}<Why project={project} lru={name} reasons={reasons} bus={r?.bus} what={`${source}${r ? ` on ${r.bus}` : ''} for ${label}`} back={{ label: `${name} › Receives` }} /></div>
              ))}
            </td>
            <td role="cell">
              <div className="row rcv-acts"><Editing>
                {input && <button ref={button} type="button" className="btn" aria-label={`Change source of ${label}`} aria-expanded={choosing === s.id} onClick={() => start(s.id)}>Change source</button>}
                {!input && inputsFor(design, s).map((to) => <button key={to.id} type="button" className="btn" onClick={() => run((d) => setInput(d, s.id, to.id), `${to.name} now reads ${source}.`)}>Read it at {to.name}</button>)}
                <button type="button" className="btn" aria-label={`Remove source ${source}`} onClick={() => run((d) => unsubscribe(d, s.id), `${name} no longer reads ${source}.`)}>Remove source</button>
              </Editing></div>
            </td>
          </tr>
        );
      })}
      {choosing !== undefined && (
        <tr role="row">
          <td role="cell" colSpan={3}>
            {owner && own && input && !input.accepts.length ? (
              <div className="row">
                <span>{label} accepts no message yet, so it has no source to choose.</span>
                <Go to="devices" target={{ interface: owner.id, revision: own.id, tab: 'needs' }} comeBack={{ label: `${name} › Receives` }}>Choose the message it accepts</Go>
                <button type="button" className="btn" onClick={stop}>Close</button>
              </div>
            ) : options.length === 0 ? (
              <div className="stack" style={{ gap: 8 }}>
                <div className="row"><span>{taken.length ? `No ${choosing ? 'other ' : ''}source is free for ${label}.` : `No ${choosing ? 'other ' : ''}LRU sends what ${label} accepts.`}</span><button type="button" className="btn" onClick={stop}>Close</button></div>
                {taken.length > 0 && <ul className="as-list">{taken.map((x) => <li key={x}>{x}</li>)}</ul>}
                {input && <Closest known={taken.length > 0} project={project} device={name} input={input} not={sources.find((x) => x.id === choosing)?.messageId} back={{ label: `${name} › Receives`, row }} />}
              </div>
            ) : (
              <div className="row" onKeyDown={(e) => { if (e.key === 'Escape') stop(); }}>
                <Editing><label htmlFor={uid}>Source for {label}</label>
                <select id={uid} autoFocus value={picked} onChange={(e) => setPicked(e.target.value)}>
                  <option value="">Choose…</option>
                  {near.map(option)}
                  {far.length > 0 && <optgroup label="Cannot be delivered as it is wired">{far.map(option)}</optgroup>}
                  {barred.length > 0 && <optgroup label="Not available, so it cannot be chosen" disabled>{barred.map(({ m, arrival }) => <option key={m.id} value={m.id} disabled>{sourceText(sourceLabel(design, m), arrival)}</option>)}</optgroup>}
                </select>
                <button type="button" className="btn primary" disabled={!picked} onClick={assign}>Use this source</button></Editing>
                {choosing && picked && <ChangedSource project={project} id={choosing} messageId={picked} />}
                <button type="button" className="btn" onClick={stop}>Cancel</button>
                {barred.length > 0 && <ul className="as-list" style={{ flexBasis: '100%' }}>{barred.map(({ m, barred: why }) => <li key={m.id}>{sourceLabel(design, m)} cannot be chosen. {why}</li>)}</ul>}
                {missed && <p className="warn" role="status" style={{ flexBasis: '100%' }}>It cannot be delivered: {missed.why}. {missed.detail}</p>}
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

/** What another source does to names, worked out by trying it. */
function ChangedSource({ project, id, messageId }: { project: Project; id: string; messageId: string }) {
  const after = useMemo(() => editRecords(project, (d) => changeSource(d, id, messageId)).project, [project, id, messageId]);
  return <BindingEffect before={project} after={after} />;
}
