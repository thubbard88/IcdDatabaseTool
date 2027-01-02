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

/** The findings that lead to a line, by the ID of the line, which is that of a port. The worst one of each. */
export function lineMarks(findings: Finding[]): Map<string, { level: 'Error' | 'Warning'; id: string }> {
  const out = new Map<string, { level: 'Error' | 'Warning'; id: string }>();
  for (const f of findings) {
    if (f.level === 'Info') continue;
    for (const t of f.targets) {
      const item = t.screen === 'blocks' ? t.target?.item : undefined;
      if (item?.includes('-P') && out.get(item)?.level !== 'Error') out.set(item, { level: f.level, id: f.id });
    }
  }
  return out;
}
