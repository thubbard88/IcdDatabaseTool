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

/** FCC-A of the sample, by its permanent ID. */
const FCC_A = 'ICD-DEV-0004';

/** The same, and the port pitch is bound to a signal in its unit that the LRU receives. So it has no error, and can be released. */
export function releasableBlocks(over: Project): Project {
  const p = withRatesMarked(over);
  const message = p.messages.find((m) => m.name === 'SurfacePos_Left')!;
  const [exec, ...rest] = p.blocks!;
  const [pitch, ...others] = exec.ports;
  const icd = [{ ...pitch.icd![0], lru: FCC_A, signal: message.signalIds[0], message: message.id }];
  return { ...p, blocks: [{ ...exec, lrus: [FCC_A], ports: [{ ...pitch, icd }, ...others] }, ...rest] };
}
