# Who may approve and release, and what is recorded

This page is for whoever decides whether to rely on approvals and releases in ICD Workbench. What the workbench does depends on where the project is kept:

- **A folder** of files.
- **A PostgreSQL database**, as it is set up first.
- **A governed project** in a PostgreSQL database, where the server holds the rules.

| | Folder | PostgreSQL | Governed project |
|---|---|---|---|
| Who can change a commit, approval or release afterwards | Whoever can write the files | Every account that may edit, with SQL too | No user. The administrator of the database can |
| A name on a commit, approval or release | Typed, not checked | Typed, not checked | The account that signed in, checked by the server |
| An approval | A note | A note | An act of an account that has the right to give it |
| A missing approval stops a release | Only if the project or its release policy says so | Only if the project or its release policy says so | Always |
| Approving your own work | Not looked at | Not looked at | Refused, unless the rules allow it |
| Who holds these rules | The workbench | The workbench | The server, for rights, approvals and release |

## Names: typed, or checked by the server

**A typed name** is what somebody entered: the setting `icdWorkbench.userName`, Git's `user.name`, or the field **Approved by**, **Released by** or **Accepted by**. Anyone can type any name. Every name in a folder and in an ordinary database project is one. An ordinary database checks the account when it connects, and records which account saved last, but not who is named on a record.

**A checked name** is the account that signed in to the server. Only a governed project has them: on commits, approvals, releases, accepted warnings and changes of rights and rules. The screens show "(account checked by the server)" beside them. All other names in a governed project stay typed, for instance who last changed a record and who released a revision of a description. Those are marked "(recorded name, not checked by the server)".

The server knows accounts, not people. A shared password, an unlocked computer or two accounts of one person are not noticed. A session that the server lets in without proof (`trust`) has no rights in a governed project.

## Rights in a governed project

A project manager gives them, each with a reason. An account can have several.

| Right | What it allows |
|---|---|
| Read | See the project, its records and its events. Every other right includes it |
| Edit | Change the working copy, commit, accept warnings |
| Approve | Give one named approval, such as Safety, and take it back |
| Release | Release a committed design that has all approvals |
| Project manager | Give and take rights, set which approvals are needed, take back any approval |
| Check | Record the [second check](checker.md) of a release, and nothing else. Only for an account that the administrator of the database named as a checker |

