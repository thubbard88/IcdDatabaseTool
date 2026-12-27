# Redundant LRUs

Some systems have the same LRU more than once: a left, a centre and a right air data computer. This guide shows how to describe such a set once, and how to add to it, change it and check it.

To follow along, open an empty folder and press **Load the example with redundant LRUs**. It has three air data computers and four flight control computers:

| LRU | Sends `AirData_Status` on | Read by |
|---|---|---|
| ADC-L | CAN-A | FCC-1, FCC-2 |
| ADC-C | CAN-B | FCC-2, FCC-3 |
| ADC-R | CAN-C | FCC-3, FCC-4 |

Nothing in it is wrong. Two notes are there on purpose: FCC-1 and FCC-4 do not use their second need, **Air data 2**, which is optional.

## The words

- A **message definition** says what a message is: its name, its signals, their layout and the rate. It is written once, however many LRUs send it.
- An **LRU description** says what the specification of a kind of LRU says: its part and ports, what it sends and needs, and what each LRU may set for itself. It is on **Descriptions**. What it sends and needs, without the part, is called an **description** by the side bar, the guided steps and library packages.
- An **installed LRU** is one LRU in the aircraft, such as ADC-L. It uses a description, and has its own wiring and its own copy of each message it sends. Such a copy is a published **instance**, with an ID of its own: `ICD-MSG-0201` for ADC-L.
- A **source** is the LRU that the data for one need is read from. FCC-2 reads **Air data 1** from ADC-L and **Air data 2** from ADC-C.
- A **subscription** is one LRU reading one message from one source. The LRU that reads is a **receiver** of the message.

Definitions and descriptions have **revisions**. A *working* revision can be edited, and the edit reaches every LRU that uses it. A *released* one never changes. To change it, make a new revision, and move LRUs to it when you decide to. A release of the project may hold working revisions: it keeps an exact copy, and says how many there are.

LRUs that were installed without the description of their hardware get it on **Descriptions**: open the description and press **Use this specification for…**. What they send and read now is added to it, unless you take out the tick. A released revision stays, and the next one is made.

One LRU that is there once needs none of this. Its message has a definition, but you do not have to think about it.

## From three LRUs to one description

You have ADC-L, ADC-C and ADC-R in your project already, entered one by one, each with a message of its own. On the **Installed LRUs** screen, open the one that has the most and press **Combine ADC-L with others**, or press **Combine LRUs** in the catalogue. Nothing changes until the last step.

1. **LRUs.** Tick ADC-C and ADC-R. LRUs whose messages carry the same signals are listed first.
2. **Hardware.** Choose the LRU type that all of them are, or make a new one from the ports of ADC-L and give it a name, such as ADC-500. Say which port of the type each port is, where that is not clear.
3. **Messages.** Say which message of ADC-C and ADC-R is the same as `AirData_Status` of ADC-L. What clearly fits is filled in.
4. **Differences.** Everything that is not the same is listed.
   - A CAN ID, a rate or a layout that differs can stay with the LRU: press **Let each LRU set its frame ID**, or the same for the rate or the layout.
   - Signals, requirements, subsystem and description have to be the same. Correct them in the message, or do not share it.
5. **Description.** Give it a name. Tick what each LRU may set for itself, and what every LRU of the kind has to have. Allow the frame ID if two of them may ever share a bus.
6. **Names.** Messages that share a definition have one name. Names in generated code that change are listed, and can be exported for the software team.
7. **Review.** What changes and what stays, delays and software variables included. Then apply it. It is one step for **Undo**.

Combine the senders before the receivers, because a need names the message definition that it accepts. The receivers can then be combined in the same way: the FCCs, for example. Look at the needs that are proposed for them. They get names such as **AirData_Status 1**, which you can change afterwards with **Edit** at the interface.

An FCC that reads two of the ADCs keeps its software variables: each source gets the one that was there. Give one of them another name on **Signal bindings** if the program keeps the sources apart.

Message IDs, frame IDs, buses, receivers and requirement IDs stay. The way back is on the page of each LRU, under **This installation**: **Take the description off ADC-C**, and then **Separate it** for the message, under **Shared description**.

