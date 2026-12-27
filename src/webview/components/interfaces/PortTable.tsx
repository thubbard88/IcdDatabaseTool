import { useId } from 'react';
import { usualFor, type PortNeed } from '../../../core/hardware';
import { parseRates, ratesProblem, ratesText, typeProblems } from '../../../core/interfaces';
import { isKnownProtocol, protocolNames } from '../../../core/protocols';
import type { DeviceType, PortType } from '../../../core/model/types';

/** The port inventory of an LRU type, as an editable table. */

const DIRECTIONS = ['Transmit', 'Receive', 'Bidirectional'] as const;

/** A port as typed: rates and capacity are text until they can be read. */
export interface Row {
  key: number;
  /** The ID of a port that is already stored cannot change: installations refer to it. */
  stored: boolean;
  port: PortType;
  rates: string;
  capacity: string;
}
let nextKey = 0;
export const rowOf = (port: PortType, stored: boolean): Row => ({ key: ++nextKey, stored, port, rates: ratesText(port.rates), capacity: port.capacity === undefined ? '' : String(port.capacity) });

/** The box for the ID of the port that was just added, once it is drawn. */
export const focusNewPort = (within: HTMLElement | null) => setTimeout(() => within?.querySelector<HTMLElement>('.port-table tbody tr:last-child input')?.focus());

/** Leaves out what is blank, so that not defined is stored as absent. */
function clean<T extends object>(x: T): T {
  return Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined && v !== '')) as T;
}

/** The type as typed, and why it cannot be saved as it stands. */
export function readType(head: DeviceType, rows: Row[]): { type: DeviceType; problems: string[] } {
  const problems: string[] = [];
  const ports = rows.map(({ port, rates, capacity, stored }) => {
    // Nothing chooses it for a person (review point 14). A stored port keeps what it has.
    if (!stored && !port.protocol) problems.push(`Choose the protocol of ${port.id.trim() ? `port ${port.id.trim()}` : 'the new port'}.`);
    const parsed = parseRates(rates);
    if (!parsed) problems.push(`${port.id || 'A port'}: ${ratesProblem(rates)}`);
    const most = capacity.trim() ? Number(capacity) : undefined;
    if (most !== undefined && !(Number.isInteger(most) && most > 0)) problems.push(`${port.id || 'A port'}: most messages must be a whole number above zero.`);
    const { rates: _r, capacity: _c, ...rest } = port;
    // The ID stays even when blank: that is a problem to report, not a value to leave out.
    return { ...clean<PortType>({ ...rest, ...(parsed?.length ? { rates: parsed } : {}), ...(most !== undefined ? { capacity: most } : {}) }), id: port.id.trim() };
  });
  const type = { ...clean({ ...head, name: head.name.trim() }), name: head.name.trim(), ports };
  return { type, problems: [...typeProblems(type), ...problems] };
}

const COLUMNS = ['Port ID', 'Protocol', 'Direction', 'Supported rates, bit/s', 'Variant', 'Electrical', 'Connector pins', 'Most messages', 'Shared resource', 'Remove'];
const example = (usual: string[]) => (usual[0] ? `e.g. ${usual[0]}` : 'Not defined');

