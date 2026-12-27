import type { Project } from './model/types';
import { estimateBasis } from './busBound';
import { coefficient, delaySteps, partOf, plain, TERMS, type DelayPart, type PartValue } from './delayModel';
import type { ReceiverDelay } from './endToEndDelay';
import { frameAddress } from './frames';
import type { Target } from '../webview/lib/router';
import { realizationsOn } from './routing';
import { methodLabel } from './sampling';
import { refOf } from './timingSelection';
import type { ScreenId } from './checks';

/**
 * The delay of one path as a budget: what each term takes of it, and what the
 * term rests on. It works nothing out. Every figure comes from the delay model,
 * so it is the figure of the latency report too.
 */

/** One number a term is worked out from, and where it is set. */
export interface BudgetInput {
  label: string;
  /** With its unit. Undefined when it is not known. */
  value?: string;
  /** Said in place of the value: "Not configured". */
  none?: string;
  /** Where the value comes from. */
  source: string;
  edit: { to: ScreenId; param?: string; target?: Target; label: string };
}

export interface Contribution {
  part: DelayPart;
  label: string;
  value: PartValue;
  /** Where the figure comes from, in a few words. */
  source: string;
  equation: string;
  /** The equation with the numbers of this path, or what is missing from it. */
  worked: string;
  /** Taken for granted, or not counted here. */
  assumption: string;
  inputs: BudgetInput[];
}

const PARTS: DelayPart[] = ['specified', 'access', 'frame', 'receive', 'method'];

