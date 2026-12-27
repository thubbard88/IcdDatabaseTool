# The protection of governed projects, for whoever reviews it

Issue #391. [governed-projects.md](governed-projects.md) says what is protected and why. This page says where each rule is, what it rests on, and which test tries to break it. It is protected against changes by users. The administrator of the database is trusted (section 6).

**Nobody outside has reviewed it yet.** [governed-review.md](governed-review.md) is one page for the person who does.

## 1. Where to look

The SQL is in `src/storage/protection/`, a module for each question. Each module can be read by itself.

| Module | The question it answers |
|---|---|
| `rolesAndRights.ts` | Who may do what, and who may change that? |
| `schemaGuards.ts` | Is the database what it has to be? |
| `workingCopy.ts` | Who may write to the working copy, and what follows from it? |
| `commits.ts` | How does a project stand, and what moves it on? |
| `approvals.ts` | When does an approval count, and when may something be released? |
| `audit.ts` | What is written down, and does it stay? |
| `readable.ts` | What does the server take? |
| `common.ts` | Three names that the others share |
| `postgresProtection.ts`, one folder up | In which order is it installed, and what does an upgrade change? |

`postgresShapes1.ts` holds the data of form 1, and `postgresMoveOver.ts` the two scripts that an administrator runs.

**What is installed is in the repository as text**, in `test/governed/installed`: the SQL of each form, the scripts around it, and what the catalogs of the server say after an installation. `installed.test.ts` compares them to the letter. So a change of the SQL, a right or a policy is a difference in these files. Forms that databases have are never changed. A new rule goes into a new form: form 1 is the first, form 2 takes more of what a project can hold, and form 3 looks at more of what an account can have.

## 2. The rules, and the test that tries to break each

`boundaries.test.ts` tries them in each form, and in a database that was brought from each earlier form to that of today. `roles.test.ts` tries what form 3 looks at, in a new installation and after an update from each earlier form. It runs on the embedded engine and on a real server. The embedded engine has no proof of sign-in, so the name of the session stands for it in these tests. Most of the other files need a real server. CI runs all of them on PostgreSQL 16, 17 and 18. All are in `test/governed`, but for `protectionUpdate.test.ts`, which is in `test`.

