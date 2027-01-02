# ICD Workbench

An extension for VS Code and Positron to define, check and review interface control data: which signals a system needs, which messages carry them, over which buses and frames, how late they arrive, and which software variable each LRU keeps them in. You start with an LRU: describe it from its specification, before anything is connected.

![Messages: which bits each signal has, and how one of them is encoded](docs/screenshots/studio-frame.png)

## Learn the tool

Short pages take you through one example on a made-up aircraft, step by step. In VS Code, run **ICD Workbench: Help** to open them. **Get started with ICD Workbench**, on the Welcome page, leads through the same steps. Or begin here with [Start here](docs/help/start.md).

1. [Describe an LRU](docs/help/describe-an-lru.md) from the document of its supplier
2. [Install and connect](docs/help/install-and-connect.md) it
3. [Subscribe to signals](docs/help/subscribe.md), and what to do when no sender fits
4. [Name software variables](docs/help/software-endpoints.md) for the flight software, a SIL or a HIL
5. [Check](docs/help/check.md) for errors and late signals: the step Analyse
6. [Commit and release](docs/help/commit-and-release.md)
7. [Upgrade an LRU](docs/help/upgrade.md) to a new revision
8. Draw the software as blocks, in eight short pages: begin with [What a block is](docs/help/software-blocks.md). If you come from Simulink or Stateflow, read [what is different](docs/software-blocks-from-simulink.md) first

## What it does

The workbench describes one system in layers, and each answers a different question. The first time, a project opens on a **Philosophy** page that explains them with one signal of your own project. After that it opens on the page you left.

| Layer | States | Screens |
|---|---|---|
| **Logical Layer** | What must be true | Signals, Messages, Routing |
| **Physical Layer** | What is true | Installed LRUs, Connections (buses, connectors and pins), Discretes, Analog I/O, Topology |
| **Requirements** | What the software team thinks is needed. This is not the Logical Layer: it can be wrong while the Logical Layer is right | Signal bindings, Requirements |
| **Code** | What the software team thinks a requirement is, in a formal language | Blocks, Code |

Where two layers disagree, there is something to fix. **Checks** and **Timing** compare the Logical and the Physical Layer. Today the Requirements screen drafts its text from those two layers, and the Code screen generates headers from the Physical Layer. Neither shows what the software team understood, except for the requirement IDs entered in Signal bindings.

### Find your way

The bar has six workspaces. The one that is open shows its screens in the row below it, and opens on the screen you last used there. The side bar lists them in the same workspaces.

| Workspace | Screens | For |
|---|---|---|
| **Descriptions** | LRU descriptions | What LRUs of one kind are, send and need: ports, words and frames, signals, needs and revisions |
| **Aircraft** | Installed LRUs, Connections, Discretes, Analog I/O, Topology | What is installed and wired |
| **Catalogue** | Signals, Messages, Routing | What the system needs |
| **Analysis** | End to end, Health, Checks, Timing | What does not add up |
| **Software** | Endpoints, Signal bindings, Requirements, Blocks, Code | What the software teams work from |
| **Release** | Changes, Baselines | Review, commit and freeze a version |

At the right of the bar, on every screen, are the number of items that failed on Health and the open errors and warnings of Checks. The search box finds any record by its name or ID, as **Find Object** does in the editor, and also what you have not saved yet. **Philosophy** is beside it. **Skip to content** is the first stop of the Tab key.

### The four steps

An interface is built in four steps, in this order. Each screen of a step says which it is, and **Philosophy** shows all four. In an empty project the first page offers **Describe an LRU**, **Use an existing description** (a package from a supplier or another project) and **Start with a signal**.

