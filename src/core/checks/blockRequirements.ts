import { ownersOf } from '../blocks/requirements';
import { blockById, blockPath, blocksOf } from '../blocks/find';
import type { Project, SoftwareBlock } from '../model/types';
import { list } from '../routing';
import { addressOf } from '../targets';
import { finding, rule } from './rule';
import type { FindingTarget } from './types';

/**
 * Requirements of blocks. What needs the requirement files is not here (`againstList` in core/blocks/requirements.ts): the
 * findings of a project must be the same on every computer.
 */

const named = (p: Project, b: SoftwareBlock): string => blockPath(p, b.id).join('.') || b.name;
const toBlock = (p: Project, b: SoftwareBlock): FindingTarget => ({ label: named(p, b), action: 'Open', screen: 'blocks', ...addressOf(p, 'blocks', b.id) });
const hasBlocks = ({ p }: { p: Project }): boolean => blocksOf(p).length > 0;

/** Only a Git merge can make two owners: the edits refuse it. */
export const blockRequirementOwner = rule({
  id: 'block-requirement-owner', says: 'No low-level requirement is owned by two blocks', applies: hasBlocks,
  check: ({ p }) => {
    const owned = [...new Set(blocksOf(p).flatMap((b) => (b.lowLevel ?? []).map((r) => r.id)))].sort();
    const findings = owned.flatMap((id) => {
      const owners = ownersOf(p, id);
      return owners.length < 2 ? [] : [finding('block-requirement-owner', id, {
        item: id, level: 'Error', where: 'blocks', devices: [],
        text: `The low-level requirement ${id} is owned by ${owners.length} blocks: ${list(owners.map((b) => named(p, b)))}. It has one owner. Take it away from all but one.`,
        evidence: owners.map((b) => b.id).sort().join(', '),
        targets: owners.map((b) => toBlock(p, b)),
      })];
    });
    return { findings, holds: !findings.length && owned.length > 0 };
  },
});

/** IDs count as written, and the files are not read here. So this is a warning: most likely one of them is a slip. */
export const blockRequirementCase = rule({
  id: 'block-requirement-case', applies: hasBlocks,
  check: ({ p }) => {
    const spellings = new Map<string, Set<string>>();
    for (const b of blocksOf(p)) {
      for (const r of b.lowLevel ?? []) {
        const key = r.id.toLowerCase();
        const held = spellings.get(key);
        if (held) held.add(r.id); else spellings.set(key, new Set([r.id]));
      }
    }
    return { findings: [...spellings].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([key, set]) => {
      const ids = [...set].sort();
      const owners = [...new Set(ids.flatMap((id) => ownersOf(p, id)))].sort((a, b) => (a.id < b.id ? -1 : 1));
      if (ids.length < 2 || owners.length < 2) return [];
      return [finding('block-requirement-case', key, {
        item: ids[0], level: 'Warning', where: 'blocks', devices: [],
        text: `${list(ids.map((id) => `${list(ownersOf(p, id).map((b) => named(p, b)))} owns ${id}`))}. These IDs differ only in upper and lower case, and count as two. If they are one requirement, correct the ID and keep one owner.`,
        evidence: `${ids.join(', ')}: ${owners.map((b) => b.id).join(', ')}`,
        targets: owners.map((b) => toBlock(p, b)),
      })];
    }) };
  },
});

/** A block that is not a parent owns at least one low-level requirement. A parent inside a parent with high-level ones has some too. */
export const blockRequirementNone = rule({
  id: 'block-requirement-none', applies: hasBlocks,
  check: ({ p }) => ({ findings: blocksOf(p).flatMap((b) => {
    const outer = b.parent === undefined ? undefined : blockById(p, b.parent);
    const text = b.kind !== 'parent' ? (b.lowLevel?.length ? undefined : `Block ${named(p, b)} owns no low-level requirement. Add those that it implements.`)
      : outer?.highLevel?.length && !b.highLevel?.length ? `No high-level requirement is allocated to block ${named(p, b)}. Block ${named(p, outer)} around it has some. Allocate those that it serves.` : undefined;
    return text === undefined ? [] : [finding('block-requirement-none', b.id, {
      item: named(p, b), level: 'Warning', where: 'blocks', devices: [], text,
      // Accepted for this block, whatever it is renamed to.
      evidence: b.kind,
      targets: [toBlock(p, b)],
    })];
  }) }),
});

export const blockRequirementRules = [blockRequirementOwner, blockRequirementCase, blockRequirementNone];