export function budgetOf(p: Project, r: ReceiverDelay): Contribution[] {
  const { path, receiver, sampling: s } = r;
  const { signal, message, bus, frame, realization, bound } = path;
  const at: Target = { ...refOf(r) };
  const specification = { to: 'signals' as const, param: signal.id, label: `Edit ${signal.name}` };
  const onFrame = (label: string) => ({ to: 'messages' as const, param: message.id, target: at, label });
  const onBus = { to: 'buses' as const, param: bus.name, label: `Edit ${bus.name}` };
  const onReceiver = { to: 'devices' as const, param: receiver, target: { receiver }, label: `Edit the sampling of ${receiver}` };
  const steps = new Map(delaySteps(r));
  const frames = realizationsOn(p, bus.name).reduce((n, x) => n + x.frames.length, 0);
  const address = frameAddress(bus, frame);
  const k = s.choice.method?.delay;
  const methodWrong = !!s.choice.method && !s.methodMs;

  const frameRate: BudgetInput = { label: 'Frame rate', value: `${frame.rateHz} Hz, so Tf = ${plain(path.periodMs)} ms`, source: `Frame ${frame.id} of ${realization.id}`, edit: onFrame('Edit the frame') };
  const bitRate: BudgetInput = { label: 'Bit rate', value: `${bus.bitRate} bit/s`, source: `Settings of ${bus.name}`, edit: onBus };
  const receiverRate: BudgetInput = {
    label: 'Receiver sample rate', value: s.rateHz === undefined ? undefined : `${s.rateHz} Hz, so Tr = ${plain(s.sampleMs!.worst)} ms`, none: s.rateInvalid ? 'Invalid input' : 'Not configured', source: `Sampling of ${receiver}`, edit: onReceiver,
  };

  const parts: Record<DelayPart, Omit<Contribution, 'part' | 'label' | 'value'>> = {
    specified: {
      source: 'Signal specification',
      equation: 'D, as it is stated for the signal',
      worked: steps.get('Specified delay')!,
      assumption: 'Source processing and the wait in the output buffer for the next transmission are both inside it, so neither has a line of its own. Nominal is taken to be the same as slowest.',
      inputs: [{ label: TERMS.specified.label, value: r.specifiedMs === undefined ? undefined : `${r.specifiedMs} ms`, none: 'Not set', source: `Specification of ${signal.name}`, edit: specification }],
    },
    access: {
      source: r.byEstimate ? 'Estimate from the frames on the bus' : bound.status === 'overload' ? 'Frames on the bus' : 'Bound from the frames on the bus',
      equation: path.alone ? 'Zero, or the jitter of the frame' : 'Slowest time on the bus − transmission of this frame',
      worked: r.busMs && !path.alone ? `${plain(r.busMs.worst)} − ${plain(r.frameMs)} = ${plain(r.accessMs!.worst)} ms` : steps.get('Wait for the bus')!,
      assumption: bound.status === 'bounded' ? (path.alone ? `Nothing else is sent on ${bus.name}.` : 'A proven bound for a bus without errors: the order of the frames on the bus is known. Nominal is zero, for a free bus.')
        : bound.status === 'overload' ? bound.reason : `${estimateBasis(bound)} ${bound.reason} Nominal is zero, for a free bus.`,
      inputs: [
        { label: 'Frames on the bus', value: String(frames), source: bus.name, edit: { ...onBus, label: `Open ${bus.name}` } },
        { label: 'Frame ID or place', value: address || undefined, none: 'Not set', source: `Frame ${frame.id} of ${realization.id}`, edit: onFrame('Edit the frame') },
        ...(frame.jitterMs === undefined ? [] : [{ label: 'Jitter', value: `${frame.jitterMs} ms`, source: `Frame ${frame.id} of ${realization.id}`, edit: onFrame('Edit the frame') }]),
        bitRate,
      ],
    },
    frame: {
      source: 'Frame and bus',
      equation: 'Bits / bit rate, for each rate the frame uses',
      worked: steps.get('Transmission Time')!,
      assumption: `${path.frameBits} bits on the wire, with everything ${bus.protocol} adds to the payload.`,
      inputs: [
        { label: 'Payload', value: frame.payloadBytes === undefined ? 'Set by the protocol' : `${frame.payloadBytes} ${frame.payloadBytes === 1 ? 'byte' : 'bytes'}`, source: `Frame ${frame.id} of ${realization.id}`, edit: onFrame('Edit the frame') },
        bitRate,
      ],
    },
    receive: {
      source: 'Receiver configuration',
      equation: 'Tr = 1000 / receiver sample rate',
      worked: steps.get('Receiver period')!,
      assumption: 'The two LRUs are not synchronised, so a frame can arrive just after a reading. Slowest is one whole period, nominal is half of it.',
      inputs: [receiverRate],
    },
    method: {
      source: 'Receiver configuration',
      equation: 'k × (Tf + Tr)',
      worked: steps.get('Reconstruction')!,
      assumption: 'k is the delay coefficient of the sampling method, in samples. The two LRUs are not synchronised, so two values it uses can be Tf + Tr apart at slowest, and are the larger of the two apart on average. A method that holds the last value adds nothing.',
      inputs: [
        { label: 'Sampling method', value: s.methodMs && k ? `${methodLabel(s.choice)}, k = ${coefficient(k.worst)} at slowest` : undefined, none: methodWrong ? 'Invalid input' : methodLabel(s.choice), source: methodWrong ? 'Sampling methods of the project' : `Sampling of ${receiver}`, edit: methodWrong ? { to: 'timing', param: signal.id, target: { ...at, tab: 'sampling' }, label: 'Correct the sampling method' } : onReceiver },
        ...(k?.worst === 0 ? [] : [frameRate, receiverRate]),
      ],
    },
  };
  return PARTS.map((part) => ({ part, label: TERMS[part].label, value: partOf(r, part), ...parts[part] }));
}

/** The inputs without which the total is not complete. */
export const missingInputs = (budget: Contribution[]): BudgetInput[] =>
  [...new Map(budget.filter((c) => 'none' in c.value && c.value.none !== 'No limit').flatMap((c) => c.inputs.filter((i) => i.value === undefined)).map((i) => [i.label, i])).values()];

/** The sum of the terms with its numbers: "20 + 1 + 0.27 + 20 + 0 = 41.27 ms, by estimate". */
export const sumText = (r: ReceiverDelay): string => new Map(delaySteps(r)).get('End-to-end delay')!;
