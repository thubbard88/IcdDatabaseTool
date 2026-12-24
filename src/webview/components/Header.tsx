import { useRef } from 'react';
import { Go, NAV, navTarget, type Route } from '../lib/router';
import { plural } from '../lib/routing';
import { pendingOf } from '../lib/shared';
import { useProject } from '../model/store';

export function Header({ route, search, onSearch }: { route: Route; search: string; onSearch: (text: string) => void }) {
  const { project, source } = useProject();
  // Say where the data is, so that what is only on screen is never mistaken for stored data.
  const origin = source.preview ? 'Sample data, not saved' : !source.folder ? 'No data folder, not saved' : source.stored ? source.folder : `Not stored yet. Save writes to ${source.folder}`;
  const box = useRef<HTMLInputElement>(null);
  const onMessages = route.screen === 'messages';
  // Only counted where it is shown, as it is worked out again after every edit.
  const pending = onMessages ? pendingOf(project).length : 0;
  return (
    <header className="header">
      <div className="brand">ICD Workbench</div>
      <nav aria-label="Screens">
        {NAV.map((s) => (
          <Go key={s.id} to={navTarget(s)} aria-current={s.id === route.screen || s.also?.includes(route.screen) ? 'page' : undefined}>
            {s.label}
          </Go>
        ))}
      </nav>
      {onMessages ? (
        <div className="search">
          <label>
            <span className="sr-only">Search messages</span>
            <input ref={box} type="search" value={search} placeholder="Message, ID, bus, LRU or signal" onChange={(e) => onSearch(e.target.value)} />
          </label>
          {search !== '' && (
            // The button goes once the box is empty, so the keyboard moves back to the box.
            <button type="button" className="btn" onClick={() => { onSearch(''); box.current?.focus(); }}>Clear search</button>
          )}
        </div>
      ) : (
        <div className="spacer" />
      )}
      <div className="mono muted" style={{ textAlign: 'right' }}>
        <div>{project.baselineLabel}</div>
        <div title={source.folder}>{origin}</div>
      </div>
      {onMessages && pending > 0 && (
        <Go to="changes" className="btn primary">
          Review {plural(pending, 'change')}
        </Go>
      )}
    </header>
  );
}
