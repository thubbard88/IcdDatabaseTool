import type { Chart, ChartAction, ChartState } from './types';

/** By the key, and by the whole content where a key is there twice. Never by the place in the list. */
function sorted<T>(list: readonly T[], key: (x: T) => string): T[] {
  const less = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...list].sort((a, b) => less(key(a), key(b)) || less(JSON.stringify(a), JSON.stringify(b)));
}

/** The same chart with every list in one fixed order, so that nothing after it can depend on the order that was given (R29). */
export function inOrder(chart: Chart): Chart {
  const actions = (list: ChartAction[] | undefined) => list && sorted(list, (a) => a.port);
  return {
    ...chart,
    ports: sorted(chart.ports, (p) => p.name),
    states: sorted(chart.states, (s) => s.id).map((s) => ({ ...s, entry: actions(s.entry), during: actions(s.during), exit: actions(s.exit) })),
    transitions: sorted(chart.transitions, (t) => t.id),
  };
}

/** The states of a chart as a tree. Safe for a chart with a wrong or circular parent: findings.ts tells of those. */
export interface StateTree {
  byId: ReadonlyMap<string, ChartState>;
  /** From the top level to the state itself, as IDs. */
  path(id: string): string[];
  /** Whether `outer` holds `inner` at any depth. A state does not hold itself. */
  holds(outer: string, inner: string): boolean;
  /** The substates one level down. `undefined` is the chart itself. */
  children(id: string | undefined): ChartState[];
}

export function stateTree(chart: Chart): StateTree {
  const byId = new Map(chart.states.map((s) => [s.id, s]));
  const paths = new Map<string, string[]>();
  const inside = new Map<string | undefined, ChartState[]>();
  for (const s of chart.states) {
    const path: string[] = [];
    for (let at: ChartState | undefined = s; at && !path.includes(at.id); at = at.parent === undefined ? undefined : byId.get(at.parent)) path.unshift(at.id);
    paths.set(s.id, path);
    inside.set(s.parent, [...(inside.get(s.parent) ?? []), s]);
  }
  const path = (id: string) => paths.get(id) ?? [];
  return { byId, path, holds: (outer, inner) => outer !== inner && path(inner).includes(outer), children: (id) => inside.get(id) ?? [] };
}

/**
 * The innermost state that a transition does not leave, or undefined for the chart itself (R12 to R14).
 * This is the one place that decides what a transition leaves and enters.
 */
export function staysIn(tree: StateTree, from: string, to: string): string | undefined {
  if (from === to) return tree.byId.get(from)?.parent;
  const there = tree.path(to);
  return tree.path(from).filter((id) => there.includes(id)).at(-1);
}
