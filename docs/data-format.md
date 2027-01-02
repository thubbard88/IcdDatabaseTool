# The data folder

A project is a folder of JSON files, in UTF-8. What several people add at the same time has a file for each record: devices, messages, their definitions and who receives them. The rest is in a file for each kind. Four more folders hold what was removed, committed and released. This page is the reference for scripts and other tools that read or write them. A folder with none of these files opens as an empty project, and one with only some of them is reported and left alone.

A project can also be kept in a [PostgreSQL database](database.md). The records there have the same fields.

| File | Holds |
|---|---|
| [`project.json`](#projectjson) | an object: format version, labels, review decisions, and definitions that apply to the whole project |
| [`release-policy.json`](#release-policyjson) | an object: what blocks a release. No part of the design. Absent in a project without one |
| [`signals.json`](#signalsjson) | a list of signals |
| [`subsystems.json`](#subsystemsjson) | a list of the folders that messages are sorted into |
| [`definitions/`](#definitions) | one file for each revision of a message definition: what a message is, its signals, frames and layouts |
| [`messages/`](#messages) | one file for each message as one LRU publishes it, with the buses it is sent on |
| [`subscriptions/`](#subscriptions) | one file for each LRU that receives a message |
| [`sourceNeeds/`](#sourceneeds) | one file for each LRU that needs a number of independent sources of a signal. Absent in a project without one |
| [`devices/`](#devices) | one file for each device (LRU), with its ports |
| [`interfaces/`](#interfaces) | one file for each revision of an interface: what every LRU of one kind sends and receives |
| [`blocks/`](#blocks) | one file for each block of software, with its ports and lines, and its chart or logic. Absent in a project without one |
| [`block-types/`](#block-types) | one file for each type of the blocks that is not a basic one. Absent in a project without one |
| [`block-places.json`](#block-placesjson) | an object: where the blocks are drawn. No part of the design. Absent when there is nothing |
| [`unplaced.json`](#unplacedjson) | an object: what belongs to no message. Absent when there is nothing |
| [`buses.json`](#busesjson) | a list of buses and links |
| [`software/`](#software) | one file for each device: the flight software variable and requirement for each signal in it |
| [`discretes.json`](#discretesjson) | a list of discrete links |
| [`connectors.json`](#connectorsjson) | an object: the connectors with their pins, and the connector types the project adds |
| [`people.json`](#peoplejson) | an object: who last changed each record of a list, and when. May be absent |
| [`removed/`](#removed) | what was removed, so that its ID is not given out again. A file for what one save removed. Absent when there is nothing |
| [`history/`](#history) | one file for each commit |
| [`baselines/`](#baselines) | one file for each release |
| [`committed/`](#committed) | the design as last committed, in files like the ones above |
| [`integration/`](#integration) | software endpoints, signal bindings, configurations and lists of names. No part of the design. Absent until one is entered |

Older folders have other files, see [Version 5](#version-5), [Version 4](#version-4) and [Version 3](#version-3).

In terms of the layers on the Philosophy page: the **Logical Layer**, what must be true, is in `signals.json`, in the signals of `definitions/`, and in `messages/` and `subscriptions/`. The **Physical Layer**, what is true, is in `devices/`, `buses.json`, `discretes.json` and `connectors.json`, in the realizations of `messages/` and in the frames of `definitions/`. What the software team thinks is needed, its **Requirements**, is known here only by the IDs in `software/`, next to the variable of each signal. **Code** is generated and not stored.

To get a folder to look at, run `npm run sample-data -- <folder>` in this repository, or press **Load the example project** in an empty project and save. The examples below come from it.

## Reading the tables

- Always write a **required** field. The workbench refuses a folder in which one is missing. The only exceptions are `id` and `code.bytes` of a frame, which older folders may lack. Leave out an optional field that has no value. `null` is not accepted.
- Keep numbers in the range their description gives. A folder with one outside it, such as a negative `jitterMs`, still opens so that it can be corrected. Checks reports it as an error, and no delay that rests on it is worked out.
- "text" may be empty unless the table says otherwise. IDs and other keys must not be empty.
- A number is an ordinary JSON number, never text. Rates are in Hz, delays in ms and bit rates in bit/s.
- Lists keep their order, and the screens show it. Records with a file each have a number for it, see [One file for each record](#one-file-for-each-record).
- A field of the wrong type stops the folder from opening. So does a file in which Git left a merge unfinished. The message names the file, the record and the field, and nothing is overwritten.
- A reference to a record that does not exist does not stop the folder from opening. It is listed on the Checks screen as an error, as are two records with the same ID.

## IDs

| Record | ID | Others refer to it by |
|---|---|---|
| Signal | `ICD-SIG-0611` | `id` |
| Message | `ICD-MSG-0142` | `id` |
| Message definition | `ICD-DEF-0142` | the ID of a revision, `ICD-DEF-0142-R1` |
| Interface | `ICD-IFC-0001` | the ID of a revision, `ICD-IFC-0001-R1` |
| Subscription | `ICD-SUB-0142-0004` | `id`. Made of the message and the device |
| Source need | `ICD-SRC-0611-0004` | nothing. Made of the signal and the device |
| Bus | `ICD-BUS-0001` | `id`, never its name `CAN-A` |
| Realization | `ICD-PHY-0301` | `id` |
| Frame | `ICD-PHY-0301-F1` | `id` |
| Analog channel | `ICD-PHY-0308-A1` | `id` |
| Device type | `ICD-LRU-0001` | `id` |
| Device | `ICD-DEV-0004` | `id`, never its name `FCC-A` |
| Subsystem | any text, such as `air` | `id` |
| Block | `ICD-BLK-100001` | `id` |
| Port, element, state, transition of a block | the ID of the block with `-P100001`, `-E100001`, `-S100001`, `-T100001` | `id` |
| Parameter and ICD link of a port | the ID of the port with `-A100001`, `-B100001` | nothing |
| Action of a state | the ID of the state with `-A100001` | nothing |
| Type of blocks | `ICD-BTY-100001` | `id` |
| Member and value of a type | the ID of the type with `-M100001`, `-V100001` | `id` of a value |

An ID is never given out twice, also after its record is gone, because a requirements database or released code may still name it. A new record gets **a random number of six digits**, from 100000 to 999999: `ICD-DEV-482137`. Two people who each add a device in a copy of their own then get different IDs, and nobody has to ask what is free. IDs with four digits are from before that and stay as they are. A frame or a channel goes on counting within its realization: `-F1`, `-F2`. In blocks and their types each part has six random digits as well.

When a script adds a record, draw such a number, and draw again if it is found **anywhere in the folder**, folders within it included: `history/`, `baselines/`, `committed/` and `removed/` hold IDs that are no longer in use. The number says nothing about when a record was made. The order of the list does, or the `place` of a record with a file of its own: put a new record at the end.

### References to devices and buses

The names of devices and buses can change, so nothing refers to them by name. Every field that holds "the ID of a device" or "the ID of a bus" below holds `ICD-DEV-0004` or `ICD-BUS-0001`. The screens, reports and generated code show the name that belongs to the ID.

A few texts for people mention a device or a bus: where a pin goes to, the interface of a pin, the start of the title of a realization, a setting of a bus, and the text of an accepted warning. There the ID is stored in braces, `{ICD-BUS-0001} stub, high`, and the screens show `CAN-A stub, high`. The braces are read only when a device or bus has that ID.

To find a record by name, look it up in `devices/` or `buses.json` first:

```text
const read = (folder) => readdirSync(folder).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(folder, f), 'utf8')));
const fcc = read('devices').find((x) => x.device.name === 'FCC-A').device.id;   // ICD-DEV-0004
const heard = read('subscriptions').filter((x) => x.subscription.device === fcc).map((x) => x.subscription.messageId);
```

Two forms are rare, and only come from older data:

- `name:ICD-BUS-0001` is a reference to something *called* that, where nothing has the name. It is reported on the Checks screen.
- `id:my bus` is a reference to a bus whose ID does not look like `ICD-BUS-0001`.

Any other text in such a field is a name that nothing had when the folder was brought to this form. It is kept as it was, and reported on the Checks screen. To mend it, write an ID.

## Changing the files from a script

1. Read the file, change the records you mean to change, and keep everything else, also fields this page does not list.
2. Write it back with two spaces of indentation and a newline at the end, so that Git shows only what changed.
3. Write to a temporary file in the same folder and rename it over the original, so that the workbench never sees half a file.

This script adds a signal:

```js
// add-signal.mjs
// Run it with: node add-signal.mjs <data folder>
import { randomInt } from 'node:crypto';
import { readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const folder = process.argv[2];
const file = join(folder, 'signals.json');
const signals = JSON.parse(readFileSync(file, 'utf8'));

// A number that no signal has or had, also not one that is gone.
const texts = (at) => readdirSync(at, { withFileTypes: true }).filter((e) => !e.name.startsWith('.'))
  .flatMap((e) => (e.isDirectory() ? texts(join(at, e.name)) : e.name.endsWith('.json') ? [readFileSync(join(at, e.name), 'utf8')] : []));
const everything = texts(folder).join();
let id;
do id = 'ICD-SIG-' + randomInt(100000, 1000000); while (everything.includes(id));

signals.push({
  id,
  name: '[Total Air Temp]',
  type: 'float',
  unit: '°C',
  range: '−100 to 100',
  min: -100,
  max: 100,
  resolution: '0.25',
  rateHz: 5,
  latencyMs: 200,
  endToEndMs: 400,
});

writeFileSync(file + '.tmp', JSON.stringify(signals, null, 2) + '\n');
renameSync(file + '.tmp', file);
```

A record with a file of its own is easier: write a new file, and no other changes. For a new receiver of a message that is all there is to do.

An open workbench loads the result by itself. If it has unsaved edits, changes to other values are combined with them, and the user chooses where both changed the same value. The new signal then shows on the Changes screen as not committed, last saved by "Not recorded": a script leaves no name.

A script that writes more than one file should hold the lock while it does: create `.icd-lock` in the folder, failing if it exists (`flag: 'wx'` in Node), and delete it afterwards. The workbench waits for it before it says that another program is saving: up to two seconds when it opens the project, and up to ten when it saves. A file that is changed without the lock in the middle of a save is not written over. The save then starts again on top of it. Only a change in the very moment between the last look at a file and its new text is not seen, so hold the lock. A lock older than 30 seconds counts as left behind and is removed. The workbench writes in its own lock which program holds it, so that one left by an editor that was stopped does not hold anybody up on the same computer.

Do not change anything in `history/`, `baselines/` or `committed/`, or a file in `definitions/` or `interfaces/` that starts with `sum`: that revision is released. The workbench works out what is not committed by comparing the other files with `committed/`. It reports a commit or a release whose file has changed, and refuses to export from a baseline that no longer matches its checksum.

## Other files in the folder

| File | What it is |
|---|---|
| `.icd-lock` | There while something is being saved |
| `.icd-journal.json` | The old and new text of the files being saved, and the format version of the new text, or 5 when [integration data](#interrupted-saves-of-integration-data) is among them. If a save is interrupted, it is finished from this the next time the folder is opened |
| `.icd-tmp-<uuid>` | A file on its way to being renamed into place. One that a killed program left is removed by the next save, once it is ten minutes old |
| `.icd-lock-<24 characters>` | There for a moment while a lock that was left behind is taken away, so that only one program does it. Versions up to 0.0.30 give the lock itself such a name, with a longer ending |
| `.icd-journal-unused-<time>.txt` | What an interrupted save held, when it could not be finished because the files had changed since. The workbench names it in a warning. Delete it when nothing in it is needed |

All but the last are gone when a save ends. None of them belong in Git. A `.gitignore` for the data repository:

```gitignore
.icd-*
```

## `integration/`

Integration data: the names that other software has for signals. It is saved with Save and can be undone, but it is no part of the design: not in its checksum, not on the Changes screen, not in a commit, an approval or a baseline. Who last changed a record stands with the record, in `changed`, as `{ by, at }`; `people.json` says nothing about these records. In a [PostgreSQL database](database.md) each record is a row of `integration_records`, its fields as below, with `target` in a binding; who last changed it is in `last_changed`. A newer format is treated there as in a folder. The design is [signal-bindings.md](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/signal-bindings.md), sections 5 and 6.

The folder is made with the first record. When the last one is removed, `integration.json` stays. A file with a Git merge that is not finished is refused by name, as is a record whose ID another file holds as well. When the format is higher than this version knows, the design opens, and these files are neither read nor changed.

## `integration/integration.json`

`{ "format": 1 }`, `{ "format": 2 }` or `{ "format": 3 }`. The format of the folder `integration`, apart from that of the project.

It is 2 once a signal binding has `frameId`, `port`, `unassigned` or `discreteId`, and 1 until then. The save that writes the first of these raises it, also where the file is there with a 1. It never goes back. Bindings of format 1 stay as they are, and are read as before. Version 0.0.28 and earlier know 1: they open the design, show no software endpoints, and leave the files of format 2 as they are.

It is 3 once an endpoint has a [list of names](#integrationsymbols), and only then; the save that writes the first list raises it. It does not go back when the list is removed (in a database it does). In a governed project the server takes lists from [form 2 of its protection](database.md#bring-the-protection-up-to-date) on. Versions that know 2 open the design, say that the data was made by a newer version, show no software endpoints and leave the files as they are. A folder without a list is written as before, byte for byte.

## `integration/targets/`

One file for each software endpoint, `<id>.json`. The files and the fields call an endpoint a `target`.

### Target

A target is a software endpoint: a program that has its own names for signals. Two are built in and read the design: Flight software (`ICD-TGT-0001`, key `fsw`) and Simulation (`ICD-TGT-0002`, key `sim`). A file for one of them holds only what was changed of `name`, `key` and `place`; every other file holds `key`, `name`, `kind`, `names` and `place`.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text | yes | `ICD-TGT-` and six digits |
| `key` | text | no | Letters, digits and `_`. Prefix for quick entry and CSV |
| `name` | text | no | Column heading |
| `kind` | `software` or `observer` | no | Set once |
| `names` | `lru` or `target` | no | `lru`: each LRU is a program of its own, so two may use one name. `target`: one program holds all LRUs |
| `place` | number | no | Order of columns |
| `description` | text | no | For people |
| `adapter` | text | no | For people |
| `retired` | true or false | no | Kept and hidden |

## `integration/bindings/`

`<target>/<LRU>.json`: the signal bindings of one LRU in one endpoint, sorted by `id`, one on each line.

```json
{ "signalBindings": [
{ "id": "ICD-BND-204518", "device": "ICD-DEV-0002", "signalId": "ICD-SIG-0611", "path": "ADAHRS_L_CAS", "type": "float32", "unit": "m/s" }
] }
```

Two people who enter bindings for different LRUs or endpoints change different files. In one file the lines are sorted by random ID, so two added lines are seldom neighbours. Where they are, or where both make the file of one LRU, Git stops: keep both lines, and put a comma between them.

### Signal binding

What one endpoint calls one value at one LRU.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text | yes | `ICD-BND-` and six digits. Stays when the binding moves to another value |
| `target` | ID | yes | The folder the file is in. It is not written in the line |
| `device` | ID | yes | The LRU |
| `signalId` | ID | yes | Left out only where there is a `discreteId` |
| `subscriptionId` | ID | no | Which source, for a received value. Absent for a sent one |
| `frameId` | text | no | ID of the frame, such as `ICD-PHY-0301-F1`, or of the analog channel, such as `ICD-PHY-0308-A1`, on which the value goes over the wire. Absent where the name was entered before there were paths: it is then for the LRU, signal and source |
| `port` | text | no | ID of the [port](#port) at which the LRU receives that frame, such as `P1`. Needed for a received value with a `frameId`, and absent for a sent one |
| `unassigned` | `true` | no | In place of `frameId`: the name belongs to no path until a person gives it one |
| `discreteId` | ID | no | A [discrete](#discretesjson), in place of `signalId`, `subscriptionId` and the path, and without `type`, `unit`, `conversion` or `requirement`. The names of flight software and the simulation are in a [software mapping](#software-mapping) |
| `field` | `value` | no | |
| `path` | text, not empty | yes | The name: what the endpoint calls the value, to the letter. The field, and the CSV column of the same name, are called `path`. That is not the physical path, which is `frameId` and `port` |
| `type` | text | no | Such as `float32` |
| `unit` | text | no | |
| `conversion` | object | no | ICD value = variable × `scale` + `offset` |
| `conversion.scale` | number | yes | |
| `conversion.offset` | number | yes | |
| `requirement` | text | no | |
| `note` | text | no | |
| `optional` | true or false | no | Its absence is a warning, not an error |
| `point` | `variable` or `wire` | no | Of an observer, and needed there |
| `via` | realization ID | no | The transmission it reads from, where there are several and it has no `frameId` |
| `sample` | `"update"` or `{ "rateHz": n }` | no | Of an observer, and needed there |
| `alternates` | list of text | no | Earlier names, in order |

## `integration/configurations/`

One file for each configuration, `<id>.json`.

### Configuration

For each LRU whether it runs as one software endpoint, is real hardware or is off.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text | yes | `ICD-CFG-` and six digits |
| `name` | text | yes | |
| `default` | text | yes | An endpoint's ID, `hardware` or `off`: what an LRU does that `lrus` does not name |
| `lrus` | object | yes | The same, by LRU ID |
| `observers` | list of IDs | no | The recorder endpoints that record |

## `integration/symbols/`

### Symbol list

`integration/symbols/ICD-TGT-731905.json`: the names that the software of one endpoint really has, as read from a CSV file ([what is checked](connections.md#lists-of-names)). One file for each endpoint that has a list, also for Flight software and Simulation, one name on each line.

```json
{ "symbols": [
{ "name": "adc.ias", "type": "float32", "access": "read" },
{ "name": "fcc.in.alt" }
], "id": "ICD-TGT-731905", "file": "build_42.csv", "read": "2026-12-26T09:30:00.000Z", "changed": { "by": "Ann", "at": "2026-12-26T09:31:00Z" } }
```

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text | yes | The ID of the endpoint, as the file name says |
| `file` | text | yes | The name of the file that was read, without a folder |
| `read` | text | yes | When it was read, in UTC |
| `symbols` | list of [listed symbols](#listed-symbol) | yes | The names, in the order of the file |

### Listed symbol

| Field | Type | Required | Meaning |
|---|---|---|---|
| `name` | text | yes | What the software has |
| `type` | text | no | As the file wrote it |
| `access` | text | no | `read`, `write` or `both`. Left out where the file does not say |

It is no part of the design: no revision, checksum, approval or baseline changes with it. Deleting an endpoint removes its list.

A list is one value. Where two people read one for the same endpoint, the workbench asks which of the two to keep. In Git both change the last line of the file, so a merge stops there: take the whole file of one side, or read the CSV file again, as the lines above may be from both. A list of an endpoint that is not in the project is not used, and opening the folder says so.

### Interrupted saves of integration data

A save that touches `integration/` writes `"format": 5` into `.icd-journal.json`, also in a folder of format 4, as version 0.0.27 writes it. The number is the journal's own. It says nothing about the folder, whose format is in `project.json` alone, and finishing such a save converts nothing. It is there for version 0.0.25, which shares folders with later ones: that version leaves `integration/` alone when it opens and saves a folder, but if it met an interrupted save that names such files, it would set the journal aside and leave the save half done. With the 5 it refuses the folder, saying that a newer version wrote it, and leaves the journal in place. Open the folder once with the newer version, which finishes the save; 0.0.25 then opens it again.

A save that touches `integration/symbols/` writes 6 for the same reason: versions 0.0.26 to 0.0.30 take a 5 and do not know those files. Any save into a folder of version 6 writes 6 as well, whatever files it touches. So a 6 means one thing to an older version: it does not know all of this and leaves the folder alone. This version finishes each of them.

## `project.json`

| Field | Type | Required | Meaning |
|---|---|---|---|
| `formatVersion` | number | yes | Version of the stored form. See [Format version](#format-version). A folder without it is in format 1 |
| `needs` | list of text | no | What is in the folder that earlier versions do not know, by name. Only in version 7, and there always. See [Version 7](#version-7) |
| `baselineLabel` | text | yes | Shown in the header: "Baseline 2.3 + working copy" |
| `baseline` | text | yes | Label of the latest baseline |
| `nextRelease` | text | yes | Label proposed for the next one |
| `approvals` | list of text | yes | Approvals to get before a release, each a role: "Systems approval" |
| `approvalRecords` | list of [approval records](#approval-record) | no | Approvals that were given, also for earlier content. Leave the writing to the Baselines screen |
| `missingApprovals` | `warn` or `block` | no | What a missing approval does to a release, for everyone on the project. Without it, `warn`. Set on the Baselines screen. Versions up to 0.0.17 do not know it, and do not block. With a [release policy](#release-policyjson) it is written along with the rule `approvals` there |
| `library` | a [library source](#library-source) | no | Who this project is as a supplier of library packages. Written by the workbench at the first export |
| `commitDraft` | text | yes | Change message being written on the Changes screen |
| `samplingMethods` | list of [sampling methods](#sampling-method) | no | Methods this project adds to the built-in ones: `zoh`, `foh`, `interp`, `predictive-foh`, `nearest` |
| `deviceTypes` | list of [device types](#device-type) | no | Hardware definitions: the part and ports of an LRU description. Forms call one an LRU type |
| `busTypes` | list of [bus types](#bus-type) | no | Kinds of bus this project defines itself |
| `requirementIds` | [requirement IDs](#requirement-ids) | no | How the IDs of generated requirements are made. Without it, by the order of messages, as up to version 0.0.21 |
| `blockSettings` | [block settings](#block-settings) | no | Where the code of the blocks and their requirements are. No part of the design |
| `dispositions` | list of [dispositions](#disposition) | no | Warnings somebody accepted, with the reason |
| `oldNames` | [old names](#old-names) | yes | What devices and buses were called before references held IDs. Only a folder of format 1 lacks it. Leave it as it is |
| `releases` | list of [listed releases](#listed-release) | no | The releases in [`baselines/`](#baselines), newest first. Written by the workbench. A release that is not in it is still shown, with a warning |

```json
{
  "formatVersion": 5,
  "baselineLabel": "Baseline 2.3 + working copy",
  "baseline": "2.3",
  "nextRelease": "2.4",
  "approvals": ["Systems approval"],
  "commitDraft": "",
  "oldNames": {
    "devices": { "ADC-1": "ICD-DEV-0001", "FCC-A": "ICD-DEV-0004" },
    "buses": { "CAN-A": "ICD-BUS-0001" }
  },
  "releases": [
    { "file": "2.3-8771a6c04174.json", "state": "Released" },
    { "file": "2.2-914204c25f3f.json", "state": "Superseded" }
  ]
}
```

### Listed release

What can change about a release after it was made is kept here, because its own file never changes.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `file` | text | yes | Name of the file in `baselines/`. If the file is gone, the folder is not opened until it is put back |
| `state` | `Released` or `Superseded` | yes | Only the latest is `Released` |

### Library source

| Field | Type | Required | Meaning |
|---|---|---|---|
| `namespace` | text, not empty | yes | Comes before every ID in a package this project exports: `example-avionics-482137`. Never change it: projects that imported a package recognise the next version by it |
| `supplier` | text | yes | Name of the supplier |

### Old names

Commits and releases made in format 1 hold names, and are never rewritten. This says which device or bus a name in them meant. Written once, when a folder is brought to format 2, and never changed by a rename.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `devices` | object of text by name | yes | The ID of each device, by the name it had then |
| `buses` | object of text by name | yes | The same for buses |

### Requirement IDs

How the IDs of generated requirements are made. With this, an ID is made of permanent IDs and keeps its meaning or disappears. A project from before it has none, and gets it when somebody presses **Change the IDs** on the Requirements screen. Do not add, change or remove it in a script.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `scheme` | number | yes | 2. A folder with another number does not open, because this version would give other IDs |
| `from` | text | no | The latest commit when the project changed. The IDs that requirements had before are worked out again from it |
| `codes` | object of text by ID | no | What requirement IDs call a device or bus whose `code` could not be told from that of another one, as `FCC_A` and `FCC-A`: `{ "ICD-DEV-0009": "FCC-A-2" }` |

| Requirement ID | For |
|---|---|
| `HLR-0611-050` | Signal `ICD-SIG-0611` |
| `HLR-0611-M0142-010` | The signal in message `ICD-MSG-0142`. `M` without a number: it is in no message yet |
| `LLR-0611-CAN-A_P0301-F1-010` | The signal in frame `ICD-PHY-0301-F1`, on the bus whose `code` is `CAN-A`. An analog channel has `A1` in place of `F1` |
| `LLR-0611-CAN-A_P0301-F1_FCC-B-010` | The same, at the receiver whose `code` is `FCC-B` |
| `LLR-0611-FCC-A_M0142-020` | The signal from that message, in the software of `FCC-A` |

Numbers have as many digits as they have in the record ID. A record ID of another form is written whole, in round brackets: `HLR-0611-M(my-message)-010`. In a `code`, small letters become capitals, and anything but a letter or digit becomes a hyphen.

### Sampling method

A way for a device to turn received samples into the value it uses.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | What `sampling.method` of a device refers to |
| `label` | text | yes | Name on screen |
| `summary` | text | yes | What it does, in a sentence |
| `delay` | object | yes | Delay it adds, in sample periods |
| `delay.nominal` | number | yes | Usual delay, in periods of the slower of frame and receiver. Zero or more |
| `delay.worst` | number | yes | Largest delay, in frame period plus sample period of the receiver. No smaller than `delay.nominal` |
| `error` | object | yes | Error in the value. For order 1 it is factor × `maxRate` of the signal × Δ, the longest time between two values the receiver uses, in seconds: frame period plus sample period of the receiver. For order 2 it is factor × b × Δ², where b is how sharply the signal can bend: 2π × bandwidth × `maxRate`, or (2π × bandwidth)² × half the range if that is less |
| `error.order` | 1 or 2 | yes | 1 for a method that holds a value, 2 for one that draws a line through the samples |
| `error.nominal` | number | yes | Factor for the average error while the signal changes at its fastest. Zero or more |
| `error.worst` | number | yes | Factor for the largest error. No smaller than `error.nominal` |

### Device type

A piece of hardware, defined once and installed as many times as needed.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-LRU-0001` |
| `name` | text | yes | Name on screen |
| `manufacturer` | text | no | Who makes it |
| `partNumber` | text | no | Part number |
| `revision` | text | no | Hardware revision |
| `ports` | list of [port types](#port-type) | yes | What its ports can do |
| `libraryIds` | list of text | no | IDs it has in [library packages](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/supplier-libraries.md), each with the namespace of its project: `example-avionics-482137/ICD-LRU-0001`. Written by an import, as on a [signal](#signal) |
| `portChanges` | list of objects | no | Changes of the direction or protocol of a port that were made while a released interface revision was in use on this hardware. Each has the `text` of the change and the `reason` that was given. Not in a library package |

### Port type

A field that is left out has not been defined. That is not the same as "not possible".

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | Unique within the device type: `A429-TX2` |
| `protocol` | text, not empty | yes | What it can be wired to: a [protocol](#bus) or the `name` of a [bus type](#bus-type) |
| `variant` | text | no | "CAN 2.0B" |
| `direction` | `Transmit`, `Receive` or `Bidirectional` | no | Which way data can go |
| `rates` | list of numbers | no | Bit rates it supports, in bit/s |
| `electrical` | text | no | Electrical characteristics |
| `connectorPins` | text | no | Connector and pins it comes out at |
| `capacity` | number | no | Most messages it can handle, when the hardware sets a limit |
| `resource` | text | no | Ports that name the same resource share it, so only one of them can be wired |

### Bus type

A kind of bus the workbench has no rules for, defined by the project. A bus or port has it when its `protocol` is the `name`. Whatever is left out is not known: figures that need it are shown as not assessed, never as zero.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `name` | text, not empty | yes | Unique, and not the name of a protocol: "TTP" |
| `description` | text | no | What it is, in a sentence |
| `base` | text, not empty | yes | Where its rules come from. `shared`: any device may send. `single-sender`: one sends, the rest receive. `time-triggered`: a schedule decides. `point-to-point`: two devices. Or a protocol, such as `CAN`, whose load, delay, sizes and IDs it then follows |
| `settings` | list of [bus type settings](#bus-type-setting) | yes | What a new bus of the type starts with. `Bit rate` and `Load limit` are always there on a bus. With a protocol as `base`, its settings are too, and the speed has the name it has there |
| `maxPayloadBytes` | number | no | Largest payload of one frame |
| `overheadBits` | number | no | Bits sent with every frame besides its payload, the gap before the next one included. Zero or more |
| `bitsPerByte` | number | no | Bits sent for each payload byte: 8, or 10 with a start and a stop bit. Eight or more |
| `address` | object | no | How frames are told apart |
| `address.kind` | `number`, `text` or `none` | yes | `none` means that frames have no ID |
| `address.noun` | text | no | What the ID is called. "frame ID" without it |
| `address.max` | number | no | Largest number that can be used |
| `color` | text | yes | CSS colour a new bus gets for its lines and text |
| `fill` | text | yes | CSS colour a new bus gets for its background |

`maxPayloadBytes`, `overheadBits`, `bitsPerByte` and `address` have no effect when `base` is a protocol. Load is (`overheadBits` + payload × `bitsPerByte`) × rate, over the bit rate of the bus.

```json
{
  "name": "House bus",
  "base": "shared",
  "settings": [{ "name": "Bit rate", "value": "1 Mbit/s" }, { "name": "Load limit", "value": "40%" }, { "name": "Round", "unit": "ms", "value": "5" }],
  "maxPayloadBytes": 16,
  "overheadBits": 72,
  "bitsPerByte": 8,
  "address": { "kind": "number", "max": 63 },
  "color": "#c792ea",
  "fill": "#3a3045"
}
```

### Bus type setting

| Field | Type | Required | Meaning |
|---|---|---|---|
| `name` | text, not empty | yes | Unique within the type. A bus stores the text under it in `settings` |
| `unit` | text | no | `ms`. The text of a bus then reads `5 ms` |
| `value` | text | no | What a new bus starts with, without the unit. Without it, `Not set` |
| `description` | text | no | What it is, in a sentence. Shown behind the "?" beside the setting on every bus |

### Approval record

Who approved what. A note in a file that others can edit, not a signature. It counts only while nothing is uncommitted and `checksum` is that of the committed design. In a project with a [release policy](#release-policyjson) it also has to name that policy, so any change of the policy ends it. One record for each role and checksum.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `role` | text, not empty | yes | The entry of `approvals` it was given for |
| `name` | text | yes | Who approved, as typed by whoever recorded it. Who that was is in [`people.json`](#peoplejson) |
| `date` | text | yes | ISO 8601 date and time it was recorded |
| `revision` | text | yes | `rev` of the latest commit at that time. That commit can get another label later, so go by `checksum` |
| `checksum` | text | yes | SHA-256 of the committed design that was approved |
| `policy` | text | no | SHA-256 of the effective release policy it was given under: the policy without its `number`, and with the approvals asked for. Absent in a project without a policy |

### Disposition

| Field | Type | Required | Meaning |
|---|---|---|---|
| `finding` | text, not empty | yes | ID of the finding: the rule, a colon, and the record it is about |
| `item` | text | yes | What it was about, as shown when it was accepted |
| `text` | text | yes | The problem, as shown when it was accepted |
| `evidence` | text | yes | What the finding rested on. When that changes, the warning is open again |
| `reason` | text | yes | Why it is acceptable |
| `reviewer` | text | yes | Who decided |
| `date` | text | yes | ISO 8601 date and time |

### Block settings

Paths are from the project folder on, with `/`.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `sourceRoot` | text | no | Where the code written by hand is |
| `generatedFolder` | text | no | Where generated code goes |
| `bazel` | `false` | no | No `BUILD.bazel` is written |
| `bazelVisibility` | list of text | no | The Bazel labels that may use the libraries of `BUILD.bazel`. Absent: everybody |
| `tests` | `false` | no | No test programs of the blocks are written |
| `requirementFiles` | list of text | no | Files with requirements |
| `requirementBlocks` | list of text | no | StrictDoc blocks that count as requirements, beside `REQUIREMENT` |
| `requirementLevels` | object | no | Which requirements are high-level and which low-level |
| `requirementLevels.by` | `id` or `file` | yes | What the patterns are held against |
| `requirementLevels.high` | list of text | yes |  |
| `requirementLevels.low` | list of text | yes |  |
| `retiredStatuses` | list of text | no | A requirement with one of these is not in use |

## `release-policy.json`

What blocks a release of this project. The file is absent in a project without a policy, and such a project does what it always did. It is no part of the design: it is in no checksum, no commit and no release, and not on the Changes screen. It has a file of its own so that a Git server can ask certain people for a review of it, for example with `CODEOWNERS`.

```json
{
  "form": 1,
  "number": 3,
  "preset": "integration",
  "rules": {
    "approvals": "block", "receivers": "settle", "bindings": "report",
    "unassessed": "block", "estimated": "report", "open": "report",
    "coverage": "settle", "retired": "report", "warnings": "report"
  },
  "files": ["c-headers", "cpp-headers"],
  "recheck": null
}
```

| Field | Type | Required | Meaning |
|---|---|---|---|
| `form` | number | yes | The form of this record: 1 |
| `number` | number | yes | Goes up by one with each change |
| `preset` | `development`, `integration`, `controlled` or `own` | yes | The set of values that it was made from. Only a name: what counts are the values below. `own` when a value differs from every set |
| `rules` | an object | yes | For each rule how strict it is: `report`, `settle` or `block`. All of them are always there |
| `files` | list of text | yes | The kinds of file that a release has to give |
| `recheck` | an object or `null` | yes | The checker that a governed release asks for: `version` and `sha256`. `null` for none |

- **A release goes by the policy as it is saved.** A release and a change of the policy, or of the approvals asked for, cannot be stored in one save. A policy that cannot be read blocks a release and nothing else.
- A policy with a key or a value that this version does not know, or in a higher `form`, does not stop the project from opening. It counts as a policy that cannot be read, never as none. A save keeps the file to the letter.
- While there is a policy, `missingApprovals` in `project.json` follows it: `warn` for `report`, and `block` for `block`. A folder in which the two differ is read as the policy says, and the next save writes it.
- When two people change the policy at the same time, one of the two is chosen as a whole. The workbench asks which. Do the same when Git stops in this file: rules of one and of the other make a policy that nobody chose. The workbench does not open a folder with a merge left unfinished in it.

## `signals.json`

A list of signals. A signal is what a value means, whatever carries it.

```json
[
  { "id": "ICD-SIG-0612", "name": "[Baro Altitude]", "type": "float", "unit": "ft", "range": "−2000 to 60000", "resolution": "1", "min": -2000, "max": 60000, "rateHz": 50, "latencyMs": 20, "endToEndMs": 40, "bandwidthHz": 5, "maxRate": 200 },
  { "id": "ICD-SIG-0616", "name": "[Source Select]", "type": "enum", "range": "ADC1, ADC2, STBY", "onChange": true, "latencyMs": 100,
    "enumValues": [
      { "value": 0, "name": "ADC1", "meaning": "Data comes from air data computer 1" },
      { "value": 3, "name": "Reserved", "meaning": "Receiver treats it as invalid", "reserved": true }
    ] }
]
```

### Signal

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-SIG-0611` |
| `name` | text | yes | In square brackets by convention: `[Calibrated Airspeed]`. Unique among signals that are not retired |
| `description` | text | no | Plain text. Maths is LaTeX between `$` signs, or `$$` for a line of its own |
| `type` | `float`, `bool`, `enum` or `uint` | yes | Kind of value |
| `unit` | text | no | Engineering unit |
| `range` | text | no | Functional range, for people to read |
| `resolution` | text | no | Smallest step that is needed: a number written as text, without the unit |
| `min` | number | no | Lower end of the range. With `max`, used to check that the bits can hold it |
| `max` | number | no | Upper end of the range |
| `rateHz` | number | no | Slowest update rate that is acceptable. Above zero |
| `onChange` | true or false | no | Sent when it changes, not at a rate |
| `latencyMs` | number | no | Specified delay, above zero: longest time, in ms, from a new value existing in the publisher until its message is in the output buffer. It includes the wait for the next transmission, so a frame has to be sent at least this often. The bus and the receiver come on top of it. Up to version 0.0.19 this was read as the limit from publisher to use by a receiver |
| `endToEndMs` | number | no | End-to-end limit, above zero: longest acceptable time, in ms, from a new value at the publisher to its use by a receiver. The delay worked out is held against it. Without it the delay is shown with no verdict |
| `accuracy` | number | no | Largest error allowed at a receiver, plus or minus, in the unit of the signal. Compared with the error budget of an analog channel |
| `bandwidthHz` | number | no | Highest frequency in the signal that matters. Used to check for aliasing, and for the error that sampling adds where the receiver draws a line through the samples. Zero or more |
| `maxRate` | number | no | Fastest change: the most the value can change in one second, in the unit of the signal. Above zero. Used for the error that sampling adds. Without it no such error is shown |
| `enumValues` | list of [enum values](#enum-value) | no | For type `enum` |
| `owner` | text | no | Who decides about it |
| `validWhen` | text | no | Condition under which it can be used |
| `staleAfter` | text | no | How long after the last update it stops being usable |
| `valueOnLoss` | text | no | What a receiver uses when it is stale or invalid |
| `positiveDirection` | text | no | What a rising value means: "Warmer" |
| `requirements` | list of [requirements](#requirement) | no | Requirements it answers itself, besides those of its message |
| `retiredBy` | text | no | On a retired signal: ID of the signal that replaced it |
| `replaces` | text | no | On a replacement: ID of the signal it replaced |
| `libraryIds` | list of text | no | IDs it has in [library packages](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/supplier-libraries.md), each with the namespace of its project: `example-avionics-482137/ICD-SIG-0611`. Written by an import. One that starts with `/` is the ID in this project, for a signal that was here before the import |

Once a signal is in a baseline, its type, unit, range, resolution, rate, specified delay, end-to-end limit, bandwidth and fastest change should not change. Make a new signal with `replaces`, and set `retiredBy` on the old one, which stays in the file. Two exceptions: `endToEndMs` and `maxRate` are newer than the rest, so each can be added to such a signal as long as neither the committed design nor a baseline has a value for it.

### Enum value

| Field | Type | Required | Meaning |
|---|---|---|---|
| `value` | number | yes | Count sent on the wire |
| `name` | text | yes | Name, also used in generated code |
| `meaning` | text | yes | What it says |
| `reserved` | true or false | no | Set aside: never sent, and invalid when received |

### Requirement

A requirement kept in another database.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text | yes | Its ID there: `SYS-REQ-2210` |
| `title` | text | yes | Its title |
| `url` | text | no | Where to read it |

## One file for each record

Devices, messages, subscriptions, needs for sources, and revisions of definitions and interfaces have a file each, so that two people who add one each, on two Git branches, add two files. The name of the file is the ID of the record. An ID that a script made, and that does not look like `ICD-DEV-0004`, has a file called `x-` and the first 24 digits of the SHA-256 of the ID.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `place` | number | yes | Where the record comes among those of its kind: lowest first, and of two with the same number the lower ID. A new record at the end gets the highest number plus one. It need not be whole: 2.5 is between 2 and 3 |
| `changed` | a [last change](#last-change) | no | Who last changed the record, and when. A script leaves it as it is |

Beside these is the record, under the name of its kind: `device`, `message`, `subscription`, `need` or `revision`. When two people both add at the end their records get the same `place`, and nothing has to be settled.

Only the workbench writes a second file for an ID, called `ICD-DEV-0004~2.json`, for data in which two records have one ID. Both are shown on the Checks screen.

## `subsystems.json`

```json
[
  { "id": "air", "name": "Air data" }
]
```

### Subsystem

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | What `subsystemId` of a message or a device refers to |
| `name` | text | yes | Name on screen |
| `collapsed` | true or false | no | Starts closed in the lists |

## `definitions/`

What a message is, once, however many LRUs send it. `definitions/ICD-DEF-0142/R1.json` is the first revision of `ICD-DEF-0142`. A message names the revision that it is, so that one LRU can go to a new revision before the others.

```json
{
  "place": 2,
  "order": 1,
  "of": "ICD-DEF-0143",
  "revision": {
    "id": "ICD-DEF-0143-R1",
    "name": "AirData_Rates",
    "label": "1",
    "state": "working",
    "subsystemId": "air",
    "description": "Rates of change of the primary air data.",
    "signalIds": [
      "ICD-SIG-0621",
      "ICD-SIG-0622",
      "ICD-SIG-0623"
    ],
    "requirements": [],
    "encodings": [
      {
        "id": "ICD-DEF-0143-E0303",
        "frames": [
          {
            "id": "ICD-DEF-0143-E0303-F1",
            "rateHz": 100,
            "payloadBytes": 8
          }
        ]
      }
    ]
  }
}
```

| Field | Type | Required | Meaning |
|---|---|---|---|
| `sum` | text | no | On a released revision, as in [`history/`](#history). Such a file is never written again, and the workbench says so when it was changed |
| `place` | number | yes | Order of the definition. The lowest of its revisions counts |
| `order` | number | yes | Order of the revision within the definition |
| `of` | text | yes | ID of the definition |
| `revision` | a [definition revision](#definition-revision) | yes | The revision |
| `changed` | a [last change](#last-change) | no | Who last changed the definition. In the file of its latest revision |

### Definition revision

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-DEF-0142-R1` |
| `label` | text | yes | For people: "1.2". Unique within the definition |
| `state` | `working` or `released` | yes | A released one never changes. Leave the releasing to the workbench: a file that says `released` and has no `sum` is refused |
| `released` | object | no | How it was released |
| `released.by` | text | yes | Who released it: a recorded name. Required inside `released`, as are the other two |
| `released.date` | text | yes | ISO 8601 date and time |
| `released.checksum` | text | yes | SHA-256 of the revision without its state |
| `basedOn` | text | no | ID of the revision it was copied from |
| `origin` | an [origin](#origin) | no | On a released revision that came with a library package: where it is from. Covered by the checksum |
| `name` | text | yes | `AirData_Status`. Also used in generated code |
| `subsystemId` | text | yes | ID of a subsystem |
| `description` | text | no | What it is for |
| `signalIds` | list of text | yes | IDs of its signals. A signal may be in several messages |
| `requirements` | list of [requirements](#requirement) | yes | May be empty |
| `encodings` | list of [encodings](#encoding) | yes | The ways it is put on a bus |
| `aside` | object | no | Values of an older folder under a name that has another meaning now, kept as they were. Any other record can have this too |

### Origin

Where a revision that came with a [library package](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/supplier-libraries.md) is from. Written once, by the import.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | Its ID in every package, with the namespace of the project it is from: `example-avionics-482137/ICD-DEF-0142-R1` |
| `label` | text | yes | Its label there |
| `supplier` | text | yes | Name of the supplier |
| `source` | text | no | Document of the supplier |
| `hash` | text | yes | SHA-256 of the package that brought it |

### Encoding

One way to put the message on a bus. Its ID and those of its frames are the same in every revision that has them.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-DEF-0142-E0301` |
| `name` | text | no | Name for people |
| `frames` | list of [frames](#frame) | yes | The frames, with IDs of their own: `ICD-DEF-0142-E0301-F1` |

A frame with a layout:

```json
{
  "id": "ICD-PHY-0301-F1",
  "address": "0x18F",
  "rateHz": 50,
  "payloadBytes": 8,
  "layout": {
    "unit": "bit",
    "total": 64,
    "perRow": 8,
    "major": 8,
    "reversed": true,
    "origin": 0,
    "byteOrder": "little",
    "bitNumbering": "lsb0",
    "colLeft": "bit 7",
    "colRight": "bit 0",
    "tickNote": "One row per byte, thin lines between bits.",
    "fields": [
      {
        "tag": "CAS",
        "name": "[Calibrated Airspeed]",
        "start": 0,
        "len": 16,
        "color": "#6cb0ff",
        "detail": "bits 0–15 · unsigned · 0.0625 kt/LSB · offset 0",
        "signalId": "ICD-SIG-0611",
        "code": {
          "name": "calibrated_airspeed",
          "unit": "kt",
          "value": "float",
          "raw": "u16",
          "scale": 0.0625
        }
      }
    ]
  },
  "code": {
    "bytes": 8
  }
}
```

### Frame

One frame, word or datagram as sent on the wire.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-PHY-0301-F1`. A frame in an older folder without one is given one on opening |
| `label` | text | no | ARINC 429 label, or a short name when there are several frames |
| `address` | text | no | Identifier on the wire, as a C integer: `0x18F`, or `0206` in octal. On FlexRay the slot, the cycles and the channel: `12, 3/8, A` is slot 12, in cycle 3 and every 8th after it, on channel A. Absent until one is chosen |
| `rateHz` | number | yes | How often it is sent. Above zero |
| `payloadBytes` | number | no | Length of the payload. A whole number, zero or more |
| `signalIds` | list of text | no | IDs of the signals it carries. May be left out when it is the only frame, which then carries the whole message |
| `layout` | a [layout](#layout) | no | Where each field is |
| `code` | object | no | How the frame appears in generated code |
| `code.name` | text | no | Name of the struct, when it is not the name of the message |
| `code.bytes` | number | yes | Size in bytes. Required inside `code` |
| `code.icdId` | text | no | ID to put in the comment, when it is not that of the realization |
| `priority` | number | no | Order in which frames get a CAN bus, lowest first. A whole number, zero or more. Used only for a frame without an `address`, and the delays are then estimates: the bus goes by the address |
| `jitterMs` | number | no | How late it can be queued after its period starts. Zero or more |

### Layout

| Field | Type | Required | Meaning |
|---|---|---|---|
| `unit` | `bit` or `byte` | yes | What `total`, `start` and `len` count |
| `total` | number | yes | Length of the frame, in units |
| `perRow` | number | yes | Units in a row of the drawing |
| `major` | number | yes | A heavier line every this many units. 0 for none |
| `reversed` | true or false | yes | Highest unit on the left of a row |
| `origin` | number | yes | Number shown for the first unit: 0 or 1. It does not affect `start` |
| `byteOrder` | `little` or `big` | no | Order of the bytes in a value that spans more than one. Absent when it is not recorded |
| `bitNumbering` | `lsb0` or `msb0` | no | Whether the first bit is the least or the most significant one of its byte. A value that spans bytes without filling them needs it, as `lsb0` with `little` or `msb0` with `big` |
| `colLeft` | text | yes | Heading over the left of the drawing |
| `colRight` | text | yes | Heading over the right of the drawing |
| `tickNote` | text | yes | Remark under the drawing |
| `fields` | list of [layout fields](#layout-field) | yes | Units that no field covers are spare |

### Layout field

| Field | Type | Required | Meaning |
|---|---|---|---|
| `tag` | text | yes | Short name, unique in the layout |
| `name` | text | yes | Name of the signal, or of the protocol field |
| `start` | number | yes | First unit, **counted from 0** whatever `origin` is |
| `len` | number | yes | Length in units |
| `color` | text | yes | CSS colour |
| `detail` | text | yes | Remark about the encoding, for people to read. Nothing is calculated from it |
| `signalId` | text | no | ID of the signal. Absent on a field that exists only on the wire, such as a counter or checksum |
| `code` | a [code field](#code-field), or a list of them | no | The encoding. A list when one field packs several values |

### Code field

The engineering value is the raw count × `scale` + `offset`.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `name` | text | yes | Name of the member in the struct |
| `unit` | text | no | Engineering unit, for the comment |
| `value` | text | yes | Type as an engineering value: `float`, `double`, `bool`, `u8` to `u64`, `i8` to `i64`, or a name for the enumeration of the signal |
| `raw` | text | yes | Type as a raw count: `u8` to `u64`, `i8` to `i64`, `float` or `double`. An `i` type is signed |
| `scale` | number | no | Engineering units per count. Without it, 1 |
| `offset` | number | no | Without it, 0 |
| `startBit` | number | no | First **bit**, counted from 0, when it differs from that of the layout field |
| `bitLength` | number | no | Length in **bits**, when it differs from that of the layout field |
| `signalId` | text | no | ID of the signal, when one layout field packs several |
| `invalid` | list of numbers | no | Raw counts that mean the value is not valid |
| `reserved` | list of [code ranges](#code-range) | no | Raw counts that are set aside. Never sent, and invalid when received |

### Code range

| Field | Type | Required | Meaning |
|---|---|---|---|
| `from` | number | yes | First raw count |
| `to` | number | yes | Last raw count, included |

## `messages/`

A message as one LRU publishes it. Two air data computers that send the same message have a file each, with one definition. Its ID is what a message had as its ID before format 4.

```json
{
  "place": 2,
  "message": {
    "id": "ICD-MSG-0143",
    "definition": "ICD-DEF-0143-R1",
    "publisher": "ICD-DEV-0001"
  },
  "realizations": [
    {
      "place": 3,
      "realization": {
        "id": "ICD-PHY-0303",
        "title": "{ICD-BUS-0001} · DLC 8 · transmitted at 100 Hz · ICD-PHY-0303",
        "messageId": "ICD-MSG-0143",
        "bus": "ICD-BUS-0001",
        "frames": [
          {
            "id": "ICD-PHY-0303-F1",
            "of": "ICD-DEF-0143-E0303-F1"
          }
        ],
        "encodingId": "ICD-DEF-0143-E0303"
      }
    }
  ]
}
```

| Field | Type | Required | Meaning |
|---|---|---|---|
| `place` | number | yes | See [One file for each record](#one-file-for-each-record) |
| `message` | a [published message](#published-message) | yes | The message |
| `realizations` | list | yes | Its transmissions, each with a `place` among all realizations of the project, a `realization` and, if somebody changed it, `changed` |
| `changed` | a [last change](#last-change) | no | Who last changed `message` |

### Published message

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-MSG-0142` |
| `definition` | text, not empty | yes | ID of a [definition revision](#definition-revision) |
| `publisher` | text | no | ID of the device that sends it. Absent while nobody is chosen |
| `output` | text | no | ID of the [output](#interface-output) of the publisher's interface that this is |
| `code` | text | no | End of its names in generated code, to tell it from the same message of another LRU: `ADC_L`. Set once |
| `publishersToSettle` | list of text | no | Only from an older folder in which a message had several publishers. One of them has to be chosen |

### Realization

One message on one bus, in one or more frames. The frames themselves are in the definition, for everyone who sends the message that way.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-PHY-0301` |
| `messageId` | text | yes | ID of the message |
| `bus` | text | yes | ID of the bus |
| `example` | true or false | no | For illustration only: left out of load, timing and routing |
| `title` | text | yes | One line about it |
| `rateNote` | text | no | Remark about the rate |
| `note` | text | no | Any other remark |
| `frames` | list of [frame assignments](#frame-assignment) | yes | What is sent. Empty on an analog link. In a commit or a release from before format 4, a list of whole [frames](#frame) |
| `channels` | list of [analog channels](#analog-channel) | no | On an analog link, in place of frames: one for each signal of the message |
| `unassignedLayout` | a [layout](#layout) | no | A layout from an older folder that could not be matched to a frame |

### Frame assignment

A frame as this LRU sends it.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-PHY-0301-F1` |
| `of` | text | no | ID of the frame in the definition. Without it the realization belongs to no message, and this is a whole [frame](#frame) |

Any other field of a [frame](#frame) can be here too, and then counts for this LRU in place of the one in the definition: another `address`, for instance. The workbench allows it where the interface of the LRU does.

### Analog channel

One signal on one pair of wires, from one source to one or more receivers. Electrical values are in V for a voltage and in mA for a current. A figure that is left out is not known, and whatever depends on it is reported as incomplete. It never counts as zero.

```json
{
  "id": "ICD-PHY-0308-A1", "signalId": "ICD-SIG-0670", "quantity": "voltage",
  "scaling": { "engLow": -30, "engHigh": 30, "elecLow": 0.5, "elecHigh": 4.5 },
  "source": { "device": "ICD-DEV-0007", "kind": "direct", "wiring": "differential", "impedanceOhm": { "value": 100, "basis": "datasheet" } },
  "receivers": [
    { "device": "ICD-DEV-0002", "kind": "converter", "wiring": "differential", "converter": { "bits": 12, "coding": "unsigned" }, "range": { "low": 0, "high": 5 }, "sampleRateHz": 200 }
  ]
}
```

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-PHY-0308-A1`. Never used again after the channel is removed |
| `signalId` | text | yes | ID of the signal. One channel carries one signal, of type `float` or `uint` |
| `description` | text | no | Plain text, with maths as in a signal |
| `quantity` | `voltage` or `current` | yes | What carries the value, and so the unit of every electrical figure: V or mA |
| `scaling` | object | no | Two points of the straight line between the value and the wire |
| `scaling.engLow` | number | yes | First value, in the unit of the signal. Required inside `scaling`, as are the other three |
| `scaling.engHigh` | number | yes | Second value |
| `scaling.elecLow` | number | yes | What is on the wire at `engLow` |
| `scaling.elecHigh` | number | yes | What is on the wire at `engHigh` |
| `source` | an [analog source end](#analog-source-end) | yes | The end that drives the wires. With a [use](#hardware-use) the description says its values, and those of `quantity` and, where it has one, `scaling`, which are not in the channel then |
| `receivers` | list of [analog receiver ends](#analog-receiver-end) | yes | The ends that read them |
| `cable` | object | no | The cable between them |
| `cable.description` | text | no | Type of cable |
| `cable.resistanceOhm` | a [stated figure](#stated) | no | Resistance there and back |
| `code` | object | no | How it appears in generated code |
| `code.name` | text | no | Name to use in place of the one made from the signal |

### Analog end

What a source and a receiver have in common. An end with `use` has only `device`, `description` and `use`: its description says the rest. See [hardware use](#hardware-use).

| Field | Type | Required | Meaning |
|---|---|---|---|
| `device` | text | yes | ID of the device |
| `port` | text | no | Name of its port on the link |
| `description` | text | no | Plain text |
| `use` | [hardware use](#hardware-use) | no | The description of the device says what this end is |
| `kind` | `converter` or `direct` | yes | `converter` is a D/A output on a source and an A/D input on a receiver. `direct` has none: a transducer, or an analog load |
| `converter` | an [analog converter](#analog-converter) | no | Bits and coding, for a `converter` |
| `wiring` | `single-ended` or `differential` | yes | How it is wired. The same at every end |
| `range` | object | no | Range at the connector pins |
| `range.low` | number | yes | Low end. Required inside `range` |
| `range.high` | number | yes | High end, above `low` |
| `impedanceOhm` | a [stated figure](#stated) | no | Output impedance of a source, input impedance of a receiver |
| `errors` | [analog errors](#analog-errors) | no | Terms of the error budget |
| `filter` | an [analog filter](#analog-filter) | no | Reconstruction filter of a source, anti-alias filter of a receiver |
| `pins` | object | no | Where it is wired |
| `pins.connector` | text | yes | Reference of the connector on the device: `J4`. Required inside `pins` |
| `pins.high` | text | yes | Pin of the signal wire. Required inside `pins` |
| `pins.low` | text | no | Pin of the return wire |
| `pins.shield` | text | no | Pin of the shield |
| `responseMs` | a [delay](#stated-span) | no | Response of a `direct` end |

### Analog source end

The fields of an [analog end](#analog-end), and these.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `updateRateHz` | number | no | How often a D/A output is updated |
| `transferMs` | a [delay](#stated-span) | no | From software to the converter |
| `convertMs` | a [delay](#stated-span) | no | Conversion |
| `settleMs` | a [delay](#stated-span) | no | Settling of the output |
| `clamp` | true or false | no | The output is limited to the range of the signal |
| `unpowered` | `zero` or `open` | no | What the pins do with the source unpowered |
| `complianceV` | a [stated figure](#stated) | no | Largest voltage a current output can drive, in V |

### Analog receiver end

The fields of an [analog end](#analog-end), and these.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `sampleRateHz` | number | no | How often an A/D input samples |
| `trigger` | `free-running` or `software` | no | `free-running` converts on its own schedule and is read later. `software` converts inside the cycle that uses the value |
| `channelsInScan` | number | no | Channels that share the converter in one scan. 1 when it is not multiplexed |
| `muxMs` | a [delay](#stated-span) | no | Settling of the multiplexer |
| `acquireMs` | a [delay](#stated-span) | no | Acquisition |
| `convertMs` | a [delay](#stated-span) | no | Conversion |
| `transferMs` | a [delay](#stated-span) | no | From the converter to software |
| `senseOhm` | a [stated figure](#stated) | no | Sense resistor of a current input |
| `openInput` | `low`, `high` or `floating` | no | What the input reads with the wire open |
| `invalidBelow` | number | no | The receiver declares the signal invalid below this |
| `invalidAbove` | number | no | The same, above this |
| `onInvalid` | text | no | What it does then |

### Analog converter

| Field | Type | Required | Meaning |
|---|---|---|---|
| `bits` | number | yes | Whole number from 1 to 32 |
| `coding` | `unsigned` or `twos-complement` | yes | What the codes mean |
| `description` | text | no | Part number, or another remark |

### Analog errors

Static errors of one end. For a term that does not apply, enter 0 and say why in `ref`.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `offset` | an [error term](#error-term) | no | Offset |
| `gain` | an [error term](#error-term) | no | Gain, at full scale |
| `linearity` | an [error term](#error-term) | no | Integral non-linearity of a converter, linearity of a transducer |
| `dnl` | an [error term](#error-term) | no | Differential non-linearity. Compared with 1 LSB, and not added up |
| `reference` | an [error term](#error-term) | no | Reference, at full scale |
| `noise` | an [error term](#error-term) | no | RMS |
| `offsetDrift` | a [drift term](#drift-term) | no | Drift of the offset |
| `gainDrift` | a [drift term](#drift-term) | no | Drift of the gain |
| `referenceDrift` | a [drift term](#drift-term) | no | Drift of the reference |
| `tempC` | object | no | Temperatures, in °C, that the drifts are worked out over |
| `tempC.min` | number | yes | Lowest in use. Required inside `tempC`, as are the other two |
| `tempC.max` | number | yes | Highest in use |
| `tempC.statedAt` | number | yes | Temperature the other terms are stated at |
| `enob` | a [stated figure](#stated) | no | Effective number of bits. Shown, and used in no check |

### Analog filter

| Field | Type | Required | Meaning |
|---|---|---|---|
| `response` | `none`, `butterworth` or `other` | yes | A `butterworth` of order 1 is a single RC |
| `order` | number | no | Order of the filter |
| `cutoffHz` | a [stated figure](#stated) | no | Frequency at −3 dB, in Hz |
| `delayMs` | a [delay](#stated-span) | no | Needed for every filter except `none` and a `butterworth` of order 1 |
| `requiredRejectionDb` | a [stated figure](#stated) | no | Attenuation the project requires at the lowest frequency that aliases, in dB. The reason goes in `ref` |

### Stated

A figure and how it is known.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `value` | number | yes | The figure, in the unit of its field |
| `basis` | `datasheet`, `measured` or `assumed` | yes | Only a `datasheet` figure can prove a limit. The others give an estimate |
| `ref` | text | no | Document, test report or reason |

### Stated span

A delay in ms.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `nominal` | number | no | Usual delay. Taken to equal `worst` when it is left out |
| `worst` | number | yes | Longest delay |
| `basis` | `datasheet`, `measured` or `assumed` | yes | As in a [stated figure](#stated) |
| `ref` | text | no | Document, test report or reason |

### Error term

A [stated figure](#stated) with a unit.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `unit` | `LSB`, `%FS`, `ppmFS` or `abs` | yes | FS is the range of the same end. `abs` is V or mA |

### Drift term

A [stated figure](#stated) with a unit per degree.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `unit` | `LSB/°C`, `ppmFS/°C` or `abs/°C` | yes | As in an error term, for each °C |

## `subscriptions/`

One LRU that receives one message.

```json
{
  "place": 1,
  "subscription": {
    "id": "ICD-SUB-0142-0004",
    "messageId": "ICD-MSG-0142",
    "device": "ICD-DEV-0004"
  }
}
```

### Subscription

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-SUB-0142-0004`, made of the numbers of the message and the device. So two people who both add this receiver add one record |
| `messageId` | text, not empty | yes | ID of the message |
| `device` | text, not empty | yes | ID of the device |
| `input` | text | no | ID of the [input](#interface-input) of the device's interface that it feeds |
| `bindings` | list of [receiver bindings](#receiver-binding) | no | Where it is received. Without any, the wiring decides |

### Receiver binding

| Field | Type | Required | Meaning |
|---|---|---|---|
| `realizationId` | text, not empty | yes | ID of the realization it is received from |
| `port` | text, not empty | yes | ID of the port of the receiving device |

## `sourceNeeds/`

How many independent sources of one signal one LRU needs, and how many have to be left after a loss. The folder is there only in a project that has such a need, and brings it to [version 7](#version-7). A need is a requirement on the design. Whether it is met is not stored.

```json
{
  "place": 1,
  "need": {
    "id": "ICD-SRC-0611-0004",
    "signalId": "ICD-SIG-0611",
    "receiver": "ICD-DEV-0004",
    "nominal": 3,
    "minimum": 2
  }
}
```

### Source need

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-SRC-0611-0004`, made of the numbers of the signal and the device. So two people who both enter this need change one record |
| `signalId` | text, not empty | yes | ID of the signal |
| `receiver` | text, not empty | yes | ID of the device that receives it |
| `nominal` | number | yes | Independent sources while nothing is lost. A whole number, 1 or more |
| `minimum` | number | yes | Independent sources that are left after any one loss. From 1 to `nominal` |
| `separateBuses` | `true` | no | While nothing is lost, each of the `nominal` sources arrives by a bus of its own |
| `losses` | list of `lru`, `bus`, `connection` | no | The kinds of loss that are looked at. Without it all three. An empty list: none |
| `own` | list | no | Devices that receive the signal and send it as well, and make the value themselves. Each has the ID of the `device` and the `reason` |

A signal and a device have one need at most.

## `devices/`

A device is one unit (LRU) that sends or receives.

```json
{
  "place": 1,
  "device": {
    "id": "ICD-DEV-0001",
    "name": "ADC-1",
    "title": "Air data computer",
    "diagram": {
      "x": 160,
      "y": 216
    },
    "ports": [
      {
        "id": "P1",
        "name": "CAN1",
        "bus": "ICD-BUS-0001"
      },
      {
        "id": "P2",
        "name": "A429 TX3",
        "bus": "ICD-BUS-0002",
        "role": "Transmitter"
      }
    ],
    "code": "ADC-1"
  }
}
```

### Device

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-DEV-0004`. Permanent |
| `uid` | text | no | Never stored: the name the program itself has for `id` while it runs |
| `name` | text | no | Short name, unique: `FCC-A`. Always write it. A device without it is one of format 1, whose `id` is its name |
| `code` | text | no | What IDs of requirements call it: `FCC-A`. Set once and never changed, also when the name is. Unique among devices. Leave it out for a new one, and it is given a code that no other device ever had |
| `kept` | object | no | Values that an older folder had under `uid`, `name` or `code`, and that meant something else |
| `title` | text | yes | What it is: "Flight control, ch. A" |
| `subsystemId` | text | no | ID of the [subsystem](#subsystem) it belongs to |
| `typeId` | text | no | ID of the device type it is one of |
| `ports` | list of [ports](#port) | yes | May be empty |
| `supplier` | text | no | Who supplies it |
| `hardwarePart` | text | no | Hardware part number |
| `softwarePart` | text | no | Software part number |
| `assuranceLevel` | text | no | Design assurance level |
| `power` | object of text | no | Power data, each with its unit |
| `power.supply` | text | no | Supply voltage |
| `power.typical` | text | no | Typical power |
| `power.maximum` | text | no | Maximum power |
| `power.holdUp` | text | no | How long it runs after power is lost |
| `power.powerUp` | text | no | Time from power on to its first message |
| `interfaceRevision` | text | no | ID of the [interface revision](#interface-revision) it is built to |
| `redundancy` | object | no | Which of several like it this one is. For people: nothing is routed or worked out by it |
| `redundancy.group` | text | yes | "Air data". Required inside `redundancy`, as is `channel` |
| `redundancy.channel` | text | yes | "L" |
| `strapped` | list of objects | no | IDs that this unit is strapped to. Each has the `input` (ID of an [interface input](#interface-input) with `configurable`) and the `address`, such as `0x2A8` |
| `sampling` | object | no | How it samples what it receives |
| `sampling.method` | text | yes | ID of a sampling method, built in or from `project.json`. Required inside `sampling` |
| `sampling.rateHz` | number | no | How often it samples. Above zero. Until it is set, timing results for this device are incomplete |
| `diagram` | object | yes | Where it is on the Topology diagram |
| `diagram.x` | number | yes | Left edge |
| `diagram.y` | number | yes | Top edge |

### Port

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text | no | `P1`: unique in the device, and never used again in it. Required in a file. A device in a commit or a release from before format 4 has none |
| `name` | text | yes | Name on the device: `CAN1` |
| `bus` | text | yes | ID of the bus it is wired to. Empty while it is not wired |
| `portId` | text | no | ID of the port in the device type |
| `role` | `Transmitter` or `Receiver` | no | On a link with one transmitter, such as ARINC 429 |

## `interfaces/`

What every LRU of one kind sends and receives, defined once. A device names the revision that it is built to. The files are like those of [`definitions/`](#definitions), with an [interface revision](#interface-revision) as the `revision`.

### Interface revision

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-IFC-0001-R1` |
| `label` | text | yes | For people. Unique within the interface |
| `state` | `working` or `released` | yes | As for a [definition revision](#definition-revision), and so are `released`, `basedOn` and `origin` |
| `name` | text | yes | Name on screen |
| `description` | text | no | What it is for |
| `typeIds` | list of text | yes | IDs of the [device types](#device-type) it runs on |
| `outputs` | list of [outputs](#interface-output) | yes | What it sends |
| `inputs` | list of [inputs](#interface-input) | yes | What it receives |
| `hardware` | [hardware](#hardware) | no | What each unit has the same: connectors, discretes and analog ends. Only with exactly one device type. Needs [version 7](#version-7) |
| `supplierSheets` | list of [supplier sheets](#supplier-sheet) | no | Which sheets of a supplier this revision was made from. Only a folder of [version 7](#version-7) has it. A revision that is made from this one does not repeat it: `basedOn` leads there. It is in the checksum of the revision, and not in a library package |

### Supplier sheet

| Field | Type | Required | Meaning |
|---|---|---|---|
| `port` | text | yes | ID of the [port type](#port-type) that the sheet was compared with |
| `document` | text | yes | Number of the supplier's document. May be empty |
| `revision` | text | yes | Its revision. May be empty |
| `file` | text | yes | Name of the file, without a path |
| `sheet` | text | yes | Name of the sheet |
| `sum` | text | yes | SHA-256 of the file |
| `date` | text | yes | Day it was taken in: `2026-12-27` |
| `rows` | list of text | yes | One for each signal that a row was found for, sorted: ID of the frame, `/`, ID of the signal, then the row of the sheet, the ID of the supplier and the page of the document, with a tab before each. What is empty at the end is left off. An ID in it may be of something that is gone by now |
| `left` | list of [rows left out](#row-left-out) | no | New rows that somebody left out |

### Row left out

| Field | Type | Required | Meaning |
|---|---|---|---|
| `row` | number | yes | Row of the sheet |
| `page` | text | no | Page of the document |
| `id` | text | no | ID of the supplier |
| `name` | text | yes | Name in the sheet |
| `says` | text | yes | What else the row said. While the next workbook says the same, the row is not asked about again |
| `reason` | text | yes | Why it was left out |

### Interface output

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-IFC-0001-O1`. The same in every revision that has it |
| `definition` | text, not empty | yes | ID of the definition revision it sends |
| `required` | true or false | yes | Every LRU of this kind sends it |
| `ports` | list of text | yes | IDs of the [port types](#port-type) it may be sent from |
| `encodings` | list of text | yes | IDs of the encodings it may use. The first is the usual one |
| `configurable` | list of `address`, `rate` or `layout` | yes | What each LRU may set for itself |

### Interface input

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-IFC-0001-I1`. The same in every revision that has it |
| `name` | text | yes | "Air data 1" |
| `accepts` | list of text | yes | IDs of the definition revisions it can read |
| `required` | true or false | yes | It has to be fed |
| `ports` | list of text | yes | IDs of the port types it may be received on |
| `minRateHz` | number | no | Slowest rate that is enough for this unit, by its own document, in Hz. Above zero. At a receiver with this input it takes the place of `rateHz` of each signal |
| `timeoutMs` | number | no | The unit takes the value as lost when nothing came for this long, in ms. Above zero |
| `resolution` | list of objects | no | Steps that are enough for this unit. Each has a `signalId` and a `value` above zero, in the unit of the signal. It takes the place of the `resolution` of the signal at this receiver |
| `configurable` | list of text | no | `address`: each installed unit is strapped to an ID of its own, so the one in the definition is not what it expects. See `strapped` of a [device](#devices) |

A definition that an input accepts and no output offers is what the unit **expects**. Nobody has to send it yet, and nothing marks it: it is worked out. A message of another definition fits the input too when it is the same on the wire: ID or label, SDI, SSM, length, rate (or faster), and for each expected signal its bits, sign, scale, offset, byte order and codes. The codes of an SSM are compared by what they mean, such as “valid” and “normal operation” in a BNR word. A meaning that is missing, ambiguous or not known is unassessed, and then the two are not the same. What is expected has to say where each signal is, or nothing can be the same.

### Hardware

What each unit of a description has the same.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `connectors` | list of [described connectors](#described-connector) | no | Its connectors |
| `discretes` | list of [described discretes](#described-discrete) | no | Its discrete outputs and inputs |
| `analog` | list of [described analog ends](#described-analog-end) | no | Its analog outputs and inputs |

### Described connector

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-IFC-0001-H1`. The same in every revision that has it |
| `name` | text | yes | For people |
| `configurable` | list of text | yes | The fields that an LRU may set for itself, by the names under [hardware use](#hardware-use) |
| `ref` | text | yes | What the connector is usually called on the device: `J1` |
| `type` | text | yes | ID of a connector type |
| `gender` | `pin` or `socket` | yes | Contacts on the device side |
| `pins` | object by pin label | yes | What each contact is for |
| `pins.name` | text | yes | Signal name |
| `pins.direction` | text | yes | Direction |
| `pins.port` | text, not empty | no | ID of the [port type](#port-type) it belongs to. The bus follows from the port of each LRU |
| `pins.use` | text | no | A word such as Power, where it belongs to no port |

### Described discrete

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-IFC-0001-H2` |
| `name` | text | yes | For people |
| `configurable` | list of text | yes | As for a connector |
| `port` | text, not empty | yes | ID of the port type |
| `side` | `source` or `receiver` | yes | Whether it drives the wire or reads it |
| `modes` | list of objects | yes | The ways it can be set up. At least one |
| `modes.id` | text, not empty | yes | `ICD-IFC-0001-H2-M1` |
| `modes.name` | text | yes | For people |
| `modes.rows` | list of pairs of text | yes | Label and value, as `source` or `receiver` of a [discrete link](#discrete-link) |
| `wires` | list of [described wires](#described-wire) | yes | Its wires |

### Described wire

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-IFC-0001-H2-W1` |
| `name` | text | yes | For people |
| `activeState` | `Ground` or `Open` | no | State that means true. That of the source counts |
| `unpowered` | `Ground` or `Open` | no | State when the device has no power |
| `contact` | object | no | Where it is on the device |
| `contact.connector` | text, not empty | yes | ID of the described connector. Required inside `contact` |
| `contact.pin` | text | yes | The contact. Required inside `contact` |

### Described analog end

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-IFC-0001-H3` |
| `name` | text | yes | For people |
| `configurable` | list of text | yes | As for a connector |
| `port` | text, not empty | yes | ID of the port type |
| `side` | `source` or `receiver` | yes | Whether it drives the wires or reads them |
| `modes` | list of objects | yes | The ways it can be set up. At least one |
| `modes.id` | text, not empty | yes | `ICD-IFC-0001-H3-M1` |
| `modes.name` | text | yes | For people |
| `modes.quantity` | `voltage` or `current` | yes | As in an [analog channel](#analog-channel) |
| `modes.end` | object | yes | The fields of an [analog source end](#analog-source-end) or an [analog receiver end](#analog-receiver-end), without `device`, `port` and `description`. `pins.connector` is the ID of the described connector |
| `modes.scaling` | object | no | The `scaling` of a channel, with `signalId`: it counts only for that signal. Only at a source |

### Hardware use

What one device has of the hardware of its description. The whole values are not stored with the device: they are worked out from the description, and from what is set here.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `of` | text, not empty | yes | ID of the described connector, discrete or analog end, in the revision that the device names |
| `mode` | text, not empty | no | ID of the mode. A connector has none |
| `own` | list of objects | no | What this device has different |
| `own.field` | text, not empty | yes | The field. It has to be in `configurable` |
| `own.value` | anything | yes | The value, as the field has it. `null` where it is not stated here |
| `own.reason` | text | yes | Why. Not empty |

Fields are named so: `type`, `gender` and `pins.5.name` (or `port`, `use`, `direction`) of a connector; the label of a row, and `W1.activeState` or `W1.unpowered` for a wire, of a discrete; `quantity`, `scaling` and the fields of an end, such as `range`, `errors.offset` or `filter.cutoffHz`, of an analog end.

A use whose part is not in the revision, and an own value that is not allowed, has no reason or cannot stand in its field, open and are errors in Checks. Scripts and queries see what is stored: read the description as well where a record has a use.

## `blocks/`

The software as blocks. A block without a `parent` is one program, and the others are inside another block. The file has the ID of the block as its name. The folder is there only in a project that has a block, and brings it to [version 7](#version-7). The page [software blocks](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/software-blocks.md) says what the fields mean in the program.

```json
{
  "block": {
    "id": "ICD-BLK-100003",
    "name": "monitor",
    "kind": "logic",
    "parent": "ICD-BLK-100001",
    "rateHz": 25, "startStep": 2,
    "ports": [
      {
        "id": "ICD-BLK-100003-P100001",
        "name": "value", "place": 1, "direction": "in", "type": { "base": "double", "unit": "ft" }, "from": "ICD-BLK-100002-P100002", "delayed": true, "rateChange": true
      },
      {
        "id": "ICD-BLK-100003-P100002",
        "name": "alarm", "place": 2, "direction": "out", "type": { "base": "bool" }, "from": "ICD-BLK-100003-E100002"
      }
    ],
    "logic": {
      "elements": [
        {
          "id": "ICD-BLK-100003-E100001", "description": "From the flight test.",
          "name": "too_high", "kind": "compare", "op": ">", "value": ["50"], "type": { "base": "double", "unit": "ft" }, "from": { "1": "ICD-BLK-100003-P100001" }
        },
        {
          "id": "ICD-BLK-100003-E100002",
          "kind": "on-delay", "time": { "value": 2, "unit": "s" }, "from": { "1": "ICD-BLK-100003-E100001" }
        }
      ]
    }
  }
}
```

- **Every list is sorted by ID**, and the workbench sorts it when it reads the folder. An order that means something is a number: `place` of a port, `order` of a block or a transition. So there is no `place` beside `block`, as in the other folders. Two people who each add a port often add it at different places of the file, as the IDs are random.
- **Of a port, an element and every other entry of a list, the ID is on one line and all else on the next**. The `description` of a port, state, transition or element is on the line of its ID. On one line are also fields of the block that are one value together, as `rateHz` and `startStep` above. Git merges line by line. It would otherwise take half of a value from each of two people, or give a new port what somebody changed in the one that was there before. A script keeps these lines. A file with other line breaks opens as well.
- Who last changed a block is in [`people.json`](#peoplejson), not in the file.
- A reference is an ID, never a name. Only the text of a chart, `value` and `condition`, has names of ports in it.

### Software block

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-BLK-100003`, with six digits |
| `name` | text | yes | A C++ name, one under each parent |
| `kind` | `parent`, `code`, `chart`, `logic` | yes | It holds other blocks, is written by hand, or is drawn as a chart or as logic |
| `description` | text | no |  |
| `parent` | text, not empty | no | ID of the block that it is inside |
| `lrus` | list of text | no | Of a block without a parent: IDs of the devices that run it |
| `rateHz` | number | no | More than 0. Without it the rate of the parent |
| `startStep` | number | no | The step of the parent at which it runs first. A whole number, 1 or more. Without it 1 |
| `order` | number | no | When it runs among its neighbours. Without it, as the lines ask |
| `ports` | list of [block ports](#block-port) | yes | May be empty |
| `source` | [block source](#block-source) | no | Of a code block |
| `chart` | [chart](#chart) | no | Of a chart block |
| `logic` | [logic diagram](#logic-diagram) | no | Of a logic block |
| `lowLevel` | list of [block requirements](#block-requirement) | no | Low-level requirements that it owns |
| `highLevel` | list of [block requirements](#block-requirement) | no | High-level requirements that it has a part in |

### Block port

A line between blocks is no record. It is the field `from` of the port that receives the value.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | The ID of the block with `-P` and six digits |
| `name` | text | yes | A C++ name, one in each block. Of an out port the name of the signal |
| `description` | text | no | Why it is as it is |
| `place` | number | yes | The order on screen and in code. Of two with the same number the lower ID comes first |
| `direction` | `in` or `out` | yes |  |
| `type` | [data type](#data-type) | no | Without it, not set yet. A call port has none |
| `from` | text, not empty | no | The line: ID of the port, or of the element of logic, that the value comes from |
| `calls` | text, not empty | no | The line of a call port: ID of the next port on the way to the function |
| `call` | [call signature](#call-signature) | no | Makes it a call port. `out` calls, `in` provides the function |
| `optional` | `true` | no | Of an in port: it may have no line |
| `delayed` | `true` | no | Of an in port: it reads the value of the last step |
| `rateChange` | `true` | no | Of an in port: its line may join two rates |
| `passesOn` | text, not empty | no | Of an out port of a code block: ID of the in port that it hands on unchanged |
| `initial` | text | no | The value before the first step, or without a line. Of an enumeration the ID of a value |
| `icd` | list of [port bindings](#port-binding) | no | Of a block without a parent: what of the ICD the port is |

### Data type

| Field | Type | Required | Meaning |
|---|---|---|---|
| `base` | text | yes | `bool`, `int8` to `int64`, `uint8` to `uint64`, `float`, `double`, or the ID of a [type](#block-type) |
| `length` | number | no | Makes it an array of so many |
| `unit` | text | no | Such as `deg` |

### Block source

| Field | Type | Required | Meaning |
|---|---|---|---|
| `form` | `function` or `class` | yes |  |
| `path` | text | no | The file, from `sourceRoot` on, with `/` |
| `symbol` | text | no | Of a class its full name |
| `target` | text | no | Bazel label of the library with it |

### Call signature

| Field | Type | Required | Meaning |
|---|---|---|---|
| `parameters` | list of [call parameters](#call-parameter) | yes | May be empty |
| `returns` | [data type](#data-type) | no | Without it nothing comes back |

### Call parameter

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | The ID of the port with `-A` and six digits |
| `name` | text | yes |  |
| `place` | number | yes | The order in the call |
| `type` | [data type](#data-type) | yes |  |
| `direction` | `in` or `out` | yes |  |

### Port binding

It has a `signal` or a `discrete`. When that, the message or the device is deleted, the workbench takes the binding out.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | The ID of the port with `-B` and six digits |
| `lru` | text, not empty | no | ID of a device. Without it, the same for all that run the block |
| `signal` | text, not empty | no | ID of a signal |
| `message` | text, not empty | no | ID of the message, where it must be a certain one |
| `discrete` | text, not empty | no | ID of a discrete |

### Block requirement

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | As the requirements tool has it |
| `title` | text | no |  |
| `url` | text | no |  |

### Chart

| Field | Type | Required | Meaning |
|---|---|---|---|
| `start` | text, not empty | no | ID of the state that it starts in |
| `states` | list of [chart states](#chart-state) | yes | May be empty |
| `transitions` | list of [chart transitions](#chart-transition) | yes | May be empty |

### Chart state

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | The ID of the block with `-S` and six digits |
| `name` | text | yes |  |
| `description` | text | no | Why it is as it is |
| `outer` | text, not empty | no | ID of the state around it |
| `start` | text, not empty | no | ID of the state inside it that it starts in |
| `entry` | list of [chart actions](#chart-action) | no | What is done when it is entered |
| `during` | list of [chart actions](#chart-action) | no | What is done in each step while it stays |
| `exit` | list of [chart actions](#chart-action) | no | What is done when it is left |

### Chart action

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | The ID of the state with `-A` and six digits |
| `port` | text, not empty | yes | ID of the port of the same block that is set |
| `value` | text | yes | As typed |
| `unit` | text | no | The unit in which the numbers in `value` were typed |

### Chart transition

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | The ID of the block with `-T` and six digits |
| `description` | text | no | Why it is as it is |
| `from` | text, not empty | yes | ID of a state |
| `to` | text, not empty | yes | ID of a state |
| `condition` | text | no | As typed. Without it always true |
| `units` | object | no | By the ID of a port, the unit in which the numbers beside it in `condition` were typed |
| `order` | number | yes | Which one is looked at first, of those that leave one state |

### Logic diagram

| Field | Type | Required | Meaning |
|---|---|---|---|
| `elements` | list of [logic elements](#logic-element) | yes | May be empty |

### Logic element

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | The ID of the block with `-E` and six digits |
| `name` | text | no |  |
| `description` | text | no | Why it is as it is |
| `kind` | text, not empty | yes | Such as `AND`, `compare`, `latch` or `on-delay`. A kind that is not known is kept |
| `from` | object | no | Its lines: by the number of the in port, from `1`, the ID of a port of the block or of an element |
| `inputs` | number | no | Of a gate: how many in ports it has |
| `op` | `==`, `!=`, `<`, `<=`, `>`, `>=` | no | Of `compare` |
| `value` | list of text | no | Of `constant`, `multiply` and `compare`: one entry, or one for each element of an array |
| `tolerance` | text | no | Of `compare` |
| `type` | [data type](#data-type) | no | What the number is, with its unit |
| `start` | text | no | Of `unit-delay` and `latch`: the value before the first step |
| `wins` | `reset` or `set` | no | Of `latch`. Without it `reset` |
| `edge` | `rising`, `falling` or `both` | no | Of `edge` |
| `time` | object | no | Of `on-delay` and `off-delay` |
| `time.value` | number | yes |  |
| `time.unit` | `ms` or `s` | yes |  |

## `block-types/`

The types of blocks that are not basic ones: structs, enumerations, and types that only hand-written code knows. The file has the ID of the type as its name.

```json
{
  "type": {
    "id": "ICD-BTY-100002",
    "name": "Mode",
    "kind": "enum",
    "base": "uint8",
    "values": [
      {
        "id": "ICD-BTY-100002-V100001",
        "name": "Standby", "number": "0",
        "place": 1
      },
      {
        "id": "ICD-BTY-100002-V100002",
        "name": "Active", "number": "1",
        "place": 2,
        "description": "In use"
      }
    ]
  }
}
```

### Block type

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-BTY-100002`, with six digits |
| `name` | text | yes | A C++ name, one in the project |
| `kind` | `struct`, `enum` or `opaque` | yes | What is in an `opaque` one is not known |
| `description` | text | no |  |
| `members` | list of [block type members](#block-type-member) | no | Of a struct |
| `base` | text | no | Of an enumeration: what it is stored as, `int8` to `uint64` |
| `values` | list of [block enum values](#block-enum-value) | no | Of an enumeration |
| `header` | text | no | The type is there in code already: what to include. An opaque one such as `void*` needs none |
| `cppName` | text | no | Its full C++ name |
| `target` | text | no | Bazel label of the library with the header |
| `initial` | text | no | A C++ expression for its first value. Without it `T{}` |

### Block type member

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | The ID of the type with `-M` and six digits |
| `name` | text | yes |  |
| `place` | number | yes | The order in the struct |
| `type` | [data type](#data-type) | yes |  |
| `initial` | text | no |  |

### Block enum value

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | The ID of the type with `-V` and six digits |
| `name` | text | yes |  |
| `place` | number | yes | The order on screen and in code |
| `number` | text | yes | A whole number, as text |
| `description` | text | no |  |

## `block-places.json`

Where the blocks are drawn. It is no part of the design: it is in no commit and no release, and moving a block needs no approval.

```json
{
  "ICD-BLK-100001/ICD-BLK-100002":
    { "x": 40, "y": 40 },
  "ICD-BLK-100001/ICD-BLK-100003":
    { "x": 360, "y": 40 },
  "ICD-BLK-100003/ICD-BLK-100003-E100001":
    { "x": 20, "y": 30 },
  "~end": null
}
```

Each entry goes by the block that is drawn inside, and what is drawn in it. It has a line for the key and one for the place, so that branches which move two blocks merge by themselves. The last line is always `"~end": null`. Where two branches moved one block, the later entry counts as a whole. The workbench reads the file also with the lines of Git in it, and the next save writes it properly. A file that cannot be read never keeps the project closed: the blocks are arranged anew.

### Block places

How the workbench holds them: the places inside one block.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | ID of the block that is drawn inside |
| `at` | object | yes | By the ID of what is drawn in it, its `x` and `y` |

## `unplaced.json`

What belongs to no message, from older or damaged data. It is kept, because the checksums of old commits cover it, and reported on the Checks screen where it means something. The file is absent when there is nothing.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `roles` | list of [unplaced roles](#unplaced-role) | no | Roles for a message that is gone, and empty ones |
| `realizations` | list | no | Realizations of a message that is gone, as in [`messages/`](#messages) |

```json
{ "roles": [{ "messageId": "ICD-MSG-0999", "device": "ICD-DEV-0004", "role": "S" }] }
```

### Unplaced role

| Field | Type | Required | Meaning |
|---|---|---|---|
| `messageId` | text | yes | ID the message had |
| `device` | text | no | ID of the device. Absent when nobody had a role |
| `role` | text | no | `P` for a publisher, `S` for a subscriber |

## `buses.json`

A list of buses and point-to-point links.

```json
[
  {
    "name": "CAN-A",
    "id": "ICD-BUS-0001",
    "protocol": "CAN",
    "kind": "CAN, 500 kbit/s",
    "bitRate": 500000,
    "loadLimitPct": 50,
    "color": "#6cb0ff",
    "fill": "#243a55",
    "diagram": { "kind": "bar", "x": 128, "y": 376, "w": 912 },
    "settings": [["Bit rate", "500 kbit/s"], ["Identifier length", "11-bit"], ["Variant", "Classic CAN 2.0"], ["Load limit", "50%"]],
    "code": "CAN-A"
  }
]
```

### Bus

| Field | Type | Required | Meaning |
|---|---|---|---|
| `name` | text, not empty | yes | Short name, unique: `CAN-A` |
| `id` | text, not empty | yes | `ICD-BUS-0001`. Permanent. Ports, realizations and discrete links refer to the bus by it |
| `code` | text | no | What IDs of requirements call it: `CAN-A`. Set once and never changed, also when the name is. Unique among buses. Leave it out for a new one, and it is given a code that no other bus ever had |
| `kept` | object | no | A value that an older folder had under `code`, and that meant something else |
| `protocol` | text, not empty | yes | `CAN`, `CAN FD`, `ARINC 429`, `Ethernet`, `RS-422`, `FlexRay`, `Discrete` or `Analog`, or the `name` of a [bus type](#bus-type) of this project. Any other name is kept, shown as an unknown bus type and listed on the Checks screen. An `Analog` bus is a link that carries voltages or currents: it has no `bitRate`, no `loadLimitPct` and no settings |
| `kind` | text | yes | One line about it: "CAN, 500 kbit/s" |
| `bitRate` | number | no | In bit/s. Above zero. Load and timing use this one, not the text in `settings`. Keep the two in step |
| `loadLimitPct` | number | no | Highest acceptable load, in percent. Above zero |
| `settings` | list of pairs of text | yes | Label and value, in the order shown. See below |
| `draft` | true or false | no | Not settled yet |
| `color` | text | yes | CSS colour of its lines and text |
| `fill` | text | yes | CSS colour of its background |
| `diagram` | object | yes | How the Topology diagram draws it |
| `diagram.kind` | `bar`, `link` or `stub` | yes | A shared bus, a line between two devices, or a bus with nothing on it yet |
| `diagram.x` | number | no | Left edge, for `bar` and `stub` |
| `diagram.y` | number | no | Top edge, for `bar` and `stub` |
| `diagram.w` | number | no | Width, for `bar` and `stub` |
| `diagram.route` | `over` or `straight` | no | Path of the line, for `link` |

A bus may have any settings. These are read, because the length of a frame on the wire depends on them. One that is absent has its usual value, or, where the table says not known, has the same effect as one that cannot be read. One that cannot be read stops load and timing from being worked out for that bus.

| Protocol | Setting | Read as | When absent |
|---|---|---|---|
| CAN | `Identifier length` | `11-bit` or `29-bit` | 11-bit |
| CAN | `Variant` | `Classic CAN 2.0` | Classic |
| CAN FD | `Data bit rate` | a speed no lower than the bit rate. `Not set` is the text for one nobody has given | not known |
| CAN FD | `Identifier length` | `11-bit` or `29-bit` | 11-bit |
| CAN FD | `Frame format` | `ISO 11898-1`. `Non-ISO` is kept, and not modelled | ISO |
| ARINC 429 | `Minimum word gap` | bit times, 4 or more | 4 |
| Ethernet | `Transport` | `UDP over IPv4` or `UDP over IPv6` | IPv4 |
| Ethernet | `VLAN` | `None`, `802.1Q` or `802.1ad` | None |
| Ethernet | `MTU` | bytes | 1500 |
| RS-422 | `Data bits` | 5 to 9 | 8 |
| RS-422 | `Parity` | `None`, `Even`, `Odd`, `Mark` or `Space` | None |
| RS-422 | `Stop bits` | 1, 1.5 or 2 | 1 |
| FlexRay | `Cycle time` | with a unit, up to 16 ms: `5 ms` | not known |
| FlexRay | `Static slots` | 2 to 1023 | not known |
| FlexRay | `Static slot length` | with a unit: `50 µs` | not known |
| FlexRay | `Payload length` | of every static frame, 0 to 127 words, or in bytes: `16 words` | not known |
| FlexRay | `Channels` | `A`, `B` or `A and B` | not known |

The speed is `Bit rate` on CAN, CAN FD and FlexRay, `Speed` on ARINC 429 and Ethernet, and `Baud rate` on RS-422.

## `software/`

One file for each device that has flight software variables, named by the ID of the device: `ICD-DEV-0004.json`. A device whose ID does not look like that has a file named `x-` and 24 digits made from the ID. The name goes by the ID, so a device that is renamed keeps its file, and variables of a device that is gone keep theirs.

```json
{ "mappings": [
{ "place": 0, "mapping": { "device": "ICD-DEV-0004", "signalId": "ICD-SIG-0611", "variable": "adc_in.cas_mps", "type": "float32", "unit": "m/s", "requirement": "SRS-FCC-0457", "simulation": "sim/adc1/cas_kt" } },
{ "place": 1, "mapping": { "device": "ICD-DEV-0004", "signalId": "ICD-SIG-0612", "variable": "adc_in.mach", "type": "float32", "requirement": "" }, "changed": { "by": "A. Engineer", "at": "2026-01-15T09:30:00.000Z" } }
] }
```

Each variable has a line, sorted by signal, source and path, so two people who add variables to one device seldom touch the same line. Two who add them to different devices touch different files.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `place` | number | yes | Gives the order among the variables of all devices, as `place` does for [devices](#devices) |
| `mapping` | [software mapping](#software-mapping) | yes | The variable. Its `device` has to be the one the file is named after |
| `changed` | [last change](#last-change) | no | Who changed it last, and when. Absent in `committed/` |

A software mapping says where one device keeps one signal, and which of its software requirements covers it. There is at most one for a device, signal, source and path.

It can also be for a [discrete](#discretesjson), at the device that sets it or at the one that reads it. Then it has `device`, `discreteId`, `variable` and, where there is one, `simulation`, and none of the other fields: a discrete is no signal, comes on no frame, and is a boolean by itself. Any other field in it is refused, with the reason. There is at most one for a device and discrete. The first one brings the folder to [version 6](#version-6).

### Software mapping

| Field | Type | Required | Meaning |
|---|---|---|---|
| `device` | text, not empty | yes | ID of the device |
| `signalId` | text, not empty | yes | ID of the signal. Left out only where there is a `discreteId` |
| `discreteId` | text, not empty | no | ID of the discrete, in place of `signalId`, `subscriptionId`, the path, `type`, `unit` and `requirement`. Without "\|" |
| `variable` | text | yes | Name of the variable. Empty while there is none |
| `type` | text | yes | Its type in that software. Free text. Left out where there is a `discreteId` |
| `unit` | text | no | What the variable is in, such as `m/s`. Without one it is in the unit of the signal. It has to be one that the unit of the signal can be converted to |
| `requirement` | text | yes | ID of the software requirement. Empty while there is none. Left out where there is a `discreteId` |
| `simulation` | text | no | Name of the signal in the simulation that stands in for the variable |
| `subscriptionId` | text | no | ID of the [subscription](#subscription) that the variable is for, where the device receives the signal from several LRUs, and wherever a received one has a `frameId` |
| `frameId` | text | no | ID of the frame, such as `ICD-PHY-0301-F1`, or of the analog channel, such as `ICD-PHY-0308-A1`, on which the value goes over the wire. Absent where the variable was entered before there were paths: it is then for the LRU, signal and source |
| `port` | text | no | ID of the [port](#port) at which the LRU receives that frame, such as `P1`. Needed for a received value with a `frameId`, and absent for a sent one |
| `unassigned` | `true` | no | In place of `frameId`: the variable belongs to no path until a person gives it one |

## `discretes.json`

A list with an entry per link of single wires between two devices.

```json
[
  {
    "bus": "ICD-BUS-0005",
    "from": "ICD-DEV-0004",
    "to": "ICD-DEV-0005",
    "discretes": [
      { "id": "ICD-DSC-0001", "name": "[Channel A Healthy]", "type": "Open / ground", "activeState": "Ground", "unpoweredSource": "Open", "pins": "J4-1 to J4-1", "trueLabel": "Healthy", "falseLabel": "Not healthy" }
    ],
    "source": [["Output", "Switch to ground"], ["Maximum sink current", ""]],
    "receiver": [["Input", "Pulled up internally"], ["Debounce", ""]]
  }
]
```

### Discrete link

| Field | Type | Required | Meaning |
|---|---|---|---|
| `bus` | text, not empty | yes | ID of a bus with protocol `Discrete` |
| `from` | text | yes | ID of the device that drives it |
| `to` | text | yes | ID of the device that reads it |
| `discretes` | list of [discretes](#discrete) | yes | One for each wire |
| `source` | list of pairs of text | yes | Label and value for the driving end. An empty value is not set yet |
| `receiver` | list of pairs of text | yes | The same for the reading end |
| `sourceUse` | [hardware use](#hardware-use) | no | The description of the driving device says `source`, and the list here is empty |
| `receiverUse` | [hardware use](#hardware-use) | no | The same for the reading end |

### Discrete

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-DSC-0001` |
| `name` | text | yes | In square brackets, as for a signal |
| `type` | text | yes | "Open / ground" |
| `activeState` | `Ground` or `Open` | yes | State that means true |
| `unpoweredSource` | `Ground` or `Open` | yes | State when the driving device has no power |
| `pins` | text | yes | "J4-1 to J4-1" |
| `trueLabel` | text | yes | What true means |
| `falseLabel` | text | yes | What false means |
| `fromWire` | text, not empty | no | ID of the [described wire](#described-wire) of the driving device. What that says of `activeState` and `unpoweredSource` is not here then |
| `toWire` | text, not empty | no | ID of the described wire of the reading device |

## `connectors.json`

| Field | Type | Required | Meaning |
|---|---|---|---|
| `connectors` | list of [connectors](#connector) | yes | Connectors on the devices |
| `connectorTypes` | list of [connector types](#connector-type) | yes | Types this project adds to the built-in library of D-sub and D38999 connectors |

```json
{
  "connectors": [
    {
      "dev": "ICD-DEV-0004",
      "ref": "J1",
      "type": "DE-9",
      "gender": "pin",
      "pins": {
        "1": ["CAN1_H", "ICD-BUS-0001", "In / out", "Twisted pair, 120 Ω", "{ICD-BUS-0001} stub, high"],
        "6": ["PWR_IN", "Power", "In", "", ""]
      }
    }
  ],
  "connectorTypes": []
}
```

### Connector

| Field | Type | Required | Meaning |
|---|---|---|---|
| `dev` | text, not empty | yes | ID of the device |
| `ref` | text, not empty | yes | Reference on the device: `J1`. Unique within the device |
| `type` | text | yes | ID of a connector type, built in or from `connectorTypes` |
| `gender` | `pin` or `socket` | yes | Contacts on the device side |
| `pins` | object by pin label | yes | Each pin is a list of exactly five texts: signal name, interface (the ID of a bus, or a word such as Power), direction, wire, where it goes |
| `use` | [hardware use](#hardware-use) | no | The description says what the connector is. `type` and `gender` are not here then, and the first three texts of each pin that it has are empty |

### Connector type

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | What `type` of a connector refers to |
| `label` | text | yes | Name on screen |
| `family` | `D-sub`, `D38999` or `Custom` | yes | Group in the list |
| `standard` | text | yes | Standard it follows |
| `shape` | `D`, `round` or `rect` | yes | Outline of the face |
| `rows` | list of numbers | yes | Contacts in each row. For `round`, in each ring from the outside in |
| `labels` | `numbers`, `letters` or `list` | yes | How contacts are labelled |
| `list` | list of text | no | The labels, when `labels` is `list` |

## `removed/`

What was taken out of the project. An ID is never given out twice, and one that was removed before it was ever committed is known only from here. Each file holds what one save removed. All of them count together, and one ID may be in several.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `ids` | object of text by ID | no | IDs of records (definitions and descriptions too), frames and channels that were removed, each with what it was. An entry such as `code/ICD-DEV-0009` holds the `code` of a device or bus that was removed |
| `changed` | object of [last changes](#last-change) by record | no | Who removed a record that had a file of its own, as `devices/ICD-DEV-0009`, or a variable, as `mappings/ICD-DEV-0004|ICD-SIG-0611`. For a record of a list that is in [`people.json`](#peoplejson) |

```json
{
  "ids": {
    "ICD-PHY-0308": "AirData_Rates on A429-TX3"
  }
}
```

A file here is written once and never changed, and its name is made from its content: the first 24 digits of the SHA-256 of its text. So two branches that each remove something add two files, and Git merges them. When there are more than 40, the next save puts the small ones together in a new file. A script that removes a record adds a file with a name of its own in this form, 24 digits from 0 to f. Never remove an entry.

Where one branch removed a record and the other changed it, Git stops at the file of that record. It leaves the changed file there without a mark in it, so `git add` keeps the record. The workbench then names the record on opening, until the next save, with what belongs to it and is still removed. [A project in Git](git.md#one-branch-removed-a-message-and-the-other-edited-it) says how to bring that back.

## `history/`

One file for each commit, and `earlier.json`. Written by the workbench. Read them as you like, and leave the writing to the Changes screen.

A commit is in the file with its `id` as the name. If a script made the commit and its `id` is not 24 hex digits, the name is `x-` and the first 24 digits of the SHA-256 of the `id`. A file is written once and **never changes**, so two Git branches add two files, and Git has nothing to settle.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `sum` | text | yes | SHA-256 of the rest of the text: all that follows this line, with line ends as a single line feed. The workbench warns when it does not match |
| `commit` | a [revision](#revision) | yes | The commit |

```json
{
  "sum": "45afb9d97287f3e9db44e51458023d312bf68f8bbfc017826a0741b11ffa4e05",
  "commit": {
    "rev": "r119",
    "id": "5f0c2a9d41e7b83c6d1f0e92",
    "parents": ["a37c5e1f8b2d4c6097e1f3a5"],
    "format": 2,
    "message": "Send AirData_Status at 100 Hz, to meet its specified delay",
    "author": "A. Engineer",
    "date": "2026-01-15T09:30:00.000Z",
    "request": "CR-204",
    "changes": [{ "path": ["realizations", "ICD-PHY-0301", "frames", "ICD-PHY-0301-F1", "rateHz"], "before": 50, "after": 100 }]
  }
}
```

`earlier.json` is always there. It holds the commits from before each one said what it was made on, newest first, in a list called `commits` in place of `commit`. They have only their place in that list, so they stay together. In a new project the list is empty.

A folder has no order that means anything. A commit comes after those it was made on. Where that leaves a choice, as after two branches were merged, the earlier `date` comes first, then the lower `id`. Every computer shows the same order.

### Revision

| Field | Type | Required | Meaning |
|---|---|---|---|
| `rev` | text, not empty | yes | Label for people: `r` and a number, one higher than the last. Two people can both make an `r120`, so it does not identify the commit |
| `id` | text, not empty | no | What identifies the commit. Absent on commits from before this was kept |
| `parents` | list of text | no | IDs of the commits it was made on. Several when it is the first after two lines were combined |
| `format` | number | no | The form that `changes` and `design` are about. 4: that of this page, also in a folder of format 5 or 6, which only sorts the variables into other files. 2: devices and buses are referred to by ID, and messages are as in a [design before format 4](#design). Absent on a commit from before, which names them. See [old names](#old-names) |
| `design` | text | no | SHA-256 of the committed design it left behind |
| `message` | text | yes | What changed and why |
| `author` | text | no | Who committed it: a recorded name, not proof of identity. Absent on old commits, which read "Not recorded" |
| `date` | text | no | ISO 8601 date and time |
| `request` | text | no | Change request it answers |
| `changes` | list of [field changes](#field-change) | no | Exactly what it changed. Absent on commits from before this was kept |

### Field change

| Field | Type | Required | Meaning |
|---|---|---|---|
| `path` | list of text | yes | The way to the value: collection, then the key of the record, then field names. Records in a list go by their ID, or by what makes them unique (`ICD-DEV-0004|ICD-SIG-0611` for a software mapping) |
| `before` | any value | no | Absent when it was added |
| `after` | any value | no | Absent when it was removed |
| `prev` | text | no | For a record that was added or removed: the key of the one before it in the list, or empty for the first |

## `baselines/`

One file for each release, written once and never changed. The name is made from the label: what every disk takes of it, in lower case, and the first 12 digits of the SHA-256 of the label. So `Rev A` and `rev a` have two files, on Windows and macOS too.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `sum` | text | yes | As in [`history/`](#history) |
| `release` | a [baseline](#baseline) | yes | The release, without its `state`, which is in [`project.json`](#listed-release) |

### Baseline

| Field | Type | Required | Meaning |
|---|---|---|---|
| `label` | text, not empty | yes | `2.3`. Never reused |
| `state` | `Released` or `Superseded` | yes | Only the latest is `Released`. In the folder it is not in the file of the release but in [`project.json`](#listed-release) |
| `date` | text | no | ISO 8601 date and time |
| `id` | text | no | Label, revision and the start of the checksum |
| `revision` | text | no | `rev` of the commit it was made from |
| `actor` | text | no | Who released it: a recorded name. Absent on old releases |
| `checksum` | text | no | SHA-256 of `snapshot`, as it was stored at the release. Exports are refused when it does not match |
| `format` | number | no | The form of `snapshot`, as for a [commit](#revision). A release is never rewritten in a newer form |
| `generator` | text | no | Version of the workbench that made it |
| `validation` | object | no | How the checks stood |
| `validation.errors` | number | yes | Always 0 on a release. Required inside `validation` |
| `validation.warnings` | number | yes | Open warnings. Required inside `validation` |
| `validation.unassessed` | number | no | What could not be judged |
| `validation.accepted` | number | no | Accepted warnings. When absent, `warnings` counts every warning |
| `validation.reopened` | number | no | Open warnings that had been accepted on other evidence |
| `validation.decisions` | list of [dispositions](#disposition) | no | The accepted warnings, copied |
| `approvals` | object | no | Who had approved the released design. Absent on releases from before this was kept |
| `approvals.given` | list of [approval records](#approval-record) | yes | Approvals that counted, copied. Required inside `approvals` |
| `approvals.missing` | list of text | yes | Roles asked for that had not approved. Required inside `approvals` |
| `policy` | object | no | The [release policy](#release-policyjson) it was released by. Absent on a release without one, as are `evaluation` and `checked` |
| `policy.number` | number | yes | The `number` of the policy at that time. Required inside `policy` |
| `policy.checksum` | text | yes | SHA-256 of `policy.effective`. Required inside `policy` |
| `policy.effective` | object | yes | What it was judged by: the fields of the policy without `number`, with `approvals`, the names asked for, and `selfApproval`, `null` in a project that is not governed. Required inside `policy` |
| `evaluation` | object | no | What was found by that policy: `policy`, `candidate`, `base` (the release before), `result` and `reasons`, each with a `key` that stays the same when something is renamed |
| `checked` | [second check](#checked) or `null` | no | The second check of a governed release. `null` where none was asked for |
| `snapshot` | object | no | The released design, by collection. With `format` 4 it holds `definitions`, `interfaces`, `devices`, `messages`, `subscriptions`, `realizations` and `unplaced`, each a list of the records alone, and the lists of the other files. An older one is a [design](#design). Without it, nothing can be exported |

### Checked

The second check that a release of a governed project rests on. The server writes it. In a folder, or in a release from before the project was governed, it is only what somebody wrote, and the program says that it is not verified.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `name` | text | yes | The account that checked it |
| `date` | text | yes | ISO 8601 date and time of the check |
| `version` | text | yes | Version of the checker, as it said of itself |
| `sha256` | text | yes | SHA-256 of the file of the checker, as it said of itself |
| `event` | number | yes | The number of the check in the audit history |

## `committed/`

The design as last committed, as the workbench last wrote it: `committed/signals.json` holds the signals in the form of [`signals.json`](#signalsjson), and `committed/devices/ICD-DEV-0004.json` a device, and so on for every file that holds a part of the design. `changed` is left out there. `committed/project.json` holds the sampling methods, device types and bus types. There is no `committed/people.json`.

When all is committed, each of these files has the same content as the one of its name beside the folder, but for `changed`. That helps when Git stops at one: settle both the same way.

### Design

What `snapshot` of a baseline from before format 4 holds: the design by collection, with each message whole.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `signals` | as [`signals.json`](#signalsjson) | yes | |
| `subsystems` | as [`subsystems.json`](#subsystemsjson) | yes | |
| `messages` | list of [messages](#message) | yes | |
| `devices` | list of [devices](#device) | yes | |
| `buses` | as [`buses.json`](#busesjson) | yes | |
| `realizations` | list of [realizations](#realization), with whole frames | yes | |
| `roles` | object | yes | An entry for each message ID, and in it one for each device ID: `P` when the device publishes the message, `S` when it subscribes |
| `mappings` | list of [software mappings](#software-mapping) | yes | |
| `discreteLinks` | as [`discretes.json`](#discretesjson) | yes | |
| `connectors` | as in [`connectors.json`](#connectorsjson) | yes | |
| `connectorTypes` | as in [`connectors.json`](#connectorsjson) | yes | |
| `samplingMethods` | as in [`project.json`](#projectjson) | no | |
| `deviceTypes` | as in [`project.json`](#projectjson) | no | |
| `busTypes` | as in [`project.json`](#projectjson) | no | |
| `requirementIds` | as in [`project.json`](#projectjson) | no | A baseline without it goes on giving the IDs it gave |
| `sourceNeeds` | list of [source needs](#source-need) | no | |
| `blocks` | list of [software blocks](#software-block) | no | |
| `blockTypes` | list of [block types](#block-type) | no | |

### Message

Only in the snapshot of a baseline from before format 4. Now its [definition](#definition-revision) says this.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text, not empty | yes | `ICD-MSG-0142` |
| `name` | text | yes | `AirData_Status`. Also used in generated code |
| `subsystemId` | text | yes | ID of a subsystem |
| `description` | text | no | What it is for |
| `signalIds` | list of text | yes | IDs of its signals. A signal may be in several messages |
| `requirements` | list of [requirements](#requirement) | yes | May be empty |

## `people.json`

Who last changed each record of a list, and when. A record with a file of its own has this in the file, under `changed`. An object of [last changes](#last-change) by collection and key, such as `signals/ICD-SIG-0611` or `buses/ICD-BUS-0001`. A value that is not a list goes by its own name, such as `missingApprovals`. The file may be absent.

The workbench writes it on every save, and marks only what that save changed. There is one entry for each record, not a log, so the file does not grow with every save. Commits, releases and decisions hold a name of their own, in their own files and in `project.json`. The commit message being written is not marked.

The name comes from the person's own settings. It is **recorded, not proven**: anyone who can edit the files can write any name. It is never an email address.

```json
{
  "missingApprovals":
    {"by":"A. Engineer","at":"2026-01-15T09:30:00.000Z","content":"3f0c9a1e77b2"},
  "signals/ICD-SIG-0611":
    {"by":"A. Engineer","at":"2026-01-15T09:30:00.000Z","content":"c51d20e9f4a8"},
  "signals/ICD-SIG-0612":
    null,
  "signals/ICD-SIG-0699":
    {"by":"B. Reviewer","at":"2026-01-16T14:05:00.000Z"},
  "~end": null
}
```

Every record of a list has a place from the start, with `null` in it until somebody changes the record. The key is on one line and the entry on the next, sorted by key. So two people who change two records change two lines that are apart, and Git merges them, also for neighbours. The last line is there so that no other line ever gains or loses a comma.

Git still stops where both changed one record, or both added records that come next to each other here. There is nothing to choose: the workbench reads this one file with the markers of an unfinished merge in it, or with the comma missing that Git's `merge=union` can lose. It takes the later entry for a record that is there twice, and writes the file properly when it next saves a change. For Git, mark it as settled with `git add people.json`. The form with one line for each entry, from before format 3, is read too.

A script need not write this file. When it changes a record, `content` no longer matches, and the workbench shows "Not recorded" instead of the earlier name.

### Last change

| Field | Type | Required | Meaning |
|---|---|---|---|
| `by` | text | yes | Name of the person who saved the change |
| `at` | text | yes | ISO 8601 date and time of the save |
| `content` | text | no | First 12 digits of the SHA-256 of the record as it was saved, written as JSON without spaces and with the keys in order. Absent when the save removed the record |

## Format version

`formatVersion`, at the top of `project.json`, is a whole number. This form is version **5**, or **6** where a flight software variable is one of a discrete, or **7** where the folder has something that is named in `needs`. A folder without the number was written before it was recorded and counts as version 1. Opening an older folder does not write to it. The next save writes it in this form, number included.

A folder with a higher number than the extension knows is not opened, and nothing in it is written: no save, no recovery of an interrupted save, no lock file. The same goes for a number that makes no sense, and for a save that a newer version left unfinished.

The number goes up when an extension that knows only the version before would misread the folder, or harm it by saving:

- a stored value moves, is renamed, or changes its meaning, unit or type;
- a new value has to be kept in step with others that the older extension can edit.

It stays the same for an added value that can be ignored. It also stays the same for a new choice of an existing value, such as the protocol `Analog` and the `channels` of a realization on it: version 0.0.17 and earlier report a protocol they do not know and do not open the folder, and later ones keep such a bus as it is and show it as an unknown bus type. Neither can do harm. `formatVersion` itself always stays where it is.

`minRateHz`, `timeoutMs`, `resolution` and `configurable` of an [interface input](#interface-input), `strapped` of a device and `portChanges` of an LRU type were added this way. A version that does not know them opens the folder, keeps them when it saves, and does not judge by them. It refuses a library package that has them, as a package holds nothing unknown.

Version 0.0.15 and earlier do not look at the number. They open a folder of version 1 or 2 if its shape suits them, and drop `formatVersion` and every other top-level value they do not know when they save. They do not open a folder of version 3 or later, because `changes.json` is missing.

### Version 7

From this version on the number says little, and names say what matters. `project.json` begins with both:

```json
{ "formatVersion": 7, "needs": ["release-policy"] }
```

| Name | Stands for |
|---|---|
| `release-policy` | The project has a [release policy](#release-policyjson) |
| `shared-hardware` | A description says what its [hardware](#hardware) is, or an LRU [uses](#hardware-use) that. It counts in the design, in what is committed, in a commit and in a release |
| `supplier-source` | A description keeps which row of a supplier's workbook its values are from: a [supplier sheet](#supplier-sheet), also in a commit or a release |
| `sources` | The design, a commit or a release says [how many independent sources](#sourceneeds) an LRU needs |
| `software-blocks` | The project has [blocks of software](#blocks), their types, places or [settings](#block-settings), or a commit or a release has blocks or types |

- **Only a folder that holds something from this table goes to version 7.** Every other folder stays in version 5 or 6, byte for byte, and earlier versions go on opening it. The other files are those of version 5.
- A version that does not know one of the names does not open the folder, and says the name: "This project holds ..., made by a newer version of ICD Workbench." It writes nothing, and it leaves an interrupted save and the lock file alone.
- The save that is the first to write a name asks. On no, nothing is written and the edits stay in the window. A second person who saves after it is not asked again.
- The list never gets shorter, and the number does not go back, also when the policy is taken out again.
- Versions 0.0.24 to 0.0.30 refuse a folder of version 7 because of its number, and leave it alone. So everybody who works on the project has to update.
- Nothing else changes. Commits, releases and approvals are not written again. `format` in a commit or release stays 4.
- When Git merges a branch that has a policy with one that has none, `project.json` can conflict in its first lines: take the higher number and all names of both sides. A `release-policy.json` beside a `project.json` of version 5 or 6 is read all the same, and the next save brings the folder to version 7.
- In a [database](database.md#what-a-project-needs) the same goes for the number of the one project, and `needs` is a value in `project_parts`.

### Version 6

A flight software variable can be one of a discrete: a [software mapping](#software-mapping) with `discreteId`. The files are those of version 5.

- **Only a folder that holds such a variable goes to version 6**: in the design, in what is committed, in a commit or in a release. Every other folder stays in version 5, byte for byte, and version 0.0.29 and 0.0.30 go on opening it.
- The save that is the first to store one asks. On no, nothing is written and the edits stay in the window. The number does not go back when the variable is taken out again, as a commit or a release may hold it.
- Versions 0.0.24 to 0.0.30 refuse a folder of version 6, say that a newer version wrote it, and leave it alone. So everybody who works on the project has to update.
- Nothing else changes. Commits and releases that are there are not written again, and their checksums and approvals stand. `format` in a commit or release stays 4. A new variable is a change to the design like any other: it is on the Changes screen, waits for a commit, and approvals are for the design without it.
- Git merges a branch still in version 5 as any other: the files are the same.
- In a [database](database.md#flight-software-variables-of-discretes) the same goes for the number of the one project.

### Version 5

Up to version 4 the flight software variables of all devices were one list, `software.json`, and who last changed one was in `people.json`. Two branches that each added a variable could stop Git at both. Now each device has a file of its own in [`software/`](#software), also in `committed/`, with who changed a variable beside it. And a variable can have a `unit`, a physical path (`frameId` and `port`), or the mark `unassigned`, which an older version would drop.

- **Everybody who works on a project has to update at the same time.** Versions 0.0.24 to 0.0.28 refuse a folder of version 5, say that a newer version wrote it, and leave it alone. A folder of any earlier version goes to version 5 in one save, after one question. On no, nothing is written and the edits stay in the window.
- **Merge open Git branches first, then convert.** What happens with a branch still in version 4 that is merged later depends on whether it changed a variable:
  - It changed none: it merges as any other branch.
  - It did: Git stops, because `software.json` or `committed/software.json` was changed on one side and is gone on the other. If that file is kept, the workbench does not open the folder, and names the file. Undo the merge (`git merge --abort`), open the older branch with this version, change any value and change it back, such as the description of a signal, and press **Save**, then merge again. Git then stops at the files in `software/` and `committed/software/` that differ, at the lines that differ, as neither branch had them from the other. Never settle it with `git rm software.json`: what the branch changed is in no other file. **Save** is off without an edit, which is why a value is changed and changed back: the save then converts the folder, and changes nothing else.
- No variable gets a path by the conversion. One without a path is read as before.
- Nothing is a change to the design. The variables keep their order, so the checksum of the design is the same and approvals stand. Commits, releases and approvals are not written again, and verify as before. `format` in a commit or release stays 4, as the records in them have the same form.
- Few files change: those of the variables, `people.json` and `project.json`. An interrupted conversion is finished, or taken back, by the next opening.
- Unsaved edits that the editor kept from before the conversion can still be restored.
- In a [database](database.md#units-and-paths-of-flight-software-variables) nothing moves. Each variable had a row of its own before.

### Version 4

Up to version 3 the messages, devices, realizations and roles were four lists, in `messages.json`, `devices.json`, `realizations.json` and `routing.json`. Two branches that each added an LRU stopped Git at every one of them. And what a message is stood again for every LRU that sent it. Now a record has a file of its own, and what a message is stands once.

| Before | Now |
|---|---|
| A message in `messages.json` | A [definition](#definitions) with one revision, `ICD-DEF-0142` for `ICD-MSG-0142`, and a [published message](#messages) that keeps the ID |
| `"P"` in `routing.json` | `publisher` of the message. Several of them become `publishersToSettle` |
| `"S"` in `routing.json` | A [subscription](#subscriptions) |
| A role that is empty or for a message that is gone | An entry in [`unplaced.json`](#unplacedjson) |
| A frame in `realizations.json` | A frame of the definition, and a [frame assignment](#frame-assignment) that keeps the ID |
| A list entry in `devices.json` | A file in [`devices/`](#devices), with an ID for each port |
| `subsystems` in `messages.json` | `subsystems.json` |
| `removedIds` in `project.json` | A file in [`removed/`](#removed) |

- **Everybody who works on a project has to update at the same time**, as for version 3. A folder of version 1, 2 or 3 goes to version 4 in one save, after one question.
- **Merge open Git branches first, then convert.** A branch from before that is merged later leaves the old files beside the new ones. The workbench does not open such a mixture, and names them. Undo the merge, open the older branch with this version, change any value and change it back, such as the description of a signal, and press **Save**, then merge again.
- The new IDs are made from the old ones, so two people who convert the same folder get the same files.
- Nothing is a change to the design: the Changes screen lists nothing new. Two messages with one name stay two definitions. Requirement IDs stay.
- Commits and releases stay as they were, to the letter, with their checksums.
- Values that the extension does not know at the top of the four old files move to `project.json`.
- The first save writes many files, each forced onto the disk. A project with 200 LRUs, 1000 messages and 4000 receivers has about 12,400 files, and this save takes a minute or more, once. One with 40 LRUs, 200 messages and 800 receivers has about 2500 files and takes 10 to 20 seconds, and the sample takes less than one. The editor shows how far it is. If it is closed all the same, the next opening finishes the job. Later saves write only what changed. On Windows, measured with the built-in virus scanner on, the large project took 70 to 110 seconds and the smaller one 25. After that the large one opens in 2 to 3 seconds there and an edit is saved in about 1.5, against about 1 second for each on a Mac.

### Version 3

Up to version 2 one file, `changes.json`, held all commits, all releases and the committed design, in `history`, `baselines` and `committed`. It conflicted in Git whenever two branches each held a commit. Now each commit and each release has a file of its own, and the committed design is split like the working files. The records in them did not change: commits, releases and their checksums are the same to the letter.

- **Everybody who works on a project has to update at the same time.** Versions 0.0.16 to 0.0.22 refuse a folder of version 3, say that a newer version wrote it, and leave it alone.
- **Merge open Git branches first, then convert.** The first save converts the folder, after asking. Opening alone changes nothing.
- A branch from before the conversion that is merged later conflicts once more. Git keeps `changes.json` beside the new files, and the workbench does not open such a mixture, because `changes.json` may hold commits that are in no other file. Undo the merge, open the older branch with this version, change any value and change it back, such as the description of a signal, and press **Save**, then merge again. Git then stops at the files in `committed/` that differ, as neither branch had them from the other. When all is committed on both sides, copy the merged file beside the folder over each.
- Values at the top of `changes.json` that the extension does not know move to `project.json`.
- In a [database](database.md) nothing changes. A commit and a release had a row each before.

### Version 2

In version 1 a device had its short name as its `id`, and everything referred to devices and buses by name. When a folder of version 1 is opened, every device gets a permanent ID, and every reference becomes an ID. The numbers go by name, first the devices that commits and releases know, and not by the order of any file. The result is the same on every computer, so two people who open the same folder get the same IDs. When each of them has added a device of their own, those two can get the same ID. If the files are then combined outside the workbench, the folder is refused with both names.

- **Everybody who works on a project has to update at the same time.** Versions 0.0.16 to 0.0.18 refuse a folder of version 2 and leave it alone. Version 0.0.15 and earlier open it and show IDs in place of names: do not use them on it. If one saves the folder, it drops `oldNames`, and this version then says so and does not open the folder until `project.json` is put back.
- The next save writes the new form. It is not a change to the design: the Changes screen does not list it, and `people.json` does not name the person who saved.
- Commits and releases stay exactly as they were, with their checksums. They are translated when they are read, with the help of `oldNames`.
- A reference to a name that nothing has stays as it is, and is reported as before. So are names that are used twice: a reference goes to the first one, as it did.
- When a Git merge puts files of the two versions together, the references that still are names are brought to IDs on opening, as long as it is certain what each one means. Otherwise the folder is refused, with the name of the record. So is a folder with files of version 2 and a `project.json` of version 1: take `project.json` and `devices.json` from the newer side.

### Older folders

These are still read, and written in the present form when that file is next saved. Do not write them.

- A bus with protocol `CAN` and FD in the setting `Variant`. It becomes a `CAN FD` bus, with `Data bit rate` and `Frame format` in place of `Variant`. The data bit rate is taken from the text when it is there, and is `Not set` otherwise. Version 0.0.17 and earlier refuse a folder with a `CAN FD` or `FlexRay` bus, and leave it as it is.
- `layout` and `code` on a realization, from before each frame had its own. They move to the frame that `layout.frame` names, or to the only frame.
- Frames without an `id`.
- `status` on a message and `items` on a revision. They are kept and not used.
- `changes` and `compare` in a design. They are dropped.

## What a save keeps

- Values the extension does not know stay: at the top of a file that holds an object, beside a record in its own file, inside a record, and inside the committed design and the baselines. They are taken from the files at the moment of saving, so a change someone else made to them is kept too. They are not shown as pending changes.
- Other files in the folder are not touched. A `.json` file in one of the folders whose name the workbench would not give is left there and mentioned, as it is often a copy made by a program that keeps folders in step.
- The file of a commit, a release or a released revision is never written again. A save that would change or remove one is refused.
- A record keeps the order of its fields, so that Git shows only the values that changed.
- A file whose content did not change keeps its exact text, with its layout, its line ends and any byte order mark. Neither line ends nor a leading byte order mark count when reading, so a clone on Windows in which Git writes other line ends is the same project.
- A project that could not be read back is refused, with the name of the record, and nothing is written. This covers NaN and Infinity, which JSON would turn into `null`.
