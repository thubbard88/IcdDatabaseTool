import type { Project } from '../../src/core/model/types';
import { BLOCK, PORT, withBlocks } from './fixture';

/**
 * The program of `withBlocks` without a finding at a line or at monitor, for tests of the screen that are not about those: the two
 * lines from the slow monitor are marked as rate changes, and monitor and modes have a low-level requirement each.
 * Warnings about out ports that nothing reads are left.
 */
export function withRatesMarked(over?: Project): Project {
  const p = withBlocks(over);
  return {
    ...p,
    blocks: p.blocks!.map((b) => ({
      ...b,
      ...(b.id === BLOCK.monitor || b.id === BLOCK.modes ? { lowLevel: [{ id: b.id === BLOCK.monitor ? 'LLR-2' : 'LLR-3', title: 'Watch the altitude' }] } : {}),
      ports: b.ports.map((x) => (x.id === PORT.execAlarm || x.id === PORT.modesAlarm ? { ...x, rateChange: true } : x)),
    })),
  };
}
