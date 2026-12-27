# Hardware described once: discretes, analog channels and connectors

Issue #408. The record, its reading and its form, sharing, own values, the upgrade, the screens, and the spreadsheets with the guides are built. The screens are in `src/webview/components/hardware/`. It builds on [redundancy.md](redundancy.md) and needs format 7 of [release-policy.md](release-policy.md).

**In short.** A revision of a description gets a part `hardware`. An installed LRU says which part it uses, in which mode, and what is different here and why. The whole values are worked out on reading, as frames are today, so most code does not notice. Nothing is shared until a person says so.

It goes on the description and not on the LRU type: a type has no revisions, so a new threshold would reach all six LRUs at once.

## 1. What belongs where

| Property | Place | Why |
|---|---|---|
| Discrete: thresholds, sink current, voltage closed, leakage, debounce (rows `source`, `receiver`) | Description, for each port and mode | Datasheet of the input or output |
| Discrete: `unpoweredSource` | Description of the source | Property of its output |
| Discrete: `activeState` | Description, optional. The source counts; a receiver that says otherwise is a finding | Fixed by the design of the unit |
| Discrete: name, true and false labels, "Max latency" | Installed (link) | What the wire means in this aircraft |
| Analog: quantity, range, impedance, errors, filter, wiring kind, compliance, sense resistor, open input, unpowered state, clamp | Description, for each mode | Datasheet |
| Converter: bits, coding, conversion, multiplexing and transfer times, update and sample rate, trigger, channels in scan | Description, for each mode | The same. Rates may be opened for own values |
| Analog: `invalidBelow`, `invalidAbove`, `onInvalid` | Description, may be opened | Often depend on the sensor |
| Analog: scaling | Description of a *source*, for one signal. Otherwise installed | At an input it belongs to the connected sensor |
| Analog: signal, far end, cable, name in code | Installed | Wiring and sensor |
| Connector: type, contacts (pin or socket) | Description | Part of the box |
| Connector: `ref` | Installed, proposed by the description | It is the key of the record |
| Pin: name, direction, port or word such as Power | Description | Part of the box |
| Pin: bus | Worked out from the wiring of the port | Otherwise it is said twice |
| Pin: wire, where it goes | Installed | Harness and mating side |
| Chosen mode | Installed | Strapping or configuration |

## 2. The record

```ts
// InterfaceContent gets `hardware?`. Only where typeIds names exactly one LRU type.
interface HardwareContent { connectors?: SharedConnector[]; discretes?: SharedDiscrete[]; analog?: SharedAnalog[] }
interface HardwarePart {
  id: string;               // ICD-IFC-0001-H1, the same in every revision that has it
  name: string;             // "Enable input"
  configurable: string[];   // fields an LRU may set for itself: "invalidBelow", "errors.offset"
}
interface SharedConnector extends HardwarePart {
  ref: string; type: string; gender: 'pin' | 'socket';
  pins: Record<string, { name: string; port?: string /* PortType.id */; use?: string /* "Power" */; direction: string }>;
}
interface SharedDiscrete extends HardwarePart {
  port: string; side: 'source' | 'receiver';
  modes: { id: string; name: string; rows: [string, string][] }[];      // at least one
  wires: { id: string; name: string; activeState?: 'Ground' | 'Open'; unpowered?: 'Ground' | 'Open';
           contact?: { connector: string /* part ID */; pin: string } }[];
}
interface SharedAnalog extends HardwarePart {
  port: string; side: 'source' | 'receiver';
  modes: { id: string; name: string; quantity: 'voltage' | 'current';
           end: Omit<AnalogSourceEnd | AnalogReceiverEnd, 'device' | 'port' | 'description'>;
           scaling?: { signalId: string } & NonNullable<AnalogChannel['scaling']> }[];
}
// On the installed side
interface HardwareUse {
  of: string;               // HardwarePart.id, looked up in the revision the LRU is on
  mode?: string;            // always written for discrete and analog, also when there is one
  own?: { field: string; value: unknown /* null: not stated here */; reason: string }[];
}
```

| Stored record | With a use | Then absent, and worked out |
|---|---|---|
| Analog end | `use` | all but `device` and `description` |
| Discrete link | `sourceUse`, `receiverUse` | the rows of that end (stored as an empty list) |
| Discrete | `fromWire`, `toWire` | `activeState`, `unpoweredSource`, if the wire states them |
| Connector | `use` | `type`, `gender`. In `pins` the first three texts are empty. A contact the description lacks stays whole |

The text `pins` of a discrete stays as written, since it names contacts of two LRUs. A check compares it with `contact`, and says when the connector of the LRU has no port at that contact.

**Files.** `hardware` is in the revision file in `interfaces/`, and its checksum covers it. The rest is in `messages/`, `discretes.json` and `connectors.json`. No new file. In a database it is in the same JSON columns.

**Format 7, name `shared-hardware`.** It is written once `hardware` or a use is in the design, in what is committed, in a release or in a commit.

