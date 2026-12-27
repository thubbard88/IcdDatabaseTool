# Editing many rows

What each engineering table can do with many rows at once, what is left out on purpose, and the one way it works (#411).

| Table | Select rows | One column in many rows | Paste a block | Preview and scope | Undo |
| --- | --- | --- | --- | --- | --- |
| Signal catalogue | New | New: **Edit several...** | New, matched by signal ID or name | Shared preview | One step |
| Signals of a message | Ticks, as before | Rate, delay and limit, as before | New, the same form | Shared preview, in place of its own | One step |
| Signal bindings | A cell and what is below it | **Fill many...**, as before, with its own list | Several columns now, not one | Written at once when it is one column of valid names for empty cells. Else the shared preview: a name is replaced or refused, a row between is hidden, or there are several columns | One step |
| Description: words, frames, requirements | Shift, as before | Fill down, as before | New, from a cell to the right and down; new rows by **Paste rows**, as before | The table is a draft with **Apply**. **Edit requirements** now says old values, shared revisions and signals that a filter hides | One step |
| Routing | Cells, as before | One role for many cells, as before | None | Its own list, as before. The line on hidden cells is shared | One step |
| Message list | None | None | None | | |

All of it works by keyboard: Shift with an arrow key takes rows, Ctrl or Cmd with Space one more, Ctrl or Cmd with A all that are listed, and Escape goes back.

## What is not built, and why

- **Pasting roles into Routing.** A role has consequences for paths, needs and names that are chosen cell by cell. A supplier's matrix comes in by the workbook import, which asks for them.
- **Bulk edit of messages.** Names have to differ, rates and IDs belong to the frames of a description, and the subsystem is all that is left.
- **Names, types and units of many signals.** A name is unique. Another type or unit gives every figure and layout another meaning, so it is changed on the page of the signal. A unit can be pasted where a signal has none.

## How it works

`src/webview/lib/bulk/plan.ts` has the plan: for each row the old and new value of each cell, why a cell is not valid, or why the row is read-only. `signals.ts` and `names.ts` make it, and `components/bulk/BulkPreview.tsx` shows it. Core makes the change: `changeSignals` in `src/core/editSignals.ts` edits in place or replaces, by the rules of the page of a signal, all in one go. The table of requirements uses it too.

- Nothing is written before **Apply**, and that is off while a row is not valid. **Leave these rows out** is a choice, never a default. A read-only row stops nothing.
- Units and figures are read by `figure` and `oneUnit`, as in **Paste rows**: mW is not MW, 60,000 is not read, and nothing is converted. An empty cell leaves the value.
- Rows that a filter hides are counted and left out, until the person includes them. A paste into Signal bindings fills only listed rows.
- A shared working revision is named with its LRUs, the receivers that will not accept the change, and on demand every message and bus. So **Apply** is the one confirmation: the form makes its edit with `take`, past the question of the shared gate. That question has no other choice for a signal that is replaced (`alsoExpected`).
- A row of a released message is left as it is, unless the person chooses in the preview to change the revision in work or to make a new one (`into` of `changeSignals`). The other rows change in the same step. Only that revision has the new signal, and the old one stays in use elsewhere. **Edit requirements** does not offer this.
- Only what was shown is written. If the project changes while the preview is open, the preview is worked out again and says so.
- A value is shown as it is stored, with its unit. A line with more or fewer cells is refused where only blanks part them.
- Afterwards the keyboard is back on the row, or on the cell pasted into, and the selection stays. A replaced signal stays selected as the new one.
