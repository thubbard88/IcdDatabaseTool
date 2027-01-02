import { refusedName } from '../codeNames';
import { isCallMacro, isMacro } from './libraryMacros';
import type { BlockPort, SoftwareBlock } from '../model/types';

/**
 * The names that generated code cannot use for a block, a port, a type, a member, a value or a parameter. The generator asks
 * here, and so do the edits and Checks, so that a name that the editor takes is never the reason why a block is not generated.
 */

/** Why a call port cannot have this name, beside what holds for every name. */
export const callNameRefusal = (name: string): string | undefined => (isCallMacro(name) ? 'it is a macro of the C library on some systems' : undefined);

/** Windows keeps these for devices: no file can have one of them, with any ending and in any case. */
const DEVICES = /^(aux|con|prn|nul|(com|lpt)[1-9])$/i;

/**
 * Why generated C++ cannot use a name of a block, port, type, member or value, or undefined when it can. `file`: files have
 * the name too, as they have that of a block.
 */
export function cppNameRefusal(name: string, file = false): string | undefined {
  if (file && DEVICES.test(name)) return 'Windows can make no file with this name';
  const why = refusedName(name, true);
  if (why) return why;
  if (name.includes('__') || /^_[A-Z]/.test(name)) return 'C++ keeps such names for the compiler';
  return isMacro(name) ? 'it is a macro of the C++ library' : undefined;
}

const GENERATED = 'the generated code uses it';
/** What generated code says beside or inside the namespace of a block. */
const NOT_FOR_BLOCKS = new Set(['std', 'icd_blocks', 'types', 'calls', 'Block', 'In', 'Out', 'Inputs', 'Outputs', 'Parts', 'Signals', 'Last', 'Counters', 'Children']);
/** Why no block can have this name. Files have it too, and types.hpp and calls.hpp are files, so for those two in any case. */
export const blockNameFault = (name: string): string | undefined =>
  cppNameRefusal(name, true) ?? (NOT_FOR_BLOCKS.has(name) || ['types', 'calls'].includes(name.toLowerCase()) ? GENERATED : undefined);

/** Why no type can have this name. A type `types` would hide the namespace `types` from all types after it. */
export const typeNameFault = (name: string): string | undefined =>
  cppNameRefusal(name) ?? (['std', 'icd_blocks', 'icd_detail', 'types'].includes(name) ? GENERATED : undefined);

type Form = Pick<SoftwareBlock, 'kind' | 'parent' | 'source'>;
type Use = Pick<BlockPort, 'direction' | 'call'>;

/** What the class of a parent declares besides its ports, when it needs them. */
const PARENT = ['stateFault', 'Parts', 'Signals', 'Children', 'Last', 'Counters', 'parts_', 'signals_', 'children_', 'last_', 'counters_'];

/** The constant in the header of a code block with the time between two of its steps, in seconds. */
export const STEP_SECONDS = 'kStepSeconds';

/** Every name that the generated class `Block` of a block can declare, but for the port tag, the calls from outside, and what only a chart has for itself. */
export function declaredNames(block: Form): readonly string[] {
  if (block.kind === 'parent') return [...(block.parent === undefined ? ['Inputs', 'Outputs'] : ['In', 'Out']), 'Block', 'init', 'step', ...PARENT];
  return ['In', 'Out', 'Block', 'step', ...(block.kind === 'code' ? [STEP_SECONDS] : []), ...(block.kind === 'chart' ? ['stateFault'] : []), ...(block.kind === 'code' && block.source?.form !== 'class' ? [] : ['init'])];
}

/**
 * The names that a port of this block cannot have, as the code around it declares them (test/blocks/generate/portNames.test.ts
 * asks the compiler). A port with a value, and one that calls, is a member of a struct. It can have any of these names, also
 * that of its own struct, as no struct here has a constructor.
 */
export function takenNames(block: Form, { direction, call }: Use): readonly string[] {
  if (!call) return [];
  // A function: of the hand code, which derives from the class, or of the class of a root.
  if (direction === 'in' && (block.kind === 'code' || (block.kind === 'parent' && block.parent === undefined))) return [...new Set([...declaredNames(block), 'init'])];
  // No call port is named as a function that each block has (section 6).
  return ['init', 'step'];
}

/** Why a parameter of this call port cannot have this name. In the function of a root for a call from outside it would hide the member through which the call goes on. */
export const parameterNameFault = (block: Form, { direction }: Use, name: string): string | undefined =>
  cppNameRefusal(name) ?? (name === 'parts_' && direction === 'in' && block.kind === 'parent' && block.parent === undefined ? GENERATED : undefined);

/** Why the generated code cannot have a port with this name, as a sentence. Undefined when it can, as far as C++ takes the name. */
export function takenRefusal(block: Form, name: string, port: Use): string | undefined {
  if (!takenNames(block, port).includes(name)) return undefined;
  return `A call port cannot have the name ${name} here, as the generated code uses it. Give it another name.`;
}
