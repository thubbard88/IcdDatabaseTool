import { setPlaces } from '../../../core/blocks/edit';
import { blockById } from '../../../core/blocks/find';
import type { Project } from '../../../core/model/types';
import { drawLogic, type LogicDrawing, placesOf } from './drawing';

/** Where the elements of a logic block are kept (section 4 of docs/design/software-blocks.md). A place is no part of the design. */

const drawnPlaces = (p: Project, blockId: string) => placesOf(drawLogic(p, blockById(p, blockId)!, { types: true }));
const placed = (p: Project, blockId: string, places: Record<string, { x: number; y: number }>): Project => {
  const r = setPlaces(p, blockId, places);
  return 'refused' in r ? p : r.project;
};

/** The first edit inside a block stores the places of all its elements, as they are drawn, so a new one does not move them. */
export function withPlaces(p: Project, blockId: string): Project {
  const stored = p.blockPlaces?.find((x) => x.id === blockId)?.at ?? {};
  const missing = Object.entries(drawnPlaces(p, blockId)).filter(([id]) => !stored[id]);
  return missing.length ? placed(p, blockId, Object.fromEntries(missing)) : p;
}

/** The places in a picture when one element is moved. */
export function movedIn(drawing: LogicDrawing, id: string, dx: number, dy: number): Record<string, { x: number; y: number }> {
  const all = placesOf(drawing);
  const at = all[id];
  return at ? { ...all, [id]: { x: at.x + dx, y: at.y + dy } } : all;
}

export const moved = (p: Project, blockId: string, id: string, dx: number, dy: number): Project =>
  placed(p, blockId, movedIn(drawLogic(p, blockById(p, blockId)!, { types: true }), id, dx, dy));

/** All elements where the arrangement puts them. */
export function arranged(p: Project, blockId: string): Project {
  const free: Project = { ...p, blockPlaces: (p.blockPlaces ?? []).filter((x) => x.id !== blockId) };
  return placed(p, blockId, drawnPlaces(free, blockId));
}
