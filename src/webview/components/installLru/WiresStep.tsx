import { busField, busProtocolFor, lruField, nameOf, renameNewBus, ruledOut, stagedEdits, wiringOf, withNewBus } from '../../lib/installLru';
import { defaultsOf, valueOf } from '../../../core/protocols';
import { list, plural } from '../../../core/routing';
import { Pick, Text } from '../guided/fields';
import { Panel } from '../ui';
import type { StepProps } from './InstallLru';

/** The entry of a port's list that makes a bus. No bus has this ID. */
const NEW = '+';

const rateOf = (e: { protocol: string; settings: Record<string, string> }) => e.settings[valueOf(defaultsOf(e.protocol))?.rateLabel ?? ''];

export function WiresStep({ at, draft, edit, editLru, problems }: StepProps) {
  const made = stagedEdits(draft).flatMap((e) => (e.kind === 'bus' ? [e] : []));
  const isNew = (id: string) => made.some((e) => e.uid === id);
  return (
    <div className="as-body">
      <div className="as-main">
        {draft.lrus.map((l, i) => {
          const ports = wiringOf(at, draft, l);
          const out = ruledOut(at, ports);
          return (
            <Panel key={l.id} title={nameOf(l, i)} note={`${ports.filter((x) => l.wires[x.port.id]).length} of ${plural(ports.length, 'port')} wired`}>
              {!ports.length && <p className="muted">This hardware has no port for a bus.</p>}
              <div className="as-form">
                {ports.map(({ port, sends, reads, buses }) => {
                  const chosen = l.wires[port.id] ?? '';
                  const uses = [sends.length && `Sends ${list(sends)}`, reads.length && `Reads ${list(reads)}`].filter(Boolean).join('. ');
                  return (
                    <Pick
                      key={port.id} field={lruField(l, `wire-${port.id}`)} label={`${port.id}, ${port.protocol}`} value={chosen} problems={problems} hint={uses || 'Not used by the description'}
                      onChange={(bus) => {
                        if (bus === NEW) return edit((d) => withNewBus(at, d, l.id, port));
                        editLru(l.id, (x) => { const { [port.id]: _was, ...wires } = x.wires; return { ...x, wires: bus ? { ...wires, [port.id]: bus } : wires }; });
                      }}
                    >
                      <option value="">Leave it free</option>
                      {buses.filter((b) => !b.why || b.bus.id === chosen).map((b) => <option key={b.bus.id} value={b.bus.id}>{b.bus.name}{isNew(b.bus.id) ? ' (new)' : ''}{b.why ? ' (not possible)' : ''}</option>)}
                      {/* A new bus is not there while its name is wrong, and the port keeps it. */}
                      {isNew(chosen) && !buses.some((b) => b.bus.id === chosen) && <option value={chosen}>{made.find((e) => e.uid === chosen)!.name || 'New bus'} (new)</option>}
                      {busProtocolFor(port) && <option value={NEW}>New bus for this port</option>}
                    </Pick>
                  );
                })}
              </div>
              {out.length > 0 && (
                <details className="as-gap">
                  <summary>Buses ruled out</summary>
                  <ul className="as-list">{out.map((x) => <li key={`${x.ports.join()} ${x.why}`}>For {list(x.ports)}: <strong>{list(x.buses)}</strong>. {x.why[0].toUpperCase() + x.why.slice(1)}{x.why.endsWith('.') ? '' : '.'}</li>)}</ul>
                </details>
              )}
            </Panel>
          );
        })}
        {made.length > 0 && (
          <Panel title="New buses" note="The other settings are the usual ones of the protocol">
            <div className="as-form">
              {made.map((e) => <Text key={e.uid} field={busField(e.uid!)} label={`Name of the new ${e.protocol} bus`} value={e.name} problems={problems} hint={rateOf(e)} onChange={(name) => edit((d) => renameNewBus(d, e.uid!, name))} />)}
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}
