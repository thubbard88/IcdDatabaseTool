# What is open, what is unsaved, and what a save has become

Issue #389. The page and its host each hold a part of an open project, and talk by messages that can cross. This page says who owns what, what must always hold, and what happens to a message that comes late, twice or about another project. The messages are in `src/storage/messages.ts`.

## Who owns which state

| State | Owner | Module |
|---|---|---|
| Which project is open: none, starting, open | Host. One *session* is one opening of one project. Its number only grows | `extension/session.ts` |
| What is stored, as far as known: the revision, and the last versions by revision. The rights, trouble with storage, the page that was left | Host, for each session. The page has a copy of what it was told: `base`, `saved` and its *source* | `extension/openProject.ts`, told by `desk.ts` |
| Edits as the host knows them: the *draft* of the page, those waiting to be put back, and those that are asked about after closing | Host | `extension/heldEdits.ts`, held by `unsavedEdits.ts` |
| Kept edits on disk, for after a crash | Host. Always a copy of what it holds | `extension/keptEdits.ts`, asked about by `leftEdits.ts` |
| Edits of a project that was left, which came too late to be asked about | Host, on disk at once: `late` in `session.ts`, `leave` in `keptEdits.ts` | `extension/keptEdits.ts` |
| What is being stored: a save, a commit, a release, an act of the server | Host | `extension/saving.ts`; `storing.ts` is the only way to storage, `outcome.ts` says what became of it |
| The edits: working copy, steps of Undo, `version`, the save that waits for its answer, a conflict, a version that came in during a save | Page | `webview/model/workingCopy.ts` |
| Where the project came from, as last told | Page | `webview/model/source.ts` |
| What the page hands over of its edits, and which version the host could not use | Page | `webview/model/handOver.ts`, with `core/changeSet.ts` |
| Notices | Page | `webview/model/said.ts` |
| Questions to the server that wait for an answer | Page | `webview/model/questions.ts` |
| The page that is open, drafts of guided workflows | Page. The host keeps both as text, and does not read them | `webview/lib/router.tsx`, `webview/lib/guided` |

`heldEdits`, `openProject`, `outcome`, `workingCopy`, `source` and `said` hold only transitions: what is so and what happened go in, what is so next and what is to be done come out. They know no React, no editor, no file. `test/architecture.test.ts` holds them to it. `session.ts`, `saving.ts` and `store.tsx` keep the state and do what is to be done.

`session` says which opening a message is about. `version` counts the changes to the working copy. `base` is the stored revision that edits were made on.

## The course of a project on the host

| From | What happens | To |
|---|---|---|
| none | `ready` | starting. A draft of before waits to be put back. Nothing is read before every save has ended, and before the edits of a workbench that was closed are dealt with |
| starting | read | open: `project` (load), then `restore` and `project` (external) where edits are put back. The page shows nothing before `restore` (`restoring`) |
| starting | cannot be read | open with nothing shown. It is watched, and shown once it can be read |
| starting | another start, a move or closing | that one. What was being read is dropped |
| open | shown from a picture, then read | open: `checked`, or `project` (external). Nothing is saved before |
| open | another place is chosen | the same until the new one was read and the edits are dealt with, then open with a new session |
| open, with no place | saved to its first place | open: `savedAs`, in the same session |
| any | the page is closed | none. Then it is asked about the edits. What is opened meanwhile waits for the answer, and for the save that it asks for |

## The course of a save

The page sends one save at a time: `save` with `version`, `base` and what differs from the project stored as `base` (a *change set*, see below). Commit and release are a save with `act`. They are never an edit, so until they are stored only the edits are held. What is taken back while it is being saved is told to the host as an edit, as it is one once the save is done.

Edits can also be stored without the page: **Save** in the question before another project opens, or after closing. That waits for the save of the page, and a save of the page waits for it. Each `saved` has a number, `no`, and the page says with each draft and save which one it has `heard` last: a page that rests on the revision from before that save does so on purpose then, as when others went back to it. The page is told with `saved` and `alone`. What the page says before it has heard of that rests on the revision before, and the host puts it on the new one (`overDone`).

