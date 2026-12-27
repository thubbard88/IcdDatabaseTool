---
name: domain-model
description: What the records of an ICD Workbench project mean and how they hang together - signals, messages, definitions, LRUs, descriptions, subscriptions, frames, buses, bindings, commits, baselines. Read it before you change or explain any of them, or when a word in the code is unclear.
---

# The model

Types: `src/core/model/types.ts` (what the program reads) and `src/core/instances/types.ts` (what is stored for shared descriptions). Every stored field is in `docs/data-format.md`.

## Four layers

| Layer | Says | Records |
|---|---|---|
| Logical | What must be true | `signals`, `messages`, `roles` / subscriptions |
| Physical | What is true | `devices`, `buses`, `realizations` with frames, `discreteLinks`, analog channels, `connectors` |
| Requirements | What the software team needs | requirement links, IDs in `mappings` |
| Code | The same in a formal language | `mappings` (flight software variables), generated headers |

Where two layers disagree, there is something to mend. Checks and Timing compare the logical and the physical one.

## From a signal to a variable

1. **Signal** (`ICD-SIG-…`): one quantity with unit, range, rate, resolution, accuracy, end-to-end limit. Its name is unique in the whole project. This is what the aircraft *requires*. After a commit, another specification makes a new signal, and the old one says `retiredBy`.
2. **Message definition** (`ICD-DEF-…`, revisions `-R1`): what a message is: its signals, and how they are packed (encodings, frames, layouts).
3. **Published message** (`ICD-MSG-…`): that definition as *one* LRU sends it. Exactly one publisher. Three redundant computers are three messages with one definition.
4. **Realization** (`ICD-PHY-…`): the message on one bus, with rate, delay and **frames** (`-F1`). A frame has an address (CAN ID, ARINC 429 label, port) and a **layout** of fields. An analog channel is the same for a voltage or current.
5. **Subscription** (`ICD-SUB-…`): one LRU receives one message. What receives nothing is said for each message and receiver, and a sibling never makes up for it.
6. **Software mapping**: the flight software variable of a signal in one LRU, if needed for each physical path.

## LRUs and descriptions

- **Device** (`ICD-DEV-…`): one installed LRU, such as `ADC-L`, with its ports. A **device type** (`ICD-LRU-…`) is the hardware: ports, connectors, capabilities.
- **Interface** (`ICD-IFC-…`, "description" on screen): what every LRU of one kind sends (**outputs**) and needs (**inputs**), in revisions. An installed LRU is on one revision. A released revision never changes: another content is a new revision, and each LRU is upgraded on purpose.
- An LRU can set some values itself (its bus address, for example). The upgrade keeps them.
- LRUs without a description are allowed.

## Two forms of one project

| | In memory, for the program | As stored |
|---|---|---|
| Reference to an LRU or bus | its name (`FCC-A`) | its ID (`ICD-DEV-0004`) |
| The LRU itself | `id` is the **name**, `uid` the permanent ID | `id` is the ID, `name` the name |
| The bus itself | `name`, and `id` is the permanent ID | the same |
| Messages | with content, roles and whole frames | definitions, messages, subscriptions, realizations, in `records` |

`named()` / `stored()` in `src/core/stored/names.ts` and `opened()` / `kept()` in `src/core/stored/records.ts` go between them. What is worked out must not be changed by hand: `ChangedDirectlyError` says that somebody did.

## Versions

- **Working copy**: unsaved edits, with Undo. **Save** stores them.
- **Commit** (`history`, `committed`): a reviewed state with a message. Changes are the difference of `committed` and the design.
- **Baseline** (`baselines`): a frozen release with a checksum. It is made from the committed design. Errors block it.
- **Accepted warning** (`dispositions`): a person's reason, bound to the evidence of a finding. Other evidence opens the finding again.
- Beside the design, and in no checksum: software endpoints (`targets`), `signalBindings`, `configurations`, `symbolLists`. They hold names for simulation, SIL, HIL and recorders.

## IDs

Never reused: what was removed is in `removedIds`. New records get a random six-digit number, so that two people on two Git branches do not take the same one. Use the functions in `src/core/newIds.ts` and `src/core/usedIds.ts`, never "highest plus one" of your own.

## To look at a project

- `npm run sample-data -- <new folder>` writes the made-up aircraft Puffin P-212.
- `sampleProject()` (`src/webview/model/sample.ts`) and `redundantExample()` (`src/webview/model/sampleRedundant.ts`) are the same in memory, for tests.
- More: `docs/design/redundancy.md` (descriptions and instances), `docs/design/signal-bindings.md` (endpoints), `docs/analysis.md` (every equation).
