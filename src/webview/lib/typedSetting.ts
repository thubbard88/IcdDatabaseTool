import type { Project } from '../../core/model/types';
import { setBusSetting } from './busEdit';
import { defaultsOf, settingProblem, valueOf } from '../../core/protocols';
import { askUnit, lostUnit } from '../../core/protocols/read';
import type { BusView } from '../../core/protocols/types';

/** A speed that somebody types, for a bus. What a file holds is read as before: this is only for typing. */

/** Whether the speed has to be asked back. A baud rate is a number of its own, such as 300. */
function asksUnit(protocol: string, label: string, text: string): boolean {
  const rate = valueOf(defaultsOf(protocol))?.rateLabel;
  return label === rate && rate !== 'Baud rate' && lostUnit(text);
}

/** `settingProblem` for what somebody types: a speed with no unit is asked back. */
export const typedProblem = (bus: BusView, label: string, text: string): string | undefined =>
  (asksUnit(bus.protocol, label, text) ? askUnit(text) : settingProblem(bus, label, text));

/** A setting as it is being typed. A speed with no unit is kept as text and is not taken as bit/s. */
export function typeBusSetting(p: Project, busName: string, label: string, value: string): Project {
  const q = setBusSetting(p, busName, label, value);
  return { ...q, buses: q.buses.map((b) => (b.name === busName && asksUnit(b.protocol, label, value) ? { ...b, bitRate: undefined } : b)) };
}