**Why not simply enter one message with three publishers?** Then nobody could tell which of them is missing. If the wire of one were cut, the message would still arrive from another, and nothing would be reported.

## Install a fourth

On the **Installed LRUs** screen, press **Add LRU** and then **Install from a description**. Several LRUs can be installed at once.

FCC-1 is to read the new one at **Air data 2**, which is free. The description takes that need at the port CAN2 only, and CAN2 of FCC-1 is not wired. The wizard wires it to the new LRU's bus when you tick FCC-1, so nothing is needed first:

1. **Description and LRUs.** Choose ADC-500 air data 1.2, name the LRU ADC-S, and say what it is, such as "Air data computer, standby".
2. **Wiring.** Wire its port CAN1 to CAN-B. If the bus does not exist yet, choose **New bus for this port**.
3. **Sends and reads.** Its `AirData_Status` goes out on that bus, with the layout, the rate and the CAN ID of the definition. ADC-C sends the CAN ID 0x18F there already, so press **Use 0x190**. Then tick who receives it: FCC-1 at Air data 2. **Wire CAN2 of FCC-1 to CAN-B as well** appears under it, ticked. An FCC can be ticked only at a need that is free. Nobody reads a new LRU by itself.
4. **Review.** Then apply it.

Two warnings are left. Give the new ports their pins on **Connections**, under **Connectors and pins**, and give FCC-1 variables for the new source on **Signal bindings**: "3 of 6 signals are not mapped to Flight software."

FCC-1 now has to read 0x190 at Air data 2. That is no finding, as ADC-C has the ID of the definition on that bus. If nobody sent the ID of the definition there, Checks would say that the message does not come as FCC-1 expects it. To have the ID itself checked, tick **ID set on each unit** at that need under **Needs**, and enter 0x190 as **ID this unit is strapped to**. Installing an LRU asks for that ID in step 3.

If you keep an ID that is used twice, the review shows the error and asks you to tick **Apply with this error open**. Checks reports it until one of the two has another ID. An LRU can have an ID of its own only because the description allows it. If it did not, you would need a new revision of the description that does.

Without a bus or a reader, Checks says so: "ADC-S publishes but is on no bus that carries this message." and "Published but no LRU is a receiver of it."

A source that comes in at the wrong port is not delivered either. With ADC-S on CAN-A and CAN2 of FCC-1 not wired, Checks reports: "FCC-1 takes it for Air data 2 at CAN2 only, and it would arrive at CAN1, on CAN-A. Wire CAN2 of FCC-1 to CAN-A."

## Take one out

Open the LRU on the **Installed LRUs** screen and press **Delete ADC-S**. A review says what goes with it: its use of the description, its wiring, its messages and where they are sent, what it receives, its software variables, and its connectors. It also names each LRU that loses a source, and what Checks will report then. **Confirm delete** does all of it in one step, which Undo takes back.

The description and the message definition stay, as the other LRUs use them. So do the variables of a receiver that lost its source. Clear those on **Signal bindings**, or give them another source.

If something else still needs the LRU, such as a discrete link to another LRU, nothing is deleted. The review names it, with a link to where you settle it.

## Change the message for all

In the example, `AirData_Status` 1.2 is released, so it cannot be edited. While a definition is still *working*, step 2 of the way by hand is enough.

**Change message step by step** does all of it as one edit. It is on the page of the message, and under **Revisions** of a description that sends or receives it.

1. Say what changes: a new revision with other values, or a revision that is there already. Signals and layout are changed on **Messages**. **Change signals or layout on Messages** goes there, and **Back to the draft** comes back.
2. Look over the descriptions. A new revision of each is proposed, or a working one that is there. If LRUs have that one already, they change too, and the step names them.
3. Tick the LRUs that move, or press **Select all**. None is ticked at first. If a receiver is not ticked and could not read what it gets, it is named.
4. Look over the changes, bus loads and findings, and press **Apply to working copy**. One Undo takes all of it back. Nothing is released.

