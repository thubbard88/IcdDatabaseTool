---
name: change-the-core
description: Add or change a calculation, a check, an edit of the design, or a generated file in src/core of ICD Workbench. Covers immutable projects, cached results, the one door for edits, rules of the checks, and speed with 10,000 signals.
---

# Change the core

`src/core` is pure: a project goes in, an answer or a new project comes out. No clock, no file, no DOM, no Node. The page, the command line and the host share it, so logic belongs here and not in a component.

## Before you write a function

Search first. There are more than 160 modules, and most tables you need are there: `lookup.ts`, `routing.ts`, `connections.ts` (which path a value takes), `deliveries.ts`, `frames.ts`, `encoding.ts`, `shared.ts` (results that everybody shares). A second way to work out the same thing will differ from the first one some day.

## Edits

- A function `(p: Project, …) => Project`. Give `p` itself back when nothing changes. Keep each object that you do not touch.
- Messages, roles, realizations, discrete links and connectors only through `src/core/designEdits.ts`. Never cast around the type error: the edit would be lost at the save, or refused with `ChangedDirectlyError`.
- With shared descriptions, one edit can reach several LRUs. Decide whom it is for, and let the screen say so before it happens. `src/core/instances/sharedEdit.ts` and `src/core/instances/preview.ts` do this.
- A released revision never changes. Make a new one.
- Think of what refers to the record: rename, deletion (`src/core/deleteLru.ts`), a replaced signal (`src/core/replacedSignals.ts`), commits, baselines, bindings.

## Results that are kept

- `once(fn)` keeps a result for one object. It works because a project never changes in place. Do not change what it gives you: everybody has the same object.
- `seenAlone` (`src/core/seenAlone.ts`) keeps it between versions that differ only in lists that were not read. Read "What is kept from one version to the next" in `docs/design/checks.md` before you use it.
- Everything else that the result depends on has to be in the key.

## A new check

`docs/design/checks.md` has the steps. In short:

1. `rule({ … })` in the file of its subject in `src/core/checks/`, then into `RULES` in `src/core/checks.ts`. When a kind of finding is not just the `id` of the rule, `gives` lists the kinds.
2. `finding(kind, about, …)`: make `about` of permanent IDs. People accept a warning by kind and ID, so neither may ever change. A few old rules use names there. Leave those as they are, and do not copy them.
3. `evidence` holds only what the finding rests on. Other evidence opens an accepted warning again.
4. Missing data is `unassessed`, with what is missing. `holds` is false when nothing was judged.
5. **Error or warning?** An error blocks every release and nobody can accept it. Use it only where the data cannot be right. A new error in projects of today is a decision of the owner.
6. Each finding has a place to go, where a person can mend it.
7. `says` adds a line to "what holds" in every report that passes, also in those of projects of today. Leave it out when the check is about something rare. With it, the recorded answers in `test/checkAnswers.json` change, and have to be recorded again.

A whole one, and its test:

```ts
/** The forms refuse such a name, so it can only have come from the files or a Git merge. */
export const busNameCase = rule({
  id: 'bus-name-case',
  check: ({ p }) => ({ findings: p.buses.flatMap((b, i) => {
    const like = p.buses.slice(0, i).find((x) => x.name !== b.name && x.name.toLowerCase() === b.name.toLowerCase());
    return like ? [finding('bus-name-case', `${like.id}/${b.id}`, {
      item: b.name, level: 'Warning', where: 'buses', devices: [],
      text: `The buses ${like.name} and ${b.name} have names that differ only in upper and lower case.`,
      targets: [like, b].map((x) => ({ label: x.name, action: 'Open' as const, screen: 'buses' as const, param: x.name })),
    })] : [];
  }) }),
});
```

```ts
// @vitest-environment node
it('warns when two buses have names that differ only in upper and lower case', () => {
  const p = sampleProject();
  const found = (x: typeof p) => judge(analyse(x), [busNameCase]).findings;
  expect(found(p)).toEqual([]);
  const twin = { ...p.buses[0], id: 'ICD-BUS-999999', name: p.buses[0].name.toLowerCase() };
  expect(found({ ...p, buses: [...p.buses, twin] })).toMatchObject([{ level: 'Warning', item: twin.name }]);
});
```

This rule is only an example, it is not in the program.

## Calculations

- `docs/analysis.md` gives each equation, its assumptions and its limits. Change it with the code.
- Say what kind of figure it is: a bound, an estimate, or not assessed. An estimate never looks like a bound.
- Compare with an independent way to work it out, as `test/reference/` does. A test that repeats the formula shows nothing.
- Units and counts: a scale such as 0.001 is not exact in binary. Use the slack that `src/core/encoding.ts` uses.

## Generated files

The same input gives the same bytes: no date of today, no order of a hash. What is not ready is left out and named, never half written. C and C++ headers are compiled in the tests.

## Speed

A project can have 10,000 signals, 300 LRUs and 1,000 commits. Build a `Map` once in place of `find` inside a loop. `test/largeProject.ts` makes such a project. All checks after an edit take about half a second there, so a check of yours has a few milliseconds.
