# A project in Git: who may change what, and who approved

For a team that keeps the data folder in a Git repository and needs to know who approved a release, and that no old commit or release was changed.

**The workbench cannot do this for a folder.** Whoever can write the files can change everything in them. A name on a commit, an approval or a release is a recorded name: it was typed, and nobody checked who typed it. The place where the repository is hosted knows its users and can refuse a change. This page says how to set that up, for GitHub as an example. Others have the like under other names.

The settings below were taken from GitHub's documentation. They have not been tried with a team. Some depend on your plan.

## What you get

| Question | Answered by |
|---|---|
| Who approved this change? | The review of the pull request, by the account that gave it |
| Could somebody approve their own change? | The rules of the branch |
| Who made this Git commit? | Its signature. It does not say that anyone looked at it |
| Was an old commit or release of the workbench changed? | `icd-workbench records`, as a check that has to pass |
| What exactly was released as 2.4? | A signed tag with the checksum of the release |

## Set it up

You need the rights of an administrator of the repository. Agree on it with the team first: from then on nobody can push to `main`.

**1. One repository for the data**, apart from the code, with the data folder in it, for instance as `icd/`.

**2. Say who owns what.** In `.github/CODEOWNERS`:

```
/icd/      @your-org/icd-reviewers
/icd/release-policy.json  @your-org/icd-admins
/tools/    @your-org/icd-admins
/.github/  @your-org/icd-admins
```

