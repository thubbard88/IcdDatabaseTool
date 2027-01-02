import { RESERVED, UNITS } from './condition';
import type { Chart, ChartAction } from './types';

/** One new name. A value is named with its type, by the name that the type has in the text now. */
export type Renamed =
  | { port: string; to: string }
  | { type: string; to: string }
  | { type: string; value: string; to: string };

/**
 * The chart with other names for ports, types and values of enumerations in all its conditions and actions. It looks at whole
 * words and never reads the condition, so a text with a mistake is rewritten too. All names change at once: two can be exchanged.
 *
 * A word before "::" is a type, one after it is a value of that type, and every other one is a port. So a port and a value
 * with the same name are told apart. What does not change stays the same object.
 *
 * For the edits of #429, which call it for the chart of a block when a port gets a new name, and for every chart when a type or
 * a value does. It needs no ports.
 */
export function renameInChart<C extends Pick<Chart, 'states' | 'transitions'>>(chart: C, renamed: readonly Renamed[]): C {
  const actions = (list: ChartAction[] | undefined) => list && each(list, (a) => {
    const port = renamed.find((r) => 'port' in r && r.port === a.port)?.to ?? a.port;
    const value = renameInText(a.value, renamed);
    return port === a.port && value === a.value ? a : { ...a, port, value };
  });
  const states = each(chart.states, (s) => {
    const [entry, during, exit] = [actions(s.entry), actions(s.during), actions(s.exit)];
    if (entry === s.entry && during === s.during && exit === s.exit) return s;
    return { ...s, ...(entry && { entry }), ...(during && { during }), ...(exit && { exit }) };
  });
  const transitions = each(chart.transitions, (t) => {
    const condition = t.condition === undefined ? undefined : renameInText(t.condition, renamed);
    return condition === t.condition ? t : { ...t, condition };
  });
  return states === chart.states && transitions === chart.transitions ? chart : { ...chart, states, transitions };
}

/** The list itself when each entry stays the same. */
function each<T>(list: T[], f: (x: T) => T): T[] {
  const next = list.map(f);
  return next.every((x, i) => x === list[i]) ? list : next;
}

/** The same for one condition, or the value of one action. */
export function renameInText(text: string, renamed: readonly Renamed[]): string {
  // What begins with a digit is one piece, as 1e5 and 1.e5, so no part of it is taken for a name. Letters of every language
  // belong to a word, though no port can have them: a text with a mistake is not cut inside a word.
  const pieces = text.match(/\d[\p{L}\p{M}\p{N}_.]*|[\p{L}\p{M}\p{N}_]+|::|\s+|\S/gu) ?? [];
  const solid = pieces.flatMap((piece, i) => (/^\s/.test(piece) ? [] : [i]));
  const next = [...pieces];
  solid.forEach((at, n) => {
    const word = pieces[at];
    const near = (by: number) => pieces[solid[n + by]];
    const isType = near(1) === '::';
    const isValue = !isType && near(-1) === '::';
    // Words of the language are never a port: true, after, and the unit behind a comma, as in duration(sec, sec).
    if (!isType && !isValue && (RESERVED.includes(word) || (near(-1) === ',' && Object.hasOwn(UNITS, word)))) return;
    const found = renamed.find((r) => ('port' in r ? !isType && !isValue && r.port === word
      : 'value' in r ? isValue && r.value === word && r.type === near(-2)
        : isType && r.type === word));
    if (found) next[at] = found.to;
  });
  return next.join('');
}