| Rule | Module | Test that tries to break it |
|---|---|---|
| Nobody adds, changes or removes a record with SQL of their own | `workingCopy.ts`, `audit.ts`, `rolesAndRights.ts` | `boundaries.test.ts`: *keeps its records from every kind of statement, whoever sends it* |
| Row security and the triggers each hold that alone | `workingCopy.ts`, `audit.ts` | `boundaries.test.ts`: *keeps them with row security alone, and with the triggers alone* |
| A right belongs to the account that signed in, whatever role it takes | `rolesAndRights.ts` | `boundaries.test.ts`: *goes by the account that signed in, also with the role of somebody else* |
| A group has no right, and nobody works in a project who belongs to `icd_owner` | `rolesAndRights.ts`, `schemaGuards.ts` | `boundaries.test.ts`: *gives no right to a group, and stops when somebody belongs to icd_owner by way of another role* |
| An account that can take on a role above the rules is above them too, by however many steps | `rolesAndRights.ts` | `roles.test.ts`: *finds what a role holds that an account may take on, by however many steps* |
| So is one with a role of the server that leads past the rules, or one that acts for the owner of the database | `rolesAndRights.ts` | `roles.test.ts`: *finds the roles of the server that lead past the rules, also by way of another role* |
| So is one that may change settings which the protection rests on | `rolesAndRights.ts`, `schemaGuards.ts` | `roles.test.ts`: *finds rights to settings, and settings that somebody works with* |
| Nobody but `icd_owner` may write the tables of the protection, and a right to do so is named | `schemaGuards.ts`, `rolesAndRights.ts` | `roles.test.ts`: *finds a right to write the tables of the protection, whoever has it, and takes it away* |
| What the server keeps for itself, and what it calls by its own names, is in the hands of its administrators | `schemaGuards.ts`, `rolesAndRights.ts` | `roles.test.ts`: *finds rights to what the server keeps, and to what it calls its own* |
| Default rights give nobody anything in the two schemas | `rolesAndRights.ts` | `roles.test.ts`: *leaves no right from what things made later would get by themselves* |
| The numbers of governed projects are not told to who has no right in them | `rolesAndRights.ts`, `workingCopy.ts` | `roles.test.ts`: *does not say which numbers are those of governed projects* |
| A commit waits while the design holds edits that nobody is noted for, and an administrator settles that with a record | `workingCopy.ts`, `commits.ts` | `roles.test.ts`: *has a commit wait while the working copy holds edits that nobody is noted for, until an administrator says whose they may be* |
| What an administrator is told to do about each thing that is listed takes it away | `rolesAndRights.ts`, `schemaGuards.ts` | `roles.test.ts`: *names who gave a role or a right, and what an administrator does about each takes it away* |
| New projects get numbers after an update too, whatever number a governed one has | `postgresProtection.ts` | `roles.test.ts`: *goes on after that number, so that people make projects as before* |
| An update names who is above the rules, and takes no approval away | `schemaGuards.ts`, `postgresProtection.ts` | `roles.test.ts`: *goes through, names it, and leaves the approvals* |
| Without proof of sign-in there is no right | `rolesAndRights.ts` | `governed.test.ts`: *counts for nothing in a session that gave no proof of who it is* |
| A new account with an old name has no right | `rolesAndRights.ts` | `governed.test.ts`: *gives no right to a new login with the name of an old one* |
| A project always has a project manager who can sign in | `rolesAndRights.ts` | `attacks.test.ts`: *keeps a project manager who can sign in* |
| One project is closed to people of another | `workingCopy.ts`, `rolesAndRights.ts` | `boundaries.test.ts`: *lets nobody of another project read, write or act in it* |
| The number of an act counts in its own project only | `approvals.ts` | `boundaries.test.ts`: *takes no act back by its number in another project* |
| Nobody approves their own work, unless the rules allow it | `approvals.ts`, `workingCopy.ts` | `boundaries.test.ts`: *lets nobody approve their own work, in none of the ways around it* |
| An author who has another name or number here has approvals wait, and nothing else, until it is said whose account it is | `movedAccounts.ts` | `roles.test.ts`: *asks again after a second move, and gives the rights of a manager to another name* |
| An answer goes by name and number, takes no author away and changes no right | `movedAccounts.ts` | `roles.test.ts`: *asks for each of two people who had one name, and one answer is not that of the other* |
| After true answers whoever wrote it cannot approve it, and nobody else is held up | `movedAccounts.ts`, `workingCopy.ts` | `roles.test.ts`: *has one of seven people count who committed, on a fresh server that gives the same numbers to others* |
| The sum over the protection is the same after a restore, and another one after a change | `schemaGuards.ts`, `workingCopy.ts` | `roles.test.ts`: *has the same sum over the protection after a restore, and another one after a change* |
| Whoever wrote something that a commit left out stays an author | `workingCopy.ts`, `commits.ts` | `attacks.test.ts`: *of edits that a commit left out, also after a release of that commit* |
| An approval is for one commit, one design, one set of rules and one set of accepted warnings | `approvals.ts` | `governed.test.ts`: *does not count after a new commit, other rules, another decision, a revocation or the loss of the right* |
| A release needs every approval, and holds what was committed | `approvals.ts` | `governed.test.ts`: *is only for what was seen, and only in the role that was given* |
| A release stays, and its label is used once | `approvals.ts`, `audit.ts` | `governed.test.ts`: *keeps a release to the letter when the next one takes its place, and never uses a label twice* |
| Names and times come from the server | `audit.ts`, `commits.ts` | `attacks.test.ts`: *records a commit, a decision and what the checks found with the account, whatever name and time came with them* |
| Whoever is refused holds nobody up | `commits.ts`, `audit.ts` | `recheck.test.ts`: *is held up by nobody who was refused, also not until their transaction ends* |
| An act that waited goes by what is true when its turn comes | `commits.ts`, `approvals.ts` | `governed.test.ts`: *lets a revocation win over a release that began before it* |
| Nothing is kept that the workbench could not read | `readable.ts`, `workingCopy.ts` | `attacks.test.ts`: *takes nothing that would keep everybody from opening it* |
| A changed record, event or rule is found by `verify` | `audit.ts` | `attacks.test.ts`: *shows what was changed around the events* |
| Inner functions are closed to users, and functions with the rights of the owner have a fixed path | `rolesAndRights.ts` | `boundaries.test.ts`: *opens to nobody a function that is not for them, nor a table to an account without a role* |
| Approvals and releases are refused while a protection is off | `schemaGuards.ts`, `approvals.ts` | `governed.test.ts`: *refuses approvals and releases while a protection is off* |
| An installation runs nothing that somebody left in the database | `schemaGuards.ts`, `rolesAndRights.ts` | `prepared.test.ts`: *and nothing is put in the place of what was looked at while it runs* |
| An upgrade refuses a schema or a protection that was changed | `schemaGuards.ts`, `postgresProtection.ts` | `boundaries.test.ts`: *is refused, and changes nothing, when anything is not as it was set up* |
| An upgrade that is interrupted leaves everything as it was | `postgresProtection.ts` | `boundaries.test.ts`: *leaves everything as it was when it is cut off after any of its statements, and the next one does it all* |
| So does an installation | `postgresProtection.ts` | `boundaries.test.ts`: *is the same with a new installation* |
| An upgrade is for the forms before it, and is done once | `postgresProtection.ts` | `protectionUpdate.test.ts`: *refuses a form that was never made or is newer, a protection that was changed, and keeps nothing of a run that fails* |
| An upgrade waits for a save, and changes no record, right or approval | `postgresProtection.ts` | `update.test.ts`: *waits for a save that is under way, and a second run at the same time finds it done* |

