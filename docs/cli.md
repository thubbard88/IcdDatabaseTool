# The command line tool

`icd-workbench` checks and exports the data of an ICD Workbench project without an editor, for example on a build server. It gives the results of the workbench: the checks, delays, requirements, headers and release files come from the same functions.

It is one JavaScript file that needs Node 22 or later and nothing else. The driver for PostgreSQL is inside it, with its licences beside it in the package. There is no published package yet. Build it from a checkout of ICD Workbench:

```sh
npm ci
npm run build:cli      # dist/cli/icd-workbench.js
npm run package:cli    # build/icd-workbench-cli-<version>.tgz, to install with npm
```

Copy `icd-workbench.js` to where you need it, and run it with `node icd-workbench.js`. With the package installed, the command is `icd-workbench`.

The commands, their options, the exit codes and the JSON are the interface for other programs. There is no JavaScript interface: what is inside the file can change with every version.

The results are those of an evaluation tool. Verify them independently before you rely on them.

## It only reads the data folder, but for one command

- Only [`merge`](#finish-a-git-merge) writes to the data folder. No other command does: it takes no lock, and brings an older folder up to date in memory only.
- When a save to the folder was interrupted, the tool says so and stops with exit code 30. Open the folder in the workbench, which finishes the save. A save that is under way is waited for, about two seconds.
- `generate`, `export`, `simulation`, `connections`, `names export`, `govern`, `govern update` and `govern history` write only with `--out`, and refuse a place inside the data folder, also when a link leads there.
- `blocks generate` writes only with `--out`. Inside the data folder it takes `generated` or a folder below it, and no other place. It refuses a folder that holds the data folder, and a folder of Git.
- A folder that is missing, damaged, half merged or written by a newer version is refused. Nothing is guessed.

The commands that take a `<folder>` read folders only. A project in a PostgreSQL database has to be copied to a folder first, with **ICD Workbench: Copy Project**. Only [`govern history` and `govern verify`](#export-the-audit-history-of-a-governed-project) connect to a database, and they only read it.

The output holds the names, texts and IDs of your project, and the reasons for accepted warnings, but not who accepted them. The files of `export` are those of the workbench, and do hold such names.

## Commands

`<label>` is the name of a baseline, such as `2.4`. Without one, a command is about the working copy: the files as they are saved, committed or not. A baseline whose content no longer matches its checksum is refused.

### Check

```
icd-workbench validate <folder> [--baseline <label>] [--since <label>]
icd-workbench timing <folder> [--baseline <label>]
```

`validate` runs every check, as the Checks screen does. `timing` lists the delay of every signal to each of its receivers.

A **critical path** is the way of a signal that has an end-to-end limit to one LRU. Both commands give each a verdict, as Health does: `Verified`, `Failed`, `Estimated`, `Unassessed`. A path without a limit is `N/A`. A signal with a limit in a message that has no receiver is `Unassessed`.

A baseline is checked with the warnings that were accepted when it was released.

#### What was lost since a baseline

A failure is also gone when its limit is gone. `--since 2.4` compares the version that is checked with baseline 2.4 and lists what is no longer covered: a limit that was removed or made easier, a receiver, a path or a software variable that is gone, a coarser resolution, and a delay that was judged before and is not any more. The screens **Changes** and **Baselines** list the same with the same keys. [Lost coverage](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/lost-coverage.md) says what counts as what.

```
icd-workbench validate icd --since 2.4 --fail-on error,unassessed,coverage
```

Without `coverage` or one of its rules in `--fail-on`, a loss changes no exit code. Without `--since` both are refused, since there is nothing to compare with. A loss that somebody accepted with a reason does not count, until a value before or after it changes. With `--baseline`, the decisions that the release holds come first, and then those of the working copy.

#### Requirements of blocks

For a project with software blocks, `validate` also reads the [requirement files](requirement-files.md) that the project names, and holds the requirements of the blocks against them: a requirement that no block has, one that the files do not have, and a level that differs. It lists the problems of the files, with file and line. `release check` does not look at them.

| `--fail-on` | Fails for |
|---|---|
| `requirements` | Any such finding (exit code 20). Without one, whatever is `not assessed` below (exit code 21): files that were not all read, no files named, or `--baseline`. Not by default |
| `unassessed` | Also: the project names requirement files, and they were not all read, or hold no requirement (exit code 21). By default |

Where the project names no files, or with `--baseline` (the files are those of today), the text says `not assessed` and why, and the exit code changes only with `--fail-on requirements`.

With `--json`: `requirements`, absent for a project without blocks, with `assessed` (true only when all named files were read and held against the blocks), `missing` (why not), `files`, `retired`, `findings` (`kind`: `uncovered`, `unknown` or `level`; `id`, `text`, `blocks`) and `problems` (`file`, `line`, `text`; an empty file and line 0 are about the setting; `more`: this entry stands for so many that are not listed).

### Independent sources after one loss

```
icd-workbench sources <folder> [--baseline <label>]
```

An LRU can need several independent sources of a signal: a number while nothing is lost, and a number that is left after any one LRU, bus or connection is lost. `sources` lists each of these needs, whether it is **met**, **not met** or **unknown**, and each loss that touches a source, with what is left after it. It also lists what two or more sources share, and why something is unknown. [Enough sources after one loss](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/source-loss.md) says how sources are counted. **It goes by the modelled connections only. This is no safety analysis.**

With `--fail-on`: `error` (needs that are not met) and `unassessed` (unknown). Both by default, so the exit code is 20 when a need is not met, else 21 when one is unknown. A project without needs passes.

With `--json`: `needs`, `summary` (`needs`, `met`, `notMet`, `unknown`) and `note`. Each need has its `id`, `signal` and `receiver` (each `id` and `name`), what is `asked` (`nominal`, `minimum`, `separateBuses`, `losses`, null for every kind, and `own`), `state`, `problems` (why it cannot be judged), `nominal`, `undelivered`, `losses`, `shared` and `unknown`. A loss has `loss` (`kind` `lru` or `bus` with `id` and `name`, or `connection` with `lru`, `port` and `bus`), `state`, `surviving`, `doubtful`, `lost`, and `sure` and `possible`, the lowest and highest number of independent sources.

### Compare

```
icd-workbench diff <folder> [--from <label>] [--to <label>] [--against <folder>]
icd-workbench impact <folder> [--from <label>] [--to <label>] [--against <folder>]
```

| You give | It compares |
|---|---|
| Nothing | The last commit in the workbench with the working copy |
| `--from 2.4` | Baseline 2.4 with the working copy |
| `--from 2.3 --to 2.4` | Two baselines |
| `--against ../base/icd` | The working copy of another folder with this one |
| `--against ../base/icd --from 2.4` | Baseline 2.4 of that folder with this one |

`impact` says which LRUs, software and requirements the changes reach.

Records are matched by their permanent IDs. A folder that was last saved by version 0.0.18 or earlier may have no permanent IDs for LRUs. They are then given in the order of the list each time it is read, so save both folders with a current version before you compare them.

### Check that records were only added

```
icd-workbench records <folder> --against <folder>
```

A commit, a release and a released revision stay as they are for good. This compares the folder with an earlier state of it, such as the branch a pull request goes to, and says whether commits and releases were only added. The two folders can be in different data formats: records are compared as they are read, not file by file.

| Finding | Level | What it means |
|---|---|---|
| `commit-removed`, `commit-changed` | Error | A commit is gone, or differs in any field. One from before commits had IDs always reads as removed |
| `release-removed`, `release-changed` | Error | A release is gone, or differs in anything but its state. That counts also when its checksum was worked out again |
| `release-state` | Error | A release changed between Released and Superseded, and no new release explains it |
| `release-order` | Error | The earlier releases are in another order, which decides what the latest one is |
| `release-altered` | Error | A new release does not hold what its checksum says |
| `release-label-reused` | Error | A new release has a label that is there already |
| `revision-removed`, `revision-changed` | Error | A released revision of a message definition or a description is gone, is not released any more, or differs in any field |
| `old-name-changed` | Error | An LRU or bus in commits and releases of data format 1 now means another one |
| `approval-removed`, `approval-changed` | Warning | An approval that was recorded is gone or different |

What it allows:

- **An earlier release becomes Superseded** when a new one is there. The workbench writes that into the earlier release each time. It is listed under `allowed`.
- **An approval is withdrawn.** The workbench then removes its record, so a withdrawal and a deletion look the same. It is reported, and fails only with `--fail-on error,warning`. A release has a copy of its approvals, and a change of that is an error.

It does not look at the rest of the design, at accepted warnings, or at which approvals are needed. It does not show who made a change. `validate` says whether the commits still explain the design. [A project in Git](git.md) says what else a team has to set up.

### Check whether it can be released

```
icd-workbench release check <folder> [--policy <file or preset>]
```

Judges the folder by its [release policy](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/release-policy.md), the file `release-policy.json`, and says what blocks a release now. The judgement is the one that the workbench makes: the content as last committed, and beside it the approvals, uncommitted changes and whether anything changed since the last release. Signal bindings and the history change no result. A project without a policy is blocked by what blocks a release without one: errors, uncommitted changes, an empty design, a missing approval where the project blocks on it, and nothing changed.

That nothing changed since the last release does not fail this check, so that it can be required of pull requests that do not touch the ICD: it is listed as `Nothing to release`, and the release itself still refuses it.

Each reason has a key, and one of four effects:

| Effect | What it means |
|---|---|
| `blocks` | No release until it is settled |
| `accepted` | Somebody accepted it with a reason, and the policy allows that |
| `reported` | Listed, and does not block |
| `optional` | A file that is not made and that the policy does not ask for |

The exit code is 20 when something known to be wrong blocks, 21 when only what is not assessed blocks, 0 when nothing blocks. A policy that cannot be read ends with 30, whether it is the one of the project or a given one.

**`--policy` can only make the check stricter.** It takes `development`, `integration`, `controlled`, or a file that holds a policy as `release-policy.json` does. Of each rule the stricter level counts, and the files of both are asked for. In a project without a policy the given one counts. The names of the approvals are those of the checked folder. There is no setting and no environment variable that changes the policy. To try a weaker one, use a copy of the project without one.

With `--json`: `policy` (`number`, `preset`, `checksum` of the rules that were judged by, or null without a policy; the number is 0 for a preset in a project without one), `sources` (`project`: `number` and `preset` of its own policy; `given`: `from` what `--policy` named, `number` and `preset`; each null when there is none), `candidate` (`revision`, `checksum`), `base` (`label`, `checksum`, or null when there is no release to compare with), `result` (`passes` or `blocked`), `reasons`, each with `key`, `rule`, `effect`, `nature` (`failing` or `unassessed`), `item`, `text`, `mend` and, where there is one, the `place` in the workbench (`screen`, `param`, `target`, whose fields, such as `show`, `box` and `field`, depend on the screen), and `summary` with the number of reasons by effect.

**A project with software blocks** gets one part more, **How the program runs**: what the last commit does to the order of the blocks, their rates and start steps, delays, rate changes, first values, the order of transitions, and whether a block now calls another one before that has run. It is compared with the last baseline and not with the last commit, as nothing is pending after a Git merge. Without a baseline it says so. It changes no result. With `--json` it is `program`: `base` (the label of the baseline, or null), `compared` (false where there is no baseline, or it did not keep its content) and `changes`, each with `parent`, `what` (`order`, `rate`, `delay`, `rate change`, `initial value`, `transition order` or `call`), `text` and `blocks`.

### Finish a Git merge

```
icd-workbench merge <folder> [--choose <number>=mine|theirs]... [--accept <key>]... [--check [--commit <commit>]]
```

For a data folder in which `git merge` has stopped. It reads your version, theirs and the common one from the clone, puts them together by the rules of a save, and writes the files. It never runs `git add`, `git commit` or a hook. [A project in Git](git.md#finish-a-merge) says how to work with it.

- **mine** is the version that is checked out (`HEAD`). **theirs** is the branch that is merged into it.
- **Questions** are numbered. Answer each with `--choose`. The numbers stay the same while the merge does, and every run needs all answers.
- **What does not fit**, such as two blocks with one name, has a key and no two sides to choose from. So has a folder that the merge would bring to a newer format than both versions have. `--accept <key>` stores it as it is. The key is made of the text, so it stands for what you read.
- **While anything is open, nothing is written**, and the exit code is 20, also with `--fail-on none`.
- Where both branches made a release, the later one is the current one, and nothing is asked.
- It writes the files as one step, like a save. When it is cut off, the folder is as Git left it, or the next opening in the workbench or the next run completes it.

It needs Git 2.34 or later. It writes nothing, says why and ends with exit code 30 when:

- the folder is not in a clone, or no merge has stopped there. That includes `git rebase`, `git cherry-pick`, `git revert`, `git stash pop` and `git merge --squash`. In place of a rebase, type `git rebase --abort` and use `git merge`;
- more than two branches are merged at once, another strategy was asked for (`-s`), the branches have no common commit, or the clone is shallow;
- one branch renamed, moved or removed the folder;
- somebody edited the files after Git stopped. `git checkout --merge -- <file>` brings back a file that Git stopped at;
- one version is damaged, was written by a newer version, or is from before LRUs had permanent IDs;
- a commit or a release of one version would be lost or changed.

**`--check` only reads.** It takes the merge that `HEAD` is, or the one that `--commit` names, puts its two parents together by the same rules, and names what differs. Git can put a change into the wrong file without a word, and then nothing stops. A merge that somebody settled by hand can differ as well, and be meant. Where blocks are drawn, the draft of a commit message and who changed what are not compared. A commit that is no merge, or a merge in which only one branch changed the folder, passes. In a build, have the whole history checked out:

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0
- run: node tools/icd-workbench.js merge icd --check
```

On a pull request, GitHub checks out a merge that it made for the test. So this looks at what its merge button would give.

### Generate the code of software blocks

```
icd-workbench blocks generate <folder> --out <folder> [--baseline <label>] [--check] [--into-existing] [--no-bazel] [--no-tests]
```

It writes the C++ of the software blocks of a project: the types, a header for each block, the calling code of parent blocks, and the code of chart and logic blocks. [The design](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/software-blocks.md) says which files there are, and what hand code has to define. With them go `generated.json`, the list of the files with their checksums, and `BUILD.bazel`, unless `--no-bazel` is given or the project turns it off.

**Tests.** Each block also gets a test program, `icd_blocks_test/<block>_test.cpp`: plain C++ with `main`, and in `BUILD.bazel` a `cc_test`. Beside it are the files that are yours, below `icd_blocks_cases/<block>/`:

- `<requirement>.hpp`, one for each low-level requirement that the block owns: its cases. Each step of a case is one call of the block, with a value for every in port and what is expected of every out port. A new port makes the file stop compiling until you have written it in.
- `make.hpp`, where the test needs objects that only your code can make: the object of a class block, and stand-ins for calls. The tool never writes this file. `icd_blocks_test/<block>_make_example.hpp` shows what belongs in it: copy that to `make.hpp`, and write there what it shows.

A run writes the files of cases when they are not there, and never again. A requirement that is added later gets a new file. When a block is renamed or moved, or a requirement goes to another block, there are new and empty files at the new place. **The old files stay as they are and are not run any more.** A run names each of them as `no longer used`, with the block it was for and where its cases belong, and `--check` fails until they are gone. Move your cases over by hand, and remove the old file. The tool never moves, changes or removes a file of yours. It knows the block by the line `// For block …` in the file, so leave that line in. Helper files of your own without this line are never named.

Run a test with `bazel test`, or compile it with the generated files and your code. `--junit <file>` writes a JUnit XML report with the requirement ID of each case; Bazel gets the report without it. The exit code is 1 when a case failed, and 2 when the report cannot be written. **A case without a step, or with no value that is looked at, is `NOT RUN`, and `skipped` in the report. It does not change the exit code, so a run that passes can have tested nothing, and Bazel shows `PASSED`.** `blocks generate` names a block of whose cases none has a step. The last lines say how many requirements have no result, and which. To count such a case as failed, give `--all-tested`, or for all tests of a Bazel workspace this line in `.bazelrc`:

```
test --test_env=ICD_BLOCKS_ALL_TESTED=1
```

**A block whose hand code is not there yet builds all the same.** Its test runs nothing, says `NOT RUN` with the reason, and reports its requirements as `skipped`. That is so until its `make.hpp` is there, and, with `BUILD.bazel`, for a function block without a Bazel label and the parents around it. `bazel test //...` shows such a test as `SKIPPED`, and not as `PASSED`. Asked for by its name, Bazel refuses it, and says that `hand-code-is-written` is missing. As soon as `make.hpp` is there, the test runs: nothing has to be generated again. Without Bazel, compile the test again when you add the file, as a build tool may not notice it.

Every run of `blocks generate` names these blocks under `Not tested`, with exit code 0. With `ICD_BLOCKS_ALL_TESTED=1` or `--all-tested` their tests run and fail, also where the block owns no requirement: use it for a release build. Write it just so for Bazel, with `=1`, or they stay `SKIPPED`.

`--no-tests` writes no test program and no `cc_test`. The project can say the same: **Requirements**, **Of software blocks**, **Write the test programs of the blocks**. Files of yours below `icd_blocks_cases` stay, and are not named as unused. Each run says that no block is tested.

**Who may use the libraries** is set in the same place, as Bazel labels such as `//src/app:__subpackages__`. Without it, everybody. Nothing is written when a value is no label.

A block that owns no low-level requirement does not fail by a case that was not run. When the program is ended in the middle or does not return, the report has one `error` that names the case. Bazel shows `FAILED` or `TIMEOUT`. Members of an existing struct that its record leaves out, and opaque values, are not compared, and the run says so. In a case a struct is written with all its recorded members, or it does not compile.

What a passed case does not show: -0 is the same as 0. An out port that the block never writes keeps its first value, as in the program, so a case that expects that value passes. A function block that keeps something in a `static` can pass. A write outside the memory of the block is found only when it changes something that is compared: run the tests also with `--copt=-fsanitize=address --linkopt=-fsanitize=address`.

Write the files, and check them in with your code:

```sh
icd-workbench blocks generate icd --out gen
```

A run changes only the files that differ, so a build does not start again without need. Do not edit the files: the next run writes over them, and says so. In a Git merge, do not merge them: take the files of one side, `generated.json` too, and generate them again. With Bazel, `--out` is a folder below the one with `MODULE.bazel`, as Bazel refuses the include path of these libraries at the root of a workspace. Hand code is in packages of its own, outside `--out`. It writes only below `--out`:

The project can name a folder for generated files, which the editor writes (**Requirements**, **Of software blocks**). The command does not take it from there: a change of the project could point a CI check at another folder. It says in one line when `--out` leads elsewhere.

| In the folder | What the run does |
|---|---|
| Files, and no `generated.json` | Refuses. With `--into-existing` it writes, but never over one of these files |
| The files of another project, so none of its root blocks is in this one | Refuses. Each project has a folder of its own. A project that has no blocks any more is refused too: remove its old files yourself |
| A file that is not in `generated.json`, where one is to be written | Refuses, and names it |
| A file that is no longer generated | Removes it. One that was changed by hand stays, and is named |
| Files ending in `.icd-part`, left by a run that was stopped | Names them. Another run can be writing them, or one can hold the old text of a file that you changed. Look at them, and when no run is at work, remove them |
| A file of cases, or a `make.hpp`, that no test uses any more | Leaves it, and names it each time |
| A file that may not be written, or a link that leads out of the folder | Refuses. Nothing is changed |
| No room for all files | Stops. Nothing is changed |

A block with an error is left out, and so are the blocks that hold it or call it. Each is listed with its reason, and the exit code is 20. The files of the other blocks are written. Those that a left-out block had from an earlier run are removed, so a build that needs them fails, and no old code is taken for new. The reason is in `generated.json` and at the top of `BUILD.bazel`, which Bazel names when a library is missing.

`--check` writes nothing. It names each file that is `different`, `missing`, `no longer generated` or `no longer used`, and ends with exit code 22 when there is one. Blocks that are not tested yet are named, and do not fail it, as the files are right. With `--baseline` the files say which release they are from, and are the same bytes on every system.

In a CI job, fail when somebody changed the design and did not generate the code again:

```yaml
- run: icd-workbench blocks generate icd --out gen --check
- run: bazel test //...
```

When every block has to be tested, add `--fail-on left-out,not-tested`. Then the exit code is 21 while a test runs nothing, and when the test programs are left out.

With `--json`: `check`, `out`, `differences` (each with `path`, `state` and `byHand`, and with `no longer used` also `why` and, where the block is still there, its ID as `block`), `leftOut` (each with `block`, `name` and `reason`), `tests` (`false` when the test programs are left out), `notTested` (the blocks whose test runs nothing yet, each with `block` and `reason`), and without `--check` also `written`, `removed` and `kept`, which are paths below `--out`. With `--fail-on`: `left-out`, which is the default, and `not-tested`.

### Write files

```
icd-workbench generate <folder> [--baseline <label>] [--bus <name>]... [--lang c|cpp] [--members values|raw] [--drafts] [--out <folder> [--replace]]
icd-workbench export <folder> [--baseline <label>] [--without <file>]... [--option <name>=<value>]... [--database <url> --project <name> [--ca <file>]] [--out <folder> [--replace]]
icd-workbench simulation <folder> [--baseline <label>] [--lru <name>]... [--out <folder> [--replace]]
```

`generate` makes the C and C++ headers with the built-in templates. A header that is not ready for integration is held back, with the reasons. `--drafts` makes it all the same, marked as not for integration. `--members` says what the structs hold: engineering values or raw counts.

`export --baseline 2.4` makes the files that **Prepare a baseline release** makes, manifest included, in a folder `icd-release-...` inside the one you name. `--option` chooses what else is made and how, by the names in the manifest:

| Option | What it is |
|---|---|
| `members` | What the structs in the headers hold: `values` (without the option) or `raw` |
| `codecs` | `yes` adds [wire codecs](wire-codecs.md) |
| `codec-out-of-range` | With codecs: `refuse` (without the option) or `clip` a value out of range |
| `codec-label` | With codecs: an ARINC 429 label as `sent` (without the option) or as a `number` |
| `codec-python` | With codecs: `yes` adds them [in Python](wire-codecs.md#python) |
| `codec-wireshark` | With codecs: `yes` adds [Wireshark dissectors](wire-codecs.md#wireshark) for CAN and CAN FD |
| `simulink` | `yes` adds [MATLAB files for Simulink](simulink.md) |
| `simulation` | `yes` adds [files for simulation, SIL and HIL](simulation.md): the whole system, and each LRU |

**For a release of a governed project**, name the database with `--database` and the project in it with `--project`. The data folder is then a copy of that project, and does not know by itself that it is one. The manifest gets the last event of the [audit history](#hold-the-history-against-a-release), read at that moment, so each export has another manifest. The password, the rights and `--ca` are as for [`govern history`](#export-the-audit-history-of-a-governed-project). When the event cannot be read, or the project in the database does not hold this release, the files are made all the same, and the manifest and the output say that the number is missing and why. `--fail-on no-audit` makes that a failure. Without `--database` nothing is said of an audit history.

Without a baseline it makes the checks report, the requirements and the latency report of the working copy. `--without` leaves files out, by the `key` in the JSON, such as `latency-pdf`.

`simulation` makes the [file for simulation, SIL and HIL](simulation.md) of the whole system, or one for each LRU that `--lru` names. With `--baseline` they are the files that the release has.

**A release made under a [release policy](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/release-policy.md)** holds the policy, and `export` judges it again with the options you give. A kind of file that the policy asks for and that has to be asked for, such as `simulink`, is switched on, and the manifest names the option. When a file that the policy asks for is skipped or left out, the package is incomplete: the command lists what is missing and ends with exit code 20, also with `--fail-on none`. A release without a policy, and the working copy without `--baseline`, are exported as ever.

Without `--out` these commands only say what they would write, with checksums. A file that is there with other content stays, and the command ends with exit code 1, unless you add `--replace`.

### Connect what a configuration runs

```
icd-workbench connections <folder> --configuration <name or ID> [--baseline <label>] --out <file> [--replace]
```

Writes the [connection plan](connections.md) of one configuration, to the file that `--out` names. `--configuration` takes its ID, or its name when only one has it. An unknown name, or one that several have, ends with exit code 2 and lists the configurations.

With `--baseline` the design is that of the baseline. The software endpoints, signal bindings and configurations are always those of today.

A plan that is not ready is written too. The command says so, lists the errors and ends with exit code 20, which `--fail-on none` turns off. A file that is there with other content stays, with exit code 1, unless you add `--replace`.

With `--json` the answer has `configuration` (`id`, `name`), `ready`, `observersReady`, `symbolLists` (as in the [plan](connections.md#lists-of-names), and empty where no endpoint has a list of names; the text output says the same), `errors` (each with `code`, `record` and `message`, and for one path its `frame` and `port`), `observerErrors` (the same for what recorders cannot record, which do not change `ready`), `warnings` (the same, of both) and `files`. Warnings are printed too, and do not change the exit code.

### Names in flight-test files

A recorder is a software endpoint that only records. Its binding of a value has the name used now and earlier names, its alternates, so that old recordings can still be read.

```sh
icd-workbench names export <folder> --target <key or ID> --out <file> [--replace]
icd-workbench names resolve --catalogue <file> --channels <file>
```

`names export` writes the catalogue of one recorder: `format` `icd-workbench-names`, `formatVersion` 1, the `target`, and `names` by signal binding ID, each with `primary`, `alternates`, `lru`, `signal`, `unit`, `type` and `optional`, and with the path that the names are for: `bus`, `frame`, and at a receiver `subscription` and `port`. A name that is not assigned to a path is left out, since what its channel is cannot be told. The command says how many, with `--json` in `unassigned`. The unit is that of the binding, or of the ICD where the binding states none. `sha256` is that of the file without it, as compact JSON with the members in this order: `format`, `formatVersion`, `target`, `names`. It is the identity of the catalogue: record it with each result, and keep the file to repeat one. There is no date and no revision number.

`names resolve` looks up each name of a catalogue among the channels of a recording, as **Test against a channel list** does under **Names of channels…** on the page of the recorder, in **Software › Endpoints**. It takes no data folder. The channel list is a text file with one name on each line, or CSV with a name and, if wanted, a unit and a type; a first row with a column `name` is the heading.

| `status` | Meaning |
|---|---|
| `resolved` | The first name of `primary` and `alternates` that is in the list is there once, and what the list says of it fits. `checked` is false where the list does not state the unit and type that are expected |
| `ambiguous` | That name is there several times. `candidates` are the rows |
| `incompatible` | That name is there with a unit or type that does not fit. No other name is tried |
| `missing` | None of the names is there. `tried` lists them. For an optional binding a warning |

Names are compared letter by letter. A unit fits when it is the same unit, however it is spelled; one that would need converting does not. A type fits when every value of it is a value of the expected type. The class `unresolved` counts the errors: missing and not optional, ambiguous or incompatible. A catalogue whose content is not that of its `sha256` is refused.

### Verify a release

```
icd-workbench release verify <release folder> --project <folder> [--baseline <label>]
```

Holds the files of an exported release against `release-manifest.csv`, and the manifest against the baseline in the project.

| Finding | Level | What it means |
|---|---|---|
| `release-changed`, `release-missing` | Error | A file is not what was exported, or is gone |
| `release-unlisted` | Error | A file is in the folder and not in the manifest |
| `release-link` | Error | A file is a link to another place |
| `release-omitted-present` | Error | The manifest says a file was skipped or left out, but it is there |
| `release-listed-twice`, `release-entry` | Error | A line of the manifest contradicts another, or cannot be understood |
| `release-identity` | Error | The manifest names another revision, checksum, date or generator than the baseline, or its lines do not agree with what it says of the whole package |
| `release-baseline` | Error | The project does not have the baseline, or it is not the one you named |
| `release-baseline-altered` | Error | The baseline itself was changed since its release |
| `release-not-reproduced` | Error or warning | The file agrees with the manifest, but this program makes another one from the baseline |
| `release-not-mentioned` | Error or warning | This program would make a file that the manifest says nothing about |
| `release-omission` | Error or warning | The manifest says a file was skipped, but this program can make it |
| `release-generator` | Warning | Another program made the files: another version, commit or template |
| `release-incomplete` | Warning | Files were skipped because they were not ready |
| `release-policy-altered` | Error | The release policy in the baseline no longer matches its checksum, or what was found is of another policy or content |
| `release-required` | Error | The release does not hold a file that its release policy asks for |
| `release-not-evaluated` | Error | The release has a policy, and does not hold what was found by it |
| `release-not-checked` | Error | Its policy asks for a second check, and the release holds none |

The last four are only for a release made under a [release policy](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/release-policy.md). The command also prints the policy, and who says that the checks passed. It works out the checksum of the policy again. It cannot see that a second check was made: it says what the release says, and that this is not verified. A manifest that was made with the database can say more, and that is no error.

The files are made again from the baseline, with the options in the manifest, and compared. When the manifest names the very program that verifies, a difference is an error. When it names another one, the difference can come from that and is a warning. So verify with the version that exported the release, or add `--fail-on error,warning`.

Checksums show that files belong together. They do not show who made them. Somebody who changes a file, its line and the commit in the manifest gets warnings and no error.

#### What the manifest says

`release-manifest.csv` begins with the baseline: its ID, revision, checksum, date and the version it was released with. Then come:

| Row | What it is |
|---|---|
| `# Manifest version` | 2. A program refuses a manifest that is newer than it knows |
| `# Files made by` | The version of the workbench or tool that made the files, which can be later than the one that released the baseline |
| `# Source commit` | The commit it was built from. `+changes` means that the build had changes in no commit, and `not known` that it was built without Git. Such a build is never taken for the same as another |
| `# Template` | Each template with its SHA-256 |
| `# Option` | Each option of `export` that applies, with its value |
| `# Package` | `complete`, or how many files were skipped |
| `# Policy` | Only for a release made under a release policy, as the next one: the preset, number and checksum of the policy |
| `# Checked by` | Who says how the checks stood: the workbench or account that released it, or the account that checked it again. That account stands there alone only where the server of the governed project has the check in its records. Otherwise the row says that it is not verified |
| `# Audit project` | Only for a [governed project](approvals.md#what-is-recorded-and-where-that-ends), as the next two: its name in the database |
| `# Audit event` | The number of the last event of its audit history, and the sum of that event. Or `missing`, and why |
| `# Audit read` | When the server was asked, by its clock, in UTC |

After that, each file is `included` with its SHA-256, `skipped` because it was not ready, or `left out` by choice. A release has every file that the baseline gives. One that is skipped makes it incomplete. One that is left out does not, but is always listed. Use `--fail-on error,omitted` where no file may be missing for either reason.

The manifest is written last. A folder without one is an export that did not finish: export again to the same place, and only what is missing is written.

Manifests from before version 2 lack these rows. They stay valid, and every difference from what this program makes is a warning.

#### Make the files of an old release again

The same baseline, source commit and options give the same files, to the byte. Take them from the manifest, build the tool from that commit in a checkout of ICD Workbench, and export:

```sh
git checkout <source commit>
npm ci
npm run build:cli
node dist/cli/icd-workbench.js export path/to/icd --baseline 2.4 --option members=values --option simulink=yes --without pins --out again
```

This works for releases exported with a version that writes the source commit. A build tool or Node of another version can change the program without changing its commit. Compare the result with `release verify`, and keep the exported files themselves as well.

### Make a project governed

```
icd-workbench govern --project <name> --manager <account> --approval <name>... [--self-approval] --reason <text> [--check] --out <file.sql> [--replace]
```

Writes the script with which an administrator of a PostgreSQL database makes a project in it governed: protected against changes by users, not against the administrator of the database. It takes no data folder. **This command connects to nothing and changes nothing itself.** It needs no password. The administrator reads the file and runs it:

```sh
psql -X -v ON_ERROR_STOP=1 -d <database> -f govern.sql
```

The script is one transaction. It looks at the tables and the account, puts the protection into the database where it is not there yet, looks through every record of the project, and governs it. When anything is not as it has to be, it stops with the reason and changes nothing. With `--check` the script does all of that and takes it back at the end. While it runs, others in the database have to wait.

[Keeping projects in a database](database.md#make-a-project-governed) has all the steps, with what each account needs before and after.

- `--project` is the name of the project in the database, and `--manager` the account of the first project manager. The account has to exist.
- `--approval` names one approval that a release needs. Give it once for each.
- `--self-approval` lets people approve changes they wrote themselves. Without it nobody can.
- Earlier commits, releases and approvals stay to the letter. Earlier approvals are marked as not verified and never count.
- A governed project needs PostgreSQL 16 or newer, and is not made an ordinary one again. **ICD Workbench: Copy Project** makes an ordinary copy.
- The role `icd_members` is for editors only. An account in it can change and remove every project that is not governed, and can hold others up by locking the tables. Everybody else gets `icd_readers`.

With `--json`: `project`, `manager`, `approvals`, `selfApproval`, `check` and `files`.

### Bring the protection of governed projects up to date

```
icd-workbench govern update [--check] --out <file.sql> [--replace]
```

Writes the script with which an administrator brings the protection in a database that has governed projects already to the form that this version knows. It is needed once for each new form. From form 2 on a governed project can hold a flight software variable of a discrete, or a list of names of a software endpoint. Form 3 looks at more before something is approved or released: also at roles that an account may take on, at rights to settings, and at rights to the tables of the protection. It also has a commit wait while there are edits that nobody is noted for. Form 4 can hold a project to a release policy, and ask for a second check by an account that does nothing else. Form 5 takes software as blocks. One script leads there from any earlier form. This command connects to nothing. The script is one transaction, changes no record, rule, approval or right in a project, and is run as the one above. At its end it lists what approvals and releases wait for, with what to do. With `--check` it only tries, and gives the same list. Afterwards versions that know only the form before no longer open the governed projects of this database. See [Bring the protection up to date](database.md#bring-the-protection-up-to-date).

With `--json`: `check` and `files`.

### Export the audit history of a governed project

```
icd-workbench govern history <project> --database <url> --out <file> [--format json|csv] [--from <event>] [--to <event>] [--ca <file>] [--replace]
icd-workbench govern verify <file> [--database <url>] [--control <number>] [--ca <file>]
```

`govern history` writes what was recorded about one [governed project](database.md#make-a-project-governed) to a file. `govern verify` says whether such a file is unchanged, and whether it still agrees with the database. Both only read the database, in one read only transaction, with the rights the account has there. Every account with a right in the project can run them. Another account is refused, and no file is written.

- `--database` is `postgresql://account@server:port/database`. **The password is never written there.** It comes from the environment variable `ICD_WORKBENCH_PASSWORD`. Set it in a way that keeps it out of your shell history and of build logs.
- The connection is encrypted unless the server is this computer. `--ca` names a file with the root certificate of your organisation.
- `<project>` is the name of the project in the database.
- `--format csv` is for reading in a spreadsheet. A text that a spreadsheet would run as a formula gets an apostrophe in front. JSON, the default, is exact and holds every field.
- `--from` and `--to` are numbers of events, both included. A file with a range holds events only: no records from before the project was governed, and no refused attempts.

#### What is in the file

The file holds no time of the export and no name of who made it. Two exports of the same history are the same, byte for byte.

| Part | What it holds |
|---|---|
| `earlier` | The commits, releases, approvals and accepted warnings that the project held when it was governed, however they got there. **They are not verified**: the names in them are recorded names (`recordedName`), and `account` is empty. `seal` is the sum of the stored record then, and `asSealed` is false when the record is not that any more |
| `events` | What the server recorded, in the order of its numbers: the account, the time of the server in UTC, the action, the IDs, checksums before and after where there are any, the reason, and the sums. For a commit the reason is its message. For an accepted warning `before` and `after` are checksums of what was said. `record` is the stored text of the event, with every field |
| `refused` | Attempts that the server refused, by their own numbers. They are in no sum, and one can be missing: see [the design](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/governed-projects.md#25-the-records) |

The JSON file is one object: `format` (`icd-workbench-audit`), `formatVersion` (1), `project`, `range`, `last` (number and sum of the last event in the file), the three parts with one entry on each line, and `control`. The CSV file has one row for each entry and a last row with the control number. `formatVersion` goes up with every change of the fields, also with a new one, as the check compares to the letter. A JSON file of a newer version is refused with exit code 30.

#### What the check shows, and what not

The **control number** is a checksum (SHA-256) over the file. `govern history` prints it. Keep it apart from the file, and give it to `govern verify --control`.

| `govern verify` | Shows |
|---|---|
| The file alone | That it fits its control number, that nothing is there twice or out of its place, and in JSON that each event fits its sum. The message of a commit is in no sum of an event. **Whoever changes a file can work all of these out again** |
| With `--control` | That the file is the one the number was printed for, when the number was kept out of reach of whoever could change the file |
| With `--database` | Entries that are in only one of the two, entries that differ, how many entries the database holds that are newer, and what the server itself finds changed in its records. Newer entries are no fault. **A file whose end was cut off looks like an older one**, so give `--control` as well |

A governed project is protected against changes by users. **The administrator of the database is trusted.** They can change the records and work out all sums again, and then the database agrees with itself. Only a file or a control number that was kept where they cannot change it shows that: the check then finds entries that are different or missing. A file says nothing about what happened before it was made, so export regularly.

With `--fail-on`: `changed` (the control number), `altered` (sums that do not fit, in the file or the database), `missing` and `different`, and for the manifest of a release `untold` (whether it matches cannot be told). All of them by default.

With `--json`, `govern history` gives `project`, `format`, `range`, `control`, `last`, `entries`, `files` and `findings`: events in the database that do not fit their sums. They do not change the exit code of the export. `govern verify` gives `project`, `range`, `control`, `last`, `unchanged`, `database` (null without `--database`) and `findings`.

#### Hold the history against a release

```
icd-workbench govern verify icd-release-.../release-manifest.csv --database <url> [--ca <file>]
```

The manifest of a release of a governed project names the last event of the audit history and its sum. Each sum covers the event and the sum before it, so this one number stands for the whole history up to it. `govern verify` works the sums out again from what the database holds, and has the server look at its records:

| `verdict` | When | Exit code |
|---|---|---|
| `matches` | The history still leads to that event, and the records fit it. Newer events are counted and are no fault | 0 |
| `does not match` | That event is gone or is another one, an event or a record was changed, or the number in the manifest was | 20 |
| `cannot be told` | The manifest holds no number, or says that it is missing, or no `--database` is given | 21 |

When the database cannot be reached or read, the exit code is 30. `--control` is not for a manifest. The files of the release are not looked at: that is [`release verify`](#verify-a-release).

**Keep the files outside the database**, out of reach of its administrator. Whoever can change the manifest can change the number in it.

With `--json` it gives `release` (`baseline`, `revision`, `checksum`), `project`, `last`, `read`, `verdict`, `why` it cannot be told, `database` (`newer`, or null) and `findings`.

## Exit codes

| Code | `outcome` | Meaning |
|---|---|---|
| 0 | `ok` | Nothing that `--fail-on` names was found |
| 20 | `failing` | Something is wrong: a check fails, something known to be wrong blocks a release, a critical path is over its limit, a header or a connection plan is not ready, a release file was changed, a commit or a release is gone, a Git merge has an open question or is not what the rules give, an exported audit history was changed, or it or the manifest of a release does not agree with the database |
| 21 | `not assessed` | Nothing is known to be wrong, but critical paths cannot be judged, only what is not assessed blocks a release, or whether the audit history matches a release cannot be told |
| 22 | `not the same` | With `blocks generate --check`: a generated file is not what would be written |
| 30 | `invalid` | The project, release policy, baseline, release, database or exported audit history cannot be read or used |
| 2 | `usage` | The command is not written correctly, or names a baseline, bus or configuration that is not there |
| 1 | `fault` | The tool itself failed, or could not write a file. Node ends with 1 too when it cannot run the tool |

`--fail-on` takes a list, separated by commas, or `none`. It only decides the exit code. The output is the same.

A name that the command does not know, a misspelled rule too, ends it with exit code 2 before anything is read. The message names each such name, with the known one that is close to it. This holds for names separated by commas and for `--fail-on` given several times. The names that other options take, such as `--bus`, `--lru`, `--without` and `--option`, are refused too, with what there is.

| Command | Names | Default |
|---|---|---|
| `validate` | `error`: an open error, or a critical path that fails. `warning`: an open warning, not one that was accepted. `unassessed`: a critical path that cannot be judged. `estimated`: one that is within its limit by estimate only. `open`: anything else that could not be assessed or is an estimate. `rule:<name>`: an open finding of one rule, such as `rule:lone-device`. `--help` lists the names. Only with `--since`: `coverage`, an open loss of coverage, and `rule:coverage-…` for one kind of it. `rule:coverage-retired` finds signals, LRUs and buses with a load limit that were taken out, which `coverage` does not | `error,unassessed` |
| `timing` | `error`, `unassessed`, `estimated` | `error,unassessed` |
| `diff` | `change`: any difference | `none` |
| `impact` | `update`: an LRU has to be updated. `unknown`: the effect is not known | `none` |
| `connections` | `not-ready`: the plan has an error | `not-ready` |
| `names resolve` | `unresolved`: a name is not resolved | `unresolved` |
| `generate` | `not-ready` | `not-ready` |
| `blocks generate` | `left-out`: a block, and what holds or calls it, is not generated. `not-tested`: the test of a block runs nothing yet, as its hand code is not written or has no label, or no case has a step, or the test programs are left out | `left-out` |
| `export` | `skipped`: a file was not made because it is not ready. `no-audit`: the number of the audit history was asked for and is missing | `none` |
| `records` | `error`, `warning`: an approval is gone or was changed | `error` |
| `merge` | With `--check`. `differs`: the merge is not what the rules give. `neither`: both branches changed a value, and the merge has neither. `unfit`: what was put together does not fit. `unjudged`: it cannot be compared (exit code 21), such as a merge of three branches | all of them |
| `release verify` | `error`, `warning`, `omitted`: a file was skipped or left out | `error` |
| `release check` | `failing`: something known to be wrong blocks. `unassessed`: something that is not assessed blocks | `failing,unassessed` |
| `govern verify` | `changed`, `altered`, `missing`, `different`, `untold` | `changed,altered,missing,different,untold` |

`unassessed`, `estimated`, `open`, `untold` and the `unknown` of `impact` lead to 21, everything else to 20. When both apply, it is 20.

## JSON

`--json` prints one object in place of the text, also when the command fails. `formatVersion` goes up when a field is removed, renamed or changes its meaning. A new field does not change it, so ignore what you do not know.

| Field | What it is |
|---|---|
| `format` | `icd-workbench-cli` |
| `formatVersion` | 1 |
| `tool` | Version of the tool |
| `command` | Such as `validate`, or null |
| `exitCode`, `outcome` | As above |
| `error` | Why nothing was done. Then none of the fields below are there |
| `project` | `folder` as you gave it, `revision` of the stored content, `version` that the results are of |
| `failOn` | What was asked to fail |
| `notes` | Things to know about how the project was read |
| `summary` | Counts |

### Keys

Every result has a `key`. It is made of the rule and the permanent IDs of the records, and does not change with a rename, a reworded text or another order in the files. LRUs and buses are written as in `project.json`, for example `lone-device:{ICD-BUS-0004}`. This is the same key that an accepted warning is stored under. The keys of a few rules hold more, such as the text of a reference that leads nowhere, and the key of something not assessed ends in a checksum of its reason.

Lists are in a fixed order: findings by level and then by key, everything else by key or path.

### `validate` and `timing`

| Field | What it is |
|---|---|
| `findings` | Each with `key`, `rule`, `level` (`Error`, `Warning`, `Info`), `status` (`open`, `accepted`, or `reopened` when it was accepted on other evidence), `item`, `realizations`, `text`, `actual`, `expected`, and the `reason` why it was accepted |
| `records` | In a finding: the records it is about, each with `kind` and `id`. The kind `part` is a message on a bus, a frame or a channel |
| `realizations` | In a finding, and in `unassessed`: the IDs of the messages on a bus that `item` names, such as `ICD-PHY-0302` for `AirData_Status on A429-TX3`. Empty when `item` names something else. Go by these or by `key`, since names can change |
| `unassessed` | What could not be judged or rests on an estimate: `key`, `item`, `realizations`, `text`, and the `screen` where it is fixed |
| `passing` | Rules with nothing to report |
| `assumptions` | What the load and timing figures take for granted |
| `paths` | Critical paths, and in `timing` all of them: `key`, `message`, `signal` and `receiver` with `id` and `name`, `critical`, `limitMs`, `state`, `verdict`, `reasons`, `routes`. `receiver` is null when there is none |
| `routes` | Each way over a `bus`: `realization`, `frame` or `channel`, `state`. When it was timed also `delayMs`, `complete`, `marginMs`, and in words `delay` and `margin`. While `complete` is false, `delayMs` is only the part that is known, or null when there is no limit to it |
| `summary` | `errors`, `warnings`, `accepted`, `reopened`, `unassessed`, and `paths` by verdict. In `timing`, `withoutLimit` counts the paths that have no limit |

With `--since`, `validate` has `coverage` too:

| Field | What it is |
|---|---|
| `since` | The baseline: `label`, `id`, `revision`, `checksum` |
| `findings` | Each with `key`, `rule`, `kind` (`loss`, `retired`, `mended`), `status` (`open`, `accepted`, `reopened`, `retired`, `mended`), `item`, `text`, the values `before` and `after`, `signals` and `lrus` with `id` and `name`, the place to `open` in the workbench, `evidence`, and the `reason` why it was accepted |
| `summary` | `open`, `accepted`, `retired`, `mended` |

### `diff` and `impact`

| Field | What it is |
|---|---|
| `from`, `to` | The two versions |
| `items` | In `diff`, each changed record: `key`, `collection`, `id`, `name`, `kind` (`added`, `modified`, `removed`) |
| `changes` | In an item: `path` of the field, `nature` of the change, `before` and `after` as stored, null where there is none |
| `changed` | In `impact`, the keys of the changed records |
| `devices` | Each LRU with `id`, `name` and the most it has to do as `action`: `Update`, `Unknown`, `Read only`, `None` |
| `rows` | Each path that is reached: `key`, `action`, `route` (`Added`, `Removed`, `Retained`), `role`, `device`, `signal`, `message`, `bus`, `realization`, `variable`, `requirement`, `natures`, `margin`, `busLoad`, `why`, `unknown` |
| `requirements` | Software requirements on these paths |
| `untraced` | Changes whose effect is not known |
| `summary` | `items` and `values` in `diff`; `update`, `unknown`, `readOnly`, `none` in `impact` |

### `generate` and `export`

| Field | What it is |
|---|---|
| `members` | `values` or `raw` |
| `headers` | Each with `key`, `bus`, `language`, `ready`, `reasons` why not, and the fields of a file |
| `folder` | Folder of the release, or null |
| `files` | Each with `key`, `path`, `state`, `sha256`, `bytes`, `reason` |
| `state` | `written`, `unchanged` (it was there already), `made` (nothing was to be written), `skipped`, `left out`, `failed` |
| `complete`, `missing` | Of `export` of a release with a release policy: whether the package has all that the policy asks for, and what it lacks, each with `key`, `item` and `text` |
| `audit` | Of `export` with `--database`: `project`, `number`, `sum` and `read`, or `missing` and `detail` why. Null when no manifest was made |
| `summary` | `ready`, `notReady`; `made`, `skipped`, `leftOut`, `failed` |

### `names export` and `names resolve`

`names export`: `target` (`id`, `key`), `catalogue` (its `sha256`) and `files`. `names resolve`: `catalogue`, `names`, each with `id`, `primary`, `level` (`ok`, `warning`, `error`), `status` and, as the status has them, `name`, `channel` (`name`, `unit`, `type`, `row`), `as`, `checked`, `candidates`, `why` or `tried`; and `summary` with `resolved`, `warnings` and `errors`. It has no `project`, since it opens none.

### `records`

| Field | What it is |
|---|---|
| `from`, `to` | The earlier state and this one: folder and revision |
| `findings` | Each with `key`, `level`, `text` |
| `allowed` | Changes to earlier records that are in order: `key` and `text` |
| `added` | `commits` and `releases` that are new, each with `id` and `label` |
| `summary` | `errors`, `warnings`, `commitsAdded`, `releasesAdded` |

### `merge`

| Field | What it is |
|---|---|
| `ours`, `theirs` | The two commits |
| `questions` | Each with `number`, `id`, `path`, `where`, the values `base`, `mine` and `theirs` in words, and `chosen` (`mine`, `theirs` or null) |
| `unfit` | What does not fit: `key`, `text`, `accepted`. Empty as long as a question is open |
| `remarks` | What was put together without a question, in words |
| `written`, `files` | Whether files were written, and which |

With `--check`: `compared` (false where there was nothing to compare, with `why`), `merge`, `ours`, `theirs`, `differs` (each with `key` and `text`), `neither` and `answered` (as `questions`, without a number; `answered` says in `has` which version the merge has), `unfit` (`key`, `text`) and `summary` with the number of each.

### `simulation`

`files` as above, and in `summary` `made` and `failed`.

### `release verify`

| Field | What it is |
|---|---|
| `release` | What the manifest says it is: `baseline`, `revision`, `checksum`, and the `label` in the project, or null. Also `manifestVersion`, `generator`, `commit`, `templates` by name, `options` and `complete`. For an old manifest `manifestVersion` is 1, and `generator`, `commit`, `templates` and `options` are null. Of a release with a policy also `policy` (`number`, `preset`, `checksum`), `evaluation` (its `result`, or null) and `checked` (as the release holds it, or null) |
| `findings` | Each with `key`, `level`, `path`, `text` |
| `files` | Each line of the manifest: `path`, `listed` (what the manifest says), `state` (`ok`, `changed`, `missing`, `link`, or as listed), `sha256`, `reason` |
| `summary` | `errors`, `warnings`, `files`, `omitted` |

## GitHub Actions

The examples expect the built file in the repository of the data, as `tools/icd-workbench.js`, and the data in `icd/`. They have not been run as they stand here.

A check of every pull request. The base branch is checked out beside it, and the differences and what they reach go into the summary of the run:

```yaml
name: ICD
on: pull_request
permissions:
  contents: read
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with: { path: head, persist-credentials: false }
      - uses: actions/checkout@v7
        with: { path: base, ref: '${{ github.event.pull_request.base.sha }}', persist-credentials: false }
      - uses: actions/setup-node@v7
        with: { node-version: 24 }
      - name: What changes
        run: |
          {
            echo '```'
            node head/tools/icd-workbench.js diff head/icd --against base/icd
            node head/tools/icd-workbench.js impact head/icd --against base/icd
            echo '```'
          } >> "$GITHUB_STEP_SUMMARY"
      - name: Checks and critical paths
        run: node head/tools/icd-workbench.js validate head/icd --fail-on error,unassessed
      - name: Report
        if: always()
        run: node head/tools/icd-workbench.js validate head/icd --json --fail-on none > icd-checks.json
      - uses: actions/upload-artifact@v7
        if: always()
        with: { name: icd-checks, path: icd-checks.json }
```

A pull request can change the tool too when it is in the same repository. Where that matters, run the one from `base/`.

That commits and releases were only added, for a branch that is [protected](git.md). The tool is the one of the base branch, so that a pull request cannot bring its own:

```yaml
name: ICD records
on: pull_request
permissions:
  contents: read
jobs:
  records:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with: { path: head, persist-credentials: false }
      - uses: actions/checkout@v7
        with: { path: base, ref: '${{ github.event.pull_request.base.sha }}', persist-credentials: false }
      - uses: actions/setup-node@v7
        with: { node-version: 24 }
      - name: Commits and releases were only added
        run: node base/tools/icd-workbench.js records head/icd --against base/icd
```

The tool and the project have to be on the base branch already. Before that it fails with exit code 1 or 30. A pull request can still change this file itself, so give `.github/` owners of its own.

To hold a build to a release, verify it and generate from the baseline and not from the working copy:

```yaml
      - run: node tools/icd-workbench.js release verify releases/icd-release-2.4-r118 --project icd --baseline 2.4
      - run: node tools/icd-workbench.js generate icd --baseline 2.4 --lang c --out "$RUNNER_TEMP/headers"
```

### A release policy that a pull request cannot weaken

`release check` with the policy and the tool of the base branch:

```yaml
name: ICD release
on: pull_request
permissions:
  contents: read
jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with: { path: head, persist-credentials: false }
      - uses: actions/checkout@v7
        with: { path: base, ref: '${{ github.event.pull_request.base.sha }}', persist-credentials: false }
      - uses: actions/setup-node@v7
        with: { node-version: 24 }
      - name: Nothing blocks a release
        run: node base/tools/icd-workbench.js release check head/icd --policy base/icd/release-policy.json
```

A pull request that weakens `release-policy.json`, or removes it, is still held to the one of the base branch. The file has to be on the base branch already, else the job ends with exit code 30. Give `release-policy.json`, `project.json`, which names the approvals, and `.github/` owners of their own.

The job passes only when nothing blocks a release of the branch. So everything has to be committed in the workbench, and the approvals that the policy asks for have to be recorded.

## TeamCity

A command line build step fails when the exit code is not 0. This one tells the cases apart in the build status:

```sh
node tools/icd-workbench.js validate icd --json > icd-checks.json
code=$?
case $code in
  0)  ;;
  20) echo "##teamcity[buildProblem description='ICD checks fail' identity='icd-failing']" ;;
  21) echo "##teamcity[buildProblem description='ICD: critical paths are not assessed' identity='icd-unassessed']" ;;
  30) echo "##teamcity[buildProblem description='The ICD project cannot be read' identity='icd-invalid']" ;;
  *)  echo "##teamcity[buildProblem description='The ICD tool failed' identity='icd-fault']" ;;
esac
exit $code
```

Run it with **Custom script**, which does not stop at the first command that fails. Add `icd-checks.json` to the artifact paths. For a pull request, attach a second VCS root with the target branch, checked out to `base`, and add `diff icd --against base/icd`.
