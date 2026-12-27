# Files for simulation, SIL and HIL

ICD Workbench can write down the interfaces of a project in one JSON file, from which a simulation, a software-in-the-loop or a hardware-in-the-loop bench can be configured. Nobody then has to enter messages, rates and bit positions a second time.

The file depends on no simulator. It says what the ICD says, and where the ICD says nothing, it says that.

**It is not a model of the aircraft or of a bus.** The times in it come from the [analyses](analysis.md) of the workbench, which is not a qualified tool.

Which software runs which LRU, and what it calls each value, is not in this file. The [connection plan](connections.md) has that, and refers to this file for everything else.

## How to make it

- **Code**, under **Simulation, SIL and HIL**: choose the working copy or a baseline, and the whole system or one LRU. Then **Save simulation file**.
- **Prepare a baseline release**, last step: tick **Files for simulation, SIL and HIL**. The folder `simulation` of the package then has `icd-simulation.json` for the whole system and `icd-simulation-lru-<name>.json` for each LRU. The manifest has their checksums and the option, so `release verify` makes them again and compares.
- [The command line tool](cli.md): `icd-workbench simulation path/to/icd --lru ADC-L --out bench`.

A file is made also when the ICD has gaps. They are listed in it.

## What is in the file

| Part | Holds |
|---|---|
| `format`, `formatVersion` | `icd-workbench-simulation` and 1 |
| `generator` | The version of the workbench that made it |
| `source` | The baseline with its ID, revision and checksum, or the working copy with the checksum of its content |
| `scope` | The whole system, or the ID of one LRU |
| `lrus` | Each installed LRU with its ports, description, redundancy group and channel, and how it samples |
| `buses` | Protocol, bit rate and settings |
| `signals` | Type, unit, range, values, specified delay, end-to-end limit, and what a receiver does with stale and lost data |
| `messages` | A message as **one LRU publishes it**, with its signals and the software variables of the publisher |
| `transmissions` | A message on one bus: the ports it is sent by, and each frame with its ID, rate, jitter, size, time on the bus and encoding |
| `subscriptions` | One LRU that reads one message from one source, by which transmissions and ports it arrives, and into which software variables |
| `notModelled` | What the file does not hold |

Records refer to each other by their permanent IDs. Names are there for people. [simulation.schema.json](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/simulation.schema.json) is the JSON schema.

A software variable has a `unit` where it is in another unit than its signal, such as `m/s` for a signal in `kt`. Without one it is in the unit of the signal. This file does not say how to convert it: the [connection plan](connections.md) has the numbers, in `toIcd` and `fromIcd`.

### Paths with variables of their own

A signal can reach an LRU in two frames or at two ports, and an LRU can send it in two frames. Where one software variable serves all of them, it is in `variables`. Where the paths have variables of their own, the signal is not in `variables`, and `variablesByPath` of the same message or subscription has them:

```json
"variablesByPath": [
  { "signal": "ICD-SIG-0611", "variable": "adc_in.cas_can", "type": "float32", "frame": "ICD-PHY-0301-F1", "port": "P1" },
  { "signal": "ICD-SIG-0611", "variable": "adc_in.cas_429", "type": "float32", "frame": "ICD-PHY-0302-F1", "port": "P2" }
]
```

`frame` is the ID of the frame, and `port` that of the receiver's port, which a variable that is sent does not have. With `"channel": true`, `frame` is an analog channel. A program that does not know `variablesByPath` finds no variable for the signal, and not a wrong one.

A variable that is marked as not assigned to a path, or whose path is gone, is in neither list: `notModelled` names it under `variable-path`, and under `path-variable` each path that has no variable beside one that has its own. A variable from version 0.0.28 or earlier that says no path is in `variables`, also where the signal comes by several paths; the file does not say which one it is for.

`formatVersion` goes up when a field is removed, renamed or changes its meaning. A new field does not change it, so ignore what you do not know.

The same content and options give the same bytes with the same version of the workbench. There is no date in the file.

### Identical LRUs

Three air data computers that send the same message definition are three entries in `lrus`, three in `messages` and three in `transmissions`. A flight control computer that reads two of them has two `subscriptions`, each with its `source` and its own software variables. Whether data is stale goes by subscription, so one source can be lost while the other is not.

`redundancy` holds the group and the channel, for people. Nothing follows from it. Which source an LRU uses is not in the ICD.

### Stale and lost

| Field | Read from | Is |
|---|---|---|
| `stale.afterMs` | **Stale after** | A time, when the text is one with its unit: `100 ms`, `0.5 s` |
| `loss.use` | **Value on loss** | `hold` for "the last valid value", `invalid` for "mark invalid", or a `value`: a number, with no unit or that of the signal, `true` or `false`, or the name of a value of the enumeration |

`text` always holds what was entered. Other words are not guessed at: the field is `null`, and `notModelled` names the signal. To have it read, enter one of the forms above.

### Times, and what they rest on

| Field | `basis` | Means |
|---|---|---|
| `specifiedDelay` | `stated` | Entered for the signal. The ICD does not record whether it was measured |
| `busTime` | `bounded` | `worstMs` is a proven bound under the assumptions in [analysis.md](analysis.md), such as a bus without errors |
| | `estimated` | A real case can take longer |
| `sampling.method` | `stated` | Chosen for the LRU |
| | `assumed` | Nobody has chosen one, so the workbench counts with zero-order hold |

