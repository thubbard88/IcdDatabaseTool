# Governed projects: who may approve and release, and records that stay

The security design for issues #181 (reviewers whose identity is checked, separate rights to edit and to approve) and #182 (releases and audit history protected against changes). **Nobody sees any of it yet.** Steps 3 and 4 are built: the rules on the server are the script in [postgresProtection.ts](../../src/storage/postgresProtection.ts), the connector uses its functions, and [test/governed](../../test/governed/governed.test.ts) tries both on a real server. Nothing in the workbench runs the script or makes a project governed. That is step 5.

**In short.** A project in a PostgreSQL database can be made *governed*. Everyone then has rights in that project by the account they sign in with, and the server checks them. Editors go on writing the working copy as now. Commits, approvals, releases, accepted warnings, rules and rights can only be changed through functions on the server, which check who is calling, write down what happened, and never change what was written before. A project in a folder cannot have this: there, protected branches in Git do part of it.

- Section 8 holds the decisions of the owner, of 2026-12-24.
- Section 6 maps every acceptance line of both issues to a test.
- Section 7 has the steps.

## 1. What is protected, and against whom

### What is true today

- A name on a commit, approval or release is text from a setting. Anyone can enter any name.
- An editor of a database project has the right to write every table, as a save writes them all. With SQL, an editor can write an approval, alter a release or remove the whole project.
- "Block a release while an approval is missing" is checked by the workbench. It helps people who follow the process. It does not stop anybody.
- A checksum shows that a release no longer is what its checksum says. Whoever can change the release can change the checksum too.

### Who is trusted with what

| Who | Trusted with | Not trusted with |
|---|---|---|
| Reader | The content of the project. Reading is not recorded | Any change |
| Editor | The working copy: may change or spoil all of it. Commits under their own account | Approving, releasing, changing what is recorded |
| Reviewer | Giving the approvals they were named for, such as "Safety", and taking them back | Editing, unless they are an editor as well. Approving their own work, unless the rules allow it |
| Release manager | Choosing when to release and under which label, and saying truly what the checks found | Releasing without the approvals, or other content than was approved |
| Project manager | Giving rights, and setting which approvals are needed. **Can weaken the rules, and give themselves rights.** Each step is recorded | Changing what is recorded |
| Database administrator | Everything | |

### What it does not protect against

- **A database administrator**, or anyone with the disk of the server, its backups or the operating system account it runs under. They can switch off the rules, write what they like and work out all sums afresh. That can be *noticed*, but only by comparing with a sum that was kept somewhere they cannot reach (section 2.6). Nothing in this design is tamper-proof.
- **Someone using another person's account**: a shared password, an unlocked computer. The server knows accounts, not people.
- **Two accounts of one person**, or two people who agree to approve anything.
- **Names and times inside the design and in marks.** "Last changed by" in the working copy, and who released a revision of a shared definition, are recorded names, as an editor can write any. Who committed them is proven.
- **An editor who holds others up.** Whoever may write can lock the tables, change or remove every project in the database that is not governed, and fill the working copy with nonsense. Records are not affected.
- **A wrong list of changes in a commit.** The server stores the design and checks its sum, and does not work out whether the changes named in the commit are those.
- **A wrong statement about the checks.** The checks run in the workbench, not on the server. The server records the numbers of errors and warnings as the statement of the release manager's account. Anyone can run the checks on the release again.
- **A changed workbench** on a reviewer's own computer, which shows one design and approves another. The approval names the checksum, so it can be found out afterwards.
- **A folder of JSON files.** Whoever can write to it can change everything in it (section 3).

## 2. PostgreSQL

### 2.1 Which way

| | A. As now, with checks around it | B. Working copy by rows, records by functions | C. Everything by functions |
|---|---|---|---|
| What it is | A save writes all tables. Triggers look at each row and guess whether it is an approval, a release or an edit | Editors write the tables of the working copy. Records are closed to everyone. Functions add to them | Nobody may write a table. A save hands its changes to a function |
| Approving and releasing | The trigger sees rows, not an intention. "Row removed from `approval_records`" may be a revocation, a merge or an attack | One function each, with one list of conditions | The same |
| Direct SQL by an editor | Safe only if every case was thought of | Closed unless opened | Closed unless opened |
| What is recorded of edits | Nothing new | Who committed, and who wrote to the working copy since the commit before | Each save |
| Change to the workbench | Small | Medium: a save leaves the records out, and five actions go to functions | Large: also needs a save that sends only changes (C in [storage-backends.md](storage-backends.md)) |