## 3. Who runs what

- **A user calls eleven functions** as a member of `icd_readers`, and two more that are open to everybody, as the policies and the workbench ask them in every project. All thirteen run with the rights of `icd_owner`. The seven that change something ask `may()` before they take the lock and again when they have it.
- **`may()` goes by `session_user`**, which is the account that signed in. `set role` does not change it. It is false when the server says nothing in `system_user`, which means that it asked for no proof.
- **The other functions are closed to users.** Those marked "caller" below run with the rights of `icd_owner` too when a function of the owner calls them.
- **`govern()`, `protect()`, `settle()`, `confirm()` and `faults()` are for the administrator.** The first four run with the rights of whoever calls them. `faults()` says what approvals and releases of a project wait for. Users get the same from `problems()`, for projects in which they have a right.
- **Search paths.** Every function has the fixed path `pg_catalog, pg_temp`, but for `fits`, `canonical` and `mark`. These are called for each value or row, name everything in full but operators, and are called only by functions with that path. With `pg_temp` last, nothing that a user makes comes before something of the server. Tables and functions of the protection are named with their schema.
- **The scripts** set the same path for their transaction, and switch `row_security` off, so that a policy of somebody else is an error and is not asked.

### Who is above the rules

`above_by()` says it in words, and `above()` whether it says anything. Such an account gets no right in a project. Where it has one already, approvals and releases in that project are refused until an administrator has mended it. Reading and editing go on, and approvals that were given stay and count.

It looks at the account itself and at **every role that it belongs to**: directly or by way of others, whether it inherits from the role, may take it on, or may only give it to somebody. These count:

- A superuser. An account that row security does not hold, that can make accounts, or that can copy the server.
- `icd_owner`, the owner of the database, and the roles of the server that run programs, reach its files, write or read every table, lock and rebuild every table, or have the server write what another one sends.
- A right to change a setting for the whole server. A right to set one that says whether triggers run, what code the server loads or runs, or whether its own tables can be changed. `SETTINGS` in `rolesAndRights.ts` has them, after a look at all that PostgreSQL 16, 17 and 18 keep for administrators. A test goes through those of the server it runs on, so that a new one is noticed. Also when everybody has that right, and when an account is set up to work without triggers.
- A right to write a table of the protection.
- A right to read where the server keeps passwords, or the values that its planner took from every table.
- A right to call functions that reach files of the server.

`faults()` also names, whoever has it: a right to write a table of the protection, rights of `icd_owner` that it must not have, a trigger that is off in ordinary sessions, a session without triggers, and a right to add to `pg_catalog` or something in it that belongs to somebody who is no superuser. Default rights are not named: `protect()` takes away what they gave.

