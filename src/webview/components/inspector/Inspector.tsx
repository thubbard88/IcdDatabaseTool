import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type KeyboardEvent, type PointerEvent } from 'react';
import { clampWidth, MIN_WIDTH, setPanel, useNarrow, usePanel, useTight, useWidest } from '../../lib/panel';
import { select, type Route } from '../../lib/router';
import { keyOf, nameOf, selectedOn, selectSignal, type Selected } from '../../lib/selection';
import { useView } from '../../lib/useView';
import { useProject } from '../../model/store';
import { BusInspector } from './BusInspector';
import { DeviceInspector } from './DeviceInspector';
import { RouteProperties } from './RouteProperties';
import { drawerKey, focusRow, openPanel, placeKey } from './rows';
import { SignalInspector } from './SignalInspector';
import { Unfinished } from './unfinished';
import './inspector.css';

/** What a part of the panel is given. It asks useProject() for the rest, and leaves the selection to the address. */
export interface InspectorProps {
  id: string;
  path: Selected['path'];
}
const CONTENT: Record<Selected['kind'], ComponentType<InspectorProps>> = { signal: SignalInspector, device: DeviceInspector, bus: BusInspector, route: RouteProperties };

/**
 * The properties of what is selected, beside the page. It stands in the shell
 * and not in a screen, so an edit begun here outlives a visit to another one.
 */
export function Inspector({ route }: { route: Route }) {
  const { session, opening } = useProject();
  // Nothing begun in one project is offered in another.
  const [seen, setSeen] = useState({ opening, n: 0 });
  if (seen.opening !== opening) setSeen({ opening, n: seen.n + 1 });
  return <Side key={`${session}/${seen.n}`} route={route} />;
}

function Side({ route }: { route: Route }) {
  const { project } = useProject();
  const selected = useMemo(() => selectedOn(route, project), [route, project]);
  // On Routing the matrix needs the width, so there the panel lies over the page sooner, and is closed until asked for.
  const small = useNarrow();
  const narrow = useTight() && route.screen === 'routing' || small;
  const most = useWidest();
  const panel = usePanel();
  const [drawer, setDrawer] = useView(drawerKey(route.screen), false);
  const [place] = useView<string | undefined>(placeKey(route.screen), undefined);
  /** Records with an open editor, each with the editors that are. */
  const [held, setHeld] = useState<ReadonlyMap<string, { of: Selected; screen: Route['screen']; editors: ReadonlySet<string> }>>(new Map());
  const box = useRef<HTMLElement>(null);
  const reopen = useRef<HTMLButtonElement>(null);

  const key = selected && keyOf(selected);
  const others = [...held].filter(([k, h]) => k !== key && h.screen === route.screen);
  // An unfinished edit is worth the panel, also with nothing selected.
  const needed = !!selected || others.length > 0;
  const open = needed && (narrow ? drawer : !panel.collapsed);
  const width = clampWidth(panel.width);

  const tell = useCallback((of: Selected, screen: Route['screen'], editor: string, isOpen: boolean) => setHeld((was) => {
    const next = new Map(was);
    const editors = new Set(was.get(keyOf(of))?.editors);
    if (isOpen) editors.add(editor);
    else editors.delete(editor);
    if (editors.size) next.set(keyOf(of), { of, screen, editors });
    else next.delete(keyOf(of));
    return next;
  }), []);

  // The keyboard moves in when it was asked to, and not each time the panel shows another record.
  const entered = useRef(panel.entered);
  useEffect(() => {
    if (entered.current === panel.entered || !open) return;
    entered.current = panel.entered;
    box.current?.querySelector<HTMLElement>('.inspector-record:not([hidden]) h2')?.focus();
  }, [panel.entered, open]);

  const close = () => {
    if (narrow) setDrawer(false);
    else setPanel({ collapsed: true });
    // The panel, which has the keyboard, goes away. Without a row to go to, the way to open it again is there, once it is drawn.
    if (!selected || !focusRow(route.screen, selected.id, place)) setTimeout(() => reopen.current?.focus());
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // In an open editor, Escape is about that editor.
    if (e.key !== 'Escape' || e.defaultPrevented || !selected || held.has(key!)) return;
    if (narrow) close();
    else focusRow(route.screen, selected.id, place);
  };

  // Over a narrow page it would hide what the keyboard goes on to. An open editor is kept, out of sight.
  useEffect(() => {
    if (!narrow || !open) return;
    const onFocus = ({ target }: globalThis.FocusEvent) => {
      if (target instanceof Element && target.closest('.work-main') && target.getBoundingClientRect().right >= box.current!.getBoundingClientRect().left) setDrawer(false);
    };
    document.addEventListener('focusin', onFocus);
    return () => document.removeEventListener('focusin', onFocus);
  }, [narrow, open, setDrawer]);

  const drawn = [...held.values()].map((h) => h.of);
  if (selected && open && !held.has(key!)) drawn.push(selected);

  return (
    <div className="inspector-side" hidden={!needed}>
      {needed && !open && (
        <button ref={reopen} type="button" className="inspector-rail" aria-expanded={false} onClick={() => openPanel(route.screen)}><span>Properties</span></button>
      )}
      <aside
        ref={box} className={`inspector${narrow ? ' drawer' : ''}`} aria-label="Properties" hidden={!open} onKeyDown={onKeyDown}
        {...(narrow ? { role: 'dialog' } : {})} style={{ width: narrow ? undefined : width }}
      >
        {!narrow && <Divider width={width} most={most} onCollapse={close} />}
        <div className="inspector-head">
          <span>Properties</span>
          <button type="button" className="btn" aria-label={narrow ? 'Close properties' : 'Collapse properties'} title={narrow ? 'Close, and go back to the list' : 'Collapse'} onClick={close}>{narrow ? 'Close' : 'Collapse'}</button>
        </div>
        <div className="inspector-body" data-scroll="inspector">
          {others.map(([k, h]) => (
            <div key={k} className="callout warn">
              You have an unfinished edit of <strong>{nameOf(project, h.of)}</strong>.{' '}
              <button type="button" className="sig-link" onClick={() => (h.of.kind === 'signal' ? selectSignal({ signal: h.of.id, ...h.of.path }) : select({ [h.of.kind]: h.of.id }))}>Go on with it</button>
            </div>
          ))}
          {drawn.map((s) => <Held key={keyOf(s)} of={keyOf(s) === key ? selected! : s} screen={route.screen} shown={keyOf(s) === key} tell={tell} />)}
        </div>
      </aside>
    </div>
  );
}

