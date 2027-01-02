import type { BlockPlaces, BlockPort, BlockSettings, BlockType, DataType, LogicElement, SoftwareBlock } from '../../src/core/model/types';

/** Software with any field there or not, and references that need not lead anywhere: what is stored has to come back whatever it means. */
export function randomSoftware(seed: number): { blocks?: SoftwareBlock[]; blockTypes?: BlockType[]; blockPlaces?: BlockPlaces[]; blockSettings?: BlockSettings } {
  let s = seed * 2654435761 % 2 ** 32;
  const below = (n: number) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 2 ** 32) * n); };
  const chance = () => below(2) === 1;
  const pick = <T,>(xs: readonly T[]): T => xs[below(xs.length)];
  const maybe = <T extends object>(x: T): Partial<T> => (chance() ? x : {});
  const word = () => pick(['a', 'nav state', 'Größe', '"quoted"', 'x > 50 && !y', '', '{ }', 'back\\slash', 'a, b: [1]', '<<<<<<< no']);
  const ids = (start: string, most: number) => [...new Set(Array.from({ length: below(most + 1) }, () => `${start}${100000 + below(900000)}`))].sort();
  const some = <T,>(start: string, most: number, of: (id: string) => T): T[] => ids(start, most).map(of);
  const num = () => pick([0, 1, 2, 25, 0.1, -3.5, 1e21]);
  const type = (): DataType => ({ base: pick(['double', 'bool', 'ICD-BTY-123456']), ...maybe({ length: 4 }), ...maybe({ unit: word() }) });
  const port = (id: string): BlockPort => ({
    id, name: word(), place: num(), direction: pick(['in', 'out']), ...maybe({ description: word() }), ...maybe({ type: type() }), ...maybe({ from: 'ICD-BLK-123456-P123456' }), ...maybe({ calls: `${id.slice(0, 15)}P111111` }), ...maybe({ optional: true }), ...maybe({ delayed: true }), ...maybe({ rateChange: true }),
    ...maybe({ passesOn: id }), ...maybe({ initial: word() }), ...maybe({ call: { parameters: some(`${id}-A`, 3, (a) => ({ id: a, name: word(), place: num(), type: type(), direction: pick(['in', 'out'] as const) })), ...maybe({ returns: type() }) } }),
    ...maybe({ icd: some(`${id}-B`, 3, (b) => ({ id: b, ...maybe({ lru: 'ICD-DEV-0001' }), ...maybe({ signal: 'ICD-SIG-0001' }), ...maybe({ discrete: 'ICD-DSC-0001' }) })) }),
  });
  const block = (id: string): SoftwareBlock => {
    const actions = (of: string) => some(`${of}-A`, 3, (a) => ({ id: a, port: `${id}-P${100000 + below(900000)}`, value: word(), ...maybe({ unit: word() }) }));
    const element = (e: string): LogicElement => ({
      id: e, kind: pick(['AND', 'compare', 'not known']), ...maybe({ description: word() }), ...maybe({ name: word() }), ...maybe({ from: { 1: `${id}-P111111`, 2: e, 10: e } }), ...maybe({ inputs: 3 }), ...maybe({ op: pick(['==', '<'] as const) }), ...maybe({ value: [word(), word()] }),
      ...maybe({ tolerance: word() }), ...maybe({ type: type() }), ...maybe({ start: word() }), ...maybe({ wins: 'set' as const }), ...maybe({ edge: 'both' as const }), ...maybe({ time: { value: num(), unit: 'ms' as const } }),
    });
    const requirements = () => [...new Set(Array.from({ length: below(3) }, () => `R-${10 + below(89)}`))].sort().map((r) => ({ id: r, ...maybe({ title: word() }), ...maybe({ url: word() }) }));
    return {
      id, name: word(), kind: pick(['parent', 'code', 'chart', 'logic']), ports: some(`${id}-P`, 5, port), ...maybe({ description: word() }), ...maybe({ parent: 'ICD-BLK-111111' }), ...maybe({ lrus: ['ICD-DEV-0001', 'ICD-DEV-0002'] }),
      ...maybe({ rateHz: num() }), ...maybe({ startStep: num() }), ...maybe({ order: num() }), ...maybe({ source: { form: pick(['function', 'class'] as const), ...maybe({ path: word() }), ...maybe({ symbol: word() }), ...maybe({ target: word() }) } }),
      ...maybe({ chart: {
        ...maybe({ start: `${id}-S111111` }), states: some(`${id}-S`, 4, (x) => ({ id: x, name: word(), ...maybe({ outer: x }), ...maybe({ description: word() }), ...maybe({ start: x }), ...maybe({ entry: actions(x) }), ...maybe({ during: actions(x) }), ...maybe({ exit: actions(x) }) })),
        transitions: some(`${id}-T`, 4, (x) => ({ id: x, from: `${id}-S111111`, to: `${id}-S222222`, order: num(), ...maybe({ description: word() }), ...maybe({ condition: word() }), ...maybe({ units: { [`${id}-P111111`]: word(), [`${id}-P222222`]: 'm' } }) })),
      } }), ...maybe({ logic: { elements: some(`${id}-E`, 5, element) } }), ...maybe({ lowLevel: requirements() }), ...maybe({ highLevel: requirements() }),
    };
  };
  const existing = () => ({ ...maybe({ header: '<matrix/dense.hpp>' }), ...maybe({ cppName: 'ns::T<3, 3>' }), ...maybe({ target: '//a:b' }), ...maybe({ initial: word() }) });
  const blockType = (id: string): BlockType => ({
    id, name: word(), kind: pick(['struct', 'enum', 'opaque']), ...existing(), ...maybe({ description: word() }), ...maybe({ base: 'uint8' }),
    ...maybe({ members: some(`${id}-M`, 4, (m) => ({ id: m, name: word(), place: num(), type: type(), ...maybe({ initial: word() }) })) }), ...maybe({ values: some(`${id}-V`, 4, (v) => ({ id: v, name: word(), place: num(), number: '-9223372036854775808', ...maybe({ description: word() }) })) }),
  });
  const [blocks, blockTypes] = [some('ICD-BLK-', 4, block), some('ICD-BTY-', 4, blockType)];
  const places = some('ICD-BLK-', 3, (id) => ({ id, at: Object.fromEntries(ids('ICD-BLK-', 4).map((k) => [k, { x: num(), y: num() }])) })).filter((x) => Object.keys(x.at).length);
  return {
    ...(blocks.length ? { blocks } : {}), ...(blockTypes.length ? { blockTypes } : {}), ...(places.length ? { blockPlaces: places } : {}),
    ...maybe({ blockSettings: { generatedFolder: word(), ...maybe({ sourceRoot: '../code' }), ...maybe({ bazel: false as const }), ...maybe({ bazelVisibility: ['//a:__pkg__'] }), ...maybe({ tests: false as const }), ...maybe({ requirementFiles: [word(), word()] }), ...maybe({ requirementLevels: { by: 'file' as const, high: [word()], low: [] } }) } }),
  };
}