Each line names the account, the role that holds the right, each step by which the account comes to that role with who granted it, and what the administrator does about it. [The guide](../database.md#bring-the-protection-up-to-date) has the command for each case.

**A group counts for everybody in it.** `pg_read_all_data` for a shared group stops approvals in each project where one of its members has a right: they can all read where the server keeps passwords. The line says so.

**What it does not find:** a function or an extension of the administrator's own that runs with more rights and was opened to users, a server that lets one person sign in as another, and roles for monitoring, which show the statements of others.

### Edits that nobody is noted for

`wrote()` notes who edits, as a trigger. A session in which triggers do not run is held by row security, and leaves nobody noted. So taking the right to such a session away is not enough: the edits stay, and an open session keeps its setting.

- **`tally` holds a sum over the design in the working copy of each project**, over the rows of its collections, the parts that a commit holds, and the name of the project. `wrote()` adds what arrived and takes off what went, at each statement, so only edits that it saw are in the sum. Each row counts as 128 bits of its SHA-256 together with a random key. No user can read the table, so nobody can look for an edit that leaves the sum as it is.
- **`unnoted()` works the sum out anew.** Where it is another one, `commit()` refuses and `faults()` says so. A later edit with triggers does not mend it, as only the difference is added.
- **`settle()` names the accounts that may have made the edits.** They become contributors, so the next commit has them among its authors. It takes the sum as it is now, and adds the event `settled` with the accounts, the reason and who ran it. It refuses when there is nothing to settle.
- **An update starts from what is there.** Where the design in the working copy is not the committed one and nobody is noted, the project has no sum, and waits to be settled. Otherwise it is taken as it is.
- `govern()` takes the working copy as it is too. Whoever commits first afterwards is the author of what was not committed.
- A later form that adds a collection to the design, or changes stored records, has to work the sums out anew in the same transaction, and only where they were right before.

**What it does not find:** what was committed before the update. Edits before it where somebody else was noted. An edit that was taken back to the letter. Which edit it is, and whose. Edits of labels, marks, software endpoints, bindings and configurations, which no commit holds and which make nobody an author. And anything by an administrator who works the sum out as well.

### Who an author is, when accounts changed

A record names an account by its name and its number. Since then the account can have got another name, or be gone. On another server the numbers are others, and a name or a number can belong to somebody else.

- **An author is known here only while an account has exactly the recorded name and the recorded number.** The program concludes nothing from one of the two, and follows no number to another name.
- **`strangers()` has all other authors**, each name with each number for itself. `faults()` gives a line for each. It says who has the name and who has the number here, as a help, and gives the form of the statement, but no finished answer. This also comes after a mere new name on the same server: one answer, while there is work that is not released.
- **Only approvals and releases wait for the answer**, in the project concerned. Saves, commits and reading go on. A project in which people may approve their own work does not wait.
- **`confirm()` takes the answer, for all governed projects at once.** It adds the account that was named to that author, by its name and number here. After one more move that account is judged by the same rule, and it is asked again. **An answer settles only what was written before it**, as the name and the number can be those of somebody else later. `contributors` has one note for all edits under one name and number that no commit holds, so it keeps after which event the first one came, and after which the last. A commit records both. Each answer after the first adds its account, and only one after the last stops the question. So somebody goes on counting as long as their edits can be in it, also when somebody else edits under the name and the number that they had: in doubt there is one author more, and not one less. It takes no author away and changes no right. It gives the authors before and after, and adds the event `confirmed` to each project concerned.
- **That a person has no account any more** is an answer too. Accounts here with the name or the number have to be named in it as those of other people, and the event keeps them. When somebody else comes to that name or number later, it is asked again.
- **A changed answer is one more event.** The account that was named before goes on counting until the next release. That does not close a project for good: the project manager can give the right to approve to somebody else.
- **Edits that no commit holds yet** can be answered for as well. Otherwise it is asked when a commit has them. `contributors` keeps each name with each number, so somebody who has the number of somebody before is one more.

**What it does not find:** a wrong answer of the administrator, which stands in the event. A person with two accounts, or with a new one after it was said that they have none. And somebody on another server who has both the name and the number that somebody else had before: the server takes them for the same. An administrator who knows of it can answer for that author too.

### The sum over the protection

`shape()` covers owners, rights, row security, policies, triggers, functions and views, as the server writes them. Rights that are the default have no entry after a restore, so they are counted as what they stand for. The server writes some views in another way once it has read its own text, so `protect()` lets it do that first. A change of a right or a view still gives another sum. A new main version of the server may write them differently.

## 4. Where a transaction begins and ends

- **An installation, an upgrade and the move of a project are one transaction each**, with the isolation level "read committed". Whatever fails in one takes back all of it, the roles included. The lines `begin` and `commit` are in the script.
- **An act is a part of the transaction of its caller.** It looks at the right, takes the lock with `enter()`, and looks again. A refusal ends an inner block, so the lock goes back at once and the refusal stays written down, unless the caller takes the transaction back. An act that went through holds the lock until the transaction ends.
- **An edit takes a shared lock on the project** in `wrote()`, after each statement. So it does not overlap with an act on the same project. **From form 3 on, people who write to the same project wait for each other**, also with SQL of their own: each edit of the design changes the sum in `tally`, one row for each project, and holds it until its transaction ends. So keep such a transaction short. A save of the workbench is one short transaction, and saves of one project came one after the other before too.
- **A transaction with an older view of the data** (repeatable read, serializable) fails at the lock when something happened since, and has to be begun again.

## 5. Installation and upgrade

One order, in `postgresProtection.ts`: the roles, and the tables out of the hands of whoever made them. The comparison of the tables with those that ICD Workbench makes. The tables of the protection. The functions. `protect()`, which sets up owners, row security, triggers and rights and keeps a sum over all of it. A later form makes functions anew and calls `protect()` again. An update from form 1 goes through form 2, in the same transaction, and each project gets an event for each. The result of an upgrade is the same as that of a new installation, to the letter (`installed.test.ts`).

**An installation stops** when the server is older than PostgreSQL 16 or does not use UTF8, when the tables are missing, of an older form or not as ICD Workbench makes them, when the protection is there already, when `icd_owner` can sign in or has rights it must not have, when somebody else belongs to it, and when a table has a trigger or a rule of somebody else.

**An upgrade stops** when there is no protection, when anything in the two schemas belongs to somebody other than `icd_owner`, when somebody else belongs to that role, when the form is one that was never made, is newer, or is the one of the script, and when the sum over the protection is not the one that was kept. It says which, and that nothing was changed. It does not mend anything by itself: an administrator looks first, and then runs `protect()`.

**An upgrade goes on when an account is above the rules.** At its end it lists what approvals and releases wait for, for each project, also when it only tries. The approvals that count go on counting, also one that such an account gave: whether that one should stand is for the project manager, who can take it back. Once the administrator has mended what is listed, a release goes through on them. A right to write a whole table of the protection is taken away, as by every `protect()`.

**Versions.** The protection has a number of its own, apart from that of the tables. The workbench leaves a database with a newer number alone, and does not save what an older one cannot take.

## 6. What the administrator of the database can do

Everything. They can switch triggers and row security off, change any row, work out all sums anew, give anybody any role, and remove the protection. `verify` finds a change after which the sums were not worked out anew. Otherwise only a number and a sum that were kept outside the database show it.

What rests on them:

- They give each person an account of their own, with a password or another proof, and `icd_members` only to people who edit.
- They do not work in a project with an account they administer with.
- They read the script before they run it, and look at the roles `icd_owner`, `icd_members` and `icd_readers` before the first run.

## 7. Every object

Made from the catalogs of a server after an installation in the form of today, by `test/governed/objects.ts`. `security.test.ts` fails when this list is not what the catalogs say. To write it anew: `npx vitest run test/governed/security.test.ts -u`.

<!-- objects -->

Owner of all 56 functions, of all tables and views, and of both schemas: `icd_owner`.

#### Roles

| Role | What for | By itself | Belongs to |
|---|---|---|---|
| `icd_members` | For whoever edits. May also write to the tables of the workbench, where row security and wrote() say what goes. | cannot even sign in | `icd_readers` |
| `icd_owner` | Owns both schemas and all in them. Nobody signs in as it. The functions for users run as it. | cannot even sign in | none |
| `icd_readers` | For whoever reads, approves, releases or manages. Reads the tables and calls the functions. | cannot even sign in | none |

#### Tables of the protection

| Table | What for | Rights beside the owner | Leads to | Module |
|---|---|---|---|---|
| `refused_number_seq` | Numbers the refusals. | none |   | made with `refused` |
| `contributors` | Who wrote to the working copy since a commit held all of it. | icd_readers: SELECT | `projects` | `workingCopy.ts` |
| `events` | What happened, with a sum over each event and the one before. | icd_readers: SELECT | `projects` | `audit.ts` |
| `meta` | The form of the protection, and the sum over it that protect() left. | icd_readers: SELECT; public: SELECT |   | `postgresProtection.ts` |
| `projects` | One row for each governed project: the last commit, the rules, and how many events there are. | icd_readers: SELECT | `icd_workbench.projects` | `commits.ts` |
| `refused` | What was refused to somebody with a right in the project. | icd_readers: SELECT |   | `audit.ts` |
| `rights` | Who holds which right in which project, by the name and the number of the account. | icd_readers: SELECT | `projects` | `rolesAndRights.ts` |
| `tally` | What the design in the working copy of each project adds up to, as far as wrote() saw its changes. | none | `projects` | `workingCopy.ts` |

#### Rights to the schema of the workbench

| What | Rights beside the owner |
|---|---|
| Schema `icd_governed` | icd_readers: USAGE; public: USAGE |
| Schema `icd_workbench` | icd_readers: USAGE |
| Tables: 25 tables | icd_members: DELETE, INSERT, UPDATE; icd_readers: SELECT |
| Tables: `meta` | icd_readers: SELECT |
| Views: `frame_fields`, `frames`, `message_signals`, `ports`, `published_messages`, `routing` | icd_members: DELETE, INSERT, UPDATE; icd_readers: SELECT |

#### Functions

"As" says with whose rights a function runs: those of its owner, or of whoever calls it. "Uses" is what its text names: in `icd_governed`, and after the arrow in `icd_workbench`.

| Function | What for | Who may call it | As | Uses | Module |
|---|---|---|---|---|---|
| `above` | Whether an account is above the rules: whether above_by() says anything. | the protection itself | owner | `above_by` | `rolesAndRights.ts` |
| `above_by` | By what an account is above the rules, itself or by a role that it may take on, in words. | the protection itself | owner | `way` | `rolesAndRights.ts` |
| `approve` | Gives an approval for the committed design. | `icd_readers` | owner | `counting`, `enter`, `is_author`, `may`, `problems`, `projects`, `record`, `refuse`, `refused_act` | `approvals.ts` |
| `are_roles` | Whether a list of approvals can be a rule. | the protection itself | caller | `look`, `visible` | `readable.ts` |
| `authors` | The authors of what the next release would add, with the accounts that an administrator named for them. | the protection itself | caller | `contributors`, `events`, `projects` | `movedAccounts.ts` |
| `blank` | Whether a text holds nothing that people see. | the protection itself | caller |   | `readable.ts` |
| `canonical` | A value as the text that the checksum is made of. | the protection itself | caller |   | `audit.ts` |
| `checksum` | The checksum of a design, as the workbench works it out. | the protection itself | caller | `canonical`, `sum_of` | `audit.ts` |
| `commit` | Commits a design, with its authors. | `icd_readers` | owner | `checksum`, `contributors`, `enter`, `is_design`, `may`, `projects`, `put_part`, `readable`, `record`, `refuse`, `refused_act`, `shapes`, `signed`, `sum_of`, `too_deep`, `unnoted`, `visible`, `working` → `history`, `project_parts` | `commits.ts` |
| `confirm` | Says whose account here a recorded author is. It adds authors, and takes none away. | the administrator | caller | `authors`, `blank`, `projects`, `record`, `take` → `projects` | `movedAccounts.ts` |
| `counting` | The approvals that count now. | `icd_readers` | owner | `events`, `holds`, `is_author`, `may`, `projects` | `approvals.ts` |
| `decide` | Accepts a warning, or takes that back. | `icd_readers` | owner | `blank`, `enter`, `may`, `projects`, `readable`, `record`, `refuse`, `refused_act`, `shapes`, `signed`, `too_deep` → `dispositions` | `commits.ts` |
| `enter` | The lock on a project, for an account with a right in it. | the protection itself | caller | `may`, `projects`, `take` | `commits.ts` |
| `faults` | What is wrong with the setup, in words, for the administrator. | the administrator | owner | `above_by`, `confirm`, `meta`, `projects`, `rights`, `settle`, `shape`, `strangers`, `unnoted` → `projects` | `schemaGuards.ts` |
| `fits` | Whether a value has a shape. | the protection itself | caller | `shapes` | `readable.ts` |
| `govern` | Makes a project governed, and seals the earlier records. | the administrator | caller | `above`, `above_by`, `are_roles`, `blank`, `checksum`, `is_design`, `projects`, `put_part`, `record`, `rights`, `shapes`, `sum_of`, `tallied`, `tally`, `unreadable` → `approval_records`, `baselines`, `dispositions`, `history`, `project_parts`, `projects` | `commits.ts` |
| `holds` | Whether an account, by name and number, has a right. | the protection itself | owner | `rights` | `rolesAndRights.ts` |
| `is_author` | Whether an account wrote any of what the next release would add. | the protection itself | caller | `authors` | `approvals.ts` |
| `is_design` | Whether a value is a whole design. | the protection itself | caller | `readable`, `shapes` | `readable.ts` |
| `keep` | Trigger: refuses each change of a record that stays. | triggers only | owner | `projects` | `audit.ts` |
| `look` | A text as people see it, to find two that look the same. | the protection itself | caller |   | `readable.ts` |
| `mark` | A row of the design as a number, for the sum in tally. | the protection itself | caller |   | `workingCopy.ts` |
| `may` | Whether the account that signed in has a right. Never without proof of who it is. | `icd_readers` | owner | `holds` | `rolesAndRights.ts` |
| `problems` | The same as faults(), for an account with a right in the project. | `icd_readers` | owner | `faults`, `may` | `schemaGuards.ts` |
| `protect` | Sets up owners, row security, policies, triggers and rights, and keeps the sum over them. | the administrator | caller | `approve`, `commit`, `counting`, `decide`, `events`, `keep`, `may`, `meta`, `problems`, `projects`, `record`, `refused`, `release`, `revoke_approval`, `saved`, `set_policy`, `set_right`, `shape`, `shapes`, `shut`, `standing`, `take`, `tally`, `verify`, `wrote` → each table, `meta`, `projects` | `postgresProtection.ts` |
| `put_part` | Writes a part of a project that is closed to users. | the protection itself | caller | → `project_parts` | `commits.ts` |
| `readable` | Whether a value can be kept and has a shape. | the protection itself | caller | `fits` | `readable.ts` |
| `record` | Adds an event with its sum. | the protection itself | caller | `events`, `projects`, `sum_of` | `audit.ts` |
| `refuse` | Ends an act, so that what it did and its lock are undone. | the protection itself | caller |   | `audit.ts` |
| `refused_act` | Writes a refusal down and gives the answer. | the protection itself | caller | `may`, `refused` | `audit.ts` |
| `release` | Releases what is committed. | `icd_readers` | owner | `checksum`, `counting`, `enter`, `look`, `may`, `problems`, `projects`, `put_part`, `readable`, `record`, `refuse`, `refused_act`, `shapes`, `sum_of`, `too_deep`, `visible` → `baselines`, `dispositions`, `project_parts` | `approvals.ts` |
| `revoke_approval` | Takes an approval back. | `icd_readers` | owner | `blank`, `enter`, `events`, `may`, `projects`, `record`, `refuse`, `refused_act` | `approvals.ts` |
| `saved` | Trigger: a governed project keeps its name and form, and the server fills in who saved. | triggers only | owner | `projects` | `workingCopy.ts` |
| `set_policy` | Changes which approvals are needed, and whether people may approve their own work. | `icd_readers` | owner | `are_roles`, `blank`, `enter`, `may`, `projects`, `put_part`, `record`, `refuse`, `refused_act` | `rolesAndRights.ts` |
| `set_right` | Gives a right in a project, or takes it away. | `icd_readers` | owner | `above`, `blank`, `enter`, `may`, `projects`, `record`, `refuse`, `refused_act`, `rights`, `visible` | `rolesAndRights.ts` |
| `settle` | Names the accounts that may have made edits which nobody is noted for. | the administrator | caller | `blank`, `contributors`, `projects`, `record`, `take`, `tallied`, `tally`, `unnoted`, `unreadable` | `workingCopy.ts` |
| `shape` | One sum over all that the protection rests on. | the protection itself | owner | `structure`, `sum_of`, `tally` | `schemaGuards.ts` |
| `shapes` | The checks of the program, as data. | the protection itself | caller |   | `readable.ts` |
| `shut` | The numbers of projects that are closed to the account, as ranges. The policies ask it. | everybody | owner | `may`, `projects` → `projects` | `rolesAndRights.ts` |
| `signed` | Puts the account and the time of the server on a record. | the protection itself | caller |   | `audit.ts` |
| `sound` | Whether a value can be kept: no key twice, no number that the program cannot hold, not too deep. | the protection itself | caller |   | `readable.ts` |
| `standing` | How a project stands for the account that asks. | everybody | owner | `counting`, `events`, `may`, `meta`, `projects`, `rights` → `approval_records`, `projects` | `commits.ts` |
| `strangers` | The authors that no account here has the name and the number of, as long as nobody has said whose they are. | the protection itself | caller | `authors`, `events` | `movedAccounts.ts` |
| `structure` | What a schema is made of, a line for each thing. | the protection itself | owner |   | `schemaGuards.ts` |
| `sum_of` | The SHA-256 of a text. | the protection itself | caller |   | `audit.ts` |
| `take` | The lock on a project, and the number of the next event. | the protection itself | caller | `projects` → `projects` | `commits.ts` |
| `tallied` | What the design in the working copy adds up to now. | the protection itself | caller | `mark`, `shapes`, `tally` → each table, `project_parts`, `projects` | `workingCopy.ts` |
| `too_deep` | Whether a value is nested too deep, for the words of a refusal. | the protection itself | caller |   | `readable.ts` |
| `twice` | An LRU that is in the working copy twice. | the protection itself | caller | → `devices` | `readable.ts` |
| `unnoted` | Whether the design in the working copy holds an edit that nobody is noted for. | the protection itself | caller | `projects`, `tallied`, `tally` | `workingCopy.ts` |
| `unreadable` | The first thing in a project that the workbench could not read. | the protection itself | caller | `readable`, `shapes`, `sound`, `twice` → `dispositions`, each table, `integration_records`, `project_parts` | `readable.ts` |
| `verify` | Works out every sum again and says what does not fit. | `icd_readers` | owner | `checksum`, `events`, `may`, `projects`, `sum_of` → `approval_records`, `baselines`, `dispositions`, `history`, `project_parts` | `audit.ts` |
| `visible` | Whether people can read a name and tell it from another. | the protection itself | caller |   | `readable.ts` |
| `way` | By which roles, and by whom, an account came by a role. | the protection itself | owner |   | `rolesAndRights.ts` |
| `working` | The design in the working copy. | the protection itself | caller | `shapes` → each table, `project_parts` | `workingCopy.ts` |
| `wrote` | Trigger: after each statement of a user, checks the right, closes the records, notes the author, and counts the change. | triggers only | owner | `contributors`, `mark`, `may`, `projects`, `readable`, `shapes`, `sound`, `tally`, `twice` → `integration_records`, `project_parts`, `projects` | `workingCopy.ts` |

#### Policies

| Policy | What for | On |
|---|---|---|
| `added` | Which rows it may add. | insert: 25 tables |
| `changed` | Which rows it may change, and to what. | update: 25 tables |
| `removed` | Which rows it may remove. | delete: 25 tables |
| `seen` | Which rows an account sees. | select: 33 tables |

#### Triggers

| Trigger | What for | Calls | On |
|---|---|---|---|
| `keep` | Records are not changed or removed. | `keep()` | `icd_governed.events`, `icd_governed.refused`, `approval_records`, `baselines`, `history` |
| `keep_all` | No table is emptied. | `keep()` | 27 tables |
| `saved` | The row of the project itself. | `saved()` | `projects` |
| `wrote_change` | After rows were changed by a user. | `wrote('closed')` | `approval_records`, `baselines`, `dispositions`, `history` |
| `wrote_change` | After rows were changed by a user. | `wrote('author')` | 18 tables |
| `wrote_change` | After rows were changed by a user. | `wrote('edit')` | `integration_records`, `last_changed` |
| `wrote_gone` | After rows were removed by a user. | `wrote('closed')` | `approval_records`, `baselines`, `dispositions`, `history` |
| `wrote_gone` | After rows were removed by a user. | `wrote('author')` | 18 tables |
| `wrote_gone` | After rows were removed by a user. | `wrote('edit')` | `integration_records`, `last_changed` |
| `wrote_new` | After rows were added by a user. | `wrote('closed')` | `approval_records`, `baselines`, `dispositions`, `history` |
| `wrote_new` | After rows were added by a user. | `wrote('author')` | 18 tables |
| `wrote_new` | After rows were added by a user. | `wrote('edit')` | `integration_records`, `last_changed` |

<!-- end of objects -->
