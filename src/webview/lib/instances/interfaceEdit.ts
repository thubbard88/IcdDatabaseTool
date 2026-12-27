import { limitProblems } from '../expected/limits';
import type { DeviceType, PortType } from '../../../core/model/types';
import { release, releaseProblems } from './revisions';
import { inTurn, trialIds } from './sharedEdit';
import type { Edited, InstanceDesign, InterfaceContent, InterfaceInput, InterfaceOutput } from './types';
import { definitionRevision, interfaceRevision } from './values';

/** What the form of an interface goes by, and releasing one with the definitions it names. */

export const emptyInterface = (): InterfaceContent => ({ name: '', typeIds: [], outputs: [], inputs: [] });
export const newOutput = (): InterfaceOutput => ({ id: '', definition: '', required: true, ports: [], encodings: [], configurable: [] });
export const newInput = (): InterfaceInput => ({ id: '', name: '', accepts: [], required: true, ports: [] });

/** Ports of the chosen hardware that can send, or that can receive, once each. */
export function portsFor(types: DeviceType[], typeIds: string[], way: 'send' | 'receive'): PortType[] {
  const not = way === 'send' ? 'Receive' : 'Transmit';
  const all = types.filter((t) => typeIds.includes(t.id)).flatMap((t) => t.ports).filter((x) => x.direction !== not);
  return all.filter((x, i) => all.findIndex((y) => y.id === x.id) === i);
}

/** An output with another message. It keeps the encodings that the new one has as well, and otherwise offers all. */
export function withDefinition(d: InstanceDesign, o: InterfaceOutput, definition: string): InterfaceOutput {
  const has = definitionRevision(d, definition)?.encodings.map((e) => e.id) ?? [];
  const kept = o.encodings.filter((e) => has.includes(e));
  return { ...o, definition, encodings: kept.length ? kept : has };
}

/** What keeps the form from being applied. */
export function interfaceDraftProblems(d: InstanceDesign, x: InterfaceContent): string[] {
  const names = x.inputs.map((i) => i.name.trim().toLowerCase());
  return [
    ...(x.name.trim() ? [] : ['Give the description a name.']),
    ...(x.typeIds.length ? [] : ['Choose the hardware it runs on.']),
    ...x.outputs.flatMap((o, i) => (!o.definition ? [`Choose the message of output ${i + 1}.`]
      : definitionRevision(d, o.definition)?.encodings.length && !o.encodings.length ? [`Choose an encoding for output ${i + 1}.`] : [])),
    // What an input accepts can wait: a need is entered from the specification before its message is described.
    ...x.inputs.flatMap((input, i) => {
      const name = input.name.trim();
      return !name ? [`Give need ${i + 1} a name.`] : names.indexOf(names[i]) < i ? [`There are two needs ${name}.`] : limitProblems(input);
    }),
  ];
}

/** Working definitions that an interface names, which have to be released before it can be. */
export function workingDefinitions(d: InstanceDesign, id: string): string[] {
  const r = interfaceRevision(d, id);
  return r ? [...new Set([...r.outputs.map((o) => o.definition), ...r.inputs.flatMap((i) => i.accepts)])].filter((x) => definitionRevision(d, x)?.state === 'working') : [];
}
/** Releases an interface, and before it the working definitions it names. */
export const releaseTogether = (d: InstanceDesign, id: string, by: string, date: string): Edited =>
  inTurn([...workingDefinitions(d, id), id].map((x) => (y) => release(y, x, by, date)))(d, trialIds());
/** What stands in the way of that. */
export function releaseTogetherProblems(d: InstanceDesign, id: string): string[] {
  const definitions = workingDefinitions(d, id).flatMap((x) => releaseProblems(d, x));
  return definitions.length ? definitions : releaseTogether(d, id, 'trial', '').problems;
}
