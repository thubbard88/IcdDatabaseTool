import { useMemo, useRef } from 'react';
import { Go, SCREENS, type Route } from '../lib/router';
import { pendingItems } from '../lib/changes';
import { plural } from '../lib/routing';
import { useProject } from '../model/store';

export function Header({ route, search, onSearch }: { route: Route; search: string; onSearch: (text: string) => void }) {
  const { project, source } = useProject();
  // Say where the data is, so that what is only on screen is never mistaken for stored data.
  const origin = source.preview ? 'Sample data, not saved' : !source.folder ? 'No data folder, not saved' : source.stored ? source.folder : `Not stored yet. Save writes to ${source.folder}`;
  const box = useRef<HTMLInputElement>(null);
  const onMessages = route.screen === 'messages';
  const pending = useMemo(() => pendingItems(project).length, [project]);
  return (
    <header className="header">
      <div className="brand">ICD Workbench</div>
      <nav aria-label="Screens">
        {SCREENS.map((s) => (
          <Go key={s.id} to={s.id} aria-current={s.id === route.screen ? 'page' : undefined}>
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
