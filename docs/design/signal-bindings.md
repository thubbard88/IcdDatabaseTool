# Signal bindings: one signal, a name in each piece of software

Design for issue #276. Status: proposed, nothing built. It replaces the Software screen with a **Signal bindings** page, adds names for SIL, HIL and flight-test recording beside the flight software variable, and writes a **connection plan** that tells an adapter which variable to read or write, on which path, with which conversion.

The owner's decisions that this keeps: one input takes one source, and sources are never merged or voted; released baselines stay as released; new records get random six-digit numbers; several people work through Git; a change of the data format converts on the next save after asking; one word for one thing (#261).

## 1. In short

1. A **target** is a piece of software that has its own names for signals: flight software, a desktop SIL, a HIL bench, a flight-test recorder. Targets are columns of the page. Adding one is adding a record.
2. A **signal binding** says what one target calls one value at one LRU: path, type, unit.
3. **The flight software variable stays in the design**, in the record it has today. Requirement texts, checksums, approvals and old baselines rest on it. Nothing is migrated.
4. **Everything else is integration data**: other targets, their bindings, configurations. It is saved with Save and versioned by Git, but it is not part of the design. It is not in the checksum, Changes, a commit, an approval or a baseline.
5. A **configuration** says for each LRU whether it runs as software of one target, is real hardware, or is off, and which recorders are on.
6. **One resolver** takes a design, the integration data and a configuration. The page, the check and the export all call it.
7. The export is a second file beside the simulation file of #188, not a new form of it.
8. Old names of a flight-test channel are **alternates** on its binding. The "catalogue" is an export of them.
9. **A change of the design never deletes integration data.** A binding follows its value, or is set aside where a person can move or remove it.

## 2. Words

| Word | Means | Not |
|---|---|---|
| Target | Software with its own names for signals. Has a short key such as `hil` | "Interface". That is already what every LRU of one kind sends and receives (`ICD-IFC-…`) |
| Signal binding | The name of one value in one target | "Binding" alone in stored data. `Subscription.bindings` already says by which frame and port a receiver gets a message |
| Value | One signal at one LRU: sent, or received from one source. Section 4 | "Endpoint" |
| Sends, receives; publisher, receiver | The role of an LRU, from Routing | TX, RX, producer, consumer, device |
| Observer | A target that only records. The others are software targets, which can run an LRU | |
| Configuration | Who runs as what | |
| Set aside | A binding whose value is not in the design now. Kept, and listed | "Orphan", "unresolved" |
| Connection plan | The exported file | "Manifest". A release package already has one |

On screen the built-in target is **Flight software**. The issue calls it both "Embedded" and "Flight software".

## 3. What was found in the issue

Checked against version 0.0.25.

| Issue says | Today | Design |
|---|---|---|
| "Software interface" | `InterfaceDefinition` exists, on screen as Interface | Target |
| Bindings are committed and baselined, **and** completing a HIL binding does not edit the ICD | Both cannot hold. An approval is for one checksum of the design | Split in section 5 |
| A catalogue outside the baseline, keyed by binding | Needed only if recorder names were in the baseline | They are not. Alternates on the binding, section 9 |
| `revision: 7` of catalogue and configuration | Two branches both make 8. Commits had this (`r120`) | The hash of the content is the identity |
| Endpoint names the published message | A variable is per LRU and signal, and per source. A signal sent in two messages has one variable (`mappingFor`) | Kept |
| "Convert to ICD units" | No conversion exists. A unit is free text. Only the Simulink export knows some spellings | Unit table, section 7 |
| Generated C++ adapter | #188 decided: data, not code, no stubs | An example reader. Generation is a later issue |
| "Conflicting active producers" | A message has one publisher | Cannot happen. Only `publishersToSettle` of old data is reported |
| Template `airData[{channelIndex}]` with installation parameters | No such parameters exist | Not built. Copying from a like LRU covers it |
| Symbol catalogue | Not defined | Later. Until then the plan says once that symbols were not checked |
| `fcc:calibratedAirspeed_mps` | `fcc` is an LRU, not one of the interfaces named | The prefix is a target key: `fsw:` |
| Observers enabled for each endpoint | | For each configuration. A binding is the per-value switch |
| "Test against file" | No recording format is named | A list of channel names, section 9 |
| An omitted CSV column must not clear | True for `simulation`. A file without `type` or `requirement` clears both | Fixed |
| Breadcrumb "Integration" | #266 has Define, Hardware, Analyse, Software, Release | Under Software |
| One file for each binding | 10,000 signals already make 80,814 files and 5 s to open | One file for a target and LRU |
| Apply and Revert in the inspector | Software applies each edit at once, with Undo | At once, section 11 |
| What a deleted signal or frame does to a binding | Not said. Today the edit deletes the variables and lists them first | Section 4 |
| Discrete signals | A discrete is not a signal and has no variable today | Not in this design |
| Validity, stale and timestamp tests at 10 Hz | The workbench does not run anything | Tests of the example reader |

