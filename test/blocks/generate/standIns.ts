import type { BlockPort, Project, SoftwareBlock } from '../../../src/core/model/types';
import { blockPath } from '../../../src/core/blocks/find';
import { glueOf } from '../../../src/core/blocks/generate/glue';
import { headerOf, portTag, type OwnParts } from '../../../src/core/blocks/generate/header';
import { typesHeader } from '../../../src/core/blocks/generate/types';
import { isVector, reference, seedOf } from './reference';

/**
 * A C++ program for some programs of models.ts: their generated files, hand code for every block that does what
 * reference.ts makes up, and a main that steps each and writes down who ran when and what it read. `expected` is what the
 * reference writes for the same.
 */

/** Steps before init() is called for the first time, and steps after it. The first ones show that nothing needs it. */
const BEFORE = 5;
const AFTER = 24;

const namespaceOf = (p: Project, id: string) => ['icd_blocks', ...blockPath(p, id)].join('::');
const ordered = (b: SoftwareBlock) => b.ports.slice().sort((a, c) => a.place - c.place);
const inputOf = (model: number, step: number, port: number, word: number) => model * 1009 + step * 17 + port * 5 + word;

/** A parent asks each chart inside for this. */
export const standInParts = (b: SoftwareBlock): OwnParts | undefined => (b.kind === 'chart' ? { publicLines: ['  bool stateFault() const { return false; }'] } : undefined);

