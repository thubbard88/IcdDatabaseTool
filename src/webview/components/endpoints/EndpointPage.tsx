import { useState } from 'react';
import { endpointCounts } from '../../../core/bindings/counts';
import { endpointToCsv } from '../../../core/bindings/csv';
import { allTargets, isBuiltIn } from '../../../core/bindings/data';
import { howOf, listedEndpoints, runsIn, tagOf } from '../../../core/bindings/endpoints';
import { GROUPINGS, type Grouping } from '../../lib/bindings/endpointPage';
import { symbolListOf } from '../../../core/bindings/symbols';
import { leaving } from '../../lib/openEdits';
import { Go, showRecord } from '../../lib/router';
import type { Target as Place } from '../../../core/places';
import { saveFile } from '../../lib/saveFile';
import { useView } from '../../lib/useView';
import { useProject } from '../../model/store';
import { FILLING } from '../bindings/fillParts';
import { useConfiguration } from '../bindings/useConfiguration';
import { Editing } from '../readOnly/Editing';
import { UntilChecked } from '../UntilChecked';
import { Page, PageHead } from '../ui';
import { EndpointDetails } from './EndpointDetails';
import { EndpointVariables } from './EndpointVariables';
import { NameList } from './NameList';
import './endpoints.css';

export const NEWER = 'The endpoints and their variables were made by a newer version of ICD Workbench, so they can be looked at here and not changed. Update the extension.';

/** One software endpoint across the aircraft (issue 373, B2): what it is, what the page counts for, and all its variables. */
export function EndpointPage({ id, target: place }: { id: string; target?: Place }) {
  const { project: p } = useProject();
  const [chosen, choose] = useConfiguration();
  const [by, setBy] = useView<Grouping>('endpoints/group', 'LRU');
  /** Of which endpoint Fill many is open, and Details. */
  const [filling, setFilling] = useState<{ of: string; at?: string }>();
  const [details, setDetails] = useState<string>();
  /** The configuration chosen on this page, which counts even where it does not run the endpoint. */
  const [picked, setPicked] = useView<string | undefined>(`endpoints/picked/${id}`, undefined);
  const t = allTargets(p).find((x) => x.id === id);
  // Restore is there, and Details stays open after it.
  if (t?.retired && details !== id) setDetails(id);
  if (!t) {
    return (
      <Page>
        <PageHead title="Software endpoint" />
        <p className="callout warn" role="status">{id} is not an endpoint in this project. <Go to="endpoints">All endpoints</Go></p>
      </Page>
    );
  }
  const newer = p.integrationNewer !== undefined;
  const all = newer ? [] : p.configurations ?? [];
  // What was chosen on this page counts, until another is chosen elsewhere. Else the chosen one only where it runs the
  // endpoint, and else the first that does, or the first. Flight software is counted without one too, as on every page.
  const runs = runsIn(p, id);
  const fitting = chosen && runs.some((x) => x.id === chosen.id) ? chosen : runs[0] ?? all[0];
  const configuration = newer ? undefined
    : picked === (chosen?.id ?? '') ? chosen
      : isBuiltIn(id) && !chosen ? undefined : fitting;
  const pick = (next: string) => { setPicked(next); choose(next); };
  const listed = listedEndpoints(p);
  const recorder = howOf(t) === 'recorder';
  const unfolded = details === id;
  const at = filling?.of === id ? filling.at : undefined;
  /** The first LRU where something is open, or else where a name is missing. */
  const startAt = () => {
    const lrus = [...endpointCounts(p, id, configuration?.id).lrus.values()];
    return (lrus.find((x) => x.open) ?? lrus.find((x) => x.filled < x.total) ?? lrus.find((x) => x.total))?.name;
  };
  return (
    <Page>
      <div>
        <p className="ep-kicker"><span className="mono muted">{t.key}</span> <span className="badge">{tagOf(t)}</span></p>
        <PageHead title={t.name!} whole lede={recorder ? 'A recorder. Every name that it records under across the aircraft, and the signal that each one stands for.' : 'Software endpoint. Every variable it has across the aircraft, the signal that each one stands for, and what is still open.'}>
          {!t.retired && <button type="button" className="btn fold" aria-expanded={unfolded} onClick={() => setDetails(unfolded ? undefined : id)}>Details of {t.name}</button>}
        </PageHead>
      </div>
      {newer && <p className="callout warn">{NEWER}</p>}
      {unfolded && <EndpointDetails key={`details ${id}`} target={t} />}
      <div className="row ep-bar">
        <label className="field"><span>Endpoint</span>
          <select value={id} onChange={(e) => showRecord(e.target.value)}>{listed.map((x) => <option key={x.id} value={x.id}>{x.name}{x.retired ? ' (retired)' : ''}</option>)}</select>
        </label>
        {!t.retired && (
          <>
            <label className="field"><span>{recorder ? 'Check for' : 'Count what is open for'}</span>
              <select value={configuration?.id ?? ''} disabled={!all.length} onChange={(e) => pick(e.target.value)}>
                {(!configuration || isBuiltIn(id)) && <option value="">{all.length ? 'None chosen' : 'No configuration yet'}</option>}
                {all.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>
            <label className="field"><span>Group by</span>
              <select value={by} onChange={(e) => setBy(e.target.value as Grouping)}>{GROUPINGS.map((x) => <option key={x}>{x}</option>)}</select>
            </label>
            <div className="row ep-acts">
              {!newer && <Editing><button type="button" id="ep-fill" className="btn" aria-expanded={!!at} onClick={() => (at ? leaving(() => setFilling(undefined), FILLING) : setFilling({ of: id, at: startAt() }))}>Fill many…</button></Editing>}
              <UntilChecked><button type="button" className="btn" onClick={() => saveFile(`${t.key}-variables.csv`, endpointToCsv(p, id))}>Export CSV…</button></UntilChecked>
            </div>
          </>
        )}
      </div>
      {t.retired
        ? (
          <>
            <p className="callout">{t.name} is retired, so its variables are hidden here too. Restore it under Details to see them.</p>
            {symbolListOf(p, id) && <NameList key={`names ${id}`} target={t} />}
          </>
        )
        : <EndpointVariables key={`variables ${id}`} target={t} configuration={configuration} onConfiguration={pick} by={by} onBy={setBy} place={place} fillAt={at} onFill={(device) => setFilling(device === undefined ? undefined : { of: id, at: device })} />}
    </Page>
  );
}
