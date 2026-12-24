# Running it: platforms, upgrades, backup and recovery

For whoever looks after the ICD data of a team. Every command here is run by the tests as it is written (`test/operations.test.ts`), against a real Git and a real PostgreSQL 17 server.

This is evaluation software. Keep a backup that does not depend on it, and check any result you base a decision on by other means.

## Where it has been run

| | VS Code 1.85.0, the oldest supported | Current VS Code | Unit and storage tests |
|---|---|---|---|
| Windows Server 2025, x64 | yes | 1.151.1 | yes |
| macOS 26, Apple silicon | yes | 1.151.1 | yes |
| Ubuntu, x64 | yes | 1.151.1 | yes, also with a real PostgreSQL 17 server |

Last run on 24 December 2026, with version 0.0.22 and the changes after it. CI repeats it for every change. In the editor the smoke test installs the package, opens a folder, uses the commands by keyboard, opens every screen, edits, saves, and reloads the window.

Not verified, so not claimed:

- **Positron.** Downloading it means accepting its licence agreement and privacy policy, which a person has to do. The job in `.github/workflows/positron.yml` is started by hand for that reason, and has not been run yet.
- Windows 10 and 11 themselves (Windows Server 2025 has the same basis as 11), Intel Macs, and any system on ARM other than macOS.
- Folders on a network drive or kept in step by a cloud service, and remote windows such as WSL, SSH and containers.
- PostgreSQL versions other than 17.
- Screen readers.

## Upgrade

A newer version may store the data in a newer form. An older version then does not open it. So everybody on a project upgrades at the same time.

1. Have everybody save, and `git push` or close the workbench.
2. [Back up](#back-up).
3. Install the new `.vsix` on every computer: **Extensions: Install from VSIX...**, then reload the window.
4. With a database only: one person, with the account that made the tables, runs **ICD Workbench: Connect to Database** and lets it bring the tables up to date.
5. One person opens the project, and looks at **Checks**, **Changes** and **Baselines**. Opening does not write anything.
6. The same person makes an edit and saves. That save writes the new form. Then `git commit` and push.
7. Everybody else pulls, and goes on.

| Written by | Format | Opened and upgraded by this version |
|---|---|---|
| 0.0.10 to 0.0.14 | none | yes. Commits could not be made then, so there are none to keep |
| 0.0.15 | none | yes, with its commits and releases |
| 0.0.16, 0.0.18 | 1 | yes, with its commits and releases |
| 0.0.20 to 0.0.22 | 2 | yes, this is the present form |

Each was tried with a folder that the code of that version wrote, and with the first save stopped at every file. Versions before 0.0.10 have not been tried.

### What an older version does with upgraded data

| Version | A folder in format 2 |
|---|---|
| 0.0.10 to 0.0.14 | Refuses it, and writes nothing |
| **0.0.15** | **May open it, and damage it on save. Take this version off every computer** |
| 0.0.16, 0.0.18 | Refuses it, names the format, and writes nothing |
| 0.0.20 to 0.0.22 | Opens it |

### Going back

There is no way to turn new data into an older form. To go back to an older version, install its `.vsix` and [restore](#restore) the backup from before the upgrade. What was saved since is lost to it, so keep a copy.

## Back up

### A folder

Keep the folder in a Git repository of its own, with `.icd-*` in its `.gitignore`, and push it to a server that is backed up. Save in the workbench first. Then, in the data folder:

```sh
git add --all .
git commit --message="Before the upgrade"
```

Without Git: close the workbench, and copy the whole folder.

### A database

This writes the whole database `icd` to one file. Use the account that created the tables. The rights in [database.md](database.md) are not enough for it. People can go on working meanwhile: the file holds the state at the start.

```sh
pg_dump --host=db.example.com --username=postgres --format=custom --file=icd.dump icd
```

The accounts are not in that file. Whoever runs the server backs them up with `pg_dumpall --roles-only`.

**ICD Workbench: Copy Project** also copies one project to a folder that you can keep in Git.

A backup counts once it has been restored. Try the steps below on a copy, before you need them.

## Restore

### A folder

1. Close the workbench everywhere it has this folder open. Unsaved edits are not in any backup.
2. Look for `.icd-journal.json` in the folder. If it is there, a save was interrupted. Move it out of the folder. Otherwise that save may be finished over what you restore.
3. Find the commit to go back to with `git log`, and bring its files back. Here it is the last one:

```sh
git restore --source=HEAD --staged --worktree .
```

4. Open the workbench. Look at **Checks** and at the last commits in **Changes**.
5. If the version restored is not the last one, `git commit` it, so that the others get it too.

Without Git: move the damaged folder away, and put the whole copy in its place. Do not copy single files into it, unless the workbench names one as damaged.

### One project of a database

The backup is restored beside the database in use, so nobody has to stop.

```sh
createdb --host=db.example.com --username=postgres --template=template0 --encoding=UTF8 icd_restored
pg_restore --host=db.example.com --username=postgres --dbname=icd_restored icd.dump
```

1. Connect to `icd_restored` with **ICD Workbench: Connect to Database**, choose the project, and look at it.
2. Copy it with **ICD Workbench: Copy Project** into the database in use, under a new name, or to a folder. It is never copied over a project that is there.
3. Remove `icd_restored` when it is no longer needed.

### A whole database

**This replaces everything in `icd`, every project in it.** Have everybody close the workbench first: while someone is connected, it fails and changes nothing.

```sh
pg_restore --host=db.example.com --username=postgres --create --clean --if-exists --exit-on-error --dbname=postgres icd.dump
```

On another server, create the accounts first.

## When something goes wrong

| What you see | What happened | What to do |
|---|---|---|
| The editor or the computer stopped during a save | Nothing is lost that was saved before | Open the project again. The save is finished, or was never begun. Then look whether your last edits are there |
| "An earlier save was interrupted and ... has been changed since" | Something else, such as a checkout, wrote to the files before the save could be finished | The files are as that program left them. What the save held is in `.icd-journal-unused-<time>.txt`. Enter what you still need again, and delete that file |
| "... could not be written ... The stored files are as they were" | The disk is full, or the file may not be written, or another program kept it open | Mend that and save again. Your edits are still on screen |
| "Another program is saving to this folder" | Another window or computer is saving, or one stopped while it did | Save again. A lock left behind is removed after half a minute |
| The stored project changed since you opened it | Someone else saved first. Nothing was overwritten | Their work and yours are combined. Choose where both changed the same value, and save again |
| "... holds a Git merge that is not finished" | Git stopped at a conflict | Settle it in the files the message names, or `git merge --abort` |
| "The data is in format ..., written by a newer version" | Someone has upgraded | Upgrade too. Nothing was written |
| A file "is not valid JSON", or a field is not what was expected | The file is damaged, or a script wrote it wrongly | Mend the place that the message names, or restore |
| The database cannot be reached | The network or the server is away | Your edits stay on screen. The workbench looks again by itself. Save when it is back. Do not close the window before that |
| "The connection was lost while the save was being confirmed" | It is not known whether it was stored | Save again. If it was stored, nothing is written twice |

If none of this helps: close the workbench, copy the whole folder with its `.icd-*` files, or make a database backup, **before** trying anything else.
