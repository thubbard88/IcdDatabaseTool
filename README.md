# ICD Workbench

A VS Code / Positron extension for defining and checking interface control data: signals, logical messages, buses, analog links, routing, timing, connectors and per-device software mapping.

Requirements are in [ICD_REQUIREMENTS_DRAFT.md](ICD_REQUIREMENTS_DRAFT.md) (original notes: [ICD_GENERATION_TOOL.md](ICD_GENERATION_TOOL.md)).

## Install it

```sh
npm install
npm run package
```

This writes `icd-workbench-0.0.15.vsix`. In VS Code or Positron, run **Extensions: Install from VSIX...** and pick that file, then click the **ICD Workbench** icon in the activity bar on the left. Its side bar lists the screens and the project's messages, devices, buses and signals; selecting one opens it. The status bar button and **ICD Workbench: Open** in the Command Palette open the workbench too.

## Develop it

Press F5 in VS Code ("Run ICD Workbench extension") to launch a window with the extension loaded. To work on the UI alone in a browser, with the sample project held in memory: `npm run dev`.

```sh
npm run typecheck
npm test
```

## Layout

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

## Where the data lives

The ICD data is separate from this extension and does not belong in this repository. It lives in a folder you choose, typically its own Git repository:

- Setting `icdWorkbench.dataFolder`: an absolute path (`~` is your home folder), or a path relative to the open workspace folder. The default is `icd` in the workspace.
- Command **ICD Workbench: Choose Data Folder** sets it with a folder picker.

The data is stored as JSON files, one per collection (`signals.json`, `messages.json`, `buses.json`, ...), so Git tracks history and diffs. Edits on every screen go into a working copy and are written only when you press **Save** in the bar under the header; **Undo** steps back one edit and **Cancel** returns to what was last saved. A folder without data files opens as an empty project; **Load the example project**, offered while the project is empty, fills it with a sample to look around in. A folder that holds only some of the files, or damaged ones, is reported and left alone. Files changed on disk, by a script or a checkout, are reloaded; with unsaved edits open, changes that do not overlap are combined and the rest are shown side by side to choose from.

### More than one person

- **Same folder.** If someone else saved first, their work and yours are combined, and you are asked only about values you both changed. All commits are kept: theirs keep their labels, yours go on top and take the next free one (your r120 becomes r121).
- **Git branches.** Edits to different records normally merge. When both branches hold a commit, Git stops at `changes.json`. Keep both commit records in `history`, each one whole, and keep both sides' changes in `committed`. Two commits may then have the same label; the workbench shows part of their ID to tell them apart. Do not take only one side: the other side's commit record would be lost. The workbench will not open unmerged files, and reports a history that no longer explains the committed design on loading and in Checks. [docs/design/commit-storage.md](docs/design/commit-storage.md) describes a stored form that Git could merge by itself.

There is no shared database yet.

A save is all or nothing. It goes through a journal (`.icd-journal.json`) and a lock (`.icd-lock`) in the data folder, both removed when it finishes; one that was interrupted is completed the next time the folder is opened. Files that cannot be read are reported with the file and field, and are never overwritten.

Version 0.0.15 moved bit layouts and frame IDs onto each frame and works out pending changes from the data. It opens older folders and writes the new form on the first save, after which older versions of the extension cannot read them.

The stored form carries a version number. A folder written by a newer form than this version knows is not opened and never written to; the message names both versions. Values this version does not know are kept when it saves, and a file whose content did not change is not rewritten. [docs/data-format.md](docs/data-format.md) has the details.

Analog links (Analog I/O screen) are a new protocol in `buses.json` and add `channels` to `realizations.json`. A folder without them is saved exactly as before. Once a folder holds one, older versions of the extension report the protocol as unknown and do not open it.

To get a folder of example data to try: `npm run sample-data -- <folder>`.

Storage sits behind `ProjectRepository` in `src/storage/repository.ts` (`load`, `save` against a base revision, optional `watch`). JSON files are the only backend so far; there is no SQL backend yet. To add one: write a class that implements the interface, add its kind to `src/storage/location.ts`, a case to `backend` in `src/extension/extension.ts` and a setting to choose it, and package its driver. The checks on what is read and written are put around every backend, and `test/repositoryContract.ts` tests the rules it has to keep.

The proposed SQL design, not yet decided, stores rows that can be queried and keeps this interface: the backend works out which rows a save changes. [docs/design/storage-backends.md](docs/design/storage-backends.md) compares it with storing the project as one value, covers the choice of driver, and lists what is still to do.
