# Chart blocks: what a state machine means

Design for issue #445. This page says exactly what a chart does, as a numbered list of rules. The interpreter in `src/core/blocks/chart/step.ts` is the reference: the generated code (#446) has to do the same, step for step. Each rule has a test with its number in `test/blocks/chart/rules.test.ts`.

This is the early part of #445. Charts are not stored, not in Checks, not drawn and not generated yet. Where `software-blocks.md` (#427) says something else, that page wins, and this one is changed.

## 1. Words

| Word | Means |
|---|---|
| State | What the chart is in. A state can have states inside it (substates) |
| Leaf | A state without states inside |
| Active | The chart is in this state now |
| Default transition | The dot: which state is first, at the top level and inside each state that has substates |
| Source, target | The states where a transition starts and ends |
| Step | One run of the block. The step time `dt` is the time between two runs |

## 2. The rules

### Which state is active

- **R1** Exactly one leaf is active, together with every state that it is inside. There are no parallel states.
- **R2** The first step only goes in. No transition is looked at and no during action runs, whatever the in ports say. So a transition is taken at the second step at the earliest.
- **R3** Going in follows the default transitions to a leaf. Entry actions run from outside in. The same holds whenever a transition ends at a state with substates.
- **R4** The top level, and each state with substates, needs exactly one default transition, also when there is only one substate. It has no condition and leads to a state directly inside. Without it the chart does not run.

### Which transition is taken

- **R5** Each later step looks at the active states from the outermost to the leaf. Within one state, the transition with the lowest priority number is looked at first.
- **R6** The first transition whose condition is true is taken. A step takes at most one transition. Transitions out of a state that was just entered are looked at in the next step.
- **R7** Two transitions out of the same state must not have the same priority. The chart does not run with it. Nothing breaks the tie in silence.
- **R8** A transition out of an outer state is taken from whichever of its substates is active.
- **R9** A transition with an empty condition is always true.

### Actions, and what is left and entered

- **R10** An active state runs its during actions when its transitions were looked at and none was taken. So when a transition is taken, the states outside its source have run their during actions in this step. The source and the states inside it have not. States that are entered do not run them in this step.
- **R11** The order in a step is: during actions of the states outside the source, exit actions from inside out, entry actions from outside in, then the default transitions of the target (R3).
- **R12** A transition leaves every active state up to the innermost state that holds both the source and the target. That one is not left: no exit, no entry, and its times go on.
- **R13** A transition from a state to itself leaves the state and enters it again. Exit and entry actions run, its times start again, and its substates start at the default transition.
- **R14** A transition between a state and a state inside it, in either direction, does not leave the outer one. From the outer state to its substate, the active substates are left and the target is entered, also when it was active already. From a substate to its outer state, the outer state starts again at its default transition.
- **R15** An action sets an out port to a number, to true or false, or to the value that an in port has at this step. One list (entry, during or exit of one state) sets a port at most once. When several states set the same port in one step, the last one in the order of R11 wins.
- **R16** An out port that no action sets in a step keeps its value. Before it is set for the first time it is 0 or false.

### Time

- **R17** Time passes between steps. `after(n, unit)` is true when the source state has been active for n or longer. At the step that enters the state 0 has passed, and k steps later k × dt.
- **R18** `duration(c, unit)` is how long `c` has been true without a break while the source state was active. It belongs to the source state of its transition. At the first step at which `c` is true 0 has passed, and k steps later k × dt. The step that enters the state can be that first step. When `c` is false the count starts again. When the state is left the count is forgotten. A change of substates does not touch it.
- **R19** At the start of each step, every `duration` of every active state is counted, before any transition is looked at. For a state that is entered, this happens when it is entered. It is counted also when `&&` or `||` does not need it, and when a transition before it is taken.
- **R20** Each `duration` in a condition has a count of its own.
- **R21** Times are counted in whole steps. A time T is reached k steps after the first one (R17, R18), where k is the smallest number with k × dt ≥ T. So it is rounded up, and it is always at least one step. Section 3 has the exact steps. A count stops above 100,000,000 steps and never runs over.
- **R22** A time is a number above 0 and no more than 100,000,000 steps. A time of 0 and a negative time are refused when the condition is read. A duration is compared with `>`, `>=`, `<` or `<=` and a number, never with `==` or `!=`. A time cannot stand inside a duration. `dt` is the same at every step. With a `dt` that is missing, 0, negative or not finite, the interpreter stops with an error, also for a chart without times.

