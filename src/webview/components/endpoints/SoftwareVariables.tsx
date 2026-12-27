import { Fragment, useDeferredValue, useMemo, useRef, useState } from 'react';
import { FLIGHT_SOFTWARE, type Column } from '../../../core/bindings/columns';
import { choiceName, runsAs } from '../../../core/bindings/configurations';
import { countText, endpointCountAt, haveText, openInConfiguration, type EndpointCount } from '../../../core/bindings/counts';
import { allTargets } from '../../../core/bindings/data';
import { hasPath, missingSays, tableGroups, type TableRow } from '../../../core/bindings/table';
import { isBinding, waitingNames } from '../../../core/bindings/waiting';
import { leaving } from '../../lib/openEdits';
import { Go } from '../../lib/router';
import { plural } from '../../../core/routing';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';
import { Drafts } from '../bindings/DraftInput';
import { FILLING } from '../bindings/fillParts';
import { FillMany } from '../bindings/FillMany';
import { asideNames } from '../bindings/SetAside';
import { useConfiguration } from '../bindings/useConfiguration';
import { Editing } from '../readOnly/Editing';
import { Panel } from '../ui';
import { EndpointTable } from './EndpointTable';
import { EntryLines } from './EntryLines';
import { ShownEndpoints } from './ShownEndpoints';
import { useShownEndpoints } from './useShownEndpoints';
import { useVariableEditing } from './useVariableEditing';
import { notHere } from './VariableCell';

/**
 * On the page of every installed LRU, below its messages: what each software endpoint calls the signals that it sends and
 * receives. The names are the signal bindings and the flight software variables of Signal bindings, and no copy of them.
 */
export function SoftwareVariables({ device }: { /** The LRU by name. */ device: string }) {
  const { project } = useProject();
  const view = useShownEndpoints();
  const { shown, show: showAlso } = view;
  const edit = useVariableEditing({ view: 'devices/variables', onElsewhere: (target) => show(target) });
  const show = (target: string | undefined) => { if (target) showAlso([target]); };
  const groups = useMemo(() => tableGroups(project, device, shown), [project, device, shown]);
  /** The key of the endpoint of which only the open rows are listed. */
  const [openOf, setOpenOf] = useState<string>();
  const [filling, setFilling] = useState(false);
  const fillAt = useRef<HTMLButtonElement>(null);
  const only = shown.find((c) => c.key === openOf);
  const { cellOf, kept, setKept } = edit;
  const isOpen = useMemo(() => only && ((r: TableRow) => hasPath(r) && (r.rows.some((x) => cellOf(x, only).state === 'needed') || kept.has(r.rows[0].value))), [only, cellOf, kept]);
  const list = (key?: string) => { setKept(new Set()); setOpenOf(key); };
  const rows = groups.flatMap((g) => g.rows);
  const keys = useMemo(() => new Set(rows.flatMap((r) => r.rows.map((x) => x.key))), [groups]);
  const missing = missingSays(device, groups);
  const at = (c: Column) => countAt(project, device, c.target, edit.configuration?.id);
  /** With many side by side each count is at the head of its column, and with one or two the line above says it, once. */
  const apart = shown.length > 2;
  const beside = shown.filter((c) => c.apart);
  /** The endpoint that the form begins with: the first shown beside the ICD, or else Flight software. */
  const fillOf = (shown.find((c) => c.apart && allTargets(project).find((t) => t.id === c.target)?.kind !== 'observer') ?? FLIGHT_SOFTWARE).target;

  return (
    <Drafts value={edit.drafts}>
      <div id="lru-variables" tabIndex={-1} className="jumped">
        <Panel title="Software variables" note={`What each software endpoint calls the signals that ${device} sends and receives`}>
          <div className="stack">
            <ShownEndpoints device={device} of={view} />
            <EntryLines edit={edit} has={(d, row) => d === device && keys.has(row)} onGo={(target) => { list(); show(target); }} />
            {rows.length === 0 ? <p className="muted">{device} sends and receives nothing yet, so there is no signal to name.</p> : (
              <>
                <div className="row ep-counts">
                  <div>
                    {apart
                      ? <OpenOf open={shown.flatMap((c) => { const open = at(c)?.open; return open ? [{ column: c, open }] : []; })} listing={only} onList={(c) => list(c?.key)} />
                      : shown.map((c) => <OpenLine key={c.key} column={c} count={at(c)} listing={only === c} onList={(on) => list(on ? c.key : undefined)} />)}
                  </div>
                  <Editing><button ref={fillAt} type="button" className="btn" aria-expanded={filling} onClick={() => (filling ? leaving(() => setFilling(false), FILLING) : setFilling(true))}>Fill many…</button></Editing>
                </div>
                {filling && <FillMany key={`fill ${device}`} device={device} endpoint={fillOf} onClose={(said) => { setFilling(false); if (said) edit.setStatus(said); fillAt.current?.focus(); }} />}
                <EndpointTable key={device} groups={groups} columns={shown} edit={edit} label={`Software variables of ${device}`} only={isOpen} head={(c) => <HeadCount away={notHere(project, c.target, device)} count={apart || !at(c)?.open ? at(c) : undefined} />} />
                <p className="muted ep-foot">{[missing, 'Click a cell to type a name.', beside.length ? `The variables of ${beside.map((c) => c.name).join(', ')} are kept beside the ICD: changing one changes no revision, baseline or approval.` : ''].filter(Boolean).join(' ')}</p>
              </>
            )}
            <NamesApart device={device} />
            {project.integrationNewer === undefined && <InConfiguration project={project} device={device} />}
          </div>
        </Panel>
      </div>
    </Drafts>
  );
}

