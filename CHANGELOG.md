# Changes

## Not released yet

- A signal carried by messages with different publishers: its requirements, proposed software names and the headings in the PDF delay breakdown name every publisher. They named only that of the first message. The IDs of these requirements stay and stand for the same statements. For such signals the text or allocation of HLR 020 to 070 and 100 changes, so compare a stored or exported copy with the new text. Software names already filled in are kept.

## 0.0.18

- A project can be kept in a PostgreSQL database instead of a folder, for several people at once and for queries with SQL. JSON files stay the default. **Copy Project** takes a project from one to the other, with its history. See [docs/database.md](docs/database.md).
- **Bus types** on Buses: a project can define its own kinds of bus, such as TTP, starting from a shared bus, a single-sender link, a time-triggered bus, a serial line or a protocol. They can be used wherever a protocol can. Figures that need something the type does not say are shown as not assessed. **Versions up to 0.0.17 refuse a folder with a bus or port of such a type.**
- A folder with a bus type this version does not know opens, and shows that bus as an unknown type.
- On a message, **Edit** beside each signal shows what the signal needs next to what each bus sends, says whether one meets the other, and changes either. The send rate, resolution, scaling, width and place of a signal in a frame can now be set there. A coarser or slower value than needed is allowed and reported; one that cannot hold the range is not. **Change several signals** sets one rate or latency limit on many signals at once.
- CAN FD and FlexRay are protocols of their own, with load, delay, frame sizes, Checks and generated headers. A CAN bus with the variant CAN FD becomes a CAN FD bus when the folder is opened. Fill in its data bit rate on Buses: load and delay are not worked out without it. **Versions up to 0.0.17 refuse a folder with a CAN FD or FlexRay bus.**
- Auto-assign fills CAN FD frames up to 64 bytes.
- The rules of each protocol are in one place, so adding one no longer means changes all over the program.
- A name that the header generator refuses, such as `Probe Health` or `2nd`, is refused where it is typed, with one to use instead. That includes every keyword of C and C++, and the names of analog channels. Names a project holds already are listed in Checks and can still be edited around.
- Checks reports a signal whose minimum is above its maximum.
- The last step of New signal no longer lists something as newly not judged when it was not judged before either.
- A signal being added is kept when the workbench is closed or the window reloaded, and checked again when it is opened.
- Analog I/O: signals carried as a voltage or a current. Scaling, converters, an error budget, end-to-end delay, filters and wiring faults are worked out from what each end states, and what is not stated is said to be missing. Analog paths are in Timing, Checks, Requirements, Code and the latency report. **Earlier versions do not open a folder that holds an analog link.**
- A "?" button explains Draft, every bus setting and other terms where they are used: what each one means, and what it changes or that it is only recorded.
- The drawing of a frame on the signal page has byte numbers, bit numbers and field names, the same as on Messages. Long frames show the rows around the signal first.
- Suggest names says what it filled, follows names that were just typed, and names the variables of a DCU `dcu_`, not `dc_`.
- On Buses, the load limit is written under its mark on the load bar.
- Topology shows what Routing asks for and no wiring delivers yet, as dashed lines with their messages listed below, and lists what each device publishes and subscribes to. Routing and Topology link to each other. Setting a role still wires nothing.
- The Topology drawing shrinks to fit, and says so when there is more to scroll to.
- Bus loading names every publisher of a message. It named only the first device, which hid the others.
- Requirements, signal pages and New signal name every publisher of a message. They named only the first device. Where exactly one is needed, such as for an analog channel or a proposed software name, that is said first and nothing is filled in. The bus load says that a message with several publishers is counted once.
- Discretes and Analog I/O lead to each other, and ask before deleting in the same way. An analog link can be deleted with its channels.

- Every update has a name: a save marks each record it changes with who saved it and when, in the new file `people.json`. The name is a setting, or Git's `user.name`, or asked for once. It is a recorded name, not proof of identity.
- A project can block a release while an approval is missing. The default is still to warn. **Earlier versions do not know this setting and do not enforce it.**
- A release can be withdrawn until it is saved.
- The licence is MIT, and the package holds the notices of the code and fonts it includes.

## 0.0.17

- Signals can be edited until they are committed, and replaced after that. Validity, loss behaviour and owner can be edited at any time.
- Messages and subsystems can be created, edited and deleted.
- **New device** on the Devices page: devices can be created, edited and deleted.
- The priority, jitter and payload size of a frame can be set, with the effect on delays shown first.
- Approvals can be recorded, each for one exact content of the design. A release says which were given and which were missing.
- The commit message being written is kept as a draft.

## 0.0.16

- Opens on a Philosophy page that explains what each layer means.
- New signal: five steps from what a value means to its place in a frame, creating the message, devices and buses it needs.
- Messages can be searched. Discretes can be added, edited and deleted.
- System requirements can be linked to a message and removed.
- A folder without data opens as an empty project, with an example to load.
- Checks is a review queue: every problem links to the exact record, and a warning can be accepted with a reason.
- Timing lab: compare the current rate and sampling with a candidate before applying it. Delays are shown for every receiver.
- Frame layout as a payload map with an inspector, and byte order and bit numbering recorded and checked.
- LRU types: define a piece of hardware once, and check its ports against the buses they are wired to.
- Latency report of a message, as PDF and CSV.
- The stored form carries a version number. Values a version does not know are kept, and data that could not be read back is not written. See [docs/data-format.md](docs/data-format.md).
- IDs of removed records are never given out again.
- Commits of two people in one folder are both kept.
- The package is less than half the size: it no longer holds source maps, development files or fonts that are never loaded.

## 0.0.15

- Bit layouts and frame IDs belong to each frame, and pending changes are worked out from the data. Older folders open, and are written in the new form on the first save. **Versions before 0.0.15 cannot read them after that.**
- A save is all or nothing, and is finished later if it was interrupted.
- Baselines are frozen copies with a checksum.
- Checks cover encoding, rates, payloads, routes and timing.

## 0.0.14

- Shows the formula behind each kind of generated requirement.

## 0.0.13

- Requirements screen, with high-level and low-level requirements for every signal.

## 0.0.12

- Sampling method per LRU, and end-to-end delay with the error in the value.

## 0.0.11

- Suggests software variables and simulation signals. Shows how far each signal is defined.

## 0.0.10

- Buses can be added, edited and deleted, and devices attached to them.

## 0.0.9

- Warns when the workbench is closed with unsaved changes.

## 0.0.8

- Undo, Cancel and Save on every editing screen. Auto-assign and Add realization on the Messages screen.

## 0.0.7

- Software variables and simulation signals on the page of a signal. Signals can be described in words and equations.

## 0.0.6

- Activity bar icon and side bar.

## 0.0.5

- Choose which buses the connectivity diagram shows. Sort, group and search signals.

## 0.0.4

- Links and exports work inside the editor.

## 0.0.3

- Status bar button. The workbench opens after a data folder is chosen.

## 0.0.2

- The header says where the data comes from.

## 0.0.1

- First version.
