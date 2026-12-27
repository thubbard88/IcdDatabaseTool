import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ScreenProps } from '../App';
import { AddButtons } from '../components/AddButtons';
import { AddBus as AddBusGuided } from '../components/addBus/AddBus';
import { BusTypes, newType, type TypeForm } from '../components/buses/BusTypes';
import { AddConnection } from '../components/connections/AddConnection';
import { AllConnections } from '../components/connections/AllConnections';
import { BusDetail } from '../components/connections/BusDetail';
import { Pins } from '../components/connections/Pins';
import { QuickBus } from '../components/connections/QuickBus';
import '../components/connections/connections.css';
import { ImportDbc } from '../components/dbc/ImportDbc';
import { Page, PageHead, Panel } from '../components/ui';
import { focusHere } from '../components/useArrival';
import { Editing } from '../components/readOnly/Editing';
import { StepOf } from '../components/workflow/StepOf';
import { ADD_BUS, beginBus } from '../lib/addBusSession';
import { addBus } from '../../core/busEdit';
import { currentName } from '../../core/currentName';
import { dbcBuses } from '../lib/dbc/draft';
import { beginImport, IMPORT_DBC } from '../lib/dbc/session';
import { FILES } from '../lib/files';
import { leaving } from '../lib/openEdits';
import { carriesChannels, carriesFrames } from '../../core/protocols';
import { byLink, Go, showRecord } from '../lib/router';
import { busScreen } from '../../core/routing';
import { useProject } from '../model/store';

const LEDE = {
  buses: 'Join the ports of the installed LRUs by a bus and set it up. Loading is computed from the frames on each bus.',
  connectors: 'Give each LRU its connectors, choose a type from the library, then select a pin on the face to define it.',
};
const PARTS = [['buses', 'Buses'], ['connectors', 'Connectors and pins']] as const;

/** Step 2 of the four, in two parts with an address each: the buses with their ports, and the pins. */
export function Connections(props: ScreenProps) {
  if (props.screen === 'connectors') {
    return (
      <Page>
        <Head part="connectors" />
        <Pins param={props.param} />
      </Page>
    );
  }
  if (props.param === IMPORT_DBC) return <ImportDbc target={props.target} />;
  return props.param === ADD_BUS ? <AddBusGuided target={props.target} /> : <BusPart {...props} />;
}

function Head({ part, children }: { part: keyof typeof LEDE; children?: ReactNode }) {
  return (
    <>
      <StepOf step={2} />
      <PageHead title="Connections" lede={LEDE[part]}>{children}</PageHead>
      <nav className="connect-parts" aria-label="Parts of Connections">
        {PARTS.map(([to, label]) => <Go key={to} to={to} aria-current={to === part ? 'page' : undefined}>{label}</Go>)}
      </nav>
    </>
  );
}

const rowOf = (list: HTMLElement | null) => list?.querySelector<HTMLElement>('.bus-pick[aria-pressed="true"]');

