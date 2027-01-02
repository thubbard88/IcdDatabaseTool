# The checks

Issue #390. The engineering checks are a list of rules. The page, the sidebar, the command line tool and the release all ask the same list, `RULES` in `src/core/checks.ts`. `test/checkRules.test.ts` holds them to it.

## The contract

A rule is an object of the type `Rule` (`src/core/checks/rule.ts`):

| Field | Says |
|---|---|
| `id` | The name of the rule, for good |
| `gives` | The kinds of its findings, where these are not just the `id`. Accepted warnings are kept by the kind and the record, so a kind never changes |
| `says` | The sentence for "what holds": "No pin is used twice" |
| `needs` | The parts of the analysis that it reads. The compiler gives it no others |
| `applies` | Whether the project has anything that the rule is about. If not, the rule says nothing, and does not pass either |
| `check` | Gives `findings`, `unassessed` and `holds` |

- A **finding** has a level, a text, evidence and places to go to. The places are data (`src/core/places.ts`). When the evidence changes, a decision to accept the finding no longer holds. So evidence has only what the finding rests on, and no words that are there to help.
- **Unassessed** is what the rule cannot judge, and what is missing for it. It is no pass and no failure.
- **`holds`** is false where a figure is missing or there was nothing to judge. Without it, a rule holds when it finds nothing.

`judge(analysis, rules)` runs some rules and gives a report. `runChecks(project)` runs all of them.

## The analysis

`analyse(project)` in `src/core/checks/analysis.ts` gives the tables that several rules read: `frames`, `sent`, `required`, `routing`, `sources` and `instances`. Each is made when the first rule asks for it, and once. The analysis goes when the run ends. `checksOf` in `src/core/shared.ts` keeps the report for a version of the project.

## The groups

Each is a file in `src/core/checks/`.

| File | About |
|---|---|
| `references.ts` | Records that are named and not there, names used twice, numbers that cannot be used, retired signals, definitions and installed LRUs |
| `routing.ts` | Who publishes and receives, ports, pins, paths that are lost |
| `sources.ts` | Whether each LRU has the independent sources that it needs: [source-loss.md](source-loss.md) |
| `encoding.ts` | Fields, payloads, scaling, priorities and frame IDs |
| `timing.ts` | Rates, delays and the load of buses |
| `analog.ts` | Analog links. The rules themselves are in `core/analogChecks.ts` |
| `discretes.ts` | Whether the levels of a discrete fit its receiver. The comparison is in `core/discreteLevels.ts`, as the form of a discrete makes it too |
| `software.ts` | Names in code, variables that are missing, C headers |
| `history.ts` | Whether the kept history is whole |
| `charts.ts` | Chart blocks: the faults of `core/blocks/chart/faults.ts` |
| `logic.ts` | Logic blocks: the faults of `core/blocks/logic/rules.ts` |

A comparison with an earlier version is no rule: [lost-coverage.md](lost-coverage.md).

## How to add a rule

1. Write it with `rule({ ... })` in the file of its subject. Make each finding with `finding(kind, about, ...)`. `about` is the ID of the record, never a name or a place in a list.
2. If a second rule needs the same table, put it in `Analysis`.
3. Add it to `RULES`. The place in the list is its place in the report, within one level.
4. Test it alone: `judge(analyse(p), [myRule])`.
5. `test/checkAnswers.json` holds the reports of whole and of damaged projects as they were before the split. If yours is meant to change them, record them again as `test/checkAnswers.ts` says, and look at which kinds changed.

## No incremental checks

Every version of a project is checked whole. To check only what an edit touches, a rule would have to declare more than `needs`:

- which records it reads for one finding, also those it only looked for and did not find;
- which findings, unassessed entries and which part of `holds` belong to which record;
- whether one record can change the result of all others, as a frame does for the load and the delays of its whole bus.

The tables of the analysis would have to say the same of themselves. A declaration that is wrong would hide an error without a sign, so a full run would still have to stand behind every release. The times below do not ask for that yet.

## Times

Of `runChecks`, 25 runs each on one computer, before and after #390. Memory is what one run allocates.

| Project | Median before | after | 95 % before | after | Memory before | after |
|---|---|---|---|---|---|---|
| Large, made up | 1372 ms | 612 ms | 1526 ms | 654 ms | 246 MB | 158 MB |
| Middle | 86 ms | 81 ms | 97 ms | 98 ms | 28 MB | 29 MB |
| Puffin P-212 | 7.3 ms | 6.4 ms | 8.7 ms | 8.3 ms | 17 MB | 14 MB |

Three things made the difference: names of messages and frames are found by a table when C headers are made, the time on each bus is worked out once for all delays, and who sends and receives a message is kept. A C header was already made only once for each bus and language.

## What is kept from one version to the next

Issue #357. A project is never changed in place, so an object that is the same has the same content. Two things rest on that:

- `once` (`src/core/once.ts`) keeps a result for an object, such as the table of messages for the list of messages.
- `seenAlone` (`src/core/seenAlone.ts`) wraps a function that works on a project. In place of the project the function gets an object that is the same for two versions that differ only in lists that ports, connections and buses hardly ever read, such as signals and names. What it keeps by that object then stays: who sends and receives, and the paths of a value.

Nobody declares what such a function reads. The object sees it: when something reads one of those lists, the object belongs to that one version from then on, and the next version gets a new one. A new field of the model tells versions apart until somebody adds it to the list there.

Three mistakes are possible, and each shows:

- To read the project beside the object: the function has no name for it. What it gets as other arguments has to be in the key of what it keeps.
- To read one of the lists later, after an `await` or in a function that is handed out: that throws.
- To forget such an argument in a key: `test/keptResults.test.ts` makes long random series of edits with Undo, in two projects in turn, and compares every answer with that for a copy of the project that was never seen before. `SEED=100 EDITS=350` before the command tries others.

A project that is edited in place would get old results. Only some tests do that. The load and the delays of a bus are not kept, as such tests ask for them again after the edit.

## After opening

The page shows no results before the history has been held against the design. For a large project that is up to 20 checksums of the whole design, of 8 MB each.

- `Analyst` (`src/webview/lib/analyst.ts`) starts at once after opening. After an edit it still waits until typing has stopped for 0.3 s.
- The browser works out the checksums (`src/webview/lib/browserSum.ts`), beside the page. Meanwhile the page does the other parts, each in a step of its own. Without the browser's way the program does them itself, with the same result.
- The text for a checksum comes in pieces of 256 records. A piece that is the same as for the commit before is not written or turned into bytes again.

Median and 95 %, before and after #357, on one computer that was also busy with other work. `runChecks` is 20 runs after an edit of a signal. The rest is from the moment the page has the project until it shows the findings, 15 openings each in a browser.

| | Before | After |
|---|---|---|
| Large, made up: `runChecks` after an edit of a signal | 665 / 722 ms | 415 / 425 ms |
| The same after an edit of a rate, the routing or an LRU | 690 / 792 ms | 523 / 564 ms |
| Large, made up: opening | 2817 / 2869 ms | 1367 / 1393 ms |
| Large, made up: opening at Checks, with 18,000 findings in the list | 4328 / 4406 ms | 2689 / 2749 ms |
| An aircraft with 60 LRUs: opening | 808 / 829 ms | 300 / 306 ms |

What is left at Checks is mostly the browser laying out a row for each finding.
