import type { Part, Scope } from '../../lib/lanes';
import { isLarge } from '../../lib/lanes';
import { groupOf, NO_SCOPE, NO_SUBSYSTEM } from '../../../core/overview';
import { navigate } from '../../lib/router';
import { devicesOn, list, plural } from '../../../core/routing';
import { shade } from '../../lib/shade';
import type { Bus, Project } from '../../../core/model/types';

/** "Only Ethernet." or what else is left of these buses, in one line. */
export function filterText(buses: Bus[], hidden: ReadonlySet<string>): string {
  const on = buses.filter((b) => !hidden.has(b.name));
  if (on.length === buses.length) return '';
  if (!on.length) return 'All buses are hidden.';
  const off = buses.filter((b) => hidden.has(b.name)).map((b) => b.name);
  if (off.length <= 4 && off.length < on.length) return `Without ${list(off)}.`;
  const kinds = [...new Set(on.map((b) => b.protocol))];
  if (kinds.every((k) => buses.every((b) => b.protocol !== k || !hidden.has(b.name)))) return `Only ${list(kinds)}.`;
  return on.length <= 4 ? `Only ${list(on.map((b) => b.name))}.` : `${off.length} buses are hidden.`;
}

/** Which part of the aircraft is drawn, and which of its buses. */
export function ScopeBar({ project, colourOf, scope, part, buses, hidden, onHidden, open, onOpen, flows }: {
  project: Project;
  /** As in the drawing. */
  colourOf: (bus: Bus) => string;
  scope: Scope;
  part: Part;
  /** Those that the part has, shown or not. */
  buses: Bus[];
  hidden: ReadonlySet<string>;
  onHidden: (next: ReadonlySet<string>) => void;
  open: boolean;
  onOpen: (next: boolean) => void;
  /** For the messages that nothing delivers yet. */
  flows: { shown: boolean; locked: boolean; count: number; onShown: (next: boolean) => void };
}) {
  const scoped = scope.near !== undefined || scope.subsystem !== undefined;
  const toggle = (names: string[], show: boolean) => {
    const next = new Set(hidden);
    for (const name of names) show ? next.delete(name) : next.add(name);
    onHidden(next);
  };
  const text = [`${part.buses.size} of ${plural(project.buses.length, 'bus', 'buses')} shown, ${plural(part.devices.size, 'LRU')}`, filterText(buses, hidden)].filter(Boolean).join('. ');
  const used = new Set(project.devices.map((d) => groupOf(project, d)));
  const near = project.devices.find((d) => d.id === scope.near);
  return (
    <section className="panel" aria-label="Shown in the drawing">
      <div className="topo-filter">
        {(open || scoped || isLarge(project)) && <>
          {project.subsystems.some((s) => used.has(s.id)) && (
            <label className="topo-choice">Subsystem
              <select value={scope.subsystem === NO_SUBSYSTEM ? NO_SCOPE : scope.subsystem ?? ''} onChange={(e) => navigate('topology', undefined, e.target.value ? { subsystem: e.target.value } : { show: 'drawing' })}>
                <option value="">All</option>
                {project.subsystems.filter((s) => used.has(s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                {used.has(NO_SUBSYSTEM) && <option value={NO_SCOPE}>No subsystem</option>}
              </select>
            </label>
          )}
          <label className="topo-choice">One LRU and its neighbours
            <select value={near ? near.uid ?? near.id : ''} onChange={(e) => navigate('topology', undefined, e.target.value ? { near: e.target.value, device: e.target.value } : { show: 'drawing' })}>
              <option value="">None</option>
              {project.devices.map((d) => <option key={d.uid ?? d.id} value={d.uid ?? d.id}>{d.id}</option>)}
            </select>
          </label>
        </>}
        <span role="status">{text}</span>
        <button type="button" className="btn" aria-expanded={open} onClick={() => onOpen(!open)}>{open ? 'Hide filter' : 'Change'}</button>
        {!open && hidden.size > 0 && <button type="button" className="btn" onClick={() => onHidden(new Set())}>Show all</button>}
      </div>
      {open && <>
        <div className="row" style={{ margin: '14px 0 12px' }}>
          <h2 style={{ marginRight: 8 }}>Buses shown</h2>
          <button type="button" className="btn" onClick={() => onHidden(new Set())} disabled={hidden.size === 0}>Show all</button>
          <button type="button" className="btn" onClick={() => onHidden(new Set(buses.map((b) => b.name)))} disabled={part.buses.size === 0}>Hide all</button>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px 32px' }}>
          {[...new Set(buses.map((x) => x.protocol))].map((protocol) => {
            const own = buses.filter((x) => x.protocol === protocol);
            const on = own.filter((x) => !hidden.has(x.name)).length;
            return (
              <fieldset key={protocol} style={{ border: 0, margin: 0, padding: 0, minWidth: 180 }}>
                <legend style={{ padding: 0, marginBottom: 6 }}>
                  <label className="topo-check" style={{ fontWeight: 600 }}>
                    <input
                      type="checkbox" checked={on === own.length}
                      ref={(el) => { if (el) el.indeterminate = on > 0 && on < own.length; }}
                      onChange={(e) => toggle(own.map((x) => x.name), e.target.checked)}
                    />
                    All {protocol}
                  </label>
                </legend>
                {own.map((bus) => (
                  <label key={bus.name} className="topo-check" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0 4px 20px', fontSize: 13 }}>
                    <input type="checkbox" checked={!hidden.has(bus.name)} onChange={(e) => toggle([bus.name], e.target.checked)} />
                    <span className="dot" style={{ background: shade(colourOf(bus)) }} aria-hidden="true" />
                    <span>{bus.name}</span>
                    <span className="muted">{plural(devicesOn(project, bus.name).length, 'LRU')}{bus.draft ? ', provisional' : ''}</span>
                  </label>
                ))}
              </fieldset>
            );
          })}
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, fontSize: 13 }}>
          <input type="checkbox" checked={flows.shown} disabled={flows.locked} onChange={(e) => flows.onShown(e.target.checked)} />
          Show messages that no wiring delivers yet ({plural(flows.count, 'route')})
        </label>
      </>}
    </section>
  );
}
