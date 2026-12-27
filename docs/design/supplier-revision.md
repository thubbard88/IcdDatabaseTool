# The next workbook of a supplier: from the file to a draft revision

Issue #407. A supplier sends revision D of an ICD. Revision C is in the project as a released description, and LRUs are installed from it. The engineer starts with the file, settles what differs, and gets a draft revision. Moving LRUs to it is the upgrade that exists (#326).

**In short.** One sheet is compared with what the released description sends through one port. Every row is matched, or waits for an answer. Apply makes one draft revision as one edit. Nothing that is released, and no installed LRU, changes by it.

## 1. What is compared

One table of the file and one port of the description, as in **Paste rows**, whose reader is used: headings, units, bits, hex and octal. A row is a word or a value in a CAN frame. A file with a sheet for each port is taken in one sheet after the other. The second goes into the draft that the first has made.

## 2. Matching

The first rule that finds a signal of this port decides. The review shows for each row by which one.

| | A row is the signal | Settled by |
|---|---|---|
| 1 | with the same ID: the permanent ID of the signal, or its ID in a library package | the program |
| 2 | that the same supplier ID had in the workbook before, if that file is chosen too | the program |
| 3 | with the same name. The name that the supplier uses for the field counts as well as the name of the signal | the program |
| 4 | whose ID the project knows from an earlier import, under another name | **a person**: the same, or another signal |
| 5 | at the same label or ID and the same bits, under another name | **a person**: renamed, or another signal |
| 6 | none of these: new | **a person**: a new signal, another signal, or left out |

These also wait for a person: an ID and a name that lead to two signals, two rows that differ and lead to one signal, and a name that is at several places of the port or is that of two signals. So do these, where the place (label or ID, and bits) is another one too:

- an ID that is the number of the signal here or in a package, without the namespace of the package,
- an ID that is only a number in the workbook before, as it may count the rows,
- a name that had another supplier ID in the workbook before,
- the name in the project of a signal that the supplier calls something else.

Where an ID led to a signal of another name, the row can still be given another answer. Two rows that say the same count as one. The order of the rows never counts. Until all is settled, nothing can be applied.

No value is taken for the person either. Each value that differs waits until it is said whether the supplier’s is taken or the project’s is kept, and each new row until it is said what it is. Where a person said that a row is a signal under another name, the name is settled with it. A sheet can have hundreds of such rows, so one act settles all that are left of one kind. It says how many, leaves what was answered, and can be undone alone.

The project keeps the ID that a supplier gives a parameter (section 4). A parameter that got another name, or another name and another place, is then found by its ID and proposed: a person says whether it is the same. For a workbook that was taken in earlier, rule 2 needs that file. Without either, such a parameter shows as one new and one missing signal, and the person can say that the new row is the missing signal.

## 3. What a difference does

- **Partial sheet or full replacement** is asked, and nothing is chosen at first. A partial sheet says nothing about what it does not list. In a full replacement each signal that is not listed is a *possible removal*, and a person says for each, or for all, whether it goes or stays.
- **Rename.** The signal belongs to the aircraft and keeps its name. The field in the word gets the supplier's name. The next workbook finds it by that name.
- **Encoding and rate**: label or ID, SDI, SSM, bits, scale, offset, rate. Taken into the draft by the rules of the forms for one word or frame, unless a person keeps the value of the project.
- **A scale that falls short of the required range**, by its bits and resolution, may go into the draft (decided by the owner, issue 407). The forms still refuse it, and so does everything else here: a value that cannot be read, another unit. The row says what the scale reaches, what is required, and that Checks shows an error and a release of the project is blocked until it is settled. A person ticks it at that row. It is never ticked beforehand and has no button for many rows. The required range of the signal never changes. A row is only asked where the sheet changes what its field reaches, or the field is new.
  - Checks, rule `encoding`, says it on every bus that carries the frame. For a message that is on no bus, such as in a draft that no LRU uses, it says it of the newest revision of each description, for the range only.
  - Releasing the revision is not held back by it. A release of the project is, as by every error.
- **An empty cell** says nothing, and the project keeps its value. A label or ID that is empty while the rest of the word or frame moves has to be filled in the file, as merged cells come with their text in the first row only.
- **Bits** count from 0 or 1 as most rows that name a signal of the port say. A length that may count the sign is a question.
- **Documentation**: the text of the supplier goes to the note of the field.
- **What the aircraft requires** is never written: range, resolution, rate, accuracy and unit of a signal that exists. Where the file states another range, the row says so. Another unit has to be settled, as no figure is converted. The range of a *new* signal comes from the file, as in Paste rows. A rate and a resolution never become a requirement.
- **Local deviation.** Whoever keeps a value against the workbook gives a reason. The same workbook then finds the deviation and does not ask again. If the supplier states another value, it asks.
- **What one LRU sets for itself** is not part of a description, and the upgrade keeps it.

## 4. What is kept of the source

| | Kept today | Where |
|---|---|---|
| Document number, revision, file, sheet, port, SHA-256, day of the import | yes, as a line of text | description of the interface revision. It is covered by the checksum of the release |
| Name that the supplier uses | yes | name of the field in the layout |
| Text of the supplier | yes | note of the field, after `Supplier:` |
| Local deviation: value of the supplier, value kept, reason | yes, as a sentence | note of the field, after `Supplier states` or `Supplier does not list it` |
| ID that the supplier gives a parameter | yes | record of the sheet, below |
| Sheet and row, or page, of each value | yes | record of the sheet |
| Reason for leaving out a new row | yes | record of the sheet |

