import { useMemo, useState } from 'react';
import { beginLru } from '../../lib/addLruSession';
import { looseOf, newest, sharing, targetOf, titleOf, type Description } from '../../lib/descriptions/list';
import { sentBy } from '../../lib/descriptions/packings';
import { beginInstall } from '../../lib/installLruSession';
import type { InstanceView } from '../../lib/instances/view';
import { deleteType, nextTypeId } from '../../lib/interfaces';
import { leaving } from '../../lib/openEdits';
import { Go, INTERFACE_EDIT, select, type Target } from '../../lib/router';
import { list, plural } from '../../lib/routing';
import { useProject } from '../../model/store';
import { InterfaceEditor, NEW_INTERFACE } from '../instances/InterfaceEditor';
import { TypeEditor, type TypeDraft } from '../interfaces/TypePanel';
import { ChipGroup, Panel, Stat } from '../ui';
import { StepOf } from '../workflow/StepOf';
import { Complete, completeText } from './Complete';
import { Overview } from './Overview';
import { Ports } from './Ports';
import { Sends } from './Sends';

export type Section = 'overview' | 'ports' | 'sends';
export const SECTIONS: Section[] = ['overview', 'ports', 'sends'];

type Editing = { what: 'type'; draft: TypeDraft } | { what: 'interface'; revision?: string };