| Outcome | Message | Page | Host |
|---|---|---|---|
| Stored | `saved` | What was sent is `saved` now. Later edits stay on top of it | Gives up the draft up to that version, and puts a later one on the new revision |
| Stored on top of what others had stored | `saved` with `onTop`: what differs between what the page sent and what is stored, the notes, and who stored what | First what was sent is `saved`, under the name that the host gave it. Then the rest comes in as from outside. Without later edits there is nothing to undo. Later ones are put together with it, and Undo goes back to what is stored. Where they clash with it, it asks | Knows what was sent under that name (`sent-…`), as it is stored under no revision. A later draft rests on it |
| Others stored first, and a person has to look: both changed the same, the two do not fit together, or it is a commit, a release or a decision | `conflict` with what is stored, and `why` where there is nothing to choose. When the watch has told of another version meanwhile, it is read again, so that the later one comes last | Puts both together, or asks. It is not saved | Keeps the draft. The watch does not tell of the same version again |
| The files are gone | `conflict` without a project | Keeps the edits. Save stores them anew | Keeps the draft |
| Not stored | `saveFailed` | Keeps the edits, says why | Keeps the draft |
| Not known | `saveFailed`, for a commit or a release with `unsure` | Keeps the edits. Never says that it was stored, and of a commit or release not that it was not | Keeps the draft. If it was stored, the watch or the next save brings it, and it is found to hold the edits already, also a new record that got another ID there |

## What must always hold

1. Edits are given up only when storage has confirmed them, when a person chose so, or when the page took them back.
2. Nothing is called saved that storage has not confirmed.
3. A message about one session changes nothing in another. A save never goes to another place than the one its session belongs to.
4. A save is held against the revision its edits were made on, never against a newer one that nobody has put them together with. Edits are put together with it by `together` (`core/together.ts`) while storage is asked, and only where nobody has to be asked. Approvals and releases by others in a governed project touch no edit. A commit, a release and a decision hold for the very project that was seen, so nothing is put under them.
5. A commit or a release that is not confirmed is held nowhere, a crash included.
6. A project is left only after its edits were dealt with, and after the new one could be read.
7. What differs is only put on the version that it was made from. When it does not fit, nothing of it is used.

## What differs, in the place of the whole project

A `draft` and a `save` hold a change set ([change-sets.md](change-sets.md)) against the project stored as `base`, never against the draft before. So each one says all, and one that is lost or late takes nothing away from the next. The whole project goes in its place when nothing is stored yet, when a quarter of the records differ and more than a hundred, and when the page hears that the project was left, as it cannot be asked any more then.

The host looks at the version of the set, at `base`, at the sum of each record before, and at the sum of the whole project after. The rest follows from one rule: **a set that does not fit is a message that is still on its way.** Nothing is held, stored or called saved because of it. The host says `wanted`, and the page sends the same version again, whole, at once, also while a button is pressed. Until its `base` is another one it sends only whole projects then.

| Case | What happens |
|---|---|
| A `draft` does not fit | The draft before stays held. The host knows that edits are missing (`wanted` in the session), so it counts as unsaved |
| A `save`, a commit or a release does not fit | Nothing is stored. The page still waits for its answer, and sends that save again, not the edits made since. Those come as a draft |
| A draft does not fit, and the commit made on it does | The commit goes on. The edits are still missing, as a commit is held nowhere |
| `wanted` comes after the save was answered, or about another opening | Dropped |
| `wanted` for a draft after the whole of that or a later version was sent | Dropped |
| The files are gone | The page rests on a revision that the host has no project of. The first set is answered with `wanted` |
| The project was left, and a set of it does not fit | Nothing is asked. The page sends its edits whole when it hears that the project was left |
| The page is closed, or starts again, before the whole has come | These edits are lost. It is said, and the ones before are held and asked about. Of a commit or a release it is said that nothing was made |
| An Undo, a merge, a save during the edit | Nothing special: the next set is made against the `base` that there is then |

Who changed what is not in a set, and its sum does not count it: the host makes the marks.

## Messages that come late, twice, or about another project

