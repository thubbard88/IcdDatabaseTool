import { useRef } from 'react';
import { Go, NAV, navTarget, type Route } from '../lib/router';
import { plural } from '../lib/routing';
import { pendingOf } from '../lib/shared';
import { useProject } from '../model/store';
import { Stopped } from './Stopped';

export function Header({ route, search, onSearch }: { route: Route; search: string; onSearch: (text: string) => void }) {
  const { project } = useProject();
  const box = useRef<HTMLInputElement>(null);
  const onMessages = route.screen === 'messages';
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
      {onMessages && <Stopped what="The number of changes" of={[project]} instead={<Go to="changes" className="btn primary">Review changes</Go>}><ToReview /></Stopped>}
    </header>
  );
}

/** Only counted where it is shown, as it is worked out again after every edit. */
function ToReview() {
  const pending = pendingOf(useProject().project).length;
  return pending > 0 && <Go to="changes" className="btn primary">Review {plural(pending, 'change')}</Go>;
}
