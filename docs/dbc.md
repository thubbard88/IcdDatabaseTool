# DBC files

A DBC file describes the messages of one CAN network. **Import DBC** on Connections compares such a file with one CAN or CAN FD bus of the project and takes over what you choose. **Export DBC** on a bus writes one, from the working copy or from a baseline.

It is the import of a network, not of one LRU. It needs a CAN or CAN FD bus that is in the project already, and makes none. A node that you take over becomes an installed LRU, without an [LRU description](redundant-lrus.md): no node can be brought in as one, and Descriptions has no way in for a DBC file.

A DBC file holds less than an ICD, and in some places other things. This page says how one is mapped onto the other, and what is left out. Two rules hold throughout:

- **Nothing is dropped in silence.** What is not taken over is listed with its line number, on import, or with the name of the record, on export.
- **Nothing is invented.** What the file does not say stays as the project has it, or stays open.

## What becomes what

| In the DBC file | In the workbench |
|---|---|
| `BU_`, a node | An LRU with a port on the bus. Its comment is the title of the LRU |
| `BO_`, a message | A message, put on the bus with one frame. The ID is the address of the frame, and the length its payload. Bit 31 of the ID says that it has 29 bits |
| The sender in `BO_` | The LRU that publishes the message. `Vector__XXX` stands for nobody, and the publisher stays open |
| Receivers in `SG_` | LRUs that are receivers of the message, where it is available to them: completely defined, accepted by their description and wired to them. The cycle time and the factors of the file define how often and in what steps it is sent, and are not taken as what is required. So the required rate and resolution of a new signal stay open, and are unassessed. The receivers of a message without a cycle time are listed with what is missing, and not made |
| `SG_`, a signal | A signal in the catalogue, and a field in the layout of the frame with its raw type, scale and offset |
| Minimum, maximum and unit | Range and unit of the signal. `[0\|0]` means that none is given |
| `SIG_VALTYPE_` | The raw type `float` or `double` |
| `VAL_`, `VAL_TABLE_` | The values of an enumeration. A text that cannot be a name in code gets a name made from it, and stays as its meaning |
| `CM_` | The description of the message or signal |
| `GenMsgCycleTime` | The rate of the frame, as 1000 divided by the milliseconds. The default of the attribute counts |
| `VFrameFormat` | Whether the frame is a CAN FD frame |
| `SystemMessageLongSymbol` and the two like it | The whole name, where it has more than 32 characters |
| `IcdDevice`, `IcdFrame`, `IcdSignal` | Our own attributes, with permanent IDs. An export writes them so that an import finds the same records again |

**The type of a new signal** follows from the file: an enumeration when it has named values and neither factor nor offset, a Boolean when it is a single unsigned bit without a unit, an unsigned integer when it is unsigned with neither factor nor offset, and otherwise a floating-point number.

**Byte order.** Intel order (`@1`) becomes a layout that is little-endian with bit 0 the least significant of its byte. Motorola order (`@0`) becomes one that is big-endian with bit 0 the most significant. In a DBC file the start bit of a Motorola signal is its most significant bit, counted from the least significant bit of each byte, so the number in the file is not the one in the layout. Import and export compare the bits themselves, never these numbers. A value inside one byte is the same in both.

## What stays open

A DBC file does not have these, so an import never fills them in, and Checks shows what is missing:

- the rate, resolution, delay and end-to-end limit that a signal **needs**. The cycle time says how often a frame is sent, which is something else;
- the rate of a frame without a cycle time. It is stored as 0 Hz, which Checks reports as an error until you set it;
- the priority of a frame. On CAN the ID alone decides the order on the bus;
- the range of a signal with `[0|0]`, and the publisher of a message without a sender;
- the names of ports. An LRU that gets a new port has it named after the bus.

## What an import cannot represent

**A message is left out as a whole** when part of it has no place in a layout. Half a message would look like a whole one. This is so for:

- multiplexed signals (`M`, `m0`, `SG_MUL_VAL_`): a layout has one meaning for every bit;
- a message with values over several bytes in both Intel and Motorola order: a layout has one byte order;
- signals that overlap, go past the end of the message, or have a factor of zero, no bits or more than 64;
- an ID that is too large, one that is in the file twice (the first one is read), or one of the other length: a bus here has 11-bit or 29-bit IDs, not both;
- CAN FD frames, and more than 8 bytes, on a classic CAN bus.

Such a message is still on the real bus. The load and the free IDs that the workbench shows do not count it, and the preview says so.

