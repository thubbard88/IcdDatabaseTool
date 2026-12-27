# What is open, what is unsaved, and what a save has become

Issue #389. The page and its host each hold a part of an open project, and talk by messages that can cross. This page says who owns what, what must always hold, and what happens to a message that comes late, twice or about another project. The messages are in `src/storage/messages.ts`.

## Who owns which state

| State | Owner | Notes |
|---|---|---|
| Which project is open: none, starting, open | Host | One *session* is one opening of one project. Its number only grows |
| What is stored, as far as known: the revision, and the last versions by revision | Host, for each session | The page has a copy: `base` and `saved` |
| The edits: working copy, steps of Undo, `version` | Page | The host has a copy, the *draft*, so that it can ask before edits are lost |
| Edits without a page: waiting to be put back, or being asked about after closing | Host | Once they are back on the page, the page owns them |
| Kept edits on disk, for after a crash | Host, `keptEdits.ts` | Always a copy of what the host holds |
| The save under way, and what it holds | Page | The host answers each save once |
| A conflict, and a version that came in during a save | Page | |
| The rights, how a governed project stands, trouble with storage | Host, for each session | The page shows what it was told last |
| Notices, the page that is open, drafts of guided workflows | Page | The host keeps the last two as text, and does not read them |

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
