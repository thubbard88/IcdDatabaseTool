# Chart blocks: what a state machine means

Design for issue #445. This page says exactly what a chart does, as a numbered list of rules. The interpreter in `src/core/blocks/chart/step.ts` is the reference: the generated code (#446) has to do the same, step for step. Each rule has a test with its number in `test/blocks/chart/rules.test.ts`.

Charts are stored, drawn and changed on the screen Blocks (#447), and Checks says their faults. Their C++ is made by `src/core/blocks/generate/chart.ts` (#446). Where `software-blocks.md` (#427) says something else, that page wins, and this one is changed.

## 1. Words

| Word | Means |
|---|---|
| State | What the chart is in. A state can have states inside it (substates) |
| Leaf | A state without states inside |
| Active | The chart is in this state now |
| Default transition | The dot: which state is first, at the top level and inside each state that has substates |
| Source, target | The states where a transition starts and ends |
| Inner transition | A transition from a state to a state inside it, at any depth. It does not leave its source |
| A transition that leaves its source | Every other one. Also the one from a state to itself, and the one from a substate to its outer state |
| Order | The number of a transition. The lowest is looked at first, among those of one state and one of the two sorts above |
| Step | One run of the block. The step time `dt` is the time between two runs |

## 2. The rules

### Which state is active

- **R1** Exactly one leaf is active, together with every state that it is inside. There are no parallel states.
- **R2** The first step only goes in. No transition is looked at and no during action runs, whatever the in ports say. So a transition is taken at the second step at the earliest.
- **R3** Going in follows the default transitions to a leaf. Entry actions run from outside in. The same holds whenever a transition ends at a state with substates.
- **R4** The top level, and each state with substates, needs exactly one default transition, also when there is only one substate. It has no condition and leads to a state directly inside. Without it the chart does not run.

### Which transition is taken

- **R5** Each later step first counts the times (R19). Then it goes through the active states, from the outermost to the leaf. For each of them, in this order:
  1. The transitions that **leave** the state, the lowest order first. If one is true it is taken, and the step ends with it.
  2. The during actions of the state.
  3. The **inner** transitions of the state, the lowest order first. If one is true it is taken, and the step ends with it.
  4. The active state directly inside, from 1. At the leaf the step ends.

  So an inner transition never hides one that leaves the state, whatever their orders are.
- **R6** A step takes at most one transition, of one sort or the other. After it nothing more is looked at: not the states inside the source, and not the states that were just entered. Their turn is the next step. So as long as the condition of an inner transition is true, the transitions of the states inside are not looked at.
- **R7** Two transitions of one state and of one sort must not have the same order. The chart does not run with it. Nothing breaks the tie in silence. An inner transition and one that leaves the state can have the same order, because R5 says which is first.
- **R8** A transition out of an outer state is taken from whichever of its substates is active.
- **R9** A transition with an empty condition, or without one, is always true.

### Actions, and what is left and entered

- **R10** An active state runs its during actions when none of the transitions that leave it is taken (R5). So when a transition is taken, the states outside its source have run their during actions in this step. The source has run them only when the transition is an inner one. The states inside the source have not, and states that are entered do not run them in this step.
- **R11** The order of the actions in a step is: during actions from outside in (R10), exit actions from inside out, entry actions from outside in, then the default transitions of the target (R3).
- **R12** A transition leaves every active state up to the innermost state that holds both the source and the target. That one is not left: no exit, no entry, and its times go on.
- **R13** A transition from a state to itself leaves the state and enters it again. Exit and entry actions run, its times start again, and its substates start at the default transition.
- **R14** A transition between a state and a state inside it, in either direction, does not leave the outer one. Its exit and entry actions do not run, and its times go on. An inner transition leaves all active states inside the source and enters the target. This holds also when the target is active already, or is inside a substate that is active: they are left and entered again, with exit and entry actions, and their times start again. With a condition that stays true, this happens at every step. From a substate to its outer state, the outer state starts again at its default transition.
- **R15** An action sets an out port to a number, to true or false, to a value of an enumeration, or to the value that an in port has at this step. One list (entry, during or exit of one state) sets a port at most once. When several states set the same port in one step, the last one in the order of R11 wins.
- **R16** An out port that no action sets in a step keeps its value. Before it is set for the first time it has the first value of the port. When none is given, that is 0 or false, and for an enumeration the value with the number 0. An enumeration without such a value needs a first value, or the chart does not run.

### Time

- **R17** Time passes between steps. `after(n, unit)` is true when the source state has been active for n or longer. At the step that enters the state 0 has passed, and k steps later k × dt.
- **R18** `duration(c, unit)` is how long `c` has been true without a break while the source state was active. It belongs to the source state of its transition. At the first step at which `c` is true 0 has passed, and k steps later k × dt. The step that enters the state can be that first step. When `c` is false the count starts again: the duration is 0, so `duration(c, sec) < 2` is true. When the state is left the count is forgotten. A change of substates does not touch it.
- **R19** At the start of each step, every `duration` of every active state is counted, before any transition is looked at. For a state that is entered, this happens when it is entered. It is counted also when `&&` or `||` does not need it, and when a transition before it is taken.
- **R20** Each `duration` in a condition has a count of its own.
- **R21** Times are counted in whole steps. A time T is reached k steps after the first one (R17, R18), where k is the smallest number with k × dt ≥ T. So it is rounded up, and it is always at least one step. Section 3 has the exact steps. A count stops above 100,000,000 steps and never runs over.
- **R22** A time is a number above 0 and no more than 100,000,000 steps. A time of 0, a negative time, and one so small that it is 0 in seconds are refused when the condition is read. A duration is compared with `>`, `>=`, `<` or `<=` and a number, never with `==` or `!=`. A time cannot stand inside a duration. `dt` is the same at every step. With a `dt` that is missing, 0, negative or not finite, the interpreter stops with an error, also for a chart without times. `chartFaults` says a wrong step time in a sentence and does not throw.

### Values

- **R23** A number in the text takes the type of the port that it is compared with, or that it is given to. For a float32 port, `0.1` is the nearest float32 and not the nearest float64. The text is read as a float64 first and then rounded. In rare cases, as with `1.0000000596046448`, that is the float32 beside the nearest one. So the generated code (#446) writes the value that is held, and not the text. The value of a float32 in port is rounded in the same way. A number that is not 0 and would become 0 is refused, and so is one that is too large.
- **R24** A comparison needs two numbers of the same type and the same unit. Nothing is converted. For enumerations see R30.
- **R25** With NaN, every comparison is false and only `!=` is true, as in C++. Decided by the owner on 2027-01-01, see section 5.
- **R26** `!` goes before comparisons, comparisons before `&&`, and `&&` before `||`, as in C++. Conditions change nothing, and durations are counted before (R19). So nobody can see whether the second side of `&&` or `||` was worked out.
- **R27** A condition reads only the in ports, as they are at this step. It cannot read an out port.
- **R28** A value of an in port that is missing or does not fit its type stops the interpreter: 300 for an int8, 1.5 for an int32, 1e39 for a float32. It is never guessed and never cut. A float port can hold NaN and infinity. Whole numbers are exact in all 64 bits, in ports, conditions and actions: `x > 9007199254740992` is true for the next whole number. The interpreter holds an int64 and a uint64 as a `bigint`, as logic blocks do, and refuses a `number` for them. A chart has no arithmetic, so nothing in it wraps around.

### Two people change one chart

- **R29** The place in a list never has a meaning. States and transitions have permanent IDs, the order of transitions is a number, and the default transition is a reference to a state. With its lists in another order, a chart gives the same steps and the same faults. If two people add a transition of one state and one sort with the same order, or set the same port in the same list, the joined chart does not run until a person has decided.

### Enumerations

- **R30** A value of an enumeration is written with its type: `mode == Mode::Standby`. A name alone is always a port, so a port and a value can have one name. An enumeration is compared only with a value of its own type, or with an in port of the same type, and only by `==` and `!=`. It has no order and is never a number. An action sets an out port to a value, or to an in port of the same type. What is compared and handed on is the number. Hand code can put in a number that no value has: then `==` is false for each value and `!=` is true, as in C++, and an action hands the number on. A number that the type below it cannot hold is refused (R28).

### A number and its unit

- **R31** A number in a condition or an action belongs to the unit that its port had when it was written. That unit is stored beside it: in `units` of the transition, by the ID of the port, and in `unit` of the action. A port without a unit is not in `units`, and an action on one has no `unit`. When the port has another unit now, got one, or lost its own, the chart does not run until a person has changed or confirmed the number. Two names of one unit are the same unit. Nothing is converted. Two ports that are compared need no such note (R24), and a time has its unit in the text.

## 3. The exact step of a time

`stepsOf` gives k = ceil(T / dt − tolerance), and at least 1 for a time above 0, in `src/core/blocks/steps.ts`, with a tolerance of 1e-9 × max(1, T / dt). The tolerance takes away the error of the division, so that 2 s at 0.01 s is 200 steps and not 201. `stepsPast` gives the steps until more than T has passed. Logic blocks (#448) use the same functions.

k counts the steps **after** the first one. So 2 s at 0.01 s is reached 200 steps after the first true step, which is the 201st true step. To count the first true step as a whole step time would be one step too early: between 200 steps lie only 199 step times.

Why up: a time in a requirement is most often "at least". Rounded up, the chart never acts before the time is over, except for the tolerance: a billionth of the time, or of a step. It can be late by less than one step.

| T = 2 s | 0.01 s | 0.5 s | 0.3 s (6.67 steps) |
|---|---|---|---|
| `duration(c, sec) >= 2` is true this many steps after the first step with a true `c` | 200 | 4 | 7 |
| `duration(c, sec) > 2`, the same | 201 | 5 | 7 |
| `after(2, sec)` is true this many steps after the step that entered | 200 | 4 | 7 |

`<` is the opposite of `>=`, and `<=` is the opposite of `>`. With `>`, one step more is needed only when dt divides the time evenly. Write `>=` for "at least".

What the functions of `steps.ts` do with odd values:

| Given | Answer |
|---|---|
| A time of 0 | 0 steps, never -0. A chart refuses such a time before (R22) |
| A time above 0, but less than a billionth of a step | 1 step. The tolerance never takes a whole step away |
| A negative time, NaN or infinity | An error |
| A step time that is missing, 0, negative, NaN or infinity | An error, for every time |

## 4. The language of conditions

```
condition  = all { "||" all }
all        = comparison { "&&" comparison }
comparison = single [ ("==" | "!=" | "<" | "<=" | ">" | ">=") single ]
single     = "!" single | "(" condition ")" | duration | after | port | number | value | "true" | "false"
value      = type "::" name
duration   = "duration" "(" condition [ "," unit ] ")" (">" | ">=" | "<" | "<=") time
after      = "after" "(" time "," unit ")"
unit       = "sec" | "msec" | "usec"
```

The unit of `duration` is seconds when it is left out. The time after the comparison has the same unit. A condition has at most 100 levels of parentheses and `!`, and at most 1000 `&&` and `||`. A problem names line, column, and what was expected. Both count from 1.

Refused on purpose, because it is easy to read it wrong:

- `a < x < b`. Write `a < x && x < b`.
- `!duration(c, sec) > 2`. In C++ the `!` belongs to the duration. Write `!(duration(c, sec) > 2)`.
- `flag == true`. Write `flag` or `!flag`.
- `mode == Standby`. Write `mode == Mode::Standby`. `mode == 1` and `mode < Mode::Active` are refused too.

**New names.** `renameInChart(chart, renamed)` in `src/core/blocks/chart/rename.ts` rewrites ports, types and values in all conditions and actions of a chart. It goes by whole words and does not read the condition, so a text with a mistake is rewritten too. A word before `::` is a type, one after it is a value, and every other one is a port. The words `true`, `false`, `duration` and `after`, and a unit behind a comma, are never taken for a port. The edits of #429 call it: for one chart when a port gets a new name, for all charts when a type or a value does.

## 5. NaN: decided

Decided by the owner on 2027-01-01, for the time being, for charts and logic blocks alike: NaN is compared as in C++. Every comparison is false, only `!=` is true. `compareNan` in `src/core/blocks/logic/values.ts` is the one function that says it, for both. Beside it, `compared` compares and `numberIn` reads a typed number, also for both. Whoever wants NaN handled draws it.

So `!(x > 5)` is **true** when x is NaN, and can lead to a transition. The language can catch it, because only NaN is not equal to itself:

| To write | Condition |
|---|---|
| x is NaN | `x != x` |
| x has been NaN for half a second | `duration(x != x, sec) >= 0.5` |
| x is a number, and not above 5 | `x == x && !(x > 5)` |

A transition `x != x` to a state of its own, with order 1, catches NaN before the other transitions that leave the same state. Those of an outer state come first, also its inner ones (R5). For the generated code (#446): a compiler option such as `-ffast-math` lets the compiler take `x != x` away. The code must not be built with it.

## 6. Stateflow

Checked on 2027-01-01 against the public documentation for R2026b. We support both `duration` and `after`.

What the documentation says:

- `duration(C, sec)`: "Returns the length of time that has elapsed since the conditional expression C became true and the associated state became active." and "The Stateflow chart resets the value of the duration operator if the conditional expression C becomes false or if the associated state becomes inactive." [1]
- `after(n, sec)`: "Returns true if at least n units of time have elapsed since the associated state became active." [1] "The Stateflow chart resets the counter used by the after operator each time the associated state reactivates." [2]
- The associated state is "the state in which the action appears or from which the transition path originates." [1]
- "The operator evaluates condition at each time step." [3] This is R19.
- With a fixed step of 0.1 s, a transition after 5.33 milliseconds "occurs at t = 0.1 seconds" [1]. So it rounds up too.
- "A state performs during actions when the chart wakes up, the state is active, and there are no valid outer transitions." [4] This is R10. "A Stateflow chart marks inner transitions for evaluation after a state performs `during` actions." [4] The example there runs the during action of the outer state before it looks at the transitions of the substate.

- The order for one active state is R5: 1. "The set of outer flow charts execute. If this action causes a state transition, execution stops." 2. "During actions and valid on-event actions are performed." 3. "The set of inner flow charts execute. If this action does not cause a state transition, the active children execute, starting at step 1." [12] So a step takes one transition at most, and after an inner one the states inside are not looked at (R6).
- Inner are all transitions "that originate on a state and reside entirely within that state". Outer ones "reside at least partially outside that state". [13]
- "Because it is an inner transition, the chart does not execute the exit and entry actions for state A." "For a state with a valid inner transition, an active substate can be exited and reentered immediately." [14] The example there runs the during actions of A, then the exit and the entry actions of the substate that was active already, and then the chart sleeps. This is R14.
- When a transition is taken, "the states that are the immediate substates of the parent of the transition path exit". [13] The parent is "the lowest level state or chart that contains the source and destination of the transition". [15] An inner transition does not leave its source, so we read its parent as the source itself. So a substate between the source and a deeper target is left and entered again too (R14).
- The same again on the page about inner transitions: "an active substate can exit and reenter when the transition condition for that substate is valid." [16] Its example wakes up by an event. Our chart wakes up at every step, so with a condition that stays true it happens at every step.
- The times of the source go on (R14, R18): a count starts again "every time that the associated state reactivates" [1], and the source of an inner transition stays active.

Where the documentation is silent, and what we chose:

- **One numbering or two.** It says that the transitions of one source are numbered in the order in which they are drawn [9]. It does not say whether inner and outer ones share the numbers. One picture speaks for two numberings: a state with one outer and one inner transition shows no numbers, and a state with two outer ones shows 1 and 2 [14]. Here each sort has its own (R7). The steps are the same either way, because the outer ones always come first.
- **A transition to an own substate that is drawn from the outer edge.** By [13] it is an outer one when a part of it lies outside the state. What it then leaves is not clear: an outer transition "exits the source state" [4], but the flow chart for leaving a state does not leave a source that holds the target [8]. Here the drawing says nothing: each transition from a state to a state inside it is an inner one.
- **A target deeper inside, in a substate that is active.** No example shows it. We follow the sentence on the immediate substates above. The flow chart for leaving a state [8] does not help: it goes from the source outwards and does not show the substates at all.

Where our meaning differs, or where the documentation leaves it open:

| | Here | Stateflow |
|---|---|---|
| 1. First step at which the condition of a duration is true | 0 has passed (R18). `duration(c, sec) >= 2` at 0.5 s is true at the fifth true step | We read it the same way: "time that has elapsed since" the condition became true is 0 at that step. An entry action can read a duration [1], so the step that enters counts too. No page gives an example that counts the steps |
| 2. Out ports that are not set | Keep their value (R16) | The chart parameter "Initialize outputs every time chart wakes up" decides: on, the out ports go back to their first value at every step. Off, they keep their value, as here. The documentation gives two answers about the default: on in the chart parameters [5], off in the programming interface [10] and for state transition tables [11] |
| 3. Default transition is missing | The chart does not run (R4) | A single substate is entered "regardless of whether a default transition is present" [12], [6]. Otherwise an error while it runs, if that check is on [7] |
| 4. Default transition with a condition or through a junction | Not possible (R4) | Possible [7] |
| 5. Transition from a state to its own substate | Always an inner transition (R5, R14) | An inner transition when it lies inside the state. Drawn from the outer edge, we did not find a clear sentence: see above |
| 6. Transition from a substate to its outer state | The outer state is not left (R14) | The same when it ends at the inner edge: "the parent remains active, and exit and entry actions of the parent are not executed" [9]. **Different** when it ends at the outer edge: by the flow chart for leaving a state [8], the outer state is left too, and then entered again. Nothing here does the same from one substate alone |
| 7. A condition reads an out port or local data | Not possible (R27) | Possible. But the condition of `duration` "does not support expressions that depend on local or output data" [3] |
| 8. Same order | The chart does not run (R7) | Cannot happen: the editor numbers them again [9] |
| 9. Comparison of a duration | Only with `>`, `>=`, `<`, `<=` and a number above 0 (R22) | `duration` is a number, and can also be stored in an action [1] |
| 10. `duration` and `after` in state actions, and units in quotation marks | Not possible | Possible [1] |
| 11. Very long times | Refused above 100,000,000 steps (R22) | May be wrong when a state is active for more than 2147418 of the smallest unit in use [1] |

Lines 1, 5 and 6 and the choices above come from reading the documentation. They were not tried in Simulink. Before anybody promises the same steps as Stateflow, run `test/fixtures/blocks/traces/chart` there.

Sources, all by The MathWorks:

1. [Control Chart Execution by Using Temporal Logic](https://www.mathworks.com/help/stateflow/ug/using-temporal-logic-in-state-actions-and-transitions.html)
2. [after](https://www.mathworks.com/help/stateflow/ref/after.html)
3. [duration](https://www.mathworks.com/help/stateflow/ref/duration.html)
4. [Execution of a Stateflow Chart](https://www.mathworks.com/help/stateflow/ug/chart-during-actions.html)
5. [Chart parameters](https://www.mathworks.com/help/stateflow/ref/chart.html)
6. [Enter a Chart or State](https://www.mathworks.com/help/stateflow/ug/chart-initialization-and-entry-actions.html)
7. [Use Default Transitions to Specify Initial Substate Activity](https://www.mathworks.com/help/stateflow/ug/default-transitions.html)
8. [Exit a State](https://www.mathworks.com/help/stateflow/ug/chart-exit-actions.html)
9. [Evaluate Transitions](https://www.mathworks.com/help/stateflow/ug/evaluate-transitions.html)
10. [Stateflow.Chart](https://www.mathworks.com/help/stateflow/api/stateflow.chart.html)
11. [State Transition Table](https://www.mathworks.com/help/stateflow/ref/statetransitiontable.html)
12. [Stateflow Semantics](https://www.mathworks.com/help/stateflow/ug/what-do-semantics-mean-for-stateflow-charts.html), "Execute an Active State"
13. [Group and Execute Transitions](https://www.mathworks.com/help/stateflow/ug/process-for-grouping-and-executing-transitions.html)
14. [Process Events in States Containing Inner Transitions](https://www.mathworks.com/help/stateflow/ug/inner-transition-examples.html)
15. [Transition Between Operating Modes](https://www.mathworks.com/help/stateflow/ug/transitions.html)
16. [Control Chart Execution by Using Inner Transitions](https://www.mathworks.com/help/stateflow/ug/inner-transitions.html)

## 7. Decided, and take care

- Decided by the owner: state machines as in Stateflow. So a transition from a state to its own substate is an inner transition (R5, R14).
- Out ports that no action sets keep their value (R16). Stateflow can do both.
- `after(2, sec)` on an inner transition stays true after 2 s, because its source is not left (R14). The target is then left and entered again at every step, and the transitions of the states inside are never looked at. Most often a transition between the substates is meant.
- This holds for every inner transition with a condition that stays true. `chartFaults` warns when that follows from the condition alone: it is always true, or it waits with `after` and then stays true, as in `after(2, sec)` and in `after(2, sec) || a`: once the time is over, `a` changes nothing. It does **not** warn about `A->C [a]`, or about one with `duration`: both can stay true for a long time too, but nobody can say so without knowing the in ports, and a person can want it as a reset.
- Settled: a transition from a substate to its outer state does not leave the outer state (R14). Stateflow leaves it when the arrow ends at the outer edge, see line 6 of the table in section 6. So a chart that is copied by hand from there can act differently. The editor (#447) says it in words. To start the outer state again, draw a transition from the outer state to itself (R13).
- The step that takes an inner transition has run the during actions of its source already. The step that takes a transition out of the state has not (R10). When such a during action and an entry action inside set the same out port, the entry action wins (R11, R15), but only at the step that enters.
- A chain of three always-true transitions takes three steps (R6).

## 8. What a chart finds wrong with itself

`chartFaults` in `src/core/blocks/chart/faults.ts`. With a fault marked **stops**, the meaning is not clear and the interpreter refuses to run. One cause gives one fault: states that are inside each other in a circle are one, so are all transitions that wait on a block without a rate, so is a port without a type for all that reads it, and with an ID that is there twice, or without any state, nothing else is said.

Checks gives them as findings of the rule `chart` (`src/core/checks/charts.ts`), each with the way to the state, transition or port. All are errors but four, which a person can want: a state that no way leads to, an inner transition whose condition stays true, a transition that is always true and keeps others from being taken, and an out port that no state sets. What the rules for all blocks say already is left out there, see [the checks](software-blocks.md#the-checks).

- **stops**: no state; two parts with one ID; a state inside itself or inside a state that is not there; a missing or wrong default transition; a transition to or from a state that is not there; the same order twice in one sort of one state, or one that is not a whole number of 1 or more; a condition that cannot be read, names an unknown port, or has wrong types or units; a number that was written for another unit (R31); an out port without a usable first value (R16); a wrong action, or a port set twice in one list; a port name that is used twice or is a word of the language; a port without a type, or with one that is gone or wrong itself; a time of too many steps; a step time that is 0, negative or not finite.
- Others: a state that no way leads to; an inner transition whose condition stays true by itself (section 7); a transition that is always true and stands before others, which are never taken: the later ones of its state and sort, and when it leaves its state also the inner ones and those of the states inside (R5); an out port that no state sets; a timed condition on a block without a rate; two states at one level with the same name.

"No way leads to" looks only at the transitions, not at whether a condition can ever be true.

## 9. Left out

Parallel states, history junctions, connective junctions, events, graphical functions, actions on transitions, arithmetic in conditions, lists and structs as ports of a chart, `before`, `every`, `at`, `count`, `temporalCount`, `elapsed` and `tick`.

## The picture (#447)

| In the chart | On the screen |
|---|---|
| A state | A box with round corners: its name, its actions, and its substates inside |
| A default transition | A dot with an arrow |
| A transition | An arrow with `[condition]`. One without a condition says `always true` in bold, without brackets: it is taken as soon as it is looked at |
| Its order | A number in a circle at its start, where its state has more than one of its sort |
| An inner transition | Dashes, a hollow square at its start on the inner side of the edge, and the word `inner` |
| A transition to an outer state | An arrow that ends on the inner side of that edge. The inspector says that the state is not left (R14) |

The place of a state counts from the left upper corner of the room inside the state around it, so a state takes its substates with it when it moves. Moving a state never puts it into another one: that is chosen in the inspector. A state without a place is put in rows, in the order in which the transitions lead on from the default transition. A state that would lie on another one is drawn below it.

Two lines do not run on each other. Numbers and words keep clear of states, arrowheads and each other where there is room. `test/blocks/chart/picture.test.tsx` reads random charts back from what is drawn, and runs them against `stepChart`.

## 10. Still open

| Open | Why, and who |
|---|---|
| `out state:state` in a trace | The files have no such column yet. The tests of the generated code (#446) compare the state with that of the interpreter instead |

## 11. Traces

`test/fixtures/blocks/traces/chart` has each chart as `<chart>.chart.json`, and for it files `<chart>.<case>.trace` with the values at each step and what has to come out. They were worked out by hand from the rules. `inner` and `inner-times` are about inner transitions, `enumeration` is about R30, and `wide` about whole numbers of 64 bits. A value of an enumeration is its number, and its type is the one below it. `test/blocks/trace.ts` reads them. The tests of the generated code (#446) use the same files.

## 12. The C++ (#446)

A chart block gives its block header and one `.cpp` file. The class has `enum class State` with one value for each leaf state, `state()`, and `stateFault()`.

- **One state is one `case`**, and each transition is one `if` in one function of its source. A case calls the functions of its states from the outermost to the leaf. So a transition of an outer state is in one place, and not copied into each substate. A comment has the ID, the names and the condition as typed.
- **Times are counts of steps**, worked out from the step time of the block. A count stops at the number that the condition asks for.
- **Numbers are those that are held** (R23), and not the typed text.
- **Out ports are kept in the class** and written at every step, so `init()` brings back their first values.
- **Damaged memory.** When the active state is a number that no state has, the chart uses none of its memory. It does in this same step what `init()` and a first step do (R2, R3): every out port gets its first value (R16), every count starts again, and the entry actions of the default states run. So after each step the chart is in a state of the diagram, and no out port keeps a value that nobody can explain. `stateFault()` is true from then on, until `init()` is called. What was wrong before is not known, so the chart does not go on as if nothing had happened: each parent around it has `stateFault()` too, up to the root (#434). Hand code asks the root after each step and does what the system needs, such as not using the outputs, reporting the fault, and calling `init()` or handing over to another LRU. This finds only a wrong state. A memory that holds another state of the chart, or 0, which is the value before the first step, or a wrong count, looks right and is not found.
- A chart with a fault that is an error (section 8) is not generated.
- The file refuses `-ffast-math`. A chart has no arithmetic, so no joined multiplication and addition can change it.
- A condition that is always true or always false is allowed (`x == x` for a whole number). GCC and clang warn of it (`-Wtype-limits`, `-Wtautological-compare`). These two are switched off from behind the includes to the end of that one `.cpp` file, so that the `if` stays as it was drawn. Every other warning stays on. That a condition can never be true is a fault of the diagram, and the code is not where a person would look for it: Checks does not say it yet.

`test/cpp/cases/chart-traces` runs the traces through this C++. `test/blocks/generate/chart.test.ts` runs random charts against the interpreter, every comparison with every limit of every type, and a chart whose memory was damaged.