These lines are listed and not used, and the message they belong to is taken over all the same: attributes other than those above, value tables that no signal uses, names of values of a signal that is a number, second senders (`BO_TX_BU_`), receivers of only some signals of a message (an LRU here is a receiver of all of it), signal groups, environment variables, signal types, bit timing, and the comment on the network. Bit rates in the file are compared with those of the bus and never change it.

## How records are found

By the **frame ID** first, since that is what a receiver goes by. Then a frame is found by its permanent ID, when the file has it and the name agrees, and then by its name. Signals are found in the message by permanent ID and then by name. LRUs are found by name, where `FCC-A` and `FCC_A` count as the same.

**Where several LRUs send one message definition**, each has a message of its own, and the frame ID says whose it is. The file may call it by the name of the message alone, or with the LRU added, as an export does. On a bus where none of them has the ID yet, it is that of the LRU that sends it in the file.

So importing a file again changes nothing, and a new version of it changes only what is different. Permanent IDs stay. What the project has and the file does not stays too: an import deletes nothing.

## What you decide

The preview changes nothing. Each of these is a conflict, and the import cannot be applied until you have decided it. Any message or node can also be left out.

| Conflict | You can |
|---|---|
| The ID has another message name in the project | Keep the name, or take the new one |
| The name has another ID on this bus | Give the message the new ID |
| The project has a message of that name elsewhere | Send the same message on this bus too, or make another one |
| The project has a signal of that name in another message | Use the same signal, or make another one |
| Signals of one name have different named values | Make them separate signals, each named after its message |
| The definition of a signal is fixed, by a commit or a baseline, and the file has another | Replace the signal by a new one, or keep it and take only its place and scale |
| A signal needs bits of a field that is only in the project | Take that field out of the frame |
| The project has another publisher | Change it, or keep it |
| The LRU has no port on the bus, but free ones that fit | Wire one of them, add one, or leave it |
| The file changes a message definition that other LRUs send too, or that a description names | Change it for all of them, or leave the message out |
| Several LRUs could be the node | Say which one it is |
| Classic frames, on a CAN FD bus | Take them as CAN FD frames |

**A rate or an ID that differs is set for the one LRU**, without a question, where its description lets it have its own. The preview says so. Elsewhere it belongs to the definition.

**A released definition is never changed.** A message that would change one is left out, with the reason, and the rest of the file can still be taken over. Make a new revision first. The same goes for two messages of the file that share a definition in the project and differ in the file: the first one counts, and the other is left out.

In most of these you can also leave the message out. Signals of one name in several messages with nothing against it also become separate signals, named after their messages, because a DBC file cannot say that they are the same one.

It is all applied as one edit, which Undo takes back.

## Receivers

The preview lists under **Receivers named by the file** every receiver of each message. Those that can be made are ticked: untick one to leave it out, or press **Take none**. The button that applies the import says how many are made. Two nodes that are one LRU are one receiver, and a node that could be two LRUs is asked about. One that cannot be made says why, such as a node that is left out or an LRU that the message does not reach. Nothing is made before you apply the import. A cycle time never becomes a required rate.

## What an export leaves out

A DBC file has no place for the needs of a signal, end-to-end limits, requirements, software variables, jitter, priority or wiring. Beyond that, the export names each record it cannot write:

- a frame without an ID or a length, or with fields that overlap or go past its end;
- a field whose encoding or byte order is not recorded;
- a rate that is not a whole number of milliseconds. The message is written without a cycle time;
- the counts that mean invalid or reserved.

Names become letters, digits and underscores, and at most 32 characters; the whole name goes into the attribute. Where several LRUs send one message definition, each message is named after its LRU as in generated code: `AirData_Status_ADC_L`. When two frames on the bus still have the same name, the later ones get their ID added: `Display_Alive_402`. With several publishers the first is the sender, and all are in `BO_TX_BU_`.

Files are written in Windows-1252, as other tools expect. Characters that it does not have become question marks, and the export says which. An import reads UTF-8 where the file is that, and otherwise Windows-1252.

## How it was tested

The Python packages [cantools](https://github.com/cantools/cantools) 40.7.1 and [canmatrix](https://github.com/ebroecker/canmatrix) 1.3.3 read the example files in `test/fixtures/dbc`, one of them exported by the workbench. They agree with each other and with the workbench on every message and signal. cantools also encoded frames from these files, and the workbench finds the same counts and values in the bytes. `vectors.json` keeps the results, so the tests need no Python; `vectors.py` makes it again.

The files are our own and small. Files from other tools have not been tried.
