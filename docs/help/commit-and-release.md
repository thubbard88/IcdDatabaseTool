# Commit and release

At the end your changes are in the history, and version 1.1 of the ICD is frozen for the people who work from it.

Three things, one after the other:

- **Save** stores your work. It is not committed yet.
- **Commit** puts the changes in the history, with your name and a reason.
- **Release** freezes one commit under a label. This is a **baseline**. It is never changed again, and a later version is compared with it.

## Before you start

The checks show no error. See [Check](check.md).

## Commit

1. Press **Release**, then **Changes**.
2. Read the list. It shows each item that you added or changed. An item without a tick is not committed.
3. In the field for the change message, type `AHRS-2 installed. PFD-1 and PFD-2 read it as standby attitude.`
4. Look at the author. If it is not your name, press **Change name**.
5. Press the blue button **Commit** with the number of changes.

You should see that the changes are committed as r3, and saved. The sample had r1 and r2 already.

![The change message, the author and the button Commit](pictures/commit-message.png)

A commit cannot be undone. It also saves everything that you have not saved yet. To take something back later, make a new change and commit it.

### If something is listed under Lost coverage

The page says what is no longer covered since the last commit, such as a limit that was removed.

- If it was a mistake, press **Open** and put it back.
- If it is right, press **Accept with a reason**. The decision is kept with the project. It opens again when one of the values changes.

**Baselines** has the same list since the last baseline.

## Approve

On **Baselines**, under **Approvals**:

- **Folder or ordinary database:** **Ask for another approval**, then **Record** it under a typed name. It is a note, not a signature.
- **Governed project:** **Approve**. The server checks your account and right.

[Who may approve and release](../approvals.md) tells the rest.

## Release a baseline

1. Press **Release**, then **Baselines**.
2. Press **Release baseline 1.1**. The program proposes this label because the last one was 1.0.
3. Read what is frozen, and how many warnings are open.
4. Press **Confirm release**.

You should see "Released 1.1 from r3, and saved."

![The last look before the release of 1.1](pictures/release-confirm.png)

A label is used only once. For an important release, press **Prepare a baseline release**, which leads through the changes, checks and review.

In a governed project, keep the files of that release outside the database. Their list holds the last number of the audit history, so a later change of the records shows against it. [Who may approve and release](../approvals.md#what-is-recorded-and-where-that-ends) tells more.

## Give it to others

1. On the page **Baselines**, press **Import and export**.
2. Choose what the others need, for example a workbook, a DBC file or a pin list.
3. A workbook and CSV files do not hold all of a project. Read the list of what would be missing, and press **Export workbook** or **Export CSV files** in it, or **Cancel**.

See [Spreadsheets](../spreadsheet.md), [DBC files](../dbc.md) and, for a project in Git, [Git](../git.md).

## If it does not work

- **Nothing is committed.** Read the line at the button: the change message or the author is empty. If the button is grey, no item is ticked.
- **The button for the release is grey.** Changes wait for a commit, an error is open, or an approval that the project needs is missing. The table on the page says which, with a link to it.
- **"Someone else changed the same values."** Another person saved while you worked. For each value, choose **Mine** or **Stored**. All other changes, yours and theirs, are kept.

Next page: [Upgrade an LRU](upgrade.md)
