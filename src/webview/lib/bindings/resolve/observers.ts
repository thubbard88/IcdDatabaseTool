import type { Configuration, Target } from '../../../model/types';
import type { Add } from './diagnostics';

/**
 * Step 9 is not made yet (issue #291): it is to take the observers that the configuration lists and give their
 * observations. Until then each is said to be not worked out, so that nobody takes silence for a yes.
 */
export function observe(c: Configuration, targets: Target[], add: Add): { observations: never[]; observersReady: boolean } {
  const names = new Map(targets.map((t) => [t.id, t.name]));
  for (const id of c.observers ?? []) {
    add({ code: 'observers-not-worked-out', level: 'not-checked', record: c.id, target: id, message: `What ${names.get(id) ?? id} records is not worked out yet. Check it by hand.` });
  }
  return { observations: [], observersReady: !c.observers?.length };
}
