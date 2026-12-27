# A save hands over what changed

Issue #388. A design. Which packages are built is in [Building it](#building-it). Before, a save handed over the whole project, and was refused when anything else had been stored since. In a large project one save took 1.7 s, and four people who saved at once waited up to 8 s, although they edited different things.

Decided by the owner: two people who edit different things both get their save through, without a second Save. The same thing asks, as today. Two people who each make something new with one name, or give one name to two things, are asked too (2026-12-27). That also holds for two new LRUs or buses with one name that are not equal. The budgets are in [Budgets](#budgets).

This page adds to [session.md](session.md) (who owns which state), [storage-backends.md](storage-backends.md) and [commit-storage.md](commit-storage.md). What they say stays, where this page does not say otherwise.

**In one paragraph.** The page sends only what differs from the version that it started from. The host makes the edited project from it. Storage takes its lock, finds out what is stored *now*, and lets the core put the edits on top of that. It writes only the records that differ, and lets go. Storage knows no rule about merging, and the core knows no file and no table.

## The change set

`src/core/changeSet.ts`. Plain JSON.

```ts
interface ChangeSet {
  v: 1;
  base: string;                       // revision that it starts from
  records: RecordChange[];
  order?: Record<string, Delta>;      // lists whose order or members differ: the delta of the list of IDs. 'signals' or 'committed/signals'
  whole: number;                      // checksum of the project after it, without the marks
}
type RecordChange =
  | { at: At; was: number; d: Delta }  // changed: checksum of the record before, and what differs in it
  | { at: At; v: unknown }             // new
  | { at: At; was: number; gone: true };
type At = [collection: string, id: string] | ['committed', collection: string, id: string] | [key: string] | ['committed', key: string];
```

| Question | Answer |
|---|---|
| What is a record? | What `keyOf` in `core/diff.ts` gives a permanent ID, at the top of the project or in `committed`: a signal, message, definition with its revisions, LRU, subscription, a commit, a release. All else at the top is one value, by its key (`commitDraft`, `requirementIds`) |
| How deep? | Down to the field, with the `Delta` of `core/delta.ts`. It gives the second version back exactly, also the order in lists inside a record. The set says *what the edit is*. What two edits mean together is only decided by the merge, on whole projects |
| Order of records | `order` has pieces of the list before, and new IDs between them. It is left out when no record was added, removed or moved |
| What it relies on | It is not written in the set. It follows from it: `needs(set, project)` gives the IDs that the new values refer to, and the names and IDs that they take. A sender can forget such a list. The receiver cannot |
| A list with a record without an ID, or two with one ID | One value, with its `Delta` |
| Marks of who changed what | Not in the set, nor in `whole`. The host makes them (`prepareSave`), as today. A page cannot say who it is |
| Unknown fields in storage | The page never gets them, so the set does not have them. Storage puts the change on the *stored* record, so they stay, and the order of keys too (`ontoStored`) |
| Another version of the set | Host and page come from one package, so `v` differs only after an update with an open page. Then `whole` is asked for, see below. A set is never written to disk or to a database |

**Checksums.** `was` and `whole` find a mistake in our own program. They keep nobody out. A sum of 53 bits over the canonical text of a record is enough. Each record object keeps its sum in a `WeakMap`, and so does each list: `whole` is the sum over the sums of the lists, each in its order, so a list that nobody touched is not gone through. The order of keys does not count, as a set does not keep it. After an edit that takes 12 ms in the large project. With SHA-256 it takes 35 ms.

*Choice:* operations ("rename this LRU") were the other way. They are smaller to read, but every editor would need one, and each would need its own rule for merging. There are many editors and one merge.

## What happens at a save

### One function of storage

```ts
/** Makes what shall be stored from what is stored, while nobody else can write. */
change?(work: (stored: Stored<P>, seen: boolean) => P, options: ChangeOptions): Promise<Changed<P>>;
interface ChangeOptions { base: string; known: P; progress?: Progress }
interface Changed<P> { stored: Stored<P>; over: boolean }   // over: others had stored since base
```

- `known` is the project of `base`, as this host has it. `seen` is true when that is still what is stored.
- `work` is given by the host. It runs in the core, may be called again, and changes nothing outside. When it throws, nothing is written, and the error comes out as it is.
- Storage finds what to write by comparing `stored.project` with what `work` gives: records that are the same object first, the others by value. So `work` has to keep the objects that it does not touch.
- A project with a record that cannot be read back is refused, as in `save`. Only the records to be written are checked.
- `byWhole(repository)` gives `change` for storage without its own: `load`, `work`, `save`, and once more after a `ConflictError`, up to five times. It is the first form of every backend, and the measure for the later ones.

### A folder

| Step | What happens |
|---|---|
| 1. Lock | As today, `.icd-lock`. A save by changes waits up to 10 s, not 2 s. After 2 s it says who is saving |
| 2. Journal | An interrupted save is finished or taken back first, as today |
| 3. Look | **Every** file is asked how it stands (place on the disk, size, times), as today. What differs from the last look is read, and what changed less than 2 s ago too. Folders are listed, or only asked for their time where the disk is known to tell the truth |
| 4. Stored now | The files that differ are parsed, and their records take the place of the old ones. All other objects stay the same. Where that is not possible (another form, a file that is not known, an error), all is read as at opening |
| 5. `work` | Puts the edits on top |
| 6. Compare | Each file to be written is read once more, and must have the text that step 4 used. If not: back to step 3 |
| 7. Write | Journal, files, journal away, as today. Only files with a record that differs |
| 8. Let go | Then the revision is worked out: the hash of all texts, as today. It takes 37 ms, and nobody waits for it |

**A change by Git, by hand or by an older program is noticed**, because every save looks at all files under the lock, as today. An older program holds the same lock and writes the same files. There is no number, list of changes or stamp in the folder. So there is nothing that can conflict in Git, and nothing that an older program would have to keep up to date.

*Choice:* the look takes 235 ms, most of the time of a save. A hidden log of changes would save it, but only for programs that write the log. Git and older versions do not, so the look would be needed all the same. A program that writes without the lock can still come between steps 6 and 7. That gap is there today, and becomes shorter.

**Commits, releases and released revisions** that are stored may not change. `fixedProblem` checks that for the files to be written, against the texts of step 4.

**Folders and speed/open.** That branch reads folders in threads, with a question `again()`: is all still as it was read? Step 3 is the same question with the answer "no, these". It should be asked of the same parts, and its rule for which disks tell the truth (`tellsOf`) should be used, not a second one. That branch was not finished when this was written, so package 4 starts after it is merged.

### PostgreSQL

| Step | What happens |
|---|---|
| 1. Lock | `begin`, then the row in `projects` with `for update`, as today. The form is checked |
| 2. Look | The stamp of each table: number of rows, sum of `xmin`, and a second sum that goes by its squares. All as known: nothing is read |
| 3. Stored now | Of a table with another stamp: record, copy, position and `xmin` of all rows, then `data` only of rows that are new or have another `xmin` |
| 4. `work` | Puts the edits on top |
| 5. Write | Only rows that differ, each with `where xmin = ` the one that was read. A row that somebody changed by SQL is not found: roll back, and once more from step 1 |
| 6. Compare | The stamps again, without the rows of this transaction. Another one: roll back, and once more |
| 7. | `commit`. The new stamps are kept |

An older program takes the same row lock and writes whole rows. It gets another `xmin` for them, so step 2 sees it.

*Choice:* `read committed` for ordinary projects, not `repeatable read`. Today, a save that waited for the lock then fails with 40001, because its view is older than the save before it, and starts again. With `read committed` it goes on with what is there now. The lock, `xmin` and step 6 give what the stricter level gave. This has to be shown on a real server, see [Not measured](#not-measured).

**Governed projects.** The rights, the functions and the triggers on the server stay the judge. Only the writing of the working copy changes, to rows that differ. A commit, an approval, a release and a decision go through the functions as today. The transaction stays `repeatable read` with its retries, as the protection was tested with that. When the server refuses a row, nothing is written, and the answer of the server is shown.

### On the host

`Storing.store` stays the only way to storage. In this order:

1. Rights, name, marks for the changed records, and the question about references that this edit itself breaks. A person may take long to answer, so all questions come **before** the lock.
2. `change`, with `together` of the core as `work`.
3. Answer to the page.

The checks before a save then look only at what was touched: rights only for the folders that will be written, `lostReferences` only when a record goes away or a reference changes. A random test holds them against the check of everything.

### Commit, release and approval

They are tied to the exact project that was seen. `work` refuses them when `seen` is false: *Nothing was committed, because the project changed.* As today, only an approval that came in between is no reason (`onTopOfApproval`). A look by stamps or by files is exact for this, as it covers all of the project and not only the touched records.

## On top of somebody else's save

The rules stay in one place: `mergeProjects` in `core/commits.ts`, with `removedTogether.ts`, `newSignalIds.ts` and `newIds.ts`. A new function beside it only sorts its answer:

```ts
/** core/together.ts. `asks` when a person has to look before it is stored. */
together(base, mine, theirs): { project: Project; notes: string[] } | { asks: Conflict[]; why: string[] }
```

It runs **in the host, under the lock**. The page runs the same merge only after a refusal, to show the questions.

| Mine and theirs | Outcome | Today's merge |
|---|---|---|
| Different records | Goes through | No question |
| Different fields of one record | Goes through, **with a note** that names the record | No question, no note |
| The same field, another value | **Asks** | Asks |
| The same field, the same value | Goes through | No question |
| Rename, and an edit of the same record | Goes through, with a note | No question. Others refer to the ID |
| Two names for one record | **Asks** | Asks |
| Removed, and edited by the other | **Asks**, about the whole record and what belongs to it | Asks |
| Both removed it | Goes through | No question |
| Two new records with one ID | Goes through, with a note. The one stored later gets another ID | A note for signals, none for LRUs and buses |
| Two new or renamed records with one name | **Asks** (decided 2026-12-27): whoever saves second knows best whether it is the same thing, and generated code cannot have both. A message counts also as one LRU sends it, "ADC-L.AirData" | No question. For signals and renamed LRUs an error in Checks |
| New LRU or bus with one name on both sides | **Asks** when they are not equal (decided 2026-12-27). Equal ones are one LRU | Taken for the same LRU, without a word |
| Each edit is good, together they are not: a reference that leads nowhere, "do not fit yet" | **Asks** | A note, and an error in Checks |
| Another order of one list | Goes through, theirs counts | The same |
| Edit, and a commit by the other | Goes through | No question |
| Two drafts of a commit message | **Asks** | Asks |

| One removed a revision, or released it, and the other released it with other content | **Asks** | A note |
| One released a revision that the other edited | Goes through, with a note. The edits are in a new revision | A note |
| A value, or a list of names, that has no place any more after what the other did | **Asks** | A note |

The third column was tried with the code of today, in both directions.

A fault that `mine` or `theirs` has by itself never holds up a save, whatever its words are after a new name or another ID. Only what the two saves cause together does. For that, `mergeNoted` in `core/commits.ts` gives each note a kind and says which part of it the two caused. `mergeProjects` gives the same words as before.

"Asks" means: nothing is stored, and the page gets a `conflict` as today. Where there is something to choose, it shows Mine and Stored. Where there is not (one name twice, a reference that leads nowhere), it puts the two versions together as today, says what does not fit, and keeps the result as unsaved edits. The next Save starts from there, and stores it.

**The short way.** The full merge takes 0.4 s in the large project, with the lock held. Most saves do not need it. `together` puts the changed records of `mine` into `theirs` at once, when all of this is true:

- `mine` adds, removes and moves no record, and changes no ID, name, label or reference. An allow list of fields says which ones are plain, and a field that is not on it is not plain.
- Each record that `mine` changes is in `theirs` as it was in `base`.
- `theirs` did not remove anything that `needs` gives for `mine`.

It is no second rule, as it must give what `mergeProjects` gives. In a trial with 2,000 random pairs (somebody else changed something in 1,573 and committed in 824) it could be used 1,932 times, and gave the same project each time, with no question and no note. This test becomes part of the suite. It also has to see that the short way is taken at all.

**What the page shows.** Not each edit of the others, only what matters now:

- One notice: *Saved. Ben stored changes meanwhile: 2 signals, 1 LRU. They are in your project now.* With a link to what changed.
- With a note, one line for each: *You and Ben both edited signal Air_Speed. Your description and the latency by Ben are both stored.*
- Undo goes back to the stored version and not before, as after any change from outside.

## Between page and host

| Message | Today | Then |
|---|---|---|
| `draft` (at each edit), `save` | Whole project | `set`: the change set against `base` |
| `saved` | Revision, sometimes the project | Revision, and `onTop` when others had stored: the change set from *what was sent* to *what is stored*, with the notes |
| `project` (external), `conflict` | Whole project | A change set against a revision that the page has. The whole project when it has none |
| `wanted` (new, both ways) | | "I cannot use your set for `version`. Send the whole project" |

- A set is always against `base`, **never against the draft before**. A lost or late message then does no harm.
- It travels as text (`toText`), and not as an object. An edit can hold a number that JSON does not know, and only a save refuses that. As an object it would arrive as nothing, the sum would be another one, and each edit after it would go whole.
- The receiver checks `v`, that it has `base`, each `was`, and `whole`. If one does not fit, it uses nothing of the set and sends `wanted`, with `of`: a draft or a save, as both can have the same `version`. For a `save` nothing is stored. The page answers with the whole project of the same `version`, by itself. Until `base` is another one it sends only whole projects then, so that a fault costs one more message and not one for each edit. The user sees nothing of it, and it goes to the log. What it means for each case of a session is in [session.md](session.md).
- The whole project is also sent for the first save, for an import, and when the set would have more than a quarter of the records and more than a hundred: in a small project a quarter is soon reached, and the set is small all the same.
- The host keeps the project of `base` and the last eight versions, as today. They share their records, so eight versions need little more than one. What is read again gets the objects of before too, wherever it says the same (`storage/sameObjects.ts`).

**Edits made while a save is under way.** The page takes `saved` in two steps that both exist. First `confirmed`: what was sent is stored. Then, with `onTop`, `arrived`: somebody else stored something. So the edits made meanwhile are merged by the same code as today. Until then, new drafts still rest on the version that was sent. The host keeps that version under a key of its own, so that they can be put back after a crash.

## The full save stays

`save(project, base)` is not removed. It is used for the first save into an empty place, for a move, for a project in an older form (conversion), for imports, and when the set does not fit. `byWhole` uses it for storage without `change`. The storage contract runs both ways, and both have to leave the same bytes in a folder and the same rows in a database.

## Budgets

Measured on one computer (macOS, with other work running on it), in a trial with a real folder of 81,112 files. Each writer was a program with page and host. Each save changed one word in a signal of its own. **No edit was lost, and there was no second Save.** GitHub's computers were not used. They need about twice the time.

| 95 % of the saves | Budget here | Trial | Budget GitHub | Expected there |
|---|---|---|---|---|
| Large, one save, page to page | 1.0 s | **0.58 s** | 2.0 s | 1.2 s, 1.7 s with the checks named below |
| Large, four writers, folder | 3 s | **1.5 s** (2.96 s when all take the full merge) | 6 s | 3 s (6 s) |
| Large, four writers, PostgreSQL | none | **not measured** | 4 s | see below |
| Large, an edit told to the host | 0.15 s | **0.06 s** median, 0.16 s the first time | 0.3 s | 0.12 s |
| Large, memory of one host | 1.0 GB | **0.61 GB**, 0.86 GB with speed/open; 0.90 GB with the page in the same program | 1.0 GB | the same |
| Small, one save | 0.25 s | **0.10 s** | 0.5 s | 0.2 s |
| Small, four writers | 0.5 s | **0.27 s** (0.41 s with the full merge) | 1.0 s | 0.6 s |

Where the time of one save of the large project goes, in ms (median): page makes the set 13, host makes the project 17, marks and rules 25, look at all files 235, read, put together and make texts 9, journal and files 34, revision 37, answer 91, page takes it 20.

What this needs beside the change sets:

- **The answer without comparing whole projects.** The 91 ms are a comparison of two projects that share no objects. With shared records it is nearly nothing.
- **The checksums of all records are made once, in a quiet moment after opening** (0.2 s). Else the first edit pays for them.
- **The checks before a save look only at what was touched.** Today the rights of 20,000 folders (131 ms) and the references (123 ms) are asked at each save. They were not in the trial. With them, one save takes about 0.83 s, and stays in the budget only just.

**What is not sure:**

- **Four writers who all need the full merge** use up the whole budget: 2.96 of 3 s here, and about 6 of 6 s on GitHub. It happens when each of them adds, renames or removes something at the same moment. For edits of plain values the budget holds with room.
- **Memory with speed/open** is 0.86 GB in the trial, and the parts of the host beside storage come on top. 1.0 GB can just be held. Whoever merges the second of the two branches measures it again.
- **Disks where the time of a folder cannot be trusted** have to list the folders at each save. That is about 0.1 s more for each save.

### Not measured

- **Four writers on PostgreSQL.** There was no server. In the embedded one, which has one connection, the statements of one save by rows take 48 ms (95 %: 68 ms), of it 36 ms for the stamps. Today all rows are read. If that is alike on a server, the lock is held for about 0.1 to 0.2 s and 4 s can be held. When all four need the full merge, it is about 0.6 s for each save here, and more than 1 s on GitHub. **Then 4 s cannot be held there** without a faster merge. All this is an estimate and no proof. CI has a server, so package 5 proves it.
- The transfer of a message in VS Code, and drawing the page. The sets had less than 1.3 KB.

## Building it

Each package leaves a program that works, and can be merged alone. Tests come first.

| | Package | Files | Tests to write first | Agent |
|---|---|---|---|---|
| 1 | **Measure what people wait for.** See below | `scripts/benchmark.ts`, `benchmark.limits.json`, `ci.yml` | That a lost edit and a second Save make the benchmark fail | Sonnet |
| 2 | **Page and host send change sets.** The host makes the whole project and saves as today. **Built** | `core/changeSet.ts`, `core/contentSum.ts`, `handOver.ts`, `storage/messages.ts`, `tellHost.ts`, `store.tsx`, `session.ts`, `saving.ts` | Random projects: set and base give the project back exactly, order too. Each wrong set is noticed. `wanted` for draft and save | Opus |
| 3 | **No second Save.** `together`, `change` with `byWhole` for all storage, `saved` with `onTop`, the notices. **Built** | `core/together.ts`, `core/commits.ts` (kinds of notes), `repository.ts`, `storing.ts`, `heldEdits.ts`, `workingCopy.ts` | One test for each row of the table, both ways. The short way against `mergeProjects`. Two pages with one folder | Opus |
| 4 | **The folder writes only what changed. Built** | `jsonRepository.ts`, `jsonFiles.ts`, `manyFiles.ts` | The contract for `change`. A change by hand, by Git and by a whole save at each step. A break after each file | Opus |
| 5 | **PostgreSQL writes only what changed** | `postgresRepository.ts`, `postgresGoverned.ts` | The contract. Two and four connections on the real server. SQL by hand between the steps. All governed tests as they are. **Built** | Opus |
| 6 | **Checks before a save look at what was touched** | `prepareSave.ts`, `storing.ts`, `storable.ts`, `checkWritable` in `jsonRepository.ts`. **Built** | Against the check of everything, on random edits | Sonnet |
| 7 | **From host to page by change sets**: `project` and `conflict`. **Built** | `desk.ts`, `openProject.ts`, `source.ts`, `store.tsx` | The page has the base, has it no more, has another one | Sonnet |

**Order.** 1 at any time, best first. 2, then 3, as both change `saving.ts` and `store.tsx`. After 3, side by side: 4, 5 and 7. 6 after 4, as both change `jsonRepository.ts`. 4 waits for speed/open. After 3 the owner's decision is in the program, although it is not fast yet. Each of 4, 5 and 6 lowers its limits in the benchmark.

### What was built otherwise in package 3

- **`onTop` and not `more`**, as `saved` has several fields that can be there. It holds who stored what as well, for the notice.
- **`conflict` has `why`**: what does not fit where there is nothing to choose.
- **`byWhole` holds no lock between its two steps.** It saves, and when that is refused it does the work on what came back and saves again, five times at most. It is as safe as a save, and packages 4 and 5 make it one step.
- **A save waits for the folder up to 10 s**, as the design says, and opening up to 2 s as before. That the bar says after 2 s who is saving is not built.
- **A decision that is saved with edits**, such as an accepted warning, takes the way of a commit: when others stored meanwhile, it asks for a look.
- **Names in software get their path on the host too** where one person gave a signal a second path and the other a name for it. Otherwise the page would do it after the save, and ask for another one.
- **Two new names that are the same, and a reference that leads nowhere**, are stored by the next Save, as the design says. Checks then shows them.

- **Edits that were stored without their author hearing of it** are found again, also where they got another ID, part number or label on the way (`newSignalIds.ts`, `newParts.ts`, `beside.ts`). Otherwise a program that ends between storing and answering would store a new signal twice. A new signal that was renamed since, or a new part that was edited since, is not known again, as nothing in it says whose it is. It stands there twice, and a note names the other one.
- **What the watch brings in before Save** makes no difference: the page keeps what a save would have asked (`unasked` in `workingCopy.ts`, from `shownTogether`), and holds the next Save or commit back once with the same question. What was mended since is not asked about (`stillAsked`). The host keeps the questions with the unsaved edits, so they are also asked when those are saved without the page, or put back after a crash.
- **One variable for two values that an LRU receives, and one channel of a recorder in two signal bindings,** count as one name for two things. The pages of the bindings show the same as `written-twice` and `channel-twice`.
- **A signal that was committed while somebody else changed its values** goes through, with a note, as its ID says two things then.
- **A save on a folder looks once more whether it still has the lock**, before it writes and before it takes anything back.

### What was built otherwise in package 4

- **It writes a file only in a settled folder.** A folder is settled for a project when a whole save of that project would leave every file as it is. What a whole save makes of a file depends on the text that the project gives for it, the text that is stored, and what is not known in it. So in a settled folder a file whose own text is the same stays the same, and only the others are worked out (`changedFiles.ts`). There is no second rule for what a file holds: the places of `layout.ts` write and read themselves, and are told what was there before.
- **Whether it is settled is asked once, before the lock**, at the first save after opening (0.5 s in the large project). After an edit by hand or a merge in Git it may not be. Then that one save is worked out as a whole.
- **What a few changed files say is held against the whole:** a project read from them counts only when a save of it would leave these very files. When somebody committed or released, more than 2,000 files differ, or a file has a fault, all is read.
- **Each file is looked at twice more**, just before the journal and just before it is replaced. When somebody without the lock was there, the save is taken back, their file stays, and it starts again, five times at most.
- **On Windows a file is looked at again at each try to replace or remove it**, as the program that had it open may have stored something in it before it let go.
- **A file that turns out to be another one is read the next time, whatever the disk says of its times.** Some network drives and sync tools put back a file with the size and the times that it had. Of a file that is not to be written this is only noticed at the next opening.
- **A save that is being taken back is taken back to the end**, also by the next opening after a stop. A file that somebody else changed meanwhile stays as it is.
- **A lock that was left behind is taken away by one program only.** Before, each program that judged it to be left behind moved the lock aside, looked at it, and put it back when it was another one. On a slow machine that could be the new lock of a faster program. Until it was back, a third one could take the folder, and two saved at once. Now whoever takes it away first makes a file that only one can make, and looks again. An older version that works in the same folder still does it the old way.
- **After more than a second the lock is looked at again** before each file, as a computer that slept may have lost it.
- **A folder with the time that it had is not listed again** only on APFS, the disk of a Mac. On Linux, on Windows and on a network drive all folders are listed as before. How the folders stand is known from the opening.
- **Commits, releases and decisions still take `save`**, which works out all files, and goes through the same steps under the lock. So does the watch, which reads all.
- **The picture of a folder is written in pieces.** As one text it left 75 MB behind with each save.
- **The rights of all folders** are still asked at each save, now in threads. That is package 6. With four programs at once it is most of the time of the first save, as macOS answers questions about files one after another: each takes four times as long then.

What it relies on: a lock file that only one can create (`wx`), a file that takes the place of another in one step, and the time of the lock by the clock of its own disk. Network drives have the first two when they are mounted as they come. On Windows a file that another program has open cannot be replaced, and it is tried again for two seconds. Between the last look at a file and its new text there is a moment in which nobody without the lock can be kept out.

### What was built otherwise in package 5

`src/storage/postgresHeld.ts` holds the rows that this host knows, finds out what others wrote since, and writes the rows that differ. `change` in `postgresRepository.ts` has the steps.

- **The stamp has a second sum.** With the plain sum of `xmin`, one row can go down by one and another one up by one: when a transaction that began first ends last. Such a change would have been missed.
- **Step 6 needs no list of the rows of this transaction.** Each write gives back the `xmin` of its rows, so the host works out what the stamps have to be, and compares all of them.
- **Rows are read in one statement**, so that they are of one moment. `data` is sent for rows by transactions that are not known.
- **`seen` goes by the content.** Where SQL wrote the same again, the rows are other ones and the project is still what was seen.
- **An error of `work` counts only when it was asked about something that was stored.** With SQL by hand between steps 2 and 3 it may not have been. Then it starts over.
- **It starts over up to 25 times**, and then it is a conflict. In a governed project that is each time somebody else got the lock first, at the first statement.
- **A row that says the same in other words**, such as JSON with spaces from SQL by hand, is not written. A full save writes it. In a governed project this would make somebody an author who changed nothing.
- **The numbers of transactions are of one server and one past.** After a restore, or on a copy that took over, another transaction can have the number of one that is known, and a save would write over its rows unseen. So the time when the server was started is among the stamps. With another one, all is read again.
- **What is known is never wrong, only old**: it is what was stored at one moment. So a save whose confirmation was lost, a full save and an act of a governed project need not touch it.
- **Opening reads all, and the watch only what is new.**
- **A commit, a release and an approval still go through `save`**, which reads all, as they are tied to what was seen.

Measured on the embedded engine, large project, storage alone: one edit 0.22 s in place of 0.48 s, and one on top of what somebody else stored 0.31 s in place of 0.98 s. The lock is held for 0.26 s of that. About 0.1 s of it are the checks of the whole project, which package 6 makes smaller. Four writers at once, on GitHub with a real server: median 1.6 s and 95 % within 4.7 s, in place of 10.2 s and 15.3 s. **That is not yet the budget of 4 s.** With one edit on top of another, on the embedded engine, the lock is held for 0.26 s, and only 0.07 s of that are SQL. The rest is the program: reading the project's shape, the merge, the marks, the checks before a save and the revision. The fourth of four waits for all of it four times. So the benchmark fails from 8 s on, which shows a fall back to whole saves, and package 6 has to bring it to 4 s.

### What was built otherwise in package 7

- **The host goes by what it sent last**, not by what the page reports: a set of `project` starts from the version of the last message to the page, one of `conflict` from the version that the save was made on. The page looks for the base among the version it saved, the one in conflict and the one that waits for a save to end. Where it has none, it asks.
- **`wanted` from the page has no `of`.** With a `version` it is about `saved` or `conflict`, without one about `project`. What comes again is the whole of what is stored by then, not of what was refused, so that a later version that the page could not use either is not lost.
- **What comes again can be the version that the page has already**, as a save was confirmed before it, or as somebody went back to that version. Then nothing is taken in, but a conflict with the version in between ends, and so does the check of the folder. Trouble with the storage is told once more after it.
- **A save that went straight onto its base while the host knew another version** names that one in `over`: somebody had gone back from it, and it can still be on its way to the page.
- **VS Code keeps the order and doubles nothing.** Messages of the two directions cross, and those to a page that has gone are lost. The random test also loses, doubles and delays sets of `project`. The page may then be behind until the next version comes, and never holds a wrong one after that.
- **The marks go whole** beside the set, as in `saved`, since no set holds them.
- **The page says in `ready` that it takes sets.** One of an older build gets whole projects, as it would take a set for a place with nothing stored.
- **What a server of a governed project made (`governed`) still goes whole.**

Measured with 10,000 signals on one computer: the message for what somebody else stored went from 19 MB to 450 bytes, the time until the page shows it from 2.2 to 1.7 s (the rest is reading the folder), what the page needs of that from 0.35 to 0.11 s. The memory of the host did not change.

### What was built otherwise in package 6

- **Rights.** Before a save, a folder project is asked only about its own folder (`access('save')`). The save then asks about the folders that the files to be written are in, and those above them, before it writes anything, with the same words. So a folder that takes no new file and that the save does not write in no longer refuses it. The watch still asks about all, and shows the project as read only. A project that is read only is asked about all folders before each save, so that it does not count as writable again too soon.
- **Shape and numbers.** A record, and a list, that was found good is not looked at again (`isSound` in `storable.ts`), at a save and at a read. This rests on records never being changed in place, as their checksums do. What is new is looked at: what is read at opening or after a change by hand, by Git or by an older version, and what an edit made. A new version of the program is a new process, which knows of none. Where anything is not good, everything is looked at again to say what and where.
- **References** are still looked for in the whole design. Only what that made for each record on the way is gone, which was the most garbage of a save.
- **Left alone:** the check whether a folder is settled, once after opening; IDs and sums, which were not made smaller.

Measured on one computer with other work on it, large project: one save page to page from 0.50 to 0.26 s. Four writers on a folder, 95 % within 3.1 to 5.4 s before and 2.6 to 3.0 s after (budget 3 s). In the embedded PostgreSQL one save from 0.29 to 0.17 s, on top of another one from 0.46 to 0.31 s, and the lock is held for 0.15 s in place of 0.24 s. Four writers on a real server were measured by CI later: see [Four at once, and a slow network](#four-at-once-and-a-slow-network). The memory of one host did not change, 1.1 to 1.2 GB: what fills it is the reading of a whole project from one form into another at each save, and the hash of all texts.

### Four at once, and a slow network

**Why 95 % took about three times the median.** On GitHub the slowest save of each of the five rounds took 12.0, 5.7, 6.1, 6.1 and 6.3 s with a folder, and 8.3, 3.2, 2.8, 2.6 and 3.0 s with PostgreSQL. So it was the first save after opening. The first program had the lock and at the same time went on holding the history against the design, which is work for a quiet moment. The other three waited for that too. Now this work, and the checksums that are made ahead, stand still while a save of the same window is under way (`inQuiet` in `openProject.ts`).

**It is not the order.** Whoever waits tries again every 25 ms, and no list says who is next. In 120 saves with four programs, somebody who asked later went first in 1 to 6 of 20 saves, and passed one or two others. The last of four waits for three others in any order. The folder stood free for about 10 ms between two saves, and a save has it for 320 to 550 ms, so shorter waits gain next to nothing. Garbage collection took under 60 ms of a save. A fair order needs a new protocol that older versions do not know, so it was not built.

Measured on an Apple M4 Pro, large project, three runs of 20 saves each, median of the runs, and two on the slow cores. "As on Linux" is the same computer with the way that is used there: three threads, and all folders are listed.

| Four programs, folder | Median before | 95 % before | Median now | 95 % now |
|---|---|---|---|---|
| On a Mac | 1.2 s | 2.7 s | 1.2 s | 1.75 s |
| As on Linux | 1.7 s | 3.2 s | 1.7 s | 2.5 s |
| As on Linux, on the four slow cores | 11.4 s | 22.8 s | 10.4 s | 17.2 s |

What is left is the queue: the last of four waits for three saves, and most of each is the look at 81,112 files, which has to be done with the lock. The first save after opening also takes 0.5 s more, before the lock, to ask whether the folder is settled. On the slow cores that is several seconds, so the first round stays the slowest there. GitHub's computers are between the two, and were not measured with this. By these figures 95 % will come to about 7 to 8 s on the slower ones, and the budget of 6 s is not certain.

**Round trips to a database.** A save of one edit needs 13 of them, and 14 on top of somebody else's. With the lock held it is 6 and 7: the first look at the stamps, the rows of others, the signal, the mark, the project, the stamps again, and `commit`. Before, it was 8 and 9, as each save asked twice more whether the table of integration data is there. The form of the tables says that already. Measured with the embedded engine and a connection that waits:

| Round trip | One save, before | Now | On top of another, before | Now | Lock held on top of another, before | Now |
|---|---|---|---|---|---|---|
| 0 ms | 0.16 s | 0.16 s | 0.29 s | 0.29 s | 0.14 s | 0.14 s |
| 20 ms | 0.58 s | 0.51 s | 0.72 s | 0.66 s | 0.40 s | 0.33 s |
| 50 ms | 1.10 s | 0.99 s | 1.31 s | 1.18 s | 0.73 s | 0.61 s |
| 100 ms | 1.91 s | 1.70 s | 2.21 s | 1.98 s | 1.23 s | 1.01 s |

The last of four then waits for about 1.7 s at 20 ms, 3.0 s at 50 ms and 5.0 s at 100 ms. This is worked out from the table and not measured. So 4 s cannot be held at 100 ms. Fewer round trips would need several statements sent without waiting for the answers. The driver can do that since a short time, but it changes what happens on an error or a timeout, so it was left out. A governed project needs more round trips, which were not counted.

### Proving that no edit is lost

**The random test of page and host** (`test/playedWorkbench.tsx`) writes words into four signals, and asks where each word is. It gets more:

- Two pages with a host each, on one place. Today the other person only writes to storage.
- Edits of two fields of one signal, of the same field, a new signal, a removed one and a new name. For each pair the outcome has to be the one of the table. A word may only go away where the table asks, or where its writer took it back.
- Messages that are damaged on the way: another `base`, a changed record, a wrong sum, another `v`. The end has to be the same as without.
- `change` in the fake storage, by dice with its own form or `byWhole`, with an end before, during and after the writing.
- After each course: both pages, both hosts and storage hold the same project, and its checksum is the one of the project made with whole saves.

It runs a few hundred courses in CI, and 10,000 before packages 2 and 3 are merged (`ICD_COURSES`).

**The storage contract** (`test/repositoryContract.ts`) gets, for every backend: `change` leaves what `save` of the same project leaves; what this version does not know stays, in the touched record too; `work` that throws leaves everything as it was; an old program that saves the whole project between two changes is seen; four at once who edit different things are all stored; a broken save is all or nothing.

## What the benchmark measures from now on

- **A whole save, from page to page**: from the click to the moment when the page says that it is saved, with the real messages as text. Not only the call of storage.
- **Each writer is a program of its own**, with its own host. Four in one program share memory and wait for each other, so they say little.
- Four writers in two ways: plain values (short way), and each adds a signal (full merge).
- Median and 95 % of at least 20 saves, how many needed a second Save (must be 0), and that every edit is there at the end (else it fails).
- An edit told to the host.
- The most memory of one host: after opening, and after 20 saves.
- The **small project** too, each with its own limits. On PostgreSQL the same, with the real server.

The limits are the budgets for GitHub. Until packages 4 to 6 are merged, the new lines are shown and do not fail.

## For the owner

1. **Two people edit different fields of one record.** *Advice: goes through, with a note.* The other way, to ask, is safer where two fields belong together, such as the lowest and the highest value. Checks finds the clear cases of that.
