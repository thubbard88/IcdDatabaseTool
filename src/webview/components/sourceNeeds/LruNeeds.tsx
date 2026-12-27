import { deviceOf } from '../../../core/lookup';
import { inText, signalsReceived } from '../../lib/sourceNeeds';
import { Go } from '../../lib/router';
import { useProject } from '../../model/store';
import { NeedList, type Line } from './NeedList';

/** The needs of one LRU, a line for each signal that has one. `lru` is its name. */
export function LruNeeds({ lru }: { lru: string }) {
  const { project } = useProject();
  const uid = deviceOf(project, lru)?.uid;
  const needs = project.sourceNeeds?.filter((n) => n.receiver === uid) ?? [];
  const lines = needs.map((need): Line => {
    const name = project.signals.find((s) => s.id === need.signalId)?.name ?? need.signalId;
    return { key: need.signalId, what: inText(name), head: <strong><Go to="signals" param={need.signalId}>{name}</Go></strong>, signal: inText(name), need };
  });
  const free = signalsReceived(project, lru).filter((s) => !s.retiredBy && !needs.some((n) => n.signalId === s.id));
  const add = free.length ? { receiver: lru, what: lru, choice: { field: 'signalId' as const, label: 'Signal that it receives', options: free.map((s) => ({ value: s.id, text: `${s.name} (${s.id})` })) } } : undefined;
  return <NeedList label={`Independent sources for ${lru}`} lines={lines} add={add} frame title={<div className="panel-head"><h2>Independent sources</h2></div>} />;
}
