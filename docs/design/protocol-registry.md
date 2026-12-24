# Protocol registry

One record per protocol, and one place to ask it questions (issue #46). The code is in `src/webview/lib/protocols/`.

The rest of the program asks the registry and never compares a protocol with a name. There are entries for CAN, CAN FD, ARINC 429, Ethernet, RS-422, FlexRay, Discrete and Analog. An analog link carries channels and no frames, so most rules do not apply to it; its figures are worked out in `lib/analog*.ts`.

## Adding a protocol

1. Write one file with a `CompleteEntry`. The compiler lists what is missing.
2. Add it to the list in `index.ts`.
3. Describe its settings in `docs/data-format.md`.
4. Give each setting another value in `OTHER` in `test/hints.test.tsx`. The test then compares what its "?" says it changes with what it does change.

Nothing else is needed. `test/protocolsEverywhere.test.tsx` does this with a made-up protocol, and takes it through every screen, a save, Checks and the generated header.

## Bus types a project defines

A project can hold `busTypes` (issue #80, [data format](../data-format.md#bus-type)). `custom.ts` turns each into an entry, from one of four stereotypes or from the entry of a protocol, so every question works for them too. What a type leaves out is left out of the entry, or answered as `unassessed` with the reason. `because` in an entry gives a reason of its own for a missing key.

Entries are looked up by name, and two versions of a design can say different things under one name. So the registry works with the bus types of one design at a time:

- `ProjectProvider` calls `setBusTypes` for the project on screen before anything below it is drawn, and runs every `update` with those types.
- `withBusTypes(types, work)` does something with the types of another design. `busLoad`, `busBounds`, `timingPaths`, `untimed`, `runChecks`, `evaluateRoute`, `generateHeader`, `proposeAssignment`, `buildReport` and the impact of a change do this themselves with the project they are given.

Code that takes a design other than the one on screen and asks the registry directly has to use `withBusTypes`.

The "?" beside a setting shows the description the type gives it, or says that there is none. A stereotype gives no byte order: `orderOpen` in its drawing makes the editors ask for one, and a proposal of auto-assign says that it chose.

Not worked out for these types: delays on a time-triggered bus, because its schedule is not described, and a header where IDs are text. A general shared bus has no priority; start from CAN for that.

## How it works

`types.ts` holds the interface, `index.ts` the questions, and there is one file per protocol. Code outside the folder imports `index.ts` only and never compares a protocol name.

Every question gives an `Answer`:

| Status | Meaning | What a caller does |
|---|---|---|
| `known` | There is a value. | Uses it. |
| `none` | Settled: this does not apply. RS-422 sets no largest payload; a discrete link has no frames. | Leaves it out. |
| `unassessed` | Nobody knows: no entry, no such rule in the entry, or a setting that cannot be read. | Shows the reason, and does not let a rule pass. |

`busBounds` in `lib/busBound.ts` keeps `BusBound`, whose word for unassessed is `unknown`. Questions where not knowing changes nothing for the caller give a plain value: `singleTransmitter`, `portFits`, `payloadProblem`, `addressesClash`.

In an entry, a key that is left out is `unassessed`; a key set to `undefined` is `none`. Our own entries have the type `CompleteEntry`, so the compiler refuses one with a key left out. `registerProtocol(entry)` adds a protocol at run time and returns the way to remove it; the test for a made-up protocol uses it.

### What an entry fills in

| Key | Holds | Asked through |
|---|---|---|
| `screen` | Where its links are edited | `screenOf` |
| `carries` | Frames, channels or levels | `carriesFrames`, `carriesChannels`, `carriesLevels` |
| `defaults` | Name prefix, bit rate, load limit, colours, which setting is the speed, and the settings: first text, what each means and changes, how it is read, and what to enter when it cannot be | `defaultsOf`, `settingHelp`, `settingProblem`, `withSetting` |
| `kind` | The line next to the bus name | `kindText` |
| `conflict` | Why settings that can each be read still cannot be calculated with | `notAssessed`, which also covers unread and missing settings |
| `address` | Noun, heading, example, what is allowed, how it is stored, when two collide, the one form to show it in, the integer in the header | `addressWords`, `frameId`, `addressProblem`, `addressChange`, `addressesClash`, `addressNormal`, `addressCode` |
| `payload` | Largest size and why, the settings it rests on, a fixed size, legal sizes | `payloadRule`, `payloadLimit`, `payloadProblem`, `limitUnread` |
| `wire` | Bits of one frame, in parts with a bit rate each, and on a serial link the bits each byte takes | `wireParts`, `wireBits`, `sendMs` |
| `load` | Share of the bus in use, when that is not frame time times rate | `loadOf` |
| `loadText` | Words behind the load figure | `loadText` |
| `delay` | By priority, by schedule, or unknown and why | `delayRule`; the analysis is in `busBounds` |
| `assumption` | What load and delay take for granted | `assumption` |
| `singleTransmitter` | One sender or many | `singleTransmitter` |
| `packing` | Bits, bytes or words, and the note for the engineer | `packing`, `packingStyle`. The room in a frame is the payload limit, so there is one number |
| `drawing` | Empty layout with the protocol's own fields and its byte order | `emptyLayout`, `wholeWords`, `ownConvention` |
| `ports` | Named rates, text for a rate, ports of other protocols that fit | `portRule`, `portFits` |

With two bit rates, bits divided by `bus.bitRate` is wrong. Callers use `sendMs`.

## CAN FD

A frame takes at most this many bits, for a payload of n bytes sent as the next legal length:

| Identifier | At the bit rate | At the data bit rate, n up to 16 | n above 16 |
|---|---|---|---|
| 11-bit | 33 | 35 + 10n | 40 + 10n |
| 29-bit | 57 | 34 + 10n | 39 + 10n |

The count is worked out field by field in `canFd.ts`. It was checked against:

- Ikumapayi et al., "CANASTA: Controller Area Network Authentication Schedulability Timing Analysis", IEEE Transactions on Vehicular Technology, equation 17 (https://par.nsf.gov/servlets/purl/10498716). Equal for every length.
- `can_fd_frame_bits` in Linux, `include/linux/can/length.h`. Differs by one ACK bit, and for 29-bit identifiers by a stuff bit Linux counts just before the CRC field, where the paper says none is sent.
- Bordoloi and Samii, "The Frame Packing Problem for CAN-FD", RTSS 2014, equation 2 (https://www.ida.liu.se/labs/eslab/publications/pap/db/unmbo_RTSS14.pdf). It is for the format before ISO. The differences are the stuff count, two more fixed stuff bits, one ACK bit and one stuff bit after BRS.
- A search over every free bit of the frame, in the test. The formula is never short, and at most three bit times too long, because fixed bits break up the worst pattern.

Not checked: the text of ISO 11898-1:2015, which is not freely available. Error frames, retransmission, and CAN FD without the ISO stuff count are not modelled; a bus whose frame format is not ISO is unassessed.

The delay bound is the same analysis as for classic CAN, with the time of each frame taken over both rates.

## FlexRay

Only the static segment is modelled. Source: "FlexRay Communications System Protocol Specification, Version 2.1 Revision A", 2005 (https://www.plus.ac.at/wp-content/uploads/2021/02/FlexRayCommunicationSystem.pdf).

- **Settings**: bit rate (2.5, 5 or 10 Mbit/s), cycle time (up to 16 ms), static slots (2 to 1023), static slot length, payload length (0 to 127 words, the same in every static slot), channels.
- **Address**: `12, 3/8, A` is slot 12, in cycle 3 and every 8th after it, on channel A. The header would declare the slot number, which is the frame ID. Two frames collide when slot, channel and a cycle are the same.
- **Repetition**: 1, 2, 4, 8, 16, 32 or 64. AUTOSAR R22-11, "Specification of FlexRay Interface", `FrIfCycleRepetition`, gives these for version 2.1, and adds 5, 10, 20, 40 and 50 for version 3.0. The latter are refused.
- **Frame**: start sequence + 1 + 80 + 20 for each word + 2 bits (equations 9 and 10), checked against the shortest and longest static frames in table B-12. The start sequence is not a setting; the longest allowed at the bit rate is used.
- **Slot length**: refused when shorter than constraint 15 allows with everything at its smallest. Whether a longer slot is long enough depends on macrotick, action point and propagation delay, which are not asked for.
- **Load**: static slots in use a cycle out of those there are, on the busier channel. The rate comes from the cycle and the repetition, not from the frame's `rateHz`.
- **Delay bound**: one repetition and one slot, plus the frame's jitter. A frame queued just after its slot began waits a whole repetition. If it is queued more often than its slot comes round there is no bound.

Assumed, not verified: a frame queued before its slot starts makes that slot (controllers and drivers may need it earlier). Left out: the 0.15% a clock may be off. Not checked: the ISO 17458 text, and that a slot belongs to one sender on each channel even in different cycles (section 5.1.3.1, footnote 56). The last needs the devices, so it belongs in Checks.

## Moving CAN buses whose Variant says FD

`migrateCanFd(bus)` in `migrateCanFd.ts` turns such a bus into a CAN FD bus. `migrate()` in `src/storage/migrate.ts` calls it for the working and the committed design, so that opening an old folder does not show a change nobody made.

- Name, ID, bit rate, load limit, colours, diagram and all other settings stay. `Variant` is replaced by `Data bit rate` and `Frame format`.
- The data bit rate was never asked for. It is taken from a setting that already names it, or from the Variant when that holds exactly one rate above the bit rate. Otherwise it reads `Not set`, and load and delay are unassessed until someone fills it in.
- A Variant that says non-ISO or Bosch keeps that in `Frame format`, and is unassessed.

Baselines have a checksum and stay as they are. `compareDesigns` reads their buses the same way, in a copy. Recorded history keeps the old text.

The format version stays at 1. An older version does not misread such a folder: it refuses the protocol name when it opens it, and writes nothing. That was tried with version 0.0.17. A folder without CAN FD and FlexRay still opens in it.

Port types stay `CAN` with a variant, because one such port can support both. `portFits` lets a CAN port whose variant names FD onto a CAN FD bus, and a CAN FD port onto a CAN bus.

After the move, a CAN bus with FD typed into Variant is unassessed and says to use CAN FD. If it is saved like that, it becomes a CAN FD bus when the folder is next opened.

## Choices that can be changed

Each is in one place.

| Choice | Where |
|---|---|
| A data bit rate nobody has given is `Not set`, and load and delay are then not assessed | `migrateCanFd.ts`, and `dataRate` in `canFd.ts` |
| A FlexRay address has all three parts: `12, 3/8, A` | `parseSlotAddress` in `flexray.ts` |
| FlexRay load is the static slots in use on the busier channel, with a limit of 80% | `load` and `defaults` in `flexray.ts` |
| FlexRay 2.1: a repetition is a power of two up to 64 | `addressProblem` in `flexray.ts` |
| What a new CAN FD or FlexRay bus starts with | `defaults` in `canFd.ts` and `flexray.ts` |
| Which CAN ports fit a CAN FD bus, and the other way round | `ports` in `canFd.ts` and `can.ts` |

## How the older protocols were kept as they were

`test/protocolAnswers.json` holds what the program said about CAN, ARINC 429, Ethernet, RS-422 and Discrete before the registry: settings, load, bounds, sizes, addresses, texts, routes and proposals. `test/protocols.test.ts` asks the same again and compares. One answer differs on purpose, the hint for `Variant`, which no longer offers CAN FD.
