import { useRef, useState } from 'react';
import { waitingIn } from '../../lib/instances/adoption';
import { encodingLabel } from '../../lib/instances/installed';
import { releaseTogether, releaseTogetherProblems, workingDefinitions } from '../../lib/instances/interfaceEdit';
import type { InstanceDesign, InterfaceDefinition, InterfaceRevision } from '../../lib/instances/types';
import { definitionRevision, interfaceRevision } from '../../lib/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import { Go } from '../../lib/router';
import { list, plural } from '../../lib/routing';
import { ExportPackage } from '../library/ExportPackage';
import { ImportPackage } from '../library/ImportPackage';
import { Panel } from '../ui';
import { useArrival } from '../useArrival';
import { InterfaceEditor, SETTING_NAMES } from './InterfaceEditor';
import { RevisionState, Revisions } from './Revisions';
import { UpgradeReview } from './UpgradeReview';
import './installation.css';

/** LRUs named in a row. The rest are counted. */
const NAMED = 8;
const installed = (d: InstanceDesign, revisions: string[]) => d.devices.filter((x) => x.interfaceRevision !== undefined && revisions.includes(x.interfaceRevision));

function Lrus({ design, revisions }: { design: InstanceDesign; revisions: string[] }) {
  const all = installed(design, revisions);
  if (!all.length) return <span className="muted">No LRU</span>;
  return <>{all.slice(0, NAMED).map((x, i) => <span key={x.id}>{i > 0 && ', '}<Go to="devices" param={x.id}>{x.name ?? x.id}</Go></span>)}{all.length > NAMED && ` and ${all.length - NAMED} more`}</>;
}

