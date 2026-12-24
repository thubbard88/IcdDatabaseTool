import type { ComponentType } from 'react';
import { Header } from './components/Header';
import { SaveBar } from './components/SaveBar';
import type { ScreenId } from './lib/checks';
import { useRoute, type Target } from './lib/router';
import { ProjectProvider } from './model/store';
import { Baselines } from './screens/Baselines';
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
}

const screens: Record<ScreenId, ComponentType<ScreenProps>> = {
  signals: Signals, messages: Messages, devices: Devices, buses: Buses, discretes: Discretes,
  connectors: Connectors, topology: Topology, routing: Routing, timing: Timing, software: Software,
  code: Code, checks: Checks, changes: Changes, baselines: Baselines, requirements: Requirements,
};

/** Header plus the current screen. Needs a ProjectProvider above it. */
export function Shell() {
  const route = useRoute();
  const Screen = screens[route.screen];
  return (
    <div className="app">
      <Header route={route} />
      <SaveBar />
      <Screen param={route.param} target={route.target} />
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
