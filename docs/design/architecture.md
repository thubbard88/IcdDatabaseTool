# Which folder owns what

Issue #387. The rules for the model, the checks and the generated code are used by the page, the extension, the command line tool and storage alike. They are in one place that needs none of these.

## The folders of `src/`

| Folder | Owns | May import |
|---|---|---|
| `core` | The model types, protocols, analysis, checks, edits of a project, imports, reports and generation. The stored form of a project | Nothing outside itself |
| `storage` | Files, folders, locks, databases, and the interface that all of them keep. The messages between the page and its host | `core`, Node, the database driver |
| `cli` | The commands and their output | `core`, `storage`, Node |
| `checker` | `icd-checker`, the second check of governed projects ([issue 405](release-policy.md#4-the-second-check-405)). Nothing imports it, and nothing that saves is in it | `core`, `storage`, Node |
| `extension` | The host in VS Code: sessions, sidebar, files that are written | `core`, `storage`, Node, `vscode` |
| `webview` | The page: screens, the store, addresses, focus, drafts and guided workflows | `core`, React and the packages of the page, only types from `storage` |

`test/architecture.test.ts` reads every import, static, dynamic or of types only, and fails on one that goes past this table. The exceptions of today are named there, each with its reason. It also fails on a new circle of imports. The imports that close one today are in `test/importCycles.ts`. Both lists may only get shorter: an entry that is not needed any more fails the test too.

`npm run typecheck` checks the core a second time with `tsconfig.core.json`, without the DOM and without Node. What it may use beside the language, such as `TextEncoder`, is in `types/core/`. `test/coreAlone.test.ts` runs it in Node without a page.

## Why this way

**`src/core`, with the folders it had in `src/webview/lib`.** The word says that others stand on it. The names inside stayed, so an open branch finds its files and Git follows them.

**The stored form is in the core, reading and writing it is not.** `core/stored/` says what a stored project is: permanent IDs, records, checks, older forms. The core needs it itself, for example for a baseline and its checksum. Which file or table a part goes in, and how a save is made safe, is in `storage`. So the core never imports storage: it is given a project and gives one back.

**Orchestration is in neither.** Opening, saving, conflicts and commits in order are the work of whoever runs the program. That is `cli/project.ts`, `extension/session.ts` with the modules around it, and `webview/model/store.tsx` with `workingCopy.ts`. They share no code: the command line tool only reads, and the page may not import storage. So there is no folder for it. [session.md](session.md) says which of them owns which state (issue #389).

**A place is data.** A finding, an edit or a search result says where to go with a `Place` from `core/places.ts`: the part of the workbench, the record, and what to show of it. `webview/lib/router.tsx` makes an address of it, and `webview/lib/screens.ts` knows the menu. The words of a place are in stored findings, so they stay as they are.

**The checks are a list of rules** in `core/checks/`, by subject. [checks.md](checks.md) says how they are made.

## The order of the moves

1. The types, the empty project and the types of a governed project, to `core/model/`.
2. The protocols, to `core/protocols/`.
3. The analysis, the operations on a project and the generation, to `core/`.
4. The stored form, from `storage/` to `core/stored/`.
5. `src/model/` taken out. Nothing was left behind that only passes on an import.
6. The places, and five small types that the core shared with the page or with storage, split from their files.

## What stayed in the webview, and what can go next

Drafts and sessions of the guided workflows, view state, focus, the router and the panel belong to the page. A few modules without any of that stayed because they use a type or a function of a draft: `bulkRoles`, `deliveredEdit`, `dbc/import`, `library/affected`, `sheets/labelSheet` and parts of `descriptions/`. They can follow once the draft is split from the work it does. Neither storage nor the command line tool needs them.

`signalCatalogue`, `delayView`, `topology` and `connectorFace` are in the core although they prepare what a screen shows, because other modules of the core use them.
