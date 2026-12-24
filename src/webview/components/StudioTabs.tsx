import { useEffect, useRef } from 'react';
import type { ScreenId } from '../lib/checks';
import { Go, type Target } from '../lib/router';
import { realizationsOf } from '../lib/routing';
import { useProject } from '../model/store';
import type { Message } from '../model/types';
import { calledWithSource } from '../lib/sources';
import './studioTabs.css';

export type StudioTab = Extract<ScreenId, 'messages' | 'timing' | 'checks'>;
const TABS: { screen: StudioTab; label: string }[] = [
  { screen: 'messages', label: 'Frame layout' },
  { screen: 'timing', label: 'Timing lab' },
  { screen: 'checks', label: 'Review queue' },
];

/** Set by a tab as it is followed, so that the focus lands on its counterpart and is not lost with the old screen. */
let followed = false;

/**
 * One message seen three ways. `at` is what the current screen has resolved,
 * so a tab never points at a record that is not there, and what is not chosen
 * is left out for the next screen to ask about.
 */
export function StudioTabs({ active, message, at, onLeave }: { active: StudioTab; message: Message; at: Target; onLeave?: (to: StudioTab) => void }) {
  const { project: p } = useProject();
  const real = realizationsOf(p, message.id, true);
  // With one realization there is nothing to choose between.
  const only = real.length === 1 ? real[0].id : undefined;
  const target: Target = { ...at, ...(at.realization ?? only ? { realization: at.realization ?? only } : {}) };
  const on = real.find((r) => r.id === target.realization);
  // Without a realization the timing screen could only offer paths of other messages.
  const untimed = on ? undefined : real.length ? 'Choose a realization in Frame layout to compare its timing.' : 'No realization yet, so there is no timing to compare.';

  const current = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (followed) current.current?.focus();
    followed = false;
  }, []);

  return (
    <div className="studio-tabs">
      <nav aria-label={`Views of ${calledWithSource(p, message)}`}>
        {TABS.map(({ screen, label }) => {
          if (screen === 'timing' && untimed && active !== 'timing') return <span key={screen} role="link" aria-disabled="true" aria-describedby="studio-why">{label}</span>;
          return (
            <Go
              key={screen} to={screen} param={screen === 'timing' ? target.signal : message.id} target={target}
              ref={screen === active ? current : undefined} aria-current={screen === active ? 'page' : undefined}
              onClick={(e) => {
                // Already here: following it would only drop what is open on this screen.
                if (screen === active) { e.preventDefault(); return; }
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                followed = true;
                onLeave?.(screen);
              }}
            >
              {label}
            </Go>
          );
        })}
      </nav>
      <p className="secondary">{message.name}{on && <> <span className="mono muted">{on.id}</span> on {on.bus}</>}</p>
      {untimed && active !== 'timing' && <p id="studio-why" className="muted">{untimed}</p>}
    </div>
  );
}