Correct as written: `SoftwareMapping` and its fields, the fixed fields of `Software.tsx`, and `sources.ts` telling several sources apart.

## 4. A value, and what a binding is attached to

A **value** is one of two things. Both come from Routing and exist whether or not anything is bound.

| | Key | Example |
|---|---|---|
| Sent value | LRU, signal | ADAHRS-L sends Calibrated Airspeed. One variable, in however many messages and on however many buses it goes |
| Received value | subscription, signal | FCC-A reads Calibrated Airspeed from ADAHRS-L. A second source is a second subscription, so a second value |

A binding is unique for target, value and field. The field is `value`. `valid` and `ageMs` come later, section 14.

**The frame is not part of the key.** A sender has one variable for all its frames. A receiver that gets one message by two buses has one variable; which bus it takes is outside the ICD, as #188 already says. The plan lists every path. Only an observer that reads from the wire names its path (`via`).

**Nothing that can be worked out is stored in a binding.** It holds IDs and what the user typed. Names, role, bus, frame, label, rate and ICD unit are read from the design each time. So a rename or a new layout shows at once, and no binding goes out of date.

### When the design changes

Two rules, with no exceptions:

1. An edit that **replaces** one thing by another carries the bindings along, for every target.
2. An edit that **removes** a thing sets its bindings aside. They are kept as they are. If the thing comes back, by Undo or a merge, they attach again by themselves, because the key is the same.

| What happens | Bindings | What the user sees |
|---|---|---|
| A signal is deleted, retired, or taken out of a message | Set aside. Flight software variables go as today | The preview of the edit: "14 signal bindings in 3 targets will be set aside: Bench HIL 6, Desktop SIL 6, FTI 2. They are kept." Afterwards a count on the page, and each one says why and offers a fix |
| A signal is replaced by another (`retiredBy`) | Set aside | **Move to [True Airspeed]** as the first choice, for one or for all of that signal |
| A frame on a bus, or a bus, is deleted | **Untouched.** The value still exists. It may have no path now | The cell keeps its name and gets the mark "no frame carries it", with a link to Routing. The configuration is not ready until a frame is back. Nothing has to be entered again |
| The frame that an observer reads from (`via`) is deleted | Kept. `via-gone` | The preview of the edit counts them. The cell offers the paths that remain, to choose. One click, never by itself |
| A subscription is removed | Set aside | As for a signal |
| An input gets another source, or an LRU is replaced | Carried along | The preview lists them with the variables, as today |
| An LRU is deleted | Set aside, with its entries in configurations | The preview counts them. **Remove all 40** is offered on the page |
| A source is lost and another remains | Nothing is moved to the other source | The lost one is set aside or unbound. The other keeps its variable |
| A target is retired | Kept and hidden | Can be restored. A configuration that uses it says so |
| A Git merge or an older version removes any of these | Set aside | The same list. No preview was possible |

A flight software variable that names no source while its LRU has several keeps today's rule and today's warning in Checks. The resolver adds `source-not-named`.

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
- **A baseline holds no integration data.** A plan for an old baseline uses today's integration data. Values that have changed since show as unbound or set aside. To repeat an old plan exactly, take the folder from Git as it was. The plan names both checksums, so a mismatch is seen.
- **Two built-in targets** read the design: Flight software (`fsw`, `ICD-TGT-0001`) and Simulation (`sim`, `ICD-TGT-0002`). Simulation is the old `simulation` field, shown as a column while any LRU has one. It has no type and no unit.

## 6. The records

Stored field names follow the mapping of today: `device`, `signalId`, `subscriptionId`.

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
| `names` | `lru` or `target` | yes | `lru`: each LRU is its own program, so two LRUs may use one path. `target`: one program holds all, so a path is unique in the target. An observer is always `target` |
| `place` | number | yes | Order of columns. Equal places go by ID |
| `description`, `adapter` | text | no | For people. Nothing follows from them |
| `retired` | true | no | |

A file for a built-in target holds only what was changed of `name`, `key` and `place`.

### Signal binding

`integration/bindings/<target>/<LRU>.json`: one file for a target and LRU, the bindings sorted by ID, one on each line.

```json
{ "signalBindings": [
{ "id": "ICD-BND-204518", "device": "ICD-DEV-0002", "signalId": "ICD-SIG-0611", "path": "ADAHRS_L_CAS", "type": "float32", "unit": "m/s" },
{ "id": "ICD-BND-660127", "device": "ICD-DEV-0002", "signalId": "ICD-SIG-0640", "subscriptionId": "ICD-SUB-0150-0002", "path": "BARO_SET_L", "type": "float32", "unit": "hPa" }
] }
```

