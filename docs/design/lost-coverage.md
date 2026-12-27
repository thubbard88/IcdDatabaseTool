# Lost coverage

Issue #402. A delay that is over its limit is an error. Remove the limit, and the error is gone. So two versions are compared, and what the later one no longer covers is said.

`src/core/covered.ts` says what one version covers (`coverageOf`). `src/core/lostCoverage.ts` compares two (`lostCoverage`, `lossesBetween`). The screens and the command line tool call the same function. These findings are no rules of [the checks](checks.md), because they need a version to compare with. So they are never in Checks, in Health or in the files of a release.

## The kinds

| Rule | What was lost | About, in the ID |
|---|---|---|
| `coverage-limit-removed` | A limit: delay, rate, resolution, accuracy, bus load, or what a description of an LRU asks for | `<signal>/delay`, `<message>/<LRU>/timeout`, `<bus>/load` |
| `coverage-limit-relaxed` | The same limit is easier now | The same |
| `coverage-receiver-lost` | An LRU is no longer a receiver, or nothing brings it the signal any more | `<messages>/<LRU>` |
| `coverage-path-lost` | One of several paths. The signal still arrives by another | `<LRU>/<message on a bus>` |
| `coverage-not-verified` | A verified delay is an estimate, or a judged one cannot be judged | `<signal>/<LRU>` |
| `coverage-coarser` | The resolution on a bus is coarser, or not known any more | `<signal>/<message on a bus>` |
| `coverage-binding-lost` | Software has no variable or simulation name for the value any more | `<signal>/<LRU>/software` or `/simulation` |
| `coverage-retired` | Nothing by itself: the signal or the LRU was taken out | `<signal>` or `<LRU>` |
| `coverage-mended` | Nothing: it failed, and is within its old limit now | `<signal>/<LRU>` |

- **The ID** is the rule and permanent IDs. No name and no order is in it, so a rename changes nothing. A baseline of an older form is read by permanent IDs first.
- **A signal that was replaced** by one with another specification is the same signal here, under the ID that it had in the earlier version.
- **A signal that never had a limit** stays "N/A", and is never a loss of a limit or a proof.
- **Another transmission takes the place** of one that is gone when it is on the same bus, or on a bus that no other path uses, and the same for who sends it. Two paths on one bus are not two paths on two.
- **Mended** is said only while no path is gone and the delay is within the limit of before.

## Taken out on purpose

A signal that is retired or not in the design any more, and an LRU that is not in it any more, are listed as **Taken out**, not as a loss. A receiver that is only removed from a message is a loss, because the LRU is still there.

This rests on the two designs alone. The commit that took it out is named in the text where the history has it. It is in no ID, evidence or kind, so two people with the same two designs get the same answer. Nobody can tell from a design whether taking something out was right. So it can be accepted with a reason too, and [the release policy](release-policy.md) may ask for one.

## Decisions

A decision is an entry in the one list `dispositions`, with the ID as `finding`, and with a reason. There is no new record and no new data format. The evidence holds the values before and after, and permanent IDs. When one of them changes, the finding opens again.

There is one decision for each ID. When the same loss is accepted against two baselines that had other values, the later decision takes the place of the earlier one.

## What it does not see

- A range of values that is narrower. The range is no limit in the checks either.
- A limit in another unit. The numbers cannot be compared, so nothing is said.
- Names for simulation, SIL, HIL and recorders beside the ICD. They are in no baseline.
- An input that was required and is optional now.

## Speed

Nothing is worked out at an edit. The pages that show it work it out when they are open, in a large project once nothing has changed for 300 ms. The earlier version is worked out once. `npm run benchmark` has a figure for it.