| Message | Another session | Twice, or late |
|---|---|---|
| `draft` | A set is put on what was stored in that session. Without edits, or with none that were not asked about: dropped. Later ones join those that are still held, or are kept on disk, and it is said in one line that they are kept. It is asked about them when the project is opened again | The one with the higher version counts, and one that is behind is dropped. One that says "nothing unsaved" takes away only drafts up to its version |
| `save` | `saveFailed`, nothing is written. Its edits are kept as those of a `draft` are | The second is put on top of what the first stored, which holds it already. The page waits for no answer then and drops it |
| `wanted` to the page | Dropped | Counts only for the save that is waited for, or when no whole draft of that version was sent since |
| `wanted` to the host | Dropped | Answered with the last `saved` and the whole project, when that is about this version |
| `govern`, `question` | Answered with the reason | Carried out again. The server holds an act against the revision |
| `place` | Dropped | The later one counts |
| `project` (load) | Taken when its session is newer, dropped when it is older | There is one for each session |
| `project` (external) | Dropped | During a save it waits for the answer. One that the save itself went over is dropped (`over`) |
| `saved`, `saveFailed`, `conflict` | Dropped | Counts only for the version that is being saved. `saved` with `alone` counts when the page has no save under way and rests on the same revision |
| `governed`, `answer` | Dropped | Counts only for the number that is waited for |
| `access`, `storage`, `checked`, `restore`, `savedAs`, `signalDraft` | Dropped | The host sends each in order, and rights and trouble only when they change |

While a button is pressed the page holds back what the host says, in order (`press.ts`).

## What was decided twice, and what was not written down

Before issue #389 these were spread over `session.ts` and `store.tsx`.

| What | Before | Now |
|---|---|---|
| What a confirmed save does to the draft | Three ways: for the page, for a commit, for a save without a page. Only the commit reached edits that were being asked about | `saved`, `savedAlone` and `settledOn` in `heldEdits.ts`. A save counts after closing too |
| Two saves of one project at a time | Not thought of: the second was held against a revision that the first had just replaced, and was said to have failed | A save without the page waits for the one of the page, and the other way round, and saves what is left |
| When a project is left | The draft was dropped, then it was asked about kept edits. An edit made meanwhile was lost | The draft is dropped in the moment the other project is shown |
| Closing twice while a commit is stored | The second closing took the edits from the question of the first | It leaves them. Nothing is shown, and so nothing is edited, before the first is dealt with |
| The number of an opening | Given when the reading began, so a slow one that was shown last had a lower number, and the page dropped it | Given when it is shown |
| What the page was told of the rights and the kind of storage | In React state, and again in four variables | One `Source`; the rest is worked out from it |
| What a refusal means | Read out of the error in three places | `failureOf` |

Two things stay apart, as they mean different things. A start of the page is overtaken by whatever opens first. A choice of a place is overtaken by the next choice, and by closing.

## Known, and left as it is

- An edit is lost with a crash in the half second before it is on disk (`keptEdits.ts`), or when the page is closed before the message has left it.
- The host knows the last five openings that were left. An edit that comes later than that is dropped.
- When others change what is stored and put it back, both during one save, the page can show the state in between until the next change. Nothing is written on it: the next save finds out.
- Whoever chooses Discard, and whose page then puts a change by others under the same edits before it hears that the project was left, is asked about these edits once more. Nothing is lost by that.

- With a conflict open, Undo can take back what was in conflict. Then there is nothing left to choose, and the stored version comes in, under the edits that are left.

## How it is tested

`test/playedWorkbench.tsx` plays the page and its host together, by dice from a fixed seed: edits, Undo, saves, commits, other projects, closing, crashes, changes by others, refusals, answers that come late or never. `test/editsSurvive.test.tsx` plays sixty courses, and others with `ICD_COURSES=1-10000`. In most courses some sets are damaged on their way, in each part that is looked at, and drafts come once more later. Each time the host has to hold what the page had, or to ask. At the end of each, every edit is stored, on the page, among the kept edits, or given up by the person. Acts of the server of a governed project are not played there.

`test/playedTogether.tsx` plays two people at one place, each with a page and a host, and storage with a `change` of its own or without. In the end both pages, both hosts and the storage hold the same project, with every edit that nobody wrote over on purpose. `test/twoPlayed.test.tsx` plays forty courses of it, and `test/twoEdits.test.tsx` each kind of pair of edits, both ways round.

## Where change sets go (issue #388)

From page to host they are there: `handOver.ts`, `handedOver` in `openProject.ts`, and the messages. From host to page they go in `saved` when others had stored (`onTopOf` in `outcome.ts`, `putTogether` in `handOver.ts`), and in `project` (external) and `conflict` (`version` in `desk.ts`, `fromHost` in `handOver.ts`). One that does not fit is not used, a save goes on waiting, and the page says `wanted`. The host then sends the same again, with the whole project as it is stored by then. To storage the whole project still goes. Who owns what, and what must hold, stays. How it is to be done: [change-sets.md](change-sets.md).
