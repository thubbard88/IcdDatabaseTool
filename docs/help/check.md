# Check

At the end you know how late a signal arrives, you mended a delay that was too long, and the aircraft has no errors.

This page is the step **Analyse** of the four steps. In the bar it is **Analysis**.

## Before you start

You did the page [Subscribe to signals](subscribe.md). PFD-1 reads AHRS-2.

## Check a delay

Suppose the document of the display says that it reads its inputs 10 times per second.

1. Press **Analysis**, then **End to end**.
2. In **Installed LRU**, choose AHRS-2.
3. In **Signal**, choose Lateral Acceleration.
4. In **Receiver and path**, choose To PFD-1. The delay is **Unassessed**: the program does not know how often PFD-1 reads.
5. Press **Change how PFD-1 reads**.
6. In **Sample rate, Hz**, type `10` and press Enter.
7. Press **Back to End to end** at the top.

You should see that the delay is 126.1 ms. The limit is 100 ms, so it is 26.1 ms too late.

![The delay from AHRS-2 to PFD-1, one line for each part of it](pictures/check-end-to-end.png)

Each line is one part: 25 ms in the sender, 0.72 ms of wait for the bus, 0.36 ms on the wire, and 100 ms until PFD-1 reads again. The result is an estimate, because the wait for the bus is not measured.

The same page compares rate, resolution and range with what is required.

## Mend the error

1. Press **Analysis**, then **Checks**. The delay is the first row, with the level **Error**.

![The list of open findings, with the late signal at the top](pictures/check-findings.png)

2. In this row, press **Compare rates**. The page **Timing** opens.
3. In the field for the sample rate of PFD-1, type `20`. This is a trial, and nothing changes yet.

![The delay now, over the limit, and with the trial value, under it](pictures/check-candidate.png)

4. Press **Preview changes**. The page shows what else PFD-1 reads at this rate.
5. Press **Apply**. On **Timing** you should see that the delay is now 76.1 ms, and 23.9 ms are left.
6. Press **Back to Checks** at the top.

You should see 0 open errors. **End to end** shows the same 76.1 ms.

In a real project, first ask the maker of the display if it can read at 20 Hz. An error stops a release. A warning does not, but somebody should look at it.

## Accept a warning

1. Find the row EIS_ALIVE. No LRU reads this message.
2. Press **Accept with a reason**.
3. Type `Life sign for the maintenance tool. No LRU reads it.`
4. Press **Accept**.
5. Press **Save** at the top.

The warning leaves the open list. The reason is kept, and it is recorded in a release.

## Compare with a baseline

In **Analysis**, **Health**, choose a release under **Compare baseline**. Each figure shows the change, and **Records** shows what is behind it. A figure that is better because a limit or a record was removed says so.

## If it does not work

- **The result is "Unassessed".** Something is missing, so nobody can tell. This is not a pass. The page names what is missing, with a link to the place where you enter it. Most signals of the sample are like this: they have no specified delay and no end-to-end limit.
- **An error does not go away.** Open the row again and read the problem. For a missing source, look first if the port is wired.
- **"3 of 14 signals are not mapped to Flight software."** This warning is about Flight software only, also when SIL is full. Press **Open** to fill it. See [Name software variables](software-endpoints.md).

[Analyses](../analysis.md) says how each number is calculated.

Next page: [Commit and release](commit-and-release.md)