- **A program without it** refuses the folder before it writes or locks: up to 0.0.30 by the number, later ones by the name. It must, as it would find an analog end without `kind`.
- **Other projects stay byte for byte.** Without `hardware` no field is written, and reading gives back the same objects. If only the description has it, the files of the LRUs do not change.
- **Two people at the same time.** What two people changed in different fields is combined. One question each, and never half of both: an own value with its reason, a contact, a range, a figure with its unit, a scaling. Where one of them chose another part or mode for an LRU, or another quantity for a mode, it is one question with what the other changed there (`src/core/instances/oneValue.ts`).
- **Older snapshots.** Each commit and release is read by its own descriptions. An old one has whole values and no use, so it reads as before. `format` stays 4.
- **Library packages** carry `hardware`, and the connector types of the project that it names. Older versions refuse such a package by themselves.

## 3. Deviations and the selective upgrade

An own value needs a reason. It is shown as "set here", with the value of the description, and can be taken back. One that `configurable` does not list cannot be entered: the form links to the part (`part` and `field` in the address), where the field is on the list already, and what was typed waits in the history entry (`typedBefore` in `lib/router.tsx`). If a new revision no longer allows it, it is kept, still counts, and is an error, as with frame IDs today.

**The upgrade shows**, for each LRU, every value that changes ("Reads ground below: 1.5 V becomes 1.2 V") and every own value that stays. LRUs that are not ticked keep their revision and all values. It flags:

| Flag | Offered |
|---|---|
| The part is gone | Another part of this port, or keep the values as its own data |
| The chosen mode is gone | Choose a mode. None is chosen for the person |
| An own value is no longer allowed, or now equals the description | Take it back, or keep it |
| A contact in use moved, is gone, or the connector type changed | Names contact, wire and far end. The harness is not changed |
| The port has another direction or protocol | As for messages today |
| The levels no longer fit the *other* LRU | Names it with both values |

Today the last flag exists for analog only. Discrete levels are compared in the form (`limitProblems` in `discreteEdit.ts`) and nowhere in Checks, so a revised threshold would pass in silence. That comparison has to become a rule.

**As built** (`instances/upgradeHardware.ts`). A part, mode or wire that is gone is a choice that the upgrade needs: nothing is applied before each has an answer. One part with a single mode, or a single wire on both sides, is not asked again once the part is chosen. LRUs with own data are no finding. For each discrete and analog end that changes, the review names the LRU at the other end and says whether the two fit, do not fit, or what is not stated (`instances/upgradeEnds.ts`). An own value stands there with its reason and with what the description said and says. A signal that a scaling of a description names cannot be deleted. Checks finds a scaling for a signal that is not there, as after a merge, and one for a signal that was replaced. A scaling follows a replaced signal in a description in work, as the messages do. A released description stays as it is: the channels then have the scaling themselves, and Checks says so. Checks also finds a part whose port is not wired to its link or goes the other way, and two connectors of one LRU that are the same part.

## 4. From six LRUs to one description

All six must be on the same description. If not, **Combine LRUs** comes first. Then **Share hardware data** on the description:

1. **Which LRUs.** None is ticked at first.
2. **Which belongs to which.** Paired by the program only where each LRU has exactly one wire or channel at the same port of the type. Everything else is asked. Names never decide.
3. **Value by value.** Equal in all: proposed as shared. Different: nothing is chosen. The person takes one of the values, types another, or leaves the field with each LRU.
   - An LRU with another value takes the shared one, or keeps its own with a reason.
   - "Not stated" beside a value counts as different.
   - "1.5 V" and "1500 mV" are marked as the same amount. The person picks the text.
   - A figure with basis `measured` is marked: it was measured on one unit.
4. **Modes** get a name. Two sets of values become two modes only if the person says so.
5. **Review and apply**, as one edit with one Undo. On a released description it makes a new revision and moves the ticked LRUs.

**Proof before Apply:** the program reads the design before and after. If a value differs that nobody chose to change, it refuses. The review also says that approvals end, because the design has changed.

LRUs that are not ticked keep their data, and are listed as "has its own data", which is no error. Taking an LRU off its description writes the whole values back into it.

**As built** (`instances/shareHardware.ts`). A contact, the state of a wire and a scaling that the description leaves out stay in the record of the LRU, and need no reason. Any other field left with each LRU becomes an own value with one reason, and is opened in `configurable`. The connector type, its contacts (pins or sockets), the kind and wiring of an analog end and its quantity cannot be left out. The response of a filter goes with the rest of the filter. An LRU can also join a part that is there, which changes no description, so a released one stays as it is.

## 5. The code that reads these values

Counted by search, without the sample projects: **96 files** (67 in `core`, 24 in `webview`, 4 in `storage`, 1 in `extension`). 46 name discrete links, 19 connectors and 61 analog channels. Some name several.

