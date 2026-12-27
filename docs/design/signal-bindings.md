# Signal bindings: a name for each physical occurrence of a signal

Design for issue #276. It is the design that holds. Version 0.0.28 has the page, targets, configurations, the resolver, the connection plan, recorders and names, with a name for each LRU, signal and source. This design gives the name to each **path** instead. What that changes is in section 12, and how it is built in section 15.

The owner's decisions that this keeps: one row and one name for each physical path, for the flight software variable too; names of SIL, HIL and recorders stay outside the ICD; one input takes one source, and sources are never merged or voted; released baselines and requirement IDs stay as they are; new records get random six-digit numbers; several people work through Git; a change of the data format converts on the next save after asking; one word for one thing (#261).

## 1. In short

1. A **target** is a piece of software that has its own names for signals: flight software, a desktop SIL, a HIL bench, a flight-test recorder. Targets are columns of the page. Adding one is adding a record.
2. A **path** is one physical occurrence of a signal at one LRU: the field of a frame it sends, or the field of a frame that arrives at one of its ports from one source.
3. A **signal binding** says what one target calls one path: name, type, unit. A signal that reaches FCC-A by ARINC 429 and by CAN has two rows and two names.
4. A sender is bound once at the field, however many receive it. Each receiver is bound at its own port.
5. A name never moves to another path by itself. An old name without a path is carried over only where there is exactly one path. Otherwise it is kept, listed as **not assigned**, and assigned by hand.
6. **The flight software variable stays in the design**, in the record it has. **Everything else is integration data**: it is versioned by Git and is not in the checksum, Changes, a commit, an approval or a baseline.
7. A **configuration** says for each LRU whether it runs as software of one target, is real hardware, or is off, and which recorders are on.
8. **One resolver** takes a design, the integration data and a configuration. The page, the check and the export all call it.
9. The export is a second file beside the simulation file of #188. Old names of a recorder channel are **alternates** on its binding, and so belong to one path.

## 2. Words

| Word | Means | Not |
|---|---|---|
| Target | Software with its own names for signals. Has a short key such as `hil` | "Interface". That is already what every LRU of one kind sends and receives (`ICD-IFC-…`) |
| Path | One physical occurrence of a signal at one LRU: the field of a frame it sends, or of a frame that arrives at one of its ports. Section 4 | "Physical endpoint", "occurrence" |
| Signal binding | The name of one path in one target | "Binding" alone in stored data. `Subscription.bindings` already says by which frame and port a receiver gets a message |
| Value | One signal at one LRU: sent, or received from one source. It has no path, one or several. Rows are grouped by it | "Endpoint" |
| Sends, receives; publisher, receiver | The role of an LRU, from Routing | TX, RX, producer, consumer, device |
| Name | What a target calls a path: `air.cas`, `ADC_L_CAS_CAN`. The stored field is called `path`, as in 0.0.28. On screen "path" always means the physical one | "Path" for a variable |
| Observer | A target that only records. The others are software targets, which can run an LRU | |
| Configuration | Who runs as what | |
| Set aside | A name whose path is not in the design now. Kept, and listed | "Orphan" |
| Not assigned | A name from before, whose LRU, signal and source have no path or several. Kept until a person assigns it | "Unresolved" |
| Connection plan | The exported file | "Manifest". A release package already has one |

On screen the built-in target is **Flight software**. The issue calls it both "Embedded" and "Flight software".

## 3. The issue and this design

Every section of the issue was compared with this design. What is not listed here is done as the issue says.

