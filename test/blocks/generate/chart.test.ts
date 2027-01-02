// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { oldFiles } from '../../../scripts/blockCpp.mjs';
import { startChart, stepChart, type PortValue } from '../../../src/core/blocks/chart/step';
import { chartCpp } from '../../../src/core/blocks/generate/chart';
import type { Project, SoftwareBlock } from '../../../src/core/model/types';
import { BLOCK, withBlocks } from '../fixture';
import type { Chart } from '../../../src/core/blocks/chart/types';
import { chartOf, random, shuffled } from '../chart/charts';
import { blockId } from './programs';
import { cppTypeOf, inPorts, make, outPorts, projectOf, SOURCE, stateNumber, traceCase, type Made } from './chartModels';
import { comparisons, everyValue, movingChart, movingInputs, randomChart, randomInputs, wildChart } from './randomCharts';

const CASE = resolve('test/cpp/cases/chart-traces');

describe('the C++ of the charts of the traces, checked in for Bazel', () => {
  it('is what is made now', () => {
    const files = traceCase(resolve('test/cpp'));
    if (process.env.RECORD) {
      rmSync(join(CASE, 'icd_blocks'), { recursive: true, force: true });
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(dirname(join(CASE, file)), { recursive: true });
        writeFileSync(join(CASE, file), text);
      }
    }
    expect(oldFiles(CASE, files)).toEqual([]);
  });
});

// ---- The text ----

const textOf = (p: Project, id = blockId(1)): { header: string; code: string } => {
  const made = chartCpp(p, id, SOURCE);
  if ('leftOut' in made) throw new Error(made.leftOut);
  return made;
};
const one = (chart: Parameters<typeof projectOf>[0][number]['chart'], dt = 0.5) => projectOf([{ name: 'work', chart, dt }]);

describe('the C++ of a chart', () => {
  it('is the recorded one for the chart of the fixture', () => {
    const made = textOf(withBlocks(), BLOCK.modes);
    for (const [file, text] of [['icd_blocks/chart/modes.hpp', made.header], ['icd_blocks/chart/modes.cpp', made.code]]) {
      const at = resolve('test/expected/blocks', file);
      if (process.env.RECORD) {
        mkdirSync(dirname(at), { recursive: true });
        writeFileSync(at, text);
      }
      expect(text, file).toBe(readFileSync(at, 'utf8').replaceAll('\r\n', '\n'));
    }
  });

  it('is the same bytes for the same chart with its lists in another order', () => {
    for (let seed = 1; seed <= 20; seed++) {
      // Not the ports: their places are those of the block.
      const chart = randomChart(seed);
      expect(textOf(one({ ...shuffled(chart, seed), ports: chart.ports })), `seed ${seed}`).toEqual(textOf(one(chart)));
    }
  });

  /** "A_B", and "B" in "A", would be one name in C++. */
  const plain = chartOf('go:boolean level:int32 >lamp:boolean', 'Off', {
    Off: {}, On: { start: 'Inner', entry: 'lamp=true' }, 'On/Inner': {}, A: { start: 'B' }, 'A/B': {}, A_B: {},
  }, 'Off->On 1: go', 'On->Off 1: level > 5 && after(2, sec)', 'A->A_B 1: duration(go, sec) > 1');
  const nested = { ...plain, states: plain.states.map((s) => (s.id === 'Inner' ? { ...s, name: 'On' } : s)) };

  it('has each transition once, with its ID and the condition as typed', () => {
    const { code } = textOf(one(nested));
    for (const t of nested.transitions) {
      expect(code.split(`// Transition ${t.id},`), t.id).toHaveLength(2);
      expect(code).toContain(`//   ${t.condition}`);
    }
  });

  it('names states that would meet in C++ so that none meets another', () => {
    const { header } = textOf(one(nested));
    const names = [...header.matchAll(/^    (\w+) = \d+,/gm)].map((m) => m[1]);
    expect(names).toHaveLength(5);
    expect(new Set(names).size).toBe(5);
    expect(names.filter((n) => n.includes('__'))).toEqual([]);
  });

  it('says the time that each count stands for', () => {
    const { header } = textOf(one(nested));
    expect(header).toContain('it stops at 4, 2 s at a step of 0.5 s');
    expect(header).toContain('4 is 3 steps after the first true one, 1 s at a step of 0.5 s');
  });

  const edited = (p: Project, change: (b: SoftwareBlock) => SoftwareBlock): Project => ({ ...p, blocks: p.blocks!.map(change) });
  const why = (p: Project, id = blockId(1)) => { const made = chartCpp(p, id, SOURCE); return 'leftOut' in made ? made.leftOut : 'generated'; };

  it('is not made for a chart with an error, and says why', () => {
    const same = chartOf('go:boolean', 'A', { A: {}, B: {} }, 'A->B 1: go', 'A->A 1: !go');
    expect(why(one(same))).toMatch(/^Block work is not generated\. .*have the order 1/);
    const timed = edited(one(nested), ({ rateHz: _, ...b }) => b);
    expect(why(timed)).toMatch(/has no rate/);
    const twins = chartOf('go:boolean', 'A', { A: {}, B: {} }, 'A->B 1: go');
    expect(why(edited(one(twins), (b) => ({ ...b, chart: { ...b.chart!, states: b.chart!.states.map((s) => ({ ...s, name: 'Same' })) } })))).toMatch(/same level/);
  });

  it('is made with a warning, such as a state that no way leads to', () => {
    expect(why(one(chartOf('go:boolean', 'A', { A: {}, B: {} })))).toBe('generated');
  });

  it('is not made for a name that C++ cannot take, or for a block that is no chart', () => {
    expect(why(one(chartOf('class:boolean', 'A', { A: {} })))).toMatch(/Port class cannot be used/);
    expect(why(withBlocks(), BLOCK.exec)).toMatch(/no chart block/);
  });
});