1. **Describe the LRU.** Under **Descriptions**, **Add a description** offers each way in with what it brings and needs: by hand, a supplier's library package, or a spreadsheet. Nothing reads a PDF or a paper ICD, and a DBC file is imported for a whole network under **Connections**. By hand, enter what its specification says, in the order the document gives it: the part and its ports, what it sends and how that is packed in words and frames, and what it needs to receive. Under **Sends**, **Add word** or **Add frame** on a port enters the word or frame with its signals and its message in one form. A CAN frame is entered in Intel or Motorola byte order. **Edit** beside a word or frame opens the same form for one that is there; what is released gets a new revision. A rate or scale that is coarser than required is saved as the supplier sends it, and **Checks** reports it. No bus, installed LRU or receiver is needed, so a supplier ICD can be entered the day it arrives. Many signals go in one table: **Paste rows** reads a table copied from a spreadsheet or a PDF (rows with a new ID begin a new message), **Add from another port...** puts what one port sends on a second one, and **Edit requirements** sets what all signals require. A message is complete when its signals and their packing on the port are all there.
2. **Install and connect.** Install the description on **Installed LRUs**, once or several times, or press **Add LRU** there for one LRU that has no description. On **Connections**, which has the parts **Buses** and **Connectors and pins**, add the buses and links, put ports on them and enter the pins. Ports that do not agree are refused, with the reason. A port that is not wired reads **Unconnected**. What a wired port is described to send goes on the bus with it, ticked in the list. Installing can make new buses on the way (**New bus for this port**) and wires the free port of each receiver you tick.
3. **Subscribe.** Open an installed LRU and go to **Receives**: give each need its source, and choose the messages it reads. Only a message that is defined and arrives at this LRU can be chosen. The others stay in the list, with the reason and the place to mend it. For a message that nobody sends yet, press **Receive a new message** there, or **Send a new message** under **Sends**: one form for the other LRU, the bus and the message, which lists what else has to change. A receiver that is strapped to an ID of its own gets the message under that ID, a second time if it has to be. Then give the names the software uses, for each physical path, on the same page or for all LRUs on **Signal bindings**.
4. **Analyse.** On **End to end**, choose an installed LRU and one of its signals. It shows what is required, specified and calculated along the path, for rate, resolution, range and delay. Nothing is entered there.

Equipment designed in house can also begin from what a value means: **Add signal** on **Signals** takes you through the signal, the message that carries it, the LRUs that send and receive it, and its place in a frame on a bus, and creates what is missing on the way.

### The rest, up to a release

- **Installed hardware.** **Replace** on an LRU puts other hardware in its place and shows what that does to every connection first. **Add bus** on Connections takes you through a bus and the ports on it. **Quick add: basics only**, beside each Add button, makes a bare record that you complete later. LRUs that were entered one by one can share one description: **Combine LRUs** makes it from them. **Import DBC** on Connections compares a DBC file with a CAN or CAN FD bus and takes over what you choose, and **Export DBC** on a bus writes one: [docs/dbc.md](docs/dbc.md) says what such a file can hold. **Discretes**, **Analog I/O** and **Topology** are in the same workspace.
- **Topology** shows the whole aircraft by subsystem on one screen: which ones exchange messages, and by which kinds of bus. Choose a box or a line for its buses and messages, and open a subsystem to see its LRUs.
- **Signals, Messages and Routing** show the whole aircraft, to search and compare. **Auto-assign from requirements** proposes a layout from the range, resolution, rate and specified delay of the signals of a message. Routing shows who sends each message, who is a receiver of it, and whether a bus joins them. Under **Edit** on Routing, receivers of several LRUs can be set at once.
- **Checks** and **Timing.** Work through what does not add up. Timing adds up the end-to-end delay of each signal: the delay specified for the sender, the wait for the bus, the transmission and one period of the receiver. Where the signal has an end-to-end limit, the delay is held against it. Give a signal its fastest change, such as 10 kt/s, and Timing also shows how far its value can be off between two samples. Each term opens to the numbers behind it and a link to change them. Try another rate in the Rate optimization tab before you apply it. **Change rate step by step**, there and on a signal, keeps the rate that a signal needs apart from the rate its frames are sent at, and compares every bus and receiver before anything changes. **Resolve step by step**, on Health, Checks and Timing, says what makes a delivery late or what is missing from it, compares what could mend it, and goes on to the next one. Fix each problem, or accept a warning with a written reason. **Health** counts what has been verified, what fails and what nobody can tell yet. It also [compares a baseline](docs/design/health-comparison.md) with another one or with the working copy, figure by figure, with the records behind each.
- **Changes.** Review every value that differs from the last commit, and commit it with a message.
- **Baselines.** Release a frozen copy that every team works from. Errors and uncommitted changes block a release. So do missing approvals, if you choose that there for the project, and always in a [governed project](docs/approvals.md). **Prepare a baseline release** takes you through what is released, what has been verified, who approved it, and a review. Then it saves the baseline and writes its files to one folder: pin lists, requirements, the latency report, and the C and C++ headers that are ready. Wire codecs and MATLAB files for Simulink are added if you choose them. Every file names the same revision. **Import and export**, a button at the top, lists every file that can go in or out, and starts it.
- **Requirements** and **Code.** Export requirement text, C or C++ headers, and [MATLAB files with Simulink bus objects](docs/simulink.md). If you choose it, Code also makes the code between values and the bytes on a CAN, CAN FD or ARINC 429 bus in C or Python, with test vectors, and Wireshark dissectors for CAN: [docs/wire-codecs.md](docs/wire-codecs.md). A [file for simulation, SIL and HIL](docs/simulation.md) has the LRUs, messages, rates and encodings of the system as JSON. A [connection plan](docs/connections.md), made by the command line tool, says what one configuration connects: which variable fills which field, how it is converted, and what real hardware takes part.

