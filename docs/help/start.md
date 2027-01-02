# Start here

At the end of this page the sample aircraft is open, and you know which page to read next.

## What the tool is for

ICD Workbench keeps the interface data of an aircraft in one project: each LRU, its ports, the words and frames it sends, the buses, and who reads what. It then calculates what does not fit.

## Before you start

You need VS Code with the ICD Workbench extension. If it is not there, see [Installation](../install.md). You do not need a network.

## Open the sample

The sample is the Puffin P-212, a made-up aircraft with 12 LRUs. You work on a copy, so you cannot damage anything.

1. Press Ctrl+Shift+P (on a Mac Cmd+Shift+P) and choose **ICD Workbench: Open the Sample Aircraft…**.
2. Choose a folder and press **Put the Sample Here**. The program makes a folder `puffin-p212` in it and opens the sample. The folder that VS Code shows stays the same.
3. In the bar at the top, press **Aircraft**.
4. In the row below, press **Installed LRUs**.

You should see the 12 LRUs of the sample, by subsystem.

![The page Installed LRUs with the LRUs of the sample aircraft](pictures/start-installed-lrus.png)

## The four steps

Every interface is built in the same order. Press **Philosophy**, at the right end of the bar, to see the steps in the program.

![The four steps on the page Philosophy: describe the LRU, install and connect, subscribe, analyse](pictures/start-four-steps.png)

| Step | What you have after it |
|---|---|
| **Describe the LRU** | What the supplier's document says: ports, words, signals |
| **Install and connect** | The LRU in this aircraft, with its ports on buses |
| **Subscribe** | Each LRU knows from which sender it takes its data |
| **Analyse** | Rate, resolution, range and delay, from sender to receiver |

The names in the software belong to step 3. Here they have a page of their own. After step 4 you release the result.

## Save

A change is not stored until you press **Save** at the top. **Undo** takes the last change back.

## Come back to where you were

The arrows ← and → at the top go back and forward, to the row you were on, with your filters. If that row is gone, the nearest one is chosen.

To keep the filters and sorting of a table, press **Keep view**. Choose it later in the list **View**, or **Standard** there. Views are your own, not part of the project.

## I want to…

The pages follow one example: a second attitude unit, AHRS-2, goes into the Puffin. Do the first six pages in order: each uses the result of the one before. The blocks of the software, and Upgrade an LRU, stand alone.

| I want to… | Page |
|---|---|
| Enter an LRU from a supplier's document | [Describe an LRU](describe-an-lru.md) |
| Put it in the aircraft and wire it | [Install and connect](install-and-connect.md) |
| Say from which sender an LRU takes its data | [Subscribe to signals](subscribe.md) |
| Say what the flight software, a SIL or a HIL calls each signal | [Name software variables](software-endpoints.md) |
| Draw the blocks of the software | [What a block is](software-blocks.md) |
| Find errors, and check a delay | [Check](check.md) |
| Freeze a version for others | [Commit and release](commit-and-release.md) |
| Change an LRU that is in use | [Upgrade an LRU](upgrade.md) |

## Software as blocks

The sample has the blocks of a program of the flight control computer. One task for each page:

[What a block is](software-blocks.md) · [Blocks and lines](draw-blocks.md) · [Rates and order](block-rates.md) · [Generate the code](block-code.md) · [A state machine](state-machine.md) · [A logic block](logic-block.md) · [Requirements and tests](block-tests.md)

## If it does not work

- **The command is not in the list.** The extension is not installed, or it is an old version. See [Installation](../install.md).
- **The page says "This project is empty".** Another folder is open. Run the command again.

## Reference

These pages are in the extension too. Only their links to example files and to the source need a network.

[Spreadsheets](../spreadsheet.md) · [DBC files](../dbc.md) · [Analyses](../analysis.md) · [Connection plan](../connections.md) · [Simulation files](../simulation.md) · [Data folder](../data-format.md) · [Git](../git.md) · [Command line](../cli.md) · [Software blocks](../software-blocks.md)

Next page: [Describe an LRU](describe-an-lru.md)