| Field | Type | Needed | Meaning |
|---|---|---|---|
| `id` | text | yes | `ICD-BND-` and a random number. Stays when the binding moves to another value |
| `device`, `signalId` | ID | yes | |
| `subscriptionId` | ID | for a received value | Always written, also with one source. Absent: a sent value |
| `field` | `value` | no | Absent means `value` |
| `path` | text, not empty | yes | Kept to the letter: case, `.`, `[0]`, `::`. Never read for meaning |
| `type` | text | no | `boolean`, `int8` to `uint64`, `float32`, `float64` are checked. Other text is kept and reported as not checked |
| `unit` | text | no | Absent on a float or integer signal: `unit-not-stated`, and the ICD unit is assumed |
| `conversion` | `{ "scale": n, "offset": n }` | no | ICD value = variable × scale + offset. Overrules the unit table. Section 7 |
| `requirement`, `note` | text | no | |
| `optional` | true | no | Its absence is a warning, not an error |
| Observer only: `point` | `variable` or `wire` | yes | Section 8, step 9 |
| `via` | realization ID | when `wire` has several paths | |
| `sample` | `"update"` or `{ "rateHz": n }` | yes | |
| `alternates` | list of text | no | Earlier names, in order. Section 9 |

The target is the folder, and is not repeated. A binding that is set aside stays in its file.

Two branches that bind the same value give two bindings after the merge. That is `duplicate-binding`, and a person removes one.

### Configuration

`integration/configurations/ICD-CFG-118204.json`, one file each.

```json
{ "id": "ICD-CFG-118204", "name": "HIL bench 01", "default": "hardware",
  "lrus": { "ICD-DEV-0002": "ICD-TGT-731905", "ICD-DEV-0031": "off" },
  "observers": ["ICD-TGT-650112"] }
```

`default` and each value of `lrus` is the ID of a software target, `hardware`, or `off`. An LRU that is not named takes the default, so an LRU that is added later needs no edit. `observers` lists the observer targets that record.

### Flight software variable

`{ device, signalId, variable, type, unit?, requirement, simulation?, subscriptionId? }`, in `software/<ID of the LRU>.json`, with who changed it last beside it (step 16, data format 5). Without a `unit` it is in the unit of the ICD. A project in a database gets format 5 only once it holds such a unit, after the same question: its rows and tables do not change.

### Storage

- `integration/integration.json` holds `{ "format": 1 }`. A version that knows less opens the design and shows the page as read-only with "made by a newer version". The design format is not raised for it.
- PostgreSQL: one table `integration_records` (project, kind, id, data), a row for each target, configuration and binding, and one of kind `format`. It is step 4 of the tables, taken by the first save that needs it, or by Connect to Database, when a user agrees. Until then a database stays in form 3 and older versions open it. After it they refuse the whole database, so they cannot drop or overwrite the data. A format of integration data newer than known is neither read nor written, as in a folder.
- An older version of the workbench does not know the folder and does not touch it. That is a test of step 4, not an assumption.
- Size: 300 LRUs and four targets are at most 1,200 small files. A file for each binding would be near 100,000.
- Git: two people who edit different LRUs or targets touch different files. In one file, lines are sorted by random ID, so two added lines are seldom neighbours. Two edits of one binding conflict in one line, on purpose.

## 7. Units and conversions

Three things meet, and they are kept apart.

| | From | Example |
|---|---|---|
| ICD unit | `Signal.unit` | kt |
| Variable unit | `unit` of the binding | m/s |
| Wire scale and offset | The layout of the frame | 0.0625 kt per bit |

- A **unit table** in the workbench gives each known unit a quantity and a straight line to the SI unit: speed (m/s, kt, km/h, ft/s, ft/min), acceleration (m/s², ft/s², kt/s, g, which is standard gravity since the table has no gram), length, angle, angular rate, angular acceleration (rad/s², deg/s²), temperature (K, °C, °F), pressure, time, frequency, mass, force, voltage, current, ratio (1, %). Spellings such as `kts` and `°C` are read as the Simulink export reads them. 1 kt is 1852/3600 m/s exactly, so 100 m/s is 194.384 kt.
- Conversion to the ICD value is `variable × scale + offset`, worked out from the two units. A receiver gets the inverse. The plan holds the numbers, so an adapter looks up nothing.
- A unit that the table does not know, on either side, is `unit-unknown`. Different quantities are `unit-incompatible`. Both are errors until the binding states a `conversion`, which then counts and is marked as stated by a person.
- Boolean and enumeration signals have no unit and no conversion. An enumeration passes as its number.
- The range of the signal, converted, must fit the type: `range-too-small`.
- The flight software variable has a `unit` since step 16. Without one it is in the ICD unit, which is what the data from before means. It has no stated `conversion`: a unit that cannot be converted has to be corrected.
- Projects cannot add units yet. `conversion` covers the gap.

## 8. The resolver

One function, without side effects. **In:** a design (the working copy or a baseline), the integration data, the ID of a configuration. **Out:** the LRUs with what they run as, the variables, frames, deliveries, external connections, observations and diagnostics. Preview, check and export show parts of this one result.

