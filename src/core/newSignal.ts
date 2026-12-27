import type { Project, Signal } from './model/types';
import { snake } from './autoAssign';
import { faultText, nameAdvice, nameFault } from './codeNames';
import { isNumeric } from './onWire';
import { nextId } from './usedIds';

export { isNumeric };

/**
 * The rules behind Signals, Quick add: the logical definition alone.
 *
 * Only the name has to be given. What is left blank is left out of the signal,
 * so that its page can say it is missing; what is given has to be right.
 */

export interface EnumRow {
  value: string;
  name: string;
  meaning: string;
  reserved: boolean;
}

/** Numbers are kept as typed, so that nothing typed is lost and blank stays different from zero. */
export interface SignalForm {
  name: string;
  description: string;
  /** '' until a person chooses it. */
  type: Signal['type'] | '';
  unit: string;
  min: string;
  max: string;
  resolution: string;
  accuracy: string;
  update: 'periodic' | 'change';
  rateHz: string;
  latencyMs: string;
  endToEndMs: string;
  bandwidthHz: string;
  maxRate: string;
  enumValues: EnumRow[];
}

export const emptyForm = (): SignalForm => ({ name: '', description: '', type: '', unit: '', min: '', max: '', resolution: '', accuracy: '', update: 'periodic', rateHz: '', latencyMs: '', endToEndMs: '', bandwidthHz: '', maxRate: '', enumValues: [] });

/** What to call the control a problem belongs to: a field, or a cell such as "enumValues.2.name". */
export type Problems = Record<string, string>;

