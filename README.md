# ICD Workbench

An extension for VS Code and Positron to define, check and review interface control data: which signals a system needs, which messages carry them, over which buses and frames, how late they arrive, and which software variable each LRU keeps them in.

![The frame layout of a message: which bits each signal has, and how one of them is encoded](docs/screenshots/studio-frame.png)

## What it does

The workbench describes one system in layers, and each answers a different question. It opens on a **Philosophy** page that explains them with one signal of your own project.

| Layer | States | Screens |
|---|---|---|
| **Logical Layer** | What must be true | Signals, Messages, Routing |
| **Physical Layer** | What is true | Devices, Buses, Discretes, Analog I/O, Connectors, Topology |
| **Requirements** | What the software team thinks is needed. This is not the Logical Layer: it can be wrong while the Logical Layer is right | Software, Requirements |
| **Code** | What the software team thinks a requirement is, in a formal language | Code |

Where two layers disagree, there is something to fix. **Checks** and **Timing** compare the Logical and the Physical Layer. Today the Requirements screen drafts its text from those two layers, and the Code screen generates headers from the Physical Layer. Neither shows what the software team understood, except for the requirement IDs entered in Software.

### From an empty project to a release

1. **Signals.** Press **New signal**. Five steps take you from what the value means, through the message that carries it and the LRUs that send and receive it, to its place in a frame on a bus. Messages, devices and buses that are missing are created on the way.
2. **Buses, Devices, Discretes, Analog I/O, Connectors.** Complete the hardware: bus settings, ports, single wires, signals carried as a voltage or a current, and pins. **Topology** draws the result.
3. **Messages** and **Routing.** See each message bit by bit on every bus it is on. **Auto-assign from requirements** proposes a layout from the range, resolution, rate and latency of its signals. Routing shows who publishes and subscribes, and whether a bus joins them.
4. **Software.** For each LRU, enter the variable and software requirement for every signal it handles, or import them as CSV.
5. **Checks** and **Timing.** Work through what does not add up. Try another rate in Timing before you apply it. Fix each problem, or accept a warning with a written reason.
6. **Changes.** Review every value that differs from the last commit, and commit it with a message.
7. **Baselines.** Release a frozen copy that every team works from. Errors and uncommitted changes block a release. So do missing approvals, if you choose that there for the project.
8. **Requirements** and **Code.** Export requirement text, and C or C++ headers.

To look around first, open an empty folder and press **Load the example project**.

![Checks: open problems, what each was compared with, and where to fix it](docs/screenshots/studio-review.png)

![Timing: the delay of one signal against its limit, with a candidate rate to try](docs/screenshots/studio-timing.png)

## Install it

There is no published version yet. Build the package with Node 22 or later:

```sh
npm install
npm run package
```

This writes `icd-workbench-<version>.vsix`. Run **Extensions: Install from VSIX...** and pick that file.

Then click the **ICD Workbench** icon in the activity bar on the left. Its side bar lists the screens and the project's messages, devices, buses and signals, and selecting one opens it. The button in the status bar opens the workbench too.

### Commands and settings

| Command | What it does |
|---|---|
| **ICD Workbench: Open** | Opens the workbench, or brings it forward |
| **ICD Workbench: Choose Data Folder** | Picks the folder that holds the data, and opens it |
| **ICD Workbench: Refresh** | Reads the data folder again |

All three are also buttons at the top of the side bar.

| Setting | What it is |
|---|---|
| `icdWorkbench.dataFolder` | The data folder: an absolute path (`~` is your home folder), or a path relative to the workspace folder. The default is `icd` |
| `icdWorkbench.userName` | Your name, recorded with every change you save. When it is empty, Git's `user.name` is used, and without that the workbench asks once. It is kept in your own settings. An email address is not accepted |

`Ctrl/Cmd+S` saves and `Ctrl/Cmd+Z` undoes the last edit.

### Tested with

| Editor | Tested |
|---|---|
| VS Code 1.85.0, the oldest supported | Smoke test on macOS, 23 December 2026 |
| VS Code 1.151.1 | Smoke test on macOS, 23 December 2026 |
| Positron | Not tested yet |

CI is set up to run the same test on Linux, on 1.85.0 and on the current VS Code.

### Limits

