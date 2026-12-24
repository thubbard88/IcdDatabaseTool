# ICD Generation Tool: requirements, draft 2

Proposed rewrite of `ICD_GENERATION_TOOL.md`. Each requirement is atomic, has an ID, and traces to a line of the original (column "Src", line number). Items marked **NEW** are not in the original; they are gaps I think need a decision. Open questions are collected at the end.

Terms: a **Device** is an end-point LRU. A **Logical Message** is a named group of **Signals** exchanged between Devices, independent of any bus. A **Realization** is one physical-layer definition of a Logical Message on one **Bus** (a specific CAN network, A429 channel, Ethernet link, etc.).

## 0. Workflow

The tool shall support this order of work, each step usable before the next is complete:

1. **Define Logical Messages**: signals, units, functional ranges, rates, latencies, bandwidths (section 1, logical).
2. **Define the physical layer**: which Buses and links exist, their protocol settings, and which Device ports attach to each (DM-02a, DM-13).
3. **Assign data to buses**: each Device declares the Logical Messages it publishes and the ones it needs; each published message is assigned to one or more Buses. The tool flags any subscriber that no assigned Bus reaches (VA-04).
4. **Check and commit**: validation, bus loading, review, commit.

## 1. Data model

| ID | Requirement | Src |
|---|---|---|
| DM-01 | The tool shall model interfaces in three layers: Device, Logical, Physical. | 3 |
| DM-02 | A Device shall represent one end-point LRU, with a name, description, and the list of Buses it connects to. | 4 |
| DM-02a | Connectivity shall be specified directly, as attachments of a Device's ports to Buses and links, independently of any message. It shall not be inferred from publish/subscribe assignments. The connectivity diagram (UI-04a) is a view of these attachments; the bus shown in each matrix cell (UI-04) and the checks VA-04 and DM-12 are derived by comparing assignments against them. **NEW** | 4 |
| DM-03 | A Logical Message shall be a named grouping of Signals with a description. It shall carry no rate or delay of its own; the tool shall display the fastest update rate and shortest specified delay among its Signals as derived values. | 5 |
| DM-03a | Logical Messages shall be organised in a hierarchy of Subsystems (for example Air data, Engine control), nestable to any depth. Each Logical Message shall belong to exactly one Subsystem. The hierarchy is for organisation only and shall not change message IDs. **NEW** | 5 |
| DM-04 | A Logical Message shall contain one or more Signals. Each Signal shall have a name, description, data type, engineering unit, functional range, required resolution, required update rate (or on-change / on-request), specified delay (longest time from a new value in the publishing LRU to its message in the output buffer), optional end-to-end limit, and bandwidth where applicable. | 5 |
| DM-04a | Signals shall be global definitions held in one catalogue. A Signal's name shall be unique across the whole database and written in requirements as `[Signal Name]` (for example `[Calibrated Airspeed]`). **NEW** | 5 |
| DM-04b | A Logical Message shall reference Signals from the catalogue. The same Signal may be referenced by more than one Logical Message and carried by more than one Realization; its meaning and specification shall be identical wherever it appears. **NEW** | 5 |
| DM-04c | A Signal's specification (data type, unit, functional range, resolution, update rate, specified delay, end-to-end limit, bandwidth) shall not be editable once the Signal is in a baseline, except that an end-to-end limit may be added where none was given. A change to any of these shall create a new Signal with a new ID; the old Signal shall be retired, not deleted, and keep its ID. Description text may be corrected without creating a new Signal. **NEW** | 5 |
| DM-05 | Signal data types shall include boolean, signed and unsigned integer, float, enumeration (with named values), and fixed-length array. **NEW** (types not listed in the original) | 5 |
| DM-06 | A Logical Message shall have zero or more Realizations. Each Realization binds the message to one Bus and defines how every Signal is encoded on it: bit position, bit length, byte order, scale, offset, signedness. | 6 |
| DM-06a | Each Realization (or each frame, word, or label within it) shall state the rate at which it is transmitted. Fields that exist only on the wire (rolling counters, CRCs, parity, status matrices) shall belong to the Realization, not the Logical layer. **NEW** | 6 |
| DM-07 | A Realization shall carry the protocol-specific addressing of its Bus (for example CAN frame ID and DLC, A429 label and SDI, UDP port and payload offset, discrete pin). | 6 |
| DM-08 | One Logical Message may map to several physical frames or words in a single Realization (for example one A429 label per Signal). **NEW** | 6 |
| DM-09 | The tool shall support CAN, CAN FD, ARINC 429, Ethernet, FlexRay, RS-422, and Discrete at first release. | 6 |
| DM-10 | Protocols shall be added through a plugin interface without changing the core schema or the editor. Each plugin supplies its addressing fields, its packing rules, its validation rules, and its layout renderer. | 6 |
| DM-11 | Each Logical Message shall have exactly one publishing Device and one or more subscribing Devices. | 10 |
| DM-12 | A Device may publish or subscribe to a Logical Message only through a Realization on a Bus the Device is connected to. **NEW** | 10 |
| DM-13 | A Bus shall carry the settings its protocol requires, supplied by the protocol plugin (DM-10): for example CAN bit rate and identifier length; ARINC 429 high or low speed and parity; RS-422 baud rate, data bits, parity, and stop bits; Ethernet speed and transport. **NEW** | 6 |
| DM-14 | A Bus shall have a configurable load limit. **NEW** | 6 |

