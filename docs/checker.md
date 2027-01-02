# A second check before a governed release

For the person who sets it up. `icd-checker` is a small program that checks the committed design of a [governed project](database.md#make-a-project-governed) again, with an account of its own. When the release policy of the project asks for this check, the server releases nothing without it, and the release then says **checked again by a separate account**.

It looks once and ends. A timer starts it, for example each minute. It opens no port, and writes nothing but its report.

**How it works.** In one view of the data it reads the committed design, the accepted warnings, the last release and the release policy. It works out the checksum of the design by itself, judges the design as the workbench does, and hands the report to the server. The server takes the report only while all of this is still so. A commit, another decision about a warning, a change of the policy or a new release ends it, and the next run makes a new one.

## What you need

- PostgreSQL 16 or newer, with the protection of governed projects [up to date](database.md#bring-the-protection-up-to-date).
- A computer inside the network that few people can sign in to, with Node 22 or later. Whoever administers it can record any result: [What you still have to trust](#what-you-still-have-to-trust).

## Set it up

**1. Build the program**, from a checkout of the version you want:

```sh
npm ci
npm run build:checker      # dist/checker
```

It prints the version and the SHA-256 of `icd-checker.js`. The same sources always give the same file, so a second person can build it on another computer and compare the two. Write both values down.

**2. Copy the folder `dist/checker`** to the computer, for example to `/opt/icd-checker` or `C:\Program Files\icd-checker`. Only administrators may change what is in it.

**3. Make the account.** The administrator of the database does this once:

```sql
create role icd_check login password 'choose-a-long-one' in role icd_readers;
select icd_governed.name_checker('icd_check', true, 'Second check of releases');
```

A checker can do nothing else. An account that belongs to `icd_members`, or has another right in a governed project, is refused. So is one that somebody else can take on. To have the server end a transaction that the checker leaves open, set a limit for its account: `alter role icd_check set idle_in_transaction_session_timeout = '1min';`.

**4. Give it the right to check.** The project manager does this in each project: **Baselines**, **Rules for approvals**, **Give a right**, and the right **Check**. No other account than a named checker can get this right.

**5. Ask for the check in the release policy.** The project manager presses **Change the release policy** on **Baselines** (**Choose a release policy** where there is none), ticks **Ask for a second check**, and enters the version and the SHA-256 from step 1. This ends all approvals that were given, as each change of the policy does. Do it right after a release.

**6. Try it by hand:**

```sh
PGPASSWORD=... /opt/icd-checker/start.sh <sha256> --host db.example.com --database icd --user icd_check
```

`start.sh`, on Windows `start.ps1`, first compares the file with this SHA-256, and starts nothing when it is another one. Take the value from the release policy, not from the file.

## The password

It comes from the environment variable `PGPASSWORD`, or from a file that holds only the password: `--password-file <file>`. It is never an argument, as other programs on the computer can read those. On Linux and macOS a file that every account may use is refused.

**When somebody else came to know the password,** have every check of before end together with the password. As the administrator of the database:

1. End the checker: `select icd_governed.name_checker('icd_check', false, 'its password became known');`. That takes its right away in every project, and no check of it counts any more.
2. Give it a new password, and end its open sessions: `select pg_terminate_backend(pid) from pg_stat_activity where usename = 'icd_check';`.
3. Name it again: `select icd_governed.name_checker('icd_check', true, 'it has a new password');`. The project manager gives it the right to check again.
4. Look at the releases that were made since the password could have been known. A release names the check that it rests on. It stays as it is, so make a new one where you doubt it.

The next run checks each project again. A check counts only when it is newer than the last change of its account's right, or of its naming.

The connection is encrypted, except to the same computer. If your organisation issues its own certificates, name the root certificate with `--ca <file>`.

## A timer on Linux

Put the password in `/etc/icd-checker/password`, which only root may read (`chmod 600`). systemd (version 250 or newer) hands it to the program, which runs as an account that exists only while it runs.

`/etc/systemd/system/icd-checker.service`:

```ini
[Unit]
Description=Checks governed ICD projects again
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
DynamicUser=yes
LoadCredential=password:/etc/icd-checker/password
ExecStart=/opt/icd-checker/start.sh <sha256> --host db.example.com --database icd --user icd_check --password-file %d/password
SuccessExitStatus=20
TimeoutStartSec=1h
ProtectHome=yes
PrivateTmp=yes
NoNewPrivileges=yes
```

`/etc/systemd/system/icd-checker.timer`:

```ini
[Unit]
Description=Checks governed ICD projects again, each minute

[Timer]
OnBootSec=1min
OnUnitInactiveSec=1min

[Install]
WantedBy=timers.target
```

Then `systemctl daemon-reload` and `systemctl enable --now icd-checker.timer`. What it said is in `journalctl -u icd-checker`. The next run begins a minute after the last one ended, so two never run side by side. `TimeoutStartSec` ends a run that hangs.

If Node is not found, name it in the service: `Environment=NODE=/usr/local/bin/node`.

## A timer on Windows

Make a local account for it, here `icd-checker`, which may sign in as a batch job. Put the password of the database account in a file that only this account may read. In PowerShell, as an administrator:

```powershell
icacls C:\ProgramData\icd-checker\password.txt /inheritance:r /grant "icd-checker:R" "Administrators:F"

$run = '-NoProfile -ExecutionPolicy Bypass -File "C:\Program Files\icd-checker\start.ps1" <sha256> --host db.example.com --database icd --user icd_check --password-file C:\ProgramData\icd-checker\password.txt'
$who = Get-Credential icd-checker
Register-ScheduledTask -TaskName 'icd-checker' -User $who.UserName -Password $who.GetNetworkCredential().Password `
  -Action (New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $run) `
  -Trigger (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1)) `
  -Settings (New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 1))
```

The program cannot see who else may read the file on Windows, so look at that yourself. **Last Run Result** of the task is the exit code.

## In a job of a build server

The same command can run there. Give the job a limit of time as well. The database sees no difference, but more people can reach the password. So do it only when the job is in a repository of its own, only administrators can change the job, its runner and its secrets, and no pull request can start it.

## How long a project may take

The work on one project may take 300 seconds. A project that takes longer gets no report. The program says so, goes on with the others, and ends with 30. So it does when the work needs more memory than Node gives it. `--time-limit <seconds>` sets another limit.

The limit is for the work on what was read. The program also gives up a question that the server does not answer: after 10 seconds when somebody else holds the project, and after 50 seconds in any case. The limit in the timer is for all projects together. Set it higher when you have many projects.

## What it says

One line for each project. `--json` gives the same with the whole report. A character that does not show, or that turns the direction of the text, is a space in a line and an escape such as `\u202e` in the JSON. A text of more than 1000 characters is cut in a message, which then says how long it is.

| Exit code | Meaning |
|---|---|
| 0 | Each project was checked, now or before, and nothing blocks a release. Also when there was nothing to do |
| 20 | Each project was checked, and something blocks a release. The report is recorded, and the workbench shows it |
| 30 | A project could not be checked, or took too long, or the server refused the report. The line says why, in the words of the server |
| 2 | Something is wrong with the command. Nothing was done |
| 1 | A fault in the program |

A project that was checked, and where nothing changed since, is not worked through again.

| Message | What to do |
|---|---|
| This account is not a checker | Step 3 |
| The account that checked r12 was named as a checker, or given the right to check, anew since | Nothing. The next run checks again |
| There is no such project for this account | Step 4. Also when the name is misspelled |
| This project asks for checker 0.0.40, and this is 0.0.41 | The release policy names another version. Install that one, or have the project manager change the policy |
| The committed design is not the one that was checked | Somebody committed while it ran. The next run looks at the new design |
| The database did not accept the password | Look at `PGPASSWORD` or the file |
| The check took longer than 300 seconds | Look at what was committed last. If the project really is that large, give it more time with `--time-limit` |
| The check needs more memory than Node gives it | The same. `NODE_OPTIONS=--max-old-space-size=8192` gives it more |
| The certificate could not be verified | Name the root certificate with `--ca` |

**In the workbench**, the panel **Second check** on **Baselines** says how the check stands and who acts next, and **Show the report** shows what the checker found.

**When it does not run, nobody can release.** The panel then shows when the checker was last there. There is no button for emergencies. The project manager can take the check out of the release policy, which is recorded with a reason, and the release then says that it was not checked again.

## Requirements of blocks

The checker judges the design, so it also finds a low-level requirement that two blocks own. It warns of a block without the requirements that it needs, and of two blocks that own IDs which differ only in upper and lower case, such as `LLR-1` and `llr-1`. It does not read requirement files. Files outside the project are not the same on every computer. So whether each requirement of your files has a block is **not assessed** by the checker, and a report that passes says nothing about it.

## A new version

Build it, put it beside the old one, change the release policy, and then the SHA-256 in the timer. As the change ends all approvals, do it right after a release. If the projects of one database ask for two versions, run a timer for each. Each says of the projects of the other that they ask for another checker, and ends with 30.

## Rules of the software model

These are the rules for the software blocks of a project. They are part of the checks, so Checks, `icd-workbench validate`, a release and this program all give them. A project without blocks and types gets none. Each finding opens the block, port or line on **Blocks**. An error blocks a release. A warning goes by the release policy, as all warnings do. `--fail-on rule:<name>` takes each name.

| Rule | Level | What it finds |
|---|---|---|
| `block-port-line` | Error | An in port without a line that is not optional and not a port of a root block. An out port of a parent block that no line gives a value |
| `block-port-unread` | Warning | An out port that nothing reads. Out ports of root blocks are not meant |
| `block-line-type` | Error | The two ends of a line differ in type, length, struct or unit. Of a call line, in the signature |
| `block-line-place` | Error | A line or a call between blocks that are no neighbours, or from or to something that is gone. A delay or a rate change on the out port of a logic block, or a delay on that of a parent |
| `block-parent` | Error | A block whose parent is gone, or that is inside itself |
| `block-loop` | Error | Blocks that lead round in a circle without a delay. Said once for each group. A value that is only handed round in a circle, also with a delay, so that no block makes it |
| `block-rate` | Error | A rate that is no number above 0, a ratio that is not whole, a rate under a block without one, a start step that does not fit, two rates joined without a rate change |
| `block-rate` | Warning | A rate change on a line between equal rates |
| `block-order` | Error | A set order that runs a block before the block that feeds it. Two blocks with one set order. A set order that is no whole number from 1, or that a root block has |
| `block-source` | Warning | A code block without a source path, or a class without a name. A path or a name that cannot be |
| `block-empty` | Warning | A parent block with no blocks inside, a chart with no states, a logic diagram with no elements and no line to an out port |
| `block-code` | Error | A block whose code cannot be written, though no other rule finds an error in its program: for example a call that is provided by a block that is no class, two values of one signal, or two names that meet in `Parts` |
| `block-kind` | Error | A block with contents of another kind, such as a code block with a chart |
| `block-name` | Error | A name that C++ does not take, or that is a macro of the C++ library, such as `NULL`. A call port with a name that the generated code uses, such as `In` or `step`. Two blocks in one place whose names differ only in case. Two ports of one block with one name. Two signals with one name in one parent. Two values of one signal that would need one name, such as one delayed once and one delayed twice |
| `block-type` | Error | A port without a type, or with a type that is gone, also in the signature of a call. A first value that does not fit, or that is missing for an enumeration without the number 0, also where a delay reads an in port of a root block. A fault in a struct, an enumeration or a type that exists in code. Two types with one name |
| `block-signal` | Error | A port of a root block that does not fit its signal or discrete of the ICD: another unit or type, a type that does not hold the range, an enumeration number that one side lacks, an LRU that does not send or receive it, a signal that is gone, two ports that write one signal. A block that reads faster or slower than the signal arrives, by its slowest or its fastest way, unless the port is marked as a rate change. Only a port of a root block is bound, and only a root block names LRUs |
| `block-signal` | Warning | Signals that an LRU with blocks receives and no block reads: one finding for each program, which names them. One signal more or less opens an accepted one again. A port bound to a signal that the LRU receives from several LRUs, without the message that says which one. A float whose steps are coarser than the resolution of the signal. Two names for one enumeration number. A rate change on a bound port between equal rates |
| `block-call` | Error | A call port that calls has no line. A call is provided by a block that is not a class block, or a chart or logic block has a call port. A parent inside is called and no block inside answers |
| `block-call` | Warning | A parent inside has a call port that no block inside answers and no block calls. A block that provides calls is called at two rates. Calls that go round in a circle, with the path. A block calls another one before that has run in the same step, and the order of the two is not set by hand |

One cause gives one finding. A loop does not also give a finding for each line, and a port without a type does not also give a difference between two ends. Charts, logic diagrams, calls and requirements have rules of their own. Where the rate of one way or the largest value of a whole number is not known, `block-signal` says `not assessed`. A port states no range of its own, so what an out port can send beyond the range of its signal is not judged.

## Rules of charts and logic blocks

These look into the software blocks of a project. The report has the same findings as Checks, and each opens the state, transition, element or port on **Blocks**.

| Rule | Error | Warning |
|---|---|---|
| `chart` | A chart without a clear meaning: a condition or an action that is wrong, two transitions with one order, a missing default transition, a number that was written for another unit, two states at one level with one name, a time in a block without a rate | A state that no way leads to. A transition into a state that is taken again at every step. An out port that no state sets |
| `logic` | A logic block that cannot be worked out: a line that is missing or begins nowhere, types, units or lengths that do not match, a loop without a unit delay, a number that reaches an out port, an element that is not on the list, a time in a block without a rate | None |

## What you still have to trust

The check shows that an account which can only check looked at exactly this design, by exactly this policy, and that nothing changed until the release. It does not show that the formulas are right: the checker has the same code as the workbench, so a fault is in both. Nor does it show that an estimate is a good one, or that the reason for an accepted warning is true.

You still trust:

- **the administrator of the database**, for everything
- **whoever has the password of the checker, or administers its computer.** They can record any result. The server knows which account said something, and not which program ran
- **whoever builds the program.** The SHA-256 says which file it is, not that it is an honest one
- **the project manager** not to weaken the policy, or the reviewers to notice it. Each change is recorded

This is evaluation software and not a qualified tool.