/** The table itself. Whoever holds the rows decides what becomes of them. */
export function PortTable({ rows, onRows, needs }: { rows: Row[]; onRows: (rows: Row[]) => void; /** What a route still needs, by the place of the port. Without it, the table is not about a route. */ needs?: { index: number; needs: PortNeed[] }[] }) {
  const uid = useId();
  const setRow = (key: number, change: (r: Row) => Row) => onRows(rows.map((r) => (r.key === key ? change(r) : r)));
  const setPort = (key: number, part: Partial<PortType>) => setRow(key, (r) => ({ ...r, port: { ...r.port, ...part } }));
  return (
    <>
      <div className="port-table">
        <table className="t" aria-label="Ports of the type">
          <thead><tr>{COLUMNS.map((x) => <th key={x} scope="col">{x}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, i) => {
              const name = r.port.id || `port ${i + 1}`;
              const open = needs?.find((x) => x.index === i)?.needs ?? [];
              const usual = usualFor(r.port.protocol);
              const at = `${uid}${r.key}`;
              const need = (key: PortNeed) => (open.includes(key) ? { 'aria-describedby': `${at}${key}` } : {});
              const needed = (key: PortNeed) => open.includes(key) && <div id={`${at}${key}`} className="warn port-need">Needed for this route</div>;
              const choices = (key: PortNeed, of: string[]) => of.length > 0 && <datalist id={`${at}${key}-usual`}>{of.map((x) => <option key={x} value={x} />)}</datalist>;
              const text = (label: string, key: 'electrical' | 'connectorPins' | 'resource') => (
                <td data-label={label}><input style={{ width: '100%' }} aria-label={`${label} of ${name}`} value={r.port[key] ?? ''} onChange={(e) => setPort(r.key, { [key]: e.target.value })} /></td>
              );
              return (
                <tr key={r.key}>
                  <td data-label="Port ID">{r.stored ? <span className="mono">{r.port.id}</span> : <input style={{ width: 110 }} aria-label={`ID of port ${i + 1}`} value={r.port.id} onChange={(e) => setPort(r.key, { id: e.target.value })} />}</td>
                  <td data-label="Protocol"><select aria-label={`Protocol of ${name}`} value={r.port.protocol} onChange={(e) => setPort(r.key, { protocol: e.target.value })}>{!r.port.protocol && <option value="">Choose</option>}{protocolNames().map((x) => <option key={x}>{x}</option>)}{!!r.port.protocol && !isKnownProtocol(r.port.protocol) && <option value={r.port.protocol}>{r.port.protocol} (unknown type)</option>}</select></td>
                  <td data-label="Direction">
                    <select aria-label={`Direction of ${name}`} {...need('direction')} value={r.port.direction ?? ''} onChange={(e) => setPort(r.key, { direction: (e.target.value || undefined) as PortType['direction'] })}>
                      <option value="">Not defined</option>{DIRECTIONS.map((x) => <option key={x}>{x}</option>)}
                    </select>
                    {needed('direction')}
                  </td>
                  <td data-label="Supported rates, bit/s">
                    <input style={{ width: 170 }} aria-label={`Supported rates of ${name}`} {...need('rates')} list={usual.rates.length ? `${at}rates-usual` : undefined} placeholder={example(usual.rates)} value={r.rates} onChange={(e) => setRow(r.key, (x) => ({ ...x, rates: e.target.value }))} />
                    {choices('rates', usual.rates)}{needed('rates')}
                    {ratesProblem(r.rates) && <div className="warn port-need" role="alert">{ratesProblem(r.rates)}</div>}
                  </td>
                  <td data-label="Variant">
                    <input style={{ width: 225 }} aria-label={`Variant of ${name}`} {...need('variant')} list={usual.variants.length ? `${at}variant-usual` : undefined} placeholder={example(usual.variants)} value={r.port.variant ?? ''} onChange={(e) => setPort(r.key, { variant: e.target.value })} />
                    {choices('variant', usual.variants)}{needed('variant')}
                  </td>
                  {text('Electrical', 'electrical')}
                  {text('Connector pins', 'connectorPins')}
                  <td data-label="Most messages"><input style={{ width: 80 }} inputMode="numeric" aria-label={`Most messages of ${name}`} placeholder="No limit" value={r.capacity} onChange={(e) => setRow(r.key, (x) => ({ ...x, capacity: e.target.value }))} /></td>
                  {text('Shared resource', 'resource')}
                  <td><button type="button" className="btn" aria-label={`Remove ${name} from the type`} onClick={() => { onRows(rows.filter((x) => x !== r)); }}>Remove</button></td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={COLUMNS.length} className="muted">No ports yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ marginTop: 8 }}>{needs ? 'Leave blank what the route does not need and nobody knows. It' : 'Leave blank what is not known. It'} is then shown as not defined, never as impossible. Ports naming the same shared resource cannot be used together.</p>
    </>
  );
}
