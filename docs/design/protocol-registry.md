# Protocol registry

One record per protocol, and one place to ask it questions (issue #46). The code is in `src/webview/lib/protocols/`.

Stage 1 (done): the registry, with entries for CAN, CAN FD, ARINC 429, Ethernet, RS-422, FlexRay and Discrete. Nothing uses it yet.
Stage 2 (not started): the rest of the program asks the registry, and the comparisons with protocol names go away.

## How it works

`types.ts` holds the interface, `index.ts` the questions, and there is one file per protocol. Code outside the folder imports `index.ts` only and never compares a protocol name.

Every question gives an `Answer`:

| Status | Meaning | What a caller does |
|---|---|---|
| `known` | There is a value. | Uses it. |
| `none` | Settled: this does not apply. RS-422 sets no largest payload; a discrete link has no frames. | Leaves it out. |
| `unassessed` | Nobody knows: no entry, no such rule in the entry, or a setting that cannot be read. | Shows the reason, and does not let a rule pass. |

`delayBounds` keeps the existing `BusBound`, whose word for unassessed is `unknown`.

In an entry, a key that is left out is `unassessed`; a key set to `undefined` is `none`. Our own entries have the type `CompleteEntry`, so the compiler refuses one with a key left out. `registerProtocol(entry)` adds a protocol at run time and returns the way to remove it; the test for a made-up protocol uses it.

### What an entry fills in

| Key | Holds | Asked through |
|---|---|---|
| `screen` | Where its links are edited | `screenOf` |
| `defaults` | Name prefix, bit rate, load limit, colours, settings with their first text and what makes a text unusable, and which setting is the speed | `defaultsOf`, `busProtocols`, `settingProblem`, `withSetting` |
| `kind` | The line next to the bus name | `kindText` |
| `unreadable` | Why the settings cannot be calculated with | `unreadableSettings`, and in front of payload, wire time, load, delay, packing and assumption |
| `address` | Noun, heading, example, what is allowed, how it is stored, when two collide, the integer in the header | `addressRule`, `frameId`, `addressProblem`, `addressesClash` |
| `payload` | Largest size and why, a fixed size, legal sizes, how a size is written | `payloadRule`, `payloadLimit`, `payloadProblem` |
| `wire` | Bits and time of one frame, in parts with a bit rate each | `wireTime` |
| `load` | Share of the bus in use, when that is not frame time times rate | `loadOf` |
| `loadText` | Words behind the load figure | `loadText` |
| `delay` | By priority, by schedule, or unknown and why | `delayBounds` |
| `assumption` | What load and delay take for granted | `assumption` |
| `singleTransmitter` | One sender or many | `singleTransmitter` |
| `packing` | Bits, bytes or words; room for signals; the payload to send for so many bytes | `packing` |
| `drawing` | Empty layout with the protocol's own fields, and how positions are counted | `emptyLayout`, `conventionText` |
| `ports` | Named rates, text for a rate, ports of other protocols that fit | `portRule`, `portFits` |

`wireTime` gives `ms` as well as `bits`. With two bit rates, bits divided by `bus.bitRate` is wrong, so callers must use `ms`.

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

`migrateCanFd(bus)` in `migrateCanFd.ts` turns such a bus into a CAN FD bus. It is not called yet.

- Name, ID, bit rate, load limit, colours, diagram and all other settings stay. `Variant` is replaced by `Data bit rate` and `Frame format`.
- The data bit rate was never asked for. It is taken from a setting that already names it, or from the Variant when that holds exactly one rate above the bit rate. Otherwise it reads `Not set`, and load and delay are unassessed until someone fills it in.
- A Variant that says non-ISO or Bosch keeps that in `Frame format`, and is unassessed.

In stage 2, `migrate()` in `src/storage/migrate.ts` calls it for `buses` and for `committed.buses`, so opening an old project does not show a change nobody made. Baseline snapshots have a checksum and must stay as they are: they are moved only in the copy used for comparison. Recorded history keeps the old text.

Port types stay `CAN` with a variant, because one such port can support both. `portFits` lets a CAN port whose variant names FD onto a CAN FD bus, and a CAN FD port onto a CAN bus.

After the move, a CAN bus with FD typed into Variant is unassessed and says to use CAN FD.

## Differences from today, on purpose

- A bus with no bit rate has load `unassessed`; `busLoad` gives 0%.
- A CAN bus with FD in Variant is not sized as classic CAN.
- Discrete gives `none` where `frameBits` gives 0.
- Auto-assign takes the Ethernet limit from the MTU; today it is always 1472 bytes. Both are 1472 at 1500.

Everything else gives the same answers as the functions in use on main at 430f37e, proven in `test/protocols.test.ts`. The entries therefore still ignore settings #41 makes count: parity, data and stop bits, word gap, VLAN and IPv6.

## Stage 2: call sites to move

Lines are not given because other branches are changing these files. Before starting, bring each entry up to the rules #41, the byte order work and #31 have put on main, and extend `test/protocols.test.ts` to match.

### Model and storage

| File | Function | Change |
|---|---|---|
| `src/webview/model/types.ts` | `Protocol` | Add `CAN FD` and `FlexRay`, or make it text checked by the registry (see decisions) |
| `src/storage/validate.ts` | `PROTOCOL` | Ask `protocolNames()` when checking, not when the file loads |
| `src/storage/migrate.ts` | `migrate` | Call `migrateCanFd` |
| `src/extension/sidebarTree.ts` | bus items | `screenOf` |

### Rules

| File | Function | Change |
|---|---|---|
| `lib/busEdit.ts` | `BUS_PROTOCOLS`, `BusProtocol`, `isBusProtocol`, `suggestBusName`, `addBus` | `defaultsOf`, `busProtocols` |
| | `kindOf`, `settingProblem`, `setBusSetting` | `kindText`, `settingProblem`, `withSetting` |
| `lib/busLoad.ts` | `LOAD_ASSUMPTIONS`, `loadAssumption` | `assumption` |
| | `canFrameBits`, `frameBits` | `wireTime`; delete |
| | `busLoad` | `loadOf` and `loadText`; needs a way to say unassessed (#41 adds one) |
| `lib/busBound.ts` | `busBounds` | `delayBounds`; `responseTime` stays |
| `lib/timing.ts` | `busCycleMs`, `timingPaths` | `wireTime().ms` in place of bits over bit rate |
| | `untimed` | Skip on `none`, report on `unassessed` |
| `lib/encoding.ts` | `isCanFd`, `CAN_FD_SIZES`, `payloadLimit`, first half of `boundsProblems` | `payloadLimit`, `payloadProblem`; delete the rest |
| `lib/frames.ts` | `labelOf`, `frameLabel`, `frameAddress`, `labelDoubt`, `isExtended` | `frameId`; delete |
| | `frameName`, `frameProblem`, `addressProblem`, `setFrameAddress`, `realizationTitle` | `addressRule`, `payloadRule().text` |
| `lib/checks.ts` | `runChecks`, address rule | `addressesClash` in place of comparing numbers |
| | `runChecks`, unsized frames, unjudged buses, load rule | `payloadRule().fixed`, `loadOf`, `unassessed` |
| | `assumptions` | Name the buses whenever two of a protocol differ, not only for CAN |
| `lib/fieldDetails.ts` | `conventionText`, `payloadText` | `conventionText`, `payloadRule().text` |
| `lib/requirements.ts` | `signalRequirements` | Name from `addressRule` |
| `lib/codegen.ts` | `generateHeader`, message `id` | `addressRule().code` where the stored text is not a C integer: FlexRay |
| `lib/delayModel.ts` | the `Transmission` step | Parts at two rates |
| `lib/report/reportModel.ts` | `allRows` (frame name), `explain` (`frameBits`, `bitRate`), `buildReport` (loads) | `frameId`, `wireTime().parts` |
| `lib/report/reportPdf.ts` | the `frame` term | Parts at two rates |
| `lib/report/reconcile.ts` | faults of a bus | `unreadableSettings` |

### Auto-assign and interfaces

| File | Function | Change |
|---|---|---|
| `lib/autoAssign.ts` | `CAN_PAYLOAD_BYTES`, `RS422_PAYLOAD_BYTES`, `ETH_PAYLOAD_BYTES`, `A429_DATA_BITS` | `packing().capacityBits` |
| | `bitLayout`, `a429Layout`, `a429Protocol` | `emptyLayout`, `wordFields` |
| | `buildBitPacked` | `packing().payloadFor`, so FD frames get legal lengths; texts from `payloadRule` |
| | `buildEthernet`, `proposeAssignment` | Choose the builder by `packing().style`; say so when unassessed |
| | `canCarry`, `openBuses`, `emptyRealization` | `packing`, `payloadRule().fixed` |
| `lib/interfaces.ts` | `busesFor`, `previewConnection` | `defaultsOf`, `portRule().rateSetting`, `portFits` |
| | `evaluateRoute`, `fillFromWiring` | `portFits`; "does not carry messages" from the registry |
| | `A429_RATES`, `parseRates` | `portRule().namedRates` |
| `lib/ports.ts` | `wiringFaults` | `portFits`, `singleTransmitter` |
| | `variants`, `variantsDiffer`, `busVariant` | CAN FD is no longer a variant of the bus |
| | `gaps` | `defaultsOf` is `none`: no rates to ask for |

### Screens

| File | Function | Change |
|---|---|---|
| `screens/Buses.tsx` | `loadableBuses`, `AddBus`, `BusDetail` | `busProtocols`, `singleTransmitter`; `BusDetail` and the bus list show the load, and need a text for unassessed |
| `screens/Messages.tsx` | tree links, frame table heading, payload column | `screenOf`, `addressRule`, `payloadRule().text` |
| `components/FrameAddress.tsx` | `FrameAddress` | `placeholder` and `problem`; a wider box for FlexRay |
| `components/frame/FrameView.tsx` | `FrameHeader` | `addressRule().title` |
| `components/interfaces/TypePanel.tsx` | `PROTOCOLS`, first protocol of a new port | `protocolNames` |
| `components/interfaces/InterfacePanel.tsx` | bus list, rates cell | `portFits`, `defaultsOf` |

### On other branches

| Branch | Where | Change |
|---|---|---|
| `work/analog` | `Protocol`, `PROTOCOL`, `PROTOCOLS`; `sidebarTree.ts`, `Messages.tsx`, `Code.tsx`; `analog.ts` `channelsOf`, `analogChecks.ts`, `analogEdit.ts`, `codegen.ts`, `endToEnd.ts`, `signalCatalogue.ts`, `timing.ts`, `timingSelection.ts`, `ports.ts`, `interfaces.ts`, `InterfacePanel.tsx` | An `Analog` entry like Discrete with `screen: 'analog'`, and one more key for "carries channels" in place of the comparisons |
| `work/add-signal` | `addSignalFrames.ts` (`isBnr`, layout choice, draft, gap search, `asksOrder`, apply, limits), `addSignalRoutes.ts`, `addSignalSetup.ts`, `components/addSignal/FrameStep.tsx`, `Setup.tsx`, `components/interfaces/PortTable.tsx` (`PROTOCOLS`) | `packing().style`, `emptyLayout`, `payloadRule`, `defaultsOf`, `protocolNames` |
| `work/bus-settings` | `busLoad.ts`, `busBound.ts`, `busEdit.ts`, `encoding.ts`, `autoAssign.ts` | Its settings go into `unreadable`, `wire`, `payload` and `assumption` of each entry |
| `work/byte-order` | `encoding.ts`, `autoAssign.ts`, `codegen.ts`, `fieldDetails.ts` | Byte order of a new layout goes into `drawing` |

The registry imports `parseBitRate`, `parsePercent`, `parseAddress`, `parseLabel`, `rateText` and `responseTime` from the files that will import it. They are only called, never read while loading, so the circle is harmless. Still, move them into `read.ts` in stage 2.

At the end, `grep -rE "protocol (===|!==) '" src` must find nothing outside `lib/protocols/`. It misses `switch` cases, fixed lists and `isCanFd`, which the tables above include.