If the ICD is in a workbook already, **Import spreadsheet**, under **Import and export** on Baselines, reads it, also when its sheets and headings are your own. **[docs/spreadsheet.md](docs/spreadsheet.md)** describes the format, how to map an older workbook, and what a spreadsheet does not hold.

**[docs/analysis.md](docs/analysis.md)** gives the equation and the limits of every figure for load, delay, encoding and error, and how it is tested. The workbench is not a qualified tool.

To practise, run **ICD Workbench: Open the Sample Aircraft…**: it puts a copy of a made-up aircraft in a folder that you choose. **ICD Workbench: Help** opens the how-to pages.

To look around without files, open an empty folder and press **Load the example project**. **Load the example with redundant LRUs** opens a smaller one, in which three air data computers share one description: **[docs/redundant-lrus.md](docs/redundant-lrus.md)** goes through it step by step. It also says what cannot be done with redundant LRUs yet.

![Checks: open problems, what each was compared with, and where to fix it](docs/screenshots/studio-review.png)

![Timing: the delay of one signal against its end-to-end limit](docs/screenshots/studio-timing.png)

## Install it

Download the `.vsix` of a version from the [releases](https://github.com/thubbard88/IcdDatabaseTool/releases), run **Extensions: Install from VSIX...** and pick that file. **[docs/install.md](docs/install.md)** has the rest: checking the download, upgrading, going back to an older version, and what has not been tested.

Until the first release is there, or to try the latest state, build the package with Node 22 or later:

```sh
npm ci
npm run package
```

This writes `icd-workbench-<version>.vsix`, to be installed in the same way.

Then click the **ICD Workbench** icon in the activity bar on the left. Its side bar lists the screens and the project's messages, LRUs, buses and signals, and selecting one opens it. The button in the status bar opens the workbench too.

### The side bar

The side bar is a tree: the screens, what you pinned and opened lately, the logical architecture (messages and their signals), the physical architecture (LRUs and buses) and the places to review the design. Clicking an item opens its record and opens it in the tree; the arrow closes it.

- **LRUs** open to their ports, then the bus each port is wired to, then the messages the LRU sends and receives there, then their signals. A port says which way it works, and what is missing about it: no hardware type, not in its LRU type, capabilities not defined, wiring problems. Ports wired to nothing are together under **Unconnected ports**. Messages an LRU handles that are on no bus are under **No bus**.
- **Message definitions** and **Descriptions** are listed once the project has a description, or a definition that several LRUs send. They open to their revisions, and these to the messages and LRUs that use them. Messages of one name then show who sends each.
- **Buses** open to their messages, and these to the signals the bus carries; a discrete link shows its discretes. A bus with nothing on it says "empty".
- **Pinned** and **Recent** are kept for each project, by where it is stored, in this workspace's storage on this computer. They are not part of the project's data and are never shown for another project. They refer to records by their permanent IDs, so a rename keeps them and a deleted record drops out. Right-click an item for **Pin** or **Unpin**; **Clear Recent** is on the Recent heading.
- **Errors and warnings** from the checks show beside the items they are about, as words ("2 errors, 1 warning") and as a badge, and as a total on the view. The checks run a moment after the tree is shown, once for each saved revision. A finding that is about several records is counted once in the total. A finding you have accepted on Checks is not counted. **Show Findings** opens Checks, for a message on that message's findings.
- **Add**, **Quick add: basics only**, **Edit** and **Delete** in the right-click menu open the steps, the form or the question the workbench has for that record, with its preview of what depends on it. The side bar changes nothing itself. Duplicate is not offered, because the workbench has no way to duplicate a record, and a bus is not deleted from here, because the workbench deletes a bus at once, without a question.

The magnifying glass at the top of the side bar is **Find Object**: what you choose there is selected in the tree.

The side bar shows what is stored: the project as last loaded or saved. Edits you have not saved are in the workbench only, so a new LRU, or a rename, appears in the tree after **Save**. Its badges follow the same saved revision.


### Commands and settings

| Command | What it does |
|---|---|
| **ICD Workbench: Open** | Opens the workbench, or brings it forward |
| **ICD Workbench: Find Object** | Finds a signal, message, definition, description, LRU, bus, port, frame, discrete, requirement, software variable or simulation signal and opens it. See [Find anything](#find-anything) |
| **ICD Workbench: Choose Data Folder** | Picks the folder that holds the data, and opens it |
| **ICD Workbench: Connect to Database** | Asks for a PostgreSQL database, the password and a project, and opens it |
| **ICD Workbench: Copy Project** | Copies the project to an empty folder or to a database, with its history |
| **ICD Workbench: Refresh** | Reads the project again |
| **ICD Workbench: Add Signal** | Starts the guided steps, or goes on with a signal that is not finished |
| **ICD Workbench: Add Message** | The same for a message and the frames that carry it |
| **ICD Workbench: Add LRU** | The same for an LRU and its ports |
| **ICD Workbench: Add Bus** | The same for a bus and the ports on it |
| **ICD Workbench: Import DBC** | Compares a DBC file with a CAN or CAN FD bus, and takes over what you choose. See [docs/dbc.md](docs/dbc.md) |
| **ICD Workbench: Import Spreadsheet** | Compares an Excel workbook or CSV files with the project, and takes over what you choose. See [docs/spreadsheet.md](docs/spreadsheet.md) |
| **ICD Workbench: Replace LRU** | Asks for an LRU and starts the guided steps to give it other hardware |
| **ICD Workbench: Combine LRUs** | Asks for an LRU and starts the guided steps to give it and others of its kind one description |
| **ICD Workbench: Change Signal Rate** | Asks for a signal and starts the guided steps to change its rate |
| **ICD Workbench: Resolve Late or Unassessed Delivery** | Asks for a delivery that is over its end-to-end limit or cannot be judged, and starts the guided steps to correct it |
| **ICD Workbench: Show Messages Sent by LRU** | Asks for an LRU and lists what it sends |
| **ICD Workbench: Show Overloaded Buses** | Lists the buses over their load limit, and says when the load of others is not fully known |
| **ICD Workbench: Show Unassigned Signals** | Opens Signals on those that are in no message |
| **ICD Workbench: Generate Latency Report** | Opens Timing with the report, to choose what it covers and save it |
| **ICD Workbench: Compare with Baseline** | Asks for a baseline and compares the working copy with it |
| **ICD Workbench: Open Ports of LRU** | Asks for an LRU and opens its ports, where its LRU type is defined |
| **ICD Workbench: Prepare Release** | Starts the guided release, or goes on with one that is not finished |

Open, Choose Data Folder, Connect to Database and Refresh are also buttons at the top of the side bar. Copy Project is in the **...** menu there. All of them can be run while the workbench is closed.

#### Find anything

**Find Object** takes words in any order: `mach`, `ICD-MSG-0142`, `can-a airdata frame`. Each has to be in the name, the ID, the kind or the place of a record. The record itself comes before what only belongs to it. The first 50 are shown; type more to narrow them down. A requirement is also found by an ID it had before the project changed to IDs that keep their meaning, and is shown under the one it has now.

- It searches the **working copy**: what the open workbench shows, unsaved edits included. While the workbench is closed it reads what is stored. The side bar shows what is stored, so a record that was never saved is opened but has no item there.
- Generated requirements are found by ID (`HLR-0611-020`), or with `hlr` or `llr` and the name of the signal. A requirement kept elsewhere opens the message or signal it is linked from, and one entered in Signal bindings opens that row.
- **A software variable or a simulation signal** is found by its name, or a part of it: `air_1.cas_kt` or `cas_kt`. The answer says which LRU has it and for which signal, and opens that row in Signal bindings. The search on **Signals** finds the signal by the same names, and says so below the signal. **Signal bindings** has a search over all LRUs, which also finds software requirements.
- When a record was deleted, or another project was opened, while the list was open, nothing is opened and you are told why.

| Setting | What it is |
|---|---|
| `icdWorkbench.dataFolder` | The data folder: an absolute path (`~` is your home folder), or a path relative to the workspace folder. The default is `icd` |
| `icdWorkbench.storage` | `folder` (default) or `postgres`. The commands set it for you |
| `icdWorkbench.postgres` | The server, port, database, user name and project. Never the password |
| `icdWorkbench.postgresEncryption` | `auto` (default) encrypts the connection unless the server is this computer. `always` or `never` |
| `icdWorkbench.postgresCertificate` | A root certificate file, when your organisation issues its own |
| `icdWorkbench.userName` | Your name, recorded with every change you save. When it is empty, Git's `user.name` is used, and without that the workbench asks once. It is kept in your own settings. An email address is not accepted |

`Ctrl/Cmd+S` saves and `Ctrl/Cmd+Z` undoes the last edit.

### Tested with

| | VS Code 1.85.0, the oldest supported | VS Code 1.151.1 |
|---|---|---|
| Windows (Server 2025, x64) | 24 December 2026 | 24 December 2026 |
| macOS (Apple silicon) | 24 December 2026 | 24 December 2026 |
| Linux (Ubuntu, x64) | 24 December 2026 | 24 December 2026 |

Tested means that the smoke test installed the package and worked with it: commands, all screens, edits, and saving to a folder. For every change, CI runs it on these three systems, on 1.85.0 and on the VS Code that is current that day. Saving to a real PostgreSQL server is tested from Linux only.

Not tested yet: Positron, Windows and Linux on ARM, a data folder on a network drive, and remote windows such as WSL and SSH.

### Limits

- One project per window. In a workspace with several folders, a relative path counts from the first.
- The connection to a PostgreSQL database is new. It is tested on PostgreSQL 16, 17 and 18.
- In a folder and in an ordinary database project, names are typed and not checked, and an approval is a note that others can change, not a signature. A missing one does not block a release unless the project is set to do so, and the release says which were missing.
- In a governed project the server checks the accounts, rights and approvals. It does not run the checks of the design. The project is protected against changes by users: the administrator of the database is trusted. Nobody outside has reviewed it yet.
- [Who may approve and release](docs/approvals.md) says what holds where, and what is planned.
- [A second check before a governed release](docs/checker.md) sets up the program that checks a governed project again with an account of its own.

## Save, Commit and Git

Saving and committing are two steps, and Git is a third, outside the workbench.

| Step | Where | What it does |
|---|---|---|
| **Save** | The bar under the header | Writes your edits to the files. Until then they are only on screen: **Undo** steps back one edit, and **Discard changes** drops them all, after asking. The bar also shows the project, where Save writes, and any conflict or problem with the storage; **Details** has the rest |
| **Commit** | The Changes screen | Records what changed, who changed it and why, as a revision such as r119 **inside the data files**. It saves the project at once, with every edit in it, so there is nothing to save afterwards. Neither **Undo** nor **Discard changes** takes a commit back. Baselines are made from committed changes only |
| `git commit` | Git, outside the workbench | Records a version of the files themselves, for sharing and backup |

A good order: save while you work, commit when a change is complete, then `git commit` and push. The workbench never runs Git. With a [database](docs/database.md) there is no third step: Save shares your work with everyone who uses it.

A **release** on Baselines is saved at once in the same way, and cannot be undone. So is releasing a revision of a shared message definition or of a description. When a commit or a release cannot be stored, there is none: your edits are still there, and the page says why. It also stops when somebody else has saved in the meantime. Their changes are then added to yours, for you to look at before you try again.

### Who changed what

Every update has a name and a time. A save marks each record it changes with your name, and a commit, a release and an accepted warning hold the name of who made them. An approval names who approved, and is marked with who recorded it. **Changes** shows who last saved each pending change, and finds the same for any item by name or ID. Nothing is saved without a name.

This is a **recorded name, not proof of identity**: anyone can type any name, and anyone who can edit the files can change one. Where you need proof, a folder has what guards the files, such as signed Git commits and the access rights of the repository: **[docs/git.md](docs/git.md)** tells how to set that up, and what it does not cover. A [governed project](docs/approvals.md#names-typed-or-checked-by-the-server) in a database has accounts that the server checks, on commits, approvals, releases and accepted warnings. No email address is stored.

What has no name reads "Not recorded": data from before names were kept, and records that a script or a text editor changed. The workbench does not guess.

## Where the data lives

The ICD data is separate from the extension. Unless you choose otherwise, it is a folder of JSON files that you pick, and best kept in a Git repository of its own. It can also be kept in a PostgreSQL database: **[docs/database.md](docs/database.md)** tells how to set one up, connect, copy projects in and out, and back up. **[docs/operations.md](docs/operations.md)** has the steps for an upgrade, a backup and a recovery. The rest of this section is about the folder. **[docs/data-format.md](docs/data-format.md)** describes every file and field, for scripts and other tools.

- Without a data folder, edits are kept in memory only. Choose an empty folder to save them: the workbench then offers **Save project here**. It never saves over a project that is there already.
- A folder without data files opens as an empty project, whatever other files are in it. A folder that holds only some of the files, or damaged ones, is reported and left alone.
- Files changed on disk, by a script or a checkout, are loaded again. With unsaved edits open, changes that do not overlap are combined, and you choose between the rest side by side.
- Edits that are not saved are kept on this computer, a moment after you make them. After a reload, a restart or a crash, the workbench names them the next time you open the project, and asks: **Restore** or **Discard**. [What is kept, and where](docs/operations.md#edits-that-are-not-saved).
- A save is all or nothing. One that was interrupted is finished the next time the folder is opened.
- A folder written by a newer version of the extension than yours is not opened, and never written to. Values your version does not know are kept.

The workbench keeps working files in the data folder while it saves, all with names that start with `.icd-`. Put this in the `.gitignore` of the data repository:

```gitignore
.icd-*
```

If a `.icd-journal-unused-<time>.txt` stays behind, a save was interrupted and the files changed before it could be finished. It holds what that save would have written. [The data format](docs/data-format.md#other-files-in-the-folder) lists the others.

### More than one person

- **Database.** Works like the same folder, below, and changes by others show within seconds.
- **Same folder.** If someone else saved first, their work and yours are combined and stored together, and you are asked only about what you both changed or what does not fit together. All commits are kept: theirs keep their labels, yours go on top and take the next free one (your r120 becomes r121).
- **Git branches.** Each works in a clone, on a branch, and Git combines the files. See below.

### Working on Git branches

Each commit of the workbench, each release, and each LRU, message, definition and receiver has a file of its own, and so have the flight software variables of each LRU. So two branches that each hold commits, or each add an LRU, or each add a variable to different LRUs, merge with nothing to settle, also with the merge button of GitHub. The workbench then shows the commits of both, each version as its author left it. Two commits may have the same label; part of their ID tells them apart.

What a team does:

1. **Update together.** This form of the folder is new (format 5). Earlier versions do not open it, and leave it alone.
2. **Merge the open branches first**, with the version you have. Then one person opens the project, saves, and agrees to convert it. A very large project takes a minute or more for that, once, and the editor shows how far it is. Commit that in Git and push it, and let everyone pull before they go on.
3. Work on a branch, and commit in the workbench as well as in Git. Merge often: pull the main branch into yours before you add many records.
4. **After every merge, open the project and look at Checks.** Git combines lines and knows nothing about the design. Two branches can each be right and together be wrong: both chose one CAN ID, or one removed a signal that the other sends. Checks reports that as an error. Nothing is repaired without you.

What still makes Git stop:

| Both branches | Git stops at | What to do |
|---|---|---|
| changed the same field, or fields next to each other in one record | the file with the record, and the same file in `committed/` | Choose, and settle both files the same way |
| **added a record at the end of the same list** (two signals, two buses) | that file, and the same file in `committed/` | Keep both records, each one whole, with a comma between them |
| touched one record: one removed it, the other changed it | the file with the record, and the same file in `committed/`. Git leaves the changed one there | `git rm` both to remove it, `git add` both to keep it. When it is kept, the workbench names it on opening |
| made a release | `project.json`, at `releases` and the labels above it | Keep both entries, and let one of them be `Released` |
| added the same receiver to a message | the file in `subscriptions/`, at who did it | Take either side whole |
| made the next revision of one definition or description | the file of that revision, and the same file in `committed/` | Keep one, and make the other again as a further revision |
| changed or added the same or neighbouring records of a list | `people.json` | Nothing to choose: `git add people.json`. The workbench reads it as it is |

The workbench does not open a folder with an unfinished merge, and names the files. Do not use `merge=union` for any file but `people.json`: it can run two records into one. The workbench notices that, and refuses the file.

New records get a random number of six digits, such as `ICD-DEV-482137`, so that two people do not draw the same one. Existing IDs stay as they are.

The files of commits, releases and released revisions never change. If one is edited or gone, the workbench says so when it opens the project; put it back from Git. A clone on Windows may have other line ends: that makes no difference.

To spare yourself the stops at `people.json`, which holds who last changed each record of a list, put this in the `.gitattributes` of the data repository. Git then keeps both sides by itself, though not when GitHub merges.

```gitattributes
people.json merge=union
```

## Software as blocks

You can draw the software of an LRU as blocks, with lines between their ports. A port at the edge of a program is a signal of the ICD. A block is hand-written C++, a chart of states, or a logic diagram. The workbench checks the diagram, holds each block against its requirements, and writes C++17 with a test harness. The code of a code block is yours.

It is not Simulink: there is no simulation of a whole program, and nothing was compared in MATLAB. [Software blocks: reference](docs/software-blocks.md) says what is supported and what is claimed.

## On a build server

The command line tool runs the same checks, delays, comparisons, headers and release files without an editor, with Node alone. It only reads the data folder, except to finish a Git merge, and its exit code tells a failing check from a critical path that nobody can judge. **[docs/cli.md](docs/cli.md)** has the commands, the JSON and examples for GitHub Actions and TeamCity.

```sh
npm run build:cli
node dist/cli/icd-workbench.js validate path/to/icd
```

## Develop it

Press F5 in VS Code ("Run ICD Workbench extension") to open a window with the extension loaded. To work on the UI alone in a browser, with the sample project held in memory, run `npm run dev`.

| Command | What it does |
|---|---|
| `npm run typecheck` | Checks types, and the extension host once more against Node 18, which VS Code 1.85 runs |
| `npm test` | Unit and screen tests. The tests that compile the generated headers need `cc` and `c++`; without them they are skipped here, and fail in CI. The one that runs the Simulink export needs MATLAB: `ICD_MATLAB=<path of matlab> npx vitest run test/simulinkMatlab.test.ts` |
| `npm run package` | Builds the `.vsix`, and fails if it holds a file that is not meant to ship |
| `npm run notices` | Writes the licence notices of the code and fonts in the package. Build first |
| `npm run smoke` | Installs that `.vsix` in a downloaded VS Code with a throwaway profile, and works with it. Opens a window. `npm run smoke -- minimum` uses the oldest supported version. On Linux without a display, put `xvfb-run -a` in front |
| `npm run help-pictures` | Takes the pictures of `docs/help` again from the program itself, in a headless Chrome. It fails when a step of the pages does not work any more. The steps are in `scripts/help/steps.ts` |
| `npm run benchmark` | Times storage, calculations, and what people wait for, on 10,000 signals, 300 LRUs and 1,000 commits and on a small project. `-- --check` compares with `scripts/benchmark.limits.json` |
| `node scripts/oldVersions.mjs` | Writes data folders with the code of released versions, or has those versions open a folder |
| `npm run build:cli` | Builds the command line tool as one file, `dist/cli/icd-workbench.js`. `npm run package:cli` also packs it for npm, in `build/`. Neither publishes anything |
| `npm run sample-data -- <folder>` | Writes the example project to a folder |
| `npm run sample-aircraft -- <folder>` | Builds the large sample aircraft, see below |

CI runs all but the last two on Linux, with the smoke test on both versions. On Windows and macOS it runs the tests, the package and the smoke test. A job without a database server sets `ICD_TEST_POSTGRES` to `none`.

The database tests run on an embedded PostgreSQL, through the real driver. To run them on a real server as well, name one in `ICD_TEST_POSTGRES`, for example `postgres://postgres:secret@localhost:5432/postgres`. The account must be allowed to create databases and roles. Each test file makes a database of its own and removes it. CI has such a server, and fails without it.

| Path | What it holds |
|---|---|
| `src/extension/` | Extension host: opens the webview, loads and saves the project |
| `src/cli/` | Command line tool. It adds no rules of its own: results come from `src/core/`, projects through `src/storage/` |
| `src/storage/` | Storage interface, checks shared by every backend, JSON file format, host/webview messages |
| `src/core/` | Data model types, protocols, analysis, edits, imports, reports and code generation, and the stored form of a project. It imports nothing from the other folders. See [docs/design/architecture.md](docs/design/architecture.md) |
| `src/webview/model/` | Sample project, the store screens read and write |
| `src/webview/lib/` | What belongs to the page: addresses, focus, what is chosen, drafts and guided workflows |
| `src/webview/screens/` | One component per screen |
| `src/webview/components/`, `theme.css` | Shared components and design tokens |
| `test/` | Vitest tests |
| `scripts/` | Sample data, package check, smoke test, release check |
| `docs/` | Installation, making a release, the data format, the database, the command line tool, the wire codecs, design notes and screenshots |

[docs/releasing.md](docs/releasing.md) tells how to make a release.

After a change to the dependencies that ship, run `npm run build` and `npm run notices`, which writes `THIRD-PARTY-NOTICES.md` from their licence files. `npm run package` fails when it is out of date.

When you add a stored field, add it to `docs/data-format.md` as well: a test compares the two.

Storage sits behind `ProjectRepository` in `src/storage/repository.ts` (`load`, `save` against a base revision, optional `watch`). There are two backends: JSON files (`jsonRepository.ts`) and PostgreSQL (`postgresRepository.ts`). To add one: write a class that implements the interface, add its kind to `src/storage/location.ts`, a case to `backend` in `src/extension/extension.ts` and a setting to choose it, and package its driver. The checks on what is read and written are put around every backend, and `test/repositoryContract.ts` tests the rules it has to keep.

A new field of a record needs nothing in either backend, only its check in `validate.ts`. A new part of a project also needs an entry in `checked.ts`, and one in `layout.ts` for the file it goes in; the database takes it as it is. The tables are in `src/storage/postgresTables.ts`; a released form of them is never edited, only followed by another step. [docs/design/storage-backends.md](docs/design/storage-backends.md) explains the design.

Requirements are in [ICD_REQUIREMENTS_DRAFT.md](ICD_REQUIREMENTS_DRAFT.md) (original notes: [ICD_GENERATION_TOOL.md](ICD_GENERATION_TOOL.md)). Changes by version are in [CHANGELOG.md](CHANGELOG.md).

### The large sample aircraft

`npm run sample-aircraft -- <folder>` builds an invented twin-engine transport with 60 LRUs, to try the workbench on a large project. It is not the Puffin P-212 that the workbench opens as its sample. The folder has to be empty or not there yet; nothing is written outside it, except the bundled script in `build/`. Every run writes the same bytes. The `README.md` in the folder says what is in it and which errors and warnings are there on purpose.

The script is in `scripts/aircraft/`. It starts from the project in `scripts/aircraft/start/` and adds the aircraft, described as tables in `systems/`, with the same operations that the screens use. `test/sampleAircraft.test.ts` builds it and holds the errors against that `README.md`, which is `data-readme.md` here.

## Licence

[MIT](LICENSE): free to use, change and share, for commercial and personal use. The code and fonts from others that the package holds are under their own licences, in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
