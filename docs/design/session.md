# What is open, what is unsaved, and what a save has become

Issue #389. The page and its host each hold a part of an open project, and talk by messages that can cross. This page says who owns what, what must always hold, and what happens to a message that comes late, twice or about another project. The messages are in `src/storage/messages.ts`.

## Who owns which state

| State | Owner | Module |
|---|---|---|
| Which project is open: none, starting, open | Host. One *session* is one opening of one project. Its number only grows | `extension/session.ts` |
| What is stored, as far as known: the revision, and the last versions by revision. The rights, trouble with storage, the page that was left | Host, for each session. The page has a copy of what it was told: `base`, `saved` and its *source* | `extension/openProject.ts`, told by `desk.ts` |
| Edits as the host knows them: the *draft* of the page, those waiting to be put back, and those that are asked about after closing | Host | `extension/heldEdits.ts`, held by `unsavedEdits.ts` |
| Kept edits on disk, for after a crash | Host. Always a copy of what it holds | `extension/keptEdits.ts`, asked about by `leftEdits.ts` |
| What is being stored: a save, a commit, a release, an act of the server | Host | `extension/saving.ts`; `storing.ts` is the only way to storage, `outcome.ts` says what became of it |
| The edits: working copy, steps of Undo, `version`, the save that waits for its answer, a conflict, a version that came in during a save | Page | `webview/model/workingCopy.ts` |
| Where the project came from, as last told | Page | `webview/model/source.ts` |
| Notices | Page | `webview/model/said.ts` |
| Questions to the server that wait for an answer | Page | `webview/model/questions.ts` |
| The page that is open, drafts of guided workflows | Page. The host keeps both as text, and does not read them | `webview/lib/router.tsx`, `webview/lib/guided` |

`heldEdits`, `openProject`, `outcome`, `workingCopy`, `source` and `said` hold only transitions: what is so and what happened go in, what is so next and what is to be done come out. They know no React, no editor, no file. `test/architecture.test.ts` holds them to it. `session.ts`, `saving.ts` and `store.tsx` keep the state and do what is to be done.

`session` says which opening a message is about. `version` counts the changes to the working copy. `base` is the stored revision that edits were made on.

## The course of a project on the host

| From | What happens | To |
|---|---|---|
| none | `ready` | starting. A draft of before waits to be put back |
| starting | read | open: `project` (load), then `restore` and `project` (external) where edits are put back |
| starting | cannot be read | open with nothing shown. It is watched, and shown once it can be read |
| starting | another start, a move or closing | that one. What was being read is dropped |
| open | shown from a picture, then read | open: `checked`, or `project` (external). Nothing is saved before |
| open | another place is chosen | the same until the new one was read and the edits are dealt with, then open with a new session |
| open, with no place | saved to its first place | open: `savedAs`, in the same session |
| any | the page is closed | none. Then it is asked about the edits |

## The course of a save

The page sends one save at a time: `save` with `version`, `base` and the whole project. Commit and release are a save with `act`. They are never an edit, so until they are stored only the edits are held.

| Outcome | Message | Page | Host |
|---|---|---|---|
| Stored | `saved` | What was sent is `saved` now. Later edits stay on top of it | Gives up the draft up to that version, and puts a later one on the new revision |
| Others stored first | `conflict` with what is stored | Puts both together, or asks. It is not saved | Keeps the draft. The watch does not tell of the same version again |
| The files are gone | `conflict` without a project | Keeps the edits. Save stores them anew | Keeps the draft |
| Not stored | `saveFailed` | Keeps the edits, says why | Keeps the draft |
| Not known | `saveFailed`, for a commit or a release with `unsure` | Keeps the edits. Never says that it was stored, and of a commit or release not that it was not | Keeps the draft. If it was stored, the watch or the next save brings it, and it is found to hold the edits already |

## What must always hold

1. Edits are given up only when storage has confirmed them, when a person chose so, or when the page took them back.
2. Nothing is called saved that storage has not confirmed.
3. A message about one session changes nothing in another. A save never goes to another place than the one its session belongs to.
4. A save is held against the revision its edits were made on, never against a newer one that nobody has put them together with. The one exception are approvals and releases by others in a governed project, which touch no edit.
5. A commit or a release that is not confirmed is held nowhere, a crash included.
6. A project is left only after its edits were dealt with, and after the new one could be read.

## Messages that come late, twice, or about another project

| Message | Another session | Twice, or late |
|---|---|---|
| `draft` | Dropped | The later one counts. One that says "nothing unsaved" takes away only drafts up to its version |
| `save` | `saveFailed`, nothing is written | The second is held against what the first stored: `conflict`. The page waits for no answer then and drops it |
| `govern`, `question` | Answered with the reason | Carried out again. The server holds an act against the revision |
| `place` | Dropped | The later one counts |
| `project` (load) | Taken when its session is newer, dropped when it is older | There is one for each session |
| `project` (external) | Dropped | During a save it waits for the answer. One that the save itself went over is dropped (`over`) |
| `saved`, `saveFailed`, `conflict` | Dropped | Counts only for the version that is being saved |
| `governed`, `answer` | Dropped | Counts only for the number that is waited for |
| `access`, `storage`, `checked`, `restore`, `savedAs`, `signalDraft` | Dropped | The host sends each in order, and rights and trouble only when they change |

While a button is pressed the page holds back what the host says, in order (`press.ts`).

## What was decided twice, and what was not written down

Before issue #389 these were spread over `session.ts` and `store.tsx`.

| What | Before | Now |
|---|---|---|
| What a confirmed save does to the draft | Three ways: for the page, for a commit, for a save without a page. Only the commit reached edits that were being asked about | `saved`, `savedAlone` and `settledOn` in `heldEdits.ts`. A save counts after closing too |
| Two saves of one project at a time | Not thought of: the second was held against a revision that the first had just replaced, and was said to have failed | A save without the page waits for the one of the page, and saves what is left |
| When a project is left | The draft was dropped, then it was asked about kept edits. An edit made meanwhile was lost | The draft is dropped in the moment the other project is shown |
| Closing twice while a commit is stored | The second closing took the edits from the question of the first | It leaves them |
| What the page was told of the rights and the kind of storage | In React state, and again in four variables | One `Source`; the rest is worked out from it |
| What a refusal means | Read out of the error in three places | `failureOf` |

Two things stay apart, as they mean different things. A start of the page is overtaken by whatever opens first. A choice of a place is overtaken by the next choice, and by closing.

## Known, and left as it is

- An edit that the page sends in the moment another project is shown there comes too late, and is dropped. The edits before it were asked about.
- When storage changes twice while the server refuses an act, the page can be told of the older version last. The next change, save or act puts that right, and nothing is written on it.
- After **Save** in the question before another project opens, when one stays after all, the page still shows those edits as unsaved. The next save finds that they are stored.

## Where change sets go (issue #388)

A save hands over the whole project today. To hand over what changed, these places change and no others: `startSave` and `confirmed` in `workingCopy.ts`, the messages `save` and `saved`, and `Storing` in `storing.ts` with the interface of storage. Who owns what, and what must hold, stays.
