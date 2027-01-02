import { blockById, blockOfPort, linesOf, portById } from '../../../core/blocks/find';
import { loops } from '../../../core/blocks/order';
import type { Project } from '../../../core/model/types';
import type { Finding } from '../../../core/checks/types';

/** The worst level of the findings that lead to a block of the screen Blocks, by the ID of the block. One of a port counts for its block. */
export function blockMarks(p: Project, findings: Finding[]): Map<string, 'Error' | 'Warning'> {
  const out = new Map<string, 'Error' | 'Warning'>();
  for (const f of findings) {
    if (f.level === 'Info') continue;
    for (const t of f.targets) {
      const id = t.screen === 'blocks' ? /^ICD-BLK-\d+/.exec(t.target?.item ?? t.target?.block ?? '')?.[0] : undefined;
      // A loop is said of one block, and marks all blocks in it.
      for (const b of id ? [id, ...(f.rule === 'block-loop' ? loopOf(p, id).blocks : [])] : []) if (out.get(b) !== 'Error') out.set(b, f.level);
    }
  }
  return out;
}

export interface LineMark { level: 'Error' | 'Warning'; id: string; /** What is wrong, in a word. */ word?: string }
const WORD: Record<string, string> = { 'block-loop': 'loop', 'block-rate': 'rates' };

/** The blocks of the loop that this one is in, and the lines that lead round in it. */
function loopOf(p: Project, blockId: string): { blocks: string[]; lines: string[] } {
  const parent = blockById(p, blockId)?.parent;
  const blocks = (parent === undefined ? undefined : loops(p, parent).find((group) => group.includes(blockId))) ?? [];
  const lines = !blocks.length ? [] : linesOf(p, parent!)
    .filter((l) => !l.call && !portById(p, l.to)?.delayed && blocks.includes(blockOfPort(l.from)!) && blocks.includes(blockOfPort(l.to)!))
    .map((l) => l.id);
  return { blocks, lines };
}

/** The findings that lead to a line, by the ID of the line, which is that of a port. A loop marks all its lines. The worst one of each. */
export function lineMarks(p: Project, findings: Finding[]): Map<string, LineMark> {
  const out = new Map<string, LineMark>();
  const put = (line: string, f: Finding) => {
    if (f.level !== 'Info' && out.get(line)?.level !== 'Error') out.set(line, { level: f.level, id: f.id, ...(WORD[f.rule] ? { word: WORD[f.rule] } : {}) });
  };
  for (const f of findings) {
    for (const t of f.targets) {
      if (t.screen !== 'blocks') continue;
      const item = t.target?.item;
      if (f.rule === 'block-loop' && item !== undefined) for (const line of loopOf(p, blockOfPort(item) ?? item).lines) put(line, f);
      else if (item?.includes('-P')) put(item, f);
    }
  }
  return out;
}
