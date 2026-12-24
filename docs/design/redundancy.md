# Redundant LRUs

How the workbench should describe several identical LRUs, such as a left, a right and a centre air data computer. This is a proposal for issue #164. Nothing of it is built. The decisions for the owner are in section 9.

**In short.** Add a *redundant set*. Messages, and who publishes and receives them, are given once for the set. Each LRU in the set keeps its own ports and wiring. Every frame says which LRU sends it, and every receiver can say which LRUs it listens to. A project without sets stays exactly as it is.

## 1. The problem

### The example

It is used in the whole document.

| LRU | Wired to | Role |
|---|---|---|
| ADC-L | A429-L | Publishes `AirData_Status` |
| ADC-R | A429-R | Publishes `AirData_Status` |
| ADC-C | A429-C | Publishes `AirData_Status` |
| FCC-A | A429-L, A429-C | Listens to ADC-L and ADC-C |
| FCC-B | A429-R, A429-C | Listens to ADC-R and ADC-C |

`AirData_Status` (ICD-MSG-0142) holds four signals. One of them is [Calibrated Airspeed] (ICD-SIG-0611). Each ADC sends it in a realization of its own: ICD-PHY-0401 on A429-L, ICD-PHY-0402 on A429-R, ICD-PHY-0403 on A429-C.

A second form of the example puts all five LRUs on one bus, CAN-A, with one frame of six signals for each ADC. It is harder, because the bus no longer tells who the sender is.

### What today's model cannot say

Today a message has roles by device, and realizations by bus. Three facts have no place:

1. **ADC-L, ADC-R and ADC-C are the same thing three times.** Each is a separate device. That they share an LRU type says that the hardware is the same, not that the function is.
2. **Which ADC sends a frame.** A realization names a message and a bus. The sender is worked out as "whoever publishes the message".
3. **Which ADC a receiver needs.** A subscriber needs the message, from anyone.

This was tried with the present code, all three ADCs marked as publishers:

| What the workbench says today | What is true |
|---|---|
| Error: "3 devices publish this message. It needs exactly one." | It is meant |
| "Each of ADC-L, ADC-R and ADC-C shall transmit [Calibrated Airspeed] on A429-L" | Only ADC-L does |
| The load of every bus names three publishers | Each bus has one |
| 8 required deliveries, 4 signals to 2 receivers | 16: each receiver needs each signal from two ADCs |
| FCC-B is owed a route from ADC-L | It does not listen to ADC-L |
| **Nothing new when the wire from FCC-A to A429-C is cut** | FCC-A has lost its second source |
| On CAN-A, two of the three frames are left out of the header, because their names are equal | All three are needed |

The cut wire matters most. The message still arrives by another way, so the tool is content. Redundancy can be lost and nobody is told.

## 2. The options

### Option A: a redundant set (recommended)

A set is the shared definition. Its members are the instances.

| Record | New | Meaning |
|---|---|---|
| `sets[]` | `{ id: 'ICD-SET-0001', name: 'ADC', code, title }` | The set |
| `Device.setId` | `ICD-SET-0001` | The device is a member |
| `roles[message][party]` | A party is a set or a device | A role of the set holds for every member. A member's own entry goes before it |
| `Realization.source` | A device | Who sends it. Required when a message has more than one publisher |
| `Realization.senderCode` | Text, fixed when the realization is made | Tells requirement IDs and code names apart. See section 3 |
| `sources[message][receiver]` | `{ 'ADC-L': true, 'ADC-C': true }` | Which publishers a receiver needs. Absent means every one |

The example:

```
sets      ADC: members ADC-L, ADC-R, ADC-C
roles     AirData_Status:  ADC = P,  FCC-A = S,  FCC-B = S
sources   AirData_Status:  FCC-A = ADC-L, ADC-C     FCC-B = ADC-R, ADC-C
frames    ICD-PHY-0401 on A429-L from ADC-L
          ICD-PHY-0402 on A429-R from ADC-R
          ICD-PHY-0403 on A429-C from ADC-C
```

A **connection** is one message, from one source, to one receiver, on one bus, in one realization. The example has four. A connection is worked out and not stored, by one function that everything else calls. The bus is known from the realization and the wiring. Stored a second time, it could contradict them.