### Values

- **R23** A number in the text takes the type of the port that it is compared with, or that it is given to. For a float32 port, `0.1` is the nearest float32 and not the nearest float64.
- **R24** A comparison needs two numbers of the same type and the same unit. Nothing is converted.
- **R25** With NaN, every comparison is false and only `!=` is true, as in C++. Decided by the owner on 2027-01-01, see section 5.
- **R26** `!` goes before comparisons, comparisons before `&&`, and `&&` before `||`, as in C++. Conditions change nothing, and durations are counted before (R19). So nobody can see whether the second side of `&&` or `||` was worked out.
- **R27** A condition reads only the in ports, as they are at this step. It cannot read an out port.
- **R28** A value of an in port that is missing or does not fit its type stops the interpreter: 300 for an int8, 1.5 for an int32, 1e39 for a float32. It is never guessed and never cut. A float port can hold NaN and infinity. A whole number beyond 2^53 is refused too, because the interpreter cannot hold it exactly.

### Two people change one chart

- **R29** The place in a list never has a meaning. States and transitions have permanent IDs, the order of transitions is their priority number, and the default transition is a reference to a state. With its lists in another order, a chart gives the same steps and the same findings. If two people add a transition with the same priority, or set the same port in the same list, the joined chart does not run until a person has decided.

## 3. The exact step of a time