/** One record. It stays, out of sight, for as long as something in it is being edited. */
function Held({ of, screen, shown, tell }: { of: Selected; screen: Route['screen']; shown: boolean; tell: (of: Selected, screen: Route['screen'], editor: string, open: boolean) => void }) {
  const now = useRef({ of, screen });
  // The screen it was begun on, which is where it is shown again.
  useEffect(() => { if (shown) now.current = { of, screen }; });
  const report = useCallback((editor: string, open: boolean) => tell(now.current.of, now.current.screen, editor, open), [tell]);
  const Content = CONTENT[of.kind];
  return (
    <div className="inspector-record" hidden={!shown}>
      <Unfinished value={report}><Content id={of.id} path={of.path} /></Unfinished>
    </div>
  );
}

const STEP = 24;
/** The edge between the page and the panel: dragged, or moved with the arrow keys. */
function Divider({ width, most, onCollapse }: { width: number; most: number; onCollapse: () => void }) {
  const from = useRef<{ x: number; width: number } | undefined>(undefined);
  const set = (w: number) => setPanel({ width: clampWidth(w) });
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') { e.preventDefault(); return onCollapse(); }
    const to = { ArrowLeft: width + STEP, ArrowRight: width - STEP, Home: MIN_WIDTH, End: most }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    set(to);
  };
  const drag = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => { from.current = { x: e.clientX, width }; e.currentTarget.setPointerCapture?.(e.pointerId); },
    onPointerMove: (e: PointerEvent) => { if (from.current) set(from.current.width + from.current.x - e.clientX); },
    onPointerUp: () => { from.current = undefined; },
    onPointerCancel: () => { from.current = undefined; },
  };
  return (
    <div
      className="inspector-divider" role="separator" aria-orientation="vertical" aria-label="Width of the properties" tabIndex={0}
      aria-valuenow={width} aria-valuemin={MIN_WIDTH} aria-valuemax={most} title="Drag, or press the arrow keys, to resize. Enter collapses." onKeyDown={onKeyDown} {...drag}
    />
  );
}
