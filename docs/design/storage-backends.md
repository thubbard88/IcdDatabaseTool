# A SQL backend: the design, and why

Issue #57. The project is kept in JSON files by default, or in a PostgreSQL database. This page compared the ways to do the second. The recommended one is built: rows, behind the interface that was there, on a PostgreSQL server, through a driver written in JavaScript. [docs/database.md](../database.md) is the guide for users.

## What was built, and where it differs from the plan

| Plan below | Built | Why |
|---|---|---|
| Columns for the known fields, and one more for values that are not known | `data` holds the whole record as JSON. The columns are worked out from it by the database (generated columns) | One truth instead of two. A new field is kept without a change to the tables, and gets a column when someone wants to query it |
| A column type for that JSON was not settled | `json`, not `jsonb` | `jsonb` changes the order of keys. A project copied to a database and back gives the same files, character for character |
| A look at the revision every few seconds | A look at which transaction wrote each row (`xmin`) and how many rows there are. The revision is worked out from the rows when that differs, and is not stored | A stored revision would miss a change made with SQL, and the next save would write over it |
| `committed` as one JSON value beside the row that describes it | One value in `project_parts`. The copy in a baseline is part of the baseline's row | It has no row that describes it |
| One format version, in a one-row table | That one, for the tables, and one for each project, which is the `formatVersion` of the files | Tables are upgraded once for everybody. Records are brought up to date project by project, as with files |
| `lastChanged` as one row for each entry | As planned, in `last_changed`. `busTypes` has a table too. `missingApprovals` is a value in `project_parts` | |
| Position column | Fractional numbers | Each commit goes to the front of `history`. With 1, 2, 3 it would rewrite every row |

Also decided: one database holds any number of projects, by name. The tables have no keys between them, because a project may hold a reference that leads nowhere, which Checks reports; this also leaves room for the new IDs in [stable-references.md](stable-references.md). The tables are made only when a user agrees to it, not by a first save.

Measured on 24 December 2026 with 1080 signals and five baselines, 8.9 MB of JSON in all, on a server on the same computer over TLS: first save 0.7 s, load 0.3 s, a save with one change 0.4 s, a look for changes 5 ms. Over a slow network, reading 8.9 MB is what will count.

