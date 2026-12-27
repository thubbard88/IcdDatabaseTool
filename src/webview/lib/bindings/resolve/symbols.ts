import type { SymbolList } from '../../../../core/model/types';
import { judge } from '../symbols';
import type { Use } from './collisions';
import type { Add } from './diagnostics';

/** Every name that is written or read, against the list of names of its endpoint, where it has one. */
export function checkSymbols(uses: Use[], lists: readonly SymbolList[], add: Add): void {
  if (!lists.length) return;
  const byTarget = new Map(lists.map((x) => [x.id, x]));
  for (const u of uses) {
    const list = byTarget.get(u.target.id);
    if (!list) continue;
    for (const x of judge(list, [u.name], u.type, u.access === 'write')) {
      add({ code: x.code, level: 'warning', record: u.record, ...u.cell, target: u.target.id, name: u.name, message: `${u.what} in ${u.target.name} ${x.text}` });
    }
  }
}