/** A number, undefined when blank, NaN when it cannot be read. */
export function readNumber(text: string): number | undefined {
  const t = text.trim().replace(/^−/, '-');
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

const inner = (name: string) => name.trim().replace(/^\[/, '').replace(/\]$/, '').trim().replace(/\s+/g, ' ');

/** The name as it is stored: in brackets, whether or not they were typed. Empty when there is no name. */
export const bracketed = (name: string): string => (inner(name) ? `[${inner(name)}]` : '');

/** Names that differ only in case, spacing, underscores or brackets are the same name. */
export const plainName = (name: string) => inner(name).replace(/[\s_]+/g, ' ').toLowerCase();

/** The next signal ID, above every one ever used: also those retired, committed, baselined or since removed. */
export const nextSignalId = (p: Project): string => nextId(p, 'signals');

export function nameProblem(p: Project, name: string): string | undefined {
  const n = inner(name);
  if (!n) return 'Give the signal a name.';
  if (/[[\]]/.test(n)) return 'Use brackets only around the whole name.';
  const twins = p.signals.filter((s) => plainName(s.name) === plainName(name));
  // A replacement keeps the name of the signal it retires, so prefer to name the one in use.
  const twin = twins.find((s) => !s.retiredBy) ?? twins[0];
  if (!twin) return undefined;
  return `${twin.name} already exists as ${twin.id}${twin.retiredBy ? ', which is retired' : ''}. Choose another name.`;
}

/**
 * Why code cannot use what it would call the signal, or undefined when it can. The form is the last chance to say so:
 * the name goes into every layout, and is fixed once committed.
 */
function madeNameProblem(name: string): string | undefined {
  const made = snake(name);
  if (!made) return 'Code needs a name with letters from A to Z or digits in it.';
  const bad = nameFault(made);
  return bad && `Code calls this signal ${made}. ${faultText(made, bad)} Choose another name.`;
}

/**
 * `was` is the signal being edited or replaced. Names it holds already are not refused, however unusable, so that the
 * rest of it can still be changed; Checks reports them.
 */
export function formProblems(p: Project, f: SignalForm, was?: Signal): Problems {
  const out: Problems = {};
  // The first problem of a control is the one to mend first.
  const add = (field: string, text: string) => { out[field] ??= text; };
  const name = nameProblem(p, f.name);
  if (name) add('name', name);
  const made = was && bracketed(f.name) === bracketed(was.name) ? undefined : madeNameProblem(f.name);
  if (made) add('name', made);
  if (!f.type) add('type', 'Choose the type of the signal.');

  const number = (field: 'min' | 'max' | 'resolution' | 'accuracy' | 'rateHz' | 'latencyMs' | 'endToEndMs' | 'bandwidthHz' | 'maxRate', label: string, positive = false) => {
    const n = readNumber(f[field]);
    if (n === undefined) return undefined;
    if (Number.isNaN(n)) { add(field, `${f[field].trim()} is not a number.`); return undefined; }
    if (positive && !(n > 0)) { add(field, `${label} must be above zero. Leave it blank if it is not known.`); return undefined; }
    return n;
  };
  if (isNumeric(f.type)) {
    // Zero says that it does not change, which is not the same as blank.
    if (number('bandwidthHz', 'The bandwidth')! < 0) add('bandwidthHz', 'The bandwidth cannot be negative. Leave it blank if it is not known.');
    number('maxRate', 'The fastest change', true);
    const min = number('min', 'The minimum');
    const max = number('max', 'The maximum');
    number('accuracy', 'The accuracy', true);
    const step = number('resolution', 'The resolution', true);
    if (f.type === 'uint') {
      if (min !== undefined && min < 0) add('min', 'An unsigned integer cannot be negative. Choose Float for a signed quantity.');
      for (const [field, n] of [['min', min], ['max', max], ['resolution', step]] as const) if (n !== undefined && !Number.isInteger(n)) add(field, 'An unsigned integer takes whole numbers only.');
    }
    // Half a range cannot be written down as text, so it is asked for rather than dropped.
    if (f.min.trim() && !f.max.trim()) add('max', 'Enter the maximum too, or leave both blank.');
    if (f.max.trim() && !f.min.trim()) add('min', 'Enter the minimum too, or leave both blank.');
    if (min !== undefined && max !== undefined) {
      if (!(max > min)) add('max', `The maximum, ${max}, must be above the minimum, ${min}.`);
      else if (step !== undefined && step > max - min) add('resolution', `A step of ${step} is wider than the whole range.`);
    }
  }
  if (f.type === 'enum') {
    const codes = f.enumValues.map((v) => readNumber(v.value));
    const names = f.enumValues.map((v) => v.name.trim().toLowerCase());
    f.enumValues.forEach((_, i) => {
      if (!Number.isInteger(codes[i])) add(`enumValues.${i}.value`, 'Enter a whole number as the raw value.');
      else if (codes.indexOf(codes[i]) < i) add(`enumValues.${i}.value`, `Raw value ${codes[i]} is used more than once.`);
      if (!names[i]) add(`enumValues.${i}.name`, 'Name this value.');
      else if (names.indexOf(names[i]) < i) add(`enumValues.${i}.name`, `${f.enumValues[i].name.trim()} is used more than once.`);
      const typed = f.enumValues[i].name.trim();
      // Reserved values are not written to a header.
      const bad = f.enumValues[i].reserved || was?.enumValues?.some((v) => v.name === typed) ? undefined : nameAdvice(typed, 'value');
      if (bad) add(`enumValues.${i}.name`, bad);
    });
    if (f.enumValues.length && f.enumValues.every((v) => v.reserved)) add('enumValues', 'Add at least one value that is not reserved.');
  }
  if (f.update === 'periodic') number('rateHz', 'The required rate', true);
  number('latencyMs', 'The specified delay', true);
  number('endToEndMs', 'The end-to-end limit', true);
  return out;
}

/** The form as a signal. Only what belongs to its type is kept, and nothing blank is stored. */
export function signalOf(f: SignalForm, id: string): Signal {
  const t = (s: string) => s.trim();
  const minus = (s: string) => t(s).replace(/^-/, '−');
  const values = f.enumValues.map((v) => ({ value: readNumber(v.value) ?? NaN, name: t(v.name), meaning: t(v.meaning), ...(v.reserved ? { reserved: true } : {}) }));
  const rest: Partial<Signal> = {
    description: t(f.description),
    ...(isNumeric(f.type) ? {
      unit: t(f.unit), resolution: t(f.resolution), min: readNumber(f.min), max: readNumber(f.max), accuracy: readNumber(f.accuracy), bandwidthHz: readNumber(f.bandwidthHz), maxRate: readNumber(f.maxRate),
      // Written from the same two entries as min and max, so the text and the numbers cannot disagree.
      range: t(f.min) && t(f.max) ? `${minus(f.min)} to ${minus(f.max)}` : '',
    } : {}),
    ...(f.type === 'bool' ? { range: 'false, true' } : {}),
    ...(f.type === 'enum' && values.length ? { range: values.filter((v) => !v.reserved).map((v) => v.name).join(', '), enumValues: values } : {}),
    // A signal sent on change has no period, so none is made up for it.
    ...(f.update === 'change' ? { onChange: true } : { rateHz: readNumber(f.rateHz) }),
    latencyMs: readNumber(f.latencyMs),
    endToEndMs: readNumber(f.endToEndMs),
  };
  const given = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined && v !== ''));
  return { id, name: bracketed(f.name), type: f.type as Signal['type'], ...given };
}

/** The project with the signal added. Unchanged when the form has a problem. */
export function addSignal(p: Project, f: SignalForm): Project {
  if (Object.keys(formProblems(p, f)).length) return p;
  return { ...p, signals: [...p.signals, signalOf(f, nextSignalId(p))] };
}

/** An empty row, with the raw value after the highest one so far. */
export function nextRow(rows: EnumRow[]): EnumRow {
  const codes = rows.map((r) => readNumber(r.value)).filter((n): n is number => Number.isInteger(n));
  return { value: String(codes.length ? Math.max(...codes) + 1 : 0), name: '', meaning: '', reserved: false };
}
