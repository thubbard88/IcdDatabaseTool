---
name: contribute
description: How work goes into ICD Workbench - branches, commits, changelog, pull requests, CI, reviews, working on several issues at once with several agents, and what only the owner decides. Use it before the first commit and before opening or merging a pull request.
---

# Contribute

## Start

- Read the whole issue and its comments. Check that it is not in `main` already: search the code and `git log --grep="#<number>"`.
- `main` is protected. Work on a branch from a fresh `origin/main`. If the person has their own checkout open, do not switch its branch: use `git worktree add`.
- A large change begins with a page in `docs/design/`: the problem, the choice with its reason, what is left out, the packages, the tests, and the questions for the owner with your advice. Look at `docs/design/change-sets.md` as an example.
- Questions that only the owner can answer: what blocks a release, what is stored for good, what existing projects will notice. Ask them together, each with your advice, and go on with the rest.

## Commits

- Small steps that each pass the typecheck. The subject says what the program does now, in a plain sentence, with the issue: `Let only one program take away a lock that was left behind (#388)`.
- **No "Co-Authored-By" line.** This is a rule of the owner, also when your tool adds one by default.
- Do not mix a clean-up with a change of behaviour. Do not reformat lines that you do not change.
- Never commit the output of `npm run package`, a sample folder of your own, or a picture with a path or a name of a person in it.

## Before the pull request

- [ ] `npm run typecheck`, related tests, then the full run (skill `run-and-test`), `npm run package`
- [ ] docs and `CHANGELOG.md` ("Not released yet": one line, for a user, with the issue)
- [ ] read your own diff from top to bottom, as a stranger
- [ ] `git log -i --grep=co-authored-by origin/main..HEAD` is empty

The text of the pull request says what changes for a user, what was decided, what was tested, and what was not. Write `Closes #<number>` only when all of the issue is done.

## Merge

Merge only when the person you work for has said that you may. Required: `test` and both `smoke` checks. Read the others too, and wait for Windows, macOS and PostgreSQL when storage or sessions changed. After the merge, say in the issue what is done and what is left, close what is finished, and delete the branch.

## A review

Look for what can go wrong for a person with real data, in this order: lost or wrong data, a wrong figure that looks right, a release that should have been blocked, an old project that cannot be opened, then speed, then words. Try to break it: write the test that would fail. Give the steps that lead to the fault, and say when you could not check something.

Saving, stored data and the protection get a second review by somebody who did not write them.

## Several agents at once

- One worktree and one branch for each. Say which files belong to whom. Shared types go in the first commit, so that others can build on them.
- Parts that belong together are joined on one branch, and the full run is done there once. Not everybody runs everything.
- A computer with 14 cores takes about eight agents that each use two processes. More only make tests run into their time limit.
- A brief holds: the goal, the design page, what is decided, what not to touch, which tests, and how long the report may be. The agent knows nothing else.
- The report of an agent is not a proof. Read the diff and run the tests.

## Only the owner

A release, a tag, the publisher name, settings of the repository, the licence, and every decision that a design page lists as theirs. `docs/releasing.md` has the steps. A released file is never replaced.
