import { faultsOf, type BlockRule } from '../blocks/faults';
import { blockById, blockPath, blocksOf, rootOf } from '../blocks/find';
import { errorOf } from '../blocks/generate/errors';
import { glueRefusal } from '../blocks/generate/glue';
import { headerRefusal, leftOutOf } from '../blocks/generate/header';
import type { Project, SoftwareBlock } from '../model/types';
import { addressOf } from '../targets';
import { finding, rule, type Rule } from './rule';
import type { FindingTarget } from './types';

/** The software model. What is wrong is worked out in blocks/faults.ts, which the generator asks too. */

const open = (p: Project, label: string, at: string | undefined): FindingTarget => ({ label, action: 'Open', screen: 'blocks', ...(at === undefined ? {} : addressOf(p, 'blocks', at)) });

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

/** What only the generator can tell, of a block header or of the calling code. It is asked itself, so that the rule is in one place. */
const blockCode = rule({
  id: 'block-code',
  applies: ({ p }) => !!p.blocks?.length,
  check: ({ p }) => {
    // With a block whose parent is gone, which only damaged data has, lines lead to nothing. block-parent says that.
    if (faultsOf(p).some((f) => f.rule === 'block-parent')) return { findings: [] };
    const all = blocksOf(p).filter((b) => blockById(p, b.id) === b);
    const rootId = (b: SoftwareBlock) => rootOf(p, b.id)?.id;
    // An error keeps the whole program from being generated. Until it is mended, the generator would only say what follows from it.
    const broken = new Set(all.filter((b) => errorOf(p, b) !== undefined).map(rootId));
    const sound = all.filter((b) => !broken.has(rootId(b)));
    const left = leftOutOf(p, (b) => errorOf(p, b));
    return { findings: sound.flatMap((b) => {
      const item = blockPath(p, b.id).join('/');
      const why = headerRefusal(p, b);
      const text = why !== undefined ? `Block ${item} is not generated. ${why}` : b.kind === 'parent' && !left.has(rootId(b)!) ? glueRefusal(p, b.id) : undefined;
      return text === undefined ? [] : [finding('block-code', b.id, { item, level: 'Error', text, where: 'blocks', devices: [], targets: [open(p, item, b.id)] })];
    }) };
  },
});

export const blockRules: readonly Rule[] = [...(Object.keys(ALL) as BlockRule[]).map(blockRule), blockCode];
