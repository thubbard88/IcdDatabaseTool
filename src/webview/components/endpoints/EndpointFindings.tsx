import { useMemo, type ReactNode } from 'react';
import type { EndpointCounts } from '../../../core/bindings/counts';
import { isBuiltIn } from '../../../core/bindings/data';
import { HOW, howOf, runsIn } from '../../../core/bindings/endpoints';
import { isNameOf, type Found, type Show } from '../../lib/bindings/endpointPage';
import { symbolListOf } from '../../../core/bindings/symbols';
import { Go } from '../../lib/router';
import { useProject } from '../../model/store';
import type { Configuration, Target } from '../../../core/model/types';
import { asideNames } from '../bindings/SetAside';
import { KeyValue, Panel } from '../ui';

const NONE = <span className="ok">None</span>;

/** Status of one endpoint: its numbers, and what is wrong with its names, each with the way to its rows. */
export function EndpointFindings({ target: t, configuration, counts, found, onShow }: { target: Target; configuration?: Configuration; counts: EndpointCounts; found: Found; onShow: (show: Show) => void }) {
  const { project: p } = useProject();
  const aside = useMemo(() => asideNames(p).filter((x) => isNameOf(x.binding, t.id)).length, [p, t.id]);
  const how = howOf(t);
  const { totals, lrus } = counts;
  const link = (n: number, show: Show, what: string): ReactNode => (n ? <button type="button" className="jump warn" aria-label={`${what}: ${n}. Show the rows`} onClick={() => onShow(show)}>{n}</button> : NONE);
  const twice = `Name used twice in ${how === 'lru' ? 'one LRU' : 'the endpoint'}`;
  const open: [string, ReactNode][] = how === 'recorder' || (!configuration && t.id !== 'ICD-TGT-0001') ? [] : [[`Open${configuration ? ` in ${configuration.name}` : ''}`, link(totals.open, 'open', 'Open')]];
  return (
    <Panel title="Status">
      <KeyValue rows={[
        ['Variables', totals.variables],
        ['LRUs with a variable', `${totals.lrus} of ${[...lrus.values()].filter((x) => x.total).length}`],
        ...open,
        ...(found.counts.waits ? [['Name without a path', link(found.counts.waits, 'waits', 'Name without a path')] as [string, ReactNode]] : []),
        [twice, found.looked ? link(found.counts.twice, 'twice', twice) : <span className="muted" title={`Looked for where a configuration runs ${t.name}`}>Not checked</span>],
        ['Type differs from the signal', link(found.counts.type, 'type', 'Type differs from the signal')],
        ...(symbolListOf(p, t.id) ? [['Not as the list of names says', link(found.counts.list, 'list', 'Not as the list of names says')] as [string, ReactNode]] : []),
        ['Signal no longer in the ICD', aside ? <Go to="software" target={{ show: 'aside' }} className="warn" aria-label={`Signal no longer in the ICD: ${aside}. Show what is set aside on Signal bindings`}>{aside}</Go> : NONE],
      ]} />
      {!found.looked && <p className="muted ep-side">Names used twice are looked for in a configuration that runs {t.name}.</p>}
      <p className="ep-side"><Go to="software">Signal bindings</Go> · <Go to="checks">Checks</Go></p>
    </Panel>
  );
}

const RULE = {
  lru: 'A name may be used again in another LRU.',
  target: 'A name belongs to one LRU.',
  recorder: 'A name is one recorded channel, so it is used once.',
};

export function AboutEndpoint({ target: t }: { target: Target }) {
  const { project: p } = useProject();
  const runs = runsIn(p, t.id);
  return (
    <Panel title="This endpoint">
      <KeyValue rows={[
        ['Key', <span className="mono">{t.key}</span>],
        ['How it runs', HOW[howOf(t)]],
        ['Kept', isBuiltIn(t.id) ? 'In the ICD' : 'Beside the ICD'],
        ['Runs in', runs.length ? runs.map((c) => c.name).join(', ') : 'No configuration'],
      ]} />
      <p className="muted ep-side">{RULE[howOf(t)]} {isBuiltIn(t.id) ? 'Rename it under Details.' : 'Rename, retire and delete are under Details.'}</p>
    </Panel>
  );
}
