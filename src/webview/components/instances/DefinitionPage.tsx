import { useEffect, useId, useRef, useState } from 'react';
import { connectionsOf } from '../../lib/connections';
import { expectedText } from '../../lib/expected/carriers';
import { valuesOnPage } from '../../lib/editPlaces';
import { asBus, encodingProtocols } from '../../lib/eligibility';
import { canRepack, type Packed } from '../../lib/descriptions/repack';
import { frameAddress, frameName, frameWord } from '../../lib/frames';
import { adoptionOf } from '../../lib/instances/adoption';
import type { AnyRevision } from '../../lib/instances/edit';
import { at as boxOf, ownValue, sampleOf } from '../../lib/instances/sharedEdit';
import type { DefinitionRevision, Encoding, FrameAssignment, InstanceDesign, MessageDefinition, PublishedMessage, Transmission } from '../../lib/instances/types';
import { configurable, deviceName, deviceOf, effectiveFrame, notPermitted, setHere } from '../../lib/instances/values';
import { byInterface, upgradeWaits } from '../../lib/instances/move';
import type { InstanceView } from '../../lib/instances/view';
import { Go, type Target } from '../../lib/router';
import { list, plural } from '../../lib/routing';
import { upgradable } from '../../lib/upgradeLrus';
import { beginUpgrade } from '../../lib/upgradeLrusSession';
import { capital } from '../../lib/protocols/read';
import { useProject } from '../../model/store';
import type { Frame, PortType, Project } from '../../model/types';
import { EditPacked } from '../descriptions/EditPacked';
import { ENTRY_EDIT } from '../descriptions/EntryForm';
import { leaving } from '../../lib/openEdits';
import { Panel } from '../ui';
import { DefinitionForm } from './DefinitionForm';
import { askedField } from './askedField';
import { InstallationValues } from './InstallationValues';
import { MoveReview } from './MoveReview';
import { NextSteps } from './NextSteps';
import { Revisions, RevisionState } from './Revisions';
import { ValueFrom } from './ValueFrom';
import './instances.css';
import { Editing } from '../readOnly/Editing';
import { useDone } from '../useDone';

const nameOf = (d: InstanceDesign, m: PublishedMessage) => (m.publisher ? deviceName(d, m.publisher) : m.id);

