import { Go } from '../lib/router';
import { channelsOf } from '../lib/analogPolicy';
import { carriesChannels } from '../lib/protocols';
import { useProject } from '../model/store';
import './studioTabs.css';

/**
 * The only place that says Discretes or Analog I/O, under the shared heading. They stay two screens
 * because their records differ: a discrete stands alone, while an analog
 * channel carries a signal of a message.
 */
export function IoTabs({ active }: { active: 'discretes' | 'analog' }) {
  const { project: p } = useProject();
  const analog = new Set(p.buses.filter(carriesChannels).map((b) => b.name));
  const count = {
    discretes: p.discreteLinks.reduce((n, l) => n + l.discretes.length, 0),
    analog: p.realizations.filter((r) => analog.has(r.bus)).reduce((n, r) => n + channelsOf(p, r).length, 0),
  };
  return (
    <div className="studio-tabs">
      <nav aria-label="Discretes and analog">
        {([['discretes', 'Discretes'], ['analog', 'Analog I/O']] as const).map(([screen, label]) => (
          <Go key={screen} to={screen} aria-current={screen === active ? 'page' : undefined} onClick={(e) => { if (screen === active) e.preventDefault(); }}>{label} ({count[screen]})</Go>
        ))}
      </nav>
    </div>
  );
}
