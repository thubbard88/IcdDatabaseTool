import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { columnOfTarget } from '../../../core/bindings/columns';
import { endpointCounts } from '../../../core/bindings/counts';
import { isBuiltIn } from '../../../core/bindings/data';
import { howOf, runsIn } from '../../../core/bindings/endpoints';
import { endpointRows, findIn, firstRows, groupedBy, groupStanding, lruGroup, lruStanding, moreText, type EndpointRow, type Grouping, type PageGroup, type Show, type Standing } from '../../lib/bindings/endpointPage';
import { resolvedFor } from '../../../core/bindings/resolved';
import { idOf } from '../../../core/bindings/resolve/values';
import { isNoPath } from '../../../core/bindings/rows';
import { leaving } from '../../lib/openEdits';
import { Go, useRoute, type Route } from '../../lib/router';
import type { Target as Place } from '../../../core/places';
import { plural } from '../../../core/routing';
import { useView } from '../../lib/useView';
import { NamedViews } from '../NamedViews';
import { useProject } from '../../model/store';
import type { Configuration, Target } from '../../../core/model/types';
import { Drafts } from '../bindings/DraftInput';
import { FILLING } from '../bindings/fillParts';
import { FillMany } from '../bindings/FillMany';
import { ChipGroup, Columns, Panel } from '../ui';
import { AboutEndpoint, EndpointFindings } from './EndpointFindings';
import { EndpointRows, headLine, type Item } from './EndpointRows';
import { EntryLines } from './EntryLines';
import { NameList } from './NameList';
import { useVariableEditing } from './useVariableEditing';

/** What the reader opened or folded, by the key of the group. */
type Folds = Record<string, 'open' | 'folded' | 'whole'>;
/** The groups that were listed on demand: they stay where they are when one of them gets its first variable. */
type Shown = Record<string, string[]>;
/** Asked for from Status, and not one of the buttons that are always there. */
const SPECIAL: Partial<Record<Show, string>> = { twice: 'Name used twice', type: 'Type differs', waits: 'Without a path', list: 'Not as the list of names says' };

