---
name: saving-and-concurrency
description: How ICD Workbench saves without losing data - the course of a save from page to host to storage, folder lock and journal, PostgreSQL transactions, conflicts, watch, unsaved edits, and how to test races. Read it before you touch src/storage, src/extension or the store, or when a save, conflict or lock misbehaves.
---

# Saving

Read `docs/design/session.md` (who owns which state, what must always hold) and `docs/design/change-sets.md` (what a save hands over) before you change anything here. This page is the short form.

## The course of a save

1. **Page:** edits are in the working copy (`src/webview/model/workingCopy.ts`). A save sends what differs from the version that it began from, a *change set*.
2. **Host:** `src/extension/session.ts` and `src/extension/saving.ts` make the project from it. `src/extension/storing.ts` is the only way to store a change.
3. **Storage** takes its lock, finds out what is stored now, and calls back. `src/core/together.ts` puts the edits on top. Storage knows no rule about merging, and the core knows no file.
4. Only what differs is written, all of it or nothing. Then the page is told `saved`.

Two people who change different things both get through. The same value, or a new name twice: the person is asked.

## Must always hold

- Nothing is called saved before storage has confirmed it.
- Edits are given up only when they are stored, when a person said so, or when the page took them back.
- A commit, a release and an approval hold for exactly what was on screen. Nothing is put under them.
- Not known whether it was stored is an answer of its own. Do not turn it into "failed" or "saved".
- What does not fit is not used, not even in part.

## A folder

| Part | How |
|---|---|
| Lock `.icd-lock` | made with "only if it is not there". A program renews it while it works. One that was left behind is taken away by one program only (`takeAway` in `src/storage/jsonRepository.ts`) |
| Journal `.icd-journal.json` | old and new text of each file, written before the first change. Whoever comes next finishes or takes back a save that was cut off |
| Each file | written beside, then renamed into place |
| Others | editors, Git and sync tools do not know the lock. Look at a file again before you replace it, and never write over a text that you have not seen |

File systems differ: Windows does not let an open file be replaced (`src/storage/patiently.ts` tries again). Clocks can stand still. A network drive can show old times. A computer can sleep in the middle of a save and wake up without its lock. Older versions of the program can be at work in the same folder.

## PostgreSQL

One transaction for each save. The row of the project is locked, then what others wrote since is read by `xmin`, then only the changed rows are written. SQL by hand goes past that lock, so the stamps are compared again at the end. Each question to the server costs a round trip with the lock held: do not add one without need.

## To work on it

1. **Write down the steps** of two or three programs beside each other before you write code. Which step can come in between? What if one is killed there?
2. **Test the order, not the luck.** Stop a program at a named step and let the other go on, as `test/twoLocks.test.ts` does. A test that only runs fast many times proves little.
3. Then add load: `test/severalWriters.test.ts` lets four programs save and kills some. Random courses are in `test/sessionRaces.test.ts` and `test/playedWorkbench.tsx`.
4. After each course: every confirmed save is there, whole, none is half there, and the folder opens without a warning.
5. Ask somebody who did not write it for a review. Tell them the rule that must hold, not your reasons why it does.
6. Wait for Windows, macOS and all PostgreSQL jobs before a merge.

A rare failure here is real until its steps are explained. Do not run it again and hope.

## Speed

Budgets are in `docs/design/change-sets.md`, figures in `docs/operations.md`. Measure with `npm run benchmark`. Limits in `scripts/benchmark.limits.json` are not raised to get a green run. While the lock is held, do nothing that can be done before or after.
