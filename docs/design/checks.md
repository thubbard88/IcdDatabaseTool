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

`analyse(project)` in `src/core/checks/analysis.ts` gives the tables that several rules read: `frames`, `sent`, `required`, `routing` and `instances`. Each is made when the first rule asks for it, and once. The analysis goes when the run ends. `checksOf` in `src/core/shared.ts` keeps the report for a version of the project.

## The groups

Each is a file in `src/core/checks/`.

| File | About |
|---|---|
| `references.ts` | Records that are named and not there, names used twice, numbers that cannot be used, retired signals, definitions and installed LRUs |
| `routing.ts` | Who publishes and receives, ports, pins, paths that are lost |
| `encoding.ts` | Fields, payloads, scaling, priorities and frame IDs |
| `timing.ts` | Rates, delays and the load of buses |
| `analog.ts` | Analog links. The rules themselves are in `core/analogChecks.ts` |
| `software.ts` | Names in code, variables that are missing, C headers |
| `history.ts` | Whether the kept history is whole |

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
