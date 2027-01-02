import type { BlockPort, BlockType, DataType, Project, SoftwareBlock } from '../../model/types';
import { renderTemplate } from '../../jinja';
import { sha256 } from '../../sha256';
import { blockById, blockPath, portsInOrder } from '../find';
import { requirementsToTest } from '../requirements';
import { typeOfPort } from '../types';
import { partsOf } from './glue';
import { headerContext, headerPorts, providerOf } from './header';
import { CASES_TEMPLATE, MAKE_TEMPLATE, RUNNER_TEMPLATE, SUPPORT_TEMPLATE, TYPES_HEADER_TEMPLATE } from './templates/harness';
import { banner, byPlace, commentLine, cppType, initialOf, isBasic, typeReport, type TypeReport } from './types';
import { producerOf } from './wiring';

/**
 * The test harness of a block (#437, section 6 of docs/design/software-blocks.md): a plain C++ program with `main`, and one
 * file of cases for each low-level requirement that the block owns. The program is generated anew each time. A file of
 * cases is written once and belongs to the team. So a case that no longer fits the ports must not compile, and a case
 * without values must never count as passed.
 */

export interface HarnessFile { path: string; text: string }
export interface Harness { files: HarnessFile[]; hand?: HandFile; /** Written when they are not there, and never again. */ once: HarnessFile[] }

/** One requirement that a block is tested for, and where its cases are. */
export interface CaseFile { id: string; title: string; path: string; /** The function of the file that gives the cases. */ cases: string }

/** Cases that are written into a new file of cases. Each step is C++ text: the values of all in ports, and what is expected. */
export interface FilledCase { name: string; steps: { in: string[]; out: string[] }[] }