/** One LRU description: what stays in sight in every section, and the sections. */
export function DescriptionPage({ view, all, description: x, revision, section, onOpen }: {
  view: InstanceView; all: Description[]; description: Description;
  /** InterfaceRevision.id. Without one, the newest. */
  revision?: string;
  section: Section;
  onOpen: (t: Target | undefined, said?: string) => void;
}) {
  const { design: d, project } = view;
  const { opening, source, update } = useProject();
  const r = x.owner && (x.owner.revisions.find((y) => y.id === revision) ?? newest(x.owner));
  const [editing, setEditing] = useState<Editing>();
  const sent = useMemo(() => (r ? sentBy(project, d, r, x.type) : []), [project, d, r, x.type]);
  const shared = sharing(all, x);
  const loose = looseOf(d, x);
  const here = { screen: 'descriptions' as const, target: targetOf(x, r?.id) };
  const at = { opening, folder: source.folder };
  const to = (tab: Section, id = r?.id) => select({ ...targetOf(x, id), tab });
  const edit = (next: Editing) => leaving(() => setEditing(next), 'type', INTERFACE_EDIT, NEW_INTERFACE);
  const install = () => leaving(() => (r && x.type ? beginInstall(project, at, here, { revision: r.id }) : beginLru(project, at, here, x.type ? { typeId: x.type.id } : undefined)));
  const sends = sent.length;
  const complete = sent.filter((s) => s.complete).length;
  const copy = () => edit({ what: 'type', draft: { type: { ...x.type!, id: nextTypeId(project), revision: '' }, note: `A copy of ${x.type!.name}. Give it its own revision. No LRU uses it until you choose it for one.` } });
  const used = x.type ? project.devices.filter((y) => y.typeId === x.type!.id).length : 0;
  const names: Record<Section, string> = { overview: 'Overview', ports: `Physical ports · ${x.type?.ports.length ?? 0}`, sends: `Sends · ${plural(sends, 'message')}` };
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <StepOf step={1} />
          <h1>{titleOf(x)} <span className="desc-kind">LRU description</span></h1>
          <p className="lede">What the specification of this unit says. No bus, installed LRU or receiver is needed. Every LRU installed from it sends and needs exactly this.</p>
        </div>
        <div className="row"><button type="button" className="btn primary" onClick={install}>Install it</button></div>
      </div>
      <div className="desc-tiles">
        <Stat label="Part number" value={x.type?.partNumber || 'Not stated'} />
        {x.type?.manufacturer && <Stat label="Manufacturer" value={x.type.manufacturer} />}
        <Stat label="Specification" value={r ? `${r.name} ${r.label}, ${r.state}` : 'Not stated'} />
        <Stat label="Times installed" value={x.installed.length} />
        <Stat label="Definitions complete" value={r ? completeText(sent) : 'No message yet'} tone={sends ? (complete === sends ? 'ok' : 'warn') : undefined} />
      </div>
      {shared.traffic.length > 0 && <p className="muted">{list(shared.traffic.map(titleOf))} {shared.traffic.length === 1 ? 'has' : 'have'} the same specification, so what is changed in what it sends and needs is changed there too.</p>}
      {shared.ports.length > 0 && <p className="muted">{list(shared.ports.map((y) => (y.owner ? newest(y.owner).name : titleOf(y))))} {shared.ports.length === 1 ? 'uses' : 'use'} the same part, so a change of its ports is a change there too.</p>}
      {loose.length > 0 && <p className="callout">{list(loose.map((y) => y.name ?? y.id))} {loose.length === 1 ? 'is' : 'are'} of this hardware, but installed without this specification.</p>}
      <ChipGroup label="Section" value={section} onChange={(tab) => to(tab)} options={SECTIONS.map((s) => ({ value: s, label: names[s] }))} />
      {editing?.what === 'type' && (
        <Panel title={x.type?.id === editing.draft.type.id ? 'Edit the part and its ports' : 'New LRU type'}>
          <TypeEditor key={editing.draft.type.id} draft={editing.draft} onClose={() => setEditing(undefined)} onApplied={(id) => { if (id !== x.type?.id) onOpen({ type: id }); }} />
        </Panel>
      )}
      {editing?.what === 'interface' && (
        <InterfaceEditor
          key={editing.revision ?? 'new'} view={view} revisionId={editing.revision} initial={x.type && { name: x.type.name, typeIds: [x.type.id] }}
          onCancel={() => setEditing(undefined)} onDone={(id, said) => { setEditing(undefined); onOpen({ ...(x.type ? { type: x.type.id } : {}), interface: id, ...(editing.revision ? { revision: editing.revision } : {}), tab: section }, said); }}
        />
      )}
      {/* Every section stays drawn, so that what was typed or unfolded in it is there on return. */}
      <div hidden={section !== 'overview'}><div className="stack">
        <div className="row">
          {x.type && <button type="button" className="btn" onClick={() => { to('ports'); edit({ what: 'type', draft: { type: x.type! } }); }}>Edit the part and its ports</button>}
          {r ? <button type="button" className="btn" disabled={r.state !== 'working'} aria-describedby={r.state !== 'working' ? 'desc-released' : undefined} onClick={() => edit({ what: 'interface', revision: r.id })}>Edit what it sends and needs</button>
            : <button type="button" className="btn primary" onClick={() => edit({ what: 'interface' })}>Say what it sends and needs</button>}
          {x.type && <button type="button" className="btn" onClick={copy}>Copy the part and ports</button>}
          {x.type && <button type="button" className="btn danger" disabled={used > 0} aria-describedby={used ? 'desc-delete-why' : undefined} onClick={() => leaving(() => { update((p) => deleteType(p, x.type!.id)); onOpen(x.owner ? { interface: x.owner.id } : undefined, `Deleted the part ${x.type!.name}. Undo brings it back.`); }, 'type')}>Delete the part and ports</button>}
          {x.owner && <Go to="devices" target={{ interface: x.owner.id, revision: r!.id }} className="btn">Revisions, release and export</Go>}
        </div>
        {r && r.state !== 'working' && <p id="desc-released" className="muted">Revision {r.label} is released, so what it sends and needs is not changed. Make a new revision to change it.</p>}
        {used > 0 && <p id="desc-delete-why" className="muted">The part cannot be deleted while {plural(used, 'LRU')} {used === 1 ? 'is' : 'are'} of it.</p>}
        <Overview description={x} revision={r} sent={sent} onRevision={(id) => to('overview', id)} />
      </div></div>
      <div hidden={section !== 'ports'}><div className="stack">
        {x.type ? <>
          <div className="row"><button type="button" className="btn" onClick={() => edit({ what: 'type', draft: { type: x.type! } })}>Edit ports</button></div>
          <Ports type={x.type} />
        </> : <Panel title="Physical ports"><p>No part is named. Make an LRU type with its ports, then choose it under what it sends and needs.</p></Panel>}
      </div></div>
      <div hidden={section !== 'sends'}><div className="stack">
        {r ? <><Sends d={d} revision={r} type={x.type} sent={sent} /><Complete sent={sent} /></> : <Panel title="Sends"><p className="muted">So far only the part and its ports are described.</p></Panel>}
      </div></div>
    </div>
  );
}