1. **Read the configuration.** Give each LRU of the design `software` with a target, `hardware` or `off`. → `configuration-gone`, `lru-gone`, `target-gone`, `target-retired` (a warning: its bindings are used), `target-is-observer`.
2. **List the values** of every LRU from Routing, without looking at bindings: sent values with every frame and field or analog channel that carries them, received values with every path. This is the list the page shows, so an unbound value is a row.
3. **List the routes**, from `connections.ts` as the simulation file does. A route is live when neither end is off. Publishers that are off are left out: with one left the route is settled for this configuration, and what is planned and shown is of that one alone. → `no-publisher`, `no-path`, `publisher-not-settled` (two or more are on). A live receiver whose publishers are all off → `source-off`.
4. **Find the binding** of each value of each LRU that runs as software. Flight software and Simulation through `mappingFor`, all others by key. A value is needed when a frame that carries it reaches an LRU that is not off, or when it is received on a live route. → `unbound` (an error; a warning when the interface marks the output or input as not required), `duplicate-binding`, `source-not-named`.
5. **Check each binding**: → `path-empty`, `type-not-checked`, `type-mismatch` (a boolean or an enumeration in a float), `range-too-small`, `unit-not-stated`, `unit-unknown`, `unit-incompatible`.
6. **Work out the conversion** of section 7. Wire scale and offset are left to the encoding.
7. **Find collisions** in each namespace: the LRU for `names: lru`, else the target. Two received values that write one path → `written-twice`, an error also when both come from one LRU. One exception: a flight software or simulation variable that is one record for two values is one variable when one LRU publishes both, with the note `several-paths`, because the ICD does not say which message the receiver takes. From two publishers it is `written-twice`. One path read and written → `read-and-written`, a warning.
8. **Build the plan.**
   - A software publisher: one entry for each frame, with the variable that fills each field. A frame is sent once, however many receivers it has. A frame is left out, with the note `frame-not-received`, when nobody live receives it. A frame that software sends or receives and that has no encoding in the simulation file → `frame-not-encoded`, a warning, once for each frame, with the reason of that file: the layout has to be taken from the Messages screen.
   - A software receiver: one delivery for each subscription and path, decoding the field and writing the variable of that subscription.
   - A hardware LRU: an **external connection** at its port, with bus and frame. No variable, no second sender.
   - Hardware to hardware: the route, marked physical.
   - An analog channel: the same, with the channel, its quantity and its scaling in place of a frame. A channel with no scaling → `analog-not-encoded` (a warning).
   - → `several-paths` (a note): a receiver has one variable and two paths, and the ICD does not say which it takes.
9. **Observers** that the configuration lists. For each of their bindings:
   - `point: variable` reads the variable that the running software target has for that value. It needs the LRU to run as software and that target to have a binding. → `observer-no-source`. On a hardware LRU → `no-read-path`. Nothing is assumed about the inside of real hardware.
   - `point: wire` decodes the field from the bus. It needs a live route. With several paths it needs `via`. → `path-not-chosen`, `via-gone`. → `tap-not-shown` (not checked): the ICD does not show that the recorder is wired to that bus. If it should, add the recorder to Routing as a receiver. That is a design change.
   - → `channel-twice` (one name, primary or alternate, in two bindings of the target), `unit-…` as in step 5, `faster-than-source` (a note: samples repeat).
   - Until this step is made, each observer that the configuration lists is `observers-not-worked-out` (not checked), and `observersReady` is false.
   - An observer never sends, never fills a missing variable, and its problems never change whether the connections are ready.
10. **Bindings of values that are not in this design** → `set-aside`, a warning, with the reason: the signal, the LRU or the subscription is gone, or the LRU no longer sends or receives the signal.
11. **Sort** everything by ID. `ready` is true when no connection has an error. `observersReady` is the same for observations.

Each diagnostic has a code, a level (error, warning, note, not checked), the record, a sentence that says what to do, and a link to the cell. "Not checked" means it may be right and nothing confirms it. Symbols are not checked at all yet, and the plan says so once.

Sampling by an observer is fixed and stated in the plan: it takes the latest value at its own rate or on each update, with the time and validity of that value. A repeated sample has the time of the first. A stale source gives a stale record, never a held value marked fresh. The workbench only writes this down. The example reader shows it.

## 9. Names in flight-test files

A recorder is an observer target. Its binding has the name used now in `path` and earlier names in `alternates`. Renaming a channel is an edit of integration data, so the design, its checksum and approvals do not change, and no baseline is touched. A signal that leaves the design sets the binding aside with its names, so old flights can still be read.

**Catalogue.** An export for one observer target, for the tool that reads recordings:

```json
{ "format": "icd-workbench-names", "formatVersion": 1, "target": { "id": "ICD-TGT-650112", "key": "fti" },
  "names": { "ICD-BND-415590": { "primary": "ADC_L_CAS_KTS", "alternates": ["ADAHRS_L_CAS_KT", "ADC1_CAS"],
    "lru": "ICD-DEV-0002", "signal": "ICD-SIG-0611", "unit": "kt", "type": "float32", "optional": false } },
  "sha256": "of all of the above" }
```