export const SUPPORT_PATH = 'icd_blocks_test/harness.hpp';
const testPath = (path: readonly string[]): string => `icd_blocks_test/${path.join('/')}_test`;
/** The files of the team are below it. */
export const CASES_FOLDER = 'icd_blocks_cases/';
const caseFolder = (path: readonly string[]): string => `${CASES_FOLDER}${path.join('/')}`;
/** By this line a file of the team is known to be for a block, also when the block has another name or place. */
const blockLine = (id: string): string => commentLine(`// For block ${id}. Keep this line: by it the file is found when the block is renamed.`);
/** The ID of the block that a file of the team is for, or undefined when it does not say so. */
export const blockIn = (text: string): string | undefined => /^\/\/ For block (\S+)\. Keep this line/m.exec(text)?.[1];
/** BUILD.bazel gives it to a test that cannot be linked, as hand code that it needs has no label. */
export const NO_HAND_CODE = 'ICD_BLOCKS_NO_HAND_CODE';
/** What the team writes for the test of a block. Only whether it is there counts: then the test runs, and until then it says that it does not (#454). */
export interface HandFile { block: string; path: string; /** The generated file that shows what belongs in it. */ example: string }
const makePath = (path: readonly string[]): string => `${caseFolder(path)}/make.hpp`;
/** What to do for a test that waits for its make.hpp. The command and the test program say the same. */
export const notWritten = ({ path, example }: HandFile): string => `not written yet. Copy ${example} to ${path}, and write there what it shows.`;
/** The function of a file of cases. It depends on the ID of the requirement alone. */
export const functionIn = (text: string): string | undefined => /^[^/\n]*\b(cases_\w+)\s*\(/m.exec(text)?.[1];
const namespaceOf = (path: readonly string[]): string => ['icd_blocks_cases', ...path, 'icd_case'].join('::');

/** A text inside "…" in C++. "?" is escaped for the compilers that still read "??/" as one sign. */
const quoted = (text: string): string =>
  text.replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/[\ud800-\udfff]/gu, '?').replace(/[\\"?]/g, '\\$&');

/**
 * The file and the function of one requirement. The file is named as section 6 says. The function depends on the ID alone,
 * as the file that holds it is never written again.
 */
function namesOf(id: string, all: readonly string[]): { file: string; cases: string } {
  const hash = sha256(id).slice(0, 6);
  const clean = id.replace(/[^A-Za-z0-9_-]/gu, '_').slice(0, 100);
  // "make" is the file of the objects. Windows makes no file with the name of a device.
  const changed = clean !== id || /^(make|aux|con|prn|nul|(com|lpt)[1-9])$/i.test(clean) || all.some((other) => other !== id && other.toLowerCase() === id.toLowerCase());
  const plain = /^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/.test(id) && id.length <= 100;
  const word = plain ? id.replaceAll('-', '_') : `${clean.split(/[^A-Za-z0-9]+/).filter(Boolean).join('_')}_${hash}`;
  return { file: changed ? `${clean}_${hash}` : clean, cases: `cases_${word.replace(/^_/, '')}` };
}

/** The requirements of a block, each with its file of cases. */
export function casesOf(p: Project, blockId: string): CaseFile[] {
  const path = blockPath(p, blockId);
  const requirements = requirementsToTest(p, blockId);
  const ids = requirements.map((r) => r.id);
  return requirements.map((r) => {
    const names = namesOf(r.id, ids);
    return { id: r.id, title: r.title ?? '', path: `${caseFolder(path)}/${names.file}.hpp`, cases: names.cases };
  });
}

/* ---------- The ports ---------- */

interface Port {
  name: string;
  type: DataType;
  /** C++ type. */
  cpp: string;
  /** The first value, as C++, or nothing for `{}`. */
  initial?: string;
}

interface Ports { ins: Port[]; outs: Port[]; /** The call ports that call, with the class of each. */ calls: { name: string; cpp: string }[] }

function portsOf(p: Project, block: SoftwareBlock, types: TypeReport): Ports {
  const held = headerPorts(p, block);
  const port = (x: BlockPort): Port => {
    const type = typeOfPort(p, x) ?? x.type!;
    const start = x.direction === 'out' ? producerOf(p, x.id) ?? x : x;
    const initial = initialOf(p, type, start.initial, types);
    return { name: x.name, type, cpp: cppType(p, type, types), ...('text' in initial && initial.text !== undefined && { initial: initial.text }) };
  };
  return {
    ins: held.in.filter((x) => !x.call).map(port),
    outs: held.out.map(port),
    calls: held.in.filter((x) => x.call).map((x) => {
      const to = providerOf(p, x.id) as { block: SoftwareBlock; port: BlockPort };
      return { name: x.name, cpp: `::${['icd_blocks', ...blockPath(p, to.block.id)].join('::')}::calls::Call_${to.port.name}` };
    }),
  };
}

/* ---------- How two values are compared ---------- */

const typeOf = (types: TypeReport, type: DataType): BlockType | undefined => (isBasic(type.base) ? undefined : types.byId.get(type.base));

/** Whether anything of a value can be compared. Nothing is known about the inside of an opaque type. */
function comparable(types: TypeReport, type: DataType): boolean {
  const held = typeOf(types, type);
  if (!held) return true;
  if (held.kind === 'opaque') return false;
  return held.kind === 'enum' || (held.members ?? []).some((m) => comparable(types, m.type));
}

/** Whether there is a float or a double in it, so that a tolerance means something. */
function inexact(types: TypeReport, type: DataType): boolean {
  const held = typeOf(types, type);
  if (!held) return type.base === 'float' || type.base === 'double';
  return held.kind === 'struct' && (held.members ?? []).some((m) => inexact(types, m.type));
}

interface Lines { lines: string[] }

/** The recorded members of a struct. Two records can stand for one C++ struct, and then those of both count. */
function membersOf(types: TypeReport, held: BlockType): NonNullable<BlockType['members']> {
  const records = held.cppName === undefined ? [held] : types.order.filter((t) => t.kind === 'struct' && t.cppName === held.cppName);
  return records.flatMap((t) => byPlace(t.members ?? [])).filter((m, i, all) => all.findIndex((x) => x.name === m.name) === i);
}

// A port can have the name `std` or `types`, which its alias in a file of cases would hide.
const fromRoot = (cpp: string): string => cpp.replace(/\bstd::/g, '::std::').replace(/\btypes::/g, '::icd_blocks::types::');

/** How the structs of these ports are written in a case: with every member. A list of a plain struct fills those left out with zeros. */
function written(p: Project, types: TypeReport, ports: readonly Port[]): Lines[] {
  const done = new Set<string>();
  const blocks: Lines[] = [];
  const add = (type: DataType) => {
    const held = typeOf(types, type);
    if (held?.kind !== 'struct' || done.has(held.cppName ?? held.id)) return;
    done.add(held.cppName ?? held.id);
    const members = membersOf(types, held);
    for (const m of members) add(m.type);
    // Nothing is known of an existing struct without a recorded member.
    if (!members.length) return;
    const name = `::icd_blocks::types::${held.name}`;
    const cpp = (m: { type: DataType }) => fromRoot(cppType(p, m.type, types));
    blocks.push({ lines: [
      'namespace icd_test {',
      'template <>',
      `struct Written<${name}> {`,
      '  struct AllMembers {',
      `    AllMembers(${members.map((m, i) => `const Asked<${cpp(m)}>& a${i + 1}`).join(', ')}) {`,
      ...members.map((m, i) => `      value.${m.name} = Written<${cpp(m)}>::of(a${i + 1});`),
      '    }',
      `    template <class U, std::enable_if_t<std::is_same_v<U, ${name}>, int> = 0>`,
      '    AllMembers(const U& whole) : value(whole) {}',
      `    ${name} value{};`,
      '  };',
      '  using type = AllMembers;',
      `  static const ${name}& of(const AllMembers& v) { return v.value; }`,
      '};',
      '}  // namespace icd_test',
    ] });
  };
  for (const x of ports) add(x.type);
  return blocks;
}

/** The comparisons of the structs and enumerations of these ports, and what of them cannot be compared. */
function compares(types: TypeReport, ports: readonly Port[]): { blocks: Lines[]; not: string[] } {
  const done = new Set<string>();
  const blocks: Lines[] = [];
  const not: string[] = [];
  const add = (type: DataType) => {
    const held = typeOf(types, type);
    if (!held || held.kind === 'opaque') return;
    // Two recorded types can stand for one C++ type, and it can be compared in one way only.
    const key = held.cppName ?? held.id;
    if (done.has(key)) return;
    done.add(key);
    const name = `::icd_blocks::types::${held.name}`;
    const members = held.kind === 'struct' ? membersOf(types, held) : [];
    for (const m of members) add(m.type);
    const head = ['namespace icd_test {', 'template <>', `struct Compare<${name}, void> {`];
    const tail = ['};', '}  // namespace icd_test'];
    if (held.kind === 'enum') {
      const values = byPlace(held.values ?? []).map((v) => v.name);
      blocks.push({ lines: [
        ...head,
        `  static std::string name(${name} v) {`,
        '    const char* word = "";',
        ...values.map((v) => `    if (v == ${name}::${v}) word = "${v} ";`),
        `    return word + ("(" + text(static_cast<std::underlying_type_t<${name}>>(v)) + ")");`,
        '  }',
        `  static void same(Findings& found, const std::string& where, const ${name}& got, const ${name}& want, const Tolerance&) {`,
        '    if (got != want) found.add(where, "got " + name(got) + ", expected " + name(want));',
        '  }',
        ...tail,
      ] });
      return;
    }
    if (held.cppName !== undefined) not.push(`members of ${held.name} that are not in its record`);
    const lines = members.filter((m) => comparable(types, m.type));
    for (const m of members.filter((m) => !comparable(types, m.type))) not.push(`${held.name}.${m.name}, as its type is opaque`);
    if (!lines.length) return;
    blocks.push({ lines: [
      ...head,
      `  static void same(Findings& found, const std::string& where, const ${name}& got, const ${name}& want, const Tolerance& t) {`,
      ...lines.map((m) => `    ::icd_test::same(found, where + ".${m.name}", got.${m.name}, want.${m.name}, t);`),
      '  }',
      ...tail,
    ] });
  };
  for (const x of ports) add(x.type);
  return { blocks, not };
}

/* ---------- The files ---------- */

interface Made {
  path: string[];
  name: string;
  ports: Ports;
  /** The out ports that a case says something about. */
  checked: Port[];
  types: TypeReport;
}

function madeOf(p: Project, blockId: string): Made {
  const types = typeReport(p);
  const ports = portsOf(p, blockById(p, blockId)!, types);
  const path = blockPath(p, blockId);
  return { path, name: path.join('/'), ports, checked: ports.outs.filter((x) => comparable(types, x.type)), types };
}

function typesFile(p: Project, made: Made, source: string): HarnessFile {
  const { path, name, ports, checked, types } = made;
  const namespace = namespaceOf(path);
  const tag = (x: Port) => `::${namespace}::tags::${x.name}`;
  const { blocks } = compares(types, [...ports.ins, ...checked]);
  const struct = (kind: 'Inputs' | 'Expected', space: 'in' | 'out', all: readonly Port[]): string[] => {
    const of = (x: Port) => `${space}::${x.name}`;
    const list = all.map((x, i) => `const ${of(x)}& a${i + 1}`).join(', ');
    // "explicit": a step names its two parts, so that the compiler says which of them does not fit.
    if (!all.length) return [`  ${kind}() = default;`];
    return [
      `  explicit ${kind}(${list})`,
      `      : ${all.map((_, i) => `p${i + 1}(a${i + 1})`).join(', ')} {}`,
      ...all.map((x, i) => `  ${of(x)} p${i + 1};  // ${x.name}`),
    ];
  };
  return {
    path: `${testPath(path)}.hpp`,
    text: renderTemplate(TYPES_HEADER_TEMPLATE, {
      banner: banner(`What a case of block ${name} is made of`, source),
      header: `icd_blocks/${name}.hpp`,
      helpers: [...written(p, types, [...ports.ins, ...checked]), ...blocks],
      namespace,
      tags: [...ports.ins, ...checked].map((x) => x.name).filter((x, i, all) => all.indexOf(x) === i),
      ins: ports.ins.map((x) => `using ${x.name} = ::icd_test::Value<${fromRoot(x.cpp)}, ${tag(x)}>;`),
      outs: checked.map((x) => `using ${x.name} = ::icd_test::${inexact(types, x.type) ? 'Near' : 'Exact'}<${fromRoot(x.cpp)}, ${tag(x)}>;`),
      inputs: struct('Inputs', 'in', ports.ins),
      expected: struct('Expected', 'out', checked),
    }),
  };
}

/** What make.hpp has to give. */
const needs = (p: Project, block: SoftwareBlock) => ({
  object: block.kind === 'code' && block.source?.form === 'class',
  parts: block.kind === 'parent' ? partsOf(p, block.id) : [],
});

function makeFile(p: Project, block: SoftwareBlock, made: Made): HarnessFile | undefined {
  const { object, parts } = needs(p, block);
  const { path, name, ports } = made;
  if (!object && !parts.length && !ports.calls.length) return undefined;
  const own = `::${['icd_blocks', ...path].join('::')}::Block`;
  const lines: string[] = [];
  if (object) {
    lines.push(
      `// Give the object to test. Its class derives from ${own}.`,
      '// One object is used for all cases. init() comes before each, and has to bring back the start.',
      '// Make it "final", and write "override" on init and step. Include its header above.',
      `// inline auto make() { return ${commentLine(block.source?.symbol || 'YourClass')}{}; }`,
    );
  }
  if (parts.length) {
    lines.push(
      '// The objects that the block needs. A new one is made for each case. Include the headers of your classes above.',
      '// struct Objects {',
      // A reference is an object of yours. A block inside with parts of its own has them as one value.
      ...parts.map(([part, type]) => (type.endsWith('&') ? `//   YourClass ${part};  // derives from ${type.slice(0, -1)}` : `//   ${type} ${part};  // of your objects`)),
      `//   ${own}::Parts parts() { return {${parts.map(([part]) => part).join(', ')}}; }`,
      '// };',
    );
  }
  if (ports.calls.length) {
    lines.push(
      '// A stand-in of yours for each call that the block makes. A new one is made for each case.',
      '// struct Calls {',
      ...ports.calls.map((c) => `//   YourStandIn ${c.name};  // derives from ${c.cpp}`),
      '// };',
    );
  }
  return {
    path: `${testPath(path).slice(0, -'_test'.length)}_make_example.hpp`,
    text: renderTemplate(MAKE_TEMPLATE, {
      comments: [
        `// An example: what the test of block ${commentLine(name)} needs from hand code. Every run writes this file again, so do not edit it here.`,
        `// Copy it to ${makePath(path)}, and write there what is shown below. That file is yours, and is never written over.`,
        '// While it is not there, the test runs nothing and says NOT RUN.', blockLine(block.id),
      ],
      header: `${testPath(path)}.hpp`,
      namespace: namespaceOf(path),
      lines,
    }),
  };
}

/** One step, as it is written into a file of cases. */
const stepLines = (step: { in: string[]; out: string[] }): string[] => [`          {Inputs{${step.in.join(', ')}},`, `           Expected{${step.out.join(', ')}}},`];

/**
 * A new file of cases. Without `cases` it has one empty case with the ID as its name, and in a comment how a step is
 * written. `cases` is for values that are worked out by the reference of charts and logic blocks.
 */
export function caseFileText(p: Project, blockId: string, file: CaseFile, cases?: readonly FilledCase[]): string {
  const { path, name, ports, checked, types } = madeOf(p, blockId);
  const example = {
    in: ports.ins.map((x) => `in::${x.name}{…}`),
    out: checked.map((x) => `out::${x.name}{${inexact(types, x.type) ? 'value, tolerance' : 'value'}}`),
  };
  const help = [
    '// One step is one call of the block:  {Inputs{values of all in ports}, Expected{what is expected}},',
    `//   ${commentLine(stepLines(example).map((l) => l.trim()).join(' '))}`,
    '// An array is {{1, 2, 3}}, or ::all(value). A struct is {{1, 2, 3}} with all its recorded members in their order. For an out port that a step does not look at: {icd_test::unchecked}.',
    '// A third entry of a step is a function of yours, bool (*)(), that says whether the step was right.',
    '// A case without a step is reported as not run.',
  ];
  return renderTemplate(CASES_TEMPLATE, {
    comments: [
      commentLine(`// Cases of requirement ${file.id} of block ${name}${file.title ? `: ${file.title}` : ''}`),
      '// Written once. It is yours: add steps and cases.',
      blockLine(blockId),
      '//',
      ...help,
    ],
    header: `${testPath(path)}.hpp`,
    namespace: namespaceOf(path),
    name: file.cases,
    cases: (cases ?? [{ name: file.id, steps: [] }]).map((c) => ({ name: quoted(c.name), lines: c.steps.flatMap(stepLines) })),
  });
}

const ONE_OBJECT = '  // One object for all cases, so that an init() that does not bring back the start is found.';

function runnerFile(p: Project, block: SoftwareBlock, made: Made, files: readonly CaseFile[], make: HandFile | undefined, source: string): HarnessFile {
  const { path, name, ports, checked, types } = made;
  const { object, parts } = needs(p, block);
  const root = block.kind === 'parent' && block.parent === undefined;
  const own = `::${['icd_blocks', ...path].join('::')}::Block`;
  const hand = block.kind === 'code';
  const member = (x: Port, i: number, side: 'i' | 'o') => `  ${x.cpp} ${side}${i + 1}${x.initial === undefined ? '{}' : ` = ${x.initial}`};  // ${x.name}`;
  const inNames = [...ports.ins.map((_, i) => `held.i${i + 1}`)];
  // In the order of the header: the values and the calls are in one struct.
  const braces: string[] = [];
  let value = 0;
  for (const x of headerPorts(p, block).in) braces.push(x.call ? `calls.${x.name}` : inNames[value++]);
  const outs = ports.outs.map((_, i) => `held.o${i + 1}`);

  const parameters: string[] = [];
  const args: string[] = [];
  const makeLines: string[] = [];
  const call: string[] = [];
  const through = (what: string, type: string, argument: string) => { parameters.push(`${type}& ${what}`); args.push(argument); };
  const step = `{${braces.join(', ')}}, {${outs.join(', ')}}`;
  if (ports.calls.length) { makeLines.push('  Calls calls{};'); through('calls', 'Calls', 'calls'); }
  if (hand && !object) call.push(`  ${own}::step(${step}, {});`);
  else if (object) {
    makeLines.push(ONE_OBJECT, '  static auto object = make();', `  ${own}& block = object;`, '  block.init();');
    through('block', own, 'block');
    call.push(`  block.step(${step}, {});`);
  } else {
    if (parts.length) makeLines.push('  Objects objects{};', `  ${own} block{objects.parts()};`);
    else makeLines.push(ONE_OBJECT, `  static ${own} block{};`);
    makeLines.push('  block.init();');
    through('block', own, 'block');
    if (root) {
      makeLines.push(`  ${own}::Outputs written{};`);
      through('written', `${own}::Outputs`, 'written');
      call.push(
        `  const ${own}::Inputs in{${inNames.join(', ')}};`,
        '  block.step(in, written);',
        ...ports.outs.map((x, i) => `  held.o${i + 1} = written.${x.name};`),
      );
    } else call.push(`  block.step(${step});`);
  }
  parameters.push('Held& held');
  args.push('held');
  // A block without an in port or an out port uses nothing of `held`.
  if (!call.some((l) => l.includes('held.'))) call.unshift('  static_cast<void>(held);');

  const notCompared = [
    ...ports.outs.filter((x) => !checked.includes(x)).map((x) => `out port ${x.name}, as its type is opaque`),
    // A port that only hands on has no variable: there is nothing that the block writes.
    ...portsInOrder(block).filter((x) => x.direction === 'out' && !x.call && !ports.outs.some((o) => o.name === x.name)).map((x) => `out port ${x.name}, which only hands on an in port`),
    ...compares(types, checked).not,
  ].join('; ');

  // A chart or a logic block is generated whole, so its test never waits for hand code.
  const notYet = !hand && block.kind !== 'parent' ? undefined : {
    when: `#if defined(${NO_HAND_CODE})${make ? ` || !__has_include("${makePath(path)}")` : ''}`,
    why: [
      ...(make ? [`#if defined(${NO_HAND_CODE})`] : []),
      '  const char* why = "Not run: hand code that this test needs has no Bazel label. BUILD.bazel says of which block.";',
      ...(make ? ['#else', `  const char* why = "Not run: ${notWritten(make)}";`, '#endif'] : []),
    ],
  };

  return {
    path: `${testPath(path)}.cpp`,
    text: renderTemplate(RUNNER_TEMPLATE, {
      banner: banner(`The test of block ${name}`, source),
      includes: [`${testPath(path)}.hpp`],
      notYet,
      cases: [...(make ? [make.path] : []), ...files.map((f) => f.path)],
      namespace: namespaceOf(path),
      held: [...ports.ins.map((x, i) => member(x, i, 'i')), ...ports.outs.map((x, i) => member(x, i, 'o'))],
      start: ports.ins.length
        ? ports.ins.map((x, i) => (x.initial !== undefined ? `  held.i${i + 1} = ${x.initial};` : x.type.length === undefined ? `  held.i${i + 1} = ${x.cpp}{};` : `  held.i${i + 1}.fill({});`))
        : ['  static_cast<void>(held);'],
      parameters: parameters.join(', '),
      call,
      make: makeLines,
      take: ports.ins.map((_, i) => `    held.i${i + 1} = step.in.p${i + 1}.value;`),
      arguments: args.join(', '),
      // A cast lets hand code write to an in port, which is the signal of another block. A root gets a copy.
      unchanged: root ? [] : ports.ins.flatMap((x, i) => (comparable(types, x.type) ? [`    ::icd_test::unchanged(found, "${x.name}", held.i${i + 1}, step.in.p${i + 1}.value);`] : [])),
      compare: checked.flatMap((x, i) => [`    ran.checked = ran.checked || step.out.p${i + 1}.checked;`, `    ::icd_test::check(found, "${x.name}", held.o${ports.outs.indexOf(x) + 1}, step.out.p${i + 1});`]),
      requirements: files.map((f) => ({ id: quoted(f.id), title: quoted(f.title), cases: f.cases })),
      block: quoted(name),
      notCompared: quoted(notCompared),
    }),
  };
}

/** icd_blocks_test/harness.hpp, which all harnesses of a folder share. */
export const harnessSupport = (source: string): HarnessFile => ({ path: SUPPORT_PATH, text: renderTemplate(SUPPORT_TEMPLATE, { banner: banner('What the tests of the blocks share', source) }) });

/** The test of one block, and the files that are written once for the team. A block of every kind has one. */
export function harnessOf(p: Project, blockId: string, source: string): Harness | { leftOut: string } {
  const checked = headerContext(p, blockId, source);
  if ('leftOut' in checked) return checked;
  const block = blockById(p, blockId)!;
  const made = madeOf(p, blockId);
  const cases = casesOf(p, blockId);
  const example = makeFile(p, block, made);
  const hand = example && { block: blockId, path: makePath(made.path), example: example.path };
  return {
    files: [typesFile(p, made, source), runnerFile(p, block, made, cases, hand, source), ...(example ? [example] : [])],
    ...(hand && { hand }),
    once: [...cases.map((f) => ({ path: f.path, text: caseFileText(p, blockId, f) }))],
  };
}
