import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { currentRoute } from '../../lib/currentName';
import { Go, travel, useHistory, type Route } from '../../lib/router';
import { crumbsOf, placeText } from '../../lib/selection';
import { useProject } from '../../model/store';
import './inspector.css';

/** Back, Forward and where the open page is. In a VS Code editor nothing else goes back within the workbench. */
export function PlaceBar({ route }: { route: Route }) {
  const { project } = useProject();
  const { back, forward, routeAt } = useHistory();
  const crumbs = useMemo(() => crumbsOf(project, route), [project, route]);
  const box = useRef<HTMLDivElement>(null);
  useKeptHeights(box);
  const step = (to: number | undefined, name: string, arrow: string) => {
    const where = to === undefined ? undefined : placeText(project, currentRoute(project, routeAt(to)));
    return (
      // Not disabled, as a button that is takes the keyboard away from whoever pressed it.
      <button type="button" className="place-step" aria-label={name} aria-disabled={to === undefined} title={where ? `${name} to ${where}` : `Nothing to ${name.toLowerCase()} to`} onClick={() => { if (to !== undefined) travel(to); }}>
        <span aria-hidden="true">{arrow}</span>
      </button>
    );
  };
  return (
    <div ref={box} className="place-bar" role="group" aria-label="Place in the workbench">
      {step(back, 'Go back', '←')}
      {step(forward, 'Go forward', '→')}
      <ol>
        {crumbs.map((c, i) => (
          <li key={i} aria-current={i === crumbs.length - 1 ? 'location' : undefined}>{c.up ? <Go up to={c.up}>{c.label}</Go> : c.label}</li>
        ))}
      </ol>
    </div>
  );
}

/** Says how much the save bar and this one take at the top, for what stands below them and stays in sight. Both wrap in a narrow editor. */
function useKeptHeights(box: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const bar = box.current;
    const save = bar?.parentElement?.querySelector<HTMLElement>('.savebar');
    if (!bar || !save) return;
    const tell = () => {
      const root = document.documentElement.style;
      root.setProperty('--savebar', `${save.offsetHeight}px`);
      root.setProperty('--bars', `${save.offsetHeight + bar.offsetHeight}px`);
    };
    tell();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(tell);
    watch.observe(save);
    watch.observe(bar);
    return () => watch.disconnect();
  }, [box]);
}