`origin` of a revision looks like a place and is none: it is for library packages, and exports go by its ID. `libraryIds` of a signal is none either, for the same reason.

The deviation is found again by the sentence that the program would write, as the SDI is read from its note today. If somebody rewords it, the question comes again and nothing is lost.

### The record of the sheet

`supplierSheets` of the interface revision that the import made: one entry for each sheet that was taken in for a port.

```json
{ "port": "CAN1", "document": "ICD-FQ7", "revision": "D", "file": "ICD-FQ7-D.xlsx", "sheet": "CAN1", "sum": "SHA-256", "date": "2026-12-27",
  "rows": ["ICD-DEF-0142-E1-F1/ICD-SIG-0611\t12\tFQ-10001"],
  "left": [{ "row": 40, "id": "FQ-10040", "name": "Spare 3", "says": "label 201, rate 5", "reason": "Not fitted" }] }
```

- **A row is one text**: the frame and the signal by their permanent IDs, the row of the sheet, the ID of the supplier, and the page where the sheet has a column for it. Tabs part them. The list is sorted by the IDs, so another order of the sheet moves no line, and 10,000 rows are 10,000 short lines that are read as they are. They are only taken apart when a description or a comparison is on the screen.
- **Rows that were found and equal are there too**: the next workbook needs their ID.
- **It is in the checksum of the revision**, as all of a revision but its state is. What was released says where its values are from, and nobody can change that later without a word from Checks. A revision without the record has the checksum it had.
- **A later revision does not copy it.** It is made from this one (`basedOn`), and the program looks there: the nearest revision that names a field counts. So the record says which import a value is from, also after somebody changed the field by hand, and ten revisions do not hold it ten times. A further sheet that goes into the same draft is a further entry, and takes over the rows that it names.
- **An upgrade** changes nothing: the record belongs to the description, and an LRU has none.
- **A library package** does not have it. It is how this project read a workbook, with file names and remarks that are not for others. So a package stays the same with and without it, and one that comes back is no conflict.
- **A deletion**: with a draft its record goes. A field or signal that is taken out of a later revision leaves the line in the earlier one, where it is still true. A line leads to nothing that has to exist, so it blocks nothing and is no broken reference.
- **A renamed field or signal** keeps its line, as names are not in it.
- **Two people** who take in sheets for two ports of one draft keep both entries. The same sheet in two versions is one question, about the whole entry: rows of one and reasons of the other are what nobody read. The port and the name of the sheet say which sheet it is, and not the checksum: two issues of a workbook are two files. The question is then about all entries for that sheet, so also about the earlier one, which gave rows to both.
- **An older program** would drop it at the next save. So a project that has one needs `supplier-source` ([release-policy.md](release-policy.md), "One new data format"). It is there only once a workbook was taken in with this version. Every other project stays the same to the byte.
- **A governed project** takes the record from [form 4 of its protection](release-policy.md#form-4-of-the-protection) on. Before that the save is refused as a whole, and says that the administrator brings the protection up to date.

**The next comparison** uses it as a proposal:

- A row with the known ID and another name is asked about: is it the same signal? Only a person says yes. With the same name too it is found by the name, as before. A known ID that is only a number asks nothing if the signal is in the sheet under its own name.
- A new row is left out with a reason. The next workbook leaves it out by itself while ID, name and all cells say the same, wherever the row is. If one differs, it is asked about like any new row. If the project has the signal by now, it is compared.

The comparison can still be saved as a CSV file, with old and new value and the decision for every row. The program does not read it.

A PDF is not read. A table that was copied from one into a sheet can have a column `Page`, which is kept with the row.

## 5. Applying

One edit makes a new revision of the description from the chosen one, and a new revision of each message that differs, and of no other. Parts keep their IDs, so an upgrade keeps wiring and values set on an LRU.

- A **draft** that no LRU uses takes the change itself, and no further revision is made.
- A **working revision that an LRU uses** can be compared, but not changed from here: the change would reach that LRU before anybody chose it. It is released first, with a button in the comparison, which keeps the answers. The comparison is always with the newest revision.
- **The same import again** finds no difference and offers nothing to apply, whether or not LRUs were upgraded in between.

Before Apply, the review tries the edit and then the move of every LRU of this description on a copy. It shows the LRUs, routes, receivers, bus loads, delays and names in software that this would reach, with the lists of the upgrade.

## 6. The path

1. **Import spreadsheet**, choose the file. For a table of labels the first step offers **Compare with the description** beside **Open in Paste rows**. Or: **Descriptions**, the description, **Revisions**, **Compare with a supplier workbook**.
2. Choose sheet and port, partial or full, document number and revision. Check the columns.
3. Settle what waits, one row after the other or all that are left of one kind. Look through the differences: chips filter them, and a page holds 100 rows.
4. **Make draft revision**. One Undo takes it back.
5. **Upgrade LRUs to** the draft, for the LRUs that are ticked.

## 7. Where it is in the code

- `src/core/supplier/`: matching and differences as data. It gets rows that are read already. `kept.ts` is the record of section 4.
- `src/core/instances/revisions.ts`, `reviseTogether`: the draft as one edit.
- `src/webview/lib/supplier/`: from cells to rows, the frames by the rules of the forms, and the list with its filters.
- `src/webview/components/supplier/`: the review.

The command line tool has no import, and gets none by this.