**Recommended: B.** Row security alone (a rule per row that says who sees and writes it) is part of it, not an alternative: it separates the projects and closes the records, but it cannot check "this approval is for the design as it is now". B can grow into C.

A server program between the workbench and the database would give the same and the sign-on of the organisation, but somebody would have to run one more service.

### 2.2 What the present form of storage makes impossible

Checked against format 4 (`origin/work/format-4`).

| Now | Why it does not work here | What has to change |
|---|---|---|
| A save compares the whole project with the tables and writes what differs, `history`, `baselines` and `approval_records` included | An editor needs the right to write them to save anything | A save leaves these parts out in a governed project. New commits, approvals and releases go to functions |
| A release sets `state` of the earlier ones to "Superseded" | A released record would have to be changed | The newest release is the released one. `state` in an older row is not read. Nothing is written to it |
| Revoking an approval removes its record | Nothing would be left of it | A revocation is a record of its own |
| `project_parts` holds the committed design, the needed approvals and the blocking rule beside harmless values such as the draft of a commit message | A right to a table is a right to all its rows | Row security by the name of the part |
| A row in `project_parts` says in which form a collection is held | Whoever may write the row `baselines` can have the workbench read releases of their own making, without touching the table `baselines` | The same: these names are closed as well |
| `delete from projects` removes everything with it | The rights on the other tables are not asked | A governed project cannot be removed, except by an administrator who takes it out first |
| Targets, signal bindings and configurations have a table of their own since format 4 of the tables | They are in no commit, checksum, approval or release ([signal-bindings.md](signal-bindings.md)) | They belong to the working copy: writing them needs the right to edit, ends no approval, and makes nobody an author of the design |
| The views read as their owner | **Row security does not hold for them: an editor of project A sees messages of project B.** Shown in the prototype | Views get `security_invoker`. `create or replace view` in a later form of the tables may take it off again, so protection runs again after each change of the tables, and the server looks (2.7) |
| The tables belong to whoever pressed "create" | An owner is not held by row security and can switch it off | They belong to an account nobody can sign in with |
| `saved_by` is written by the workbench | It can hold any name | The server fills it in |
| A reader is recognised when a save fails | With row security the project then looks as if it were gone (tried) | The workbench asks for its rights when it opens a project |

What can stay: rows, the format of each record, loading, looking for changes, the views for queries, and the refused save when two people save at once. In the prototype the workbench's present connector loads a governed project, and saves a change to the working copy.

### 2.3 Accounts and rights

Two layers:

1. **The database account** can sign in, and is in one of two groups. `icd_readers` may read the tables and call the functions, which is enough to approve, release and manage. `icd_members` may also write, and is for editors only: it can change and remove projects that are not governed. The guide will say so.
2. **A right in a project**, one row each: `read`, `edit`, `review` for one named approval, `release`, `manage`. Any of them includes reading. One account can have several.

- The account is `session_user`, which is who signed in. No setting and no `set role` changes it.
- **The server must have asked for proof.** PostgreSQL 16 and later say how a session signed in (`system_user`), and say nothing when the server lets a name in unchecked ("trust"). Such a session has no rights in a governed project, not even to read. Tried by hand.
- A right names the account and its internal number. When an account is removed and a new person gets the same name, the right does not count.
- Administrators, accounts that can create accounts, copy the whole server or reach its files or programs, and whoever may act for the owner of the database, cannot be given rights in a project. They use a second account for that work.
- Everyone needs an account of their own. A connection pool that signs in for everybody makes all people one person, so it cannot be used with this.
- Passwords stay in the secret storage of the editor. A server can check them against the directory of an organisation (LDAP) without a change here. Certificates per person and Kerberos need work in the connector and are not part of this.

| | read | edit | review | release | manage |
|---|---|---|---|---|---|
| See the project, records, audit | yes | yes | yes | yes | yes |
| Write the working copy | | yes | | | |
| `commit`, `decide` (accept a warning) | | yes | | | |
| `approve` | | | their approvals | | |
| `revoke_approval` | | | their own | | any |
| `release` | | | | yes | |
| `set_policy`, `set_right` | | | | | yes |
| `verify`, export of the audit records | yes | yes | yes | yes | yes |

