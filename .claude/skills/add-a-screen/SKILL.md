---
name: add-a-screen
description: Build or change anything a person sees in the ICD Workbench page - a screen, panel, form, table, dialog, guided workflow or text. Covers the store, existing components, read-only and keyboard rules, wording, and the house-rule tests that new screens often break.
---

# Change what a person sees

## Where

| What | Where |
|---|---|
| Screens and their order in the bar | `src/webview/lib/screens.ts`, names in `src/core/places.ts` |
| One file for each screen | `src/webview/screens/` |
| Panels, tables, forms | `src/webview/components/<subject>/` |
| Logic without React: what to list, what is wrong, what an edit does | `src/webview/lib/`, or `src/core` when the command line could need it |
| The store | `src/webview/model/store.tsx` |
| Colours, sizes, themes | `src/webview/theme.css` |

Start from a neighbour that does something similar. Basic parts are in `src/webview/components/ui.tsx` (`Page`, `PageHead`, `Panel`, `Chip`, `KeyValue`), guided steps in `src/webview/components/guided/`, long lists in `src/webview/components/Paged.tsx`, choosing by typing in `src/webview/components/TypeToChoose.tsx`.

## The store

```tsx
const { project, update } = useProject();
const ok = update((p) => setRate(p, signal.id, hz));   // one act, one Undo; false when it was refused
```

- `update` changes the working copy only. **Save** stores it. A commit and a release go through `settle` and are stored at once.
- Never call `update` while drawing, and never twice for one act.
- `src/webview/model/analysis.tsx` gives the results of the checks and says whether they belong to this version. After an edit they come a moment later. Do not run all checks in a component.
- The page has no files and no Node. What needs them is a message to the host (`src/storage/messages.ts`).

## Rules for every screen

- **Read only:** put controls that change the project in `<Editing>` (`src/webview/components/readOnly/Editing.tsx`), and those that approve or release in `<Releasing>`.
- **Not checked yet:** a button that exports, copies or commits goes in `<UntilChecked>`.
- **Nothing is chosen for the person** where it matters: show what will change, for which LRUs, then let them apply it. Many rows: preview first.
- **A refusal says why** and what to do. A disabled button has its reason in reach, not only as a colour.
- **What was typed is not lost** when an answer comes from the host, when the person goes back, or when Escape closes a menu.
- **Keyboard:** everything works without a mouse, the focus is seen, and it goes somewhere sensible after a dialog closes. Each field has a label.
- **Narrow window** (about 480 px): nothing is cut, tables scroll inside themselves.
- **Themes:** only the colours of `theme.css`. They are tested in light, dark and high contrast. Colour is never the only sign.
- **Few things on a screen.** One main action. Rare things behind a button. Count the clicks for the usual job.
- An address (`href`, `navigate` in `src/webview/lib/router.tsx`) opens the same record again. Findings and search go there.

## Texts

Simple English, short sentences, the words of the table in `CLAUDE.md`. Name the record: "FCC-A does not receive Airspeed", not "Invalid subscription". A signal in running text is `[Calibrated Airspeed]`.

## Tests that find what was forgotten

| Test | Wants |
|---|---|
| `test/oneWordOnly.test.ts` | no word that was given up, in any text. An exception needs its reason in the list |
| `test/untilChecked.test.ts` | `<UntilChecked>` in each file that exports, copies or commits |
| `test/files.test.tsx` | each import and export is on the page "Import and export" |
| `test/contrast.test.ts` | readable colours, and no colour written outside the theme. In a comment write "issue 410", as "#410" reads as a colour |
| `test/helpPages.test.ts` | each button and tab that `docs/help` names is in the program |

Update `docs/help/` when the way to do something changes. Look at the result yourself: `npm run dev` shows the page with the sample, in light and dark, wide and narrow.
