# Check

At the end the aircraft has no errors, and you know how late a signal arrives.

## Before you start

You did the page [Subscribe to signals](subscribe.md), and PFD-2 still has no source for its standby attitude.

## Mend an error

1. Press **Analysis**, then **Checks**.
2. Find the row PFD-2 with the level **Error**.
3. Press **Open in Installed LRUs** in this row.
4. At port A429-RX2, choose A429-AHRS-2.
5. Beside Standby attitude, press **Assign**.
6. Choose AHRS-2.AH4_ATTITUDE, and press **Use this source**.
7. Press **Back to Checks** at the top.

You should see that the checks no longer find a problem with PFD-2.

![The list of open findings, with the error of PFD-2 at the top](pictures/check-findings.png)

An error stops a release. A warning does not, but somebody should look at it.

## Accept a warning

1. Find the row EIS_ALIVE. No LRU reads this message.
2. Press **Accept with a reason**.
3. Type `Life sign for the maintenance tool. No LRU reads it.`
4. Press **Accept**.

The warning leaves the open list. The reason is kept, and it is recorded in a release.

## Check a delay

1. Press **Analysis**, then **End to end**.
2. In **Installed LRU**, choose AHRS-2.
3. In **Signal**, choose Lateral Acceleration.
4. In **Receiver and path**, choose To PFD-1. The delay is **Unassessed**: the program does not know how often PFD-1 reads.
5. Press **Change how PFD-1 reads**.
6. In **Sample rate, Hz**, type `20` and press Enter.
7. Press **Back to End to end** at the top.
8. Press **Save** at the top.

You should see 76.1 ms against the limit of 100 ms, so 23.9 ms are left.

![The delay from AHRS-2 to PFD-1, one line for each part of it](pictures/check-end-to-end.png)

Each line is one part of the delay: 25 ms in the sender, 0.72 ms of wait for the bus, 0.36 ms on the wire and 50 ms until PFD-1 reads again. The last column leads to the place where you change that part. The word **Estimated** is there because the wait for the bus is not measured.

The same page compares rate, resolution and range with what is required. **Timing** lists the delays of all signals. [Analyses](../analysis.md) says how each number is calculated.

## If it does not work

- **The result is "Unassessed".** Something is missing, so nobody can tell. This is not a pass. The page names what is missing, with a link to the place where you enter it. Most signals of the sample are like this: they have no specified delay and no end-to-end limit.
- **An error does not go away.** Open the row again and read the problem. Often the source is chosen, but the port is not wired.

Next page: [Commit and release](commit-and-release.md)
