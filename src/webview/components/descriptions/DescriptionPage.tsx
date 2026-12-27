import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { HowTo } from '../HowTo';
import { beginLru } from '../../lib/addLruSession';
import { looseOf, newest, sharing, targetOf, titleOf, type Description } from '../../../core/descriptions/list';
import { takesWords } from '../../lib/descriptions/entry';
import { takesFrames } from '../../lib/descriptions/frameEntry';
import { sentBy } from '../../../core/descriptions/packings';
import { progressOf } from '../../../core/descriptions/progress';
import { beginInstall } from '../../lib/installLruSession';
import type { InstanceView } from '../../lib/instances/view';
import { deleteType, nextTypeId } from '../../../core/interfaces';
import { leaving } from '../../lib/openEdits';
import { fromLink, INTERFACE_EDIT, select } from '../../lib/router';
import type { Show, Target } from '../../../core/places';
import { list, plural } from '../../../core/routing';
import { useProject } from '../../model/store';
import { InterfaceEditor, NEW_INTERFACE } from '../instances/InterfaceEditor';
import { OneInterface } from '../instances/Interfaces';
import { TypeEditor, type TypeDraft } from '../interfaces/TypePanel';
import { ChipGroup, Panel, Stat } from '../ui';
import { StepOf } from '../workflow/StepOf';
import { Complete } from './Complete';
import { isFilter, Progress, ProgressList } from './Progress';
import { NEED_EDIT, Needs } from './Needs';
import { Overview } from './Overview';
import { Ports } from './Ports';
import { Sends } from './Sends';
import { EditPacked } from './EditPacked';
import { ENTRY_EDIT, type Added, type EntryProps } from './EntryForm';
import { FrameForm } from './FrameForm';
import { UseFor } from './UseFor';
import { WordForm } from './WordForm';
import { Editing as MayEdit } from '../readOnly/Editing';
import { useDone } from '../useDone';
import { useTitleOnClose } from '../useTitleOnClose';
import { HardwareData } from '../hardware/HardwareData';
import { HARDWARE_EDIT } from '../hardware/PartEditor';

export type Section = 'overview' | 'ports' | 'sends' | 'needs' | 'revisions';
export const SECTIONS: Section[] = ['overview', 'ports', 'sends', 'needs', 'revisions'];

type Editing = { what: 'type'; draft: TypeDraft } | { what: 'interface' };

