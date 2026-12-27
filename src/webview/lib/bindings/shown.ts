import type { Project } from '../../../core/model/types';
import { list } from '../../../core/routing';
import { allTargets } from '../../../core/bindings/data';
import { runsAs, standingAt } from '../../../core/bindings/configurations';

/**
 * Which software endpoints the pages of LRUs show. It is how the pages are looked at, and no part of the project: the
 * editor keeps it across a restart, for each data folder, as it keeps the configuration that was chosen (remembered.ts).
 */

export const SIDE_BY_SIDE = 4;

/**
 * The choice is a list of IDs, and the last four of it that are there are shown. What had to make room stays at the front,
 * so that it is back when Undo takes away what was added.
 */
export const inView = (chosen: string[], there: string[]): string[] => chosen.filter((id) => there.includes(id)).slice(-SIDE_BY_SIDE);

/** Shows endpoints beside those of now. Where four are too few, the last columns make room, and then the last of the new ones. */
export function withShown(shown: string[], more: string[]): { chosen: string[]; out: string[]; left: string[]; added: string[] } {
  const news = more.filter((id) => !shown.includes(id));
  const [added, left] = [news.slice(0, SIDE_BY_SIDE), news.slice(SIDE_BY_SIDE)];
  const stay = shown.slice(0, SIDE_BY_SIDE - added.length);
  const out = shown.slice(stay.length);
  return { chosen: [...left, ...out, ...stay, ...added], out, left, added };
}

const KEY = 'icd.lruEndpoints';
const KEPT = 20;
type Kept = [folder: string, ids: string[]][];

function read(): Kept {
  try {
    const was: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(was) ? was.filter((x): x is Kept[number] => Array.isArray(x) && typeof x[0] === 'string' && Array.isArray(x[1])) : [];
  } catch {
    return [];
  }
}

export const rememberedShown = (folder: string): string[] | undefined => read().find(([f]) => f === folder)?.[1];

export function rememberShown(folder: string, ids: string[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([[folder, ids], ...read().filter(([f]) => f !== folder)].slice(0, KEPT)));
  } catch {
    // Without storage it is remembered for as long as the workbench is open.
  }
}

/** Where an endpoint runs an LRU, as the menu that chooses endpoints says it. `lru` is the permanent ID, `name` what it is called. */
export function whereRuns(p: Project, target: string, lru: string, name: string): string {
  if (allTargets(p).find((t) => t.id === target)?.kind === 'observer') return 'Recorder';
  const runs = (p.integrationNewer === undefined ? p.configurations ?? [] : []).filter((c) => runsAs(c, lru) === target);
  if (runs.length) return `Runs ${name} in ${runs.length > 2 ? `${runs.length} configurations` : list(runs.map((c) => c.name))}`;
  const at = standingAt(p, target, lru);
  return at === 'hardware' ? `${name} is hardware there` : at === 'off' ? `${name} is off there` : `Not run at ${name}`;
}
