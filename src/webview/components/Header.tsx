import { Go, SCREENS, type Route } from '../lib/router';
import { plural } from '../lib/routing';
import { useProject } from '../model/store';

export function Header({ route }: { route: Route }) {
  const { project } = useProject();
  const onMessages = route.screen === 'messages';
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
            <span className="sr-only">Search</span>
            <input type="search" placeholder="Search by name or ID, e.g. ICD-MSG-0142" />
          </label>
        </div>
      ) : (
        <div className="spacer" />
      )}
      <div className="mono muted">{project.baselineLabel}</div>
      {onMessages && project.changes.length > 0 && (
        <Go to="changes" className="btn primary">
          Review {plural(project.changes.length, 'change')}
        </Go>
      )}
    </header>
  );
}
