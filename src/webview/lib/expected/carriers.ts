import { definitionRevision, interfaceRevision } from '../instances/values';
import type { InstanceDesign, InterfaceInput, InterfaceOutput, InterfaceRevision } from '../instances/types';
import { readNumber, type Problems } from '../newSignal';
import { titled } from './title';

/**
 * What a unit expects to receive, entered as what a unit sends is (issue 370). It is a definition like any other: an
 * input accepts it, and no output offers it. So nothing here makes a sender.
 */

/** What is said of the input beside its words or frames. Kept as typed. */
export interface Expects { name: string; required: boolean; minRate: string; timeout: string; strapped: boolean }
export const newExpects = (): Expects => ({ name: '', required: true, minRate: '', timeout: '', strapped: false });

type Shelf = Pick<InstanceDesign, 'definitions' | 'interfaces' | 'messages'>;
interface At { revisionId?: string; expects?: Expects }

/** Whether nobody sends any revision of the definition that this one is of, and an input expects it. */
export function isOnlyExpected(d: Shelf, revision: string): boolean {
  const all = new Set(d.definitions.find((x) => x.revisions.some((r) => r.id === revision))?.revisions.map((r) => r.id));
  const interfaces = d.interfaces.flatMap((x) => x.revisions);
  return interfaces.some((r) => r.inputs.some((i) => i.accepts.some((id) => all.has(id)))) && !interfaces.some((r) => r.outputs.some((o) => all.has(o.definition))) && !d.messages.some((m) => all.has(m.definition));
}
/** "expected by Radio altimeter, nobody sends it yet". Undefined for a message that somebody sends, or that nobody expects. */
export function expectedText(d: Shelf & Pick<InstanceDesign, 'deviceTypes'>, revision: string): string | undefined {
  if (!isOnlyExpected(d, revision)) return undefined;
  const all = new Set(d.definitions.find((x) => x.revisions.some((r) => r.id === revision))!.revisions.map((r) => r.id));
  const by = [...new Set(d.interfaces.filter((x) => x.revisions.some((r) => r.inputs.some((i) => i.accepts.some((id) => all.has(id))))).map((x) => titled(d, x.revisions.at(-1)!)))];
  return `expected by ${by.join(' and ')}, nobody sends it yet`;
}

/** One that another description expects as well is not added to from here. */
const onlyHere = (d: Shelf, revision: string) => d.interfaces.filter((x) => x.revisions.some((r) => r.inputs.some((i) => i.accepts.includes(revision)))).length <= 1;
const asCarrier = (d: InstanceDesign, i: InterfaceInput): InterfaceOutput[] => {
  const r = definitionRevision(d, i.accepts.at(-1) ?? '');
  return r && isOnlyExpected(d, r.id) && onlyHere(d, r.id) ? [{ id: i.id, definition: r.id, required: i.required, ports: i.ports, encodings: r.encodings.map((e) => e.id), configurable: [] }] : [];
};
const carried = (d: InstanceDesign, r: InterfaceRevision | undefined, expects: boolean): InterfaceOutput[] => (!r ? [] : expects ? r.inputs.flatMap((i) => asCarrier(d, i)) : r.outputs);
/** The messages that a word or a frame can be entered into: what the unit sends, or what it expects and nobody sends. */
export const carriersOf = (d: InstanceDesign, place: At): InterfaceOutput[] => carried(d, place.revisionId ? interfaceRevision(d, place.revisionId) : undefined, !!place.expects);
/** The same after an edit, which can have made the interface. */
export const carriersAfter = (d: InstanceDesign, place: At): InterfaceOutput[] => (place.revisionId ? carriersOf(d, place) : d.interfaces.flatMap((x) => x.revisions).flatMap((r) => carried(d, r, !!place.expects)));

export function expectsProblems(d: InstanceDesign, place: At, out: Problems): void {
  const x = place.expects;
  if (!x) return;
  const name = x.name.trim().toLowerCase();
  if (name && place.revisionId && interfaceRevision(d, place.revisionId)?.inputs.some((i) => i.name.trim().toLowerCase() === name)) out.inputName = `There is an input ${x.name.trim()} already.`;
  for (const [key, field] of [['minRate', 'minRate'], ['timeout', 'timeout']] as const) if (x[key].trim() && !((readNumber(x[key]) ?? 0) > 0)) out[field] = 'Enter a number above zero.';
}
/** The input that a new message is expected at. */
export function inputFor(x: Expects, message: string, taken: readonly InterfaceInput[], definition: string, port: string): InterfaceInput {
  let name = x.name.trim() || message;
  if (!x.name.trim()) for (let n = 2; taken.some((i) => i.name.trim().toLowerCase() === name.toLowerCase()); n++) name = `${message} ${n}`;
  return {
    id: '', name, accepts: [definition], required: x.required, ports: [port],
    ...(x.minRate.trim() ? { minRateHz: readNumber(x.minRate)! } : {}), ...(x.timeout.trim() ? { timeoutMs: readNumber(x.timeout)! } : {}), ...(x.strapped ? { configurable: ['address' as const] } : {}),
  };
}