/** A message that several LRUs send: its revisions, who sends it and how, and what they share. */
export function DefinitionPage({ view, definition, messageId, revisionId, asked: link, onRevision, onInstance, onGone }: {
  view: InstanceView;
  definition: MessageDefinition;
  /** The instance that was asked for. Its revision is shown first. */
  messageId?: string;
  /** A link to something that the revision does not state. */
  asked?: Target;
  /** The revision on show, when the caller keeps it. */
  revisionId?: string;
  onRevision?: (id: string) => void;
  onInstance?: (messageId: string) => void;
  onGone?: () => void;
}) {
  const d = view.design;
  const { project, opening, source } = useProject();
  const { revisions } = definition;
  const [picked, setPicked] = useState<string>();
  const [open, setOpen] = useState<{ what: 'all' | 'one' | 'move' | 'frame'; id: string }>();
  const [said, setSaid] = useDone();
  const line = useRef<HTMLParagraphElement>(null);
  /** What a change of one word says, under the table that it was made from. */
  const [saidWord, setSaidWord] = useDone();
  const what = useRef<HTMLDivElement>(null);
  /** The name of the Edit button that a form of one word was opened by. It gets the focus again, in view, when the form goes. */
  const back = useRef<string>(undefined);
  useEffect(() => {
    if (!back.current) return;
    const edit = [...what.current?.querySelectorAll<HTMLElement>('[data-word]') ?? []].find((x) => x.getAttribute('aria-label') === back.current);
    back.current = undefined;
    edit?.focus({ preventScroll: true });
    edit?.scrollIntoView?.({ block: 'center' });
  });
  const asked = d.messages.find((m) => m.id === messageId)?.definition;
  const r = revisions.find((x) => x.id === (onRevision ? revisionId : picked)) ?? revisions.find((x) => x.id === asked) ?? revisions[revisions.length - 1];
  const missing = r && askedField(d, r, link, project);
  const note = useRef<HTMLParagraphElement>(null);
  // Where there is a box for it, the form opens at it. Where there is none, the page says what is not stated.
  useEffect(() => {
    if (!missing) return;
    if (missing.box) setOpen({ what: 'all', id: r.id });
    else note.current?.focus();
  }, [link]);
  if (!r) return null;
  const installed = d.messages.filter((m) => m.definition === r.id);
  const all = d.messages.filter((m) => revisions.some((x) => x.id === m.definition));
  const behind = installed.filter((m) => upgradeWaits(d, m));
  // The revision on show if somebody can still move there, and otherwise the newest.
  const moveTo = all.some((m) => !byInterface(d, m) && m.definition !== r.id) ? r.id : revisions[revisions.length - 1].id;
  const guide = () => beginUpgrade(project, { opening, folder: source.folder }, { screen: 'messages', target: { definition: definition.id, revision: r.id } }, { definition: definition.id, to: r.id });
  const select = (id: string) => { if (id !== r.id) (onRevision ?? setPicked)(id); setOpen(undefined); setSaid(''); setSaidWord(''); };
  const uses = (x: AnyRevision) => {
    const who = d.messages.filter((m) => m.definition === x.id).map((m) => nameOf(d, m));
    const interfaces = d.interfaces.flatMap((i) => i.revisions).filter((i) => i.outputs.some((o) => o.definition === x.id) || i.inputs.some((y) => y.accepts.includes(x.id))).map((i) => `${i.name} ${i.label}`);
    if (!who.length && !interfaces.length) return <span className="muted">Not used</span>;
    return <>{who.length > 8 ? plural(who.length, 'LRU') : list(who)}{interfaces.length > 0 && <div className="muted">{list(interfaces)}</div>}</>;
  };
  /** The two forms of this page take each other's place. */
  const leave = (go: () => void) => leaving(go, 'definition', 'installation', ENTRY_EDIT);
  const editing = open?.what === 'all' && open.id === r.id && r.state === 'working';
  const expected = expectedText(d, r.id);
  const packed = open?.what === 'frame' ? packedAt(project, r, open.id) : undefined;
  const editName = () => what.current?.querySelector(`[data-word="${open?.id}"]`)?.getAttribute('aria-label') ?? undefined;
  return (
    <div className="stack definition-page">
      <div>
        <div className="mono muted">{d.subsystems.find((s) => s.id === r.subsystemId)?.name ?? r.subsystemId} › {r.name} · {definition.id}</div>
        <h1>{r.name}</h1>
        {r.description && <p className="lede">{r.description}</p>}
      </div>
      <p ref={line} tabIndex={-1} aria-live="polite" className={said ? 'ok' : 'sr-only'}>{said}</p>
      {missing && !missing.box && <p ref={note} tabIndex={-1} className="callout warn" role="status">{missing.said}</p>}
      <Panel title="Revisions" note={plural(revisions.length, 'revision')} actions={!adoptionOf(d, r.id) && upgradable(d).includes(definition) && <Editing><button type="button" className="btn" title="A new revision, the descriptions and the LRUs, as one edit" onClick={guide}>Upgrade step by step</button></Editing>}>
        {!adoptionOf(d, r.id) && upgradable(d).includes(definition) && r.state === 'working' && (
          <Editing><div className="row">
            <p>{r.label} is not released, so Upgrade step by step changes it as it is. It makes a new revision only of what is released.</p>
            <button type="button" className="btn" onClick={(e) => e.currentTarget.closest('section')?.querySelector<HTMLButtonElement>(`table [aria-label="Release ${r.label}"]`)?.click()}>First release {r.label}</button>
          </div></Editing>
        )}
        <Revisions view={view} owner={definition} selected={r.id} onSelect={(id) => leave(() => select(id))} onEdit={(id) => { if (!editing || id !== r.id) leave(() => { select(id); setOpen({ what: 'all', id }); }); }} onGone={onGone} uses={uses} />
      </Panel>
      <NextSteps design={d} revision={r} onGuide={guide} />
      <Panel
        title={`What ${r.name} ${r.label} is`} note={<RevisionState revision={r} />}
        actions={r.state === 'working' && !editing && <Editing><button type="button" className="btn" onClick={() => leave(() => { setSaid(''); setOpen({ what: 'all', id: r.id }); })}>{installed.length > 1 ? `Edit for all ${installed.length}` : 'Edit'}</button></Editing>}
      >
        <div ref={what}>
        {editing
          ? <DefinitionForm key={`${r.id} ${missing?.box ?? ''}`} view={view} revision={r} installations={installed.length} arrive={missing?.box && boxOf(...missing.box)} onClose={() => setOpen(undefined)} onDone={(text) => { setOpen(undefined); setSaid(text); line.current?.focus(); }} />
          : <Content d={d} revision={r} onEdit={r.state === 'working' || r === revisions.at(-1) ? { can: (e) => !!portFor(project, r, e), open: (id) => leave(() => { setSaid(''); setSaidWord(''); setOpen({ what: 'frame', id }); }) } : undefined} />}
        </div>
        <p aria-live="polite" className={saidWord ? 'ok' : 'sr-only'}>{saidWord}</p>
        {packed && <EditPacked key={open!.id} view={view} at={packed.at} name={packed.name} onClose={() => { back.current = editName(); setOpen(undefined); }} onDone={({ said: text, design }) => {
          back.current = editName();
          const now = design.definitions.find((x) => x.id === definition.id)!.revisions.at(-1)!;
          if (r.state === 'released') select(now.id);
          setOpen(undefined); setSaidWord(r.state === 'released' ? `${text} It is in the new revision ${now.label}, which no LRU sends yet.` : text);
        }} />}
      </Panel>
      <Panel
        title="Sent by" note={plural(installed.length, 'installation')}
        actions={revisions.length > 1 && all.some((m) => !byInterface(d, m)) && <Editing><button type="button" className="btn" aria-expanded={open?.what === 'move'} onClick={() => leave(() => { setSaid(''); setOpen(open?.what === 'move' ? undefined : { what: 'move', id: r.id }); })}>Move to another revision</button></Editing>}
      >
        {open?.what === 'move' && <MoveReview view={view} definition={definition} to={moveTo} onCancel={() => setOpen(undefined)} onDone={(text, id) => { select(id); setOpen(undefined); setSaid(text); line.current?.focus(); }} />}
        {behind.length > 0 && <p className="muted">{list(behind.map((m) => nameOf(d, m)))} can send a newer revision, by a revision of {behind.length === 1 ? 'its description. Upgrade it' : 'their descriptions. Upgrade them'} on <Go to="devices">Installed LRUs</Go>.</p>}
        {!installed.length ? <p className="muted">{expected ? `${capital(expected)}.` : 'No LRU sends this revision.'}</p> : (
          <Installations project={view.project} d={d} revision={r} installed={installed} selected={messageId} open={open?.what === 'one' ? open.id : undefined} onInstance={onInstance} onSet={(id) => leave(() => { setSaid(''); setOpen(open?.what === 'one' && open.id === id ? undefined : { what: 'one', id }); })} />
        )}
        {open?.what === 'one' && installed.some((m) => m.id === open.id) && <InstallationValues key={open.id} view={view} messageId={open.id} onClose={() => setOpen(undefined)} />}
      </Panel>
    </div>
  );
}

