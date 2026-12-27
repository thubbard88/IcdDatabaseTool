# One release policy, and a second check before a governed release

Issues #403 and #405. **A design, built in part.** In the program, with tests: the record of a policy, the evaluator, the stored form, the release of an ordinary project, its screens, `release check` on the command line, form 4 of the server's protection, the program `icd-checker`, the connection of the workbench to form 4, the screens of governed projects and their guides (packages 1 to 11 of section 5). Not there yet: the review (package 12). So "does" and "is" below say what the design asks for. It builds on [governed-projects.md](governed-projects.md), [checks.md](checks.md) and [the command line tool](../cli.md).

**In short.** A project can have one *release policy*: a small record that says what blocks a release. One function in the core judges a candidate by it. The screen, the command line tool, the save and the checker of #405 all call that function. A project without a policy does exactly what it does today. In a governed project the policy belongs to the rules on the server. It can also ask that an account of its own, which can do nothing else, has checked the committed design before anybody releases it.

## What is so today

- **Errors always block.** A receiver that gets nothing, a required input without a source and a path over its limit are errors already. No policy can change that.
- These do not block: warnings, a message without a receiver, a signal that no frame carries, missing software variables, estimates, what is not assessed, and files that are skipped. A missing approval blocks only with `missingApprovals: "block"`.
- The command line tool has its own idea: `validate` fails on `error,unassessed`, and `export` on nothing.
- In a governed project the server enforces the approvals. What the checks found is what the releasing account says.
- **The checks also read what is in no checksum**: signal bindings (`path-lost`, `names-not-assigned`) and the history. So two people with one commit can see different warnings. A verdict on a commit must not depend on that.

## 1. The policy

```json
{
  "form": 1,
  "number": 3,
  "preset": "controlled",
  "rules": {
    "approvals": "block", "receivers": "settle", "bindings": "settle", "unassessed": "block", "estimated": "block",
    "open": "report", "coverage": "settle", "retired": "settle", "warnings": "settle"
  },
  "files": ["pins", "requirements", "latency", "c-headers", "cpp-headers"],
  "recheck": null
}
```

Every field is always written. There are no defaults that a later version could change.

| Value | What it does |
|---|---|
| `report` | Listed, and does not block |
| `settle` | Blocks until somebody accepts it with a reason. Accepted on other evidence counts as not accepted, as today |
| `block` | Blocks, accepted or not |