export function cppProgram(p: Project, roots: string[]): { files: Record<string, string>; expected: string } {
  const ports = new Map(p.blocks!.flatMap((b) => b.ports.map((x) => [x.id, x] as const)));
  const providerOf = (x: BlockPort) => { let port = x; while (port.calls !== undefined) port = ports.get(port.calls)!; return port; };
  const types = typesHeader(p, roots, 'a test');
  const files: Record<string, string> = { 'icd_blocks/types.hpp': types.text };
  const units: string[] = [];
  const hand: string[] = [];
  const runs: string[] = [];
  const expected: string[] = [];

  for (const [model, rootId] of roots.entries()) {
    const root = p.blocks!.find((b) => b.id === rootId)!;
    const tree: SoftwareBlock[] = [root];
    for (let i = 0; i < tree.length; i++) tree.push(...p.blocks!.filter((b) => b.parent === tree[i].id));

    const objects: string[] = [];
    for (const b of tree) {
      const ns = namespaceOf(p, b.id);
      const path = ['icd_blocks', ...blockPath(p, b.id)].join('/');
      const made = b.kind === 'parent' ? glueOf(p, b.id, 'a test') : headerOf(p, b.id, 'a test', standInParts(b));
      if ('leftOut' in made) throw new Error(made.leftOut);
      files[`${path}.hpp`] = 'header' in made ? made.header : made.text;
      if (made.calls) files[`${path}/calls.hpp`] = made.calls;
      if ('code' in made && 'header' in made) { files[`${path}.cpp`] = made.code; units.push(`${path}.cpp`); }
      if (b.kind === 'parent') continue;

      const data = ordered(b).filter((x) => x.direction === 'in' && !x.call);
      const calls = ordered(b).filter((x) => x.direction === 'out' && x.call);
      const outs = ordered(b).filter((x) => x.direction === 'out' && !x.call && x.passesOn === undefined);
      const provides = ordered(b).filter((x) => x.direction === 'in' && x.call);
      const isClass = b.source?.form === 'class';
      const drawn = b.kind !== 'code';
      const body = [
        `  std::uint32_t h = ${seedOf(b)}u;`,
        `  std::string read = "${b.name}";`,
        ...data.flatMap((x) => (isVector(x) ? [`  for (std::uint32_t v : in.${x.name}) { h = h * 31u + v; add(read, v); }`] : [`  h = h * 31u + in.${x.name}; add(read, in.${x.name});`])),
        '  say(read);',
        ...calls.map((x) => `  h = h * 31u + in.${x.name}.${providerOf(x).name}(h % 1000u);`),
        ...(isClass ? ['  state = state * 7u + h;', '  h += state;'] : drawn ? ['  std::uint32_t& state = states[this];', '  state = state * 7u + h;', '  h += state;'] : []),
        ...outs.flatMap((x, k) => {
          const value = (more: string) => (x.type!.base === 'bool' ? `(h + ${k}u${more}) % 2u != 0u` : `h + ${k}u${more}`);
          const write = isVector(x) ? `for (std::uint32_t i = 0; i < out.${x.name}.size(); ++i) out.${x.name}[i] = ${value(' + i')};` : `out.${x.name} = ${value('')};`;
          return [k === 0 ? `  ${write}` : `  if (h % 2u) { ${write} }`];
        }),
        ...(data.length ? [] : ['  static_cast<void>(in);']),
        ...(outs.length ? [] : ['  static_cast<void>(out);']),
      ];
      if (drawn) {
        hand.push(`void ${ns}::Block::init() { states[this] = 0; }`, `void ${ns}::Block::step(const In& in, const Out& out) {`, ...body, '}');
      } else if (isClass) {
        const name = `Hand_${root.name}_${b.name}`;
        const bases = [`${ns}::Block`, ...provides.map((x) => `${ns}::calls::Call_${x.name}`)];
        hand.push(
          `struct ${name} final : ${bases.map((x) => `public ${x}`).join(', ')} {`,
          '  std::uint32_t state = 0;',
          '  void init() override { state = 0; }',
          `  void step(const In& in, const Out& out, ${portTag(p, b)}) override;`,
          ...provides.map((x) => `  std::uint32_t ${x.name}(const std::uint32_t& x) override { state = state * 5u + x; std::string s = "${b.name}.${x.name}"; add(s, x); say(s); return state + 1u; }`),
          '};',
          `void ${name}::step(const In& in, const Out& out, ${portTag(p, b)}) {`, ...body, '}',
        );
        objects.push(`  ${name} ${b.name};`);
      } else {
        hand.push(`void ${ns}::Block::step(const In& in, const Out& out, ${portTag(p, b)}) {`, ...body, '}');
      }
    }

    /** The braces of Parts, in the order that the generated header has. */
    const partsOf = (id: string): string => {
      const text = files[`${['icd_blocks', ...blockPath(p, id)].join('/')}.hpp`];
      const lines = /struct Parts \{\n([\s\S]*?)\n  \};/.exec(text)?.[1].split('\n') ?? [];
      return `{${lines.map((line) => {
        const [, type, name] = /^ {4}(\S+?)&? (\w+);$/.exec(line)!;
        const path = type.split('::').filter(Boolean);
        if (path.at(-1) === 'Parts') return partsOf(tree.find((b) => b.parent === id && b.name === name)!.id);
        if (path.at(-1) === 'Block') return name;
        // A call port: of a class block inside, or of the root, out of the program.
        const owner = path.at(-3)!;
        return owner === root.name ? 'outside' : owner;
      }).join(', ')}}`;
    };

    const leaving = root.ports.filter((x) => x.direction === 'out' && x.call);
    if (leaving.length) {
      const x = leaving[0];
      hand.push(
        `struct Outside_${root.name} final : public ${namespaceOf(p, root.id)}::calls::Call_${x.name} {`,
        '  std::uint32_t state = 0;',
        `  std::uint32_t ${x.name}(const std::uint32_t& x) override { state = state * 3u + x; std::string s = "${x.name}"; add(s, x); say(s); return state; }`,
        '};',
      );
      objects.push(`  Outside_${root.name} outside;`);
    }
    const inPorts = ordered(root).filter((x) => x.direction === 'in' && !x.call);
    const outPorts = ordered(root).filter((x) => x.direction === 'out' && !x.call);
    const outside = ordered(root).filter((x) => x.direction === 'in' && x.call);
    const ns = namespaceOf(p, root.id);
    const parts = partsOf(root.id);
    runs.push(
      `static void run_${root.name}() {`,
      ...objects,
      `  ${ns}::Block program${parts === '{}' ? '' : `{${parts}}`};`,
      `  ${ns}::Block::Outputs out;`,
      '  auto cycle = [&](std::uint32_t steps) {',
      '    for (std::uint32_t t = 1; t <= steps; ++t) {',
      `      ${ns}::Block::Inputs in;`,
      ...inPorts.flatMap((x, i) => (isVector(x)
        ? [`      for (std::uint32_t i = 0; i < in.${x.name}.size(); ++i) in.${x.name}[i] = ${x.type!.base === 'bool' ? `(${model * 1009}u + t * 17u + ${i * 5}u + i) % 2u != 0u` : `${model * 1009}u + t * 17u + ${i * 5}u + i`};`]
        : [x.type!.base === 'bool' ? `      in.${x.name} = (${model * 1009}u + t * 17u + ${i * 5}u) % 2u != 0u;` : `      in.${x.name} = ${model * 1009}u + t * 17u + ${i * 5}u;`])),
      '      program.step(in, out);',
      '      std::string s = "out";',
      ...outPorts.map((x) => (isVector(x) ? `      for (std::uint32_t v : out.${x.name}) add(s, v);` : `      add(s, out.${x.name});`)),
      '      say(s);',
      ...outside.map((x) => `      if (t % 3u == 0) { std::string c = "${x.name} gave"; const std::uint32_t got = program.${x.name}(t); add(c, got); say(c); }`),
      '    }',
      '  };',
      `  cycle(${BEFORE}u);`,
      '  program.init();',
      ...(leaving.length ? ['  outside.state = 0;'] : []),
      '  say("init");',
      `  cycle(${AFTER}u);`,
      '}',
    );

    expected.push(`model ${model}`);
    const ref = reference(p, rootId, (line) => expected.push(line));
    const cycle = (steps: number) => {
      for (let t = 1; t <= steps; t++) {
        const out = ref.step(Object.fromEntries(inPorts.map((x, i) => [x.name, Array.from({ length: x.type!.length ?? 1 }, (_, w) => (x.type!.base === 'bool' ? inputOf(model, t, i, w) % 2 : inputOf(model, t, i, w)))])));
        expected.push(['out', ...outPorts.flatMap((x) => out[x.name])].join(' '));
        for (const x of outside) if (t % 3 === 0) ref.call(x.name, t);
      }
    };
    ref.init();
    cycle(BEFORE);
    ref.init();
    expected.push('init');
    cycle(AFTER);
  }

  files['main.cpp'] = [
    '#include <cstdint>', '#include <cstdio>', '#include <map>', '#include <string>', '',
    ...units.map((u) => `#include "${u}"`),
    ...Object.keys(files).filter((f) => f.endsWith('.hpp')).map((f) => `#include "${f}"`),
    '',
    'static void say(const std::string& line) { std::puts(line.c_str()); }',
    'static void add(std::string& line, std::uint32_t v) { line += \' \'; line += std::to_string(v); }',
    'static std::map<const void*, std::uint32_t> states;',
    '',
    ...hand,
    ...runs,
    'int main() {',
    // The states of the chart and logic blocks are kept by address, and the next program may stand at the same one.
    ...roots.flatMap((id, i) => [`  states.clear();`, `  say("model ${i}");`, `  run_${p.blocks!.find((b) => b.id === id)!.name}();`]),
    '}',
    '',
  ].join('\n');
  return { files, expected: `${expected.join('\n')}\n` };
}
