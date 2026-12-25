# The connection plan

The connection plan says, for one configuration, which software variable fills which field of which frame, which variables are written from which frame, how each value is converted, and where real hardware takes part. An adapter for a simulation, a software-in-the-loop or a hardware-in-the-loop bench is configured from it and from the [file for simulation](simulation.md).

**It does not repeat the ICD.** Encodings, rates and what a receiver does with stale or lost data are in the file for simulation, under the same IDs. [The example harness](simulation.md#running-a-connection-plan) runs a plan with that file.

**Nothing confirms the variables.** Symbols are not checked, and the plan says so in `symbols`. The workbench is not a qualified tool.

## How to make it

[The command line tool](cli.md):

```sh
icd-workbench connections path/to/icd --configuration "HIL bench 01" --out bench/connections.json
```

`--baseline <label>` takes the design of a baseline. Targets, signal bindings and configurations are not part of a baseline, so those of today are used. A value that the baseline has and that is gone since is still connected. The plan is not part of a release package.

To have both files from the same source, make the file for simulation with the same version of the workbench and the same `--baseline`. `simulationFile.sha256` is that of `icd-simulation.json`, the file for the whole system, so a reader can tell.

A plan is written also when something is wrong. Then `ready` is `false` and `diagnostics` says why. Do not run a plan that is not ready.

## What is in the file

| Part | Holds |
|---|---|
| `format`, `formatVersion` | `icd-workbench-connections` and 1 |
| `generator` | The version of the workbench that made it |
| `source` | As in the file for simulation: the baseline with its ID, revision and checksum, or the working copy with the checksum of its content |
| `simulationFile`, `integration` | The SHA-256 of the file for simulation, and of the targets, signal bindings and configurations |
| `configuration` | Its ID and name |
| `ready` | No connection has an error |
| `observersReady` | The same for what observers record. It never changes `ready` |
| `lrus` | Each LRU with what it runs as: `software` with its `target`, `hardware` or `off` |
| `targets` | The targets that the plan refers to, with `names`: paths are unique in each `lru`, or in the whole `target` |
| `variables` | What the adapter reads from the software (`access` is `read`) and writes into it (`write`) |
| `frames` | A frame, or analog channel, that software sends: once, however many receive it, with the variable that fills each field |
| `deliveries` | One subscription by one path, with its `publisher` and the variables to write from the decoded fields |
| `external` | A port at which real hardware sends or receives. The bench has to connect it |
| `observations` | What the recorders that the configuration has on take, see [Observations](#observations) |
| `diagnostics` | What is wrong or unsure, each with `code`, `level` (`error`, `warning`, `note`, `not-checked`), the `record` it is about and a `message` for a person |
| `notInPlan` | The discretes of the design, which the plan does not hold |

Records refer to each other by their permanent IDs. [connections.schema.json](connections.schema.json) is the JSON schema. All lists are sorted.

### Variables

The `id` of a variable is the ID of its signal binding. A variable of flight software or of the simulation is part of the design and has none: its `id` is made of target, LRU, signal and subscription. `subscription` is there for a value that is received.

A variable that is read has `toIcd`: ICD value = variable × `scale` + `offset`. One that is written has `fromIcd`: variable = ICD value × `scale` + `offset`. `basis` says where the numbers are from: the `units`, a person (`stated`), the ICD unit `assumed`, or `none` needed. Without `toIcd` or `fromIcd` the conversion could not be worked out, and `diagnostics` says why.

### Frames and deliveries

A field without `variable` has nothing that fills it. `writes` is empty at real hardware: `external` is true, and no variable is written. `physical` is true when the publisher is real hardware too, so the route is the wiring of the aircraft alone. A receiver with two deliveries of one subscription gets the value by two paths, and the ICD does not say which it takes.

`publisher` is the LRU the value comes from. A publisher that is `off` in the configuration does not count: where Routing names several and all but one are off, the route is settled for this configuration, and `frames`, `deliveries` and `external` are those of that one. With several on, the plan has the error `publisher-not-settled` and the delivery names none.

### Analog channels

A value carried by an analog channel is in `frames` and `deliveries` like any other, with `"channel": true` and the ID of the channel in `frame`. The file for simulation has no channels, so the plan has what an adapter needs in place of an encoding:

| Field | Holds |
|---|---|
| `quantity` | `voltage`, so the wire is in V, or `current`, so it is in mA |
| `scaling` | `engLow`, `engHigh`, `elecLow`, `elecHigh`: two points of a straight line. `engLow` in the unit of the signal is `elecLow` on the wire |

On the wire a value is `elecLow + (value − engLow) × (elecHigh − elecLow) / (engHigh − engLow)`. These are the two points of the channel under Analog I/O, from which the generated code takes its conversions too. The plan says nothing of the converters: their bits, ranges and thresholds are in the design. A channel without two such points has no `scaling`, and the warning `analog-not-encoded` says so.

### Observations

A recorder only reads. It adds nothing to `variables`, `frames` or `deliveries`, and its diagnostics have `"observer": true` and leave `ready` alone. Each entry of `observations` is one value of one recorder: `id` is its signal binding, `path` what the recorder calls it, `sample` is `"update"` or `{ "rateHz": n }`, and `fromIcd` takes the ICD value to what is recorded: recorded = ICD value × `scale` + `offset`.

| `point` | Taken from |
|---|---|
| `variable` | `reads`: the variable that the software which runs the LRU has for the value, with its `toIcd`. The LRU has to run as software |
| `wire` | `transmission`, `frame` and `bus`, or the analog channel with `"channel": true`. The ICD does not show that a recorder is wired there |

An observer takes the latest value at its own rate, or at each update, with the time and validity of that value. A repeated sample has the time of the first. A source that is stale gives a stale record, never an old value marked fresh. The workbench only writes this down; the [example harness](simulation.md#running-a-connection-plan) shows it.

### What is not in the plan

Discretes are not in the plan. `notInPlan.discretes` names those of the design by their IDs. Nor are symbols, how a receiver chooses between paths, and what the file for simulation lists as not modelled.

The file for simulation describes the encodings of CAN, CAN FD and ARINC 429 frames only, and of those only where the layout is complete. Its `encoding` is `null` for any other frame, so an adapter does not know which bits to fill. For each such frame that software sends or receives, the warning `frame-not-encoded` says why. Take its layout from the Messages screen of the workbench. These warnings do not change `ready`.

## The same bytes

The same design, targets, signal bindings, configuration and version of the workbench give the same bytes. There is no date in the file.

`formatVersion` goes up when a field is removed, renamed or changes its meaning. A new field does not change it, so ignore what you do not know.
