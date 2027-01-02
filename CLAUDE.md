# ICD Workbench: guide for agents

A VS Code and Positron extension to define, check and release interface control data (ICD) of an aircraft: signals, the messages and frames that carry them, buses, LRUs, timing, and the software variables. People release real engineering data with it. So **correct and never lost** comes before fast, and fast before pretty.

TypeScript (strict), React 19 page in a webview, a Node host in the editor, a command line tool. A project is a folder of JSON files or rows in PostgreSQL.

## First ten minutes

1. `npm ci`, then `npm run typecheck`. Needs Node 22 or later (CI uses 24).
2. Read this page, then the skill for your task (table below). `docs/design/architecture.md` is the one design page that every task needs.
3. Find the design of what you touch in `docs/design/`. It says why something is as it is, and what the owner decided. Do not undo a decision there without asking.
4. `git log --oneline -20 -- <file>` and the tests that name the file tell you more than guessing.

| Your task | Skill in `.claude/skills/` |
|---|---|
| What is an LRU, a realization, a need? Which record holds it? | `domain-model` |
| Build, run, test, read a failing CI job | `run-and-test` |
| A calculation, a check, an edit, an export in `src/core` | `change-the-core` |
| Anything a person sees or types | `add-a-screen` |
| A new or changed field that is stored | `change-stored-data` |
| Save, lock, conflict, watch, session, Undo | `saving-and-concurrency` |
| Accounts, approvals, releases on a server, SQL protection | `governed-projects` |
| Commit, pull request, review, merge | `contribute` |

## Where things are

| Folder | Holds | May import |
|---|---|---|
| `src/core` | Model types, calculations, checks, edits, generated files, the stored form | nothing outside itself: no DOM, no Node |
| `src/storage` | Folder and PostgreSQL, locks, and the messages between page and host | `core`, Node, `pg` |
| `src/cli` | Command line tool | `core`, `storage`, Node |
| `src/extension` | Host in the editor: sessions, saves, side bar | `core`, `storage`, Node, `vscode` |
| `src/webview` | The page: `screens/`, `components/`, `lib/` (logic without React), `model/` (the store) | `core`, React, only types of `storage` |

`test/architecture.test.ts` fails on any other import. Its lists of exceptions may only get shorter.

## Rules that always hold

- **A project is never changed in place.** An edit gives a new object and keeps every object that it does not touch. Caches (`src/core/once.ts`), saves and the checks before a save rest on this. A change in place shows old results or loses data without an error.
- **Edits go through the store**: `useProject().update((p) => next)`. One act of a person is one `update`, so one Undo.
- **Messages, roles, realizations, discrete links and connectors change only through `src/core/designEdits.ts`.** The typecheck finds a write that goes past it.
- **Stored data refers by permanent ID, the page reads names.** Only `src/core/stored/names.ts` turns one into the other. Never store a name as a reference. Blocks, and needs for sources, go by permanent ID in memory too: whatever shows one looks the name up.
- **A project that does not use your new thing stays the same to the byte**, in the folder and in the database, and shows no new finding.
- **Older data stays readable, and older versions refuse what they would misread.** Released baselines are never rewritten.
- **Unknown is not zero and not a pass.** Where a figure is missing, say what is missing (`unassessed`). Never guess a value.
- **No new runtime dependency** without asking. A compiled one cannot work: the package is one bundle.

## Words

Texts are for engineers who are not native speakers: short sentences, common words, no idioms. The same holds for comments and docs. One word for one thing. `test/oneWordOnly.test.ts` finds most words that were given up:

| On screen | In the code, never on screen |
|---|---|
| LRU | device |
| receiver, receives | subscriber |
| frame, message on a bus | realization, transmission |
| description | interface |
| need | input |
| software endpoint | target |
| block | `SoftwareBlock` (`Block` is taken in `core/descriptions/find.ts`) |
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
| gate: AND, OR, NOT, XOR, NAND, NOR, NXOR only | gate for any other element |
| enumeration, value (of an enumeration) | enum, enumerator, literal |
| existing type | external, imported, foreign type |
| start step | offset, phase |
| generated code | glue, executive |

Say what a result does not cover. Never "safe", "certified", "proven" or "tamper-proof".

## Before you say that it is done

- `npm run typecheck` and the tests of what you touched pass. `run-and-test` says which ones.
- A new behaviour has a test that fails without it. A mended fault has a test that shows the fault first.
- The docs that describe it are right again, and `CHANGELOG.md` has one line under "Not released yet" if a user notices it.
- You say plainly what you did not test, and why.

## Take care

- The repository is public. No personal data, no path of your computer, no real aircraft or supplier data, no password, in files, commits, issues or pictures.
- A weakness in the protection of governed projects is told to the owner in private, not written into an issue, a commit or a test name.
- Do not open, change or stop what belongs to the person you work for: their project folders, their database, their running editor.
- Ask before you publish a release, make a tag, delete data that you did not make, or change a decision of the owner.
