# Stable references for buses, devices and ports

Part 2 of issue #47. Built for buses and devices, as the next section says. The sections after it are the proposal as it was written before, kept for its reasons.

## What was built

- **Stored data holds IDs, and the screens and `lib/` read names.** The two are turned into each other in one place, `src/core/stored/names.ts`: `stored()` and `named()`. So most of the files that read a name did not have to change, and distinct ID types were not needed to find them. A device on screen has its ID in `uid`.
- **A version from before is brought to IDs in `src/core/stored/oldNames.ts`**, for a folder, a database and a mixture that a Git merge made. The IDs do not depend on who converts, or on the order of a file. What cannot be read for certain is refused, with the name of the file or record.
- **`oldNames` in `project.json`** says what each name meant at that moment. Old commits and baselines are read with it and never written again. Those made since are marked `format: 2`.
- **Differences are always taken between stored forms.** A rename is one changed value, and does not clash with an edit of the same record.
- **Text that people wrote** and that holds the name of a device or bus, such as "goes to" on a pin, holds `{ICD-DEV-0003}` instead. It is found by name once, when the record is stored.

The decisions, by the numbers at the end:

| | Decided |
|---|---|
| 1 | Baselines and commits stay exactly as stored, and are translated when read |
| 2 | Requirement IDs use a fixed `code`, set to the first name |
| 3 | Generated code follows the new name, with a warning in Changes |
| 4 | Buses and devices only. Nothing refers to a port |
| 5 | Connectors and discrete links keep their keys, which now hold IDs |
| 6 | Not part of this |
| 7 | After the first version with a database. Its tables are updated by a second step |

Proof that nothing was lost is in `test/format1.test.ts`. It compares what the program says about folders in format 1 with answers recorded before the change. `FORMAT1_FOLDER` lets it do the same for a folder of your own that has recorded answers beside it. `test/format2.test.ts` has what happens to such a folder afterwards.

## The problem

Records refer to a bus, a device or a port by its name, so a name cannot be changed without rewriting everything that uses it. No screen renames them today.

| Record | Its ID today | What other records use |
|---|---|---|
| Bus | `ICD-BUS-0001` | `Bus.name` (`CAN-A`) |
| Device | None. `Device.id` holds the short name (`ADC-1`) | that short name |
| Port | None. `Port.portId` names the port of the LRU type, not this port | nothing stored; code finds it by position or name |

Where the names are stored:

| Bus name | Device short name |
|---|---|
| `Realization.bus` | keys of `roles[messageId]` |
| `Port.bus` | `SoftwareMapping.device` |
| `DiscreteLink.bus`, which is also its key | `DiscreteLink.from` and `to` |
| `PinDef[1]`, the interface of a connector pin | `Connector.dev`, part of its key |
| `Disposition.finding`, such as `bus-load:CAN-A` | `Disposition.finding`, such as `unmapped:FCC-A` |

The same names are in the committed design, in every baseline snapshot, and in the paths and values of the history. Realization titles and a pin's "goes to" text also contain names, as plain text.

## What would change

1. `Device` gets `id: 'ICD-DEV-0001'` and `name: 'ADC-1'`. `Port` gets an `id` that is unique within its device, such as `P1`.
2. Every field in the table above holds an ID. `Port.bus`, `Realization.bus`, `DiscreteLink.bus` and `PinDef[1]` hold a bus ID. The device fields hold a device ID.
3. `name` becomes a label that can be edited. It stays unique, ignoring case.
4. The allocator in `src/core/usedIds.ts` gets a `devices` kind. Port IDs work like frame IDs: numbered within their parent and never reused.
5. Checks use IDs in finding IDs and in links between screens. Text on screen uses names.
6. Rename is one edit to one field. Titles are worked out when shown instead of being stored.

About 50 source files read a `.bus` field, and about 40 read a device. Most compare names or print them, and TypeScript cannot tell a name from an ID because both are `string`. Distinct types for IDs (`BusId`, `DeviceId`) would make the compiler find each place, and should come first.

## Migration

It would run in `src/core/stored/migrate.ts` when a folder is loaded, and be written by the next save.

1. Give each device an ID, in a fixed order, so that two people who open the same files get the same IDs. The devices that exist only in the committed design or a baseline need one too.
2. Replace names by IDs in the working copy and the committed design, using one table of names.
3. Replace the names in dispositions, or accepted warnings would come back as open.
4. Leave a name that matches nothing as it is, and report it as a missing reference, as now.
5. Record a format version in `project.json`. There is none today, so an older version of the tool could not tell that it must not open the folder.

Two parts of the data cannot simply be rewritten:

- **Released baselines.** `Baseline.checksum` covers the whole snapshot. If the snapshot is rewritten, the checksum no longer matches and exports from that baseline are refused as altered.
- **History.** Earlier versions are rebuilt by undoing recorded changes, one after the other, from the committed design. If the committed design uses IDs and the recorded changes use names, that gives wrong results without an error.

## Cost and risk

The size is large compared with parts 1 and 3: the model, storage and validation, most of `lib`, most screens, the sample project and most test fixtures. It should be done when no other branch is open, because it touches the lines that every branch touches.

| Risk | What limits it |
|---|---|
| A place still compares a name with an ID, and a route, load or check is silently empty | Distinct ID types; compare every check, load, delay, header and requirement before and after migration on the sample and on a copy of real data |
| Released baselines or history become unreadable | Decision 1 below |
| Someone opens the migrated folder with an older version | The format version, and a first release that only refuses newer formats |
| Two people migrate at the same time | Fixed numbering order; otherwise the usual conflict screen |
| JSON diffs are harder to read, because `ICD-BUS-0001` replaces `CAN-A` | None. It is the price of the change |

It can be split: first bus references, which need no new ID; then devices; then ports. Each step is useful alone, but each is also a migration.

## Decisions to make

1. **Released baselines and history.** Keep them exactly as stored and translate them when read (recommended: released data stays untouched, but the old form must be supported for good). Or rewrite them, keep the old checksum as a record, and add a new one.
2. **Generated requirement IDs.** They contain names, as in `LLR-0611-CAN-A-010`. After a rename, either they change and outside traces to them break, or they keep a code that is fixed when the bus or device is created (recommended). That code would be a new field, set to today's name by the migration.
3. **Generated code.** Bus names are in C and C++ identifiers. Should a rename change them (recommended, with a warning in Changes), or should they use the same fixed code?
4. **How far to go.** Buses, devices and ports; or buses and devices only. Nothing stored refers to a port today, so port IDs matter only if outside databases cite ports.
5. **Connectors, discrete links and subsystems.** The issue also names connectors and discrete links as having no ID. Include them in this migration, or leave them keyed by device and reference, and by bus?
6. **Requirement links on other records.** Links are on messages only. Requirement ID-03 says any item. Signals are the likely next one. This needs no migration and can be decided separately.
7. **When.** Before the move to SQL storage, where these IDs become the keys (recommended), or as part of it.

If renaming is wanted soon and this is not, a smaller step is a rename command that rewrites every reference in one undoable edit. It needs no migration. It does not meet the last acceptance check of the issue, and one rename would appear in Changes as many changed records.
