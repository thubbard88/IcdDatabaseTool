# Enough sources after one loss

Issue #406. A receiver can say how many independent sources of a signal it needs. The workbench then takes away one LRU, bus or connection after the other, and says who has too few left. **Built so far:** the evaluator, `src/core/sourceLoss.ts`, the record with its edits, `src/core/sourceNeeds.ts`, the rule in Checks, `src/core/checks/sources.ts`, lost coverage, and the command `sources` (`src/cli/sources.ts`), whose words are in `src/core/sourceWords.ts`. A need is entered on the page of a signal or of an LRU (`src/webview/components/sourceNeeds/`). It builds on [redundancy.md](redundancy.md).

## 1. The need

One record for each signal and receiver:

| Field | Says |
|---|---|
| `signalId`, `receiver` | The signal and the LRU that receives it, by permanent ID |
| `nominal` | Independent sources while nothing is lost |
| `minimum` | Independent sources that are left after any one loss. From 1 to `nominal` |
| `separateBuses` | While nothing is lost, `nominal` sources each arrive by a bus of their own. After a loss only the number counts |
| `losses` | Which kinds of loss are looked at: `lru`, `bus`, `connection`. Without it all three. An empty list: none |
| `own` | LRUs that receive the signal and send it, and make the value themselves, each with a reason (section 3) |

There is no field for distinct publishers. That is what a source is, and it cannot be turned off.

**Where it lives.** In the design, as a list `sourceNeeds`. It is a requirement, so it is in commits, checksums and baselines, and a change ends an approval. It does not belong in the description of an LRU: that says what a kind of LRU takes in, and the number of sources is a matter of the aircraft. The ID is made of the signal and the LRU, as for a subscription. So two people who enter the same need on two branches change one record, and Git shows the conflict. In the workbench it is one question about the whole need, also where they changed different fields: half of one need and half of another is what nobody entered. The record holds permanent IDs in memory too, so a rename changes nothing in it. Without a need there is no list, not an empty one.

**What happens to it.** When an LRU is deleted, its needs go too, and what other needs say of it under `own`. The review before the deletion names them. A signal cannot be deleted while there is a need for it. When a signal is replaced, the need goes to the new one, as one change with it.

**Who may change it.** Whoever may edit the design. In a governed project that is an editor, and the reviewers approve it with the rest. A need that is removed or made easier is reported as [lost coverage](lost-coverage.md), so that a failure does not go away without a word.

## 2. What is counted

- **A source is one LRU** that publishes a message with the signal, to which the receiver subscribes, and that the wiring brings to it. Two routes, buses or messages from one LRU are one source.
- **A connection** is one port of one LRU, with its wire to the bus. The port of the receiver counts too. The loss of the receiver itself is not looked at.
- **A loss** takes away every route that needs what is lost. A source is lost when no route is left. A loss never adds a source, also where taking an LRU out would settle a conflict on a bus.
- **A shared dependency** is an LRU, bus or connection whose loss hits two or more sources. It is listed also when its kind is not looked at.

The routes are those of `connections.ts`, so ports, directions, chosen paths and needs of a description count as everywhere else.

## 3. When independence is unknown

The result has two numbers: `sure`, which the project shows, and `possible`. Enough sure ones: **met**. Too few possible ones: **not met**. Anything between is **unknown**, and that is no pass: a release policy that blocks what has no result (`unassessed`, so `integration` and `controlled`) blocks it until it is settled. Without a policy it is listed. Unknown comes from:

- **A source that receives the same signal itself.** It may only pass it on. Two concentrators that read one ADC are one sure source and two possible ones. When the ADC is lost, both are in doubt. This is followed through any number of LRUs. `own` settles it with a reason. It is a statement of a person, and is shown as one.
- **A frame that does not say which signals it holds**, among several.
- **A message with several publishers.** Nobody can tell which of them sends it.

## 4. What the model does not see

