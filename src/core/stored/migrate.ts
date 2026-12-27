import { migrateCanFd } from '../protocols/migrateCanFd';
import type { Frame, Layout, Project } from '../model/types';
import { coded } from './names';
import { convertOld } from './oldNames';
import { inOrder } from './order';
import { DESIGN_KEYS } from './validate';

/** Brings a project written by an earlier version up to the current model. Input has already passed the shape checks. */

type OldLayout = Layout & { frame?: string };
type OldFrame = Omit<Frame, 'id'> & { id?: string };
interface OldRealization {
  id: string;
  frames: OldFrame[];
  layout?: OldLayout;
  code?: { id: string; bytes: number; name?: string; icdId?: string };
}

/** "[FRAME ID]" and the like stood for an address nobody had chosen. */
export const isPlaceholder = (address: string) => /^\s*(?:\[.*\]\s*)?$/.test(address);

/**
 * A realization used to hold one layout and one code entry for all its frames.
 * They move to the frame they describe: the one with the layout's label, or
 * the only one. Other frames are left without a layout; their offsets are not
 * guessed from the note.
 */
function realization(old: OldRealization): unknown {
  const { layout, code, ...rest } = old;
  const used = new Set(old.frames.flatMap((f) => (f.id ? [f.id] : [])));
  let n = 0;
  const nextId = () => {
    do n += 1; while (used.has(`${old.id}-F${n}`));
    used.add(`${old.id}-F${n}`);
    return `${old.id}-F${n}`;
  };
  const target = !layout && !code ? -1
    : layout?.frame !== undefined ? old.frames.findIndex((f) => f.label === layout.frame)
    : old.frames.length === 1 ? 0 : -1;
  const bare = (l: OldLayout): Layout => {
    const { frame: _label, ...kept } = l;
    return kept;
  };
  // A layout whose frame cannot be identified is set aside, and reported, rather than attached to the wrong one.
  const orphan = layout && target < 0 ? { unassignedLayout: bare(layout) } : {};
  return {
    ...rest, ...orphan,
    frames: old.frames.map((f, i) => {
      const next: Record<string, unknown> = { ...f, id: f.id ?? nextId() };
      if (i !== target) return next;
      if (layout && !f.layout) next.layout = bare(layout);
      if (code && !f.code) {
        if (!isPlaceholder(code.id)) next.address = code.id;
        next.code = { bytes: code.bytes, ...(code.name ? { name: code.name } : {}), ...(code.icdId ? { icdId: code.icdId } : {}) };
      }
      return next;
    }),
  };
}

/** Buses of older folders. Only the parts being worked on: a baseline is frozen, with a checksum over what it held. */
const buses = (xs: Project['buses']) => xs?.map(migrateCanFd);

const realizations = (xs: unknown) => (Array.isArray(xs) ? xs.map((r) => realization(r as OldRealization)) : xs);

export function designOf(p: Project): NonNullable<Project['committed']> {
  return Object.fromEntries(DESIGN_KEYS.flatMap((k) => (p[k] === undefined ? [] : [[k, p[k]]]))) as unknown as NonNullable<Project['committed']>;
}

export function migrate(raw: Record<string, unknown>): Project {
  // Hand-written review lists from before changes were worked out from the data.
  const { changes: _changes, compare: _compare, ...rest } = raw;
  const p = { ...rest, buses: buses(rest.buses as Project['buses']), realizations: realizations(rest.realizations), history: inOrder(rest.history as Project['history']) } as unknown as Project;
  // Always there, so that two people adding to them at once are merged record by record.
  p.removedIds ??= {};
  p.approvalRecords ??= [];
  if (p.committed) p.committed = { ...p.committed, buses: buses(p.committed.buses), realizations: realizations(p.committed.realizations) as Project['realizations'] };
  // Nothing recorded as committed: what is stored becomes the starting point for review.
  else p.committed = designOf(p);
  return convertOld(coded(p));
}
