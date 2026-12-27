# Redundant LRUs: shared interfaces and published instances

How the workbench describes several identical LRUs, such as a left, a centre and a right air data computer. This specifies the model that issue #164 asks for. Nothing of it is built.

**In short.** What a message *is* stands once, in a message definition. Each LRU that sends it has a *published instance* of its own, with exactly one publisher. Receivers subscribe to an instance. An LRU can be pinned to a revision of a reusable interface, which says what it has to send and receive.

- Section 9 lists where the issue is open or cannot work as written, and what is proposed.
- Section 10 holds the decisions the owner took on 2026-12-24.
- Section 8 maps every acceptance criterion to a step and a test.

It builds on two decisions that are being carried out now:

- **#101:** requirement IDs change once and are fixed from then on. They are made of permanent IDs, `Message.id` among them. Released baselines keep their old ones.
- **#53:** several people edit one folder through Git. Each commit and each release gets a file of its own, and `committed` is split by collection. That is data format 3. **This design is format 4.**

## 1. The scenario

Three ADC-500 use interface revision 1.2. Each sends `AirData_Status` at 50 Hz through its port CAN1.

| Installation | Bus | CAN ID | Subscribers | Instance | Realization |
|---|---|---|---|---|---|
| ADC-L | CAN-A | 0x18F | FCC-1, FCC-2 | ICD-MSG-0201 | ICD-PHY-0401 |
| ADC-C | CAN-B | 0x18F | FCC-2, FCC-3 | ICD-MSG-0202 | ICD-PHY-0402 |
| ADC-R | CAN-C | 0x18F | FCC-3, FCC-4 | ICD-MSG-0203 | ICD-PHY-0403 |

One definition, three instances, three transmissions, six subscriptions.

**The harder case** puts all of them on CAN-A. The bus then no longer tells who sent a frame, 0x18F can be used only once, and the names in the header collide. Both cases become test fixtures.

### Why today's model is not enough

Today a message has one signal list, one row of roles, and any number of realizations. If three ADCs publish one message, this happens (tried with the present code):

- An error says that a message needs exactly one publisher.
- Each bus load and each transmit requirement names all three ADCs.
- **When the wire of one ADC is cut, nothing new is reported.** The message still arrives from another ADC, so the receiver counts as served. Redundancy is lost and nobody is told.

The last one is the reason for the main rule: **a delivery belongs to one instance and one receiver.** It stays in every list when nothing carries it. It is never made good by a sibling.

## 2. Identities

| Record | ID | |
|---|---|---|
| Hardware type | `ICD-LRU-0001` | as now |
| Interface definition | `ICD-IFC-0001` | new |
| Its revision | `ICD-IFC-0001-R1` | new |
| An output or input of it | `ICD-IFC-0001-O1`, `-I1` | new. The same ID in every revision that has it |
| Message definition | `ICD-DEF-0001` | new |
| Its revision | `ICD-DEF-0001-R1` | new |
| An encoding, and a frame in it | `ICD-DEF-0001-E1`, `-E1-F1` | new. The same ID in every revision that has it |
| Published instance | `ICD-MSG-0142` | **today's `Message.id`** |
| Subscription | `ICD-SUB-0142-0004` | new. Made of the instance and the device |
| Realization, frame | `ICD-PHY-0301`, `ICD-PHY-0301-F1` | as now |
| Device | `ICD-DEV-0001` | as now |
| Port of a device | `P1`, unique in the device | new, see 9.3 |

- References go by ID. `ADC-L.AirData_Status.CalibratedAirspeed` is only for display. In the trial, a renamed ADC-L kept all requirement IDs.
- A revision has a number in its ID and a label for people: `ICD-IFC-0001-R2` is "1.3".
- A subscription needs no number of its own. The same receiver of the same instance is the same subscription, on every branch.
- `usedIds.ts` gives out the other new IDs, so none comes back with another meaning.

### New numbers when two people work on branches

