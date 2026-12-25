import { useRef, useState } from 'react';
import type { ScreenProps } from '../App';
import { DescriptionList } from '../components/descriptions/DescriptionList';
import { DescriptionPage, SECTIONS } from '../components/descriptions/DescriptionPage';
import '../components/descriptions/descriptions.css';
import { InterfaceEditor, NEW_INTERFACE } from '../components/instances/InterfaceEditor';
import { TypeEditor } from '../components/interfaces/TypePanel';
import { ImportPackage } from '../components/library/ImportPackage';
import { Page, Panel } from '../components/ui';
import { useArrival } from '../components/useArrival';
import { StepOf } from '../components/workflow/StepOf';
import { descriptionsOf, findDescription } from '../lib/descriptions/list';
import { nextTypeId } from '../lib/interfaces';
import { leaving } from '../lib/openEdits';
import { fromLink, INTERFACE_EDIT, select, type Target } from '../lib/router';
import { useInstances } from '../model/instances';

type Adding = 'choose' | 'type' | 'interface' | 'package';

/** Step 1: an LRU type and its interface as one page, for each LRU description. */
export function Descriptions({ target }: ScreenProps) {
  const view = useInstances();
  const all = descriptionsOf(view.design);
  const named = target?.type !== undefined || target?.interface !== undefined;
  const x = findDescription(all, target) ?? (named ? undefined : all[0]);
  const section = SECTIONS.find((s) => s === target?.tab) ?? 'overview';
  const [adding, setAdding] = useState<Adding>();
  const [said, setSaid] = useState('');
  const line = useRef<HTMLParagraphElement>(null);
  // A link from elsewhere that names a description. What is chosen on the page itself leaves the focus alone.
  const page = useArrival<HTMLDivElement>(target, fromLink() && named);
  const open = (t: Target | undefined, text = '') => { setSaid(text); setAdding(undefined); select(t); if (text) line.current?.focus(); };
  const choose = (t: Target) => leaving(() => open(t), 'type', INTERFACE_EDIT, NEW_INTERFACE);
  const add = (what: Adding | undefined) => leaving(() => setAdding(what), 'type', INTERFACE_EDIT, NEW_INTERFACE);
  return (
    <Page>
      <p ref={line} tabIndex={-1} aria-live="polite" className={said ? 'ok' : 'sr-only'}>{said}</p>
      <div className="desc-columns">
        <nav className="desc-list" aria-label="LRU descriptions">
          <h2>LRU descriptions</h2>
          <DescriptionList all={all} open={adding ? undefined : x} onOpen={choose} />
          <button type="button" className="btn" aria-expanded={!!adding} onClick={() => add(adding ? undefined : 'choose')}>Add a description</button>
        </nav>
        <div ref={page} tabIndex={-1} className="desc-main">
          {adding || !all.length ? (
            <div className="stack">
              {!all.length && <div><StepOf step={1} /><h1>LRU descriptions</h1><p className="lede">What the specification of each LRU says, entered before anything is connected. No bus and no other LRU is needed.</p></div>}
              {named && !all.length && <Gone target={target!} />}
              <Panel title="Add a description" note="By hand, or a supplier's package">
                <div className="stack">
                  <div className="row">
                    <button type="button" className="btn" aria-expanded={adding === 'type'} onClick={() => add('type')}>Start with the part and its ports</button>
                    <button type="button" className="btn" aria-expanded={adding === 'interface'} onClick={() => add('interface')}>Start with what it sends and needs</button>
                    <button type="button" className="btn" aria-expanded={adding === 'package'} title="From another project or a supplier" onClick={() => add('package')}>Import package</button>
                  </div>
                  {adding === 'type' && <TypeEditor draft={{ type: { id: nextTypeId(view.project), name: '', ports: [] } }} onClose={() => setAdding(undefined)} onApplied={(id) => open({ type: id })} />}
                  {adding === 'interface' && <InterfaceEditor view={view} onCancel={() => setAdding(undefined)} onDone={(id, text) => open({ interface: id }, text)} />}
                  {adding === 'package' && <ImportPackage view={view} onCancel={() => setAdding(undefined)} onDone={(id, revision, text) => open({ interface: id, revision }, text)} />}
                </div>
              </Panel>
            </div>
          ) : x ? (
            <DescriptionPage key={x.key} view={view} all={all} description={x} section={section}
              revision={x.owner?.revisions.some((r) => r.id === target?.revision) ? target?.revision : undefined} onOpen={open} />
          ) : <Gone target={target!} />}
        </div>
      </div>
    </Page>
  );
}

const Gone = ({ target }: { target: Target }) => <p className="callout warn" role="status">There is no LRU description {target.interface ?? target.type} in this project.</p>;