| Rule | What it is about | Can be |
|---|---|---|
| `approvals` | An approval that is asked for and not given | `report`, `block` |
| `receivers` | Findings `routing-no-subscriber`, `routing-no-sender`, `routing-no-reach`, `not-carried`, `subscription-unavailable` | all three |
| `bindings` | Flight software variables: `unmapped`, and `names-not-assigned` for names in the design | all three |
| `unassessed` | A critical path without a result: it cannot be judged, or it does not arrive. Also a need for independent sources of which it is not known whether it is met (#406) | `report`, `block` |
| `estimated` | A critical path within its limit by estimate only | `report`, `block` |
| `open` | Anything else that is not assessed or is an estimate | `report`, `block` |
| `coverage` | A loss of coverage against the last release (#402) | `report`, `settle` |
| `retired` | A signal, an LRU or a bus that was taken out as a whole since the last release, and a limit with it: its own, or that of a signal which the LRU sent or received | `report`, `settle` |
| `warnings` | Every other open warning | `report`, `settle` |

**`files`** lists what the release must be able to give: `pins`, `requirements`, `latency` (PDF and CSV), `c-headers`, `cpp-headers`, `c-codecs`, `python-codecs`, `wireshark`, `simulink`, `simulation`. If one file of a kind is skipped as not ready, it blocks. A kind for which the design has nothing to make is not missing. All other kinds are optional: a skipped one is listed as optional and does not block.

**`recheck`** is `null`, or `{ "version": "0.0.40", "sha256": "<of the checker file>" }`. See section 4. Only a governed project can have it.

**Not in the policy, as it always blocks:** errors, uncommitted changes, an empty design, content without its checksum, a label used before, nothing changed since the last release, a policy that cannot be read.

### Presets

| | `development` | `integration` | `controlled` |
|---|---|---|---|
| `approvals` | report | block | block |
| `receivers` | report | settle | settle |
| `bindings` | report | report | settle |
| `unassessed` | report | block | block |
| `estimated` | report | report | block |
| `open` | report | report | report |
| `coverage` | report | settle | settle |
| `retired` | report | report | settle |
| `warnings` | report | report | settle |
| `files` | none | `c-headers`, `cpp-headers` | those, `pins`, `requirements`, `latency` |
| `recheck` | null | null | null |

- A policy is a copy of the values. `preset` is only a name: `own` once a value differs. A record that names a preset and has other values is refused. `recheck` does not count for that.
- `own` with the values of a preset is accepted. A later version may add a preset that happens to have the values of somebody's own policy, and that policy must stay readable.
- **A change of the table of presets needs a new `form`.** The old table is kept for reading records of the old form. Otherwise a project that chose the preset before could not be read, as its values would no longer be those of the name.
- `open` stays at `report` in all three, because nobody can accept such an entry. With `block` a project could be locked for good. A need for sources that is unknown is not among them: a person settles it with a written reason, so it is under `unassessed`.

### Version, checksum, unknown keys

- `form` is the form of the record. A program refuses a higher one.
- `number` goes up by one with each change. In a governed project it is the number of the rules on the server (`policy_no`).
- **The effective policy** is what is judged by and what the checksum is of: `{ form, preset, rules, files, recheck, approvals: [names asked for], selfApproval: true, false or null }`. `number` is not in it, so the same policy has the same checksum however often it was changed in between. `preset` is in it. Whoever records a release or an evaluation needs both, the number and the effective policy. `selfApproval` is `null` in an ordinary project.
- The checksum is `checksum()` of `core/sha256.ts`: SHA-256 of `canonical()`, keys sorted, no spaces. `icd_governed.checksum` gives the same on the server, and a test already holds the two together. `files` is stored in the order of the table above, without doubles. The names of approvals keep their order.
- **An unknown key, value or kind of file is refused by name**, at every level: `The release policy has "estimate", which this version does not know.` The project still opens and can be edited. Nothing can be released, and the tool ends with 30.

### Where it is kept

| | Place | Why there |
|---|---|---|
| Folder | A file of its own, `release-policy.json` | `CODEOWNERS` can give it owners of its own. `project.json` changes with ordinary work |
| Ordinary project in a database | The part `releasePolicy` in `project_parts` | As every part |
| Governed project | `icd_governed.projects`, set by `set_policy`. The part `releasePolicy` is a copy for reading, and closed to users | The server decides by its own row |
| A build server | `--policy <file or preset>`, which can only make it stricter | Section 3 |

It is no part of the design: not in its checksum, a commit or the Changes screen. While there is a policy, `missingApprovals` is written along with it (`report` is `warn`), so that `releaseRule.ts` and `verify()` stay right.

**A project without a policy** has no file, no new field and no new text in a release. `blockersOf`, the exit codes and the server do what they do today. The screen offers **Choose a release policy** and never chooses. A test holds this against answers recorded before the change.

### One new data format for #403, #406 and #408

An older program would ignore the policy and release against it, so it has to stay out. That means **version 7**, only for a project that needs it, as with version 6. Three issues need new records, and they will not be ready on one day. So version 7 also says *what* is in it:

```json
{ "formatVersion": 7, "needs": ["release-policy"] }
```

| Name | Written once the project holds | Issue |
|---|---|---|
| `release-policy` | a release policy | #403 |
| `sources` | how many sources a receiver needs | #406 |
| `shared-hardware` | electrical properties on a description | #408 |
| `supplier-source` | where the values from a supplier's workbook are from | #407 |

- **A program refuses a name it does not know**, as it refuses a higher number, before it writes anything or takes a lock: `This project holds shared-hardware, made by a newer version of ICD Workbench.` So each issue can be merged and published alone, and no version 8 or 9 is needed.
- Versions up to 0.0.30 know numbers up to 6, refuse 7, and leave the folder alone. The save that is the first to write a name asks, as today. Other projects stay in 5 or 6 to the byte.
- `needs` never gets shorter, since commits and releases may hold it. It is worked out from the content at each save (`holds…` in `newerForms.ts`) together with what is stored.
- In a database: `format` 7, or 1007 when governed, and a part `needs`. It is read in the same place as the number.
- `format` in a commit or release stays 4 as long as fields are only added. If #408 moves a stored value, its design has to say how an older snapshot is read. The name in `needs` keeps older programs out either way.
- Whichever issue is built first makes the list. The others add a name and a test.

## 2. One evaluator

`src/core/releaseEvaluation.ts`. Pure, without clock or storage.

```ts
interface Subject {
  design: InstanceDesign;                 // as committed, stored form
  dispositions: Disposition[];            // stored form as well
  base?: { label: string; checksum: string; design?: InstanceDesign };  // the last release. No design if it kept none
  policy: EffectivePolicy;
}
judgeContent(s: Subject): Reason[]                      // the same on every computer
judgeStanding(s: Standing, policy): Reason[]           // approvals, uncommitted changes, label, evidence, an altered checksum
evaluation(subject, reasons, revision, { number, effective }): Evaluation
evaluateRelease(project, saved, ruling?): Evaluation   // all of it for a project in memory. Without `ruling`, by the policy of the project
```

**`judgeContent` sees only the subject.** It makes a project from the design, as `baselineVersion` in `cli/project.ts` does (that part moves to the core as `candidateProject`), and runs `runChecks`, `healthOf` and `releaseFiles` on it. No signal bindings, no history. So the workbench, the tool and the checker get the same reasons to the letter. A warning that rests only on data outside the ICD, or on the history, stays on the Checks screen. The evaluation cannot name it, as it does not see it.

**Without a policy** `evaluateRelease` gives the blockers of `blockersOf`, word for word. A test holds both against answers that were recorded before there was an evaluator.

```ts
interface Reason {
  key: string;        // "estimated:path:ICD-MSG-0101/ICD-SIG-0611/{ICD-DEV-0004}", "files:c-headers:{ICD-BUS-0001}"
  rule: keyof Rules | 'files' | 'errors' | 'standing' | 'recheck' | 'policy';
  effect: 'blocks' | 'reported' | 'optional' | 'accepted';
  nature: 'failing' | 'unassessed';
  item: string; text: string; mend: string; place?: Place;
}
interface Evaluation {
  policy: { number: number; preset: string; checksum: string } | null;
  candidate: Candidate; base: { label: string; checksum: string } | null;
  result: 'passes' | 'blocked'; reasons: Reason[];
}
```

- **Keys are stable**: the rule and the permanent IDs, as in [cli.md](../cli.md#keys). A rename changes none. Texts may change. The key of something else that is not assessed (`open`) ends in a checksum of its reason, as in `validate`, but with IDs in the place of names. Only there can new words change a key, and two records with one name be mixed up.
- `result` is `blocked` when one reason has `blocks`. Nothing else decides it.
- **Omissions.** A skipped file of a required kind is `files:<kind>:<bus or LRU>` with `blocks`. Files of one kind for one bus, such as the two of a codec, are one reason. Of any other kind it is the same key with `optional`. Before a release the files are judged with the usual options, and none is written for that. So the last step of **Prepare a baseline release** ticks the required kinds, lets each be left out, and waits for no folder. After the release it names what was not written. `export` judges again with those it was given: a required file that is skipped or left out makes the package incomplete, with exit code 20. A required kind that has to be asked for, such as `simulink`, is switched on.
- **A critical path that does not arrive** has no result either: no frame or channel carries it, nobody sends it, or no bus joins the two. It is `unassessed:path:…`, one reason for each path, with the nature `failing`. The finding about it, such as `not-carried`, stays under `receivers`, as it can also be about signals without a limit. To accept it does not lift the reason of the path. So with `integration` and `controlled` no critical path goes out without a result.
- **A need for independent sources that is unknown** is `unassessed:sources:<ID of the need>`, with the nature `unassessed`. What to do says how to settle it. One that is not met is an error.
- **An estimate** is a critical path with the verdict `Estimated`. What ends it is worked out in one place, `core/provable.ts`: the field to fill in, which is then the `place` of the reason, or that the order of frames on this bus cannot be recorded. `mend` then names another connection and the rule under Own rules. A message without a receiver whose signal has a limit counts as `Unassessed`, as `validate` has it.
- **The first release** has no base, so `coverage` gives no reason. That is said as one line, "Nothing to compare with", and not as a pass. In the evaluation `base` is then `null`.
- **A last release that did not keep its content**, from an old version, gives `coverage:not-compared` with `reported`: nobody could mend that. The history may know what was in it, but the history is in no checksum, so it is not asked.

**Coverage (#402).** The evaluator asks `lossesBetween(before, after)` of [the comparison](lost-coverage.md):

1. It works on two designs in stored form, without signal bindings or history, and gives each loss as a `Finding` of the level `Warning`, with a stable `id` and `evidence`.
2. A decision about a loss is an entry in the one list of `dispositions`, with that `id` as `finding`. Then the server already records it, a change cancels approvals and evidence, and a release holds a copy. A list of its own would need a new act on the server.
3. A signal, an LRU or a bus that was taken out as a whole has the rule `retired`. With `settle` it waits for a reason when a limit went with it. Without a limit it is `reported` with every policy. The owner decided this on 27 December 2026.
4. A release holds the decisions about losses that hold against the release before, in the one list `validation.decisions`. Whether another release would hold the same is asked without them, as they are about what came before.

**Who calls it**

| | How |
|---|---|
| Workbench | `blockersOf` asks it when there is a policy. Every screen counts with `releaseNow` in src/core/releaseNow.ts, so that **Baselines** and each step say one number: points of the policy, missing approvals and the second check are counted apart. **Prepare a baseline release** lists the reasons once, in step 2, with **Mend** and **Accept in Checks** where both can be done. A step in which something blocks says so and never "Done", and each kind of blocker leads to its own step. The content is judged once for each version |
| Save in the host | `prepareSave` judges a new release again, by the policy that is stored. A save that brings a new policy and a release is refused |
| Command line | `icd-workbench release check <folder> [--policy <file or preset>] [--json]`. Exit code 20 when a `failing` reason blocks, 21 when only `unassessed` ones do, 30 for a policy that cannot be read, 0 otherwise. `validate` and `--fail-on` stay |
| Governed release | The checker of section 4, or the workbench of who releases |

**What is not saved does not count.** While the policy on screen, or the list of approvals asked for, is not the stored one, `policy:unsaved` blocks. So nobody eases a rule and releases in one step.

**What the save looks at again.** The host judges the content that a new release holds, the approvals, the label and the checksums, and compares its reasons with those in the release. It does not judge a project that was never stored, as a copy brings releases that went by earlier policies.

**A release holds** `policy` (number, checksum and the effective policy in full), `evaluation`, and `checked` (section 4). The manifest gets `# Policy` and `# Checked by`. An older program ignores such rows, so its version stays 2. `release verify` works out the checksum again and says what a release has not.

## 3. Who may change it

| Project | Who | What stands behind it |
|---|---|---|
| Folder | Whoever can write the files | Git: owners for `release-policy.json`, and `release check` as a required check with the policy of the base branch: `--policy base/icd/release-policy.json` |
| Ordinary, in a database | Every editor | Nothing. It helps people who follow the process |
| Governed | The project manager, with a reason | The server. The event has the policy before and after |

**Local settings.** `--policy` is put together with the policy of the project, rule by rule, and the stricter one counts (`report`, `settle`, `block`; `files` are added up). The JSON names both sources. There is no setting of the editor and no variable of the environment. To try a weaker policy, use a copy of the project without one.

**Why nothing local weakens a governed release:**

1. The server releases by the policy in its own row. It takes none from the caller, and refuses when the caller saw another number.
2. The part that the screen reads is closed to users, and `verify` compares it with the row.
3. `approvals: "report"` is refused in a governed project.
4. Without `recheck`, a changed workbench can still lie about what the checks found, as today. The release then says "as the releasing account reported". **Only `recheck` closes this.**

The project manager can weaken the policy. That is a decision of 2026-12-24. It is recorded, shown on the page Protection with each rule that became weaker, and cancels all approvals and evidence.

**Approvals.** Any change of the policy cancels all approvals, also one that makes it stricter. In a governed project that is there already: an approval counts only for its `policy_no`. In an ordinary project with a policy, a new approval record gets the checksum of the effective policy and counts only while it is the same. Without a policy, approval records stay as they are.

## 4. The second check (#405)

### Who runs it

The program is the same in both ways. What differs is who can reach its password.

| | Job in CI | Service with an account of its own |
|---|---|---|
| Runs | On a schedule or by hand, on the build server | On a small computer of the IT department, each minute |
| Who can forge a result | Whoever can change the job, its runner or its secrets. Often many people | Whoever administers that computer |
| Reach of the database | The build server has to get to it. A runner in the cloud usually cannot | Inside the network |
| Work to keep it | None that is new | A computer, updates, someone who looks after it |
| When it is away | Seen in the build server | Nobody notices without the line "last seen" |

**Advice: the second, in its simplest form.** One program, `icd-checker`, that looks once and ends. The timer of the system starts it. It is no server and opens no port. A team with a build server inside the network may run the same command there, if the job is in a repository of its own, only administrators can change it, and no pull request can start it. The database sees no difference, and the guide has to say so.

`icd-checker` is a bundle of its own. The command line tool stays without a database driver and connects to nothing.

```
icd-checker --host <host> --database <name> [--project <name>]     # password from PGPASSWORD or a file
```

In one transaction with one view of the data it reads the committed design, the accepted warnings, the last release and the policy. It works out the checksum of the design itself, calls `judgeContent`, and hands the report to `record_check`. It writes nothing else. The start script compares the file with the `sha256` of the policy before it runs it.

### Why the database can take its word

It cannot see that a program ran. It can only know **which account** said so, and that this account can do nothing else.

- **A new right, `check`.** It includes reading, and allows `record_check` and nothing more.
- **Only the administrator of the database names an account as a checker** (`icd_governed.name_checker`), once for the database. A project manager can give the right `check` only to such an account. Otherwise one person could give it to a second account of their own and write the evidence, and nobody would see it.
- A checker account is in `icd_readers`, not in `icd_members`, and can hold no other right in any project. Anything else is refused by `name_checker` and `set_right`. `problems()` looks again at each release.
- Nobody else can take on its account, and it can take on no other. `name_checker` refuses that, and `problems()` names it, as for every account with a right in the project.
- A change of its right ends its evidence, for good: when the right to check is taken away or given, and when the administrator names the account again or ends that. A right that comes back does not bring an old check with it. The checker looks again, which costs it a minute.
- The event of the right says who named the account as a checker, when and why, as a project that was governed later has no event of that.

### What the evidence is bound to

`record_check(project, commit, checksum, policy, decisions, checker, report)`. The server refuses it unless all of this is true at that moment, under the lock of the project:

| Bound to | Compared with |
|---|---|
| Project and revision | `commit_no`, and the label of the newest commit |
| Content | `checksum` in the row, and worked out again from the stored design |
| Accepted warnings | `decisions_no` |
| Policy | `policy_no`, and the checksum of the effective policy |
| The last release, which coverage is held against | Its label and checksum. A new release does not change `commit_no` |
| Checker | `version` and `sha256` are those of `recheck` |

The server works out the result itself: passed when no reason in the report has `blocks`. A report that counts errors and names nothing that blocks is refused, as an error always blocks. A failed check is recorded too. The report goes into a new table `icd_governed.evidence`, for good, at most 20,000,000 characters. The event `check` holds its checksum, so `verify` finds a change. The same report for the same state gives back the number of the first and adds nothing.

`version` and `sha256` are what the checker says of itself. They keep out a wrong or old program, not a dishonest account.

### At the release

`release()` looks for the newest evidence that fits everything in the table above, whoever made it. It counts while its account has had the right to check, and has been named as a checker, without a change since. It has to have passed. Where the newest does not count, no older one takes its place, and a new check is needed. The counts and accepted warnings in the release then come from the report and not from the caller. The approvals are looked at as today: the report says nothing about them, so the order of the two is free. Best is the check first, so that reviewers can read it.

| State | What the server says |
|---|---|
| None | `r12 has not been checked independently. The checker was last seen on <time>. Run it again: icd-checker --project "<name>".` |
| Never seen | `… The checker has never been here. Ask the administrator of the database.` |
| Old | `The last independent check was of r11. The design changed since.` Or: the policy, the accepted warnings, the last release |
| Failed | `The independent check of r12 found 2 things that block a release: <first three>.` |
| Account without the right | `The account that checked r12 may not do so any more. Run the check with another one.` |
| Account that was named, or got its right, after the check | `The account that checked r12 was named as a checker, or given the right to check, anew since. Run the check again: icd-checker --project "<name>".` |
| Released already | `Nothing has changed since the last release, 1.` It goes by the approvals: the same ones are for the same commit, rules and accepted warnings. Only in a project with a release policy |
| Another checker | Refused already at `record_check`: `This project asks for checker 0.0.40, and this is 0.0.41.` |

- `icd_governed.to_check()` gives the checker its list of projects, and notes the time. So "last seen" is true also when there was nothing to do. It takes no lock on a project.
- The screen shows the same state, and the reasons of the report, with **Look again**. If its own evaluation differs from the report, it shows both and says that the versions differ. The report counts.
- **When no runner is there, nobody releases.** There is no emergency button. The project manager can take `recheck` out of the policy. That is recorded with a reason, cancels the approvals, and the release says that it was not checked again.
- A new version of the checker is a change of the policy, and so cancels the approvals. Do it right after a release.

### How releases are marked

| Release | Text |
|---|---|
| The event of the release names a check | "Checked again by the account *checker* with checker 0.0.40, *time*", with a link to the report |
| Governed, without | "Checks as reported by the releasing account. Not checked again" |
| From before the project was governed | "Checks as written before the project was governed, not verified" |
| The release names a check, and no server was asked, as for a folder | "As the release says, not verified: *checker*, checker 0.0.40, *time*" |
| Ordinary | "Checks as reported by the workbench that released it" |

Nothing is written into older releases. In a governed project the audit history decides, by the label of the release, and not what the release says of itself. The list of the files is made with the same answer of the server, also by `export --database`. Without a database the command line tool cannot know it, and says so.

### What it shows, and whom one still has to trust

It shows that an account which can only check looked at exactly this design, by exactly this policy, and that nothing changed until the release.

It does not show:

- **that the formulas are right.** The checker is the same code as the workbench. A fault is in both (#180)
- that an estimate is a good one, or that the reason for an accepted warning is true

One still has to trust:

- **the administrator of the database**, for everything, as before
- **whoever holds the password of the checker or administers its computer.** They can record any result
- whoever builds and publishes the checker. The checksum says which file it is, not that it is honest
- the project manager not to weaken the policy, or the reviewers to notice it

The words are "checked again by a separate account". Not "verified", "certified" or "proven".

### Form 4 of the protection

**Advice: a form 4, and not a part of form 3.** Form 3 only looks at what an account can have. It takes nothing new, is written and tested, and goes to its review. Putting new tables, a new right and new acts into it would start that review again and hold up what it mends. It costs the administrator nothing: `govern update` puts in all missing forms in one run. If no version with form 3 has been published when form 4 is done, both come out together.

Form 4 has:

| | |
|---|---|
| Changed | `projects` gets `release_policy` and its checksum. `rights` takes `check`. New `set_policy`, `set_right`, `release`, `standing`, `problems`, `verify`, `saved` (1007). `releasePolicy` is a closed part |
| New tables | `checkers`, `evidence`. Rows of `evidence` only added, as with `events` |
| New functions | `name_checker` for the administrator. `to_check`, `record_check`, `fitting_evidence` |
| Looked at in every project | Who can take on the account of somebody with a right there. A commit is refused when it spells a number in another way than the program, such as 2.0, as its checksum would be another one |
| At the update | The list `needs` of each governed project is made from what is in it. The sums over the working copies stay. A project that already holds a part which comes to the design with form 4 (`sourceNeeds`) loses its sum, so its commits wait until `settle()` names whose that is. The workbench writes that part only from form 4 on. The update stops where a project could not be read afterwards, and names it |
| New names | `needs` takes `sources` (#406), `supplier-source` (#407) and `shared-hardware` (#408) from a save, and `release-policy` by `set_policy` |
| Checks of its own | The policy strictly by its keys and values, in SQL. A test tries the same odd policies on both sides |

`set_policy` gets new arguments, so the old one is dropped in the same step. One of them is the number of the rules that the caller looked at. It is required, so that of two project managers at the same moment the second one is told. An older program is shut out by the number of the form anyway. A governed project without a policy goes on exactly as before the update. New fields alone need no form of their own: the server takes a field that it does not know, within its limits. A new name in `needs` does.

**The names in `needs` are in the SQL of the form** (`storage/protection/needs.ts`). Form 4 knows `release-policy`, `sources`, `supplier-source` and `shared-hardware`. The server cannot leave it to the program which names there are. With a name that stands for nothing, one account could shut everybody out. Without the name, an earlier version would open the project, and drop at its next save what it does not know. So the server knows what each name stands for, and holds the two to each other when a transaction ends, as a save writes them one after the other:

- A save adds a name when the project holds what it stands for: in the working copy, in what is committed, in a release or in a commit. What needs a name is not stored without it, nor committed.
- No name is taken away, also when what it stands for is gone. One stays too when that was there only for a moment within a transaction. This shuts nobody out, as the program knows the name.
- A project is not governed while it has a name that the form does not know. A name that is missing for what it holds is added then.
- A name that the form does not know is refused, as made by a newer version of ICD Workbench.
- `release-policy` comes with `set_policy`, as only the server writes a policy.
- A database with form 1, 2 or 3 takes none of them. The program says so before it writes anything, and that the administrator brings the protection up to date.

Whoever adds something with a name of its own, as #408 does:

1. Give the name its entry in `NEEDS` (`storage/newerForms.ts`), and in `NEEDS_TAKEN` and `HELD` (`storage/protection/needs.ts`). The compiler asks for the last two.
2. Add it to `CASES` in `test/governed/needs.test.ts`, and record form 4 once more: `npx vitest run test/governed/installed.test.ts test/governed/security.test.ts -u`. The files of forms 1 to 3 stay as they are.
3. This holds until a version with form 4 is published. From then on form 4 stays to the letter too, and a new name or shape needs a form 5.

## 5. Building it

Each package can be merged alone. The tests named come first.

| | Package | Files | Tests first | Agent | Needs |
|---|---|---|---|---|---|
| 1 | **The record**: types, presets, reading with refusal, effective policy, checksum, the stricter of two | `core/releasePolicy.ts` | `releasePolicy.test.ts`: each unknown key, value and level; a preset name with other values; checksum fixed as text | Sonnet | |
| 2 | **The evaluator** and `candidateProject` | `core/releaseEvaluation.ts`, `core/baselines.ts`, `core/releaseFiles.ts`, `cli/project.ts`, `cli/assess.ts` | `releaseEvaluation.test.ts`: one candidate with an estimate and an omitted header against the three presets; keys after a rename; a signal binding changes nothing | Opus | 1. Coverage when #402 is merged |
| 3 | **Format 7** with `needs`, folder and ordinary database | `storage/layout.ts`, `newerForms.ts`, `jsonFiles.ts`, `postgresRepository.ts`, `docs/data-format.md` | Without a policy the same bytes; an unknown name is refused before a lock; version 0.0.30 refuses the folder; a broken save; a Git merge of two policies | Opus | 1 |
| 4 | **Command line**: `release check`, `export`, `verify`, rows of the manifest | `cli/check.ts`, `run.ts`, `files.ts`, `verify.ts`, `core/releaseFiles.ts`, `docs/cli.md` | `cliReleaseCheck.test.ts`: exit codes, JSON, a weaker `--policy` changes nothing | Sonnet | 2, 3 |
| 5 | **Ordinary release**: blockers, approvals bound to the policy, the save | `core/baselines.ts`, `approvals.ts`, `releaseRule.ts`, `extension/prepareSave.ts` | Answers recorded from today for projects without a policy; policy and release in one save | Opus | 2, 3 |
| 6 | **Screens**: choose and change a policy, reasons in Prepare a baseline release, marks | `components/ReleaseRule.tsx`, `prepareRelease/`, `webview/lib/prepareRelease.ts` | The same reasons as the JSON of package 4 for the three presets | Sonnet | 5 |
| 7 | **Form 4** | `storage/protection/`, new `evidence.ts`, `postgresProtection.ts`, `postgresMoveOver.ts`, `test/governed/installed` | In `test/governed/evidence.test.ts`: every row of the two tables in section 4; a manager and an editor who try to record evidence; an upgrade that is cut off | Opus | 1, form 3 merged |
| 8 | **Connector and acts** | `postgresGoverned.ts`, `core/governed.ts`, `core/model/governed.ts` | `connector.test.ts`: from an edit to a release with evidence | Opus | 5, 7 |
| 9 | **The checker** | `src/checker/`, `scripts/buildChecker.mjs`, `test/architecture.test.ts` | On a real server: a pass, an edited candidate, other decisions, another policy, an old report, no runner. It cannot write anything else | Opus | 2, 7 |
| 10 | **Governed screens**: policy, state of the check, report, marks | `components/governed/` | Each state of section 4 with its text | Sonnet | 6, 8 |
| 11 | **Guides** | `docs/database.md`, `docs/git.md`, `docs/help/` | | Sonnet | 9, 10 |
| 12 | **A review by somebody who built none of it**, with the rights of a manager and the aim to release without a check | | | Opus, and a person | 9 |

**Side by side:** first 1. Then 2, 3 and 7. Then 4 and 5. Then 6, 8 and 9. Then 10, 11 and 12. Packages 1 to 6 close #403 for ordinary projects, 7, 8 and 10 for governed ones, 9 and 12 close #405.

**Watch:** package 3 and the change sets of #388 both change `jsonFiles.ts` and `postgresRepository.ts`, so one after the other. Package 2 and #402 both read `dispositions`. #404 has to be merged before package 4, as both change `run.ts`.

**The test over all of it** (`releaseAgreement.test.ts`, begun in package 4): one candidate, three presets, and the same keys and result from the core, the tool, the screen and the checker.

## 6. Decided by the owner

On 27 December 2026 the owner accepted the advice on five points, and on the sixth on the same day:

1. **The table of presets** is as above. `estimated` is `block` in `controlled`: a project with one estimated critical path cannot be released until it is measured or bounded, whoever accepts it.
2. **The administrator of the database names the checker**, and not the project manager.
3. **No release while the checker is away**, but by changing the policy, which is recorded. There is no button for emergencies.
4. **A required binding** is a flight software variable, and only at an LRU that has some, as in the check `unmapped`. An LRU without any is listed and does not block. Names for simulation, SIL, HIL and recorders are beside the ICD and in no checksum, so a release cannot vouch for them.
5. **A change of the policy also cancels the approvals in projects that are not governed**, once they have a policy.
6. **Taking out a whole signal, LRU or bus that has a limit needs a reason** in `controlled`: the rule `retired`.
