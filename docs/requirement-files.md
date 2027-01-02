# Requirement files

The workbench can read a list of requirements from files, to say which ones no block of software has. The files stay the source: the list is not stored in the project.

The setting is on **Requirements**, in the part **Of software blocks**, as **Requirement files**. The table beside it shows what is missing. In the editor the host reads the files, and `icd-workbench validate` [reads them too](cli.md#requirements-of-blocks).

## The setting

The key `blockSettings` of `project.json`:

| Field | What it says |
|---|---|
| `requirementFiles` | Files, folders and patterns, relative to the project folder, with `/`. Of a folder every `.csv` and `.sdoc` file in it and below it is read. `*` stands for a part of a name, `**` for any number of folders |
| `requirementLevels` | `by` (`id` or `file`), `high`, `low` |
| `requirementBlocks` | StrictDoc blocks that count beside `[REQUIREMENT]` |
| `retiredStatuses` | A requirement with one of these statuses is left out and counted |

## Which files are read

**Only files inside the project folder**, the folder with `project.json`. A project can come from somebody else, so its settings must not make your computer read other files.

- A path that is absolute or has `..` is refused. A link that leads out of the folder is not followed.
- Names that start with `.` are passed over by `*`, `**` and in a folder. Name such a folder to read it.
- Upper and lower case of names must be as on disk.
- At most 1,000 entries in the setting, 500 files, 5 MiB for one file, 32 MiB for all, and 100,000 files and folders looked at. At most 200,000 requirements. A file must be UTF-8.
- At most 1,000 problems of one file are listed, and 10,000 in all. The last entry says how many more there are.

What is not read is always reported, with its name. So are: a pattern that fits nothing, a level entry that fits no requirement, and requirements without a level.

In the editor the files are read again when one of them or the setting changes, and by **ICD Workbench: Refresh**.

A project in PostgreSQL has no folder, so no files are read and nothing is assessed against them. Copy it to a folder to assess it.

## What is read

| File | Read as |
|---|---|
| `.sdoc` | StrictDoc. `[REQUIREMENT]` blocks, and blocks with the names that the user gives, such as `[LOW_LEVEL]`. Fields `UID`, `TITLE`, `STATUS`, and `RELATIONS` to parents and children. A field that the `[GRAMMAR]` of the same file declares for that kind of block is passed over without a word. One that is not declared there is reported, as it can be a wrong letter. A grammar that is imported from another file is not read, and the report says so |
| `.csv` | A table with the columns ID, title, level, parent, and status if wanted. Commas, semicolons or tabs. Several parents, or both levels, in one cell have `;` or `,` between them |

The level of a requirement is high, low or both. A rule says it: starts of the ID, or files and folders. The longest entry that fits wins: with `req` as high and `req/low` as low, a file in `req/low` is low only. It is both when the longest entries of both lists are equally long, such as the same entry in both. A level in a CSV file that is not the level by the rule wins, and is reported.

A reader never stops at bad text. It gives what it read, and a list of what it did not understand or finds doubtful, each with its file and line.

## How a reader is added

1. Add a file `src/core/requirementsList/<format>.ts` with one function:

   ```ts
   export function readXyz(text: string, file: string, requirementBlocks: readonly string[]): Found
   ```

   `Found` is in `types.ts` beside it: `items` and `problems`. Leave out the third parameter if the format has no named blocks.
2. Add one line to `READERS` in `list.ts`: the end of the file name, without the dot and in small letters, and the function.
3. Add tests to `test/requirementsList.test.ts`, with small made-up files in `test/fixtures/requirements`.

What a reader must do:

- **It takes a text and reads no file.** `src/core` has no access to files. The reader gets the text, and `file` only to name it in a problem.
- **It never throws.**
- **Nothing is lost without a word.** Whatever is not read, or can be read in two ways, is a problem with its line. Lines count from 1.
- **It does not guess.** An item has `levels` only when the file says them; otherwise the list is empty and the rule of the user decides.
- `parents` are IDs as the file writes them. `children` are IDs that a requirement names as its children: the list turns them into parents.

These are done once for all formats, in `list.ts`, so a reader leaves them out: the level rule, retired statuses, an ID that appears twice, and a parent or child that is in no file.

The files are text. A format that is not text, such as a spreadsheet file, needs a change of `SourceFile` too.