LRUs without a description are not part of it. The same by hand:

1. On **Messages**, open `AirData_Status`. At revision 1.2 press **New revision**, and call it 1.3. Nothing uses it yet, and **Next steps** on the same page lists what is left, with links. A step goes from the list once it is done.
2. At 1.3 press **Edit**, make the change, such as 100 Hz instead of 50 Hz, press **Preview the change**, and then **Change**. The preview says how many installations, transmissions and subscriptions it reaches, what it does to the load of each bus, and which findings of Checks come or go. Here it reaches none, as nobody sends 1.3 yet.
3. On **Descriptions**, open **ADC-500 air data** and go to **Revisions**. Make a new revision there too, press **Edit**, and let it send `AirData_Status` 1.3. **Preview changes** and then **Change** puts it in.
4. Do the same with **FCC-700 air data**. Let both needs accept 1.3, *besides* 1.2.
5. Move the receivers first: at the new revision of FCC-700 air data press **Upgrade LRUs to** that revision. Nothing is ticked at first, so press **Select all** and then **Upgrade 4 LRUs**. Then do the same for the ADCs. In this order every receiver can read what it gets at every step. If you begin with the ADCs, the review warns you and names the receivers that do not accept 1.3 yet. Before you apply it, you see what changes at each LRU, and which findings of Checks are open after it.
6. Look at **Checks**. That the message is now "Sent faster than required" is a note. When all is well, press **Release revision** at the new revisions of the descriptions. That releases the message definitions they use as well. A release saves the project at once, with every unsaved edit in it, and cannot be undone.

You can also begin with the edit. Change a signal, the layout or a rate where you always do. If the definition is released, nothing is changed, and **Make revision 1.3 with this change** puts the edit into a new revision. If 1.3 is in work by then, **Change 1.3, which is in work** comes first and changes nothing else in it. A new revision beside it would be made from 1.2, without what is new in 1.3. This is also the way to change signals and layout, which the form in step 2 does not have.

What an upgrade keeps: wiring, CAN IDs and hardware values that are set for one LRU, who reads whom, and all IDs. If the new revision has other hardware, the review lists the values that change, names the LRU at the other end with whether it still fits, and lists under **No longer fits** the contacts and levels that do not go together any more. If a part, a mode or a wire is gone, choose what becomes of it first.

## Change it for one

There are two ways, for two different needs.

**One value of one LRU**, such as its CAN ID: open its message and press **Set ID or rate for ADC-C only**, or press **Set values** on the page of ADC-C. The screens then show the value with the words "set here" and what the definition says, and **Use specified 0x18F** takes it back. Only what the description allows can be set.

**Another revision for one LRU**, such as a new software version that is tried on ADC-C first: make the new revisions as above, press **Upgrade LRUs to** the new revision, and tick ADC-C alone. On the page of ADC-C, **Upgrade LRUs** starts with ADC-C ticked. The other two stay as they are. If the receivers do not accept the new revision yet, Checks reports:

- "FCC-2 does not accept ADC-C.AirData_Status revision 1.3 at Air data 2; it accepts revision 1.2. Rate 100 Hz, expected 50 Hz."
- "FCC-3 does not accept ADC-C.AirData_Status revision 1.3 at Air data 1; it accepts revision 1.2. Rate 100 Hz, expected 50 Hz."
- As a warning, for as long as they differ: "The LRUs of ADC do not all have the same description and hardware."

## Hardware described once

A description can also say what the box has: its connectors, the inputs and outputs of its discretes, and its analog channels. Then six LRUs of one kind have their thresholds, ranges and pins written once. Each keeps its own wires, signals and far ends.

Take six LRUs of one kind, ADC-1 to ADC-6. Each has connector J1, an enable input and an analog output for the altitude, and each was entered one by one. All six have to be on one description first. If they are not, use **Combine LRUs**.