- **Power, cooling and place.** Two ADCs on one power supply, or two wires in one bundle, look independent.
- **Common causes.** Identical hardware or software that fails in the same way at the same time.
- **A value passed on under another signal**, or worked out from one.
- **What is inside a bus**: a switch, a coupler, or the two networks of a pair that is entered as one bus.
- **A failure that is not silence**: a wrong value, a babbling LRU, a short circuit that reaches further.
- **Two failures at once.**
- **Time and capabilities.** A source that arrives late still counts. Checks reports the delay. A port whose capabilities nobody has defined rules nothing out.
- **The voter.** Whether the receiver chooses rightly among its sources, or notices that one is gone.
- **Discretes**, which are one wire from one LRU to another.

**Words.** Say "2 of 3 sources left after the loss of CAN-A, as modelled". The number is always the one that the state was judged by. Where not every LRU counts, say both: "2 LRUs bring it, and 1 to 2 of them are independent, as modelled", or "at most 1 of them by a bus of its own". Never "fault tolerant", "safe", "fail-operational" or "independent" alone. Beside every result stands: "Goes by the modelled connections only. This is no safety analysis."

## 5. Speed

The project is never copied or changed. Each route is worked out once, as a list of what it needs, and only losses on that list are judged. In the test with 10,000 signals, 200 LRUs, 40 buses and 200 needs, 3,200 losses take 20 to 45 ms. The test fails at 1 s. Another test takes the wires off made-up networks for real, and holds the evaluator to the result.

## 6. What is left

| | Package | Files | Tests first | Agent |
|---|---|---|---|---|
| 1, built | **The record.** Type and list in the design; `sources` in `needs` of format 7 ([release-policy.md](release-policy.md)); removal of an LRU or signal names its needs, a replaced signal keeps them | `core/model/types.ts`, `core/stored/{validate,names,records}.ts`, `core/{diff,changes,changeWords,deleteLru,replacedSignals}.ts`, `storage/{layout,newerForms,checked,postgresTables}.ts`, `docs/data-format.md` | Without a need the same bytes; an older version refuses; folder and database give the same; a Git merge of two needs; a rename | Opus |
| 2, built | **The rule** `sources`, in a file of its own: not met is an error, unknown is unassessed and says how to settle it, a need that cannot be read is an error. A target for each LRU and bus | `core/checks/{analysis,sources}.ts`, `core/checks.ts`, `core/lostCoverage.ts`, `docs/design/lost-coverage.md` | The cases of the issue as findings; evidence that a rename leaves alone; an eased need is a loss | Sonnet |
| 3 | **Screen.** On the page of a signal, in the panel **Sources**: a line for each receiver with its need, what is left after the worst loss, and an edit. On the page of an LRU, under **Receives**, the same line for its signals. The list of losses opens below it | `components/SignalSources.tsx`, `components/installed/Receives.tsx`, new `components/sourceNeeds/`, `docs/redundant-lrus.md`, `docs/help/` | By keyboard; read-only; one Undo; the words of section 4; a signal that two LRUs send without a shared definition, which has no panel today | Sonnet |
| 4 | **Command line.** `validate` gives the findings by itself. New `sources <folder>` lists each need with every loss, as text and JSON | `cli/{assess,run}.ts`, `docs/cli.md` | Exit codes; the JSON agrees with the core | Sonnet |

Package 1 needs format 7 itself. Whichever of #403 and #406 is first builds it. Packages 2, 3 and 4 need package 1 and can go side by side, with 2 merged first.

## 7. Decided by the owner

On 27 December 2026 the owner accepted the advice on all three points:

1. **A need that is not met is an error**, and so always blocks a release. A need is entered on purpose, as a limit is.
2. **A person may settle an unknown independence with a reason**, by `own`. Until then it is under the rule `unassessed` of the [release policy](release-policy.md), and not under `open`, which is for what nobody can settle.
3. **A different signal does not count as a source** in the first version, such as the airspeed of a standby instrument with its own signal ID. The LRUs should share one signal. A list of signals can be added to the record later.