`busTime.transmissionMs` is the frame alone. `worstMs` is the longest from being queued to being received. `sampling.rateHz` is how often the LRU reads.

The workbench knows whether a figure was measured, assumed or from a datasheet only for analog links, and those are not in this file.

### Encodings

`encoding` says where each bit of each value is and what it means. It is the description that the [wire codecs](wire-codecs.md) are made from, explained there under "One description of a frame". There is one for CAN, CAN FD and ARINC 429. If anything about a frame is open, it has none, and `notModelled` gives the reasons.

### What is not modelled

`null` in the file always means: needed, and not known. It is never a usual value or zero. Each one is named in `notModelled`, which lists, by `code`, what is missing and for which records:

| `why` | Means |
|---|---|
| `not-stated` | The ICD could say it, and does not. Fill it in and export again |
| `words-only` | It is there in words that are not read as a rule |
| `not-in-file` | The ICD has it, and this file has no place for it: analog channels, discrete links, encodings on other buses, and in a file for one LRU the other frames on its buses |
| `outside-icd` | No ICD says it. These entries are in every file: how an LRU chooses between its sources, what values it sends and how it fills counters and checksums, when in its period it sends and reads, how a bus behaves with errors, and what a failed LRU sends |

Read this list before you use the file. A software variable that nobody has entered is not in the list, unless another path of the signal has one of its own.

## A file for one LRU

It holds the LRU, everything it sends and reads, its buses, and the LRUs at the other end, marked `peer`, with only the ports that matter. For a bench with one real LRU, the peers are what has to be simulated.

Other messages on the same buses are left out. `notModelled` says how many frames there are, and `busTime` does count them.

## The example harness

[`examples/simulation/`](https://github.com/thubbard88/IcdDatabaseTool/tree/main/examples/simulation) in the repository has a small harness in plain Node, which needs nothing else. It is not part of the extension. It sends every frame at its rate, takes it to its receivers, and reads it at their rates, in simulated time:

```sh
node examples/simulation/run.mjs simulation.json --until 2000
node examples/simulation/run.mjs simulation.json --cut ADC-C/CAN1@500
node examples/simulation/run.mjs simulation.json --drop ADC-L@200-400 --freeze ADC-R@600 --jitter 3
```

| Option | Hook in `harness.mjs` | What happens |
|---|---|---|
| `--cut <LRU>/<port>` or `--cut <bus>` | `cuts` | The wire is open: at a sender nobody receives it, at a receiver only that one loses it |
| `--drop <LRU>` | `drop` | Frames of this LRU are lost |
| `--freeze <LRU>` | `freeze` | Frames go on arriving with old values. This is never `stale`, and `ageMs` shows it |
| `--jitter <ms>` | `jitterMs` | Every second frame is sent later |
| | `values` | The values that each LRU sends |
| | `onFrame` | Called with the bytes of each frame. Connect the driver of a real bus here |

`@500-800` limits a fault to a time in ms. None of this changes the ICD or the file.

Each read has a `state`: `ok`, `stale`, `invalid`, `none` while nothing has arrived, or `unjudged` when the ICD does not say after what time the signal is stale.

**What it is not.** Frames do not wait for each other, there are no errors on the bus, and clocks are exact. Where the file has `null`, the harness has to choose something, and prints what it assumed. Its figures are no bounds and no evidence: use it to see how the file is read, and to test the wiring of a bench of your own.

### Running a connection plan

With a [connection plan](connections.md), the harness runs what one configuration connects, to show that the two files are enough. It reads the variables of the senders from a table of values, converts them with the numbers of the plan, encodes them with the encodings of this file, delivers, decodes, converts back and writes the receivers' variables:

```sh
node examples/simulation/run.mjs icd-simulation.json --plan icd-connections-SIL.json --values values.csv --out writes.csv
```

```csv
time_ms,lru,variable,value,unit
0,ADC-L,air.cas,100,m/s
500,ADC-L,air.cas,invalid,
```

`variable` is the path or the ID of a variable that the plan reads, and `lru` the name or ID of its LRU. A value is a number, `true`, `false` or `invalid`, and holds until the next one of that variable. `time_ms` and `unit` may be left out. A unit that is given has to be that of the plan.

It refuses a plan that is not ready, and one that was made for another file: the plan names the checksum of the file for simulation of the whole system. A value that is out of range, in another unit, or missing is reported, and its frame is not sent, so the receivers see it become stale. The program then ends with 1. What a receiver gets for a stale or invalid sample is what this file says. An LRU with no sampling rate reads 100 times a second.

**What observers record** is taken too, each observation at its rate or at each update: from the wire the frames that were not lost, inside a sender its variable, inside a receiver what is written into its variable. A sample has the time and state of the value it took, and a value older than the signal may be is `stale`.

**What it leaves out**, and lists: analog channels, frames without an encoding, whatever real hardware sends or receives, fields that no variable fills, and discretes that are not complete. A complete discrete carries its value unchanged from variable to variable, and no wire is simulated. It does not check the software endpoints and bindings behind the plan, the variables' types, or whether the software has the variables.
