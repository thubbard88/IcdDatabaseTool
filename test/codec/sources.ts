import { named } from '../../src/storage/names';
import { keptDesign, readDesign, withDesign } from '../../src/storage/records';
import { setFrameFor } from '../../src/webview/lib/frameReach';
import { release } from '../../src/webview/lib/instances/revisions';
import type { InstanceDesign, Setting } from '../../src/webview/lib/instances/types';
import type { SettingValues } from '../../src/webview/lib/instances/values';
import { sampleProject } from '../../src/webview/model/sample';
import { redundantExample } from '../../src/webview/model/sampleRedundant';
import type { Project } from '../../src/webview/model/types';
import { copy, done, threeAdcs } from '../instances/fixtures';

/** Three LRUs that send one definition, with all recorded that a codec needs. */

function recorded(base: Project, from: InstanceDesign): Project {
  const d = copy(from);
  const revision = d.definitions[0].revisions[0];
  for (const f of revision.encodings.flatMap((e) => e.frames)) Object.assign(f.layout!, { byteOrder: 'little', bitNumbering: 'lsb0' });
  const { released } = revision;
  if (!released) return named(withDesign(base, d));
  // Released with it, as if it had been there from the start.
  Object.assign(revision, { state: 'working', released: undefined });
  return named(withDesign(base, done(release(d, revision.id, released.by, released.date))));
}

/** The example with redundant LRUs: each on a bus of its own, with the same frame ID. */
export function onThreeBuses(): Project {
  const p = redundantExample();
  const q = recorded(p, keptDesign(p));
  return { ...q, committed: readDesign(keptDesign(q)) };
}

/** All on one bus. */
export function onOneBus(ids = ['0x18F', '0x190', '0x191']): Project {
  const s = threeAdcs({ shared: true, released: false, configurable: ['address', 'rate', 'layout'] });
  let p = recorded(sampleProject(), s.d);
  s.messages.forEach((id, i) => { if (ids[i] !== '0x18F') p = setHere(p, i, 'address', { address: ids[i] }); });
  return p;
}
/** Sets something for one of the three, and not for the others. */
export const setHere = (p: Project, i: number, setting: Setting, values: SettingValues): Project => setFrameFor(p, p.realizations[i].frames[0].id, setting, true, values);

/** On one bus, where ADC-C has a rate and a layout of its own: half the scale, with airspeed and altitude in each other's place. */
export function oneDiffers(): Project {
  const p = onOneBus();
  const f = p.realizations[1].frames[0];
  const layout = copy(f.layout!);
  const [cas, alt] = layout.fields;
  [cas.start, alt.start] = [alt.start, cas.start];
  Object.assign(cas.code!, { scale: 0.03125 });
  return setHere(setHere(p, 1, 'layout', { layout }), 1, 'rate', { rateHz: 20 });
}
