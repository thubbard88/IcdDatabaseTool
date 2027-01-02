import { arrange, type ArrangeBlock, type ArrangeLine, type Diagram } from '../../../src/core/blocks/arrange';

/** Test diagrams, made up. A block `a` has in ports `i0`, `i1`, … and out ports `o0`, `o1`, …. */

export const block = (id: string, ins = 1, outs = 1, more: Partial<ArrangeBlock> = {}): ArrangeBlock => ({
  id, width: 100, height: Math.max(60, 20 * (Math.max(ins, outs) + 1)),
  inPorts: Array.from({ length: ins }, (_, i) => `i${i}`), outPorts: Array.from({ length: outs }, (_, i) => `o${i}`), ...more,
});

/** "a.0 > b.1" is a line from out port o0 of a to in port i1 of b. "in:x" and "out:y" are ports of the parent. A "!" at the end marks a delay. */
export function diagram(blocks: ArrangeBlock[], lines: string[]): Diagram {
  const inPorts: string[] = [];
  const outPorts: string[] = [];
  const parsed = lines.map((text, n): ArrangeLine => {
    const [from, to] = text.replace('!', '').split('>').map((x) => x.trim());
    const end = (ref: string, letter: 'i' | 'o') => {
      const parent = /^(in|out):(.+)$/.exec(ref);
      if (parent) {
        const list = parent[1] === 'in' ? inPorts : outPorts;
        if (!list.includes(parent[2])) list.push(parent[2]);
        return { port: parent[2] };
      }
      const [id, port] = ref.split('.');
      return { block: id, port: `${letter}${port}` };
    };
    return { id: `l${n}`, from: end(from, 'o'), to: end(to, 'i'), delayed: text.endsWith('!') };
  });
  return { blocks, lines: parsed, inPorts, outPorts };
}

/** Numbers that look random and are the same on every run (mulberry32). */
export function randomOf(seed: number): (below: number) => number {
  let a = seed >>> 0;
  return (below) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
  };
}

/** The same diagram with its lists in another order. The ports keep theirs, of a block and of the parent. */
export function shuffled(d: Diagram, seed: number): Diagram {
  const random = randomOf(seed);
  const mixed = <T>(list: T[]) => {
    const rest = [...list];
    return list.map(() => rest.splice(random(rest.length), 1)[0]);
  };
  return { blocks: mixed(d.blocks), lines: mixed(d.lines), inPorts: d.inPorts, outPorts: d.outPorts };
}

/** `lines` lines from any out port to in ports that are still free, so there can be fewer. `placed` is the share, in percent, of the blocks with a place of a person. `most` is the most in ports of a block. */
export function randomDiagram(seed: number, count: number, lines: number, placed = 0, most = 4): Diagram {
  const random = randomOf(seed);
  const across = Math.ceil(Math.sqrt(count)) + 1;
  const cells = Array.from({ length: across * across }, (_, i) => i);
  const blocks = Array.from({ length: count }, (_, n): ArrangeBlock => {
    const b = block(`b${n}`, 1 + random(most), 1 + random(3), { width: 60 + random(80) });
    // A cell for each, so that placed blocks do not overlap or touch.
    const cell = cells.splice(random(cells.length), 1)[0];
    return random(100) < placed ? { ...b, place: { x: (cell % across) * 220 + random(40), y: Math.floor(cell / across) * 180 + random(40) } } : b;
  });
  const ins = [...blocks.flatMap((b) => b.inPorts.map((port) => ({ block: b.id, port }))), { port: 'y' }];
  const outs = [...blocks.flatMap((b) => b.outPorts.map((port) => ({ block: b.id, port }))), { port: 'u' }];
  const made: ArrangeLine[] = [];
  for (let n = 0; n < lines && ins.length; n++) {
    made.push({ id: `l${n}`, from: outs[random(outs.length)], to: ins.splice(random(ins.length), 1)[0], delayed: random(10) === 0 });
  }
  return { blocks, lines: made, inPorts: ['u'], outPorts: ['y'] };
}

/** 300 blocks and 1,000 lines, for the speed. `placed` as above. */
export const large = (placed: number): Diagram => randomDiagram(7, 300, 1000, placed, 7);

/** The normal case after a person edited: every block has the place of an earlier arrangement, but the first `missing`, and a few were moved. */
export function edited(missing: number): Diagram {
  const d = large(0);
  const places = arrange(d).blocks;
  return { ...d, blocks: d.blocks.map((b, i) => (i < missing ? b : { ...b, place: { x: places[i].x + (i % 33 ? 0 : 90), y: places[i].y + (i % 33 ? 0 : 70) } })) };
}

/** One block of the large diagram is dragged a little. */
export function dragStep(): { before: Diagram; after: Diagram } {
  const before = edited(0);
  return { before, after: { ...before, blocks: before.blocks.map((b, i) => (i === 40 ? { ...b, place: { x: b.place!.x + 30, y: b.place!.y + 30 } } : b)) } };
}
