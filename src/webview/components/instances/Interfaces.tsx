import { useMemo, useRef, useState } from 'react';
import { waitingIn } from '../../../core/instances/adoption';
import { encodingLabel } from '../../../core/instances/installed';
import { releaseTogether, releaseTogetherProblems } from '../../../core/instances/interfaceEdit';
import type { InstanceDesign, InterfaceDefinition, InterfaceRevision } from '../../../core/instances/types';
import { definitionRevision, interfaceRevision } from '../../../core/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import { Go, INTERFACE_EDIT } from '../../lib/router';
import { list } from '../../../core/routing';
import { ExportPackage } from '../library/ExportPackage';
import { upgradable } from '../../lib/upgradeLrus';
import { beginUpgrade } from '../../lib/upgradeLrusSession';
import { useProject } from '../../model/store';
import { useArrival } from '../useArrival';
import { InterfaceEditor, SETTING_NAMES } from './InterfaceEditor';
import { ReleasedToo } from './ReleaseHere';
import { RevisionState, Revisions } from './Revisions';
import { UpgradeReview } from './UpgradeReview';
import './installation.css';
import { leaving } from '../../lib/openEdits';
import { Editing } from '../readOnly/Editing';
import { useDone } from '../useDone';
import { SupplierReview } from '../supplier/SupplierReview';
import { isBrought, takeFile } from '../../lib/supplier/bring';
import { portsToCompare } from '../../lib/supplier/ports';

/** LRUs named in a row. The rest are counted. */
const NAMED = 8;
const installed = (d: InstanceDesign, revisions: string[]) => d.devices.filter((x) => x.interfaceRevision !== undefined && revisions.includes(x.interfaceRevision));

function Lrus({ design, revisions }: { design: InstanceDesign; revisions: string[] }) {
  const all = installed(design, revisions);
  if (!all.length) return <span className="muted">No LRU</span>;
  return <>{all.slice(0, NAMED).map((x, i) => <span key={x.id}>{i > 0 && ', '}<Go to="devices" param={x.id}>{x.name ?? x.id}</Go></span>)}{all.length > NAMED && ` and ${all.length - NAMED} more`}</>;
}

const hardware = (d: InstanceDesign, r: InterfaceRevision) => list(r.typeIds.map((id) => d.deviceTypes?.find((t) => t.id === id)?.name ?? id)) || 'None';

