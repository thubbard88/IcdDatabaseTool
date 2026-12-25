import { useRef } from 'react';
import { CONTENT, toContent } from '../lib/content';
import { Go, placeIn, type Route } from '../lib/router';
import { ABOUT, groupOf, GROUPS, partOf, shownAs, type ScreenGroup } from '../lib/screens';
import { useProject } from '../model/store';
import { Counts } from './Counts';
import { FindBox } from './FindBox';
import { Stopped } from './Stopped';
import './header.css';

/** The groups of screens, and under them the screens of the open one. Philosophy is in no group: there the last one stays open. */
export function Header({ route }: { route: Route }) {
  const { project } = useProject();
  const mine = groupOf(route);
  const last = useRef<ScreenGroup>(GROUPS[0]);
  const group = mine ?? last.current;
  last.current = group;
  const part = partOf(route);
  return (
    <header className="header">
      {/* Not followed as an address, which would be another screen. */}
      <a className="skip" href={`#${CONTENT}`} onClick={(e) => { e.preventDefault(); toContent(); }}>Skip to content</a>
      <div className="header-row">
        <div className="brand">ICD Workbench</div>
        <nav aria-label="Groups of screens">
          {GROUPS.map((g) => <Go key={g.id} to={placeIn(g).screen} target={placeIn(g).target} className={g === group ? 'open' : undefined} aria-current={g === mine ? 'true' : undefined}>{g.label}</Go>)}
        </nav>
        <Stopped what="The search" of={[project]}><FindBox /></Stopped>
        <Go to={ABOUT.id} className="header-about" title="How the screens fit together" aria-current={route.screen === ABOUT.id ? 'page' : undefined}>{ABOUT.label}</Go>
      </div>
      <div className="header-row">
        <nav aria-label="Screens">
          {group.screens.map((s) => <Go key={s.id} to={s.id} aria-current={s.id === shownAs(route.screen) && !part ? 'page' : undefined}>{s.label}</Go>)}
          {group.parts?.map((x) => <Go key={x.show} to={x.screen} target={{ show: x.show }} className={group.screens.length ? 'part' : undefined} aria-current={x === part ? 'page' : undefined}>{x.label}</Go>)}
        </nav>
        <Stopped what="The number of problems" of={[project]} instead={<Go to="checks">Checks</Go>}><Counts /></Stopped>
      </div>
    </header>
  );
}
