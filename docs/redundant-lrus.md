# Redundant LRUs

Some systems have the same LRU more than once: a left, a centre and a right air data computer. This guide shows how to describe such a set with one interface, and how to add to it, change it and check it.

> **Being built.** This guide is written from the [design](design/redundancy.md), before all of its screens are there. A name marked † is a button, dialog or part of a screen that may be called differently in the end.

To follow along, open an empty folder and press **Load the example with redundant LRUs**. It has three air data computers and four flight control computers:

| LRU | Sends `AirData_Status` on | Read by |
|---|---|---|
| ADC-L | CAN-A | FCC-1, FCC-2 |
| ADC-C | CAN-B | FCC-2, FCC-3 |
| ADC-R | CAN-C | FCC-3, FCC-4 |

Nothing in it is wrong. Two notes are there on purpose: FCC-1 and FCC-4 do not use their second input, **Air data 2**, which is optional.

## Four words

- A **message definition** says what a message is: its name, its signals, their layout and the rate. It is written once, however many LRUs send it.
- An **interface** says what a kind of LRU sends and needs, through which ports, and what each LRU may set for itself.
- An **installation** is one LRU in the aircraft, such as ADC-L. It uses an interface, and has its own wiring and its own copy of each message it sends. Such a copy is a published **instance**, with an ID of its own: `ICD-MSG-0201` for ADC-L.
- A **source** is the LRU that one input is read from. FCC-2 reads **Air data 1** from ADC-L and **Air data 2** from ADC-C.

Definitions and interfaces have **revisions**. A *working* revision can be edited, and the edit reaches every LRU that uses it. A *released* one never changes. To change it, make a new revision, and move LRUs to it when you decide to.

One LRU that is there once needs none of this. Its message has a definition, but you do not have to think about it.

## From three LRUs to one interface

You have ADC-L, ADC-C and ADC-R in your project already, entered one by one, each with a message of its own. The order matters: first the hardware, then the interface, then the messages.

1. **Say that they are the same hardware.** On **Devices**, open ADC-L and choose **Make an LRU type from this**†. Give it a name, such as ADC-500. Then open ADC-C and ADC-R and choose that type.
2. **Make the interface from one of them.** On ADC-L choose **Make an interface from this**†. It lists what ADC-L sends and reads today. Say what each LRU may set for itself. Allow the **CAN ID** if two of them may ever share a bus. Say also which inputs and outputs another LRU of the kind can do without.
3. **Combine the messages.** On **Messages**, open the message of ADC-L and choose **Combine with others**†. Pick the messages of ADC-C and ADC-R. A table shows every difference:
   - Signals, requirements, subsystem and description have to be the same. Where they are not, correct them first.
   - A CAN ID or a rate that differs stays with the LRU, if the interface lets it set that. Otherwise the table says that it stands in the way.
   - Names in generated code that change are listed.
4. **Give the interface to the other two.** On ADC-C and ADC-R choose **Use an interface**†. What they send and read is matched to it. Where there is more than one way, you are asked.

Combine the messages before you make an interface for the *receivers*, because an input names the message definition it accepts.

Nothing else changes. Message IDs, frame IDs, buses, receivers and requirement IDs stay, and so do delays and bus loads. **Undo** takes back each step.

**Why not simply enter one message with three publishers?** Then nobody could tell which of them is missing. If the wire of one were cut, the message would still arrive from another, and nothing would be reported.

## Install a fourth

1. On **Devices**, press **Add LRU** and choose **Install from an interface**†. Pick ADC-500 air data 1.2, and name the LRU ADC-S.
2. Wire its port CAN1 to a bus, and put its `AirData_Status` on that bus. It gets the layout, the rate and the CAN ID of the definition.
3. Choose who reads it, on **Routing** or with the inputs of the receiver. Nobody reads a new LRU by itself.
4. Give the port its pins on **Connectors**.