It has no date and no revision number. The hash is its identity. A reader records the hash with each result. To repeat an old result, keep the catalogue with the result, or take it from Git. **Import names** takes such a file back and changes only `path` and `alternates`, by binding ID, after a preview.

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
{ "format": "icd-workbench-connections", "formatVersion": 1, "generator": "ICD Workbench 0.0.31",
  "source": { "kind": "baseline", "label": "2.4", "id": "…", "revision": "r118", "checksum": "…" },
  "simulationFile": { "sha256": "…" },
  "integration": { "sha256": "…" },
  "configuration": { "id": "ICD-CFG-118204", "name": "HIL bench 01" },
  "ready": false, "observersReady": true, "symbols": "not checked",
  "lrus": [{ "id": "ICD-DEV-0002", "name": "ADAHRS-L", "runs": "software", "target": "ICD-TGT-731905" }],
  "targets": [{ "id": "ICD-TGT-731905", "key": "hil", "name": "Bench HIL", "kind": "software", "names": "target" }],
  "variables": [{ "id": "ICD-BND-204518", "lru": "ICD-DEV-0002", "signal": "ICD-SIG-0611", "target": "ICD-TGT-731905",
    "access": "read", "path": "ADAHRS_L_CAS", "type": "float32", "unit": "m/s", "icdUnit": "kt",
    "toIcd": { "scale": 1.9438444924406, "offset": 0, "basis": "units" } }],
  "frames": [{ "transmission": "ICD-PHY-0301", "frame": "ICD-PHY-0301-F1", "lru": "ICD-DEV-0002", "bus": "ICD-BUS-0003",
    "ports": ["P3"], "fields": [{ "signal": "ICD-SIG-0611", "variable": "ICD-BND-204518" }] }],
  "deliveries": [{ "subscription": "ICD-SUB-0142-0004", "transmission": "ICD-PHY-0301", "frame": "ICD-PHY-0301-F1",
    "lru": "ICD-DEV-0004", "bus": "ICD-BUS-0003", "ports": ["P1"], "writes": [], "external": true, "physical": false }],
  "external": [{ "lru": "ICD-DEV-0004", "port": "P1", "bus": "ICD-BUS-0003", "direction": "receives", "frames": ["ICD-PHY-0301-F1"] }],
  "observations": [],
  "diagnostics": [{ "code": "unbound", "level": "error", "record": "ICD-SIG-0620", "lru": "ICD-DEV-0002",
    "signal": "ICD-SIG-0620", "target": "ICD-TGT-731905", "message": "…" }] }