// ---- Random charts: the C++ against the interpreter ----

/** More of everything, with each compiler that is there: CPP_FULL=1 npx vitest run test/blocks/generate/chart.test.ts */
const FULL = Boolean(process.env.CPP_FULL);
const CHARTS = FULL ? 300 : 60;
const STEPS = FULL ? 3000 : 400;
const MOVING = FULL ? 150 : 40;
const UBSAN = ['-fsanitize=undefined', '-fno-sanitize-recover=all'];
const COMPILERS = process.platform === 'win32' ? [] : (FULL ? ['clang++', 'g++-16'] : ['c++']).filter((c) => spawnSync(c, ['--version']).status === 0);
const BUILDS = FULL
  ? ['c++17', 'c++20'].flatMap((standard) => [['-O0'], ['-O2'], ['-O1', '-fsanitize=address,undefined', '-fno-sanitize-recover=all']].map((flags) => [`-std=${standard}`, ...flags]))
  : [['-std=c++17', '-O1', ...UBSAN], ['-std=c++20', '-O2']];
const WARNINGS = ['-Wall', '-Wextra', '-Werror', '-pedantic'];

/** Reads one row for each step from its input: the chart, whether to call init(), and the in ports. Prints what came out. */
function driver({ charts }: Made): string {
  const functions = charts.map(({ name, chart }, n) => {
    const ins = inPorts(chart), outs = outPorts(chart);
    return [
      `void chart${n}(bool again) {`,
      `  static ::icd_blocks::${name}::Block block;`,
      ...ins.map((p, i) => `  ${cppTypeOf(p)} in${i}{};`),
      ...outs.map((p, i) => `  static ${cppTypeOf(p)} out${i}{};`),
      '  if (again) block.init();',
      ...ins.map((_, i) => `  read(in${i});`),
      `  block.step({${ins.map((_, i) => `in${i}`).join(', ')}}, {${outs.map((_, i) => `out${i}`).join(', ')}});`,
      '  std::cout << static_cast<unsigned long>(block.state()) << \' \' << block.stateFault();',
      ...outs.map((_, i) => `  write(out${i});`),
      "  std::cout << '\\n';",
      '}',
    ].join('\n');
  });
  return `#include <cstdint>
#include <cstdlib>
#include <iomanip>
#include <iostream>
#include <string>
#include <type_traits>

${charts.map((c) => `#include "icd_blocks/${c.name}.hpp"`).join('\n')}

namespace {

template <class T>
void read(T& value) {
  std::string word;
  std::cin >> word;
  if constexpr (std::is_enum_v<T>) value = static_cast<T>(std::is_signed_v<std::underlying_type_t<T>> ? static_cast<std::underlying_type_t<T>>(std::strtoll(word.c_str(), nullptr, 10)) : static_cast<std::underlying_type_t<T>>(std::strtoull(word.c_str(), nullptr, 10)));
  else if constexpr (std::is_floating_point_v<T>) value = static_cast<T>(std::strtod(word.c_str(), nullptr));
  else if constexpr (std::is_signed_v<T>) value = static_cast<T>(std::strtoll(word.c_str(), nullptr, 10));
  else value = static_cast<T>(std::strtoull(word.c_str(), nullptr, 10));
}

template <class T>
void write(T value) {
  if constexpr (std::is_enum_v<T>) std::cout << ' ' << +static_cast<std::underlying_type_t<T>>(value);
  else if constexpr (std::is_floating_point_v<T>) std::cout << ' ' << std::setprecision(17) << static_cast<double>(value);
  else std::cout << ' ' << +value;
}

${functions.join('\n\n')}

}  // namespace

int main() {
  int chart = 0, again = 0;
  while (std::cin >> chart >> again) {
    switch (chart) {
${charts.map((_, n) => `      case ${n}: chart${n}(again != 0); break;`).join('\n')}
      default: return 1;
    }
  }
}
`;
}

const written = (v: PortValue): string => (typeof v === 'boolean' ? String(Number(v)) : Object.is(v, -0) ? '-0' : Number.isNaN(v) ? 'nan' : v === Infinity ? 'inf' : v === -Infinity ? '-inf' : String(v));
const readBack = (word: string, like: PortValue): PortValue => {
  if (typeof like === 'boolean') return word === '1';
  if (typeof like === 'bigint') return BigInt(word);
  return /nan$/.test(word) ? NaN : /inf$/.test(word) ? (word.startsWith('-') ? -Infinity : Infinity) : Number(word);
};

/** The in ports of a chart at each step: the rows, or what comes after the ones before. */
type Inputs = Record<string, PortValue>[] | typeof randomInputs;

/** The rows for the program, and what it has to print: the interpreter runs the same charts. */
function runs(made: Made, inputsOf: readonly Inputs[]) {
  const r = random(5);
  const given: string[] = [];
  const right: { chart: number; step: number; state: number; outputs: PortValue[] }[] = [];
  const seen = { states: new Set<string>(), again: 0 };
  made.charts.forEach(({ chart, dt, made: one }, n) => {
    let memory = startChart(chart);
    let inputs: Record<string, PortValue> = {};
    const inputsHere = inputsOf[n];
    for (let step = 0; step < (Array.isArray(inputsHere) ? inputsHere.length : STEPS); step++) {
      // Rows say a fixed way through the chart, so nothing starts again there.
      const again = !Array.isArray(inputsHere) && step > 0 && r.below(97) === 0;
      if (again) { memory = startChart(chart); seen.again++; }
      inputs = Array.isArray(inputsHere) ? inputsHere[step] : inputsHere(r, chart, inputs);
      memory = stepChart(chart, memory, inputs, dt).memory;
      seen.states.add(`${n} ${memory.active.at(-1)}`);
      given.push(`${n} ${Number(again)} ${inPorts(chart).map((p) => written(inputs[p.name])).join(' ')}`);
      right.push({ chart: n, step, state: stateNumber(one, memory.active.at(-1)), outputs: outPorts(chart).map((p) => memory.outputs[p.name]) });
    }
  });
  return { given: `${given.join('\n')}\n`, right, seen };
}

function differences(said: string, right: ReturnType<typeof runs>['right']): string[] {
  const lines = said.trimEnd().split('\n');
  const found: string[] = [];
  if (lines.length !== right.length) found.push(`${lines.length} lines for ${right.length} steps`);
  right.forEach(({ chart, step, state, outputs }, i) => {
    if (found.length > 5) return;
    const [at, fault, ...words] = (lines[i] ?? '').split(' ');
    const same = Number(at) === state && fault === '0' && words.length === outputs.length && outputs.every((v, k) => Object.is(readBack(words[k], v), v));
    if (!same) found.push(`chart c${chart}, step ${step}: state ${state} and ${outputs.map(written).join(' ')}, but the C++ says ${lines[i]}`);
  });
  return found;
}

/** Writes these files into a folder of their own, and removes it after. */
function inFolder(files: Record<string, string>, work: (folder: string) => void) {
  const folder = mkdtempSync(join(tmpdir(), 'icd-chart-'));
  try {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, file)), { recursive: true });
      writeFileSync(join(folder, file), text);
    }
    work(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

describe.skipIf(!COMPILERS.length)('a build that would give other answers', () => {
  it('is refused: -ffast-math takes x != x away', () => {
    inFolder(make([{ name: 'work', chart: randomChart(1), dt: 0.1 }]).files, (folder) => {
      const ran = spawnSync(COMPILERS[0], ['-std=c++17', '-ffast-math', '-I', '.', '-c', 'icd_blocks/work.cpp'], { cwd: folder, encoding: 'utf8' });
      expect(ran.status).not.toBe(0);
      expect(ran.stderr).toContain('Build this file without -ffast-math');
    });
  }, 120_000);
});

describe.skipIf(!COMPILERS.length)('the warnings that the file of a chart switches off', () => {
  it('are on again after it, also when another file includes it', () => {
    inFolder(make([{ name: 'work', chart: movingChart(1), dt: 0.1 }]).files, (folder) => {
      for (const compiler of COMPILERS) {
        for (const [after, right] of [['x == x', false], ['x == 1', true]] as const) {
          writeFileSync(join(folder, 'all.cpp'), `#include "icd_blocks/work.cpp"\nbool after(int x);\nbool after(int x) { return ${after}; }\n`);
          const ran = spawnSync(compiler, ['-std=c++17', ...WARNINGS, '-I', '.', '-fsyntax-only', 'all.cpp'], { cwd: folder, encoding: 'utf8' });
          expect(ran.status === 0, `${compiler} ${after}: ${ran.stderr}`).toBe(right);
        }
      }
    });
  }, 120_000);
});