/** Every variable of one endpoint, by LRU, by message or in one list, with what is open, and Status beside it. */
export function EndpointVariables({ target: t, configuration, onConfiguration, by, onBy, place, fillAt, onFill }: {
  target: Target;
  configuration?: Configuration;
  onConfiguration: (id: string) => void;
  by: Grouping;
  onBy: (by: Grouping) => void;
  place?: Place;
  /** The LRU for which Fill many is open. */
  fillAt?: string;
  onFill: (device?: string) => void;
}) {
  const { project: p } = useProject();
  const { id } = t;
  const name = t.name!;
  const recorder = howOf(t) === 'recorder';
  const column = useMemo(() => columnOfTarget(p, id)!, [p, id]);
  const edit = useVariableEditing({ view: 'endpoints/variables', only: column, configuration });
  const { cellOf, kept, setKept } = edit;
  const [wanted, setWanted] = useView<Show>('endpoints/show', 'all');
  const [text, setText] = useView('endpoints/find', '');
  const [folds, setFolds] = useView<Folds>(`endpoints/folds/${id}`, {});
  const [shown, setShown] = useView<Shown>(`endpoints/shown/${id}`, {});
  /** The LRU that a link led to: its group stands among the first, also without a variable. */
  const [pinned, setPinned] = useView<string | undefined>(`endpoints/pinned/${id}`, undefined);

  const rows = useMemo(() => endpointRows(p, column), [p, column]);
  const counts = endpointCounts(p, id, configuration?.id);
  const resolved = configuration && p.integrationNewer === undefined ? resolvedFor(p, configuration.id) : undefined;
  const found = useMemo(() => findIn(p, column, rows, cellOf, resolved), [p, column, rows, cellOf, resolved]);
  // What was asked for from Status goes when nothing of it is left.
  const show = SPECIAL[wanted] && !found.counts[wanted] && !kept.size ? 'all' : wanted;
  const find = useDeferredValue(text.trim().toLowerCase());
  /** All that match are then listed, and nothing is folded away. */
  const searching = find !== '' || (show !== 'all' && show !== 'open');

  const listed = useMemo(() => rows.filter((x) => (show === 'all' || found.facts.get(x.row.key)!.has(show) || kept.has(x.row.rows[0].value)) && (!find || x.text.includes(find))), [rows, found, show, find, kept]);
  const groups = useMemo(() => groupedBy(listed, by), [listed, by]);
  const byName = useMemo(() => new Map(p.devices.map((d) => [d.id, counts.lrus.get(idOf(d))!])), [p, counts]);
  const whole = useMemo(() => new Map(groupedBy(rows, by).map((g) => [g.key, g])), [rows, by]);
  const standings = useMemo(() => new Map([...whole.values()].map((g): [string, Standing] => [g.key, g.device !== undefined ? lruStanding(byName.get(g.device)!, configuration?.name) : groupStanding(p, column, g, cellOf, configuration?.name)])), [whole, byName, configuration?.name, p, column, cellOf]);

  /** The key under which a group is folded. While searching each begins open, whatever was folded before. */
  const foldKey = (g: PageGroup) => (searching ? `found ${g.key}` : g.key);
  const setFold = (g: PageGroup, to: Folds[string]) => setFolds({ ...folds, [foldKey(g)]: to });
  const isOpenBox = (x: EndpointRow) => !!edit.open && x.row.rows.some((r) => r.key === edit.open!.row);

  const items = useMemo((): Item[] => {
    const out: Item[] = [];
    const add = (g: PageGroup, begins: 'open' | 'folded') => {
      const standing = standings.get(g.key)!;
      const fold = folds[foldKey(g)] ?? begins;
      const opened = fold !== 'folded' || g.rows.some(isOpenBox);
      if (by !== 'None') out.push({ kind: 'head', key: headLine(g.key), group: g, standing, open: opened, count: g.device === undefined ? undefined : byName.get(g.device) });
      if (!opened) return;
      const first = by === 'None' || searching || fold === 'whole' ? g.rows : firstRows(g.rows, found.facts, (x) => isOpenBox(x) || kept.has(x.row.rows[0].value));
      for (const row of first) for (const line of row.row.lines) out.push({ kind: 'line', key: `ep ${row.row.key} ${line.paths[0].key}`, row, line });
      const drawn = new Set(first);
      const left = g.rows.filter((x) => !drawn.has(x));
      const fill = by === 'LRU' && p.integrationNewer === undefined && byName.get(g.device!)!.filled < byName.get(g.device!)!.total;
      if (left.length || fill || fold === 'whole') out.push({ kind: 'more', key: `ep more ${g.key}`, group: g, text: left.length ? moreText(g, left, found.facts) : undefined, all: g.rows.length, fill, less: !left.length && fold === 'whole' && !searching });
    };
    // Those without a variable are one line together, those that the configuration does not run as the endpoint another.
    const pile = (g: PageGroup): 'here' | 'away' | undefined => {
      if (searching || by === 'None' || g.device === pinned && pinned !== undefined) return undefined;
      const s = standings.get(g.key)!;
      const zone = s.here ? 'here' : 'away';
      return !s.variables || shown[`${by} ${zone}`]?.includes(g.key) ? zone : undefined;
    };
    const piles = { here: [] as PageGroup[], away: [] as PageGroup[] };
    for (const g of groups) { const zone = pile(g); if (zone) piles[zone].push(g); else add(g, 'open'); }
    const alone = !out.length;
    for (const zone of ['here', 'away'] as const) {
      const all = piles[zone];
      if (!all.length) continue;
      const key = `${by} ${zone}`;
      const opened = !!shown[key] || all.some((g) => g.rows.some(isOpenBox));
      const what = by === 'LRU' ? 'LRU' : 'message';
      const which = by !== 'LRU' || !configuration ? '' : zone === 'away' ? ` that ${configuration.name} does not run as ${name}` : recorder ? '' : ` that ${configuration.name} runs as ${name}`;
      const open = all.reduce((n, g) => n + standings.get(g.key)!.open, 0);
      const none = all.every((g) => !standings.get(g.key)!.variables);
      out.push({
        kind: 'pile', key: `ep pile ${key}`, open: opened, tone: open ? 'warn' : undefined,
        text: `${plural(all.length, alone ? what : `more ${what}`)}${which}`,
        says: [none ? (all.length === 1 ? 'No variable' : 'None has a variable') : '', open ? `${open} open` : ''].filter(Boolean).join(' · '),
        onToggle: () => { const { [key]: _, ...rest } = shown; setShown(opened ? rest : { ...shown, [key]: all.map((g) => g.key) }); },
      });
      if (opened) for (const g of all) add(g, 'folded');
    }
    return out;
  }, [groups, standings, folds, shown, pinned, by, searching, found, kept, byName, configuration, name, recorder, edit.open, p, setShown]);

  const list = useRef<HTMLDivElement>(null);
  const showOnly = (next: Show, go = false) => {
    setKept(new Set());
    setWanted(next);
    // What was folded in the last search is not folded in this one.
    setFolds(Object.fromEntries(Object.entries(folds).filter(([k]) => !k.startsWith('found '))));
    if (go) { setText(''); list.current?.scrollIntoView?.({ block: 'start' }); list.current?.focus({ preventScroll: true }); }
  };

  // A link to one LRU is followed once: coming back finds the page as it was left.
  const route = useRoute();
  const [arrived, setArrived] = useView<Route | undefined>('endpoints/arrived', undefined);
  const [goTo, setGoTo] = useState<string>();
  useEffect(() => {
    const device = place?.device;
    if (!device || arrived === route) return;
    setArrived(route);
    const lru = p.devices.find((d) => idOf(d) === device || d.id === device)?.id;
    if (!lru || !rows.some((x) => x.device === lru)) return;
    onBy('LRU');
    setWanted('all');
    setText('');
    setPinned(lru);
    setFolds({ ...folds, [lruGroup(lru)]: 'open' });
    setGoTo(headLine(lruGroup(lru)));
  }, [route, place, arrived]);
  useLayoutEffect(() => {
    if (!goTo) return;
    const head = edit.table.current?.querySelector<HTMLElement>(`[data-line="${CSS.escape(goTo)}"]`);
    if (!head) return;
    setGoTo(undefined);
    head.scrollIntoView?.({ block: 'start' });
    head.querySelector('button')?.focus({ preventScroll: true });
  });

  const fill = useRef<HTMLDivElement>(null);
  const filler = useRef<HTMLElement>(null);
  const openFill = (device: string) => {
    const from = document.activeElement as HTMLElement;
    leaving(() => { filler.current = from; onFill(device); }, FILLING);
  };
  const closed = useRef(false);
  useLayoutEffect(() => {
    if (!fillAt && closed.current) {
      closed.current = false;
      // With every variable made, the button of the group is gone.
      (filler.current?.isConnected ? filler.current : document.getElementById('ep-fill'))?.focus();
      filler.current = null;
    }
    if (!fillAt || !filler.current) return;
    fill.current?.scrollIntoView?.({ block: 'start' });
    fill.current?.focus({ preventScroll: true });
  }, [fillAt]);
  const filled = (said?: string) => {
    closed.current = true;
    onFill(undefined);
    if (said) edit.setStatus(said);
  };
  const narrowed = searching || show !== 'all';
  const fillListed = narrowed && fillAt ? listed.filter((x) => x.device === fillAt).flatMap((x) => x.row.rows).filter((x) => !isNoPath(x)).map((x) => x.key) : undefined;

  const keys = useMemo(() => new Set(rows.flatMap((x) => x.row.rows.map((r) => r.key))), [rows]);
  const chips: { value: Show; label: string }[] = [
    { value: 'all', label: 'All' }, { value: 'named', label: `With a variable, ${counts.totals.variables}` },
    ...(recorder ? [] : [{ value: 'open' as const, label: `Open, ${counts.totals.open}` }]),
    { value: 'warning', label: `With a warning, ${found.counts.warning}` },
    ...(SPECIAL[show] ? [{ value: show, label: `${SPECIAL[show]}, ${found.counts[show]}` }] : []),
  ];

  return (
    <Drafts value={edit.drafts}>
      <Columns
        main={(
          <Panel title={`Variables of ${name}`} note="Click a cell to type a name">
            <div ref={list} tabIndex={-1} className="stack ep-list-of" role="region" aria-label={`Variables of ${name}`}>
              <p className="ep-what">
                <strong>{plural(counts.totals.variables, 'variable')} at {plural(counts.totals.lrus, 'LRU')}.</strong>{' '}
                <OpenSays target={t} configuration={configuration} open={counts.totals.open} onConfiguration={onConfiguration} />
              </p>
              {fillAt && (
                <div ref={fill} tabIndex={-1} className="ep-filling stack">
                  <label className="field"><span>At the LRU</span>
                    <select value={fillAt} onChange={(e) => { const next = e.target.value; leaving(() => onFill(next), FILLING); }}>{[...counts.lrus.values()].filter((x) => x.total).map((x) => <option key={x.lru} value={x.name}>{x.name}{x.open ? `, ${x.open} open` : ''}</option>)}</select>
                  </label>
                  <FillMany key={fillAt} device={fillAt} endpoint={id} listed={fillListed} onClose={filled} />
                </div>
              )}
              <div className="row ep-show">
                <ChipGroup label="Show" options={chips} value={show} onChange={(x) => showOnly(x)} />
                <input type="search" className="ep-find" aria-label="Find a variable or a signal" placeholder="Find a variable or a signal" value={text} onChange={(e) => { setKept(new Set()); setText(e.target.value); }} />
                <NamedViews
                  table="endpoint variables" now={{ show, find: text, by }} standard={{ show: 'all' as Show, find: '', by: 'LRU' as Grouping }}
                  apply={(x) => { setText(x.find); onBy(x.by); showOnly(x.show); }}
                />
              </div>
              <EntryLines edit={edit} has={(_, row, col) => col === column.key && keys.has(row)} onGo={() => { setText(''); showOnly('all'); }} />
              {items.length > 0
                ? <EndpointRows items={items} name={name} by={by} edit={edit} column={column} went={goTo} onFold={setFold} onFill={openFill} />
                : rows.length === 0 ? <p className="muted">No LRU sends or receives a signal yet, so there is nothing to name. <Go to="devices">Open Installed LRUs</Go></p>
                  : <p>{find ? `No variable or signal matches “${text.trim()}”${show === 'all' ? '' : ' here'}.` : show === 'open' ? 'Nothing is open.' : 'No row to show.'} <button type="button" className="btn" onClick={() => { setText(''); showOnly('all'); }}>Show all</button></p>}
              <p className="muted ep-foot">These are the same variables as on each LRU page: a name typed here shows there, and the other way round. {isBuiltIn(id) ? `${name} is part of the ICD, so a change waits for a commit.` : `The variables of ${name} are kept beside the ICD, so changing one changes no revision, baseline or approval.`}</p>
            </div>
          </Panel>
        )}
        aside={(
          <>
            <EndpointFindings target={t} configuration={configuration} counts={counts} found={found} onShow={(x) => showOnly(x, true)} />
            <AboutEndpoint target={t} />
            <NameList key={`names ${id}`} target={t} />
          </>
        )}
      />
    </Drafts>
  );
}

/** "3017 signals are open in Desktop SIL.", or why nothing is counted as open. */
function OpenSays({ target: t, configuration: c, open, onConfiguration }: { target: Target; configuration?: Configuration; open: number; onConfiguration: (id: string) => void }) {
  const { project: p } = useProject();
  if (howOf(t) === 'recorder') return <>A recorder may leave signals out, so nothing is counted as open.</>;
  if (p.integrationNewer !== undefined) return null;
  const says = `${open ? plural(open, 'signal') : 'No signal'} ${open > 1 ? 'are' : 'is'} open`;
  if (!c && isBuiltIn(t.id)) return t.id === 'ICD-TGT-0001' ? <>{says}. No configuration is chosen, so every LRU is counted.</> : null;
  const runs = runsIn(p, t.id);
  if (c && runs.some((x) => x.id === c.id)) return <>{says} in {c.name}.</>;
  if (runs.length) return <>{c!.name} runs no LRU as {t.name}, so nothing is counted as open. <button type="button" className="jump" onClick={() => onConfiguration(runs[0].id)}>Count for {runs[0].name}</button></>;
  return <>No configuration runs an LRU as {t.name} yet, so nothing is counted as open. <Go to="software">Open the configurations on Signal bindings</Go></>;
}
