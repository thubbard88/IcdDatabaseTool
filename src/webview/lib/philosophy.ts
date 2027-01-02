import type { ScreenId } from '../../core/places';
import type { Project, Signal } from '../../core/model/types';
import { plural } from '../../core/routing';
import { GROUPS } from './screens';
import { signalTrace, onWords } from '../../core/signalCatalogue';
import { ownUnit } from '../../core/softwareUnit';
import { outcomeText, outcomeTone } from '../../core/timing';

/** What each layer of the workbench means. The words are the project's own definitions, kept in one place. */

export interface Layer {
  id: 'logical' | 'physical' | 'requirements' | 'code';
  name: string;
  /** Completes "It states ...". */
  states: string;
  question: string;
  text: string;
  /** Where this workbench does not follow the definition yet. */
  today?: string;
  screens: ScreenId[];
}

const inGroup = (id: string): ScreenId[] => GROUPS.find((g) => g.id === id)!.screens.map((s) => s.id);

export const LAYERS: Layer[] = [
  {
    id: 'logical', name: 'Logical Layer', states: 'What must be true', question: 'What does the system need, whatever carries it?',
    text: 'Each signal, what it means, its range, how often it is needed and how late it may be, and which LRU provides it to which. No bus, bit or software appears here.',
    screens: inGroup('catalogue'),
  },
  {
    id: 'physical', name: 'Physical Layer', states: 'What is true', question: 'What do the wires and frames actually do?',
    text: 'The buses, connectors and pins, the frame that carries each signal, its bits and scale, and the rate it is really sent at. It does not say whether that is good enough. The Logical Layer decides that.',
    screens: inGroup('aircraft'),
  },
  {
    id: 'requirements', name: 'Requirements', states: 'What the software team thinks is needed', question: 'What did the team understand it has to build?',
    text: 'The software team’s reading of the other two layers, for its own LRU. It is not the Logical Layer. It can be incomplete or wrong while the Logical Layer is right, so the two are kept apart and compared.',
    today: 'The Requirements screen drafts its text from the Logical and Physical Layers. A draft always agrees with them, so it cannot show a misunderstanding. The team’s own requirement is the ID it enters in Signal bindings.',
    screens: inGroup('software').filter((id) => id !== 'code' && id !== 'blocks'),
  },
  {
    id: 'code', name: 'Code', states: 'What the software team thinks a requirement is, in a formal language', question: 'What did the team take the requirement to mean, exactly?',
    text: 'Prose can be read two ways. Code cannot. It fixes one meaning: this variable, this type, these bits, this scale.',
    today: 'The headers on the Code screen are generated from the Physical Layer, not from the requirements. They show how to read a frame, not how the team understood a requirement.',
    screens: ['blocks', 'code'],
  },
];

/** What it means when two neighbouring layers disagree. */
export const GAPS: { between: string; means: string; look: ScreenId[] }[] = [
  { between: 'Logical and Physical', means: 'The design does not do what the system needs. Change the design, or agree on a new need.', look: ['checks', 'timing'] },
  { between: 'Logical and Requirements', means: 'The software team understood something else, or has not covered it. Correct the requirement.', look: ['software'] },
  { between: 'Requirements and Code', means: 'The code does something other than its requirement. Tests are meant to find this. The workbench does not run them.', look: [] },
];

/** The words for LRUs of one kind, and when each is wanted. */
export const SHARED: { name: string; is: string; when: string }[] = [
  { name: 'Message definition', is: 'What a message is: its name, its signals, and how they are laid out in a frame. It is written once, however many LRUs send it.', when: 'Always. Every message has one. Change it to change the message for everyone who sends it.' },
  { name: 'LRU description', is: 'What the specification of an LRU says: its part and ports, what it sends and needs, and what each LRU may set for itself, such as its CAN ID.', when: 'For each kind of LRU, as step 1. LRUs installed from one description share it.' },
  { name: 'Installed LRU', is: 'One LRU in the aircraft, such as ADC-L. It has its own wiring, and sends its own copy of each message. It uses one revision of a description.', when: 'For each unit that is fitted. Its wiring, its CAN ID and who receives it are set here.' },
  { name: 'Source', is: 'The LRU that a receiver takes the data for one need from. FCC-2 takes Air data 1 from ADC-L and Air data 2 from ADC-C.', when: 'For each need. If one source is lost, that need has no data. The workbench never counts another source in its place.' },
  { name: 'Receiver', is: 'One LRU reading one message from one source. The LRU that reads is a receiver of the message.', when: 'It is made on Receives, on the receiving LRU, and Routing shows it. An LRU that reads a message from two sources has two.' },
];

