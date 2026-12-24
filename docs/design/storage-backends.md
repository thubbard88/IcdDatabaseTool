# A SQL backend: what is decided and what is not

Issue #57. JSON files are the only backend today. This page says what a second one takes, and sets out two decisions that are still open: how a SQL backend stores a project, and how its driver gets into the package.

**Recommendation in short:** store rows, keep the present interface, use a PostgreSQL server through a driver written in JavaScript, and leave JSON files as the default. Neither decision is needed before someone wants the database.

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

## Decision 1: whole project or rows

| | A. Whole project as one value | B. Rows, same interface | C. Rows, and an interface that passes changes |
|---|---|---|---|
| What it is | One table: project as JSON, revision | A table per collection. The backend compares what it is given with what it holds and writes only the rows that differ, in one transaction | `save(changes, base)`, with the `Change` records of `src/webview/lib/diff.ts` |
| Query with SQL (DB-02) | Only by digging in JSON | Yes | Yes |
| Several users (DB-01) | Yes | Yes | Yes |
| Edits by two people at once (DB-03) | The second save is refused. The workbench then combines edits that do not overlap and asks about the rest; the user saves again | The same | Can go straight through when they touch different records |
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

## Left for later: moving the model types

`src/storage/` imports the model from `src/model/`, but for now `src/model/types.ts` and `src/model/keys.ts` only point to `src/webview/model/types.ts` and to `keyOf` in `src/webview/lib/diff.ts`. Several open branches edit those two files, and moving the text would make each of them conflict. Once they are merged:

1. Move the content of `src/webview/model/types.ts` to `src/model/types.ts`, and leave `export type * from '../../model/types';` behind.
2. Move `keyOf` to `src/model/keys.ts`. In `diff.ts`, import it and export it again.

No other file has to change.
