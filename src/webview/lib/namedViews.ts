import { useCallback, useSyncExternalStore } from 'react';
import { useProject } from '../model/store';

/**
 * Views of a table that somebody has named: its filters, sorting and columns. They are personal, so the editor keeps them
 * across a restart for each data folder, as it keeps the endpoints that are shown (bindings/shown.ts). They are never in
 * the project's files and never an unsaved change. Without a folder they last as long as the project is open.
 */

export interface NamedView { name: string; value: object }
type Tables = Record<string, NamedView[]>;

const KEY = 'icd.views';
/** Of projects that have no folder. */
const loose = new WeakMap<object, Tables>();
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => void listeners.delete(l); };

const isView = (x: unknown): x is NamedView => typeof x === 'object' && x !== null && typeof (x as NamedView).name === 'string'
  && typeof (x as NamedView).value === 'object' && (x as NamedView).value !== null;

function stored(): Record<string, Tables> {
  try {
    const was: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return typeof was === 'object' && was !== null ? was as Record<string, Tables> : {};
  } catch {
    return {};
  }
}

/** The list as it was read last, so that the same text gives the same array. */
const read = new Map<string, { text: string; list: NamedView[] }>();
const NONE: NamedView[] = [];
function listOf(folder: string | undefined, opening: object, table: string): NamedView[] {
  if (folder === undefined) return loose.get(opening)?.[table] ?? NONE;
  const list = stored()[folder]?.[table];
  const text = JSON.stringify(list ?? []);
  const at = `${folder}\n${table}`;
  if (read.get(at)?.text !== text) read.set(at, { text, list: Array.isArray(list) ? list.filter(isView) : NONE });
  return read.get(at)!.list;
}

export function useNamedViews(table: string): [NamedView[], (next: NamedView[]) => void] {
  const { source, opening } = useProject();
  const { folder } = source;
  const list = useSyncExternalStore(subscribe, () => listOf(folder, opening, table));
  const keep = useCallback((next: NamedView[]) => {
    if (folder === undefined) loose.set(opening, { ...loose.get(opening), [table]: next });
    else {
      try {
        const all = stored();
        localStorage.setItem(KEY, JSON.stringify({ ...all, [folder]: { ...all[folder], [table]: next } }));
      } catch {
        // Without storage a view cannot be kept.
      }
    }
    listeners.forEach((l) => l());
  }, [folder, opening, table]);
  return [list, keep];
}

/** A view as it was kept, over the standard one: what it does not hold, or holds as another kind of value, is the standard. */
export function over<V extends object>(standard: V, kept: object): V {
  const from = kept as Record<string, unknown>;
  return Object.fromEntries(Object.entries(standard).map(([key, value]) => {
    const got = from[key];
    const fits = typeof got === typeof value && Array.isArray(got) === Array.isArray(value) && got !== null;
    return [key, fits ? got : value];
  })) as V;
}

const sorted = (_: string, x: unknown) => (Array.isArray(x) ? [...x].sort()
  : typeof x === 'object' && x !== null ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x);
/** Whether two views show a table the same way. */
export const sameView = (a: object, b: object) => JSON.stringify(a, sorted) === JSON.stringify(b, sorted);
