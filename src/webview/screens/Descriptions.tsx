import { useEffect, useRef, useState } from 'react';
import { HowTo } from '../components/HowTo';
import type { ScreenProps } from '../App';
import { DescriptionList } from '../components/descriptions/DescriptionList';
import { DescriptionPage, SECTIONS } from '../components/descriptions/DescriptionPage';
import { NEED_EDIT } from '../components/descriptions/Needs';
import { ENTRY_EDIT } from '../components/descriptions/EntryForm';
import '../components/descriptions/descriptions.css';
import { InterfaceEditor, NEW_INTERFACE } from '../components/instances/InterfaceEditor';
import { HARDWARE_EDIT } from '../components/hardware/PartEditor';
import { Ways, WAY_LABEL, type Way } from '../components/descriptions/Ways';
import { TypeEditor } from '../components/interfaces/TypePanel';
import { ImportPackage } from '../components/library/ImportPackage';
import { Page, Panel } from '../components/ui';
import { useArrival } from '../components/useArrival';
import { StepOf } from '../components/workflow/StepOf';
import { descriptionsOf, findDescription } from '../../core/descriptions/list';
import { nextTypeId } from '../../core/interfaces';
import { leaving } from '../lib/openEdits';
import { fromLink, INTERFACE_EDIT, select } from '../lib/router';
import type { Target } from '../../core/places';
import { beginSheets } from '../lib/sheets/session';
import { useInstances } from '../model/instances';
import { useProject } from '../model/store';
import { useDone } from '../components/useDone';
import { focusTitle } from '../lib/content';

type Adding = 'choose' | Way;

/** The way to add a description that a link asks for: the choice of them, the form of a part and its ports, or the package. */
const wayIn = (t?: Target): Adding | undefined => (t?.show === 'new' ? 'choose' : t?.show === 'describe' ? 'type' : t?.show === 'package' ? 'package' : undefined);

