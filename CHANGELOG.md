# Changes

## Not released yet

- **A discrete has a flight software variable, at the LRU that sets it and at the one that reads it.** Enter it on **Signal bindings**, on the page of the LRU or on the page of the endpoint, also for Simulation. It is part of the ICD and waits for a commit. The first one asks before it is saved, as versions up to 0.0.30 no longer open that project afterwards; every other project stays as it is. In a governed project the administrator first runs the script of `icd-workbench govern update` (#338).
- **Names of variables can be checked against the names that the software really has.** On the page of an endpoint, **List of names › Read a list…** takes a CSV file with `name`, `type` and `access`, shows how many variables are in it before it is used, and warns of a name that is not there (with the closest ones to take), a received value at a read-only name and a type that differs. The connection plan says what was checked in the new field `symbolLists`, and so does `connections` on the command line. Without a list nothing changes (#339).
- **Names of variables are entered faster in a large project**, and nothing typed is lost: **Fill many** asks before names that were typed or pasted go, and its preview fits a narrow window. Beside the software variables of an LRU each count is said once, and **Signal bindings** also says how many signals are left to name where one is sent on several paths (#373).
- **One word: software endpoint.** Screens, findings, messages and docs no longer say "target" for Flight software, a SIL, a HIL rig or a recorder. Files, their column names and command options are as before.
- **Compare software endpoints side by side, and choose among many.** On the page of an LRU, **Choose endpoints** is a menu with a search that says for each endpoint how much of the LRU it names and where it runs it. Up to four stand side by side, each with its count at the head of its column, and the choice is kept when the project is opened again (#373).
- **Many variables at once, in one place.** On **Signal bindings**, **Fill many...** takes the names from a pattern, a pasted column, a like LRU, a CSV file, another software endpoint or suggestions, shows what would be made before anything changes, and one Undo takes it back. A signal that is sent on two buses can get one name for both (#373).
- **Software variables stand on the page of every installed LRU.** One table under the messages shows what Flight software, a SIL or any other software endpoint calls each signal, with the open ones counted. Click a cell, type the name and press Enter: the type comes from the ICD, and **Use ... here too** gives the name to the other bus of a signal that is sent on two. A line says whether the ICD changed. The names are the same as on **Signal bindings**. They take the place of the folded **Names in software**.
- **Software endpoints have a page of their own.** **Software › Endpoints** lists every program that has its own names for signals: how it runs, its variables, what is still open and where it runs. **+ Add endpoint…** adds SIL, HIL, Iron bird, a recorder or one of your own, several in one step, and can start with a copy of the names of another. It takes the place of **Manage targets** (#373).
- **One software endpoint is seen across the whole aircraft.** A click on its name on **Software › Endpoints** opens every variable it has, by LRU, by message or in one list, with the signal and the paths that each one stands for and what is still open in a configuration. Type a name there, fill many, find one, export them as CSV, and see names used twice or a type that differs. The head of an endpoint on the page of an LRU opens it at that LRU, and the head of a group opens the LRU (#373).
- **Two people can set up the same database at the same moment.** The second one could get the error `relation "meta" already exists`. Nothing was lost by it.
- **A spreadsheet of a supplier does not set what the aircraft requires by itself.** “Update rate” and “Resolution” are read as what is sent, or wait until you say what they are, as “Accuracy” does. A figure in another unit than its signal is not taken, and the preview shows an example value, the destination and its meaning for each column (#374).
- **A library package no longer sets what the aircraft requires.** The rate, resolution, accuracy and end-to-end limit it states for a signal are taken only when you tick the box, and never replace yours. The preview counts what is not taken (#374).
- **A DBC import shows the receivers that the file names.** Untick any that you do not want, and read why one cannot be made. The button that applies the import says how many are made. A node called FCC_1 is no longer taken for FCC-1 where the project has both (#374).
- **One line says how far an LRU description is**: ports, sends, needs, signals with an encoding, supplier references and what is still missing. A count that asks for something opens the list of just that. It replaces **Definitions complete** and the counts on the section buttons (#374).
- **An upgrade of LRUs starts with none selected.** **Upgrade LRUs**, **Update supplier ICD** and **Move to another revision** list each LRU with the revision it has, the proposed one, the receivers and the bindings it reaches. Tick some or press **Select all**; the button says how many. **Upgrade step by step** starts with none selected too. On the page of one LRU that LRU is ticked (#374).
- **Topology is easier to read.** The page is called **Topology**, as its tab is. In the close drawing, a shaded stripe leads from each LRU on the right, so that a mark is not read against a box on the left. Beside the Properties panel the boxes keep what each LRU is, and a long subsystem name takes two lines. Where the bus names stand close, each kind of bus is said once, over its lines. The box under the drawing about an LRU has a heading that says which messages it lists. In a narrow window, the panel of a chosen subsystem is low and leaves the overview in sight. **Add bus** is on the overview too (#372).
- **Smaller points are clearer.** **Installed LRUs** is grouped by subsystem, **Philosophy** links to the overview, a message name is not broken at its hyphen, **unavailable paths** say what they are and can be shown, and a spreadsheet import asks for the unit of a bus speed that has none (#372)
- **The status bits of an ARINC 429 word are compared by what they mean.** A sender whose SSM 11 says “normal operation” no longer fits a receiver that takes 11 for a failure warning, and each code that differs is listed. “Valid” and “normal operation” are the same. A meaning that is missing or not known is **Unassessed**, with the reason: it is no mismatch, and the sender is not accepted by itself (#374).
- **Which revision a receiver is taken to read no longer depends on the order of its list.** One that fits is always found. If none fits, you see the complete one with the fewest differences, and where only an incomplete one is accepted, what it does not state is named (#374).
- **What is sent and what a receiver expects stand side by side for one path**, on Receives and Checks: the sender, port, bus, word or frame and need in one line, then each field with units and a verdict in words, **Match**, **Compatible**, **Mismatch** or **Unassessed**. Only the differences are shown at first, with how many matches are hidden (#374).
- **Topology can be read in a large aircraft.** Choose a **Subsystem**, or one LRU and its neighbours, and only those are drawn, close together: boxes at both sides, one line for each bus between them, and arrows for who sends and who receives. The same drawing is used for a choice of buses and for more than 20 LRUs. Redundant LRUs stand together in a frame. What you select stands out and the rest is faint, the filter can always be folded, **Show on Topology** puts the LRU in the middle of the screen, and a bus opens on **Connections** with its settings under its row (#370).
- **Topology starts with the whole aircraft on one screen.** Each subsystem is a box with its LRUs, and a line joins two that exchange messages, with the kinds of bus in words and an arrow to the one that receives. Choose a box or a line to see its buses and messages, or **Open** a subsystem to see its LRUs. A table below says who sends to whom. A project with up to eight LRUs still starts with the drawing of every LRU (#370).
- **Pages read faster.** Under the name of an LRU, one line says what it sends and receives, with jumps to both, and the name stays in the picture. **Connections** has a search and a filter by kind of bus. A message page jumps to its bits and receivers, a long **Completeness** card folds, **Receives** names the signals and **Show messages** brings the list into view. A rate typed with no unit, such as "250", is asked back and no longer read as 250 bit/s (#370).
- **What an LRU expects can be entered before anybody sends it.** On a description, **Needs › Add an input** opens the fields of a word or frame, with the port chosen, and makes the message and the input in one step. A sender that is the same on the wire is accepted. Otherwise Receives and Checks show what is sent beside what is expected, field by field, also where one LRU sends its own ID. An edit of a sender shows each value on the wire before and after, says first when another unit expects the message as it is, and can give the sender its own copy, with its own name. Under **More**, an input can have its own slowest rate, time-out, steps and an ID set on each unit. A port change on hardware with a released specification asks for a reason or a new hardware revision (#370).
- **One message between LRUs is one form.** On the page of an installed LRU, **Receive a new message** and **Send a new message** ask for the other LRU, the bus and the message: one that is waited for or described already, or a new frame or word. Ports, specifications and sources that have to change for it are listed under **This also changes**, and one Apply does all of it. A released revision stays, and only the LRU concerned moves to a new one. A receiver that is strapped to another ID gets the message a second time, under that ID. A message that is packed for several buses can go out on all of them at once, such as on CAN and on ARINC 429. **Send an existing definition** opens the same form. A description can be put on the LRUs of its hardware that lack it, with **Use this specification for…**, which also adds what they send and read now to it (#370).
- **Many signals are entered in one table.** On a port under **Sends**, **Add from another port...** puts the signals that are sent on another port on this one, with bits, scale and rate proposed, and **Paste rows** reads a table copied from a spreadsheet or a PDF. **Edit requirements** changes rate, resolution, delay, limit and description of all signals of a description at once. One Undo takes each back. What cannot be read in a pasted table is marked, never filled in. A committed signal that is replaced is now also replaced in a description that no installed LRU uses (#370).
- **Receivers of several LRUs can be set at once.** On **Routing**, under **Edit**, select the cells, choose **Receive** and apply: each LRU gets the input of its description as on **Receives**, what cannot be made is listed with the reason, and one Undo takes it back.
- **Entering a word or frame takes less typing, and takes what the supplier sends.** **Edit** beside a word or frame, on a description and on **Messages**, changes label or ID, rate, bits, scale, byte order, SDI and SSM of one that exists. A rate or scale that is coarser than required is saved, shown in amber and listed on Checks with both figures and who receives it. A CAN frame can be entered in Motorola byte order. **Save and add another** keeps the message, the rate, SDI and SSM. SDI and SSM offer the usual values, the signals of this description are listed first, and the specified delay says what it means as you type it (#370).
- **Fewer steps for names in software, and clearer findings.** On **Signal bindings**, **Name by a pattern...** names every listed path from a pattern such as `eicas_{signal}_{bus}`, with type and unit, in one Apply. A column copied from a spreadsheet can be pasted onto the cells, Tab goes to the next cell without a name, and `bool` is accepted as a software type. A path on a bus that the LRU is not on reads **Not used here** instead of Unavailable. **Checks** lists what keeps a frame out of a generated header, and two messages of one definition from one LRU get different names in code, which Checks says. Sources with the same name show their ID or label, a revision that is not accepted is named with the accepted ones, and a description lists ports that only receive (#370).
- **What must be read is no longer cut off.** Names, figures and units in the tables are shown whole, the columns of **Routing** tell LRUs apart, and every screen takes the width of the window. In a window under 1300 pixels, **Routing** starts with the properties closed and the filters folded. **Paste rows** keeps a unit such as kg/h and puts a new ID in a new message (#370).
- **Installing and wiring take one pass.** A port can get **New bus for this port** while you install, receivers you tick get their free port wired, one without a free port gets a new one with one click, also in the bus wizard and in Add connection, and what a wired port is described to send goes on the bus unless you untick it (#370).
- **Less on the screens.** A value is marked only where one LRU has its own (**set here**); the badges are gone. A frame has one **Duplicate** control. The list of descriptions is searched and scrolls by itself. A new part is added without a preview. One word for one thing: **Discard draft**, **Specified delay**, **Required rate**, **Required range**, **Frame ID**. A line that says what was done goes with the next edit and with Undo. **Change several signals** is **Set rate or delay of several signals**, and **LRU descriptions** on Installed LRUs is the **Descriptions** tab (#370).
- **Messages that say where to make a change name a page that can make it.** Several sent you to Routing, or to the LRU catalogue, for what is now changed on Messages, on the LRU or on Analog I/O. **Installed LRUs** has one name everywhere, a place is written “on CAN-A at CAN1” everywhere, and **Connect ports** of an analog link opens Analog I/O.
- **Describe an LRU first.** An interface is now built in four steps: describe the LRU, install and connect it, subscribe, analyse. The first needs only the specification: no bus, no installed LRU and no receiver. Begin with **Describe an LRU** on the first page. **Use an existing description** and **Start with a signal** are beside it, and **Philosophy** shows the four steps with the screen of each (#307).
- **The screens follow the steps**, in six workspaces: **Descriptions**, **Aircraft**, **Catalogue**, **Analysis**, **Software** and **Release**. "LRU types" and "Interfaces" are now one LRU description, and buses and connectors are one screen, **Connections**. Old addresses of screens still open the right place (#307).
- **A supplier specification is entered word by word or frame by frame.** On a description, **Sends › Add word** (ARINC 429) or **Add frame** (CAN and CAN FD) enters the label or ID, the rate, the bits, the signals and the message in one form. It lists what will be created first, one Undo takes it back, and no bus is needed (#307).
- **Descriptions with hundreds of words stay usable.** Search what an LRU sends by label, frame ID or signal, filter it by protocol, direction or what is incomplete, and fold ports, words and frames. **Duplicate** begins a word, frame or signal from one that exists; its label or ID and its names are left for you to give (#307).
- **End to end compares the sources of a signal** at one receiver: port, bus, identifier, rate, resolution, slowest delay, limit and margin, side by side. A source that does not arrive stays in the list with the reason. It also shows what takes part in the path under the chosen configuration (#307).
- **Each way of importing says what it brings and what it needs.** **Add a description** says it for each way in. A supplier's package shows its revision and what it depends on, and a spreadsheet import says which sheet and column is read as what and which rows are left out, before you apply (#307).
- **Before a shared definition changes or a supplier revision is taken, you see what it touches**: the installed LRUs, their paths, the signal bindings that would be set aside, and the subscriptions that would no longer be available. **Update supplier ICD** on Revisions shows changes in meaning apart from changes in packing, and moves only the LRUs you tick (#307).
- **Signals that resemble the one you type are shown** while a word or frame is entered, with where they are used. Compare the meaning and the encoding, then reuse the one that exists or give yours a name of its own. Nothing is reused because of its name (#307).
- **A receiver can be chosen only for a message that is defined and arrives at it.** On **Receives**, on the page of an installed LRU, the others stay in the list with the reason and the place to mend it. What you have already stays, and **Checks** reports it once. A spreadsheet or DBC import can leave receivers out for the same reason, and its preview names each of them and why (#307).
- **Signals, Messages and Routing show the whole aircraft**, and their rows lead to the LRU, and to its description if it has one. A receiver is now chosen on **Receives** of the LRU. What has no other place yet, such as the definition of a signal or a frame that exists, is still changed where it was (#307).
- **Signal bindings can be entered on the installed LRU**, under what it sends and receives, and **Analysis › End to end** follows one signal of one LRU along one path, with what is required, specified and calculated (#307).
- **What an LRU sends is no longer taken for what the aircraft requires.** A new signal that is entered with a word or frame had the rate and scale of that word as its required rate and resolution, so it always passed. The form now has boxes of their own for what is required. They can stay empty, which reads **Not stated**, and a result without a requirement is **Unassessed**, also in Checks and Health. Signals you have stay as they are. A message is complete without a requirement, so a DBC import now chooses the receivers its file names where it left them out before (#361).
- **A path that is lost stays in sight while another one still delivers.** End to end and Checks name it, with why and where to connect it again, if a name, a chosen path or a wired port says that the LRU was to receive there (#360).
- **A wired LRU that sends nothing says so**, with a button for each message that puts it on the bus. An incomplete word or frame lists every box to mend at once, and a review of an upgrade shows the paths and bindings it touches (#362).
- **Unsaved edits are offered after a crash on Windows also when the editor is started again at once.** Now and then they were not, and nothing was said, as Windows had given the process number of the old window to a part of the new one. They were still on disk, and offered the next time (#357).
- **The draft of all requirements takes a third of the time** in a very large project. It had become three times slower with 0.0.27 (#357).
- **Whoever is overtaken by another save no longer holds up the others** while it is worked out what changed: the project folder is free again about five times sooner (#357).
- **A project that was closed just as it had been checked is no longer watched on.** Since 0.0.30 its folder or database was asked for changes and rights until the editor ended. In a very large folder the rights are also asked for less often (#357).
- **Type in any drop-down box to find a name.** Open it, or just start to type on it: only names with a word that starts with what you type stay, those that begin with it first. Brackets and capital letters do not count, so “cal” finds [Calibrated Airspeed], and “eng 1 oil” finds [Engine 1 Oil Pressure].

## 0.0.30

- **A project in a PostgreSQL database can be governed.** The server then checks, by the account each person signs in with, who may edit, approve and release. Nobody approves their own work unless the project manager allows it, any new commit ends the approvals, and commits, approvals and releases are protected against changes by users. It needs PostgreSQL 16 or newer and is switched on by the administrator of the database. Every other project works as before (#181) (#182).
- **A governed project has its screens.** The bar says which account is signed in, and a name the server checked is told apart from a recorded one. Approving, taking an approval back, releasing and taking back an accepted warning are done at once and ask for no name, also for somebody who cannot edit. The new page **Protection**, linked from the approvals and the bar's details, shows the state of the protection, the rights, the rules for approvals, the events and what was refused (#181) (#182).
- [The guide for a database](docs/database.md#make-a-project-governed) has the steps for a governed project, with the roles each account needs (#181).
- **Colleagues who approve do not disturb who edits.** In a governed project an approval, a release or a right given by somebody else takes no step of Undo and holds up no save or commit. When a commit, a release or a save was not made, for another change, the bar says so until the next try. A guided draft can be left with rights to read only (#181).
- **A project that you may not edit opens to read only.** The workbench asks what the account may do in a database, or whether the folder can be written. Every screen, search, export and report works; what would edit is off and says why, and **Save**, **Commit** and releases are not offered. A right that is taken away, or a refused password, keeps your unsaved edits, and you can save a list of them (#181).
- **Discretes have rows on Signal bindings**, at the LRU that sets each one and the LRU that reads it, with names for your own targets and recorders, in CSV, search, **Set aside** and the connection plan (`discretes`). A flight software variable or simulation signal of a discrete cannot be stored yet, so those cells say so and the connection is not complete. A plan with a name for a discrete is of format 3, which the reader of 0.0.29 refuses: update the programs that read it. Other plans stay at 2 (#338).

## 0.0.29

- **A new form of the project folder, format 5: everybody has to update, at the same time.** Merge open Git branches first; [the data format](docs/data-format.md#version-5) says what to do with a branch that is merged later. The first save then asks, and writes nothing on no. A project in a database asks before the first flight software variable with a unit or a physical path is stored. After either, versions 0.0.28 and earlier refuse the project and leave it alone. Each LRU now has a file of its own for its variables, so two Git branches that add variables to different LRUs merge. Commits, releases and approvals stay as they are (#293).
- **Signal bindings go by physical path**: the frame, and the port where it is received. Two paths of one signal can have a flight software variable and a signal binding each. The page has a row for each path, and **Routing** has **Paths**, where you tick the ports or buses that count. CSV files, the spreadsheet, search, copy, suggestions, coverage and the Signals page go by path too. A CSV row from 0.0.28 applies where one path fits, and is otherwise refused with the choices. Data without a path is not converted. Version 0.0.28 shows no targets once a signal binding has a path, and leaves them as they are (#276).
- **No name moves by itself.** Where a frame, a port or a source goes, or a signal is taken out of a message, the names of that path are set aside and kept: before, they went along to another source, and a variable was deleted with the signal. The preview, or a line after the edit, counts them. **Set aside** offers the paths there are. Names that are not assigned to a path are listed and assigned on **Signal bindings**, and **Checks** warns of them. Opening a project can write paths into names, for what a Git merge or an older version changed since the last commit: the save bar says so, and it is yours to save (#276).
- **Programs that read the connection plan have to be updated.** It is of format 2, with a variable for each path, and a reader of format 1 refuses it. The file for simulation keeps its format: a signal whose paths have variables of their own is in the new `variablesByPath`, and a program that does not know that list finds no variable for it. The Simulink file has `frame` and `port` beside it. Requirements name the variable of each path, with new IDs below those there are; no ID that exists changes. A recorder that loses the path of a name is not ready, unless the name is optional. See [connections](docs/connections.md) (#276).
- **A flight software variable can have a unit of its own**, such as m/s where the ICD says kt. The connection plan converts it, and the requirements, the CSV file and the exports name it where it differs (#293).
- **A very large project opens and saves faster again**: with 10,000 signals, in about half the time (#303).
- **Philosophy** shows the signal setup workflow and the hardware decision, and says that sharing a bus does not make an LRU a receiver (#305).
- **The page of a signal reads in order**: what it is, how it is sent and received, its **Signal bindings**, then the delay, with where each part of it is entered. **Transmission** is now **Transmission Time**. The table **Software variables** and **Map variables** are gone: names are set on Signal bindings (#306).
- **An exported spreadsheet read straight back changes nothing**: a boolean without a range in words was a conflict, "differs in Range". **Import and export** no longer says that the software CSV is read without a preview.

## 0.0.28

- **Signal bindings.** A result of the search shows and focuses the cell of the target that matched, and a name that is not routed any more leads to **Names without a value**. Tab goes from the grid on to the cell's properties, and a narrow window has **Properties** at the selected cell (#276).
- **Filling in and importing.** Copying from a like LRU allows one path for values that an LRU sends, and says so. Suggestions put a name that holds another LRU's name last. The preview of an import of names shows LRU and signal, and a CSV of 0.0.27 names the target **Simulation** (#276).
- **Signal bindings can be filled in many at once** for one LRU and target: copied from a like LRU of the same interface, with a replacement of text in the paths, or suggested with the reason for each name. All are listed first, nothing that is there is changed, and one Undo takes them back (#294).
- **Names in flight-test files.** A recorder keeps earlier names of each value, and the search finds them. Under **Manage targets** you export the catalogue of names, import it back, and test it against the channel list of a recording; `icd-workbench names export` and `names resolve` do the same (#292).
- **Recorders.** A target that only records has its own column, is switched on in a configuration, and says for each value whether it reads the software variable or the wire, and how often. The page and the connection plan say what it records and what it cannot; that never changes whether the connections are ready (#291).
- **The connection plan has the scaling of analog channels**, with the channel and its quantity, and names the discretes, which it does not hold. The warning for an analog channel is now only for one whose scaling is not stated (#295).
- **The example harness runs a connection plan** with the file for simulation: values go from the senders' variables to the receivers', converted and encoded, in simulated time. See [docs/simulation.md](docs/simulation.md#running-a-connection-plan) (#289).
- **The exported plan and the command line call an LRU that is gone by its last name**, as the page does (#276).
- **A database holds targets, signal bindings and configurations.** The first save that has some asks first, and adds a table: the account that created the tables has to make that save, or choose **Update the tables** in **Connect to Database**. After it, older versions do not open the database, so everyone has to update. Until then nothing changes.
- **The search on Signal bindings finds rows in every LRU** by signal name or ID, the path any target uses, or a requirement ID, and names the source where an LRU has several.
- **A CSV file is shown before it changes anything**, with the rows that are refused and why. It has a row for each binding of every target, and a column that is absent clears nothing: before, a file without `type` or `requirement` cleared them.
- **A receiver is marked R** on Routing, Messages and LRUs, where it was S or SUB.
- **A very large project no longer stands still after it is opened while its commit history is checked.** The check is done in parts, and shorter. Until it is done the bar, Health and Checks say that they are working, and an LRU's problems are Not known. In a project of 10,000 signals the longest pause of the page went from about 3.9 to 1.6 seconds.

## 0.0.27

- **Software is now Signal bindings.** One row for each value an LRU sends or receives, with its source, and a column for each place that needs a name for it: flight software, simulation, and targets you add, such as a bench. Type in a cell to bind it; the cell beside the grid holds type, unit, requirement and note, and shows the conversion to the ICD unit and where the value is sent. You can filter by role and see only what is unbound.
- **Targets have a key.** `hil:ADAHRS_L_CAS` typed in any cell binds for the target `hil`.
- **Configurations say what runs where.** **Edit configurations** sets each LRU to flight software or another target, real hardware, or off. A second publisher that is off does not count. Choosing one marks the column that **Runs here**, and changes nothing in the project.
- **The page says whether a configuration is ready.** It gives the first reason why not, with **Resolve** to the place where it is mended. It warns of a frame or channel that the file for simulation has no encoding for. **Check connections** lists everything by LRU. A preview shows publisher, frame and receiver of the selected value.
- **Export connection plan** writes, for one configuration, which variable fills which field of which frame, how it is converted, and what is wrong. The command line tool writes the same with `icd-workbench connections`.
- **Bindings follow your edits of the design.** They go along when an LRU is replaced or an input gets another source. When what they name is removed they are **set aside**: kept, listed below the grid, to be moved or removed there.
- **A signal that an LRU gets from two LRUs in different messages can have a variable for each.** Until you name one of them, the two share the variable, as before.
- **Targets, bindings and configurations are saved in the project folder**, in `integration/`. They are no part of the design: they need no commit and are in no baseline. The save bar says how many are not saved, lists them and takes them back one by one. A project in a database cannot hold them yet.

## 0.0.26

- **A tab that stays open after VS Code restarts its extensions says that it is cut off**, takes no more edits, and opens the project again with every unsaved edit. Before, it looked alive, Save stayed at Saving… and what was edited in it was lost. A save that has no answer after 20 seconds now says so.
- **A new bus type made while a bus is added keeps what you typed for the bus**, and is chosen in that form. Before, the form started afresh and the name was lost.
- **One word, LRU, for a box**, where the program said both LRU and device: the screen is now **LRUs** with its **LRU catalogue**, and the command is **Show Messages Published by LRU**. File names, spreadsheet headings, the latency report and generated files stay as they are, and a warning accepted before stays accepted.
- **The 17 tabs are now five groups**: Define, Hardware, Analyse, Software and Release. The side bar has the same groups.
- **The bar shows on every screen how much fails on Health and is open on Checks**, and has a search box that finds any record.
- **Skip to content** is the first stop of the Tab key.
- **Buses lists the words of an ARINC 429 bus by octal label**, with signal, SDI, rate, period and load, and says who sends them to whom. A word opens with its bits, encoding, receivers and requirements, and says what is not defined. A label that is not one, two transmitters on one bus, and settings and ports that name different transmitters are shown, and the load is then marked as not verified. **By message** gives the list from before, with the same total. **Add ARINC 429 word** adds one to a message. Words are no longer called labels where they are counted. Other buses look as before.
- **The introduction of a screen is whole on the first visit, and one sentence after that.** **More about this screen** shows the rest.
- On Topology, the choice of buses is one line while all of them are shown. **Change** opens it.
- On Timing, the sentence that explains the margin stands under the list of receivers, so that the list begins higher.
- **Commit and Release save the project at once**, and neither can be undone. When one cannot be stored, nothing is committed or released, your edits are still there, and the page says why.
- **If somebody else saved in the meantime, Commit and Release stop** and show you their changes first.
- Baselines no longer offers the next release when nothing has changed since the last one.
- A name typed for the first commit is not asked for a second time.
- A save is no longer reported as failed when only its lock file could not be removed.
- Releasing a revision of a shared message or an interface saves the project at once and cannot be undone, as releasing a baseline.
- "Installation" is said only of an LRU that uses an interface. An LRU of a type is "of this type".
- **Receiver**, not subscriber: an LRU is a receiver of a message. A **subscription** is one LRU reading one message from one source. The latency report keeps its words.
- **Frames, not realizations**: Messages says **Put on a bus** and **Take off CAN-A**, and calls a frame a word on ARINC 429 and a channel on an analog link.
- A route that arrives is **Delivered**, not Realized, and one that does not yet is **Not delivered yet**.
- On Timing, the tab is **End-to-end delay**. On Signals, the column and panel of the five stages are **Completeness**, not End to end.
- The two modes of Routing are **View** and **Edit**. A finding that was opened and not settled says **Looked at, still open**.
- A bus that is not settled is marked **Provisional**, not Draft.
- A message with no frame says **Without a frame yet**, a copy of generated code that is not complete is an **incomplete copy**, and the texts on Requirements are **proposed texts**.
- A button that opens the ports of an LRU says **Open the ports of**, and the command **Define Physical Interface** is now **Open Ports of LRU**.
- The screens say **bus** and **buses**, not "bus or link"; "link" is kept for discretes and analog.
- **A form on Buses or Baselines that was cancelled or discarded opens blank.** Attach LRU kept the typed port, and Release the typed name.
- **A wrong value in “ID on the bus” is no longer dropped without a word** when you leave the page. You are asked whether to discard it.
- **An applied draft is no longer announced as a draft in other projects.** It is finished once its page is left, by Close or by the menu.
- **A project with nothing in it opens on Philosophy**, where the ways to start are, and not on the screen of the project before.
- **Dates of releases, approvals, accepted warnings, commits and saves are shown in your time zone**, not in UTC. They are stored in UTC as before. Reports from the command line and from a release still give UTC, and say so.
- **Step 3 of Add signal has one main button**, Continue. What mends a route is an ordinary button beside it.
- **Clear and Give to are in sight in “Variables without a source”** on Software in a narrower window: they stand under the name of the signal.
- **After an LRU is deleted, the links to what is left to do stay**, such as **Open on Software** for variables without a source.
- **Two ARINC 429 words with one label and a different SDI are no longer reported as a duplicate**, by Checks or in the header. Beside SDI 00, which can mean all receivers, it is a warning that you can accept. Where a word records no SDI, or uses bits 9 and 10 for data, it stays an error and says so. **No decoder checks the SDI**: a comment in the header and at the decode functions of such a pair says so.

## 0.0.25

- **Import and export has a page of its own**, one button away from Baselines, Signals, Messages, Devices and Buses. It lists every file that can go in or out, and starts it or leads to where it is made. The exports that were on Baselines and export are there now, and that screen is called Baselines.
- **Spreadsheets hold message definitions, interfaces and their revisions**, so a project with shared records can be exported and imported as well. A file changes only working revisions. A released one stays as it is, and a file never marks a working revision that the project has as released. See [docs/spreadsheet.md](docs/spreadsheet.md#shared-definitions-and-interfaces).
- **An import shows a cell that it does not take on the row of that cell**, and counts it in the summary. The row said No change before, and the reason was only at the end of the page. Rows without a change are no longer shown first. This holds for spreadsheets, and the order of the page for DBC files too.
- **Signals, Messages, Devices and Buses have the same two buttons to add a record.** **Add signal**, **Add message**, **Add LRU** and **Add bus** lead step by step to a complete one. **Quick add: basics only** makes a bare one that you complete later. They replace New signal and Definition only, Add message step by step and New message, New device, and Add bus and connect and Add bus or link.
- In the side bar, **Add** opens the guided steps for every kind of record, and **Quick add: basics only** the short form. Before, Add did the one for a signal and the other for the rest.
- On Devices, Interfaces, LRU types and Combine LRUs have a row of their own.
- **Files for simulation, SIL and HIL**: one JSON file with the LRUs, buses, messages, rates, encodings and receivers, for the whole system or one LRU. Code, a release and the command line tool make it. It depends on no simulator and lists what the ICD does not say. See [docs/simulation.md](docs/simulation.md).
- Import DBC no longer asks for a decision about a message that is left out whatever the answer is.
- **A form with values that are not applied asks before you leave it**, by the menu, a link, Back and Forward, the side bar, or the button that opened it or opens another form in its place: Discard the edits, or Keep editing. Before, what was typed was lost without a word. The steps of a guided workflow keep their draft as before.
- **A project opens on the page that you left**, and the save bar says on every screen how many changed items are not committed.
- **A large folder shows its project at once, as it was last time**, and is read behind that. The bar at the top says so. You can look around and begin to edit, while save, commit, release and export wait until the folder has been read. For this a picture of the project is kept on your computer, not encrypted. See [docs/operations.md](docs/operations.md#a-large-folder-opens-in-two-steps).
- Opening a large project holds up the editor for less time: the check of its commit history takes less than half as long.
- **A signal can be found by its software variable, software requirement or simulation signal**, in the search on Signals and with Find Object. Software has a search over all LRUs.
- **Variables whose source is gone are listed on Software**, where you clear them or give them another source. Before, they blocked a release and could not be reached.
- **The Routing matrix shows more at one look**: a letter and a mark in each cell with a legend, and the filters in one row above it. The choice of a role is no longer cut off in the last row.
- Rows and links on Checks, Routing and Properties name a message and its bus, with the ID beside it.
- **An empty project offers to start with a signal**, on the first page and in the side bar. The ways to start can be hidden, and keep out of the way of a workflow that is open. Add signal lets you name the first LRU where it asks for a publisher.
- **The hardware step of Add signal takes one visit to each form.** The ports of a new LRU show which fields the route needs, with usual values to choose from. A type that only LRUs of this draft use needs no review of other installations. A receiver without a read rate has a button to set it.
- A signal is no longer reported as sent faster than required when its specified delay needs that rate.
- **Ports are added, renamed and removed on the page of an LRU.** Before a port that is wired is removed, you see which messages no longer arrive. Where the ports come from an LRU type, the page says so and opens that type.
- **The panel of a route in Routing says first why the message does not arrive**, and offers only what mends it, such as attaching the LRU to the bus that carries the message, with the form filled in.
- **Changes shows a replaced signal as one change**, with the old and the new value of each field that differs, what needs attention, and each LRU once for each path. A comparison with a baseline shows it as one item too.
- **Changes shows fields under the names that they have where you edit them**, and a new record field by field. **Show as stored** gives the names and values of the files. Guided workflows, comparisons, and the question when somebody else changed the same value use the same names.
- Reports count the changed items as Changes does.
- **An interface can go to another project as a library package**, with its messages, signals and LRU types. **Export** on a released revision on Devices writes the file, and **Import package** reads it, after showing what it would do. A new version is added beside the old one, and no LRU moves to it by itself. See [docs/design/supplier-libraries.md](docs/design/supplier-libraries.md).
- **A frame names only the LRUs that send it on its bus.** Buses, Topology, Timing and the frame on Messages also named an LRU that publishes the same message on another bus only. The load was not affected: it counted only those that can send.
- **A generated requirement to transmit on a bus goes to the LRUs that can send there.** This changes the text and the allocation of the low-level requirements to transmit, place and encode a signal on a bus, and only where a message has several publishers and some of them cannot send on that bus. They were named too, which was wrong. While nobody can send there, the requirement stays with whoever publishes the message, and Checks says that they cannot transmit. IDs and links stay. A release has no such message, as several publishers are an error, so its texts stay too.

**LRUs that are there more than once**

- **An LRU can be deleted in one step**, with the messages, wiring and variables that only it has. A review shows first what goes and what stays.
- Lists of sources and receivers say which ones can be delivered, and why the others cannot. Installing an LRU can wire a free port of a receiver as well. Add LRU says what is lost without the interface of the chosen LRU type, and leads to it.
- **Upgrade step by step** gives LRUs a new revision of a shared message in one edit: what changes, the interfaces that send and accept it, and the LRUs that move to it. Before, each of these was made on its own page, about 30 clicks for seven LRUs. One Undo takes it back, and nothing is released.
- **An edit of a released message goes to the revision that is in work after it**, if there is one: Change 1.3, which is in work. Only what you changed goes there, and you see first which LRUs have it. A new revision is still offered, and the question says that it would not have what is new in 1.3. Before, a 1.4 without it was made without a word.
- A new revision of a shared message lists its next steps, with links. Upgrading a sender before its receivers gives a warning that names them.
- With a shared message, each button on Messages says whether it changes the message for all LRUs or for one. The frame ID of a released message can be set for one LRU, where its interface allows it.
- Where several LRUs send a message of the same name, every screen and the list of changes say which LRU it is from.
- "Sent by" on Messages shows where a message does not arrive, for example after a wire was cut.
- A finding about a subscription to a message that was deleted names the LRUs that subscribe to it.
- Add signal: the review also recognizes the findings of a message whose name several LRUs share.
- "Upgrade LRUs" is now the one name for moving LRUs to another revision of their interface. **Release** stands beside the state of a revision, away from Edit and Remove, because it is final.

## 0.0.24

- **Two people can both commit when each works in a Git clone.** Each commit and each release now has a file of its own, and the committed design is split like the other files. Two branches that each hold commits merge with nothing to settle, also with GitHub's merge button. The workbench then shows the commits of both in one order, the same on every computer, and every version is what its author left. See [the README](README.md#working-on-git-branches) for how a team works, and for what still makes Git stop: above all, two branches that each add a signal or a bus at the end of the list.
- **Two people can each add an LRU, a message or a receiver on their own branch, and Git merges it.** Each device, message, message definition and receiver has a file of its own now. Two branches that each remove something merge as well. Where one removed what the other changed, Git stops at that record, and the workbench names it if it was kept.
- **A database needs newer tables**, which Connect to Database offers to make. Everybody who uses the database has to update then. The rights that were given on `messages` hold for the new tables, and the views `routing`, `message_signals` and `frames` keep their columns.
- **The folder changes to format 4 with the next save, after asking. Everybody on a project has to update together.** Earlier versions refuse such a folder and leave it alone. Merge open branches first. Opening alone changes nothing, and commits, releases, checksums and exports stay as they are. A very large project can take a minute or more to convert, once. The editor shows how far it is and should stay open. If it is closed all the same, the next opening finishes the job and shows how far that is.
- **New records get a random number of six digits**, such as `ICD-DEV-482137`, so that two people do not give out the same one. Existing IDs stay. The number shown in a form or a guided workflow is the one the record gets.
- A file of a commit or a release that was changed or removed outside the workbench is reported, and never written over. So are two versions of a value that a Git merge left side by side in one file, which were read as one before.
- Converting and saving a large project is several times faster on a Mac, and a save is no longer taken for a change by somebody else.
- **A very large project in a folder opens and saves more slowly than before.** With 10,000 signals in 10,000 messages, each took 4 to 6 seconds, and less than one in 0.0.23. In PostgreSQL it took about one second. See [size and speed](docs/operations.md#size-and-speed).
- **Unsaved edits are kept on your computer.** After a reload, a restart or a crash, the workbench names them when you open the project again, and asks: Restore or Discard. A copy of the project is kept beside them until you save or discard, not encrypted, also when the project is in a database. See [what is kept, and where](docs/operations.md#edits-that-are-not-saved).
- After closing the workbench with unsaved changes, Cancel and Escape go back to them. Only the new button Discard gives them up.
- **Accepting a warning no longer leaves the whole workbench blank** in a recent VS Code. An error in one screen now stops only that screen: it says so, and Save and the other screens stay within reach.
- Topology: buses no longer cover each other, and each LRU has a line of its own to each of its buses. Where a line only crosses a bus, there is a gap in it.

**LRUs that are there more than once**

- **LRUs of one kind can share one interface and one message definition.** The message is written once, however many LRUs send it, and each LRU has its own wiring, IDs and copy of the message. **Combine LRUs** makes this from LRUs you have, and **Add LRU** installs more from an interface. An empty project offers an example, and [docs/redundant-lrus.md](docs/redundant-lrus.md) goes through it. A project without such LRUs looks and calculates as before.
- **Definitions and interfaces have revisions.** A working one can be edited, and the edit reaches every LRU that uses it, after a preview. A released one never changes: make a new revision, and move LRUs to it when you decide to.
- **Each input reads one source.** Routing, Timing, Topology and Checks show each source by name, so that one that is missing is not hidden by another. An LRU has a software variable for each source.
- The page of an LRU draws what it is connected to. LRU types are only in the catalogue on Devices.

**Exchange with other tools**

- **Spreadsheets.** Baselines and export writes the whole ICD as an Excel workbook or as CSV files, and **Import spreadsheet** reads them back. It also reads a workbook of your own with other sheets and headings. Every row is shown before anything is applied: new, changed, in conflict or left out. There is an empty template, and [docs/spreadsheet.md](docs/spreadsheet.md) describes every column. A project with shared definitions or redundant LRUs cannot be exported to a spreadsheet yet. The screen says so and names what stands in the way. An import into such a project leaves those messages and LRUs as they are, and lists their rows.
- **DBC files.** On Buses, **Import DBC** compares a file with a CAN or CAN FD bus and takes over what you choose, and **Export DBC** writes one. See [docs/dbc.md](docs/dbc.md) for what such a file can hold.
- **Code between values and the bytes on the bus**, for CAN, CAN FD and ARINC 429, in C, C++ and Python, with test vectors. You choose it on Code or in a release. For CAN and CAN FD there are Wireshark dissectors as well. See [docs/wire-codecs.md](docs/wire-codecs.md).
- **MATLAB files with Simulink bus objects**, for each bus and each LRU. They have not been run in MATLAB yet, so try them on a copy first. See [docs/simulink.md](docs/simulink.md).

**For build servers and releases**

- **A command line tool**, `icd-workbench`, checks, compares and exports a data folder without an editor, and never writes to it. See [docs/cli.md](docs/cli.md).
- **The list of files in a release says what made them**: version, commit, templates and options. `icd-workbench release verify` makes the files again and compares. Packages of earlier versions can still be verified.
- **`icd-workbench records` finds a commit, a release or a released revision that was removed or changed** since an earlier state of the folder, such as the branch a pull request goes to. [docs/git.md](docs/git.md) tells how to protect the data of a team with it.
- [docs/operations.md](docs/operations.md) tells how to back up, restore and upgrade a folder or a database.

## 0.0.23

**Some results get worse with this version, because they were too good before.** An independent check of the calculations found the faults below. After the update, look at Checks, Timing and Analog I/O again: a delivery that was within its limit can now be over it, or have no proven delay. Released baselines are not changed, but a report that is made again from one is worked out in the new way.

- **The ID of a CAN frame always decides its priority.** A priority stored beside an ID could overrule it, and the delay was then called proven for an order that the bus does not use. One that differs from the ID now gets a warning, and one without an ID gives an estimate. (Wrong in 0.0.15 to 0.0.22)
- **A message that several LRUs send counts once for each of them** in the bus load, and no delay on that bus is called proven. (Wrong in 0.0.15 to 0.0.22)
- **A payload that does not fit in one frame no longer has a proven delay**, and neither has a frame that may have to wait for it. (Wrong in 0.0.15 to 0.0.22)
- **The largest value error from sampling counts the frame period and the receiver period together**, because the two are not in step. It was too low before, by up to half. (Wrong in 0.0.12 to 0.0.22)
- **The slowest delay of a receiver that interpolates, uses a first-order hold or takes the nearest sample** counts both periods as well, so such a path can now be over its limit. Zero-order hold, the default, is not affected. (Wrong in 0.0.12 to 0.0.22)
- **An analog accuracy that rests on assumed or measured figures is an estimate, not a pass.** Checks and the signal said that it was within the accuracy. (Wrong in 0.0.18 to 0.0.22)
- **Quantization on Analog I/O counts a whole LSB where a signal reaches the top of the converter's range.** It counted half of one. (Wrong in 0.0.18 to 0.0.22)
- **Two signals whose enumerations have the same name but different values are no longer both in a header.** The header used the values of the first for both. What would get the wrong values is now left out, and Checks names both signals. This could happen with a retired signal and its replacement. If you have such signals, make their headers again. (Wrong in all versions up to 0.0.22)
- Code refuses a field whose type names the enumeration of another signal with other values. After renaming a signal, change the type in its layouts too.
- Code no longer calls an analog channel ready when two of its converters would get the same name.
- Proven delays now say that they hold for a bus without errors: a frame that is sent again takes longer. `docs/analysis.md` has the equation, assumptions and limits of every analysis, and how each is tested. The calculations have not been reviewed by an independent person yet.
- **Windows:** a save no longer fails at once when another program, such as a virus scanner or a backup, has a data file open. It is tried again for two seconds.
- **Windows:** `~\` at the start of the data folder or certificate setting means your home folder, as `~/` already did.
- `docs/install.md` tells how to install, check, upgrade and go back to an older version, and what has not been tested.

## 0.0.22

- **Requirements, Changes, Timing and Messages open at once in a large project.** With 10,000 signals and 230,000 requirements, Requirements opens in about 0.3 s, where it took more than 13 s, and the others in less than 0.2 s.
- Lists on Requirements, Changes and Timing with more than about 200 rows come a page at a time, with the number of rows and a box to go to a page. A link opens the page that has its row, and Back returns to the page you were on. Exports hold everything, as before.
- Find in the editor sees only the page that is open. The search on Requirements therefore looks through all pages, and now also at the signal, the level and the verification. A long list on Changes has a search of its own.
- Requirements keeps its search and filters when you go to another screen and come back.
- In a very narrow editor, the label "Only devices with a role in these messages" on Routing stays beside its tick box.
- **IDs of generated requirements keep their meaning.** Until now they were numbered by the order of messages, so another message or LRU could make `HLR-0611-010` stand for something else. Now an ID names all that its requirement is about: `HLR-0611-M0142-010` is signal 0611 in message 0142, `LLR-0611-CAN-A_P0301-F1-010` is that signal in one frame on CAN-A, and `LLR-0611-FCC-A_M0142-020` is the software of FCC-A. Whatever is added, removed, renamed or reordered, an ID stands for the same requirement or is gone.
  - New projects have these IDs from the start. **In an existing project nothing changes until you press Review the change, on Requirements.** It shows the old and new IDs, exports them as CSV for DOORS and test plans, and changes them in one step that Undo takes back. Everything has to be committed first.
  - Released baselines and earlier commits keep the IDs they had, and requirement IDs entered by people are not touched.
  - Find Object, links and the search on Requirements still lead from an old ID to its requirement, and say what it is called now.
  - Where a signal is in several messages, "stale" and "value on loss", and what the software of an LRU does, are one requirement for each message.
  - Everyone on a project should have this version before the change. An older one opens the project, but still shows and exports the old IDs.
- What requirement IDs call a device or bus is not given to another one once the first is removed, in projects with the new IDs.
- **The workbench follows the theme of the editor.** With a light theme it is light, and with High Contrast Light it is white with dark lines. It changes at once when you change the theme, and an open edit is kept. Buses and signals keep the colours they are stored with. A light page shows each in a darker shade of the same hue, so that it can be read. The dark themes look as before, and so do exported files.
- **Easier to use with the keyboard.** Tab no longer ends on something hidden behind the bars at the top and bottom, behind a heading that stays in place, or outside a table or drawing that is wider than the editor. On Topology it no longer visits links that cannot be seen.
- In a narrow editor, the properties panel closes when the keyboard goes on to a part of the page that the panel covers. An open editor in it is kept.
- The ring around what has the focus is whole in the lists of buses and messages, and the list on Changes has the same ring as the other screens, also in high contrast.
- The hints inside empty boxes are easier to read, and links in a paragraph are underlined.

## 0.0.21

- **Find Object** selects what you chose in the side bar also on a slow or busy computer. When the side bar was drawn again at that moment, the page opened and nothing was selected.
- **Messages, Devices, Routing and Topology show properties beside the page, as Signals does.** Back brings the selection, filters and scroll position back on each.
  - Devices: select a row to see the identity, ports, messages, sampling, software and findings of a device. Identity and power can be edited there. The name still opens its page.
  - Routing: the route of the selected cell is in this panel, with the findings of its message. Its address can be shared, and it is found again after a visit to another screen. Escape in the matrix lets go of the cell.
  - Topology: select a device, a bus or a line of the list below the drawing to see its properties. **A card, bar or label no longer opens a page wherever it is pressed: its name does.** The buses you hid stay hidden for as long as the project is open.
  - Messages: select a signal in the table or in the frame to see all of it, for the bus that is on show.
- A link to a signal or device from another screen brings its row into view. When a search or filter hides it, the list says so and can show it.
- Selecting stays quick in a large project, also on Topology with hundreds of devices. The findings in the panel follow once you pause, and are never those from before your last edit.
- **Add message step by step**, on Messages, on a bus, on Routing and as **Add Message** in the Command Palette, makes a message with its signals, its publisher and receivers, and the frames that carry it on each bus. Choose signals from the catalogue, also ones that other messages carry, or define a new one on the way. It is laid out for you on as many frames as it needs, and every frame, position and encoding can be changed. **New message** is still there for a name alone.
- A message can be applied before every receiver is reached, but only when you say so for each of them. It is then called a logical draft or an incomplete mapping, with the receivers and signals that are left, and never verified. The review also shows the payload left in each frame, the load of each bus, the delay at each receiver and whether the header has the frame.
- **Typing stays immediate in a large project.** With 400 devices and 1500 messages, a letter typed in the title of a device now shows after about 20 ms, where it took more than 200 ms. The checks themselves take less than a third of the time they did.
- In a project with 1000 or more signals, messages and realizations together, the checks run once you stop typing for a moment. Until then Checks, Devices and the bar above a finding say "Checking…" and that they show results from before your last edit. If the checks cannot be run, they say why and offer to try again. Saving, committing, releasing and the exported report always use the project as it is at that moment, and a warning whose evidence has changed since it was shown is not accepted.
- A device named after something every JavaScript object has, such as "constructor", is no longer listed with every message on Software.
- **Resolve step by step**, for a delivery on Health, a finding on Checks or a path on Timing that is over its end-to-end limit or cannot be judged, and as **Resolve Late or Unassessed Delivery** in the Command Palette. It shows what takes the time and where each figure is set, compares what could mend it (how the receiver reads, the frame ID where that is the priority, and the frame rate), and shows what that does to every other receiver and the bus. Where nothing can mend it, it says which part is in the way.
- What is missing is named with a link to where it is set, and the way back leads to the same path. A limit is never changed, and a delay by estimate stays estimated. After applying, it goes back to where you came from or on to the next open delivery.
- **Prepare a release**, on Baselines and in the Command Palette, takes you from the committed design to a stored baseline and its files in four steps: the candidate, its assessment, its approvals, and a review.
- The candidate is one exact revision from the first step to the last. If the design changes during the review, the results no longer hold and the workflow says so. It goes on with another revision only when you tell it to.
- Confirming saves the baseline first. Pin lists, requirements, the latency report and the C and C++ headers are then made from what was stored, and each names the same revision and checksum. A header that is not ready is skipped, with the reason.
- Each file is reported as written, skipped or failed. The package only counts as complete when every selected file is there. What failed can be tried again from the same baseline, also after later edits.
- The files go to one folder that you choose. A file that is there with other content is never replaced. `release-manifest.csv` lists the files with their checksums, and is written last.
- **The side bar shows ports, what you pinned and opened lately, and what the checks found.** A device opens to its ports (which way each works, and what is missing about it), then the bus each is wired to and what it carries; ports wired to nothing are together under "Unconnected ports", and a port with no hardware type is still listed. The tree is grouped into the logical architecture, the physical architecture, and the places to review. **Pinned** and **Recent** are kept for each project in the editor's own storage, by permanent ID, so a rename keeps them; they are never shown for another project. Errors and warnings show beside the items they are about, in words and as a badge, with a total on the view, worked out after the tree is shown and counted once for each finding. Right-click gives Pin, Show Findings, and Add, Edit and Delete, which open the form or question the workbench already has. See [the README](README.md#the-side-bar).
- **Add bus and connect**, on Buses and Topology, makes a bus step by step: its protocol and settings, the free ports on it, a drawing of what it connects with what is still open, and a review. A port that does not fit is listed with the reason. A port in use is never moved. The bus and its connections are one step for Undo. **Add bus or link** is still there for a bus alone.
- A setting of the new bus that nobody knows can stay blank. It is stored as not set, and the workflow says which figures cannot be worked out. A bus without messages no longer shows its 0% load in green, because nothing was found to fit.
- New signal and Add LRU can add a bus that is missing in the same way, and Add bus and connect can add an LRU. You come back to where you were, and everything is applied together.
- **Add LRU** and **Add Bus** are commands in the Command Palette too.
- **Change rate step by step**, on a signal, on a path in Timing and as **Change Signal Rate** in the Command Palette, keeps two choices apart: the rate that the signal needs, and the rate that each frame is sent at. Changing the one never changes the other. Frames that are then too slow are named.
- Before anything changes it compares the load of each bus, and the delay, margin, value error and status of every receiver that is touched, also for the other signals in the frame. It says when a faster frame does not shorten the delay. A schedule that a bus cannot carry is refused, and an estimate is called one. The review lists the exact records, applies them as one step for Undo, and leads back to the same path.
- **Replace** on a device, or **Replace LRU** in the Command Palette, gives a device other hardware, step by step. You say whether it stays the same device, with its name, permanent ID and requirement IDs, or a new device takes its place. Every connection then goes to a port of the new hardware, is taken off its bus, or stays open on purpose. A port is filled in only when it is the one port whose protocol, direction and rates fit; its name and its place in the list are never used. Where two fit equally, you choose.
- A connection left open stays on the device, carries nothing, and is an error in Checks until it is mended. Sampling, part numbers and power are shown to be looked over for the new hardware, and so are pins, discretes, analog channels and software mappings, which stay as they are. The review shows the routes, timing margins, generated code and requirements that change. Other devices and the old LRU type do not change, and one Undo takes all of it back.

## 0.0.20

- **Find Object, in the Command Palette, finds anything in the project from any editor.** Type part of a name, an ID, or the device, bus or message something belongs to. It finds signals, messages, devices, buses, ports, frames, discretes and requirements, and shows the kind, ID and place of each, so that equal names can be told apart. Choosing one opens it, also when the workbench was closed, and selects it in the side bar. It searches what the workbench shows, unsaved edits included.
- **Seven tasks start from the Command Palette:** Add Signal, Show Messages Published by Device, Show Overloaded Buses, Show Unassigned Signals, Generate Latency Report, Compare with Baseline and Define Physical Interface. Baselines can now compare the working copy with an older baseline, not only with the current one.
- **Routing opens in Review, where nothing can be changed by accident.** A click, Enter and the arrow keys select a cell, highlight its row and column, and show its route. Under **Edit**, choose None, Publish or Subscribe for a cell. Pressing a cell no longer goes through the roles in turn. Escape cancels. Before an existing role is changed or a second publisher is added, Routing says what follows from it and asks.
- On Routing, a role that no wiring carries yet is shown as pending, with a dashed border. Connections that are not possible give the reason and a link to the port.
- Under Edit on Routing, select several cells and set one role for all of them as one undo step. Every cell is listed first with what happens to it or why it is refused. Cells that a filter hides are left out unless you include them.
- Routing can show devices as rows, filter by protocol and subsystem, and keeps the names of messages and devices in view in projects of every size. The selected cell stays selected when you filter or turn the matrix, and after a visit to Topology.
- **Routing opens at once in a project with hundreds of devices and thousands of messages.** From 1000 cells on, the matrix scrolls in its own box, with devices and messages held at its edges, and draws only what is in view. Search messages and devices separately, group messages by subsystem, or show only the devices with a role in the messages listed. The arrow keys, Page Up, Page Down, Home and End move from cell to cell. Tab goes from a role to its status. Links open and scroll to their cell as before.
- Messages, devices, buses and realizations are found without going through whole lists, so Checks and other screens of a large project are quicker as well.
- **Health** is a new screen that shows how much of the design has been verified: signal definitions, physical assignments, encodings, latency at each receiver, bus loads and headers. Every item is counted once, as Verified, Failed, Estimated, Unassessed or N/A, under the worst that is known of it. Where there is nothing to count it says so, which is never a pass. Select a count to see what is in it, passing items too, with every reason, the evidence and a link to where it is edited. Coming back finds the same list and item. It also shows the revision, whether the results are of the project on screen, and what blocks a release. Open it from the menu, Philosophy or Checks.
- Health says how many required deliveries have no end-to-end limit, and leads to where each is set. They are N/A and not a pass.
- An accepted warning still counts as Failed on Health, with who accepted it and why. What blocks a release is as before.
- **Timing, Checks and exports use the same five words.** Timing shows "Failed, late", "Estimated" or "Verified" in place of "Bounded, late", "Estimated" or "Bounded", and "N/A, no limit" where nothing judges the delay. The result in the latency report starts with the word, as in "Verified: within the limit, proven"; the columns `status` and `over_limit` are as before. The panel "Not assessed" on Checks, and those rows of its CSV, are now called "Unassessed or estimated", because they hold both.
- **Checks no longer says that every limit is met while something required does not arrive.** What has to arrive now comes from the messages and their roles: each signal to each LRU that subscribes to it, whether or not a delay could be worked out. Every signal with an end-to-end limit is called proven only when each of these deliveries is, and every periodic signal is called sent fast enough only when each one is carried. Another valid route counts. Of several routes that carry a signal to one LRU, the worst decides.
- **Required deliveries** is a new panel on Checks, with counts such as "1 of 2 required deliveries proven, 1 disconnected". It names the receivers where a signal arrives differently or not at all. A late or estimated result on Checks names its receivers when it does not hold for all of them.
- **Add LRU**, on Devices, defines an LRU step by step: its name and hardware, every physical port, how it reads its inputs, what each port is wired to, and a review. Ports can stay free. A port ID used twice, and wiring that cannot work, are refused with the reason. Nothing changes until you apply it, and then it is one step for Undo. **New device** is still there for a device with only a name.
- An LRU of a type that exists uses the type as it is. The workflow shows which devices share the type, starts a new type from it when the hardware differs, or leads to the type itself on Devices, where an edit shows first what it does to each of them. What nobody knows, such as the read rate, is shown as not known and never counted as zero.
- New signal can define an LRU that is missing in the same way, with **Define … step by step**, and goes on where it was. Both are applied together.
- A device can belong to a **subsystem**, set in the workflow or under its identity. The field is optional, and projects without it are as before. A subsystem with devices in it cannot be deleted.
- **Timing shows one path at a time, in five tabs**, beside the list of all receivers: End-to-end latency, Bus utilization, Sampling error, Quantization error and Rate optimization. The path, the receiver, the search and the filters stay as you change tab, and so does a rate you are trying. **Show** in the list picks a path. On a narrow window the path comes first and **Choose another path** goes to the list.
- **End-to-end latency is a budget.** One bar has every term and the limit on the same axis, with what is over the limit drawn from it. Each term opens to its equation, the numbers put in, what is assumed, where every number comes from and a link to change it. When you come back, the same path, receiver and term are open. What is missing is named with a link, and never counted as zero.
- **Quantization error** shows how far rounding to whole steps can put a value off, from the encoding in the frame. Without a layout it says so.
- Bus utilization shows the load of the bus of this path, and says that the time on the bus is not the end-to-end result.
- Signal paths and the equations are at the bottom of Timing, closed until you open them. The sampling methods are in the Sampling error tab.
- **Signals shows the properties of a signal beside the list.** Select a row to see its permanent ID, unit, range, rate, specified delay, end-to-end limit, publishers, receivers, every encoding, requirement links and findings, without leaving the catalogue. What is missing is named, and values that are inherited or computed are marked. Where a signal is sent in several messages or frames, you choose the frame and the receiver; none is taken for you. The name of a signal still opens its page. The panel can be resized and collapsed, also with the keyboard, and is a drawer in a narrow editor.
- An edit you have begun in the panel is kept when you select something else, with a link back to it. The form says so if the signal has changed since you began.
- **Back and Forward**, with the path to where you are, on every screen. On Signals they bring back the search, filter, grouping, sort, selection, scroll position and focus. A renamed device or bus is still found, and nothing of another project is opened.
- **The latency of a signal is now the specified delay of the LRU that publishes it**: the longest time from a new value existing there until its message is in the output buffer. Before, it was read as a limit for the whole way to the receiver. The stored value and its key, `latencyMs`, are unchanged, so **look at the values in your project: they now mean something else.**
- The end-to-end delay is worked out from it: specified delay + wait for the bus + transmission + one period of the receiver, and what the sampling method adds. The wait for the next transmission is inside the specified delay and is no longer added. Timing shows every term with its numbers, such as 500 bytes × 10 bits / 500000 bit/s = 10 ms.
- **End-to-end limit** is a new, optional value of a signal, `endToEndMs`. Only a signal that has one is reported as late or within its limit, with a margin. Without it the delay is shown with no verdict. No project has such limits yet, so findings about late signals go away until you give them. A signal in a baseline can be given one without making a new signal.
- New check: a frame that is sent too rarely for the specified delay. A value can wait one whole frame period before it is sent. Auto-assign, the Timing lab and the frame settings choose and judge rates by it.
- Analog links work the same way: the update wait of an output, or the response of a sensor, is inside the specified delay.
- Requirement HLR 060 keeps its ID and now asks the publisher to have the message ready to transmit within the specified delay. A signal with an end-to-end limit has a new requirement, HLR 065. Software sampling requirements trace to it, or where there is no limit to the requirement that provides the signal, HLR 010. Compare a stored or exported copy with the new text.
- The CSV of the latency report has `specified_delay_ms`, `sent_often_enough` and `end_to_end_limit_ms` in place of `transmit_wait_nominal_ms`, `transmit_wait_slowest_ms` and `limit_ms`.
- **Bus transfer only** on Timing is gone. The time on the bus is a column of its own.
- **A number that cannot be right no longer leads to a proven pass.** A negative jitter, or a sampling method with a negative delay or a worst case below its nominal, could make a delay shorter than it is, so that Checks called a late signal proven. Such a number now gives no figure. Checks, Timing, signal pages and reports say which one it is and what it must be. The same holds for the rate, payload size and priority of a frame, for bit rates, receiver rates, latency limits, the framing of a bus type, and the delays, rates and scans of analog channels.
- The same goes for a specified delay or an end-to-end limit that is not above zero: no delay is judged by it, and Checks names it.
- On a bus that frames share, one frame with such a number leaves every frame on it without a delay, because each can hold up the others. That includes a frame with a rate of zero, where the others had an estimate before. On FlexRay only the frame itself is affected.
- A project that holds such a number still opens. Checks lists it as an error with a link to the place where it is corrected.
- A sampling method of the project can be changed on Timing. The LRUs that use it keep it.
- A bus speed with a minus sign is refused. The sign was passed over before.
- **The side bar shows what is on each bus and device.** Open a bus to see its messages, and a message to see its signals; a discrete link shows its discretes, and a bus with nothing on it says "empty" and has no arrow. Under a bus a message lists the signals its frames or channels carry there, not always the whole message. Open a device to see its buses, then the messages it sends or receives on each (marked with an arrow), then their signals. Messages a device handles that are on no bus are under "No bus". Messages open to their subsystem and signals too. Clicking an item (or Enter) opens its record, and for a message under a bus, on its frame, and opens the item in the tree too, keeping the focus in the tree; the arrow closes it. What you have opened stays open when the project is saved. Items are made when opened, so large projects load as fast as before.
- **The value error in Timing now rests on how fast a signal can really change.** It used to assume a swing over the whole range at the full bandwidth, which gave 160 kt for an airspeed. A signal has a new field, **Fastest change**, such as 10 kt/s. Between two samples 10 ms apart that airspeed moves by at most 0.1 kt, and the error follows from that. Timing, the signal page and Analog I/O say so in words. The names "Nominal sampling-error estimate" and "Worst-model sampling-error estimate" are now "Average value error" and "Largest value error".
- A signal without a fastest change shows no value error, only a link to where it is set. Its delay, checks and requirements are as before. It can be filled in on a signal that is already committed or released, without making a new one. After that it is part of the fixed specification.
- **Discretes and Analog I/O are one page with two tabs.** The heading and the text under it are the same on both and stay in place when you change tab. The tabs are the only place that names Discretes and Analog I/O, and the add button is at the same spot on both. The navigation and the side bar have one entry, which is marked on either tab and opens the tab you used last. Every link and address that opened either screen works as before.
- **Devices opens on a catalogue of every device**, made for projects with hundreds of them. One table shows the LRU type, buses, messages sent and received, sampling rate, software mapped and problems of each. Search it by name, title, type, part number, bus, message or permanent ID, sort by any column, group by LRU type or bus, and show only devices with problems, without a sampling rate, or not connected. **No sampling rate** counts devices that receive something. Select a device to open it. Search, sort and grouping are still there when you come back. LRU types have a button at the top of the catalogue. Links to a device work as before.
- With more than 20 devices or buses, Software, Connectors and Code offer a list to choose from in place of a button for each. Long lists of devices on Messages and in New signal, and of buses on Buses, scroll in their own box.
- **Two transmitters on a bus that takes one are found, also when the ports have a role and no hardware type.** Checks shows one error for the bus, naming every port that transmits on it, instead of one for each port. Wiring a second transmitter is refused in the interfaces on Devices and when attaching a device on Buses. A project that already has the conflict opens as before, and you repair it by wiring a port elsewhere or making it a receiver.
- **A generated header is ready only when Checks has no error against the IDs and encodings in it.** Two frames with the same ID on a bus, however it is written, and a field that cannot hold the range or resolution of its signal now make the header a draft. It can still be looked at. The comment at its top and the list of frames on Code name both frames and the ID, or the field with what it needs and what it can hold. A header that called itself ready with such an error in it no longer does. Headers without one are the same as before.
- **A bus name that makes a header that does not compile is found.** A bus called CLASS gave the C++ header a namespace called `class`, and one called 429-TX gave C names that start with a digit. The header is then not ready, and Code and Checks name the bus, what becomes of its name and another name to use. Checks reports it as a warning when only C++ refuses it. Names that worked are used as before. Templates can use `bus.namespace`, which the default template now does; `bus.ident | lower` still gives the same text.
- A message called `std` in a C++ header, and a message that is on one analog link twice, are left out with the reason. Both gave a header that did not compile.
- **The last choice of a data folder counts.** When a folder was slow to open and you chose the one you were in again, the slow one still opened afterwards. Now it is dropped, it reports no failure, and the settings follow the last choice only. The same holds for databases and for changes to the settings.
- **A project started without a data folder can be saved.** Run **Choose Data Folder** and pick an empty folder: the workbench shows its full path and offers **Save project here** or **Discard and open**, or you cancel and stay. Connecting to a new project in a database offers the same. The project counts as saved only once it is stored, and is never written over one that is there already. If anything goes wrong it stays open and unsaved. A signal you are adding stays.
- Unsaved edits that you chose to discard are kept if the other project then cannot be opened.
- Unsaved edits are no longer lost when you choose another folder or database while the workbench is reopening with them. You are asked to save or discard them first, and they are put back when you cancel.
- **The bar with Save shows which project is open and where Save writes**, with the full path of the folder or the name of the database. It also shows the last commit and the baseline, conflicts that wait for an answer, and when a database cannot be reached or changed files cannot be read. **Details** has the rest, and all of it in a narrow panel. The header no longer repeats it.
- **Discard changes** replaces Cancel there. It names the project and the number of edits and asks first. What is saved stays, committed or not. A project without a folder has **Save to a folder...** in place of Save. Buttons that cannot be used say why, also to a screen reader.

## 0.0.19

- **Devices and buses can be renamed**, at the top of the device or bus, and for discrete and analog links on their screens. The new name shows on every screen, in reports, generated headers and CSV files. It is one change in Changes. Requirement IDs that hold the earlier name stay as they are, so what refers to them from outside does not break. File names, types and functions in generated code follow the new name, and Changes says so. Links that hold an earlier name still open the device or bus.
- **Everybody who shares a project has to update at the same time.** Devices and buses are now referred to by a permanent ID, so the data has a new form, format 2. The first save with this version writes it. Versions 0.0.16 to 0.0.18 then refuse to open the project and leave it as it is. Do not use version 0.0.15 or earlier on it, as they do not check. Before you update, save and combine what is still open in other branches: files of both forms can be combined in most cases, and are refused with the reason where that is not certain.
- Opening an older project writes nothing, and gives the same design, checks, loads, delays, requirements and generated code as before. The move to the new form is not shown as a change and puts nobody's name on a record. Commits and released baselines stay exactly as they were stored, with their checksums.
- A PostgreSQL database needs its tables updated once, by the account that created them: run **ICD Workbench: Connect to Database**. Versions before this one do not open the database afterwards. Queries of your own that compare a device or a bus with a name need the new columns `device_name` and `bus_name`. See [docs/database.md](docs/database.md#versions).
- Scripts that read or write the data files have to refer to devices and buses by ID. See [docs/data-format.md](docs/data-format.md).
- The checksum that a report gives for the working copy differs from the one an earlier version gave for the same design. Checksums of baselines do not change, and approvals still count.
- One person can rename a device while another edits it: the two are combined without a question.
- An address that names a bus, connector or header that does not exist says so and offers the ones there are.
- A signal carried by messages with different publishers: its requirements, proposed software names and the headings in the PDF delay breakdown name every publisher. They named only that of the first message. The IDs of these requirements stay and stand for the same statements. For such signals the text or allocation of HLR 020 to 070 and 100 changes, so compare a stored or exported copy with the new text. Software names already filled in are kept.

## 0.0.18

- A project can be kept in a PostgreSQL database instead of a folder, for several people at once and for queries with SQL. JSON files stay the default. **Copy Project** takes a project from one to the other, with its history. See [docs/database.md](docs/database.md).
- **Bus types** on Buses: a project can define its own kinds of bus, such as TTP, starting from a shared bus, a single-sender link, a time-triggered bus, a serial line or a protocol. They can be used wherever a protocol can. Figures that need something the type does not say are shown as not assessed. **Versions up to 0.0.17 refuse a folder with a bus or port of such a type.**
- A folder with a bus type this version does not know opens, and shows that bus as an unknown type.
- On a message, **Edit** beside each signal shows what the signal needs next to what each bus sends, says whether one meets the other, and changes either. The send rate, resolution, scaling, width and place of a signal in a frame can now be set there. A coarser or slower value than needed is allowed and reported; one that cannot hold the range is not. **Change several signals** sets one rate or latency limit on many signals at once.
- CAN FD and FlexRay are protocols of their own, with load, delay, frame sizes, Checks and generated headers. A CAN bus with the variant CAN FD becomes a CAN FD bus when the folder is opened. Fill in its data bit rate on Buses: load and delay are not worked out without it. **Versions up to 0.0.17 refuse a folder with a CAN FD or FlexRay bus.**
- Auto-assign fills CAN FD frames up to 64 bytes.
- The rules of each protocol are in one place, so adding one no longer means changes all over the program.
- A name that the header generator refuses, such as `Probe Health` or `2nd`, is refused where it is typed, with one to use instead. That includes every keyword of C and C++, and the names of analog channels. Names a project holds already are listed in Checks and can still be edited around.
- Checks reports a signal whose minimum is above its maximum.
- The last step of New signal no longer lists something as newly not judged when it was not judged before either.
- A signal being added is kept when the workbench is closed or the window reloaded, and checked again when it is opened.
- Analog I/O: signals carried as a voltage or a current. Scaling, converters, an error budget, end-to-end delay, filters and wiring faults are worked out from what each end states, and what is not stated is said to be missing. Analog paths are in Timing, Checks, Requirements, Code and the latency report. **Earlier versions do not open a folder that holds an analog link.**
- A "?" button explains Draft, every bus setting and other terms where they are used: what each one means, and what it changes or that it is only recorded.
- The drawing of a frame on the signal page has byte numbers, bit numbers and field names, the same as on Messages. Long frames show the rows around the signal first.
- Suggest names says what it filled, follows names that were just typed, and names the variables of a DCU `dcu_`, not `dc_`.
- On Buses, the load limit is written under its mark on the load bar.
- Topology shows what Routing asks for and no wiring delivers yet, as dashed lines with their messages listed below, and lists what each device publishes and subscribes to. Routing and Topology link to each other. Setting a role still wires nothing.
- The Topology drawing shrinks to fit, and says so when there is more to scroll to.
- Bus loading names every publisher of a message. It named only the first device, which hid the others.
- Requirements, signal pages and New signal name every publisher of a message. They named only the first device. Where exactly one is needed, such as for an analog channel or a proposed software name, that is said first and nothing is filled in. The bus load says that a message with several publishers is counted once.
- Discretes and Analog I/O lead to each other, and ask before deleting in the same way. An analog link can be deleted with its channels.

- Every update has a name: a save marks each record it changes with who saved it and when, in the new file `people.json`. The name is a setting, or Git's `user.name`, or asked for once. It is a recorded name, not proof of identity.
- A project can block a release while an approval is missing. The default is still to warn. **Earlier versions do not know this setting and do not enforce it.**
- A release can be withdrawn until it is saved.
- The licence is MIT, and the package holds the notices of the code and fonts it includes.

## 0.0.17

- Signals can be edited until they are committed, and replaced after that. Validity, loss behaviour and owner can be edited at any time.
- Messages and subsystems can be created, edited and deleted.
- **New device** on the Devices page: devices can be created, edited and deleted.
- The priority, jitter and payload size of a frame can be set, with the effect on delays shown first.
- Approvals can be recorded, each for one exact content of the design. A release says which were given and which were missing.
- The commit message being written is kept as a draft.

## 0.0.16

- Opens on a Philosophy page that explains what each layer means.
- New signal: five steps from what a value means to its place in a frame, creating the message, devices and buses it needs.
- Messages can be searched. Discretes can be added, edited and deleted.
- System requirements can be linked to a message and removed.
- A folder without data opens as an empty project, with an example to load.
- Checks is a review queue: every problem links to the exact record, and a warning can be accepted with a reason.
- Timing lab: compare the current rate and sampling with a candidate before applying it. Delays are shown for every receiver.
- Frame layout as a payload map with an inspector, and byte order and bit numbering recorded and checked.
- LRU types: define a piece of hardware once, and check its ports against the buses they are wired to.
- Latency report of a message, as PDF and CSV.
- The stored form carries a version number. Values a version does not know are kept, and data that could not be read back is not written. See [docs/data-format.md](docs/data-format.md).
- IDs of removed records are never given out again.
- Commits of two people in one folder are both kept.
- The package is less than half the size: it no longer holds source maps, development files or fonts that are never loaded.

## 0.0.15

- Bit layouts and frame IDs belong to each frame, and pending changes are worked out from the data. Older folders open, and are written in the new form on the first save. **Versions before 0.0.15 cannot read them after that.**
- A save is all or nothing, and is finished later if it was interrupted.
- Baselines are frozen copies with a checksum.
- Checks cover encoding, rates, payloads, routes and timing.

## 0.0.14

- Shows the formula behind each kind of generated requirement.

## 0.0.13

- Requirements screen, with high-level and low-level requirements for every signal.

## 0.0.12

- Sampling method per LRU, and end-to-end delay with the error in the value.

## 0.0.11

- Suggests software variables and simulation signals. Shows how far each signal is defined.

## 0.0.10

- Buses can be added, edited and deleted, and devices attached to them.

## 0.0.9

- Warns when the workbench is closed with unsaved changes.

## 0.0.8

- Undo, Cancel and Save on every editing screen. Auto-assign and Add realization on the Messages screen.

## 0.0.7

- Software variables and simulation signals on the page of a signal. Signals can be described in words and equations.

## 0.0.6

- Activity bar icon and side bar.

## 0.0.5

- Choose which buses the connectivity diagram shows. Sort, group and search signals.

## 0.0.4

- Links and exports work inside the editor.

## 0.0.3

- Status bar button. The workbench opens after a data folder is chosen.

## 0.0.2

- The header says where the data comes from.

## 0.0.1

- First version.
