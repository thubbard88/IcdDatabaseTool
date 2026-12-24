# Storing commits so that Git can merge them

Status: built, as data format 3. [The data format](../data-format.md#version-3) has every file and field. This page says why it is like that, what was tried, and what is left.

## The problem

Up to format 2, `changes.json` held all commits, all releases and the whole design as last committed. Two branches that each held a commit both added a record at the top of one list, so Git stopped at every merge.

## The folder

```
project.json, signals.json, ...     the design as it is worked on, as before
people.json                         who last changed what
history/<id>.json                   one commit, never changed after it is written
history/earlier.json                the commits from before each said what it was made on, in their order
baselines/<label>-<checksum>.json   one release, never changed after it is written
committed/<same names>.json         the committed design, split like the working files
```

Two branches add two different files, and Git has nothing to settle. `committed/` is changed by both, but in the places each edited, and merges as the working files do.

### Decisions

**Order of commits.** From `parents`. Where neither of two was made on the other, from the date, then the ID. The order in which a folder is read is never used. `earlier.json` keeps the old ones together, as they have only their place in the list.

**Labels.** Two branches can both hold an r120, and both may be cited already, so neither is renamed. They are shown with part of the ID.

**A version is what its author left.** After a merge a commit has others beside it. To show it, everything is undone down to where the branches parted, and what the commit was made on is done again (`rewindTo` in `commits.ts`). Where two commits changed one value, whoever merged them chose, and no record says how. The checksum of the design in the commit decides which choice it was. If none fits, the version is reported as lost rather than shown wrong.

**`committed/` is stored and not worked out from the history.** A damaged or missing commit then harms no more than the history. The price is that a value both branches changed has to be settled twice, the same way. The message on opening says so.

**Sealed files.** The first line of a commit or release is a checksum of the rest, with line ends as a single line feed. A changed file is reported on every opening and kept as it is. A save that would change or remove one is refused. A missing commit shows as a parent that is not there, or as a design that the history does not explain. A missing release is found by the list in `project.json`, and the folder does not open until it is back.

**What changes about a release** is only its state: the next release supersedes it. That is in `releases` in `project.json`, with the order. So releasing 2.4 changes no file of 2.3, and two branches that both release meet in one place, where people have to decide.

**File names.** The ID of a commit is one already. A label is free text, so the name is made of the safe part of it in lower case and a checksum of the label. That covers names Windows reserves, and disks that do not tell upper from lower case.

**`people.json`** has a place for every record from the start, with the mark on a line of its own. Before, a mark was a new line, and two new marks next to each other conflicted. In a trial with real merges, marks on neighbours, on the first and last record, and on records far apart now merge. The same record on both sides still conflicts, and so do new records next to each other. The workbench reads the file either way.

**Values that Git puts side by side.** JSON lets a key be there twice, and a parser drops the first without a word. Such a file is refused, with the key and the line.

### Saving stays all or nothing

`layout.ts` says which files a form of the folder has: a file with some keys, or a folder with one file for each record of a collection, for the working design and for the committed one. Reading, writing, the stored revision, the journal and its recovery all go by that. A form with a folder for another collection, as [format 4](redundancy.md) needs, is a new entry there. The tests save, convert and interrupt such a form too, with a folder for signals and devices, below `committed/` as well.

The journal holds the old and new text of every file that is written, added or removed. New files are written before old ones are removed. The tests stop the program at every step that changes the disk, during a save, the first save, the conversion, the way back after a failed write, and the recovery itself. The folder is then the old state or the new one, to the letter.

A folder is read in the form it has, brought to one project in memory, and written in the newest form. So each form needs only its own reader, and a folder can go from 2 to 4 in one save.

## IDs of new records

Two people each took the next free number, so a merge that Git could do put two records with one ID side by side. New records now get a random number of six digits, given out in one place (`newNumbers.ts`). Two records with one ID are still an error in Checks.

The number no longer says which record is older. The numbers of generated requirements rested on that. They now go by the place in the list for the new IDs, where a new record comes last, and by the number for the old ones, so no requirement changes its ID.

## What still conflicts

Git merges lines. **Two branches that each add a record at the end of the same list stop there**, in the working file and in `committed/`. Both records are kept by hand.

Ways to avoid that, and why none is in format 3:

- **`merge=union`** joins both sides without asking. In a trial it ran two new signals into one record with every key twice, which is valid JSON. It is only safe for `people.json`. GitHub's merge button does not use it.
- **A list sorted by ID.** With random IDs two new records are seldom neighbours, but only once there are many of them: in an older project all new IDs come after the old ones of four digits. Tried on 70 old signals, with real Git merges of two branches that each add one: none merges at first, 92% with 20 random IDs in the list, and 97% with 100. With five added on each side it is 0%, 16% and 60%. None of the merges was wrong. Also, the order of a list has a meaning: screens show it, and some results go by it. It would have to be stored as a number in each record.
- **A file for each record**, with such a number. That is what format 4 plans for devices and what belongs to them. The mechanism is there.

## After the merge, until the next commit

No single commit left the design that two branches make together. The workbench names it by both, such as `r119 (3f2a91) + r119 (b07c44)`: on the save bar, on Changes, in an approval and in a release made at that moment. A project that is changed over to lasting requirement IDs then finds its old IDs in both branches together, as they were. The next commit has both as its parents, and the design has one name again.

## Removed records

Up to format 3 `removedIds` in `project.json` conflicted when both branches removed records. Format 4 has `removed/` for it. A file holds what one save removed, is named by its content, and is never changed, so two branches add two files.

- **A file for each removed record** would have grown without limit: an LRU that goes takes hundreds of IDs with it.
- **One list, sorted by ID** still stops where two new entries are neighbours, which is always so while the list is short.
- **Files that are put together** when there are more than 40 keep the number small. Two branches may do so with the same files. Git then sees them removed twice, which merges. No old file makes up half of the new one, because Git would take that for a rename, and stop at two different new names.

## Not taken

**A Git merge driver** and **finishing the merge in the workbench** would have left the stored form alone. The first has to be set up in every clone, and hosted merges do not run it. The second needs the storage to call Git, and hosted merges still stop.
