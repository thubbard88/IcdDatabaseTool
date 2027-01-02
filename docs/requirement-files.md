# Requirement files

The workbench can read a list of requirements from files, to say which ones no block of software has. The files stay the source: the list is not stored in the project.

Only the readers are built. There is no setting, command or table for them yet.

## What is read

| File | Read as |
|---|---|
| `.sdoc` | StrictDoc. `[REQUIREMENT]` blocks, and blocks with the names that the user gives, such as `[LOW_LEVEL]`. Fields `UID`, `TITLE`, `STATUS`, and `RELATIONS` to parents and children |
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
