import type { BlockPort, Design, PortBinding, Project, SoftwareBlock } from '../model/types';
import { list } from '../routing';
import { blocksOf } from './find';

/**
 * What the ports of a root block have to do with the ICD: the LRUs that run it, and the signal, message or discrete that a
 * port is. Whoever deletes one of these says before which of them go, and takes them out. A signal that is replaced hands
 * them to the new one.
 */

type WithBlocks = Pick<Design, 'blocks'>;

/** A port without a binding and without a line: a mark for two rates would say nothing. */
export function unbound(port: BlockPort): BlockPort {
  if (port.direction !== 'in' || port.from !== undefined || !port.rateChange) return port;
  const { rateChange: _gone, ...rest } = port;
  return rest;
}

const leads = (x: PortBinding, ids: ReadonlySet<string>) => [x.lru, x.signal, x.message, x.discrete].some((id) => id !== undefined && ids.has(id));
const namesOne = (b: SoftwareBlock, ids: ReadonlySet<string>) => !!b.lrus?.some((id) => ids.has(id)) || b.ports.some((x) => x.icd?.some((y) => leads(y, ids)));

/** The very same object where no block has to do with any of them. */
function changed<T extends WithBlocks>(p: T, ids: ReadonlySet<string>, change: (b: SoftwareBlock) => SoftwareBlock): T {
  return p.blocks?.some((b) => namesOne(b, ids)) ? { ...p, blocks: p.blocks.map((b) => (namesOne(b, ids) ? change(b) : b)) } : p;
}

/** Without the links to signals, messages, discretes and LRUs that are gone, by their permanent IDs. Lines and ports stay. */
export const withoutLinksTo = <T extends WithBlocks>(p: T, gone: ReadonlySet<string>): T => changed(p, gone, (b) => {
  const { lrus, ...rest } = b;
  const left = lrus?.filter((id) => !gone.has(id));
  const ports = b.ports.map((port) => {
    if (!port.icd?.some((x) => leads(x, gone))) return port;
    const { icd, ...own } = port;
    const kept = icd.filter((x) => !leads(x, gone));
    return kept.length ? { ...own, icd: kept } : unbound(own);
  });
  return { ...rest, ...(left?.length ? { lrus: left } : {}), ports };
});

/** With each signal or LRU that another one took the place of as that one. */
export const linksWithSuccessors = <T extends WithBlocks>(p: T, to: ReadonlyMap<string, string>): T => changed(p, new Set(to.keys()), (b) => {
  const now = (id: string) => to.get(id) ?? id;
  return {
    ...b, ...(b.lrus ? { lrus: [...new Set(b.lrus.map(now))].sort() } : {}),
    ports: b.ports.map((port) => (port.icd ? { ...port, icd: port.icd.map((x) => ({ ...x, ...(x.lru === undefined ? {} : { lru: now(x.lru) }), ...(x.signal === undefined ? {} : { signal: now(x.signal) }) })) } : port)),
  };
});

/** What has to do with one of them, for the sentence before it is deleted: the blocks that run on it, and the ports that are linked to it. */
export function linksTo(p: WithBlocks, ids: ReadonlySet<string>): { runs: string[]; ports: string[] } {
  const all = blocksOf(p);
  return { runs: all.filter((b) => b.lrus?.some((id) => ids.has(id))).map((b) => b.name), ports: all.flatMap((b) => b.ports.filter((x) => x.icd?.some((y) => leads(y, ids))).map((x) => `${b.name}.${x.name}`)) };
}

/** "The software ports exec.pitch and exec.alarm lose their link to it." Undefined where there is none. */
export function linksLost(p: WithBlocks, ids: Iterable<string>, to = 'it'): string | undefined {
  const { ports } = linksTo(p, new Set(ids));
  return ports.length ? `The software ${ports.length === 1 ? 'port' : 'ports'} ${list(ports)} ${ports.length === 1 ? 'loses its link' : 'lose their links'} to ${to}.` : undefined;
}

/** The signals, messages, discretes and LRUs that a block can be linked to, by permanent ID. */
const targetsIn = (p: Pick<Project, 'signals' | 'messages' | 'devices' | 'discreteLinks'>): Set<string> =>
  new Set([...p.signals, ...p.messages, ...p.devices.map((d) => ({ id: d.uid ?? d.id })), ...p.discreteLinks.flatMap((l) => l.discretes)].map((x) => x.id));

/** `after`, without the links to what `before` had and it no longer has. */
export function withoutLostLinks(before: Project, after: Project): Project {
  if (!after.blocks?.some((b) => b.lrus || b.ports.some((x) => x.icd))) return after;
  const left = targetsIn(after);
  return withoutLinksTo(after, new Set([...targetsIn(before)].filter((id) => !left.has(id))));
}
