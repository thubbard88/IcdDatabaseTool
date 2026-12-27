# Comparing health with a baseline

Issue #410. For an integration review: what differs between a baseline and another one, or the working copy, figure by figure, and which records are behind it.

`src/core/healthCompare.ts` compares (`compareHealth`). `components/health/Compare.tsx` shows it on Health. It changes nothing in the project. The choice is a view, so Back brings it back.

## Both sides the same way

Each side is a design as a project of its own (`projectOf` in `core/covered.ts`), checked by the checks of this version of the program. The working copy is taken without targets, signal bindings and configurations, because no baseline has them. The decisions of a baseline are those that it was released with.

Records are matched by permanent ID, by the same function as [lost coverage](lost-coverage.md) (`matchOf`). Names in the ID of a finding are read as IDs. So a rename is no change.

## The figures

| Figure | Number | Out of |
|---|---|---|
| Signals | Signals in use | |
| Connected deliveries | Deliveries of a signal or discrete that arrive | All deliveries |
| Verified timing | Verified | Deliveries with an end-to-end limit |
| Unresolved bindings | Paths without a flight software variable, as on Signal bindings | All paths that can have one |
| Errors | Errors of the checks | |
| Accepted warnings | Warnings accepted with a reason | All warnings |
| Missing limits | Deliveries of signals without an end-to-end limit | All deliveries of signals |

A delivery is one signal at one receiver, however many messages bring it.

## The groups of changed records

- **Scope:** the record or the requirement came or went. Also a delivery that is verified only because its limit is easier now, and an error that is gone with its limit or its record.
- **Mended** and **New:** a problem is gone, or is there, on a record that both sides have.
- **Open again:** accepted in the earlier side, and not now.
- **Accepted:** accepted now.

## Better because something was removed

A figure says so when it is better than before, and would be less good with what was removed or made easier still counted. The sentence gives that number.

## When there is no number

A baseline that did not keep its content, or whose content does not match its checksum, is not compared at all. A baseline that did not keep its accepted warnings has no number for them. A share of nothing has no percentage.

## Speed

Nothing is worked out until somebody chooses a baseline. In a large project it starts once nothing has changed for 300 ms, as for lost coverage. With 10,000 signals it takes about one second (`test/healthCompare.test.ts`).
