# Commit and release

At the end your changes are in the history, and version 1.1 of the ICD is frozen.

Three things, in this order:

- **Save** stores your work. It is not committed yet.
- **Commit** puts the changes in the history, with your name and a reason.
- **Release** freezes one commit under a label. This **baseline** never changes, and a later version is compared with it.

## Before you start

The checks show no error. See [Check](check.md).

## Commit

1. Press **Release**, then **Changes**.
2. Read the list of what you added or changed. An item without a tick is not committed.
3. In the field for the change message, type `AHRS-2 installed. PFD-1 and PFD-2 read it as standby attitude.`
4. Look at the author. If it is not your name, press **Change name**.
5. Press the blue button **Commit** with the number of changes.

You should see them committed as r4, and saved.

![The change message, the author and the button Commit](pictures/commit-message.png)

A commit saves everything and cannot be undone. To take something back, commit a new change.

### If something is listed under Lost coverage

It names what is no longer covered, such as a removed limit.

- If it was a mistake, press **Open** and put it back.
- If it is right, press **Accept with a reason**. It opens again when a value changes.

**Baselines** has the same list since the last baseline.

## Approve

On **Baselines**, under **Approvals**:

- **Folder or ordinary database:** **Ask for another approval**, then **Record** it under a typed name. It is a note, not a signature.
- **Governed project:** **Approve**. The server checks your account and right.

[Who may approve and release](../approvals.md) tells the rest.

## Choose what blocks a release

Optional. On **Baselines**, under **Approvals**, press **Choose a release policy**, pick one and press **Use this policy**, then **Save**. It cancels the approvals. It can be changed, but not removed. **Prepare a baseline release** then lists what blocks. In a governed project the project manager does it. **Second check** says who acts next.

## Release a baseline

1. Press **Release**, then **Baselines**.
2. Press **Release baseline 1.1**. The program proposes this label because the last one was 1.0.
3. Read what is frozen, and how many warnings are open.
4. Press **Confirm release**.

You should see "Released 1.1 from r4, and saved."

![The last look before the release of 1.1](pictures/release-confirm.png)

A label is used only once. **Prepare a baseline release** leads through a release step by step.

In a governed project, [keep these files outside the database](../approvals.md#what-is-recorded-and-where-that-ends): a later change of its records shows against them.

## Give it to others

1. On the page **Baselines**, press **Import and export**.
2. Choose what the others need, for example a workbook, a DBC file or a pin list.
3. A workbook and CSV files do not hold all of a project. Read the list of what would be missing, and press **Export workbook** or **Export CSV files** in it, or **Cancel**.

See [Spreadsheets](../spreadsheet.md), [DBC files](../dbc.md) and, for a project in Git, [Git](../git.md).

## If it does not work

- **Nothing is committed.** The change message or the author is empty, or no item is ticked.
- **The button for the release is grey.** Changes wait for a commit, an error is open, or an approval that the project needs is missing. The table on the page says which, with a link to it.
- **The policy blocks an estimate.** [What ends an estimate](../approvals.md#if-the-policy-blocks-an-estimate) depends on the bus.
- **"Saved. Ben stored changes meanwhile."** Your edits and Ben's are both stored.
- **"Someone else changed the same values."** For each value, choose **Mine** or **Stored**, and save again. All other changes are kept.

Next page: [Upgrade an LRU](upgrade.md)
