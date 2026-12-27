# Subscribe to signals

At the end both displays take their standby attitude from AHRS-2, and you know what to do when no sender fits.

To **subscribe** is to say from which sender an LRU takes its data. A description lists what its LRUs need. For each installed LRU, you then choose the source of each need.

## Before you start

AHRS-2 is installed, and port A429-RX2 of PFD-1 is on the bus A429-AHRS-2. See [Install and connect](install-and-connect.md).

## Add the need

1. Press **Aircraft**, then **Installed LRUs**, then PFD-1.
2. Scroll down to **Receives**. Under **Needs**, press **Add a need**. The description PFD-9 opens with the form of a new need, because a need belongs to the description.
3. Press **Choose a message that is described already**.
4. Type the name `Standby attitude`.
5. In **Accepts**, choose PFD_EXPECTS_ATTITUDE, which is what the display is built to read. Do not choose AH4_ATTITUDE: a need says what the receiver accepts, not who sends.
6. Port A429-RX2 is ticked already. Leave it so.
7. Press **Add the need**.
8. The page shows that PFD-1 and PFD-2 both change. Press **Change all 2**.
9. Press **Back to PFD-1 › Receives** at the top.

## When no sender fits

1. Beside Standby attitude, press **Assign**. The program says that no source is free: AHRS-1 fits, but PFD-1 takes its message for Attitude already. It also names the closest sender, AHRS-2.
2. Press **Show differences**.

![Six differences between AHRS-2 and what PFD-1 expects, all in the SSM](pictures/subscribe-differences.png)

PFD-1 expects a meaning for each SSM code. The program filled in only code 11, normal operation. The table of the supplier does not give the others, so in a real project you ask the supplier. Here we enter them.

3. In the table of differences, press **Open the sender**. The page Messages opens at the table **Sent as**, on the **Edit** of label 324.
4. Press **Edit**.
5. In **SSM, bits 30–31**, replace what is there with `00 = Failure warning, 01 = No computed data, 10 = Functional test, 11 = Normal operation`.
6. Press **Apply**. The form shows what changes.
7. Press **Change**. The page stays at this row.
8. For label 325, press **Edit** in its row, and do steps 5 to 7.

![The change of label 324: three SSM codes get a meaning](pictures/subscribe-change.png)

## Choose the source

1. Press **Back to PFD-1 › Receives** at the top.
2. Beside Standby attitude, press **Assign**.
3. Choose AHRS-2.AH4_ATTITUDE.
4. Press **Use this source**.
5. Press **Save** at the top.

You should see "3 of 3 required needs have a source".

![The three needs of PFD-1, all delivered](pictures/subscribe-needs.png)

## Do the same for PFD-2

PFD-2 has the same description, so it has the same need.

1. Press **Aircraft**, then **Installed LRUs**, then PFD-2.
2. At port A429-RX2, choose the bus A429-AHRS-2.
3. Do steps 2 to 5 of "Choose the source".

You should see no error in the bar.

To ask for more than one source of a signal, press **Add a need for sources** under **Receives**. See [Redundant LRUs](../redundant-lrus.md#how-many-sources-a-receiver-needs).

## If it does not work

- **The sender is "not on a bus" of the LRU.** The port is not wired. Choose the bus under **Wired to** on the page of the LRU.
- **The sender arrives at another port.** The list of sources says which port that is. The need names the port where it reads. Wire that port, or change the port of the need in the description.
- **The LRU has no description,** for example EIS_1. It has no needs. Under **Receives**, tick the message that it reads.

Next page: [Name software variables](software-endpoints.md)
