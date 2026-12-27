# Page, selection and properties panel

How a screen lets the reader look at a record without losing their place, and how they get back. Signals, Messages, Devices, Routing and Topology are built this way.

## Three things to tell apart

| | What it is | Where it is kept |
|---|---|---|
| **Page** | A screen, or one record opened in full, such as `#/signals/ICD-SIG-0611` | The address: `screen` and `param` |
| **Selection** | The record of a list that is looked at beside it, `#/signals?signal=ICD-SIG-0611` | The address: `target` |
| **View** | Search, filter, grouping, sort, open groups | `useView`, outside the project |

None of them is part of the project, so none is saved, undone or marked as a change. Selecting never changes data.

## Selection

- The address is the only place that holds it. `selectedOn(route, project)` in `lib/selection.ts` reads it. A link, a click, Back and a reload select in the same way.
- It goes by permanent IDs, with the path to what is meant: `message`, `realization`, `frame` or `channel`, and `receiver`. To open the exact record from elsewhere, link to that address: `<Go to="signals" target={{ signal, message, realization, frame, receiver }}>`.
- `select(target)` changes the selection. It adds no step to go back over. `navigate()` and `Go` open a page and do add one.
- A screen that shows one record at a time, such as Buses or Software, calls `showRecord(param)` when another is chosen on it. That too adds no step.
- A link brings the selected row into view, and may clear a filter that hides it or say that it is hidden. A choice made on the page or in the panel, and Back, leave the scroll position, the filters and the focus alone. `useRows` does this. A screen with rows of its own asks `byLink()` and `cameBack()` in `lib/router.tsx`.
- Where a record can be reached in several ways and the address does not say which, nothing is chosen. The panel lists them and asks. `chosenPlace` in `core/signalPlaces.ts` does this for signals. Never take the first publisher, frame or receiver.
- What is gone is said to be gone, by its ID. No other record is shown in its place. `missingParts` in `core/targets.ts` finds what is missing.

## Back, Forward and the line that says where you are

`lib/router.tsx` keeps the history, because a VS Code webview has none. Each entry holds the address, the views of its screen, the scroll positions and the focus. `PlaceBar` shows Back, Forward and the path.

- Entries go by permanent IDs, also where an address uses a name. After a rename, Back opens the same device and not the one that has the name now.
- Another data folder empties the history, the views and the selection.
- What comes back, what a removed row leads to and the named views of a table are in [navigation.md](navigation.md).
- The open page is told to the extension, which keeps the last one of each project in the workspace storage of the editor (`lastPlace.ts`) and opens the project there. A record that is gone leads to its screen. An empty project begins on Philosophy. A guided workflow is not kept: its draft is offered on every page.
- Keep a view with `useView('<screen>', initial)`, or `'<screen>/<part>'` for more than one. The key has to start with the ID of the screen, or it is not brought back.
- Give each row `data-place`, made of permanent IDs, so that the focus finds it. Give a box that scrolls by itself `data-scroll="<name>"`.
- What is drawn late, such as findings, calls `drawnLate()` in `lib/returnSpot.ts` once it is there, so that the scroll position and focus can be put back.

## The panel

`Inspector` stands once, in the shell. It gives a component the `id` and `path` of the selection. The rest comes from `useProject()`.

- Say what is missing: `Facts` in `components/inspector/parts.tsx` writes "Not set" for a value that is undefined. An `optional` one is grey.
- Mark what is not entered for this record: `<Mark kind="inherited" from="…">` and `<Mark kind="computed">`.
- Use the editors the page of the record uses. Do not write a second one. An editor calls `useUnfinished(open)`. While it is open the panel keeps it, with what is typed, whatever is selected, and offers the way back to it.
- Work out nothing for each row or each selection that is about the whole project. Take it from `core/shared.ts`, or wrap it in `once`. Findings are shown by `Findings`. It asks `useAnalysis(true)`, which never holds the panel up: in a large project the checks run in a pause, and until then it says "Checking…".
- The width, and whether it is collapsed, are the reader's and hold for every screen. Below 900 pixels the panel is a drawer over the page, and on Routing already below 1300, so that the matrix keeps its width.

## What each screen selects

| Screen | Selects | Address |
|---|---|---|
| Signals | A signal | `#/signals?signal=…` |
| Messages | A signal of the open message, from its table or its frame | `#/messages/<message>?realization=…&frame=…&signal=…` |
| Devices | A device of the catalogue | `#/devices?device=…` |
| Routing | A message at a device | `#/routing?message=…&device=…` |
| Topology | A device, a bus, or a route of the list below the drawing | `#/topology?device=…`, `?bus=…`, `?message=…&receiver=…`. `subsystem=…` or `near=…` (an LRU) beside it draws only that part with its neighbours, and stays while something in it is chosen |

- A link may also name the message as the page, `#/routing/<message>?receiver=…`. It then says so when the device has no such role any more. A cell that was chosen, `device`, claims no role.
- On Messages the field inspector stays beside the frame: it is about bits and the panel about the signal. Spare and protocol bits have no signal, so the panel is empty for them.
- Roles are set in the matrix, under Edit. The panel applies a proposed connection only there. On Topology it shows it and leads to Routing.
- Guided workflows, such as `#/devices/add%3Alru`, are pages. The path says what they do, such as "Adding an LRU". Nothing is selected in them.

## Keyboard

| Where | Key | |
|---|---|---|
| List | Up, Down, Home, End | Select another row |
| | Enter | Into the panel |
| | Escape | Select nothing |
| Panel | Escape | Back to the row. Closes the drawer. Does nothing while an editor is open |
| Edge of the panel | Left, Right, Home, End | Width |
| | Enter | Collapse |

A list is one stop for Tab. Links in a row work as everywhere: a name opens the page.

## Adding it to a screen

1. In `lib/selection.ts`, say what the address of the screen selects (`SELECTS`), and add a kind if it is a new one. If the screen has a list and pages, add it to `LISTS`.
2. Add the component for the kind to `CONTENT` in `components/inspector/Inspector.tsx`.
3. Where not every row is drawn, give the panel its way back with `useOwnRow`, as Routing does.
4. Use `useRows` and `rowProps` from `components/inspector/rows.ts` for the list, and `useView` for its view. Memoize the rows, as choosing one draws the list again.
5. Test what `test/inspector.test.tsx` and `test/inspectorScreens.test.tsx` test: a record that is deleted, several ways to it, an unfinished edit, and Back.
