# Governed projects: who may approve and release, and records that stay

The security design for issues #181 (reviewers whose identity is checked, separate rights to edit and to approve) and #182 (releases and audit history protected against changes). **It is built, with its screens, since version 0.0.30.** What a user can do with it, what is planned, and what nobody has reviewed, is in [Who may approve and release](../approvals.md). The steps for an administrator are in [Make a project governed](../database.md#make-a-project-governed). This page says why it is built this way.

**In short.** A project in a PostgreSQL database can be made *governed*. Everyone then has rights in that project by the account they sign in with, and the server checks them. Editors go on writing the working copy as now. Commits, approvals, releases, accepted warnings, rules and rights can only be changed through functions on the server, which check who is calling, write down what happened, and never change what was written before. A project in a folder cannot have this: there, protected branches in Git do part of it.

- [governed-security.md](governed-security.md) has every object in the database, each rule with its module and its test, and what an upgrade refuses. The rules are the script that [postgresProtection.ts](../../src/storage/postgresProtection.ts) puts together from `src/storage/protection/`.
- Section 8 holds the decisions of the owner, of 2026-12-24.
- Section 6 maps every acceptance line of both issues to a test.
- Section 7 has the steps, and which are done.

## 1. What is protected, and against whom

### In a project that is not governed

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
- **An editor who holds others up.** Whoever may write can lock the tables, change or remove every project in the database that is not governed, and fill the working copy with nonsense. Records are not affected: what could keep the workbench from opening the project is refused (2.4).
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

### 2.2 What the storage had to change for this

The first column is how an ordinary project is stored.

| In an ordinary project | Why it does not work here | What has to change |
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

1. **The database account** can sign in, and is in one of two groups. `icd_readers` may read the tables and call the functions, which is enough to approve, release and manage. `icd_members` may also write, and is for editors only: it can change and remove projects that are not governed.
2. **A right in a project**, one row each: `read`, `edit`, `review` for one named approval, `release`, `manage`. Any of them includes reading. One account can have several.

