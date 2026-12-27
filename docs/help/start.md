# Start here

At the end of this page the sample aircraft is open, and you know which page to read next.

## What the tool is for

ICD Workbench keeps the interface data of an aircraft in one project: each LRU, its ports, the words and frames it sends, the buses, and who reads what. It then calculates what does not fit.

## Before you start

You need VS Code with the ICD Workbench extension. If it is not there, see [Installation](../install.md). You do not need a network.

## Open the sample

The sample is the Puffin P-212, a made-up aircraft with 12 LRUs. You work on a copy, so you cannot damage anything.

1. Press Ctrl+Shift+P (on a Mac Cmd+Shift+P) and choose **ICD Workbench: Open the Sample Aircraft…**.
2. Choose a folder. The program puts a copy of the sample there and opens it.
3. In the bar at the top, press **Aircraft**.
4. In the row below, press **Installed LRUs**.

You should see the 12 LRUs of the sample, by subsystem.

![The page Installed LRUs with the LRUs of the sample aircraft](pictures/start-installed-lrus.png)

## The four steps

Every interface is built in the same order. Press **Philosophy** in the bar to see the steps in the program.

![The four steps on the page Philosophy: describe the LRU, install and connect, subscribe, analyse](pictures/start-four-steps.png)

| Step | What you have after it |
|---|---|
| **Describe the LRU** | What the supplier's document says: ports, words, signals |
| **Install and connect** | The LRU in this aircraft, with its ports on buses |
| **Subscribe** | Each LRU knows from which sender it takes its data |
| **Analyse** | Rate, resolution, range and delay, from sender to receiver |

After these steps you give the signals their names in the software, and you release the result.

## Save

A change is not stored until you press **Save** at the top. **Undo** takes the last change back.

## I want to…

The pages follow one example: a second attitude unit, AHRS-2, goes into the Puffin. Do the first six in this order, because each one uses the result of the page before. The last page also works on a new copy.

| I want to… | Page |
|---|---|
| Enter an LRU from a supplier's document | [Describe an LRU](describe-an-lru.md) |
| Put it in the aircraft and wire it | [Install and connect](install-and-connect.md) |
| Let another LRU read its data | [Subscribe to signals](subscribe.md) |
| Name the variables of flight software, a SIL or a HIL | [Software endpoints](software-endpoints.md) |
| Find errors, and check a delay | [Check](check.md) |
| Freeze a version for others | [Commit and release](commit-and-release.md) |
| Change an LRU that is in use | [Upgrade an LRU](upgrade.md) |

## If it does not work

- **The command is not in the list.** The extension is not installed, or it is an old version. See [Installation](../install.md).
- **The page is empty.** Another folder is open. Run the command again.

## Reference

[Spreadsheets](../spreadsheet.md) · [DBC files](../dbc.md) · [Analyses](../analysis.md) · [Connection plan](../connections.md) · [Simulation files](../simulation.md) · [Data folder](../data-format.md) · [Git](../git.md) · [Command line](../cli.md)

Next page: [Describe an LRU](describe-an-lru.md)