The server checks the rights. A project manager also chooses the [release policy](#a-release-policy-and-a-second-check). A project manager can give rights to their own account and can weaken the rules. Each such step is recorded. One account may set the rules, approve and release.

## Approve

**Folder and ordinary database.** On **Baselines**, an approval is recorded for one committed revision, with a typed name. It counts while the design is exactly that content, and again if the design returns to it. Accepting a warning does not end it. **Withdraw** removes the record. In a folder only Git still has it.

**Governed project.** **Approve** takes effect at once, without **Save**. It is for one commit. Changes that are not committed are no part of it. A new commit, a change to the accepted warnings or a change to the rules cancels it for good. Taking the right away from its giver stops it counting, and giving the right back before any of those three brings it back. **Take back** is for whoever gave it, or for a project manager. It needs a reason, and both the approval and its end stay in the events.

**Your own work.** In a governed project nobody approves what they wrote, unless the project manager allows it for the project. The authors are whoever made a commit and every account whose edits may be in it, for all commits since the last release. So a release needs at least two people. Endpoints, signal bindings and labels are in no commit and make nobody an author.

## Release

The workbench does not release while there are errors or uncommitted changes, when the design is empty, when nothing changed since the last release, or with a label that was used before. In a folder or an ordinary database it also enforces **block** for a missing approval, if the project has that rule. Somebody who writes the files or uses SQL is not held by any of this.

In a governed project the server also demands the right to release, every approval, a database that is set up safely, the committed design and rules that were looked at, a label that was never used, and accepted warnings that it holds itself. It takes the content of the release from the database, not from the caller. A release is not changed or withdrawn. A later one takes its place.

**The server does not run the checks.** Whether there are errors is judged by the workbench of whoever releases, unless the release policy asks for a second check.

## A release policy, and a second check

A project can have one **release policy**: it says what blocks a release, beyond errors and uncommitted changes. You choose it under **Release policy** on **Baselines**. A project without one releases as described above.

In a governed project only the project manager chooses it, with a reason. It takes effect at once, cancels all approvals, and is recorded. The screen names what becomes less strict. A policy of a governed project always blocks while an approval is missing.

The policy can ask for a **second check**: a small program, [`icd-checker`](checker.md), checks the committed design again with an account of its own, which can do nothing else. The server then releases nothing until that check has passed, and takes the counts of the release from its report. The panel **Second check** on **Baselines** says how it stands, who acts next, and shows the report, with the checker that made it and when. Where the workbench finds something else than the report, it shows both, and the report counts.

Each release says which it was: **Checked again by the account** of the checker, or **Checks as reported by the releasing account. Not checked again**.

The second check does not show that the formulas are right, as the checker has the same code as the workbench. [What you still have to trust](checker.md#what-you-still-have-to-trust).

### If the policy blocks an estimate

**Controlled** blocks a signal that is within its end-to-end limit by estimate only, also when it is accepted. The line says what ends the estimate, and its link goes there. `release check` and the report of the second check say the same.

- **CAN and CAN FD:** give every frame on the bus a frame ID, and a payload size.
- **Analog:** give each figure as a datasheet limit. A measured one is not enough.
- **ARINC 429, Ethernet and RS-422:** the order of the frames cannot be recorded, so there is nothing to enter, unless the frame is alone on its bus. Use another connection, or choose **Own rules** in the release policy and let estimates be listed.

## Where the results of the checks come from

A release keeps the numbers of errors and warnings, and the accepted warnings with their reasons. They come from the workbench that made the release. In a governed project the accepted warnings are copied from the records of the server. The numbers are **what the releasing account says**, and the server cannot check them. With a [second check](#a-release-policy-and-a-second-check) they come from the report of the checker instead. To check them afterwards, copy the project to a folder and run [`validate --baseline`](cli.md#check) on the release.

## What is recorded, and where that ends

A governed project keeps an event for each commit, approval, take-back, release, accepted warning and its withdrawal, change of rules and rights, and for what the administrator does with the protection. A refused attempt is listed apart. Somebody with SQL can undo a refusal before it is stored.

Not recorded: reading, and each single edit of the working copy. Revisions of descriptions and messages are part of the working copy, also released ones. Commits and releases hold their own copy of them.

A governed project is **protected against changes by users**. The administrator of the database is trusted and can change everything. The page **Protection** shows a change after which the sums of the records were not all worked out again. Any other change shows only against a number that was kept outside the database. Two files hold one:

- **The files of a release.** The list `release-manifest.csv` names the last event and its sum, read from the server when the files were made. If that could not be read, the list says so and why. The files of a release from a folder or an ordinary database have no such number.
- **An [export of the audit history](database.md#export-the-audit-history)**, which holds every event too.

Keep them where the administrator cannot change them. [`govern verify`](cli.md#hold-the-history-against-a-release) then says whether the history in the database still leads to that event.

In a folder, Git and its host can say who approved and can refuse a change to old records: [A project in Git](git.md).

## Set it up

- Governed project: [Make a project governed](database.md#make-a-project-governed), by the administrator of the database, with PostgreSQL 16 or newer.
- Folder: [A project in Git](git.md).
- Backup and restore: [Running it](operations.md#back-up).

## State of the parts

**Nobody outside the project has reviewed any of it.** Do not rely on governed projects in production until [that review](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/governed-review.md) is done. ICD Workbench is evaluation software and not a qualified tool.

| Part | Works since | Tested by | Not looked at or not tried |
|---|---|---|---|
| Approval notes | 0.0.17 | `approvals.test.tsx` | |
| Blocking a release while an approval is missing | 0.0.18 | `prepareRelease.test.ts` | |
| Check that Git only added records | 0.0.24 | `cliRecords.test.ts` | The settings of a Git host, with a team |
| Read only for who may not edit | 0.0.30 | `readOnlyAccess.test.ts` | Folders closed by a Windows access list |
| Governed project: rights, approvals, release, screens | 0.0.30 | `governed/governed.test.ts`, `governed/connector.test.ts`, `governedPage.test.tsx` | Managed database services, sign-in by certificate or Kerberos |
| Stricter look at accounts and at edits nobody is noted for | Not released yet | `governed/roles.test.ts` | |
| Export of the audit history, and its check in the command line tool | Not released yet | `governed/history.test.ts`, `governedScreens.test.tsx` | No screen for the check |
| The last audit number in the files of a release, and its check | Not released yet | `governed/releaseMark.test.ts`, `governedScreens.test.tsx` | |
| Backup and restore of governed projects | Not released yet | `governed/restore.test.ts` | Managed services, an administrator who is not a superuser |
| Release policy of a governed project | Not released yet | `governed/policyConnector.test.ts`, `governedPolicyScreens.test.tsx` | |
| Second check before a release | Not released yet | `governed/evidence.test.ts`, `governed/checker.test.ts`, `governedPolicyScreens.test.tsx` | The timers of Linux and Windows with a real installation |

The database tests run on PostgreSQL 16, 17 and 18.

## Planned, not built

- **Sign-in by certificate or Kerberos.** The connection to the database uses a password.
