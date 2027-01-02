import type { Definition } from '../definition';
import { abs } from './abs';
import { add } from './add';
import { and } from './and';
import { compare } from './compare';
import { constant } from './constant';
import { edge } from './edge';
import { latch } from './latch';
import { max } from './max';
import { min } from './min';
import { multiply } from './multiply';
import { nand } from './nand';
import { negate } from './negate';
import { nor } from './nor';
import { not } from './not';
import { nxor } from './nxor';
import { offDelay } from './off-delay';
import { onDelay } from './on-delay';
import { or } from './or';
import { select } from './select';
import { subtract } from './subtract';
import { unitDelay } from './unit-delay';
import { xor } from './xor';

/** The closed list, in the order of the palette. Nothing is added without a decision of the owner. All else reads this list. */
export const ELEMENTS = [
  and, or, xor, nand, nor, nxor, not,
  compare,
  select, constant,
  latch, edge, onDelay, offDelay, unitDelay,
  add, subtract, negate, abs, min, max, multiply,
] as const;

type OptionsOf<D> = D extends Definition<infer O> ? O : never;
/** The kind of each element with its options. */
export type ElementOptions = OptionsOf<(typeof ELEMENTS)[number]>;

const BY_KIND = new Map<string, Definition<ElementOptions>>(ELEMENTS.map((e) => [e.kind, e as Definition<ElementOptions>]));

/** Nothing for a kind that is not on the list, which data written by hand can have. */
export const definitionOf = (e: { kind: string }): Definition<ElementOptions> | undefined => BY_KIND.get(e.kind);