The second line is for a project with a [release policy](#a-release-policy): a later line counts before an earlier one. The last two lines matter as much as the first: whoever can change the check can switch it off. One approval from an owner is enough, however many are named on a line. Where two groups have to approve, such as systems and safety, a rule for the branch can ask for a team for each path. That is for repositories of an organisation.

**3. Add the check** from [the command line tool](cli.md#check-that-records-were-only-added) and let it run once, so that GitHub knows its name.

**4. Protect `main`** with a ruleset:

| Rule | Why |
|---|---|
| Require a pull request, with at least one approval | Nothing gets in without a review |
| Require review from code owners | By the people who may |
| Dismiss stale approvals when new commits are pushed | An approval is for what was looked at |
| Require approval of the most recent reviewable push | Whoever pushed last cannot be the one who approves. It looks at the last push only |
| Require status checks: the check of step 3. Branches have to be up to date | Commits and releases are only added |
| Require signed commits | Each commit belongs to an account. A commit made by the merge button is signed by GitHub, not by a person |
| Block force pushes, restrict deletions | The history stays |
| No one on the bypass list | Otherwise the rules do not hold for them |

**5. Protect the tags of releases**, for instance `icd-*`: only release managers may create them, and nobody may move or delete them.

## Work with it

1. Work on a branch. Commit in the workbench, save, then `git commit` and push. Open a pull request.
2. The reviewer looks at the changes in the workbench, with the branch checked out, and approves the pull request.
3. **For a release**, make a pull request of its own: release in the workbench, save, commit, push. The reviewer compares the checksum under **Baselines** with the one in the pull request, and writes it into the review.
4. After the merge the release manager signs a tag on that commit:

```sh
git tag --sign icd-2.4 --message "ICD release 2.4, checksum <checksum>"
git push origin icd-2.4
```

`git verify-tag icd-2.4` says later who signed it.

Approvals on the Baselines screen can still be used as [notes](approvals.md#approve). Where proof is needed, the review in the pull request is what counts.

## A release policy

A project can have a release policy, which says what blocks a release. In a folder it is the file `release-policy.json`, and whoever can write the files can change it. So give it owners of its own, as in step 2, and have a required check judge each pull request with the policy of the base branch too. A pull request can then not ease the rules that it is judged by:

```sh
git worktree add ../base origin/main
icd-workbench release check icd --policy ../base/icd/release-policy.json
```

[`release check`](cli.md#check-whether-it-can-be-released) says what each exit code means. A [second check by an account of its own](checker.md) is only for a governed project in a database.

## Finish a merge

When `git merge` stops in the data folder, [`icd-workbench merge`](cli.md#finish-a-git-merge) puts the two versions together as a save would, and asks only where a person has to decide:

```sh
git merge other-branch                          # stops
icd-workbench merge icd                         # lists the questions, or writes the files
icd-workbench merge icd --choose 1=mine --choose 2=theirs
git diff                                        # look at it, and open the folder in the workbench
git add -A icd && git commit
```

Two fields of one port, or two ports side by side, need no answer. Where both branches joined a line to one in port, it names the block, the port and both signals. A message that one branch removed and the other edited is one question, and the answer brings back or removes all of it.

The commits that both branches made in the workbench stay as they were made, next to each other, as after a merge that Git did alone. A save on a shared folder would put yours after theirs. Here others may have them already.

To begin again before anything was written, end the merge with `git merge --abort`. After the command has written, or you have edited files, Git can refuse that, as its own list of the files is older than what is there. Then bring that list up to date first. This takes the whole folder back, new files in it too, so put what you need of it somewhere else before:

```sh
git add -A icd
git merge --abort
```

Where both branches made a release, the later one is the current one.

The sections below say how to settle the files by hand. That is needed after `git rebase`, `git cherry-pick` or `git stash pop`, which the command refuses. In place of a rebase, type `git rebase --abort` and use `git merge`.

**Look at a merge that did not stop, too.** One branch removes a block and makes one like it, and the other branch changes the old one. Git takes the new file for the old one under another name, puts the change into the new block, and says nothing. The same happens with LRUs, messages and receivers, which have a file each. Two things help:

```sh
git config merge.renames false        # in each clone: Git then stops here
icd-workbench merge icd --check       # after the merge, or as a check of each pull request
```

`merge.renames` is a setting of the clone and counts for all files in it. A host that merges with a button does not read it, so the check is what counts there.

**Why it is no merge driver.** Git calls a driver for one file at a time. It cannot see that a line leads to a block that is gone, or that two blocks have one name. It has to be set up in every clone, and hosts do not run it.

## One branch removed a message, and the other edited it

A message is several records with a file of their own: its definition, the message with what it is sent on, and one file for each receiver. Git stops only at the file that one branch edited and the other removed (`CONFLICT (modify/delete)`). It takes all the other files away without a word. After `git add` alone the definition would be there and the message would not. The workbench says so on opening, and names what is still removed.

Settle it before you commit the merge, with [the command](#finish-a-merge), or by hand in the folder of the project:

- **Keep the edit.** Take the files of the message from the branch that edited it. That is `HEAD` when it is the branch you are on:

```sh
git checkout <branch> -- definitions/ICD-DEF-0142 messages/ICD-MSG-0142.json 'subscriptions/ICD-SUB-0142-*'
git add -A
```

  If Git also stopped at a file in `committed/`, remove that one with `git rm`: the removal was committed in the workbench. The message then shows on **Changes** as added, to commit with a message.
- **Keep the removal.** Remove the files that Git stopped at, with `git rm`. Nothing else is left of it.

A definition that other LRUs send as well has more than one message, each with its own file. Definitions that are named by a description stay when their last message goes. An LRU, a bus or a signal is one record, and Git stops at it. What pointed to it, such as the bus of a port, was emptied by the other branch: enter it again, or take that file from the branch that edited as well.

On one shared folder or a database there is nothing to settle by hand: the workbench asks once. The question says what comes back or goes, and the answer brings back all of it or removes all of it.

## Software endpoints and signal bindings

The folder `integration/` holds [integration data](data-format.md#integration), which a commit and a release of the workbench leave out: commit it with `git` like the rest. Bindings that two people enter for different LRUs or endpoints merge by themselves. Where both added to one place, Git stops and names the file: keep the lines of both, with a comma between them. If both bound the same value, both bindings are kept, and one of them is to be removed.

## Flight software variables

Each LRU has a file of its own for its flight software variables, [`software/<LRU>.json`](data-format.md#software), and a second one in `committed/software/` for what is committed. Branches that add to different LRUs merge by themselves. Where two branches add to the same LRU, Git can stop, in one or in both of the files:

```
<<<<<<< HEAD
{ "place": 8, "mapping": { ..., "variable": "added_here", ... } }
=======
{ "place": 8, "mapping": { ..., "variable": "added_there", ... } }
>>>>>>> other
```

Keep the lines of both, with a comma between them, remove the three lines of Git, and do the same in the other file if Git stopped there too. Every line but the last one before `] }` ends in a comma, and no line is there twice. Two lines can have the same `place`. Where both lines are for the same signal, source and path, they are two names for one value: keep one of them. Then open the folder in the workbench, which names a file that is not right, before you `git add` and commit.

## Blocks of software

Each [block](data-format.md#blocks) and each type has a file of its own, and each port, element and state in it has lines of its own. Branches that change different blocks, or different ports of one block, merge by themselves. So do branches that each add a block, and the places on the diagram.

Git stops where both branches changed one thing, and names the file in `blocks/` or `block-types/`. All that is said of one port, element or transition is on two lines next to each other, the ID with its description and the rest. On one line is also the rate of a block with its start step. So Git also stops where both changed two fields of one port, or one its description and the other a field. In that last case take the changed line of each. Otherwise take the line of one branch, and never put a line together from both. Where a block that is committed differs, Git also stops at the file of the same name in `committed/`: settle both the same way. The workbench does not open the folder before that, and says which file it is.

Git can also stop where both branches added a port, an element or a state, and the two came next to each other in the file. Keep both, each one whole, with a comma between them. Lines that both have alike stand only once, outside the lines of Git, so look that each has all of its own.

Two edits can merge and still not fit: one branch removed a block that the other joined a line to. The folder then opens, and the line leads nowhere. Look at the blocks that both branches touched before you commit the merge.

`block-places.json` only says where blocks are drawn. If Git stops there, take either side, or `git add` it as it is: of two places for one block the later one counts.

## What remains open

- **Administrators of the repository** can change the rules, and GitHub itself is trusted. Keep a copy of the tags and the repository elsewhere if that matters.
- **An account can be used by somebody else.** Require a second factor for the organisation.
- **The review is of files, not of a checksum.** The host does not know what a release is. Only the reviewer connects the two, in step 3.
- **Two people changed the design, one pushed**: the other one can approve. Git shows who made which commit, but the rule asks only about the last push.
- **The check compares two states.** It says nothing about what was in `main` before it was set up, and nothing about changes to signals, messages and other data, which are what people review.
- **Copies** of the folder outside the repository are not protected.

This page is about a folder. A project in a PostgreSQL database can be [governed](approvals.md): there the server checks who approves and releases.