Until its message is on a bus and somebody reads it, Checks says so: "ADC-S.AirData_Status is not sent on any bus.", "ADC-S publishes but is on no bus that carries this message." and "Published but no device subscribes."

If the bus already has an ADC, both use the same CAN ID, 0x18F, and Checks reports an error. Set another one for ADC-S: open its message and choose **Set for ADC-S**† beside the CAN ID. This is possible because the interface allows it. If it did not, you would need a new revision of the interface that does.

## Change the message for all

In the example, `AirData_Status` 1.2 is released, so it cannot be edited. While a definition is still *working*, steps 2 and 6 are enough.

1. On **Messages**, open the definition and choose **New working revision**†. Call it 1.3.
2. Make the change, such as 100 Hz instead of 50 Hz. A preview counts what it reaches before you apply it: LRUs, transmissions, receivers, and findings that come or go.
3. Make a new revision of the interface **ADC-500 air data**, and let it send `AirData_Status` 1.3.
4. Make a new revision of the interface **FCC-700 air data**. Let both inputs accept 1.3, *besides* 1.2.
5. Move the receivers first: select FCC-1 to FCC-4 and choose **Upgrade**†. Then upgrade ADC-L, ADC-C and ADC-R. In this order every receiver can read what it gets at every step.
6. Look at **Checks**. When all is well, release the new revisions.

What an upgrade keeps: wiring, CAN IDs that are set for one LRU, who reads whom, and all IDs.

## Change it for one

There are two ways, for two different needs.

**One value of one LRU**, such as its CAN ID: use **Set for ADC-C**†. The screens then show the value with the word "set here" and what the definition says, and **Use 0x18F**† takes it back. Only what the interface allows can be set.

**Another revision for one LRU**, such as a new software version that is tried on ADC-C first: make the new revisions as above, and upgrade only ADC-C. The other two stay as they are. If the receivers do not accept the new revision yet, Checks reports:

- "FCC-2 does not accept this revision of ADC-C.AirData_Status at Air data 2."
- "FCC-3 does not accept this revision of ADC-C.AirData_Status at Air data 1."
- As a warning, for as long as they differ: "The LRUs of ADC do not all have the same interface and hardware."

## When a wire is cut

On **Devices**, open ADC-C and set its port CAN1 to not wired. Nothing arrives from ADC-C any more. ADC-L and ADC-R still send, and that does not hide the loss. Checks reports:

- For the LRU: "ADC-C publishes but is on no bus that carries this message."
- For its transmission: "ICD-PHY-0402 puts it on CAN-B, where ADC-C cannot transmit." and "ICD-PHY-0402 is sent through CAN1, which is not wired to its bus."
- For each receiver: "FCC-2 subscribes and has a compatible interface, but nothing delivers it yet. Wire ADC-C CAN1 to CAN-B." and "FCC-3 subscribes and has a compatible interface, but nothing delivers it yet. Wire ADC-C CAN1 to CAN-B."

FCC-2 has lost **Air data 2** and still has **Air data 1** from ADC-L. FCC-3 has lost **Air data 1** and still has **Air data 2** from ADC-R. FCC-1 and FCC-4 do not read ADC-C, so nothing is said about them.

Whether an FCC can go on with one source is not for the workbench to say. It reports each source by itself, and "stale" and "value on loss" apply to each source by itself. If an FCC selects one of its sources, describe the selected value as a signal that the FCC publishes.

## Where to find it

- **Side bar.** **Message definitions** and **Interfaces** open to their revisions, and each revision to the LRUs and messages that use it. Messages of the same name show who sends them: `AirData_Status  ADC-L · ICD-MSG-0201`. A project with no interface, and with no definition that two LRUs send, has the side bar it always had.
- **Find Object.** Type `AirData_Status ADC-C` for the message of ADC-C, or the name or ID of an interface, a definition or a revision.
- **Philosophy** has a drawing of the four words.
