import { sourceNeedOf } from '../../../core/sourceNeeds';
import type { Carried } from '../../../core/signalPlaces';
import type { Signal } from '../../../core/model/types';
import { inText, lruName } from '../../lib/sourceNeeds';
import { Go } from '../../lib/router';
import { useProject } from '../../model/store';
import { NeedList, type Line } from './NeedList';

/**
 * The needs for this signal, a line for each receiver. `alone`: the page has no panel Sources for it, as its senders do not
 * share a description. `carried` is every message with the signal.
 */
export function SignalNeeds({ signal, carried, alone }: { signal: Signal; carried: Carried[]; alone?: boolean }) {
  const { project } = useProject();
  const needs = project.sourceNeeds?.filter((n) => n.signalId === signal.id) ?? [];
  const senders = new Set(carried.flatMap((c) => c.publishers));
  const receivers = [...new Set([...carried.flatMap((c) => c.subscribers), ...needs.map((n) => lruName(project, n.receiver))])];
  const open = !signal.retiredBy;
  const lines = receivers.map((name): Line => {
    const need = sourceNeedOf(project, signal.id, name) ?? needs.find((n) => n.receiver === name);
    return {
      key: need?.receiver ?? name, what: name, head: <strong><Go to="devices" param={name}>{name}</Go></strong>, signal: inText(signal.name), need,
      add: open ? { signalId: signal.id, receiver: name, what: name } : undefined,
    };
  });
  const free = receivers.filter((name) => !lines.find((l) => l.what === name)!.need);
  // One button where the signal has no need yet: with one, each line has its own. With one sender there is nothing to count, until somebody asks for more.
  const add = open && !needs.length && senders.size > 1 && free.length ? { signalId: signal.id, what: signal.name, choice: { field: 'receiver' as const, label: 'LRU that receives it', options: free.map((x) => ({ value: x, text: x })) } } : undefined;
  return <NeedList label={`Independent sources of ${signal.name}`} lines={lines} add={add} frame={alone} title={alone && <div className="panel-head"><h2>Sources</h2><span className="note">{senders.size} LRUs send it</span></div>} />;
}
