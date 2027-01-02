import { faultsInLogic, ofKind } from '../blocks/inside';
import { blockFindings } from './ofBlock';
import { finding, rule } from './rule';

/** Logic blocks: the faults of src/core/blocks/logic/rules.ts. docs/design/software-blocks-logic.md has the rules by number. */

const logic = rule({
  id: 'logic',
  applies: ({ p }) => ofKind(p, 'logic').length > 0,
  check: ({ p }) => ({ findings: ofKind(p, 'logic').flatMap((b) => blockFindings(p, b, faultsInLogic(p, b)).map((x) => finding('logic', ...x))) }),
});

export const logicRules = [logic];
