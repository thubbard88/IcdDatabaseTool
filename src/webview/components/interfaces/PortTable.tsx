import { parseRates, ratesText, typeProblems } from '../../lib/interfaces';
import { isKnownProtocol, protocolNames } from '../../lib/protocols';
import type { DeviceType, PortType } from '../../model/types';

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

/** Leaves out what is blank, so that not defined is stored as absent. */
function clean<T extends object>(x: T): T {
  return Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined && v !== '')) as T;
}

/** The type as typed, and why it cannot be saved as it stands. */
export function readType(head: DeviceType, rows: Row[]): { type: DeviceType; problems: string[] } {
  const problems: string[] = [];
  const ports = rows.map(({ port, rates, capacity }) => {
    const parsed = parseRates(rates);
    if (!parsed) problems.push(`${port.id || 'A port'}: rates not understood. Write them like 125, 250, 500 kbit/s or High, low.`);
    const most = capacity.trim() ? Number(capacity) : undefined;
    if (most !== undefined && !(Number.isInteger(most) && most > 0)) problems.push(`${port.id || 'A port'}: most messages must be a whole number above zero.`);
    const { rates: _r, capacity: _c, ...rest } = port;
    // The ID stays even when blank: that is a problem to report, not a value to leave out.
    return { ...clean<PortType>({ ...rest, ...(parsed?.length ? { rates: parsed } : {}), ...(most !== undefined ? { capacity: most } : {}) }), id: port.id.trim() };
  });
  const type = { ...clean({ ...head, name: head.name.trim() }), name: head.name.trim(), ports };
  return { type, problems: [...typeProblems(type), ...problems] };
}

/** The table itself. Whoever holds the rows decides what becomes of them. */
export function PortTable({ rows, onRows }: { rows: Row[]; onRows: (rows: Row[]) => void }) {
  const setRow = (key: number, change: (r: Row) => Row) => onRows(rows.map((r) => (r.key === key ? change(r) : r)));
  const setPort = (key: number, part: Partial<PortType>) => setRow(key, (r) => ({ ...r, port: { ...r.port, ...part } }));
  return (
    <>
      <div className="scroll-x" style={{ marginTop: 12 }}>
        <table className="t" aria-label="Ports of the type" style={{ minWidth: 1240 }}>
          <thead><tr>
            <th scope="col">Port ID</th><th scope="col">Protocol</th><th scope="col">Variant</th><th scope="col">Direction</th><th scope="col">Supported rates</th>
            <th scope="col">Electrical</th><th scope="col">Connector pins</th><th scope="col">Most messages</th><th scope="col">Shared resource</th><th scope="col">Remove</th>
          </tr></thead>
          <tbody>
            {rows.map((r, i) => {
              const name = r.port.id || `port ${i + 1}`;
              const text = (label: string, key: 'variant' | 'electrical' | 'connectorPins' | 'resource') => (
                <td><input style={{ width: '100%' }} aria-label={`${label} of ${name}`} value={r.port[key] ?? ''} onChange={(e) => setPort(r.key, { [key]: e.target.value })} /></td>
              );
              return (
                <tr key={r.key}>
                  <td>{r.stored ? <span className="mono">{r.port.id}</span> : <input style={{ width: 110 }} aria-label={`ID of port ${i + 1}`} value={r.port.id} onChange={(e) => setPort(r.key, { id: e.target.value })} />}</td>
                  <td><select aria-label={`Protocol of ${name}`} value={r.port.protocol} onChange={(e) => setPort(r.key, { protocol: e.target.value })}>{protocolNames().map((x) => <option key={x}>{x}</option>)}{!isKnownProtocol(r.port.protocol) && <option value={r.port.protocol}>{r.port.protocol} (unknown type)</option>}</select></td>
                  {text('Variant', 'variant')}
                  <td>
                    <select aria-label={`Direction of ${name}`} value={r.port.direction ?? ''} onChange={(e) => setPort(r.key, { direction: (e.target.value || undefined) as PortType['direction'] })}>
                      <option value="">Not defined</option>{DIRECTIONS.map((x) => <option key={x}>{x}</option>)}
                    </select>
                  </td>
                  <td><input style={{ width: 200 }} aria-label={`Supported rates of ${name}`} placeholder="Not defined" value={r.rates} onChange={(e) => setRow(r.key, (x) => ({ ...x, rates: e.target.value }))} /></td>
                  {text('Electrical', 'electrical')}
                  {text('Connector pins', 'connectorPins')}
                  <td><input style={{ width: 80 }} inputMode="numeric" aria-label={`Most messages of ${name}`} placeholder="No limit" value={r.capacity} onChange={(e) => setRow(r.key, (x) => ({ ...x, capacity: e.target.value }))} /></td>
                  {text('Shared resource', 'resource')}
                  <td><button type="button" className="btn" aria-label={`Remove ${name} from the type`} onClick={() => { onRows(rows.filter((x) => x !== r)); }}>Remove</button></td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={10} className="muted">No ports yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ marginTop: 8 }}>Leave blank what is not known. It is then shown as not defined, never as impossible. Ports naming the same shared resource cannot be used together.</p>
    </>
  );
}
