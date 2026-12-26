# Supplier libraries: one interface in several projects

How the interface of a supplier's LRU gets from one project into others, and how a newer version of it is taken over. This is the design for issue #187. It builds on the shared definitions and revisions of [redundancy.md](redundancy.md).

**In short.** A released interface revision is exported as one file, a *package*, with everything it depends on. An import compares the file with the project, shows what it would do, and applies all of it as one edit or nothing. An import only adds: no LRU moves to a new revision by it. Moving is the upgrade that exists already.

## 1. The package

A JSON file, `ADC-500-air-data-1.2.icdlib.json`:

```json
{
  "kind": "icd-workbench-library",
  "format": 1,
  "package": {
    "interface": "example-avionics-482137/ICD-IFC-0001-R1",
    "name": "ADC-500 air data",
    "version": "1.2",
    "supplier": "Example Avionics",
    "source": "ICD-500 rev C"
  },
  "dependencies": [{ "id": "example-avionics-482137/ICD-DEF-0142-R1", "name": "AirData_Status 1.2" }],
  "content": { "interfaces": [], "definitions": [], "signals": [], "deviceTypes": [], "busTypes": [] },
  "hash": "SHA-256 of all of the above"
}
```

- **Version.** A package holds one interface revision, and its version is the label of that revision. Only a released one can be exported, so a version never changes its content.
- **What goes along.** The message definitions it sends and accepts, their signals, the LRU types it runs on, and bus types the project defined itself. Of the interface and of each definition also the released revisions they were made from. So `basedOn` always leads somewhere, and a new project gets the same as one that took every version.
- **Dependencies** are listed by ID and name. A file that lacks one can then say what is missing, by name.
- **The hash** finds a file that was damaged or changed by hand. It is no signature, and does not prove who made the file: anyone can change a file and work out a new hash. The import says so beside it.
- **Reproducible.** Records are sorted by ID and keys by name, and no date of export is written. The same revision with the same supplier, source and choice about requirements gives the same file, also from a project that imported it.
- **Left out** are LRUs, wiring, messages as sent, subscriptions, software variables, and the reference of a retired signal to its successor.
- **No people.** A package goes to other companies. It says when a revision was released and by which supplier, and leaves out by whom, and the owner of a signal. After an import the supplier is shown as the one who released it.
- **Requirements** that messages and signals name, with their IDs, titles and links, are left out unless a box in the export form is ticked. The same revision with the same choice gives the same file. A package with them and one without are no conflict: what the project has stays. If both name requirements and these differ, that is a conflict, as for any other content of a released revision.
- **The required rate, resolution, accuracy and end-to-end limit of a signal** in a package are those of the supplier's project. A new signal gets them only when **Take them for new signals as what the aircraft requires** is ticked. A signal that the project has, by library ID or by name, keeps its own. A difference in them is no conflict: the preview counts such signals and names both figures. What the unit sends stays on the frames of its definitions, and what it needs on its inputs, each with the supplier it came from. A signal has no other place for a figure that somebody states, so without the tick it is only in the file, and a package made again from this project does not have it.

A subsystem is only a folder of a project, so the file has its name and not its ID.

## 2. IDs

IDs are unique in one project only: two suppliers can both have an `ICD-DEF-0142`. In a package every ID therefore has a namespace, `example-avionics-482137/ICD-DEF-0142-R1`. It is made of the supplier's name and a random number when a project exports for the first time, and is kept in that project. A record that came from another package keeps the ID it had there.

**In the project** a record keeps the number of its library ID when the project never had that number. Otherwise it gets a random one, as any new record. Keeping it has two uses: supplier and customer can speak of the same `ICD-DEF-482137`, and two people who import one package on two Git branches write the same records into the same files. Parts such as `-O1` and `-E1-F1` follow their record.

**The next version is recognised** by what is stored with each record, never by its number:

