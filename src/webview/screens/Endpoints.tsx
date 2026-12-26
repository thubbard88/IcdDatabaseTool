import { useState } from 'react';
import type { ScreenProps } from '../App';
import { AddEndpoints } from '../components/endpoints/AddEndpoints';
import { EndpointDetails } from '../components/endpoints/EndpointDetails';
import '../components/endpoints/endpoints.css';
import { Editing } from '../components/readOnly/Editing';
import { Page, PageHead, Panel } from '../components/ui';
import { allTargets } from '../lib/bindings/data';
import { HOW, howOf, listedEndpoints, movedInList, runsIn, stillOpen, tagOf, variablesShown } from '../lib/bindings/endpoints';
import { Go } from '../lib/router';
import { plural } from '../lib/routing';
import { useProject } from '../model/store';
import type { Target } from '../model/types';

const NEWER = 'The endpoints and their variables were made by a newer version of ICD Workbench, so they can be looked at here and not changed. Update the extension.';

/** Software › Endpoints: the one list of all software endpoints. With an ID in the address, the page of that one. */
export function Endpoints({ param }: ScreenProps) {
  return param === undefined ? <List /> : <One key={param} id={param} />;
}

function One({ id }: { id: string }) {
  const { project: p } = useProject();
  const t = allTargets(p).find((x) => x.id === id);
  if (!t) {
    return (
      <Page>
        <PageHead title="Software endpoint" />
        <p className="callout warn" role="status">{id} is not an endpoint in this project. <Go to="endpoints">All endpoints</Go></p>
      </Page>
    );
  }
  return (
    <Page>
      <p className="ep-kicker"><span className="mono muted">{t.key}</span> <span className="badge">{tagOf(t)}</span></p>
      <PageHead title={t.name!} lede={howOf(t) === 'recorder' ? 'A recorder reads signals. Its names are the names of recorded channels.' : 'A program with its own names for signals.'} />
      {p.integrationNewer !== undefined && <p className="callout warn">{NEWER}</p>}
      <EndpointDetails target={t} />
    </Page>
  );
}

function List() {
  const { project: p, update } = useProject();
  const [adding, setAdding] = useState(false);
  const [find, setFind] = useState('');
  const listed = listedEndpoints(p);
  const text = find.trim().toLowerCase();
  const rows = listed.filter((t) => !text || t.name!.toLowerCase().includes(text) || t.key!.toLowerCase().includes(text));
  const newer = p.integrationNewer !== undefined;
  const move = (t: Target, by: -1 | 1) => update((x) => movedInList(x, t.id, by).project ?? x);

  return (
    <Page>
      <PageHead title="Software endpoints" lede="Every program with its own names for signals. Open one to see its details." />
      {newer && <p className="callout warn">{NEWER}</p>}
      <Panel
        title="Endpoints"
        actions={(
          <div className="row">
            <input type="search" className="ep-find" aria-label="Find an endpoint" placeholder="Find an endpoint" value={find} onChange={(e) => setFind(e.target.value)} />
            <Editing><button type="button" className="btn" disabled={newer} aria-expanded={adding} onClick={() => setAdding(true)}>+ Add endpoint…</button></Editing>
          </div>
        )}
      >
        {adding && <AddEndpoints onClose={() => setAdding(false)} />}
        <div className="scroll-x" tabIndex={0} role="region" aria-label="List of endpoints">
          <table className="t ep-list" aria-label="Software endpoints">
            <thead>
              <tr>{['Order', 'Endpoint', 'Key', 'How it runs', 'Variables', 'Still open', 'Runs in'].map((h) => <th key={h} scope="col">{h}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((t) => {
                const at = listed.indexOf(t);
                const { count, lrus, kept } = variablesShown(p, t.id);
                const open = stillOpen(p, t);
                const runs = runsIn(p, t.id);
                return (
                  <tr key={t.id} data-endpoint={t.id} className={t.retired ? 'retired' : undefined}>
                    <td className="order">
                      <Editing>
                        <button type="button" className="btn" aria-label={`Move ${t.name} earlier`} disabled={newer || at === 0} onClick={() => move(t, -1)}>↑</button>{' '}
                        <button type="button" className="btn" aria-label={`Move ${t.name} later`} disabled={newer || at === listed.length - 1} onClick={() => move(t, 1)}>↓</button>
                      </Editing>
                    </td>
                    <th scope="row"><Go to="endpoints" param={t.id}>{t.name}</Go><div><span className="badge">{tagOf(t)}</span></div></th>
                    <td className="mono">{t.key}</td>
                    <td>{HOW[howOf(t)]}</td>
                    <td>
                      {t.retired && (count || kept) ? `${count || kept}, kept and hidden`
                        : count ? `${count} at ${plural(lrus, 'LRU')}`
                          : kept ? `${kept} without a path or set aside` : <span className="muted">None</span>}
                    </td>
                    <td>
                      {open
                        ? open.map((x, i) => <div key={i} className={x.open ? 'warn' : 'ok'}>{x.open ? x.open : 'None'}{x.in ? ` in ${x.in}` : ''}</div>)
                        : <span className="muted">Not counted</span>}
                    </td>
                    <td>{runs.length ? runs.map((c) => c.name).join(', ') : <span className="muted">No configuration</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!rows.length && <p>No endpoint matches “{find.trim()}”. <button type="button" className="btn" onClick={() => setFind('')}>Show all</button></p>}
        <p className="muted ep-foot">Click a name to open the endpoint. Rename, retire and delete are on its page, under Details. <b>Still open</b> counts variables that are missing, and only where a configuration runs an LRU as that endpoint. A recorder may leave signals out, so it is not counted.</p>
      </Panel>
      <p className="callout">
        <b>Endpoint or configuration?</b> An endpoint is a program with its own names. A configuration says which endpoint runs each LRU, for example that Desktop SIL runs ADC-1 as SIL. <Go to="software">Open the configurations on Signal bindings</Go>
      </p>
    </Page>
  );
}