1. On **Descriptions**, open the description, go to **Physical ports** and press **Share hardware data**. It is under **Hardware data**.
2. Tick the six LRUs. None is ticked at first. Where an LRU has several records at one port, or none, say under **Which belongs to which** which are the same. A name never decides.
3. Answer what is open. What is the same in all six is proposed as shared. Where they differ, nothing is chosen. Say ADC-5 reads ground below 1.3 V and the others 1.5 V. Choose 1.5 V. Then ADC-5 takes it, or keeps 1.3 V with a reason, such as "Older part".
4. Press **Check my answers**. It lists what changes for each LRU. No value changes that nobody chose.
5. Press **Share for 6 LRUs**. It is one step for **Undo**. On a released revision this makes a new one and moves the LRUs that you ticked. Approvals end, as the design has changed.

An LRU that you did not tick keeps its data. That is no error.

### Later, a new threshold

Make a new revision of the description, change the threshold there, and press **Upgrade LRUs to** that revision. Tick ADC-1 and ADC-2. They get the new value, and the other four do not change. ADC-5 keeps its own 1.3 V when it moves. The review names what no longer fits, such as a level of the other end of a wire.

### A change for one LRU

Where the description allows it, edit the value where you always do, on Discretes, Analog I/O or Connections. Choose **All LRUs that have it from the description** or **Only** and its name. A value for one LRU needs a reason and shows as "set here". **Take back** undoes it. Where the description does not allow it, open the link in the form. The field is on the list **Each LRU may set its own** there. Choose **Apply**, then the button **Back to** at the top. What you typed is still there. **Keep as own data** gives an LRU all values of a part for itself, without changing one.