/** One LRU description: what stays in sight in every section, and the sections. */
export function DescriptionPage({ view, all, description: x, revision, section, show, part, onOpen, editPorts }: {
  view: InstanceView; all: Description[]; description: Description;
  /** InterfaceRevision.id. Without one, the newest. */
  revision?: string;
  section: Section;
  /** A filtered list that a count of the progress line led to. */
  show?: Show;
  /** A link that asks for a hardware part, or for its form. A new object for each link. */
  part?: Target;
  onOpen: (t: Target | undefined, said?: string) => void;
  /** A link that asks for the form of the ports. A new object for each link. */
  editPorts?: Target;
}) {
  const { design: d, project } = view;
  const { opening, source, update } = useProject();
  const r = x.owner && (x.owner.revisions.find((y) => y.id === revision) ?? newest(x.owner));
  const [editing, setEditing] = useState<Editing>();
  const [asked, setAsked] = useState<Target>();
  useTitleOnClose(!!editing);
  /** The word or frame being entered. `n` makes each one a form of its own. */
  const [word, setWord] = useState<{ port: string; message?: string; copy?: EntryProps['copy']; keep?: EntryProps['keep']; /** One that is there, to be changed. */ was?: { name: string; output: string; encoding: string; frame: string }; n: number }>();
  const [added, setAdded] = useDone();
  const [using, setUsing] = useState(false);
  const [nowUsed, setNowUsed] = useState('');
  if (editPorts !== asked) {
    setAsked(editPorts);
    if (editPorts && x.type) setEditing({ what: 'type', draft: { type: x.type } });
  }
  const sent = useMemo(() => (r ? sentBy(project, d, r, x.type) : []), [project, d, r, x.type]);
  const shared = sharing(all, x);
  const loose = looseOf(d, x);
  const here = { screen: 'descriptions' as const, target: targetOf(x, r?.id) };
  const at = { opening, folder: source.folder };
  // A section is drawn when it is first looked at, and stays, so that its forms and folds are there on return.
  const seen = useRef(new Set<Section>());
  seen.current.add(section);
  // Each section is returned to where it was left.
  const scrolled = useRef(new Map<Section, number>());
  const moved = useRef<Section>(undefined);
  useLayoutEffect(() => {
    const y = moved.current && moved.current !== section ? scrolled.current.get(section) : undefined;
    if (y !== undefined) window.scrollTo?.(0, y);
    moved.current = section;
  }, [section]);
  const to = (tab: Section, id = r?.id) => {
    const go = () => { scrolled.current.set(section, window.scrollY); select({ ...targetOf(x, id), tab }); };
    // The forms for hardware data are of one revision.
    if (id === r?.id) go(); else leaving(go, HARDWARE_EDIT, 'field');
  };
  const edit = (next: Editing) => leaving(() => setEditing(next), 'type', INTERFACE_EDIT, NEW_INTERFACE, NEED_EDIT);
  const opener = useRef<HTMLElement>(null);
  const enter = (port: string, more?: { message: string; copy: EntryProps['copy'] }) => {
    const from = document.activeElement as HTMLElement;
    leaving(() => { opener.current = from; setAdded(''); setWord({ port, ...more, n: (word?.n ?? 0) + 1 }); }, ENTRY_EDIT);
  };
  const change = (port: string, name: string, at: { output: string; encoding: string; frame: string }) => {
    const from = document.activeElement as HTMLElement;
    leaving(() => { opener.current = from; setAdded(''); setWord({ port, was: { name, ...at }, n: (word?.n ?? 0) + 1 }); }, ENTRY_EDIT);
  };
  const wordPort = word && x.type?.ports.find((y) => y.id === word.port);
  const entered = !!x.type?.ports.some((y) => takesWords(y) || takesFrames(y));
  const Form = wordPort && takesWords(wordPort) ? WordForm : FrameForm;
  // The button that opened the form gets the focus back.
  const closeWord = () => { setWord(undefined); opener.current?.focus(); };
  const changing = word?.was && r?.outputs.find((o) => o.id === word.was!.output);
  /** What is released has a new revision then, which is the one to look at. */
  const changed = ({ said, design }: Added) => {
    closeWord();
    const now = r && newest(design.interfaces.find((y) => y.id === x.owner!.id)!);
    if (!now || now.id === r.id || r.state !== 'released') return setAdded(said);
    setAdded(`${said} It is in the new revision ${now.label}.${x.installed.length ? ` Installed LRUs stay as they are until they are upgraded, under Revisions.` : ''}`);
    to('sends', now.id);
  };
  const install = () => leaving(() => (r && x.type ? beginInstall(project, at, here, { revision: r.id }) : beginLru(project, at, here, x.type ? { typeId: x.type.id } : undefined)));
  const progress = useMemo(() => progressOf(project, x.type, r, sent), [project, x.type, r, sent]);
  const sends = sent.length;
  const complete = sent.filter((s) => s.complete).length;
  const copy = () => edit({ what: 'type', draft: { type: { ...x.type!, id: nextTypeId(project), revision: '' }, note: `A copy of ${x.type!.name}. Give it its own revision. No LRU uses it until you choose it for one.` } });
  const used = x.type ? project.devices.filter((y) => y.typeId === x.type!.id).length : 0;
  // How many it has of each is said once, by the progress line.
  const names: Record<Section, string> = {
    overview: 'Overview', ports: 'Physical ports', sends: 'Sends', needs: 'Needs', revisions: `Revisions · ${x.owner?.revisions.length ?? 0}`,
  };
  const drawn = (s: Section) => seen.current.has(s);
  const none = (title: string) => <Panel title={title}><div>So far only the part and its ports are described. <MayEdit><button type="button" className="sig-link" onClick={() => edit({ what: 'interface' })}>Say what it sends and needs</button></MayEdit></div></Panel>;
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <StepOf step={1} />
          <h1>{titleOf(x)} <span className="desc-kind">LRU description</span></h1>
          <p className="lede">What the specification of this unit says. No bus, installed LRU or receiver is needed. Every LRU installed from it sends and needs exactly this. <HowTo /></p>
        </div>
        <div className="row"><MayEdit><button type="button" className="btn primary" onClick={install}>Install it</button></MayEdit></div>
      </div>
      <div className="desc-tiles">
        <Stat label="Part number" value={x.type?.partNumber || 'Not stated'} />
        {x.type?.manufacturer && <Stat label="Manufacturer" value={x.type.manufacturer} />}
        <Stat label="Description" value={r ? `${r.name} ${r.label}, ${r.state}` : 'Not stated'} />
        <Stat label="Times installed" value={x.installed.length} />
      </div>
      <Progress progress={progress} here={here.target} section={section} />
      {shared.traffic.length > 0 && <p className="muted">{list(shared.traffic.map(titleOf))} {shared.traffic.length === 1 ? 'has' : 'have'} the same description, so what is changed in what it sends and needs is changed there too.</p>}
      {shared.ports.length > 0 && <p className="muted">{list(shared.ports.map((y) => (y.owner ? newest(y.owner).name : titleOf(y))))} {shared.ports.length === 1 ? 'uses' : 'use'} the same part, so a change of its ports is a change there too.</p>}
      <p aria-live="polite" className={nowUsed ? 'ok' : 'sr-only'}>{nowUsed}</p>
      {loose.length > 0 && !using && (
        <div className="callout row">
          <span>{list(loose.map((y) => y.name ?? y.id))} {loose.length === 1 ? 'is' : 'are'} of this hardware, but installed without this description.</span>
          {r && <MayEdit><button type="button" className="btn" onClick={() => { setNowUsed(''); setUsing(true); }}>Use this description for…</button></MayEdit>}
        </div>
      )}
      {using && r && loose.length > 0 && <UseFor key={r.id} view={view} revision={r} devices={loose} onDone={(said) => { setUsing(false); setNowUsed(said); }} onCancel={() => setUsing(false)} />}
      {isFilter(show) && <ProgressList progress={progress} show={show} onClose={() => select({ ...here.target, tab: section })} />}
      <ChipGroup label="Section" value={section} onChange={(tab) => to(tab)} options={SECTIONS.map((s) => ({ value: s, label: names[s] }))} />
      {editing?.what === 'type' && (
        <Panel title={x.type?.id === editing.draft.type.id ? 'Edit the part and its ports' : 'New LRU type'}>
          <TypeEditor key={editing.draft.type.id} draft={editing.draft} onClose={() => setEditing(undefined)} // A new part is another description, so what is typed elsewhere on this page is asked about.
          onApplied={(id) => { if (id !== x.type?.id) leaving(() => onOpen({ type: id, tab: 'ports' }), INTERFACE_EDIT, NEW_INTERFACE, NEED_EDIT, ENTRY_EDIT, HARDWARE_EDIT); }} />
        </Panel>
      )}
      {editing?.what === 'interface' && (
        <InterfaceEditor
          view={view} initial={x.type && { name: x.type.name, typeIds: [x.type.id] }}
          onCancel={() => setEditing(undefined)} onDone={(id, said) => { setEditing(undefined); onOpen({ ...(x.type ? { type: x.type.id } : {}), interface: id, tab: section }, said); }}
        />
      )}
      <div hidden={section !== 'overview'}>{drawn('overview') && <div className="stack">
        <div className="row">
          {x.type && <MayEdit><button type="button" className="btn" onClick={() => { to('ports'); edit({ what: 'type', draft: { type: x.type! } }); }}>Edit the part and its ports</button></MayEdit>}
          {r ? <button type="button" className="btn" onClick={() => to('revisions')}>Change the description, under Revisions</button>
            : <MayEdit><button type="button" className="btn primary" onClick={() => edit({ what: 'interface' })}>Say what it sends and needs</button></MayEdit>}
          {x.type && <MayEdit><button type="button" className="btn" onClick={copy}>Copy the part and ports</button></MayEdit>}
          {x.type && <MayEdit><button type="button" className="btn danger" disabled={used > 0} aria-describedby={used ? 'desc-delete-why' : undefined} onClick={() => leaving(() => { update((p) => deleteType(p, x.type!.id)); onOpen(x.owner ? { interface: x.owner.id } : undefined, `Deleted the part ${x.type!.name}. Undo brings it back.`); }, 'type')}>Delete the part and ports</button></MayEdit>}
        </div>
        {used > 0 && <p id="desc-delete-why" className="muted">The part cannot be deleted while {plural(used, 'LRU')} {used === 1 ? 'is' : 'are'} of it.</p>}
        <Overview description={x} revision={r} sent={sent} onRevision={(id) => to('overview', id)} />
      </div>}</div>
      <div hidden={section !== 'ports'}>{drawn('ports') && <div className="stack">
        {x.type ? <>
          <div className="row"><MayEdit><button type="button" className="btn" onClick={() => edit({ what: 'type', draft: { type: x.type! } })}>Edit ports</button></MayEdit></div>
          <Ports type={x.type} />
          {r && <HardwareData view={view} revision={r} type={x.type} asked={part} onRevisions={() => to('revisions')} onRevision={(id) => to('ports', id)} />}
        </> : <Panel title="Physical ports"><p>No part is named. Make an LRU type with its ports, then choose it under what it sends and needs.</p></Panel>}
      </div>}</div>
      <div hidden={section !== 'sends'}>{drawn('sends') && <div className="stack">
        <p aria-live="polite" className={added ? 'ok' : 'sr-only'}>{added}</p>
        {!r && !entered && none('Sends')}
        {(r || entered) ? <Sends view={view} onTable={() => setWord(undefined)} revision={r} type={x.type} place={`descriptions/sends/${x.key}/${r?.id ?? ''}`} sent={sent} onAdd={x.type ? enter : undefined} onEdit={r && (r.state !== 'released' || r === newest(x.owner!)) ? change : undefined} onRevisions={() => to('revisions')} onDescribe={() => edit({ what: 'interface' })} /> : null}
        {word?.was && wordPort && changing && (
          <EditPacked key={word.n} view={view} name={word.was.name} at={{ definition: changing.definition, encoding: word.was.encoding, frame: word.was.frame, type: x.type!, port: wordPort, revisionId: r!.id }} onDone={changed} onClose={closeWord} />
        )}
        {word && !word.was && wordPort && r?.state !== 'released' && (
          <Form
            key={word.n} view={view} place={{ type: x.type!, port: wordPort, ...(r ? { revisionId: r.id } : {}) }} message={word.message} copy={word.copy} keep={word.keep} onClose={closeWord}
            onAdded={({ output, another, said, keep }) => { setAdded(said); if (another) setWord({ port: word.port, message: output, keep, n: word.n + 1 }); else closeWord(); }}
          />
        )}
        {r && <Complete sent={sent} />}
      </div>}</div>
      <div hidden={section !== 'needs'}>{drawn('needs') && (r || x.type ? <Needs key={!r || r === x.owner?.revisions[0] ? 'first' : r.id} asked={show === 'need' && section === 'needs'} view={view} revision={r} type={x.type} /> : none('Needs'))}</div>
      <div hidden={section !== 'revisions'}>{drawn('revisions') && (x.owner ? (
        <Panel title="Revisions" note="Release, compare, upgrade LRUs, export for other projects, and every setting in one form">
          <OneInterface
            key={x.owner.id} view={view} owner={x.owner} revision={r!.id} arrive={fromLink()} onRevision={(id) => to('revisions', id)}
            onGone={() => onOpen(x.type ? { type: x.type.id } : undefined, 'Removed the description. Undo brings it back.')}
          />
        </Panel>
      ) : none('Revisions'))}</div>
      {sends > 0 && complete === sends && (
        <div className="desc-next">
          <p><strong>Next: install and connect.</strong> {sends === 1 ? 'Its message is' : sends === 2 ? 'Both messages are' : `All ${sends} messages are`} completely defined. Whether a receiver gets {sends === 1 ? 'it' : 'them'} depends on the aircraft, and shows on the receiver in step 3.</p>
          <MayEdit><button type="button" className="btn primary" onClick={install}>Install it and connect its ports</button></MayEdit>
        </div>
      )}
    </div>
  );
}