### 2.4 The actions

Each is a function that runs with the rights of the account nobody can sign in with. Each locks the project, checks, adds a record, and gives an answer. The lock also turns away an action that began before another one ended, so a revocation cannot be overtaken by a release (tried with two sessions).

**An approval counts only while all of these are as they were:**

- the commit, by its number, and the checksum of the design. Going back to earlier content is a new commit and needs a new approval
- the rules: which approvals are needed, and whether self-approval is allowed
- the accepted warnings
- the right of the reviewer. Taking it away takes the approval out of the count

and while it is not revoked.

- The checksum is the one the workbench shows and prints. The server works it out itself from what is stored, and compares it with what the reviewer saw. For a design of 2.5 MB that takes 0.3 s.
- **Self-approval.** The authors of a commit are who made it, and every account whose edits may be in it. An account that wrote to the working copy stays an author of each commit until one holds all that is in the working copy, so that nobody approves an edit of theirs that an earlier commit left out. That can also name somebody whose edit is not in the commit. Nobody who is an author of a commit since the last release can approve, unless the rules of the project allow it. Authors are kept by name and by number, so neither a new name nor an account made anew helps.
- **An edit under way holds up a commit**, and one that began before the last commit, rule or right fails and starts over.
- **Whoever accepts a warning may approve.** The events show both, with the same account. The owner is asked whether that should be refused.
- **Names and times come from the server** in a commit, an accepted warning and a release, whatever the caller says. The accepted warnings in a release are copied from the records.
- **A release takes its content from the database**, not from the caller. It needs every approval, a label that was never used (capitals, spaces and other forms of the same letters make no difference, and characters that cannot be seen are refused; letters of two alphabets that look alike are not found out), and a design that still has its checksum.
- A next release adds a row. The one before stays as it is, to the letter.
- The rules must name at least one approval, and a project always has a project manager.
- **What the server takes, the workbench opens.** The checks of the program on what it reads (`src/storage/validate.ts`) are part of the script as data, and the server holds commits, accepted warnings, releases and each row of the working copy to them. A version of the workbench that stores something new in a known field so needs a new form of the protection.
- **One save, all or nothing.** The connector writes the edits and calls the functions in one transaction. When the server refuses one of them, nothing of that save is stored: the edits stay unsaved in the workbench, with the reason. The refusal is recorded when it was the first act of the save. When an earlier act of the same save went through, the refusal is undone with it.
- Approving and releasing take effect at once, not with the next **Save**. A release cannot be withdrawn any more, only followed by another. The screens have to say so.

### 2.5 The records

One table of events for each project. Rows are added, never changed. An event holds: its number without gaps, the time of the server in UTC, the account and its number, how it signed in, the action, the IDs concerned, checksums before and after, the reason where one is asked for, and a sum over all of that and the sum of the event before.

- Recorded: commit, approval, revocation, release, accepted warning and its withdrawal, rules, rights, moving over, and **refused attempts**.
- Not recorded: reading, and each edit of the working copy. For those there are the commit and its changes.
- An account without any right in a project leaves nothing in its events, and cannot hold it up.
- **A refused attempt can stay out.** The refusal is part of a transaction, and a person with SQL can undo the transaction (tried). A direct write to a table that is refused leaves nothing in the events either. The second goes to the log of the server, which names the account when `log_line_prefix` holds `%u` (tried). And an update or a removal of rows that row security closes is no error in PostgreSQL: it changes nothing, says "0 rows", and is written down nowhere. The guide will say so.
- Accounts in the events are personal data. They stay when a person leaves. How long a project's records are kept is up to the organisation: the workbench never removes any.

### 2.6 Noticing a change by an administrator

`verify` works out all sums again and compares them with the events, the releases, the history and the committed design. It finds a changed, added or missing record, accepted warnings included, and rules or a list of releases that are not the recorded ones. **It does not find a change by someone who worked out all sums again** (tried). For that, the number and the sum of one event have to be kept elsewhere. Given those, `verify` finds it.

So the last number and sum go into the manifest of each exported release and into each export of the audit records. A copy in a Git repository, or with the customer, is outside the reach of the database administrator. The export can be checked without the database.

### 2.7 When something is wrong, nothing goes