| Issue says | Design | Why |
|---|---|---|
| "Software interface" | Target | An interface is already what every LRU of one kind sends and receives |
| Bindings are baselined, **and** completing a HIL binding does not edit the ICD | Split, section 5 | Both cannot hold. An approval is for one checksum of the design |
| Physical endpoint ID | The IDs of the frame and the port, no record of its own | They exist and are stable. A second record would have to be kept in step with them |
| Discrete connections are bound at their link | The record can name a discrete from the first version of the new form, and each discrete has a row at both ends. The names of Flight software and Simulation are flight software variables with a `discreteId` (#338) | A discrete is not a signal: it has no type, unit or requirement text for software |
| Observation point, "an implementation output before encoding, or a decoded receiver value" | `variable` at a row that is sent, or at one that is received. `wire` reads the bus | The row already says which |
| Recording metadata of an observer | `note` | No metadata is named |
| Observers enabled for each endpoint | For each configuration. A binding is the switch for one path | Two switches for one thing |
| A catalogue of its own, with `revision`, edit history, **Save names**, replay of a pinned revision | An export. Its hash is its identity, Git is its history | Two branches both make revision 8. Names are outside the baseline already |
| Baseline name as a fallback for a missing catalogue entry | Not needed | Names have one place |
| Configurations revisioned | The hash of the integration data, in the plan | The same |
| Adapter kind and version | `adapter`, free text | Nothing follows from it yet |
| Fields `valid`, timestamp and status | Later. `field` is reserved for them | They need meanings that no reader has yet |
| Symbol catalogue: existence, type, read and write access, "read-only RX destination" | Built as issue #339: a CSV list of names for each endpoint ([connections.md](../connections.md#lists-of-names)). What was checked is in `symbolLists` of the plan | ELF and A2L are not read |
| Templates with installation parameters | Not planned. **Copy from a like LRU** covers it | No such parameters exist |
| Requirement links, plural | One text | As the variable has today |
| Missing validity policy blocks a ready export | Not a diagnostic of the plan | The policy is part of the ICD, and is the same for every configuration. Checks is the place for it |
| "Conflicting active producers" | `publisher-not-settled` | A message has one publisher |
| Export from an immutable baseline | From a baseline or the working copy. `source` says which | A bench is set up before a release |
| Block ready export | The file is written with `"ready": false`, and the command exits with 20 | A plan that is not ready is what one looks at |
| Schedule and encoding in the manifest | By reference to the simulation file and its hash | One place |
| Diff of integration data | The list of what is not saved, with before and after. Beyond that, Git | It is not part of Changes |
| Flag unknown simulation types and units The Simulation target has no type and no unit, and section 5 says so
| Warn before a lossy legacy export | There is one export, and it has everything | Nothing to warn of |
| Generated C++ adapter | An example reader | #188: data, not code |
| Apply and Revert | An edit counts at once, with Undo | Two ways to finish an edit lose edits |
| `fcc:calibratedAirspeed_mps` | The prefix is a target key: `fsw:` | `fcc` is an LRU |
| "Test against file" | A list of channel names, section 9 | No recording format is named |
| Breadcrumb "Integration" | Under Software | The groups of #266 |

## 4. A path, and what a binding is attached to

A row of the page, a flight software variable and a signal binding all belong to one **path**. Paths come from Routing, Messages and the wiring, and exist whether or not anything is bound.

| | Key | Example |
|---|---|---|
| Sent | LRU, frame, signal | ADC-L sends Calibrated Airspeed in frame 0x18F on CAN-A. One row, with one receiver or with ten |
| Received | LRU, subscription, frame, port, signal | FCC-A gets it from ADC-L in label 206 at RX1, and in frame 0x18F at CAN1. Two rows |

A binding is unique for target, path and field.

### The IDs

| Part | ID | Is it there today |
|---|---|---|
| LRU | `ICD-DEV-0004` | Yes |
| Frame, word or datagram of one transmission | `ICD-PHY-0301-F1`. It names the transmission, and with it the bus | Yes. Never reused by another transmission |
| Analog channel | `ICD-PHY-0308-A1` | Yes, used in the place of the frame |
| Signal | `ICD-SIG-0611` | Yes |
| Source of a received value | `ICD-SUB-0142-0004` | Yes. The frame already implies it. It is kept because it tells received from sent, and helps to repair |
| Port of the receiver | `P1` in the LRU | Yes, in every stored folder. A port made since the last save has none, so the edit that writes a binding gives it one |
| Field in the layout | None. `tag` is a letter for display | Not needed. A signal has one place in a frame. If a layout holds it twice, the first is meant, as in the codecs, and the check says `field-twice` |
| Discrete | `ICD-DSC-0001`, with the LRU | Yes. In the place of frame and signal |

Bus, label, address, bits, rate, names and encoding are never stored in a binding. They are read from the design each time.

### What survives

| What happens | The path |
|---|---|
| Rename of anything, other address, label, rate, bits or scale | Stays. The binding is checked again against the new encoding |
| New revision of a message whose frame stays | Stays, for the signals that are still in that frame |
| The signal moves to another frame, or the frame is replaced | Gone. Set aside, with the new place as the first choice |
| The message goes out on another bus | A new transmission, so a new path. The old one goes only when its transmission is deleted |
| **Assign** replaces a transmission on the same bus | Stays where the frame ID and the signal in it are the same. Otherwise gone |
| The receiver is wired to the bus at another port | Gone, and a new one is there |
| The signal is replaced, for example by one with another specified delay | Carried to the new signal, unless its type, unit or values differ. A plan for an older baseline reads them as names of the signal that it has, so it stays as it was |
| The LRU is replaced | Carried to the new LRU. Transmissions keep their IDs. A port keeps its ID if a transmission, a chosen path, **a variable or a binding** names it |
| An input gets another source | The old paths are gone, new ones are there |

### When the design changes

Three rules:

1. **A name moves only where the thing itself is the same.** That is a replaced LRU, and nothing else. One exception: the names of a signal that is replaced go to its successor, because the frame and port are the same and the form lists them before it is applied (#385). A flight software variable always goes, and its path or its mark `unassigned` stays as it is. A signal binding goes where the new signal has the same type, unit and values. Otherwise it would read another value, so it is set aside.

   The binding stays one record, with its ID. Only the plan of a baseline that does not have the new signal reads it as that of the old one (`core/bindings/successor.ts`), and nothing of that is stored. So:
   - A later edit of the name counts in the plans of today and of the baseline, as before, and so does removing it or retiring or deleting its endpoint.
   - The CSV has one row for it. A file from before the replacement finds it by the old signal ID, and makes no second one.
   - In a merge it is one record: a name that somebody else gave it meanwhile stays. A binding that was added to the old signal meanwhile is set aside today, and goes first in the plan of the old baseline.
   - Nothing else happens where the signal was never released.
2. An edit that takes a path away sets its names aside. They are kept as they are. If the path comes back, by Undo or a merge, they attach again, because the key is the same.
3. Nothing moves to a sibling path, to a new frame or to a new source by itself. The preview of the edit lists old and new path side by side, and **Move these 14 names** does it in one click.

A signal that is deleted takes its flight software variables with it, after the preview, as before. So does an LRU that is deleted: the preview names all its variables, those without a path among them, and Undo brings them back. For every other reason a variable is kept and set aside like a binding.

### Names without a path

A record from 0.0.28 or older has no path. It is read by one rule:

| Paths of its LRU, signal and source | The name |
|---|---|
| One | Belongs to it. Nothing is written |
| None | **Not assigned.** Kept and shown at the signal, with the way to where a path is made |
| Several | **Not assigned.** Kept and shown above the rows it could belong to, with **Assign** |
| One, and another that only a fault in the wiring takes away | **Not assigned**, as with several. The row says which one is missing and why |

The last line is for a frame that has the signal, on a bus that both ends have a port on, where the port of either end does not fit the bus: ports for classic CAN on a bus that was made CAN FD. For a value that is sent the ports of the receivers do not matter, since the path of a sender is its own frame. Such a path is no row, and Checks reports it. But the name may have been meant for it, so it goes to no other path by itself.

Nobody is asked to convert, and nothing is rewritten for its own sake: a mass edit would change the checksum of every design and end its approvals. But a rule that is read anew each time would let a name slip to another bus when the only path is replaced. So the path is written at the edit that would change the answer:

- **Each edit that changes the paths of a record without a path fixes it first.** With one path before the edit, that path is written into the record. With none or several, the record gets `"unassigned": true`. So one path that becomes another sets the name aside, one that becomes two leaves the name at the first, and none that becomes one, or two that become one, hands out nothing.
- It is one function at the one place that every edit passes, the `settled` step of `model/store.tsx`, with the project before and after. Routing, wiring, layouts, imports, replacing an LRU and taking in the edits of others are all covered, and a new kind of edit is too.
- It writes to the design only together with an edit that changes the design. No approval ends that would have stood.
- The same function runs when a folder is opened, with the last commit as "before". The commit is read by names, as the project is (`named` in `core/stored/names.ts`): in its stored form a bus is not found by its ID, and a port that does not fit it goes unnoticed. That finds what a script, a Git merge or an older version changed since. A folder that is as it was committed gets nothing written. The result is an unsaved edit that the save bar names. The command line does it in memory.
- In a folder that is opened, a binding for whose value the commit has no path is marked `unassigned` once the design has one: integration data is in no commit, so its age is not known. A variable that the commit does not have is new and is left alone, and without a commit nothing is written.
- What opening writes is no step of Undo, and Discard keeps it. Otherwise either would let a name go to another path without a word. The save bar says how many names got their path, how many wait, and why.
- Undo brings back the project as it was, its records included, so it does not pass this function.
- From none to several, or back, nothing is written: neither hands out the name. The mark is written when one path would come of it.
- A port that was made since the last save gets its ID in the edit that writes it into a record. A variable whose path another one names already gets `unassigned`, so that neither is lost.
- Two branches that make the same edit write the same path.
- Any edit of the record itself, and **Assign**, write the path too. New records always have one.

A baseline or commit is read with its own design by the same rule. It is not rewritten, and it verifies to the byte.

**Assigning.** One name, all of one LRU, or all of one bus: "Assign the 12 names of EICAS to CAN-A, or to A429-TX3". A sender also has **Use on every path**, which makes a record for each path with the same name. That is an explicit choice, and it is offered only for sent values: two paths that write one variable are `written-twice`.

### A path that is not there yet

A signal that Routing brings to an LRU, or that it sends, and that no frame carries, is one line: "No path yet", with a link to the message or to Routing, wherever the physical layer is missing. A name cannot be entered there. The cell says why and has the link. A name that is there already is shown in grey, and can be moved or removed. A draft would be a record that names nothing, and the issue allows an active binding on a physical row only.

### Redundant paths and the choice of one

`Subscription.bindings` already lets the ICD say by which frames and ports a receiver takes a message. Without any, all that the wiring gives count. This stays the one place for the choice. A path that is not chosen is no row, and a name on it is set aside. Every path that counts needs a name in a target that runs. To leave one out, choose the paths in Routing. Only the spreadsheet can write this today, so Routing gets **Paths** at a receiver (step 7).

## 5. Where each record lives

| Record | Lives in | Checksum, approvals, Changes, commit, baseline | Saved by |
|---|---|---|---|
| Flight software variable, type, requirement, and the old simulation name | The design: a file for each LRU in `software/` | Yes, as today | Save, then commit |
| Target, signal binding, configuration | Integration data: folder `integration/` | No | Save |
| Configuration chosen on the page, hidden columns | View state | No | Not stored in the project |
| Connection plan, name catalogue | Files that are exported | Name the design and the integration data by checksum | |

Why the split: the aircraft carries the flight software and nothing else. A bench engineer who names a HIL variable must not undo an approval or make a pending change. The requirement "FCC-A software shall store … in `adc_in.cas_kt`" is generated from the flight software variable and released with a baseline, so that variable cannot leave the design.

What follows:

- **Undo** works on integration data as on all else.
- **The save bar** says what is not saved in words: "3 signal bindings and 1 configuration not saved". A click lists them with the value before and after, and each can be taken back. They are never counted as pending changes of the design.
- **Who and when.** The inspector shows who last changed a binding and when, from the marks the workbench keeps for every record.
- **Checks** stays about the design. No diagnostic of section 8 is a finding there, and none is counted in a release. They are on the page.
- **History** of integration data is Git's. In PostgreSQL there is none, beyond the last change.
- **A baseline holds no integration data.** A plan for an old baseline uses today's integration data. The names of a signal that was replaced since are read as those of the old one. Other paths that have changed since show as unbound or set aside. To repeat an old plan exactly, take the folder from Git as it was. The plan names both checksums, so a mismatch is seen.
- **Two built-in targets** read the design: Flight software (`fsw`, `ICD-TGT-0001`) and Simulation (`sim`, `ICD-TGT-0002`). Simulation is the old `simulation` field, shown as a column while any LRU has one. It has no type and no unit.

## 6. The records

A path is stored as `device`, `signalId`, `subscriptionId`, `frameId` and `port`, in the same words in a flight software variable and in a signal binding.

### Target

`integration/targets/ICD-TGT-731905.json`, one file each.

```json
{ "id": "ICD-TGT-731905", "key": "hil", "name": "Bench HIL", "kind": "software", "names": "target", "place": 3 }
```

| Field | Type | Needed | Meaning |
|---|---|---|---|
| `id` | text | yes | `ICD-TGT-` and a random six-digit number |
| `key` | text | yes | Prefix for quick entry and CSV. Letters, digits, `_`. Unique without regard to case |
| `name` | text | yes | Column heading. Unique |
| `kind` | `software` or `observer` | yes | Set once |
| `names` | `lru` or `target` | yes | `lru`: each LRU is its own program, so two LRUs may use one name. `target`: one program holds all, so a name is unique in the target. An observer is always `target` |
| `place` | number | yes | Order of columns. Equal places go by ID |
| `description`, `adapter` | text | no | For people. Nothing follows from them |
| `retired` | true | no | |

A file for a built-in target holds only what was changed of `name`, `key` and `place`.

### Signal binding

`integration/bindings/<target>/<LRU>.json`: one file for a target and LRU, the bindings sorted by ID, one on each line.

```json
{ "signalBindings": [
{ "id": "ICD-BND-204518", "device": "ICD-DEV-0002", "signalId": "ICD-SIG-0611", "frameId": "ICD-PHY-0301-F1", "path": "ADAHRS_L_CAS", "type": "float32", "unit": "m/s" },
{ "id": "ICD-BND-660127", "device": "ICD-DEV-0002", "signalId": "ICD-SIG-0640", "subscriptionId": "ICD-SUB-0150-0002", "frameId": "ICD-PHY-0310-F1", "port": "P2", "path": "BARO_SET_L", "type": "float32", "unit": "hPa" }
] }
```

| Field | Type | Needed | Meaning |
|---|---|---|---|
| `id` | text | yes | `ICD-BND-` and a random number. Stays when the binding moves to another path |
| `device`, `signalId` | ID | yes | |
| `frameId` | ID | yes, for a new record | The frame, or the analog channel. Absent in a record from before: section 4 |
| `port` | `P1` | for a received value with a `frameId` | The port of the receiver |
| `unassigned` | true | no | In place of `frameId`: the paths changed and nobody has chosen one |
| `discreteId` | ID | no | In place of `signalId` and `frameId`. The names of the built-in targets are in the design: a flight software variable has `discreteId` as well |
| `subscriptionId` | ID | for a received value | Always written, also with one source. Absent: a sent value |
| `field` | `value` | no | Absent means `value` |
| `path` | text, not empty | yes | The name in the target, as `air.cas`. Kept to the letter: case, `.`, `[0]`, `::`. Never read for meaning |
| `type` | text | no | `boolean`, `int8` to `uint64`, `float32`, `float64` are checked. Other text is kept and reported as not checked |
| `unit` | text | no | Absent on a float or integer signal: `unit-not-stated`, and the ICD unit is assumed |
| `conversion` | `{ "scale": n, "offset": n }` | no | ICD value = variable × scale + offset. Overrules the unit table. Section 7 |
| `requirement`, `note` | text | no | |
| `optional` | true | no | Its absence is a warning, not an error |
| Observer only: `point` | `variable` or `wire` | yes | Section 8, step 9 |
| `via` | transmission ID | no | Only in a record from before. Read as the path where one frame of that transmission carries the signal, otherwise not assigned. No longer written |
| `sample` | `"update"` or `{ "rateHz": n }` | yes | |
| `alternates` | list of text | no | Earlier names, in order. Section 9 |

The target is the folder, and is not repeated. A binding that is set aside stays in its file.

Two branches that bind the same path give two bindings after the merge. That is `duplicate-binding`, and a person removes one.

### Configuration

`integration/configurations/ICD-CFG-118204.json`, one file each.

```json
{ "id": "ICD-CFG-118204", "name": "HIL bench 01", "default": "hardware",
  "lrus": { "ICD-DEV-0002": "ICD-TGT-731905", "ICD-DEV-0031": "off" },
  "observers": ["ICD-TGT-650112"] }
```

`default` and each value of `lrus` is the ID of a software target, `hardware`, or `off`. An LRU that is not named takes the default, so an LRU that is added later needs no edit. `observers` lists the observer targets that record.

### Flight software variable

`{ device, signalId, subscriptionId?, frameId?, port?, unassigned?, variable, type, unit?, requirement, simulation? }`, in `software/<ID of the LRU>.json`, with who changed it last beside it (data format 5). A path has at most one. Its name, its type, its unit, its requirement and its simulation name are those of that path. Without a `unit` it is in the unit of the ICD.

One of a discrete is `{ device, discreteId, variable, simulation? }` in the same file, at the LRU that sets it and at the one that reads it (#338). It is a bool as far as the design knows, so it says no type, unit or requirement. It is part of the ICD as the others are. Where the discrete is gone or runs between other LRUs, the record stays as it is and is listed as set aside.

### Storage

- **Folder**: format 5 has a file of variables for each LRU, the unit and the path. It is asked for once, on the next save.
- `integration/integration.json` holds `{ "format": 2 }`. Data in format 1 is read by the rule of section 4, and the save that first writes a path raises the number, also where the marker is there already. A version that knows less opens the design and shows the page as read-only with "made by a newer version". The design format is not raised for it. It is 3 once an endpoint has a list of names (`integration/symbols/`, issue #339), and only then.
- **A variable of a discrete** needs form 6, in a folder and for the one project in a database. The files and tables are those of form 5. A project that holds none, also in no commit or release, stays in the form it has, and older versions go on opening it.
- PostgreSQL: a project gets form 5 once a variable in it, also in a commit or a release, has a unit, a path or the mark `unassigned`, after the same question. The key of its row gets the path. Tables do not change. Integration data is one table `integration_records` (project, kind, id, data), a row for each target, configuration and binding, and one of kind `format`, whose number rises as in a folder. The table is made by the first save that needs it, or by Connect to Database, when a user agrees. A version that does not know the table refuses the whole database, so it cannot drop or overwrite the data. A format of integration data newer than known is neither read nor written, as in a folder.
- What 0.0.28 does with each form is in section 12.
- Size: 300 LRUs and four targets are at most 1,200 small files. A file for each binding would be near 100,000.
- Git: two people who edit different LRUs or targets touch different files. In one file, lines are sorted by random ID, so two added lines are seldom neighbours. Two edits of one binding conflict in one line, on purpose.

## 7. Units and conversions

Three things meet, and they are kept apart.

| | From | Example |
|---|---|---|
| ICD unit | `Signal.unit` | kt |
| Variable unit | `unit` of the binding | m/s |
| Wire scale and offset | The layout of the frame of this path | 0.0625 kt per bit |

- A **unit table** in the workbench gives each known unit a quantity and a straight line to the SI unit: speed (m/s, kt, km/h, ft/s, ft/min), acceleration (m/s², ft/s², kt/s, g, which is standard gravity since the table has no gram), length, angle, angular rate, angular acceleration (rad/s², deg/s²), temperature (K, °C, °F), pressure, time, frequency, mass, force, voltage, current, ratio (1, %). Spellings such as `kts` and `°C` are read as the Simulink export reads them. 1 kt is 1852/3600 m/s exactly, so 100 m/s is 194.384 kt.
- Conversion to the ICD value is `variable × scale + offset`, worked out from the two units. A receiver gets the inverse. The plan holds the numbers, so an adapter looks up nothing.
- A unit that the table does not know, on either side, is `unit-unknown`. Different quantities are `unit-incompatible`. Both are errors until the binding states a `conversion`, which then counts and is marked as stated by a person.
- Boolean and enumeration signals have no unit and no conversion. An enumeration passes as its number.
- The range of the signal, converted, must fit the type: `range-too-small`.
- The flight software variable has a `unit` of its own. Without one it is in the ICD unit, which is what the data from before means. It has no stated `conversion`: a unit that cannot be converted has to be corrected.
- Projects cannot add units yet. `conversion` covers the gap.

## 8. The resolver

One function, without side effects. **In:** a design (the working copy or a baseline), the integration data, the ID of a configuration. **Out:** the LRUs with what they run as, the variables, frames, deliveries, external connections, observations and diagnostics. Preview, check and export show parts of this one result.

1. **Read the configuration.** Give each LRU of the design `software` with a target, `hardware` or `off`. → `configuration-gone`, `lru-gone`, `target-gone`, `target-retired` (a warning: its bindings are used), `target-is-observer`.
2. **List the paths** of every LRU from Routing, Messages and the wiring, without looking at bindings. This is the list the page shows, so an unbound path is a row, and a value without a path is a line. A signal that is in two fields of one frame → `field-twice` (a warning).
3. **List the routes**, from `connections.ts` as the simulation file does. A route is live when neither end is off. Publishers that are off are left out: with one left the route is settled for this configuration, and what is planned and shown is of that one alone. → `no-publisher`, `no-path`, `publisher-not-settled` (two or more are on). A live receiver whose publishers are all off → `source-off`.
4. **Find the binding** of each path of each LRU that runs as software. By the key of section 4, for every target alike. A path is needed when its frame reaches an LRU that is not off, or when it is received on a live route. → `unbound` (an error; a warning when the interface marks the output or input as not required), `duplicate-binding`, `source-not-named`, `path-not-assigned` (a name is there and nobody has said for which path; an error where the path is needed). A name of another path is never taken. `path-not-assigned` is said at each needed path that the name could be for, in place of `unbound`, and each names the same binding: one assignment is open, not two names missing. Where no path waits for the name it is one warning.
5. **Check each binding**: → `path-empty`, `type-not-checked`, `type-mismatch` (a boolean or an enumeration in a float), `range-too-small`, `unit-not-stated`, `unit-unknown`, `unit-incompatible`, `signal-without-unit` (the name states a unit and the signal has none: an error for a number, which cannot be converted, and a warning for a boolean or an enumeration, which passes as it is).
6. **Work out the conversion** of section 7. Wire scale and offset are left to the encoding.
7. **Find collisions** in each namespace: the LRU for `names: lru`, else the target. Two paths that write one name → `written-twice`, an error also when both come from one LRU. That includes two paths of one signal from one source. One name read and written → `read-and-written`, a warning.
8. **Build the plan.**
   - A software publisher: one entry for each frame, with the variable that this frame has for each field. A frame is sent once, however many receivers it has. A frame is left out, with the note `frame-not-received`, when nobody live receives it. A frame that software sends or receives and that has no encoding in the simulation file → `frame-not-encoded`, a warning, once for each frame, with the reason of that file: the layout has to be taken from the Messages screen.
   - A software receiver: one delivery for each subscription, frame and port, decoding the field and writing the variable of that path.
   - A hardware LRU: an **external connection** at its port, with bus and frame. No variable, no second sender.
   - Hardware to hardware: the route, marked physical.
   - An analog channel: the same, with the channel, its quantity and its scaling in place of a frame. A channel with no scaling → `analog-not-encoded` (a warning).
9. **Observers** that the configuration lists. For each of their bindings:
   - `point: variable` reads the variable that the running software target has for the same path. It needs the LRU to run as software and that target to have a binding. → `observer-no-source`. On a hardware LRU → `no-read-path`. Nothing is assumed about the inside of real hardware.
   - `point: wire` decodes the field from the bus. It reads the frame of its own path, and needs a live route. → `tap-not-shown` (not checked): the ICD does not show that the recorder is wired to that bus. If it should, add the recorder to Routing as a receiver. That is a design change.
   - → `channel-twice` (one name, primary or alternate, in two bindings of the target), `unit-…` as in step 5, `faster-than-source` (a note: samples repeat).
   - An observer never sends, never fills a missing variable, and its problems never change whether the connections are ready.
10. **Bindings of paths that are not in this design** → `set-aside`, a warning, with the reason: the signal, the LRU, the subscription, the frame or the port is gone, the frame no longer carries the signal, or the path is not chosen. For an observer that records, a binding that is set aside or not assigned is an error unless it is optional, and `observersReady` is false: nothing else would say that a value is no longer recorded, and that would be found after the flight. A name of the design is listed only where its LRU runs as that target.
11. **Sort** everything by ID. `ready` is true when no connection has an error. `observersReady` is the same for observations.

Each diagnostic has a code, a level (error, warning, note, not checked), the record, a sentence that says what to do, and a link to the cell. "Not checked" means it may be right and nothing confirms it. Names are held against the list of names of an endpoint where it has one (issue #339), and the plan says so in `symbolLists`.

Sampling by an observer is fixed and stated in the plan: it takes the latest value at its own rate or on each update, with the time and validity of that value. A repeated sample has the time of the first. A stale source gives a stale record, never a held value marked fresh. The workbench only writes this down. The example reader shows it.

## 9. Names in flight-test files

A recorder is an observer target. Its binding has the name used now in `path` and earlier names in `alternates`. Renaming a channel is an edit of integration data, so the design, its checksum and approvals do not change, and no baseline is touched. A name and its alternates belong to one path. When none of them is in a file, the names of another bus are not tried. A signal or a frame that leaves the design sets the binding aside with its names, so old flights can still be read.

**Catalogue.** An export for one observer target, for the tool that reads recordings:

```json
{ "format": "icd-workbench-names", "formatVersion": 1, "target": { "id": "ICD-TGT-650112", "key": "fti" },
  "names": { "ICD-BND-415590": { "primary": "ADC_L_CAS_KTS", "alternates": ["ADAHRS_L_CAS_KT", "ADC1_CAS"],
    "lru": "ICD-DEV-0002", "signal": "ICD-SIG-0611", "bus": "ICD-BUS-0003", "frame": "ICD-PHY-0301-F1", "unit": "kt", "type": "float32", "optional": false } },
  "sha256": "of all of the above" }
```

A received value also has `subscription` and `port`. The fields of the path are additions, so `formatVersion` stays 1. A name that is not assigned is left out, and the export says how many. The file has no date and no revision number. The hash is its identity. A reader records the hash with each result. To repeat an old result, keep the catalogue with the result, or take it from Git. **Import names** takes such a file back and changes only `path` and `alternates`, by binding ID, after a preview.

**Lookup**, for each file by itself:

```text
for name in [primary, ...alternates]:
    matches = exact, case-sensitive matches of name among the channels of the file
    if none: continue
    if several: return Ambiguous(name)
    if the unit or type of the channel is known and does not fit: return Incompatible(name)
    return Resolved(channel, name, primary or alternate, checked or not checked)
return Missing(names tried)
```

- The first name that is present wins, whatever the order of the file. Only absence moves on to the next name. A channel with bad samples, a wrong unit or a read error is a result, never a reason to try another name.
- No guessing, no part of a name, no other source, no zero.
- `Missing` of an `optional` binding is a warning.
- A writer of new recordings uses `primary` only.
- The workbench has this as one function, in the command `icd-workbench names resolve`, and behind **Test against a channel list** on the page. A channel list is a text or CSV file: name, and optionally unit and type. Reading real recording formats is the reader's work.

Rules on edit: `path` is not empty, the alternates differ from it and from each other, and no name is in two bindings of one target. Renaming offers to keep the old name as the first alternate.

## 10. The connection plan and the simulation file

**Two files.** The simulation file of #188 says what the ICD says, for a baseline, whoever runs what. It is part of a release and `release verify` makes it again from the baseline alone. Integration data is not in a baseline, so it cannot be in that file. The connection plan says what one configuration connects, and refers to the simulation file for everything else.

```json
{ "format": "icd-workbench-connections", "formatVersion": 2, "generator": "ICD Workbench 0.0.29",
  "source": { "kind": "baseline", "label": "2.4", "id": "…", "revision": "r118", "checksum": "…" },
  "simulationFile": { "sha256": "…" },
  "integration": { "sha256": "…" },
  "configuration": { "id": "ICD-CFG-118204", "name": "HIL bench 01" },
  "ready": false, "observersReady": true, "symbols": "not checked",
  "lrus": [{ "id": "ICD-DEV-0002", "name": "ADAHRS-L", "runs": "software", "target": "ICD-TGT-731905" }],
  "targets": [{ "id": "ICD-TGT-731905", "key": "hil", "name": "Bench HIL", "kind": "software", "names": "target" }],
  "variables": [{ "id": "ICD-BND-204518", "lru": "ICD-DEV-0002", "signal": "ICD-SIG-0611", "frame": "ICD-PHY-0301-F1", "target": "ICD-TGT-731905",
    "access": "read", "path": "ADAHRS_L_CAS", "type": "float32", "unit": "m/s", "icdUnit": "kt",
    "toIcd": { "scale": 1.9438444924406, "offset": 0, "basis": "units" } }],
  "frames": [{ "transmission": "ICD-PHY-0301", "frame": "ICD-PHY-0301-F1", "lru": "ICD-DEV-0002", "bus": "ICD-BUS-0003",
    "ports": ["P3"], "fields": [{ "signal": "ICD-SIG-0611", "variable": "ICD-BND-204518" }] }],
  "deliveries": [{ "subscription": "ICD-SUB-0142-0004", "transmission": "ICD-PHY-0301", "frame": "ICD-PHY-0301-F1",
    "lru": "ICD-DEV-0004", "bus": "ICD-BUS-0003", "port": "P1", "writes": [], "external": true, "physical": false }],
  "external": [{ "lru": "ICD-DEV-0004", "port": "P1", "bus": "ICD-BUS-0003", "direction": "receives", "frames": ["ICD-PHY-0301-F1"] }],
  "observations": [],
  "diagnostics": [{ "code": "unbound", "level": "error", "record": "ICD-SIG-0620", "lru": "ICD-DEV-0002",
    "signal": "ICD-SIG-0620", "target": "ICD-TGT-731905", "message": "…" }] }
```

- [connections.md](../connections.md) says what each field means and [connections.schema.json](../connections.schema.json) is the schema. What the resolver finds is in the file, so an adapter looks nothing up in the design.
- `source` is that of the simulation file. A variable that is written has `fromIcd` in place of `toIcd`, and `subscription` and `port`. A delivery is for one port. A frame or delivery of an analog channel has `"channel": true`. A `set-aside` diagnostic has a `reason`.
- Encodings, rates, stale and loss rules are not repeated. They are in the simulation file, found by the same IDs. `simulationFile.sha256` is that of the file for the whole system from the same source and version.
- A flight software variable has no binding ID. Its `id` is made of target, LRU, signal, subscription, frame and port.
- The file is always written, as the simulation file is. One that is not ready says `"ready": false` and lists why.
- The same design, integration data, configuration and version give the same bytes. No date.
- `formatVersion` goes up as in #188: only when a reader of the old one would go wrong. It is 2 because a reader of 1 finds a variable by LRU, signal and subscription, and would now find two.
- A discrete is in `discretes`, apart from the variables of signals. Not in the plan: symbols, how software chooses between the variables of two paths, and all that the simulation file lists as not modelled.
- `icd-workbench connections <folder> --configuration <name or ID> [--baseline <label>] --out <file>`. It exits with 20 when the plan is not ready, unless `--fail-on` says otherwise. It is not part of a release package.

**Example reader.** `examples/simulation` gets an option that runs a plan: it reads variables from a table of values, by path or by ID, converts, encodes with the file's encodings, delivers, decodes and writes the receiver's variables. It is the proof that the two files are enough. No code is generated, as #188 decided.

## 11. The page

It takes the place of **Software** in the group Software, under the old address, so links and **Find Object** still arrive.

| Part | Holds |
|---|---|
| Head | Configuration selector, **Manage endpoints** (the list on Software › Endpoints, issue #373), **+ Add endpoint…**, **Import / export**, **Check connections** |
| Filters | LRU, bus, Sends or Receives, target, search over signals, IDs, names and requirements of all LRUs (#267), **Unbound only**, **Not assigned only** |
| Grid | One LRU. A row for each path: signal with port, bus and frame under it, role, for a received value "from ADC-L", then a column for each target. **Group by signal** puts the paths of one signal together, and is on at first. The head of a group is no row and takes no name. Signal and role stay while the rest scrolls. Each column head counts what is open: "1 unbound". Where signals that are sent on several paths make that more than the signals to name, it says both: "14 unbound, 8 to name" |
| Inspector | The selected cell: target, name, type, unit, ICD unit, a worked conversion, requirement, the path (port, bus, frame or label, bits, rate, encoding), links to the route and layout, who changed it last |
| Preview | The selected path in the chosen configuration: publisher, bus and frame, receivers, each with what it runs as. A switch to the other paths of the signal, which selects their row. Observers as branches |
| Result line | Ready, or the first reason why not, with **Resolve** to the cell, and "2 of 5" to step through the rest |

### States

| State | Shown |
|---|---|
| No LRU in the project | "Add an LRU first", with the link |
| The LRU sends and receives nothing | "Nothing is routed to or from FCC-A", link to Routing |
| Only the built-in targets | The grid as Software is today, and one line: "Add an endpoint to name these signals in a simulation or on a bench" |
| No configuration | Preview and result line say "Choose or make a configuration". Bindings can be edited |
| A filter or search finds nothing | What was searched, and **Clear filters** |
| A cell without a binding | **+ Bind** in a needed cell of the running target, a quiet dash elsewhere |
| A value without a path | One line, "No path yet", with the link to the message or to Routing. A name that is there, in grey, with **Move to…** and **Remove**. Nothing can be entered |
| A name is not assigned | At the head of its signal: "`adc_in.cas_kt` is not assigned: CAN1 or A429 RX1", with **Assign**. Above the grid: "12 names are not assigned", with **Assign these names…** by bus |
| Bindings are set aside | A section **Set aside (14)** below the grid, grouped by reason, each with its fix |
| Integration data from a newer version | Columns of the design only, and a line that says why |
| A baseline is being viewed | Design columns from the baseline, the others from today, with a line that says so |

### The path in a row

```text
Signal                                   Role       Flight software    FTI
Calibrated Airspeed   from ADC-L
  RX1  · A429-TX3 · label 206            Receives   air429.cas         ADC_L_CAS_429
  CAN1 · CAN-A · 0x18F                   Receives   airCan.cas         ADC_L_CAS_CAN
Baro Altitude         from ADC-L
  CAN1 · CAN-A · 0x18F                   Receives   airCan.alt         + Bind
```

The path is shown in every row, also where a signal has one only. A frame without an address or a label shows its ID. An analog channel shows the link and the channel.

### A cell

A cell is in one of five states. Each has an icon and words, never colour alone.

| State | Reads |
|---|---|
| Bound | The name |
| Needed, not bound | **+ Bind** |
| Bound, with an error or a warning | The name, the icon, and on focus the sentence and its fix |
| Bound, not checked | The name, and "unit not stated" or the like |
| Not needed in this configuration | A dash, or the name in grey |

### Editing

- **An edit counts at once.** Enter or leaving the field applies it, Escape leaves it as it was, Undo takes it back. The inspector has no Apply and no Revert. This is how Software works today, and a page with two ways to finish an edit loses edits.
- **Quick entry.** Typing in a cell binds for that column, at that path. `hil:ADAHRS_L_CAS` in any cell of the row binds for the target with key `hil`. It is a prefix only when the text before the first single colon is a key, so `model::cas` is a name. An unknown key opens a picker.
- **Unit and type** are fields that propose the known ones and take any text. A unit that is not known says so at once and opens **State a conversion**. Fields for observers show only for an observer.
- **Nothing is deleted without a way back.** A target is retired, not deleted. A removed binding comes back with Undo. Removing many asks once, with the number.
- **Before a design edit applies**, its preview says what it does to signal bindings, in numbers by target. This goes for deleting or retiring a signal, taking it out of a message, deleting or replacing a frame, deleting a bus, wiring a port elsewhere, choosing paths, giving an input another source, removing a receiver, and deleting or replacing an LRU.
- **After it**, a line under the save bar says "14 signal bindings were set aside", with **Show**. Undo of the edit attaches them again.

### The table on the page of an LRU

The page of every installed LRU has the panel **Software variables** under its messages (issue #373). It shows and edits the same records as Signal bindings, with a column for each software endpoint that is chosen. That choice is one for the pages of all LRUs, and is no part of the project.

- At most four endpoints are shown (`lib/bindings/shown.ts`). The editor keeps the choice for each data folder, as it keeps the configuration that was chosen. An endpoint that is added, or named with its key in a cell, is shown at once: where four are shown, the last column makes room, and the page says so. Undo of the adding brings that column back.
- The rows are in `core/bindings/table.ts`, by message. A signal that is sent is one row while its paths have the same name, type and details, or none. Where they differ in an endpoint that is shown, each path has a line, and the endpoints in which they are alike keep one cell over all of them. A signal that is received has a row for each path.
- What an entry does is in `useNameEntry`, for Signal bindings and this table alike. In this table a new name also gets the type and unit that Fill many would give it (`newTypeAndUnit` in `core/bindings/namePattern.ts`).
- A name on one path of a signal that is sent is offered for the other with one button. It is not offered for a receiver, or for a recorder, which has one channel for each name.
- A change of a cell that stands for several paths is one edit for all of them.
- "—" says that the configurations that use the endpoint do not run this LRU as it. A name can be typed there all the same. An endpoint that no configuration uses takes names at every LRU.
- Each count is said once beside the table. With one or two endpoints a line above it says what is open, and the head of a column has a count only where nothing is. With three or four the heads have the counts, and one line leads to what is open in each.
- A name that is on no path is one line in its cell. **Assign…** opens the paths that it could be for.
- Entering a name works out only the LRU of the page again. The paths of the design are kept while only names beside the ICD change (`core/bindings/designAlone.ts`), and the number for the whole aircraft follows a moment later.
- The head of an endpoint, and its row in **Status**, open the page of that endpoint with the group of this LRU open.

### The page of one endpoint

**Software › Endpoints ›** one of them shows every variable that the endpoint has across the aircraft (issue #373). The records, the rows (`tableGroups`) and the cell are those of the table on the page of an LRU. What the page adds is in `lib/bindings/endpointPage.ts`: search, groups and what a row is listed for.

- **Count what is open for** is the configuration that Signal bindings has too. Before one is chosen, the first that runs the endpoint is taken, for this page only. Flight software is counted without one.
- Groups are by LRU, by message, or there is one list. A long group begins with ten rows, those with a variable first. LRUs without a variable are one line together, and those that the configuration does not run as the endpoint another. They stay where they are when one of them gets its first variable.
- All numbers of variables and of what is open are from `counts.ts`. The configuration and the cells are those that it counts by.
- **Status** has three checks, and none of its own: names used twice (`written-twice`, `read-and-written`, `channel-twice` of the resolver, so only where a configuration runs the endpoint), a type that differs (`type-mismatch`, `range-too-small`, at every LRU), and names that are set aside, which are seen to on Signal bindings.
- **Export CSV…** writes the file of Signal bindings with the rows of this endpoint at every LRU. An LRU reads its own rows of it.
- Of more than 300 lines only those in view are drawn, as on Signal bindings.

### Set aside

One list, grouped by reason, so that forty rows of one deleted LRU are one line to deal with.

| Reason | First choice | Others |
|---|---|---|
| The signal was replaced by another, with another type, unit or values | **Move to [the successor]**, for one or all | Remove |
| The signal is gone | Move to… (a picker of paths of that LRU) | Remove |
| The LRU no longer sends or receives it | Move to… | Remove |
| The frame is gone, or no longer carries the signal | The new place of the signal, by name, for one or for all that were in the frame. Never by itself | Another path, Remove |
| The port is gone or wired to another bus | As for a frame | Another path, Remove |
| The path is not chosen in Routing | **Choose it again** | Another path, Remove |
| The source is gone, and the LRU has other sources of the signal | Choose one of them, by name. Never chosen for the user | Remove |
| The LRU is gone | **Remove all** | Move to another LRU: all at once, matched by signal, frame and port, and by source. It says first how many find their value there and how many stay set aside. LRUs where most do are offered first |
| Another binding of the target is where this one would be, named: "Another binding is in its place: ADAHRS_L_CAS" | Remove | **Use this one instead**, which swaps the two in one edit |

An edit that replaces a thing moves no binding to where one of its target already is: that one stays set aside. A move shows the binding at its new place and can be undone. A recorder's binding keeps its ID and its alternates when it moves.

### Reach

- By keyboard: arrows move in the grid, Enter or F2 edits, Escape leaves, Tab goes on to the inspector. Focus returns to the cell from the inspector, the picker and a visit to Routing, with filter and selection as they were.
- The result line is announced when it changes. Every icon has a name.
- In a narrow window the path wraps under the signal and is never cut, and the role is an icon with its word for readers. The inspector is a drawer over the grid, opened by **Properties** at the selected cell, and the preview folds.
- A grid of more than a few hundred rows draws only what is in view.

### Changes to the mockup

1. Breadcrumb: Software, not Integration.
2. "Device" becomes LRU. "Direction" has Sends and Receives. Role chips say Sends and Receives, and the legend "Device produces / consumes" goes.
3. "All interfaces", "Manage interfaces", "+ Add interface", "Interface" become target.
4. "Embedded" becomes Flight software, first, with a mark "in the ICD". The other columns have none; a hint says that saving them changes no design.
5. A received row names its source: "Baro setting from DCU". Each row shows port, bus and frame.
6. "ACTIVE" becomes "Runs here". An observer that is on says "Records".
7. "Validate connections" becomes "Check connections". "Export blocked" becomes "Not ready".
8. Preview: "Publisher · Bench HIL", "Receiver · hardware". "Physical endpoint" becomes "Path".
9. The conversion box says where it is from: "from the units" or "stated".
10. **Apply binding** and **Revert** go. In their place: who changed it last, and **Remove binding**.
11. Column heads count what is open. The footer "1 missing HIL binding" moves there.
12. Below the grid, **Set aside**, when there is something.

## 12. What changes against 0.0.28

| | 0.0.28 | Now |
|---|---|---|
| A row | LRU and signal, and the source for a received value | One path |
| Flight software variable and signal binding | `device`, `signalId`, `subscriptionId` | Also `frameId` and `port`, or `unassigned` |
| Observer | `via`, a transmission | The path of the binding. `via` is read, no longer written |
| Frame deleted, or replaced | Name kept in its cell | Set aside |
| An input gets another source | Names go along | Set aside, with one click to move them |
| Several paths | The note `several-paths` | A row and a variable for each |
| Connection plan | `formatVersion` 1 | 2 |
| Integration data | `format` 1 | 2 |
| Folder | Format 4 | Format 5: a file of variables for each LRU, unit, path. One change, asked once |

What exists:

| | Change |
|---|---|
| Old baselines, commits, approvals | Not read differently, not written. They verify as before |
| Checksum of the design | The same after conversion to format 5. It changes with the first edit that writes a path, which is an edit of the design anyway |
| A project that was ready in 0.0.28 with two paths and one name | Not ready: `path-not-assigned`. Assigning settles it |
| Changes | The key of a variable gets `frameId` and `port` when the record has them. A record that only got its path is shown as one change, "Path: CAN-A 0x18F", and not as one removed and one added |
| Checks | `unmapped` stays, under its ID, and counts paths. New: `names-not-assigned`, a warning for each LRU |
| Signals, LRUs, coverage | A line for each path, with port and bus. "3 of 6 paths have a variable" |
| Headers and generated code | None. They hold no variables |
| Simulink | A part is one frame already. `mappings` takes the variable of that frame. Columns `frame` and `port` only where a signal has several names |
| Spreadsheet | The sheet Software gets `Frame ID` and `Port`, filled only where the record names them. A row without them is applied where one path fits, otherwise refused with its number |
| Supplier packages (#187) | Carry no variables and no bindings, as before |

### CSV

A row for each binding: `lru, signal_id, signal, source, bus, frame, port, target, field, path, type, unit, requirement, alternates`. `frame` and `port` hold IDs and find the row. `bus` is for people, and one that contradicts the frame is refused.

- A file without `frame`, from 0.0.28 or from before, applies to a row where the signal and source have exactly one path. With several the row is refused with its number and the paths to choose from. Nothing is guessed.
- A column that is absent clears nothing.

The sheet **Software** of a spreadsheet goes by the same rules, with `Frame ID` and `Port`, and has a column `Unit`. A sheet without that column changes no unit. A name that goes whole out and back into an empty project is not lost:

- A name that is marked as not assigned says so: `not assigned` in `bus` of the CSV, with `frame` empty, and `not assigned` in `Frame ID` of the sheet. A row that says so is taken as `unassigned`, whatever paths there are. On a name that is there already nothing else changes.
- A row with an empty path, where nothing carries the signal and the LRU has no name for it, is taken as not assigned. The preview says how many and why. Such a name stands under Set aside until there is a path.
- A name that has neither path nor mark, from before, goes out with an empty path. Into the same project that changes nothing. Into another it is read by the rules above.
- A name whose path is gone goes out with its frame ID and port, and comes back with them, set aside as it was.

### Search, copies and suggestions

Search finds a name with its path, and the hit opens that row. **Copy from a like LRU** matches the output or input of the shared interface, the frame of the shared encoding and the type of the port. Where two paths fit, it proposes nothing. **Suggest** may show the name of a sibling path as an example, and never fills it in.

### Fill many

**Fill many...** (issues 370 and 373) makes the variables of one endpoint at one LRU at once. It opens in place (`components/bindings/FillMany.tsx`) and takes the names from:

| From | What it does |
|---|---|
| A pattern | Words `{signal}`, `{bus}`, `{lru}`, `{from}`, `{port}`, `{unit}` and `{message}` |
| A pasted column | One line for each row of the preview, in its order. An empty line leaves its row |
| A like LRU | As above under Copy from a like LRU |
| A CSV file | Section 12, read for the chosen endpoint only (`readCsv` with `only`). Rows for other endpoints and other LRUs are counted and left. A file of an earlier version gives only the names of the chosen one of Flight software and Simulation |
| Another endpoint | The names that it has for the same paths, with type, unit and conversion where they are stated. Where that endpoint has several bindings for a path, after a Git merge, none is chosen. Flight software cannot keep a stated conversion, and the row says so. Flight software and Simulation too |
| Suggestions | Section 9, each with its reason |

A preview lists what would be written before anything changes, with a tick for each. A name that is taken, there twice or not valid in C is refused and not numbered. Where no type is stated, it is one that holds the signal (`float32`, `boolean`, `uint8`, `uint16` or larger), and the unit is that of the flight software variable of the path, else that of the ICD. A name that is typed on the page of an LRU or of an endpoint gets the same two. For a pattern, a pasted column and another endpoint, **Only paths without a variable** can be unticked: a binding that is there then gets the new name and keeps its type, unit, conversion, requirement and note. Where the page lists only some of the paths, as by a filter, only those are named until **Only the 2 of 4 paths that the page lists** is unticked.

**One name for both buses of a signal that is sent** is a choice of the pattern. `{bus}` and `{port}` are then left out, with the `_`, `.` or `-` before them, and where one path has a name already, the others get it, with its type, unit and conversion. It is off at an LRU that only receives: two paths that are received cannot write one variable. A pasted column and another endpoint may give the paths of one sent signal the same name without the choice. Where a word such as `{from}` tells refused names apart, a button adds it to the pattern.

**Discretes** are named with the paths, by a pattern, a pasted column, another endpoint or a CSV file, in every column, Flight software and Simulation too. A discrete has no port, unit or message, so those words are left out of its name. A like LRU and the suggestions give a discrete no name, and the form names those that are left out.

A **recorder** is filled like any endpoint. A name is one channel of its recordings, so it is used once: a name that would be there twice is refused, also for the two buses of a sent signal. A new binding is read from the wire at each update.

One Apply, one Undo. The first 100 rows of a long preview are drawn, and after them those that are refused or take the place of a name, with a button for the rest; all of them are written. Names that were typed or pasted here are kept nowhere until they are applied, so closing the form, taking the names from elsewhere, choosing another endpoint and leaving the page ask first. A column copied from a spreadsheet can also be pasted onto the cells of the grid: it goes down from the chosen cell as one edit. Tab goes down the column to the next cell without a name.

### Requirement IDs and texts

No ID that exists changes, goes away or gets another meaning.

- `LLR-0611-FCC-B_M0142-010` to `-050`, and the older form without the message, stay. While one variable serves the message at that LRU, **and while a name is not assigned**, the texts are the same to the byte. The same holds where every path of a sender has the same variable.
- Only where the paths have variables of their own, the existing requirement says so: "FCC-B software shall store the value of Calibrated Airspeed received from ADC-L in a software variable of its own for each path." It keeps its trace to the HLRs. Each path has requirements that trace to that one, and to the requirement that its variable names, with an ID made of the path:

| | ID |
|---|---|
| Destination variable, stale handling, simulation signal | `LLR-0611-CAN-A_P0301-F1_FCC-B_P1-020`, `-040`, `-050` |
| Source variable, simulation signal | `LLR-0611-CAN-A_P0301-F1_ADC-L-210`, `-250` |

- The port is always in the ID of a receiver, not only where two ports make it necessary. `210` and `250` cannot meet `010`, `110` and `120`, which that place has already.
- Projects with the old scheme of IDs get the same new ones. They are made of records only, so they need no second change.
- A name that is not assigned is named as before, also once an edit has marked it `unassigned`: the text says nothing of a path, and the page Requirements says beside it that the name is not assigned. A name that is set aside gives [TBD], and so does a path without a name beside one that has its own.
- The source that is stored with a path is no reason to name it in a text that did not.
- Sampling (`-030`) is a property of the LRU and stays one requirement.

### Simulation file

`formatVersion` stays 1. `variables` is unchanged where one variable serves the value. Where paths have variables of their own, the entry is left out of `variables` and stands in `variablesByPath`, with `frame` and `port`. An old reader then finds no variable, not a wrong one. A name that is marked `unassigned` or set aside is in neither, and `notModelled` lists it (`variable-path`), as it does a path without a name beside one that has its own (`path-variable`). In a file for Simulink a comment above `mappings` does. All other files stay the same to the byte.

### Older versions

| Stored | 0.0.28 |
|---|---|
| Folder in format 5 | Refuses it: "written by a newer version … leaves the data alone" |
| `integration/` in format 2, folder in format 4 | Opens and saves the design. Shows no targets, and leaves the files to the byte |
| Path records under format 1 | Would show two names for one value and advise to remove one. So the number has to rise |
| Project in a database with a path in a variable | Refuses that project. Others in the database stay open to it |

The first three were tried with the code of 0.0.28 on a copy of the sample.

## 13. The cases, tried

The sample project, counted with the program:

| | As committed | Working copy |
|---|---|---|
| Signals at an LRU, by source | 57 | 51 |
| of these with no path, one, several | 0, 45, 12 | 33, 18, 0 |
| Rows, one for each path | 69 | 18 |
| Records with a name (each has a variable and a simulation name) | 57 | 57 |
| Carried over by themselves | 45 | 6 |
| Not assigned, several paths | 12 | 0 |
| Not assigned, one path and another that a fault in the wiring takes away | 0 | 12 |
| Not assigned, no path | 0 | 9 |
| Their LRU no longer sends or receives the signal: set aside, as today | 0 | 30 |

The 12 are the six air data signals that ADC-1 sends on CAN-A and on A429-TX3, and the same six at EICAS, which gets both. Two clicks assign them. The example of redundant LRUs has 27 values, all with one path, and its 18 names all carry over.

In the working copy CAN-A was made CAN FD, while the ports of the LRUs on it are for classic CAN. So nothing on CAN-A counts as a path, and Checks reports each port. The frames are all there, and the last commit has the same fault: looking at it does not help here. Only the rule on faults in the wiring (section 4) keeps the 12 names from going to A429-TX3 without a word.

| Case | Result |
|---|---|
| Airspeed at FCC-A by A429 and CAN | Two rows, `ADC_L_CAS_429` and `ADC_L_CAS_CAN`, each with its own alternates. If the A429 channel is missing in a recording, the result is `Missing`. The CAN name is not tried |
| One field, two receivers | One row at the sender, one frame in the plan, one row at each receiver. A third receiver adds a row there and no transmission |
| HIL bench 01 | One frame entry reads `ADAHRS_L_CAS`, m/s to kt, and an external connection at FCC-A. Static air temp is `unbound`, so not ready |
| Three sources to one FCC | Three subscriptions, three paths, three variables. A source that is off is `source-off` for its own row |
| The only path moves from CAN-A to CAN-B | The edit writes CAN-A into the name and sets it aside. The row on CAN-B is empty, with **Move here** |
| A second bus is added | The name stays with the first path. The new row is empty |
| A field is deleted | Set aside until repaired. The signal at another frame keeps its own name and takes no other |
| Frame deleted, then Undo | Attached again |
| Analog | The channel is the path |
| Two people: one adds a bus, one changes the name | Both change the same line of the record: Git stops, on purpose |
| Two people: different paths of one signal | Two records, two lines |
| 10,000 signals | Paths are worked out for one LRU at a time, and indexed once for the resolver |

## 14. Later

Each its own issue: rows for discretes; fields `valid` and `ageMs`; units of a project; a sheet for integration data; Simulink data for a target; generated adapters; history of integration data in PostgreSQL.

**Not planned:** templates with installation parameters; observers switched for each path in a configuration; revision numbers of catalogues.

## 15. Steps

The page, targets, configurations, resolver, plan, recorders, names and CSV are built (#278 to #295). These steps bring them to paths. S: clear enough for a small model. L: needs a strong one.

**All of 1 to 9 come together in release 0.0.29.** A release with some of them would store paths that its own page or plan does not show. They are merged into one branch and not released singly.

| # | Step and files | Accepted when | Needs | |
|---|---|---|---|---|
| 1 | **Paths**, as a function: new `core/bindings/paths.ts` from `connections.ts` and `resolve/routes.ts` | Sent and received paths of the sample are 69. Two ports on one bus are two paths, one frame with two receivers is one sent path. A chosen path leaves out the others. Analog channels are in. A name without a path gives its path, or `none` or `several` | | S |
| 2 | **The record**: `core/model/types.ts`, `core/stored/validate.ts`, `softwareFiles.ts`, `integrationFiles.ts`, `postgresIntegration.ts`, `postgresRepository.ts`, `core/diff.ts`, `commits.ts`, `docs/data-format.md` | Format 5 keeps `frameId`, `port`, `unassigned`, `discreteId` to the letter, in a folder and in a database. Integration data becomes format 2 at the save that needs it, also where the stored marker says 1. A database project gets form 5 with the first path, after the question. Version 0.0.28 refuses or leaves alone, each of the four rows of section 12. Baselines and commits from before verify. Converting changes no checksum | | L |
| 3 | **Writing the path at the edit**: new `core/bindings/fixPaths.ts`, called in `model/store.tsx`, on opening, and in `cli/project.ts` | Each edit of section 4 that changes paths: one to another, one to two, none to one, two to one. No name changes its path. Running it twice changes nothing. An edit that leaves the paths alone writes nothing. A merge outside the workbench is found on opening. A project of 10,000 signals takes an edit without a delay that is felt | 1, 2 | L |
| 4 | **Lookup and set aside**: `core/sources.ts`, `bindings/bound.ts`, `follow.ts`, `ofSource.ts`, `replaceLru.ts`, `replaceInterface.ts`, `deleteLru.ts`, `editMessage.ts`, `instances/subscriptions.ts` | `mappingFor` takes a path. A removed field, a deleted frame and a changed source set names aside, with pairs of old and new path. A replaced LRU carries all, and its ports keep their IDs. Undo attaches again | 1, 2 | L |
| 5 | **Requirements and exports**: `core/requirements.ts`, `simulation/build.ts`, `simulink/collect.ts`, `docs/simulation.md`, `docs/simulink.md` | `oldRequirementAnswers.json` and the exports of the sample are the same to the byte. Two variables give the IDs of section 12, in both schemes. No ID is given twice | 4 | L |
| 6 | **Resolver and plan**: `bindings/resolve/**`, `docs/connections.*`, `examples/simulation/plan.mjs`, `cli/connections` | A test for each code of section 8. Two paths into FCC-A write two variables in the reader. A missing path is not filled from the other. A wire observer reads its own path, and an old `via` with one frame still works. Same inputs, same bytes. A reader of version 1 refuses the file | 4 | L |
| 7 | **The page**: `bindings/rows.ts`, `cells.ts`, `components/bindings/**`, `screens/Software.tsx`, **Paths** in `screens/Routing.tsx` | Section 11. Port, bus and frame in each row, also with one path. Entry without a path is refused with the link, and coming back from there keeps filter, selection and focus. Assign for one, for an LRU, for a bus. Screenshots, also at 480 pixels. 2,000 rows scroll | 4 | L |
| 8 | **CSV, search, copy, suggestions, spreadsheet, the other pages**: `bindings/csv.ts`, `softwareCsv.ts`, `like.ts`, `suggest.ts`, `fill.ts`, `search.ts`, `sheets/**`, `coverage.ts`, `checks.ts`, `screens/Signals.tsx`, `signalCatalogue.ts` | A round trip changes nothing. A file of 0.0.28 and an older one apply where one path fits, and are refused with the row number and the choices where not. Copy matches the same shared frame and port of a like LRU, never a sibling path | 4 | S |
| 9 | **Trial and words**: `docs/**`, the acceptance tests of the issue one by one, the sample | Each test of the issue passes or is named in section 3. A copy of the sample opened, converted, assigned, committed and released | 5 to 8 | S |
| 10 | **Discretes as rows**, after the release | A discrete has a row at both ends, and the plan has its connection | 9 | L |

1 and 2 run at the same time, then 3 and 4, then 5, 6, 7 and 8. Of these, 5 and 8 both read `signalCatalogue.ts`: 8 alone changes it. Nothing else is shared.

## 16. For the owner

1. **An input that gets another source: names no longer go along by themselves.** Recommended, because the issue asks for a review of a changed route. They are listed as pairs, and one click moves them. The other answer keeps the behaviour of 0.0.28 for this one edit.
2. **A receiver with two paths needs a name for each.** Recommended. A path that the software does not read is left out in Routing, where the ICD then says so. The other answer is to accept an empty one with a warning, and nobody sees which path the software reads.
3. **Rows for discretes come after 0.0.29.** Recommended. The stored form has room for them now, so the format does not change again. The other answer holds the release back by step 10.
