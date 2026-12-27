# Running it: platforms, upgrades, backup and recovery

For whoever looks after the ICD data of a team. The commands for backup and restore are run by the tests as they are written (`test/operations.test.ts`, and `test/governed/restore.test.ts` for governed projects), against a real Git and real PostgreSQL servers of versions 16, 17 and 18.

This is evaluation software. Keep a backup that does not depend on it, and check any result you base a decision on by other means.

## Where it has been run

| | VS Code 1.85.0, the oldest supported | Current VS Code | Unit and storage tests |
|---|---|---|---|
| Windows Server 2025, x64 | yes | 1.151.1 | yes |
| macOS 26, Apple silicon | yes | 1.151.1 | yes |
| Ubuntu, x64 | yes | 1.151.1 | yes, also with real PostgreSQL servers |

Last run on 24 December 2026, with version 0.0.22 and the changes after it. CI repeats it for every change. In the editor the smoke test installs the package, opens a folder, uses the commands by keyboard, opens every screen, edits, saves, and reloads the window.

Not verified, so not claimed:

- **Positron.** Downloading it means accepting its licence agreement and privacy policy, which a person has to do. The job in `.github/workflows/positron.yml` is started by hand for that reason, and has not been run yet.
- Windows 10 and 11 themselves (Windows Server 2025 has the same basis as 11), Intel Macs, and any system on ARM other than macOS.
- Folders on a network drive or kept in step by a cloud service, and remote windows such as WSL, SSH and containers.
- PostgreSQL versions other than 16, 17 and 18. The whole set of tests runs on 17, and the storage tests on 16 and 18 too.
- Screen readers.

## Upgrade