The rule "exactly one publisher" becomes "exactly one publishing party: one device, or one set".

FCC-A and FCC-B can be a set too. Then `FCC = S` is given once, and `sources` still says which ADCs each one takes.

### Option B: the smallest change

The model stays. Three things are added: a group name on the device, `source` on the realization, and `sources` for receivers. The rule allows several publishers when they are of one group. Roles are still given to each device.

### Option C: no change to the model

Each side gets a message and signals of its own: `AirData_Status_L` with [Calibrated Airspeed L], and so on. The workbench could help with a "copy for another side" command.

### Compared

| | A: set | B: group mark | C: copies |
|---|---|---|---|
| "The LRUs are identical" | Stated once | Repeated for each LRU, compared by a check | Repeated, and nothing knows that they belong together |
| Add a signal to all three | One edit | One edit to the message | Three signals, three messages |
| Give the ADCs a new message to receive | One edit | Three edits | Three edits |
| Instances can drift apart unnoticed | No: a difference is an entry of its own | Only if the check is read | Yes |
| Which ADC sends, which are needed | Yes | Yes | Yes, by name |
| A cut wire is reported | Yes | Yes | Yes, already today |
| [Calibrated Airspeed] stays one signal (DM-04a) | Yes | Yes | No |
| Requirements for the example | 152, of which 44 HLR | The same | 272, of which 132 HLR |
| Changes to calculations | Large | The same | None |
| Changes to roles, storage and editing | Large | Small | None |
| New data format | Yes | Yes | No |

**Recommended: A.** The issue asks that identical LRUs *share* their messages. Only A does so. B costs almost as much, because the hard part is the same in both: loads, delays, deliveries, requirements and code have to go by sender and no longer by bus. A adds the part that keeps the instances identical.

C is honest about what it is, and it works today. A team that cannot wait can use it. But after a baseline the specification of a signal is fixed (DM-04c), so each change then means three retired signals and three new ones.

### Why a set and not the LRU type

Hardware types exist already, and they are close. But a type says what the *hardware* is.

- Two displays with the same part number can have different functions and messages.
- FCC-A and FCC-B are the same hardware. In the sample project FCC-A publishes `FCC_ModeCmd` and FCC-B receives it.
- The left ADC can be replaced by a newer revision. It is then of another type, and still the left ADC of the set.

So the set carries the function and the type carries the hardware. Usually the members of a set share a type. A check says so when they do not, as a warning.

### How an instance deviates

| Deviation | How it is given | How it is shown |
|---|---|---|
| ADC-C does not publish `AirData_Status` | An entry `''` for ADC-C in `roles`: "not, although the set does" | "None, differs from ADC" and a mark |
| FCC-A publishes what FCC-B receives | Entries for the members, none for the set | "Own role" |
| Another bus, address or rate | On its own realization, as today | Bus and address are always the member's own. A rate or layout unlike the siblings gets a mark |
| Other hardware, sampling or connector | On the device or its type, as today | A warning when it differs |
| Other sources | `sources` for that receiver | Always listed |

What comes from the set is marked `<Mark kind="inherited" from="ADC">`, as the properties panel does now for LRU types. "Use the set's role again" removes the member's own entry.

## 3. Three times [Calibrated Airspeed]

### Identity

The signal stays **one record**, ICD-SIG-0611. Its meaning, unit, range and limits are the same whoever sends it, and DM-04b already says so. What a receiver has three times is an *instance*: the signal **and** the source device.

| | Today | With sets |
|---|---|---|
| Address of a received value | signal, receiver | signal, **source**, receiver |
| On screen | [Calibrated Airspeed] | [Calibrated Airspeed] from ADC-L |
| In an address of a page | `signal`, `realization`, `frame`, `receiver` | The same. The realization already tells the source, except where nothing carries it yet. There `source` is added |

No new permanent ID is made up for an instance. The two IDs it consists of are permanent already.

The source is only written where it tells something. With one publisher, everything reads as it does now.

### Software variables

A software mapping is found today by device and signal. So FCC-A can name one variable for [Calibrated Airspeed], and needs two. `SoftwareMapping` gets an optional `source`:

| Device | Signal | Source | Variable |
|---|---|---|---|
| FCC-A | [Calibrated Airspeed] | ADC-L | `adc_in.left.cas_kt` |
| FCC-A | [Calibrated Airspeed] | ADC-C | `adc_in.centre.cas_kt` |

- A mapping without a source keeps its meaning and its requirement IDs.
- When its receiver has several sources, coverage reports that it does not say which one it is for.
- What the ADCs publish is the same software, so a mapping can be given to the set. A member's own goes before it.
- "Suggest names" finds the same name for both sources today, because it leaves out the last part of `ADC-L`. It has to add the source or leave the variable blank.

FCC-A and FCC-B run the same software too, but FCC-A reads ADC-L where FCC-B reads ADC-R. "My own side" is not modelled. Such receivers need a mapping each, though the variable can have the same name, such as `adc_in.own_side.cas_kt`.

### Requirement IDs

IDs that exist must not change, and must not come to mean something else. The realization keeps a `senderCode`, set once when it is made, as devices and buses keep a `code`. It is only given to realizations of a set.

| Requirement | ID |
|---|---|
| Existing, or one publisher | `LLR-0611-CAN-A-010`, as now |
| Sent by ADC-R on CAN-A | `LLR-0611-CAN-A.ADC-R-010` |
| Received by FCC-B from ADC-R | `LLR-0611-CAN-A.ADC-R-FCC-B-010` |
| Stored by FCC-A from ADC-C, once the mapping has a source | `LLR-0611-FCC-A.ADC-C-020` |

The trial showed why the code is needed. ADC-2 was added beside ADC-1 on CAN-A in the sample project. Without the code no ID is lost, but `LLR-0611-CAN-A-FCC-B-010` and five more come to speak of the frame of the *other* ADC. When ADC-1 is later removed, 36 IDs say something else. With the code, those six IDs go away and new ones take their place, and removing ADC-1 changes the meaning of none.

This is the fault of issue #101 in a worse form: IDs numbered by place in a list. #101 should be settled before, or together with, the step that adds requirements by source.

The wording changes too:

| | Text |
|---|---|
| HLR-010 | "ADC-L and ADC-C shall each provide [Calibrated Airspeed] to FCC-A …", a sentence for each receiver when their sources differ |
| LLR for a frame | Names the one sender |
| HLR-080, stale | Holds for each source by itself |
| HLR-090, value on loss | Applies when *no* source that the receiver takes is usable. This is a proposal: somebody who knows the system has to confirm it |

### Generated code

- With a header for each bus, ADC-L and ADC-R on their own buses are already told apart: `A429_L_…` and `A429_R_…`.
- On a shared bus the sender code is added: `AirData_Status_ADC_L`, `AirData_Status_ADC_R`. A name somebody has entered for a frame still goes first.
- Conversions and layouts are repeated for each frame. Sharing one struct among siblings is a later refinement.

### Selection and voting

| In scope | Out of scope |
|---|---|
| Which sources each receiver takes | Which source it uses at a given moment |
| A delay, a load and a delivery for each source | Mid-value select, voting, comparison limits, latching |
| A free text on how the receiver selects, exported with its requirements | Any calculation on that text |
| The selected value as a signal that the receiver itself publishes | A link between that signal and its inputs |

Two arrangements are **not** covered. One is a pair of LRUs that take turns to send one and the same frame, where only the channel in control sends. The model would count two frames. The other is a relative source, "own side", as said above.

## 4. Storage

The issue suggests a JSON file, or a table, for each LRU. **This does not solve redundancy.** Three files for three ADCs hold the same roles three times, unless something says that they are shared. That something is the set. With the set, the present files are enough. How the files are split is a separate matter.

