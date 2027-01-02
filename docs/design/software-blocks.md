# Block diagrams of the software

Issue #427, for the plan in #426. A design. Only the meaning of charts (#445) and of logic (#448) is being built beside it, without stored data. Every later issue of the plan works from this page. **Where an issue and this page differ, the page wins.** The differences are listed in [What this page changes](#what-this-page-changes-in-the-issues).

**In one paragraph.** A project gets one more part: blocks of software. A block is a piece of hand-written C++, a state machine, a logic diagram, or a parent that holds other blocks. The blocks are in the design, so they are in commits, checksums and baselines. From them the workbench writes C++: one header for each block, the code that calls the blocks in order, and all code of charts and logic blocks. Hand code that does not match the diagram does not compile. Two people can change one diagram: what fits is put together, and what does not is asked, on the diagram. A project without blocks is not changed by a single byte.

The numbered rules of meaning are in two pages of their own: [software-blocks-charts.md](software-blocks-charts.md) (#445) and [software-blocks-logic.md](software-blocks-logic.md) (#448). This page has the records, the shared rules and the files.

## 1. The problem

Today the wiring of a program is written by hand: an "executive" that calls components in a fixed order and passes data. A drawing of it is a second truth, and the two drift apart. The workbench knows which signals reach an LRU, but not what the software does with them.

- **The diagram owns the structure**: ports, wiring, rates, execution order, state machines and simple logic.
- **C++ owns what a code block does inside.**
- **The workbench generates** the header of every block, the calling code, and all code of chart and logic blocks.

It does **not** try to be a tool for general model-based design. No filters, integrators, lookup tables, trigonometry or control laws: these are code blocks. No simulation of a whole model. No reading of C++ to find ports. No threads, and no asynchronous messages. No claim about certification.

The first use: model the wiring of an existing executive as blocks, generate the calling code, and compare it with the hand-written one (#454).

### Decided by the owner

From #426, unchanged:

1. Three kinds of leaf block: **code** (hand-written C++; the diagram is a view of it), **chart** (state machine; generated), **logic** (logic diagram; generated). A parent block holds only other blocks. All kinds get the same generated interface header.
2. A block stands for a function, a class, or a parent with sub-blocks. A block is one low-level-requirement component. Each low-level requirement is owned by exactly one block. High-level requirements are allocated to blocks many to many.
3. Lines as in Simulink: scalar thin; array or list thick; struct (nonvirtual bus) two thin lines with a dashed centre; function call dashed. All lines are one way.
4. A signal's name is the variable name that the producer instantiates. Names go downstream and are shown as `<name>` where they arrived from upstream. Data types can be switched on in the view (`name : type`).
5. Rate and execution order are set on the block (right click). The order is a small number in the corner of the block, as in Simulink. Sub-blocks have an order of their own.
6. State machines as in Stateflow: `[condition]` on transitions; a transition can require that a condition has been true for a time; substates; a dot for where to start. The workbench generates the code.
7. Logic blocks use a closed list: AND, OR, NOT, XOR; comparators; select; latch; edge detect; on and off time delay; unit delay; constants; add, subtract, negate, abs, min, max; multiply by a constant. Their outputs are booleans, and arithmetic is allowed only on the way to a comparison. Division, signal times signal, filters, integrators, lookup tables and trigonometry stay in code blocks.
8. A gate has one or many inputs, by an option. With one vector input it gives one value for the whole vector; with several inputs it works element by element. The generated code gives the same results as the Simulink Logical Operator block.
9. Arithmetic in logic blocks: the same type on both inputs, no hidden conversion, units must match. Equivalence with Simulink is promised for logic, not for integer arithmetic.
10. Call-style ports are modelled as function-call lines. Queues and handles are opaque types carried on a signal.
11. From SCADE: a feedback loop needs an explicit delay; one fixed execution order; two rates connect only through an explicit rate change.
12. A block opens its source. A block whose code or header is stale is flagged. Each block gets a generated test harness, traced to its low-level requirements.

Decided on 2027-01-01:

13. The C++ that uses the generated files is built with **Bazel**.
14. Bazel is for the C++ code only. ICD Workbench itself keeps npm.
15. Signals and the block model need a clear way to handle merge conflicts. See [Two people change one model](#two-people-change-one-model).
16. **NaN**: "NaN as false is fine for the time being." A comparison is as in C++: with a NaN only `!=` is true. The same for charts and logic.
17. **Integer overflow**: "Wrap around is fine for now." "This kind of logic should be explicitly added." The tool adds no hidden protection. Who wants a NaN or an overflow handled draws it.
18. **NAND, NOR and NXOR** are on the closed list, with those of item 7.
19. **New elements**: "It should be straight forward to add new blocks as these have a simple translation to code." See [One definition for each element](#one-definition-for-each-element). Only the owner adds to the list.

### How it looks

- In ports are left on the block, out ports right, each with its name. The order number is in the top right corner: `1`, `2`, and `1.1`, `1.2` for the blocks inside. It is shown after the order has been resolved.
- Every line ends in an arrowhead. Its label is the variable name. With types on: `nav_state : NavState`, `flags : uint8[64]`.
- A chart: a state is a box with round corners. A state can hold substates. A transition drawn from the edge of an outer state leaves from any of them. A dot with an arrow marks where to start, also inside an outer state. `[condition]` stands on the arrow, for example `[duration(low_pressure, sec) > 2]`.
- A logic block: a gate with three ports shows three. Examples: `a > 50 AND b < 10`, then ON DELAY 2 s, gives `alarm`. OR over a `bool[8]` gives `any_fault`. `abs(a - b) > limit`, ON DELAY 2 s, LATCH, gives `fault`.

## 2. Words

Proposed text for the table in `CLAUDE.md` (#453 puts it in):

| On screen | In the code, never on screen |
|---|---|
| block | `SoftwareBlock` (the name `Block` is taken in `core/descriptions/find.ts`) |
| block inside, parent block | child |
| port, in port, out port | input, output, inport, outport |
| line | connection, wire, edge, link (between blocks) |
| signal name (of a line) | variable, label |
| block header | interface header |
| code block, chart block, logic block | leaf |
| rate | sample time, period |
| order | priority, sequence |
| rate change | rate transition |
| delay (on a line) | `delayed`, unit delay, z-1, memory |
| chart | state machine, flow chart |
| state, substate, outer state | superstate, parent state, node |
| transition | edge |
| element (of a logic block) | operator, primitive |
| gate | AND, OR, NOT, XOR, NAND, NOR, NXOR only; not for other elements |
| enumeration, value (of an enumeration) | enum, enumerator, literal |
| existing type | external, imported, foreign type |
| start step | offset, phase |
| generated code | glue, executive |

`test/oneWordOnly.test.ts` already refuses "input" and "interface" on screen. So screens say "in port" and "block header". It gets new words to refuse, each with the word to use: `inport`, `outport`, `sub-block` (block inside), `superstate` (outer state), `state machine` and `flow chart` (chart), `rate transition` (rate change), `interface header` (block header), `glue` (generated code). #439 adds the first, and each issue adds those of its own subject. Do not add "output", "link", "connection", "edge", "priority" or "node" as such: they are right elsewhere on screen. "Block" stays allowed as a verb ("blocks a release").

Generated C++ may use `In`, `Out` and `glue`. A template folder gets an entry with a reason in the `FILES` list of that test.

## 3. Records and IDs

All shapes are stored by **#428 at once**, also those that are used later. Reason: a named need of the storage format may not be made wider once a version with it is published (`src/storage/newerForms.ts`). **Publish no version with blocks before the shape of charts and elements is final**: until #445, #448 and #451 are joined, `work/mbd` does not go to `main`, as a version can be published from there at any time. The owner reviews `work/mbd` before that, and nothing is published before this review. So until then the stored form can still be corrected, without a need name and without reading the old shape. Test projects with blocks are thrown away when it changes. After that, a new field needs a new need name. So does a new kind of element, see [below](#a-new-element-and-stored-data).

In `src/core/model/types.ts`:

```ts
/** In the design. Both lists are absent when empty. */
interface Design { /* … */ blocks?: SoftwareBlock[]; blockTypes?: BlockType[] }
/** Beside the design, in Project. Absent when empty. */
interface Project { /* … */ blockPlaces?: BlockPlaces[]; blockSettings?: BlockSettings }

type BlockKind = 'parent' | 'code' | 'chart' | 'logic';

interface SoftwareBlock {
  id: string;                     // ICD-BLK-nnnnnn
  name: string;                   // a C++ identifier; one under each parent, also without regard to case
  kind: BlockKind;
  description?: string;
  parent?: string;                // ID of a parent block. Absent: a root block, which is one program
  lrus?: string[];                // root only: permanent IDs (Device.uid) of the LRUs that run it
  rateHz?: number;                // more than 0. Absent: the rate of its parent
  startStep?: number;             // whole, from 1 to the ratio: the step of the parent at which it runs first. Absent: 1
  order?: number;                 // whole, from 1, among its neighbours. Absent: follows the data
  ports: BlockPort[];
  source?: BlockSource;           // kind code only
  chart?: Chart;                  // kind chart only
  logic?: LogicDiagram;           // kind logic only
  lowLevel?: BlockRequirement[];  // owned
  highLevel?: BlockRequirement[]; // allocated
}

interface BlockPort {
  id: string;                     // <block ID>-Pnnnnnn
  name: string;                   // a C++ identifier; one in each block. Of an out port: the variable name
  place: number;                  // whole, from 1: the order on screen and in code. Equal: the lower ID first
  description?: string;           // why it is as it is
  direction: 'in' | 'out';
  type?: DataType;                // absent: not set yet. Never set for a call port
  from?: string;                  // THE LINE that feeds this port: ID of the port, or of the logic element, it comes from
  calls?: string;                 // the line of a call port: ID of the next port on the way to the provider
  call?: CallSignature;           // a call port: 'out' calls, 'in' provides
  optional?: true;                // in: may have no line
  delayed?: true;                 // in: reads the value of the last step
  rateChange?: true;              // in, or out of a parent: the line that feeds this port may join two rates here
  passesOn?: string;              // out, code block: ID of the in port that it hands on unchanged
  initial?: string;               // out: value before the first step. optional in: value without a line. See "Initial values"
  icd?: PortBinding[];            // root only
}

interface DataType { base: string; length?: number; unit?: string }  // base: a basic type, or the ID of a BlockType
// Basic types: bool int8 uint8 int16 uint16 int32 uint32 int64 uint64 float double

interface BlockSource {
  form: 'function' | 'class';
  path?: string;                  // relative to the source root, with /
  symbol?: string;                // class: its full name. function: absent, the header fixes it
  target?: string;                // Bazel label of the library with this code, for example //src/nav:nav_filter
}

interface CallSignature { parameters: CallParameter[]; returns?: DataType }  // the function has the name of the port
interface CallParameter { id: string; name: string; place: number; type: DataType; direction: 'in' | 'out' }  // <port ID>-Annnnnn

interface PortBinding { id: string; lru?: string; signal?: string; message?: string; discrete?: string }  // <port ID>-Bnnnnnn
interface BlockRequirement { id: string; title?: string; url?: string }  // id: as the requirements tool has it

interface BlockType {
  id: string;                     // ICD-BTY-nnnnnn
  name: string;                   // a C++ identifier; one in the project
  kind: 'struct' | 'enum' | 'opaque';
  description?: string;
  members?: BlockTypeMember[];    // struct
  base?: string;                  // enum: int8 to uint64, the C++ type below it
  values?: BlockEnumValue[];      // enum: at least one
  // An existing type, see below. Opaque: cppName always, header but for one such as void*. Struct and enum: both, or neither
  header?: string;                // what to include: queue/handle.hpp, or <matrix/dense.hpp> with its signs
  cppName?: string;               // full C++ name, without :: in front
  target?: string;                // Bazel label of the library with this header
  initial?: string;               // opaque and existing struct: a C++ expression. Absent: T{}
}
interface BlockEnumValue { id: string; name: string; place: number; number: string; description?: string }  // <type ID>-Vnnnnnn
interface BlockTypeMember { id: string; name: string; place: number; type: DataType; initial?: string }  // <type ID>-Mnnnnnn

interface Chart { start?: string; states: ChartState[]; transitions: ChartTransition[] }  // start: the dot
interface ChartState {
  id: string;                     // <block ID>-Snnnnnn
  name: string;
  description?: string;           // why it is as it is
  outer?: string;                 // ID of the state around it
  start?: string;                 // the dot inside this state: ID of a substate
  entry?: ChartAction[]; during?: ChartAction[]; exit?: ChartAction[];
}
interface ChartAction { id: string; port: string; value: string; unit?: string }  // <state ID>-Annnnnn; port: ID of an out port of this block; value as typed. unit: see "A number and its unit"
interface ChartTransition {
  id: string;                     // <block ID>-Tnnnnnn
  description?: string;           // why it is as it is
  from: string; to: string;
  condition?: string;             // as typed, without [ ]. Absent: always true
  units?: Record<string, string>; // by port ID: the unit in which the numbers of the condition were written
  order: number;                  // whole, from 1: among those of one state that leave it, or among its inner ones
}

interface LogicDiagram { elements: LogicElement[] }
interface LogicElement {
  id: string;                     // <block ID>-Ennnnnn
  name?: string;
  description?: string;           // why it is as it is
  kind: string;                   // see below. Any text is stored; Checks says when it is not on the list
  from?: Record<string, string>;  // ITS LINES: port number, from '1', to the ID of an in port or element
  inputs?: number;                // gates but NOT: how many in ports, from 1
  op?: '==' | '!=' | '<' | '<=' | '>' | '>=';   // compare
  value?: string[];               // constant, multiply, compare: one entry, or one for each element of a vector
  tolerance?: string;             // compare: == and != on float and double only
  type?: DataType;                // constant, unit-delay, and compare with `value` or `tolerance`: what the number is, with its unit
  start?: string;                 // unit-delay, latch: the value before the first step
  wins?: 'reset' | 'set';         // latch. Absent: reset
  edge?: 'rising' | 'falling' | 'both';         // edge
  time?: { value: number; unit: 'ms' | 's' };   // on-delay, off-delay
}

interface BlockPlaces { id: string; at: Record<string, { x: number; y: number }> }  // id: block; keys: what is drawn inside it
interface BlockSettings {
  sourceRoot?: string; generatedFolder?: string;  // relative to the project folder, with /
  bazel?: false;                  // absent: BUILD.bazel is written
  bazelVisibility?: string[];     // labels. Absent: everybody
  tests?: false;                  // absent: the test programs are written
  requirementFiles?: string[];
  requirementBlocks?: string[];   // StrictDoc blocks that count as requirements beside REQUIREMENT, such as LOW_LEVEL. Without [ ]
  requirementLevels?: { by: 'id' | 'file'; high: string[]; low: string[] };
  retiredStatuses?: string[];
}
```

Element kinds: `AND OR XOR NAND NOR NXOR NOT compare select latch edge on-delay off-delay unit-delay constant add subtract min max negate abs multiply`. A `compare` with `value` has one in port and shows `> 50` on its face. Without it, it has two.

### A line is a field of the port that it feeds

There is no list of lines. Each port that receives something says where it comes from, in `from`. So it is not possible to store two lines to one port, and two people who do that change **one field**, which the merge already asks about. A line never points from a block that is gone, and most lines of two people are in different files.

The line has a permanent ID all the same: the ID of the port that it feeds. For a logic element it is `<element ID>.<port number>`. It is never the place in a list. Code sees lines through one function: `linesOf(p, parentId): { id, from, to, call }[]`.

| Port | `from` is | The line lies in |
|---|---|---|
| in port of a block | an out port of a neighbour, or an in port of the parent | the parent |
| **out** port of a parent | an out port of a block inside, or one of its own in ports | the parent itself |
| out port of a logic block | an element, or an in port | the logic diagram |
| in port of a root, out port of a code or chart block | not allowed | |

A call port is the other way round, as many callers can call one provider. The caller stores `calls`: a provider among its neighbours, or a call port of its parent. A parent that provides a call stores `calls` to the block inside that does it.

Root blocks are not joined by lines. They are separate programs, and what passes between them is a signal of the ICD.

### Rules for IDs and references

| Question | Answer |
|---|---|
| How is a number given? | Six random digits by `newNumbers.ts`, for **every** ID above, also of inner parts. Two Git branches then hardly ever give one ID twice. Should they, it is a question like any other field that both set. `withFreeIds` gives a new ID only to LRUs and buses today, and is not widened. Removed numbers are not given again (`removedIds`) |
| In memory | References are permanent IDs in memory **and** as stored, as `SourceNeed.receiver` is today. `src/core/stored/names.ts` is not changed. Block names are not unique in a project, so a name could not stand for a block. What follows: whatever shows, prints or exports a block, port, type or `lrus` entry looks the name up. Changes, notes and questions of a merge do it through `inWords` and `namesIn` of `changeWords.ts`, which #428 teaches the new IDs, also the inner ones. No screen and no message shows a bare ID where there is a name. Renaming an LRU changes no block. Text for `CLAUDE.md` (#453): "Stored data refers by permanent ID, the page reads names. Blocks, and needs for sources, go by permanent ID in memory too." |
| The block of a port | The part of the ID before `-P`: `blockOfPort(id)`. An inner ID that does not begin with the ID of its record is a damaged record |
| A block is moved or renamed | No ID changes |
| Order in lists | **Means nothing, in any list.** All are kept sorted by ID: by every edit, after every merge, and when written. What has an order has a number for it (`place`, `order`), and equal numbers go by ID, compared by character code |
| Text with names | The port that an action sets (`ChartAction.port`) is the permanent ID of an out port of the same block, in memory and as stored, like every other reference. So are the keys of `units` of a transition. Only the `condition` of a transition and the `value` of an action are text with names. They hold port names **as typed**, because text that does not parse is kept too. `renamePort` rewrites the name in the same edit, in all conditions and actions of that block. After a merge that left an old name, Checks finds it |
| Initial values and constants | Text: `true`, `false`, a decimal number, or for an enumeration the **ID** of a value. No `nan` or `inf`. Absent is zero or `false`, and the inspector says "not set, so 0". Of an enumeration, absent is the value with the number 0. Where there is none, it is an error until one is chosen |
| Whole numbers | Exact in all 64 bits, in charts **and** in logic. The evaluators hold `int64` and `uint64` as `bigint`, as `logic/basics.ts` does. Charts hold them in the same way (rule R28) |
| Arrays | A fixed length, 1 to 65,535. `float[1]` is not `float`. A list of changing length is a struct with an array and a count. `initial` is for each element |
| A struct as `initial` | Not possible on a port. Its members have initial values of their own, or the type has one |
| A requirement that is high and low level | In `requirementLevels` the longest entry that fits an ID or a file wins. When the longest of both lists are equally long, such as the same entry in both, the requirement is both: owned by one block, and allocated to any. #443 and #444 hold the level as a list |

### Enumerations

- A type of kind `enum` is the `base` of a port, a member, a parameter of a call, or an array. It has no unit. Two ends agree only when they name the same type.
- Each value has an ID, a name, a place and a **number**. The number is typed, and never follows from the place: a value put in between must not change what recorded data and other programs hold. Numbers are whole, fit the base, and are different. Names are C++ identifiers, and different.
- Stored fields name a value by its **ID**: `initial`, and `value`, `start` of an element. Text names it with its type: `mode == Mode::Standby`. **The type name is always needed.** So a name alone is always a port, and a port and a value can have one name.
- Conditions and logic have only `==` and `!=`. No order, no arithmetic, no conversion to a number. `select`, `constant` and `unit-delay` take enumerations. An action sets an out port to a value, or to an in port of the same type. The out ports of a logic block stay `bool`.
- Hand code can put a number into it that no value has. Then `==` is false for each value, and `!=` true, as in C++.
- Renaming a value or a type rewrites the text of all charts that name it, in the same edit. A value or a type that is in use is not removed: the refusal names where.
- On a root port, the ICD signal is of type `enum`. #452 compares by number: a number that one side lacks is an error, another name is a warning.

### Types that exist in hand-written code

With `header` and `cppName` the type is **used and never generated**. All generated code knows it as `types::<name>`, which is another name for it.

- **Struct and enum**: what is recorded is held against the header when it compiles, by a `static_assert` for each member and its type, for the base, and for each value and its number. So the record cannot drift without a word. What the record does not list is **not** noticed: a member or a value that is only in the header. Members may be left out for that reason. An array in it must be `std::array`. Members have no `initial` of their own. What does not fit this is opaque.
- **Opaque**: nothing is known about the inside. The type must have a default constructor and copy assignment (a `static_assert` says so). For anything else use a pointer, which the hand code owns. A `delayed` port copies the value at each step.
- **`header`** is stored as typed. With `<` and `>` it is included so, otherwise in quotes. Refused: a path that is absolute or has `..`, quotes, a backslash, a line break. An opaque type such as `void*` needs none.
- **`cppName`** takes letters, digits, `_`, `::`, and for templates `<`, `>`, `,` and spaces. An opaque one also takes `const` in front and `*` at the end. No reference (`&`): nothing could be assigned.
- **`initial`** is **one C++ expression on one line**, for a type that holds something undefined after `T{}`, as some matrix types do. It is written into the program **as it is**, so it is code and not data: Changes shows it as a whole, and a review reads it like code. Refused: more than 200 characters, a line break or control character, `;`, `#`, `\`, quotes, `//`, `/*`, brackets that do not match, a comma outside brackets. That it compiles, only the compiler says.
- **`target`** goes into `deps` of `:types`. That library must not depend on a block, or Bazel reports a circle. Without a label, a comment in `BUILD.bazel` says that it is missing.

### A number and its unit

A number that is typed has a unit, also when nobody writes it. When one person changes a port from m to ft, and another writes `> 60` in the same block, both fit as records, and the 60 would mean feet. A merge cannot see that, and Git even less. So **the unit is stored with the number**:

- A `compare` with a `value` or a `tolerance` has a `type`, as a constant has. It must be that of the port.
- A transition has in `units` the unit of each port that its condition compares with a number, by port ID. An action that sets a number has `unit`, that of the out port. Ports without a unit are not listed.

The screens fill this in from the port when the number is typed, and show it beside the number. When the type of a port changes, nothing below it is changed: each number is an **error** ("50 was written in m, and baro_alt is in ft") until a person has confirmed or changed it. So a merge asks, and after a merge by Git it is found by Checks. `multiply` has no unit to compare.

### Signals, LRUs, endpoints

- A root block names the **LRUs** that run it, not software endpoints. Redundant LRUs run the same program, so it is a list. Endpoints (`targets`) are beside the design, so a baseline would hold a reference to nothing. The owner also wants the names of SIL, HIL and recorders outside the ICD.
- A port of a root block has at most one `PortBinding` for each LRU, with either `signal` (and `message` if it must be a certain frame) or `discrete`. `lru` absent: the same for all LRUs of the block. `lru` is a `Device.uid`. Where an LRU receives the signal from several LRUs, as from two air data computers, a binding without `message` does not say which one the port reads. That is a warning.
- Deleting a signal, discrete, message or LRU removes the binding or the entry in `lrus`, and the preview says so, as for the other references in `src/core/instances/`. Replacing a signal moves the binding to the new one, as `needsWithSuccessors` does.

### What is refused, and what is found

An **edit** refuses what has no meaning. **Opening** a project does not: after a Git merge it must open, and Checks says what is wrong. Only a damaged shape (wrong type of a field, an unknown `BlockKind`, an inner ID of another block) is refused on opening, with file, record and field. No function may hang on wrong data, for example on a parent that is inside itself.

## 4. Where it is stored

### Blocks and types: inside the design

**Choice:** `blocks` and `blockTypes` are parts of the design. They are in commits, `designSum`, Changes, releases and baselines.

Reason: generated code must be made again from a baseline, to the byte. And a changed wiring is a changed design: approvals given for the old one must end.

### Places: beside the design

**Found:** `device.diagram` is **inside** the checksum today. An LRU moved by 5 px gives a change in Changes, another `designSum`, and so new approvals. (Tried in a test that was not kept.) So it is no example to follow.

**Choice:** `blockPlaces` is beside the design, and in the project, so that a team shares it. Moving a block is no change of the design and ends no approval. A move can never hide a change of the design, as the two are in different files and on different screens.

- **Opening a diagram never makes a change to save.** Blocks without a place are arranged for the view only (`arrange`, #442).
- **The first edit inside a parent stores the places of all its blocks**, in the same `update`, so with one Undo. From then on a new block does not move the others. Without this it would: in a trial with 50 random blocks, only 36 to 45 % stayed where they were after one block with a line was added (#458).
- **A block without a place among blocks with one** (after a merge, or an import): the others stay, and it gets a free place by `arrange`, which takes given places as fixed. It is stored with the next edit in that parent.
- **A baseline** holds no places. It is drawn with the places that its blocks have today, by ID, and the rest is arranged.
- **Routes of lines are worked out, never stored.** A route follows from the places and the lines. Stored, each would be one more thing to conflict, and wrong after every move. A line without a free way comes back with `clean: false`. It is drawn the short way, with a sign and the words "No free way for this line. Move the blocks apart, or press Arrange." It is no finding. It is not dashed: that means a call.

`blockSettings` is beside the design too: it says where files are on disk, not what the program is.

**Where the two folders may lead** (`sourceRoot`, `generatedFolder`, #436). Both are stored from the project folder, with `/`, and can begin with `..`: the hand code normally lies beside the folder of the design and not in it. An absolute path is refused. A team can also keep the design in a repository of its own, apart from the code, as [git.md](../git.md) advises. So, after symbolic links are followed, a place is allowed when it is

- inside the Git repository that holds the project folder (the nearest folder above with `.git`, a file or a folder), or without Git inside the project folder, **or**
- in the editor, inside a folder that the person has open in the workspace, when the workspace is trusted.

The setting can come from another person, and a folder that the person opened is their own choice. The command line has no workspace: there a place outside the repository is named with `--out`. `settingPlace` in `src/storage/generatedFiles.ts` is the one function that decides, and the host hands it the list of open folders. Nothing is read or written in a `.git` folder.

Inside the project folder, generated files go only into `generated` or a folder below it (compared without regard to case). One fixed name, and no list of the forbidden ones: a later version can add folders of its own, and no folder of the workbench is ever called `generated`. Opening, saving, **Copy Project** and the revision leave it alone. Outside the project folder the rule above counts, and `generatedFolder` never holds the project folder nor lies in a `.git` folder. `sourceRoot` is only read, so for it only the place counts. `refusedPlace` is the one rule for this, for the setting and for `--out`.

When the setting is changed, the generated files at the old place stay. The editor names that folder, and the person removes it. A run that was killed can leave files ending in `.icd-part`. They are named and not removed: a second run could be writing them, and after a run that could not put a file back, one of them holds its old text.

**A place is judged at each read and each write**, never once for all, and never by who set it. What was judged is the place after the links, and only that one is read and written. Right before a file is moved into place or taken away, its folder is looked at again, so a link that was changed meanwhile stops the run. Between that look and the move there is still a moment, which Node gives no way to close. A project that is stored again while its files are compared is not written: the person looks, and asks again.

**When it is compared.** After each save and each change by others, when the editor or the page gets the focus, and when something changes in the folder of generated files, which is watched while the page is open. One comparison runs at a time, and all that is asked meanwhile is one more. From a save until its comparison is there, nothing says that the files are as generated. A change of a type changes only `types.hpp`, so the blocks with such a type on a port say **stale types**. A block says **stale test** when only its test differs, **missing cases** when a file of cases is not there, and **old cases** when one is there for it that no test uses. The command and the editor look for those in one function, `compareFolder`.

The editor writes nothing in a workspace that is not trusted, and shows the whole path of a folder before it writes there the first time. The requirement files keep their own rule, inside the project folder.

### The folder

| Path | Holds |
|---|---|
| `blocks/ICD-BLK-nnnnnn.json` | one block with its ports, chart or logic |
| `block-types/ICD-BTY-nnnnnn.json` | one type |
| `block-places.json` | all places |
| `committed/blocks/…`, `committed/block-types/…` | as for every list of the design |
| `project.json`, key `blockSettings` | the settings |

The files of one parent are **not** in a folder of their own: a block that moves to another parent keeps its file, so Git shows one changed line.

Files of blocks and types are written with two spaces and without a number for the place of the record in its list. Each field of the block itself has a line of its own, but for [fields that are one value](#fields-that-are-one-value). Of an entry of a list, such as a port, the ID is on one line and all else on the next. The `description` of a port, state, transition or element is on the line of the ID. Tried with `git merge-file`, 200 times for each row, lists sorted by ID:

| Two branches change, in one file | 3 entries | 10 entries | 40 entries |
|---|---|---|---|
| two neighbours | merged | merged | merged |
| one removes an entry, one changes another | merged | merged | merged |
| each adds an entry | 58 % merged | 83 % | 97 % |
| two fields of one entry | Git stops | Git stops | Git stops |
| one replaces an entry by a new one, one changes the old one | Git stops | Git stops | Git stops |

In these trials Git merged right, or stopped. The last row is why an entry has no line for each field. With such lines Git took the new port for the old one with another ID, and gave it the type or the line that the other person had set on the old one, without a word. Next to the changed line of the ID it stops. A `description` on a line of its own was tried above the ID, below it and last. In each place Git joined some of 534 trials wrong without a word: it gave the text or a field to another entry, or brought back one that somebody had removed. On the line of the ID none was wrong. Different blocks are different files and never meet. Where Git stops, see [Git](#git).

`block-places.json` has the form of `people.json`: the key on one line, the place on the next, a last line that never changes. As with that file, the workbench reads it with the markers of an unfinished merge in it, and takes the later entry. So places never stop a project from opening.

New file `src/storage/blockFiles.ts`, entered in `src/storage/layout.ts` for all forms from 4 on, as the release policy is.

### Older versions

One new need in `NEEDS` of `src/storage/newerForms.ts`: **`software-blocks`**, present when any of the four parts is. An older version then refuses the project before it takes a lock, and says to update. It must: it would release a baseline without the blocks. No new format number. A project without the four parts is written byte for byte as before.

### PostgreSQL

**No new table.** Each of the four parts is one value in `project_parts`, by its key, as `sourceNeeds` is. A new table would raise `meta.format`, and older versions would then refuse the **whole database**, also the projects without blocks.

Price: a change of one block writes the value of all. #428 measures this with 2,000 blocks and writes the number into `docs/database.md`.

**Governed server:** every need must have a protection form (`NEEDS_TAKEN` in `src/storage/protection/needs.ts`), and published forms are never edited. So blocks need **form 5**, and the owner of a server runs `icd-workbench govern update` once. Until then a governed server refuses a project with blocks, with that sentence. `blocks` and `blockTypes` need the right to edit the design. `blockPlaces` and `blockSettings` need the right to edit data beside it.

### Checks and the release

Errors always block a release, and warnings go by the rule `warnings`, as today. What is not known is `unassessed`. **`src/core/releasePolicy.ts` is not changed**: its rules are classes of findings, not one for each check.

## Two people change one model

Owner, 2027-01-01: signals and the block model need a clear way to handle merge conflicts, as tools with diagrams often handle them poorly.

There is **one merge**: `mergeProjects` in `src/core/commits.ts`, sorted by `together` (see [change-sets.md](change-sets.md)). It works on records by permanent ID, down to the field. Blocks add no second engine. They add their lists and words to the tables that exist, and one file: `src/core/blocks/merged.ts`.

The shape of the records does most of the work. What was tried on today's `merge` with records of this form: two lines to one port gives one question about one field. A rename and a new line, two new ports, and two ports of one element go through. A list that one person put in another order was one question about the whole list: that is why every order is a number.

### Cases

"Both kept" goes through, with a line that says what the other person did. "Asks" means as today: nothing is stored until the person who saves second has looked. "Error" is a finding that blocks a release.

| One | The other | Outcome |
|---|---|---|
| joins a line to an in port | joins another line to it | **Asks**: which line? |
| renames a signal (an out port) | joins it somewhere | Both kept. The line knows the ID |
| removes a block | changes it, or joins a line into it | **Asks**: keep the block, or remove it with the change |
| removes a block | joins a line from it to another block | **Asks**: bring the block back, or take the line out |
| sets order 2 on a block | sets order 3 on the same block | **Asks** |
| sets order 2 on a block | sets order 2 on another block of that parent | **Asks**, as it does not fit together. Until one is changed the lower ID runs first, and it is an error |
| turns `> 50` into `< 50` | turns it into `> 60` | **Asks**, see [below](#fields-that-are-one-value) |
| joins another line to a port that is `delayed` | takes the delay away | **Asks**, the same |
| changes the unit of a port | writes a number that is compared with it | **Asks**, as the number has the old unit, see [A number and its unit](#a-number-and-its-unit) |
| adds a value to an enumeration | adds another value | Both kept. With one number or one name: **asks** |
| removes a value of an enumeration | uses it in a port, an element or a chart | **Asks**: keep the value, or remove it with what uses it |
| renames a value of an enumeration | writes a condition with the old name | **Asks**, as the condition does not fit |
| changes the rate of a block | changes its start step | **Asks**. Another rate of the **parent** can also make the start step too large: that does not fit, and asks |
| adds an LRU to a root block | adds another LRU to it | **Asks**: the list is one value |
| changes a member of a struct | changes another member | Both kept. The port tag of each block that uses it changes, so hand code is looked at |
| changes a member | changes the same field of it | **Asks** |
| changes a type | changes the same field of that type | **Asks** |
| moves a block into another parent | changes its lines | Both kept. A line to a block that is no neighbour any more does not fit: **asks** |
| moves A into B | moves B into A | **Asks**, as neither can be inside the other. Only the two moves are shown |
| changes a transition | removes its state | **Asks**: keep the state, or remove both |
| adds a transition with order 1 | adds another of the same sort with order 1 from the same state | **Asks**. Until one is changed it is an error, and the chart does not run and is not generated |
| adds a block `monitor` | adds a block `monitor` under the same parent | **Asks**, as decided on 2026-12-27 for other names: the same thing, or give one another name |
| gives one signal name | gives the same name to another signal in that parent | **Asks**. It would be one variable |
| puts ports in another order | adds a port | Both kept |
| renames a port of a chart | writes a condition with the old name | **Asks**, as the condition does not fit |
| moves a block on the diagram | moves the same block | Both kept, **the stored place wins**, no question |
| moves a block on the diagram | removes it, or changes it | The place goes with the block. No question |
| presses Arrange | moves blocks | As above, block by block |

**Why the stored place wins:** it is what all others see already, and in a list where both changed the order, theirs counts today too. A place says nothing about the program, and a person who wants theirs moves the block again. A place never holds up a save, a merge or a release. In Git the later entry wins.

### Fields that are one value

`merge` works field by field. Where two fields say one thing together, half from each person is something that nobody entered, and nothing asks. Tried on today's `merge`: one person turns `> 50` into `< 50`, the other into `> 60`, and the result is `< 60` without a question. One changes 2 s to 500 ms, the other to 3 s. The question is only about the number, and the answer "3" gives 3 **ms**. So these are one value each, by the way that exists (`oneValues` in `src/core/instances/oneValue.ts`), and both changed means **asks**:

| One value | Fields |
|---|---|
| the line of a port | `from`, `delayed`, `rateChange` |
| a type, with the value that is given in it | all of a `DataType`, and `initial` beside it |
| what an element does | all but `name`, `description` and `from` |
| a transition | `from`, `to`, `condition`, `units` (not `order`) |
| an action | `port`, `value`, `unit` |
| when a block runs | `rateHz`, `startStep` |
| a value of an enumeration | `name`, `number` |
| which existing type is used | `header`, `cppName`, `target`, `initial` |
| the kind of a block | `kind`, `source`, `chart`, `logic`, when one of the two changed `kind` |
| a binding | all of a `PortBinding` |
| a place | `x`, `y`. The stored one wins as a whole |

**Git** knows no such groups. It merged the first example alone, with the file form of today, because an unchanged line lay between the two. It stops when both changed the same line. So in the files of blocks and types **the fields of one value are written on one line**, as far as they are there: `"op": ">", "value": ["50"], "type": { … }`. Only the kind of a block is too large for that. It can be changed only while the block is empty, and contents of another kind are an error (`block-kind`). #428 tests each row with real Git merges.

### Each edit right, together wrong

Two edits that fit as records can give a wrong model: a loop, a signal name twice, a new order. So these run on the **result**, before anything is stored:

```ts
// src/core/blocks/merged.ts
/** Faults of the result that neither version has by itself. Asked as "does not fit together". */
blocksWrongTogether(mine, theirs, merged): { text: string; blocks: string[]; lines: string[] }[]
/** What is different in how the program runs. */
executionChanges(before, after): ExecutionChange[]
/** 'rate' includes the start step. */
type ExecutionChange = { parent: string; what: 'order' | 'rate' | 'delay' | 'rate change' | 'initial value' | 'transition order' | 'call'; text: string; blocks: string[] }
```

`blocksWrongTogether` uses the same faults as Checks (`blockFaults`, `loops`, `resolvedOrder().against`, `chartFaults`, `logicFaults`). `together.ts` adds them to what it asks.

**The resolved order.** Ties go by permanent ID, never by the place in a list. So two branches with the same blocks and lines give the same order. But a merge can still change it, because there are more lines. Then, for each parent, over the blocks that both versions have:

- The order is that of mine: nothing is said.
- It is that of theirs: a note. "The other person's lines changed the order in exec: monitor now runs before nav_filter."
- It is **neither**, but any two blocks run in it as one of the two people had them: a note as well, and no question. An example: one person's line puts A before B, and the other's puts C before D.
- **Two blocks run in an order that neither person had**: **asks**. It names those two. An example: A reads from C and from D, and B stands between. One person takes out the line from C, the other the line from D. Both still had B before A, and now A runs before B.

It asks about any two blocks, and not only where a line or a call joins them. Blocks can also touch each other through a handle or a queue, and the tool does not look into those.

**Changes** gets a part "How the program runs" for the pending changes, from `executionChanges`. So it is seen again before a commit. After a Git merge of two branches that were both committed, nothing is pending. So the step before a release, and `release check`, compare with the **last baseline** and not with the last commit. Without a baseline they say so.

### Asking, on the diagram

The conflict view is the diagram itself. It is used for three things: a question at a save, a stopped Git merge, and the **comparison of two versions** for a review (a baseline and now, two commits). The last one is the same view without choices.

- **One arrangement for all.** Base, mine and theirs are drawn from one arrangement of all blocks that any of them has, with the places stored now as fixed. So a block stands at the same place in each, and only real changes move the eye.
- Switch: **Base**, **Mine**, **Stored**, **Result** (two versions: **Before**, **After**). Blocks and lines without a change are pale. Changed ones have a word at the box: `new`, `removed`, `changed`, `moved to …`. New has a double frame, removed a crossed one, changed a thick one. Never by colour alone. A moved place is not marked.
- **One choice for each conflict**, on the block or line: "Keep mine", "Keep the stored one". Under each stands what it does: first what becomes an error by it, also one that a person had by themselves, and then "monitor.value is fed by baro_alt. Order: 1 nav_filter, 2 monitor." What is so with both answers is not repeated.
- Beside it a **list** of all conflicts, in the order of the blocks. Up and Down go through it, and the diagram follows. Everything can be done from the list.
- Charts and logic diagrams are shown in the same way.
- **Result** shows the merged diagram with `executionChanges` and what does not fit. Only then "Use this". It is one `update`, so one Undo goes back to the questions. Nothing is stored until Save.
- Questions about other data stay in the list of today, on the same page.

### Git

| State | What happens |
|---|---|
| Git merged alone | The project opens. Nobody was asked, so Checks and "How the program runs" say what came out. The CI job of the project runs `icd-workbench check` and `release check` |
| Git stopped in a block or type file | The project is refused by name, as today for every such file. Nothing is overwritten |
| Git stopped in `block-places.json` | Opens. `git add` is all that is needed |
| One branch removed a block, the other changed it | Git stops and keeps the file. As today for other records |

**A merge command, and not a merge driver.** Advice:

`icd-workbench merge <folder>` in a folder where `git merge` has stopped. It reads the three versions from Git (the common commit, ours, theirs), runs `mergeProjects`, and writes the result when nothing is open. Otherwise it prints each conflict with the names of block, port and signal, and takes answers: `--choose <number>=mine|theirs`. It never runs `git add` or `git commit`. What does not fit is taken with `--accept <key>`. `--check` holds a merge that is done against the same rules, as Git can put a change into the wrong file without stopping. [cli.md](../cli.md#finish-a-git-merge) describes it.

A driver is called for **one file** at a time. It cannot see that a line leads to a block that is gone, or that two blocks have one name. It must be set up in every clone, and hosts do not run it when a button merges ([commit-storage.md](commit-storage.md) left it out for this). The command sees the whole project, gives the same answer as a save, and solves the two cases in which Git stops needlessly (two fields of one entry, two entries added side by side).

Later the editor can offer the same on a folder that it refuses: "Finish the merge here", with the conflict view.

## 5. Execution

### Rate

- `rateHz` is set on a block. Without it, a block has the rate of its parent.
- The rate of the root is the rate at which the program calls `step`.
- The rate of a parent divided by the rate of a block inside must be a whole number (slack `1e-9`, relative). So a block is never faster than its parent.
- The step time is `dt = 1 / rate` in seconds.
- A block with a ratio of 4 runs at steps 1, 5, 9 of its parent. **`startStep`** moves that, so that the work is spread: with 2 it runs at steps 2, 6, 10. It goes from 1 to the ratio. A larger one, or one on a block without a ratio, is an error (`block-rate`). Steps are those of the **parent**. Until a block has run, its out ports hold their initial values. `init` is not put off. Time inside the block begins at its own first step. The order in a step stays the same.
- No rate up to the root: allowed for blocks without time. Time in a chart or logic block, or a rate inside, is then a finding.

### Order

**Resolved order** is the order in which a parent calls the blocks inside. It is worked out by `resolvedOrder`, and never stored.

1. A line makes its producer run before its receiver, unless the in port is `delayed`. Call lines do not count, nor do lines from or to ports of the parent. A block inside that is itself a parent counts as one block.
2. Repeat until all are placed. *Ready* is a block whose producers are all placed, and, if it has a set order, for which no block with a lower set order is left. Take the ready block with the lowest set order; then those without one, the lowest ID first.
3. If none is ready, take the block with the lowest set order that is left. If none with a set order is left, take the lowest ID among the blocks that wait only for blocks of their own loop. Blocks are in one loop when lines without a delay lead from each to the other, as `loops` gives them. So what only reads from a loop runs after the blocks that it reads from.
4. Every line whose receiver was placed before its producer is reported: as part of a **loop** when it lies on a circle of lines without a delay, otherwise as **against the data**. Only a set order can cause the second: without set orders there is no such line, also beside a loop.

So a set order is always kept among the blocks that have one, and nothing is repaired silently. The number in the corner is the **place** in the resolved order (1, 2, 3 …), not the number that was typed. The inspector shows both. Blocks inside have `<number of the parent>.<place>`. The root has no number.

**A call can come before the step of its provider.** Calls give no order, and that stays: two blocks can call each other, and a call need not read what the step writes. But when the caller runs first, the call finds the provider as it was before this step. So that is a **warning** at the call line (`block-call`). It is no error, as the tool cannot see what the call reads (#454).

- The two blocks that count are those directly inside the innermost block that holds both ends. So it is found through parents, and through a port that hands a call on. All calls through one line are one finding.
- Only steps in which both run count, with the rates and the start steps of every level on the way. Two that never meet in one step give no warning.
- It is none once **both** blocks have a set order, and not the same one: who set it has seen which runs first. Or the person accepts the warning, as any other. So no field is stored for "it is meant".
- "How the program runs" says when a call that was there before now comes before its provider, or does not any more, also when a merge did it (`executionChanges`, `call`).
- The sentence says what to do: both get an order, or there is a delay first, where the other block waits for data of the caller.
- Not followed: a call that a provider makes while it answers another call. The diagram does not say whether it makes it there or in its own step.
- `callOrders` in `calls.ts` tells it, for both. `callsRandom.test.ts` holds it against random programs that are run.

### Feedback

A loop needs an in port that is `delayed`: "reads the value of the last step". It is drawn as a small box on the line in front of the port. This is the explicit delay of decision 11.

- The value is the one that the variable had at the end of the last step **of the parent**. In the first step it is the initial value.
- It does not depend on the order of the two blocks.
- A unit delay **inside** a logic block breaks a loop only inside that block. The block is called once with all its in ports, so the calling code cannot see inside. A loop between blocks always needs the mark on the port.

### Two rates

A line joins two rates only where the port that it feeds has `rateChange`. That is an in port of a block, or the **out** port of a parent, which a block inside feeds. (`delayed` is for in ports only.) It is drawn as a small box on the line with the word:

- **hold**, when the producer is slower: the receiver sees the last value until there is a new one.
- **sample**, when the producer is faster: the receiver sees the newest value when it runs. A value that is true for one fast step only is **lost** when it falls between two runs. The type does not say whether a `bool` is such an event, so there is no finding. The help of the rate change says it: hold an event in a latch, or use a call port.

The word follows from the rates and is not stored. In the code both read the same variable, since one program calls all blocks one after the other. `delayed` and `rateChange` can be on one port: the value is then the one at the end of the last step of the parent. The mark on a line between equal rates is a warning. A line to or from a port of the parent compares with the rate of the parent. For a line out of a parent, the producer has the rate of that parent, not of the block deep inside.

**A bound in port of a root** takes the same mark, as the signal of the ICD is what feeds it (#452). Changed because a fast program that reads a slow signal is normal, such as 100 Hz reading 1 Hz, and an error that nobody can accept would be noise. The blocks that read the port are compared with the rate at which the signal arrives at the LRU. Where one is faster or slower, it is an error until the port is marked. Marked, there is no finding, the port shows **hold** (a block reads faster) or **sample** (one reads slower), and the value is the newest that arrived. A mark where all rates are equal is the same warning that a line gets. Where the signal arrives by several ways, such as two buses, each way counts: the port shows **hold** where a block reads faster than the slowest, and where the rate of one way is not known, the port is not assessed. A binding with a `message` counts only the ways of that message.

### Names that go downstream

- The producer is a code, chart or logic block, or a root in port. The signal name is the name of that port.
- A parent passes every signal on unchanged, in both directions. The name of its own port is only the name in its header.
- A code block passes on only through an out port with `passesOn`. It gets no variable and no member in the header: the calling code hands on the variable of the producer. The type is that of the in port.
- **Handing on is not work.** It has no rate and no start step, and nothing is copied when the block runs. The receiver reads the variable of the producer at the moment when the receiver itself runs, also in a step in which the block between them does not run, and before it has run at all. So a slow block does not slow down what it hands on. Who wants that gives the block an out port of its own. `initial` on a port with `passesOn` means nothing.
- The marks for two rates stay a matter of each line and the blocks at its two ends. So a change of rate between the producer and the last receiver is always marked somewhere on the way. Behind a block that hands on, the word compares the **producer** with the receiver, and the box has no word when these have one rate.
- **A `delayed` in port that is handed on hands on the delayed value.** The receiver reads the variable in `Last` and not the one in `Signals`, whatever its own rate. Where such a value leaves the parent, the calling code copies it out in every step, before `Last` is renewed.
- The value of the last step has the name of its signal, but it is another value. Where one parent would need two variables of one name for them, in `Signals` or in `Last`, it is the error of two signals with one name, below. An example is a second `delayed` on the way in one parent, which would mean two steps. A chain of copies is not made.
- A name is shown as `<name>` on every line that does not start at the producer itself.
- Two different signals with one name inside one parent are an **error**: they would be one variable.

### Time in steps

One file for charts, logic and generated C++: `src/core/blocks/steps.ts`.

**Time passes between steps.** At the first step at which a condition is true, or at which a state is entered, 0 has passed. `n` steps later, `n * dt` has passed. A time `T` is reached at the first step at which `n * dt >= T`. So it is never reached early, and it can be late by less than one step.

```ts
/** Steps AFTER the first one until a time is reached. */
stepsOf(time, dt) = Math.max(time > 0 ? 1 : 0, Math.ceil(time / dt - 1e-9 * Math.max(1, time / dt)))
/** Steps after the first one until more than the time has passed. */
stepsPast(time, dt) = Math.floor(time / dt + 1e-9 * Math.max(1, time / dt)) + 1
```

The tolerance takes away only the rounding error of the division, and never a whole step: **a time above 0 takes at least 1 step**, however short it is. Otherwise a duration could be over while its condition is false. A time of more than 100,000,000 steps is refused, where it could come to a whole step.

| 2 s at 0.01 s | Is so for the first time |
|---|---|
| on delay | 200 steps after the first true step: at the 201st true step in a row |
| `duration(c, sec) >= 2` | the same |
| `duration(c, sec) > 2` | 201 steps after it: at the 202nd |
| `after(2, sec)` | 200 steps after the step that entered the state |

This is what Stateflow describes: the time that has passed since the condition became true.

### Charts, in short

The rules are in the [charts page](software-blocks-charts.md). What others rely on: one active leaf state. The first step only enters. The active states are gone through from the outermost inwards, and at most one transition is taken in a step. For each state, first come the transitions that **leave** it. When none is taken, its during actions run, and then come its **inner** transitions, those to a state inside itself, which do not leave it. This follows Stateflow. `order` counts in each of these two sorts by itself: two of one state, one sort and one `order` are an error, as nothing breaks the tie in silence. Moving the end of a transition can change its sort, and so give a second one of that order. Exit actions run from inside out, entry actions from outside in. One list of actions sets a port at most once, so their order means nothing. An out port keeps its value until an action sets it (question 20). The value of an action is a number, `true`, `false`, a value of an enumeration (`Mode::Standby`), or the name of an in port of the same type. Transitions and actions can use ports with a basic type or an enumeration, no arrays.

Left out: parallel states, history, events, junctions, graphical functions, actions on transitions.

### Logic, in short

The rules are in the [logic page](software-blocks-logic.md). What others rely on: out ports are `bool` or a vector of `bool`. Gates take `bool` only. Enumerations can be compared, chosen and delayed. Nothing is converted. Elements are worked out after all that they read, ties by ID. A loop needs a unit delay.

### A NaN, and an overflow

Nothing is hidden, and nothing is added behind the back of the person (items 16 and 17):

- **NaN.** `<`, `<=`, `>`, `>=` and `==` are false when one side is a NaN, and `!=` is true. So the monitor `abs(a - b) > limit` does **not** report a sensor that gives NaN. Who wants that draws it: `a != a` is true only for a NaN. Put it with an OR before the delay.
- **Overflow.** Integers wrap. In `int8`, `100 - (-100)` gives -56, whose size 56 is not above a limit of 100. Who wants that handled uses a wider type for the port, or compares both values first.

The help text of `compare`, `add`, `subtract`, `negate`, `abs` and `multiply` says this with these examples. Each rule is **one function**, in TypeScript and in the C++ helpers, and charts and logic use the same one, as the answer may change later. Signed overflow is undefined in C++: the generated code computes in an unsigned type of at least 32 bits and brings the result back by its bits. (Tried with `-fsanitize=undefined` for `int32` and `int8`.) The logic traces have a case at both limits of each type.

### One definition for each element

Evaluator and rules (#448), generator (#449), palette and inspector (#450), checks and docs read **one list**: `ELEMENTS` in `src/core/blocks/logic/elements/index.ts`. Each entry is a file `elements/<kind>.ts`. The type is in `logic/definition.ts`:

```ts
/** O: the kind, and the options that it uses. An option has the name and the form of the field of LogicElement. */
interface Definition<O extends { kind: string }> {
  kind: O['kind'];                               // as stored; never changes
  group: 'Gates' | 'Comparison' | 'Values' | 'Memory and time' | 'Arithmetic';
  name: string;                                  // on screen: "On delay"
  face(options: O): string;                      // "> 50", "on 2 s". Screens call faceOf(element), which also takes wrong options
  ports: number | 'inputs' | ((options: O) => number);  // how many in ports. 'inputs': the option with this name says it
  noPort?(at: number): string | undefined;       // help about a line to a port that is not there
  options: { [K in Exclude<keyof O, 'kind'>]-?: (options: O) => string | undefined };  // each option with its check
  gives(fed: readonly Fed[], options: O, it: string): DataType | string;  // the type rule: what comes out, or a sentence
  gathers?: true;                                // one port: all values of the vector give one value
  time?(options: O): number;                     // in seconds. Then the block needs a rate
  evaluate(v: readonly Scalar[], at: At<O>, held: Scalar | undefined): Scalar;  // for single values
  memory?: Memory<O>;                            // start, next, and `delayed` for one that may be in a loop
  cpp: CppExpression<O> | CppMemory<O>;          // one expression, or fields and the lines of a step
  need: string;                                  // the need name with which it can be stored; see below. Text, as the core cannot import `Need` from src/storage
  portNames?: readonly string[];                 // "set", "reset". Absent: 1, 2, 3
  controls: { [K in Exclude<keyof O, 'kind'>]-?: { label: string; choices?: readonly string[] } };  // for the inspector (#450)
  begins: Omit<O, 'kind'>;                       // the options of a newly placed element (#450)
  help: { text: string; formula?: string; limits?: string };  // what happens at the limits and at the first step
  cases: readonly ElementCase<O>[];
}
/** One element by itself. `in` and `out` as in a trace, such as 'bool[8]'. A row is '<in> | <out>', one for each step. */
interface ElementCase<O> { says: string; options: Omit<O, 'kind'>; dt?: number; in: readonly string[]; out: string; rows: readonly string[] }
```

- The rules are given for single values. Vectors, and one or many ports of a gate, are done once for all. NAND, NOR and NXOR are AND, OR and XOR of all values, and NOT after it. What several elements share is in `families.ts`.
- **`cases` replace a trace and a diagram for each element.** They are worked out by hand from the rule: every row of the truth table, the first step, the limits. They are used four times: as test of the evaluator, as test of the compiled C++, as table in the docs, and for the "Try it" example. Traces in files stay for diagrams of several elements, such as the fault monitor.
- **The list of elements and their tables on the logic page are written from the definitions by a script**, and a test fails when they are stale. Nobody writes them by hand.
- **A test fails when a definition lacks a part**: no help text, no case for an option or for a class of type that it takes, no rule against vectors of different lengths, a `cpp` that gives another answer than `evaluate` for its cases and for random values, two definitions of one kind.
- No other file may compare `kind` with a text. A test searches for that.

**To add an element**, the owner decides it first. The list is closed in this sense: nobody else adds to it. The steps are in [How to add an element](software-blocks-logic.md#9-how-to-add-an-element), and only there. It is **one new file and one entry in the list**. One that needs a field that `LogicElement` does not have also changes the stored shape (`change-stored-data`).

**The options are the stored fields**, so nothing is turned over by hand: numbers are text, read by `written`, a time has its unit, and `type` is a `DataType` with the enumeration itself in place of its ID. `logicOf` does no more than that, and makes the lines from `from`.

#### A new element and stored data

An older version must refuse a project with an element that it does not know: it cannot run, check or generate it, and would leave the block out of a release without a word. So each element that comes after the first published version has a need name of its own, `logic-element-<kind>`, which is written into the project only when the element is used in it. `holds` in `newerForms.ts` gets it from the definition. Old projects, and new ones without the element, still open in older versions.

On a governed server each need name must be known to the protection form. #428 part b lets form 5 take every name that begins with `logic-element-`, as the shape of the data stays the same. Otherwise each new element would need another `govern update`. If that cannot be done, #428 says so.

An unknown kind without its need name can only come from a file that was written by hand. It opens, and is an error in Checks.

### What is claimed about Simulink

| Claimed | Not claimed |
|---|---|
| AND, OR, NOT, XOR, NAND, NOR and NXOR on booleans give the results that the public documentation of the Logical Operator block describes, for scalars and vectors. NXOR is true when an even number is true. One difference: a vector of length 1 stays a vector here | Integer arithmetic |
| | NaN. Gates take only `bool`, and the documentation says nothing for them |
| The notation of charts, and `duration` and `after`, follow the documentation of Stateflow | That a chart behaves as Stateflow does in every step. The charts page lists the differences |
| | Anything run in MATLAB or Simulink. **Nothing was.** |

## 6. Generated files

C++ only, C++17. It compiles as C++20 too. Namespace `icd_blocks`, so that it cannot meet the `icd::<bus>` of the bus headers.

### Names

For a root `exec` with the blocks `nav_filter` (code) and `monitor` (logic), in the folder that the user gives:

| File | Written | Holds |
|---|---|---|
| `icd_blocks/types.hpp` | always new | every struct and enumeration once, each after those that it uses, then by name; includes of existing types, their other names and the `static_assert`s |
| `icd_blocks/exec/nav_filter/calls.hpp` | always new | only for a block that provides calls, and for a root that calls: see [Call ports](#call-ports) |
| `icd_blocks/exec.hpp`, `exec.cpp` | always new | the parent: its class, and the calls |
| `icd_blocks/exec/nav_filter.hpp` | always new | header of a code block |
| `icd_blocks/exec/monitor.hpp`, `monitor.cpp` | always new | chart or logic block, with all code |
| `icd_blocks_test/exec/nav_filter_test.cpp` | always new | test harness of a block, of every kind |
| `icd_blocks_test/exec/nav_filter_make_example.hpp` | always new | only where the test needs hand code: what belongs in `make.hpp` |
| `icd_blocks_cases/exec/nav_filter/make.hpp` | **by the team alone** | a class block: `make()` gives the object to test. A parent with `Parts`: a struct that holds the objects and gives the `Parts` |
| `icd_blocks_cases/exec/nav_filter/<requirement>.hpp` | **once** | the cases of one requirement. They belong to the team |
| `BUILD.bazel` | always new, can be left out | see [Bazel](#bazel) |
| `generated.json` | always new | the list of files |

Folders follow the nesting of the blocks. So does the namespace: `icd_blocks::exec::nav_filter`. Refused as block names, besides what `codeNames.ts` refuses: `std`, `icd_blocks`, `types`, `calls`, `Block`, `In`, `Out`, `Inputs`, `Outputs`, `Parts`, `Signals`, `Last`, `Counters`, `Children`. (A block `std` inside `exec` would hide the C++ library from all code there.) Nor can a block be `aux`, `con`, `prn`, `nul`, `com1` to `com9` or `lpt1` to `lpt9`, in any case: Windows can make no file with such a name, and files are named after the blocks. A type cannot be named `std`, `icd_blocks`, `icd_detail` or `types`. Generated code names other blocks in full, from `::icd_blocks` on.

**Names that are refused everywhere**, of a block, port, type, member, value and parameter: words of C and C++, names with `__` or with `_` and a capital letter in front, as C++ keeps those for the compiler, and macros (`libraryMacros.ts`). One list for the generator, the edits and Checks.

- In the list are the macros that `<array>`, `<cstddef>`, `<cstdint>` and `<type_traits>` bring in, as generated files include no others. Each breaks a name on at least one of these systems: GCC on Linux, such as `INT8_MAX`; macOS, where `<array>` brings in much of POSIX, such as `OVERFLOW` and `PATH_MAX`; and MSVC, where it brings in `<cstdlib>` and `<cwchar>`, such as `environ`. A diagram is not bound to one computer, so a name is refused on all of them. A test asks the compiler at hand for its macros. Those of MSVC were read in its headers and not compiled.
- Not in the list: `min`, `max`, `small`, `near`, `far`, `interface` and others that only `<windows.h>` defines. No generated file includes it, so these names are free and there is no finding. Hand code that includes `<windows.h>` before a block header can break them. Include it after the block headers, with `NOMINMAX`, or not in that file.
- A macro with parameters, such as `assert` or `major`, only replaces a name with `(` behind it. So only a call port cannot have such a name.

File names of requirements: each character other than `A-Z a-z 0-9 _ -` becomes `_`. When the name was changed, or differs from another only by case, `_` and the first 6 hex digits of its SHA-256 follow.

### The header of a block

**The rule:** hand code that does not match the diagram must not compile, however it is written. A free function cannot do this. Inside `namespace … { }` a wrong parameter list makes a second function, which compiles. So every block is a class with the name `Block`, and its types are not public.

A **function** block:

```cpp
namespace icd_blocks::exec::nav_filter {
class Block {
  struct Ports_1a2b3c4d {};
  struct In { const double& pitch; const std::array<std::uint8_t, 64>& flags; };
  struct Out { types::NavState& nav_state; };
 public:
  Block() = delete;
  /** Hand code defines this. It keeps nothing between steps: what has to be kept is a class block. */
  static void step(const In& in, const Out& out, Ports_1a2b3c4d);
};
}
```

Hand code: `void icd_blocks::exec::nav_filter::Block::step(const In& in, const Out& out, Ports_1a2b3c4d) { … }`.

A function block keeps nothing between steps: that is what makes it a function. What has to be kept is a class block. So it has no `init`.

A **class** block:

```cpp
namespace icd_blocks::exec::alt_filter {
class Block {
 protected:
  struct Ports_5e6f7a8b {};
  struct In { const types::NavState& nav_state; };
  struct Out { double& altitude; };
  Block() = default; ~Block() = default;
  Block(const Block&) = default; Block& operator=(const Block&) = default;
 public:
  virtual void init() = 0;
  virtual void step(const In& in, const Out& out, Ports_5e6f7a8b) = 0;
};
}
```

Hand code: `class AltFilter final : public icd_blocks::exec::alt_filter::Block { … }`.

The **port tag** `Ports_…` has the first 8 hex digits of a SHA-256 over the ports: direction, name, type with unit, all members of structs, base, names and numbers of enumerations, `cppName`, `optional`, call signature. The ports of `In` come first and then those of `Out`, each in their order, then the others by name. What changes nothing for hand code is not in it: an out port that moves past an in port, and the order in which the values of an enumeration or the members of an existing struct are shown. The text that is hashed is fixed by #433 with a recorded answer in `test/expected`, and never changes after a version is published: another text would break the hand code of every block at once. Without the tag, hand code that ignores a new port would still compile. Price: after every change of a port, a person changes this one word in the hand code. That is wanted: they look at it once.

What was tried with Apple clang 21 and GCC 16 (`-std=c++17 -Wall -Wextra -Werror -pedantic`). Both give the same answers:

| Hand code | Answer |
|---|---|
| right, by full name or inside the namespace | compiles and runs |
| `In&` in place of `const In&` | refused: no such declaration in `Block` |
| old port tag (a port added, removed, renamed, other type) | refused: unknown type |
| a free function that uses `In` or `Block::In` | refused: unknown type, or private |
| writes to an in port; binds it to a `float&` | refused |
| class: wrong `step` with `override` | refused |
| class: wrong `step` **without** `override` | refused, as it hides the one of `Block` (`-Woverloaded-virtual`, in `-Wall` of both). Without `-Wall`: only where an object of it is made |
| writes to an in port through a `const_cast`; never sets an out port | **compiles** |
| a free function with types of its own | **compiles**. It has nothing to do with the block. The linker then misses `Block::step` |

So these are left: the cast and the out port that is not set, which only a test or a review finds; the last one; and, in a build without `-Wall`, a class without `override`. The harness catches the last two, as it calls `Block::step` and makes the object: it does not build. `make.hpp` is written with a comment that asks for `final` and `override`. #433 puts the table into `test/cpp`.

**The step time.** The public part of a code block whose rate is known, its own or that of the block around it, has one constant:

```cpp
  /** Seconds from one step of this block to the next. In the diagram it runs at 50 Hz. */
  static constexpr double kStepSeconds = 0.02;
```

- Hand code uses `kStepSeconds` and holds no number of its own, so a rate that is changed on the diagram reaches the code. Cases and tests read it as `Block::kStepSeconds`. Hand code that does not use it gets no warning.
- The number is `dt` of [Rate](#rate) as a `double`, with all its digits.
- Without a rate there is no constant, and code that asks for it does not compile.
- It is not in the port tag: hand code that uses it is right at each rate. The text of the header changes, so the old file is stale (`different` with `--check`).
- A call port that a code block provides cannot have this name, as a function of that name would hide the constant. All other names are free to use it.
- Chart blocks, logic blocks and parents have none: nobody writes code for them.

**Who calls** cannot name `In`, `Out` or the tag either. The calling code and the harness write braces, in the order of the ports: `Block::step({pitch, flags}, {nav_state}, {})`. Tried with both compilers. A port left out is refused. A variable of another number type is **not**: a `float` binds to `const double&` by a copy. So a line with two types must be an error before anything is generated (`block-line-type`).

**Types** in `types.hpp`: a generated enumeration is `enum class Mode : std::uint8_t { Standby = 0, Active = 1 };`, by `place`. An existing type is `using Reason = ::nav::Reason;`, with its `static_assert`s. Tried with both compilers, as C++17 and C++20, with an enumeration, a struct, a template and a pointer: a number or a type that differs is refused. No number becomes an enumeration without a cast, so hand code cannot mix them up. A new value makes `-Wswitch` name each `switch` without it.

The header of a **chart block, a logic block and a parent inside another** has no port tag, as nobody writes code for it. #434, #446 and #449 are built side by side and rely on this form:

```cpp
namespace icd_blocks::exec::monitor {
class Block final {
  struct In { const double& value; const double& limit; };
  struct Out { bool& alarm; };
  // memory: private members
 public:
  void init();
  void step(const In& in, const Out& out);
};
}
```

All have `init()` and `step`, also those without memory. A parent with `Parts` has a constructor that takes them.

**Hand code that exists** often has another form: it returns its result, or takes a handle. The help text of a code block shows both. A few lines in `step` call the old function and write to `out`. A handle that a block works on and hands on is an in port and an out port with `passesOn`.

The virtual call of a class block is asked for by the model: the person chose "class". Nothing else is virtual, except call ports.

The comments of a header: units, description, requirement IDs, and for root ports the ICD signal with its ID.

### The calling code

Every parent is `class Block final`:

- `struct Signals`: one variable for each signal that is produced inside, with the signal name, and its initial value.
- `struct Children`: one member for each chart, logic and parent block inside, with the name of the block.
- `struct Parts`, when there are class blocks at any depth: references to the objects that hand code makes. The constructor takes it. Without such blocks the constructor takes nothing.
- `init()`: all signals, `Last` and counters to their start, then `init()` of each block in the resolved order. **It can be called again at any time between two steps, and must bring back the start**, also in hand code: all that `step` has changed. The harness calls it before each case.
- **A generated class is after its construction as it is after `init()`**: parents, charts and logic blocks have their start at each member too, from the same place in the generator. So a program that forgets the first `init()` is no other program. This does not reach hand code. Where the program holds class blocks, the caller still has to call `init()` of the root before the first step, or each class has to begin in its constructor as in its `init()`. The workbench cannot see whether it does.
- **An out port that a block does not write in a step keeps its value.** Signals are variables that stay, and hand code may rely on it. The harness does the same.
- **`step` of hand code does not throw.** If it does, the program is in no defined state until `init()`. The generated code does not catch.
- `step(...)`: **one** function, at the rate of the parent. Calls in the resolved order. A block with ratio n is called when its counter is 0. The counter begins at `startStep - 1`, is set to n when the block is called, and goes down by 1 at every step. (Compiled and run: ratio 2, start step 2.) Not one function for each rate: these could be called in a wrong order, and there is one fixed order.
- Before each call stands a comment with the number of the block on the diagram, and with a ratio above 1 how often it runs: `// 2 guidance: every 2 steps, first at step 2`. So a review can hold the file against the diagram.
- `struct Last`: one variable, with the signal name, for each signal with a `delayed` receiver, copied at the end of **every** step of the parent, also when the producer did not run. `struct Counters`: one for each block with a ratio above 1. Each group is a struct of its own, so that a signal called `last_pitch` or a block called `signals` meets no name of ours.
- `bool stateFault() const`, only where there is a chart inside, on any level: true once one of these charts found a number in its memory that is none of its states, until `init()` of the program. So the program is asked in one place, at its root, **after each step**. The chart has then begun again by itself, and the other blocks have not. What to do is a decision for the system, and hand code carries it out: for example do not use the outputs, report the fault, and call `init()` or hand over to another LRU. To find the chart, ask the parents, or the charts, in a debugger. A chart looks at its memory only when it runs, so at a slow rate the answer comes at its next step. What is not found is in [the page of the charts](software-blocks-charts.md#12-the-c-446). A call from outside cannot have this name.
- An optional in port without a line gets a constant with its `initial`.
- A port of a parent inside another that only hands on what comes into it, without a delay on the way, gets no member in `Out`, as a port with `passesOn`.
- A value goes through at most one delay on its way through one parent. More is refused with a sentence, as is a parent that would need two variables with one name. Two parents inside that each give out the same signal as it was at their own last step give two values, also at one rate.

The **root** block has structs with values and names, which hand code fills: `struct Inputs`, `struct Outputs`, `void step(const Inputs& in, Outputs& out)`. An in port that is not optional has no first value, so its member starts as `T{}`, also for an enumeration without the number 0. A member of `Outputs` starts with the first value of its signal. These are also the "one struct of inputs and one of outputs" of #452. Parents inside use `In` and `Out` with references, as leaf blocks do.

No `new`, `malloc`, `throw`, `std::function`, recursion or global variables.

A block with an error is not generated. Nor is a parent of it. In the text shown, in `generated.json` and at the top of `BUILD.bazel` stands each such block with its reason. Its files from an earlier run are removed.

### Call ports

A port that provides a call `read_clock` gives `class Call_read_clock` in the namespace `<block>::calls`, with one pure virtual function `read_clock` and a protected destructor that is not virtual. The class of the hand code derives from it too. The block header of the provider includes that file, so hand code includes one header. Only class blocks can provide. The calling block gets a reference to it: a function block as one more member of `In`, a class block the same way, so that the calling code connects them and hand code does not. In `Parts` there is one entry for each provider. A call happens inside the step of the caller and does not change the resolved order. Parameters go by their order, so the two ends may name them differently. The same name at another place is a disagreement: two values would be exchanged without a word.

The class is in a file of its own, `calls.hpp`, in the folder of the provider. Otherwise two blocks that call each other would include each other.

**Call ports of a root.** A root may have them without a line, and it is no finding. An `out` port is a call that leaves the program: hand code provides it, by a class that derives from `exec::calls::Call_<name>`, and `Parts` has an entry for it. An `in` port is a call from outside: the class of the root has a public function of that name, which hands on to the block inside that provides it. It may be called only **between** two steps. A call port may not be named `init` or `step`. A call that a class block provides, and one from outside, is a function beside what the class declares. So it cannot have those names either, such as `In`, `Out`, `Block` or, at a root, `Signals`. One list has them (`generatedNames.ts`). The generator, the edits and Checks (`block-name`) all ask it. Ports with a value, and ports that call, are members of a struct and can have these names.

**What the compiler does not see.** Two parameters of one type can be exchanged. In the diagram the names tell: `block-line-type` says it, and the port tag of a block changes with the order of the names. In hand code nothing tells. An override can write the parameters in another order, and a caller can pass the values in another order, and both compile. A type of its own for each parameter would stop that, but every call in hand code would then have to wrap each value. We do not do that. A case of the harness, or a review, finds it.

**Findings (`block-call`).** A call port that calls without a line, but for one of a root: an error. A provider that is not a class block, and a call port on a chart or logic block: an error, and nothing is generated for the block, as the header and the calling code say. A parent inside with a provider port that no block inside answers: an error when it is called, else a warning. Blocks that call each other in a circle: a warning with the path, once for each group. The code is still generated, as each block has its own `calls.hpp`. A block that calls another one before that has run in the same step: a warning, see [Order](#order). A provider that is called by blocks of two rates: a warning, as a class block keeps state. Only the block that makes the call counts, not one that calls the caller. A call from outside has no rate and is not counted. What follows from another finding is not said: a call line that cannot be (`block-line-place`) closes no circle and has no rate. A call port cannot be optional: `optional` is for an in port with a value.

### Banner and bytes

Each file starts with a banner as the bus headers have: the name of the project, `icd.source` (`baseline <id>, revision <r>, checksum <sum>`, or `working copy on baseline <id>`), "Generated. Do not edit." Files of the kind "once" say "Written once. It is yours." No time, no person, no path, no version of the workbench: the last is only in `generated.json`.

**The same baseline gives the same bytes**, on every system: UTF-8, `\n`, a fixed order, no number that depends on a language setting. A newer workbench can write other bytes. `generated.json` then shows the version, and `--check` says so.

```json
{
  "formatVersion": 1,
  "workbench": "0.0.31",
  "source": "baseline …, revision …, checksum …",
  "roots": ["ICD-BLK-123456"],
  "files": [{ "path": "icd_blocks/exec.hpp", "sha256": "…" }],
  "once": ["icd_blocks_cases/exec/nav_filter/LLR-1.hpp", "icd_blocks_cases/exec/nav_filter/make.hpp"],
  "leftOut": [{ "block": "ICD-BLK-123456", "reason": "…" }]
}
```

Lists are sorted by path, with `/`. In a Git merge nobody merges generated files: generate them again.

### The command

`icd-workbench blocks generate <folder> --out <folder> [--baseline <id>] [--check] [--into-existing] [--no-bazel] [--no-tests]`

`--out` is required, also when the project names a `generatedFolder`. The setting comes with the data, so a pull request could point the check of a CI job at another folder, which looks up to date. When `--out` leads to another place than the setting, the command says so in one line.

Not `generate blocks`: `generate <folder>` exists, and would read `blocks` as a folder.

- `--check` writes nothing. Each file is `different`, `missing` or `no longer generated`. Files of the kind "once" are only checked for `missing` and for `no longer used`. Exit codes as in `docs/cli.md`, with 22 for "not the same". A file with two characters at the end of each line, as a checkout on Windows can give it, is the same.
- **Every run names the blocks whose test runs nothing yet** (see [The harness](#the-harness)), also with `--check`, and ends with exit code 0. `--fail-on left-out,not-tested` gives 21, `not assessed`, after 22 and 20 (#454). A CI job asks with `--check` whether the files are up to date. A team that starts has blocks without hand code for weeks: a check that is red all that time is turned off, and then nobody sees old code. So it is said each time, and is a failure only for who asks for it. For a release there is `ICD_BLOCKS_ALL_TESTED`, which also finds a test that ran and looked at nothing.
- `--no-tests`, or `blockSettings.tests: false`, writes no harness. What the team wrote stays, stays in `once`, and is not named as unused, as it waits for the tests to come back. Every run says that no block is tested.
- A run writes all its changes or none. It changes no file that is as it would be written, not even its time. A file that may not be written stops the run.
- A file that is no longer generated is removed only when it is as it was written. One that was changed by hand stays, stays in `generated.json`, and is named each time.
- **A file of the kind "once" that no test uses any more is named by every run, and `--check` fails for it** (`no longer used`): its block was renamed or moved, or does not own the requirement any more. Its cases are not run, and nobody would see it. Each has the ID of its block in a line, `// For block ICD-BLK-123456. …`, so it is named with that block, its new name, and the file where its cases belong. Found by `once` of the last `generated.json`, and by that line in every `.hpp` below `icd_blocks_cases/`, as a Git merge can lose the list. It is never moved, changed or removed, and stays in `once` while it is there. The files of a block that is left out are not named: they are used again when it is mended.
- `generated.json` holds the IDs of the root blocks. A folder whose root blocks are all unknown to the project is refused: it is that of another project. So is any such folder for a project without blocks.
- Nothing is written outside `--out`. Only files that the last `generated.json` lists under `files` are deleted. A list that names a file which the workbench does not make is refused. Files under `once` are never written again and never deleted.
- A folder with other files and no `generated.json` is refused without `--into-existing`. With it, a file that is there and would be written is still refused, and named.
- A link inside `--out` that leads out of it is not followed.

### Bazel

`BUILD.bazel` in the `--out` folder, written unless `--no-bazel` or `blockSettings.bazel` is `false`. All else is the same with and without it.

```python
load("@rules_cc//cc:defs.bzl", "cc_library", "cc_test")
package(default_visibility = ["//visibility:public"])
cc_library(
    name = "exec",
    srcs = ["icd_blocks/exec.cpp"],
    hdrs = ["icd_blocks/exec.hpp"],
    includes = ["."],
    deps = [":exec/monitor", ":exec/nav_filter", ":types", "//src/nav:nav_filter"],
)
cc_library(name = "exec/nav_filter", hdrs = ["icd_blocks/exec/nav_filter.hpp"], includes = ["."], deps = [":types"])
cc_library(name = "types", hdrs = ["icd_blocks/types.hpp"], includes = ["."])
```

| Question | Answer |
|---|---|
| Targets | One for the types, one for each block, with the path of the block as its name, and one for each `calls.hpp`, such as `exec/nav_filter/calls`. The library of a parent holds the calling code. One `cc_test` for each harness, `exec/nav_filter_test`. Sorted by name, and so are all lists |
| Include paths | `includes = ["."]`, so that `#include "icd_blocks/…"` is the same with Bazel and with a plain `-I`. An include path from the root of the workspace would put the folder of the user into the files, and the same baseline would give other bytes |
| Existing types | `BlockType.target`, each once, in `deps` of `:types` |
| Visibility | `blockSettings.bazelVisibility`, else `//visibility:public`. Each value is held against a strict pattern of a label: no quote, space, line end or `..`. The edit, the command and the editor refuse another one. If one gets to the generator all the same, the file says `//visibility:private` and why, and never holds the text (#454) |
| Hand code | `BlockSource.target` is the label of the library with the hand code. It depends on `:exec/nav_filter`, and `:exec` depends on it. Without a label there is a comment, and the program that links must name the library itself |
| How the files reach Bazel | **Written by the command before Bazel runs, checked in**, and held by `--check` in the CI job of the team. Reviewers see the generated code, and a build needs neither Node nor the project. A Bazel rule that calls the command would need both inside the sandbox. We do not write one. Question 3 |
| Harness | A `cc_test`. It writes JUnit XML to the path in `XML_OUTPUT_FILE`, as the Bazel test encyclopedia asks. Without Bazel: `--junit <file>` |
| Flags | C++17 is set by the team (`.bazelrc`). Only chart and logic libraries have `copts = ["-ffp-contract=off"]`. MSVC does not know it |
| Version | Bazel 8 and 9 with `MODULE.bazel` and `rules_cc`. Question 2 |

Tried outside the repository with Bazel 9.4.0 and `rules_cc` 0.2.14: this layout with a function block, its hand code and a `cc_test` builds and passes, and the XML of the test is the one that Bazel keeps. Chart and logic libraries and their flag were not tried.

**Finding a source** (#436): `BlockSource.path` is a path below the source root, which for Bazel is the folder with `MODULE.bazel`. A pasted label `//src/nav:nav_filter.cpp` becomes `src/nav/nav_filter.cpp`, by its text only. A label of another repository (`@…`) is refused as a path. The workbench never runs Bazel.

### The harness

- **Every block has one**, as decided in item 12: leaf blocks, and parents. That of a parent runs all blocks inside together, with their hand code. A low-level requirement that a parent owns is tested there. A root uses its `Inputs` and `Outputs`.
- It includes the header, and the cases. Each case has steps: `Inputs`, expected outputs, a tolerance. `Inputs` has a constructor with one parameter for each in port and no defaults, so a case that lacks a new port does not compile.
- One file for each owned low-level requirement, with the ID in the name and in the JUnit report. So a new requirement adds a file and touches no other. #437 asked for one file for all, which cannot both belong to the team and grow.
  - #454 asked again, as a block with many requirements has many small files. It stays. With one file the workbench would have to write into a file of the team to add a requirement, or leave it out and only say so. The list of files that no test uses, the runner, the signs in the editor and the C++ cases all go by the file of a requirement. If it is wanted: one file with all cases for a block that has none yet, and a file of its own for each requirement that comes later.
- **A build of everything does not fail because hand code is not there yet** (#454). The workbench never writes a `make.hpp`. It writes an example beside the harness, and the team copies it. So no order of events can write over the file of the team. While it is not there (`__has_include`), the harness is a small program that runs nothing, reports each requirement as skipped with the reason, and ends with 0. The generated files do not depend on what the team has written, and the same design gives the same bytes. `once` in `generated.json` names the file from the start. A function block has no `make.hpp`: when it has no Bazel label, its `cc_test` and those of the parents around it get `ICD_BLOCKS_NO_HAND_CODE`, which does the same, as they could not be linked.
  - **Bazel shows such a test as `SKIPPED`**, and not as `PASSED`, which an engineer would count. Its `target_compatible_with` asks for a constraint that no platform has. `BUILD.bazel` looks for `make.hpp` with `glob`, so the test runs as soon as the file is there. With `--test_env=ICD_BLOCKS_ALL_TESTED=1`, a `config_setting` takes the constraint away, and the test is built, and fails. Tried with Bazel 8.5.0 and 9.4.0.
  - Not chosen: `tags = ["manual"]`, or no `cc_test` at all. Then the test is in no list, and nobody misses it. Nor a line in `make.hpp` that the team removes: Bazel cannot read a file to decide.
  - A test that is built and has no step in any case stays `PASSED` in Bazel, for the same reason. The command names such a block too, and `ICD_BLOCKS_ALL_TESTED` makes its test fail.
- Enumerations are compared exactly, without a tolerance, and reported by name and number.
- A case without steps, or with no value that is looked at, is reported as **skipped**, never as passed. A block that owns no low-level requirement has a harness without cases, and it says so.
- Plain C++ with `main`. Exit code 1 when a case failed. **A skipped case does not fail the run**, as the empty files are there from the first day; the run says how many requirements have no result. A team asks for more with `--all-tested`, or `test --test_env=ICD_BLOCKS_ALL_TESTED=1` in `.bazelrc`: then a skipped case of a requirement is a failure, in the exit code and in the report. An environment variable, as `--test_arg` would also reach the tests that are not ours.
- **A struct is written with every recorded member**, or it does not compile. A list for a plain C++ struct fills missing members with zeros, and the case then tests something else than it says.
- **The report is there before the first case**, with one error that names the case that runs. So a program that crashes, ends itself or never returns leaves a report that says so. Code under test that calls `exit(0)` gives exit code 1. After `_Exit(0)` only the report, and the file that Bazel asks for (`TEST_PREMATURE_EXIT_FILE`), show it.
- A block without `Parts` is one object for all cases, with `init()` before each, so an `init()` that does not bring back the start is found. With `Parts`, objects are new for each case.
- A block that changes its in ports through a cast fails.
- It does not compile with `-ffast-math`, which lets a NaN pass as any number.

## 7. How we know that generated code is right

1. **A reference in TypeScript** for charts and logic is the measure. Every numbered rule of the two pages has a test with its number.
2. **Traces** in plain text, `test/fixtures/blocks/traces/<chart|logic>/*.trace`, run through both. Lines with `#` are comments. `dt <seconds>`, `in <name>:<type> …`, `out <name>:<type> …`, then one row for each step: `<in> | <expected out>`. A boolean is 0 or 1, a vector `[1,0,1]`, NaN `nan`. A value of an enumeration is its number, and its type in the first line is the base: `out mode:uint8`. For a chart, `out state:state` gives the name of the active leaf state.
3. **Random** charts and logic diagrams run through both, with the seed in the message.
4. **Files that must not compile**, each with a right twin, so that a typing mistake is not taken for success.
5. **Each generated header is compiled by itself.** One that no `.cpp` includes would otherwise never be compiled, and the job would stay green.
6. **Recorded answers** in `test/expected/blocks/` for the text of the files.

The check is `npm run cpp-check` (`scripts/cppCheck.mjs`, #438) over `test/cpp/`, which is also a Bazel module of its own. CI runs the script with **GCC and clang**, each as **C++17 and C++20**, as teams use both: clang does not name a wrong parameter, so only GCC shows that a file was refused for the right reason. Bazel runs the cases that must work. Those that must **not** compile are run by the script only, and that is enough: they test our templates and not the code of a team, every change of a template passes the script, and Bazel has no simple way to expect that a compile fails. Each later issue adds a folder `test/cpp/cases/<name>/` and its line in `GENERATORS`.

Cases for #433 and #434: an enumeration, and for an existing type a header in `test/cpp` that fits and one that does not.

**Code that gives the same numbers:** one local variable for each element, never two operations in one expression, no `-ffast-math`, and `static_assert(FLT_EVAL_METHOD == 0)`.

**Not covered:**

- What hand code does inside. The harness is a frame; the cases are written by the team. It does not find -0 in place of 0, an out port that is never written where its first value is expected, something that a function block keeps in a `static`, nor a write outside its memory that changes nothing that is compared.
- That a diagram is what the requirements mean.
- A target computer: another compiler, processor or rounding mode. MSVC, until it has its own job.
- Time: whether a step fits into its period. Threads and interrupts.
- A mistake that the reference and the generator share, because one page was read twice in the same wrong way.
- MISRA or other static analysis. Any equality with Simulink beyond the table above.

## 8. The packages

Core code is in `src/core/blocks/`, with `chart/` and `logic/` below it. These functions are the seams. Their names and answers are fixed here. `p` is a `Project`.

| File | Functions | By |
|---|---|---|
| `find.ts` | `blocksOf(p)`, `blockById(p, id)`, `childrenOf(p, id)`, `blockOfPort(portId)`, `portById(p, id)`, `portsInOrder(block)`, `rootOf(p, id)`, `blockPath(p, id): string[]`, `linesOf(p, parentId): { id, from, to, call }[]` | #428 |
| `edit.ts` | each `(p, …) => { project: Project; id?: string; gone?: Gone[] } \| { refused: string }`: `addBlock renameBlock setBlockKind moveBlock removeBlock whatGoesWith addPort setPort renamePort movePort removePort joinPorts removeLine setRate setOrder setSource setBlock addBlockType setBlockType removeBlockType setPlaces`. Parameters below | #429 |
| `types.ts` | `kindOf(p, lineId): 'scalar' \| 'array' \| 'struct' \| 'call' \| 'opaque' \| 'unknown'` (of the port that the line comes from. With a `length` it is `array`, whatever the base; `unknown` without a type), `typeText(p, type)`, `disagreement(p, lineId): string \| undefined`, `holdsItself(p, typeId)`, `typeById(p, id)`, `valueOf(p, type, name)` of an enumeration, `valueTypeOf(p, type)`, `enumerationOf(p, type)`. Kind `scalar` also for an enumeration | #430 |
| `names.ts` | `nameOf(p, lineId): { name: string; upstream: boolean; producer: string } \| undefined` | #430 |
| `order.ts` | `resolvedOrder(p, parentId): { order: string[]; against: string[] }` (`order`: block IDs. `against`: IDs of lines against the data, without those of a loop), `loops(p, parentId): string[][]` (the IDs of the blocks, sorted: one list for each group that lead round in a circle, not one for each circle, as there can be very many), `rateOf(p, blockId): number \| undefined`, `stepTimeOf(p, blockId): number \| undefined` (1 / rate, the `dt` of charts and logic), `ratioOf(p, blockId): number \| undefined` (steps of the parent for one of the block; undefined when it is no whole number or a rate is missing), `rateCrossings(p, parentId): string[]` (IDs of lines without the mark), `fullOrder(p, rootId): { block: string; number: string }[]` (without the root) | #431 |
| `faults.ts` | `blockFaults(p, blockId): string[]`: errors that keep a block from being generated. Rules and generator both use it | #432 |
| `merged.ts` | `blocksWrongTogether`, `executionChanges` | proposed issue A |
| `steps.ts` | `stepsOf`, `stepsPast`, `MAX_STEPS` | #445 |
| `arrange/` | `arrange(diagram)`, without knowledge of blocks | #442 |
| `chart/record.ts`, `parse.ts`, `step.ts`, `faults.ts` | `chartOf(p, blockId): Chart`, `parseCondition(text, ports)`, `startChart(chart): ChartMemory`, `stepChart(chart, memory, inputs, dt): { memory; outputs }`, `chartFaults(chart, dt): ChartFault[]` | #445 |
| `logic/` | `logicOf(p, blockId): Logic` in `record.ts`, `startLogic(logic, dt): LogicMemory`, `stepLogic(logic, memory, inputs, dt): { memory; outputs }`, `logicFaults(logic, dt): LogicFault[]`, `ELEMENTS` with one file for each element in `logic/elements/` | #448 |
| `requirements.ts` | `requirementRows(p, list?)`, `setRequirements(p, …)`, `againstList(p, list)` | #443 |
| `generate/header.ts`, `types.ts` | `headerOf(p, blockId, source)`, `typesHeader(p, rootIds, source)` | #433 |
| `generate/glue.ts` | `glueOf(p, parentId, source)` | #434 |
| `generate/files.ts` | `blockFiles(p, options): { files: GeneratedFile[]; once: GeneratedFile[]; leftOut: LeftOut[] }` with `GeneratedFile = { path: string; text: string }`; `compareFiles(files, onDisk)` | #435 |
| `generate/bazel.ts` | `buildFile(p, files)` | #435 |
| `generate/harness.ts` | `harnessOf(p, blockId, source)`, `casesOf(p, blockId)`, for every kind of block | #437 |
| `generate/chart.ts`, `logic.ts` | `chartCode(p, blockId, source)`, `logicCode(p, blockId, source)` | #446, #449 |
| `generate/templates/*.ts` | one file for each template, used through `jinja.ts`. `CodeLanguage` in `codeTemplates.ts` stays as it is | each |

**The parameters of `edit.ts`**, after `p`:

```ts
addBlock({ name, kind, parent? })            renameBlock(blockId, name)       setBlockKind(blockId, kind)
moveBlock(blockId, parentId | undefined)     removeBlock(blockId)             setBlock(blockId, { description?, lrus? })
addPort(blockId, { name, direction, type?, call? })                           setPort(portId, { type?, call?, optional?, passesOn?, initial? })
renamePort(portId, name)                     movePort(portId, place)          removePort(portId)
joinPorts(fromId, toId, { delayed?, rateChange? } = {})                       removeLine(lineId)
setRate(blockId, rateHz | undefined, startStep?)                              setOrder(blockId, order | undefined)
setSource(blockId, source | undefined)       addBlockType(type without id)    setBlockType(type)
removeBlockType(typeId)                      setPlaces(parentId, Record<id, { x, y } | undefined>)
```

In what is handed over as an object, a field that is missing stays, and one that is `undefined` is taken away. `joinPorts` of two ports that are joined already changes the marks. An in port with another line refuses a second one. Of a call line, `fromId` is the caller. Lines inside a logic block belong to `logic/edit.ts`.

**A line from a block to itself** is allowed only with `delayed`: it is the feedback of section 5. Without it `joinPorts` refuses. (#429 refuses it always.) `renamePort`, and a new name of a type or value, rewrite the text of charts **by whole words**, without reading the condition, so that a text with a mistake is rewritten too.

**Charts and logic.** `Chart` and `Logic` in these functions are the record with the ports of its block and their types, made by `chartOf` and `logicOf`: the first value, rounding and refusals need the types. `dt` is not in the block, as the rate can be that of an outer block. Without a rate it is `undefined` for the faults. To step a chart without times, any number above 0 gives the same. The evaluators keep the words of `src/core/units.ts` (`boolean`, `float32`, `float64`), and `valueTypeOf` in `types.ts` is the one place that turns the stored type into them. A fault has `kind`, `about` (IDs), `text` and `stops`.

`moveBlock` takes out the lines to and from the old neighbours and names them in `gone`. A root that moves into a parent also loses its `lrus` and bindings, named in the same way. It also names there what runs otherwise: the rate that the block has from its parent, the time at which it runs first, and of which step a value is that a port still gets. `whatGoesWith(p, blockId): Gone[]` changes nothing, and `Gone = { id: string; what: 'block' | 'port' | 'line'; text: string }`. `source` of the generators is the text of `icd.source`, as in the bus headers.

**A new parent.** `wrapBlocks(ids, name)` puts blocks of one parent into a new parent there. Lines that cross its edge go through ports of it. It is refused where a block would read a value of another step than before, or calls would come in another order. Blocks that neither read from each other nor call the same one can run in another order, as the numbers on the diagram show.

**Copies.** `pasteBlocks({ from, ids, parent })` gives new IDs to all that is copied, also inside. Lines among the copied blocks are kept. A copy does not have: lines to blocks that are not copied, the source, the LRUs, the bindings to the ICD, and the low-level requirements, as each has one owner. An order that is taken there goes too. All of this is named in `gone`, and the screen shows it. Types and values are looked up again when it is pasted: a new name is taken over, and one that is gone refuses it.

Every generator answers `{ text: string } | { leftOut: string }`; those with a header and a `.cpp` file answer `{ header: string; code: string } | { leftOut: string }`. Templates of a user are state of the Code screen only, as today.

Edits that are not in the table belong to their subject: `chart/edit.ts` (#447), `logic/edit.ts` (#450), `calls.ts` (#451), `binding.ts` (#452), all in the form of `edit.ts`.

### The checks

One file for each subject, so that nobody meets in one file. Each exports a list, and `src/core/checks.ts` has one line for each list.

| File | Rule IDs (errors unless noted) | By |
|---|---|---|
| `checks/blocks.ts` | `block-port-line` (in port without a line), `block-port-unread` (warning), `block-line-type`, `block-line-place` (a line between blocks that are no neighbours, or from nothing), `block-parent` (no parent, or inside itself), `block-loop`, `block-rate` (also the start step), `block-order` (against the data; equal set orders), `block-source` (warning: no path, or class without a name), `block-empty` (warning), `block-kind` (contents of another kind), `block-name`, `block-type` (the rules of [enumerations](#enumerations) and [existing types](#types-that-exist-in-hand-written-code), a first value that does not fit its type) | #432 |
| `checks/blockRequirements.ts` | `block-requirement-owner`, `block-requirement-none` (warning), `block-requirement-case` (warning: two blocks own IDs that differ only in case) | #443 |
| `checks/charts.ts` | `chart`: the faults of `chartFaults`. A warning: a state that no way leads to, an inner transition that stays true, a transition that is always true before others, an out port that is never set | #445 |
| `checks/logic.ts` | `logic`: the faults of `logicFaults` | #448 |
| `checks/blockCalls.ts` | `block-call` (not for a root port without a line); a circle of calls is a warning | #451 |
| `checks/blockSignals.ts` | `block-signal`, also the rate of a bound port: a block that reads it faster or slower than the signal arrives, unless the port has `rateChange`, see [Two rates](#two-rates). Warnings: received signals that no block reads (one finding for the roots of an LRU, with permanent IDs as evidence), a signal from several LRUs without a `message`, a float with steps coarser than the signal needs, an enumeration value with two names, a `rateChange` on a bound port between equal rates | #452 |

`checks/blocks.ts` also has `block-code`: what only the generator can tell, such as two values of one signal or two names that meet in `Parts`. It asks the generator, for each program in which no other rule finds an error, so that nothing is said twice. A generator that refuses a block with no error means that no file of that program is written.

**One cause gives one finding.** `chartFaults` and `logicFaults` give all that keeps a block from running. The rules `chart` and `logic` leave out what a rule of #432 says for every kind of block: a block with nothing in it (`block-empty`), names of ports (`block-name`, but for the words of the conditions), a port without a type, or with one that is gone or wrong, and a first value (`block-type`) an enumeration that is wrong itself, also in an element (`block-type`), a port that is there twice (`block-name`), and no rate because the one that is set is wrong, because a block around it has none for another block inside, or because the block is in no program (`block-rate`, `block-parent`).

`applies` is false without blocks, so such a project shows nothing new. A name that differs only by case is an error, since Windows and macOS would write one file.

**A list of requirements from files is not part of the checks.** The findings of a project must be the same on every computer, in the server and for a baseline. Files outside the project would break that. So `againstList` is a function of its own. The table of #443 and the command line show its answer, and say "not assessed" without a list. It does not touch a release. (Question 5.)

### What each issue may touch

Every issue may add tests, one line to `CHANGELOG.md` under "Not released yet" and its own part of `docs/cli.md`, `docs/checker.md` or `docs/data-format.md`. A, B and C are proposed issues. Their text is in the pull request of this page.

| Issue | After | May touch |
|---|---|---|
| #428 part a | #427 | `src/core/model`, `src/core/stored`, `src/core/diff.ts`, `together.ts` (words, names), and the files that list parts of a project (the compiler names most of them), `src/core/instances`, `src/core/newIds.ts`, `usedIds.ts`, `src/core/blocks/find.ts`, `src/storage/{layout,blockFiles,newerForms,checked,jsonFiles}.ts`, `docs/data-format.md`, `docs/git.md` |
| #428 part b | part a | `src/storage/postgres*`, `src/storage/protection`, `test/governed`, `docs/database.md`, `docs/install.md` |
| #429 | #428a | `src/core/blocks/edit.ts`, `types/oneDoor.ts` |
| #430 | #428a | `src/core/blocks/types.ts`, `names.ts` |
| #431 | #428a | `src/core/blocks/order.ts` |
| #432 | #430, #431, first part of #439 | `src/core/blocks/faults.ts`, `src/core/checks/blocks.ts`, one line in `src/core/checks.ts` |
| A: merge rules | #429, #431, #432 | `src/core/blocks/merged.ts`, `src/core/together.ts`, `commits.ts`, `src/core/instances/{beside,oneValue,references,removedTogether}.ts`, `src/webview/screens/Changes.tsx` (one part) |
| B: conflict and comparison view | A, #441 | `src/webview/components/blocks/compare`, `src/webview/model`, one entry on Changes and on Baselines |
| C: merge command | A | `src/cli`, `docs/git.md` |
| #433 | #430, #432 | `src/core/blocks/generate/{header,types}.ts`, their templates, `test/cpp`, `scripts/cppCheck.mjs` (its generator) |
| #434 | #431, #433 | `generate/glue.ts`, its template, `test/cpp` |
| #435 | #434 | `generate/{files,bazel}.ts`, `src/cli` |
| #436 | #435, #439 | `src/storage/messages.ts`, `src/extension`, `src/webview/screens/Code.tsx`, `src/webview/components/blocks/source` |
| #437 | #433, #434, #435, #443 core | `generate/harness.ts`, its templates, `test/cpp`, one line in `generate/files.ts` |
| #438 | nothing; its last part after #433 | `test/cpp`, `scripts/cppCheck.mjs`, one workflow, `package.json` (script only), the skill `run-and-test` |
| #439 | #430, #431 | `src/core/places.ts`, `targets.ts`, `src/webview/lib/{screens,help,selection}.ts`, `src/webview/App.tsx`, `src/webview/screens/Blocks.tsx`, `src/webview/components/blocks`, `src/extension/sidebarTree.ts` |
| #440 | #439 | `src/webview/components/blocks/{Line,Key,Box}.tsx` |
| #441 | #429, #440, #442 | `src/webview/components/canvas` (new, without knowledge of blocks), `src/webview/components/blocks` (also the editor of types: struct, enumeration, existing and opaque), `src/core/blocks/edit.ts` (only new functions: put several blocks into a new parent, copy blocks) |
| #442 | nothing; joined to the screen after #439 | `src/core/blocks/arrange`, then one button in `components/blocks` |
| #443 | #428a; the table after #439 | `src/core/blocks/requirements.ts`, `src/core/checks/blockRequirements.ts`, `src/webview/screens/Requirements.tsx`, `src/webview/components/blocks/requirements` |
| #444 | readers: nothing; rest after #443 | `src/core/requirementsList`, `src/extension`, `src/cli`, `src/storage/messages.ts` |
| #445 | pure part: nothing; rest after #428a, #430 | `src/core/blocks/chart`, `src/core/blocks/steps.ts`, `src/core/checks/charts.ts`, its docs page |
| #446 | #433, #438, #445 | `generate/chart.ts`, its template, `test/cpp`, one line in `generate/files.ts` |
| #447 | #441, #445 | `src/webview/components/chart`, `src/core/blocks/chart/edit.ts` |
| #448 | pure part: nothing; rest after #428a, #430 | `src/core/blocks/logic`, `src/core/checks/logic.ts`, its docs page, the script for its table |
| #449 | #433, #438, #448 | `generate/logic.ts`, its template, `cpp` in `logic/elements/*.ts` (corrections only, as #448 wrote it), `test/cpp`, one line in `generate/files.ts` |
| #450 | #441, #448 | `src/webview/components/logic`, `src/core/blocks/logic/edit.ts` |
| #451 | #434, #441 | `src/core/blocks/calls.ts`, `src/core/checks/blockCalls.ts`, `generate/{header,glue}.ts`, `components/blocks` |
| #452 | #432, #434, #439 | `src/core/blocks/binding.ts`, `src/core/checks/blockSignals.ts`, the core files and screen of End to end, `generate/glue.ts` (comments only) |
| #453 | all but #454 | `samples`, `scripts`, `docs/help`, `docs`, `README.md`, `CLAUDE.md`, `.claude/skills` |
| #454 | #434, #435, #436, #444, #451 | nothing in this repository |
| #455 | each | reviews; tests |

**At the same moment:**

1. Now, without records: #438, #442, the readers of #444, the pure parts of #445 and #448. And #428 part a, which all others wait for.
2. After #428a: #428b, #429, #430, #431, #443 (core). Then the rest of #445 and #448, which need #430.
3. After #430 and #431: the first part of #439, then #432.
4. After #432: #433, #440, A. Beside them the rest of #439, #443 and #444.
5. After #433: #434, #446, #449. After A: C. After #440: #441.
6. After #434: #435, #452. After #435: #436, #437. After #441: #447, #450, #451, B.
7. #453, #454.

**Shared files.** Most collisions are in seven places:

- `places.ts`, `screens.ts`: only #439. It joins a **first small pull request** early: the `ScreenId` `blocks`, the address (`block` = the open parent, `item` = what is selected) and the list view. Findings of #432 and later need the address. Charts and logic diagrams open on the same screen, by the same address. No more screen IDs.
- `checks.ts`: one line for each file of rules, in the order of the table above.
- `generate/files.ts`: #435 makes one list with a line for each generator. Until then #446 and #449 leave their line out, and #435 puts it in.
- `scripts/cppCheck.mjs`: #434, #446 and #449 run side by side, and each adds one line to `GENERATORS`, in alphabetical order.
- `messages.ts`: #436 and #444 each add one message. The second one to join takes in the other.
- `test/oneWordOnly.test.ts`: each adds its own words, in alphabetical order.
- `generate/glue.ts`: #434, then #452, then #451. Not at the same moment.

**From the records to the evaluators**: `chartOf` and `logicOf`. `float` is `float32` there, `double` is `float64`, and `bool` is `boolean` (`valueTypeOf`). An enumeration comes whole, with its values (`enumerationOf`). An action names its port by name and not by ID, and the lines of a logic diagram are a list, made from `from`. Call ports are left out. A type that they do not know keeps its name, so that the fault can say it.

The pilot (#454) needs: a Bazel 8 or 9 workspace with `rules_cc`, `--out` inside it, `target` on each code block, and `-std=c++17` in `.bazelrc`.

Speed: the limits in the issues hold for 2,000 blocks and 10,000 lines. Results that are asked often are kept with `once.ts`.

### Tests that #428 and A owe

- Each row of [Cases](#cases), in both directions, as a save and, where it can happen there, as a Git merge of real files.
- Random pairs of edits by two people: the same model, whichever saves first, but for places. Lists sorted by ID afterwards.
- The seven tests of `change-stored-data`.

## 9. Questions for the owner

"Cheap" means: work goes on with the advice, and another answer later changes a few files. "Stored" means: after a version is published, another answer needs new stored data.

| # | Question | Advice | Blocked until answered | Later change |
|---|---|---|---|---|
| 1 | Are in ports `const` in the block header? | Yes. Otherwise a block can change the data of another | Nothing | Cheap until teams have hand code, then every block changes |
| 2 | Which Bazel, and with Bzlmod? | `MODULE.bazel` only. Bazel 8 and 9; we test with 9.4.0. Bazel 9 is the active version, 8 is in maintenance until December 2027, and 7 ended in December 2026 | Nothing | Cheap |
| 3 | How do generated files reach Bazel: checked in, or made by a Bazel rule? | Written by the command, checked in, and held by `--check`. Reviewers see them, and the build needs no Node | Nothing | Cheap: a rule can be added |
| 4 | C++ only, or C too? Which standard? | C++ only, C++17, which our tests use already | Nothing | C would be a second set of templates |
| 5 | May a requirement file, which is outside the project, hold back a release? | Not now. The same project would give two answers on two computers. Show it in the table and by the command line | Nothing | Cheap to add as an own check in CI |
| 7 | Blocks belong to LRUs, and a program can run in several. Right? | Yes, see part 3 | Publishing #428 | **Stored** |
| 8 | Enumerations, and types that exist in a header, in the first version? | Yes. C++ code commonly uses `enum class` for states and reasons, and the signals of the ICD have enumerations too | Publishing #428. It is built so | **Stored**: to take them out again, or to add them later |
| 9 | Two people move one block on the diagram. Whose place wins, without a question? | The stored one | Nothing | Cheap |
| 10 | After a merge two blocks run in an order that neither person had. Ask before it is saved? | Yes. Nobody has seen these two run so. Where any two run as one of the people had them, a note is enough | Nothing | Cheap |
| 11 | For Git: a merge command, and no merge driver? | Yes. A driver sees one file at a time and is not run by hosts | Issue C | Cheap |
| 12 | The diagram is SVG by hand, as Topology. No graph library. Confirm | Yes | Nothing | Costly after #441 |
| 13 | A CI job that compiles and runs generated C++ with GCC and clang, by the script and by Bazel. Confirm | Yes. Files that must not compile are checked by the script only. You decide whether the job is required | The workflow file of #438 | Cheap |
| 14 | Name and place of the screen? | One screen, "Blocks", in the workspace Software, before "Code" | Nothing | Cheap until it is published: addresses stay |
| 15 | Where are generated files written, and may the workbench write into a source tree? | Into one folder that the team names. Only on a click or by the command. Never into another folder, never over a hand-written file | The button of #436. The command of #435 is not blocked | Cheap |
| 16 | A governed server needs `icd-workbench govern update` once before it takes blocks. Agreed? | Yes. Without it, such a server refuses only projects with blocks | Publishing #428 part b | **Stored** |
| 17 | May the user name other StrictDoc blocks as requirements, such as `[LOW_LEVEL]`? | Yes. `requirementBlocks` in the settings holds the names | Publishing #428 | **Stored** |
| 18 | The level in a CSV file differs from the level rule. Which counts? | The file, and the difference is reported | Nothing | Cheap |
| 19 | Does a `Parent` relation with any role count as a parent? | Yes | Nothing | Cheap |
| 20 | An out port of a chart that no action sets in a step: does it keep its value? In Stateflow the chart parameter "Initialize outputs every time chart wakes up" is on by default, and sets it back at each step | Yes, keep it. A person sees in the chart when it changes. It is the behaviour of Stateflow with that parameter off | Publishing #446 | Cheap before the first release, then it changes the behaviour of programs |
| 21 | May one block be used in several places, such as one filter for left and right? | Not now, see [below](#one-block-in-several-places). Until then: two blocks, and hand code that both use | Nothing | **Stored**: a new need name. Nothing that is stored before changes |

Answered on 2027-01-01 and now under [Decided](#decided-by-the-owner): NaN, overflow, NAND, NOR and NXOR, Bazel for C++ only. Question 6, whose name of a signal counts, is answered by item 4: the producer's.

## What this page changes in the issues

| Issue | It says | This page |
|---|---|---|
| #427 | Places "as `device.diagram`, if that is in no checksum" | It is in the checksum. Places are beside the design |
| #428 | Lines are records: from one out port to one in port, never two out ports | A line is the field `from` of the port that it feeds. Ports of the parent are ends too, otherwise nothing gets in or out of a parent |
| #428 | References are names in memory, through `names.ts` | Permanent IDs in memory. #429 says the same |
| #428 | PostgreSQL rows | Values in `project_parts`, no table |
| #428 | Contents of charts and logic come later | All shapes at once. Also the fields that #430, #431, #432, #434, #443, #451 and #452 need and #428 does not list. #443, #445, #448 and #451 change no stored data |
| #428, #452 | A block belongs to an LRU or a software endpoint | LRUs only |
| #428, #429, #431 | Nothing on merges | Lists sorted by ID, orders as numbers, the cases above |
| #428, #430 | Types: scalar, array, struct, opaque | Also enumerations, and existing types with `header`, `cppName`, `target`, `initial` |
| #429 | A line between two ports of one block is refused | Allowed with `delayed` |
| #443, #444 | A requirement has one level | It can be high and low level |
| #444 | Only `[REQUIREMENT]` blocks | Also those named in `requirementBlocks` |
| #431 | A unit delay of a logic block breaks a loop | Only inside that block. Between blocks: the mark on the port |
| #431 | Ties by the stored position in the list | By ID |
| #432, #444 | Put each rule into the release policy; "error by policy" | The policy has classes, not rules. It is not changed |
| #433 | A function that hand code defines; a class with a virtual `step`. #434 wants no virtual call | `Block::step` for functions. Virtual only for class blocks and call ports, which the model asks for |
| #433, #438 | Headers are compiled | Each by itself, with GCC and clang |
| #434 | A `step` function for each rate | One, with counters |
| #433, #434, #435, #437, #438, #454 | Nothing on Bazel; #438 names CMake | See [Bazel](#bazel). No CMake |
| #435 | `generate blocks` | `blocks generate` |
| #437 | A harness for each leaf block | For each block, as the owner decided |
| #437 | One file of cases that is never overwritten and gets a new case | One file for each requirement |
| #438 | After #433 only, but uses the command of #435 | The script calls the core until #435 is there |
| #439 | Shows findings of #432 without waiting for it | The first part of #439 comes before #432, the findings after |
| #439, #442 | Places from the arrangement until there are stored ones | Also: opening stores nothing, a block without a place, `clean: false` |
| #441 | "Open source" in the menu | #436 adds it, and its text |
| #441 | Places "as the design page says" | The first edit inside a parent stores all its places |
| #443, #444 | Rule 4 is a check with `unassessed` | A function of its own, outside the checks |
| #445, #448 | How time is counted was open | 0 has passed at the first true step |
| #445 | Whole numbers as the language has them | Exact in 64 bits, as in logic |
| #448 | A closed list, an entry in `docs/` for each element, two answers for NaN. NAND, NOR and NXOR open | One definition for each element, and the docs table written from it. NaN as C++, wrap. NAND, NOR and NXOR are in |
| #449 | A context builder that knows the elements; the NaN answer in a helper | `cpp` of each definition, which comes with #448. Helpers for NaN and for wrapping without undefined behaviour |
| #450 | A palette with the elements of #448, and options by hand | Palette, options and faces come from the definitions. Nothing in the screen names an element |
| #445, #448 | Stored lists with lines | No list of lines. Equal orders of transitions go by ID and are an error |
| #452 | Changes the calling code, but does not wait for #434 | Waits for #434 |
| #453 | Waits for four issues | Also for #436, #437, #443, #444, #447, #450, #451 |
| several | "inputs", "interface header" on screen | "in port", "block header" |

## Left out

Parallel states and events, one block in several places, one member taken out of a struct on a line (a small code block does it), actions on transitions, a time measurement of each block, lists of changing length, signals between root blocks, more than one thread, C, MSVC, writing the code between decoded bus messages and the root (the next step after #452), reading C++, running Bazel or tests from the editor, hidden protection against NaN or overflow, a Git merge driver, finishing a stopped Git merge in the editor (after B and C).

### One block in several places

One block is one piece of code, one component with its own low-level requirements (item 2), and stands in one place. Used twice, it would be unclear which place owns a requirement, a source and a harness, and a change in one place would change the other without showing it there. So it is left out of the first version. The way round: two blocks, whose hand code both uses one class or function.

It can come later **without a change to stored projects**, with a need name of its own, `block-use`. A block then names the block that it uses, and has no contents, source or requirements itself. What was checked for this:

- **IDs**: a using block has an ID and ports of its own, each with the ID of the port that it stands for. Lines lead to ports of neighbours as now. No ID says where a block stands.
- **Older versions** refuse the project by the need name, and never see a block that they misread.
- **Headers**: the header, the namespace and the tag belong to the block that is used. The calling code hands over values by place and not by name, so another signal name at each place is no matter. Each use of a chart, logic or parent block is one more member of `Children`, and each use of a class block one more entry in `Parts`: no state is global.
- **Files**: named after the block that is used. Nothing is generated for a use.

What would keep it out: state outside the objects, a list of lines by block name, or a generated name that is made from the signal. None is on this page, and none may be added.