| Case | What happens |
|---|---|
| No right, or the project does not exist | The same answer for both. One gap: names of projects are unique, so creating one with a taken name tells that it exists |
| A right is taken away while someone works | It holds for the next statement. An edit in a save already under way can still reach the working copy, but no record |
| Wrong password, no connection | As now: no retry by itself, edits stay on screen. Buttons to approve and release are off |
| The workbench cannot tell its rights | It opens read-only |
| A table without row security, a view that shows all projects, a person above the rules with a right in the project, a rule switched off | Approvals and releases are refused, and the reason names it |
| PostgreSQL older than 16 | A project cannot be made governed. Others work as now |
| An older version of the workbench | Is shut out of this project by its number: 1000 is added to the format of a governed project, which an older version takes for a newer form. The tables keep their version, so it goes on with the other projects in the database. With direct SQL it could do no more than anyone |
| Rules in a newer form than this version knows | The project is left alone, and the message says to update |
| A trigger, rule, right or function of the protection was changed or added | Approvals and releases are refused, and the reason names it, until an administrator has looked and runs `protect()` again. The same after an update of the server to a new main version, which may write its rules differently |
| The tables are not as ICD Workbench makes them when the script is run: a condition, default, index, key, inheriting table, publication, view, function or type of somebody else | The script stops and names the first one. It makes the tables beside them for a moment and compares. An index that an administrator added has to go too |

### 2.8 Screens

- What a person may not do is off, with the reason beside it: "You can read this project. Editing needs the right to edit."
- An approval shows the account and "checked by the server". One from before shows "recorded name, not verified".
- The state of protection, the rights and the events have a page. It says "protected against changes by users, not by the database administrator".

## 3. Folders and Git

A folder has no server that can refuse anything. Names in it stay recorded names, and the workbench will not call them verified. A hosted Git repository can take over part of it. For GitHub, others have the like:

| Set up | What it gives |
|---|---|
| Only merge by pull request into `main`, with approvals from the owners of the files (`CODEOWNERS`), for instance the safety group for the whole data folder | The host knows who approved, by their account. Separate groups can be asked |
| Dismiss approvals when something new is pushed | An approval is for what was looked at |
| Approval of the newest push by somebody else than who pushed | No approval of one's own last push. Only of the last one |
| Signed commits | Who made each commit, by their key. Not that anyone reviewed it |
| No force pushes, no removal of the branch. The same for release tags | History stays |
| No exceptions for administrators of the repository | They can still change the setting. The host logs that, on some plans |
| A required check on the build server that commits and releases are only added | Nobody alters `history/` or `baselines/` by a merge that looks harmless |
| A signed tag for each release, with its checksum in the text | Ties the release of the workbench to the Git commit |

The team sets up the repository, the groups, the keys and who may tag. The check does not exist yet: step 1.

**What remains open.** The reviewer approves a difference between files and not a checksum in the workbench. Approvals on the Baselines screen are still notes. A copy of the folder outside the host has no protection. The administrators of the host, and the host, are trusted like a database administrator. None of these settings was tried for this design.

## 4. Projects that exist

**They stay as they are.** A project is governed only when an administrator makes it so. Folders, and other projects in the same database, work as now, and say "not governed".

**Moving over** is one transaction, by an administrator:

1. Back up. Ask everyone to save.
2. Run the script that adds the protection to the database. It changes no record. Accounts that owned the tables lose them and become members of `icd_members`.
3. Name the project, its first project manager, the approvals and the rule on self-approval. The project manager then gives the rights.

- Every earlier commit, approval and release stays to the letter, and is sealed: a later change shows in `verify`. Sealing says "it was like this on that day", not that it was right.
- **Earlier approvals never count**, and are marked as not verified. No name is matched to an account. For the first release every approval is given again.
- Who made the design up to then is not known, so the server cannot see self-approval in the first review. The guide will say so.

**Out again.** A governed project is not made ordinary again. **Copy Project** makes an ordinary copy, in which every approval is a recorded name. The audit records go beside it as an export, and not into the copy as if they were checked there.

**Backup.** By the administrator, for the whole database, with the accounts (`pg_dumpall --roles-only`). An ordinary account cannot make a whole backup any more: `pg_dump` stops at rows it may not see. The present guide shows it with the account of a user and has to change.

**Restore.**

- On the same server: `verify` with the last exported sum tells whether events are missing since the backup. The administrator records the restore as an event.
- On another server the accounts have new numbers, so no right counts and nobody can open the project until the administrator has confirmed each account. That is meant so.

