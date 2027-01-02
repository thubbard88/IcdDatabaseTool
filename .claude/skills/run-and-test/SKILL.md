---
name: run-and-test
description: Build, start and test ICD Workbench, choose the right tests for a change, record answers again, and read a failing CI job. Use it before the first command in this repository and whenever a test or check fails.
---

# Run and test

## Commands

| To | Command |
|---|---|
| Check the types (four configurations) | `npm run typecheck` |
| Run some tests | `npx vitest run test/checks.test.ts test/health.test.tsx` |
| Run tests by a word in their file name | `npx vitest run supplier` |
| Look at the page in a browser, with the sample, without an editor | `npm run dev` |
| Start the extension | F5 in VS Code ("Run ICD Workbench extension") |
| Build the package | `npm run package` |
| Drive the package in a throwaway editor | `npm run smoke -- stable` (after `npm run package`) |
| Write a sample folder | `npm run sample-data -- <new folder>` |
| Compile and run the C++ cases in `test/cpp`, as C++17 and C++20. Skipped without a compiler | `npm run cpp-check` (see `test/cpp/README.md`) |
| Measure speed | `npm run benchmark -- --check --part=people` (or `project`) |

`npm run package` also fails when a file would ship that is not on the list in `scripts/checkPackage.mjs`.

## The full test run

About 9,000 tests in 540 files. In one go it is slow, and on a busy computer tests run into their time limit of 5 s. Split it, at the same time:

```sh
for i in 1 2 3 4; do npx vitest run --shard=$i/4 --maxWorkers=2 --testTimeout=30000 > "$TMPDIR/icd-$i.log" 2>&1 & done; wait
grep -hE "Tests  |FAIL" "$TMPDIR"/icd-*.log
```

This takes about 4 to 5 minutes on a computer with 14 cores. Use fewer shards on a smaller one. Look at the log, not only at the end of a pipe: `| tail` hides the exit code. While you work, run only the related tests.

## Which tests

| You changed | Run at least |
|---|---|
| Any import | `test/architecture.test.ts` |
| A check or a calculation | its own test, `test/checks.test.ts`, `test/checkRules.test.ts`, `test/checkAnswers.test.ts`, `test/sample.test.ts` |
| What a function keeps (`once`, `seenAlone`) | `test/keptResults.test.ts` |
| A text or a screen | its own test, `test/oneWordOnly.test.ts`, `test/untilChecked.test.ts`, `test/contrast.test.ts` |
| A button or tab that a help page names, or `docs/help` | `test/helpPages.test.ts` |
| An import or export | `test/files.test.tsx` |
| A stored field | `test/dataFormat.test.ts`, `test/format*.test.ts`, `test/jsonFiles.test.ts`, `test/contract.test.ts`, `test/postgres*.test.ts` |
| Saving or sessions | `test/session.test.ts`, `test/sessionRaces.test.ts`, `test/severalWriters.test.ts`, `test/twoLocks.test.ts`, `test/interrupted.test.ts` |
| Governed projects | `test/governed` |
| The command line | `npx vitest run cli` |

## How tests are written

- jsdom and Testing Library by default. A test without a page starts with `// @vitest-environment node`.
- Render a screen as `<ProjectProvider initial={project}><Shell /></ProjectProvider>` and find things by role and name, as a person does. `test/files.test.tsx` is a good example.
- Wait for a result (`findBy…`, `waitFor`), never for a number of milliseconds. A fixed wait passes here and fails on a slow Mac in CI.
- `test/setup.ts` makes random record numbers count up from 100000, so a test can name them.
- Put projects together from `sampleProject()`, `redundantExample()` or a fixture in `test/*Fixture.ts`. Storage in the form that the page reads is in `test/present.ts`.
- Many tests play random series. A failure names its seed: run it again with that seed before you change anything.

## Answers that were recorded

Some tests hold the program against answers from before a change: `test/checkAnswers.json`, `test/fixtures/format1`, `test/governed/installed`. When one fails, first find out whether the *program* is wrong. Only when the change is meant:

- `RECORD=1 npx vitest run test/checkAnswers.test.ts`, then look at which kinds of findings changed.
- `npx vitest run test/governed/installed.test.ts -u`, only for a form that no version has shipped. See the skill `governed-projects`.

Never loosen an assertion to get a green run.

## PostgreSQL

Without a server the tests use PGlite, which is PostgreSQL inside Node with one session. It cannot show two transactions at the same moment, passwords or TLS. Tests that need a real server are skipped. With one: `ICD_TEST_POSTGRES=postgres://user:password@localhost:5432/postgres`. The account must be able to make databases and roles. Use a server only for tests, never one with somebody's data. CI runs them on versions 16, 17 and 18.

## CI

| Job | Required for `main` | Finds |
|---|---|---|
| `test` (typecheck, package, four parts of the tests) | yes | most |
| `smoke (minimum)`, `smoke (stable)` | yes | the real package in the oldest and the current VS Code |
| PostgreSQL 16 and 18 | no | another server version |
| Windows, macOS | no | open files, slow computers, races |
| `benchmark` | no | something became much slower (`scripts/benchmark.limits.json`) |

**"Not required" is not "can be ignored".** A race that lost part of a save was seen first in the macOS job, on a pull request that was green in all the required ones. Read each red job, and wait for all of them when you touched `src/storage` or `src/extension`.

```sh
gh pr checks <number>
gh api repos/{owner}/{repo}/actions/jobs/<job id>/logs --allow-escape-sequences > job.log
grep -nE "FAIL|Error|Tests  " job.log
```

A job that failed "to acquire a runner" says nothing about the code: run it again. A test that fails now and then is a fault of the program until you have shown that it is one of the test.
