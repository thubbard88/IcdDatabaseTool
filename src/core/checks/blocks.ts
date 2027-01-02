import { blockById } from '../blocks/find';
import { faultsOf, type BlockRule } from '../blocks/faults';
import type { Project } from '../model/types';
import { addressOf } from '../targets';
import { finding, rule, type Rule } from './rule';
import type { FindingTarget } from './types';

/** The software model. What is wrong is worked out in blocks/faults.ts, which the generator asks too. */

function open(p: Project, label: string, at: string | undefined): FindingTarget {
  const address = at === undefined ? {} : addressOf(p, 'blocks', at);
  // A block whose parent is gone has nothing to open around it.
  const { block, ...rest } = address.target ?? {};
  const target = block !== undefined && !blockById(p, block) ? rest : address.target;
  return { label, action: 'Open', screen: 'blocks', ...(target ? { target } : {}) };
}

const blockRule = (id: BlockRule): Rule => rule({
  id,
  applies: ({ p }) => !!(p.blocks?.length || p.blockTypes?.length),
  check: ({ p }) => ({
    findings: faultsOf(p).filter((f) => f.rule === id).map((f) => finding(id, f.about, {
      item: f.item, level: f.level, text: f.text, where: 'blocks', devices: [], targets: [open(p, f.item, f.at)],
    })),
  }),
});

/** In the order of the report. The type check holds this complete: a kind of fault without a rule would never be shown. */
const ALL: Record<BlockRule, true> = {
  'block-parent': true, 'block-kind': true, 'block-name': true, 'block-type': true, 'block-line-place': true, 'block-port-line': true, 'block-line-type': true,
  'block-loop': true, 'block-order': true, 'block-rate': true, 'block-port-unread': true, 'block-source': true, 'block-empty': true,
};

export const blockRules: readonly Rule[] = (Object.keys(ALL) as BlockRule[]).map(blockRule);
