---
name: change-stored-data
description: Add, move or change a field or record that ICD Workbench stores, in the JSON folder and in PostgreSQL. Covers format versions, refusal by older versions, checksums, baselines, Git merges, packages and the tests that must exist. Use it for every change of what is written to disk or database.
---

# Change what is stored

People keep these files for years, in Git, with releases that others build on. A mistake here cannot be taken back.

## Decide first

1. **Is it needed?** What can be worked out is not stored.
2. **Where does it belong?** Part of the design (then it is in commits, checksums, baselines, and a change ends approvals), or beside it (like `dispositions` and `signalBindings`)?
3. **What would an older version do with it?**

| An older version would | Then |
|---|---|
| keep it and lose nothing by not knowing it | an optional field. No new format |
| misread the project, or release something wrong | it has to refuse. The way is in `src/storage/newerForms.ts` and `src/storage/layout.ts` |

Read those two files and `docs/data-format.md` as they are now: they hold the present number and the way to add to it. Software endpoints, bindings and symbol lists have a format number of their own, in `src/storage/integrationFiles.ts`. Look in `git log` for the last thing that was added in the same way, and do it alike.

## Rules

- A project without the new thing is written **exactly as before**, byte for byte, and keeps its format.
- The first save that needs a newer format tells the person, who can say no.
- A newer or unknown form is refused **before** a lock is taken or anything is written, with a sentence that says what to do.
- Leave out an optional field that has no value. No `null`. Numbers are numbers.
- References are permanent IDs. A new list needs a key in `keyOf` (`src/core/diff.ts`), or a difference and a merge treat it as one value.
- Commits and baselines are never rewritten. Old ones are turned into the present form when they are read (`src/core/stored/`).
- What this version does not know is kept as it is (`unknown` in `src/storage/repository.ts`).

## Places to look at

Not each applies to each change, but go through them all.

- [ ] `src/core/model/types.ts`, and `src/core/instances/types.ts` for descriptions
- [ ] `src/core/stored/validate.ts`: shape, and a message that names file, record and field
- [ ] `src/core/stored/names.ts` and `src/core/stored/records.ts`: IDs and names, both ways
- [ ] `src/core/diff.ts`, `src/core/changes.ts`, `src/core/changeWords.ts`: Changes shows it in words
- [ ] `src/core/changeSet.ts`: an edit of it reaches the host and is put on top of others' edits
- [ ] rename, delete, replace, upgrade of an LRU
- [ ] `src/storage/layout.ts` and the folder files; the parts and rows of PostgreSQL (`src/storage/postgresRows.ts`)
- [ ] library packages (`src/core/library`) and spreadsheets (`src/core/sheets`): carried, or named as left out
- [ ] a governed server: does it take the field (`src/storage/protection`)?
- [ ] `docs/data-format.md`, `docs/database.md`, the table of formats in `docs/install.md`
- [ ] the samples, only if they should show it

## Tests

1. A project without it: the same bytes in folder and database.
2. With it: save, open again, commit, release, go back to an old commit. Folder and database give the same.
3. The released version before refuses it and changes nothing (`test/releasedVersions.test.ts` runs old versions).
4. A damaged value: a clear message, and nothing is overwritten.
5. Two branches that both change it, merged by Git, and two people who save at once.
6. A save that is cut off in the middle.
7. An old folder (`test/fixtures`) gives the same answers as before.

For a list of records run `test/repositoryContract.ts` through its tests (`test/contract.test.ts`, `test/postgresContract.test.ts`): each backend keeps the same rules.
