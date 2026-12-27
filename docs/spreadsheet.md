# Spreadsheets

An ICD can leave the workbench as an Excel workbook or as CSV files, be changed in a spreadsheet program, and come back. A workbook that never came from here can be read too, with its own sheets and headings.

**Import and export**, a button on Baselines, Signals, Messages, Installed LRUs and Connections, opens the page with **Import spreadsheet** and the exports. The import is also in the Command Palette, on the first screen of an empty project, and under **Add a description** on Descriptions.

**Before a file is written**, the workbench says what it will not hold of this project. It makes the file, reads it into an empty project and compares the two, so the list is that of your project. It opens only if something would be lost. It gives for each kind how many records it is, which they are, why, and what happens when the file is imported into an empty project and when it updates this one. **Export** then writes the file, **Save this list** saves the list as a CSV file, and **Cancel** writes nothing. For a baseline it is what that baseline holds and its file does not. To keep everything, keep the project's own files: a baseline keeps a frozen copy of the design only, without endpoints and bindings.

Two rules hold throughout:

- **Nothing is made up.** A cell that is missing or cannot be read is listed with its sheet, row and column. The value stays as the project has it, or stays open.
- **Nothing happens before you apply it.** The import shows every row first: new, changed, in conflict, left out or without a change. Before you apply, it says once more which sheet and column is read as what, which rows are left out and why, and what is not taken over. Applying is all or nothing, and one Undo takes it back. Commits and baselines are not touched.

Files to look at:

- [icd-example.xlsx](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/examples/icd-example.xlsx): the example project, with several buses.
- [icd-template.xlsx](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/examples/icd-template.xlsx): every sheet and column of version 1, empty, and a sheet that explains them. The import has a button that saves it.
- [icd-redundant-example.xlsx](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/examples/icd-redundant-example.xlsx): the example with [redundant LRUs](redundant-lrus.md), with message definitions and descriptions. It is a file of version 2.
- [legacy.xlsx](https://github.com/thubbard88/IcdDatabaseTool/blob/main/test/fixtures/sheets/legacy.xlsx): an older workbook of the kind people keep, with most of the mistakes described below. All of it is invented.

## The format

There are two versions, and the export takes the one that is enough. A project in which no LRUs share a message definition and none has a description is written as **version 1**. One that has these is written as **version 2**, which is version 1 with [more sheets and columns](#shared-definitions-and-descriptions). The import reads both, into any project.

A workbook has one sheet for each kind of record, with the headings in row 1, and in front a sheet **ICD** that says what the file is: the version of the format, whether it is the working copy or a baseline, the revision, and for a baseline its release and checksum. A file of a later version than the workbench knows is refused.

The CSV export is one file for each sheet, named after it, such as `Frame_fields.csv`, in UTF-8. On import, choose all the files at once, or only those that matter. Commas, semicolons and tabs are recognised as separators. A file that is not UTF-8 is read as Windows-1252, and the screen says so: check characters such as ° and µ.

A sheet or a column can be missing, and the order of both does not matter.

## What a cell says

| In the file | What happens |
|---|---|
| The column is not there | Nothing. The project keeps its value |
| The cell is empty | Nothing. The project keeps its value, and the row says so |
| `(none)` | The value is taken away |
| Anything else | It becomes the value. If it cannot be read, the value stays, and the row says **Not taken** |

A new record without a value marked *needed* below is left out.

**Text.** A text that starts with `=`, `+`, `-` or `@` is written so that no spreadsheet program runs it: marked as text in a workbook, and with an apostrophe in front in CSV. It comes back without the apostrophe. The text `(none)` itself is written as `'(none)`.

**Numbers** have a decimal point. A number with a comma, such as `1,500`, is not read, because it can mean two things. A cell that a spreadsheet program shows as a date or a percentage is not read as a plain number.

**Formulas and macros are never run.** For a formula, the result that was saved in the file is read. One without a saved result is listed as unreadable.

**Units.** A rate, time, bit rate or load can have its unit in the cell (`50 ms`), or in the heading (`Rate [Hz]`). If neither has one, the import asks. A period becomes a rate. The unit of a signal itself is text. If it differs from that of the project, that is a conflict, and no value is converted.

**Frame IDs.** `0x18F` is always hexadecimal. For numbers without `0x` in a workbook from elsewhere, the import asks whether they are hexadecimal, octal labels or as in C.

**Enumerations** have a sheet of their own, with one row for each value.

## How a row finds its record

1. By its **permanent ID**, such as `ICD-SIG-0613`.
2. Without one, **by its name**. Upper and lower case do not matter.
3. If neither is in the project, the record is new. An ID of the form the project uses is kept, unless something had it before. Any other ID, such as `P-12`, connects the rows of the file and is then replaced by a new one.

Rows that say the same about one record count as one. An import deletes nothing: what the project has and the file does not is listed, and stays.

## Conflicts

These wait for your decision. The same answer can be given to all of one kind.

| Conflict | You can |
|---|---|
| Two rows about one record differ | take one of them, or leave all out |
| The ID is in the project with another name | keep the name of the project, or rename an LRU, a bus or a message. A signal is not renamed by an import |
| The name is in the project with another ID | say that it is that record, or leave it out. A message can also be added beside others with its name, where those are shared by several LRUs |
| Several records have the name | say which it is |
| Something else had the ID before | give it a new ID |
| A signal differs in what is fixed, because it is committed or in use | replace it with a new signal, keep the definition of the project, or leave it out |
| A signal has another unit | take the unit and the numbers of the file, keep those of the project, or leave it out |
| A message has another publisher | take the publisher of the file, or keep the one there is |
| A need of an LRU is read from another LRU | take the source of the file, or keep the one there is. The software variables of the need go along |

The layout of a frame is taken as a whole or not at all. If one of its fields overlaps another, goes past the end or names a signal that is not there, the layout stays as it was, and the fields are listed with the reason. The byte order and the way bits are numbered are never assumed: if the file does not say, they stay open.

An LRU is made a receiver only of a message that is available to it: completely defined (every signal with its type, range, resolution and rate, and with its bits in a frame that has an ID; where the signal states no resolution or rate, the scale and the rate of its frame answer that), accepted by its description, and reaching it over ports that are wired and fit. A row of Routing that would make any other is left out, and says why. A receiver that the project has already stays.

A message of which the file does not say who sends it, and that no LRU receives and no bus carries, is kept as a message definition with its signals. It is no message of an LRU yet, so Checks has no error about it. The preview lists it under **Messages that no LRU sends yet**. The description that sends it takes it: choose it under **Message it belongs to**, in **Add word**, **Add frame** or **Paste rows**. Once a description has it, reading the same file again leaves the rows about it out and says so, and makes no second one.

An import does not move a transmission to another bus, and does not change the protocol of a bus that is there.

## Shared definitions and descriptions

[Redundant LRUs](redundant-lrus.md) explains the words. In a file of version 2:

- **What several LRUs share is on sheets of its own.** Message definitions, with Definition signals, Definition requirements, Definition frames and Definition fields, and Interfaces, with Interface outputs and Interface inputs. One row or group of rows is one *revision*. A message that is there once, and whose definition nobody has made a revision of, stays on the sheets of version 1.
- **What one LRU has for itself stays with its messages.** On Messages, **Definition revision ID** says which revision an LRU sends. On Frames, a value is there only if it is set for that LRU. `(none)` takes it away, and the value of the definition holds again.
- **LRUs** says which description an LRU has, **Routing** which need a message is for, **Signal bindings** which source a variable is for, and **Receiver paths** which port and transmission a receiver uses, where that was chosen.

Where a revision is asked for, write its ID, or its name and label, such as `AirData_Status 1.2`.

**A released revision is never changed by a file.** A row that differs is left out, and says why. The State column does not help: a revision that is released in the project stays so.

**To make a new revision in a file**, add a row to Message definitions with the same Name, another Revision, and in **Based on** the one it comes from. If the file has no signals and frames for it, they are copied. No LRU sends it until Messages says so.

**A working revision that the project has stays working**, also when the file says that it is released. Its content is taken like any other. To release is what a person does in the workbench: at the message definition on Messages, or under Descriptions, with their name.

**A revision that the project does not have yet can come in as released**, if its content is the one that was released. The file has a checksum for it. The import says how many come in as released, and which. If the content was changed or there is no checksum, the revision comes in as working, and the import says so. A checksum finds changes. It does not prove who made the file, and the name under **Released by** is only what the file says.

**A file of version 1 in a project with shared definitions** can be read as before. It cannot change a message that several LRUs share, because it would change it for all of them. Such rows are left out, and say so.

An import puts in what the file says about descriptions, also when an LRU then does not fit its description. **Checks** lists what does not fit.

## Hardware that a description says once

A description can say what the connectors, discrete inputs and outputs and analog channels of an LRU have ([Redundant LRUs](redundant-lrus.md#hardware-described-once) says how). The sheets and the other exports show the whole values of every LRU, the shared ones and its own. So a pin list is read as before.

An import compares a changed cell with what the description says:

- **A shared value is not taken.** The import names the LRU, the description and what to do. To change it for every LRU, change the description. To change it for one LRU, edit it in the workbench, choose **Only** and the name of that LRU and give a reason, where the description allows it.
- **A value that the LRU already sets for itself is taken,** where the description still allows it. The reason stays. A value that is now what the description says is taken back.
- **What is of the LRU is taken as before,** such as wires, far ends, pin texts of a discrete and descriptions. The other cells of the same row are taken too.

A file that is read into another project gives each LRU the whole values as its own. No description says them there.

## A workbook with other headings

The second step shows every sheet, what it would be read as, and what each column would be read as, with the first value in it. Common headings are recognised. The row with the headings can be further down, below a title.

- **One table that holds several things**, such as signals with their message, frame ID and start bit, can be read several times: once as Signals, once as Message signals, once as Frame fields and so on. **Read this sheet as something else too** adds a reading.
- **What the table does not say**, such as the bus that all of it is on, can be given once for every row under **The same for every row**.
- **A required figure is not guessed.** A supplier writes “Update rate”, “Resolution” and “Accuracy” for what a unit does. On a sheet that the workbench did not write, a rate or a resolution is read as the sent rate or the resolution of the encoding where the same table is read as Frames or Frame fields. Otherwise the column waits until you say what it is, or **Skip this column**. A heading with “Required” in it is read as what the aircraft requires.
- **Columns** shows for each column an example value, where it goes and what that means. The project has no place for the file and column that a sent figure came from.
- **Units** are compared where a heading names one: a resolution in m/s is not taken for a signal in kt, and the preview says so. Nothing is converted.
- **A supplier’s table of ARINC 429 labels**, one row for each parameter with its label, range, rate and bits, goes through **Paste rows** on the description of the unit. The first step says so, shows where each column goes and what is left out, and asks for the port that sends the labels. **Open in Paste rows** then opens the table with the rows in it. The update rate and the resolution are taken as what is sent, not as what the aircraft requires. The accuracy that a supplier states has no place in the project. If the aircraft requires one, enter it at the signal.
- **What is not read** is listed: columns, sheets, rows above the headings, merged cells.

## The next workbook of a supplier

When a description is there already, compare the new workbook with it: **Descriptions › Revisions › Compare with a supplier workbook**. For a table of ARINC 429 labels, the first step of the import has **Compare with the description** too. One sheet is compared with what one port sends, on ARINC 429, CAN or CAN FD. For another port, do it again: it goes into the same draft.

**How a row finds its signal**, in this order. The review says which rule it was.

1. By its ID, if it is the ID of the signal in the project or in a library package.
2. By the ID of the supplier in the workbook before, if you choose that file as well.
3. By its name: that of the signal, or that of its field in the message, which is the name of the supplier.
4. Another name with an ID that the project knows from an earlier import is only proposed, also at another place. You say whether it is the same signal.
5. Another name at the same label or ID and the same bits is only proposed too. You say whether it is a rename.

Two rows that differ about one signal, or an ID and a name that lead to two signals, wait for your answer too. So does an ID that is only a number, or a name that had another supplier ID, where the label or frame ID and bits are others as well. Where an ID found a signal of another name, you can say that it is another one. The order of the rows does not matter.

**Partial or full.** A partial sheet says nothing about the signals that it does not list. For a full replacement you say for each of them whether it goes, or stays with a reason.

**You say what is taken.** Every value that differs, and every new row, waits under **To settle** until you choose. **Take the supplier’s for all** and **All are new signals** answer what is left of one kind at once, with the number on the button. **Undo this** takes only that act back.

**What is taken**: label or ID, SDI, SSM, bits, scale, offset and rate, a new name for the field, and the text of the supplier in the note of the field. A signal keeps its name and what the aircraft requires of it: range, rate, resolution, accuracy and unit. If the sheet has another range, the row says so. If it has another unit, keep the unit of the project with a reason, or define another signal. A scale that does not hold the range that the aircraft requires can be taken into the draft, row by row. The row says what the scale reaches and what is required, and you tick it there. Checks then shows an error, and the project cannot be released until it is settled. The required range stays.

**What is kept of the source.** The description of the new revision names the document, its revision, the file, the sheet, the SHA-256 of the file and the day. A value that you keep against the supplier stands with your reason in the note of the field, and the same workbook does not ask about it again. The draft also keeps, for each signal, the row of the sheet, the ID of the supplier, and the page if the sheet has a column **Page**. **Descriptions › Sends** shows them under the signal, also in later revisions. A library package does not have them. **Save the comparison…** writes a CSV file with the same, and with old value, new value and decision for every row.

**A row that you leave out** needs a reason. The next workbook leaves it out by itself while the row says the same, wherever it stands in the sheet. If anything in it differs, it comes back as new.

The first save of a project with such a draft asks, as earlier versions of the workbench cannot open the project after it. A project without one stays as it is. A [governed project](database.md#make-a-project-governed) does not take such a draft yet: the save is refused, and nothing is written.

**Make draft revision** makes a new revision of the description and of the messages that differ, as one edit. Released revisions and installed LRUs stay as they are. Then press **Upgrade LRUs to** the draft and tick the LRUs that move. If another port sends the same message, it changes there too, and the review says so.

**What is not compared** is said above the list: other sheets with such a table, also hidden ones, columns that are not used, and rows without a name. An empty cell says nothing, and the project keeps its value. **Not taken over** lists the rows with a range or a unit that the project does not take.

Byte order is not changed by this. A new signal in a Motorola frame is entered with **Add frame**.

## Limits

A file can have up to 40 MB, 200 sheets, 500,000 rows and 400 columns, and unpack to 400 MB. Beyond that it is refused, also when it states a smaller size than it has. Workbooks with a password and the old `.xls` format are not read: save them as `.xlsx` first. Pictures, comments, colours and hidden states are not read.

## Sheets and columns

<!-- columns: written by npm run sample-sheets -->

### Subsystems

One row is one subsystem. The parts of the aircraft that group messages and LRUs.

| Column | | What it is | What to write |
|---|---|---|---|
| ID |  | Permanent ID of the subsystem, such as air-data. Leave it empty for a new one. | Text |
| Name | needed | Unique name. | Text |

### Signals

One row is one signal. What each signal is, apart from any bus.

| Column | | What it is | What to write |
|---|---|---|---|
| ID |  | Permanent ID of the signal, such as ICD-SIG-0611. Leave it empty for a new one. | Text |
| Name | needed | Unique name. It is stored in square brackets, typed or not. | Text |
| Type | needed | What kind of value it is. | One of: Float; Unsigned integer; Boolean; Enumeration |
| Unit |  | Engineering unit, as written. | Text |
| Minimum |  | Lowest value, in the unit. | Number |
| Maximum |  | Highest value, in the unit. | Number |
| Range |  | The range in words. Made from the minimum and maximum when both are given and this is not. | Text |
| Resolution |  | Required by the aircraft: the smallest step it needs, in the unit. | Text |
| Accuracy |  | Required by the aircraft: the largest error allowed at the receiver, plus or minus, in the unit. | Number |
| Update rate (Hz) |  | Required by the aircraft: how often a receiver needs a new value. | Number. A unit in the cell is read: Hz; kHz; MHz; ms, as a period; s, as a period |
| Sent on change |  | Yes when it is sent when it changes and not at a rate. | Yes or No |
| Specified delay (ms) |  | Longest time the publishing LRU takes to put a new value in its message. | Number. A unit in the cell is read: ms; s; µs |
| End-to-end limit (ms) |  | Longest time from a new value in the publisher to its use in a receiver. | Number. A unit in the cell is read: ms; s; µs |
| Bandwidth (Hz) |  | Highest frequency in the signal that matters. | Number. A unit in the cell is read: Hz; kHz; MHz; ms, as a period; s, as a period |
| Fastest change (per second) |  | Most the value can change in one second, in the unit. | Number |
| Positive direction |  | What a positive value means. | Text |
| Valid when |  | When the value can be used. | Text |
| Stale after |  | When a value is too old. | Text |
| Value on loss |  | What a receiver uses when the signal is lost. | Text |
| Owner |  | Who answers for the definition. | Text |
| Description |  | What it is, in words. Can hold LaTeX maths. | Text |
| Replaced by |  | On a retired signal, the ID of the one that took its place. | Text |
| Replaces |  | The ID of the retired signal it took the place of. | Text |

### Enum values

One row is one value. The values of each enumeration.

| Column | | What it is | What to write |
|---|---|---|---|
| Signal ID |  | The signal, by its permanent ID. | Text |
| Signal |  | The signal, by name. Enough by itself when only one signal has the name. | Text |
| Value | needed | The raw number. | Whole number |
| Name | needed | What the value is called. | Text |
| Meaning |  | What it says about the aircraft. | Text |
| Reserved |  | Yes for a value nobody may send. | Yes or No |

### LRU types

One row is one LRU type. Hardware that is defined once and can be installed several times.

| Column | | What it is | What to write |
|---|---|---|---|
| ID |  | Permanent ID of the LRU type, such as ICD-LRU-0001. Leave it empty for a new one. | Text |
| Name | needed | Unique name. | Text |
| Manufacturer |  | Who makes it. | Text |
| Part number |  | Part number of the hardware. | Text |
| Revision |  | Revision of the hardware. | Text |

### LRU type ports

One row is one port of an LRU type. What each port of an LRU type can do.

| Column | | What it is | What to write |
|---|---|---|---|
| LRU type | needed | The LRU type, by name or ID. | Text |
| Port | needed | Name of the port, unique in the type. | Text |
| Bus type | needed | Such as CAN or ARINC 429. One the project knows. | Text |
| Variant |  | Such as CAN 2.0B. | Text |
| Direction |  | Which way it can go. | One of: Transmit; Receive; Both |
| Bit rates (bit/s) |  | Every bit rate it supports, with semicolons between. | Several, with ; between |
| Electrical |  | Levels, impedance and the like. | Text |
| Pins |  | Where it is on the connector. | Text |
| Most messages |  | Most messages it can handle, when the hardware sets a limit. | Whole number |
| Shares |  | Ports with the same text here share a resource, so only one of them can be wired. | Text |

### Buses

One row is one bus. Every bus and point-to-point link, discrete and analog ones too.

| Column | | What it is | What to write |
|---|---|---|---|
| ID |  | Permanent ID of the bus, such as ICD-BUS-0001. Leave it empty for a new one. | Text |
| Name | needed | Short unique name: letters, digits, hyphens and underscores. | Text |
| Bus type | needed | Such as CAN, ARINC 429 or Ethernet. One the project knows. | Text |
| In short |  | One line about it. Made from the settings when it is not given. | Text |
| Bit rate (bit/s) |  | The rate that load and timing are worked out with. | Number. A unit in the cell is read: bit/s; kbit/s; Mbit/s |
| Load limit (%) |  | Most of the bus that may be used. | Number. A unit in the cell is read: %; a part of 1 |
| Draft |  | Yes while it is only proposed. | Yes or No |

### Bus settings

One row is one setting. What Connections shows of each bus, one setting to a row.

| Column | | What it is | What to write |
|---|---|---|---|
| Bus | needed | The bus. | Text |
| Setting | needed | Such as Sample point. | Text |
| Value |  | As text, with its unit. | Text |

### LRUs

One row is one LRU. Every LRU that is installed.

| Column | | What it is | What to write |
|---|---|---|---|
| ID |  | Permanent ID of the LRU, such as ICD-DEV-0001. Leave it empty for a new one. | Text |
| Name | needed | Short unique name: letters, digits, hyphens and underscores. | Text |
| Title |  | What it is, in words. | Text |
| Subsystem |  | The subsystem it belongs to, by name. | Text |
| LRU type |  | The LRU type it is one of, by name or ID. | Text |
| Supplier |  | Who supplies it. | Text |
| Hardware part |  | Part number of the hardware. | Text |
| Software part |  | Part number of the software. | Text |
| Assurance level |  | Such as DAL A. | Text |
| Power supply |  | Such as 28 V DC. | Text |
| Typical power |  | With its unit. | Text |
| Maximum power |  | With its unit. | Text |
| Hold-up time |  | How long it runs without power. | Text |
| Power-up time |  | How long until it works. | Text |
| Sampling method |  | How it turns received samples into a value. The ID of a method the project knows, such as zoh. | Text |
| Sampling rate (Hz) |  | How often it samples what it receives. | Number. A unit in the cell is read: Hz; kHz; MHz; ms, as a period; s, as a period |
| Interface revision ID |  | Version 2. The revision of the description it is installed from. | Text |
| Interface |  | Version 2. Its name and label, for the reader. | Text |
| Redundancy group |  | Version 2. What the LRUs that are alike are called together, such as ADC. For people only. | Text |
| Redundancy channel |  | Version 2. Which of them it is, such as L. | Text |

### Ports

One row is one port. The ports of each LRU, and the bus each is wired to.

| Column | | What it is | What to write |
|---|---|---|---|
| LRU | needed | The LRU. | Text |
| Port | needed | Name of the port, unique on the LRU. | Text |
| Bus |  | The bus it is wired to. Empty while it is not wired. | Text |
| Port of the type |  | Which port of the LRU type it is. | Text |
| Role |  | On a link with one transmitter, which end it is. | One of: Transmitter; Receiver |
| Port ID |  | Version 2. Permanent ID of the port in its LRU, such as P2. Only where it is not the one that its place gives. | Text |

### Messages

One row is one message. Named groups of signals. A message has no rate of its own.

| Column | | What it is | What to write |
|---|---|---|---|
| ID |  | Permanent ID of the message, such as ICD-MSG-0142. Leave it empty for a new one. | Text |
| Name | needed | Unique name. | Text |
| Subsystem | needed | The subsystem it belongs to, by name. | Text |
| Description |  | What it is for. | Text |
| Definition revision ID |  | Version 2. The revision of the message definition that it is sent with. Name, subsystem, description, signals and frames are then those of the definition, and are changed there. | Text |
| Interface output ID |  | Version 2. Which output of the description of its publisher it is. | Text |
| End of names in code |  | Version 2. What its names in generated code end with, such as ADC_L. | Text |

### Message signals

One row is one signal in a message. Which signals each message holds, in their order.

| Column | | What it is | What to write |
|---|---|---|---|
| Message ID |  | The message, by its permanent ID. | Text |
| Message |  | The message, by name. Enough by itself when only one message has the name. | Text |
| Signal ID |  | The signal, by its permanent ID. | Text |
| Signal |  | The signal, by name. Enough by itself when only one signal has the name. | Text |

### Requirements

One row is one link. Requirements in another database that a message or a signal answers.

| Column | | What it is | What to write |
|---|---|---|---|
| Message or signal ID | needed | The message or signal, by its permanent ID, or by a name that only one has. | Text |
| Message or signal |  | Its name, for the reader. | Text |
| Requirement ID | needed | The ID it has there. | Text |
| Title |  | What it asks for, in short. | Text |
| Web address |  | Where to read it. | Text |

### Routing

One row is one LRU of a message. Who publishes each message and who receives it.

| Column | | What it is | What to write |
|---|---|---|---|
| Message ID |  | The message, by its permanent ID. | Text |
| Message |  | The message, by name. Enough by itself when only one message has the name. | Text |
| LRU | needed | The LRU. Several with semicolons between are read too. | Several, with ; between |
| Role | needed | Whether it publishes or receives the message. | One of: Publishes; Receives |
| Interface input |  | Version 2. Which need of the description of the receiver takes it, by name or ID. | Text |

### Transmissions

One row is one transmission. Which bus each message is sent on.

| Column | | What it is | What to write |
|---|---|---|---|
| ID |  | Permanent ID of the transmission, such as ICD-PHY-0301. Leave it empty for a new one. | Text |
| Message ID |  | The message, by its permanent ID. | Text |
| Message |  | The message, by name. Enough by itself when only one message has the name. | Text |
| Bus | needed | The bus it is sent on. | Text |
| Note |  | A note of your own. | Text |
| Rate note |  | A note on the rates. | Text |
| Example |  | Yes for one that only shows what it could look like. Load, timing and routing leave it out. | Yes or No |
| Title of an example |  | One line about it. The title of any other is made from its data. | Text |
| Sent from port |  | Version 2. Port of the publisher, by name. | Text |
| Encoding ID |  | Version 2. Which encoding of the message definition it is sent in. | Text |

### Frames

One row is one frame. Every frame, word or datagram as it is on the bus.

| Column | | What it is | What to write |
|---|---|---|---|
| ID |  | Permanent ID of the frame, such as ICD-PHY-0301-F1. Leave it empty for a new one. | Text |
| Transmission ID |  | The transmission it belongs to. The message and the bus say the same. | Text |
| Message ID |  | The message, by its permanent ID. | Text |
| Message |  | The message, by name. Enough by itself when only one message has the name. | Text |
| Bus |  | The bus it is sent on. | Text |
| ID on the bus |  | As a C number, 0x18F or 399. On ARINC 429 the octal label. | Text |
| Short name |  | Tells the frames of one transmission apart. | Text |
| Rate (Hz) | needed | Sent: how often it is sent. | Number. A unit in the cell is read: Hz; kHz; MHz; ms, as a period; s, as a period |
| Payload (bytes) |  | Size of what it carries. | Whole number |
| Jitter (ms) |  | How late it can be queued after its period starts. | Number. A unit in the cell is read: ms; s; µs |
| Priority |  | Order on a CAN bus, lowest first, while there is no ID. | Whole number |
| Signals |  | IDs of the signals it carries, with semicolons between. Needed only when a transmission has several frames. | Several, with ; between |
| Positions in |  | What the positions of its fields count. | One of: Bits; Bytes |
| Layout length |  | How many of them it has. | Whole number |
| First position |  | The number the first one is shown with, 0 or 1. Start on the sheet Frame fields counts from this. | Whole number |
| Byte order |  | Of a value that spans several bytes. | One of: Little-endian; Big-endian |
| Bit 0 is |  | Which end of its byte the first bit is at. | One of: Least significant; Most significant |
| Name in code |  | Name of the frame in generated code. | Text |
| Size in code (bytes) |  | Size of the buffer in generated code. | Whole number |
| ID in code |  | ID that generated code writes with the frame. | Text |
| Definition frame ID |  | Version 2. The frame of the message definition that it is. Every other value in the row is then one that this LRU has set for itself, and an empty one is as in the definition. | Text |
| Positions per row |  | Version 2. How many positions a row of the drawing has. | Whole number |
| Heavy line every |  | Version 2. How many positions lie between two heavy lines. 0 for none. | Whole number |
| Highest on the left |  | Version 2. Whether each row begins with its highest position. | Yes or No |
| Left heading |  | Version 2. Text above the drawing, on the left. | Text |
| Right heading |  | Version 2. Text above the drawing, on the right. | Text |
| Note on the drawing |  | Version 2. Text under the drawing. | Text |

### Frame fields

One row is one field. Where each value is in its frame. Several rows with one start and length are values packed in one field.

| Column | | What it is | What to write |
|---|---|---|---|
| Frame ID |  | The frame, by its permanent ID. The message, the bus and the ID on the bus do instead when only one frame fits. | Text |
| Message ID |  | The message, by its permanent ID. | Text |
| Message |  | The message, by name. Enough by itself when only one message has the name. | Text |
| Bus |  | The bus the frame is on. | Text |
| ID on the bus |  | Tells the frames of one message on one bus apart. | Text |
| Signal ID |  | The signal, by its permanent ID. | Text |
| Signal |  | The signal, by name. Enough by itself when only one signal has the name. | Text |
| Field |  | Name of the field. The name of the signal when it is not given. | Text |
| Short mark |  | The few letters drawn in the layout. | Text |
| Start | needed | First position, counted as the frame says. | Whole number |
| Length | needed | How many positions it takes. | Whole number |
| Raw type |  | Type of the raw number. | One of: u8; u16; u32; u64; i8; i16; i32; i64; float; double |
| Scale |  | Sent: the resolution of the encoding, the engineering value of one raw count. | Number |
| Offset |  | Engineering value of raw zero. | Number |
| Unit in code |  | The unit as generated code writes it. | Text |
| Name in code |  | Name in generated code. | Text |
| Type in code |  | Type of the engineering value in generated code. | Text |
| Value start bit |  | First bit of the value from the start of the payload, when it is not that of the field. | Whole number |
| Value bit length |  | Bits of the value, when they are not those of the field. | Whole number |
| Invalid counts |  | Raw counts that say the value is not valid, with semicolons between. | Several, with ; between |
| Reserved counts |  | Raw counts nobody sends, such as 250..255, with semicolons between. | Several, with ; between |
| Detail |  | The line under the layout. | Text |
| Colour |  | Version 2. Colour in the drawing, such as #6fb1ff. | Text |

### Software

One row is one mapping. The variable each LRU keeps a signal in.

| Column | | What it is | What to write |
|---|---|---|---|
| LRU | needed | The LRU whose software it is. | Text |
| Signal ID |  | The signal, by its permanent ID. | Text |
| Signal |  | The signal, by name. Enough by itself when only one signal has the name. | Text |
| Variable |  | Name of the variable. | Text |
| Type |  | Type of the variable. | Text |
| Unit |  | Version 2. What the variable is in. Without one it is in the unit of the signal. | Text |
| Requirement |  | ID of the software requirement. | Text |
| Simulation signal |  | The signal in the simulation that stands in for it. | Text |
| Source message ID |  | Version 2. Which message brings the value, where the LRU has a variable for each source. | Text |
| Source LRU |  | Version 2. Who sends that message, for the reader. | Text |
| Frame ID |  | Version 2. The frame or analog channel that the variable is for, or “not assigned” where nobody has chosen one. Empty: the row is applied where the signal has one path. | Text |
| Port |  | Version 2. The port at which the LRU receives that frame. Empty for a value that it sends. | Text |

### Connectors

One row is one connector. The connectors of each LRU.

| Column | | What it is | What to write |
|---|---|---|---|
| LRU | needed | The LRU. | Text |
| Connector | needed | Such as J1. | Text |
| Connector type | needed | ID or name of a connector type the project knows, such as DE-9. | Text |
| Contacts | needed | What the LRU side has. | One of: Pins; Sockets |

### Pins

One row is one contact. What is on each contact.

| Column | | What it is | What to write |
|---|---|---|---|
| LRU | needed | The LRU. | Text |
| Connector | needed | Such as J1. | Text |
| Contact | needed | Number or letter of the contact. | Text |
| Signal |  | Name of what is on it. | Text |
| Interface |  | The bus or link it is part of. | Text |
| Direction |  | Such as In, Out or In / out. | Text |
| Wire |  | Kind of wire. | Text |
| Goes to |  | Where the wire ends. | Text |

### Discretes

One row is one discrete. Signals with a wire of their own that is either at ground or open.

| Column | | What it is | What to write |
|---|---|---|---|
| Bus | needed | The discrete link. It has to be on the sheet Buses or in the project. | Text |
| From | needed | The LRU that sets it. | Text |
| To | needed | The LRU that reads it. | Text |
| ID |  | Permanent ID of the discrete, such as ICD-DSC-0001. Leave it empty for a new one. | Text |
| Name | needed | Unique name. | Text |
| Type |  | Such as Open / ground. | Text |
| True is | needed | Level that says true. | One of: Ground; Open |
| Source unpowered is | needed | Level while the source has no power. | One of: Ground; Open |
| Pins |  | From where to where it is wired. | Text |
| True means |  | In words. | Text |
| False means |  | In words. | Text |

### Discrete settings

One row is one setting. The electrical figures of both ends of a discrete link.

| Column | | What it is | What to write |
|---|---|---|---|
| Bus | needed | The discrete link. | Text |
| End | needed | Which end it is about. | One of: Source; Receiver |
| Setting | needed | Such as Debounce. | Text |
| Value |  | As text, with its unit. | Text |

### Analog channels

One row is one analog channel. One signal on one pair of wires.

| Column | | What it is | What to write |
|---|---|---|---|
| ID |  | Permanent ID of the channel, such as ICD-PHY-0308-A1. Leave it empty for a new one. | Text |
| Transmission ID |  | The transmission it belongs to. The message and the link say the same. | Text |
| Message ID |  | The message, by its permanent ID. | Text |
| Message |  | The message, by name. Enough by itself when only one message has the name. | Text |
| Bus |  | The analog link. | Text |
| Signal ID |  | The signal, by its permanent ID. | Text |
| Signal |  | The signal, by name. Enough by itself when only one signal has the name. | Text |
| Carried as | needed | What the wire carries. | One of: Voltage; Current |
| Description |  | In words. Can hold LaTeX maths. | Text |
| Low value |  | First point of the straight line, in the unit of the signal. | Number |
| Low on the wire |  | The same point in V or mA. | Number |
| High value |  | Second point, in the unit of the signal. | Number |
| High on the wire |  | The same point in V or mA. | Number |
| Cable |  | Type, length, and where the shield is grounded. | Text |
| Name in code |  | Name in generated code. | Text |

### Analog ends

One row is one end of a channel. The source and every receiver of each analog channel.

| Column | | What it is | What to write |
|---|---|---|---|
| Channel ID | needed | The analog channel. | Text |
| End | needed | Which end it is. | One of: Source; Receiver |
| LRU | needed | The LRU at this end. | Text |
| Port |  | Name of its port. | Text |
| Kind | needed | Whether a converter is at this end. | One of: Converter; Direct |
| Wiring | needed | How it is wired. | One of: Single-ended; Differential |
| Description |  | In words. | Text |
| Range low |  | At the pins, in V or mA. | Number |
| Range high |  | At the pins, in V or mA. | Number |
| Converter bits |  | Bits of the converter. | Whole number |
| Converter coding |  | How it counts. | One of: Unsigned; Two’s complement |
| Converter part |  | Which converter it is. | Text |
| Connector |  | Such as J4. | Text |
| High pin |  | Contact of the high wire. | Text |
| Low pin |  | Contact of the low wire. | Text |
| Shield pin |  | Contact of the shield. | Text |
| Filter |  | Kind of filter. | One of: No filter; Butterworth; Other |
| Filter order |  | Order of the filter. | Whole number |
| Lowest temperature (°C) |  | Lowest operating temperature. | Number |
| Highest temperature (°C) |  | Highest operating temperature. | Number |
| Errors stated at (°C) |  | Temperature that the errors are stated at. | Number |
| Output rate (Hz) |  | How often a source converts a new value. | Number. A unit in the cell is read: Hz; kHz; MHz; ms, as a period; s, as a period |
| Held to the range |  | Whether a source limits its output to the range of the signal. | Yes or No |
| When unpowered |  | What the pins of a source do then. | One of: Zero; Open |
| Sample rate (Hz) |  | How often a receiver converts it. | Number. A unit in the cell is read: Hz; kHz; MHz; ms, as a period; s, as a period |
| Conversion started by |  | What starts a conversion in a receiver. | One of: Its own schedule; Software |
| Channels in the scan |  | 1 when the converter is not shared. | Whole number |
| With the wire open |  | What a receiver reads then. | One of: Low; High; Floating |
| Invalid below |  | In V or mA. | Number |
| Invalid above |  | In V or mA. | Number |
| What it does then |  | What a receiver does with an invalid value. | Text |

### Analog figures

One row is one figure. Figures of analog channels that come with a source: impedances, errors, delays.

| Column | | What it is | What to write |
|---|---|---|---|
| Channel ID | needed | The analog channel. | Text |
| End | needed | What it is about. | One of: Source; Receiver; Cable |
| LRU |  | The LRU at this end. Empty for the cable. | Text |
| Figure | needed | Which figure it is. | One of: Impedance (ohm); Compliance voltage (V); Sense resistor (ohm); Cable resistance (ohm); Offset; Gain; Linearity; Differential non-linearity; Reference; Noise, RMS; Offset drift; Gain drift; Reference drift; Effective number of bits; Filter cutoff (Hz); Required attenuation (dB); Filter delay (ms); Response (ms); Transfer (ms); Conversion (ms); Settling (ms); Multiplexer settling (ms); Acquisition (ms) |
| Value | needed | The figure. For a delay, the longest. | Number |
| Nominal |  | For a delay, the usual one. | Number |
| Unit |  | Of an error. The other figures have theirs in the name. | One of: LSB; %FS; ppmFS; V or mA; LSB/°C; ppmFS/°C; V or mA per °C |
| Basis | needed | How it is known. | One of: Datasheet; Measured; Assumed |
| Reference |  | Document, test report or reason. | Text |

### Message definitions

Version 2. One row is one revision of a message definition. What a message is, where several LRUs send it or it has revisions. Other messages are only on the sheet Messages.

| Column | | What it is | What to write |
|---|---|---|---|
| Definition ID |  | Permanent ID of the message definition, such as ICD-DEF-0001. Its revisions have the same. Leave it empty for a new one. | Text |
| Revision ID |  | Permanent ID of the revision, such as ICD-DEF-0001-R1. Leave it empty for a new one. | Text |
| Revision | needed | What people call the revision, such as 1.2. Unique in its record. | Text |
| Name | needed | Name in this revision. | Text |
| Subsystem | needed | The subsystem it belongs to, by name. | Text |
| Description |  | What it is for. | Text |
| State |  | A released revision is never changed by an import. A new one is taken as released only when it is exactly what its checksum was made for. | One of: Working; Released |
| Released by |  | Who released it. | Text |
| Released on |  | The date. | Text |
| Checksum |  | Made by the workbench when it was released. Leave it as it is. | Text |
| Based on |  | The revision it was made from, by ID or by its label. A new revision without an ID begins as a copy of it. | Text |

### Definition signals

Version 2. One row is one signal in a message definition. Which signals each revision holds, in their order.

| Column | | What it is | What to write |
|---|---|---|---|
| Revision ID | needed | The revision of the message definition, by its permanent ID. Another revision or a new one can also be named as "AirData_Status 1.3". | Text |
| Message definition |  | Its name and label, for the reader. | Text |
| Signal ID |  | The signal, by its permanent ID. | Text |
| Signal |  | The signal, by name. Enough by itself when only one signal has the name. | Text |

### Definition requirements

Version 2. One row is one link. Requirements in another database that a message definition answers.

| Column | | What it is | What to write |
|---|---|---|---|
| Revision ID | needed | The revision of the message definition, by its permanent ID. Another revision or a new one can also be named as "AirData_Status 1.3". | Text |
| Message definition |  | Its name and label, for the reader. | Text |
| Requirement ID | needed | The ID it has there. | Text |
| Title |  | What it asks for, in short. | Text |
| Web address |  | Where to read it. | Text |

### Definition frames

Version 2. One row is one frame of a message definition. How each revision is put on a bus. An encoding is one way of doing that, with one or more frames.

| Column | | What it is | What to write |
|---|---|---|---|
| Revision ID | needed | The revision of the message definition, by its permanent ID. Another revision or a new one can also be named as "AirData_Status 1.3". | Text |
| Message definition |  | Its name and label, for the reader. | Text |
| Encoding ID |  | Permanent ID of the encoding, such as ICD-DEF-0001-E1. Needed only when there are several. | Text |
| Encoding |  | What the encoding is called. | Text |
| Definition frame ID |  | Permanent ID of the frame, such as ICD-DEF-0001-E1-F1. Leave it empty for a new one. | Text |
| ID on the bus |  | As a C number, 0x18F or 399. On ARINC 429 the octal label. | Text |
| Short name |  | Tells the frames of one transmission apart. | Text |
| Rate (Hz) | needed | Sent: how often it is sent. | Number. A unit in the cell is read: Hz; kHz; MHz; ms, as a period; s, as a period |
| Payload (bytes) |  | Size of what it carries. | Whole number |
| Jitter (ms) |  | How late it can be queued after its period starts. | Number. A unit in the cell is read: ms; s; µs |
| Priority |  | Order on a CAN bus, lowest first, while there is no ID. | Whole number |
| Signals |  | IDs of the signals it carries, with semicolons between. Needed only when a transmission has several frames. | Several, with ; between |
| Positions in |  | What the positions of its fields count. | One of: Bits; Bytes |
| Layout length |  | How many of them it has. | Whole number |
| First position |  | The number the first one is shown with, 0 or 1. Start on the sheet Frame fields counts from this. | Whole number |
| Byte order |  | Of a value that spans several bytes. | One of: Little-endian; Big-endian |
| Bit 0 is |  | Which end of its byte the first bit is at. | One of: Least significant; Most significant |
| Name in code |  | Name of the frame in generated code. | Text |
| Size in code (bytes) |  | Size of the buffer in generated code. | Whole number |
| ID in code |  | ID that generated code writes with the frame. | Text |
| Positions per row |  | How many positions a row of the drawing has. | Whole number |
| Heavy line every |  | How many positions lie between two heavy lines. 0 for none. | Whole number |
| Highest on the left |  | Whether each row begins with its highest position. | Yes or No |
| Left heading |  | Text above the drawing, on the left. | Text |
| Right heading |  | Text above the drawing, on the right. | Text |
| Note on the drawing |  | Text under the drawing. | Text |

### Definition fields

Version 2. One row is one field. Where each value is in a frame of a message definition.

| Column | | What it is | What to write |
|---|---|---|---|
| Revision ID | needed | The revision of the message definition, by its permanent ID. Another revision or a new one can also be named as "AirData_Status 1.3". | Text |
| Message definition |  | Its name and label, for the reader. | Text |
| Definition frame ID |  | The frame. Needed only when the revision has several. | Text |
| Signal ID |  | The signal, by its permanent ID. | Text |
| Signal |  | The signal, by name. Enough by itself when only one signal has the name. | Text |
| Field |  | Name of the field. The name of the signal when it is not given. | Text |
| Short mark |  | The few letters drawn in the layout. | Text |
| Start | needed | First position, counted as the frame says. | Whole number |
| Length | needed | How many positions it takes. | Whole number |
| Raw type |  | Type of the raw number. | One of: u8; u16; u32; u64; i8; i16; i32; i64; float; double |
| Scale |  | Sent: the resolution of the encoding, the engineering value of one raw count. | Number |
| Offset |  | Engineering value of raw zero. | Number |
| Unit in code |  | The unit as generated code writes it. | Text |
| Name in code |  | Name in generated code. | Text |
| Type in code |  | Type of the engineering value in generated code. | Text |
| Value start bit |  | First bit of the value from the start of the payload, when it is not that of the field. | Whole number |
| Value bit length |  | Bits of the value, when they are not those of the field. | Whole number |
| Invalid counts |  | Raw counts that say the value is not valid, with semicolons between. | Several, with ; between |
| Reserved counts |  | Raw counts nobody sends, such as 250..255, with semicolons between. | Several, with ; between |
| Detail |  | The line under the layout. | Text |
| Colour |  | Colour in the drawing, such as #6fb1ff. | Text |

### Interfaces

Version 2. One row is one revision of a description. What a kind of LRU sends and needs.

| Column | | What it is | What to write |
|---|---|---|---|
| Interface ID |  | Permanent ID of the interface, such as ICD-IFC-0001. Its revisions have the same. Leave it empty for a new one. | Text |
| Revision ID |  | Permanent ID of the revision, such as ICD-IFC-0001-R1. Leave it empty for a new one. | Text |
| Revision | needed | What people call the revision, such as 1.2. Unique in its record. | Text |
| Name | needed | Name in this revision. | Text |
| Description |  | What it is for. | Text |
| LRU types |  | The hardware it runs on, by ID or name, with semicolons between. | Several, with ; between |
| State |  | A released revision is never changed by an import. A new one is taken as released only when it is exactly what its checksum was made for. | One of: Working; Released |
| Released by |  | Who released it. | Text |
| Released on |  | The date. | Text |
| Checksum |  | Made by the workbench when it was released. Leave it as it is. | Text |
| Based on |  | The revision it was made from, by ID or by its label. A new revision without an ID begins as a copy of it. | Text |

### Interface outputs

Version 2. One row is one output. What an LRU with the description sends.

| Column | | What it is | What to write |
|---|---|---|---|
| Revision ID | needed | The revision of the description, by its permanent ID. Another revision or a new one can also be named as "AirData_Status 1.3". | Text |
| Interface |  | Its name and label, for the reader. | Text |
| Output ID |  | Permanent ID of the output, such as ICD-IFC-0001-O1. Leave it empty for a new one. | Text |
| Definition revision ID | needed | The revision of the message definition that it sends. | Text |
| Message |  | Its name and label, for the reader. | Text |
| Required | needed | Yes when every LRU with the description has to send it. | Yes or No |
| Ports |  | Ports of the LRU type where it can be sent, with semicolons between. | Several, with ; between |
| Encodings |  | IDs of the encodings that can be used, the usual one first. | Several, with ; between |
| Each LRU can set |  | What an LRU can set for itself. | Several, with ; between: Frame ID; Rate; Layout |

### Interface inputs

Version 2. One row is one input. What an LRU with the description reads.

| Column | | What it is | What to write |
|---|---|---|---|
| Revision ID | needed | The revision of the description, by its permanent ID. Another revision or a new one can also be named as "AirData_Status 1.3". | Text |
| Interface |  | Its name and label, for the reader. | Text |
| Input ID |  | Permanent ID of the need, such as ICD-IFC-0001-I1. Leave it empty for a new one. | Text |
| Input | needed | What it is called, such as Air data 1. | Text |
| Accepts |  | Every definition revision it can read, by ID, with semicolons between. | Several, with ; between |
| Required | needed | Yes when it has to have a source. | Yes or No |
| Ports |  | Ports of the LRU type where it can arrive, with semicolons between. | Several, with ; between |

### Receiver paths

Version 2. One row is one path. Which transmission a receiver takes, and at which port. Without any, the wiring decides.

| Column | | What it is | What to write |
|---|---|---|---|
| Message ID |  | The message, by its permanent ID. | Text |
| Message |  | The message, by name. Enough by itself when only one message has the name. | Text |
| LRU | needed | The LRU that receives it. | Text |
| Transmission ID | needed | The transmission. | Text |
| Port | needed | Port of the receiver, by name. | Text |

## What a spreadsheet does not hold

- Definitions of bus types, connector types and sampling methods that the project made itself. A file may use those the project it is read into has.
- Places on Topology, colours, and how a layout is drawn. A message definition that several LRUs send does come with its drawing and colours.
- What generated requirement IDs call an LRU or a bus.
- A layout from an earlier version that belongs to no frame.
- What a unit needs by its own description (slowest rate, time-out, enough resolution), the ID that it is strapped to, and why the ports of released hardware were changed. A project that has them keeps them.
- Flight software variables of discretes. A project that has them keeps them. The CSV of Signal bindings has them.
- The hardware that a description says once: which part of it an LRU uses, and why a value differs. The sheets show the whole values of each LRU. A project that has it keeps it.
- Which library package a record came from. A project that has it already keeps it.
- Commits, releases, approvals, accepted warnings and who changed what.
- Software endpoints, signal bindings and configurations. Only the variables of Flight software are on the sheet Software. A project that has them keeps them.
- Receivers of a message that is not completely defined, or does not reach them. A project that has them keeps them.
- IDs that are not of the form the project gives, such as P-12. An import makes a new one.

<!-- end of columns -->