Today a new record gets the highest number plus one. Two people on two branches then both make an `ICD-DEV-0090`, for two different LRUs. **No way of splitting files helps against that.** Both files have one name, and every reference to it is ambiguous. In one shared folder `newIds.ts` moves one of the two, and `newSignalIds.ts` does the same for signals, messages, descriptions and LRU types (#388), but Git cannot.

**Decided:** every new record gets a free random number of six digits, such as `ICD-DEV-482137`. That holds for signals and buses too. IDs that exist stay. The numbers are built with format 3 (#53). If two people each add 10 records of one kind, the chance that a number is given twice is about 1 in 9,000. With 100 each it is about 1 in 90. If it happens, Git reports it for devices, instances and definitions, because it is one file. For the others the check for repeated IDs does.

A new *revision* keeps counting: `R2`, `R3`. Two people who each make an R2 of one definition do compete, and they should be told.

## 3. The records

Types are as stored. References to devices and buses are IDs there, as today.

### Interface definition

```ts
interface InterfaceDefinition {
  id: string;                      // ICD-IFC-0001
  revisions: InterfaceRevision[];
}
interface InterfaceRevision {
  id: string;                      // ICD-IFC-0001-R1
  label: string;                   // "1.2", unique in the definition
  state: 'working' | 'released';
  released?: { by: string; date: string; checksum: string };
  basedOn?: string;                // revision it was copied from
  name: string;                    // "ADC-500 air data"
  description?: string;
  typeIds: string[];               // DeviceType.id: hardware it runs on
  outputs: InterfaceOutput[];
  inputs: InterfaceInput[];
}
interface InterfaceOutput {
  id: string;                      // ICD-IFC-0001-O1
  definition: string;              // message definition revision
  required: boolean;
  ports: string[];                 // PortType.id: where it may be sent
  encodings: string[];             // encodings of that definition it may use; the first is the default
  configurable: Setting[];         // what an installation may set
}
interface InterfaceInput {
  id: string;                      // ICD-IFC-0001-I1
  name: string;                    // "Air data 1"
  accepts: string[];               // message definition revisions it can read
  required: boolean;
  ports: string[];
}
type Setting = 'address' | 'rate' | 'layout';
```

### Message definition

```ts
interface MessageDefinition {
  id: string;                      // ICD-DEF-0142
  revisions: DefinitionRevision[];
}
interface DefinitionRevision {
  id: string; label: string; state: 'working' | 'released';
  released?: { by: string; date: string; checksum: string };
  basedOn?: string;
  name: string;                    // AirData_Status
  subsystemId: string;
  description?: string;
  signalIds: string[];
  requirements: Requirement[];
  encodings: Encoding[];
}
interface Encoding {
  id: string;                      // ICD-DEF-0142-E1
  name?: string;                   // "CAN, 8 bytes"
  frames: EncodingFrame[];         // today's Frame: label, address, rateHz, payloadBytes,
}                                  // signalIds, layout, code, priority, jitterMs
```

The name is part of the revision, because generated code uses it. A released revision must not change its code by a rename.

### Device

```ts
interface Device {                 // as today, and:
  interfaceRevision?: string;      // pin: ICD-IFC-0001-R1
  redundancy?: { group: string; channel: string };   // "ADC", "L"
}
interface Port {                   // as today, and:
  id: string;                      // "P1", unique in the device, never reused
}
```

`redundancy` is a label. It sorts, groups and names. No route, subscription or check of a delivery is ever made from it.

### Published instance, subscription, realization

```ts
interface Message {                // the published instance
  id: string;                      // ICD-MSG-0201, today's Message.id
  definition: string;              // ICD-DEF-0142-R1
  publisher?: string;              // one device
  output?: string;                 // ICD-IFC-0001-O1, when its device has an interface
  code?: string;                   // "ADC_L": tells symbols apart, set once. See section 6
  publishersToSettle?: string[];   // only from old data that names several
}
interface Subscription {
  id: string;                      // ICD-SUB-0201-1012
  messageId: string;               // the instance
  device: string;
  input?: string;                  // ICD-IFC-0002-I1, when the device has an interface
  bindings?: ReceiverBinding[];
}
interface ReceiverBinding {
  realizationId: string;
  port: string;                    // Port.id of the receiving device
}
interface Realization {            // one transmission
  id: string;
  messageId: string;               // the instance
  bus: string;
  port?: string;                   // Port.id of the publisher
  encodingId?: string;
  frames: FrameAssignment[];
  example?, title, rateNote?, note?, channels?, unassignedLayout?   // as today
}
interface FrameAssignment {
  id: string;                      // ICD-PHY-0401-F1, as today
  of?: string;                     // frame of the encoding
  address?, rateHz?, layout?       // only where they differ
}
interface SoftwareMapping {        // as today, and:
  subscriptionId?: string;         // which source this variable is for
}
```

- `publisher` holds one value, so a second publisher cannot be stored. It is absent while nobody is chosen. That can be saved and is a finding.
- A device has at most one subscription to an instance. Another source is another subscription, since its requirement says something else. The mapping moves along in the same edit.
- Without `bindings` the paths come from the wiring, as today. With them only the named ones count. A named path that does not work is a finding, and no other takes its place.
- `roles` is no longer stored. It is derived: P from `publisher`, S from the subscriptions.

### Who owns what

| Value | Owner | An installation can set it |
|---|---|---|
| Port hardware, direction, rates | Hardware type | No |
| What is sent and received, and by which ports | Interface revision | No |
| Name, signals, requirements | Message definition revision | No |
| Unit, range, resolution, required rate, limits | Signal | No |
| Layout, byte order, scaling, payload size | Encoding | Only if `layout` is configurable. Then the whole layout, never single fields |
| Transmit rate | Encoding | If `rate` is configurable |
| Frame address | Encoding, as the default | If `address` is configurable |
| Priority, jitter | Encoding, as the default | With `address` and with `rate` |
| Bus, wiring, sending port | Realization and device | Always |
| Location, supplier, sampling, connectors | Device | Always |
| Who listens, and to whom | Subscription | Always |

**Effective value.** A value set on the frame assignment, otherwise that of the encoding frame. One function gives both the value and where it is from. Screens show it with the marks they use today:

```
Rate      50 Hz      from AirData_Status 1.2
CAN ID    0x190      set here. AirData_Status 1.2 has 0x18F        [Use 0x18F]
```

**A value that is not permitted** is refused by every editor. If it is in the data all the same, after a merge or an upgrade, it is kept, it is the effective value, and it is an error. Silently ignoring it would hide what somebody entered.

**A device without an interface** stays possible, and every migrated one is. Its instances have no `output`, so no interface says what it may set. It may set what an interface *for its hardware* permits for the same definition revision, as that is the interface it can be given next. With no such interface it may set nothing, and its values are edited in the definition.

## 4. Revisions

| | Working revision | Released revision |
|---|---|---|
| Edit | Allowed. It changes every installation that uses it | Refused, by the editors and on saving |
| Used by installations | Yes | Yes |
| Deleted | Only if nothing uses it | Never |

**Editing a working revision.** Before it is applied, a preview counts and lists installations, transmissions, subscriptions, and findings that come or go. One edit, one Undo step. Wiring, addresses set here, and subscriptions are not touched, as they are in other records. One thing follows the edit: a transmission has an entry with an ID of its own for each shared frame, so a frame that is added or removed is added or removed in every transmission. A frame on which an installation has set a value cannot be removed, until that value is taken back. In the scenario a layout edit gives **3 installations, 3 transmissions, 6 subscriptions**.

**Releasing a revision.** Its content gets a checksum. A saved revision whose content no longer fits it is an error.
- A definition can be released when its signals exist and none is retired. Their specification is then fixed, as it is by a baseline today (DM-04c, see 9.4).
- An interface can be released when every definition it names is released. The dialog offers to release them together.

**A new revision.** "New working revision" copies a released one. The parts keep their IDs, so that `ICD-IFC-0001-O1` is the same output in 1.2 and 1.3. Nothing moves to it by itself.

**Upgrading an installation.** The person selects the installations. For each one, one edit:

1. sets the device's `interfaceRevision`;
2. gives its instances the definition revision that the output names now. Instance, realization and frame IDs stay;
3. adds an instance for a new required output, without a realization;
4. keeps the instance of an output that is gone, and its transmission if the new definition revision does not have its encoding, and reports them;
5. keeps all subscriptions, and reports those that no longer fit, at both ends: what this LRU reads, and who reads what it sends. An FCC that accepts only 1.2 is not served by an ADC that now sends 1.3;
6. lists values set here that are no longer permitted.

The review shows this before it is applied. In the trial, giving ADC-C a definition revision with 100 Hz changed that frame and left the other two at 50 Hz.

**Editing a working interface** does the same for every installation that is pinned to it, since its outputs name the definition revisions.

**Giving an LRU an interface.** A migrated LRU has none, so this is an edit of its own. It needs a hardware type first, which many old projects do not state. Both can be made from an LRU that is there: a type with its ports, and an interface with what it publishes and reads. The person says what each installation may set, and what another LRU of the kind can do without. A message becomes the output with the same definition, and a subscription goes to the input that accepts it, if there is only one way. Otherwise the person chooses, and no second instance is made. Three LRUs whose messages were migrated to three definitions have to be consolidated before they can share an interface, see section 7. An interface can be taken off an LRU again. It keeps all it publishes and reads.

**Changing hardware** is separate from this. Another `typeId` is an error if the interface revision does not list it.

## 5. Routing

### One model

Every screen, check and calculation asks the same functions. They return two kinds of record.

```ts
interface Delivery {               // one for each instance and receiver, always
  message: Message;                // the instance
  sources: string[];               // its publisher. Old data can have none or several
  receiver: string;
  paths: Path[];                   // empty: not delivered
}
interface Path {                   // one for each REALIZATION, not for each bus
  realization: Realization;
  bus: string;
  from: Endpoint[];                // ports that can send, narrowed by Realization.port
  to: Endpoint[];                  // ports that can receive, narrowed by the binding
}
interface Transmission {           // one for each realization, whoever listens
  message: Message;
  realization: Realization;
  bus: string;
  senders: Endpoint[];
}
```

This is what the step "one function for connections, no change in results" (branch `work/connections`) has to return, so that it need not change again.

- **A second route** is two paths in one delivery. **A second source** is two deliveries. In the trial ADC-L sent on CAN-A and on CAN-B: FCC-2 had one delivery from ADC-L with two paths, and one from ADC-C.
- **Load** counts transmissions. One more subscriber on CAN-A left its load as it was.
- Nothing is looked up by message name or by name and bus. Three instances share a name.
- Device order stays, and so do the repeats that damaged data gives today. Otherwise results change.

### Inputs

| State | Shown as |
|---|---|
| Required, no subscription | Error: "ADC-R needs Aircraft_Configuration, and no source is assigned" |
| Optional, no subscription | Information: "not used" |
| Assigned, not delivered | Error for this source |
| Assigned to a definition revision that it does not accept, and that is not the same on the wire (issue 370) | Error, with what is sent and what is expected in each field that differs |
| All that differs is what an SSM means, and that is not known (issue 381) | Not assessed, no error |
| Accepted, and the sender has a label or ID of its own, and no other LRU sends that of the definition on the bus | Error, one for each sender, with the same list |
| The same, where another LRU has the ID of the definition on that bus | Nothing: each has to have its own |
| Accepted, and the sender has a slower rate or a layout of its own | Warning, with the same list |
| The ID set on each unit differs from that of the source | Error. Information while nobody stated it |
| More than one subscription | Refused (decision 1) |

In the trial ADC-L and ADC-C took `Aircraft_Configuration` from two different units, and ADC-R was reported as unbound, apart from an optional input that was not used.

An input also settles "my own side". Two identical FCCs both have "Air data 1". In one it is bound to ADC-L, in the other to ADC-R.

### Rules

| Rule | Level |
|---|---|
| An instance has a publisher | Error if not. An old one with several: error until one is chosen |
| The publisher has an interface, and the instance is one of its outputs | Error if not |
| Every required output has an instance | Error if not |
| An instance has a realization | Warning if not |
| The realization uses a port, encoding and bus that the output and the hardware allow | Error if not. Editors refuse it |
| The sending port is wired to the bus of the realization | Error if not (see 9.2) |
| An address is used once on one bus | Error if not, as today. The bus is the physical network |
| A device and its instance pin the same definition revision | Error if not (see 9.1) |
| Members of a redundancy group have the same interface and hardware | Warning if not |

0x18F on CAN-A, CAN-B and CAN-C gives no finding, also with today's check. On one shared bus it gives one for the second and one for the third frame. They can be told apart only if the interface declares `address` configurable. If a released revision does not, this takes a new revision.

## 6. What is generated

### Requirements

Two kinds, as the issue asks: common ones for the definition, and an allocation for each instance.

| | Text | Its ID is made of |
|---|---|---|
| Common | "Each LRU with the interface ADC-500 air data shall provide [Calibrated Airspeed] with a resolution of …" | Signal |
| Provided by an instance | "ADC-C shall provide [Calibrated Airspeed] to FCC-2 and FCC-3 in logical message AirData_Status." | Signal, instance |
| Sent | "ADC-C shall transmit [Calibrated Airspeed] on CAN-B in the AirData_Status frame (ICD-PHY-0402) …" | Signal, instance, realization, bus code |
| Received | "FCC-2 shall receive … on CAN-B …" | The same, and the device code |
| Stored, once the mapping names its subscription | "FCC-2 software shall store the value received from ADC-C in …" | Signal, device code, instance |

The exact form is that of #101. This model needs two things from it:

- **No ID is shortened because it happens to be unique today.** Otherwise a sibling that comes or goes moves it.
- **Requirements on the software of an LRU can name the instance.** Today they name the signal and the LRU only, and FCC-2 needs one for each airspeed.

Tried with IDs of that kind on the sample: ADC-2 is added, then what ADC-1 publishes is removed.

| | IDs of permanent IDs | Today's numbering |
|---|---|---|
| IDs lost by adding ADC-2 | 0 | 0 |
| IDs with another text after the removal | 33 | 67 |

The 33 are common requirements, whose subject goes from "Each of ADC-1 and ADC-2" to "ADC-2". The other 34 moved to another LRU, which is the fault of #101. With a subject taken from the interface, as in the scenario, removing ADC-C changed the text of **none**.

The subject names LRUs, as now, while an instance has no interface. So this design changes no text of a migrated project.

### Code

- A frame keeps the name it has today. An instance that is made from an interface, or as another one of a definition, gets a `code` when it is made. Its symbols end in it: `AirData_Status_ADC_L`.
- This cannot depend on the bus. In the trial, ADC-L also sent on CAN-B, and the header of CAN-B was no longer valid because of two equal names. With `code` it was. So was the header with all three on one bus.
- The address and the rate are the installation's. The payload struct is the definition's. Its own header holds it once for each definition revision and encoding. The bus header includes it and keeps its names as aliases, so that code which uses them compiles. This is a step of its own.
- A header is made with the rules of Checks for addresses and encodings, as since #115.

### Timing, load, exports

- Every result, finding and row of an export has the instance ID and the realization ID, and shows the publisher. `PathRef` in `timingSelection.ts` has the realization already.
- The software CSV gets a column `subscription`. A file without it works while a receiver has one source for a signal.

## 7. Storage and migration

### Files

Format 3 gives commits and releases a file each. Format 4 does the same for the records that several people add at the same time.

```
definitions/ICD-DEF-0142/R1.json     one revision. Never changed after its release
interfaces/ICD-IFC-0001/R1.json      one revision. The same
devices/ICD-DEV-0004.json            one LRU: ports, wiring, pin
messages/ICD-MSG-0142.json           one published instance, with its realizations
subscriptions/ICD-SUB-0142-0004.json one receiver of one instance
unplaced.json                        roles that lead nowhere, see below. Absent when there are none
signals.json, buses.json, ...        as before
committed/...                        the same once more, as last committed
```

`routing.json`, `messages.json`, `devices.json` and `realizations.json` go. Subsystems get a file of their own.

- **An LRU has its own JSON file**, as the first form of the issue suggested. It holds what belongs to the installation only. What it shares is in the interface.
- **Realizations are in the file of their instance.** They never belong to two, and whoever adds an installation adds both.
- **A record says its place.** Results name devices in the order of the project, and a folder has no order. In the trial results changed until each device, instance and realization had a number `place`. With equal places the ID decides, so two people who add at the end do not conflict.

**Tried with Git**, on the records of the sample, with `committed` changed as well:

| Two branches | One list for each kind of record | Format 4 |
|---|---|---|
| Each adds an installation that FCC-A reads, with numbers of their own | Conflict | Merges |
| The same, both with the next free number | Conflict | **Conflict** in the files of the device and the instance. See section 2 |
| Each adds a receiver to one instance | Conflict | Merges |
| Both add the same receiver | Merges | One subscription. Git stops in its file at who added it and when, and either side is right |
| Each gives one receiver another source | Conflict | Merges |
| One edits the definition, the other adds an installation | | Merges. The new installation has the edit |
| Each upgrades another installation | Merges | Merges |
| Each removes an LRU | Conflict | Merges |
| One removes an LRU, the other changes it | Conflict | **Conflict** in the file of the device, on purpose |
| Each makes a new R2 of one definition | | Conflict in `R2.json`, on purpose |

The merged folder held exactly both edits each time. Two other layouts were tried and dropped. With subscriptions *in the file of the receiver*, two new ADCs for one FCC conflict. With subscriptions *in the file of the instance*, two receivers conflict.

What Git merges can still be wrong together: two people assign one input, or one deletes what the other uses. Both are found by the checks after the merge. One removes a message and the other edits it: Git stops only at the file that was edited, and the steps are in [A project in Git](../git.md#one-branch-removed-a-message-and-the-other-edited-it). In a shared folder or a database the records of the message are one choice (`core/instances/removedTogether.ts`, #388).

**The cost.** The design of the sample takes about 40 files where it had 9, and `committed` as many again. A project with 200 LRUs, 1000 instances and 4000 subscriptions has over 5000, twice. Loading and saving have to be measured at that size. Saving writes only files that changed, as today. The journal, the lock and the recovery must work with folders whose content varies. Format 3 needs that for commits already. It should be built there so that any collection can use it.

Signals, buses and mappings stay lists. Two branches that each add a signal still conflict. With numbers of their own, keeping both is then the right answer. The same form can be given to them later.

### PostgreSQL

- Tables for `interface_revisions`, `definition_revisions` and `subscriptions`, one row each. Messages get the columns `definition_revision` and `publisher`. `message_roles` stays for projects that nobody has saved since, and is empty for the others: a step that changes the tables changes no stored record.
- The views `routing` and `message_signals` keep their columns and are made from the new tables, so queries go on working.
- The tables have one format for the whole database. Once somebody updates them, older versions are shut out of every project in it.

### The sample, before and after

`AirData_Status` today, shortened:

```
messages       ICD-MSG-0142  AirData_Status, 6 signals, 2 requirements
roles          ICD-MSG-0142  ADC-1 P, FCC-A S, FCC-B S, EICAS S
realizations   ICD-PHY-0301  CAN-A     F1: 0x18F, 50 Hz, 8 bytes, layout, code
               ICD-PHY-0302  A429-TX3  F1 to F4: labels 206, 203, 205, 213
```

After the migration:

```
definitions    ICD-DEF-0142  R1 "1" working: AirData_Status, 6 signals, 2 requirements
                 E0301-F1:        0x18F, 50 Hz, 8 bytes, layout, code
                 E0302-F1 to F4:  labels 206, 203, 205, 213
messages       ICD-MSG-0142  definition ICD-DEF-0142-R1, publisher ADC-1
                 ICD-PHY-0301  CAN-A     encoding E0301, F1 of E0301-F1
                 ICD-PHY-0302  A429-TX3  encoding E0302, F1 to F4 of E0302-F1 to F4
subscriptions  ICD-SUB-0142-0004  FCC-A
               ICD-SUB-0142-0005  FCC-B
               ICD-SUB-0142-0003  EICAS
```

The whole sample: 8 messages become 8 definitions and 8 instances, with 13 subscriptions. No interface is made up, and no device gets a pin.

### Rules of the migration

- **One definition for each message**, also when two have the same name. Nothing is merged.
- **New IDs are made from old ones**: `ICD-DEF-0142` from `ICD-MSG-0142`, `ICD-SUB-0142-0004` from the message and the device. Two people who convert the same folder on two branches get the same result.
- **Nothing is guessed or dropped.**

| Old data | Becomes |
|---|---|
| Several publishers | `publishersToSettle`, with the error there is today. The person picks one, or makes an instance for each |
| No publisher | An instance without a publisher, with the error there is today |
| A role for a message that is gone, or an empty role | Kept in `unplaced`. Empty roles mean nothing, but the checksums of old commits cover them |
| A realization of a message that is gone | Stays a realization. Its frames hold every value themselves, as there is no definition |
| A value that this version does not know, under the name of a new key | Kept in `aside` of its record |
| Sending ports and bindings that nobody stated | Left out. The wiring decides, as today |

- **Consolidation** is a command and not part of the migration. The person picks messages. A table shows every difference in signals, requirements, layouts, rates and addresses. The instances then share one definition revision, and keep their IDs, transmissions, frame IDs and subscriptions. Differences become values set here if an interface permits them, and otherwise stand in the way and say why.
  - *The order for a person*, with ADC-1 and two copies of it: make the hardware type from ADC-1 and give it to the others; make the interface from ADC-1 and permit the address; consolidate each message; give the others the interface. Consolidating comes before the interface of the *receivers*, since an input names the definition revisions it accepts.
  - *What is compared*: signals, requirements, subsystem and description have to be the same. Transmissions are matched to an encoding on the same kind of bus, and frames by label, address or content. With no way or several the person chooses, or keeps the transmission's own encoding, which is then added to the shared definition.
  - *A missing value stands in the way*: an installation can set another priority, but not none.
  - *Names*: the instances take the name of the shared definition. One whose name in the workbench or in code changes gets a `code`, so its symbols change once and are listed. The others keep theirs. An analog link has no place for a `code`, so two of one name on one link are refused.
  - *The proof is part of the edit*: the present form is worked out before and after, and the edit is refused if anything but the listed names differs.
  - *The way back* is Undo. Later, one instance can be given a definition of its own again, with the values it has then. Its names stay.
- **Requirement IDs do not change in this migration.** They are made of the instance ID, and that is today's message ID.

### History, releases and approvals

- Released baselines and old commits stay as stored, with their checksums and their requirement IDs. New ones say `format: 4`.
- The present form can be worked out from the new one. In the trial it had **the same checksum as the original**, for the design and the committed design, in five projects. So old commits can be undone and compared across the change, as `Rewind` does for format 1. An approval given before stays valid, through `sumsOf`.
- An old baseline is exported by the code for its form, so its files stay the same to the byte.
- A new baseline holds its definitions and interfaces with all revisions that it uses. It can be rebuilt from itself.
- The migration makes no pending change, because the committed design is converted with it.

### Older versions

- `FORMAT` becomes 4. A version that knows less refuses the folder with a clear message and leaves it alone. This was tried with today's version and a higher number.
- Opening converts nothing on disk. The first save does. **After that everyone on the project has to update.** Every project is affected, not only those with redundant LRUs, because messages are stored in another way.
- **Merge open branches first.** A branch from before the change has edited `devices.json`, which is gone. Git reports a conflict and cannot settle it. Formats 3 and 4 are planned for one version of the extension, so that teams go through this once.

### What was built, and where it differs

Every field is in [data-format.md](../data-format.md), and the tables are in [database.md](../database.md).

- **The files are those above**, with `subsystems.json` for the subsystems. The code is `storage/instanceFiles.ts` and `places.ts`.
- **A place keeps its number.** A record that goes between two others gets a number between theirs, so the files of the others stay as they are. The records are only numbered afresh when there is no room left between two.
- **A file of a revision has two numbers**: the place of the definition, and `order`, the place of the revision in it.
- **Who last changed a record is in its own file**, as `changed`. The design had not said where. One list for all would have been a conflict for every two people who add something.
- **A released revision starts with a checksum**, as commits and releases do, so a change by hand is noticed. It gets no new mark of who changed it, as the file is not written again.
- **Two people who add the same receiver** still have to settle one line in Git: who added it and when.
- **Names that are no safe file name**, and two records with one ID in damaged data, get a file of their own all the same. Nothing is lost before somebody decides.
- **In the database `message_roles` stays**, empty for a project that was saved in format 4. To drop it, the update of the tables would have had to convert every project.
- **The present form is worked out in memory** from the records, and not stored. A project that was changed past its records is refused, as proposed below, on the next edit and on saving.
- **Old commits, releases and approvals** stay as stored and are found by the checksums they had.

**What people read about changes.** The records are not what an engineer changed: a new rate is a value deep in a definition, and a removed message is a change of up to four kinds of record. So the stored changes and the words for them are apart (`core/changeWords.ts`).

- A message that one LRU sends, with one working revision, reads as it did before format 4: "Realization AirData_Status on CAN-A, rateHz, 50, 100". The answers recorded with format 1 hold for the screens without any translation.
- What is shared is said by name, revision and LRU: "AirData_Status, 1.3 · Rate, for ADC-L, ADC-C, ADC-R: 50 Hz becomes 100 Hz". "FCC-2: Air data 2, source: ADC-C.AirData_Status becomes ADC-R.AirData_Status".
- A new revision is told by what differs from the one it was made from. An upgrade says the same of a revision that was committed before, so the effect is said once, and not left out.
- A tick on Changes still stands for the stored changes behind a line. What is committed did not change. The numbers on the screens count lines.

### How the code can take the step

The present form derives from the new one. This allows a way with less risk:

1. Reading gives what is stored, and the present form worked out from it: messages with name and signals, `roles`, realizations with whole frames. Everything that only *reads* goes on.
2. Everything that *writes* goes through one set of functions, such as `setPublisher`, `subscribe`, `editDefinition`, `setAddress`. They change what is stored.
3. Saving compares the two. If somebody changed the derived form directly, it refuses. In the trial this found a fault in the trial's own script.

The derived `roles` and frames are read-only types, so the compiler finds the writers that are left. Step 3 has done this, see "The one door" in section 8.

## 8. The work

### What must do something else

The list comes from searching the code for every use of roles, publishers, subscribers, realizations and mappings. Files that were only searched and not read in full are marked °. `lib/` is `src/webview/lib/`, and `core/` is `src/core/`, where most of it went since.

**Core and storage**

| Files | Change |
|---|---|
| `core/model/types.ts`, `model/sample.ts` | The records of section 3 |
| `lib/instances/` | Built in step 2: revisions and effective values, the edits, the rules, the migration and the way back. `consolidate.ts` and `fromExisting.ts` were built ahead for step 6 |
| `core/routing.ts`, `lookup.ts`, `ports.ts`, `interfaces.ts`, `flows.ts` | The functions of section 5 |
| `storage/jsonFiles.ts`, `jsonRepository.ts`, `checked.ts`, `storable.ts`, `validate.ts`, `names.ts`, `migrate.ts`, `oldNames.ts` | Folders of records, format, shapes, references, names |
| `storage/postgresTables.ts`, `postgresRows.ts`, `postgresRepository.ts`, `copyProject.ts`° | Tables and views |
| `core/diff.ts`, `changes.ts`, `commits.ts`, `baselines.ts`, `approvals.ts`° | New collections, keys, `Rewind`, `sumsOf`. Differences of a shared definition say which LRUs they are for (`changeWords.ts`) |
| `core/usedIds.ts`, `newIds.ts`, `rename.ts`, `currentName.ts`, `people.ts`, `storage/peopleFile.ts`° | New kinds of ID, new numbers, marks and names. `newIds.ts` moves devices and buses, `newSignalIds.ts` signals, messages, descriptions and LRU types |

**Readers of `roles`**, which ask the functions instead: `extension/sidebarTree.ts`, `screens/Routing.tsx`, `screens/Signals.tsx`, and in `lib/` `addMessage`, `addSignal`, `addSignalReview`, `deviceCatalogue`, `deviceEdit`, `editMessage`, `fixLatency`, `flows`, `impact`, `lookup`, `ports`, `requirements`, `roleEdit`, `routing`, `signalCatalogue`, `suggestMappings`, `timingCandidate`, `usedIds`.

**Writers of frames, rates and layouts**, which have to say whether they mean the definition or one installation: `frames.ts`, `frameSettings.ts`, `deliveredEdit.ts`, `autoAssign.ts`, `addMessagePlan.ts`, `addSignalFrames.ts`, `editMessage.ts`, `editSignal.ts`, `changeRate.ts`, `fixLatency.ts`, `removeRealization.ts`, `busEdit.ts`, `discreteEdit.ts`, `timingWhatIf.ts`, `components/frame/*`, `FrameAddress.tsx`, `values/SentEditor.tsx`.

**Calculations and checks.** With one publisher for each instance most of them are right as they are, see "What the trial showed".

| Files | Change |
|---|---|
| `core/timing.ts`, `endToEnd.ts`, `endToEndDelay.ts`°, `delayView.ts`, `busLoad.ts`, `busBound.ts`, `deliveries.ts`, `delivered.ts`, `sampling.ts`° | No new rule. The publisher in every row and text |
| `core/coverage.ts`, `suggestMappings.ts`, `softwareCsv.ts`, `lookup.ts` (`mappingOf`) | By subscription |
| `core/checks.ts`, `health.ts`, `recordFindings.ts`, `dispositions.ts`, `inputFaults.ts`°, `extension/explorerFindings.ts` | The rules of section 5. Keys of today's findings stay, so accepted warnings stay accepted |
| `core/requirements.ts`, `analogRequirements.ts`, `requirementLinks.ts`° | Section 6 |
| `core/codegen.ts`, `codeNames.ts`, `codeNameChecks.ts`, `codeTemplates.ts`, `analogCode.ts` | `code`, and the shared payload header |
| `core/analogChecks.ts`, `analogEdit.ts`, `analogDelay.ts`, `analogBudget.ts`°, `discretes.ts`° | Section 9.7 |
| `core/impact.ts`, `designImpact.ts` | Counts for a shared edit and an upgrade |
| `lib/report/*`°, `reconcile.ts`, `releaseFiles.ts`, `prepareRelease.ts` | Source columns. `reconcile.ts` compares by subscription |

**Places that treat several publishers as unfinished**, and get simpler, because an instance has one: `roleEdit.ts`, `autoAssign.ts`, `analogEdit.ts`, `AddAnalogLink.tsx`, `addSignalRoutes.ts`, `addSignal.ts`, `addMessage.ts`, `routeTarget.ts`, `endToEnd.ts`. They keep the case for `publishersToSettle`.

**Screens**

| Screen | Change |
|---|---|
| Devices | Two parts: *Interfaces* with their revisions and who uses them, and *Installed LRUs*. Ports, inputs and sources of an installation (`DeviceCatalogue.tsx`, `DeviceFields.tsx`, `NewDevice.tsx`, `DeleteDevice.tsx`, `DeviceInspector.tsx`, `core/deviceEdit.ts`, `deviceCatalogue.ts`) |
| Messages | Pick a definition or make one. The page of a definition, with its instances. "Edit for all 3" is apart from "Set for ADC-L" (`logical/*`, `messageSearch.ts`) |
| Routing | A group for each definition, a row for each instance (`routingMatrix.ts`, `components/routing/*`, `components/interfaces/*`, `RouteProperties.tsx`) |
| Signals, Timing | One signal, its sources, and under each its receivers (`signalPlaces.ts`, `signalCatalogue.ts`, `SignalInspector.tsx`, `components/timing/*`°, `components/delays/*`°) |
| Software | A row for each source (`SoftwareTrace.tsx`) |
| Topology, Buses | Lines and traffic by instance. Members of a group side by side (`core/topology.ts`°, `FlowPanel.tsx`, `RolesPanel.tsx`, `BusInspector.tsx`) |
| Analog, Discretes, Connectors | Section 9.7. No change for Connectors |
| Requirements, Code, Health, Checks | Filter by source, new findings |
| Changes, Baselines | The new records, and revisions used |
| Philosophy | Definition and instance explained (`lib/philosophy.ts`°) |
| Side bar, Find Object, addresses | Interfaces and definitions as objects. Instances with their publisher (`sidebarTree.ts`, `objectIndex.ts`, `find.ts`, `explorerActions.ts`, `lib/selection.ts`°, `targets.ts`°, `timingSelection.ts`) |
| Other components that work out publishers themselves | `frame/FieldInspector.tsx`, `timing/PathDetail.tsx`, `logical/MessageTools.tsx`, `interfaces/InterfacePanel.tsx`, `interfaces/RouteInspector.tsx`, `StartHere.tsx`° |

**Guided workflows**

| Workflow | Change |
|---|---|
| Add LRU (#135) | "Install from an interface", several at once, each with ports and sources. Required outputs get their instances |
| Replace LRU (#138) | Hardware is checked against the interface revision. Instances and subscriptions stay |
| Add message (#137) | Existing definition or a new one. An existing one is sent in the form of one message between LRUs (#370) |
| Add signal | Adds to a definition, with the preview of section 4 |
| Change rate, Fix latency | For the definition, or for one installation if `rate` is configurable |
| Add bus | The realizations of a port that is wired |
| Prepare release | Names the working revisions that are in use, as a warning (decision 2) |

### What was built, and where it differs

As of 24 December 2026.

| Step | State |
|---|---|
| 1 to 3 | Built |
| 4 | Files and database (#194, #204), and the project in memory (#207), are built |
| 5 | Names in code (#198), requirement texts and exports (#202), and mappings by source (#215) are built |
| 6 | Definitions (#195, #201) and interfaces with upgrades (#197), and combining LRUs (#209), are built |
| 7 | Routing, Topology and Buses (#205), and the side bar, Find Object, Philosophy, the example and the guide (#199), Signals, Timing, Software and Health (#208), and the words of changes (#214) are built |
| 8 | Five workflows (#200), and Add message and Add signal (#211), are built |
| 9 | Built, as an option on the Code screen (#198) |

The screens are given an `InstanceView`, so they could be built and tried before the project held the records.

- **Edits go through `core/instances/present.ts`.** The table of "The one door" below named functions of `installations.ts` and `revisions.ts`. Those are for the new screens. The edits of before say what a message, a row of roles or a transmission is to be, and `present.ts` finds the records for it. So their callers did not change.
- **Whom an edit is meant for** is asked in one place, `SharedGate`: an edit that reaches a shared definition waits for the preview, wherever it was made. The callers in the list below did not each need a question. A released definition is not changed: a new revision with the change in it is offered.
- **Consolidation is a guided workflow**, Combine LRUs, and not a command for one message.
- **Findings for instances** show only in a project that has an interface, a second revision or a definition that several messages use. Otherwise the rules of before say all there is.
- **The second publisher of a message** is refused on Routing, and a message of its own is offered, as proposed.
- **The code of an instance** ends its names on an analog link as well, so two of one name can be on one link.
- **A second example** was added, with the scenario of section 1. The first one stays without redundancy.
- **Links** to a definition or an interface are `#/messages?definition=...` and `#/devices?interface=...`, each with an optional `revision`.

### Screens

**Devices, one installation**

```
ADC-C     ADC-500    interface ADC-500 air data 1.2    [Upgrade...]
          redundancy: ADC, channel C

Sends             Port   Bus     CAN ID              Rate             Received by
AirData_Status    CAN1   CAN-B   0x18F (from 1.2)    50 Hz (from 1.2) FCC-2, FCC-3

Needs                              Source
Aircraft_Configuration  required   CFG-2.Aircraft_Configuration       delivered on CAN-B
Maintenance_Request     optional   not used                           [Assign]
```

**Routing**

```
                            Publisher  Bus     FCC-1  FCC-2  FCC-3  FCC-4
v AirData_Status  1.2       3 sources
    ICD-MSG-0201            ADC-L      CAN-A     S      S
    ICD-MSG-0202            ADC-C      CAN-B            S !    S !
    ICD-MSG-0203            ADC-R      CAN-C                   S      S
> Aircraft_Configuration    2 sources
  FCC_ModeCmd               FCC-1      CAN-D     P      S
```

`!` is the cut wire of ADC-C: the subscription stands, nothing delivers it. A definition with one instance stays one row, as today.

**A shared edit**

```
Change AirData_Status 1.3 (working)
This changes 3 installations, 3 transmissions and 6 subscriptions.

  ADC-L  ICD-PHY-0401  CAN-A   to FCC-1, FCC-2    load 1.4 % -> 2.7 %
  ADC-C  ICD-PHY-0402  CAN-B   to FCC-2, FCC-3    load 1.4 % -> 2.7 %
  ADC-R  ICD-PHY-0403  CAN-C   to FCC-3, FCC-4    load 1.4 % -> 2.7 %
  Stays: wiring, CAN IDs set here, sources
                                               [Cancel]  [Change all 3]
```

**Topology** draws the members of a redundancy group side by side in one frame. Selecting FCC-2 lights the paths from ADC-L and ADC-C, and shows the one from ADC-C as missing when it is cut. The compact drawing, of a part or of more than 20 LRUs, groups the LRUs by subsystem and frames those of one redundancy group below each other (`lib/lanes.ts`). A group that is spread over subsystems, or not drawn whole, is named below the drawing.

### Steps

Each can be merged and released by itself. The order is that of the issue, cut finer. After each step the projects of today give the same results, compared as in `format1.test.ts`.

| | Step | Issue | Needs |
|---|---|---|---|
| 1 | **One function for connections.** On `work/connections` now | 2 | |
| 2 | **Records, rules, fixtures.** In `lib/instances/`. Types, revision rules and effective values as plain functions. The scenario, the shared-bus case, and the migration both ways. Not used by the app yet | 1 | |
| 3 | **One door for edits.** Every writer of roles, messages and frames goes through named functions. No new format | 2 | 1 |
| 4 | **Format 4.** Both kinds of storage, validation, changes, merges, history, releases. Screens as before | 2 | 2, 3, format 3 and the new numbers (#53) |
| 5 | **Results for several sources.** Checks, inputs, requirement texts, symbols, mappings by subscription, coverage, exports | 3 | 4, #101 |
| 6 | **Definitions and interfaces.** Edit with preview, release, new revision, install, upgrade, consolidate | 4 | 5 |
| 7 | **Views.** Devices, Messages, Routing, Signals, Timing, Topology, side bar | 4 | 5 |
| 8 | **Guided workflows** | 4 | 6 |
| 9 | **Shared payload headers** | 3 | 5 |

Nobody can make a second instance of a definition before step 6. So steps 4 and 5 show no half-finished results.

**In parallel:** 1 and 2, beside #53 and #101. After 5: 6, 7 and 9, and in step 7 each screen by itself. Step 4 touches storage as a whole and has to wait for format 3. Step 3 touches many files with small changes, and is best merged quickly.

With step 4 the requirements draft needs new words for DM-03 to DM-11, UI-04, VA-03 and VA-04.

### The one door

Step 3 is `src/core/designEdits.ts`. Nothing else puts messages, roles or realizations into a project.

| Function | What it does | Later served by |
|---|---|---|
| `publish`, `subscribe`, `unsubscribe` | Roles, cell by cell | `choosePublisher` or `publishDefinition`, `subscribe`, `unsubscribe` |
| `connect` | Publisher and receivers of a message in a workflow | The same |
| `unsubscribeAll` | An LRU that is removed | `removeDevice` |
| `addDefinition`, `editDefinition` | What a message is: name, description, subsystem, signals, requirements | `addDefinition` with `publishDefinition`, `editDefinition` |
| `removeMessage` | A message with its roles | An edit that `lib/instances/` does not have yet |
| `transmit`, `stopTransmitting` | A message on a bus, or off it | `transmit`, and an edit that is not there yet |
| `replaceTransmission` | A layout worked out anew | `editDefinition` |
| `editEncoding`, `setFrame` | Frames: rate, address, layout, code, signals | `editDefinition` or `setValue` |
| `editTransmission` | Bus, title, notes, analog channels | An edit of the transmission, not there yet |
| `forReading` | A copy to calculate with. Never stored | Stays, on the derived form |

`npm run typecheck` checks the sources a second time with `tsconfig.door.json`. There, messages, realizations and roles of a project have a type that only the door can make, and no value in them can be set. A writer that goes past is an error. `types/oneDoor.ts` holds the forms that must be refused.

- It covers the sources and not the tests. Some 200 places in 78 test files put projects together by hand.
- `push` and `sort` on one of the lists are not found. With read-only lists, some 230 places in 52 source files that only read would have to say so.
- Opening a project, discarding changes, merging and giving out other IDs put in a whole design. They are no edits of a message, and are marked `as Project`. They belong to step 4.

**Callers that cannot say whom they mean.** Those that change frames pass `'undecided'`. While a definition has one instance, both answers are the same edit, so everything here can start as an edit of the definition. The question comes up with the second instance, in step 6.

| Caller | Unclear | Proposal |
|---|---|---|
| Frame ID or label: `setFrameAddress`, from `FrameAddress.tsx` and Fix latency | All installations or this one | The definition. "Set for ADC-L" next to it where the interface lets an LRU set its address. An ARINC 429 label is in the layout and in the code name as well, so it is always the definition |
| Priority and jitter: `editFrame` in `frameSettings.ts`, "Clear it" in `FrameSettings.tsx` | The same | As the address and the rate they belong to |
| Rate beside a signal: `editSent` in `deliveredEdit.ts` | The same. Format and place are the definition | The definition, or this LRU where the interface permits it. The form asks when there are several |
| Change rate: `withFrames` in `changeRate.ts` | The same | A choice in step 2 of the workflow, for each frame. The definition is the default |
| Timing trial: `withCandidate` in `timingCandidate.ts` | The same | This LRU where that is permitted, as the trial is about one path. Otherwise the definition, and the comparison counts every bus that changes |
| Rates that are only tried: `withFrameRate` in `timingWhatIf.ts`, `optionsFor` in `fixLatency.ts` | The same | What the edit would do that they lead to. Never stored |
| Remove a frame: `remove` in `removeRealization.ts` | A frame is part of the encoding. The realization it is taken from belongs to one LRU | The definition, with the preview of a shared edit. To remove the whole realization always means this LRU |
| Lay out again: `applyAssignment` in `autoAssign.ts` | It replaces the frames of one realization, and may put one in place of several | The encoding, when only this LRU uses it. Otherwise a new encoding for this LRU, and the old one stays. If it is to differ in more than that, `separate` first |

These do not go by the reach, and have to be decided as well:

| Caller | Unclear | Proposal |
|---|---|---|
| A second publisher: `setRole` and `setRoles` in `roleEdit.ts` | Today a message then has two, and an error | Offer an instance of its own (`publishDefinition`). `publishersToSettle` only holds old data |
| A message on another bus: "Add realization" in `Messages.tsx`, `applyAssignment`, `buildAssignment` in `addSignalFrames.ts` | `transmit` brings its frames along, so it makes an encoding and a transmission at once | An encoding of the definition that fits the bus, if there is one. A new one otherwise |
| Delete a message: `deleteMessage` in `editMessage.ts` | The instance or the definition | The instance. The definition goes with the last one, if it was never released |
| Take a signal out: `takeOut` in `editMessage.ts` | The definition, but analog channels and mappings of single LRUs go as well | One edit of the definition that takes them out for all instances. The preview names them |
| Replace or rename a signal: `editSignal.ts` | It reaches every definition, and a released one cannot be changed | Working revisions are changed. For a released one a new revision is offered |
| Titles of realizations: `applyAssignment`, `emptyRealization`, `buildAssignment` | They repeat bus, address and rate as text, and nobody corrects them. The screens show a line made from the data instead, except for examples | None for new ones. Old ones stay |

### Acceptance

New test files are named here. Those marked * exist and are extended.

| Criterion | Step | Test that proves it |
|---|---|---|
| Scenario from one interface and one definition: three instances, six subscriptions | 2 (data), 6 (made in the app) | `threeAdc.test.ts`; `installLru.test.tsx` makes it by hand and gets the same data |
| Same input bound to different sources. Unbound required input apart from unused optional one | 5 | `inputs.test.ts`: two units for `Aircraft_Configuration`, ADC-R without one, one optional input |
| FCC-2 gets two airspeeds. ADC-C disconnected stays visible, ADC-L stays valid | 5 | `threeAdc.test.ts`, on deliveries, checks, timing and health; `routingScreen.test.tsx`* for the row |
| One source on two buses: one source, two paths. A subscriber more adds no load | 5 | `threeAdc.test.ts`; `busLoad.test.ts`* |
| 0x18F on three networks accepted, on one refused | 5 | `threeAdc.test.ts`, both fixtures, in Checks and in `headerReady.test.ts`* |
| Second publisher, wrong port, prohibited override refused | 3 and 4 (publisher), 5 | `subscriptions.test.ts`, `overrides.test.ts`: by editor, by saving and after a merge |
| Shared edit: preview, apply, undo. Wiring survives. One installation upgraded, two stay | 6 | `revisions.test.ts`; `sharedEdit.test.tsx` for counts 3, 3, 6 |
| Rename or remove a sibling: no other source, subscription or requirement changes | 5 | `siblings.test.ts`, and `requirementsBySource.test.ts` for the IDs *and* texts of requirements |
| Fixture through save, reopen, commit, baseline and export | 4, 5 | `repositoryContract.ts`*, for both kinds of storage; `baselines.test.tsx`*; release files against stored answers |
| Sample migrated with the same routing and timing. Ambiguous data. Old releases reproducible | 4 | `format4.test.ts`, on the pattern of `format1.test.ts`*: answers recorded before, five projects and the ambiguous cases of section 7 |
| Two branches merge (from #53) | 4 | `gitMerge.test.ts`: the table of section 7, with real Git |

### Risks

| Risk | What limits it |
|---|---|
| An edit goes to the derived form and is lost | Step 3, read-only types, and saving that refuses |
| Results of existing projects change | Recorded answers for every kind of output |
| An old commit or release can no longer be read | The way back is tested by checksum |
| Everybody has to update at once | A release note, as for format 2. Say it before the first save |
| A save of many files stops half way | The journal of format 3, tested with folders of records |
| Many files are slow, or a virus scanner makes them so | Measure on Windows as well, with a large project, before step 4 is merged |
| Someone changes three LRUs and meant one | Two separate commands, and the preview |
| One mapping counts for two sources | Step 5. Until then nobody can make the case |
| Large projects get slower by the derived form | Records that did not change are used again, as `names.ts` does. Measure with `largeProject.ts` |

### What the trial showed

A throwaway script held the new records, the migration and the way back in some 50 lines, in a copy of the code. It is not part of this branch. The test suite was not run on it.

**Migration.** The sample and the four test projects, the messy one included. Checks, deliveries, requirements, headers, loads, flows, signal catalogue and delays were compared.

| | Result |
|---|---|
| Results after the migration | Identical in all five |
| Saved, reopened, saved again, with the JSON repository of the workbench | Identical, and the same text in the files |
| Checksum of the derived form against the original | Equal, for design and committed design |
| History, and the one released snapshot there is | No new problem. Release files identical |
| A made-up case with two publishers, none, a missing message and two equal names | Nothing lost, same results |

That round trip used lists of records in the present files. The folders of section 7 were written, merged and read by a second script, with the sample. Requirements and findings were identical, but the journal was not involved.

**The scenario, with the calculations of today unchanged.** This is the main result: once each instance has one publisher, they do not have to learn about redundancy.

| | Result |
|---|---|
| Three ADCs on three buses | 6 flows, 36 deliveries (6 signals, 6 subscriptions), one sender for each load, headers valid, 0x18F three times without a finding |
| Saved and read again | The same, by checksum |
| ADC-C cut | Its 12 deliveries to FCC-2 and FCC-3 are disconnected, with an error for each receiver. ADC-L still delivers |
| ADC-L also on CAN-B | One source with two paths |
| All on CAN-A | The address clash is found. With addresses of their own and `code` in the symbols the header is valid |
| Wiring of ADC-L changed | Deliveries and requirements of ADC-C and ADC-R are the same |
| The differences of an upgrade applied, and undone | Both give the right design, by checksum |

**Where it broke:**

- One mapping for FCC-2 counted for both airspeeds: coverage said 2 of 12 for one variable. Hence `subscriptionId`.
- Two equal names in one header. Hence `code`.
- Common requirements listed the publishers, and changed with every sibling. Hence the subject from the interface.
- Files of their own lost the order of the devices. Hence `place`.
- Titles of realizations, such as "CAN-A · frame ID 0x18F · transmitted at 50 Hz", repeat values as text. After a shared edit they would be wrong. New ones should be made from the data, and old ones are left as they are.

The scenario has latency errors of 0.3 ms over the limit of 40 ms. They come from the sample's frame and a receiver rate chosen for the trial, not from the model.

**Not tried:** PostgreSQL, bindings, sending ports, refusing a prohibited value, a release made in the new form, analog and discrete links, any screen or workflow, speed with a large project.

## 9. Where the issue is open or cannot work as written

### 9.1 The definition revision has two homes

The device pins an interface revision, which names definition revisions. The instance has a definition revision as well. After a careless merge the two can differ. **Proposal:** keep both, as the issue says, since an instance of a device without an interface has no other. An upgrade writes both in one edit, and a difference is an error. *No decision needed.*

### 9.2 The bus of a realization has two homes

A realization holds port and bus, and the port is wired to a bus already. **Proposal:** the bus on the realization is where the message is *meant* to be, the wiring is what there *is*. A difference is an error. This is what keeps a cut wire visible. *No decision needed.*

### 9.3 Ports have no permanent ID

Realizations and bindings have to name a port, but a port has only a name, which people change. **Proposal:** `Port.id`, given by the migration in list order. *No decision needed.*

### 9.4 Signals have no revisions

A released definition is immutable, but its signals are records of their own. Someone could change the range of [Calibrated Airspeed] and with it every released revision. **Proposal:** a released revision fixes the specification of its signals, as a baseline does today. A change then makes a new signal, and a new definition revision to hold it. Descriptions stay free. *No decision needed, but it is felt by users.*

### 9.5 One sibling is upgraded, the receivers are not

If ADC-C goes to 1.3 with another layout, FCC-2 gets two layouts of one definition. The issue does not mention this. **Proposal:** `accepts` on the input lists the revisions it reads, and anything else is an error. A receiver without an interface cannot say. It gets a warning when its sources differ in revision, and the upgrade review lists it. *No decision needed.*

### 9.6 The reusable encodings

The issue has the definition *refer to* reusable encodings. **Proposal:** they are part of the definition revision and have IDs. A layout places the signals of its message, so it is of no use to another definition, and it has to be frozen with the revision. *No decision needed.*

### 9.7 Analog channels and discretes

An analog channel names its source and its receivers itself, with their electrical data. **Proposal:** these are ends of a wire, like ports, and make no route. As today, a check compares them with publisher and subscriptions. The channel stays with the realization. Sharing electrical data between siblings can come later. Discretes are not messages and are not shared. *No decision needed, but it limits what is defined only once.*

### 9.8 Numbers given out on two branches

See section 2. The issue does not mention it, and it stops two people from adding an installation each. *Decided: random numbers, see section 10.*

### 9.9 Selection among sources

Selecting, or voting, is not part of the issue and not of this design. FCC-2 can publish the value it selected as a signal of its own. *No decision needed.*

## 10. Decisions

Taken by the owner on 2026-12-24.

1. **One input takes one source.** An FCC that reads two ADCs has the inputs "Air data 1" and "Air data 2". Each has its own variable and its own state when it is not bound, and identical FCCs can differ in what they connect. One input with several sources was the other answer. It would need a smallest number of sources, and another way to tell the variables apart.

2. **A baseline can be released with working revisions in it.** There is a warning, and the baseline holds an exact copy, so it can be rebuilt. To release the revisions together with the baseline was the other answer. Every later edit of a message in an old project would then need a new revision.

3. **"Stale" and "value on loss" apply to each source by itself.** "FCC-2 shall declare [Calibrated Airspeed] from ADC-C stale when …". This was put to the owner as an engineering decision. To use the value on loss only when all sources are lost was the other answer. It would say something about selection, which the model does not know.

4. **New records get random numbers of six digits.** `ICD-DEV-482137` in place of `ICD-DEV-0090`, for all kinds of record. IDs that exist stay. Two people can then each add an installation on a branch, and Git merges both. Short numbers in order were the other answer. Two such branches would conflict each time.