## 2. Identity and traceability

| ID | Requirement | Src |
|---|---|---|
| ID-01 | Every Device, Bus, Logical Message, Signal, and Realization shall have a unique ID that never changes and is never reused, including after rename or delete. | 18 |
| ID-02 | IDs shall be human-readable and typed (for example `ICD-MSG-0142`, `ICD-SIG-0611`) so they can be cited in external requirements databases. | 18 |
| ID-03 | Any item shall accept links to external requirement IDs, stored as text plus an optional URL. | 18 |
| ID-04 | For each Device, the tool shall support mapping each Signal the Device publishes or subscribes to onto a software element (variable, port, or API name) and a software requirement ID for that Device. | 20 |
| ID-05 | Software mappings shall belong to the Device and shall not alter the shared Logical or Physical definitions. | 20 |
| ID-06 | The tool shall report Signals a Device uses that have no software mapping. **NEW** | 20 |

## 3. Storage and multi-user access

| ID | Requirement | Src |
|---|---|---|
| DB-01 | All interface data shall be stored in a database that supports concurrent users. | 14 |
| DB-02 | The database shall be queryable outside the GUI (SQL or a documented API). | 14 |
| DB-03 | Two users editing the same item shall not silently overwrite each other; the second commit shall be rejected or merged with the conflict shown. **NEW** | 14 |
| DB-04 | The tool shall distinguish at least read-only and editor access. **NEW** | 14 |

## 3a. Programmatic API (NEW)

| ID | Requirement |
|---|---|
| API-01 | Every create, read, update, and delete the GUI can perform on Devices, Buses, Subsystems, Logical Messages, Signals, Realizations, publish/subscribe assignments, and software mappings shall be available through a documented API. |
| API-02 | The GUI shall use the same API; there shall be no GUI-only write path. |
| API-03 | API writes shall go through the same working copy, validation, and commit workflow as GUI edits, and a commit made through the API shall require a change message (RC-01). |
| API-04 | Items shall be addressable by unique ID (ID-01). |
| API-05 | The API shall support bulk edits applied as one commit, all or nothing. |
| API-06 | The API shall expose history, diff between revisions, and validation results. |
| API-07 | The API shall be versioned, and a client library shall be provided for scripting. |

## 4. Revision control

| ID | Requirement | Src |
|---|---|---|
| RC-01 | Every committed change shall record author, timestamp, the items changed, the before and after value of each changed field, and a mandatory change message. | 16 |
| RC-02 | Edits shall accumulate in a per-user working copy and take effect for other users only on commit. **NEW** | 16 |
| RC-03 | The tool shall show the difference between any two revisions, per item and per field. | 16 |
| RC-04 | The tool shall show the full history of a single item by its ID. | 16 |
| RC-05 | The tool shall support named baselines (immutable, released snapshots of the whole database). **NEW** | 16 |
| RC-06 | Before commit, the tool shall list the Devices affected by the pending changes. **NEW** | 16 |

## 5. Graphical interface

