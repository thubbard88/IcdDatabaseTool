import type { ComponentType } from 'react';
import { Header } from './components/Header';
import type { ScreenId } from './lib/checks';
import { useRoute } from './lib/router';
import { ProjectProvider } from './model/store';
import { Baselines } from './screens/Baselines';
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
}

const screens: Record<ScreenId, ComponentType<ScreenProps>> = {
  signals: Signals, messages: Messages, devices: Devices, buses: Buses, discretes: Discretes,
  connectors: Connectors, topology: Topology, routing: Routing, timing: Timing, software: Software,
  code: Code, checks: Checks, changes: Changes, baselines: Baselines,
};

export function App() {
  const route = useRoute();
  const Screen = screens[route.screen];
  return (
    <ProjectProvider>
      <div className="app">
        <Header route={route} />
        <Screen param={route.param} />
      </div>
    </ProjectProvider>
  );
}