A newer version may store the data in a newer form, which older ones do not open: see [Data formats](install.md#data-formats). So everybody on a project upgrades at the same time.

1. Have everybody save, and `git push` or close the workbench. Merge the open Git branches first, with the version you have: [the data format](data-format.md#version-5) says why.
2. [Back up](#back-up).
3. [Install](install.md#install) the new version on every computer, and reload the window.
4. With a database only: one person, with the account that made the tables, runs **ICD Workbench: Connect to Database** and lets it bring the tables up to date.
5. One person opens the project, and looks at **Checks**, **Changes** and **Baselines**. Opening does not write anything.
6. The same person makes an edit and saves. The workbench asks, and that save writes the new form. It takes seconds, or a minute or more for a very large project. Leave the editor open until it is done. Then `git add --all .`, `git commit` and push, as some of the files are new.
7. Everybody else pulls, and goes on.

| Written by | Format | Opened and upgraded by this version |
|---|---|---|
| 0.0.10 to 0.0.14 | none | yes. Commits could not be made then, so there are none to keep |
| 0.0.15 | none | yes, with its commits and releases |
| 0.0.16, 0.0.18 | 1 | yes, with its commits and releases |
| 0.0.20 to 0.0.23 | 2 | yes, with its commits and releases |
| 0.0.24 to 0.0.28 | 4 | yes, with its commits, releases and approvals, and with software endpoints, bindings and configurations |

Tried with folders that the code of 0.0.10, 0.0.12, 0.0.15, 0.0.16, 0.0.18, 0.0.20, 0.0.22, 0.0.24 and 0.0.27 wrote, and with the first save stopped at every file it writes or removes. Each time the next opening gave the whole old folder or the whole new one. The versions between them write the files with the same code as the one before. Versions before 0.0.10 have not been tried.

### What an older version does with upgraded data

| Version | A folder in format 5, the present one | A folder in format 4 | A folder in format 2 |
|---|---|---|---|
| 0.0.10 to 0.0.14 | Says that `messages.json` is missing, and writes nothing | The same | Refuses it, and writes nothing |
| **0.0.15** | Says that `messages.json` is missing, and writes nothing | The same | **May open it, and damage it on save. Take this version off every computer** |
| 0.0.16, 0.0.18 | Refuses it, names the format, and writes nothing | The same | The same |
| 0.0.20 to 0.0.23 | Refuses it, names the format, and writes nothing | The same | Opens it |
| 0.0.24 to 0.0.28 | Refuses it, names the format, and writes nothing | Opens it | Opens it, and converts it on the next save, after asking |

Versions from 0.0.15 on also write nothing when someone converts the folder while they have it open with edits. What was not saved then has to be entered again. Versions before that have not been tried in this case: close them first.

Software endpoints, signal bindings and configurations have a format of their own, in `integration/integration.json`. It becomes 2 with the first save of a signal binding that says its physical path. Versions 0.0.25 to 0.0.28 then leave those files as they are, and 0.0.27 and 0.0.28 say that they are from a newer version and show no software endpoints. Tried with 0.0.28.

### Going back

[Go back to an older version](install.md#go-back-to-an-older-version) has the steps. They need the backup from before the upgrade.

## Back up

### A folder

Keep the folder in a Git repository of its own, with `.icd-*` in its `.gitignore`, and push it to a server that is backed up. Save in the workbench first. Then, in the data folder:

```sh
git add --all .
git commit --message="Before the upgrade"
```

Without Git: close the workbench, and copy the whole folder.

### A database

This writes the whole database `icd` to one file. Use the account that created the tables, or with a governed project an administrator of the server. The rights in [database.md](database.md) are not enough for it. People can go on working meanwhile: the file holds the state at the start.

```sh
pg_dump --host=db.example.com --username=postgres --format=custom --file=icd.dump icd
```

The accounts are not in that file. Whoever runs the server backs them up with this. The file holds the passwords as the server keeps them, so keep it as safe as passwords.

```sh
pg_dumpall --host=db.example.com --username=postgres --roles-only --file=accounts.sql
```

If the database has a [governed project](database.md#make-a-project-governed), [write down its last sums](#before-the-backup) first.

**ICD Workbench: Copy Project** also copies one project to a folder that you can keep in Git.

A backup counts once it has been restored. Try the steps below on a copy, before you need them.

## Restore

### A folder

1. Close the workbench everywhere it has this folder open. [Unsaved edits](#edits-that-are-not-saved) are not in any backup.
2. Look for `.icd-journal.json` in the folder. If it is there, a save was interrupted. Move it out of the folder. Otherwise that save may be finished over what you restore.
3. Find the commit to go back to with `git log`, and bring its files back. Here it is the last one. The first command is needed too: with it, the second also takes away the files that were added since. A folder with files of two formats does not open.

```sh
git add --all .
git restore --source=HEAD --staged --worktree .
```

4. Open the workbench. Look at **Checks** and at the last commits in **Changes**.
5. If the version restored is not the last one, `git commit` it, so that the others get it too.

Without Git: move the damaged folder away, and put the whole copy in its place. Do not copy single files into it, unless the workbench names one as damaged.

### One project of a database

The backup is restored beside the database in use, so nobody has to stop.

```sh
createdb --host=db.example.com --username=postgres --template=template0 --encoding=UTF8 icd_restored
pg_restore --host=db.example.com --username=postgres --exit-on-error --dbname=icd_restored icd.dump
```

1. Connect to `icd_restored` with **ICD Workbench: Connect to Database**, choose the project, and look at it.
2. Copy it with **ICD Workbench: Copy Project** into the database in use, under a new name, or to a folder. It is never copied over a project that is there.
3. Remove `icd_restored` when it is no longer needed.

### A whole database

**This replaces everything in `icd`, every project in it.** Have everybody close the workbench first: while someone is connected, it fails and changes nothing.

```sh
pg_restore --host=db.example.com --username=postgres --create --clean --if-exists --exit-on-error --dbname=postgres icd.dump
```

On another server, make the accounts first, with the file from [the backup](#a-database):

```sh
psql -X --host=db.example.com --username=postgres --dbname=postgres --file=accounts.sql
```

- It says that the role `postgres` is there already. Any other error needs a look.
- Afterwards every account has the password and the roles that it had on the old server, `postgres` too. That also changes an account of the same name that was on this server before. On a server that is used for something else, take only the lines of the accounts that you need out of the file.
- Without the accounts the restore stops with `role "..." does not exist`. Then remove the database, make the accounts, and begin again.

When a restore stops for any reason, nobody can use what is there, as the rights are given at the very end. Remove that database and restore again.

### A database with governed projects

An administrator of the server does this. It was tried with PostgreSQL 16.16 and 18.7 on macOS, and from 16.16 to 18.7: one database beside the one in use, in its place, and on another server; a whole server with `pg_dumpall`; and a copy of the files of a server with `pg_basebackup`. The tests repeat the first three. **A service that runs the database for you was not tried**, and neither was an administrator who is not a superuser. There the tools may not be allowed to do the same: try it before you rely on it.

An account that works in a project cannot make a backup. `pg_dump` stops with an error at rows or numbers that it may not see. It leaves a file all the same: a file of a run that ended with an error is no backup.

#### Before the backup

With `psql`, connected to `icd`:

```sql
select 'the protection' as name, m.format as number, case when m.shape = icd_governed.shape() then 'as it was set up' else 'CHANGED' end as sum from icd_governed.meta m
union all select 'its functions', count(*), encode(sha256(convert_to(string_agg(pg_get_functiondef(f.oid), '' order by f.proname collate "C", pg_get_function_identity_arguments(f.oid) collate "C"), 'UTF8')), 'hex')
  from pg_catalog.pg_proc f where f.pronamespace = 'icd_governed'::regnamespace
union all select p.name, g.events, g.last_sum from icd_governed.projects g join icd_workbench.projects p on p.id = g.project_id
order by name;
```

- It gives the number and the sum of the last event of each governed project. Keep them with the backup, and also somewhere that the administrators of the database cannot reach. Do the same after each release: only with a sum from after the backup can you see later that events are missing.
- If the line **the protection** says **CHANGED**, find out why before anything else. A backup keeps that change.

Then [back up](#a-database) the database and the accounts.

#### After the restore

1. Run the statement from above again, connected to the restored database. The lines **the protection** and **its functions** have to be as before the backup. If one is not, stop, and find out what is different before anything else. Do not set the protection up again to make the line go away: that would take what was changed for what is right. The projects have the sums from when the backup was made.
2. See whose rights do not count, and what approvals and releases wait for:

```sql
select p.name as project, r.login as account, r.what as may, r.role as approval, a.oid is not null as is_there
from icd_governed.rights r join icd_workbench.projects p on p.id = r.project_id left join pg_catalog.pg_roles a on a.rolname = r.login
where a.oid is distinct from r.login_id order by 1, 2, 3, 4;
```

```sql
select p.name as project, f as waits_for from icd_workbench.projects p join icd_governed.projects g on g.project_id = p.id cross join lateral icd_governed.faults(p.id) f order by 1, 2;
```

   A right belongs to the name and the internal number of an account. On another server every account has another number, so there the first lists all of them, and nobody sees a governed project. On the same server it lists accounts that were removed or made again since the backup. **Whoever only has the same name, or the same number, gets nothing.** If neither lists anything, go on with step 5. Do step 3 only when the first lists something, and step 4 only when the second names authors.

3. Confirm the rights of the project managers. Give each by its name as the first list has it, with the name that the same person has here, which can be another one: `{"mia": "maria"}`. Name only accounts of which you know whose they are. This gives nothing yet, and shows what it would give:

```sql
begin;
create temporary table given on commit drop as
  select r.project_id, n.was, r.login_id::bigint as was_number, n.here, a.oid::bigint as number, r.what, r.role
  from json_each_text('{"mia": "mia"}') n (was, here) left join icd_governed.rights r on r.login = n.was left join pg_catalog.pg_roles a on a.rolname = n.here
  where (r.login, r.login_id) is distinct from (a.rolname, a.oid) or a.oid is null;
select p.name as project, g.was, g.here, g.number, g.what as may, g.role as approval from given g left join icd_workbench.projects p on p.id = g.project_id order by 1, 2, 5, 6;
```

   A line without a project or a number is a name that is not there. Is each line right? Then give the rights, in the same session. Otherwise write `rollback;` and begin again.

```sql
do $$
declare
  g record;
begin
  if exists (select from given where number is null or project_id is null) then raise exception 'There is no such right or account: %. Nothing was changed.', (select string_agg(distinct was || ' as ' || coalesce(here, 'nobody'), ', ') from given where number is null or project_id is null); end if;
  perform from icd_governed.projects where project_id in (select project_id from given) order by project_id for update;
  delete from icd_governed.rights r using given d where r.project_id = d.project_id and r.login = d.was and r.what = d.what and r.role = d.role;
  for g in select * from given order by project_id, here, what, role loop
    if g.was <> g.here then
      perform icd_governed.take(g.project_id);
      perform icd_governed.record(g.project_id, 'right', json_build_object('to', g.was, 'toId', g.was_number, 'right', g.what, 'role', g.role, 'given', false, 'reason', 'Restored from the backup of 27 December 2026'));
    end if;
    insert into icd_governed.rights (project_id, login, login_id, what, role) values (g.project_id, g.here, g.number::oid, g.what, g.role)
      on conflict (project_id, login, what, role) do update set login_id = excluded.login_id;
    perform icd_governed.take(g.project_id);
    perform icd_governed.record(g.project_id, 'right', json_build_object('to', g.here, 'toId', g.number, 'right', g.what, 'role', g.role, 'given', true, 'reason', 'Restored from the backup of 27 December 2026'));
  end loop;
end $$;
commit;
```

   When a name is not there, this refuses, and nothing is changed. Each right that it gives is an event in its project, and so is the end of one under an old name. Other projects get none. Then the project manager opens the project, **Details**, **Protection, rights and events**. For each other account they give its rights again, or take the old ones away. Until then nobody can approve or release, and the page names the accounts.

   An account that checks projects for a second time needs one more step, as it is named for the whole database: `select icd_governed.name_checker('checker', true, 'Restored');`. Do it before the project manager gives it the right to check again. Its checks from before no longer count on another server, so let it run again.

4. Say whose accounts the authors have. Nobody approves their own work, and the server knows whoever wrote what is not released yet by a name together with a number. Where no account here has both, approvals and releases of that project wait. Saving, committing and reading go on. The second list of step 2 has a line for each such author. It also says who has that name here, and who has that number. **That is a help and no answer**: on another server either can belong to somebody else. Find out who it was, and give the name that this person has here:

```sql
select * from icd_governed.confirm('[{"name": "ann", "number": 16390, "is": "anna"}]', 'Restored from the backup of 27 December 2026');
```

   Two people can have had one name after each other. Then there are two lines with two numbers, and each gets its own answer. An answer settles what was written before it. When the same name and number are recorded again later, it is asked again, as they can be those of somebody else. For somebody who has no account any more, write `null` without quotes, and name the accounts here that have the name or the number, as those of other people: `{"name": "ann", "number": 16390, "is": null, "others": ["zoe"]}`. The statement refuses while one is missing, and says which. You see the authors before and after, and each project concerned gets an event with the answers and the reason. No right is changed.

   An answer can be given again when it was wrong. That is one more event. The account that was named first goes on counting as an author until the next release. When nobody is left who may approve, the project manager gives that right to one more person.

5. With the account of somebody who may read the project, not that of the administrator, look for faults. Put in the newest number and sum that you kept, also when they are from after the backup:

```sql
select icd_governed.problems(id) from icd_workbench.projects where name = 'Demo';
select icd_governed.verify(id, 14, 'the sum of event 14') from icd_workbench.projects where name = 'Demo';
```

   Nothing is as it should be when either gives a line. **Event 14 is not the one that was exported** means that events up to that one were lost: what was committed, approved or released after the backup is gone.

This is for form 3 of the protection and later. In a database of form 1 or 2, the line **the protection** says **CHANGED** after every `pg_restore`, as the server then writes a few of the definitions in another way. Compare **its functions**, and look at the rights yourself. Then [bring the protection up to date](database.md#bring-the-protection-up-to-date): the script stops there and asks for `select icd_governed.protect();` first. After that, go on with step 2.

What to know:

- **What was taken away after the backup is back**: rights, approvals, and the use of a label that a lost release had. The project manager compares the rights with what they should be.
- **On another server, approvals and second checks from before no longer count** for the next release, also of accounts whose rights were confirmed. They are given again. Releases, commits and events stay to the letter.
- **While a restore runs** nobody can use the database. The rights are given at the very end, when everything that guards the records is there. So the same holds after a restore that stopped in the middle.
- **In a database beside the one in use** the same accounts have the same rights, and could approve and release there. Let nobody else connect: `revoke connect on database icd_restored from public;`. Remove it when you are done. A right to connect that you gave or took for `icd` does not come along: `createdb` makes a database that every account can connect to.
- **A governed project is not put back by itself.** **ICD Workbench: Copy Project** makes an ordinary copy of it. To go back, restore the whole database.
- **A copy of all files of the server** (`pg_basebackup`) keeps the numbers of the accounts and the sum of the protection. There is nothing to confirm, but do step 5.

## Edits that are not saved

The workbench writes them to this computer about half a second after you stop, and every few seconds while you go on. With a very large project it takes a little longer. When the window is reloaded, closed with the editor, or ends in a crash, what was written is still there. What you did in the last moment may not be.

The next time you open the project, you are asked:

- **Restore** puts them back in the workbench, still unsaved. When the project has changed since, the two are combined, and you choose where both changed the same value.
- **Discard** gives them up.
- **Cancel** keeps them, and asks again the next time.

Good to know:

- A commit and a release, also of a revision, are never among them. They are stored at once. When the window ends during that, the edits they were made on are offered, and the commit is there if it was stored.
- They are in the storage that the editor has for the extension and this workspace, in a folder `unsaved`. They are never in the data folder, so Git does not see them. **They are on this computer only, and are not a backup.** Open the project in the same workspace to be asked.
- Next to the edits is a copy of the project that they were made on, not encrypted, also when the project is in a database. The files hold no password, and no name of the server or its user. Both go when you save or discard.
- A window does not offer what another open window is still working on.
- A newer version of the extension may keep them in a way that an older one cannot read. The older one says so, and leaves them.
- When they cannot be written, for example because the disk is full, the workbench says so.

## A large folder opens in two steps

Reading a folder with tens of thousands of files takes seconds. When it took longer than one second, the workbench keeps a picture of the project on this computer. The next time it shows that at once, and reads the folder behind it. The bar at the top says **Checking the folder. This is how it was last time**.

- You can look around and begin to edit. Save, commit, release, copy and export wait until the folder has been read.
- What changed in the folder since then is taken in, and combined with your edits as when somebody else saves.
- When the folder cannot be read, the picture stays, with the reason, and nothing can be saved from it.
- There is no picture for a database, a folder in an older format, or one with an interrupted save or an unfinished Git merge. When there are unsaved edits to put back, the folder is read first.
- It is one file for each folder, in a folder `pictures` beside `unsaved`. **It holds the whole project, not encrypted.** It goes after 30 days without use, and all of them together take no more than 300 MB. You can delete it at any time: the next opening is only slower.

## When something goes wrong

| What you see | What happened | What to do |
|---|---|---|
| The editor or the computer stopped during a save | Nothing is lost that was saved before | Open the project again. The save is finished, or was never begun. Then look whether your last edits are there |
| "An earlier save was interrupted and ... has been changed since" | Something else, such as a checkout, wrote to the files before the save could be finished | The files are as that program left them. What the save held is in `.icd-journal-unused-<time>.txt`. Enter what you still need again, and delete that file |
| "... could not be written ... The stored files are as they were" | The disk is full, or the file may not be written, or another program kept it open | Mend that and save again. Your edits are still on screen |
| "Another program keeps changing the files" | An editor, a script or a program that keeps folders in step wrote to the same files again and again while you saved. Nothing of theirs was overwritten | Save again when it has finished. The message names a file. If no program is at work there, look for a file with that name in small letters: on a Mac and on Windows it is in the way. A script that writes more than one file [should hold the lock](data-format.md#other-files-in-the-folder) |
| "Another program is saving to this folder" | Another window or computer has been saving for more than ten seconds, or one stopped while it did | Save again. A lock left behind is removed after half a minute |
| "Saved. Ben stored changes meanwhile" | Someone else saved first, and edited other things. Both are stored | Nothing. **See what changed** leads to their edits. A line below says when you both edited one record |
| "Nothing was saved yet", with "Save again to store your edits" or "because the two versions do not fit together" | Someone else saved first, and the two versions do not go together by themselves. Nothing was overwritten | Choose where both changed the same value. Mend what the bar names, such as one name for two LRUs. Then save again |
| "The folder was taken over by another program in the middle of this save" | The computer slept, or stopped answering, for more than half a minute while it saved, and somebody else saved | Look at what is stored now. Save again if your edits are not in it |
| "... holds a Git merge that is not finished" | Git stopped at a conflict | Settle it in the files the message names, or `git merge --abort` |
| "project.json says that the folder is in format ..., but ... are from a later one", or files of an older format are named | Files of two formats are mixed, as after half a restore or a merge of a branch from before the upgrade | Restore with both commands above, or undo the merge (`git merge --abort`), open the older branch with this version, change any value and change it back, such as the description of a signal, press **Save**, and merge again. See [format 5](data-format.md#version-5), and for older folders [format 4](data-format.md#version-4) |
| "The data is in format ..., written by a newer version" | Someone has upgraded | Upgrade too. Nothing was written |
| A file "is not valid JSON", or a field is not what was expected | The file is damaged, or a script wrote it wrongly | Mend the place that the message names, or restore |
| The database cannot be reached | The network or the server is away | Your edits stay on screen. The workbench looks again by itself. Save when it is back. If the window closes before that, they are [offered again](#edits-that-are-not-saved) |
| "Nothing was committed", or "Nothing was released" | It could not be stored, or somebody else saved in the meantime. The reason follows. There is no commit or release, and your edits are still there | Do what the reason says, look at what came in, and try again |
| "It is not known whether the commit was stored", or the release | The connection was lost, or a file could not be written, at the very end | Open the project again, or wait until the database is back. Look for it in **Changes** or **Baselines**, or at the revisions on **Messages** or **Devices**, before you try again. It is never stored twice |
| "The connection was lost while the save was being confirmed" | It is not known whether it was stored | Save again. If it was stored, nothing is written twice |

If none of this helps: close the workbench, copy the whole folder with its `.icd-*` files, or make a database backup, **before** trying anything else.

## Size and speed

An invented project of 10,000 signals in 10,000 messages, 300 LRUs, 60 buses and 1,000 commits: 34 MB in 81,112 files. Each step was done 20 times on 25 December 2026, on GitHub's Linux computer (4 threads of an Intel Xeon 6975P-C, 15 GB, Node 24). The first number is the median, the second the time that 95 % kept to. GitHub has slower computers too, which take up to 1.75 times as long.

| | Median | 95 % within |
|---|---|---|
| Open a folder | 1.4 s | 1.5 s |
| Save one edit to a folder | 1.4 s | 1.5 s |
| Open from PostgreSQL 17 | 0.56 s | 0.61 s |
| Save one edit to PostgreSQL 17 | 0.89 s | 0.95 s |
| All checks | 0.88 s | 1.2 s |
| Commit | 0.74 s | 0.76 s |
| Check that the history explains the design | 2.1 s | 2.2 s |
| Draft of all requirements | 0.75 s | 1.1 s |
| Save while four save at the same moment, folder | 18 s | 28 s |
| Save while four save at the same moment, PostgreSQL | 8.2 s | 12 s |

These figures are from before opening a folder was made faster (#357): its files are now listed and read in one go, and the committed copy of a record that did not change is read, but not taken apart again.

A folder of this size was much faster up to version 0.0.23, which kept everything in 11 files: 0.4 s to open and 0.6 s to save. Most of the time goes into looking at the many files, so a smaller project is not affected as much: one with 6,500 files opened in 0.8 to 1.5 s and saved in 0.5 to 0.7 s on an Apple M4 Pro. A project that is too slow in a folder is faster in PostgreSQL.

The open project took 27 MB of memory, and the program that measured used 3.8 GB at its highest.

When several people save at the very same moment, one is let through and the others start again on what that one saved. No edit was lost, but the last of four can wait half a minute at this size, all in one process. That is so for commits and for whole saves. Edits go on top of what the others stored, and in a database only the records that changed are read and written (#388). For a folder the workbench gives up after 2 seconds with "Another program is saving to this folder"; the measurement waited longer.

A slow network makes a save to PostgreSQL slower, as the workbench and the server speak 13 or 14 times for each. Measured in the same project on an Apple M4 Pro, with an embedded database and a connection that waits, 27 December 2026:

| Time to the server and back | One save | On top of somebody else's save | The others wait for it |
|---|---|---|---|
| under 1 ms | 0.16 s | 0.29 s | 0.14 s |
| 20 ms | 0.5 s | 0.7 s | 0.3 s |
| 50 ms | 1.0 s | 1.2 s | 0.6 s |
| 100 ms | 1.7 s | 2.0 s | 1.0 s |

So when four people save at the same moment over a network with 100 ms, the last one waits for about 5 s. Opening a project over a slow network, and governed projects, were not measured.

This is storage and calculation only. The time the screens need to draw, and projects larger than this were not measured.

`npm run benchmark` repeats it. CI does so for each change, and fails when a step takes longer than its limit in `scripts/benchmark.limits.json`. On the slowest of GitHub's computers, opening a folder can be over its limit.

The tables above are of storage and calculation. The benchmark also measures what people wait for:

- One save from the page to the disk and back, for one changed word. The page and the extension host are two programs, and the messages between them go as text. What VS Code does itself and drawing are not in it.
- The same for an edit that is not saved, until the host has it on the disk.
- Four people who edit other records and save at the same moment, each a program of its own, until the edit is stored. Each is a page and its host, and what the others stored meanwhile is put under the edit on the way. The benchmark fails when somebody has to save a second time, or an edit is lost.
- The most memory of the extension host, after it has opened the project, taken 20 edits and saved 20 times.
- The same for a small project: 1,000 signals, 40 LRUs, 10 buses, 100 commits.

The budgets are what 95 % of the runs are to stay within on GitHub's computers. Memory is the most at any moment. The limits in `scripts/benchmark.limits.json` are looser: they are where the program was when they were set, with some room. Bring a limit down to its budget when a change gets there.

| Line in the benchmark | Budget on GitHub | Budget on a fast computer (Apple M4 Pro) |
|---|---|---|
| Folder: one save, page to page | 2.0 s | 1.0 s |
| Folder: save one edit while 4 programs save at once | 6 s | 3 s |
| PostgreSQL: save one edit while 4 programs save at once | 4 s | none |
| Folder: an edit told to the host | 0.3 s | 0.15 s |
| Folder: most memory of one host | 1.0 GB | 1.0 GB |
| Small folder: one save, page to page | 0.5 s | 0.25 s |
| Small folder: save one edit while 4 programs save at once | 1.0 s | 0.5 s |
| Small folder: open | 0.6 s | 0.3 s |
| Checks of the whole project, small | 0.3 s | 0.15 s |
| Small folder: most memory of one host | 0.4 GB | 0.4 GB |
| Folder: open | 2.0 s | 2.0 s |
| Folder: shown | 1.25 s | 0.5 s |
| Checks of the whole project | 3.0 s | 1.0 s |

On GitHub the benchmark runs in two parts side by side, `--part=project` and `--part=people`.