**Export.** JSON, one event on each line, with its sum, and CSV for reading. By any reader, also from the command line tool, which can check such a file by itself.

**New forms of the tables** are put in by an administrator. The protection runs again in the same transaction, and the change is an event.

## 5. What was tried

`test/governed`, on PostgreSQL 16.16, 17.7 and 18.7 over the real driver, each person with an account and password of their own. CI has the same three. Without a real server it is skipped.

| File | |
|---|---|
| `governed.test.ts` | Each account, with the functions and with SQL of its own |
| `connector.test.ts` | The same people through the connector and the session, from an edit to a release |
| `attacks.test.ts`, `shapes.test.ts` | What a review found, and what the server takes |
| `managed.test.ts` | Set up by an administrator who is not a superuser, but may create accounts and owns the database |

Shown, with the functions and with SQL of the person's own:

- An editor cannot approve, release, set rules or give rights. Neither they nor a reviewer, release manager or reader can change, remove or add a commit, approval, release or event, or remove the project. That holds even with the grants from today's guide, and with PostgreSQL's own role for writing all tables.
- An approval stops counting in each of the cases in 2.4, also when the design goes back to what was approved.
- One project is not visible from another, in every table and view.
- A save with edits and a refused act stores nothing, keeps the edits, and says what was refused.
- An LRU and a bus get new names, are saved and committed. (`oldNames` holds the names from before LRUs had IDs. A rename does not touch it.)
- An ordinary project beside a governed one is stored to the byte as in a database without the protection.
- The other statements marked "tried" above.

`attacks.test.ts` holds what a review of step 4 found, and its relatives, each once possible and now refused: approving an edit that a commit left out, things a former owner left on the tables, changes from a transaction that began before the project was governed, records nobody could open, names of other people, labels that look alike, a last project manager who cannot sign in. `shapes.test.ts` changes single values in a project some thousands of times, and the server and the workbench have to give the same answer.

Faults were put into the script and the connector, one at a time. Of 55 before the review, tests caught 52. Of 46 in what the review changed, tests caught all, five of them only after a test was added or made sharper. What was left of the first round:

| Fault | |
|---|---|
| The rule against removing a project | A second barrier held |
| The number of the account in one of its two places | The other place held. With both gone a test fails |
| The fixed search path of the functions | Now shown: a test takes it away and lets an account put catalogs of its own in front |

All tables and catalogs are named in full in the functions. Functions, operators and types of the server are not, and rest on the fixed path alone. Two functions that are called for each value have no path of their own, and are called only by functions that have one.

Time for 720 signals, server on the same computer and busy with other tests: a save of one change 0.1 s and a save with a commit 1.1 s, against 0.05 s and 0.2 s in an ordinary project. Approve 0.07 s, release 0.3 s, verify 0.2 s.

**Not tried:** `pg_dump` and restore of a governed project (step 6). A managed service: only an administrator with fewer rights on a server of our own. The embedded engine of the other tests, which has no sign-in. Nobody outside has reviewed the rules. That should happen before the word "protected" appears in the product.

## 6. Acceptance lines

The number is the step. Lines of steps 3 and 4 name their tests in `test/governed`. "C" is `connector.test.ts`, and the others are in `governed.test.ts`.

### #181

| Line | Test |
|---|---|
| Unauthorized approval fails with direct access | *cannot approve, release, change the rules or give rights*; *changes the working copy with SQL, and nothing that is recorded* (4) |
| Self-approval fails when not allowed | *is not for one’s own work, also when another person committed it*, *counts whoever moves a record in from another project as an author* (4) |
| Bypass of a release fails | *is only for what was seen*, *refuses approvals and releases while a protection is off*, *lets a revocation win over a release that began before it*, C *keeps the edits and says what was refused* (4) |
| Editing the candidate or the rules invalidates approvals | *does not count after a new commit, other rules, another decision, a revocation or the loss of the right* (4) |
| Revocation and rejected actions are traceable | *cannot approve, release, change the rules or give rights* reads the refusals back, and C *takes an approval back, and keeps that it was given*, with the limit in 2.5. The server log is a setting: guide, tried by hand (4) |
| Read-only users see a fitting screen | Screen tests with each set of rights (2) |
| Role changes and failed sign-in fail closed | *gives no right to a new login with the name of an old one*, *counts for nothing in a session that gave no proof of who it is* (4). Screen and session tests for a refused password and unknown rights (2) |
| Old projects keep a mode without this, and no identity is invented | *leaves a project without rules as it was*, *from before does not count*, C *beside it, an ordinary project is stored to the byte* (3, 4). Move the sample of each old format, and compare every earlier record (5) |
| Together with the work on protected releases | This page |

