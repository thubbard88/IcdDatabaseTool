import { requiredDeliveries, type Deliveries } from '../deliveries';
import { neededOn, type Needed } from '../expected/limits';
import { frameName, frameSignals, type Membership } from '../frames';
import { shownFindings, usesInstances, type ShownFinding } from '../instances/shown';
import type { InstanceDesign } from '../instances/types';
import { explainIssue } from '../interfaces';
import type { Bus, Frame, Project, Realization } from '../model/types';
import { withBusTypes } from '../protocols';
import { busByName, routingIssues, signalById, type RoutingIssue } from '../routing';
import { sourceLoss, type NeedResult } from '../sourceLoss';
import { realizationText } from '../sources';
import { designOfStored, keptToShow } from '../stored/records';

/** A frame with what every finding about it says. */
export interface FrameAt {
  r: Realization;
  f: Frame;
  bus?: Bus;
  /** What it is a frame of: "AirData_Status on CAN-A". */
  item: string;
  /** "label 206", or "" for one without a name. */
  name: string;
  /** "Label 206: ", to begin a text with. */
  at: string;
}
/** A frame that is sent, with the signals that it is known to carry and what its receivers need of each. */
export interface SentFrame extends FrameAt { carries: Membership; needed: Needed[] }

/**
 * What the rules read of one version of a project, beside the project itself. Several of them need each part, so it is
 * worked out once, when the first one asks. Nobody changes what is given here.
 */
export interface Analysis {
  readonly p: Project;
  /** Every frame, in the order of the project, examples too. */
  readonly frames: readonly FrameAt[];
  /** What is sent, by realization: no examples. */
  readonly sent: readonly { r: Realization; frames: readonly SentFrame[] }[];
  /** What has to arrive where, and whether it does, with the delays that this rests on. */
  readonly required: Deliveries;
  /** What does not go right in Routing, with what to do about it. */
  readonly routing: readonly RoutingIssue[];
  /** Whether each LRU has the independent sources that it needs, one for each need of the design, in its order. */
  readonly sources: readonly NeedResult[];
  /** Findings about definitions, descriptions and installed LRUs. None in a project from before these. */
  readonly instances: readonly ShownFinding[];
  /** The definitions, descriptions and installed LRUs themselves. Undefined in a project from before these. */
  readonly design: InstanceDesign | undefined;
}

function framesOf(p: Project): FrameAt[] {
  return p.realizations.flatMap((r) => r.frames.map((f) => {
    const bus = busByName(p, r.bus);
    const name = frameName(bus, f);
    return { r, f, bus, item: realizationText(p, r), name, at: name ? `${name[0].toUpperCase() + name.slice(1)}: ` : '' };
  }));
}

function sentOf(p: Project, frames: readonly FrameAt[]): Analysis['sent'] {
  const by = new Map(p.realizations.filter((r) => !r.example).map((r): [Realization, FrameAt[]] => [r, []]));
  for (const x of frames) by.get(x.r)?.push(x);
  return [...by].map(([r, mine]) => {
    const needs = neededOn(p, r);
    return { r, frames: mine.map((x) => { const carries = frameSignals(p, r, x.f); return { ...x, carries, needed: carries.signalIds.flatMap((id) => { const s = signalById(p, id); return s ? [needs(s)] : []; }) }; }) };
  });
}

/**
 * The analysis of a version of a project, in which nothing is worked out yet. It lasts for one run of the checks: a large project
 * takes tens of megabytes here, and the report is what is kept (core/shared.ts). A caller that has the deliveries gives them.
 */
export function analyse(p: Project, deliveries?: Deliveries): Analysis {
  const made: Partial<Record<keyof Analysis, unknown>> = {};
  /** With the bus types of the project, whoever asks. */
  const get = <T,>(key: keyof Analysis, make: () => T): T => { if (!(key in made)) made[key] = withBusTypes(p.busTypes, make); return made[key] as T; };
  return {
    p,
    get frames() { return get('frames', () => framesOf(p)); },
    get sent() { return get('sent', () => sentOf(p, this.frames)); },
    get required() { return get('required', () => deliveries ?? requiredDeliveries(p)); },
    get routing() { return get('routing', () => routingIssues(p).map((i) => explainIssue(p, i))); },
    get sources() { return get('sources', () => sourceLoss(p, p.sourceNeeds ?? [])); },
    // Without records it is a copy to calculate with, or as from before there were any.
    get instances() { return get('instances', () => (this.design ? shownFindings(p, this.design) : [])); },
    get design() { return get('design', () => (p.records && usesInstances(p.records) ? designOfStored(keptToShow(p)) : undefined)); },
  };
}
