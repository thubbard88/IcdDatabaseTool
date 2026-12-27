# Upgrade an LRU

At the end one LRU uses a new revision of its description, and you saw first what this changes.

A description has revisions. A revision that is **Released** is never changed: to change something, you make a new one. A revision that is **Working** can still be edited. Each installed LRU stays on its revision until you upgrade it.

## Before you start

The sample aircraft is open. This page does not need the pages before it.

## Look at the revisions

1. Press **Descriptions**, then ADU-7 Air Data Unit.
2. Press the tab **Revisions**.

You should see 1.0, used by ADU-R, and 1.1, used by ADU-L.

![Revisions 1.0 and 1.1 of the air data unit, and who uses them](pictures/upgrade-revisions.png)

## Move an LRU to a revision that exists

1. In the row 1.1, press **Upgrade LRUs to 1.1**.
2. Tick ADU-R.
3. Read the list. The rate of label 213 goes from 4 Hz to 8 Hz, and FCC-A, FCC-B and PFD-2 read it.
4. Press **Upgrade 1 LRU**.

You should see "ADU-R is now on ADU-7 Air Data Unit 1.1."

![What changes when ADU-R goes from 1.0 to 1.1](pictures/upgrade-one-lru.png)

## Release the revision

1. In the row 1.1, press **Release revision 1.1**.
2. In the form below, press **Confirm release**. This is final, and it saves the project.

This releases the description, not the aircraft. A baseline of the aircraft is made in [Commit and release](commit-and-release.md).

## Make a new revision, step by step

Now the supplier sends label 213 at 16 Hz.

1. Press **Change message step by step**.
2. In **Message**, choose ADU_AIR_DATA_429.
3. At label 213, change the rate from 8 to `16`.
4. Press **Continue**. The page lists the descriptions that use this message.
5. Press **Continue**. No LRU is ticked yet.
6. Tick ADU-R. ADU-L stays on 1.1.
7. Press **Continue to review**.
8. Read what changes: the rate, the bus load, and the LRUs that read it.
9. Press **Apply to working copy**.
10. Press **Save** at the top.

You should see that ADU-R is on 1.2 and ADU-L is on 1.1.

![The review: ADU-R goes from 1.1 to 1.2, and label 213 from 8 Hz to 16 Hz](pictures/upgrade-review.png)

Try a new revision on one LRU first. When it works, move the others with **Upgrade LRUs to 1.2**.

## When the description says the hardware

**Share hardware data**, under **Physical ports**, puts values such as a threshold into the description. A new value then reaches only the LRUs that you upgrade.

## When the supplier sends a new workbook

1. On **Revisions**, press **Compare with a supplier workbook**, then **Choose the workbook**.
2. Choose the port, and whether the sheet lists all that the port sends.
3. Go through **To settle**. For each value that differs, take the supplier’s, or keep the project’s with a reason. For each new row or name, say what it is. One button answers all that are left. A scale that does not reach the required range needs a tick, and Checks shows an error until it is settled.
4. If it says so, press **Release revision** at the bottom first.
5. Press **Make draft revision**, then **Upgrade LRUs to** the draft.

[Spreadsheets](../spreadsheet.md) says how rows are matched and what is kept.

## If it does not work

- **Change message step by step changes 1.1 and makes no 1.2.** Revision 1.1 is not released. A new revision is made only of what is released.
- **A warning says that the LRUs of ADU are not the same.** ADU-L and ADU-R are a redundant pair on two revisions. Upgrade the other one, or accept the warning with a reason.
- **A receiver no longer fits.** The new revision sends something that the receiver does not accept. The review names it. See "When no sender fits" in [Subscribe to signals](subscribe.md).

Back to [Start here](start.md)