describe.skipIf(!COMPILERS.length)('random charts', () => {
  // The first steps run before any init().
  it('give the same states and out ports in C++ as in the interpreter', () => {
    // Also charts in which nothing reads an in port, or there is no port at all: no unused name may be left.
    const empty = [chartOf('', 'A', { A: {} }), chartOf('go:boolean >n:int32', 'A', { A: { during: 'n=5' } }), chartOf('go:boolean', 'A', { A: {}, B: {} }, 'A->B 1: true', 'B->A 1: go'), chartOf('', 'in', { in: {}, goes: {} }, 'in->goes 1: true')];
    const walks = [...comparisons(), everyValue()];
    const all: [Chart, Inputs][] = [
      ...Array.from({ length: CHARTS }, (_, i): [Chart, Inputs] => [randomChart(i + 1), randomInputs]),
      ...[...empty, wildChart()].map((chart): [Chart, Inputs] => [chart, randomInputs]),
      ...Array.from({ length: MOVING }, (_, i): [Chart, Inputs] => [movingChart(i + 1), movingInputs]),
      ...walks.map(({ chart, rows }): [Chart, Inputs] => [chart, rows]),
    ];
    const made = make(all.map(([chart], i) => ({ name: `c${i}`, chart, dt: [0.1, 0.03, 0.07][i % 3] })));
    const { given, right, seen } = runs(made, all.map(([, inputs]) => inputs));
    // The charts do go places: these numbers are the states that were active at the end of some step.
    const visited = (from: number, to: number) => [...seen.states].filter((s) => Number(s.split(' ')[0]) >= from && Number(s.split(' ')[0]) < to).length;
    const moving = CHARTS + empty.length + 1;
    expect(visited(0, CHARTS)).toBeGreaterThan(CHARTS * 1.3);
    expect(visited(moving, moving + MOVING)).toBeGreaterThan(MOVING * 3.5);
    expect(seen.again).toBeGreaterThan(CHARTS);
    inFolder({ ...made.files, 'main.cpp': driver(made) }, (folder) => {
      const sources = ['main.cpp', ...Object.keys(made.files).filter((f) => f.endsWith('.cpp'))];
      for (const compiler of COMPILERS) {
        for (const flags of BUILDS) {
          const how = `${compiler} ${flags.join(' ')}`;
          try {
            execFileSync(compiler, [...flags, ...WARNINGS, '-ffp-contract=off', '-I', '.', ...sources, '-o', 'program'], { cwd: folder, stdio: 'pipe' });
          } catch (e) {
            throw new Error(`${how}: ${String((e as { stderr: Buffer }).stderr).slice(0, 4000)}`);
          }
          const ran = spawnSync(join(folder, 'program'), [], { input: given, encoding: 'utf8', maxBuffer: 2 ** 30 });
          expect(ran.stderr, how).toBe('');
          expect(differences(ran.stdout, right), how).toEqual([]);
        }
      }
    });
  }, 3_600_000);
});

