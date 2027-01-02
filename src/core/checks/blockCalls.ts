import { callCircles, callsOf, type Call } from '../blocks/calls';
import { blockById, blocksOf } from '../blocks/find';
import { rateOf, ratesDiffer } from '../blocks/order';
import type { BlockPort, Project, SoftwareBlock } from '../model/types';
import { list } from '../routing';
import { addressOf } from '../targets';
import { finding, rule, type Rule } from './rule';
import type { Finding } from './types';

/**
 * The call ports of the software model. That the two ends of a call line differ is `block-line-type`, and a line that cannot
 * be is `block-line-place`, as for every line.
 */

/** A few of them, so that a sentence stays short. */
const few = (names: string[], most = 5): string => list(names.length > most ? [...names.slice(0, most), `${names.length - most} more`] : names);

function find(p: Project): Finding[] {
  const out: Finding[] = [];
  const say = (level: 'Error' | 'Warning', about: string, item: string, text: string, at: string) =>
    out.push(finding('block-call', about, { item, level, text, where: 'blocks', devices: [], targets: [{ label: item, action: 'Open', screen: 'blocks', ...addressOf(p, 'blocks', at) }] }));
  const dotted = (b: SoftwareBlock, port: BlockPort) => `${b.name}.${port.name}`;
  const calls = callsOf(p);
  /** The ports that a call line ends at, or goes through. */
  const called = new Set<string>(blocksOf(p).flatMap((b) => b.ports.flatMap((x) => (x.calls === undefined ? [] : [x.calls]))));

  for (const b of blocksOf(p)) {
    const ports = b.ports.filter((x) => x.call);
    if (!ports.length) continue;
    // A drawn block is generated, so nothing in it can call or answer.
    if (b.kind === 'chart' || b.kind === 'logic') {
      for (const x of ports) say('Error', x.id, dotted(b, x), `Block ${b.name} is a ${b.kind} block, so it cannot have the call port ${x.name}. Remove the port.`, x.id);
      continue;
    }
    // What a root has without a line leaves the program, or comes from outside. Of a block whose parent is gone, that is said.
    const inner = b.parent !== undefined && !!blockById(p, b.parent);
    for (const x of ports) {
      if (x.direction === 'in' && b.kind === 'code' && b.source?.form !== 'class') {
        say('Error', x.id, dotted(b, x), `Only a class block can provide a call, such as ${dotted(b, x)}. Make ${b.name} a class block, or remove the port.`, x.id);
      }
      if (!inner || x.calls !== undefined) continue;
      if (x.direction === 'out') {
        say('Error', x.id, dotted(b, x), `The call port ${dotted(b, x)} has no line. Draw a call line from it to the block that provides the call.`, x.id);
      } else if (b.kind === 'parent') {
        // Without a caller nothing is missing in the program yet.
        say(called.has(x.id) ? 'Error' : 'Warning', x.id, dotted(b, x), `No block inside ${b.name} answers the call ${dotted(b, x)}. Draw a call line from it to the block inside that provides it.`, x.id);
      }
    }
  }

  const byProvider = new Map<SoftwareBlock, Call[]>();
  for (const c of calls) {
    const held = byProvider.get(c.provider);
    if (held) held.push(c); else byProvider.set(c.provider, [c]);
  }
  for (const [provider, all] of byProvider) {
    /** By rate: the names of the blocks that call at it. */
    const rates: [number, Set<string>][] = [];
    for (const c of all) {
      const rate = rateOf(p, c.caller.id);
      if (rate === undefined) continue;
      const held = rates.find(([other]) => !ratesDiffer(rate, other));
      if (held) held[1].add(c.caller.name); else rates.push([rate, new Set([c.caller.name])]);
    }
    if (rates.length < 2) continue;
    const words = rates.sort(([a], [b]) => b - a).map(([rate, names]) => `at ${rate} Hz by ${few([...names].sort())}`);
    say('Warning', `${provider.id}/rates`, provider.name, `Block ${provider.name} keeps its state between calls, and is called ${few(words)}. Check that it is right at each of these rates.`, all[0].to.id);
  }

  for (const circle of callCircles(p)) {
    const steps = circle.map((c) => `${c.caller.name} calls ${dotted(c.provider, c.to)}`);
    say('Warning', circle.map((c) => c.caller.id).join('/'), circle[0].caller.name,
      `The calls go round in a circle: ${few(steps, 8)}. A call can then reach a block that is in the middle of its own work. Check that the code allows this.`, circle[0].from.id);
  }
  return out;
}

export const blockCallRules: readonly Rule[] = [rule({
  id: 'block-call',
  applies: ({ p }) => !!p.blocks?.some((b) => b.ports.some((x) => x.call)),
  check: ({ p }) => ({ findings: find(p) }),
})];
