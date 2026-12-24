# Spreadsheets

An ICD can leave the workbench as an Excel workbook or as CSV files, be changed in a spreadsheet program, and come back. A workbook that never came from here can be read too, with its own sheets and headings.

**Baselines and export** has the panel **Spreadsheet** with the exports and **Import spreadsheet**. The import is also in the Command Palette, and on the first screen of an empty project.

Two rules hold throughout:

- **Nothing is made up.** A cell that is missing or cannot be read is listed with its sheet, row and column. The value stays as the project has it, or stays open.
- **Nothing happens before you apply it.** The import shows every row first: new, changed, in conflict, left out or without a change. Applying is all or nothing, and one Undo takes it back. Commits and baselines are not touched.

Files to look at:

- [icd-example.xlsx](examples/icd-example.xlsx): the example project, with several buses.
- [icd-template.xlsx](examples/icd-template.xlsx): every sheet and column, empty, and a sheet that explains them. The import has a button that saves it.
- [legacy.xlsx](../test/fixtures/sheets/legacy.xlsx): an older workbook of the kind people keep, with most of the mistakes described below. All of it is invented.

## The format

This is version 1. A workbook has one sheet for each kind of record, with the headings in row 1, and in front a sheet **ICD** that says what the file is: the version of the format, whether it is the working copy or a baseline, the revision, and for a baseline its release and checksum. A file of a later version than the workbench knows is refused.

The CSV export is one file for each sheet, named after it, such as `Frame_fields.csv`, in UTF-8. On import, choose all the files at once, or only those that matter. Commas, semicolons and tabs are recognised as separators. A file that is not UTF-8 is read as Windows-1252, and the screen says so: check characters such as ° and µ.

A sheet or a column can be missing, and the order of both does not matter.

## What a cell says

| In the file | What happens |
|---|---|
| The column is not there | Nothing. The project keeps its value |
| The cell is empty | Nothing. The project keeps its value, and the row says so |
| `(none)` | The value is taken away |
| Anything else | It becomes the value, or it is listed as unreadable and the value stays |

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
| The name is in the project with another ID | say that it is that record, or leave it out |
| Several records have the name | say which it is |
| Something else had the ID before | give it a new ID |
| A signal differs in what is fixed, because it is committed or in use | replace it with a new signal, keep the definition of the project, or leave it out |
| A signal has another unit | take the unit and the numbers of the file, keep those of the project, or leave it out |
| A message has another publisher | take the publisher of the file, or keep the one there is |

The layout of a frame is taken as a whole or not at all. If one of its fields overlaps another, goes past the end or names a signal that is not there, the layout stays as it was, and the fields are listed with the reason. The byte order and the way bits are numbered are never assumed: if the file does not say, they stay open.

An import does not move a transmission to another bus, and does not change the protocol of a bus that is there.

## A workbook with other headings

The second step shows every sheet, what it would be read as, and what each column would be read as, with the first value in it. Common headings are recognised. The row with the headings can be further down, below a title.

- **One table that holds several things**, such as signals with their message, frame ID and start bit, can be read several times: once as Signals, once as Message signals, once as Frame fields and so on. **Read this sheet as something else too** adds a reading.
- **What the table does not say**, such as the bus that all of it is on, can be given once for every row under **The same for every row**.
- **What is not read** is listed: columns, sheets, rows above the headings, merged cells.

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
| Resolution |  | Smallest step, in the unit. | Text |
| Accuracy |  | Largest error allowed at the receiver, plus or minus, in the unit. | Number |
| Update rate (Hz) |  | How often a receiver needs a new value. | Number. A unit in the cell is read: Hz; kHz; MHz; ms, as a period; s, as a period |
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

One row is one setting. What the Buses screen shows of each bus, one setting to a row.

| Column | | What it is | What to write |
|---|---|---|---|
| Bus | needed | The bus. | Text |
| Setting | needed | Such as Sample point. | Text |
| Value |  | As text, with its unit. | Text |

### LRUs

One row is one LRU. Every device that is installed.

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

### Ports

One row is one port. The ports of each LRU, and the bus each is wired to.

| Column | | What it is | What to write |
|---|---|---|---|
| LRU | needed | The LRU. | Text |
| Port | needed | Name of the port, unique on the LRU. | Text |
| Bus |  | The bus it is wired to. Empty while it is not wired. | Text |
| Port of the type |  | Which port of the LRU type it is. | Text |
| Role |  | On a link with one transmitter, which end it is. | One of: Transmitter; Receiver |

### Messages

One row is one message. Named groups of signals. A message has no rate of its own.

| Column | | What it is | What to write |
|---|---|---|---|
| ID |  | Permanent ID of the message, such as ICD-MSG-0142. Leave it empty for a new one. | Text |
| Name | needed | Unique name. | Text |
| Subsystem | needed | The subsystem it belongs to, by name. | Text |
| Description |  | What it is for. | Text |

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
| Rate (Hz) | needed | How often it is sent. | Number. A unit in the cell is read: Hz; kHz; MHz; ms, as a period; s, as a period |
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
| Scale |  | Engineering value of one raw count. | Number |
| Offset |  | Engineering value of raw zero. | Number |
| Unit in code |  | The unit as generated code writes it. | Text |
| Name in code |  | Name in generated code. | Text |
| Type in code |  | Type of the engineering value in generated code. | Text |
| Value start bit |  | First bit of the value from the start of the payload, when it is not that of the field. | Whole number |
| Value bit length |  | Bits of the value, when they are not those of the field. | Whole number |
| Invalid counts |  | Raw counts that say the value is not valid, with semicolons between. | Several, with ; between |
| Reserved counts |  | Raw counts nobody sends, such as 250..255, with semicolons between. | Several, with ; between |
| Detail |  | The line under the layout. | Text |

### Software

One row is one mapping. The variable each LRU keeps a signal in.

| Column | | What it is | What to write |
|---|---|---|---|
| LRU | needed | The LRU whose software it is. | Text |
| Signal ID |  | The signal, by its permanent ID. | Text |
| Signal |  | The signal, by name. Enough by itself when only one signal has the name. | Text |
| Variable |  | Name of the variable. | Text |
| Type |  | Type of the variable. | Text |
| Requirement |  | ID of the software requirement. | Text |
| Simulation signal |  | The signal in the simulation that stands in for it. | Text |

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

## What a spreadsheet does not hold

- Definitions of bus types, connector types and sampling methods that the project made itself. A file may use those the project it is read into has.
- Colours, places on the connectivity diagram and how a layout is drawn.
- What generated requirement IDs call an LRU or a bus.
- A layout from an earlier version that belongs to no frame.
- Commits, releases, approvals, accepted warnings and who changed what.
- Message definitions that several LRUs send or that have revisions, interfaces, redundant groups, and which source or port an input is for. A project that has any of these is not exported, and the message says what it is. An import leaves such messages and LRUs as they are, and lists their rows under **Not taken over from the file**.

<!-- end of columns -->