const countAt = (p: Project, device: string, target: string, configurationId?: string): EndpointCount | undefined =>
  endpointCountAt(p, target, p.devices.find((d) => d.id === device)?.uid ?? device, configurationId);
const unitsOf = (c: EndpointCount, n: number) => plural(n, c.unit === 'signals' ? 'signal' : c.unit === 'paths' ? 'path' : 'name');

/** Under the name of an endpoint at the head of its column: whether the LRU is run as it at all, and how far it is. */
function HeadCount({ away, count: c }: { away?: string; count?: EndpointCount }) {
  return (
    <span className="ep-of">
      {away && <span className="muted">{away}</span>}
      {c && c.total > 0 && (!away || c.filled > 0) && <span className={c.filled === c.total ? 'ok' : c.open ? 'warn' : 'muted'}>{countText(c)}</span>}
    </span>
  );
}

/** "SIL: 7 of 9 signals have a variable. 2 are open." Nothing where nothing is open. */
function OpenLine({ column, count: c, listing, onList }: { column: Column; count?: EndpointCount; listing: boolean; onList: (on: boolean) => void }) {
  if (!c || (!listing && !c.open)) return null;
  return (
    <p>
      <strong className={c.open ? 'warn' : undefined}>{column.name}: {haveText(c)}.</strong>{' '}
      {c.open > 0 && <>{c.open} {c.open === 1 ? 'is' : 'are'} open. </>}
      {listing ? <button type="button" className="jump" onClick={() => onList(false)}>Show all rows</button> : <button type="button" className="jump" onClick={() => onList(true)}>Show the {c.open} open<span className="sr-only"> of {column.name}</span></button>}
    </p>
  );
}

/** The same for many side by side, whose counts are at the heads of their columns: only the way to what is open. */
function OpenOf({ open, listing, onList }: { open: { column: Column; open: number }[]; listing?: Column; onList: (c?: Column) => void }) {
  if (listing) return <p>Only what is open in {listing.name} is listed. <button type="button" className="jump" onClick={() => onList()}>Show all rows</button></p>;
  if (!open.length) return null;
  return <p>Show only what is open in {open.map(({ column: c, open: n }, i) => <Fragment key={c.key}>{i > 0 && ' · '}<button type="button" className="jump" onClick={() => onList(c)}>{c.name}, {n}</button></Fragment>)}</p>;
}

/** The names of this LRU that are on no path, or on one that the design has no longer, with the way to where they are seen to. */
function NamesApart({ device }: { device: string }) {
  const { project } = useProject();
  const uid = project.devices.find((d) => d.id === device)?.uid;
  const open = useMemo(() => waitingNames(project), [project]).filter((x) => x.lru === device);
  const aside = useMemo(() => asideNames(project), [project]).filter((x) => x.binding.device === device || x.binding.device === uid);
  if (!open.length && !aside.length) return null;
  const what = plural(open.length, open.every((x) => isBinding(x.record)) ? 'signal binding' : 'name');
  return (
    <section className="callout warn" aria-label={`Names of ${device} to see to`}>
      {open.length > 0 && <>{what} of {device} {open.length === 1 ? 'is' : 'are'} not assigned to a path. <Go to="software" param={device}>Assign on Signal bindings</Go> </>}
      {aside.length > 0 && <>{plural(aside.length, 'name')} of {device} {aside.length === 1 ? 'is' : 'are'} set aside, as the path is not in the design now. <Go to="software" target={{ show: 'aside' }}>Show what is set aside</Go></>}
    </section>
  );
}

/** What the chosen configuration runs the LRU as, and what is open in it. */
function InConfiguration({ project, device }: { project: Project; device: string }) {
  // The number for the whole aircraft follows a moment after a name was entered, and does not hold up the next one.
  const p = useDeferredValue(project);
  const [chosen, choose] = useConfiguration();
  const uid = p.devices.find((d) => d.id === device)?.uid ?? device;
  const link = <Go to="software" param={device}>Check connections and export the plan on Signal bindings</Go>;
  if (!p.configurations?.length) return <p className="muted ep-foot">No configuration says yet which endpoint runs each LRU, so what is open is counted for Flight software only. <Go to="software" param={device}>Make a configuration on Signal bindings</Go></p>;
  const as = chosen && runsAs(chosen, uid);
  const open = chosen && openInConfiguration(p, chosen.id);
  const own = open?.lrus.get(uid) ?? 0;
  const c = as && allTargets(p).some((t) => t.id === as) ? countAt(p, device, as, chosen.id) : undefined;
  return (
    <div className="callout ep-foot">
      <p className="ep-in">
        <label>Configuration{' '}
          <select value={chosen?.id ?? ''} onChange={(e) => choose(e.target.value)}>
            <option value="">None chosen</option>
            {p.configurations.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>{' '}
        {!chosen || !open ? 'Choose one to count what is open in it.' : <>
          {device} {as === 'hardware' ? 'is real hardware' : as === 'off' ? 'is off' : `runs as ${choiceName(p, as!)}`}.{' '}
          {c && <><span className={own ? 'warn' : undefined}>{device}: {unitsOf(c, own)} open.</span>{' '}</>}
          <span className="muted">Whole aircraft: {open.open} open.</span>
        </>}
      </p>
      <p>{link}</p>
    </div>
  );
}