| ID | Requirement | Src |
|---|---|---|
| UI-01 | The GUI shall be delivered as an extension that runs in both VS Code and Positron. | 12 |
| UI-02 | The GUI shall display the structure of a Realization graphically: each bit of the frame or word, coloured by the Signal that occupies it, with spare bits shown. | 8 |
| UI-03 | Selecting a Signal in the layout shall show its packing parameters. | 8 |
| UI-04 | The GUI shall let a user assign publisher and subscriber Devices for each Logical Message from a message-by-device matrix. Each assigned cell shall show the Bus that carries the message to that Device, or flag that none does (VA-04). | 10 |
| UI-04a | The GUI shall display a connectivity diagram of the Devices and the Buses and links that join them, generated from the database. Selecting a Device or Bus shall list the Logical Messages it carries. **NEW** | 10 |
| UI-04b | The GUI shall provide a software-mapping page per Device, listing every Signal the Device publishes or subscribes to (derived from its assignments) with editable software variable, software data type, and software requirement ID, and showing mapping coverage for the Device. The mappings shall support CSV import and export keyed by Signal ID. **NEW** | 20 |
| UI-05 | The GUI shall let a user create and edit Devices, Buses, Logical Messages, Signals, and Realizations. | 3–6 |
| UI-06 | The GUI shall provide search by name and by unique ID. **NEW** | 18 |
| UI-07 | The GUI shall provide the working-copy review, diff, and commit workflow of section 4. | 16 |

## 6. Validation (all NEW)

| ID | Requirement |
|---|---|
| VA-01 | The tool shall flag overlapping Signals within a Realization. |
| VA-02 | The tool shall flag a Realization whose bit length and scale cannot represent the Signal's logical range and resolution. |
| VA-02a | The tool shall flag a Realization whose transmit rate does not meet the required update rate and specified delay of every Signal it carries, or whose end-to-end delay exceeds the end-to-end limit of a Signal that has one, and shall report Signals sent faster than required. |
| VA-02b | The tool shall compute the loading of each Bus from the messages assigned to it (rate times on-the-wire size, including protocol overhead), show it per Bus and per message, and flag a Bus over its load limit (DM-14). |
| VA-03 | The tool shall flag a Logical Message with no publisher, more than one publisher, or no subscriber. |
| VA-04 | The tool shall flag a subscriber with no Realization on a Bus it is connected to. |
| VA-05 | The tool shall flag a Realization whose payload exceeds the protocol's frame size. |

## 6a. Automatic physical assignment (NEW)

| ID | Requirement |
|---|---|
| AA-01 | Given the Signal requirements of a Logical Message and a target Bus, the tool shall propose a Realization: bit lengths and scales derived from functional range and resolution, and grouping into frames or labels derived from update rate and specified delay. |
| AA-02 | A proposed Realization shall be editable and shall not be committed without user acceptance. |
| AA-03 | The tool shall re-check a manually edited Realization against the Signal requirements (VA-02, VA-02a). |

## 7. Outputs (all NEW; the tool is named "generation" but the original lists no outputs)

| ID | Requirement |
|---|---|
| OUT-01 | The tool shall generate an ICD document per Device or per Device pair from a chosen baseline. |
| OUT-02 | The tool shall export protocol-native files where a standard exists (for example DBC for CAN). |
| OUT-03 | The tool shall import existing definitions from the same formats. |

## Open questions

1. **Outputs.** What must the tool generate: a Word/PDF ICD, DBC/ARXML, C headers, Simulink bus objects? This drives section 7 and probably the schema.
2. **Database and deployment.** Central server (PostgreSQL) or file-based and git-tracked (SQLite or YAML in a repo)? The first gives live multi-user querying; the second gives revision control for free. This decides how RC-01 to RC-05 are built.
3. **GUI technology.** The original suggests React Native. VS Code and Positron extensions render UI in webviews, which run web React, not React Native. I have assumed a React webview.
4. **Gateways.** Does a Device such as a data concentrator re-publish a message from one Bus onto another? If so, DM-11 (exactly one publisher) needs a "forwarded by" relation.
5. **Approval workflow.** Is a commit enough, or do changes need review and sign-off before entering a baseline?
6. **Variants.** Does one database have to cover several aircraft or product configurations?
7. **Scale and performance.** Rough counts of Devices, messages, signals, and concurrent users, to set DB-01 targets.
8. **Certification.** Is the tool's output used as certification evidence (for example DO-178C)? If so, tool qualification and audit-trail requirements follow.
9. **Latency and bandwidth.** Should the tool only record these, or also check them (bus load, end-to-end latency budgets)?
10. **Automatic assignment.** What should auto-assignment optimise for (fewest frames, lowest bus load, spare-bit margin for growth), and may it split one Logical Message across frames sent at different rates?
11. **API form.** Which languages must script against it (Python, MATLAB, both)? A Python library over an HTTP API is my default assumption; a library that talks straight to the database is simpler but bypasses server-side validation.
12. **Replacing a signal.** When a specification changes and a new Signal is created (DM-04c), may the new Signal take the old name once the old one is retired, or must it get a distinct name? And is a not-yet-baselined Signal freely editable?
