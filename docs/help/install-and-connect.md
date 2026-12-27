# Install and connect

At the end the new unit is in the aircraft as AHRS-2, and its data reaches the display PFD-1.

An **installed LRU** is one unit in this aircraft. It has a name of its own and is made from a description. PFD-1 and PFD-2 are two installed LRUs of one description, PFD-9.

## Before you start

You need the description from [Describe an LRU](describe-an-lru.md), and it must be saved.

## Install the unit

The guide that opens calls the description an interface. It is the same thing.

1. Press **Descriptions**, then AH-4 Standby Attitude Unit.
2. Press **Install it**.
3. Type the **Name** `AHRS-2`.
4. In **Subsystem, optional**, choose Navigation.
5. Press **Continue**.
6. At the port A429-TX1, choose **New bus for this port**.
7. Below, under **New buses**, change the name to `A429-AHRS-2`.
8. Press **Continue**.
9. The page says that the data reaches no LRU yet. That is right: we wire the receiver below. Press **Continue to review**.
10. Read what will be made, and press **Apply to working copy**.
11. Press **Save** at the top.

You should see "AHRS-2 is in the working copy".

![Port A429-TX1 of AHRS-2 on a new bus with the name A429-AHRS-2](pictures/install-wire-the-port.png)

An ARINC 429 bus has one transmitter. This is why the other buses of the aircraft are not offered. They are under **Buses ruled out**, each with its reason.

## Connect the receiver

1. Press **Aircraft**, then **Installed LRUs**, then PFD-1.
2. Find the port A429-RX2. It is free.
3. In the column **Wired to**, choose A429-AHRS-2.
4. Press **Save** at the top.

You should see **Connected** beside A429-RX2.

![The ports of PFD-1, with A429-RX2 on the new bus](pictures/install-ports-of-pfd-1.png)

PFD-1 carries 0 messages on this port. The wire is there, but PFD-1 does not read anything from it yet. The next page does that.

## Look at the bus

1. Press **Aircraft**, then **Connections**.
2. Find the row A429-AHRS-2.

You should see that the ports agree, which means that protocol, direction and speed fit. The pins are not entered. You can add them later under **Connectors and pins**.

## If it does not work

- **A bus cannot be chosen, and the list says "not possible".** The protocol, the speed or the direction does not fit, or another LRU transmits there. For a transmitter on ARINC 429, make a new bus.
- **The port you need is not in the list.** Ports belong to the description. Add the port there. All LRUs of this description then have it.
- **New warnings appear in the bar.** Until somebody reads the data, the program warns that no LRU is a receiver of it. The warning goes when you subscribe.

Next page: [Subscribe to signals](subscribe.md)