/** The port that a word or frame of a packing is entered on, where no unit names one. Undefined where there is no form for it. */
function portFor(p: Project, r: DefinitionRevision, e: Encoding): PortType | undefined {
  const [protocol, ...others] = encodingProtocols(p, r, e);
  const port = protocol !== undefined && !others.length ? { id: protocol, protocol } : undefined;
  return port && canRepack(port) ? port : undefined;
}
function packedAt(p: Project, r: DefinitionRevision, frame: string): { at: Packed; name: string } | undefined {
  const e = r.encodings.find((x) => x.frames.some((f) => f.id === frame));
  const port = e && portFor(p, r, e);
  if (!port) return undefined;
  const f = e.frames.find((x) => x.id === frame) as Frame;
  const bus = asBus(port.protocol);
  return { at: { definition: r.id, encoding: e.id, frame, type: { id: '', name: r.name, ports: [port] }, port }, name: frameName(bus, f) || `${frameWord(bus)} ${frameAddress(bus, f) ?? f.id}` };
}

/** The shared part: signals, requirements, and the frames with their values. */
function Content({ d, revision: r, onEdit }: { d: InstanceDesign; revision: DefinitionRevision; /** Absent for a released revision that has a newer one. */ onEdit?: { can: (e: Encoding) => boolean; open: (frame: string) => void } }) {
  return (
    <div className="stack">
      <div className="scroll-x">
        <table className="t" aria-label="Signals" style={{ minWidth: 480 }}>
          <thead><tr><th scope="col">Signal</th><th scope="col">Unit</th><th scope="col">Required range</th><th scope="col">Required rate</th></tr></thead>
          <tbody>
            {r.signalIds.map((id) => {
              const s = d.signals.find((x) => x.id === id);
              return (
                <tr key={id}>
                  <th scope="row"><Go to="signals" param={id}>{s?.name ?? id}</Go>{!s && <span className="error"> does not exist</span>}{s?.retiredBy && <span className="warn"> retired</span>}</th>
                  <td>{s?.unit ?? '—'}</td>
                  <td>{s?.range ?? '—'}</td>
                  <td>{s?.rateHz === undefined ? '—' : `${s.rateHz} Hz`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {r.requirements.length > 0 && <p className="secondary">System requirements: {list(r.requirements.map((x) => x.id))}</p>}
      {r.encodings.length === 0 ? <p className="muted">No frames yet. Enter them from a port of an LRU description that sends this message, or they are made when it is put on a bus.</p> : (
        <div className="scroll-x">
          <table className="t" aria-label="Frames" style={{ minWidth: 480 }}>
            <thead><tr><th scope="col">Sent as</th><th scope="col">Frame ID</th><th scope="col">Rate</th><th scope="col">Payload</th><th scope="col">Layout</th>{onEdit && <th scope="col"><span className="sr-only">Edit</span></th>}</tr></thead>
            <tbody>
              {r.encodings.flatMap((e) => {
                const bus = sampleOf(d, e.id)?.bus;
                return e.frames.map((f) => (
                  <tr key={f.id}>
                    <th scope="row">{e.name ?? bus?.protocol ?? 'Not sent yet'}{frameName(bus, f) && `, ${frameName(bus, f)}`} <span className="mono muted">{f.id}</span></th>
                    <td className="mono">{frameAddress(bus, f) ?? <span className="warn">Not set</span>}</td>
                    <td>{f.rateHz} Hz</td>
                    <td>{f.payloadBytes === undefined ? '—' : plural(f.payloadBytes, 'byte')}</td>
                    <td>{f.layout ? 'Defined' : <span className="warn">Not defined</span>}</td>
                    {onEdit && <td>{onEdit.can(e) && <Editing><button type="button" className="btn inst-small" data-word={f.id} aria-label={`Edit ${frameName(bus, f) || frameAddress(bus, f) || f.id} of ${e.name ?? bus?.protocol ?? e.id}`} onClick={() => onEdit.open(f.id)}>Edit</button></Editing>}</td>}
                  </tr>
                ));
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** For an LRU whose own page has no button for this. Where nothing can be set, the button says why. */
function SetOwn({ d, message: m, open, onSet }: { d: InstanceDesign; message: PublishedMessage; open: boolean; onSet: () => void }) {
  const why = useId();
  const sent = d.realizations.filter((r) => r.messageId === m.id);
  const refused = !sent.length ? 'It is on no bus.'
    : configurable(d, m).some((c) => c !== 'layout') ? ''
    : deviceOf(d, m.publisher)?.interfaceRevision === undefined ? 'It has no description, which is what permits this.' : 'Its description does not permit this.';
  // A value that it has against that can be taken back.
  const barred = !!refused && !sent.some((r) => r.frames.some((f) => setHere(f).length));
  return (
    <>
      <Editing><button type="button" className="btn" aria-expanded={open} disabled={barred} aria-describedby={refused ? why : undefined} onClick={onSet}>Set ID or rate for {nameOf(d, m)} only</button></Editing>
      {refused && <div id={why} className="muted">{refused}</div>}
    </>
  );
}

function Installations({ project, d, revision, installed, selected, open, onInstance, onSet }: { project: Project; d: InstanceDesign; revision: DefinitionRevision; installed: PublishedMessage[]; selected?: string; open?: string; onInstance?: (id: string) => void; onSet: (id: string) => void }) {
  return (
    <div className="scroll-x shared-rows">
      <table className="t" aria-label="Installations" style={{ minWidth: 720 }}>
        <thead><tr><th scope="col">LRU</th><th scope="col">Port</th><th scope="col">Bus</th><th scope="col">Frame ID</th><th scope="col">Rate</th><th scope="col">Received by</th><th scope="col"><span className="sr-only">Change</span></th></tr></thead>
        <tbody>
          {installed.flatMap((m) => {
            const device = deviceOf(d, m.publisher);
            const { routes } = connectionsOf(project, m.id);
            const sent = d.realizations.filter((r) => r.messageId === m.id).flatMap((r): { r: Transmission; f?: FrameAssignment }[] => (r.frames.length ? r.frames.map((f) => ({ r, f })) : [{ r }]));
            const rows = Math.max(1, sent.length);
            return Array.from({ length: rows }, (_, i) => {
              const at = sent[i];
              const bus = at && d.buses.find((b) => b.id === at.r.bus);
              const whole = at?.f && effectiveFrame(d, at.r, at.f);
              const bad = at?.f ? notPermitted(d, at.r, at.f) : [];
              const [address, rate] = at?.f ? [ownValue(d, at.r, at.f.id, 'address'), ownValue(d, at.r, at.f.id, 'rate')] : [];
              return (
                <tr key={`${m.id} ${at?.f?.id ?? at?.r.id ?? ''}`} className={m.id === selected ? 'selected' : undefined}>
                  {i === 0 && (
                    <th scope="row" rowSpan={rows}>
                      {m.publisher ? <Go to="devices" param={nameOf(d, m)}>{nameOf(d, m)}</Go> : <span className="error">{m.publishersToSettle?.length ? 'Several publishers' : 'No publisher'}</span>}
                      <div><span className="mono muted">{m.id}</span></div>
                      {onInstance && <button type="button" className="btn" title="Its receivers, frames and software" onClick={() => onInstance(m.id)}>Show below<span className="sr-only">: {nameOf(d, m)}</span></button>}
                    </th>
                  )}
                  {at ? (
                    <>
                      <td>{at.r.port === undefined ? <span className="muted">Any on the bus</span> : device?.ports.find((x) => x.id === at.r.port)?.name ?? <span className="error">{at.r.port}</span>}</td>
                      <td>{bus?.name ?? at.r.bus}{at.r.example && ' (example)'}</td>
                      <td>{address && whole ? <ValueFrom here={address.here} from={revision.label} refused={bad.includes('address')}><span className="mono">{frameAddress(bus, whole) ?? 'Not set'}</span></ValueFrom> : '—'}</td>
                      <td>{rate ? <ValueFrom here={rate.here} from={revision.label} refused={bad.includes('rate')}>{rate.text} Hz</ValueFrom> : '—'}</td>
                    </>
                  ) : <td colSpan={4}><span className="warn">Not sent on any bus</span></td>}
                  {i === 0 && (
                    <>
                      <td rowSpan={rows}>{routes.length ? routes.map((x) => <div key={x.receiver}>{x.receiver}{!x.paths.length && <> <span className="error">not delivered</span></>}</div>) : <span className="muted">Nobody</span>}</td>
                      <td rowSpan={rows}>
                        {valuesOnPage(d, m.id) !== undefined
                          ? <Go className="btn" to="devices" param={nameOf(d, m)} target={{ show: 'published' }} comeBack={{ label: `${revision.name} ${revision.label}` }}>Set ID or rate on {nameOf(d, m)}</Go>
                          : m.publisher && <SetOwn d={d} message={m} open={open === m.id} onSet={() => onSet(m.id)} />}
                      </td>
                    </>
                  )}
                </tr>
              );
            });
          })}
        </tbody>
      </table>
    </div>
  );
}
