import { DIAGRAMS } from '../logic/diagrams';
import { filesOfBlocks, projectOf } from './logicModels';
import { blockId } from './programs';

/** The generated files of the logic cases of test/cpp, for scripts/logicBlockCpp.mjs. */

const CASES: Record<string, () => Record<string, string>> = {
  // The diagrams of two traces, with the rows of main.cpp.
  'cases/logic-monitor': () => filesOfBlocks(projectOf([
    { name: 'fault_monitor', logic: DIAGRAMS['fault-monitor'], dt: 0.5 },
    { name: 'guard_overflow', logic: DIAGRAMS['guard-overflow'], dt: 1 },
  ]), [blockId(1), blockId(2)]),
};

export const filesOf = (name: string): Record<string, string> | undefined => CASES[name]?.();