| Record | Field | Holds |
|---|---|---|
| Revision of an interface or a definition | `origin` | Its library ID, its label in the library, supplier, source, and the hash of the package that brought it |
| Signal, LRU type | `libraryIds` | Library IDs. Several, because two suppliers can mean one signal. One that was in the project before also notes its own, as `/ICD-SIG-0611`, so that an export goes on calling it by that |
| Project | `library` | Its own namespace and supplier name, once it has exported |

All three are optional, and older projects have none. So this needs no new format number.

- **`origin` is part of the revision's checksum.** It is written once, by the import that adds the revision as a released one, and never changes. A version of the workbench that does not know it counts it as well, so both work out the same checksum. The checksum in the project therefore differs from the supplier's, and is made anew by the import.
- **A build of format 4 without this work** keeps `origin` and `libraryIds` when it saves, and drops `library`. The first commit of this work holds that key alone, so that it can go out with format 4.
- A new revision that is made in the project from an imported one has no `origin`: it is not the supplier's.

Being fields of the records, they are committed, released, merged and undone with them.

**Two branches that import the same package** give one record each time. Who saved it, and when, is not written into the file of an imported revision, because that would differ. It is in `people.json`, where the workbench settles it. If one branch had to give a number of its own, there are two records with one library ID after the merge, and Checks reports them as an error.

## 3. What an import finds

Every record of the file is in one state. Any of the last three stops the import as a whole.

| State | When |
|---|---|
| New | The project does not have it |
| Same | The project has it with the same content |
| Used | The project has a signal or LRU type of that name with the same specification, entered by hand or from another supplier. That one is used, and notes the library ID |
| Conflict | The project has it with other content. Or a signal of that name has another specification, or a bus type of that name other rules. Or the project gave the ID of a new part to a part of its own |
| Missing | Something names it and it is not in the file |
| Incompatible | The parts of the file do not fit together: an encoding, a port or a revision that is not there |

- Of a **signal** the name and the specification have to agree. Description, owner and the like stay as the project has them, and the preview says so.
- Of an **LRU type** the ports have to agree in what decides routing: protocol, variant, direction, rates, capacity, shared resource. More ports in the project are no conflict.
- **A label that is taken** by a revision of the project's own gets the supplier's name added. `origin` keeps the label of the library.
- **A signal that replaces another** arrives beside the old one, which LRUs on the old revision still use. It is not retired by an import, and Checks does not report the two for having one name.

**The preview** first names the interface revision, its release date, the revisions it was made from, and how many messages it sends and inputs it needs. Then it lists what the revision depends on, by name: message definitions, signals, LRU types, bus types and earlier revisions. An import needs no bus and no installed LRU, and makes neither.

**The preview** also says what would change if the LRUs that use an older revision moved to the new one: routes, bus loads, delays, software variables, and generated headers and requirements. The upgrade review shows the same for the LRUs that are ticked.

## 4. Untrusted input

A package comes from outside. Before anything is compared:

- at most 10 MB, 24 levels, 20,000 entries in a list and 20,000 characters in a text;
- no key `__proto__`, `constructor` or `prototype`;
- the kind, the format number, the shape of every record, and no field that is not known;
- the hash.

A file that fails is refused with the first few reasons, and nothing is applied. A newer format number is refused with a word to update. IDs from the file become file names, so only one of the usual form is kept.

## 5. Left out

- **A library server, a catalogue of packages, or search in them.** Packages are files, and a Git repository or a shared folder serves. The list of interfaces says where each came from.
- **Signatures.** Who sent a file has to be known from how it came.
- **Sending working revisions.** The content would change under one version.
- **Taking over part of a package**, or settling a conflict in the preview. The message says what differs, and it is settled in the project or by the supplier.
- **Changing an LRU type or a signal by an import.** Other LRUs may use it.
- **Discretes and analog electrical data**, which an interface does not hold.
- **Per-LRU values** need nothing new: an upgrade keeps what an LRU sets for itself, and the screens say "set here".