/** The interfaces of a project, with their revisions and the LRUs that have them. */
export function Interfaces({ view, selected, revision, onSelect }: {
  view: InstanceView;
  /** InterfaceDefinition.id */
  selected?: string;
  /** Its revision that is shown. Without one, the newest. */
  revision?: string;
  onSelect: (id: string | undefined, revision?: string) => void;
}) {
  const { design } = view;
  const [making, setMaking] = useState<'new' | 'import'>();
  const [said, setSaid] = useState('');
  const line = useRef<HTMLParagraphElement>(null);
  const tell = (text: string) => { setSaid(text); line.current?.focus(); };
  const open = design.interfaces.find((x) => x.id === selected);
  // The form for a new interface, and that of the one that is open, each with edits that are not applied.
  const [made, setMade] = useState(false);
  const [edited, setEdited] = useState(false);
  const [asking, setAsking] = useState<{ go: () => void }>();
  const leave = (touched: boolean) => (go: () => void) => { if (touched) setAsking({ go }); else go(); };
  const leaveOpen = leave(edited);
  const start = (what: 'new' | 'import') => leave(made)(() => { setSaid(''); setMaking(making === what ? undefined : what); });
  return (
    <Panel
      title="Interfaces" note="What an LRU sends and needs, defined once for all LRUs of a kind"
      actions={<div className="row">
        <button type="button" className="btn" aria-expanded={making === 'import'} title="From another project or a supplier" onClick={() => start('import')}>Import package</button>
        <button type="button" className="btn" aria-expanded={making === 'new'} onClick={() => start('new')}>New interface</button>
      </div>}
    >
      <div className="stack">
        <p ref={line} tabIndex={-1} aria-live="polite" className={said ? 'ok' : 'sr-only'}>{said}</p>
        {asking && (
          <div className="callout warn stack" role="alertdialog" aria-label="Discard the edits of the interface">
            <p>The interface has edits that are not applied. They would be lost.</p>
            <div className="row">
              <button type="button" className="btn danger" onClick={() => { setAsking(undefined); asking.go(); }}>Discard the edits</button>
              <button type="button" className="btn" autoFocus onClick={() => setAsking(undefined)}>Keep editing</button>
            </div>
          </div>
        )}
        {making === 'new' && <InterfaceEditor view={view} onTouched={setMade} onCancel={() => setMaking(undefined)} onDone={(id, text) => { setMaking(undefined); onSelect(id); tell(text); }} />}
        {making === 'import' && <ImportPackage view={view} onCancel={() => setMaking(undefined)} onDone={(id, r, text) => { setMaking(undefined); onSelect(id, r); tell(text); }} />}
        {design.interfaces.length === 0 ? !making && <p className="muted">No interfaces yet. An interface says what LRUs of one kind send and need, so that several of them are kept the same.</p> : (
          <div className="scroll-x">
            <table className="t" aria-label="Interfaces" style={{ minWidth: 560 }}>
              <thead><tr><th scope="col">Interface</th><th scope="col">Revisions</th><th scope="col">Hardware</th><th scope="col">Installed as</th></tr></thead>
              <tbody>
                {design.interfaces.map((x) => {
                  const last = x.revisions.at(-1)!;
                  return (
                    <tr key={x.id} className={x === open ? 'selected' : undefined}>
                      <th scope="row"><button type="button" className="sig-link" aria-expanded={x === open} onClick={() => leaveOpen(() => { setSaid(''); onSelect(x === open ? undefined : x.id); })}>{last.name}</button><div className="mono muted">{x.id}</div>{last.origin && <div className="muted">from {last.origin.supplier}</div>}</th>
                      <td>{list(x.revisions.map((r) => r.label))}{x.revisions.some((r) => r.state === 'working') && <div className="warn">{list(x.revisions.filter((r) => r.state === 'working').map((r) => r.label))} working</div>}</td>
                      <td>{hardware(design, last)}</td>
                      <td><Lrus design={design} revisions={x.revisions.map((r) => r.id)} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {selected !== undefined && !open && <p className="muted" role="status">There is no interface {selected} in this project.</p>}
        {open && <OneInterface key={open.id} view={view} owner={open} revision={revision} leave={leaveOpen} onTouched={setEdited} onRevision={(id) => onSelect(open.id, id)} onGone={() => { onSelect(undefined); tell('Removed the interface. Undo brings it back.'); }} />}
      </div>
    </Panel>
  );
}

const hardware = (d: InstanceDesign, r: InterfaceRevision) => list(r.typeIds.map((id) => d.deviceTypes?.find((t) => t.id === id)?.name ?? id)) || 'None';

function OneInterface({ view, owner, revision, leave, onTouched, onRevision, onGone }: {
  view: InstanceView;
  owner: InterfaceDefinition;
  revision?: string;
  /** Does it, once it is clear that open edits may go. */
  leave: (go: () => void) => void;
  onTouched: (touched: boolean) => void;
  onRevision: (id: string) => void;
  onGone: () => void;
}) {
  const { design } = view;
  const [doing, setDoing] = useState<{ what: 'edit' | 'upgrade' | 'export'; id: string }>();
  const [said, setSaid] = useState('');
  const line = useRef<HTMLParagraphElement>(null);
  // It stands below the list, which can be long.
  const heading = useArrival<HTMLHeadingElement>(undefined, true);
  const r = owner.revisions.find((x) => x.id === revision) ?? owner.revisions.at(-1)!;
  const waiting = waitingIn(design, r);
  const go = (id: string) => { onRevision(id); setDoing(undefined); setSaid(''); };
  const select = (id: string) => leave(() => go(id));
  const done = (text: string) => { setDoing(undefined); setSaid(text); line.current?.focus(); };
  const others = (id: string) => installed(design, owner.revisions.map((x) => x.id)).filter((x) => x.interfaceRevision !== id).length;
  return (
    <section className="stack" aria-label={r.name}>
      <h3 ref={heading} tabIndex={-1}>{r.name}</h3>
      <p ref={line} tabIndex={-1} aria-live="polite" className={said ? 'ok' : 'sr-only'}>{said}</p>
      <Revisions
        view={view} owner={owner} selected={r.id} onSelect={select} onEdit={(id) => { if (doing?.what !== 'edit' || doing.id !== id) leave(() => { go(id); setDoing({ what: 'edit', id }); }); }} onGone={onGone}
        uses={(x) => <Lrus design={design} revisions={[x.id]} />}
        actions={(x) => <>
          {others(x.id) > 0 && <button type="button" className="btn" aria-label={`Upgrade LRUs to ${x.label}`} onClick={() => leave(() => { go(x.id); setDoing({ what: 'upgrade', id: x.id }); })}>Upgrade LRUs</button>}
          {x.state === 'released' && <button type="button" className="btn" aria-label={`Export ${x.label}`} title="As a file for other projects" onClick={() => leave(() => { go(x.id); setDoing({ what: 'export', id: x.id }); })}>Export</button>}
        </>}
        releaseWith={releaseTogether} problemsOf={releaseTogetherProblems}
        releaseNote={(x) => {
          const along = workingDefinitions(design, x.id).map((id) => { const m = definitionRevision(design, id)!; return `${m.name} ${m.label}`; });
          return along.length > 0 && <p>This also releases {plural(along.length, 'message definition')}: {list(along)}.</p>;
        }}
      />
      {!doing && r.state === 'working' && r === owner.revisions.at(-1) && installed(design, [r.id]).length === 0 && others(r.id) > 0 && <p>No LRU has {r.label} yet. Edit it until it says what is new, and then press <strong>Upgrade LRUs</strong>.</p>}
      {!doing && waiting.length > 0 && <p>Next steps for {waiting.map((x, i) => <span key={x.id}>{i > 0 && ', '}<Go to="messages" target={{ definition: design.definitions.find((y) => y.revisions.includes(x))!.id, revision: x.id }}>{x.name} {x.label}</Go></span>)}, which nobody sends yet.</p>}
      {doing?.what === 'upgrade' && <UpgradeReview key={doing.id} view={view} interfaceId={owner.id} to={doing.id} onCancel={() => setDoing(undefined)} onDone={done} />}
      {doing?.what === 'export' && <ExportPackage key={doing.id} design={design} revision={interfaceRevision(design, doing.id)!} onCancel={() => setDoing(undefined)} onDone={done} />}
      {doing?.what === 'edit' ? <InterfaceEditor key={doing.id} view={view} revisionId={doing.id} onTouched={onTouched} onCancel={() => setDoing(undefined)} onDone={(_, text) => done(text)} />
        : <Content design={design} revision={interfaceRevision(design, r.id)!} />}
    </section>
  );
}

/** What one revision says, to read. */
function Content({ design, revision: r }: { design: InstanceDesign; revision: InterfaceRevision }) {
  const named = (id: string) => { const x = definitionRevision(design, id); return x ? `${x.name} ${x.label}` : `${id} (does not exist)`; };
  const ports = (x: string[]) => list(x) || <span className="warn">None chosen</span>;
  return (
    <div className="stack">
      <p><RevisionState revision={r} />. Runs on {hardware(design, r)}.</p>
      {r.origin && <p>From {r.origin.supplier}{r.origin.source && `, ${r.origin.source}`}{r.origin.label !== r.label && `, where it is ${r.origin.label}`}. <span className="mono muted" style={{ overflowWrap: 'anywhere' }}>{r.origin.id}</span></p>}
      {r.description && <p>{r.description}</p>}
      <div className="scroll-x">
        <table className="t" aria-label={`Outputs of ${r.label}`} style={{ minWidth: 640 }}>
          <thead><tr><th scope="col">Output</th><th scope="col">Required</th><th scope="col">Ports</th><th scope="col">Encodings</th><th scope="col">Each LRU may set</th></tr></thead>
          <tbody>
            {r.outputs.length === 0 && <tr><td colSpan={5} className="muted">It sends nothing.</td></tr>}
            {r.outputs.map((o) => (
              <tr key={o.id}>
                <th scope="row">{named(o.definition)}<div className="mono muted">{o.id}</div></th><td>{o.required ? 'Yes' : 'No'}</td><td>{ports(o.ports)}</td>
                <td>{o.encodings.length ? o.encodings.map((e) => <div key={e}>{encodingLabel(design, o.definition, e)}</div>) : <span className="muted">None</span>}</td>
                <td>{o.configurable.length ? o.configurable.map((s) => <div key={s}>{SETTING_NAMES[s]}</div>) : <span className="muted">Nothing</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="scroll-x">
        <table className="t" aria-label={`Inputs of ${r.label}`} style={{ minWidth: 640 }}>
          <thead><tr><th scope="col">Input</th><th scope="col">Required</th><th scope="col">Ports</th><th scope="col">Accepts</th></tr></thead>
          <tbody>
            {r.inputs.length === 0 && <tr><td colSpan={4} className="muted">It needs nothing.</td></tr>}
            {r.inputs.map((i) => (
              <tr key={i.id}>
                <th scope="row">{i.name}<div className="mono muted">{i.id}</div></th><td>{i.required ? 'Yes' : 'No'}</td><td>{ports(i.ports)}</td><td>{list(i.accepts.map(named)) || <span className="warn">Nothing</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