k = ceil(T / dt − tolerance), and at least 1 for a time above 0, in `src/core/blocks/steps.ts`, with a tolerance of 1e-9 × max(1, T / dt). The tolerance takes away the error of the division, so that 2 s at 0.01 s is 200 steps and not 201. Logic blocks (#448) use the same formula.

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
single     = "!" single | "(" condition ")" | duration | after | port | number | "true" | "false"
duration   = "duration" "(" condition [ "," unit ] ")" (">" | ">=" | "<" | "<=") time
after      = "after" "(" time "," unit ")"
unit       = "sec" | "msec" | "usec"
```

The unit of `duration` is seconds when it is left out. The time after the comparison has the same unit. A condition has at most 100 levels of parentheses and `!`, and at most 1000 `&&` and `||`. A problem names line, column, and what was expected. Both count from 1.

Refused on purpose, because it is easy to read it wrong:

- `a < x < b`. Write `a < x && x < b`.
- `!duration(c, sec) > 2`. In C++ the `!` belongs to the duration. Write `!(duration(c, sec) > 2)`.
- `flag == true`. Write `flag` or `!flag`.

## 5. NaN: decided

Decided by the owner on 2027-01-01, for the time being, for charts and logic blocks alike: NaN is compared as in C++. Every comparison is false, only `!=` is true. `compare` in `src/core/blocks/chart/compare.ts` is the one function that compares. Whoever wants NaN handled draws it.

So `!(x > 5)` is **true** when x is NaN, and can lead to a transition. The language can catch it, because only NaN is not equal to itself:

| To write | Condition |
|---|---|
| x is NaN | `x != x` |
| x has been NaN for half a second | `duration(x != x, sec) >= 0.5` |
| x is a number, and not above 5 | `x == x && !(x > 5)` |

A transition `x != x` to a state of its own, with priority 1, catches NaN before the other transitions out of the same state. Those of an outer state come first (R5). For the generated code (#446): a compiler option such as `-ffast-math` lets the compiler take `x != x` away. The code must not be built with it.

## 6. Stateflow

Checked on 2027-01-01 against the public documentation for R2026b. We support both `duration` and `after`.

What the documentation says:

- `duration(C, sec)`: "Returns the length of time that has elapsed since the conditional expression C became true and the associated state became active." and "The Stateflow chart resets the value of the duration operator if the conditional expression C becomes false or if the associated state becomes inactive." [1]
- `after(n, sec)`: "Returns true if at least n units of time have elapsed since the associated state became active." [1] "The Stateflow chart resets the counter used by the after operator each time the associated state reactivates." [2]
- The associated state is "the state in which the action appears or from which the transition path originates." [1]
- "The operator evaluates condition at each time step." [3] This is R19.
- With a fixed step of 0.1 s, a transition after 5.33 milliseconds "occurs at t = 0.1 seconds" [1]. So it rounds up too.
- "A state performs during actions when the chart wakes up, the state is active, and there are no valid outer transitions." [4] This is R10. The example there runs the during action of the outer state before it looks at the transitions of the substate.

Where our meaning differs, or where the documentation leaves it open:

| | Here | Stateflow |
|---|---|---|
| 1. First step at which the condition of a duration is true | 0 has passed (R18). `duration(c, sec) >= 2` at 0.5 s is true at the fifth true step | We read it the same way: "time that has elapsed since" the condition became true is 0 at that step. No page gives an example that counts the steps |
| 2. Out ports that are not set | Keep their value (R16) | The chart parameter "Initialize outputs every time chart wakes up" decides: on, the out ports go back to their first value at every step. Off, they keep their value, as here. The documentation gives two answers about the default: on in the chart parameters [5], off in the programming interface [10] and for state transition tables [11] |
| 3. Default transition is missing | The chart does not run (R4) | With a single substate, the page on entering a state reads as if that one is entered [6]. Otherwise an error while it runs, if that check is on [7] |
| 4. Default transition with a condition or through a junction | Not possible (R4) | Possible [7] |
| 5. Transition from a state to its own substate | One kind. It does not leave the outer state, and has its place among the other priorities. The during actions of the outer state do not run in that step (R10, R14) | An inner transition does not leave the state, and is looked at after the outer ones and after the during actions [4]. Ours is this transition in what is left and entered, but not in when it is looked at: here it can come before an outer one, and the during actions of the outer state are left out. For one drawn from the outer edge, we did not find a clear sentence. The page on leaving a state only says that exit actions run for a state that "is not a superstate of" the target [8]. See the open question in section 7 |
| 6. Transition from a substate to its outer state | The outer state is not left (R14) | The same when it ends at the inner edge [9]. At the outer edge we did not find a clear sentence |
| 7. A condition reads an out port or local data | Not possible (R27) | Possible. But the condition of `duration` "does not support expressions that depend on local or output data" [3] |
| 8. Same priority | The chart does not run (R7) | Cannot happen: the editor numbers them again [9] |
| 9. Comparison of a duration | Only with `>`, `>=`, `<`, `<=` and a number above 0 (R22) | `duration` is a number, and can also be stored in an action [1] |
| 10. `duration` and `after` in state actions, and units in quotation marks | Not possible | Possible [1] |
| 11. Very long times | Refused above 100,000,000 steps (R22) | May be wrong when a state is active for more than 2147418 of the smallest unit in use [1] |

Lines 1, 5 and 6 come from reading the documentation. They were not tried in Simulink. Before anybody promises the same steps as Stateflow, run `test/fixtures/blocks/traces/chart` there.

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

## 7. Open questions, and take care

- **Open, for the owner: a transition from a state to its own substate (R5, R10, R14).** Advice: as an inner transition of Stateflow. Then it is looked at after every transition that leaves the state, and after the during actions of the state. Now it has its place among the other priorities, so with a lower number it hides a transition that leaves the state.
- **Open, for the owner: out ports that no action sets (R16).** Advice: keep the value, as now. Stateflow can do both.

- `after(2, sec)` on a transition from an outer state to its own substate stays true after 2 s, because the outer state is not left (R14). The substate is then left and entered again at every step.
- A chain of three always-true transitions takes three steps (R6).

## 8. What a chart finds wrong with itself

`chartFindings` in `src/core/blocks/chart/findings.ts`. With a finding marked **stops**, the meaning is not clear and the interpreter refuses to run.

- **stops**: no state; two parts with one ID; a state inside itself or inside a state that is not there; a missing or wrong default transition; a transition to or from a state that is not there; the same priority twice, or one that is not a whole number of 1 or more; a condition that cannot be read, names an unknown port, or has wrong types or units; a wrong action, or a port set twice in one list; a port name that is used twice or is a word of the language; a time of too many steps.
- Others: a state that no way leads to; an out port that no state sets; a timed condition on a block without a rate; two states at one level with the same name.

"No way leads to" looks only at the transitions, not at whether a condition can ever be true.

## 9. Left out

Parallel states, history junctions, connective junctions, events, graphical functions, actions on transitions, arithmetic in conditions, lists and structs as ports of a chart, `before`, `every`, `at`, `count`, `temporalCount`, `elapsed` and `tick`.

## 10. Traces

`test/fixtures/blocks/traces/chart` has each chart as `<chart>.chart.json`, and for it files `<chart>.<case>.trace` with the values at each step and what has to come out. They were worked out by hand from the rules. `test/blocks/trace.ts` reads them. The tests of the generated code (#446) use the same files.