Still open: history tables after the decision on commits (#53), a read-only mode in the workbench (DB-04), and saves that send only their changes (C below).

The rest of this page is the comparison as it was written before.

## What is in place

| Piece | Where |
|---|---|
| The interface: `load`, `save` against a base revision, optional `watch` | `src/storage/repository.ts` |
| Shape checks and migration on the way in, a check before every write | `checked` in `src/storage/checked.ts`, put around every backend by `openRepository` |
| Where a project is kept, and how that is shown | `src/storage/location.ts` |
| The rules of a repository, as tests | `test/repositoryContract.ts`, run on JSON files and on a repository in memory |

Whichever way the decisions go, a new backend needs:

1. A class that implements `ProjectRepository`.
2. A kind in `Location`, and a case in `backend` in `src/extension/extension.ts`. The compiler points at each place.
3. A setting to choose it, read in `currentLocation`. A password belongs in the editor's secret storage, not in the setting, and never in the label.
4. A `Storage` in `test/storages.ts`, so that the contract tests run on it.
5. A format version of its own, for example in a one-row table, checked on load and on save. `checked` cannot see it.
6. A way to hear of changes by others, for example a look at the revision every few seconds.
7. A way to copy a folder into the database and back.

## How a large folder is opened

Issue #357. A project of 10,000 signals has 81,112 files. On a Mac, opening one file takes 13 to 16 µs in the system, in which more than three or four threads only wait for each other. That is most of the time, and no way to call it is faster.

| Step | Where | What makes it sure |
|---|---|---|
| List the folders of the first level | `names` in `jsonRepository.ts` | |
| List the folders below and read all files, some hundred at a time | Threads: `Taking` in `manyFiles.ts`, asked by `wholeFolder.ts` | What a thread could not read is read again by the repository, which waits for it or says what is wrong |
| Parse, and see whether a text is laid out as the workbench does it | Threads, then once more as one text for each part | A text that is not is looked at one by one, as in a small project |
| The committed copy with the same text as the working file | Compared as bytes. Both are one object | Nobody changes what was read. An edit makes new objects |
| Look at every file and folder again, after the last one was read | Threads: `again` | Every file stood still from its reading to this look, so there was a moment at which all of them were as read. Otherwise all is read a second time, as in a small project |

A folder is read without its lock. So the files are looked at twice, and the journal is looked for before, between and after. What is the same both times, with no journal in between, is how the folder was at that moment.

A file or folder that changed less than two seconds before it was read is always read twice, as a clock of a file system can stand still. A folder is only asked for its time where that is known to tell of every file that comes or goes, which is on APFS. Elsewhere it is listed again.

**Not done: a copy of the texts outside the project**, by the time and number of each file. It would save the reading when a folder is opened again, but not the first time, and on a network folder such a time can be from before the last change.

## Decision 1: whole project or rows

| | A. Whole project as one value | B. Rows, same interface | C. Rows, and an interface that passes changes |
|---|---|---|---|
| What it is | One table: project as JSON, revision | A table per collection. The backend compares what it is given with what it holds and writes only the rows that differ, in one transaction | `save(changes, base)`, with the `Change` records of `src/core/diff.ts` |
| Query with SQL (DB-02) | Only by digging in JSON | Yes | Yes |
| Several users (DB-01) | Yes | Yes | Yes |
| Edits by two people at once (DB-03) | The second save goes on top of the first when they do not overlap, with no second Save. The workbench asks about the rest | The same | The same, and it can write only the records that differ |
| History | Inside the value | Tables of its own | Tables of its own, written a row at a time |
| Changes outside the backend | None | None | The interface, the session, the messages to the webview and the JSON backend |
| Work | Small | Medium: tables, mapping both ways, upgrades of the tables | Large |

A meets the wish for a small change but not DB-02, so it would be replaced later. C saves one extra press of Save when two people store at the same moment, and changes every layer for it.

**Recommended: B.** It gives a database that can be queried, and it fits behind today's interface. The issue suggests that rows need C; they do not, because the backend can work out the changes itself. C stays possible later and can use the same tables.

Points to settle when B is built:

- The revision has to be worked out from the content, not counted up: the contract asks that equal content has an equal revision.
- Every read still loads the whole project. That is fine for one aircraft's data; measure it before relying on it for much more.
- `committed` and the baselines are complete copies of the design. Keep each as one JSON value beside the row that describes it, as they are only read whole.
- The order of a list is part of the project, so each table needs a position column.
- Values the extension does not know must survive a save, so each table needs a column for them.
- Who last changed each record is part of the project, as `lastChanged`: an object by collection and key. The extension host fills it in before `save`, so a backend only keeps it, for example as one row for each entry. It must not make marks of its own.
- Read-only users (DB-04) are a matter of rights in the database. The workbench has no read-only mode yet.
- How commits are recorded is being changed separately. Design the history tables after that.

## Decision 2: which database, and how the driver is packaged

The package is made with `vsce package --no-dependencies`. That is no obstacle to every driver: esbuild copies JavaScript dependencies into `dist/extension.js`. It cannot copy compiled ones. Tried on 2026-12-23 with this project's esbuild options, then run with `node_modules` taken away:

| | PostgreSQL with `pg` | SQLite with `node:sqlite` | SQLite with `better-sqlite3` |
|---|---|---|---|
| Kind of driver | JavaScript | Part of Node, nothing to package | Compiled |
| Result of the trial | Bundled, 177 kB, and loads | Works in the Node inside the VS Code installed here (24.22) | Bundles without a complaint, then fails when it runs |
| Package | One, as now | One, as now | One per system and processor, built for the editor's own Electron version |
| Cost | Someone has to run a server and give out accounts | A higher minimum version of VS Code than the present 1.85. Node calls the module a release candidate. Not tried in Positron | Eight or so builds for each release, and again when Electron moves on |
| Several users | Yes | Not on a shared network drive, where SQLite's locking is not reliable | The same |
| Git | No diffs; history is what the workbench records | One binary file: no diffs, no merges | The same |

**Recommended: PostgreSQL with `pg`.** DB-01 asks for several users at once, which is the one thing files in Git do not give. SQLite would give queries but lose Git's diffs and merges without gaining users. If queries alone are wanted, a script that fills a SQLite file from the JSON files is a smaller step and leaves the files in charge.

Avoid compiled drivers. Whatever is chosen, test the finished `.vsix`: a missing driver shows only when it is first used.

## The model types, moved

`src/storage/` used to take the model from the folder of the webview. It now takes it from `src/core/model/`, and `src/model/`, which only pointed there, is gone (issue #387). What the stored form of a project means is in `src/core/stored/`: its names, its records, the checks on it and the conversion of older data. How that form becomes files or rows is here. [architecture.md](architecture.md) says which folder may import which, and what is left to move.
