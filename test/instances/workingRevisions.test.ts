import { expect, it } from 'vitest';
import { workingRevisionsInUse } from '../../src/webview/lib/instances/decisions';
import { addDefinition } from '../../src/webview/lib/instances/revisions';
import { publishDefinition } from '../../src/webview/lib/instances/installations';
import { done, threeAdcs } from './fixtures';

it('names the working revisions that are shared, and not the definition that one message has for itself', () => {
  const s = threeAdcs({ released: false });
  let d = done(addDefinition(s.d, { name: 'Own', subsystemId: s.d.definitions[0].revisions[0].subsystemId, signalIds: [s.d.signals[0].id], requirements: [], encodings: [] }, '1', s.newId));
  const own = d.definitions.at(-1)!.revisions[0].id;
  d = done(publishDefinition(d, s.fccs[0], own, s.newId));
  expect(workingRevisionsInUse(d).revisions).toEqual([s.definition, s.interface]);
  // A second LRU sends it, so a change of it reaches both.
  d = done(publishDefinition(d, s.fccs[1], own, s.newId));
  expect(workingRevisionsInUse(d).revisions).toEqual([s.definition, own, s.interface]);
});
