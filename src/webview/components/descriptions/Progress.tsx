import { Fragment, type ReactNode } from 'react';
import type { Progress as Counts, Wanting } from '../../../core/descriptions/progress';
import { Go } from '../../lib/router';
import type { Show, Target } from '../../../core/places';
import { plural } from '../../../core/routing';
import { Panel } from '../ui';

type Filter = Extract<Show, 'missing' | 'incomplete' | 'unencoded' | 'open-needs'>;
export const isFilter = (x: Show | undefined): x is Filter => x === 'missing' || x === 'incomplete' || x === 'unencoded' || x === 'open-needs';

/** One line of counts. Each is a link to what it counts, and one that asks for something opens the list of that. */
export function Progress({ progress: n, here, section }: { progress: Counts; here: Target; section: string }) {
  const to = (more: Target, text: string) => <Go to="descriptions" target={{ ...here, tab: section, ...more }}>{text}</Go>;
  const nothing = !n.sends && !n.needs;
  const missing = n.missing.length + n.openNeeds.length;
  const items: ReactNode[] = [
    to({ tab: 'ports' }, n.ports ? plural(n.ports, 'port') : 'No ports'),
    n.incomplete ? to({ show: 'incomplete' }, `Sends ${n.sends}, ${n.incomplete} incomplete`) : to({ tab: 'sends' }, `Sends ${n.sends}${n.sends ? ', all complete' : ''}`),
    n.openNeeds.length ? to({ show: 'open-needs', tab: 'needs' }, `Needs ${n.needs}, ${n.openNeeds.length} without a message or port`) : to({ tab: 'needs' }, `Needs ${n.needs}`),
    ...(n.signals ? [n.unencoded.length ? to({ show: 'unencoded' }, `Signals with an encoding ${n.signals - n.unencoded.length} of ${n.signals}`) : to({ tab: 'sends' }, `Signals with an encoding ${n.signals} of ${n.signals}`)] : []),
    n.references ? to({ tab: 'overview' }, `Supplier references ${n.references}`) : <span className="muted">Supplier references none</span>,
    ...(missing ? [to({ show: 'missing' }, `${plural(missing, 'thing')} missing`)] : nothing ? [] : ['Nothing missing']),
  ];
  return <div className="desc-progress" role="group" aria-label="Progress">{items.map((x, i) => <Fragment key={i}>{i > 0 && ' · '}{x}</Fragment>)}</div>;
}

const TITLES: Record<Filter, string> = { missing: 'What is missing', incomplete: 'What the messages lack', unencoded: 'Signals without an encoding', 'open-needs': 'Needs without a message or port' };

/** What one count of the line counts, and nothing else, each with the way to mend it. */
export function ProgressList({ progress: n, show, onClose }: { progress: Counts; show: Filter; onClose: () => void }) {
  const line = (x: Wanting) => (
    <li key={x.key}>
      {x.message}: {x.at ? <Go to={x.at.screen} param={x.at.param} target={x.at.target} comeBack={{ label: 'the description', row: `progress ${x.key}` }}>{x.text}</Go> : x.text}
    </li>
  );
  const needs = n.openNeeds.map((i) => <li key={`need ${i.id}`}>{i.name}: {[!i.accepts.length && 'no message chosen', !i.ports.length && 'no port chosen'].filter(Boolean).join(', ')}</li>);
  const lines = show === 'open-needs' ? needs : show === 'unencoded' ? n.unencoded.map(line) : [...n.missing.map(line), ...(show === 'missing' ? needs : [])];
  return (
    <Panel title={TITLES[show]} actions={<button type="button" className="btn" onClick={onClose}>Close</button>}>
      {lines.length ? <ul className="edit-list">{lines}</ul> : <p>Nothing is missing here now.</p>}
    </Panel>
  );
}
