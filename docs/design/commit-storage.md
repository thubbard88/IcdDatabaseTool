# Storing commits so that Git can merge them

Status: proposal, not built. The first part of issue #53 is built and described under "Today".

## Today

`changes.json` holds three things: `history` (newest first), `baselines` and `committed`, the whole design as last committed.

Each commit record made from now on has, besides its label:

| Key | Meaning |
|---|---|
| `id` | Tells commits apart. The first 24 hex digits of a SHA-256 over the author, date, message, request, changes and parents at the time of the commit. It is an identity, not a seal: it is not worked out again when a commit is moved on top of someone else's. |
| `parents` | IDs of the commits it was made on. Several when the history below held two lines. |
| `design` | SHA-256 of the committed design it left behind, over the known design collections only. |

All three are optional. A record without `id` is identified by its content, and is never rewritten to get one. `rev` stays a label for people.

What this gives:

- **One folder, two people.** The second save combines both. No record is offered as a choice. Unsaved commits go on top of the stored ones and get the next free label; stored labels never change.
- **Git branches.** Both sides still add a record at the top of the same list, so `changes.json` conflicts whenever both branches hold a commit. The workbench names the unmerged files and loads nothing until they are settled. If both records are kept, everything works and records with one label are shown with part of their ID. If one was lost, the design no longer matches the `design` of the record that is left, or a parent is missing, and that is reported on load and in Checks.

What it does not give: a Git merge without a conflict. That needs a different stored form.

## Proposal: one file per commit

```
history/<id>.json        one commit record, never changed after it is written
baselines/<label>.json   one release, for the same reason
committed/<collection>.json   the committed design, split like the working files
```

Two branches then add two different files, and Git has nothing to settle. `committed` is changed by both, but in the places each edited, and merges in the same way as the working files.

### Choices inside it

**Order.** A folder has no order. It would come from `parents`; where neither of two commits was made on the other, from the date, then the ID. Records from before `parents` need a stored position: keep them together, unchanged, in one file `history/earlier.json`.

**Labels.** Two branches can both hold an r120, and both may already be cited, so neither is renamed. They are shown as today, with part of the ID.

**`committed`: stored or worked out.** It could be left out and rebuilt by replaying the history from a fixed starting copy.

| | Stored, split by collection | Rebuilt from history |
|---|---|---|
| Two branches change one field | Conflict in the working file and again in `committed/` | Conflict in the working file only |
| A damaged or missing record | Design is intact, and the check reports it | Design is wrong or cannot be opened |
| Old commits without recorded changes | No problem | Need a starting copy after them |
| Size | Two copies of the design, as now | One copy and the records |
| Reading it from a script | Read the files | Replay the records |

Stored is safer. It is the one to take unless the second conflict proves to be a real nuisance.

### What it costs

- `FILES` in `jsonFiles.ts` is a fixed list. Loading, the stored revision, the journal and its recovery all go through it, and would have to work with folders whose content varies. This is the part with most risk, because it is what makes a save all or nothing.
- It is a new format, so the format version goes up. An extension from before would find no `history` in `changes.json` and refuse the folder, which is safe, but everyone on a project has to update together.
- A folder is converted on its first save. A branch cut before that and merged after it conflicts in `changes.json` once more. Merge open branches first.
- A project with 1000 commits has 1000 small files.

### What it does not solve

Git merges lines. Two branches that each add a signal at the end of `signals.json` still conflict there, whatever happens to the history. One file per record would solve that at a much higher cost.

`ProjectRepository` does not change. For SQL the same split is one row per commit, keyed by `id`, with `rev` as an ordinary column that is not unique.

## Smaller alternatives

**A Git merge driver.** A script that gives the three versions of `changes.json` to the code that already combines them in the workbench. The stored form stays as it is. Each clone has to be set up by hand, and hosted merges, such as GitHub's button, do not run it.

**Finish the merge in the workbench.** On finding an unmerged `changes.json`, read the three versions from Git, combine them and show the result before writing it. Nothing to set up, but the storage layer would have to call Git, and hosted merges still stop.

## Recommendation

One file per commit, with `committed` stored and split, once the format version is in place. Until then, teams that work on branches settle `changes.json` by keeping both records.