/** Step 1: an LRU type and its interface as one page, for each LRU description. */
export function Descriptions({ target }: ScreenProps) {
  const view = useInstances();
  const { opening, source } = useProject();
  const all = descriptionsOf(view.design);
  const named = target?.type !== undefined || target?.interface !== undefined;
  // An address of the parts "LRU types" and "Interfaces" names no record: the first that has that half.
  const half = target?.show === 'types' ? all.find((y) => y.type) : target?.show === 'interfaces' ? all.find((y) => y.owner) : undefined;
  const x = findDescription(all, target) ?? (named ? undefined : half ?? all[0]);
  const section = SECTIONS.find((s) => s === target?.tab) ?? (target?.show === 'types' || (target?.type && !target.interface) ? 'ports' : target?.show === 'interfaces' || target?.interface ? 'revisions' : 'overview');
  const [adding, setAdding] = useState<Adding | undefined>(() => wayIn(target));
  // A link from another screen that asks for a way to add one.
  useEffect(() => { const way = wayIn(target); if (way) setAdding(way); }, [target]);
  const [said, setSaid] = useDone();
  const line = useRef<HTMLParagraphElement>(null);
  // A link from elsewhere that names a description. What is chosen on the page itself leaves the focus alone.
  // Where the section asked for is not there, as under a project with no description, the page takes the focus instead.
  const page = useArrival<HTMLDivElement>(target, fromLink() && !target?.part && (section === 'revisions' ? !x?.owner : named || !!wayIn(target)));
  /** The LRU type whose page takes the focus, or '' for the page that is there, once the form that had it is gone. */
  const toTitle = useRef<string>(undefined);
  const open = (t: Target | undefined, text = '') => { setSaid(text); setAdding(undefined); select(t); if (text) line.current?.focus(); else toTitle.current = t?.type; };
  useEffect(() => {
    if (toTitle.current === undefined || adding || (toTitle.current && x?.type?.id !== toTitle.current)) return;
    toTitle.current = undefined;
    focusTitle();
  });
  // A choice from the list starts at the overview. A link that names an interface alone leads to its revisions.
  const choose = (t: Target) => leaving(() => open({ ...t, tab: 'overview' }), 'type', INTERFACE_EDIT, NEW_INTERFACE, NEED_EDIT, ENTRY_EDIT, HARDWARE_EDIT);
  const form = useRef<HTMLDivElement>(null);
  /** The way whose form is open. The others are not offered beside it: its Cancel closes it, and "Add a description" offers them all again. */
  const way = adding === 'choose' ? undefined : adding;
  // The button that was pressed for this way is gone, so the form takes the focus.
  useEffect(() => { if (way && !form.current?.contains(document.activeElement)) form.current?.querySelector<HTMLElement>('input, select, textarea, button')?.focus(); }, [way]);
  const add = (what: Adding | undefined) => leaving(() => setAdding(what), 'type', INTERFACE_EDIT, NEW_INTERFACE, NEED_EDIT, ENTRY_EDIT, HARDWARE_EDIT);
  return (
    <Page>
      <p ref={line} tabIndex={-1} aria-live="polite" className={said ? 'ok' : 'sr-only'}>{said}</p>
      <div className="desc-columns">
        <nav className="desc-list" aria-label="LRU descriptions">
          <h2>LRU descriptions</h2>
          <button type="button" className="btn" aria-expanded={!!adding} onClick={() => add(adding ? undefined : 'choose')}>Add a description</button>
          <DescriptionList all={all} open={adding ? undefined : x} onOpen={choose} />
        </nav>
        <div ref={page} tabIndex={-1} className="desc-main">
          {adding || !all.length ? (
            <div className="stack">
              {!all.length && <div><StepOf step={1} /><h1>LRU descriptions</h1><p className="lede">What the specification of each LRU says, entered before anything is connected. No bus and no other LRU is needed. <HowTo /></p></div>}
              {named && !all.length && <Gone target={target!} />}
              <Panel title={way ? WAY_LABEL[way] : 'Add a description'} note={way ? undefined : 'What each way brings and needs'}>
                <div className="stack">
                  {!way && <Ways
                    onForm={add}
                    onSheets={() => leaving(() => beginSheets(view.project, { opening, folder: source.folder }, { screen: 'descriptions' }), 'type', INTERFACE_EDIT, NEW_INTERFACE, NEED_EDIT, ENTRY_EDIT, HARDWARE_EDIT)}
                  />}
                  <div ref={form} className="stack">
                  {way === 'type' && <TypeEditor draft={{ type: { id: nextTypeId(view.project), name: '', ports: [] } }} onClose={() => { toTitle.current ??= ''; setAdding(undefined); }} onApplied={(id) => open({ type: id, tab: 'ports' })} />}
                  {way === 'interface' && <InterfaceEditor view={view} onCancel={() => setAdding(undefined)} onDone={(id, text) => open({ interface: id }, text)} />}
                  {way === 'package' && <ImportPackage view={view} onCancel={() => setAdding(undefined)} onDone={(id, revision, text) => open({ interface: id, revision }, text)} />}
                  </div>
                </div>
              </Panel>
            </div>
          ) : x ? (
            <DescriptionPage // The first word of a description begins its specification, which changes its key and must not remake the page.
              key={x.type && all.filter((y) => y.type === x.type).length === 1 ? x.type.id : x.key} view={view} all={all} description={x} section={section} show={target?.show} part={target?.part ? target : undefined}
              revision={x.owner?.revisions.some((r) => r.id === target?.revision) ? target?.revision : undefined} onOpen={open}
              // An address of the part "LRU types" that names one opened its editor, and still does.
              editPorts={target?.type && !target.interface && !target.tab ? target : undefined} />
          ) : <Gone target={target!} />}
        </div>
      </div>
    </Page>
  );
}

const Gone = ({ target }: { target: Target }) => <p className="callout warn" role="status">There is no LRU description {target.interface ?? target.type} in this project.</p>;
