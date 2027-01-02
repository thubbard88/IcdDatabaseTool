import { portById } from '../blocks/find';
import { logicOf } from '../blocks/logic/record';
import { logicFaults, type LogicFault } from '../blocks/logic/rules';
import { stepTimeOf } from '../blocks/order';
import { isWrongEnumeration, typeById } from '../blocks/types';
import type { BlockType, Project, SoftwareBlock } from '../model/types';
import { blockFindings, ofKind, rateIsSaid, twinIsSaid } from './ofBlock';
import { finding, rule } from './rule';

/** Logic blocks: the faults of src/core/blocks/logic/rules.ts. docs/design/software-blocks-logic.md has the rules by number. */

const ofNumbers = ({ kind }: BlockType) => kind === 'enum';

/** One cause gives one finding, and these are said by checks/blocks.ts. */
function saidElsewhere(p: Project, b: SoftwareBlock, { kind, about: [id] }: LogicFault): boolean {
  if (kind === 'no-rate') return rateIsSaid(p, b);
  // Nothing is drawn yet: block-empty.
  if (kind === 'no-line') return !b.logic?.elements.length && b.ports.every((x) => x.direction === 'in' || x.from === undefined);
  if (kind === 'same-id') return twinIsSaid(b, id);
  if (kind === 'element-type') {
    const type = b.logic?.elements.find((e) => e.id === id)?.type;
    return !!type && isWrongEnumeration(p, type);
  }
  if (kind !== 'port-type') return false;
  // No type, one that is gone, a wrong enumeration or a wrong length: block-type. A struct is right, and only not for a logic block.
  const own = typeById(p, portById(p, id)?.type?.base ?? '');
  return !own || ofNumbers(own);
}

const logic = rule({
  id: 'logic',
  applies: ({ p }) => ofKind(p, 'logic').length > 0,
  check: ({ p }) => ({ findings: ofKind(p, 'logic')
    .flatMap((b) => blockFindings(p, b, logicFaults(logicOf(p, b.id), stepTimeOf(p, b.id)).filter((f) => !saidElsewhere(p, b, f))).map((x) => finding('logic', ...x))) }),
});

export const logicRules = [logic];