```

- [connections.md](../connections.md) says what each field means and [connections.schema.json](../connections.schema.json) is the schema. What the resolver finds is in the file, so an adapter looks nothing up in the design.
- `source` is that of the simulation file. A variable that is written has `fromIcd` in place of `toIcd`, and `subscription`. A frame or delivery of an analog channel has `"channel": true`. A `set-aside` diagnostic has a `reason`.
- Encodings, rates, stale and loss rules are not repeated. They are in the simulation file, found by the same IDs. `simulationFile.sha256` is that of the file for the whole system from the same source and version.
- A flight software variable has no binding ID. Its `id` is made of target, LRU, signal and subscription.
- The file is always written, as the simulation file is. One that is not ready says `"ready": false` and lists why.
- The same design, integration data, configuration and version give the same bytes. No date.
- `formatVersion` goes up as in #188: only when a reader of the old one would go wrong.
- Not in the plan: discretes, symbols, how a receiver chooses between paths, and all that the simulation file lists as not modelled.
- `icd-workbench connections <folder> --configuration <name or ID> [--baseline <label>] --out <file>`. It exits with 20 when the plan is not ready, unless `--fail-on` says otherwise. It is not part of a release package.

**Example reader.** `examples/simulation` gets an option that runs a plan: it reads variables from a table of values, converts, encodes with the file's encodings, delivers, decodes and writes the receiver's variables. It is the proof that the two files are enough. No code is generated, as #188 decided.

## 11. The page

It takes the place of **Software** in the group Software, under the old address, so links and **Find Object** still arrive.

| Part | Holds |
|---|---|
| Head | Configuration selector, **Manage targets**, **Import / export**, **Check connections** |
| Filters | LRU, Sends or Receives, target, search over names, IDs, paths and requirements of all LRUs (#267), **Unbound only** |
| Grid | One LRU. A row for each value: signal, role, for a received value "from ADC-L", then a column for each target. Signal and role stay while the rest scrolls. Each column head counts what is open: "1 unbound" |
| Inspector | The selected cell: target, path, type, unit, ICD unit, a worked conversion, requirement, where it is sent (bus, frame, label, rate, encoding), links to the route and layout, who changed it last |
| Preview | The selected value in the chosen configuration: publisher, bus and frame, receiver, each with what it runs as. A switch when there are several paths. Observers as branches |
| Result line | Ready, or the first reason why not, with **Resolve** to the cell, and "2 of 5" to step through the rest |

### States

| State | Shown |
|---|---|
| No LRU in the project | "Add an LRU first", with the link |
| The LRU sends and receives nothing | "Nothing is routed to or from FCC-A", link to Routing |
| Only the built-in targets | The grid as Software is today, and one line: "Add a target to name these signals in a simulation or on a bench" |
| No configuration | Preview and result line say "Choose or make a configuration". Bindings can be edited |
| A filter or search finds nothing | What was searched, and **Clear filters** |
| A cell without a binding | **+ Bind** in a needed cell of the running target, a quiet dash elsewhere |
| A cell whose value has no frame | The name, and "no frame carries it" |
| Bindings are set aside | A section **Set aside (14)** below the grid, grouped by reason, each with its fix |
| Integration data from a newer version | Columns of the design only, and a line that says why |
| A baseline is being viewed | Design columns from the baseline, the others from today, with a line that says so |

### A cell

A cell is in one of five states. Each has an icon and words, never colour alone.

| State | Reads |
|---|---|
| Bound | The path |
| Needed, not bound | **+ Bind** |
| Bound, with an error or a warning | The path, the icon, and on focus the sentence and its fix |
| Bound, not checked | The path, and "unit not stated" or the like |
| Not needed in this configuration | A dash, or the path in grey |

### Editing

- **An edit counts at once.** Enter or leaving the field applies it, Escape leaves it as it was, Undo takes it back. The inspector has no Apply and no Revert. This is how Software works today, and a page with two ways to finish an edit loses edits.
- **Quick entry.** Typing in a cell binds for that column. `hil:ADAHRS_L_CAS` in any cell of the row binds for the target with key `hil`. It is a prefix only when the text before the first single colon is a key, so `model::cas` is a path. An unknown key opens a picker.
- **Unit and type** are fields that propose the known ones and take any text. A unit that is not known says so at once and opens **State a conversion**. Fields for observers show only for an observer.
- **Nothing is deleted without a way back.** A target is retired, not deleted. A removed binding comes back with Undo. Removing many asks once, with the number.
- **Before a design edit applies**, its preview says what it does to signal bindings, in numbers by target. This goes for deleting or retiring a signal, taking it out of a message, deleting a frame or a bus, removing a receiver, and deleting or replacing an LRU.
- **After it**, a line under the save bar says "14 signal bindings were set aside", with **Show**. Undo of the edit attaches them again.

### Set aside

One list, grouped by reason, so that forty rows of one deleted LRU are one line to deal with.

| Reason | First choice | Others |
|---|---|---|
| The signal was replaced by another | **Move to [the successor]**, for one or all | Remove |
| The signal is gone | Move to… (a picker of values of that LRU) | Remove |
| The LRU no longer sends or receives it | Move to… | Remove |
| The source is gone, and the LRU has other sources of the signal | Choose one of them, by name. Never chosen for the user | Remove |
| The LRU is gone | **Remove all** | Move to another LRU: all at once, matched by signal and source. It says first how many find their value there and how many stay set aside. LRUs where most do are offered first |
| Another binding of the target is where this one would be, named: "Another binding is in its place: ADAHRS_L_CAS" | Remove | **Use this one instead**, which swaps the two in one edit |

An edit that replaces a thing moves no binding to where one of its target already is: that one stays set aside. A move shows the binding at its new place and can be undone. A recorder's binding keeps its ID and its alternates when it moves.

### Reach

- By keyboard: arrows move in the grid, Enter or F2 edits, Escape leaves, Tab goes on to the inspector. Focus returns to the cell from the inspector, the picker and a visit to Routing, with filter and selection as they were.
- The result line is announced when it changes. Every icon has a name.
- In a narrow window the inspector is a drawer over the grid, opened by **Properties** at the selected cell, and the preview folds.
- A grid of more than a few hundred rows draws only what is in view.

### Changes to the mockup

1. Breadcrumb: Software, not Integration.
2. "Device" becomes LRU. "Direction" has Sends and Receives. Role chips say Sends and Receives, and the legend "Device produces / consumes" goes.
3. "All interfaces", "Manage interfaces", "+ Add interface", "Interface" become target.
4. "Embedded" becomes Flight software, first, with a mark "in the ICD". The other columns have none; a hint says that saving them changes no design.
5. A received row names its source: "Baro setting from DCU".
6. "ACTIVE" becomes "Runs here". An observer that is on says "Records".
7. "Validate connections" becomes "Check connections". "Export blocked" becomes "Not ready".
8. Preview: "Publisher · Bench HIL", "Receiver · hardware". "Physical endpoint" becomes "Where it is sent".
9. The conversion box says where it is from: "from the units" or "stated".
10. **Apply binding** and **Revert** go. In their place: who changed it last, and **Remove binding**.
11. Column heads count what is open. The footer "1 missing HIL binding" moves there.
12. Below the grid, **Set aside**, when there is something.

## 12. What happens to what exists

| | Change |
|---|---|
| Stored design | None until step 16, which sorts the variables into a file for each LRU. The records stay the same, and so do checksums, commits and releases |
| Old baselines and commits | Not read differently, not written |
| Requirement texts | None. Step 16 adds the unit to "shall store … in" and to "shall source … from", only where a unit is set and differs from the ICD unit. Without it the sender's requirement would tell software to send a value in the wrong unit |
| Checks | The finding for LRUs with unbound flight software variables stays, under its ID |
| CSV | A file without a `target` column is today's and means Flight software and Simulation. Fix: a column that is absent clears nothing. Rows that cannot be applied are listed with their numbers. Version 2 has a row for each binding: `lru, signal_id, signal, source, target, field, path, type, unit, requirement, alternates` |
| Spreadsheet | The sheet Software stays, for the design. It has no column for the unit, and keeps the one that is there. No sheet for integration data yet |
| Command line | `simulation` unchanged. New: `connections`, `names export`, `names resolve` |
| Simulink | `mappings` has a column `unit`, only in a file with a variable whose unit differs from the ICD unit. It is data: nothing generated connects or converts a variable |
| Simulation file | A variable has a `unit`, only where one is set and differs from the ICD unit. The conversion is in the connection plan. `formatVersion` stays 1, and other files stay the same to the byte |
| Supplier packages (#187) | Carry no variables, as today, and no bindings. An upgrade that drops an output sets its bindings aside |
| Older versions | Open and save the design. They do not see integration data and leave it. What they remove sets bindings aside |
| Step 16, format 5 | Asked on the next save. After it everyone updates, and open branches are merged first, as for format 4 |

## 13. The cases, tried

| Case | Result |
|---|---|
| Reference use case | Three targets beside Flight software. HIL bench 01: ADAHRS-L runs Bench HIL, FCC-A is hardware. One frame entry reads `ADAHRS_L_CAS`, converts m/s to kt, and an external connection at FCC-A P1. No write at FCC-A. Static air temp is `unbound`, so not ready. FCC-A flight software in m/s needs step 16 |
| Three sources to one FCC | Three subscriptions, three values, three variables. One path twice is `written-twice`. A source that is off is `source-off` for its own value. Nothing is merged |
| One LRU type installed twice | Bindings are for each LRU. `names: lru` lets both use the same paths. **Copy from a like LRU** matches by output and input of the shared interface |
| Several paths of one signal | One variable. The plan has a delivery for each path and the note `several-paths`. A wire observer names `via` |
| A signal is deleted | Its bindings are set aside, counted in the preview, and listed with **Move to…**. Undo attaches them again |
| A frame on a bus is deleted | No binding changes. Cells say "no frame carries it" until Routing has one. An observer on that frame is asked to choose a path |
| Analog | A connection with the channel and its scaling. No encoding, as the simulation file has none |
| Discrete | No value, no row. Stated as not in the plan |
| Observer on real hardware | `variable`: `no-read-path`. `wire`: allowed, and `tap-not-shown` |
| Renamed channel, two flights | One binding, new `path`, old name first in `alternates`. Both files resolve. Design untouched |
| Two people, two branches | Different LRUs or targets: different files. Same file: sorted lines merge unless neighbours. Same value: `duplicate-binding`. One deletes a signal, the other binds it: set aside after the merge |
| Baseline from before | Not touched. A plan from it uses its own flight software variables and today's integration data |
| Supplier package | Nothing imported or exported for bindings |
| 10,000 signals | About 1,200 files more. The resolver indexes bindings once. The grid shows one LRU. Search uses the index of names |

## 14. Smallest version, and later

**Smallest worth shipping:** steps 1, 3, 4, 6, 7, 8, 9, 10 and 11 below. That gives the page, targets, bindings with units, safe changes of the design, configurations, the check, and the plan for the mockup's case.

**Later, each its own issue:** fields `valid` and `ageMs`; lists of symbols for a target; `via` for a receiver that keeps a variable for each path; units of a project; a sheet in the workbook; Simulink data for a target; accepting a warning of the page as in Checks; generated adapters; discretes as signals; history of integration data in PostgreSQL; pasting a column from a spreadsheet.

**Not planned:** templates with installation parameters; observers switched for each value in a configuration; revision numbers of catalogues.

## 15. Steps

Each can be merged and released alone. S: clear enough for a small model. L: needs a strong one.

Steps 1 to 18 are the sub-issues #278 to #295 of #276, in this order.

| # | Step | Accepted when | Needs | |
|---|---|---|---|---|
| 1 | **The page, on today's data.** Software becomes Signal bindings: rows by value, columns Flight software and Simulation, filters, inspector without units, cell states, empty states | The sample shows the same variables as before. `software.json` is the same bytes after an edit is undone. Old links arrive. Keyboard: move, edit, Escape, Undo. No state is told by colour alone | | S |
| 2 | **Search** over all LRUs on the page (#267) | `cas_kt` finds the row in another LRU. A source is named where there are several. Nothing found offers **Clear filters** | 1 | S |
| 3 | **Unit table** and conversion, as functions | 100 m/s is 194.384 kt and back. °C to K has an offset. kt to ft is incompatible. An unknown unit is reported | | S |
| 4 | **Integration data in a folder**: targets, bindings, configurations, validation, Save, Undo, the hash, the list of what is not saved | Saved and reopened to the letter. No pending change, same checksum of the design, approvals stand. Version 0.0.25 opens and saves the folder and leaves `integration/` as it was. An interrupted save leaves old or new. A file with a Git conflict is refused by name | | L |
| 5 | **The same in PostgreSQL** | The contract tests of storage pass on both. Copy to a database and back gives the same files | 4 | L |
| 6 | **Targets and cells.** Add, rename, retire, restore, order and hide targets. Bind in cells and in the inspector with type, unit and worked conversion. Quick entry | Add `fti` without a change of code, hide and restore the column, reopen. Two SIL targets and one HIL: an edit of one leaves the others. `model::cas` stays a path. An unknown prefix opens the picker. Escape leaves a cell as it was | 1, 3, 4 | S |
| 7 | **Bindings follow the design.** The two rules of section 4, the previews, the line after an edit, **Set aside** with its fixes | Delete a signal: the preview counts the bindings by target, they are listed, Undo attaches them. Delete a frame: no binding changes and the cell says why it has no path. Replace an LRU: bindings arrive at the new one. Remove a subscription outside the workbench: listed, nothing re-attached | 4, 6 | L |
| 8 | **Configurations.** Editor and selector | The three configurations of the issue can be made. A new LRU takes the default. The choice on the page is not stored in the project | 4 | S |
| 9 | **The resolver**, as a function, with every diagnostic of section 8 except observers | A test for each code. The three configurations give the reads and writes of the issue's table. Three sources, one off: its value alone is reported. A frame with two receivers appears once | 3, 4, 8 | L |
| 10 | **Check connections and the preview** on the page | The mockup's case: not ready because Static air temp is unbound. Resolve goes to the cell. Binding it makes it ready and makes no pending change. Coming back from Routing keeps filter and selection. Screenshots of both | 6, 9 | S |
| 11 | **The connection plan**: file, schema, command | Same inputs, same bytes. Each variable leads back to binding, subscription and field. A schema test fails on a field the schema lacks | 9 | S |
| 12 | **Example reader runs a plan** | 100 m/s leaves as 194.384 kt and comes back within the resolution of the field. Out of range and wrong unit are reported. Stale and invalid samples follow the file | 11 | S |
| 13 | **CSV.** The fix, row numbers, version 2, preview | A file without `type` clears no type. A round trip of all targets changes nothing. An ambiguous row is refused with its number | 6 | S |
| 14 | **Observers.** Kind, `point`, `via`, `sample`, the list in a configuration, step 9 of the resolver, `observations` in the plan | Flight software with three observers: turning one off changes no frame and no other observation. `no-read-path` on hardware. `channel-twice`. An observer cannot make a connection ready. Deleting its frame asks for a path. In the reader, 50 Hz seen at 10 Hz keeps times and validity | 7, 9, 11, 12 | L |
| 15 | **Names.** Alternates in the inspector, catalogue export and import, lookup, **Test against a channel list** | The issue's three lookup tests, on channel lists. Renaming changes neither checksum nor approvals | 14 | S |
| 16 | **Format 5.** A file of flight software variables for each LRU, and their `unit` | Asked before the first save. Old baselines and commits verify as before. Two branches that each add a variable merge. FCC-A in m/s gives the write of the issue's table. The journal of a save of integration data already says format 5, as a number of its own (`JOURNAL_OF_INTEGRATION`, see step 4 and `docs/data-format.md`): that one stays, and a folder in format 5 must not be told apart by it | 3, 9 | L |
| 17 | **Copy from a like LRU**, and suggestions for a target | A preview, nothing overwritten, a collision is refused | 6 | S |
| 18 | **Analog channels in the plan** | A channel appears with its scaling and the note | 11 | S |

## 16. For the owner

1. **Names for SIL, HIL and recorders are not part of the design.** Recommended. The other answer puts every bench edit into Changes and ends approvals.
2. **"Target"** for what the issue calls interface. Recommended. The other answer is "software interface", always in two words.
3. **The old simulation name stays in the design**, as a built-in column. Recommended, because a generated requirement names it. The other answer drops that requirement.
4. **No generated C++ adapter in this work.** Recommended: the example reader first.
5. **Edits count at once, with Undo, and the inspector has no Apply.** Recommended. The issue and the mockup have Apply and Revert.
