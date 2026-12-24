# Files for simulation and SIL/HIL

One description of the interfaces that a simulation, a software-in-the-loop or a hardware-in-the-loop bench can be configured from (issue #188). [simulation.md](../simulation.md) tells users what is in it.

## Decisions

1. **Data, not code.** The export is one JSON file. It names no simulator, no operating system and no driver, and nothing in it is made for one. There are no generated stubs: a stub that suits every bench does nothing, and the wire codecs already give the code between values and bytes. The example harness shows the adapter that is left to write.
2. **Made from what the workbench already works out.** `connections.ts` says who reaches whom by which ports, `busBound.ts` how long a frame takes, `sampling.ts` how an LRU reads, and `codec/wireFrames.ts` where each bit is. The export has no rule of its own for any of these, so it cannot disagree with Checks, Timing or the generated code.
3. **A gap is a value.** Where a figure is needed and the ICD has none, the file has `null`, never a usual value and never a missing key. Every `null` has an entry under `notModelled` that names the record. In the code both are written by one call, `gaps.open`, so one cannot be there without the other.
4. **Words stay words.** "Stale after" and "Value on loss" are free text in the ICD. A few plain forms are read (`100 ms`, `the last valid value`, a number, the name of a value). Anything else is passed on as text, with `null` for what it means and an entry under `notModelled`.
5. **Every figure of time says what it rests on**, in `basis`. The ICD does not record whether a specified delay was measured, so the file says `stated`, and not more.
6. **A subscription is one source of one LRU.** Two identical LRUs give two messages, two sets of transmissions and two subscriptions. Stale and lost apply to each by itself. The file never merges them and says under `notModelled` that nobody has said which one the LRU uses.
7. **The same content gives the same bytes.** Records are in the order of their permanent IDs, keys in the order of the code, and there is no date of the export. The order inside a message or a layout is content and stays.

## One LRU

A file for one LRU has that LRU in full, the messages it sends and reads, the LRUs at the other end (`peer: true`, with only the ports on these buses), and the buses. Whatever else is on those buses is left out and counted under `notModelled`, since the times in the file do count it.

## In a release

`simulation` is an option of a release, like `simulink`, and stands in the manifest. The files are never skipped for a gap: other release files are held back when they are not ready, since somebody would compile them, but here a gap is stated in the file itself. A manifest from before the option has none, which reads as `no`.

## Versions

`formatVersion` goes up when a reader of the old one would go wrong: a field is removed, renamed or means something else. A new field does not change it, so a reader ignores what it does not know. The schema, [simulation.schema.json](../simulation.schema.json), therefore allows more fields. The tests do not: they fail when the export writes one that the schema does not have.

## The parts

| Part | Where |
|---|---|
| The file | `src/webview/lib/simulation/file.ts` holds its types, `build.ts` makes it |
| Reading "stale after" and "value on loss" | `src/webview/lib/simulation/words.ts` |
| What is not modelled | `src/webview/lib/simulation/gaps.ts` |
| Encodings, from the description of the wire codecs | `src/webview/lib/simulation/encodings.ts` |
| The files of a project, for the screen, a release and the command line tool | `src/webview/lib/simulation/files.ts` |
| Schema | `docs/simulation.schema.json` |
| Example harness | `examples/simulation/`, not part of the extension |

## The harness

It is an example of a reader, in plain Node, and shares no code with the workbench: what it needs has to be in the file. It works in simulated time and is deterministic. Where the file has `null`, it makes a choice, which it has to because it runs, and lists every such choice in its result as an assumption.

It is not a bus simulator. Frames do not wait for each other. Nothing that it prints is a bound, a test result or evidence.