| | Present files | One file for each LRU |
|---|---|---|
| Edits to two LRUs on two branches | Merge | Merge |
| Edits to different fields of one LRU | Merge | Merge |
| Each branch adds an LRU, different IDs | **Conflict** at the end of `devices.json` | Merge |
| Each branch adds an LRU, the same new ID | Conflict | Conflict |
| Each branch commits in the workbench | Conflict in `changes.json` (#53) | The same |
| Size | `devices.json` is 3 KB of about 100 KB in the sample. `changes.json` is 53 KB | No gain worth having |
| PostgreSQL | One row for each device already | Nothing to do |
| Saving all or nothing | 12 known files: journal, lock and recovery go through that list | The list varies. [commit-storage.md](commit-storage.md) calls this the part with most risk |
| References | A connection joins two LRUs and a bus | It fits in neither LRU's file |

The first five rows were tried with Git. One file for each LRU helps in one case, two added LRUs. If the owner wants it, it belongs with the folder change for #53, which has to solve the varying list of files anyway.

**What is stored for sets.**

- JSON: two new files, `sets.json` and `sources.json`. Both are absent while unused. `routing.json` holds nothing but the roles, so `sources` cannot join it without changing its form.
- `sources` is a map and not a list. When two people each add a source, the merge of the workbench reports a conflict for a list and none for a map.
- PostgreSQL: `sets` and `message_sources` become tables. The `routing` view has to unfold a set into its members. If it does not, a query for ADC-L finds nothing.
- References go by ID as everywhere: `ICD-SET-0001`, `ICD-DEV-0011`. Names are put in when reading (`storage/names.ts`). For that, set and device names have to be unique *together*.

## 5. Migration

**Nothing is converted.** A project without sets needs no migration, and its files stay as they are.

| | What happens |
|---|---|
| Existing folder | Opens as now. All that is new is optional |
| Existing IDs | None changes. Devices, messages, signals, realizations and frames keep theirs |
| Existing requirement IDs | None changes while a project has no set |
| Released baselines and commits | Not touched. Checksums leave out what is absent, so they stay valid. This was checked |
| Making a set from existing LRUs | A command, not a migration. The person sees which roles move to the set and which requirements change, and confirms. It is one Undo step |
| Existing ADC-1 that gets a sibling | Its realization gets a `source`, but no sender code, so its transmit IDs stay. IDs for receiving can go, as section 3 shows. The preview lists them |
| New set IDs | `ICD-SET-` joins the prefixes in `usedIds.ts`, so a deleted ID is not given out again |

**Older versions.** Version 0.0.21 opens a folder with a set. It then reports "No device publishes this message" and "Refers to device ICD-SET-0001, which does not exist." It keeps what it does not know, but somebody could "repair" the roles. So the format goes up to **3**. An older version then refuses the folder with a clear message and leaves it alone. This was checked.

**Only where it is needed.** Today a folder always gets the newest format number. Here the number written should be the lowest one that fits: 2 while the project has no set, no source and no sender, and 3 from the first one on. Then a team can update one by one. This is a new rule for `FORMAT` and needs a test of its own.

**PostgreSQL is stricter.** The tables have a format for the whole database. Once somebody updates them, older versions are shut out of *every* project in it. The update is a step that a person starts, as now, and the message has to say this.

## 6. What must do something else

The list comes from searching the code for every use of roles, publishers, subscribers, buses of a message, and mappings. Files that were only searched and not read in full are marked °. Paths are below `src/`. `lib/` stands for `webview/lib/`.

### The core

| Files | Change |
|---|---|
| `webview/model/types.ts`, `model/keys.ts` | The new records |
| `lib/lookup.ts` | `roleOf`, `devicesWith` and `messagesAt` take the set into account. `mappingOf` takes a source |
| `lib/routing.ts` | One new function for connections. `publishersOf`, `sourcesOf`, `receiversOn`, `carrierBuses`, `sendingBuses`, `routingIssues` and `trafficOn` go by realization and sender, not by bus |
| `lib/ports.ts`, `lib/interfaces.ts`, `lib/flows.ts` | Routes, port use and flows for each source |

**Direct readers of `roles`.** They see a set as an unknown device until they ask `lookup.ts`: `extension/sidebarTree.ts`, `screens/Routing.tsx`, `lib/impact.ts`, `timingCandidate.ts`, `deviceEdit.ts`, `editMessage.ts`, `deviceCatalogue.ts`, `ports.ts`, `roleEdit.ts`, `fixLatency.ts`, `addSignal.ts`, `addSignalReview.ts`, `usedIds.ts`, `flows.ts`, `storage/names.ts`, `storage/validate.ts`, `storage/oldNames.ts`, `model/sample.ts`.

### Calculations

| Files | Change |
|---|---|
| `lib/timing.ts`, `endToEnd.ts`, `endToEndDelay.ts`°, `delayView.ts`, `delayModel.ts`°, `sampling.ts`° | A delay for each connection. On a shared bus the trial had 36 rows before and 24 after: the 12 that went were for sources nobody takes |
| `lib/timingSelection.ts`, `timingCandidate.ts`, `timingWhatIf.ts`, `latencyBudget.ts` | A path is already unique by its realization. Only the source has to be named |
| `lib/busLoad.ts`, `busBound.ts` | Each frame counts for its own sender. The note "counted once" goes when the sender is known |
| `lib/deliveries.ts`, `delivered.ts`, `coverage.ts` | A delivery for each source. Today the worst route stands for all, which is right for two ways from one source and wrong for two sources |
| `lib/analogDelay.ts`, `analogChecks.ts`, `analogBudget.ts`°, `discretes.ts`° | A channel names its source device already. The check that every subscriber on the link reads it goes by source |
| `lib/changeRate.ts`, `fixLatency.ts`, `designImpact.ts`, `impact.ts`, `removeRealization.ts` | Say which source is affected, and which others remain |

### Checks

| Files | Change |
|---|---|
| `lib/checks.ts`, `routing.ts` | "One publisher" becomes "one publishing party". **New errors:** a frame without a sender where there are several, a needed source without a route, a sender that does not publish, a source that is no longer a member. **New warnings:** siblings with different types, layouts or rates, and a source that nobody takes |
| `lib/health.ts` | More items under assignment and latency. The link to a finding is made from message and receiver, and needs the source |
| `lib/codeNameChecks.ts`, `inputFaults.ts`°, `recordFindings.ts`, `extension/explorerFindings.ts` | Findings about a set and its members |
| `lib/dispositions.ts`, `review.ts`° | An accepted warning is found again by its key. A key without a source has to stay as it is |
| `storage/validate.ts` | Accepts a set where a role is expected. The trial was refused here |

### Requirements, code and exports

| Files | Change |
|---|---|
| `lib/requirements.ts`, `analogRequirements.ts`, `requirementLinks.ts`° | IDs and text of section 3 |
| `lib/codegen.ts`, `codeNames.ts`, `codeTemplates.ts`, `analogCode.ts` | Sender in frame names on a shared bus, and as a value a template can use |
| `lib/softwareCsv.ts` | A `source` column. A file without it still works, and never overwrites a mapping that has a source |
| `lib/suggestMappings.ts` | Names by source |
| `lib/report/reportModel.ts`°, `reportCsv.ts`°, `reportPdf.ts`°, `flow.ts`°, `scope.ts`°, `reconcile.ts` | A source column. `reconcile.ts` compares subscriptions with results, and has to count by source or a missing one is hidden |
| `lib/releaseFiles.ts`, `prepareRelease.ts` | The same files with the new content. Those of an old baseline have to come out byte for byte as before |

### Changes, names and storage

| Files | Change |
|---|---|
| `lib/diff.ts`, `changes.ts`, `commits.ts`, `baselines.ts` | Two more collections. Mappings are found by device, signal **and** source |
| `lib/rename.ts`, `currentName.ts`, `usedIds.ts`, `newIds.ts`° | Rename a set. Names unique across sets and devices |
| `lib/people.ts`, `storage/peopleFile.ts`° | Who changed a set |
| `storage/jsonFiles.ts`, `names.ts`, `oldNames.ts`, `checked.ts`°, `storable.ts`°, `migrate.ts`° | Files, format 3, ID and name |
| `storage/postgresTables.ts`, `postgresRows.ts`, `postgresRepository.ts`, `copyProject.ts`° | Tables, views, copying between forms |

### Editing helpers that refuse several publishers, or take the first

| Files | Today |
|---|---|
| `lib/roleEdit.ts` | Refuses or warns on a second publisher |
| `lib/autoAssign.ts` | "Keep exactly one in the routing matrix first." |
| `lib/analogEdit.ts`, `components/analog/AddAnalogLink.tsx` | Need exactly one publisher |
| `lib/addSignal.ts`, `addSignalRoutes.ts`, `addSignalFrames.ts`, `addMessage.ts`, `addMessagePlan.ts` | Treat several publishers as unfinished |
| `lib/routeTarget.ts`, `screens/Messages.tsx` | Name the only publisher |
| `lib/deviceEdit.ts`, `editMessage.ts`, `editSignal.ts`, `busEdit.ts`, `discreteEdit.ts` | Deleting or moving a member has to clean up its sources and its own roles |

### Screens

| Screen | Change |
|---|---|
| Philosophy | One sentence on sets in the Device layer (`lib/philosophy.ts`°) |
| Signals | "From" in every list of places and receivers (`signalPlaces.ts`, `signalCatalogue.ts`, `SignalInspector.tsx`) |
| Messages | A sender for each realization, "Add for the other members" |
| Devices | Sets as groups, a page for the set. See section 7 (`DeviceCatalogue.tsx`, `DeviceFields.tsx`, `NewDevice.tsx`, `DeleteDevice.tsx`, `DeviceInspector.tsx`) |
| Buses | Load and traffic by sender (`BusInspector.tsx`) |
| Discretes | No change to the model: a link already names both ends. Compare siblings later |
| Analog | The source of a channel is picked from the members |
| Connectors | No change. Pins belong to one device. "Copy from a sibling" could come later |
| Topology | Sets drawn together. See section 7 (`lib/topology.ts`°, `FlowPanel.tsx`, `RolesPanel.tsx`) |
| Routing | Set columns, sources. See section 7 (`routingMatrix.ts`, `components/routing/*`, `components/interfaces/*`, `RouteProperties.tsx`) |
| Timing | "From" in lists, paths and comparisons (`components/timing/*`°, `components/delays/*`°) |
| Software | A row for each source, coverage by source |
| Requirements | Filter by source |
| Code | The names of section 3 |
| Health, Checks | The new findings. "Open route" goes to the source |
| Changes, Baselines | Sets and sources in comparisons |
| Side bar, Find Object, Command Palette | Sets as a level above their members (`extension/sidebarTree.ts`, `objectIndex.ts`, `find.ts`, `explorerActions.ts`) |

**Components that work out publishers, receivers or mappings themselves**, beside those named above: `SoftwareTrace.tsx`, `frame/FieldInspector.tsx` with `lib/frameSelection.ts`, `timing/PathDetail.tsx`, `logical/MessageTools.tsx`, `interfaces/InterfacePanel.tsx`, `interfaces/RouteInspector.tsx`, `addMessage/AddMessage.tsx`, `addSignal/AddSignal.tsx`, `addSignal/MessageStep.tsx`, `replaceLru/ReplacementStep.tsx`, `replaceLru/ReviewStep.tsx`.

Addresses and selection need the source where nothing carries the message yet: `lib/selection.ts`°, `targets.ts`°, `messageSearch.ts`.

### Guided workflows

| Workflow | Change |
|---|---|
| Add LRU (`addLru.ts`, `components/addLru/*`) | A first question: a new LRU, or another member of a set. A member needs only a name, wiring and addresses |
| Add bus (`addBus.ts`) | Wiring a member shows which sources become reachable |
| Add message (`addMessage.ts`, `addMessagePlan.ts`) | The publisher can be a set. A frame for each member, with one layout and an address each |
| Add signal (`addSignal*.ts`) | The frame step edits the frames of all members together |
| Change rate (`changeRate.ts`) | All siblings, unless the person picks one |
| Fix latency (`fixLatency.ts`) | One source at a time. Offers to do the same for the siblings |
| Replace LRU (`replaceLru.ts`) | The new hardware takes over the membership. Warns that the types differ |
| Prepare release (`prepareRelease.ts`) | The assessment counts deliveries by source |
| Shared parts (`guided/hardware.ts`, `LruSetup.tsx`, `StartHere.tsx`°) | A set where an LRU can be picked |

### If layouts are shared later

Every place that writes a frame has to know whether it changes one member or all: `frames.ts`, `frameSettings.ts`, `deliveredEdit.ts`, `autoAssign.ts`, `addMessagePlan.ts`, `addSignalFrames.ts`, `editMessage.ts`, `editSignal.ts`, `changeRate.ts`, `fixLatency.ts`, `removeRealization.ts`, `timingWhatIf.ts`, `components/frame/*`, `FrameAddress.tsx`, `values/SentEditor.tsx`. That is why it is a step of its own.

## 7. Screens

### Devices

The catalogue shows a set as a group that can be closed.

```
Devices                                                   [Add LRU]
------------------------------------------------------------------
v ADC   Air data computer   set of 3      sends 1   receives 0
    ADC-L    A429-L         type ADC-100
    ADC-R    A429-R         type ADC-100
    ADC-C    A429-C         type ADC-200   ! type differs from the set
  FCC-A      A429-L, A429-C               sends 0   receives 1
  FCC-B      A429-R, A429-C               sends 0   receives 1
```

The page of a member shows what comes from the set and what is its own.

```
ADC-C      member of ADC  (ADC-L, ADC-R)              [Open set]

Messages
  Message          Role                       Bus       Goes to
  AirData_Status   Publishes  (from ADC)      A429-C    FCC-A, FCC-B

Differs from the set
  LRU type ADC-200. The others have ADC-100.
```

The page of the set has the messages once, and a table with a row for each member: ports, buses, addresses, differences.

### Routing

A set is one column that can be opened. A closed column shows the role, and a mark when a member differs.

```
                      ADC (3)     FCC-A        FCC-B
AirData_Status        P           S  2 of 3    S  2 of 3

opened:
                      ADC     | ADC-L    ADC-R    ADC-C  | FCC-A    FCC-B
AirData_Status        P       | A429-L   A429-R   A429-C | S 2 of 3 S 2 of 3
```

"2 of 3" says how many sources the receiver takes. It does not say that something is wrong. The inspector of the cell says which, and there they are chosen:

```
FCC-A receives AirData_Status

Takes it from      Bus        Frame          Slowest delay
[x] ADC-L          A429-L     ICD-PHY-0401   12.0 ms
[ ] ADC-R          no common bus
[x] ADC-C          not delivered: no bus joins ADC-C and FCC-A     ! error

How FCC-A selects:  ____________________________________________
```

The figures are made up. The last line is the cut wire that nobody is told of today.

### Topology

Members stand side by side in a frame with the name of the set. A click on the frame selects the set, a click on a card one member.

```
  +- ADC --------------------------------+
  |  [ADC-L]      [ADC-C]      [ADC-R]   |
  +-----|------------|------------|------+
        |            |            |
  ======+== A429-L   |            |
        |      ======+== A429-C   |
        |        |        |  =====+== A429-R
        |        |        |       |
       [  FCC-A  ]       [  FCC-B  ]
```

- With FCC-A selected, only the paths from its own sources are lit.
- "Show sets as one card" folds the frame into one card with "×3". The lines then carry the number of members.
- The text list "Buses and attached devices" names the set behind each member.

## 8. Steps

Each step can be merged and released by itself. After each one, a project without sets has to give the same checks, loads, delays, requirements, headers and reports as before, compared byte for byte.

| | Step | Useful alone because | Needs |
|---|---|---|---|
| 1 | **One function for connections.** Everything asks it instead of working out buses again. No change in results | Less code that can disagree | |
| 2 | **Settle #101.** Requirement IDs that do not depend on order | It is a fault today | |
| 3 | **Sets, sources and senders in the model.** Format 3, both kinds of storage, validation, changes, checks. A simple form to make a set and pick sources | Redundancy can be stated, and a lost source is found | 1 |
| 4 | **Results by source.** Loads, delays, deliveries, health, requirements, code, reports | The figures and texts are right | 2, 3 |
| 5 | **Screens.** Devices, Routing, Topology, side bar | Large sets are easy to read | 3 |
| 6 | **Software by source.** Mapping, coverage, CSV, suggestions | Two variables for two sources | 4 |
| 7 | **Guided workflows** | A fourth ADC in a few steps | 3; better after 5 |
| 8 | **Layouts stored once** for the set | One edit instead of three | 4 |

**Between 3 and 4** a project with sets would have right checks and wrong loads and texts. The trial showed exactly this. So either release 3 and 4 together, or have step 3 keep sets behind a setting. Projects without sets are not affected.

**In parallel:** 1 and 2. After step 3: 4 and 5. After step 4: 6, 7 and 8. Inside step 5 each screen is separate. Steps 4 and 6 both change `requirements.ts`.

**Step 8 can be left out.** Until then the layouts are copies, and a check compares them. Three copies on CAN take 11.9 KB, and one shared layout with three addresses 4.5 KB. The gain is less in size than in edits. One thing has to be solved first: text about fixed values, such as the SDI bits of ARINC 429, can differ between members.

The requirements draft needs new words for DM-11, UI-04, VA-03 and VA-04 in step 3. Its open question 4, on gateways that forward a message, is not answered by this design.

### Risks

| Risk | What limits it |
|---|---|
| A place still goes by bus and names the wrong sender | Step 1 first. Then the example, on own buses and on a shared bus, as a test for every result |
| Results of existing projects change | Comparison before and after, on the sample and all test projects, including the messy one |
| A requirement ID gets another meaning | The sender code, step 2, and a test that adds and removes a member |
| A receiver is told that it lacks sources it never wanted | Decision 2. Making a set asks for the sources |
| An older version harms the data | Format 3 |
| A set is made of LRUs that are not identical | The preview shows every role that differs before the set is made |
| Many more rows | Members are folded, and the routing matrix draws only what is in view. The other lists have to be tried with a large project |

### What the trial showed

The recommended model was built as a throwaway patch, about 90 lines in 12 files, and run on the example and on the sample project. It is not part of this branch. The test suite was not run on it.

| Tried | Result |
|---|---|
| Only the lookups changed (`lookup.ts`, `ports.ts`, `routing.ts`) | The checks are right and the cut wire is found. Loads, deliveries, requirements, flows and headers stay wrong, because they go by bus |
| Eight more files changed | The example is right on own buses and on a shared bus: 4 flows, 16 deliveries (24 on the shared bus, where the message has six signals), one sender in each requirement, every frame in the header, no ID twice |
| Projects without sets | The bundled sample and three of four test projects give identical results. The messy one differed: it has two devices with one name, and the patch dropped the repeat |
| The two FCCs of the sample as a set of receivers | Requirements, loads, headers, flows and deliveries are identical to before |
| ADC-1 of the sample gets a sibling ADC-2 on CAN-A | 444 requirements become 498. The load of CAN-A goes from 9.8 % to 13.9 %. One new latency error |
| No sources chosen | FCC-A is reported to lack ADC-R, and FCC-B to lack ADC-L |
| No sender on the frames of the shared bus | Each frame gets an error. Without that error the results would be wrong again |

**Where it broke:**

- The reference check refuses a set in the roles.
- Coverage counts 1 of 4 signals for FCC-A, though it has 8 values to map.
- Auto-assign refuses a message with several publishers.
- `code` was the first name for the sender code. Realizations already have a `code` that means something else, and saving was refused. Hence `senderCode`.
- Writing and reading a folder keeps `setId` and `source`, but loses `sets` and `sources`, until `FILES` knows them.
- A device in a test project is called `constructor`. Looking up a receiver in a plain object then finds something that is not there. Use `Object.hasOwn`.

**Not tried:** the storage of sets and sources, PostgreSQL, analog and discrete links between sets, all screens and all guided workflows.

## 9. Decisions

1. **Where does the shared definition live?** *Recommended: in a new redundant set.* The other answer is the LRU type. That saves one kind of record, but every LRU of the same hardware must then have the same messages. FCC-A and FCC-B of the sample would need exceptions from the start, and a member with newer hardware would leave the group.

2. **What does a receiver need when it names no sources?** *Recommended: all of them, and a missing one is an error.* A fourth ADC then shows up at every receiver until it is wired or declined. With the other answer, "any one is enough", there is less to enter, but a lost source is as silent as it is today.

3. **How are requirement IDs told apart?** *Recommended: put the sender in new IDs, as in `LLR-0611-CAN-A.ADC-R-010`, leave existing ones alone, and settle #101 first.* The other answer is to number on in order. IDs stay shorter, but adding or removing an LRU gives released IDs another meaning.

4. **How far does selection at the receiver go?** *Recommended: which sources it takes, and a free text on how it selects.* The other answer is to model voting: method, limits, and what happens when sources disagree. Stale and loss requirements could then be exact. It is a design of its own, and can be added later without changing what is proposed here.

5. **One file for each LRU?** *Recommended: not as part of this. Decide it with #53.* The other answer adds a change of the folder format, with its risk for saving, before any of the steps that deal with redundancy. The model is the same either way.