// ---- Damaged memory ----

/**
 * Two objects of one chart. The memory of the first is damaged: its state is a number that no state has. The same step has to
 * be a first step, so from then on it does what the second does, which starts at that step.
 */
function damaged(charts: number): string {
  const one = (n: number) => `void chart${n}() {
  using Block = ::icd_blocks::c${n}::Block;
  Block block, fresh;
  std::uint32_t seed = ${n + 1}U;
  const auto next = [&seed]() { seed = seed * 1664525U + 1013904223U; return seed >> 16U; };
  bool go_1 = true, go_2 = false;
  std::uint8_t n_1 = 0, n_2 = 0;
  std::array<std::uint16_t, 6> a{}, b{};
  const auto step = [&](Block& of, std::array<std::uint16_t, 6>& m) { of.step({go_1, go_2, n_1, n_2}, {m[0], m[1], m[2], m[3], m[4], m[5]}); };
  for (const std::uint32_t number : {${n + 1000}U, 4294967295U}) {
    block.init();
    fresh.init();
    for (int i = 0; i < 160; ++i) {
      go_1 = next() % 3U > 0U;
      go_2 = next() % 3U > 0U;
      if (next() % 3U == 0U) n_1 = static_cast<std::uint8_t>(next() % 10U);
      if (next() % 3U == 0U) n_2 = static_cast<std::uint8_t>(next() % 10U);
      if (i == 60) {
        // state_ is the first member. Nothing outside the class can write to it but by its bytes.
        std::memcpy(static_cast<void*>(&block), &number, sizeof number);
        check(${n}, i, static_cast<std::uint32_t>(block.state()) == number && !block.stateFault());
      }
      step(block, a);
      if (i < 60) continue;
      step(fresh, b);
      check(${n}, i, block.stateFault() && !fresh.stateFault() && block.state() != Block::State::NotStarted && block.state() == fresh.state() && a == b);
    }
    block.init();
    check(${n}, 999, !block.stateFault() && block.state() == Block::State::NotStarted);
  }
}`;
  const all = Array.from({ length: charts }, (_, n) => n);
  return `#include <array>
#include <cstdint>
#include <cstring>
#include <iostream>
${all.map((n) => `#include "icd_blocks/c${n}.hpp"`).join('\n')}

namespace {
void check(int chart, int step, bool right) { if (!right) std::cout << "chart " << chart << ", step " << step << " differs\\n"; }
${all.map(one).join('\n')}
}  // namespace

int main() {
${all.map((n) => `  chart${n}();`).join('\n')}
}
`;
}

describe.skipIf(!COMPILERS.length)('a chart whose memory was damaged', () => {
  it('starts again in the same step as after init(), and says so until init() is called', () => {
    const made = make(Array.from({ length: 8 }, (_, i) => ({ name: `c${i}`, chart: movingChart(i + 1), dt: 0.1 })));
    inFolder({ ...made.files, 'main.cpp': damaged(8) }, (folder) => {
      const sources = ['main.cpp', ...Object.keys(made.files).filter((f) => f.endsWith('.cpp'))];
      for (const compiler of COMPILERS) {
        for (const flags of BUILDS) {
          const how = `${compiler} ${flags.join(' ')}`;
          const built = spawnSync(compiler, [...flags, ...WARNINGS, '-ffp-contract=off', '-I', '.', ...sources, '-o', 'program'], { cwd: folder, encoding: 'utf8' });
          expect(built.stderr, how).toBe('');
          expect(spawnSync(join(folder, 'program'), [], { encoding: 'utf8' }).stdout.split('\n').slice(0, 5).join('\n'), how).toBe('');
        }
      }
    });
  }, 600_000);
});