### #182

| Line | Test |
|---|---|
| Direct writes cannot alter releases or audit records, also by other ways | As above, and *is still held when given the rights to all tables*, *cannot become someone else* (4). The present connector, the last released extension, and SQL (5) |
| Access across projects fails | *shows one project to nobody who has rights in another only*, over every table and view there is, so that a new one is included (4) |
| A next release keeps the exact earlier one | *keeps a release to the letter*, C *goes from an edit to a release* (3, 4) |
| Restore and replay show traceability | Back up, restore on the same and on another server, `verify`, confirm accounts. Rights and rules worked out from the events are those that hold (6) |
| Changes are detected | *shows a change to a release, an event or the history* (4) |
| Audit records can be queried by themselves | *does not show it once all sums were worked out again* reads them with SQL and checks the export without the database (4). The same from the command line tool (6) |
| No claim of tamper-proofness | The same test shows the limit. *never calls anything tamper-proof* in `test/acts.test.ts` (4) |

## 7. Steps

Each can be merged by itself. Until step 5 nobody sees a governed project.

| | What | Needs |
|---|---|---|
| 1 | **Folders and Git.** The guide of section 3, and a command that checks that commits and releases were only added since another state. Names on screen are called recorded names | Nothing |
| 2 | **Read-only.** The connector says what the account may do. The screens go by it. Useful at once with the readers of today | Format 4 on `main` |
| 3 | **Built, and used from step 4 on** (`src/storage/acts.ts`). **Records apart from the working copy.** The connector tells a new commit, approval, release or decision from an edit. The state of a release is worked out. Ordinary projects are stored as now | 2 |
| 4 | **Built, and used from step 5 on** (`src/storage/postgresProtection.ts`, `src/storage/postgresGoverned.ts`). **The protection in the database**, from the prototype, as a script an administrator can read before running it. Its own version number. Tests on PostgreSQL 16, 17 and 18. The connector uses the functions | 3, decisions 1 to 4 |
| 5 | **Moving a project over**, rights, rules and events on screen, earlier approvals marked. A reason asked for when an approval or a decision is taken back: until then the record says that none was asked for | 4 |
| 6 | **Audit export and check** in the workbench and the command line tool. The last sum in the release manifest. Backup and restore with their tests. Guide | 5 |
| 7 | **A review by someone else**, with the rights of an editor and the aim to approve. Then the texts of the product | 6, decision 5 |

Beside this: a released revision of a shared message definition can be changed in the working copy with SQL. Commits and releases hold their own copy of it, and the workbench reports the changed checksum. Closing it on the server fits after step 4.

## 8. Decisions of the owner

**Decided on 2026-12-24, all five as recommended.** What was asked and what follows is kept below.

**1. May people approve their own work?** Decided: No, unless the project manager allows it for a project. *What follows:* a project needs at least two people to release. A very small team has to switch the rule, and the records show that it did.

**2. May the person who sets the rules also approve or release?** Decided: Yes, and it is always shown. *What follows:* small teams can work. A project manager could lower the rules and then release, and everybody would see it in the records. Forbidding it needs one more person in each project.

**3. Is it acceptable that this needs PostgreSQL 16 or newer (from 2023)?** Decided: Yes. *What follows:* only from that version can the database tell us that a person really proved who they are. Teams with an older server can go on as today, without governed projects, until their IT department updates it.

**4. How strict is an approval?** Decided: Any new commit, any change to the accepted warnings and any change to the rules cancels all approvals, also when it seems not to matter. *What follows:* reviewers sometimes sign again for a small correction. In return, a release never holds something that a reviewer has not seen.

**5. Is protection against users enough for now, with the database administrator trusted?** Decided: Yes, with a control number printed in each exported release that shows later changes to anyone who kept it. The texts say "protected against changes by users", never "tamper-proof". *What follows:* a customer who does not trust their own administrator needs an outside service that keeps the control numbers. That can be added later without changing the records.

Folders with Git stay without checked identities in all of these: a governed project needs the database.
