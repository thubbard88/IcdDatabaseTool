# Lost coverage

Issue #402. A delay that is over its limit is an error. Remove the limit, and the error is gone. So two versions are compared, and what the later one no longer covers is said.

`src/core/covered.ts` says what one version covers (`coverageOf`). `src/core/lostCoverage.ts` compares two (`lostCoverage`, `lossesBetween`). The screens and the command line tool call the same function. These findings are no rules of [the checks](checks.md), because they need a version to compare with. So they are never in Checks, in Health or in the files of a release.

## The kinds

| Rule | What was lost | About, in the ID |
|---|---|---|
| `coverage-limit-removed` | A limit: delay, rate, resolution, accuracy, bus load, what a description of an LRU asks for, or a need for independent sources | `<signal>/delay`, `<message>/<LRU>/timeout`, `<bus>/load`, `<signal>/<LRU>/sources` |
| `coverage-limit-relaxed` | The same limit is easier now | The same |
| `coverage-receiver-lost` | An LRU is no longer a receiver, or nothing brings it the signal or discrete any more | `<messages>/<LRU>` or `<discrete>/<LRU>` |
| `coverage-path-lost` | One of several paths, or what kept two of them apart: a bus or a sender of its own. The signal still arrives | `<LRU>/<message on a bus>` |
| `coverage-not-verified` | A delay that was proven, also one that failed, is within the limit by estimate only. Or a judged one cannot be judged. Also a need for independent sources that was judged, and of which it is not known now whether it is met | `<signal>/<LRU>`, `<signal>/<LRU>/sources` |
| `coverage-coarser` | The resolution on a bus is coarser, or not known any more | `<signal>/<message on a bus>` |
| `coverage-binding-lost` | Software has no variable or simulation name for the value any more | `<signal>/<LRU>/software` or `/simulation` |
| `coverage-retired` | Nothing by itself: the signal, the LRU or a bus with a load limit was taken out | `<signal>`, `<LRU>` or `<bus>` |
| `coverage-mended` | Nothing: it failed, and is within its old limit now | `<signal>/<LRU>` |

- **The ID** is the rule and permanent IDs. No name and no order is in it, so a rename changes nothing. A baseline of an older form is read by permanent IDs first.
- **A signal that was replaced** by one with another specification is the same signal here, under the ID that it had in the earlier version.
- **A record that was taken out and made anew** with the same name is the same one here: a signal, an LRU that was exchanged, a bus, a discrete. So the new one does not hide what it lacks. This goes only by a name that one record has on both sides. A new one with another name is not recognised, and the old one is listed as taken out.
- **What an LRU needs by its own description** is compared at the message that brings the signal now, if that is another one.
- **A need for independent sources** is easier with fewer sources, fewer left after a loss, no buses of their own, fewer kinds of loss, or one more LRU that is said to make the value itself. The text says whether it was met before. Where the need is the same or harder, and what it asked before is unknown now, that is `coverage-not-verified`.
- **A limit in another unit** is converted, and compared. Where the units cannot be converted, it is listed as relaxed, and the text says that nobody can tell. A unit that is not stated counts as the same.
- **A signal that never had a limit** stays "N/A", and is never a loss of a limit or a proof.
- **Another transmission takes the place** of one that is gone unless two paths that had a bus or a sender each now share one. The same holds for a transmission that was moved to another bus. Two paths on one bus are not two paths on two.
- **Mended** is said only while no path is gone and the delay is within the limit of before. A failure that was proven has to be proven to be gone.

## Taken out on purpose

A signal that is retired or not in the design any more, an LRU that is not in it any more, and a bus that had a load limit, are listed as **Taken out**, not as a loss. The text names the limits that went with it. A receiver that is only removed from a message is a loss, because the LRU is still there.

This rests on the two designs alone. The commit that took it out is named in the text where the history has it. It is in no ID, evidence or kind, so two people with the same two designs get the same answer. Nobody can tell from a design whether taking something out was right. So it can be accepted with a reason too. [The release policy](release-policy.md) lists it with the reasons, and does not block for it.

## Decisions

A decision is an entry in the one list `dispositions`, with the ID as `finding`, and with a reason. There is no new record and no new data format. The evidence holds the values before and after, and permanent IDs. When one of them changes, the finding opens again.

A release holds a copy of those that hold against the release before it, with the accepted warnings.

There is one decision for each ID. When the same loss is accepted against two baselines that had other values, the later decision takes the place of the earlier one.

## What it does not see

- A range of values that is narrower. The range is no limit in the checks either.
- A resolution on a bus where the units before and after cannot be converted. The needed resolution is listed.
- Whether a receiver has a second port on the same bus.
- Names for simulation, SIL, HIL and recorders beside the ICD. They are in no baseline.
- An input that was required and is optional now.

## Speed

Nothing is worked out at an edit. The pages that show it work it out when they are open, in a large project once nothing has changed for 300 ms. The earlier version is worked out once. `npm run benchmark` has a figure for it.
