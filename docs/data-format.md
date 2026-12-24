# Stored form of the ICD data

A project is a folder of JSON files, in UTF-8. The list of files and what each holds is `FILES` in `src/storage/jsonFiles.ts`; the shape of the records is `src/webview/model/types.ts`.

| File | Holds |
|---|---|
| `project.json` | `formatVersion`, labels of the release and working copy, approvals, commit draft, sampling methods, LRU types, accepted warnings |
| `signals.json` | list of signals |
| `messages.json` | `subsystems` and `messages` |
| `devices.json`, `buses.json`, `realizations.json` | one list each |
| `routing.json` | roles by message, then device |
| `software.json`, `discretes.json` | software mappings; discrete links |
| `connectors.json` | `connectors` and `connectorTypes` |
| `changes.json` | `history`, `baselines`, and `committed`, the design as last committed |

## Format version

`formatVersion`, at the top of `project.json`, is a whole number. This form is version **1**. A folder without the number was written before it was recorded and counts as version 1. Opening such a folder does not write to it, and the number is added the next time `project.json` changes for another reason.

A folder with a higher number than the extension knows is not opened, and nothing in it is written: no save, no recovery of an interrupted save, no lock file. The same goes for a number that makes no sense, and for a save that a newer version left unfinished.

The number goes up when an extension that knows only the version before would misread the folder, or harm it by saving:

- a stored value moves, is renamed, or changes its meaning, unit or type;
- a new value has to be kept in step with others that the older extension can edit.

It stays the same for an added value that can be ignored. It also stays the same for a new choice of an existing value, such as the protocol `Analog` and the `channels` of a realization on it: an extension that does not know the protocol reports it and does not open the folder, so it cannot do harm. `formatVersion` itself always stays where it is.

Version 0.0.15 and earlier do not look at the number. They open the folder if its shape suits them, and drop `formatVersion` and every other top-level value they do not know when they save. A later form that must keep them out has to make a file they cannot read, for example by leaving out a value they require.

## What a save keeps

- Values the extension does not know stay: at the top of a file that holds an object, inside a record, and inside `committed` and the baselines. They are taken from the files at the moment of saving, so a change someone else made to them is kept too. They are not shown as pending changes.
- Other files in the folder are not touched.
- A file whose content did not change keeps its exact text, with its layout and any byte order mark. A leading byte order mark is ignored when reading.
- A project that could not be read back is refused, with the name of the record, and nothing is written. This covers NaN and Infinity, which JSON would turn into `null`.

A save goes through a journal, `.icd-journal.json`, which records the format version of what it holds, and a lock, `.icd-lock`.
