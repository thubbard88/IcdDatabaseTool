import { useEffect, useRef, useState, type ComponentType } from 'react';
import { DraftBar } from './components/addSignal/DraftBar';
import { BackToReview, TargetGone, useGone } from './components/review/BackToReview';
import './components/review/review.css';
import { Header } from './components/Header';
import { SaveBar } from './components/SaveBar';
import { StartHere } from './components/StartHere';
import type { ScreenId } from './lib/checks';
import { navigate, useRoute, type Target } from './lib/router';
import { ProjectProvider, useProject } from './model/store';
import { Analog } from './screens/Analog';
import { Baselines } from './screens/Baselines';
import { Philosophy } from './screens/Philosophy';
import { Requirements } from './screens/Requirements';
import { Buses } from './screens/Buses';
import { Changes } from './screens/Changes';
import { Checks } from './screens/Checks';
import { Code } from './screens/Code';
import { Connectors } from './screens/Connectors';
import { Devices } from './screens/Devices';
import { Discretes } from './screens/Discretes';
import { Messages } from './screens/Messages';
import { Routing } from './screens/Routing';
import { Signals } from './screens/Signals';
import { Software } from './screens/Software';
import { Timing } from './screens/Timing';
import { Topology } from './screens/Topology';

export interface ScreenProps {
  /** Item to select, from the URL: a message ID, device, bus or signal ID. */
  param?: string;
  /** The exact record to open, when the link named one. */
  target?: Target;
  /** What is typed in the header's search box, which only Messages has. */
  search?: string;
  onSearch?: (text: string) => void;
}

const screens: Record<ScreenId, ComponentType<ScreenProps>> = {
  philosophy: Philosophy, signals: Signals, messages: Messages, devices: Devices, buses: Buses, discretes: Discretes, analog: Analog,
  connectors: Connectors, topology: Topology, routing: Routing, timing: Timing, software: Software,
  code: Code, checks: Checks, changes: Changes, baselines: Baselines, requirements: Requirements,
};

/** Header plus the current screen. Needs a ProjectProvider above it. */
export function Shell() {
  const route = useRoute();
  const Screen = screens[route.screen];
  const finding = route.screen === 'checks' ? undefined : route.target?.finding;
  const gone = useGone(route);
  // Kept here because the box is in the header and the list it narrows is on the screen.
  const [search, setSearch] = useState('');

  // A record named by a link belongs to the folder that was open then.
  const { opening } = useProject();
  const opened = useRef(opening);
  useEffect(() => {
    if (opened.current === opening) return;
    opened.current = opening;
    setSearch('');
    if (route.target) navigate(route.screen);
  }, [opening, route]);

  return (
    <div className="app">
      <Header route={route} search={search} onSearch={setSearch} />
      <SaveBar />
      <DraftBar />
      <StartHere screen={route.screen} />
      {finding && <BackToReview route={route} finding={finding} />}
      {finding && gone.length > 0 ? <TargetGone finding={finding} missing={gone} /> : <Screen param={route.param} target={route.target} search={search} onSearch={setSearch} />}
    </div>
  );
}

export function App() {
  return (
    <ProjectProvider>
      <Shell />
    </ProjectProvider>
  );
}
