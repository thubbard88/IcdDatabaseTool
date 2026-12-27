import { useMemo } from 'react';
import { LEAVE, kindOfBus, leftOpen, mapField, mappingsOf, portText, TAKE_OFF, type ConnectionState, type Mapping } from '../../lib/replaceLru';
import { directionOf } from '../../../core/ports';
import { list, plural } from '../../../core/routing';
import { Check, Pick } from '../guided/fields';
import { Panel } from '../ui';
import type { StepProps } from './ReplaceLru';

const TONE: Record<ConnectionState, string> = { mapped: 'ok', 'taken off': 'muted', 'left open': 'warn', unresolved: 'warn', incompatible: 'error' };
const LABEL: Record<ConnectionState, string> = { mapped: 'Mapped', 'taken off': 'Taken off', 'left open': 'Left open', unresolved: 'Unresolved', incompatible: 'Incompatible' };
export const StateBadge = ({ state }: { state: ConnectionState }) => <span className={`badge ${TONE[state]}`}>{LABEL[state]}</span>;

export function ConnectionStep({ base, draft, edit, problems }: StepProps) {
  const mappings = useMemo(() => mappingsOf(base, draft), [base, draft]);
  const left = leftOpen(base, draft);
  const used = new Set(mappings.map((m) => m.chosen));
  const free = (mappings[0]?.options ?? []).filter((o) => !used.has(o.key));
  const count = (state: ConnectionState) => mappings.filter((m) => m.state === state).length;
  return (
    <div className="as-body">
      <Panel title="Connections" note={plural(mappings.length, 'connection')}>
        <p style={{ fontSize: 13 }}>A port is filled in only when it is the one port whose protocol, direction and rates fit. Names and the order of ports are never used for that.</p>
        <p className="as-counts as-gap" role="status">{(Object.keys(LABEL) as ConnectionState[]).filter(count).map((s) => <span key={s}>{count(s)} {LABEL[s].toLowerCase()}</span>)}</p>
        {mappings.map((m) => (
          <Row key={m.connection.key} base={base} mapping={m} problems={problems} onChoose={(to) => edit((d) => ({ ...d, map: { ...d.map, [m.connection.key]: to } }))} />
        ))}
        {!mappings.length && <p className="muted">Nothing is wired, so there is nothing to place.</p>}
        {mappings.length > 0 && <p className="as-hint as-gap">Stays free on the new hardware: {free.length ? list(free.map((o) => o.port.id)) : 'nothing'}.</p>}
        {left && (
          <div className="callout warn as-gap">
            <Check field="openOk" checked={draft.openOk === left} onChange={(on) => edit((d) => ({ ...d, openOk: on ? left : undefined }))} problems={problems}>
              The design is incomplete until {count('left open') === 1 ? 'the open connection is' : `the ${count('left open')} open connections are`} mended. Nothing is sent or received there, and Checks shows an error for each.
            </Check>
          </div>
        )}
      </Panel>
    </div>
  );
}

function Row({ base, mapping: m, problems, onChoose }: { base: StepProps['base']; mapping: Mapping; problems: StepProps['problems']; onChoose: (to: string) => void }) {
  const { connection: c, options } = m;
  const what = `${c.end.name} on ${c.bus}`;
  const fits = options.filter((o) => !o.why);
  const not = options.filter((o) => o.why);
  const mine = options.find((o) => o.key === m.chosen);
  return (
    <section className="as-route as-gap" aria-label={what}>
      <div className="as-route-head"><h3>{what}</h3><StateBadge state={m.state} /></div>
      <div className="as-form">
        <div>
          <span className="as-hint">Now</span>
          <p>{c.end.type ? portText(c.end.type) : directionOf(c.end) ? `${directionOf(c.end)}, other capabilities not defined` : 'Capabilities not defined'}</p>
          <p className="muted">{kindOfBus(base, c.bus)}. {c.sends.length ? `Sends ${list(c.sends)}. ` : ''}{c.receives.length ? `Receives ${list(c.receives)}.` : ''}{!c.sends.length && !c.receives.length && 'Carries nothing.'}</p>
        </div>
        <Pick field={mapField(c.key)} label={`New port for ${what}`} value={m.chosen} onChange={onChoose} problems={problems} hint={mine && !mine.why ? `${portText(mine.port)}.${m.only ? ' The only port that fits.' : ''}` : undefined}>
          <option value="">Not decided</option>
          {fits.map((o) => <option key={o.key} value={o.key}>{o.port.id}</option>)}
          {mine?.why && <option value={mine.key}>{mine.port.id} (not possible)</option>}
          {c.removable && <option value={TAKE_OFF}>Take it off {c.bus}</option>}
          <option value={LEAVE}>Leave it open, to be mended</option>
        </Pick>
      </div>
      {mine?.why && <p className="error">{mine.why}</p>}
      {mine && !mine.why && mine.open.length > 0 && <p className="warn">Not confirmed: {list(mine.open)} of {mine.port.id} {mine.open.length === 1 && mine.open[0] !== 'supported rates' ? 'is' : 'are'} not known.</p>}
      {!m.chosen && (fits.length > 1 ? <p className="warn">{fits.length} ports fit equally: {list(fits.map((o) => o.port.id))}. Only you can tell which one the wires go to.</p>
        : fits.length === 1 ? <p className="warn">{fits[0].port.id} can take it. Confirm it by choosing it{fits[0].open.length ? `: ${list(fits[0].open)} not known` : ''}.</p>
          : <p className="error">No port of the new hardware can take it.</p>)}
      {m.chosen === TAKE_OFF && (c.sends.length > 0 || c.receives.length > 0) && <p className="warn">What went over it stays in the routing, and has no way to go until it is wired again.</p>}
      {not.length > 0 && (
        <details open={!fits.length || undefined}>
          <summary>{plural(not.length, 'port')} ruled out</summary>
          <ul className="as-list">{not.map((o) => <li key={o.key}><strong>{o.port.id}</strong>: {o.why}</li>)}</ul>
        </details>
      )}
    </section>
  );
}
