import { useEffect, useLayoutEffect, useMemo, useRef, type ComponentType } from 'react';
import { DraftBar } from './components/guided/DraftBar';
import { SharedGate } from './components/instances/SharedGate';
import { BackToReview, TargetGone, useGone } from './components/review/BackToReview';
import './components/review/review.css';
import { Header } from './components/Header';
import { GoneLine, ReturnBar } from './components/ReturnBar';
import { Inspector } from './components/inspector/Inspector';
import { PlaceBar } from './components/inspector/PlaceBar';
import { ReadOnlyBar } from './components/readOnly/ReadOnlyBar';
import { SaveBar } from './components/SaveBar';
import { StartHere } from './components/StartHere';
import { Stopped } from './components/Stopped';
import { TypeToChoose } from './components/TypeToChoose';
import type { ScreenId, Target } from '../core/places';
import type { PageAddress } from '../storage/messages';
import { CONTENT, focusTitle } from './lib/content';
import { currentRoute, pinnedRoute } from '../core/currentName';
import { missingParts } from '../core/targets';
import { guideAt } from './lib/guided';
import { endVisit } from './lib/intros';
import { keepFocusInView } from './lib/focusInView';
import { arrived, goneNext } from './lib/returnSpot';
import { belongTo, pinEntry, takeArrival, listInstead, useReturn, useRoute, fromLink, type Route } from './lib/router';
import { ProjectProvider, useProject } from './model/store';
import type { Project } from '../core/model/types';
import { Baselines } from './screens/Baselines';
import { Blocks } from './screens/Blocks';
import { Philosophy } from './screens/Philosophy';
import { Requirements } from './screens/Requirements';
import { Connections } from './screens/Connections';
import { Changes } from './screens/Changes';
import { Checks } from './screens/Checks';
import { Code } from './screens/Code';
import { Descriptions } from './screens/Descriptions';
import { Devices } from './screens/Devices';
import { Health } from './screens/Health';
import { Io } from './screens/Io';
import { Messages } from './screens/Messages';
import { Routing } from './screens/Routing';
import { Signals } from './screens/Signals';
import { Software } from './screens/Software';
import { Endpoints } from './screens/Endpoints';
import { EndToEnd } from './screens/EndToEnd';
import { Timing } from './screens/Timing';
import { Topology } from './screens/Topology';
import { AskLeave } from './components/Unapplied';

export interface ScreenProps {
  /** Item to select, from the URL: a message ID, device, bus or signal ID. */
  param?: string;
  /** The exact record to open, when the link named one. */
  target?: Target;
  /** Which of the routes a screen serves was asked for, when it serves more than one. */
  screen?: ScreenId;
}

const screens: Record<ScreenId, ComponentType<ScreenProps>> = {
  philosophy: Philosophy, signals: Signals, messages: Messages, devices: Devices, buses: Connections, discretes: Io, analog: Io,
  connectors: Connections, descriptions: Descriptions, topology: Topology, routing: Routing, endtoend: EndToEnd, timing: Timing, software: Software,
  endpoints: Endpoints, code: Code, health: Health, checks: Checks, changes: Changes, baselines: Baselines, requirements: Requirements, blocks: Blocks,
};

/** The address with the names that devices and buses have now, as it may hold an earlier one, or an ID. The same object until either changes. */
function useNamedRoute(project: Project): Route {
  const address = useRoute();
  const last = useRef<{ address: Route; route: Route }>(undefined);
  const route = useMemo(() => {
    const found = currentRoute(project, address);
    const was = last.current;
    return was && was.address === address && JSON.stringify(was.route) === JSON.stringify(found) ? was.route : found;
  }, [project, address]);
  useEffect(() => { last.current = { address, route }; }, [address, route]);
  return route;
}

/** Screens that are a list without a record in the address, and one record with it. */
const LISTS: ReadonlySet<ScreenId> = new Set(['signals', 'messages', 'devices']);

/** Header plus the current screen. Needs a ProjectProvider above it. */
export function Shell() {
  return <SharedGate><Workbench /><AskLeave /><TypeToChoose /></SharedGate>;
}

function Workbench() {
  const { opening, project, source, keepPlace } = useProject();
  belongTo(opening);
  const route = useNamedRoute(project);
  const Screen = screens[route.screen];
  // Leaving a screen folds its introduction. Its cleanup runs before the next screen notes its own.
  useLayoutEffect(() => endVisit, [route.screen]);
  const finding = route.screen === 'checks' ? undefined : route.target?.finding;
  const gone = useGone(route);
  // The bar of a finding leads back to Checks itself. A way back to anywhere else comes before it.
  const back = useReturn();
  const review = finding && (!back || back.route.screen === 'checks');

  useEffect(keepFocusInView, []);
  // After what the screen does on arrival, as it may focus the row that a link was about.
  const address = `${route.screen}/${route.param ?? ''}`;
  useEffect(() => { if (fromLink()) focusTitle(); }, [address]);
  useEffect(() => pinEntry((r) => pinnedRoute(project, currentRoute(project, r))), [project, route]);
  // Not a guided workflow: its draft is offered on every page, and without it the address leads nowhere.
  const place = guideAt(route) ? undefined : JSON.stringify(pinnedRoute(project, route));
  useEffect(() => { if (place) keepPlace(JSON.parse(place) as PageAddress); }, [place, opening, source.folder, keepPlace]);
  // After the screen has drawn itself, and before what it does on arrival, which knows better.
  useLayoutEffect(() => {
    const spot = takeArrival();
    // Back to a record that is gone since: the list it was opened from, and a line that says so.
    const lost = spot && route.param !== undefined && LISTS.has(route.screen) && !guideAt(route) && missingParts(project, route).some((x) => x.main);
    if (lost && listInstead()) return goneNext(`${route.param} is not in the project any more. This is the list you came from.`);
    arrived(spot);
    // Once for each page. What is removed on the page itself is said there.
  }, [route]);

  return (
    <div className="app">
      <Header route={route} />
      <SaveBar><PlaceBar route={route} /></SaveBar>
      <ReadOnlyBar />
      <DraftBar />
      <StartHere route={route} />
      {review ? <BackToReview route={route} finding={finding} /> : back && <ReturnBar {...back} />}
      <GoneLine />
      <div className="work">
        <div className="work-main" id={CONTENT} tabIndex={-1}><Stopped what="This screen" of={[route, project]}>{finding && gone.length > 0 ? <TargetGone finding={finding} missing={gone} /> : <Screen screen={route.screen} param={route.param} target={route.target} />}</Stopped></div>
        <Stopped what="The properties panel" of={[route, project]}><Inspector route={route} /></Stopped>
      </div>
    </div>
  );
}

/** `initial`: a project to show without a host, as `npm run dev` does. */
export function App({ initial }: { initial?: Project }) {
  return (
    <ProjectProvider initial={initial}>
      <Shell />
    </ProjectProvider>
  );
}