- The account is `session_user`, which is who signed in. No setting and no `set role` changes it.
- **The server must have asked for proof.** PostgreSQL 16 and later say how a session signed in (`system_user`), and say nothing when the server lets a name in unchecked ("trust"). Such a session has no rights in a governed project, not even to read. Tried by hand.
- A right names the account and its internal number. When an account is removed and a new person gets the same name, the right does not count.
- Administrators, accounts that can create accounts, copy the whole server or reach its files or programs, and whoever may act for the owner of the database, cannot be given rights in a project. They use a second account for that work. Form 3 of the protection also looks at every role that an account may take on, by however many steps, at rights to settings, and at rights to the tables of the protection ([the whole list](governed-security.md#who-is-above-the-rules)).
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

Each is a function that runs with the rights of the account nobody can sign in with. Each looks at the right, locks the project, looks at the right again and at everything else, adds a record, and gives an answer. The lock also turns away an action that began before another one ended, so a revocation cannot be overtaken by a release (tried with two sessions).

**Who is refused holds nobody up.** A refusal gives the lock back at once, also in a transaction that stays open. **An act that went through holds the project until its transaction ends**, as an edit of the working copy does. The workbench ends each at once. Somebody with SQL who may edit, approve, release or manage can leave one open, and nobody else can then write to this project. No setting for one project prevents that. The administrator finds the session and ends it:

```sql
select pid, usename, state, xact_start, pg_blocking_pids(pid) as waits_for from pg_stat_activity where datname = current_database() order by xact_start;
select pg_terminate_backend(<pid>);
```

What it had not finished is undone. `idle_in_transaction_session_timeout`, set for `icd_members` and `icd_readers` accounts, limits how long an idle one can last, but a person can change it for their own session.

**An approval counts only while all of these are as they were:**

- the commit, by its number, and the checksum of the design. Going back to earlier content is a new commit and needs a new approval
- the rules: which approvals are needed, and whether self-approval is allowed
- the accepted warnings
- the right of the reviewer. Taking it away takes the approval out of the count

and while it is not revoked.

**A right that is given back brings the approval back**, when nothing else in this list changed meanwhile. Only commits, accepted warnings and rules cancel an approval for good (section 8, decision 4). Whoever wants an approval gone for good takes it back, with a reason. The screen says so beside **Take away**.

- The checksum is the one the workbench shows and prints. The server works it out itself from what is stored, and compares it with what the reviewer saw. For a design of 2.5 MB that takes 0.3 s.
- **Self-approval.** The authors of a commit are who made it, and every account whose edits may be in it. An account that wrote to the working copy stays an author of each commit until one holds all that is in the working copy, so that nobody approves an edit of theirs that an earlier commit left out. That can also name somebody whose edit is not in the commit. Nobody who is an author of a commit since the last release can approve, unless the rules of the project allow it. Authors are kept by name together with the number. After a new name, an account made anew or a move to another server, approvals wait until an administrator has said whose account it is.
- **An edit under way holds up a commit**, and one that began before the last commit, rule or right fails and starts over.
- **Whoever accepts a warning may approve.** That is allowed, and the events show both, with the same account.
- **Names and times come from the server** in a commit, an accepted warning and a release, whatever the caller says. The accepted warnings in a release are copied from the records.
- **A release takes its content from the database**, not from the caller. It needs every approval, a label that was never used and that people can read (capitals, spaces and other forms of the same letters make no difference, and characters that cannot be seen are refused; letters of two alphabets that look alike are not found out), and a design that still has its checksum.
- A next release adds a row. The one before stays as it is, to the letter.
- The rules must name at least one approval, and a project always has a project manager.
- **The server refuses what the workbench could not read.** The checks of the program on what it reads (`src/core/stored/validate.ts`) are part of the script as data, and the server holds commits, accepted warnings, releases and each row of the working copy to them. It also refuses an LRU that would be in the working copy twice. That was tried with thousands of odd records, and it is no proof that no other way is left. A part or a kind of record that this version does not know is taken as it is, within the limits below.
- **Limits of size**, as records stay for good (`LIMITS` in `src/core/stored/acts.ts`): a message 100,000 characters, a reason 10,000, a label, ID or name of an approval 200, 50 approvals, 1,000,000 for one accepted warning or for what the checks found, 200,000,000 for a design, and a commit with its changes six times the design before and after it. The name of an accepted warning can have 10,000. The workbench says so before it sends anything.
- **A limit of depth: 64 levels**, for every record that is kept, for the working copy, and for a project that is to be governed. JSON can be nested without end, also in a field that no version knows, and a program that takes it apart runs out of stack. Measured with Node, whose stack is as large as that of the editor and its page: the first thing to fail does so at about 2,300 levels (comparing the history with the design), the project as a whole at about 5,600. The known fields of a design go 17 deep, the examples 14, and a design does not get deeper by getting larger. `test/acts.test.ts` holds the limit to both. The real editor and its page were not measured.
- **Names that stay for good can be seen.** The ID and label of a commit, the label of a release and the name of an approval hold no character that people cannot see, and a reason holds at least one that they can.
- **The list of changes in a commit is what the caller says.** The server refuses a commit without one, or an empty one when the design changed, and does not work out whether the list is right. The workbench does, for the newest commits, and warns in Checks and when the project is opened. A reviewer compares the design with the last release and does not rely on the list.
- A version of the workbench that stores something new in a known field so needs a new form of the protection. Form 2 is the first: it takes the flight software variable of a discrete (#338) and lists of names of software endpoints (#339). An administrator brings a database to it with the script of `icd-workbench govern update`, which makes five functions anew and changes no record. It also holds the newer fields `strapped`, `portChanges` and the needs of an interface input to their shape, which form 1 takes as they are. What form 1 is made of is fixed (`src/storage/postgresShapes1.ts`), as databases have it. Until then the workbench refuses to save either in a governed project, before anything is written.
- **Form 3 takes nothing new.** It looks at more of what an account can have (2.3), has commits wait for edits that nobody is noted for, says by what an account is above the rules and what the administrator does about it, and has `faults()`, with which the administrator sees what approvals and releases wait for. The same script brings a database to it, from form 1 or 2. Until then a governed project goes on as it is, and the page Protection says in one line that there is an update and who runs it.
- **Form 4 takes a release policy and a second check** (#403, #405), as [release-policy.md](release-policy.md#form-4-of-the-protection) has them. The policy belongs to the rules: only a project manager changes it, with a reason, and that ends all approvals. A project without one goes on as before. The same script brings a database to it, from each earlier form.
- **Form 5 takes software as blocks** (#428), as [software-blocks.md](software-blocks.md) has them. Blocks and types are of the design. Where a block is drawn and where its files are is beside it: it takes the right to edit, ends no approval and makes nobody an author. The server refuses a part whose ID does not begin with that of what it is in, as the workbench does, and a commit whose lists are not in the order in which the workbench keeps them. The same script brings a database to it, from each earlier form. A project without blocks goes on as before.
- **A list of names** is written by whoever may edit, as a signal binding is: it is in no commit, ends no approval and makes nobody an author. The server takes no unknown field in it, and at most 20,000,000 characters. The number of the integration data goes up to 3 with the first list. It goes down again only when no list is left, to 2, or to 1 where no signal binding says where it belongs. The row that holds it cannot be removed.
- **What the server made of a save comes back with it.** The account and the time that it put into a commit are not a change by somebody else, so the edits after it and the steps of Undo stay.
- **One save, all or nothing.** The connector writes the edits and calls the functions in one transaction. When the server refuses one of them, nothing of that save is stored: the edits stay unsaved in the workbench, with the reason. The refusal is recorded when it was the first act of the save. When an earlier act of the same save went through, the refusal is undone with it.
- Approving, releasing, and taking back an approval or an accepted warning take effect at once, not with the next **Save**. A save that takes one back is refused, as a reason is needed. A release cannot be withdrawn any more, only followed by another. The screens say so.

### 2.5 The records

One table of events for each project. Rows are added, never changed. An event holds: its number without gaps, the time of the server in UTC, the account and its number, how it signed in, the action, the IDs concerned, checksums before and after, the reason where one is asked for, and a sum over all of that and the sum of the event before.

- Recorded: commit, approval, revocation, release, accepted warning and its withdrawal, rules, rights, and moving over.
- **Refused attempts** are in a table beside the events (`icd_governed.refused`), as writing an event needs the lock of the project. They have a number, the time, the account, what was tried and why it was refused. Nobody but the owner can change them, and there is no sum over them: `verify` does not notice one that an administrator removed. Of one account at most 60 within a minute are written down, and the last of them says so: more would bury those of others. What is asked is answered the same.
- Not recorded: reading, and each edit of the working copy. For those there are the commit and its changes.
- An account without any right in a project leaves nothing in its events, and cannot hold it up.
- **A refused attempt can stay out.** The refusal is part of a transaction, and a person with SQL can undo the transaction (tried). A direct write to a table that is refused leaves nothing in the events either. The second goes to the log of the server, which names the account when `log_line_prefix` holds `%u` (tried). And an update or a removal of rows that row security closes is no error in PostgreSQL: it changes nothing, says "0 rows", and is written down nowhere.
- Accounts in the events are personal data. They stay when a person leaves. How long a project's records are kept is up to the organisation: the workbench never removes any.

### 2.6 Noticing a change by an administrator

`verify` works out all sums again and compares them with the events, the releases, the history and the committed design. It finds a changed, added or missing record, accepted warnings included, and rules or a list of releases that are not the recorded ones. **It does not find a change by someone who worked out all sums again** (tried). For that, the number and the sum of one event have to be kept elsewhere. Given those, `verify` finds it.

So each export of the audit records holds the last number and sum, and so does the manifest of an exported release (`src/core/auditMark.ts`). It is read right before the manifest is written, in one query with the time of the server, and only from a project that holds this very release. Where it cannot be read, the export goes on and the manifest says so with the reason, which names no server and no account. `govern verify` takes such a manifest: it works out the sums up to that event itself, and asks the server for `verify` with that number and sum. A copy in a Git repository, or with the customer, is outside the reach of the database administrator. The export can be checked without the database.

### 2.7 When something is wrong, nothing goes

| Case | What happens |
|---|---|
| No right, or the project does not exist | The same answer for both. One gap: names of projects are unique, so creating one with a taken name tells that it exists |
| A right is taken away while someone works | It holds for the next statement. An edit in a save already under way can still reach the working copy, but no record |
| Wrong password, no connection | As now: no retry by itself, edits stay on screen. Buttons to approve and release are off |
| The workbench cannot tell its rights | It opens read-only |
| A table without row security, a view that shows all projects, a person above the rules with a right in the project, a rule switched off | Approvals and releases are refused, and the reason names it. For a person it says by what, also when it comes by a role, and what the administrator does. Reading and editing go on. Approvals that were given stay, and count again for a release once it is mended |
| The working copy holds edits that were made while the triggers did not run | Commits, approvals and releases are refused, and the reason says so. Other edits go on. The administrator names who may have made them, with a reason. They are authors of the next commit, and an event says so |
| An update of the protection finds a person above the rules | It goes through and lists them. Then the line above holds: no approval is taken away, and nothing new is approved or released until the administrator has mended it. An approval that this person gave stays too. The project manager can take it back |
| PostgreSQL older than 16 | A project cannot be made governed. Others work as now |
| An older version of the workbench | Is shut out of this project by its number: 1000 is added to the format of a governed project, which an older version takes for a newer form. The tables keep their version, so it goes on with the other projects in the database. With direct SQL it could do no more than anyone |
| Rules in a newer form than this version knows | The project is left alone, and the message says to update |
| A trigger, rule, right or function of the protection was changed or added | Approvals and releases are refused, and the reason names it, until an administrator has looked and runs `protect()` again. The same after an update of the server to a new main version, which may write its rules differently |
| The tables are not as ICD Workbench makes them when the script is run: a condition, default, index, key, inheriting table, publication, view, function or type of somebody else | The script stops and names the first one. It makes the tables beside them for a moment and compares. An index that an administrator added has to go too |

### 2.8 Known limits

- **Something can be learned of numbers of projects.** Everybody who can connect to the database can ask `shut()` which numbers are closed to them, also an account without any role: the policies ask it with the rights of whoever reads. The answer covers all up to the highest number of a governed project, and does not say which of them belong to a governed project, to one that was removed, or to none. So it tells how high these numbers go. A row for a number above that is refused with another error than one below. No name and no content is told.
- **A project whose number does not come from the server cannot be governed.** The script says so. A copy of it can. Where one was governed in form 1 or 2, the update has the numbers of new projects go on after it, or stops where too few are left.
- **Edits that nobody is noted for are found, and not whose they are** ([how, and what is not found](governed-security.md#edits-that-nobody-is-noted-for)). The administrator names who may have made them.
- **What an administrator opened with functions of their own is not found**, nor what a role for monitoring shows of the statements of others.

- **A reader can fill the list of refusals**, with 60 in a minute for as long as they like. Each line names their account. Nobody can remove lines, an administrator neither without switching a trigger off.
- **Numbers of refusals have gaps.** They count over all projects in the database, so a gap tells that something was refused in another project, or was undone. It tells nothing more.
- **A call that ends in an error leaves no refusal**, like one that was undone: a text with the character NUL, something that is no JSON, or JSON too deep for the server itself. The transaction of the caller is over then, so it holds nobody up.
- **The extension carries out what its page asks for**, a release included, and does not ask again. The page runs only scripts of the extension, and shows names and reasons as text. In a notification of the editor, `[text](command:…)` would be a link that runs a command. The extension takes such links apart in every notification, whoever wrote the text.

## 3. Folders and Git

A folder has no server that can refuse anything. Names in it stay recorded names, and the workbench does not call them verified. A hosted Git repository can take over part of it: [A project in Git](../git.md) has the settings, what they give and what remains open. `icd-workbench records` is the check that commits and releases were only added. None of those settings was tried with a team.

## 4. Projects that exist

**They stay as they are.** A project is governed only when an administrator makes it so. Folders, and other projects in the same database, work as now, and say "not governed".

**Moving over** is one transaction, by an administrator:

1. Back up. Ask everyone to save.
2. `icd-workbench govern --project … --manager … --approval … --reason … --out govern.sql` writes the script ([cli.md](../cli.md)). This command connects to nothing and never sees a password. With `--check` the script takes everything back at the end.
3. Read the script and run it with `psql`. It looks at the tables and the manager, adds the protection where the database has none, looks through every record, and governs the project. When something is not as it has to be, it stops with the reason and nothing is changed. The protection changes no record. Accounts that owned the tables lose them and become members of `icd_members`.
4. The project manager gives the rights.

- **The script trusts nothing that is there before it has looked.** Whoever made the tables may have left something that runs with the rights of the administrator: a view in place of a table, a condition of an index, a type with a function that turns it into text, a policy, a function named like one of the server, a schema `icd_governed` of their own (all tried, `prepared.test.ts`). So the script looks for the names of the server in the server alone. It asks only the catalogs of the server until it has taken over the schema, locked the tables by name and compared them with what ICD Workbench makes. A protection that is there is used only when all of it belongs to `icd_owner`, and nobody but administrators belongs to that role.
- **What it cannot close**, and what the administrator does about it:
  - *What somebody left elsewhere in the database* stays there. The script does not call it, but a statement of the administrator's own could, also one that only reads `icd_workbench` before the project is governed. Best is that the administrator makes the schema and the tables, in a database in which nobody else may create anything ([database.md](../database.md#set-up-the-database)).
  - *An account that may create accounts* could have made `icd_owner`, `icd_members` or `icd_readers` beforehand. Roles belong to the whole server. The script stops when somebody else belongs to `icd_owner`, which can also be another administrator. For the other two, look before the first run that they are not there: `select rolname from pg_roles where rolname like 'icd\_%'`.
  - *What the tables hold* is taken as it is, and sealed as it was on that day.
- **A record that the workbench could not read stops it**, and the message names the row. Before a project is governed, anybody who may write to the tables could have put one in, and afterwards nobody could take it out.

- Every earlier commit, approval and release stays to the letter, and is sealed: a later change shows in `verify`. Sealing says "it was like this on that day", not that it was right.
- **Earlier approvals never count**, and are marked as not verified. No name is matched to an account. For the first release every approval is given again.
- Who made the design up to then is not known. Whoever commits first afterwards is noted as the author of what was not committed yet.

**Out again.** A governed project is not made ordinary again. **Copy Project** makes an ordinary copy, in which every approval is a recorded name. The audit records go beside it as an export, and not into the copy as if they were checked there.

**Backup and restore** are for the administrator, for the whole database with its accounts. An account that works in a project cannot make a whole backup. The steps, and what to check after a restore, are in [Running it](../operations.md#a-database-with-governed-projects).

**Export.** `govern history` writes the audit records to a JSON or CSV file, with the earlier records marked as not verified and the refusals, and `govern verify` checks such a file: [cli.md](../cli.md#export-the-audit-history-of-a-governed-project). The page Protection writes the same JSON file.

**New forms of the tables** are put in by an administrator. The protection runs again in the same transaction, and the change is an event.

## 5. What was tried

`test/governed`, on PostgreSQL 16.16, 17.7 and 18.7 over the real driver, each person with an account and password of their own. CI has the same three. Without a real server most of it is skipped.

| File | |
|---|---|
| `governed.test.ts` | Each account, with the functions and with SQL of its own |
| `connector.test.ts` | The same people through the connector and the session, from an edit to a release |
| `attacks.test.ts`, `shapes.test.ts` | What a review found, and what the server takes |
| `recheck.test.ts`, `kept.test.ts` | What the second and the third review found about records that stay |
| `roles.test.ts` | What an account has by roles, settings and rights to the tables of the protection, in form 3 and after an update to it. Also on the embedded engine |
| `blocks.test.ts` | Software as blocks, in form 5 and after an update to it. Also on the embedded engine |
| `prepared.test.ts` | What somebody can leave in the database for the administrator |
| `boundaries.test.ts` | Each rule in each form of the protection, and an upgrade that is refused or cut off. Also on the embedded engine |
| `installed.test.ts`, `security.test.ts` | What is installed, to the letter, and the list of objects in [governed-security.md](governed-security.md) |
| `restore.test.ts` | Backup and restore, with the commands of the guide |
| `managed.test.ts` | Set up by an administrator who is not a superuser, but may create accounts and owns the database |

Shown, with the functions and with SQL of the person's own:

- An editor cannot approve, release, set rules or give rights. Neither they nor a reviewer, release manager or reader can change, remove or add a commit, approval, release or event, or remove the project. That holds even with the grants from today's guide, and with PostgreSQL's own role for writing all tables.
- An approval stops counting in each of the cases in 2.4, also when the design goes back to what was approved.
- One project is not visible from another, in every table and view.
- A save with edits and a refused act stores nothing, keeps the edits, and says what was refused.
- An LRU and a bus get new names, are saved and committed. (`oldNames` holds the names from before LRUs had IDs. A rename does not touch it.)
- An ordinary project beside a governed one is stored to the byte as in a database without the protection.
- The other statements marked "tried" above.

`attacks.test.ts` holds what a review of step 4 asked about, and its relatives, each of them refused: approving an edit that a commit left out, things a former owner left on the tables, changes from a transaction that began before the project was governed, records nobody could open, names of other people, labels that look alike, a last project manager who cannot sign in. `shapes.test.ts` changes single values in a project some thousands of times, and the server and the workbench have to give the same answer.

Faults were put into the script and the connector, one at a time. Of 55 before the review, tests caught 52. Of 46 in what the review changed, tests caught all, five of them only after a test was added or made sharper. What was left of the first round:

| Fault | |
|---|---|
| The rule against removing a project | A second barrier held |
| The number of the account in one of its two places | The other place held. With both gone a test fails |
| The fixed search path of the functions | Now shown: a test takes it away and lets an account put catalogs of its own in front |

All tables and catalogs are named in full in the functions. Functions, operators and types of the server are not, and rest on the fixed path alone. Two functions that are called for each value have no path of their own, and are called only by functions that have one.

Time for 720 signals, server on the same computer and busy with other tests: a save of one change 0.1 s and a save with a commit 1.1 s, against 0.05 s and 0.2 s in an ordinary project. Approve 0.07 s, release 0.3 s, verify 0.2 s.

**Backup and restore** were tried with PostgreSQL 16 and 18. [Running it](../operations.md#a-database-with-governed-projects) says which ways, and `restore.test.ts` repeats its commands in CI.

**Not tried:** A managed service, for backup and restore as well: only an administrator with fewer rights on a server of our own. The sign-in on the embedded engine, which has none. Nobody outside has reviewed the rules, though the screens already say "protected". [The review](governed-review.md) is still to be done.

## 6. Acceptance lines

The number is the step. Lines of steps 3 and 4 name their tests in `test/governed`. "C" is `connector.test.ts`, and the others are in `governed.test.ts`.

### #181

| Line | Test |
|---|---|
| Unauthorized approval fails with direct access | *cannot approve, release, change the rules or give rights*; *changes the working copy with SQL, and nothing that is recorded* (4) |
| Self-approval fails when not allowed | *is not for one’s own work, also when another person committed it*, *counts whoever moves a record in from another project as an author* (4) |
| Bypass of a release fails | *is only for what was seen*, *refuses approvals and releases while a protection is off*, *lets a revocation win over a release that began before it*, C *keeps the edits and says what was refused* (4) |
| Editing the candidate or the rules invalidates approvals | *does not count after a new commit, other rules, another decision, a revocation or the loss of the right* (4) |
| Refusals hold nobody up, nothing unreadable or endless stays | `recheck.test.ts` (5) |
| Revocation and rejected actions are traceable | *cannot approve, release, change the rules or give rights* reads the refusals back, and C *takes an approval back, and keeps that it was given*, with the limit in 2.5. The server log is a setting: guide, tried by hand (4) |
| Read-only users see a fitting screen | Screen tests with each set of rights (2) |
| Role changes and failed sign-in fail closed | *gives no right to a new login with the name of an old one*, *counts for nothing in a session that gave no proof of who it is* (4). Screen and session tests for a refused password and unknown rights (2) |
| Old projects keep a mode without this, and no identity is invented | *leaves a project without rules as it was*, *from before does not count*, C *beside it, an ordinary project is stored to the byte* (3, 4). `moveOver.test.ts` compares every earlier record of a project of the present format (5). Not yet: the sample of each old format, which has to be saved by this version first |
| Together with the work on protected releases | This page |

### #182

| Line | Test |
|---|---|
| Direct writes cannot alter releases or audit records, also by other ways | As above, and *is still held when given the rights to all tables*, *cannot become someone else* (4). The present connector, the last released extension, and SQL (5) |
| Access across projects fails | *shows one project to nobody who has rights in another only*, over every table and view there is, so that a new one is included (4) |
| A next release keeps the exact earlier one | *keeps a release to the letter*, C *goes from an edit to a release* (3, 4) |
| Restore and replay show traceability | `restore.test.ts`: *is the same when it is restored beside, and what was lost since the backup is noticed*, *gives nobody a right where the accounts have other numbers, until they are confirmed*, *is open to nobody until the restore is done* (6). Not yet: rights and rules worked out from the events are those that hold |
| Changes are detected | *shows a change to a release, an event or the history* (4) |
| Audit records can be queried by themselves | *does not show it once all sums were worked out again* reads them with SQL and checks the export without the database (4). The same from the command line tool (6) |
| No claim of tamper-proofness | The same test shows the limit. *never calls anything tamper-proof* in `test/acts.test.ts` (4) |

## 7. Steps

Each could be merged by itself.

| | What | Needs |
|---|---|---|
| 1 | **Built.** **Folders and Git.** The guide of section 3, and a command that checks that commits and releases were only added since another state. Names on screen are called recorded names | Nothing |
| 2 | **Built.** **Read-only.** The connector says what the account may do. The screens go by it. Useful at once with the readers of today | Format 4 on `main` |
| 3 | **Built** (`src/core/stored/acts.ts`). **Records apart from the working copy.** The connector tells a new commit, approval, release or decision from an edit. The state of a release is worked out. Ordinary projects are stored as now | 2 |
| 4 | **Built** (`src/storage/postgresProtection.ts`, `src/storage/protection/`, `src/storage/postgresGoverned.ts`). **The protection in the database**, from the prototype, as a script an administrator can read before running it. Its own version number. Tests on PostgreSQL 16, 17 and 18. The connector uses the functions | 3, decisions 1 to 4 |
| 5 | **Built, with its screens** (`src/storage/postgresMoveOver.ts`, `src/core/model/governed.ts`, `src/core/governed.ts`). **Moving a project over**, rights, rules and events on screen, earlier approvals marked. A reason asked for when an approval or a decision is taken back. The screens keep to the last section | 4 |
| 6 | **Built:** audit export on the page Protection and in the command line tool, with its check there, the last number and sum in the release manifest, and backup and restore with their tests and guide | 5 |
| 7 | **Not done.** **A review by someone else**, with the rights of an editor and the aim to approve ([guide](governed-review.md)). Then the texts of the product | 6, decision 5 |

Beside this: a released revision of a shared message definition can be changed in the working copy with SQL. Commits and releases hold their own copy of it, and the workbench reports the changed checksum. The server does not hold such a revision fixed.

## 8. Decisions of the owner

**Decided on 2026-12-24, all five as recommended.** What was asked and what follows is kept below.

**1. May people approve their own work?** Decided: No, unless the project manager allows it for a project. *What follows:* a project needs at least two people to release. A very small team has to switch the rule, and the records show that it did.

**2. May the person who sets the rules also approve or release?** Decided: Yes, and it is always shown. *What follows:* small teams can work. A project manager could lower the rules and then release, and everybody would see it in the records. Forbidding it needs one more person in each project.

**3. Is it acceptable that this needs PostgreSQL 16 or newer (from 2023)?** Decided: Yes. *What follows:* only from that version can the database tell us that a person really proved who they are. Teams with an older server can go on as today, without governed projects, until their IT department updates it.

**4. How strict is an approval?** Decided: Any new commit, any change to the accepted warnings and any change to the rules cancels all approvals, also when it seems not to matter. *What follows:* reviewers sometimes sign again for a small correction. In return, a release never holds something that a reviewer has not seen.

**5. Is protection against users enough for now, with the database administrator trusted?** Decided: Yes, with a control number printed in each exported release that shows later changes to anyone who kept it (built: the last event number and its sum, in the manifest). The texts say "protected against changes by users", never "tamper-proof". *What follows:* a customer who does not trust their own administrator needs an outside service that keeps the control numbers. That can be added later without changing the records.

Folders with Git stay without checked identities in all of these: a governed project needs the database.

## For the screens of step 5

The screens are built, in `src/webview/components/governed/`, and `test/governedPage.test.tsx` and `test/governedScreens.test.tsx` try them. Their texts are in [governed.ts](../../src/core/governed.ts). A change to them keeps to these rules:

- Without `source.governed`, so in a folder and in an ordinary project, every screen is as before.
- An approval, a release, a right, a rule and a taking back go through `govern`, never through `update`. They take effect at once.
- Their controls are not inside `<Editing>` or `<Releasing>`: a reviewer usually cannot edit. What an account may not do is off, with the reason beside it.
- What is unsaved stays unsaved through all of them. An act of somebody else takes no step of Undo.
- A name that the server checked is told apart from a typed one.
- The words are "protected against changes by users". No screen says that nobody can change the records, or that an approval is a signature.

### For the screens of the release policy

The connector carries out what [the release policy](release-policy.md) needs in a governed project. `test/governed/policyConnector.test.ts` tries it. The functions are in [governed.ts](../../src/core/governed.ts).

| For | Use |
|---|---|
| The policy that holds | `policyIn(project)`. It is in the project, as in any other, and comes from the row of the server |
| Changing or removing it | `policyBlocker`, `governedPolicy`, `policyProblem`, `weakened`, then `rulesAct` through `govern`. `null` takes it away. Left out, it stays |
| The second check | `checkState(governed)`: its state, the words of the server, who can go on, and the event of the report. Undefined where none is asked for |
| The report | The question `report` with that event. `reportDiffers` says where the workbench finds something else |
| What blocks | `evaluateRelease` and `blockersOf` with `{ recheck: checkStanding(governed) }`. Without that, a policy that asks for a second check always blocks |
| Naming a checker | `NAME_CHECKER` says how, and `nameCheckerSql` gives the statement. The workbench never runs it |

`selfApproval` of a project is what the server said when it was read. The checksum of the policy is of that too, and it is never stored. A copy of a governed project is an ordinary one: it keeps the policy, without the second check, and its approvals have to be given again.