- One data folder per window. In a workspace with several folders, a relative path counts from the first.
- There is no shared database yet. People share data through a common folder or through Git.
- An approval recorded in the workbench is a note in a shared file, not a signature. A missing one does not block a release unless the project is set to do so, and the release says which were missing.
- Names are recorded as given, not proven. See [Who changed what](#who-changed-what).

## Save, Commit and Git

These are three separate steps.

| Step | Where | What it does |
|---|---|---|
| **Save** | The bar under the header | Writes your edits to the files. Until then they are only on screen: **Undo** steps back one edit, and **Cancel** drops them all |
| **Commit** | The Changes screen | Records what changed, who changed it and why, as a revision such as r119 **inside the data files**. Baselines are made from committed changes only. It is an edit like any other, so save it |
| `git commit` | Git, outside the workbench | Records a version of the files themselves, for sharing and backup |

A good order: save while you work, commit when a change is complete, save again, then `git commit` and push. The workbench never runs Git.

### Who changed what

Every update has a name and a time. A save marks each record it changes with your name, and a commit, a release and an accepted warning hold the name of who made them. An approval names who approved, and is marked with who recorded it. **Changes** shows who last saved each pending change, and finds the same for any item by name or ID. Nothing is saved without a name.

This is a **recorded name, not proof of identity**: anyone can type any name, and anyone who can edit the files can change one. Where you need proof, use what guards the files, such as signed Git commits and the access rights of the repository. No email address is stored.

What has no name reads "Not recorded": data from before names were kept, and records that a script or a text editor changed. The workbench does not guess.

## Where the data lives

The ICD data is separate from the extension. It is a folder of JSON files that you choose, and best kept in a Git repository of its own. **[docs/data-format.md](docs/data-format.md)** describes every file and field, for scripts and other tools.

- A folder without data files opens as an empty project. A folder that holds only some of the files, or damaged ones, is reported and left alone.
- Files changed on disk, by a script or a checkout, are loaded again. With unsaved edits open, changes that do not overlap are combined, and you choose between the rest side by side.
- A save is all or nothing. One that was interrupted is finished the next time the folder is opened.
- A folder written by a newer version of the extension than yours is not opened, and never written to. Values your version does not know are kept.

The workbench keeps working files in the data folder while it saves, all with names that start with `.icd-`. Put this in the `.gitignore` of the data repository:

```gitignore
.icd-*
```

If a `.icd-journal-unused-<time>.txt` stays behind, a save was interrupted and the files changed before it could be finished. It holds what that save would have written. [The data format](docs/data-format.md#other-files-in-the-folder) lists the others.

### More than one person

- **Same folder.** If someone else saved first, their work and yours are combined, and you are asked only about values you both changed. All commits are kept: theirs keep their labels, yours go on top and take the next free one (your r120 becomes r121).
- **Git branches.** Edits to different records normally merge. When both branches hold a commit, Git stops at `changes.json`. Keep both commit records in `history`, each one whole, and keep both sides' changes in `committed`. Two commits may then have the same label; the workbench shows part of their ID to tell them apart. Do not take only one side: the other side's commit record would be lost. The workbench will not open unmerged files, and reports a history that no longer explains the committed design on loading and in Checks. [docs/design/commit-storage.md](docs/design/commit-storage.md) describes a stored form that Git could merge by itself.

Git may also stop at `people.json`, which holds who last changed each record. There is nothing to choose there: keep both sides, or put this in the `.gitattributes` of the data repository and Git does so by itself. The workbench reads the file either way.

```gitattributes
people.json merge=union
```

## Develop it

Press F5 in VS Code ("Run ICD Workbench extension") to open a window with the extension loaded. To work on the UI alone in a browser, with the sample project held in memory, run `npm run dev`.

| Command | What it does |
|---|---|
| `npm run typecheck` | Checks types, and the extension host once more against Node 18, which VS Code 1.85 runs |
| `npm test` | Unit and screen tests. The tests that compile the generated headers need `cc` and `c++`; without them they are skipped here, and fail in CI |
| `npm run package` | Builds the `.vsix`, and fails if it holds a file that is not meant to ship |
| `npm run notices` | Writes the licence notices of the code and fonts in the package. Build first |
| `npm run smoke` | Installs that `.vsix` in a downloaded VS Code with a throwaway profile, and works with it. Opens a window. `npm run smoke -- minimum` uses the oldest supported version. On Linux without a display, put `xvfb-run -a` in front |
| `npm run sample-data -- <folder>` | Writes the example project to a folder |

CI runs all but the last, the smoke test on both versions.

| Path | What it holds |
|---|---|
| `src/extension/` | Extension host: opens the webview, loads and saves the project |
| `src/storage/` | Storage interface, checks shared by every backend, JSON file format, host/webview messages |
| `src/model/` | Where storage imports the data model from; points to `src/webview/model/` for now |
| `src/webview/model/` | Data model types, sample project, the store screens read and write |
| `src/webview/lib/` | Pure logic: routing, bus load, timing, checks, layouts, connectors, code generation |
| `src/webview/screens/` | One component per screen |
| `src/webview/components/`, `theme.css` | Shared components and design tokens |
| `test/` | Vitest tests |
| `scripts/` | Sample data, package check, smoke test |
| `docs/` | The data format, design notes and screenshots |

After a change to the dependencies that ship, run `npm run build` and `npm run notices`, which writes `THIRD-PARTY-NOTICES.md` from their licence files. `npm run package` fails when it is out of date.

When you add a stored field, add it to `docs/data-format.md` as well: a test compares the two.

Storage sits behind `ProjectRepository` in `src/storage/repository.ts` (`load`, `save` against a base revision, optional `watch`). JSON files are the only backend so far; there is no SQL backend yet. To add one: write a class that implements the interface, add its kind to `src/storage/location.ts`, a case to `backend` in `src/extension/extension.ts` and a setting to choose it, and package its driver. The checks on what is read and written are put around every backend, and `test/repositoryContract.ts` tests the rules it has to keep.

The proposed SQL design, not yet decided, stores rows that can be queried and keeps this interface: the backend works out which rows a save changes. [docs/design/storage-backends.md](docs/design/storage-backends.md) compares it with storing the project as one value, covers the choice of driver, and lists what is still to do.

Requirements are in [ICD_REQUIREMENTS_DRAFT.md](ICD_REQUIREMENTS_DRAFT.md) (original notes: [ICD_GENERATION_TOOL.md](ICD_GENERATION_TOOL.md)). Changes by version are in [CHANGELOG.md](CHANGELOG.md).

## Licence

[MIT](LICENSE): free to use, change and share, for commercial and personal use. The code and fonts from others that the package holds are under their own licences, in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