function BusPart({ param, target }: ScreenProps) {
  const { project, update, opening, source } = useProject();
  const buses = project.buses.filter(carriesFrames);
  const [adding, setAdding] = useState(false);
  // A link that asks to put a port of an LRU on the bus it names.
  const start = target?.show === 'connect' && param && target.device ? { onto: param, from: { device: target.device, port: target.port ?? '' } } : undefined;
  const [joining, setJoining] = useState(!!start);
  const [asked, setAsked] = useState(target);
  if (target !== asked) {
    setAsked(target);
    if (start) setJoining(true);
  }
  /** Bus types are on show, and perhaps the form for one. */
  const [types, setTypes] = useState<{ form?: TypeForm }>();
  /** The type just made, which a new bus then starts with. */
  const [made, setMade] = useState<string>();

  const [picked, setPicked] = useState<string | undefined>(param);
  const [lastParam, setLastParam] = useState(param);
  if (param !== lastParam) {
    setLastParam(param);
    if (param) setPicked(param);
  }
  // An analog link has its own screen, so it is not swapped for the first bus here.
  const name = picked === undefined ? undefined : currentName(project, 'buses', picked);
  const analog = project.buses.find((b) => b.name === name && carriesChannels(b));
  // A bus that a link names and that is not here is not swapped for another one either.
  const bus = analog ? undefined : name === undefined ? buses[0] : buses.find((b) => b.name === name);
  const other = !bus && !analog && name !== undefined ? project.buses.find((b) => b.name === name) : undefined;
  const pick = (n: string) => { setPicked(n); showRecord(n); };

  const detail = bus && <BusDetail key={buses.filter((b) => b.id === bus.id).length > 1 ? bus.name : bus.id} project={project} bus={bus} target={target} onType={(form) => setTypes({ form })} onDeleted={() => setPicked(undefined)} onRenamed={() => setPicked(bus.id)} />;
  // A bus that a link or the reader chose has its settings under its row. The first one, which nobody asked for, does not part the list.
  const under = !!bus && picked !== undefined;
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // A link to something on the bus brings that into view itself.
    if (!param || !byLink() || Object.keys(target ?? {}).some((k) => k !== 'finding')) return;
    const row = rowOf(list.current);
    row?.scrollIntoView?.({ block: 'start' });
    return focusHere(row);
  }, [param, target]);
  // The settings that closed above it must not take the row that was chosen out of sight.
  useEffect(() => { if (under && !byLink()) rowOf(list.current)?.scrollIntoView?.({ block: 'nearest' }); }, [under, bus?.name]);

  return (
    <Page>
      <Head part="buses">
        <Go to="baselines" param={FILES} className="btn">Import and export</Go>
        <button type="button" className="btn" aria-expanded={!!types} onClick={() => leaving(() => setTypes(types ? undefined : {}), 'busType')}>Bus types</button>
        <Editing><button type="button" className="btn" title="Messages and signals of a CAN or CAN FD bus, with a preview. It needs such a bus" onClick={() => beginImport(project, { opening, folder: source.folder }, { screen: 'buses', param }, bus?.name)}>Import DBC</button>
        <AddButtons
          what="bus" full="Its settings and the ports on it, step by step" quick="Only its protocol and name, with the usual settings and no ports"
          open={adding} onQuick={() => leaving(() => setAdding(!adding), 'bus')}
          onFull={() => beginBus(project, { opening, folder: source.folder }, { screen: 'buses' })}
        /></Editing>
      </Head>
      {!dbcBuses(project).length && <p className="muted" style={{ fontSize: 13 }}>Import DBC needs a CAN or CAN FD bus to compare the file with.</p>}

      {types && (
        <BusTypes
          form={types.form} onForm={(form) => setTypes({ form })}
          onSaved={(n, isNew) => {
            setTypes({});
            if (isNew) { setMade(n); setAdding(true); }
          }}
        />
      )}

      {adding && (
        <QuickBus
          first={made} onNewType={() => leaving(() => setTypes({ form: newType() }), 'busType')}
          project={project}
          onCancel={() => setAdding(false)}
          onCreate={(n, protocol) => {
            update((p) => addBus(p, n, protocol));
            pick(n.trim());
            setAdding(false);
          }}
        />
      )}

      {joining && <AddConnection key={`${start?.from.device} ${start?.from.port}`} start={start} onCancel={() => setJoining(false)} onDone={(n) => { setJoining(false); pick(n); }} />}

      <div ref={list}><AllConnections detail={under && detail} selected={bus?.name} adding={joining} onAdd={() => leaving(() => setJoining(!joining), 'connection')} onPick={(n) => { if (n !== bus?.name) leaving(() => pick(n), 'attach', 'rename'); }} /></div>

      {bus ? !under && detail
        : analog ? <Panel><p>{analog.name} is an analog link. It has no bit rate and no load. <Go to="analog" param={analog.name}>Open it on Analog I/O</Go></p></Panel>
          : other ? <Panel><p>{other.name} is a link with a screen of its own. <Go to={busScreen(project, other.name)} param={other.name}>Open {other.name}</Go></p></Panel>
            : name !== undefined ? <p className="callout warn" role="status">{name} is not a bus in this project.{buses.length > 0 && ' Choose one in the list.'}</p>
              : <Panel><p className="secondary">No buses are defined.</p></Panel>}
    </Page>
  );
}
