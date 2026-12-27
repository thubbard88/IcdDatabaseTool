# The connection plan

The connection plan says, for one configuration, which software variable fills which field of which frame, which variables are written from which frame, how each value is converted, and where real hardware takes part. An adapter for a simulation, a software-in-the-loop or a hardware-in-the-loop bench is configured from it and from the [file for simulation](simulation.md).

**It does not repeat the ICD.** Encodings, rates and what a receiver does with stale or lost data are in the file for simulation, under the same IDs. [The example harness](simulation.md#running-a-connection-plan) runs a plan with that file.

**The variables are only as confirmed as the lists.** An endpoint can have a [list of the names](#lists-of-names) that its software has. What was checked is in `symbolLists`. An endpoint without a list is not checked. The workbench is not a qualified tool.

## How to make it

[The command line tool](cli.md):

```sh
icd-workbench connections path/to/icd --configuration "HIL bench 01" --out bench/connections.json
```

`--baseline <label>` takes the design of a baseline. Software endpoints, signal bindings and configurations are not part of a baseline, so those of today are used. Where a signal was replaced since, and its names went to the new one, they are those of the signal that the baseline has, and `integration` is the checksum of the data read in this way. A value that the baseline has and that is gone since is still connected. The plan is not part of a release package.

To have both files from the same source, make the file for simulation with the same version of the workbench and the same `--baseline`. `simulationFile.sha256` is that of `icd-simulation.json`, the file for the whole system, so a reader can tell.

A plan is written also when something is wrong. Then `ready` is `false` and `diagnostics` says why. Do not run a plan that is not ready.

## What is in the file

| Part | Holds |
|---|---|
| `format`, `formatVersion` | `icd-workbench-connections`, and 2 or 3 |
| `generator` | The version of the workbench that made it |
| `source` | As in the file for simulation: the baseline with its ID, revision and checksum, or the working copy with the checksum of its content |
| `simulationFile`, `integration` | The SHA-256 of the file for simulation, and of the software endpoints, signal bindings and configurations |
| `configuration` | Its ID and name |
| `ready` | No connection has an error |
| `observersReady` | The same for what observers record. It never changes `ready` |
| `lrus` | Each LRU with what it runs as: `software` with its `target`, `hardware` or `off` |
| `targets` | The software endpoints that the plan refers to, with `names`: a name is unique in each `lru`, or in the whole endpoint (`target`) |
| `variables` | What the adapter reads from the software (`access` is `read`) and writes into it (`write`) |
| `frames` | A frame, or analog channel, that software sends: once, however many receive it, with the variable that fills each field |
| `deliveries` | One subscription by one frame at one `port`, with its `publisher` and the variables to write from the decoded fields |
| `external` | A port at which real hardware sends or receives. The bench has to connect it |
| `discretes` | Each discrete with an end that is on, see [Discretes](#discretes) |
| `observations` | What the recorders that the configuration has on take, see [Observations](#observations) |
| `diagnostics` | What is wrong or unsure, see [Diagnostics](#diagnostics): each with `code`, `level` (`error`, `warning`, `note`, `not-checked`), the `record` it is about and a `message` for a person |
| `notInPlan` | The discretes that are not in `discretes`: both ends are off, or an end is no LRU |

Records refer to each other by their permanent IDs. [connections.schema.json](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/connections.schema.json) is the JSON schema. All lists are sorted.

### Variables

A variable is the name of one **path**: of a signal in the one `frame` it is sent in, or as it arrives in one `frame` at one `port` by one `subscription`. A signal that reaches an LRU by ARINC 429 and by CAN is two paths, so two variables, and so is one that an LRU sends in two frames. Take the variable that a field or a delivery names by its `id`, and do not look for one by LRU and signal: there can be several. `path` is what the endpoint calls it. For an analog channel, `frame` is the ID of the channel.

The `id` of a variable is the ID of its signal binding. A variable of flight software or of the simulation is part of the design and has none: its `id` is made of endpoint, LRU, signal, subscription, frame and port. `subscription` and `port` are there for a value that is received.

A variable that is read has `toIcd`: ICD value = variable × `scale` + `offset`. One that is written has `fromIcd`: variable = ICD value × `scale` + `offset`. `basis` says where the numbers are from: the `units`, a person (`stated`), the ICD unit `assumed`, or `none` needed. Without `toIcd` or `fromIcd` the conversion could not be worked out, and `diagnostics` says why.

### Frames and deliveries

A field without `variable` has nothing that fills it. `writes` is empty at real hardware: `external` is true, and no variable is written. `physical` is true when the publisher is real hardware too, so the route is the wiring of the aircraft alone. A receiver with two deliveries of one subscription gets the value by two paths, and has a variable for each. Do not write one from the other, also when one path is silent. How the software chooses between them is not in the plan.

`publisher` is the LRU the value comes from. A publisher that is `off` in the configuration does not count: where Routing names several and all but one are off, the route is settled for this configuration, and `frames`, `deliveries` and `external` are those of that one. With several on, the plan has the error `publisher-not-settled` and the delivery names none.

### Discretes

A discrete is one wire between two LRUs, not a signal: it has no frame, type or unit, and is not in `variables`, `frames`, `deliveries` or `observations`. Where an entry has something in `variables` or `observed`, `formatVersion` is 3, so that a reader that does not know `discretes` refuses the plan instead of leaving them out without a word.

Each entry has the `discrete`, its link (`bus`), who sets it (`from`) and who reads it (`to`), `activeState` and `unpoweredSource` of the wire, and `external` and `physical` as a delivery has them. In `variables` is what the adapter reads from the software that sets it (`access` is `read`) and writes into the software that reads it (`write`); the `id` is that of the signal binding, or, for flight software and the simulation, made of the endpoint, the LRU and the discrete. A value is true or false and passes unchanged.

`complete` is `false` where an end is off, not wired, or software without a variable. `unnamed` lists those ends, with the reason `not-entered`. Plans of earlier versions can have `not-stored` there for flight software and the simulation, whose names of a discrete could not be stored then. `observed` is what the recorders take, as [observations](#observations) have it, with `reads` the `id` of the variable for the point `variable`.

A discrete that is not complete is a warning (`unbound`, `discrete-not-wired`, `source-off`), and does not make the plan not ready.

### Analog channels

A value carried by an analog channel is in `frames` and `deliveries` like any other, with `"channel": true` and the ID of the channel in `frame`. The file for simulation has no channels, so the plan has what an adapter needs in place of an encoding:

| Field | Holds |
|---|---|
| `quantity` | `voltage`, so the wire is in V, or `current`, so it is in mA |
| `scaling` | `engLow`, `engHigh`, `elecLow`, `elecHigh`: two points of a straight line. `engLow` in the unit of the signal is `elecLow` on the wire |

On the wire a value is `elecLow + (value − engLow) × (elecHigh − elecLow) / (engHigh − engLow)`. These are the two points of the channel under Analog I/O, from which the generated code takes its conversions too. The plan says nothing of the converters: their bits, ranges and thresholds are in the design. A channel without two such points has no `scaling`, and the warning `analog-not-encoded` says so.

### Observations

A recorder only reads. It adds nothing to `variables`, `frames` or `deliveries`, and its diagnostics have `"observer": true` and leave `ready` alone. Each entry of `observations` is one path that one recorder takes, with its `frame`, and at a receiver its `port`: `id` is its signal binding, `path` what the recorder calls it, `sample` is `"update"` or `{ "rateHz": n }`, and `fromIcd` takes the ICD value to what is recorded: recorded = ICD value × `scale` + `offset`.

| `point` | Taken from |
|---|---|
| `variable` | `reads`: the variable that the software which runs the LRU has for the same path, with its `toIcd`. The LRU has to run as software |
| `wire` | The `frame` of that path, or the analog channel with `"channel": true`, in `transmission` on `bus`. Never another frame that has the signal too. The ICD does not show that a recorder is wired there |

An observer takes the latest value at its own rate, or at each update, with the time and validity of that value. A repeated sample has the time of the first. A source that is stale gives a stale record, never an old value marked fresh. The workbench only writes this down; the [example harness](simulation.md#running-a-connection-plan) shows it.

### Lists of names

On the page of an endpoint, **Read a list…** takes a CSV file with the names that its software really has:

```
name,type,access
adc.ias,float32,read
fcc.in.alt,float32,read/write
```

The first row has the headings, in any order and case, separated by commas, semicolons or tabs. `name` is needed; `type` and `access` may be missing or empty. Access is `read`, `write` or both, also written `r`, `w`, `rw`, `ro`, `read-only` or `read/write`; another word is reported and counts as not stated. A name that is there twice is reported, and the first one counts. A name with a control character, or from a file that is not in UTF-8, is reported and left out. A file may have up to 20 MB. ELF and A2L files are not read.

A variable is looked up by its **exact text** first, and then **without its array indices**: `bus[3].ias` is found as `bus[3].ias`, or as `bus.ias`. Of several indices some may be left out: `a[1].b[2]` is also found as `a[1].b`. Capital and small letters differ.

Nothing is said where the list cannot tell: it has the structure `adc` and none of its members, and the variable is `adc.ias`; or it has the members or elements of `adc`, and the variable is `adc` itself. Where the list has other members of `adc`, `adc.ias` has to be among them.

| Code | When (all are warnings) |
|---|---|
| `name-not-listed` | The name is not in the list. The page offers the closest names. For a recorder, one of its earlier names in the list is enough |
| `name-read-only` | The software receives the value, so the bench writes there, and the list says `read` |
| `name-type-differs` | The type of the variable is not that of the list. `float` and `float32`, `boolean` and `bool`, `uint16_t` and `uint16` are the same, and of an array the type of its elements counts. Nothing is said where either states none, or one that is not a basic type, such as `AirSpeed_T` |

`symbolLists` in the plan is there where at least one of its endpoints has a list, with an entry for each endpoint that the configuration runs or records with: `target` and `checked`, and for a checked one the `list` (`file`, `read`, `names`) and `wrong` (`code`, `record`, `lru`, `name`). The sentences are in `diagnostics`, which also have `name`. What a list says never changes `ready`. `symbols` is `"not checked"` in every plan, as before there were lists, so that a reader of format 2 or 3 goes on. Read `symbolLists` in its place.

### Diagnostics

`lru`, `signal`, `subscription`, `frame`, `port` and `target` say what a diagnostic is about, as far as it is about one. These are about paths:

| `code` | `level` | Means |
|---|---|---|
| `unbound` | `error`, or `warning` where the description does not require the value | A path that is needed has no name. That another path of the signal has one does not count |
| `path-not-assigned` | The same | A path that is needed has no name, and there is one that nobody has assigned to a path. It is said at each such path, and `record` is that one binding: one name to assign, not two that are missing. `warning` without a `frame`: no path waits for the name |
| `written-twice` | `error` | Two paths write one variable, also two paths of one signal |
| `set-aside` | `warning` | The path of a name is not in this design. `reason` says why: `lru-gone`, `signal-gone`, `subscription-gone`, `not-sent`, `not-received`, `not-handled` (a variable from before, which does not say which of the two it was), `frame-gone`, `not-carried` (the frame has the signal no longer), `port-gone` or `not-chosen` (in Routing) |
| `field-twice` | `warning` | The layout has the signal in two places, and the first is meant |
| `signal-without-unit` | `error` for a number, `warning` for a yes/no or an enumeration | The name states a unit, and the signal has none. A number cannot be converted. A yes/no or an enumeration passes as it is |

The file for simulation has codes of its own in `notModelled`, and they are not these. `variable-path` there is a flight software variable without a path in the design, whoever runs what: here that is `path-not-assigned` or `set-aside`. `path-variable` there is a path without a variable beside one that has its own: here that is `unbound`, and only where the configuration needs the path.

A name of flight software or of the simulation that is set aside or not assigned is listed only where its LRU runs as that endpoint. Signal bindings are listed whatever the configuration.

For a recorder that is on, `set-aside` and `path-not-assigned` are errors, unless the binding is optional: nothing else would say that a value is no longer recorded. `observersReady` is then `false`, and `ready` stays as it is.

Only errors make a plan not ready. Warnings do not, and do not change the exit code of the command line, which prints both.

### What is not in the plan

`notInPlan.discretes` names by their IDs the discretes that the plan has no entry for. Not in the plan are the lists of names themselves, how the software of a receiver chooses between the variables of two paths, and what the file for simulation lists as not modelled.

The file for simulation describes the encodings of CAN, CAN FD and ARINC 429 frames only, and of those only where the layout is complete. Its `encoding` is `null` for any other frame, so an adapter does not know which bits to fill. For each such frame that software sends or receives, the warning `frame-not-encoded` says why. Take its layout from the Messages screen of the workbench. These warnings do not change `ready`.

## The same bytes

The same design, software endpoints, signal bindings, configuration and version of the workbench give the same bytes. There is no date in the file.

`formatVersion` goes up when a field is removed, renamed or changes its meaning. A new field does not change it, so ignore what you do not know. A reader has to refuse a number that it does not know.

| `formatVersion` | |
|---|---|
| 1 | Up to 0.0.28. A variable for each LRU, signal and subscription |
| 2 | From 0.0.29. A variable for each path: `frame` and `port` in `variables`, `observations` and `diagnostics`, and a delivery has one `port` in place of `ports`. A reader of 1 would find two variables where it expects one |
| 3 | A plan with a variable or an observation in `discretes`, so that a reader of 2 refuses it instead of leaving that discrete out without a word. Any other plan is still 2 |