/** The revisions of an interface, with what can be done with each, and what the chosen one says. */
export function OneInterface({ view, owner, revision, onRevision, onGone, arrive }: {
  view: InstanceView;
  owner: InterfaceDefinition;
  revision?: string;
  onRevision: (id: string) => void;
  onGone: () => void;
  /** Whether a link led here, so that the heading takes the focus. */
  arrive: boolean;
}) {
  const { design } = view;
  const [doing, setDoing] = useState<{ what: 'edit' | 'upgrade' | 'export' | 'supplier'; id: string } | undefined>(() => (isBrought(owner.id) ? { what: 'supplier', id: owner.revisions.at(-1)!.id } : undefined));
  // A sheet that Import spreadsheet sent here.
  const [brought, setBrought] = useState(() => takeFile(owner.id));
  const [said, setSaid] = useDone();
  const line = useRef<HTMLParagraphElement>(null);
  // It stands below the header of the description.
  const heading = useArrival<HTMLHeadingElement>(undefined, arrive);
  const r = owner.revisions.find((x) => x.id === revision) ?? owner.revisions.at(-1)!;
  const waiting = waitingIn(design, r);
  const { project, opening, source } = useProject();
  const guided = upgradable(design).some((x) => x.revisions.some((y) => r.outputs.some((o) => o.definition === y.id) || r.inputs.some((i) => i.accepts.includes(y.id))));
  const go = (id: string) => { onRevision(id); setDoing(undefined); setSaid(''); };
  const leave = (then: () => void) => leaving(then, INTERFACE_EDIT);
  const select = (id: string) => leave(() => go(id));
  const done = (text: string) => { setDoing(undefined); setSaid(text); line.current?.focus(); };
  const others = (id: string) => installed(design, owner.revisions.map((x) => x.id)).filter((x) => x.interfaceRevision !== id).length;
  const newest = owner.revisions.at(-1)!;
  const comparable = useMemo(() => portsToCompare(project, design, newest).ports.length > 0, [project, design, newest]);
  return (
    <section className="stack" aria-label={r.name}>
      <div className="row">
        <h3 ref={heading} tabIndex={-1}>{r.name}</h3>
        {others(newest.id) > 0 && <button type="button" className="btn" title="Compare the revisions, see what is touched, and choose which installed LRUs move" onClick={() => leave(() => { go(newest.id); setDoing({ what: 'upgrade', id: newest.id }); })}>Update supplier ICD</button>}
        {comparable && <button type="button" className="btn" title="Reads the next workbook of the supplier, shows what differs, and makes a draft revision" onClick={() => leave(() => { go(newest.id); setDoing({ what: 'supplier', id: newest.id }); })}>Compare with a supplier workbook</button>}
        {guided && <Editing><button type="button" className="btn" title="A new revision of a message, the descriptions and the LRUs, as one edit" onClick={() => leave(() => beginUpgrade(project, { opening, folder: source.folder }, { screen: 'descriptions', target: { interface: owner.id, revision: r.id } }, { interface: owner.id }))}>Change message step by step</button></Editing>}
      </div>
      {others(newest.id) > 0 && comparable && <p className="muted">Update supplier ICD moves installed LRUs to revision {newest.label}. Compare with a supplier workbook reads the supplier’s next table.</p>}
      {guided && r.state === 'working' && (
        <Editing><p>{r.label} is not released, so Change message step by step changes its messages as they are. It makes a new revision only of what is released. To release it first, press Release revision {r.label}.</p></Editing>
      )}
      <p ref={line} tabIndex={-1} aria-live="polite" className={said ? 'ok' : 'sr-only'}>{said}</p>
      <Revisions
        view={view} owner={owner} selected={r.id} onSelect={select} onEdit={(id) => { if (doing?.what !== 'edit' || doing.id !== id) leave(() => { go(id); setDoing({ what: 'edit', id }); }); }} onGone={onGone}
        uses={(x) => <Lrus design={design} revisions={[x.id]} />}
        actions={(x) => <>
          {/* Back to an older revision is a move, not an upgrade (review point 26). */}
          {others(x.id) > 0 && <button type="button" className="btn" onClick={() => leave(() => { go(x.id); setDoing({ what: 'upgrade', id: x.id }); })}>{installed(design, owner.revisions.slice(owner.revisions.findIndex((y) => y.id === x.id) + 1).map((y) => y.id)).length ? 'Move' : 'Upgrade'} LRUs to {x.label}</button>}
          {x.state === 'released' && <button type="button" className="btn" aria-label={`Export ${x.label}`} title="As a file for other projects" onClick={() => leave(() => { go(x.id); setDoing({ what: 'export', id: x.id }); })}>Export</button>}
        </>}
        releaseWith={releaseTogether} problemsOf={releaseTogetherProblems}
        releaseNote={(x) => <ReleasedToo design={design} revision={x.id} />}
      />
      {!doing && r.state === 'working' && r === owner.revisions.at(-1) && installed(design, [r.id]).length === 0 && others(r.id) > 0 && <p>No LRU has {r.label} yet. Edit it until it says what is new, and then press <strong>Upgrade LRUs to {r.label}</strong>.</p>}
      {!doing && waiting.length > 0 && <p>Next steps for {waiting.map((x, i) => <span key={x.id}>{i > 0 && ', '}<Go to="messages" target={{ definition: design.definitions.find((y) => y.revisions.includes(x))!.id, revision: x.id }}>{x.name} {x.label}</Go></span>)}, which nobody sends yet.</p>}
      {doing?.what === 'upgrade' && <UpgradeReview key={doing.id} view={view} interfaceId={owner.id} to={doing.id} onCancel={() => setDoing(undefined)} onDone={done} />}
      {doing?.what === 'supplier' && <SupplierReview key={doing.id} view={view} owner={owner} brought={brought} onCancel={() => { setBrought(undefined); setDoing(undefined); }} onDone={(id, text) => { setBrought(undefined); onRevision(id); done(text); }} />}
      {doing?.what === 'export' && <ExportPackage key={doing.id} design={design} revision={interfaceRevision(design, doing.id)!} onCancel={() => setDoing(undefined)} onDone={done} />}
      {doing?.what === 'edit' ? <InterfaceEditor key={doing.id} view={view} revisionId={doing.id} onCancel={() => setDoing(undefined)} onDone={(_, text) => done(text)} />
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
      <p><RevisionState revision={r} />. {r.typeIds.length > 1 ? 'LRU types' : 'LRU type'}: {hardware(design, r)}.</p>
      {r.origin && <p>From {r.origin.supplier}{r.origin.source && `, ${r.origin.source}`}{r.origin.label !== r.label && `, where it is ${r.origin.label}`}. <span className="mono muted" style={{ overflowWrap: 'anywhere' }}>{r.origin.id}</span></p>}
      {r.description && <p style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{r.description}</p>}
      <div className="scroll-x">
        <table className="t" aria-label={`Messages that ${r.label} sends`} style={{ minWidth: 640 }}>
          <thead><tr><th scope="col">Sends</th><th scope="col">Required</th><th scope="col">Ports</th><th scope="col">Encodings</th><th scope="col">Each LRU may set</th></tr></thead>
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
        <table className="t" aria-label={`Needs of ${r.label}`} style={{ minWidth: 640 }}>
          <thead><tr><th scope="col">Need</th><th scope="col">Required</th><th scope="col">Ports</th><th scope="col">Accepts</th></tr></thead>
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