export const AROUND: { name: string; text: string; screen: ScreenId }[] = [
  { name: 'Software variables', text: 'Where each LRU keeps a signal. Two LRUs that use the same signal each have their own.', screen: 'software' },
  { name: 'Simulation signals', text: 'The name under which a model exchanges the signal with an LRU. It stands in for the real thing and is not a layer of its own.', screen: 'software' },
  { name: 'Changes', text: 'What differs from the last commit, in any layer, and why.', screen: 'changes' },
  { name: 'Health', text: 'How much of the design has been verified, what fails, and what nobody can tell yet.', screen: 'health' },
  { name: 'Baselines', text: 'A frozen copy of all layers together, so that every team works from the same one.', screen: 'baselines' },
];

/** Signals worth following: in use, those already on a bus first. */
export function followable(p: Project): Signal[] {
  const carried = new Set(p.realizations.filter((r) => !r.example).map((r) => r.messageId));
  const onBus = new Set(p.messages.filter((m) => carried.has(m.id)).flatMap((m) => m.signalIds));
  const current = p.signals.filter((s) => !s.retiredBy);
  return [...current.filter((s) => onBus.has(s.id)), ...current.filter((s) => !onBus.has(s.id))];
}

export interface LayerLine {
  text: string;
  tone?: 'ok' | 'warn' | 'error';
}

/** What each layer says about one signal, from the project as it is now. */
export function linesFor(p: Project, signalId: string): Record<Layer['id'], LayerLine[]> | undefined {
  const trace = signalTrace(p, signalId);
  if (!trace) return undefined;
  const s = trace.signal;
  const missing = (text: string): LayerLine[] => [{ text, tone: 'warn' }];
  const must = [
    s.range && `range ${s.range}${s.unit ? ` ${s.unit}` : ''}`,
    s.onChange ? 'sent on every change' : s.rateHz && `updated at least ${s.rateHz} times a second`,
    s.latencyMs && `ready to send within ${s.latencyMs} ms`,
    s.endToEndMs && `used within ${s.endToEndMs} ms`,
  ].filter((x): x is string => !!x);
  const real = trace.implementations.filter((i) => !i.realization.example);
  const uses = trace.byPath;
  const at = (u: (typeof uses)[number]) => `${u.device}${u.path ? ` ${onWords(u.path)}` : ''}`;
  const required = uses.filter((u) => u.mapping?.requirement);
  const named = uses.filter((u) => u.mapping?.variable);
  return {
    logical: must.length ? must.map((text) => ({ text: text[0].toUpperCase() + text.slice(1) })) : missing('Nothing is stated yet beyond its name.'),
    physical: real.length ? real.map((i) => ({
      text: [`${i.bus.name}: ${i.sentHz !== undefined ? `${i.channel ? 'converted' : 'sent'} ${i.sentHz} times a second` : !i.channel ? 'no frame carries it' : i.continuous ? 'sent continuously' : 'its rate is not stated'}`, i.where, i.timing && outcomeText(i.timing)].filter(Boolean).join(' · '),
      tone: i.sentHz === undefined && !i.continuous ? 'warn' : i.rateOk === false ? 'error' : i.timing && outcomeTone(i.timing),
    })) : missing('Not on any bus yet.'),
    requirements: required.length
      ? [...required.map((u): LayerLine => ({ text: `${at(u)}: ${u.mapping!.requirement}` })), ...(required.length < uses.length ? missing(`${plural(uses.length - required.length, 'LRU')} without a requirement`) : [])]
      : missing('No LRU has entered a requirement for it.'),
    code: named.length
      ? [...named.map((u): LayerLine => ({ text: `${at(u)}: ${u.mapping!.variable}${u.mapping!.type ? `, ${u.mapping!.type}` : ''}${ownUnit(s, u.mapping) ? `, in ${ownUnit(s, u.mapping)}` : ''}` })), ...(named.length < uses.length ? missing(`${plural(uses.length - named.length, 'LRU')} without a variable`) : [])]
      : missing('No LRU has a variable for it.'),
  };
}
