import { accountOf, type Location } from '../storage/location';
import { keyOf, type Kind, type Ref } from './explorerFindings';

/** What the side bar remembers of one project: kept in the editor's workspace storage, never in the project's data. */
export interface Memory { pinned: Ref[]; recent: Ref[] }
export const EMPTY: Memory = { pinned: [], recent: [] };
export const RECENT = 10;

const KINDS: Kind[] = ['device', 'bus', 'message', 'signal', 'definition', 'interface'];
const isRef = (x: unknown): x is Ref => typeof x === 'object' && x !== null && KINDS.includes((x as Ref).kind) && typeof (x as Ref).id === 'string';

/** Whatever is stored, as far as it can be read. */
export function readMemory(value: unknown): Memory {
  const v = (value ?? {}) as Partial<Record<keyof Memory, unknown>>;
  const list = (x: unknown) => (Array.isArray(x) ? x.filter(isRef).map(({ kind, id }) => ({ kind, id })) : []);
  return { pinned: list(v.pinned), recent: list(v.recent).slice(0, RECENT) };
}

/** One key for each project, from where it is kept. A project in another place has its own, and those without a place share one. */
export function projectKey(what: string, at: Location | undefined): string {
  return `icdWorkbench.${what}:${!at ? '' : at.kind === 'folder' ? 'folder:' + at.path : 'postgres:' + accountOf(at) + ':' + at.project}`;
}
export const memoryKey = (at: Location): string => projectKey('explorer', at);

const same = (a: Ref, b: Ref) => keyOf(a) === keyOf(b);

export const pin = (m: Memory, r: Ref): Memory => (m.pinned.some((x) => same(x, r)) ? m : { ...m, pinned: [...m.pinned, r] });
export const unpin = (m: Memory, r: Ref): Memory => ({ ...m, pinned: m.pinned.filter((x) => !same(x, r)) });
/** Put first, once, and no more than the last few. */
export const touch = (m: Memory, r: Ref): Memory => ({ ...m, recent: [r, ...m.recent.filter((x) => !same(x, r))].slice(0, RECENT) });
export const clearRecent = (m: Memory): Memory => ({ ...m, recent: [] });