Spreadsheets, pin lists and reports show the whole values of each LRU. An import does not write a shared value into one LRU: see [Spreadsheets](spreadsheet.md#hardware-that-a-description-says-once).

## Take a description from a supplier

A description can go from one project to others as a file, a *library package*. It holds one released revision, with its messages, signals and LRU types, and the revisions it was made from.

To export one, open its description on **Descriptions**, go to **Revisions** and press **Export** at a released revision. The first time, enter the name of the supplier. Save the project afterwards: it remembers a name for its packages, by which the next version is recognised. The file names no people. The requirements that messages and signals name are left out, unless you tick the box for them.

To import one, press **Add a description** on **Descriptions**, then **Import package**, and choose the file. In an empty project the first page has **Use an existing description** for this. Nothing changes yet. You see what is new, what the project has already, and what stands in the way:

- **In conflict**: the project has a record with the same library ID or name, and it says something else. The line says what differs.
- **Missing**: something the description needs is not in the file.
- **Does not fit**: the parts of the file contradict each other.

One such line stops the whole import. Otherwise press **Import**. It is one step for **Undo**, and it only adds. All LRUs stay on the revision they have, and so do your baselines.

When a newer version comes, import it in the same way. Before you do, the preview says which routes, bus loads, delays, software variables and generated files would change if the LRUs on the older revision moved. Then press **Upgrade LRUs** at the new revision, and tick those that should move.

The hash of a package shows whether the file was damaged. It does not show who made it, so take files only from where you trust. The design is in [supplier-libraries.md](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/supplier-libraries.md).

If the supplier sends a workbook and no package, press **Compare with a supplier workbook** under **Revisions**. It makes a draft revision of what differs, and you choose the LRUs that move to it as above. A value that one LRU sets for itself stays. [Spreadsheets](spreadsheet.md#the-next-workbook-of-a-supplier) says how.

## When a wire is cut

On the **Installed LRUs** screen, open ADC-C and set its port CAN1 to **Not wired**. Nothing arrives from ADC-C any more. ADC-L and ADC-R still send, and that does not hide the loss. Checks reports:

- For the LRU: "ADC-C publishes but is on no bus that carries this message."
- For its frame on CAN-B: "ICD-PHY-0402 puts it on CAN-B, where ADC-C cannot transmit." and "ICD-PHY-0402 is sent through CAN1, which is not wired to its bus."
- For each receiver: "FCC-2 is a receiver of it and has a compatible interface, but nothing delivers it yet. Wire ADC-C CAN1 to CAN-B." and "FCC-3 is a receiver of it and has a compatible interface, but nothing delivers it yet. Wire ADC-C CAN1 to CAN-B."
- For FCC-2 and FCC-3, whose variables for what they had from ADC-C now have no path to be on: "3 names are not assigned to a path."

FCC-2 has lost **Air data 2** and still has **Air data 1** from ADC-L. FCC-3 has lost **Air data 1** and still has **Air data 2** from ADC-R. FCC-1 and FCC-4 do not read ADC-C, so nothing is said about them.

Whether an FCC can go on with one source is not for the workbench to say. It reports each source by itself, and "stale" and "value on loss" apply to each source by itself. If an FCC selects one of its sources, describe the selected value as a signal that the FCC publishes.

Another source for a need is chosen on the page of the FCC, under **Receives**, in **Needs**, with **Change source**. The software variables of that need go along. The port of the need has to be wired to the bus of the new source, so change its wiring too where it is not. Until then **Needs** says "Not delivered".

## How many sources a receiver needs

A receiver can say how many independent sources of a signal it needs, for example 2 while nothing is lost and 1 after any one loss. One source is one LRU. Two buses from one LRU are one source.

1. Open the page of the signal, under **Sources**, or the page of the LRU, under **Receives**.
2. Press **Add a need for sources**. Choose the LRU or the signal.
3. Enter **Sources while nothing is lost** and **Sources left after any one loss**. You can ask for a bus of its own for each source, and choose which losses to look at.
4. Press **Add the need**. One Undo takes it back.

The line of the need says **Met**, **Not met** or **Unknown**, and what is left after the worst loss. Press the number of losses to see each one, and what two or more sources depend on. **Unknown** is no pass. A release policy that blocks critical paths without a result, such as **Integration** and **Controlled**, blocks the release until it is settled. The list says why. A source that also receives the signal may only pass it on. If it makes the value itself, press the button that says so and enter the reason. The reason stays with the need.

This counts independent sources, as modelled. It does not know of power, cooling, place, common software or a wrong value. It is no safety analysis. The design is in [source-loss.md](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/source-loss.md).

## Where to find it

- **Side bar.** **Message definitions** and **Descriptions** open to their revisions, and each revision to the LRUs and messages that use it. Messages of the same name show who sends them: `AirData_Status  ADC-L · ICD-MSG-0201`. A project with no description, and with no definition that two LRUs send, has the side bar it always had.
- **Find Object.** Type `AirData_Status ADC-C` for the message of ADC-C, or the name or ID of a description, a definition or a revision. A software variable that is for one of the sources names it: "Variable of FCC-1 from ADC-1 for [Calibrated Airspeed]".
- **Signals** and **Timing** name the source wherever several LRUs send the same message. Each source has its own delay, and one that does not arrive is listed as not delivered.
- **The page of an LRU** begins with a drawing, **Connections**: each port with its bus, and the LRUs it exchanges messages with there. A port without a wire, and a message that does not arrive, are shown in it.
- **Signal bindings** has a variable for each source that an LRU reads. Where one does not say which source it is for, **It is from ADC-L** settles it, and **All are from ADC-L** settles several at once.
- **Changes** says a change once, with everybody it is for: "1.3 · Rate, for ADC-L, ADC-C, ADC-R", or "FCC-2: Air data 2" with the source before and after.
- **Philosophy** has a drawing of these words.
- **Import and export**, on Baselines, writes workbooks and CSV files with sheets for definitions, descriptions and their revisions. See [spreadsheet.md](spreadsheet.md#shared-definitions-and-descriptions).

## What is not possible yet

- **A description for one LRU that is there already.** Combine LRUs needs at least two. For the first of a kind, describe it on **Descriptions** with **Add a description** and install LRUs from it.
- **Two kinds of hardware with one description in Combine LRUs.** All of them have to be the same LRU type there.
- **Shared hardware for several LRU types.** A description for more than one LRU type cannot say what its hardware is.
- **Voting.** The workbench does not know which source an LRU selects, or how many it can lose. A redundancy group and a channel are only labels that sort and name LRUs.
