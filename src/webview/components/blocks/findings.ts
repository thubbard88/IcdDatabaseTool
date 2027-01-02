import type { Finding } from '../../../core/checks/types';

/** The worst level of the findings that lead to a block of the screen Blocks, by the ID of the block. One of a port counts for its block. */
export function blockMarks(findings: Finding[]): Map<string, 'Error' | 'Warning'> {
  const out = new Map<string, 'Error' | 'Warning'>();
  for (const f of findings) {
    if (f.level === 'Info') continue;
    for (const t of f.targets) {
      const id = t.screen === 'blocks' ? /^ICD-BLK-\d+/.exec(t.target?.item ?? t.target?.block ?? '')?.[0] : undefined;
      if (id && out.get(id) !== 'Error') out.set(id, f.level);
    }
  }
  return out;
}
