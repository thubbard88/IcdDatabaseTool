# Keeping projects in a PostgreSQL database

JSON files in a folder are the default, and nothing changes for you if you stay with them. A database is worth it when several people work on one project at the same time, or when you want to query the data with SQL.

| | Folder | Database |
|---|---|---|
| Needs | Nothing | A PostgreSQL server that someone runs and backs up |
| Several people | Through a shared folder or Git | Yes, each with their own account |
| Versions outside the workbench | Git, with readable differences | None. The workbench's own commits and baselines are kept in both |
| Questions across records | Scripts that read JSON | SQL |

The tests run on PostgreSQL 16, 17 and 18. Version 12 is the oldest that has everything the tables need, but nothing older than 16 has been tried.

[Who may approve and release](approvals.md) says what a database project records, and what a [governed project](#make-a-project-governed) adds.

## Set up the database

This is done once, by someone who may create databases and accounts on the server.

**1. Create a database and the accounts.** Give each person an account of their own: the database records which account saved last. The name on each change is another matter: it is the one from `icdWorkbench.userName` or Git, as with files, and is not checked against the account.

```sql
create database icd encoding 'UTF8' template template0;
```

```sql
create role icd_editors nologin;
create role icd_readers nologin;
create role ann login password 'choose-a-password' in role icd_editors;
create role bob login password 'choose-another' in role icd_readers;
```

**2. Create the tables.** Run **ICD Workbench: Connect to Database** with an account that may create a schema in the database. The workbench says that the tables are not there and offers to create them. If that account must not be used on your computer, choose **Show the SQL** instead, and have the result run by whoever may.

Once the tables are there, the command goes on and asks for the **Name of the new project in the database**. If you only came to make the tables, press Escape: they stay, and nothing else is changed.

**If a project in this database is to be [governed](#make-a-project-governed)**, the administrator of the database makes the tables: the same account that will run the script of `icd-workbench govern`. Nobody else gets the right to create anything in the database (`grant create on database`), and the administrator does not take over a schema `icd_workbench` that somebody else made. Whoever makes tables can leave something in them that runs with the rights of the administrator later. The script looks for that and stops, but it cannot look after other statements that the administrator runs there. To be sure that nobody made anything beforehand, use a new database. For tables that somebody else made already, make a new database and copy each project into it with **ICD Workbench: Copy Project**, or have the script look at them: it names the first thing that is not as ICD Workbench makes it.

**3. Give the rights.** Connected to the new database, with the account that created the tables:

```sql
grant usage on schema icd_workbench to icd_editors, icd_readers;
grant select on all tables in schema icd_workbench to icd_editors, icd_readers;
grant insert, update, delete on all tables in schema icd_workbench to icd_editors;
revoke insert, update, delete on icd_workbench.meta from icd_editors;
```

Someone who may only read can open a project and look at everything. The workbench asks the server what the account may do. Without the right to edit, the project opens to read only: search, exports and reports work, editing is off, and there is no **Save**, **Commit** or release. In a governed project an account with the right to approve or release can still do that. A right that is taken away while the project is open is noticed within seconds. Unsaved edits are kept, and can be saved once the right is back. A lost connection, or a password that is refused, turns off only approving and releasing until the database is back. A folder that cannot be written opens to read only too. On Windows this is not noticed for a folder that is closed by its access list: it opens for editing, the save fails, and the edits are kept.

These rights are for the whole database. When two groups must not see each other's projects, use two databases. A [governed project](#make-a-project-governed) has rights of its own on top, and needs other roles than `icd_editors`.

**4. Turn on TLS on the server**, unless it only serves programs on the same computer. The workbench refuses a connection over the network that is not encrypted. The certificate must be valid for the name people enter as the server.

## Connect

Run **ICD Workbench: Connect to Database**, or press the database button at the top of the side bar. It asks for the server, port, database, user name and password, and then for the project: one that is there, or a new one. A new project is stored on the first **Save**.

- The password goes into the secret storage of your editor. It is never written to a settings file. It is kept for this server, port, database and user name only, so settings that name another server do not get it sent there.
- The rest is kept in the setting `icdWorkbench.postgres`, in the workspace if one is open. To share it with a team through a workspace, take `user` out of the workspace settings, and have everyone put `"icdWorkbench.postgres": { "user": "their name" }` in their own user settings. The editor combines the two.
- To enter a changed password, run the command again.
- To go back to files, run **ICD Workbench: Choose Data Folder**. The project in the database stays as it is.

| Setting | What it is |
|---|---|
| `icdWorkbench.storage` | `folder` (default) or `postgres` |
| `icdWorkbench.postgres` | `host`, `port`, `database`, `user` and `project` |
| `icdWorkbench.postgresEncryption` | `auto` (default): encrypted, except to a server on this computer. `always`: there too. `never`: not encrypted, so anyone on the network can read the data and may get at the password |
| `icdWorkbench.postgresCertificate` | A file with the root certificate, in PEM form, when your organisation issues its own certificates |

The last two can only be set for your computer, not by a workspace. An encrypted connection always checks the certificate, and is given up when the check fails.

No connection is made from a workspace you have not marked as trusted.

### When it does not connect

| Message | What to do |
|---|---|
| The server could not be reached | Check the name, the port and the firewall. If `localhost` does not work, try `127.0.0.1` |
| Does not offer an encrypted connection | Turn on TLS on the server |
| The certificate could not be verified | Set `icdWorkbench.postgresCertificate`, or enter the server by the name that is in its certificate |
| Did not accept the password | Run the command again. After a refusal the workbench does not retry by itself, so that your account is not locked |
| May not read the tables | Step 3 above has not been done for this account. Where a project is governed: it has neither `icd_members` nor `icd_readers` |

## Make a project governed

In a governed project the server checks who commits, approves and releases, by the account each person signs in with. It is protected against changes by users: the administrator of the database is trusted and can change everything. [Who may approve and release](approvals.md) says how approvals work, what is recorded, and that nobody outside has reviewed it yet. It needs PostgreSQL 16 or newer, and accounts that sign in with a password: a session that the server lets in unchecked (`trust` in `pg_hba.conf`) has no rights in it. A project is not made an ordinary one again. **ICD Workbench: Copy Project** makes an ordinary copy.

The steps are for the administrator of the database, unless they name somebody else.

**1. Have the project in the database.** Set it up as above, with the tables made by you. Somebody who edits then stores the project there: by **Copy Project**, or as a new project and **Save**.

**2. Choose the project manager.** This is the account that gives the rights in the project. It must exist and be able to sign in, and it cannot be an administrator of the server. If you are to be the manager too, make a second account for it.

**3. Write the script.** `icd-workbench govern` is part of the [command line tool](cli.md#make-a-project-governed). It connects to nothing. With `--check` the script only tries, and takes everything back at the end:

```sh
icd-workbench govern --project Demo --manager mia --approval Systems --approval Safety --reason "Start of the qualification" --check --out try.sql
psql -X -v ON_ERROR_STOP=1 -h <server> -U <administrator> -d icd -f try.sql
```

When something is not as it has to be, it says what, and nothing is changed.

**4. Govern the project.** Ask everybody to commit and save, and have the database [backed up](operations.md#a-database). Whoever makes the first commit afterwards is noted as the author of all that was not committed before, and nobody else is. Write the script again without `--check`, read it, and run it in the same way. It makes the roles `icd_members` and `icd_readers` where they are not there, and gives `icd_readers` to the manager.

**5. Give each account its role in the database.** `icd_editors` from the steps above is not enough any more: with it alone an edit can be saved, but every commit and every accepted warning is refused.

```sql
grant icd_members to ann;
revoke icd_editors from ann;
grant icd_readers to bob;
```

| Role | For |
|---|---|
| `icd_members` | Editors, and nobody else. It can write in every project of the database that is not governed, and remove it |
| `icd_readers` | Everybody else: who reads, approves, releases or manages |

A person who comes later gets the same: `create role carl login password '...' in role icd_members;`

**6. The project manager gives the rights in the project.** The role in the database alone opens nothing. The manager opens the project, then **Details** in the bar at the top, **Protection, rights and events**, and **Give a right**, for each account: Read, Edit, Approve, Release or Project manager. The account is typed exactly as it signs in. An editor needs both, `icd_members` and the right Edit.

**Until then nobody but the manager sees the project**, whatever they could do before:

- **Connect to Database** does not list it. With no other project in the database, it asks for the name of a new one: press Escape. The name of the governed project is taken, and a save under it is refused.
- Who has it in the settings already gets an empty project, marked **(nothing stored yet)**. That does not mean that it is gone.
- Who has it open reads that the project is gone from the database, or that the account may no longer see it. What is on screen stays, unsaved edits too.

After the right is given, run **Connect to Database** again and choose the project.

| Message | What to do |
|---|---|
| The account may read this project but not change it, at a commit by an editor | The account has the right Edit but not `icd_members`: step 5 |
| Editing needs the right to edit. Ask the project manager | The right Edit in the project is missing: step 6 |
| This account cannot have rights here | Check the spelling, as it signs in. The account must be able to sign in, and an administrator of the database cannot have rights. Neither can an account that may take on the role of one |
| The project holds edits that nobody is noted for, at a commit | The administrator settles that: [Edits that nobody is noted for](#edits-that-nobody-is-noted-for) |
| The database is not set up safely, at an approval or a release | It names what is wrong and who mends it: [Bring the protection up to date](#bring-the-protection-up-to-date) has the usual cases |

An approval, a release or a right that somebody gives while you edit does not disturb your edits, and a commit at the same moment goes through. The commit ends the approvals, as every commit does.

### Bring the protection up to date

The rules that the server holds a governed project to have a form of their own. A later version of ICD Workbench can need a newer one: form 2 takes [flight software variables of discretes](#flight-software-variables-of-discretes) and [lists of names](data-format.md#integrationsymbols) of software endpoints. Form 3 looks at more of what an account can have before something is approved or released. Form 4 can hold a project to a release policy, and can ask for a second check by an account that does nothing else. It also takes [what a project needs by name](#what-a-project-needs), such as how many sources an LRU needs, or which row of a supplier's workbook a value is from. The project manager sets the policy and the second check on **Baselines**, see [A release policy, and a second check](approvals.md#a-release-policy-and-a-second-check). The second check also needs [an account and a program of its own](checker.md). On an older form the screen says so, and a project without a policy goes on as before. Form 5 takes [software as blocks](#software-as-blocks). Until then a governed project takes none: the save says so, and nothing of it is written. A project without blocks goes on as before. Nothing is brought up to date by itself. Where an update is there, the page **Protection, rights and events** says so. The administrator does it, once for the database, from any earlier form:

```sh
icd-workbench govern update --check --out try.sql
psql -X -v ON_ERROR_STOP=1 -h <server> -U <administrator> -d icd -f try.sql
```

Then the same without `--check`. It changes no record, rule, approval or right in a project, and each governed project gets an event for each form.

**When it stops at a project that could not be read afterwards,** nothing was changed, and the versions in use go on. It names each such project and what cannot be read. Somebody who may edit there mends that or takes it out, and commits. Then run it again. For a project that nobody needs any more, write its name into the line `icd_update.may_stay_closed` of the script, as `'["Old rig"]'`. Its records stay, and nobody can open it. The others are brought up to date.

**Look at what it lists.** At the end the script lists for each project what approvals and releases wait for, also with `--check`. No line means that all is well. Most often it is an account that is **above the rules**: one that has a right in the project, and can also do what only an administrator should. The server looks at the account and at every role that it may take on, also by way of another role. An example:

> ann has a right here and is above the rules: it can take on the role dba_group (ann in team, granted by postgres; team in dba_group, granted by postgres), which is a superuser; so can everybody else in the role team. An administrator of the database takes that away, or gives this person a second account for work in the project.

In brackets is the way by which the account comes to the role, step by step, with who granted each. Take away one of these steps, or give ann a second account that is not in `team`: the project manager gives the right to that account and takes it from the first. The commands below are for a superuser. In place of the names in them put those that the list says.

| What it says | What the administrator does |
|---|---|
| It can take on the role dba_group (ann in dba_group, granted by postgres) | `revoke dba_group from ann;` |
| The same with more steps: ann in team, team in dba_group | `revoke team from ann;` takes ann out of the group. `revoke dba_group from team;` takes the role from everybody in it. `revoke dba_group from ann;` changes nothing here, as ann was never given that role itself |
| The step was granted by somebody else, here carl | `revoke dba_group from ann granted by carl;` Without the end it changes nothing |
| It can take on the role pg_read_all_data, by way of a group that many people are in | See [below](#a-group-that-may-read-everything) |
| May set session_replication_role, or another setting | `revoke set on parameter session_replication_role from ann;` Where it says "as everybody may": `revoke set on parameter session_replication_role from public;` |
| May set work_mem for the whole server | `revoke alter system on parameter work_mem from ann;` For both kinds of rights at once: `revoke all on parameter session_replication_role from ann;` |
| May set a setting, granted by carl | `revoke all on parameter session_replication_role from carl cascade;` takes it from carl, and from everybody to whom carl gave it |
| Works with session_replication_role = replica, set for this account | `alter role ann reset session_replication_role;` |
| The same, set for this account in this database | `alter role ann in database icd reset session_replication_role;` |
| The same, set for every account in this database | `alter database icd reset session_replication_role;` |
| The same, set for every account | `alter role all reset session_replication_role;` |
| May write to icd_governed.rights, or to another table of the protection | `revoke all on icd_governed.rights from ann;` With `insert, update, delete` in place of `all`, other rights would stay after a `grant all`. Where it was granted by carl: `revoke all on icd_governed.rights from carl cascade;` |
| May read pg_authid, or another table where the server keeps passwords or values | `revoke all on pg_catalog.pg_authid from ann;` also where the right is to single columns |
| May call a function that reaches files on the server | `revoke all on function pg_catalog.pg_read_file(text) from ann;` with the function as the list names it |
| It is not known who ann with the number 16390 is here | Say whose account it is: [After the restore](operations.md#after-the-restore), step 4. It comes after a move to another server, and when an account got another name or was removed whose work is not released yet |
| carl can take on the account ann, which has a right here (carl in ann, granted by postgres) | `revoke ann from carl;` Otherwise the two names can stand for one person. Where there are more steps, take away one of them, as above. A superuser and an account that can make accounts are not listed |
| It checks here, and a checker can do nothing else | Take away the role or the right that the line names. A right in a project is taken back by its project manager |
| It may check here, and is not named as a checker | `select icd_governed.name_checker('checker', true, 'why');` where it is one. Otherwise the project manager takes the right away |
| The working copy holds edits that nobody is noted for | See [below](#edits-that-nobody-is-noted-for) |

Then look at the list again. An account can have more than one thing of this kind, and the list names one at a time.

**After a right to work without triggers was taken away, or a setting for it, do two more things.** A session that is open keeps what it has set. So end the sessions of that account:

```sql
select pg_terminate_backend(pid) from pg_stat_activity where usename = 'ann';
```

And look at what was edited while the right was there, as the next section says.

#### Edits that nobody is noted for

Nobody approves their own work, and for that the server notes who edits. While the triggers do not run, it notes nobody. So from form 3 on it also counts each edit that it sees, and compares the sum with what is in the working copy. Where they differ, the list says so, and commits, approvals and releases in this project wait. Other edits go on. The administrator finds out who may have made the edits, and names each of them, with a reason:

```sql
select icd_governed.settle(p.id, array['ann'], 'Could work without triggers from 1 to 3 March')
from icd_workbench.projects p where p.name = 'Demo';
```

When it cannot be found out, name everybody who had the right to edit in that time. Those who are named are authors of the next commit, as if the server had noted them, so none of them approves it. An event in the project says who was named, by whom and why. Nothing is changed in the design.

The update itself can find this: where the working copy is not what was last committed, and nobody is noted. That is also so when a project was made governed while it held edits that were not committed, and nobody has edited it since. Name those who worked on it before. The update to form 4 also lists a project that already holds how many independent sources an LRU needs. Name those who entered that. The update to form 5 does the same with one that already holds blocks or types of software, which only SQL can have put there.

**What cannot be found afterwards:**

- Edits from before the update to form 3 that are committed already, and those where somebody else was noted for an edit since the last commit. Where an account that could work without triggers had the right to edit, look at who had it, and at the commits of that time. If in doubt, make a new commit after the update, and have it reviewed by people who had no part in that work.
- An edit that was made and taken back again to the letter. Somebody may have read it, and copied it into an edit of their own.
- Which edit it is, and who made it. The server only knows that there is one.
- Changes to what no commit holds: labels, the marks of who last changed a record, software endpoints, bindings and configurations.
- Anything that an administrator changed who knows how the protection works.

#### A group that may read everything

With `pg_read_all_data` an account can read every table, also those where the server keeps the passwords of all accounts, in a form that lets somebody try them out. Whoever finds one can sign in as that person, and approve in their name. So the role is above the rules. Given to a group, for example for reports, it stops **every project in which anybody of that group has a right**, and the list names each person, with "so can everybody else in the role". This is meant so, and no fault in the account that is named. Give the role to an account that only makes the reports, and take it from the group: `revoke pg_read_all_data from icd_readers;`

#### See the list again

At any time, as the administrator:

```sql
select p.name, f from icd_workbench.projects p join icd_governed.projects g on g.project_id = p.id cross join lateral icd_governed.faults(p.id) f;
```

**Until it is mended nothing new is approved or released in that project.** Reading and editing go on, and so do commits, unless there are edits that nobody is noted for. No approval is taken away: those that count go on counting, and a release goes through on them afterwards. That is also so for an approval which the listed account gave. The project manager decides whether it should stand, and can take it back with a reason.

**A project whose number did not come from the server.** Projects get their numbers from the server, one after the other. Where a governed project has a higher one, because somebody chose it, the update has the server go on after it. Where the number is so high that few are left, the script stops and says which project it is. Copy it into another database with **Copy Project**, and govern the copy there. This database goes on in the form it has.

**Projects may stay open.** The script waits for saves that are under way, and whoever saves while it runs waits for a moment. Ask everybody to save first all the same: a window with an older version then says that the project is governed by newer rules, and unsaved edits in it come back only after the workbench was updated. When the script stops for any reason, nothing of it is kept, and it can be run again. A second run says that all is up to date, and a form that ICD Workbench never made is refused.

**Afterwards versions that know only the forms before no longer open the governed projects of this database**, so everybody who works on them updates first. Until it is done, all other work in a governed project goes on as before.

### Export the audit history

Everybody with a right in a governed project can write its records to a file, with the [command line tool](cli.md#export-the-audit-history-of-a-governed-project). It reads the database and changes nothing. The administrator installs nothing for it. **Export the audit history** on the page **Protection** writes the same JSON file.

```sh
read -rs ICD_WORKBENCH_PASSWORD && export ICD_WORKBENCH_PASSWORD
icd-workbench govern history Demo --database postgresql://bob@db.example.org/icd --out demo-audit.json
icd-workbench govern history Demo --database postgresql://bob@db.example.org/icd --out demo-audit.csv --format csv
icd-workbench govern verify demo-audit.json --database postgresql://bob@db.example.org/icd --control <number>
```

**Keeping it.** Export at fixed times, and at each release. Keep the JSON file and its control number where the administrator of the database cannot change them: a signed message, the document system of your organisation, a Git repository of others, or your customer. Each export holds the whole history, so the newest one is enough to read. Older ones show whether anything was changed since. The files of each release also hold the number and sum of the last event, so keep those outside the database too: [Hold the history against a release](cli.md#hold-the-history-against-a-release).

**After a restore**, run `govern verify` with the last export. Events that the backup did not hold are listed as not in the database. On another server nobody has rights until the administrator has given them again, so nobody can export or compare before that.

**Retention.** The database keeps every record for as long as it holds the project. ICD Workbench removes none, and users cannot. How long the records and the exports are kept is for your organisation to decide. Both hold the names of accounts, which are personal data.

## Copy a project in and out

Run **ICD Workbench: Copy Project** from the command palette, or from the **...** menu of the side bar. It copies the project that is open to a folder or to a database, with all commits, baselines, decisions and approvals, and with its software endpoints, signal bindings and configurations.

- Every record keeps the name of who last changed it. Copying changes none of them, so your name is not put on any. Like every save it needs a name all the same, and asks for one if you have not given it. In a database, `saved_by` in `projects` shows the account that made the copy.
- It copies what is stored, so save first. It does not start while there are unsaved changes.
- It never writes over a project. The folder must hold no ICD data, and the name in the database must be new.
- It reads the copy back and compares it with the original before it says that it is done.
- The workbench goes on with the original unless you press **Use the copy**. From then on the two are separate: a change to one does not reach the other.

A value that this version does not know, for example from a newer version, is copied too, and named. In a folder it goes into `project.json`.

## When two people save

Nobody's work is overwritten without their knowing.

1. Ann and Bob both have the project open. Ann saves.
2. Bob's workbench looks for changes every five seconds. If Bob has no unsaved edits, it shows Ann's version. If he has, the two are combined.
3. If Bob saves before that, and they changed different things, his save goes on top of hers. Both are stored, and Bob does not save again. The bar says who stored what meanwhile, with a link to it, and names each record that both edited.
4. Where both changed the same value, nothing is written. Bob sees both side by side, chooses, and saves again. The same holds where the two do not fit together, such as one name for two LRUs: the bar says what it is.
5. A commit or a release by Bob stops, as he has not seen what Ann stored. He looks at it and tries again. Commits of both are kept. Where Bob's commit now holds something else than he committed, or something refers to a record that Ann removed, a note names it.

The same holds for [software endpoints, signal bindings and configurations](data-format.md#integration): two people who change different bindings both get their save through, and where both changed one binding, it is named and Bob chooses.

A save is one transaction: all of it is stored, or none. It writes only the records that you changed. If the connection breaks at the very moment a save is confirmed, the workbench cannot know which of the two happened, and says so. Save again: if it was stored after all, nothing is written twice.

A change made with SQL counts like one by another person. It is noticed, and not written over.

If the database cannot be reached, the last version read stays on screen, you are told once, and your edits stay in the workbench. They can be saved when the database is back.

## Back up

Have the database backed up by whoever runs the server, and try once that a backup can be restored. **[Running it](operations.md#back-up)** has the commands, how to bring back one project or the whole database, and what to do after a fault. A database with [governed projects](#make-a-project-governed) needs [more steps](operations.md#a-database-with-governed-projects): the administrator does them, writes down the last sums, and says after a restore on another server whose accounts they are. Until then nobody can approve or release.

For a copy that can be read without a database, copy the project to a folder and commit that folder to Git.

## Ask questions with SQL

Everything is in the schema `icd_workbench`. Each collection has a table with one row per record, and each row has a `project_id`, which is in `projects`.

| Table or view | Holds |
|---|---|
| `projects` | Name of each project, and who saved it last, and when |
| `signals`, `subsystems`, `definition_revisions`, `interface_revisions`, `messages`, `subscriptions`, `published_messages`, `message_signals`, `routing` | The Logical Layer. `messages` has a row for each message of each LRU that publishes it, and `published_messages` adds its name and content. `subscriptions` has a row for each receiver, and `routing` one for each message and LRU, publishers too |
| `devices`, `device_types`, `ports`, `buses`, `bus_types`, `realizations`, `frames`, `frame_fields`, `discrete_links`, `connectors`, `connector_types` | The Physical Layer |
| `software_mappings`, `sampling_methods` | Software variables, and the project's own sampling methods |
| `history`, `baselines`, `dispositions`, `approval_records` | Commits, releases, accepted warnings, approvals |
| `last_changed` | Who last changed each record, and when. `record` is the collection and the key, such as `signals/ICD-SIG-0611` |
| `integration_records` | Software endpoints, signal bindings, configurations and lists of names, one row for each: `kind` is `target`, `signalBinding`, `configuration` or `symbolList`, `id` is its ID and `data` the record. A row of kind `format` says which form they are in: 1, 2 from the first signal binding with a physical path on, or 3 while an endpoint has a list of names (here it goes back when the last list is removed), as in [a folder](data-format.md#integrationintegrationjson). They are no part of a commit or baseline. A governed project takes a list of names once its [protection is of form 2](#bring-the-protection-up-to-date), as versions from 0.0.31 set it up. Whoever may edit the project may change it, it ends no approval, and it can have 20,000,000 characters as it is stored, some 200,000 names The table is there once something was stored in it, or the tables were updated |
| `project_parts` | What is left, one value per row: labels, the design as last committed, and others |
| `meta` | The form of the tables |

`published_messages`, `message_signals`, `routing`, `ports`, `frames` and `frame_fields` are views that unfold lists inside records and put together what belongs together. `frames` has each frame as it is sent: what the LRU sets for itself, and otherwise what the definition says. For most questions the views are the better choice.

In `definition_revisions` and `interface_revisions`, `data` holds the revision under `revision`, and in `of` the ID of the definition or description it belongs to. `message_roles` holds the roles of projects that nobody has saved since format 4, and is empty after that. The views read both.

In each table, `data` is the whole record, in the form that [the data format](data-format.md) describes. The columns after it are read out of `data` by the database, for the fields that are asked for most. Any other field can be read with `data ->> 'fieldName'`.

Records refer to an LRU or a bus by its ID, such as `ICD-DEV-0004`, so that its name can change. `devices` and `buses` have both, and their `code`, which is what requirement IDs call them. How those IDs are made is the value `requirementIds` in `project_parts`. Of the views, `routing` has `device_name` beside `device`, `frames` has `bus_name` beside `bus`, and `ports` has both. A project that nobody has saved since the tables were updated still refers by name: the columns that end in `_name` are right for it too, but in `devices` its name is in `id`.

Which signals reach FCC-A, on which bus, and how often:

```sql
select s.name, f.bus_name, f.rate_hz
from icd_workbench.projects p
join icd_workbench.routing r on r.project_id = p.id and r.device_name = 'FCC-A' and r.role = 'S'
join icd_workbench.message_signals m on m.project_id = p.id and m.message_id = r.message_id
join icd_workbench.signals s on s.project_id = p.id and s.id = m.signal_id
join icd_workbench.frames f on f.project_id = p.id and f.message_id = r.message_id
where p.name = 'Demo'
order by s.name, f.bus_name;
```

Make changes in the workbench, not with SQL: the database does not check that a record makes sense. If a record is damaged, the workbench names it and does not open the project. Two things can only be done with SQL:

```sql
update icd_workbench.projects set name = 'New name' where name = 'Old name';
delete from icd_workbench.projects where name = 'New name';
```

The second removes the project for good, with its commits and baselines. Users can neither rename nor remove a [governed project](#make-a-project-governed).

## Versions

The tables carry a version number in `meta`, and each project one in `projects`. A workbench that is older than either leaves the data alone and says so. When a newer workbench needs newer tables, **ICD Workbench: Connect to Database** offers to update them. This needs the account that created the tables. An administrator does not do it in place of another account, as what that account left on the tables would run with the rights of the administrator. **Show the SQL** gives the statements to run by hand. Everyone has to update the extension then, so back up first and agree on a time.

Software endpoints, signal bindings and configurations came with form 4 of the tables. A database in form 3, from version 0.0.26 or 0.0.27, is opened and saved to as before, by old and new versions alike, until form 4 is needed:

- The first save that holds software endpoints, bindings or configurations says so, and on **Convert and save** adds the table in the same step. This needs the account that created the tables. Another account is told that nothing was written.
- That account can also add the table beforehand: **ICD Workbench: Connect to Database**, **Update the tables**. **Not now** leaves the database as it is.

After that, versions before this one do not open any project in the database. They say that the tables are from a newer version, and neither read nor write. So nothing is lost or written over by them.

| Tables | Needed since | What the update does |
|---|---|---|
| 1 | 0.0.18 | |
| 2 | The version after 0.0.18 | Adds the columns `name` and `code`, and the names in `routing`, `ports` and `frames`. No stored record is changed, and the rights that were given stay |
| 3 | The version after 0.0.22 | Adds the tables `definition_revisions`, `interface_revisions` and `subscriptions`, with the rights that `messages` has, the view `published_messages`, and the columns `definition_revision` and `publisher` of `messages`. `routing`, `message_signals` and `frames` keep their columns. No stored record is changed. **From then on, older versions are shut out of every project in the database** |

### Units and paths of flight software variables

A flight software variable can have a [`unit`](data-format.md#software-mapping). The tables do not change for it: `software_mappings` has it in `data`, to be read with `data ->> 'unit'`. But a version that does not know the unit would take such a variable to be in the unit of the ICD. The same goes for the physical path of a variable, `frameId` and `port`, and for the mark `unassigned`: two variables for two paths would be one value to it. So:

- The first save of a project in which a variable, a commit or a release has such a unit, path or mark asks first. On **Convert and save** the number of this one project goes from 4 to 5, and versions 0.0.28 and earlier refuse it from then on, and leave it alone. On no, nothing is written.
- A project without any of these stays at 4, and older versions go on opening it, as far as the tables let them.
- The number does not go back when it is taken out again, as a commit or a release may hold it.

### Flight software variables of discretes

A flight software variable can be one of a [discrete](data-format.md#software-mapping). The tables do not change for it: in `software_mappings` its `signal_id`, `type` and `requirement` are null, and the discrete is `data ->> 'discreteId'`. Queries of your own that join on `signal_id` leave it out.

- The first save of a project with one of them asks first. On **Convert and save** the number of this one project goes to 6, and versions 0.0.30 and earlier refuse it from then on, and leave it alone. On no, nothing is written. Every other project stays at its number.
- The number does not go back.
- In a governed project the server has to take such a variable too. A database that was set up for governed projects by version 0.0.30 refuses it: nothing is written, and the message asks for the administrator, who [brings the protection up to date](#bring-the-protection-up-to-date).

### What a project needs

From number 7 on, a project says by name what is in it that earlier versions do not know. The names are the value `needs` in `project_parts`, the same as [`needs` in a folder](data-format.md#version-7). Today there are five. `release-policy` is for a project with a [release policy](data-format.md#release-policyjson), which is the value `releasePolicy` in `project_parts`. `supplier-source` is for one with a [supplier sheet](data-format.md#supplier-sheet) in a description. `sources` is for one that says [how many independent sources](data-format.md#sourceneeds) an LRU needs, which is the value `sourceNeeds` there. `shared-hardware` is for one whose descriptions say what the [hardware](data-format.md#hardware) of several LRUs is. `software-blocks` is for one with [software as blocks](#software-as-blocks). The tables do not change for them.

Where a connector is one of a description, the columns `type` and `gender` of `connectors` are empty, and the record has a `use`. A query for them has to read the description in `interfaces` as well.

- The first save of a project with one asks first. On **Convert and save** the number of this one project goes to 7, and versions 0.0.30 and earlier refuse it from then on, and leave it alone. On no, nothing is written. Every other project stays at its number.
- A version that does not know one of the names says so and leaves the project alone. It does not lock the project for that either.
- Neither the number nor the list goes back.
- An ordinary save does not change the policy of a [governed project](#make-a-project-governed): nothing is written, and the message says so.

### Software as blocks

The blocks of software of a project are four values in `project_parts`, each there only when the project has something of it: `blocks`, `blockTypes`, `blockPlaces` with where each is drawn, and `blockSettings`. They are the same records as in [the files of a folder](data-format.md), in one list each. There is no table for them. A query takes the list apart:

```sql
select b ->> 'id' as id, b ->> 'name' as name, b ->> 'rateHz' as rate
from icd_workbench.project_parts x
join icd_workbench.projects p on p.id = x.project_id
cross join lateral json_array_elements(x.value) b
where p.name = 'ICD' and x.name = 'blocks';
```

- People who change different blocks at the same time both save, as with every other record. On one value of one block the second is asked.
- In a [governed project](#make-a-project-governed) blocks and types are part of the design: whoever changes one is an author, and a commit of it ends the approvals. `blockPlaces` and `blockSettings` need the right to edit too. They are in no commit, make nobody an author and end no approval.
- An element of a logic block that comes with a later version has a name of its own in `needs`, which begins with `logic-element-`. Form 5 takes each of these, so a new element needs no update of the protection.
- Who last changed a block, a type or a setting, and when, is a row of `last_changed` each, such as `blocks/ICD-BLK-100003`, as for every other record. In a folder that is in `people.json`. So two people who change two blocks do not meet there either. Moving a block on a diagram changes no mark.
- A governed project needs [form 5 of the protection](#bring-the-protection-up-to-date) for them.
- A commit in a governed project has every list of them in the order of its IDs, and no empty list of blocks or types, as the workbench writes it. The server refuses another one, as its checksum would be another.
- Each of the four is written as a whole, and only when something in it changed. Measured on 1 January 2027 with 2,000 blocks (1.7 MB) on the embedded engine of the tests, on a busy computer: a change of one block took less than 0.1 seconds, and about 1 second in a governed project, where the server reads all of them again.

### Format 4

After the update, each project is brought to format 4 by its next save. There is no format 3 in a database: that one is about the files of a folder, and a commit and a release had a row each here before. Queries of your own that compare `device` or `bus` with a name have to use `device_name` or `bus_name` from then on.