**One place:** `src/core/instances/present.ts`. `readRealization` works out channels too, and new `discreteLinksRead` and `connectorsRead` stand beside it. `designRead`, `changedDirectly` and `asRead` in `stored/records.ts` and `through` in `designEdits.ts` call them. `channelsOf` in `analogPolicy.ts` was meant for this, but 46 files read `.channels` past it. So the merge has to come before it.

**14 files work on the stored form** and must know a use: `instances/{installations,references,removedTogether,consolidate,form,upgradeAffected}.ts`, `stored/{names,oldNames,records,validate}.ts`, `storage/{checked,layout,postgresShapes1,postgresTables}.ts`. So must `library/{package,import}.ts` and the words in `diff.ts`, `changes.ts` and `fieldWords.ts`.

**Dangers**
- **Writing back whole values.** `setTransmission` stores the channels it is given. One edit of a description text would copy all shared values into the LRU. It has to compare with what is shared, and refuse a change to a shared field that does not say "for all" or "only here".
- **Writers past the door.** Channels go through `designEdits.ts`. Discrete links (4 places) and connectors (7) are written directly, in `discreteEdit.ts`, `deviceEdit.ts`, `sheets/planPhysical.ts` and `Pins.tsx`. They need a door first.
- **Import of a spreadsheet** shows whole values and would write them back. A changed shared cell has to be refused with a reason.
- **Scripts and SQL** see the stored form, so the columns `type` and `gender` of a shared connector are empty. The documentation has to say so.

**As built, spreadsheets.** An export needs no change, as it reads whole values. An import holds each row against the description (`importedRecord` in `designEdits.ts`): a value that the LRU sets for itself already is taken with its reason, any other change of a shared value leaves that cell out and takes the others, and a row that would add one is left out. The import cannot make an own value, as a sheet holds no reason.

## 6. Work

| | Package | Files | Tests | Agent |
|---|---|---|---|---|
| 1 | **Discrete levels in Checks** | `core/discreteEdit.ts` (comparison moves out), new `core/checks/discretes.ts`, `core/checks.ts`, `docs/design/checks.md` | Closed voltage against threshold, overlap, unreadable text is unassessed | Sonnet |
| 2 | **A door** for discrete links and connectors, nothing else changes | `core/designEdits.ts` and the 4 files with writers | The type check finds a writer that goes past; same bytes | Sonnet |
| 3 | **Record, format, reading**, for all three kinds | `instances/{types,present,edit,revisions,values}.ts`, the 14 files, `newerForms.ts`, `library/*`, `docs/data-format.md`, `docs/database.md` | Same bytes without sharing; refusal; old snapshots and checksums; folder, database and package round trip; no write-back | Opus |
| 4 | **Sharing, deviations, upgrade** in the core | new `instances/{shareHardware,hardwareUse}.ts`, `instances/{upgrade,settle,revisionCompare,installations,findings}.ts` | The case of the issue: six LRUs, wiring of their own, one deviation, new threshold for two, four unchanged to the byte, saved and read again; the proof of section 4 | Opus |
| 5 | **Screens**: hardware on the description, Share hardware data, "set here", upgrade | `components/descriptions/`, `components/upgradeLrus/`, `DiscreteEditor.tsx`, `components/analog/`, `Pins.tsx` | Keyboard, read-only, one Undo, nothing preselected | Opus |
| 6 | **Spreadsheets, reports, help** | `core/sheets/*`, `docs/redundant-lrus.md`, `docs/help/`, `docs/spreadsheet.md` | A changed shared cell is refused; exports show whole values | Sonnet |

Order: 1 and 2 side by side, then 3, 4, 5, 6. **Package 1 is useful alone**, without a new format: it finds mismatched levels in projects of today. Package 2 has no use alone, but no risk for data either. Publish 3 only together with 4 and 5.

## 7. Decided by the owner

On 27 December 2026 the owner accepted the advice on all six points:

1. **The properties are on the description**, not on the LRU type. Only the description has revisions, releases and upgrades.
2. **A description that runs on several LRU types** takes no `hardware` in the first version. Port names and contacts differ between types.
3. **Discrete limits stay text** ("1.5 V"). Numbers with a basis would change every existing project. They can come later.
4. **The check of discrete levels applies to all projects, as a warning.**
5. **An LRU may not deviate where the description does not allow it.** Allow the field in a new revision. The reason alone is not enough.
6. **The scaling of a source may be on the description**, bound to one signal. Otherwise six equal outputs still need it six times.

## 8. What format 7 must hold for this

1. `needs` as a list of names in `project.json` and in the database, checked before any lock or write. An unknown name is refused by name, and the list never gets shorter.
2. The name `shared-hardware`, worked out from the design, what is committed, releases and the changes in commits, so `newerForms.ts` needs a general test for each name, not one for `mappings` only.
3. The name must cover connectors, discretes and analog from its first published version. A program that knows the name but only one of the shapes would misread the others.
